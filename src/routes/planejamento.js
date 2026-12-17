const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');

const router = express.Router();
router.use(autenticar);
// Express 4 não encaminha rejeições de promises automaticamente.
for (const method of ['get','post','put','delete']) {
  const original = router[method].bind(router);
  router[method] = (path, handler) => original(path, (req,res,next) => Promise.resolve().then(() => handler(req,res,next)).catch(next));
}
router.param('id', (req,res,next,id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));
router.use((req,res,next) => {
  try { if (req.query.ano !== undefined || req.query.mes !== undefined) v.period(req.query); }
  catch(e) { return res.status(400).json({ erro: 'Período inválido.' }); }
  if (!['POST','PUT'].includes(req.method)) return next();
  const b = req.body || {};
  const invalid =
    (b.categoria_id != null && b.categoria_id !== '' && !v.integer(b.categoria_id)) ||
    (b.prazo && !v.date(b.prazo)) || (b.data_prevista !== undefined && !v.date(b.data_prevista)) ||
    (b.descricao !== undefined && !v.text(b.descricao,200)) || (b.titulo !== undefined && !v.text(b.titulo,120)) ||
    (b.nome !== undefined && !v.text(b.nome,80)) ||
    (b.tipo !== undefined && !['receita','despesa'].includes(b.tipo)) ||
    (b.cor !== undefined && !/^#[0-9a-f]{6}$/i.test(b.cor)) ||
    (b.valor !== undefined && !v.money(b.valor)) || (b.valor_alvo !== undefined && !v.money(b.valor_alvo)) ||
    (b.valor_atual !== undefined && !v.money(b.valor_atual,true)) || (b.valor_limite !== undefined && !v.money(b.valor_limite,true)) ||
    (b.mes !== undefined && !v.integer(b.mes,1,12)) || (b.ano !== undefined && !v.integer(b.ano,1900,9998)) ||
    (b.concluida !== undefined && typeof b.concluida !== 'boolean');
  return invalid ? res.status(400).json({ erro: 'Dados inválidos.' }) : next();
});
router.use(async (req,res,next) => {
  try {
    const id = req.body?.categoria_id;
    if (id && !req.path.startsWith('/categorias')) {
      const { rowCount } = await pool.query("SELECT 1 FROM categorias WHERE id=$1 AND tipo='despesa'", [id]);
      if (!rowCount) return res.status(400).json({ erro: 'Escolha uma categoria de despesa.' });
    }
    next();
  } catch(e) { next(e); }
});

// ---------- Categorias ----------
router.get('/categorias', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM categorias ORDER BY sistema DESC, tipo, nome');
  res.json(rows);
});

router.post('/categorias', async (req, res) => {
  const { nome, tipo, cor } = req.body || {};
  if (!v.text(nome,80) || !['receita', 'despesa'].includes(tipo)) return res.status(400).json({ erro: 'Dados inválidos.' });
  try {
    const { rows } = await pool.query(
      'INSERT INTO categorias (nome, tipo, cor) VALUES ($1,$2,$3) ON CONFLICT (nome,tipo) DO NOTHING RETURNING *',
      [nome.trim(), tipo, cor || '#2e7d32']);
    if (!rows[0]) return res.status(409).json({ erro: 'Categoria já existente.' });
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ erro: 'Erro ao criar categoria.' }); }
});

