const express = require('express');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');
const v = require('../validation');
const hojeSaoPaulo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const router = express.Router();
router.use(autenticar);
for (const method of ['get', 'post', 'patch', 'delete']) {
  const original = router[method].bind(router);
  router[method] = (path, handler) => original(path, (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next));
}
router.param('id', (req, res, next, id) => v.integer(id) ? next() : res.status(400).json({ erro: 'ID inválido.' }));

// GET /api/contas-pagar?ano=&mes=&vencimento= — títulos com suas parcelas
// mes+vencimento=1: mostra apenas contas com parcelas vencendo no mês informado.
router.get('/', async (req, res) => {
  const ano = req.query.ano === undefined ? null : Number(req.query.ano);
  const mes = req.query.mes ? Number(req.query.mes) : null;
  const soVencimento = req.query.vencimento === '1';
  if (ano !== null && !v.integer(ano, 1900, 9998)) return res.status(400).json({ erro: 'Ano inválido.' });
  if (mes !== null && !v.integer(mes, 1, 12)) return res.status(400).json({ erro: 'Mês inválido.' });
  const filtroVenc = soVencimento && ano && mes
    ? `AND EXISTS (SELECT 1 FROM parcelas_contas pv WHERE pv.conta_id=cp.id AND extract(year from pv.vencimento)=$${ano ? 3 : 2} AND extract(month from pv.vencimento)=$${ano ? 4 : 3})`
    : '';
  const params = [req.usuario.id];
  let where = '';
  if (ano) { params.push(ano); where += `AND extract(year from cp.criado_em) <= $${params.length}`; }
  if (soVencimento && ano && mes) { params.push(ano, mes); }
  const { rows } = await pool.query(
    `SELECT cp.id, cp.titulo, cp.local, cp.valor_total, cp.parcelas AS total_parcelas, cp.observacoes, cp.criado_em,
            coalesce(sum(p.pago_acumulado),0)::float AS pago,
            coalesce(sum(CASE WHEN NOT p.paga THEN p.saldo ELSE 0 END),0)::float AS falta,
            count(*) FILTER (WHERE NOT p.paga AND p.vencimento < CURRENT_DATE)::int AS em_atraso,
            min(p.vencimento) FILTER (WHERE NOT p.paga) AS proximo_vencimento,
            json_agg(json_build_object('id',p.id,'numero',p.numero,'valor',p.valor::float,'valor_original',p.valor_original::float,
              'saldo',p.saldo::float,'pago_acumulado',p.pago_acumulado::float,'observacao',p.observacao,
              'abatimento_origem',p.abatimento_origem,'vencimento',p.vencimento,'paga',p.paga,'paga_em',p.paga_em,'forma',p.forma,'caixa',p.caixa,'transacao_id',p.transacao_id)
              ORDER BY p.numero) AS parcelas
     FROM contas_pagar cp
     JOIN parcelas_contas p ON p.conta_id = cp.id
     WHERE cp.usuario_id=$1 ${where} ${filtroVenc}
     GROUP BY cp.id
     ORDER BY cp.criado_em DESC`, params);
  res.json({ contas: rows, filtro_vencimento: Boolean(soVencimento && ano && mes) });
});

// Histórico auditável por conta.
router.get('/:id/historico', async (req, res) => {
  const contaId = Number(req.params.id);
  if (!v.integer(contaId)) return res.status(400).json({ erro:'Conta inválida.' });
  const { rows } = await pool.query(
    `SELECT h.id,h.tipo,h.motivo,h.detalhes,h.antes,h.depois,h.criado_em,u.username,u.nome AS usuario_nome
     FROM historico_contas_parcelas h
     JOIN usuarios u ON u.id=h.usuario_id
     WHERE h.conta_id=$1 AND h.usuario_id=$2
     ORDER BY h.criado_em DESC`, [contaId,req.usuario.id]);
  res.json({ historico:rows });
});

