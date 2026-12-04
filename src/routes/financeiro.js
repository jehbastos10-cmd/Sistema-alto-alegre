const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const { period } = require('../validation');
const ExcelJS = require('exceljs');
const periodo = req => period(req.query);
const arredondar = v => Math.round((v + Number.EPSILON) * 100) / 100;

const router = express.Router();
router.use(autenticar);

// Exportação histórica completa, independente dos filtros de período da tela.
router.get('/relatorios/geral.xlsx', async (req, res, next) => {
  try {
    const uid = req.usuario.id;
    const [trans, orc, metas, proj, gado] = await Promise.all([
      pool.query(`SELECT t.data, t.tipo, coalesce(c.nome,'Sem categoria') AS categoria, t.descricao,
                         t.valor::float AS valor, t.status, t.vencimento, t.forma_pagamento, t.observacoes
                  FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id
                  WHERE t.usuario_id=$1 ORDER BY t.data, t.id`, [uid]),
      pool.query(`SELECT o.ano, o.mes, c.nome AS categoria, o.valor_limite::float AS valor_limite
                  FROM orcamentos o JOIN categorias c ON c.id=o.categoria_id WHERE o.usuario_id=$1 ORDER BY o.ano,o.mes,c.nome`, [uid]),
      pool.query(`SELECT titulo, valor_alvo::float AS valor_alvo, valor_atual::float AS valor_atual, prazo, concluida
                  FROM metas WHERE usuario_id=$1 ORDER BY prazo NULLS LAST,titulo`, [uid]),
      pool.query(`SELECT d.descricao, d.valor::float AS valor, d.data_prevista, coalesce(c.nome,'Sem categoria') AS categoria, d.observacoes
                  FROM despesas_projetadas d LEFT JOIN categorias c ON c.id=d.categoria_id
                  WHERE d.usuario_id=$1 ORDER BY d.data_prevista`, [uid]),
      pool.query(`SELECT data, tipo, descricao, quantidade, peso_medio_arrobas::float AS peso_medio, valor::float AS valor,
                         parceiro, observacoes FROM mov_gado WHERE usuario_id=$1 ORDER BY data, id`, [uid])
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
      { header: 'Valor (R$)', key: 'valor', width: 16 }, { header: 'Status', key: 'status', width: 16 },
      { header: 'Vencimento', key: 'vencimento', width: 14 }, { header: 'Forma de pagamento', key: 'forma_pagamento', width: 22 },
      { header: 'Observações', key: 'observacoes', width: 40 }
    ], trans.rows);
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
    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="fazenda-alto-alegre-relatorio-geral.xlsx"');
    res.send(buffer);
  } catch (e) { next(e); }
});

