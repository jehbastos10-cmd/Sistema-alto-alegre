const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const { period, date } = require('../validation');
const { caixaValido, money: vMoney, integer: vInteger } = require('../validation');
const ExcelJS = require('exceljs');
const periodo = req => period(req.query);
const arredondar = v => Math.round((v + Number.EPSILON) * 100) / 100;
const saldoInicialValido = v => (typeof v === 'number' || typeof v === 'string') &&
  Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 9999999999.99 &&
  /^-?\d+(\.\d{1,2})?$/.test(String(v).trim());
const receitaDoRebanho = `(
  NOT (t.forma_pagamento = 'transferência' AND t.categoria_id IS NULL) AND (
  t.tipo <> 'receita' OR (
    (
      lower(trim(coalesce(c.nome, ''))) NOT IN ('gado de corte', 'venda de gado')
      OR EXISTS (
        SELECT 1 FROM mov_gado m
        WHERE m.usuario_id=t.usuario_id AND m.transacao_id=t.id
          AND m.tipo='venda' AND m.especie='ovino'
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM mov_gado m
      WHERE m.usuario_id=t.usuario_id AND m.transacao_id=t.id AND m.tipo='venda'
        AND m.especie <> 'ovino'
    )
    AND NOT EXISTS (
      SELECT 1 FROM vendas_gado g
      WHERE g.usuario_id=t.usuario_id AND g.transacao_id=t.id
    )
  )
))`;
// Transferências entre caixas (par ligado, sem categoria) não são despesa nem receita.
const naoTransferencia = "coalesce(t.forma_pagamento,'') <> 'transferência' OR t.categoria_id IS NOT NULL";

const router = express.Router();
router.use(autenticar);

