const base = 'http://localhost:3000';
(async () => {
  const l = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'aWeqpIz6LHaaJCoy_qnzQuzZ' }) });
  const { token } = await l.json();
  if (!token) { console.log('rate limited, aguarde'); return; }
  const h = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  // transferência de teste 10 gado -> recorrente
  const tr = await (await fetch(base + '/api/caixas/transferir', { method: 'POST', headers: h, body: JSON.stringify({ caixa_origem: 'gado', caixa_destino: 'recorrente', valor: 10, data: '2026-12-16' }) })).json();
  const rk = await (await fetch(base + '/api/caixas/resultado?ano=2026&mes=12', { headers: h })).json();
  const saldos = await (await fetch(base + '/api/caixas/saldos', { headers: h })).json();
  console.log('resultado:', JSON.stringify({ gado: rk.gado.saldo_atual, rec: rk.recorrente.saldo_atual }));
  console.log('saldos (cabeçalho):', JSON.stringify({ gado: saldos.gado, rec: saldos.recorrente }));
  console.log('iguais?', rk.gado.saldo_atual === saldos.gado && rk.recorrente.saldo_atual === saldos.recorrente ? 'SIM' : 'NÃO');
  // entradas/despesas/lucro não mudam com a transferência
  console.log('entradas gado (deve ser 0):', rk.gado.entradas, '| rec:', rk.recorrente.entradas);
  // limpar
  await fetch(base + '/api/transacoes/' + tr.origem.id, { method: 'DELETE', headers: h });
  const rk2 = await (await fetch(base + '/api/caixas/resultado?ano=2026&mes=12', { headers: h })).json();
  console.log('após excluir par:', JSON.stringify({ gado: rk2.gado.saldo_atual, rec: rk2.recorrente.saldo_atual }));
})().catch(e => { console.error(e.message); process.exit(1); });
