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

const EVENTOS = ['colheita', 'producao', 'uso', 'perda'];
const UNIDADES_PLANTIO = ['hectares', 'kg', 'sacos', 'mudas', 'metros'];

// GET /api/silagem — lista registros + resumo premium:
// estoque em toneladas/kg, sacos produzidos/usados e custo por tonelada
router.get('/', async (req, res) => {
  const uid = req.usuario.id;
  const [{ rows }, { rows: plantios }, { rows: configuracoes }] = await Promise.all([pool.query(
    `SELECT s.*, l.nome AS local_nome FROM silagem s
     LEFT JOIN locais_rebanho l ON l.id = s.local_id
     WHERE s.usuario_id=$1 ORDER BY s.data DESC, s.id DESC`, [uid]),
    pool.query(`SELECT p.*, l.nome AS local_nome FROM plantios p
      LEFT JOIN locais_rebanho l ON l.id = p.local_id
      WHERE p.usuario_id=$1 ORDER BY p.data DESC, p.id DESC`, [uid]),
    pool.query('SELECT estoque_minimo_kg::float FROM configuracoes_silagem WHERE usuario_id=$1', [uid])]);
  const resumo = {
    produzido_t: 0, usado_t: 0, perdido_t: 0, estoque_t: 0, estoque_kg: 0,
    sacos_produzidos: 0, sacos_usados: 0, sacos_estoque: 0, custo_total: 0, custo_por_tonelada: null
  };
  for (const r of rows) {
    const t = Number(r.quantidade_toneladas);
    const sacos = r.sacos || 0;
    if (r.evento === 'colheita' || r.evento === 'producao') {
      resumo.produzido_t += t; resumo.custo_total += Number(r.custo); resumo.sacos_produzidos += sacos;
    } else if (r.evento === 'uso') { resumo.usado_t += t; resumo.sacos_usados += sacos; }
    else { resumo.perdido_t += t; }
  }
  resumo.estoque_t = resumo.produzido_t - resumo.usado_t - resumo.perdido_t;
  resumo.estoque_kg = Math.round(resumo.estoque_t * 1000);
  const estoqueMinimoKg = configuracoes[0] ? Number(configuracoes[0].estoque_minimo_kg) : 0;
  resumo.estoque_minimo_kg = estoqueMinimoKg;
  resumo.estoque_baixo = estoqueMinimoKg > 0 && resumo.estoque_kg <= estoqueMinimoKg;
  resumo.sacos_estoque = resumo.sacos_produzidos - resumo.sacos_usados;
  resumo.custo_por_tonelada = resumo.produzido_t > 0 ? resumo.custo_total / resumo.produzido_t : null;
  resumo.investimento_plantios = plantios.reduce((total, p) => total + Number(p.investimento), 0);
  res.json({ registros: rows, plantios, resumo, configuracao: { estoque_minimo_kg: estoqueMinimoKg, alerta_ativo: estoqueMinimoKg > 0 } });
});

router.put('/estoque-minimo', async (req, res) => {
  const valor = req.body?.estoque_minimo_kg;
  if (!v.money(valor, true)) return res.status(400).json({ erro: 'Informe um estoque mínimo válido em quilogramas.' });
  const { rows: [configuracao] } = await pool.query(
    `INSERT INTO configuracoes_silagem (usuario_id,estoque_minimo_kg)
     VALUES ($1,$2)
     ON CONFLICT (usuario_id) DO UPDATE SET estoque_minimo_kg=EXCLUDED.estoque_minimo_kg, atualizado_em=now()
     RETURNING estoque_minimo_kg::float`,
    [req.usuario.id, Number(valor)]);
  const estoqueMinimoKg = Number(configuracao.estoque_minimo_kg);
  res.json({ estoque_minimo_kg: estoqueMinimoKg, alerta_ativo: estoqueMinimoKg > 0 });
});