// POST /api/contas-pagar — cria título + N parcelas pendentes
// corpo: { titulo, local, valor_total, parcelas, primeiro_vencimento, forma, observacoes }
router.post('/', async (req, res) => {
  const b = req.body || {};
  const nParcelas = Number(b.parcelas);
  if (!v.text(b.titulo, 120)) return res.status(400).json({ erro: 'Informe o título da conta.' });
  if (!v.money(b.valor_total) || Number(b.valor_total) <= 0) return res.status(400).json({ erro: 'Informe o valor da conta.' });
  if (!v.integer(nParcelas, 1, 120)) return res.status(400).json({ erro: 'Informe o número de parcelas.' });
  if (!v.date(b.primeiro_vencimento)) return res.status(400).json({ erro: 'Informe o primeiro vencimento.' });
  if (b.local !== undefined && b.local !== null && String(b.local).trim() !== '' && !v.text(String(b.local).trim(), 120))
    return res.status(400).json({ erro: 'Informe um fornecedor válido.' });
  if (b.observacoes !== undefined && b.observacoes !== null && (typeof b.observacoes !== 'string' || b.observacoes.length > 5000))
    return res.status(400).json({ erro: 'Observação da conta inválida.' });
  if (b.forma && !v.formaPagamento(b.forma))
    return res.status(400).json({ erro: 'Forma de pagamento inválida.' });
  if (b.caixa !== undefined && b.caixa !== null && b.caixa !== '' && !v.caixaValido(b.caixa))
    return res.status(400).json({ erro: 'Caixa inválido.' });
  const total = Number(b.valor_total);
  const base = Math.floor(total * 100 / nParcelas) / 100; // parcela sem centavos quebrados
  const resto = Math.round((total - base * nParcelas) * 100) / 100;
  const primeiro = new Date(b.primeiro_vencimento + 'T12:00:00Z');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [conta] } = await client.query(
      'INSERT INTO contas_pagar (usuario_id,titulo,local,valor_total,parcelas,observacoes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [req.usuario.id, b.titulo.trim(), String(b.local || '').trim() || null, total, nParcelas, b.observacoes || null]);
    for (let i = 1; i <= nParcelas; i++) {
      const valor = i === nParcelas ? Math.round((base + resto) * 100) / 100 : base;
      const venc = new Date(Date.UTC(primeiro.getUTCFullYear(), primeiro.getUTCMonth() + i - 1, primeiro.getUTCDate()));
      await client.query(
        'INSERT INTO parcelas_contas (conta_id,numero,valor,valor_original,saldo,pago_acumulado,vencimento,forma,caixa) VALUES ($1,$2,$3,$3,$3,0,$4,$5,$6)',
        [conta.id, i, valor, venc.toISOString().slice(0, 10), b.forma || 'dinheiro', b.caixa || null]);
    }
    await client.query('COMMIT');
    res.status(201).json(conta);
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

async function snapshotParcelas(client, contaId) {
  const { rows } = await client.query(
    `SELECT id,numero,valor,valor_original,saldo,pago_acumulado,vencimento,paga,paga_em,forma,caixa,transacao_id,observacao,abatimento_origem
     FROM parcelas_contas WHERE conta_id=$1 ORDER BY numero`, [contaId]);
  return JSON.stringify(rows);
}

async function valorSaldoParcela(p) {
  return Number(p.saldo != null ? p.saldo : p.valor);
}

// Edita valor, vencimento e observação antes do pagamento.
router.patch('/parcela/:id/editar', async (req, res) => {
  const b = req.body || {};
  const valor = Number(b.valor);
  if (!v.money(valor) || valor <= 0) return res.status(400).json({ erro: 'Informe um valor maior que zero.' });
  if (!v.date(b.vencimento)) return res.status(400).json({ erro: 'Data de vencimento inválida.' });
  if (b.observacao !== undefined && (typeof b.observacao !== 'string' || b.observacao.length > 5000))
    return res.status(400).json({ erro: 'Observação inválida.' });
  const redistribuir = b.redistribuir === true;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [p] } = await client.query(
      `SELECT p.*, cp.usuario_id FROM parcelas_contas p JOIN contas_pagar cp ON cp.id=p.conta_id
       WHERE p.id=$1 AND cp.usuario_id=$2 FOR UPDATE`, [req.params.id, req.usuario.id]);
    if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Parcela não encontrada.' }); }
    if (p.paga) { await client.query('ROLLBACK'); return res.status(409).json({ erro: 'Parcela paga precisa ser estornada antes da edição.' }); }
    const antes = await snapshotParcelas(client, p.conta_id);
    const antigo = Number(p.valor);
    await client.query(
      'UPDATE parcelas_contas SET valor=$1, valor_original=COALESCE(valor_original,$1), saldo=GREATEST(0,$1-pago_acumulado), vencimento=$2, observacao=$3 WHERE id=$4',
      [valor, b.vencimento, b.observacao || null, p.id]);
    if (redistribuir) {
      let diferenca = valor - antigo;
      if (diferenca > 0) {
        const { rows: seguintes } = await client.query(
          `SELECT * FROM parcelas_contas WHERE conta_id=$1 AND numero>$2 AND NOT paga ORDER BY numero FOR UPDATE`, [p.conta_id, p.numero]);
        for (const q of seguintes) {
          if (diferenca <= 0) break;
          const base = Number(q.saldo != null ? q.saldo : q.valor);
          const reduzir = Math.min(base, diferenca);
          const novo = Math.round((base - reduzir) * 100) / 100;
          await client.query('UPDATE parcelas_contas SET valor=$1, valor_original=COALESCE(valor_original,$1), saldo=GREATEST(0,$1-pago_acumulado) WHERE id=$2',
            [novo, q.id]);
          diferenca = Math.round((diferenca - reduzir) * 100) / 100;
        }
      } else if (diferenca < 0) {
        let acrescimo = -diferenca;
        const { rows: seguintes } = await client.query(
          `SELECT * FROM parcelas_contas WHERE conta_id=$1 AND numero>$2 AND NOT paga ORDER BY numero FOR UPDATE`, [p.conta_id, p.numero]);
        for (const q of seguintes) {
          if (acrescimo <= 0) break;
          const base = Number(q.saldo != null ? q.saldo : q.valor);
          const novo = Math.round((base + acrescimo) * 100) / 100;
          await client.query('UPDATE parcelas_contas SET valor=$1, valor_original=COALESCE(valor_original,$1), saldo=GREATEST(0,$1-pago_acumulado) WHERE id=$2', [novo, q.id]);
          acrescimo = 0;
        }
      }
    }
    const { rows: [total] } = await client.query(
      'SELECT round(coalesce(sum(valor),0)::numeric,2)::float AS total FROM parcelas_contas WHERE conta_id=$1', [p.conta_id]);
    await client.query('UPDATE contas_pagar SET valor_total=$1 WHERE id=$2', [total.total, p.conta_id]);
    const depois = await snapshotParcelas(client, p.conta_id);
    await client.query(
      'INSERT INTO historico_contas_parcelas (usuario_id,conta_id,parcela_id,tipo,motivo,detalhes,antes,depois) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',
      [req.usuario.id, p.conta_id, p.id, 'edicao', b.motivo || null, `Parcela ${p.numero} alterada para R$ ${valor.toFixed(2).replace('.',',')}.`, antes, depois]);
    await client.query('COMMIT');
    res.json({ ok: true, valor_total: total.total });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

// Prévia da edição da parcela, antes de salvar.
router.post('/parcela/:id/previsao-edicao', async (req, res) => {
  const b = req.body || {};
  const valor = Number(b.valor);
  if (!v.money(valor) || valor <= 0) return res.status(400).json({ erro:'Informe um valor maior que zero.' });
  if (!v.date(b.vencimento)) return res.status(400).json({ erro:'Data de vencimento inválida.' });
  const client = await pool.connect();
  try {
    const { rows:[p] } = await client.query(
      `SELECT p.*, cp.usuario_id FROM parcelas_contas p JOIN contas_pagar cp ON cp.id=p.conta_id
       WHERE p.id=$1 AND cp.usuario_id=$2`, [req.params.id,req.usuario.id]);
    if (!p) return res.status(404).json({ erro:'Parcela não encontrada.' });
    if (p.paga) return res.status(409).json({ erro:'Parcela paga precisa ser estornada antes da edição.' });
    const { rows: parcelas } = await client.query(
      `SELECT id,numero,valor,saldo,paga,pago_acumulado,vencimento FROM parcelas_contas
       WHERE conta_id=$1 ORDER BY numero`, [p.conta_id]);
    const before = parcelas.map(q=>({numero:q.numero,valor:Number(q.valor),saldo:Number(q.saldo != null?q.saldo:q.valor),paga:q.paga}));
    const after = before.map(q=>({...q}));
    after[p.numero-1].valor = valor;
    after[p.numero-1].saldo = Math.max(0, valor-Number(p.pago_acumulado||0));
    if (b.redistribuir === true) {
      let diferenca = valor - Number(p.valor);
      if (diferenca < 0) {
        let acrescimo = -diferenca;
        for (let i=p.numero;i<after.length;i++) {
          if (acrescimo<=0) break;
          after[i].valor = Math.round((after[i].valor + acrescimo)*100)/100;
          after[i].saldo = Math.round((after[i].saldo + acrescimo)*100)/100;
          acrescimo = 0;
        }
      } else if (diferenca > 0) {
        let restante = diferenca;
        for (let i=p.numero;i<after.length;i++) {
          if (restante<=0) break;
          const reduzir = Math.min(after[i].saldo,restante);
          after[i].valor = Math.round((after[i].valor-reduzir)*100)/100;
          after[i].saldo = Math.round((after[i].saldo-reduzir)*100)/100;
          restante = Math.round((restante-reduzir)*100)/100;
        }
      }
    }
    const total = after.reduce((s,q)=>s+q.valor,0);
    res.json({antes:before,depois:after,total_novo:Math.round(total*100)/100});
  } finally { client.release(); }
});

// Prévia antes da confirmação do pagamento.
router.post('/parcela/:id/previsao-pagamento', async (req, res) => {
  const valor = Number(req.body?.valor);
  if (!v.money(valor) || valor <= 0) return res.status(400).json({ erro: 'Informe um valor maior que zero.' });
  const client = await pool.connect();
  try {
    const { rows: [p] } = await client.query(
      `SELECT p.*, cp.titulo, cp.usuario_id, cp.parcelas FROM parcelas_contas p JOIN contas_pagar cp ON cp.id=p.conta_id
       WHERE p.id=$1 AND cp.usuario_id=$2`, [req.params.id, req.usuario.id]);
    if (!p) return res.status(404).json({ erro: 'Parcela não encontrada.' });
    if (p.paga) return res.status(409).json({ erro: 'Parcela já estava paga.' });
    const { rows: abertas } = await client.query(
      `SELECT numero,valor,valor_original,saldo,paga FROM parcelas_contas WHERE conta_id=$1 ORDER BY numero`, [p.conta_id]);
    const restanteConta = abertas.filter(q => !q.paga).reduce((s, q) => s + Number(q.saldo != null ? q.saldo : q.valor), 0);
    const before = abertas.map(q => ({ numero:q.numero, valor:Number(q.valor), saldo:Number(q.saldo != null ? q.saldo : q.valor), paga:q.paga }));
    const after = before.map(q => ({ ...q }));
    let restantePagamento = valor;
    for (let i = p.numero - 1; i < after.length && restantePagamento > 0; i++) {
      const q = after[i];
      if (q.paga) continue;
      const aplicar = Math.min(q.saldo, restantePagamento);
      q.saldo = Math.round((q.saldo - aplicar) * 100) / 100;
      if (q.saldo <= 0) q.paga = true;
      restantePagamento = Math.round((restantePagamento - aplicar) * 100) / 100;
    }
    const excesso = valor > restanteConta;
    const restanteDepois = after.filter(q=>!q.paga).reduce((s,q)=>s+q.saldo,0);
    res.json({ antes: before, depois: after, valor, restante_conta: Math.round(restanteDepois*100)/100, excedente: excesso ? valor - restanteConta : 0, confirmar_excesso: excesso });
  } finally { client.release(); }
});

// PATCH /api/contas-pagar/parcela/:id/pagar — baixa a parcela e lança a despesa paga (cai em todos os relatórios)
router.patch('/parcela/:id/pagar', async (req, res) => {
  const b = req.body || {};
  if (b.forma && !v.formaPagamento(b.forma))
    return res.status(400).json({ erro: 'Forma de pagamento inválida.' });
  if (b.caixa !== undefined && b.caixa !== null && b.caixa !== '' && !v.caixaValido(b.caixa))
    return res.status(400).json({ erro: 'Escolha de qual caixa saiu o pagamento.' });
  const caixaPgto = b.caixa || null;
  const valorInformado = b.valor === undefined || b.valor === null ? null : Number(b.valor);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [p] } = await client.query(
       `SELECT p.*, cp.titulo, cp.local, cp.usuario_id, cp.parcelas
       FROM parcelas_contas p JOIN contas_pagar cp ON cp.id=p.conta_id
       WHERE p.id=$1 AND cp.usuario_id=$2 FOR UPDATE`, [req.params.id, req.usuario.id]);
    if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Parcela não encontrada.' }); }
    if (p.paga) { await client.query('ROLLBACK'); return res.status(409).json({ erro: 'Parcela já estava paga.' }); }
    const valorPago = valorInformado === null
      ? Number(p.saldo != null ? p.saldo : p.valor)
      : valorInformado;
    if (!v.money(valorPago) || valorPago <= 0) { await client.query('ROLLBACK'); return res.status(400).json({ erro: 'Informe um valor maior que zero.' }); }
    const pagaEm = b.paga_em === undefined ? hojeSaoPaulo() : b.paga_em;
    if (!v.date(pagaEm)) { await client.query('ROLLBACK'); return res.status(400).json({ erro: 'Data efetiva do pagamento inválida.' }); }
    const antes = await snapshotParcelas(client, p.conta_id);
    const { rows: abertas } = await client.query(
      `SELECT * FROM parcelas_contas WHERE conta_id=$1 AND NOT paga ORDER BY numero FOR UPDATE`, [p.conta_id]);
    const restanteConta = abertas.reduce((s, q) => s + Number(q.saldo != null ? q.saldo : q.valor), 0);
    if (valorPago > Math.round(restanteConta * 100) / 100) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro:'O valor informado excede o restante da conta.', confirmar_excesso:true, excedente: Math.round((valorPago-restanteConta)*100)/100 });
    }
    const { rows: cat } = await client.query(
      `INSERT INTO categorias (nome,tipo,cor) VALUES ('Contas a Pagar','despesa','#c0392b')
       ON CONFLICT (nome,tipo) DO UPDATE SET nome=categorias.nome RETURNING id`);
    let restante = valorPago;
    const transacoesPagas = [];
    for (const q of abertas) {
      if (q.numero < p.numero || restante <= 0) continue;
      const base = Number(q.saldo != null ? q.saldo : q.valor);
      if (q.numero > p.numero) {
        const aplicar = Math.min(base, restante);
        if (aplicar <= 0) continue;
        const novoSaldo = Math.round((base - aplicar) * 100) / 100;
        await client.query(
          `UPDATE parcelas_contas SET valor=$1,valor_original=COALESCE(valor_original,$1),saldo=$1,pago_acumulado=0,paga=$2,paga_em=$3,
           forma=$4,caixa=$5,transacao_id=NULL,abatimento_origem=$6 WHERE id=$7`,
          [novoSaldo, novoSaldo <= 0, novoSaldo <= 0 ? pagaEm : null, b.forma || q.forma, caixaPgto, true, q.id]);
        restante = Math.round((restante - aplicar) * 100) / 100;
        transacoesPagas.push({ parcela:q.numero, aplicado:aplicar, paga:novoSaldo<=0, abatimento:true });
        continue;
      }
      const aplicar = Math.min(base, restante);
      if (aplicar <= 0) continue;
      const pagoAcumulado = q.numero === p.numero
        ? valorPago
        : Math.round((Number(q.pago_acumulado || 0) + aplicar) * 100) / 100;
      const novoSaldo = Math.round((base - aplicar) * 100) / 100;
      const estaPaga = novoSaldo <= 0;
      let transacaoId = q.transacao_id;
      if (estaPaga) {
        if (q.numero === p.numero) {
          const descricao = p.parcelas > 1 ? `${p.titulo} — parcela ${p.numero}/${p.parcelas}` : p.titulo;
          if (transacaoId) {
            await client.query(`UPDATE transacoes SET valor=$1, data=$2, vencimento=$3, forma_pagamento=$4, caixa=$5, observacoes=$6, atualizado_em=now()
                                WHERE id=$7 AND usuario_id=$8`, [pagoAcumulado,pagaEm,q.vencimento,b.forma||q.forma,caixaPgto,p.local?`Local: ${p.local}`:null,transacaoId,req.usuario.id]);
          } else {
            const { rows:[transacao] } = await client.query(
              `INSERT INTO transacoes (usuario_id,tipo,categoria_id,descricao,valor,data,vencimento,status,forma_pagamento,caixa,observacoes)
               VALUES ($1,'despesa',$2,$3,$4,$5,$6,'pago',$7,$8,$9) RETURNING id`,
              [req.usuario.id,cat[0].id,descricao,pagoAcumulado,pagaEm,q.vencimento,b.forma||q.forma,caixaPgto,p.local?`Local: ${p.local}`:null]);
            transacaoId=transacao.id;
          }
        }
      } else if (q.numero === p.numero) {
        const descricao = p.parcelas > 1 ? `${p.titulo} — parcela ${p.numero}/${p.parcelas} (pagamento parcial)` : `${p.titulo} (pagamento parcial)`;
        if (transacaoId) {
          await client.query(`UPDATE transacoes SET valor=$1, data=$2, vencimento=$3, forma_pagamento=$4, caixa=$5, observacoes=$6, atualizado_em=now()
                              WHERE id=$7 AND usuario_id=$8`, [pagoAcumulado,pagaEm,q.vencimento,b.forma||q.forma,caixaPgto,p.local?`Local: ${p.local}`:null,transacaoId,req.usuario.id]);
        } else {
          const { rows:[transacao] } = await client.query(
            `INSERT INTO transacoes (usuario_id,tipo,categoria_id,descricao,valor,data,vencimento,status,forma_pagamento,caixa,observacoes)
             VALUES ($1,'despesa',$2,$3,$4,$5,$6,'pago',$7,$8,$9) RETURNING id`,
            [req.usuario.id,cat[0].id,descricao,pagoAcumulado,pagaEm,q.vencimento,b.forma||q.forma,caixaPgto,p.local?`Local: ${p.local}`:null]);
          transacaoId=transacao.id;
        }
      }
      await client.query(
        `UPDATE parcelas_contas SET paga=$1,paga_em=$2,forma=$3,transacao_id=$4,pago_acumulado=$5,saldo=$6,caixa=$7,
         abatimento_origem=$8 WHERE id=$9`,
        [estaPaga,pagaEm,b.forma||q.forma,transacaoId,pagoAcumulado,novoSaldo,caixaPgto,q.numero>p.numero?aplicar>0:false,q.id]);
      restante = Math.round((restante-aplicar)*100)/100;
      transacoesPagas.push({ parcela:q.numero, aplicado:aplicar, paga:estaPaga });
    }
    const depois = await snapshotParcelas(client,p.conta_id);
    const tipoPagamento = valorPago > p.valor ? 'abatimento' : valorPago < Number(p.valor) ? 'parcial' : 'pagamento';
    const detalhePagamento = tipoPagamento === 'abatimento'
      ? `Parcela ${p.numero}/${p.parcelas} paga: R$ ${valorPago.toFixed(2).replace('.',',')} (valor da parcela R$ ${Number(p.valor).toFixed(2).replace('.',',')} + abatimento de R$ ${(valorPago-Number(p.valor)).toFixed(2).replace('.',',')} nas parcelas restantes).`
      : valorPago < Number(p.valor)
        ? `Pagamento parcial da parcela ${p.numero}/${p.parcelas}: R$ ${valorPago.toFixed(2).replace('.',',')}.`
        : `Parcela ${p.numero}/${p.parcelas} paga: R$ ${valorPago.toFixed(2).replace('.',',')}.`;
    await client.query(
      'INSERT INTO historico_contas_parcelas (usuario_id,conta_id,parcela_id,tipo,motivo,detalhes,antes,depois) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',
      [req.usuario.id,p.conta_id,p.id,tipoPagamento,b.motivo||null,detalhePagamento,antes,depois]);
    await client.query('COMMIT');
    res.json({ ok:true,paga_em:pagaEm,valor_pago:valorPago,transacoes:transacoesPagas });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

// PATCH /api/contas-pagar/parcela/:id/estornar — desfaz baixa e remove a despesa lançada
router.patch('/parcela/:id/estornar', async (req, res) => {
  const b = req.body || {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [p] } = await client.query(
      `SELECT p.*, cp.titulo, cp.usuario_id FROM parcelas_contas p JOIN contas_pagar cp ON cp.id=p.conta_id
       WHERE p.id=$1 AND cp.usuario_id=$2 FOR UPDATE`, [req.params.id, req.usuario.id]);
    if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Parcela não encontrada.' }); }
    const { rows: [historico] } = await client.query(
      `SELECT antes,depois,detalhes FROM historico_contas_parcelas
       WHERE conta_id=$1 AND parcela_id=$2 AND tipo IN ('pagamento','abatimento','parcial')
       ORDER BY criado_em DESC LIMIT 1`, [p.conta_id,p.id]);
    if (historico) {
      const antesEstorno = await snapshotParcelas(client,p.conta_id);
      const snapshot = historico.antes;
      const transIds = (historico.depois || []).map(q => q.transacao_id).filter(Boolean);
      for (const transacaoId of transIds)
        await client.query('DELETE FROM transacoes WHERE id=$1 AND usuario_id=$2', [transacaoId,req.usuario.id]);
      for (const q of snapshot) {
        await client.query(
          `UPDATE parcelas_contas SET valor=$1,valor_original=$2,saldo=$3,pago_acumulado=$4,paga=$5,paga_em=$6,
           forma=$7,transacao_id=$8,observacao=$9,abatimento_origem=$10 WHERE id=$11`,
          [q.valor,q.valor_original != null?q.valor_original:q.valor,q.saldo,q.pago_acumulado,q.paga,q.paga_em,q.forma,q.transacao_id,q.observacao,q.abatimento_origem,q.id]);
      }
      const depoisEstorno = await snapshotParcelas(client,p.conta_id);
      await client.query(
        'INSERT INTO historico_contas_parcelas (usuario_id,conta_id,parcela_id,tipo,motivo,detalhes,antes,depois) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',
        [req.usuario.id,p.conta_id,p.id,'estorno',b?.motivo||null,`Parcela ${p.numero}/${p.parcelas}: estorno do ${historico.detalhes||'pagamento'}.`,antesEstorno,depoisEstorno]);
    } else {
      if (!p.transacao_id) { await client.query('ROLLBACK'); return res.status(409).json({ erro:'Esta parcela antiga não tem vínculo financeiro seguro. Requer conciliação manual.' }); }
      await client.query('DELETE FROM transacoes WHERE id=$1 AND usuario_id=$2', [p.transacao_id,req.usuario.id]);
      await client.query(
        'UPDATE parcelas_contas SET paga=false,paga_em=NULL,transacao_id=NULL,pago_acumulado=0,saldo=COALESCE(valor_original,valor),abatimento_origem=false WHERE id=$1',
        [p.id]);
    }
    const { rows:[total] }=await client.query('SELECT round(coalesce(sum(valor),0)::numeric,2)::float AS total FROM parcelas_contas WHERE conta_id=$1',[p.conta_id]);
    await client.query('UPDATE contas_pagar SET valor_total=$1 WHERE id=$2',[total.total,p.conta_id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

// DELETE /api/contas-pagar/:id — apaga título, parcelas e as despesas já pagas vinculadas
router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [conta] } = await client.query(
      'SELECT id FROM contas_pagar WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.params.id, req.usuario.id]);
    if (!conta) { await client.query('ROLLBACK'); return res.status(404).json({ erro: 'Conta não encontrada.' }); }
    await client.query(`DELETE FROM transacoes t USING parcelas_contas p WHERE p.conta_id=$1 AND p.transacao_id=t.id AND t.usuario_id=$2`, [conta.id, req.usuario.id]);
    await client.query('DELETE FROM contas_pagar WHERE id=$1 AND usuario_id=$2', [conta.id, req.usuario.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
});

module.exports = router;