// ---------- Orçamentos ----------
// Update and delete category records.
router.put('/categorias/:id', async (req, res) => {
  const { nome, tipo, cor } = req.body || {};
  const { rows: [protegida] } = await pool.query('SELECT 1 FROM categorias WHERE id=$1 AND sistema=true', [req.params.id]);
  if (protegida) return res.status(409).json({ erro: 'A categoria Leite é fixa e não pode ser renomeada.' });
  if (!v.text(nome,80) || (tipo !== undefined && !['receita','despesa'].includes(tipo)) ||
      (cor !== undefined && !/^#[0-9a-f]{6}$/i.test(cor)))
    return res.status(400).json({ erro: 'Informe nome, tipo e cor válidos.' });
  try {
    if (tipo !== undefined) {
      const { rows: [atual] } = await pool.query('SELECT tipo FROM categorias WHERE id=$1', [req.params.id]);
      if (!atual) return res.status(404).json({ erro: 'Categoria não encontrada.' });
      if (atual.tipo !== tipo) {
        const { rowCount } = await pool.query(
          `SELECT 1 FROM transacoes WHERE categoria_id=$1
           UNION ALL SELECT 1 FROM orcamentos WHERE categoria_id=$1
           UNION ALL SELECT 1 FROM despesas_projetadas WHERE categoria_id=$1 LIMIT 1`, [req.params.id]);
        if (rowCount) return res.status(409).json({ erro: 'Não é possível mudar o tipo de uma categoria vinculada a movimentações ou planejamento.' });
      }
    }
    const { rows } = await pool.query(
      `UPDATE categorias SET nome=$1, tipo=coalesce($2,tipo), cor=coalesce($3,cor)
       WHERE id=$4 RETURNING *`,
      [nome.trim(), tipo || null, cor || null, req.params.id]);
    if (!rows[0]) return res.status(404).json({ erro: 'Categoria não encontrada.' });
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ erro: 'Já existe uma categoria com esse nome neste tipo.' });
    res.status(500).json({ erro: 'Erro ao atualizar categoria.' });
  }
});