// Exportação histórica completa, independente dos filtros de período da tela.
router.get('/relatorios/geral.xlsx', async (req, res, next) => {
  try {
    const uid = req.usuario.id;
    const [trans, orc, metas, proj, gado, planos] = await Promise.all([
      pool.query(`SELECT t.data, t.tipo, coalesce(c.nome,'Sem categoria') AS categoria, t.descricao,
                         coalesce(p.titulo,'') AS projeto,
                         t.valor::float AS valor, t.status, t.vencimento, t.forma_pagamento, t.caixa, t.observacoes
                  FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id
                  LEFT JOIN projetos_fazenda p ON p.id=t.projeto_id AND p.usuario_id=t.usuario_id
                  WHERE t.usuario_id=$1 ORDER BY t.data, t.id`, [uid]),
      pool.query(`SELECT o.ano, o.mes, c.nome AS categoria, o.valor_limite::float AS valor_limite
                  FROM orcamentos o JOIN categorias c ON c.id=o.categoria_id WHERE o.usuario_id=$1 ORDER BY o.ano,o.mes,c.nome`, [uid]),
      pool.query(`SELECT titulo, valor_alvo::float AS valor_alvo, valor_atual::float AS valor_atual, prazo, concluida
                  FROM metas WHERE usuario_id=$1 ORDER BY prazo NULLS LAST,titulo`, [uid]),
      pool.query(`SELECT d.descricao, d.valor::float AS valor, d.data_prevista, coalesce(c.nome,'Sem categoria') AS categoria, d.observacoes
                  FROM despesas_projetadas d LEFT JOIN categorias c ON c.id=d.categoria_id
                  WHERE d.usuario_id=$1 ORDER BY d.data_prevista`, [uid]),
      pool.query(`SELECT data, tipo, descricao, quantidade, peso_medio_arrobas::float AS peso_medio, valor::float AS valor,
                         parceiro, observacoes FROM mov_gado WHERE usuario_id=$1 ORDER BY data, id`, [uid]),
      pool.query(`SELECT p.titulo AS projeto, p.descricao AS descricao_projeto,
                         p.orcamento_estimado::float AS orcamento_estimado, p.prazo AS prazo_projeto,
                         e.titulo AS etapa, e.custo_estimado::float AS custo_etapa,
                         e.prazo AS prazo_etapa, e.concluida
                  FROM projetos_fazenda p LEFT JOIN etapas_projeto e ON e.projeto_id=p.id
                  WHERE p.usuario_id=$1 ORDER BY p.id,e.prazo NULLS LAST,e.id`, [uid])
    ]);
    const porMes = new Map();
    for (const t of trans.rows) {
      const mes = String(t.data).slice(0, 7);
      const linha = porMes.get(mes) || { Mes: mes, Receitas_pagas: 0, Despesas_pagas: 0, Receitas_pendentes: 0, Despesas_pendentes: 0 };
      if (t.status !== 'cancelado') {
        const campo = `${t.tipo === 'receita' ? 'Receitas' : 'Despesas'}_${t.status === 'pago' ? 'pagas' : 'pendentes'}`;
        linha[campo] += Number(t.valor);
      }
      porMes.set(mes, linha);
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Fazenda Alto Alegre';
    const add = (nome, columns, rows) => {
      const sheet = wb.addWorksheet(nome);
      sheet.columns = columns;
      sheet.addRows(rows);
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245C3A' } };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      if (rows.length) sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}1` };
    };
    add('Movimentações', [
      { header: 'Data', key: 'data', width: 14 }, { header: 'Tipo', key: 'tipo', width: 14 },
      { header: 'Categoria', key: 'categoria', width: 24 }, { header: 'Descrição', key: 'descricao', width: 36 },
      { header: 'Projeto', key: 'projeto', width: 30 },
      { header: 'Valor (R$)', key: 'valor', width: 16 }, { header: 'Status', key: 'status', width: 16 },
      { header: 'Vencimento', key: 'vencimento', width: 14 }, { header: 'Forma de pagamento', key: 'forma_pagamento', width: 22 },
      { header: 'Caixa', key: 'rotulo_caixa', width: 20 },
      { header: 'Observações', key: 'observacoes', width: 40 }
    ], trans.rows.map(r => ({ ...r, rotulo_caixa: r.caixa === 'gado' ? 'Caixa do Gado' : r.caixa === 'recorrente' ? 'Caixa Recorrente' : 'Sem caixa' })));
    const resumoRows = [...porMes.values()].map(r => ({ ...r, Saldo_pago: r.Receitas_pagas - r.Despesas_pagas }));
    add('Resumo mensal', [
      { header: 'Mês', key: 'Mes', width: 14 }, { header: 'Receitas pagas (R$)', key: 'Receitas_pagas', width: 22 },
      { header: 'Despesas pagas (R$)', key: 'Despesas_pagas', width: 22 }, { header: 'Receitas pendentes (R$)', key: 'Receitas_pendentes', width: 25 },
      { header: 'Despesas pendentes (R$)', key: 'Despesas_pendentes', width: 25 }, { header: 'Saldo pago (R$)', key: 'Saldo_pago', width: 20 }
    ], resumoRows);
    add('Orçamentos', [
      { header: 'Ano', key: 'ano', width: 12 }, { header: 'Mês', key: 'mes', width: 12 },
      { header: 'Categoria', key: 'categoria', width: 24 }, { header: 'Limite (R$)', key: 'valor_limite', width: 18 }
    ], orc.rows);
    add('Metas', [
      { header: 'Título', key: 'titulo', width: 32 }, { header: 'Valor alvo (R$)', key: 'valor_alvo', width: 20 },
      { header: 'Valor atual (R$)', key: 'valor_atual', width: 20 }, { header: 'Prazo', key: 'prazo', width: 14 },
      { header: 'Concluída', key: 'concluida', width: 14 }
    ], metas.rows);
    add('Despesas previstas', [
      { header: 'Descrição', key: 'descricao', width: 36 }, { header: 'Valor (R$)', key: 'valor', width: 16 },
      { header: 'Data prevista', key: 'data_prevista', width: 16 }, { header: 'Categoria', key: 'categoria', width: 24 },
      { header: 'Observações', key: 'observacoes', width: 40 }
    ], proj.rows);
    const ROTULO_GADO = { entrada: 'Entrada', venda: 'Venda', saida: 'Saída' };
    add('Gado & Rebanho', [
      { header: 'Data', key: 'data', width: 14 }, { header: 'Tipo', key: 'tipo_label', width: 12 },
      { header: 'Descrição', key: 'descricao', width: 36 }, { header: 'Cabeças', key: 'quantidade', width: 10 },
      { header: 'Peso médio (@)', key: 'peso_medio', width: 14 }, { header: 'Valor (R$)', key: 'valor', width: 16 },
      { header: 'Parceiro', key: 'parceiro', width: 22 }, { header: 'Observações', key: 'observacoes', width: 40 }
    ], gado.rows.map(r => ({ ...r, tipo_label: ROTULO_GADO[r.tipo] || r.tipo })));
    add('Projetos da fazenda', [
      { header: 'Projeto', key: 'projeto', width: 30 }, { header: 'Descrição do projeto', key: 'descricao_projeto', width: 40 },
      { header: 'Orçamento estimado (R$)', key: 'orcamento_estimado', width: 24 }, { header: 'Prazo do projeto', key: 'prazo_projeto', width: 18 },
      { header: 'Etapa', key: 'etapa', width: 32 }, { header: 'Custo da etapa (R$)', key: 'custo_etapa', width: 20 },
      { header: 'Prazo da etapa', key: 'prazo_etapa', width: 18 }, { header: 'Concluída', key: 'concluida', width: 14 }
    ], planos.rows);
    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="fazenda-alto-alegre-relatorio-geral.xlsx"');
    res.send(buffer);
  } catch (e) { next(e); }
});

// Apaga os dados financeiros e os projetos do usuário, mantendo usuário e categorias.
router.delete('/dados-financeiros', async (req, res, next) => {
  if (req.body?.confirmacao !== 'APAGAR MEUS DADOS') return res.status(400).json({ erro: 'Confirmação inválida.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const uid = req.usuario.id;
    // módulos da fazenda: leite, gado (animais/brincos e movimentos), silagem, equipamentos e checklist
    const leiteVendas = await client.query('DELETE FROM leite_vendas WHERE usuario_id=$1', [uid]);
    const leiteProducao = await client.query('DELETE FROM leite_producao WHERE usuario_id=$1', [uid]);
    const leitePrecos = await client.query('DELETE FROM leite_precos WHERE usuario_id=$1', [uid]);
    const leiteHistorico = await client.query('DELETE FROM leite_historico WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM historico_animais_gado WHERE usuario_id=$1', [uid]);
    const animais = await client.query('DELETE FROM animais_gado WHERE usuario_id=$1', [uid]);
    const movGado = await client.query('DELETE FROM mov_gado WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM locais_rebanho WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM historico_silagem WHERE usuario_id=$1', [uid]);
    const silagem = await client.query('DELETE FROM silagem WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM plantios WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM configuracoes_silagem WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM manutencoes_equipamentos WHERE usuario_id=$1', [uid]);
    const equipamentos = await client.query('DELETE FROM equipamentos WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM checklist WHERE usuario_id=$1', [uid]);
    await client.query('DELETE FROM historico_contas_parcelas WHERE usuario_id=$1', [uid]);
    await client.query("DELETE FROM parcelas_contas WHERE conta_id IN (SELECT id FROM contas_pagar WHERE usuario_id=$1)", [uid]);
    await client.query('DELETE FROM contas_pagar WHERE usuario_id=$1', [uid]);
    const transacoes = await client.query('DELETE FROM transacoes WHERE usuario_id=$1', [uid]);
    const orcamentos = await client.query('DELETE FROM orcamentos WHERE usuario_id=$1', [uid]);
    const metas = await client.query('DELETE FROM metas WHERE usuario_id=$1', [uid]);
    const projetadas = await client.query('DELETE FROM despesas_projetadas WHERE usuario_id=$1', [uid]);
    const projetos = await client.query('DELETE FROM projetos_fazenda WHERE usuario_id=$1', [uid]);
    const saldoInicial = await client.query('DELETE FROM configuracoes_financeiras WHERE usuario_id=$1', [uid]);
    await client.query("DELETE FROM configuracoes_app WHERE key='ultimo_backup'");
    await client.query('COMMIT');
    res.json({ ok: true, removidos: { transacoes: transacoes.rowCount, orcamentos: orcamentos.rowCount, metas: metas.rowCount, despesasProjetadas: projetadas.rowCount, projetos: projetos.rowCount, saldoInicial: saldoInicial.rowCount, animais: animais.rowCount, movimentosGado: movGado.rowCount, silagem: silagem.rowCount, equipamentos: equipamentos.rowCount, vendasLeite: leiteVendas.rowCount, precosLeite: leitePrecos.rowCount } });
  } catch (e) { await client.query('ROLLBACK'); next(e); }
  finally { client.release(); }
});

router.get('/lembretes', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `WITH hoje AS (
         SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS data
       ), lembretes AS (
         SELECT 'conta'::text AS tipo, t.id, t.descricao AS titulo, t.vencimento,
                t.valor::float AS valor, 'transacoes'::text AS pagina, NULL::float AS horimetro_previsto
         FROM transacoes t
         WHERE t.usuario_id=$1 AND t.tipo='despesa' AND t.status='pendente'
           AND t.vencimento IS NOT NULL
         UNION ALL
         SELECT 'parcela'::text, p.id,
                CASE WHEN cp.parcelas > 1 THEN cp.titulo || ' · parcela ' || p.numero || '/' || cp.parcelas ELSE cp.titulo END,
                p.vencimento, p.valor::float, 'contas'::text, NULL::float
         FROM parcelas_contas p
         JOIN contas_pagar cp ON cp.id=p.conta_id
         WHERE cp.usuario_id=$1 AND NOT p.paga
         UNION ALL
         SELECT 'etapa'::text, e.id, pf.titulo || ' · ' || e.titulo, e.prazo,
                NULL::float, 'planejamento'::text, NULL::float
         FROM etapas_projeto e
         JOIN projetos_fazenda pf ON pf.id=e.projeto_id
         WHERE pf.usuario_id=$1 AND NOT e.concluida AND e.prazo IS NOT NULL
         UNION ALL
         SELECT 'projeto'::text, pf.id, pf.titulo, pf.prazo,
                NULL::float, 'planejamento'::text, NULL::float
         FROM projetos_fazenda pf
         WHERE pf.usuario_id=$1 AND pf.prazo IS NOT NULL
           AND (NOT EXISTS (SELECT 1 FROM etapas_projeto e WHERE e.projeto_id=pf.id)
             OR EXISTS (SELECT 1 FROM etapas_projeto e WHERE e.projeto_id=pf.id AND NOT e.concluida))
           AND NOT EXISTS (
             SELECT 1 FROM etapas_projeto e
             WHERE e.projeto_id=pf.id AND NOT e.concluida AND e.prazo IS NOT NULL
           )
         UNION ALL
         SELECT 'meta'::text, m.id, m.titulo, m.prazo,
                NULL::float, 'planejamento'::text, NULL::float
         FROM metas m
         WHERE m.usuario_id=$1 AND NOT m.concluida AND m.prazo IS NOT NULL
         UNION ALL
         SELECT 'manutencao'::text, m.id,
                e.nome || ' · ' || m.titulo,
                CASE WHEN m.horimetro_previsto IS NOT NULL AND e.horimetro_atual >= m.horimetro_previsto
                     THEN h.data ELSE coalesce(m.data_prevista,h.data) END,
                NULL::float, 'equipamentos'::text, m.horimetro_previsto::float
         FROM manutencoes_equipamentos m
         JOIN equipamentos e ON e.id=m.equipamento_id AND e.usuario_id=m.usuario_id
         CROSS JOIN hoje h
         WHERE m.usuario_id=$1 AND e.ativo AND m.status='agendada'
           AND ((m.data_prevista IS NOT NULL AND m.data_prevista <= h.data + 5)
             OR (m.horimetro_previsto IS NOT NULL AND e.horimetro_atual >= m.horimetro_previsto))
       )
       SELECT l.tipo, l.id, l.titulo, l.vencimento, l.valor, l.pagina, l.horimetro_previsto,
              (l.vencimento - h.data)::int AS dias_restantes,
              count(*) OVER()::int AS total
       FROM lembretes l CROSS JOIN hoje h
       WHERE l.vencimento <= h.data + 5
       ORDER BY CASE WHEN l.vencimento < h.data THEN 0
                     WHEN l.vencimento = h.data THEN 1 ELSE 2 END,
                l.vencimento, l.tipo, l.id
       LIMIT 20`, [req.usuario.id]);
    const { rows: estoqueBaixo } = await pool.query(
      `SELECT round(coalesce(sum(CASE WHEN s.evento IN ('colheita','producao')
                   THEN s.quantidade_toneladas ELSE -s.quantidade_toneladas END),0) * 1000)::int AS estoque_kg,
              c.estoque_minimo_kg::float AS estoque_minimo_kg
       FROM configuracoes_silagem c
       LEFT JOIN silagem s ON s.usuario_id=c.usuario_id
       WHERE c.usuario_id=$1
       GROUP BY c.estoque_minimo_kg
       HAVING c.estoque_minimo_kg > 0
          AND round(coalesce(sum(CASE WHEN s.evento IN ('colheita','producao')
                       THEN s.quantidade_toneladas ELSE -s.quantidade_toneladas END),0) * 1000) <= c.estoque_minimo_kg`,
      [req.usuario.id]);
    const alertaEstoque = estoqueBaixo[0] ? {
      tipo: 'silagem', id: 0, titulo: 'Estoque de silagem abaixo do mínimo',
      vencimento: null, valor: null, pagina: 'silagem', dias_restantes: null,
      estoque_kg: estoqueBaixo[0].estoque_kg,
      estoque_minimo_kg: Number(estoqueBaixo[0].estoque_minimo_kg)
    } : null;
    const lembretes = alertaEstoque ? [alertaEstoque, ...rows.slice(0, 19)] : rows;
    res.json({
      lembretes,
      total: Number(rows[0]?.total || 0) + (alertaEstoque ? 1 : 0),
      dias_antecedencia: 5
    });
  } catch (e) { next(e); }
});

