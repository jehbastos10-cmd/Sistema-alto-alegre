const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');

const router = express.Router();
router.use(autenticar);
for (const method of ['get', 'post', 'delete']) {
  const original = router[method].bind(router);
  router[method] = (path, handler) => original(path, (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next));
}
router.param('id', (req, res, next, id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));

const TIPOS = ['entrada', 'venda', 'saida'];
const LOCAIS_TIPOS = ['fazenda', 'curral', 'piquete', 'outro'];
const FORMAS = v.FORMAS_PAGAMENTO;
const SEXOS = ['macho', 'femea', 'misto', 'nao_informado'];
const CATEGORIAS = ['bezerro', 'bezerra', 'novilha', 'vaca_leiteira', 'vaca_seca', 'touro', 'boi', 'outros', 'nao_informada'];
const ESPECIES = ['bovino', 'ovino'];
const OVINOS_CATEGORIAS = ['cordeiro', 'borrego', 'ovelha', 'carneiro', 'outros', 'nao_informada'];
const CATEGORIAS_POR_ESPECIE = { bovino: CATEGORIAS, ovino: OVINOS_CATEGORIAS };

async function categoriaGado(client) {
  const { rows } = await client.query(
    `INSERT INTO categorias (nome,tipo,cor) VALUES ('Venda de Gado','receita','#6d4c41')
     ON CONFLICT (nome,tipo) DO UPDATE SET nome=categorias.nome RETURNING id`);
  return rows[0].id;
}
async function categoriaCompraGado(client) {
  const { rows } = await client.query(
    `INSERT INTO categorias (nome,tipo,cor) VALUES ('Compra de Gado','despesa','#8d6e63')
     ON CONFLICT (nome,tipo) DO UPDATE SET nome=categorias.nome RETURNING id`);
  return rows[0].id;
}

// GET /api/gado — rebanho consolidado + movimentações (todas; o frontend filtra por ano)
router.get('/', async (req, res) => {
  const uid = req.usuario.id;
  const [{ rows: movs }, { rows: locais }] = await Promise.all([
    pool.query(
      `SELECT m.*, (t.id IS NOT NULL) AS tem_transacao, l.nome AS local_nome
       FROM mov_gado m LEFT JOIN transacoes t ON t.id = m.transacao_id
       LEFT JOIN locais_rebanho l ON l.id = m.local_id
       WHERE m.usuario_id=$1 ORDER BY m.data DESC, m.id DESC`, [uid]),
    pool.query('SELECT * FROM locais_rebanho WHERE usuario_id=$1 ORDER BY nome', [uid])
  ]);
  const rebanho = { cabecas: 0, entradas: 0, saidas: 0, vendas_qtd: 0, vendas_valor: 0, compras_valor: 0 };
  const porEspecie = { bovino: 0, ovino: 0 };
  const porLocal = new Map();
  for (const l of locais) porLocal.set(l.id, { id: l.id, nome: l.nome, tipo: l.tipo, cabecas: 0 });
  for (const m of movs) {
    const sinal = m.tipo === 'entrada' ? 1 : -1;
    if (m.tipo === 'entrada') { rebanho.cabecas += m.quantidade; rebanho.entradas += m.quantidade; }
    else {
      rebanho.cabecas -= m.quantidade; rebanho.saidas += m.quantidade;
      if (m.tipo === 'venda') { rebanho.vendas_qtd += m.quantidade; rebanho.vendas_valor += Number(m.valor); }
    }
    if (m.local_id && porLocal.has(m.local_id)) porLocal.get(m.local_id).cabecas += sinal * m.quantidade;
    const esp = m.especie === 'ovino' ? 'ovino' : 'bovino';
    porEspecie[esp] += sinal * m.quantidade;
  }
  res.json({ movimentos: movs, locais, rebanho, por_especie: porEspecie, por_local: [...porLocal.values()] });
});

