const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');
const hojeSaoPaulo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

async function sincronizarLeite(client, t, uid) {
  // Nova regra (parte 13): Leite é medido pelas transações categoria Leite.
  // Nada é espelhado em tabelas auxiliares; litros são calculados na consulta.
  return null;
}

const router = express.Router();
router.use(autenticar);

function validar(b) {
  return !v.text(b.descricao,200) || !v.money(b.valor) || !v.date(b.data) || (b.vencimento && !v.date(b.vencimento)) || !['receita','despesa'].includes(b.tipo) || !['pago','pendente','cancelado'].includes(b.status) || !v.formaPagamento(b.forma_pagamento) || (b.categoria_id && !v.integer(b.categoria_id)) || (b.projeto_id != null && b.projeto_id !== '' && !v.integer(b.projeto_id)) || (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)) || (b.caixa !== undefined && b.caixa !== null && b.caixa !== '' && !v.caixaValido(b.caixa)) ? ['Dados da transação inválidos.'] : [];
}
const camposHistorico = ['id','tipo','categoria_id','descricao','valor','data','vencimento','status','forma_pagamento','caixa','observacoes','projeto_id'];
function snapshotTransacao(t) {
  return Object.fromEntries(camposHistorico.map(k => [k, t[k] ?? null]));
}
async function registrarHistorico(client, uid, id, acao, antes, depois) {
  await client.query(
    `INSERT INTO historico_transacoes (usuario_id,transacao_id,acao,antes,depois)
     VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)`,
    [uid, id, acao, antes ? JSON.stringify(snapshotTransacao(antes)) : null,
      depois ? JSON.stringify(snapshotTransacao(depois)) : null]);
}
// Parte 18 — sugestão automática de caixa pela categoria (podendo trocar antes de salvar).
// Gado / Gado de corte / Venda de Gado e rendimento do dinheiro do gado → Caixa do Gado;
// Leite, aluguéis, Café/Milho/Soja e outras receitas mensais → Caixa Recorrente.
const CATEGORIAS_CAIXA_GADO = ['gado', 'gado de corte', 'venda de gado', 'compra de gado', 'gado gordo', 'boi', 'novilha', 'rendimento'];
const CATEGORIAS_RECORRENTE = ['leite', 'aluguel', 'café', 'milho', 'soja'];
async function sugerirCaixa(uid, categoriaId) {
  if (!categoriaId || !v.integer(categoriaId)) return null;
  const { rows: [c] } = await pool.query('SELECT lower(trim(nome)) AS nome, tipo FROM categorias WHERE id=$1', [categoriaId]);
  if (!c) return null;
  if (CATEGORIAS_CAIXA_GADO.some(n => c.nome.includes(n))) return 'gado';
  if (c.tipo === 'receita' && CATEGORIAS_RECORRENTE.some(n => c.nome.includes(n))) return 'recorrente';
  if (c.tipo === 'receita' && CATEGORIAS_CAIXA_GADO.some(n => c.nome.includes(n))) return 'gado';
  return null; // demais receitas: a pessoa escolhe o caixa
}
async function validarProjeto(usuarioId, tipo, projetoId) {
  if (!projetoId) return true;
  if (tipo !== 'despesa') return false;
  const { rowCount } = await pool.query(
    'SELECT 1 FROM projetos_fazenda WHERE id=$1 AND usuario_id=$2', [projetoId, usuarioId]);
  return rowCount > 0;
}
router.get('/sugestao-caixa', async (req, res, next) => {
  try {
    if (!v.integer(req.query.categoria_id)) return res.status(400).json({ erro: 'Categoria inválida.' });
    const caixa = await sugerirCaixa(req.usuario.id, req.query.categoria_id);
    res.json({ caixa });
  } catch (e) { next(e); }
});
router.param('id', (req,res,next,id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));
router.get('/:id', async (req,res,next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM transacoes WHERE id=$1 AND usuario_id=$2', [req.params.id,req.usuario.id]);
    return rows[0] ? res.json(rows[0]) : res.status(404).json({ erro: 'Transação não encontrada.' });
  } catch(e) { next(e); }
});
router.get('/:id/historico', async (req,res,next) => {
  try {
    const { rows } = await pool.query(
      `SELECT h.id, h.transacao_id, h.usuario_id, u.nome AS autor, h.acao, h.antes, h.depois, h.criado_em
       FROM historico_transacoes h JOIN usuarios u ON u.id=h.usuario_id
       WHERE h.usuario_id=$1 AND h.transacao_id=$2
       ORDER BY h.criado_em DESC, h.id DESC LIMIT 100`, [req.usuario.id, req.params.id]);
    res.json({ historico: rows });
  } catch (e) { next(e); }
});
router.patch('/:id/pagar', async (req,res,next) => {
  try {
    const pagaEm = req.body?.paga_em === undefined ? hojeSaoPaulo() : req.body.paga_em;
    const caixa = req.body?.caixa === undefined ? undefined : req.body.caixa;
    if (!v.date(pagaEm)) return res.status(400).json({ erro: 'Data efetiva do pagamento inválida.' });
    if (caixa !== undefined && caixa !== null && caixa !== '' && !v.caixaValido(caixa)) return res.status(400).json({ erro: 'Caixa inválido.' });
    const { rows } = await pool.query(
      `WITH antiga AS MATERIALIZED (
         SELECT t.* FROM transacoes t WHERE t.id=$1 AND t.usuario_id=$2 AND t.status='pendente' FOR UPDATE
       ), atualizada AS (
         UPDATE transacoes SET status='pago', data=$3, caixa=coalesce($4,caixa), atualizado_em=now()
         WHERE id=$1 AND usuario_id=$2 AND status='pendente' RETURNING *
       ), log AS (
         INSERT INTO historico_transacoes (usuario_id,transacao_id,acao,antes,depois)
         SELECT $2, atualizada.id, 'baixada', to_jsonb(antiga), to_jsonb(atualizada)
         FROM antiga CROSS JOIN atualizada RETURNING id
       ) SELECT atualizada.* FROM atualizada CROSS JOIN log`,
      [req.params.id,req.usuario.id,pagaEm,caixa || null]);
    return rows[0] ? res.json(rows[0]) : res.status(404).json({ erro: 'Conta pendente não encontrada.' });
  } catch(e) { next(e); }
});

