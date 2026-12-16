const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');

const router = express.Router();
router.use(autenticar);
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  const original = router[method].bind(router);
  router[method] = (path, handler) => original(path, (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next));
}
router.param('id', (req, res, next, id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));

const TIPOS_EQUIPAMENTO = ['maquina', 'veiculo', 'poco', 'irrigacao', 'outro'];
const TIPOS_MANUTENCAO = ['preventiva', 'corretiva', 'inspecao', 'outro'];
const STATUSES = ['agendada', 'concluida'];
const opcional = valor => valor == null || valor === '' ? null : valor;
const decimalOpcionalValido = valor => valor == null || valor === '' || v.money(valor, true);
const textoOpcionalValido = (valor, max) => valor == null || valor === '' || v.text(valor, max);

function equipamentoValido(b) {
  return v.text(b.nome, 120) && TIPOS_EQUIPAMENTO.includes(b.tipo) &&
    textoOpcionalValido(b.marca_modelo, 120) &&
    textoOpcionalValido(b.identificacao, 60) &&
    decimalOpcionalValido(b.horimetro_atual) &&
    (b.observacoes == null || typeof b.observacoes === 'string' && b.observacoes.length <= 5000);
}

router.get('/', async (req, res) => {
  const [equipamentos, manutencoes] = await Promise.all([
    pool.query(
      `SELECT id, nome, tipo, marca_modelo, identificacao, horimetro_atual::float AS horimetro_atual,
              observacoes, ativo, criado_em
       FROM equipamentos WHERE usuario_id=$1 ORDER BY ativo DESC, nome`, [req.usuario.id]),
    pool.query(
      `SELECT m.id, m.equipamento_id, e.nome AS equipamento_nome, e.tipo AS equipamento_tipo,
              e.ativo AS equipamento_ativo, e.horimetro_atual::float AS horimetro_atual,
              m.titulo, m.tipo, m.data_prevista, m.horimetro_previsto::float AS horimetro_previsto,
              m.status, m.data_realizada, m.custo::float AS custo,
              m.horimetro_real::float AS horimetro_real, m.observacoes
       FROM manutencoes_equipamentos m
       JOIN equipamentos e ON e.id=m.equipamento_id AND e.usuario_id=m.usuario_id
       WHERE m.usuario_id=$1
       ORDER BY (m.status='agendada') DESC, m.data_prevista NULLS LAST, m.id DESC`, [req.usuario.id])
  ]);
  res.json({ equipamentos: equipamentos.rows, manutencoes: manutencoes.rows });
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  if (!equipamentoValido(b)) return res.status(400).json({ erro: 'Informe nome, tipo e dados válidos do equipamento.' });
  const { rows } = await pool.query(
    `INSERT INTO equipamentos (usuario_id,nome,tipo,marca_modelo,identificacao,horimetro_atual,observacoes)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id,nome,tipo,marca_modelo,identificacao,horimetro_atual::float AS horimetro_atual,observacoes,ativo,criado_em`,
    [req.usuario.id, b.nome.trim(), b.tipo, opcional(b.marca_modelo)?.trim() || null,
      opcional(b.identificacao)?.trim() || null, opcional(b.horimetro_atual), opcional(b.observacoes)?.trim() || null]);
  res.status(201).json(rows[0]);
});