router.get('/previsao-caixa', async (req, res) => {
  try {
    const uid = req.usuario.id;
    const horizonte = 30;
    const [saldoResult, movimentosResult] = await Promise.all([
      pool.query(
        `WITH hoje AS (
           SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS data
         )
         SELECT to_char(h.data, 'YYYY-MM-DD') AS hoje,
                (cf.usuario_id IS NOT NULL) AS saldo_configurado,
                cf.saldo_inicial::float AS saldo_inicial,
                to_char(cf.data_base, 'YYYY-MM-DD') AS saldo_data_base,
                coalesce(sum(CASE WHEN t.tipo='receita' THEN t.valor ELSE -t.valor END),0)::float AS saldo_movimentos
         FROM hoje h
         LEFT JOIN configuracoes_financeiras cf ON cf.usuario_id=$1
         LEFT JOIN transacoes t ON t.usuario_id=$1 AND t.status='pago' AND t.data <= h.data
           AND (cf.data_base IS NULL OR t.data > cf.data_base)
           AND coalesce(t.forma_pagamento,'') <> 'transferência'
         LEFT JOIN categorias c ON c.id=t.categoria_id
         WHERE t.id IS NULL OR ${receitaDoRebanho}
         GROUP BY h.data, cf.usuario_id, cf.saldo_inicial, cf.data_base`,
        [uid]),
      pool.query(
        `WITH hoje AS (
           SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS data
         )
         SELECT to_char(coalesce(greatest(t.vencimento,h.data),h.data), 'YYYY-MM-DD') AS data,
                (t.vencimento < h.data) AS atrasado, (t.vencimento IS NULL) AS sem_vencimento, t.tipo,
                t.valor::float AS valor, t.descricao, 'Lançamento pendente'::text AS origem
         FROM transacoes t
         LEFT JOIN categorias c ON c.id=t.categoria_id
         CROSS JOIN hoje h
         WHERE t.usuario_id=$1 AND t.status='pendente'
           AND ((t.tipo='despesa' AND t.vencimento IS NULL) OR t.vencimento <= h.data + $2::int)
           AND coalesce(t.forma_pagamento,'') <> 'transferência'
           AND ${receitaDoRebanho}
         UNION ALL
         SELECT to_char(greatest(p.vencimento,h.data), 'YYYY-MM-DD'),
                (p.vencimento < h.data), false, 'despesa'::text, p.valor::float,
                CASE WHEN cp.parcelas > 1 THEN cp.titulo || ' · parcela ' || p.numero || '/' || cp.parcelas ELSE cp.titulo END,
                'Parcela de conta'::text
         FROM parcelas_contas p
         JOIN contas_pagar cp ON cp.id=p.conta_id
         CROSS JOIN hoje h
         WHERE cp.usuario_id=$1 AND NOT p.paga AND p.vencimento <= h.data + $2::int
         UNION ALL
         SELECT to_char(greatest(t.vencimento,h.data), 'YYYY-MM-DD'),
                (t.vencimento < h.data), (t.vencimento IS NULL), 'receita'::text, t.valor::float,
                'Venda de leite a receber'::text, 'Leite'::text
         FROM leite_vendas lv
         JOIN transacoes t ON t.id=lv.transacao_id
         CROSS JOIN hoje h
         WHERE lv.usuario_id=$1 AND t.status='pendente' AND t.vencimento IS NOT NULL AND t.vencimento <= h.data + $2::int
         UNION ALL
         SELECT to_char(d.data_prevista, 'YYYY-MM-DD'), false, false, 'despesa'::text,
                d.valor::float, d.descricao, 'Despesa projetada'::text
         FROM despesas_projetadas d
         CROSS JOIN hoje h
         WHERE d.usuario_id=$1 AND d.data_prevista BETWEEN h.data AND h.data + $2::int
         ORDER BY data, tipo DESC, descricao`,
        [uid, horizonte])
    ]);

    const hoje = saldoResult.rows[0].hoje;
    const saldoConfigurado = saldoResult.rows[0].saldo_configurado;
    const saldoInicial = saldoConfigurado ? Number(saldoResult.rows[0].saldo_inicial) : null;
    const saldoMovimentos = Number(saldoResult.rows[0].saldo_movimentos);
    // Parte 18: a previsão parte dos DOIS caixas. Os saldos por caixa já somam os
    // lançamentos pagos posteriores à data-base dos caixas; o saldo geral da
    // previsão conta os mesmos lançamentos a partir da data-base do saldo único,
    // então soma-se apenas a diferença dos saldos iniciais por caixa para não
    // contar lançamento antigo duas vezes.
    let saldoRegistrado = arredondar((saldoInicial || 0) + saldoMovimentos);
    let caixasInfo = null;
    try {
      const { rows: iniciais } = await pool.query(
        "SELECT caixa, saldo_inicial::float AS valor, to_char(data_base,'YYYY-MM-DD') AS data_base FROM configuracoes_caixas WHERE usuario_id=$1", [uid]);
      // Parte 18: a previsão sempre parte dos dois caixas, com ou sem saldo inicial.
      // Sem saldo inicial, usa a data-base mais antiga dos lançamentos (ou 1900) para
      // somar tudo por caixa; sem contar transferência nem lançamento duas vezes.
      const temInicial = iniciais.length > 0;
      const dataBaseCaixas = temInicial ? iniciais[0].data_base : '1900-01-01';
      const { rows: movCaixas } = await pool.query(
        `SELECT coalesce(t.caixa,'sem_caixa') AS caixa, t.tipo, sum(t.valor)::float AS total
         FROM transacoes t
         WHERE t.usuario_id=$1 AND t.status='pago' AND t.data > $2
           AND coalesce(t.forma_pagamento,'') <> 'transferência'
         GROUP BY 1,2`, [uid, dataBaseCaixas]);
        const porCaixa = { gado: 0, recorrente: 0, sem_caixa: 0 };
        for (const r of movCaixas) {
          const sinal = r.tipo === 'receita' ? 1 : -1;
          porCaixa[r.caixa] = Math.round(((porCaixa[r.caixa] || 0) + sinal * Number(r.total)) * 100) / 100;
        }
        for (const i of iniciais) porCaixa[i.caixa] = Math.round((porCaixa[i.caixa] + Number(i.valor)) * 100) / 100;
        const totalCaixas = arredondar(porCaixa.gado + porCaixa.recorrente + porCaixa.sem_caixa);
        caixasInfo = {
          gado: porCaixa.gado, recorrente: porCaixa.recorrente, sem_caixa: porCaixa.sem_caixa,
          total: totalCaixas, data_base: dataBaseCaixas,
          saldo_inicial: {
            gado: iniciais.find(i => i.caixa === 'gado')?.valor ?? null,
            recorrente: iniciais.find(i => i.caixa === 'recorrente')?.valor ?? null
          }
        };
        // O total dos caixas substitui o saldo único (mesma base: saldo inicial + movimentos).
        // Lançamentos sem caixa ainda não divididos ficam de fora da projeção até serem classificados.
        saldoRegistrado = totalCaixas;
    } catch (e) { console.error('Saldos de caixas na previsão:', e.code || e.message); }
    const fim = new Date(`${hoje}T00:00:00Z`);
    fim.setUTCDate(fim.getUTCDate() + horizonte);
    const dataFim = fim.toISOString().slice(0, 10);
    const dias = new Map();
    const itens = movimentosResult.rows.map(item => ({
      ...item,
      valor: Number(item.valor)
    }));
    for (const item of itens) {
      const dia = dias.get(item.data) || { entradas: 0, saidas: 0 };
      dia[item.tipo === 'receita' ? 'entradas' : 'saidas'] += item.valor;
      dias.set(item.data, dia);
    }

    const semanas = [];
    let saldoProjetado = saldoRegistrado;
    let menorSaldo = saldoRegistrado;
    let dataMenorSaldo = hoje;
    let primeiroDiaNegativo = saldoRegistrado < 0 ? hoje : null;
    for (let inicio = 0; inicio <= horizonte; inicio += 7) {
      const semana = {
        numero: semanas.length + 1,
        inicio: new Date(`${hoje}T00:00:00Z`),
        fim: new Date(`${hoje}T00:00:00Z`),
        entradas: 0,
        saidas: 0,
        saldo_acumulado: saldoProjetado
      };
      semana.inicio.setUTCDate(semana.inicio.getUTCDate() + inicio);
      semana.fim.setUTCDate(semana.fim.getUTCDate() + Math.min(inicio + 6, horizonte));
      for (let deslocamento = inicio; deslocamento <= Math.min(inicio + 6, horizonte); deslocamento++) {
        const data = new Date(`${hoje}T00:00:00Z`);
        data.setUTCDate(data.getUTCDate() + deslocamento);
        const movimento = dias.get(data.toISOString().slice(0, 10)) || { entradas: 0, saidas: 0 };
        semana.entradas += movimento.entradas;
        semana.saidas += movimento.saidas;
        saldoProjetado += movimento.entradas - movimento.saidas;
        if (saldoProjetado < menorSaldo) {
          menorSaldo = saldoProjetado;
          dataMenorSaldo = data.toISOString().slice(0, 10);
        }
        if (saldoProjetado < 0 && !primeiroDiaNegativo) primeiroDiaNegativo = data.toISOString().slice(0, 10);
      }
      semana.inicio = semana.inicio.toISOString().slice(0, 10);
      semana.fim = semana.fim.toISOString().slice(0, 10);
      semana.entradas = arredondar(semana.entradas);
      semana.saidas = arredondar(semana.saidas);
      semana.saldo_acumulado = arredondar(saldoProjetado);
      semanas.push(semana);
    }

    const entradasPrevistas = arredondar(itens.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0));
    const saidasPrevistas = arredondar(itens.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0));
    res.json({
      hoje,
      data_fim: dataFim,
      horizonte_dias: horizonte,
      saldo_inicial: {
        configurado: saldoConfigurado,
        valor: saldoInicial,
        data_base: saldoResult.rows[0].saldo_data_base
      },
      saldo_registrado: saldoRegistrado,
      caixas: caixasInfo,
      entradas_previstas: entradasPrevistas,
      saidas_previstas: saidasPrevistas,
      saldo_projetado: arredondar(saldoRegistrado + entradasPrevistas - saidasPrevistas),
      menor_saldo_projetado: arredondar(menorSaldo),
      data_menor_saldo: dataMenorSaldo,
      primeiro_dia_negativo: primeiroDiaNegativo,
      semanas,
      itens
    });
  } catch (e) {
    if (!e.status) console.error('Falha na previsão de caixa:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao calcular a previsão de caixa.' });
  }
});