// Apaga somente os dados financeiros do usuário autenticado, mantendo usuário e categorias.
router.delete('/dados-financeiros', async (req, res, next) => {
  if (req.body?.confirmacao !== 'APAGAR MEUS DADOS') return res.status(400).json({ erro: 'Confirmação inválida.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const uid = req.usuario.id;
    const transacoes = await client.query('DELETE FROM transacoes WHERE usuario_id=$1', [uid]);
    const orcamentos = await client.query('DELETE FROM orcamentos WHERE usuario_id=$1', [uid]);
    const metas = await client.query('DELETE FROM metas WHERE usuario_id=$1', [uid]);
    const projetadas = await client.query('DELETE FROM despesas_projetadas WHERE usuario_id=$1', [uid]);
    await client.query('COMMIT');
    res.json({ ok: true, removidos: { transacoes: transacoes.rowCount, orcamentos: orcamentos.rowCount, metas: metas.rowCount, despesasProjetadas: projetadas.rowCount } });
  } catch (e) { await client.query('ROLLBACK'); next(e); }
  finally { client.release(); }
});

// GET /api/dashboard?ano=&mes=
router.get('/dashboard', async (req, res) => {
  try {
    const { ano, mes, de, ate } = periodo(req);
    const uid = req.usuario.id;

    // Vendas de gado são acompanhadas separadamente no módulo Gado & Rebanho.
    const { rows: tot } = await pool.query(
      `SELECT t.tipo, sum(t.valor)::float AS total
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3
         AND (t.tipo <> 'receita' OR (
           c.nome IS DISTINCT FROM 'Gado de corte'
           AND c.nome IS DISTINCT FROM 'Venda de Gado'
           AND NOT EXISTS (
             SELECT 1 FROM mov_gado m
             WHERE m.usuario_id=t.usuario_id AND m.transacao_id=t.id AND m.tipo='venda'
           )
         ))
       GROUP BY t.tipo`, [uid, de, ate]);
    const receitas = tot.find(r => r.tipo === 'receita')?.total || 0;
    const despesas = tot.find(r => r.tipo === 'despesa')?.total || 0;

    // Pendências por vencimento (não pela data de lançamento): qualquer conta pendente
    // vencida ou a vencer aparece, independentemente do período filtrado.
    const { rows: pend } = await pool.query(
      `SELECT
         coalesce(sum(valor),0)::float AS pagar,
         count(*)::int AS qtd
       FROM transacoes WHERE usuario_id=$1 AND tipo='despesa' AND status='pendente' AND (vencimento IS NULL OR vencimento <= $2::date)`, [uid, ate]);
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
        AND (t.tipo <> 'receita' OR (
          c.nome IS DISTINCT FROM 'Gado de corte'
          AND c.nome IS DISTINCT FROM 'Venda de Gado'
          AND NOT EXISTS (
            SELECT 1 FROM mov_gado m
            WHERE m.usuario_id=t.usuario_id AND m.transacao_id=t.id AND m.tipo='venda'
          )
        ))
       GROUP BY t.tipo`,
      [uid, fmt(dePrev), fmt(atePrev)]);
    const recPrev = prev.find(r => r.tipo === 'receita')?.total || 0;
    const desPrev = prev.find(r => r.tipo === 'despesa')?.total || 0;

    // evolução dos últimos 12 meses (independente do filtro)
    const inicio12 = new Date(Date.UTC(ano, (mes || 12) - 12, 1));
    const { rows: serie } = await pool.query(
      `SELECT to_char(data, 'YYYY-MM') AS mes, tipo, sum(valor)::float AS total
       FROM transacoes WHERE usuario_id=$1 AND status='pago' AND data BETWEEN $2 AND $3
       GROUP BY 1, 2 ORDER BY 1`, [uid, fmt(inicio12), ate]);

    const { rows: catDesp } = await pool.query(
      `SELECT coalesce(c.nome,'Sem categoria') AS nome, c.cor, sum(t.valor)::float AS total
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.tipo='despesa' AND t.status='pago' AND t.data BETWEEN $2 AND $3
       GROUP BY c.nome, c.cor ORDER BY total DESC`, [uid, de, ate]);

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
      pendentesProximas: proximasTodas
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
      `SELECT t.data, t.tipo, c.nome AS categoria, t.descricao, t.valor::float, t.status, t.forma_pagamento
       FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
       WHERE t.usuario_id=$1 AND t.status='pago' AND t.data BETWEEN $2 AND $3${filtroCat}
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
      let csv = '\ufeffData;Tipo;Categoria;Descrição;Valor;Status;Forma de pagamento\n';
      for (const r of rows) csv += [r.data, r.tipo, r.categoria, r.descricao, String(r.valor).replace('.', ','), r.status, r.forma_pagamento].map(esc).join(';') + '\n';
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
      tabelas: maiores.map(t => ({ nome: t.tabela, registros: Number(t.registros), mb: +(Number(t.bytes) / 1024 / 1024).toFixed(2) }))
    });
  } catch (e) {
    if (!e.status) console.error('Falha armazenamento:', e.code || e.message);
    res.status(500).json({ erro: 'Erro ao consultar armazenamento.' });
  }
});

module.exports = router;