router.delete('/categorias/:id', async (req, res) => {
  const { rows: [protegida] } = await pool.query('SELECT 1 FROM categorias WHERE id=$1 AND sistema=true', [req.params.id]);
  if (protegida) return res.status(409).json({ erro: 'A categoria Leite é fixa e não pode ser excluída.' });
  const { rowCount } = await pool.query('DELETE FROM categorias WHERE id=$1', [req.params.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Categoria não encontrada.' });
  res.json({ ok: true });
});

router.get('/orcamentos', async (req, res) => {
  const hoje = new Date();
  const ano = parseInt(req.query.ano) || hoje.getFullYear();
  const mes = parseInt(req.query.mes) || hoje.getMonth() + 1;
  const { rows } = await pool.query(
    `SELECT o.*, c.nome AS categoria_nome, c.cor,
            coalesce((SELECT sum(t.valor) FROM transacoes t
              WHERE t.usuario_id=o.usuario_id AND t.categoria_id=o.categoria_id
                AND t.tipo='despesa' AND t.status='pago'
                AND date_trunc('month',t.data)=make_date(o.ano,o.mes,1)),0)::float AS gasto
     FROM orcamentos o JOIN categorias c ON c.id=o.categoria_id
     WHERE o.usuario_id=$1 AND o.ano=$2 AND o.mes=$3 ORDER BY c.nome`, [req.usuario.id, ano, mes]);
  res.json(rows);
});

router.post('/orcamentos', async (req, res) => {
  const { categoria_id, ano, mes, valor_limite } = req.body || {};
  if (!categoria_id || !ano || !mes || !(Number(valor_limite) >= 0)) return res.status(400).json({ erro: 'Dados inválidos.' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO orcamentos (usuario_id,categoria_id,ano,mes,valor_limite) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (usuario_id,categoria_id,ano,mes) DO UPDATE SET valor_limite=EXCLUDED.valor_limite RETURNING *`,
      [req.usuario.id, categoria_id, ano, mes, Number(valor_limite)]);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ erro: 'Erro ao salvar orçamento.' }); }
});

router.delete('/orcamentos/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM orcamentos WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Orçamento não encontrado.' });
  res.json({ ok: true });
});

// ---------- Metas ----------
router.get('/metas', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM metas WHERE usuario_id=$1 ORDER BY concluida, prazo NULLS LAST', [req.usuario.id]);
  res.json(rows);
});

router.post('/metas', async (req, res) => {
  const { titulo, valor_alvo, valor_atual, prazo } = req.body || {};
  if (!v.text(titulo,120) || !(Number(valor_alvo) > 0)) return res.status(400).json({ erro: 'Informe título e valor da meta.' });
  const { rows } = await pool.query(
    'INSERT INTO metas (usuario_id,titulo,valor_alvo,valor_atual,prazo,concluida) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [req.usuario.id, titulo.trim(), Number(valor_alvo), Number(valor_atual) || 0, prazo || null, Number(valor_atual || 0) >= Number(valor_alvo)]);
  res.status(201).json(rows[0]);
});

// POST /planejamento/metas/:id/aportar — soma atômica no valor atual (evita corrida entre abas)
router.post('/metas/:id/aportar', async (req, res) => {
  const valor = Number(req.body?.valor);
  if (!(valor > 0) || !v.money(valor)) return res.status(400).json({ erro: 'Informe um valor de aporte válido.' });
  const { rows } = await pool.query(
    `UPDATE metas SET valor_atual = valor_atual + $1,
            concluida = (valor_atual + $1) >= valor_alvo
      WHERE id=$2 AND usuario_id=$3 RETURNING *`,
    [valor, req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Meta não encontrada.' });
  res.json(rows[0]);
});

router.put('/metas/:id', async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `UPDATE metas SET titulo=coalesce($1,titulo), valor_alvo=coalesce($2,valor_alvo),
       valor_atual=coalesce($3,valor_atual), prazo=coalesce($4,prazo),
       concluida=coalesce($5,concluida)
     WHERE id=$6 AND usuario_id=$7 RETURNING *`,
    [b.titulo, b.valor_alvo ? Number(b.valor_alvo) : null, b.valor_atual !== undefined ? Number(b.valor_atual) : null,
    b.prazo, b.concluida, req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Meta não encontrada.' });
  res.json(rows[0]);
});

router.delete('/metas/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM metas WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Meta não encontrada.' });
  res.json({ ok: true });
});

// ---------- Despesas projetadas ----------
router.get('/projetadas', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT d.*, c.nome AS categoria_nome FROM despesas_projetadas d
     LEFT JOIN categorias c ON c.id=d.categoria_id
     WHERE d.usuario_id=$1 ORDER BY d.data_prevista`, [req.usuario.id]);
  res.json(rows);
});

router.post('/projetadas', async (req, res) => {
  const { descricao, valor, data_prevista, categoria_id } = req.body || {};
  if (!v.text(descricao,200) || !(Number(valor) > 0) || !data_prevista) return res.status(400).json({ erro: 'Dados inválidos.' });
  const { rows } = await pool.query(
    'INSERT INTO despesas_projetadas (usuario_id,descricao,valor,data_prevista,categoria_id) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [req.usuario.id, descricao.trim(), Number(valor), data_prevista, categoria_id || null]);
  res.status(201).json(rows[0]);
});

router.post('/projetadas/:id/realizar', async (req,res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [p] } = await client.query('SELECT * FROM despesas_projetadas WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.params.id,req.usuario.id]);
    if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Projeção não encontrada.' }); }
    const { rows: [t] } = await client.query("INSERT INTO transacoes (usuario_id,tipo,categoria_id,descricao,valor,data,vencimento,status,forma_pagamento,caixa) VALUES ($1,'despesa',$2,$3,$4,CURRENT_DATE,$5,'pago','dinheiro',$6) RETURNING *", [req.usuario.id,p.categoria_id,p.descricao,p.valor,p.data_prevista,req.body?.caixa || null]);
    await client.query('DELETE FROM despesas_projetadas WHERE id=$1', [p.id]);
    await client.query('COMMIT'); res.status(201).json(t);
  } catch(e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});
router.delete('/projetadas/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM despesas_projetadas WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Despesa projetada não encontrada.' });
  res.json({ ok: true });
});

// ---------- Planejamento geral da fazenda ----------
router.get('/projetos', async (req, res) => {
  const { rows: projetos } = await pool.query(
    `SELECT p.id, p.titulo, p.descricao, p.orcamento_estimado::float AS orcamento_estimado,
            p.prazo, p.criado_em, COUNT(e.id)::int AS total_etapas,
            (COUNT(e.id) FILTER (WHERE e.concluida))::int AS etapas_concluidas,
            coalesce(sum(e.custo_estimado),0)::float AS custo_etapas,
            coalesce((SELECT sum(t.valor) FROM transacoes t
                      WHERE t.projeto_id=p.id AND t.usuario_id=p.usuario_id
                        AND t.tipo='despesa' AND t.status='pago'),0)::float AS gasto_realizado,
            coalesce((SELECT sum(t.valor) FROM transacoes t
                      WHERE t.projeto_id=p.id AND t.usuario_id=p.usuario_id
                        AND t.tipo='despesa' AND t.status='pendente'),0)::float AS gasto_pendente
     FROM projetos_fazenda p
     LEFT JOIN etapas_projeto e ON e.projeto_id=p.id
     WHERE p.usuario_id=$1
     GROUP BY p.id
     ORDER BY p.prazo NULLS LAST, p.id DESC`, [req.usuario.id]);
  const { rows: etapas } = await pool.query(
    `SELECT e.id, e.projeto_id, e.titulo, e.custo_estimado::float AS custo_estimado,
            e.prazo, e.concluida
     FROM etapas_projeto e JOIN projetos_fazenda p ON p.id=e.projeto_id
     WHERE p.usuario_id=$1
     ORDER BY e.prazo NULLS LAST, e.id`, [req.usuario.id]);
  const porId = new Map(projetos.map(projeto => [projeto.id, { ...projeto, etapas: [] }]));
  for (const etapa of etapas) porId.get(etapa.projeto_id)?.etapas.push(etapa);
  res.json([...porId.values()]);
});

router.post('/projetos', async (req, res) => {
  const { titulo, descricao, orcamento_estimado, prazo } = req.body || {};
  const orcamento = orcamento_estimado === undefined ? 0 : orcamento_estimado;
  if (!v.text(titulo,120) || (descricao != null && !v.text(descricao,200)) ||
      !v.money(orcamento,true) || (prazo && !v.date(prazo)))
    return res.status(400).json({ erro: 'Informe um título, orçamento e prazo válidos.' });
  const { rows } = await pool.query(
    `INSERT INTO projetos_fazenda (usuario_id,titulo,descricao,orcamento_estimado,prazo)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id,titulo,descricao,orcamento_estimado::float AS orcamento_estimado,prazo,criado_em`,
    [req.usuario.id, titulo.trim(), descricao?.trim() || null, Number(orcamento), prazo || null]);
  res.status(201).json({ ...rows[0], total_etapas: 0, etapas_concluidas: 0, custo_etapas: 0, etapas: [] });
});

router.post('/projetos/:id/etapas', async (req, res) => {
  const { titulo, custo_estimado, prazo } = req.body || {};
  const custo = custo_estimado === undefined ? 0 : custo_estimado;
  if (!v.text(titulo,120) || !v.money(custo,true) || (prazo && !v.date(prazo)))
    return res.status(400).json({ erro: 'Informe uma etapa, custo e prazo válidos.' });
  const { rows } = await pool.query(
    `INSERT INTO etapas_projeto (projeto_id,titulo,custo_estimado,prazo)
     SELECT p.id,$2,$3,$4 FROM projetos_fazenda p
     WHERE p.id=$1 AND p.usuario_id=$5
     RETURNING id,projeto_id,titulo,custo_estimado::float AS custo_estimado,prazo,concluida`,
    [req.params.id, titulo.trim(), Number(custo), prazo || null, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Projeto não encontrado.' });
  res.status(201).json(rows[0]);
});

router.put('/projetos/etapas/:id', async (req, res) => {
  const { concluida } = req.body || {};
  if (typeof concluida !== 'boolean') return res.status(400).json({ erro: 'Informe o status da etapa.' });
  const { rows } = await pool.query(
    `UPDATE etapas_projeto e SET concluida=$1
     FROM projetos_fazenda p
     WHERE e.projeto_id=p.id AND e.id=$2 AND p.usuario_id=$3
     RETURNING e.id,e.projeto_id,e.titulo,e.custo_estimado::float AS custo_estimado,e.prazo,e.concluida`,
    [concluida, req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Etapa não encontrada.' });
  res.json(rows[0]);
});

router.delete('/projetos/etapas/:id', async (req, res) => {
  const { rowCount } = await pool.query(
    `DELETE FROM etapas_projeto e USING projetos_fazenda p
     WHERE e.projeto_id=p.id AND e.id=$1 AND p.usuario_id=$2`,
    [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Etapa não encontrada.' });
  res.json({ ok: true });
});

router.delete('/projetos/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM projetos_fazenda WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Projeto não encontrado.' });
  res.json({ ok: true });
});

module.exports = router;