// POST /api/caixas/transferir — move dinheiro entre caixas sem virar receita nem despesa.
// Gera um PAR LIGADO (saída + entrada); o total geral não muda e nada entra em Despesas/Receitas.
// Excluir uma das pernas exclui a outra automaticamente.
router.post('/caixas/transferir', async (req, res, next) => {
  const b = req.body || {};
  if (!caixaValido(b.caixa_origem) || !caixaValido(b.caixa_destino) || b.caixa_origem === b.caixa_destino)
    return res.status(400).json({ erro: 'Informe caixas de origem e destino diferentes.' });
  if (!vMoney(b.valor)) return res.status(400).json({ erro: 'Informe um valor válido.' });
  if (!date(b.data)) return res.status(400).json({ erro: 'Informe uma data válida.' });
  if (b.observacoes != null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000))
    return res.status(400).json({ erro: 'Observação inválida.' });
  const uid = req.usuario.id;
  const nomeCaixa = c => c === 'gado' ? 'Caixa do Gado' : 'Caixa Recorrente';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const descricao = `Transferência ${nomeCaixa(b.caixa_origem)} → ${nomeCaixa(b.caixa_destino)}`;
    const { rows: [origem] } = await client.query(
      `INSERT INTO transacoes (usuario_id,tipo,descricao,valor,data,status,forma_pagamento,caixa,observacoes)
       VALUES ($1,'despesa',$2,$3,$4,'pago','transferência',$5,$6) RETURNING *`,
      [uid, descricao, Number(b.valor), b.data, b.caixa_origem, b.observacoes || null]);
    const { rows: [destino] } = await client.query(
      `INSERT INTO transacoes (usuario_id,tipo,descricao,valor,data,status,forma_pagamento,caixa,observacoes)
       VALUES ($1,'receita',$2,$3,$4,'pago','transferência',$5,$6) RETURNING *`,
      [uid, descricao, Number(b.valor), b.data, b.caixa_destino, b.observacoes || null]);
    await client.query(
      'INSERT INTO transferencias_caixas (usuario_id,transacao_saida_id,transacao_entrada_id) VALUES ($1,$2,$3)',
      [uid, origem.id, destino.id]);
    await client.query(
      `INSERT INTO historico_transacoes (usuario_id,transacao_id,acao,antes,depois)
       VALUES ($1,$2,'criada',NULL,$3::jsonb),($1,$4,'criada',NULL,$5::jsonb)`,
      [uid, origem.id, JSON.stringify(origem), destino.id, JSON.stringify(destino)]);
    await client.query('COMMIT');
    res.status(201).json({ ok: true, origem, destino });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (!e.status) console.error('Falha na transferência:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao transferir entre caixas.' });
  } finally { client.release(); }
});