router.post('/plantios', async (req, res) => {
  const b = req.body || {};
  const quantidade = Number(b.quantidade);
  const investimento = b.investimento == null || b.investimento === '' ? 0 : Number(b.investimento);
  if (!v.text(b.cultura, 60) || !(quantidade > 0) || quantidade > 999999999.999 || !Number.isFinite(quantidade) || !/^\d+(\.\d{1,3})?$/.test(String(quantidade)) ||
    !UNIDADES_PLANTIO.includes(b.unidade) || !v.date(b.data) ||
    !Number.isFinite(investimento) || investimento < 0 || !v.money(investimento, true) ||
    (b.local_id != null && b.local_id !== '' && !v.integer(b.local_id)) ||
    (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)))
    return res.status(400).json({ erro: 'Dados de plantio inválidos. Informe cultura, quantidade, unidade e data.' });
  let localId = null;
  if (b.local_id) {
    const { rows } = await pool.query('SELECT id FROM locais_rebanho WHERE id=$1 AND usuario_id=$2', [b.local_id, req.usuario.id]);
    if (!rows[0]) return res.status(400).json({ erro: 'Local inválido.' });
    localId = rows[0].id;
  }
  const { rows: [p] } = await pool.query(
    `INSERT INTO plantios (usuario_id,local_id,cultura,quantidade,unidade,investimento,data,observacoes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.usuario.id, localId, b.cultura.trim(), quantidade, b.unidade, investimento, b.data, b.observacoes || null]);
  res.status(201).json(p);
});

// POST /api/silagem
// Entrada em toneladas OU em sacos (sacos × kg_por_saco → toneladas automaticamente)
router.post('/', async (req, res) => {
  const b = req.body || {};
  const custo = b.custo == null || b.custo === '' ? 0 : Number(b.custo);
  const sacos = v.integer(b.sacos, 1) ? Number(b.sacos) : null;
  const kgPorSaco = (b.kg_por_saco === undefined || b.kg_por_saco === null || b.kg_por_saco === '') ? null : Number(b.kg_por_saco);
  let toneladas = null;
  if (b.quantidade_toneladas !== undefined && b.quantidade_toneladas !== '') toneladas = Number(b.quantidade_toneladas);
  if (sacos && kgPorSaco) toneladas = (sacos * kgPorSaco) / 1000;
  if (!EVENTOS.includes(b.evento) || !v.text(b.tipo, 60) ||
    !(toneladas > 0) || !v.money(toneladas, true) ||
    (kgPorSaco !== null && !(kgPorSaco > 0 && kgPorSaco <= 5000)) ||
    !v.money(custo, true) || !v.date(b.data) ||
    (b.local_id != null && b.local_id !== '' && !v.integer(b.local_id)) ||
    (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)))
    return res.status(400).json({ erro: 'Dados de silagem inválidos. Informe a quantidade em toneladas (ex.: 1 ou 1,5) ou sacos com kg por saco, evento, tipo e data.' });
  let localId = null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (['uso', 'perda'].includes(b.evento)) {
      await client.query('SELECT pg_advisory_xact_lock($1, 48127)', [req.usuario.id]);
      const { rows: [stock] } = await client.query(
        `SELECT coalesce(sum(CASE WHEN evento IN ('colheita','producao') THEN quantidade_toneladas ELSE -quantidade_toneladas END),0)::numeric AS disponivel
           FROM silagem WHERE usuario_id=$1`, [req.usuario.id]);
      if (Number(stock.disponivel) + 1e-9 < toneladas) {
        await client.query('ROLLBACK');
        return res.status(409).json({ erro: 'Estoque de silagem insuficiente.', disponivel_t: Number(stock.disponivel) });
      }
    }
  if (b.local_id) {
    const { rows } = await client.query('SELECT id FROM locais_rebanho WHERE id=$1 AND usuario_id=$2', [b.local_id, req.usuario.id]);
    if (!rows[0]) { await client.query('ROLLBACK'); return res.status(400).json({ erro: 'Local inválido.' }); }
    localId = rows[0].id;
  }
  const { rows: [m] } = await client.query(
    `INSERT INTO silagem (usuario_id, local_id, tipo, evento, quantidade_toneladas, sacos, kg_por_saco, custo, data, observacoes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [req.usuario.id, localId, b.tipo.trim(), b.evento, toneladas, sacos, kgPorSaco, custo, b.data, b.observacoes || null]);
  await client.query('COMMIT');
  res.status(201).json(m);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

router.delete('/plantios/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM plantios WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Plantio não encontrado.' });
  res.json({ ok: true });
});