// POST /api/gado — registra movimento de rebanho
// entrada: aumenta cabeças (valor > 0 lança despesa "Compra de Gado")
// venda: diminui cabeças + receita nos relatórios | saída: morte/consumo, sem financeiro
router.post('/', async (req, res) => {
  const b = req.body || {};
  const valor = Number(b.valor) || 0;
  if (!TIPOS.includes(b.tipo) || !v.text(b.descricao, 200) || !v.integer(b.quantidade, 1) || !v.date(b.data) ||
    (b.sexo !== undefined && !SEXOS.includes(b.sexo)) ||
    (!ESPECIES.includes(b.especie || 'bovino')) ||
    (b.categoria !== undefined && !CATEGORIAS_POR_ESPECIE[b.especie || 'bovino'].includes(b.categoria)) ||
    (b.peso_medio_arrobas !== undefined && b.peso_medio_arrobas !== '' && !(Number(b.peso_medio_arrobas) >= 0)) ||
    (valor > 0 && !v.money(valor)) ||
    (b.parceiro != null && b.parceiro !== '' && !v.text(b.parceiro, 120)) ||
    (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)) ||
    (b.forma_pagamento && !FORMAS.includes(b.forma_pagamento)) ||
    (b.local_id != null && b.local_id !== '' && !v.integer(b.local_id)))
    return res.status(400).json({ erro: 'Dados do movimento inválidos.' });
  if (b.tipo === 'venda' && !(valor > 0)) return res.status(400).json({ erro: 'Informe o valor recebido na venda.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const chave = req.get('Idempotency-Key');
    if (chave && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chave)) {
      await client.query('ROLLBACK'); return res.status(400).json({ erro: 'Chave de operação inválida.' });
    }
    if (chave) {
      await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [req.usuario.id, chave]);
      const { rows: [existente] } = await client.query('SELECT * FROM mov_gado WHERE usuario_id=$1 AND chave_idempotencia=$2', [req.usuario.id, chave]);
      if (existente) {
        const mesmoPedido = existente.tipo === b.tipo && existente.descricao === b.descricao.trim() &&
          Number(existente.quantidade) === Number(b.quantidade) && Number(existente.valor) === valor &&
          String(existente.data).slice(0, 10) === b.data;
        if (!mesmoPedido) { await client.query('ROLLBACK'); return res.status(409).json({ erro: 'Chave já utilizada em outro movimento.' }); }
        await client.query('COMMIT'); return res.status(200).json(existente);
      }
    }
    // Trava de saldo: impede venda/saída maior que o rebanho disponível (geral ou por local).
    await client.query('SELECT pg_advisory_xact_lock($1, 48128)', [req.usuario.id]);
    const escopoParams = b.local_id ? [req.usuario.id, Number(b.local_id)] : [req.usuario.id];
    const { rows: [saldo] } = await client.query(
      `SELECT coalesce(sum(CASE WHEN tipo='entrada' THEN quantidade ELSE -quantidade END),0)::int AS disponivel
       FROM mov_gado WHERE usuario_id=$1 AND local_id ${b.local_id ? '=$3' : 'IS NULL'}`, escopoParams);
    if (['venda', 'saida'].includes(b.tipo) && Number(saldo.disponivel) < Number(b.quantidade)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Quantidade maior que o rebanho disponível nesse escopo.', disponivel: Number(saldo.disponivel) });
    }
    let transacaoId = null;
    if (b.tipo === 'venda' && valor > 0) {
      const catId = await categoriaGado(client);
      const { rows: [t] } = await client.query(
        `INSERT INTO transacoes (usuario_id,tipo,categoria_id,descricao,valor,data,status,forma_pagamento,observacoes)
         VALUES ($1,'receita',$2,$3,$4,$5,'pago',$6,$7) RETURNING id`,
        [req.usuario.id, catId, b.descricao.trim(), valor, b.data, b.forma_pagamento || 'dinheiro', b.observacoes || null]);
      transacaoId = t.id;
    } else if (b.tipo === 'entrada' && valor > 0) {
      const catId = await categoriaCompraGado(client);
      const { rows: [t] } = await client.query(
        `INSERT INTO transacoes (usuario_id,tipo,categoria_id,descricao,valor,data,status,forma_pagamento,observacoes)
         VALUES ($1,'despesa',$2,$3,$4,$5,'pago',$6,$7) RETURNING id`,
        [req.usuario.id, catId, `${b.descricao.trim()} (compra de gado)`, valor, b.data, b.forma_pagamento || 'dinheiro', b.observacoes || null]);
      transacaoId = t.id;
    }
    let localId = null;
  if (b.local_id) {
    const { rows: [l] } = await client.query('SELECT id FROM locais_rebanho WHERE id=$1 AND usuario_id=$2', [b.local_id, req.usuario.id]);
    if (!l) { await client.query('ROLLBACK'); return res.status(400).json({ erro: 'Local inválido.' }); }
    localId = l.id;
  }
  const { rows: [m] } = await client.query(
      `INSERT INTO mov_gado (usuario_id,transacao_id,tipo,descricao,quantidade,peso_medio_arrobas,valor,parceiro,data,observacoes,local_id,sexo,categoria,chave_idempotencia,especie)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [req.usuario.id, transacaoId, b.tipo, b.descricao.trim(), Number(b.quantidade),
      b.peso_medio_arrobas ? Number(b.peso_medio_arrobas) : null,
      valor, b.parceiro || null, b.data, b.observacoes || null, localId,
      b.sexo || 'nao_informado', b.categoria || 'nao_informada', chave || null, b.especie || 'bovino']);
    await client.query('COMMIT');
    res.status(201).json(m);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

// ---------- Locais (fazendas/currais) ----------
router.post('/locais', async (req, res) => {
  const b = req.body || {};
  if (!v.text(b.nome, 120)) return res.status(400).json({ erro: 'Nome do local inválido.' });
  const tipo = LOCAIS_TIPOS.includes(b.tipo) ? b.tipo : 'fazenda';
  try {
    const { rows } = await pool.query(
      'INSERT INTO locais_rebanho (usuario_id, nome, tipo) VALUES ($1,$2,$3) RETURNING *',
      [req.usuario.id, b.nome.trim(), tipo]);
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ erro: 'Já existe um local com esse nome.' });
    throw e;
  }
});

router.delete('/locais/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM locais_rebanho WHERE id=$1 AND usuario_id=$2', [req.params.id, req.usuario.id]);
  if (!rowCount) return res.status(404).json({ erro: 'Local não encontrado.' });
  res.json({ ok: true });
});

// DELETE /api/gado/:id — remove o movimento e a transação financeira vinculada (se houver)
router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('DELETE FROM mov_gado WHERE id=$1 AND usuario_id=$2 RETURNING transacao_id', [req.params.id, req.usuario.id]);
    if (!rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Movimento não encontrado.' }); }
    if (rows[0].transacao_id) await client.query('DELETE FROM transacoes WHERE id=$1 AND usuario_id=$2', [rows[0].transacao_id, req.usuario.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

module.exports = router;