// GET /api/caixas/resultado?ano=&mes= — resultado de cada caixa no período escolhido.
// Entradas/despesas/lucro seguem o período; saldo atual é o saldo de hoje (não muda com o mês).
// Transferência entre caixas não é entrada, despesa nem lucro; só muda o saldo atual.
router.get('/caixas/resultado', async (req, res) => {
  try {
    const { ano, mes, de, ate } = period(req.query);
    const uid = req.usuario.id;
    const semTransferencia = "coalesce(forma_pagamento,'') <> 'transferência' OR categoria_id IS NOT NULL";
    const [porCaixaPeriodo, iniciaisRows] = await Promise.all([
      pool.query(
        `SELECT coalesce(t.caixa,'sem_caixa') AS caixa, t.tipo, sum(t.valor)::float AS total
         FROM transacoes t
         WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3
           AND ${semTransferencia}
         GROUP BY 1,2`, [uid, de, ate]),
      pool.query(
        "SELECT caixa, saldo_inicial::float AS valor, to_char(data_base,'YYYY-MM-DD') AS data_base FROM configuracoes_caixas WHERE usuario_id=$1", [uid])
    ]);
    const dataBase = iniciaisRows.rows[0]?.data_base || null;
    const { rows: saldosRows } = await pool.query(
      `SELECT coalesce(t.caixa,'sem_caixa') AS caixa, t.tipo, sum(t.valor)::float AS total
       FROM transacoes t
       WHERE t.usuario_id=$1 AND t.status='pago' AND (${dataBase ? 't.data > $2' : 'true'})
       GROUP BY 1,2`, dataBase ? [uid, dataBase] : [uid]);
    const acumular = (rows, alvo) => {
      for (const r of rows) {
        const sinal = r.tipo === 'receita' ? 1 : -1;
        alvo[r.caixa] = alvo[r.caixa] || { entradas: 0, despesas: 0 };
        alvo[r.caixa][r.tipo === 'receita' ? 'entradas' : 'despesas'] =
          Math.round((alvo[r.caixa][r.tipo === 'receita' ? 'entradas' : 'despesas'] + Number(r.total)) * 100) / 100;
      }
    };
    const periodo = {}, historicototal = {};
    acumular(porCaixaPeriodo.rows, periodo);
    acumular(saldosRows, historicototal);
    const iniciais = { gado: 0, recorrente: 0 };
    for (const i of iniciaisRows.rows) iniciais[i.caixa] = Number(i.valor);
    const montar = caixa => {
      const p = periodo[caixa] || { entradas: 0, despesas: 0 };
      const h = historicototal[caixa] || { entradas: 0, despesas: 0 };
      const saldoAtual = Math.round((iniciais[caixa] + h.entradas - h.despesas) * 100) / 100;
      return {
        entradas: p.entradas, despesas: p.despesas,
        lucro: Math.round((p.entradas - p.despesas) * 100) / 100,
        saldo_atual: saldoAtual
      };
    };
    const semCaixaP = periodo.sem_caixa || { entradas: 0, despesas: 0 };
    const semCaixaH = historicototal.sem_caixa || { entradas: 0, despesas: 0 };
    const totalPeriodo = {
      entradas: Math.round(((periodo.gado?.entradas || 0) + (periodo.recorrente?.entradas || 0) + semCaixaP.entradas) * 100) / 100,
      despesas: Math.round(((periodo.gado?.despesas || 0) + (periodo.recorrente?.despesas || 0) + semCaixaP.despesas) * 100) / 100
    };
    res.json({
      periodo: { ano, mes, de, ate },
      gado: montar('gado'),
      recorrente: montar('recorrente'),
      sem_caixa: {
        entradas: semCaixaP.entradas, despesas: semCaixaP.despesas,
        lucro: Math.round((semCaixaP.entradas - semCaixaP.despesas) * 100) / 100,
        saldo_atual: Math.round((semCaixaH.entradas - semCaixaH.despesas) * 100) / 100
      },
      total: {
        entradas: totalPeriodo.entradas, despesas: totalPeriodo.despesas,
        lucro: Math.round((totalPeriodo.entradas - totalPeriodo.despesas) * 100) / 100,
        saldo_atual: Math.round((iniciais.gado + iniciais.recorrente
          + (historicototal.gado?.entradas || 0) - (historicototal.gado?.despesas || 0)
          + (historicototal.recorrente?.entradas || 0) - (historicototal.recorrente?.despesas || 0)
          + semCaixaH.entradas - semCaixaH.despesas) * 100) / 100
      }
    });
  } catch (e) {
    if (!e.status) console.error('Falha no resultado por caixa:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao calcular o resultado por caixa.' });
  }
});