router.put('/:id', async (req, res) => {
  const b = req.body || {};
  const custo = b.custo == null || b.custo === '' ? 0 : Number(b.custo);
  const sacos = v.integer(b.sacos, 1) ? Number(b.sacos) : null;
  const kgPorSaco = (b.kg_por_saco === undefined || b.kg_por_saco === null || b.kg_por_saco === '') ? null : Number(b.kg_por_saco);
  let toneladas = null;
  if (b.quantidade_toneladas !== undefined && b.quantidade_toneladas !== '') toneladas = Number(b.quantidade_toneladas);
  if (sacos && kgPorSaco) toneladas = (sacos * kgPorSaco) / 1000;
  if (!EVENTOS.includes(b.evento) || !v.text(b.tipo, 60) ||
    !(toneladas > 0) || !v.money(toneladas, true) ||
    (kgPorSaco !== null && !(kgPorSaco > 0 && kgPorSaco <= 5000)) ||
    !v.money(custo, true) || !v.date(b.data) ||
    (b.local_id != null && b.local_id !== '' && !v.integer(b.local_id)) ||
    (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)))
    return res.status(400).json({ erro: 'Dados de silagem inválidos.' });
  let localId = null;
  if (b.local_id) {
    const { rows } = await pool.query('SELECT id FROM locais_rebanho WHERE id=$1 AND usuario_id=$2', [b.local_id, req.usuario.id]);
    if (!rows[0]) return res.status(400).json({ erro: 'Local inválido.' });
    localId = rows[0].id;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [atual] } = await client.query('SELECT * FROM silagem WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.params.id, req.usuario.id]);
    if (!atual) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Registro de silagem não encontrado.' }); }
    // valida estoque com a edição aplicada (registro em edição não consome seu próprio valor)
    const { rows: [stock] } = await client.query(
      `SELECT coalesce(sum(CASE WHEN evento IN ('colheita','producao') THEN quantidade_toneladas ELSE -quantidade_toneladas END),0)::numeric AS disponivel
         FROM silagem WHERE usuario_id=$1 AND id<>$2`, [req.usuario.id, req.params.id]);
    if (['uso', 'perda'].includes(b.evento) && Number(stock.disponivel) + 1e-9 < toneladas) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Estoque de silagem insuficiente para esta edição.', disponivel_t: Number(stock.disponivel) });
    }
    await client.query(
      `UPDATE silagem SET local_id=$1, tipo=$2, evento=$3, quantidade_toneladas=$4, sacos=$5, kg_por_saco=$6, custo=$7, data=$8, observacoes=$9
       WHERE id=$10 AND usuario_id=$11`,
      [localId, b.tipo.trim(), b.evento, toneladas, sacos, kgPorSaco, custo, b.data, b.observacoes || null, req.params.id, req.usuario.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

router.delete('/:id', async (req, res) => {
  if (req.query.confirmar !== '1')
    return res.status(409).json({ erro: 'Confirme a exclusão (confirmar=1). O registro sai do estoque, mas a operação fica registrada no histórico.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [r] } = await client.query('DELETE FROM silagem WHERE id=$1 AND usuario_id=$2 RETURNING evento,tipo,quantidade_toneladas::float,data', [req.params.id, req.usuario.id]);
    if (!r) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Registro de silagem não encontrado.' }); }
    await client.query(
      `INSERT INTO historico_silagem (usuario_id,tipo,detalhes) VALUES ($1,$2,$3)`,
      [req.usuario.id, 'exclusao', `Registro excluído: ${r.evento} · ${r.tipo} · ${Number(r.quantidade_toneladas)} t em ${String(r.data).slice(0, 10)}.`]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

module.exports = router;