router.put('/:id', async (req, res) => {
  const b = req.body || {};
  if (!equipamentoValido(b)) return res.status(400).json({ erro: 'Informe nome, tipo e dados válidos do equipamento.' });
  const { rows } = await pool.query(
    `UPDATE equipamentos SET nome=$1,tipo=$2,marca_modelo=$3,identificacao=$4,horimetro_atual=$5,observacoes=$6
     WHERE id=$7 AND usuario_id=$8
     RETURNING id,nome,tipo,marca_modelo,identificacao,horimetro_atual::float AS horimetro_atual,observacoes,ativo,criado_em`,
    [b.nome.trim(), b.tipo, opcional(b.marca_modelo)?.trim() || null,
      opcional(b.identificacao)?.trim() || null, opcional(b.horimetro_atual), opcional(b.observacoes)?.trim() || null,
      req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Equipamento não encontrado.' });
  res.json(rows[0]);
});

router.patch('/:id/horimetro', async (req, res) => {
  const valor = req.body?.horimetro_atual;
  if (!v.money(valor, true)) return res.status(400).json({ erro: 'Informe um horímetro atual válido.' });
  const { rows } = await pool.query(
    `UPDATE equipamentos SET horimetro_atual=$1
     WHERE id=$2 AND usuario_id=$3 AND ativo=true
     RETURNING id,horimetro_atual::float AS horimetro_atual`,
    [valor, req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Equipamento ativo não encontrado.' });
  res.json(rows[0]);
});

router.patch('/:id/arquivar', async (req, res) => {
  const { rows } = await pool.query(
    'UPDATE equipamentos SET ativo=false WHERE id=$1 AND usuario_id=$2 AND ativo=true RETURNING id,ativo',
    [req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Equipamento ativo não encontrado.' });
  res.json(rows[0]);
});

router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [equipamento] } = await client.query(
      'DELETE FROM equipamentos WHERE id=$1 AND usuario_id=$2 AND ativo=false RETURNING id',
      [req.params.id, req.usuario.id]);
    if (!equipamento) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Somente equipamentos arquivados podem ser excluídos. Arquive primeiro para remover da lista.' });
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

router.post('/manutencoes', async (req, res) => {
  const b = req.body || {};
  const status = b.status || 'agendada';
  const dataPrevista = opcional(b.data_prevista);
  const dataRealizada = opcional(b.data_realizada);
  const horimetroPrevisto = opcional(b.horimetro_previsto);
  const horimetroReal = opcional(b.horimetro_real);
  const custo = b.custo === undefined || b.custo === '' ? 0 : b.custo;
  if (!v.integer(b.equipamento_id) || !v.text(b.titulo, 160) ||
      !TIPOS_MANUTENCAO.includes(b.tipo) || !STATUSES.includes(status) ||
      (dataPrevista && !v.date(dataPrevista)) || (dataRealizada && !v.date(dataRealizada)) ||
      !decimalOpcionalValido(horimetroPrevisto) || !decimalOpcionalValido(horimetroReal) ||
      !v.money(custo, true) ||
      (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000)) ||
      (status === 'agendada' && (!dataPrevista && !horimetroPrevisto || dataRealizada || horimetroReal || Number(custo) !== 0)) ||
      (status === 'concluida' && !dataRealizada))
    return res.status(400).json({ erro: 'Informe equipamento, serviço, prazo ou horímetro e valores válidos.' });

  if (status === 'concluida') {
    const { rows: [hoje] } = await pool.query("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS data");
    if (dataRealizada > hoje.data) return res.status(400).json({ erro: 'A data da manutenção não pode estar no futuro.' });
  }
  const client = await pool.connect();
  let emTransacao = false;
  try {
    await client.query('BEGIN');
    emTransacao = true;
    const { rows: equipamento } = await client.query(
      'SELECT id FROM equipamentos WHERE id=$1 AND usuario_id=$2 AND ativo=true FOR UPDATE',
      [b.equipamento_id, req.usuario.id]);
    if (!equipamento[0]) {
      await client.query('ROLLBACK');
      emTransacao = false;
      return res.status(404).json({ erro: 'Equipamento ativo não encontrado.' });
    }
    const { rows: [manutencao] } = await client.query(
      `INSERT INTO manutencoes_equipamentos
         (usuario_id,equipamento_id,titulo,tipo,data_prevista,horimetro_previsto,status,data_realizada,custo,horimetro_real,observacoes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id,equipamento_id,titulo,tipo,data_prevista,horimetro_previsto::float AS horimetro_previsto,
                 status,data_realizada,custo::float AS custo,horimetro_real::float AS horimetro_real,observacoes`,
      [req.usuario.id, b.equipamento_id, b.titulo.trim(), b.tipo, dataPrevista, horimetroPrevisto, status,
        dataRealizada, Number(custo), horimetroReal, opcional(b.observacoes)?.trim() || null]);
    if (status === 'concluida' && horimetroReal != null) {
      await client.query(
        'UPDATE equipamentos SET horimetro_atual=$1 WHERE id=$2 AND usuario_id=$3',
        [horimetroReal, b.equipamento_id, req.usuario.id]);
    }
    await client.query('COMMIT');
    emTransacao = false;
    res.status(201).json(manutencao);
  } catch (e) {
    if (emTransacao) await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

router.put('/manutencoes/:id', async (req, res) => {
  const b = req.body || {};
  if (!v.integer(b.equipamento_id) || !v.text(b.titulo, 160) || !TIPOS_MANUTENCAO.includes(b.tipo))
    return res.status(400).json({ erro: 'Informe equipamento, serviço e tipo válidos.' });
  if (b.status || b.data_realizada || b.custo !== undefined || b.horimetro_real !== undefined)
    return res.status(400).json({ erro: 'A edição não altera status nem dados de conclusão.' });
  const { rows } = await pool.query(
    `UPDATE manutencoes_equipamentos m SET equipamento_id=$1, titulo=$2, tipo=$3, data_prevista=$4, horimetro_previsto=$5, observacoes=$6
     FROM equipamentos e
     WHERE m.id=$7 AND m.usuario_id=$8 AND m.equipamento_id=e.id AND e.usuario_id=m.usuario_id AND m.status='agendada' AND e.ativo
     RETURNING m.id`,
    [b.equipamento_id, b.titulo.trim(), b.tipo, opcional(b.data_prevista), opcional(b.horimetro_previsto), opcional(b.observacoes)?.trim() || null, req.params.id, req.usuario.id]);
  if (!rows[0]) return res.status(409).json({ erro: 'Somente manutenções agendadas de equipamentos ativos podem ser editadas.' });
  res.json({ ok: true });
});

router.put('/manutencoes/:id/concluir', async (req, res) => {
  const b = req.body || {};
  const horimetroReal = opcional(b.horimetro_real);
  if (!v.money(b.custo_real, true) || !decimalOpcionalValido(horimetroReal) ||
      (b.data_realizada !== undefined && !v.date(b.data_realizada)))
    return res.status(400).json({ erro: 'Informe custo, horímetro e data de conclusão válidos.' });

  const client = await pool.connect();
  let emTransacao = false;
  try {
    await client.query('BEGIN');
    emTransacao = true;
    const { rows: [manutencao] } = await client.query(
      `SELECT m.id,m.equipamento_id,m.status
       FROM manutencoes_equipamentos m
       JOIN equipamentos e ON e.id=m.equipamento_id AND e.usuario_id=m.usuario_id
       WHERE m.id=$1 AND m.usuario_id=$2
       FOR UPDATE OF m,e`, [req.params.id, req.usuario.id]);
    if (!manutencao) {
      await client.query('ROLLBACK');
      emTransacao = false;
      return res.status(404).json({ erro: 'Manutenção não encontrada.' });
    }
    if (manutencao.status !== 'agendada') {
      await client.query('ROLLBACK');
      emTransacao = false;
      return res.status(409).json({ erro: 'Esta manutenção já foi concluída.' });
    }
    const { rows: [hoje] } = await client.query("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS data");
    const dataRealizada = b.data_realizada || hoje.data;
    if (dataRealizada > hoje.data) {
      await client.query('ROLLBACK');
      emTransacao = false;
      return res.status(400).json({ erro: 'A data da manutenção não pode estar no futuro.' });
    }
    const { rows: [concluida] } = await client.query(
      `UPDATE manutencoes_equipamentos
       SET status='concluida',data_realizada=$1,custo=$2,horimetro_real=$3
       WHERE id=$4 AND usuario_id=$5
       RETURNING id,equipamento_id,titulo,tipo,data_prevista,horimetro_previsto::float AS horimetro_previsto,
                 status,data_realizada,custo::float AS custo,horimetro_real::float AS horimetro_real,observacoes`,
      [dataRealizada, Number(b.custo_real), horimetroReal, req.params.id, req.usuario.id]);
    if (horimetroReal != null) {
      await client.query(
        'UPDATE equipamentos SET horimetro_atual=$1 WHERE id=$2 AND usuario_id=$3',
        [horimetroReal, manutencao.equipamento_id, req.usuario.id]);
    }
    await client.query('COMMIT');
    emTransacao = false;
    res.json(concluida);
  } catch (e) {
    if (emTransacao) await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

router.delete('/manutencoes/:id', async (req, res) => {
  const { rows } = await pool.query(
    `DELETE FROM manutencoes_equipamentos
     WHERE id=$1 AND usuario_id=$2 AND status='agendada'
     RETURNING id`, [req.params.id, req.usuario.id]);
  if (rows[0]) return res.json({ ok: true });
  const { rows: existentes } = await pool.query(
    'SELECT status FROM manutencoes_equipamentos WHERE id=$1 AND usuario_id=$2',
    [req.params.id, req.usuario.id]);
  if (!existentes[0]) return res.status(404).json({ erro: 'Manutenção não encontrada.' });
  res.status(409).json({ erro: 'O histórico de manutenção concluída é preservado.' });
});

module.exports = router;