// GET /api/caixas/saldos — saldo do Caixa do Gado, do Caixa Recorrente e o total geral.
// Considera o saldo inicial por caixa (mesma data-base) e transações pagas posteriores à data-base.
router.get('/caixas/saldos', async (req, res) => {
  try {
    const uid = req.usuario.id;
    const { rows: [cfg] } = await pool.query(
      `SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS hoje`);
    const hoje = cfg.hoje;
    const { rows: iniciais } = await pool.query(
      "SELECT caixa, saldo_inicial::float AS valor, to_char(data_base, 'YYYY-MM-DD') AS data_base FROM configuracoes_caixas WHERE usuario_id=$1", [uid]);
    const dataBase = iniciais[0]?.data_base || null;
    const { rows: porCaixa } = await pool.query(
      `SELECT coalesce(t.caixa,'sem_caixa') AS caixa, t.tipo, sum(t.valor)::float AS total
       FROM transacoes t
       WHERE t.usuario_id=$1 AND t.status='pago' AND (${dataBase ? 't.data > $2' : 'true'})
       GROUP BY 1,2`, dataBase ? [uid, dataBase] : [uid]);
    const saldos = { gado: 0, recorrente: 0, sem_caixa: 0 };
    for (const r of porCaixa) {
      const sinal = r.tipo === 'receita' ? 1 : -1;
      saldos[r.caixa] = Math.round(((saldos[r.caixa] || 0) + sinal * Number(r.total)) * 100) / 100;
    }
    for (const ini of iniciais) saldos[ini.caixa] = Math.round((saldos[ini.caixa] + Number(ini.valor)) * 100) / 100;
    // O total geral inclui o que ainda está sem caixa (lançamentos antigos não classificados).
    const total = Math.round((saldos.gado + saldos.recorrente + saldos.sem_caixa) * 100) / 100;
    res.json({
      hoje,
      data_base: dataBase,
      saldo_inicial: {
        gado: iniciais.find(i => i.caixa === 'gado')?.valor ?? null,
        recorrente: iniciais.find(i => i.caixa === 'recorrente')?.valor ?? null,
        data_base: dataBase
      },
      gado: saldos.gado,
      recorrente: saldos.recorrente,
      sem_caixa: saldos.sem_caixa,
      total
    });
  } catch (e) {
    if (!e.status) console.error('Falha nos saldos por caixa:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao calcular saldos dos caixas.' });
  }
});

// PUT /api/caixas/saldos-iniciais — saldo inicial por caixa (mesma data-base para os dois).
router.put('/caixas/saldos-iniciais', async (req, res) => {
  const b = req.body || {};
  const valido = x => (typeof x === 'number' || typeof x === 'string') &&
    Number.isFinite(Number(x)) && Math.abs(Number(x)) <= 9999999999.99 &&
    /^-?\d+(\.\d{1,2})?$/.test(String(x).trim());
  if (!valido(b.gado) || !valido(b.recorrente) || !date(b.data_base))
    return res.status(400).json({ erro: 'Informe saldos iniciais dos dois caixas e uma data-base válida.' });
  try {
    const { rows: [hoje] } = await pool.query("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS data");
    if (b.data_base > hoje.data)
      return res.status(400).json({ erro: 'A data-base não pode estar no futuro.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [caixa, valor] of [['gado', Number(b.gado)], ['recorrente', Number(b.recorrente)]])
        await client.query(
          `INSERT INTO configuracoes_caixas (usuario_id,caixa,saldo_inicial,data_base) VALUES ($1,$2,$3,$4)
           ON CONFLICT (usuario_id,caixa) DO UPDATE SET saldo_inicial=EXCLUDED.saldo_inicial, data_base=EXCLUDED.data_base, atualizado_em=now()`,
          [req.usuario.id, caixa, valor, b.data_base]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
    res.json({ ok: true, gado: Number(b.gado), recorrente: Number(b.recorrente), data_base: b.data_base });
  } catch (e) {
    if (!e.status) console.error('Falha ao salvar saldos iniciais:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao salvar os saldos iniciais.' });
  }
});

router.put('/saldo-inicial', async (req, res) => {
  const b = req.body || {};
  if (!saldoInicialValido(b.valor) || !date(b.data_base))
    return res.status(400).json({ erro: 'Informe um saldo inicial e uma data válidos.' });
  try {
    const { rows: [hoje] } = await pool.query("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS data");
    if (b.data_base > hoje.data)
      return res.status(400).json({ erro: 'A data do saldo inicial não pode estar no futuro.' });
    const { rows: [configuracao] } = await pool.query(
      `INSERT INTO configuracoes_financeiras (usuario_id,saldo_inicial,data_base)
       VALUES ($1,$2,$3)
       ON CONFLICT (usuario_id) DO UPDATE SET
         saldo_inicial=EXCLUDED.saldo_inicial, data_base=EXCLUDED.data_base, atualizado_em=now()
       RETURNING saldo_inicial::float AS valor, to_char(data_base,'YYYY-MM-DD') AS data_base`,
      [req.usuario.id, Number(b.valor), b.data_base]);
    res.json({ configurado: true, ...configuracao });
  } catch (e) {
    if (!e.status) console.error('Falha ao salvar saldo inicial:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao salvar o saldo inicial.' });
  }
});

router.delete('/saldo-inicial', async (req, res) => {
  try {
    await pool.query('DELETE FROM configuracoes_financeiras WHERE usuario_id=$1', [req.usuario.id]);
    res.json({ configurado: false });
  } catch (e) {
    if (!e.status) console.error('Falha ao remover saldo inicial:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao remover o saldo inicial.' });
  }
});