// GET /api/transacoes — filtros: busca, tipo, status, categoria, caixa, de, ate, pagina
router.get('/', async (req, res) => {
  try {
    const { busca, tipo, status, categoria, caixa, de, ate } = req.query;
    const pagina = Math.min(1000000, Math.max(1, parseInt(req.query.pagina) || 1));
    const porPagina = Math.max(1, Math.min(100, parseInt(req.query.porPagina) || 20));
    if ((de && !v.date(de)) || (ate && !v.date(ate)) || (categoria && !v.integer(categoria)) || (de && ate && de > ate)) return res.status(400).json({ erro: 'Filtro inválido.' });
    if (caixa && !v.caixaValido(caixa)) return res.status(400).json({ erro: 'Filtro inválido.' });
    const params = [req.usuario.id];
    let where = 't.usuario_id = $1';
    const add = v => { params.push(v); return `$${params.length}`; };
    if (busca) where += ` AND t.descricao ILIKE ${add('%' + busca + '%')}`;
    if (tipo) where += ` AND t.tipo = ${add(tipo)}`;
    if (status) where += ` AND t.status = ${add(status)}`;
    if (categoria) where += ` AND t.categoria_id = ${add(categoria)}`;
    if (caixa) where += ` AND t.caixa = ${add(caixa)}`;
    if (de) where += ` AND t.data >= ${add(de)}`;
    if (ate) where += ` AND t.data <= ${add(ate)}`;

    const { rows: totalRows } = await pool.query(`SELECT count(*)::int AS total FROM transacoes t WHERE ${where}`, params);
    const sql = `SELECT t.*, c.nome AS categoria_nome, c.cor AS categoria_cor, p.titulo AS projeto_titulo
                 FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
                 LEFT JOIN projetos_fazenda p ON p.id=t.projeto_id AND p.usuario_id=t.usuario_id
                 WHERE ${where} ORDER BY t.data DESC, t.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const { rows } = await pool.query(sql, [...params, porPagina, (pagina - 1) * porPagina]);
    res.json({ transacoes: rows, total: totalRows[0].total, pagina, porPagina });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao listar transações.' });
  }
});

// POST /api/transacoes
router.post('/', async (req, res) => {
  const erros = validar(req.body || {});
  if (erros.length) return res.status(400).json({ erro: erros.join(' ') });
  let client;
  try {
    const b = req.body;
    if (b.categoria_id) {
      const c = await pool.query('SELECT 1 FROM categorias WHERE id=$1 AND tipo=$2', [b.categoria_id,b.tipo]);
      if (!c.rowCount) return res.status(400).json({ erro: 'Categoria incompatível com o tipo.' });
    }
    const projetoId = b.projeto_id || null;
    if (!await validarProjeto(req.usuario.id, b.tipo, projetoId))
      return res.status(400).json({ erro: 'Escolha um projeto válido para uma despesa.' });
    client = await pool.connect();
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO transacoes (usuario_id, tipo, categoria_id, descricao, valor, data, vencimento, status, forma_pagamento, caixa, observacoes, projeto_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [req.usuario.id, b.tipo, b.categoria_id || null, b.descricao.trim(), Number(b.valor), b.data,
      b.vencimento || null, b.status, b.forma_pagamento || 'dinheiro', b.caixa || null, b.observacoes || null, projetoId]
    );
    const sync = await sincronizarLeite(client, rows[0], req.usuario.id);
    if (sync?.erro) { await client.query('ROLLBACK'); return res.status(400).json({ erro: sync.erro }); }
    await registrarHistorico(client, req.usuario.id, rows[0].id, 'criada', null, rows[0]);
    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    res.status(500).json({ erro: 'Erro ao criar transação.' });
  } finally { client?.release(); }
});

// PUT /api/transacoes/:id
router.put('/:id', async (req, res) => {
  const erros = validar(req.body || {});
  if (erros.length) return res.status(400).json({ erro: erros.join(' ') });
  let client;
  try {
    const b = req.body;
    if (b.categoria_id) {
      const c = await pool.query('SELECT 1 FROM categorias WHERE id=$1 AND tipo=$2', [b.categoria_id,b.tipo]);
      if (!c.rowCount) return res.status(400).json({ erro: 'Categoria incompatível com o tipo.' });
    }
    client = await pool.connect();
    await client.query('BEGIN');
    const { rows: [atual] } = await client.query(
      'SELECT * FROM transacoes WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.params.id, req.usuario.id]);
    if (!atual) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Transação não encontrada.' }); }
    const projetoId = b.projeto_id === undefined
      ? (b.tipo === 'despesa' ? atual.projeto_id : null)
      : (b.projeto_id || null);
    if (!await validarProjeto(req.usuario.id, b.tipo, projetoId))
      return res.status(400).json({ erro: 'Escolha um projeto válido para uma despesa.' });
    const { rows } = await client.query(
      `UPDATE transacoes SET tipo=$1, categoria_id=$2, descricao=$3, valor=$4, data=$5,
              vencimento=$6, status=$7, forma_pagamento=$8, caixa=$10, observacoes=$9,
              projeto_id=$11, atualizado_em=now()
       WHERE id=$12 AND usuario_id=$13 RETURNING *`,
      [b.tipo, b.categoria_id || null, b.descricao.trim(), Number(b.valor), b.data,
      b.vencimento || null, b.status, b.forma_pagamento || 'dinheiro', b.observacoes || null,
      b.caixa || null, projetoId, req.params.id, req.usuario.id]
    );
    const sync = await sincronizarLeite(client, rows[0], req.usuario.id);
    if (sync?.erro) { await client.query('ROLLBACK'); return res.status(400).json({ erro: sync.erro }); }
    await registrarHistorico(client, req.usuario.id, rows[0].id, 'alterada', atual, rows[0]);
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    res.status(500).json({ erro: 'Erro ao atualizar transação.' });
  } finally { client?.release(); }
});

// DELETE /api/transacoes/:id — excluir uma perna de transferência exclui a outra também.
router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [alvo] } = await client.query(
      'SELECT * FROM transacoes WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.params.id, req.usuario.id]);
    if (!alvo) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Transação não encontrada.' }); }
    const { rows: [par] } = await client.query(
      `SELECT t.* FROM transferencias_caixas x
       JOIN transacoes t ON t.id = CASE WHEN x.transacao_saida_id=$1 THEN x.transacao_entrada_id ELSE x.transacao_saida_id END
       WHERE x.usuario_id=$2 AND ($1 = ANY(ARRAY[x.transacao_saida_id, x.transacao_entrada_id]))`,
      [alvo.id, req.usuario.id]);
    await registrarHistorico(client, req.usuario.id, alvo.id, 'excluida', alvo, null);
    if (par) await registrarHistorico(client, req.usuario.id, par.id, 'excluida', par, null);
    await client.query('DELETE FROM transacoes WHERE id=$1 AND usuario_id=$2', [alvo.id, req.usuario.id]);
    if (par) await client.query('DELETE FROM transacoes WHERE id=$1 AND usuario_id=$2', [par.id, req.usuario.id]);
    await client.query('COMMIT');
    res.json({ ok: true, par_excluido: Boolean(par) });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    res.status(500).json({ erro: 'Erro ao excluir transação.' });
  } finally { client.release(); }
});

module.exports = router;
