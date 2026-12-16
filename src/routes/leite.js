const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');

const router = express.Router();
router.use(autenticar);
for (const method of ['get', 'post', 'put', 'delete']) {
  const original = router[method].bind(router);
  router[method] = (path, handler) => original(path, (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next));
}
router.param('id', (req, res, next, id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const round = n => Math.round((Number(n) || 0) * 100) / 100;

// Receitas da categoria Leite. Antes da primeira vigência, usa-se o primeiro
// preço cadastrado como estimativa para não deixar o histórico sem cálculo.
async function lancamentosLeite(uid) {
  const { rows } = await pool.query(`
    SELECT t.id AS transacao_id, t.data, t.valor::float AS valor, t.descricao, t.status, t.forma_pagamento,
           p.preco_litro::float AS preco_litro, p.vigencia AS preco_vigencia,
           (p.vigencia > t.data) AS preco_estimado,
           round(t.valor / p.preco_litro, 2)::float AS litros
    FROM transacoes t
    JOIN categorias c ON c.id = t.categoria_id AND c.tipo='receita' AND lower(trim(c.nome))='leite'
    LEFT JOIN LATERAL (SELECT preco_litro, vigencia FROM leite_precos WHERE usuario_id=t.usuario_id
                       ORDER BY (vigencia<=t.data) DESC,
                         CASE WHEN vigencia<=t.data THEN vigencia END DESC,
                         CASE WHEN vigencia>t.data THEN vigencia END ASC LIMIT 1) p ON true
    WHERE t.usuario_id=$1 AND t.tipo='receita' AND t.status<>'cancelado'
    ORDER BY t.data DESC, t.id DESC`, [uid]);
  return rows;
}

router.get('/', async (req, res) => {
  const uid = req.usuario.id;
  const hojeLocal = hoje();
  const de = req.query.de || hojeLocal.slice(0, 8) + '01';
  const ate = req.query.ate || hojeLocal;
  if (!v.date(de) || !v.date(ate) || de > ate) return res.status(400).json({ erro: 'Período inválido.' });

  const [lancamentos, { rows: precos }] = await Promise.all([
    lancamentosLeite(uid),
    pool.query('SELECT id, preco_litro::float, vigencia, criado_em FROM leite_precos WHERE usuario_id=$1 ORDER BY vigencia DESC', [uid])
  ]);

  const noPeriodo = lancamentos.filter(x => x.data >= de && x.data <= ate);
  const semPreco = lancamentos.filter(x => x.preco_litro == null);

  const diasMap = new Map();
  for (const x of noPeriodo) {
    if (x.preco_litro == null) continue;
    const d = diasMap.get(x.data) || { data: x.data, litros: 0, valor: 0 };
    d.litros = round(d.litros + Number(x.litros || 0));
    d.valor = round(d.valor + Number(x.valor));
    diasMap.set(x.data, d);
  }

  const precoAtual = precos.find(p => String(p.vigencia).slice(0, 10) <= hojeLocal) || null;
  const proximo = precos.filter(p => String(p.vigencia).slice(0, 10) > hojeLocal).sort((a, b) => String(a.vigencia).localeCompare(String(b.vigencia)))[0] || null;

  res.json({
    periodo: { de, ate },
    preco_atual: precoAtual ? Number(precoAtual.preco_litro) : null,
    preco_atual_vigencia: precoAtual ? String(precoAtual.vigencia).slice(0, 10) : null,
    proximo_preco: proximo,
    precos,
    resumo: {
      valor: round(noPeriodo.reduce((s, x) => s + Number(x.valor), 0)),
      litros: round(noPeriodo.reduce((s, x) => s + Number(x.litros || 0), 0)),
      lancamentos: noPeriodo.length,
      sem_preco: noPeriodo.filter(x => x.preco_litro == null).length,
      preco_estimado: noPeriodo.filter(x => x.preco_estimado).length
    },
    diario: [...diasMap.values()].sort((a, b) => a.data.localeCompare(b.data)),
    lancamentos,
    sem_preco: semPreco
  });
});

// Prévia do cálculo antes de salvar (usada no formulário de Lançamentos).
router.get('/preview', async (req, res) => {
  const data = String(req.query.data || '');
  const valor = Number(req.query.valor);
  if (!v.date(data) || !v.money(valor) || valor <= 0) return res.status(400).json({ erro: 'Informe data e valor válidos.' });
  const { rows } = await pool.query(`SELECT preco_litro, vigencia FROM leite_precos WHERE usuario_id=$1
    ORDER BY (vigencia<=$2) DESC,
      CASE WHEN vigencia<=$2 THEN vigencia END DESC,
      CASE WHEN vigencia>$2 THEN vigencia END ASC LIMIT 1`, [req.usuario.id, data]);
  if (!rows[0]) return res.json({ vigente: false });
  const preco = Number(rows[0].preco_litro);
  res.json({ vigente: true, estimado: String(rows[0].vigencia).slice(0, 10) > data, vigencia: rows[0].vigencia, preco_litro: preco, litros: round(valor / preco) });
});

router.post('/precos', async (req, res) => {
  const b = req.body || {}, preco = Number(b.preco_litro);
  if (!v.money(preco) || preco <= 0 || !v.date(b.vigencia)) return res.status(400).json({ erro: 'Informe preço e início de vigência válidos.' });
  try {
    const { rows } = await pool.query('INSERT INTO leite_precos(usuario_id,preco_litro,vigencia) VALUES($1,$2,$3) RETURNING id,preco_litro::float,vigencia,criado_em',
      [req.usuario.id, preco, b.vigencia]);
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ erro: 'Já existe uma alteração de preço para essa data.' });
    throw e;
  }
});

router.put('/precos/:id', async (req, res) => {
  const b = req.body || {}, preco = Number(b.preco_litro);
  if (!v.money(preco) || preco <= 0 || !v.date(b.vigencia)) return res.status(400).json({ erro: 'Informe preço e início de vigência válidos.' });
  try {
    const { rows } = await pool.query('UPDATE leite_precos SET preco_litro=$1, vigencia=$2 WHERE id=$3 AND usuario_id=$4 RETURNING id,preco_litro::float,vigencia,criado_em',
      [preco, b.vigencia, req.params.id, req.usuario.id]);
    if (!rows[0]) return res.status(404).json({ erro: 'Preço não encontrado.' });
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ erro: 'Já existe uma alteração de preço para essa data.' });
    throw e;
  }
});

router.delete('/precos/:id', async (req, res) => {
  const { rows } = await pool.query('DELETE FROM leite_precos WHERE id=$1 AND usuario_id=$2 RETURNING preco_litro::float, vigencia', [req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Preço não encontrado.' });
  res.json({ ok: true });
});

module.exports = router;