// GET /api/dashboard?ano=&mes=
router.get('/dashboard', async (req, res) => {
  try {
    const { ano, mes, de, ate } = periodo(req);
    const uid = req.usuario.id;
    // Vendas de bovinos são acompanhadas separadamente no módulo Gado & Rebanho.
    const { rows: tot } = await pool.query(
      `SELECT t.tipo, sum(t.valor)::float AS total
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3
         AND ${receitaDoRebanho}
       GROUP BY t.tipo`, [uid, de, ate]);
    const receitas = tot.find(r => r.tipo === 'receita')?.total || 0;
    const despesas = tot.find(r => r.tipo === 'despesa')?.total || 0;

    // Pendências por vencimento (não pela data de lançamento): qualquer conta pendente
    // vencida ou a vencer aparece, independentemente do período filtrado.
    const { rows: pend } = await pool.query(
      `SELECT
         coalesce(sum(valor),0)::float AS pagar,
         count(*)::int AS qtd
       FROM transacoes WHERE usuario_id=$1 AND tipo='despesa' AND status='pendente' AND (vencimento IS NULL OR vencimento <= $2::date)
         AND coalesce(forma_pagamento,'') <> 'transferência'`, [uid, ate]);
    // Parcelas de contas a pagar em aberto não viram transação até serem pagas: somam na pendência.
    const { rows: parc } = await pool.query(
      `SELECT coalesce(sum(p.valor),0)::float AS pagar, count(*)::int AS qtd
       FROM parcelas_contas p JOIN contas_pagar cp ON cp.id = p.conta_id
       WHERE cp.usuario_id=$1 AND NOT p.paga`, [uid]);
    const aPagar = pend[0].pagar + parc[0].pagar;
    const pendentesQtd = pend[0].qtd + parc[0].qtd;

    // pendentes próximas (vencimento), incluindo parcelas em aberto como itens pendentes
    const { rows: proximasTrans } = await pool.query(
      `SELECT t.*, c.nome AS categoria_nome FROM transacoes t
       LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.tipo='despesa' AND t.status='pendente' AND (t.vencimento IS NULL OR t.vencimento <= $2::date)
         AND coalesce(t.forma_pagamento,'') <> 'transferência'
       ORDER BY t.vencimento NULLS LAST, t.data ASC LIMIT 8`, [uid, ate]);
    const { rows: proximasParcelas } = await pool.query(
      `SELECT p.vencimento AS data, p.vencimento, p.valor::float AS valor,
              CASE WHEN cp.parcelas > 1 THEN cp.titulo || ' — parcela ' || p.numero || '/' || cp.parcelas ELSE cp.titulo END AS descricao
       FROM parcelas_contas p JOIN contas_pagar cp ON cp.id = p.conta_id
       WHERE cp.usuario_id=$1 AND NOT p.paga ORDER BY p.vencimento ASC LIMIT 8`, [uid]);
    const proximasTodas = [...proximasTrans.map(t => ({ ...t, origem: 'transacao' })),
                           ...proximasParcelas.map(p => ({ ...p, origem: 'parcela', status: 'pendente' }))]
      .sort((a, b) => String(a.vencimento ?? a.data ?? '9999-12-31').localeCompare(String(b.vencimento ?? b.data ?? '9999-12-31')))
      .slice(0, 8);

    // comparativo do mês anterior
    const dePrev = mes ? new Date(Date.UTC(ano, mes - 2, 1)) : new Date(Date.UTC(ano - 1, 0, 1));
    const atePrev = mes ? new Date(Date.UTC(ano, mes - 1, 0)) : new Date(Date.UTC(ano - 1, 11, 31));
    const fmt = d => d.toISOString().slice(0, 10);
    const { rows: prev } = await pool.query(
      `SELECT t.tipo, sum(t.valor)::float AS total FROM transacoes t
       LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3
         AND ${receitaDoRebanho}
       GROUP BY t.tipo`,
      [uid, fmt(dePrev), fmt(atePrev)]);
    const recPrev = prev.find(r => r.tipo === 'receita')?.total || 0;
    const desPrev = prev.find(r => r.tipo === 'despesa')?.total || 0;

    // evolução dos últimos 12 meses (independente do filtro)
    const inicio12 = new Date(Date.UTC(ano, (mes || 12) - 12, 1));
    const { rows: serie } = await pool.query(
      `SELECT to_char(t.data, 'YYYY-MM') AS mes, t.tipo, sum(t.valor)::float AS total
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3
         AND ${receitaDoRebanho}
       GROUP BY 1, 2 ORDER BY 1`, [uid, fmt(inicio12), ate]);

    const { rows: catDesp } = await pool.query(
      `SELECT coalesce(c.nome,'Sem categoria') AS nome, c.cor, sum(t.valor)::float AS total
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.tipo='despesa' AND t.status='pago' AND t.data BETWEEN $2 AND $3
         AND ${naoTransferencia}
       GROUP BY c.nome, c.cor ORDER BY total DESC`, [uid, de, ate]);

    // Resumo do Leite pelos lançamentos financeiros do período. Usa o primeiro
    // preço cadastrado como estimativa se ainda não havia preço vigente na data.
    const leite = await pool.query(
      `SELECT
         coalesce(sum(CASE WHEN lv.id IS NOT NULL AND NOT lv.litros_calculados THEN lv.litros
                           ELSE round(t.valor / p.preco_litro,2) END),0)::float AS litros,
         coalesce(sum(CASE WHEN t.status='pendente' THEN t.valor ELSE 0 END),0)::float AS a_receber,
         coalesce(sum(CASE WHEN t.status='pago' THEN t.valor ELSE 0 END),0)::float AS recebido
       FROM transacoes t
       JOIN categorias c ON c.id=t.categoria_id AND c.tipo='receita' AND lower(trim(c.nome))='leite'
       LEFT JOIN leite_vendas lv ON lv.transacao_id=t.id AND lv.usuario_id=t.usuario_id
       LEFT JOIN LATERAL (
         SELECT preco_litro FROM leite_precos WHERE usuario_id=t.usuario_id
         ORDER BY (vigencia<=t.data) DESC,
           CASE WHEN vigencia<=t.data THEN vigencia END DESC,
           CASE WHEN vigencia>t.data THEN vigencia END ASC
         LIMIT 1
       ) p ON true
       WHERE t.usuario_id=$1 AND t.tipo='receita' AND t.status<>'cancelado' AND t.data BETWEEN $2 AND $3`, [uid, de, ate]);

    res.json({
      periodo: { ano, mes, de, ate },
      resumo: {
        receitas, despesas, saldo: arredondar(receitas - despesas),
        saldoMesAnterior: arredondar(recPrev - desPrev),
        variacaoReceitas: recPrev ? ((receitas - recPrev) / recPrev) * 100 : null,
        variacaoDespesas: desPrev ? ((despesas - desPrev) / desPrev) * 100 : null,
        aPagar: arredondar(aPagar), pendentesQtd
      },
      serie12: serie,
      despesasPorCategoria: catDesp,
      pendentesProximas: proximasTodas,
      leite: {
        litros: arredondar(leite.rows[0].litros),
        a_receber: arredondar(leite.rows[0].a_receber),
        recebido: arredondar(leite.rows[0].recebido)
      }
    });
  } catch (e) {
    if (!e.status) console.error('Falha financeira:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro no dashboard.' });
  }
});

// GET /api/relatorios?ano=&mes=&categoria=&tipo=csv
router.get('/relatorios', async (req, res) => {
  try {
    const { ano, mes, de, ate } = periodo(req);
    const uid = req.usuario.id;
    let filtroCat = '';
    const params = [uid, de, ate];
    if (req.query.categoria) {
      if (!/^\d+$/.test(String(req.query.categoria))) return res.status(400).json({ erro: 'Categoria inválida.' });
      filtroCat = ' AND t.categoria_id=$4';
      params.push(Number(req.query.categoria));
    }
    const { rows } = await pool.query(
      `SELECT t.data, t.tipo, c.nome AS categoria, t.descricao, t.valor::float, t.status, t.forma_pagamento, t.caixa
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3${filtroCat}
         AND ${naoTransferencia}
       ORDER BY t.data, t.tipo DESC`, params);

    const resumo = { receitas: 0, despesas: 0 };
    const porCategoria = Object.create(null);
    const porMes = Object.create(null);
    for (const r of rows) {
      resumo[r.tipo === 'receita' ? 'receitas' : 'despesas'] = arredondar(resumo[r.tipo === 'receita' ? 'receitas' : 'despesas'] + r.valor);
      porCategoria[r.categoria || 'Sem categoria'] = porCategoria[r.categoria || 'Sem categoria'] || { receitas: 0, despesas: 0 };
      porCategoria[r.categoria || 'Sem categoria'][r.tipo === 'receita' ? 'receitas' : 'despesas'] = arredondar(porCategoria[r.categoria || 'Sem categoria'][r.tipo === 'receita' ? 'receitas' : 'despesas'] + r.valor);
      const m = String(r.data).slice(0, 7);
      porMes[m] = porMes[m] || { receitas: 0, despesas: 0 };
      porMes[m][r.tipo === 'receita' ? 'receitas' : 'despesas'] = arredondar(porMes[m][r.tipo === 'receita' ? 'receitas' : 'despesas'] + r.valor);
    }

    if (req.query.formato === 'csv') {
      const esc = v => `"${String(/^[=+@\-\t\r]/.test(String(v ?? '')) ? "'" + v : (v ?? '')).replace(/"/g, '""')}"`;
      let csv = '\ufeffData;Tipo;Categoria;Descrição;Valor;Status;Forma de pagamento;Caixa\n';
      const rotuloCaixa = x => x === 'gado' ? 'Caixa do Gado' : x === 'recorrente' ? 'Caixa Recorrente' : '';
      for (const r of rows) csv += [r.data, r.tipo, r.categoria, r.descricao, String(r.valor).replace('.', ','), r.status, r.forma_pagamento, rotuloCaixa(r.caixa)].map(esc).join(';') + '\n';
      csv += `\n"RESUMO";;;;"Receitas";${String(resumo.receitas).replace('.', ',')}\n`;
      csv += `"PERÍODO ${de} a ${ate}";;;;"Despesas";${String(resumo.despesas).replace('.', ',')}\n`;
      csv += `;;;;"Saldo";${String(arredondar(resumo.receitas - resumo.despesas)).replace('.', ',')}\n`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      const sufixo = req.query.categoria ? `-${rows[0]?.categoria || 'categoria'}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9]+/g,'-') : '';
      res.setHeader('Content-Disposition', `attachment; filename="relatorio${sufixo}-${de}_a_${ate}.csv"`);
      return res.send(csv);
    }

    res.json({ periodo: { ano, mes, de, ate }, filtroCategoria: req.query.categoria || null, resumo, porCategoria, porMes, transacoes: rows });
  } catch (e) {
    if (!e.status) console.error('Falha financeira:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro ao gerar relatório.' });
  }
});

// GET /api/resultados — desempenho e comparações históricas
router.get('/resultados', async (req, res) => {
  try {
    const uid = req.usuario.id;
    const { ano, mes } = periodo(req);
    const { rows } = await pool.query(
      `SELECT to_char(date_trunc('month', data),'YYYY-MM') AS mes, tipo, sum(valor)::float AS total
       FROM transacoes WHERE usuario_id=$1 AND status='pago' AND data BETWEEN $2 AND $3
         AND (coalesce(forma_pagamento,'') <> 'transferência' OR categoria_id IS NOT NULL)
       GROUP BY 1,2 ORDER BY 1`, [uid, `${ano - 1}-01-01`, `${ano}-12-31`]);
    const meses = {};
    for (const r of rows) {
      meses[r.mes] = meses[r.mes] || { mes: r.mes, receitas: 0, despesas: 0 };
      meses[r.mes][r.tipo === 'receita' ? 'receitas' : 'despesas'] = r.total;
    }
    const serie = Object.values(meses).map(m => ({ ...m, saldo: arredondar(m.receitas - m.despesas), margem: m.receitas ? ((m.receitas - m.despesas) / m.receitas) * 100 : 0 }));
    const anoAtual = ano, anoPassado = anoAtual - 1;
    const somar = a => serie.filter(s => s.mes.startsWith(String(a))).reduce((t, s) => ({ receitas: arredondar(t.receitas + s.receitas), despesas: arredondar(t.despesas + s.despesas) }), { receitas: 0, despesas: 0 });
    const anual = { [anoPassado]: somar(anoPassado), [anoAtual]: somar(anoAtual) };
    const sufixoMes = mes ? `-${String(mes).padStart(2, '0')}` : null;
    const atual = mes
      ? (serie.find(s => s.mes === `${ano}${sufixoMes}`) || { receitas: 0, despesas: 0 })
      : anual[anoAtual];
    const anterior = mes
      ? (serie.find(s => s.mes === `${anoPassado}${sufixoMes}`) || { receitas: 0, despesas: 0 })
      : anual[anoPassado];
    const saldo = arredondar(atual.receitas - atual.despesas);
    res.json({
      serie, anual,
      resumoPeriodo: {
        receitas: atual.receitas, despesas: atual.despesas, saldo,
        margem: atual.receitas > 0 ? (saldo / atual.receitas) * 100 : null,
        variacaoReceitas: anterior.receitas > 0 ? ((atual.receitas - anterior.receitas) / anterior.receitas) * 100 : null
      }
    });
  } catch (e) {
    if (!e.status) console.error('Falha financeira:', e.code || e.message);
    res.status(e.status || 500).json({ erro: 'Erro nos resultados.' });
  }
});

// GET /api/armazenamento — consumo real do banco (Neon) contra a franquia do plano
const LIMITE_ARMAZENAMENTO = Number(process.env.LIMITE_ARMAZENAMENTO_MB) || 512; // plano free Neon: 0,5 GB
router.get('/armazenamento', async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT pg_database_size(current_database())::bigint AS bytes");
    const bytes = Number(rows[0].bytes);
    const limite = LIMITE_ARMAZENAMENTO * 1024 * 1024;
    const { rows: maiores } = await pool.query(`
      SELECT relname AS tabela, n_live_tup AS registros,
             pg_total_relation_size(relid)::bigint AS bytes
      FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 8`);
    res.json({
      usado_mb: +(bytes / 1024 / 1024).toFixed(2),
      limite_mb: LIMITE_ARMAZENAMENTO,
      percentual: Math.min(100, +((bytes / limite) * 100).toFixed(1)),
      total_tabelas_mb: +(maiores.reduce((s, t) => s + Number(t.bytes), 0) / 1024 / 1024).toFixed(2),
      tabelas: maiores.map(t => ({ nome: t.tabela, registros: Number(t.registros), mb: +(Number(t.bytes) / 1024 / 1024).toFixed(2) }))
    });
  } catch (e) {
    if (!e.status) console.error('Falha armazenamento:', e.code || e.message);
    res.status(500).json({ erro: 'Erro ao consultar armazenamento.' });
  }
});

// GET /api/backup-status — data do último backup registrado no banco local
router.get('/backup-status', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT value AS ultimo_backup FROM configuracoes_app WHERE key='ultimo_backup' LIMIT 1`);
    res.json({ ultimo_backup: rows[0]?.ultimo_backup || null });
  } catch {
    res.json({ ultimo_backup: null });
  }
});

// POST /api/backup-status — registra agora como data do último backup
router.post('/backup-status', async (req, res) => {
  try {
    await pool.query(
      `INSERT INTO configuracoes_app (key, value) VALUES ('ultimo_backup', to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD HH24:MI'))
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    res.json({ ok: true });
  } catch { res.status(500).json({ erro: 'Não foi possível registrar o backup.' }); }
});

module.exports = router;
