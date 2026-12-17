const base = 'http://localhost:3000';
(async () => {
  const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'aWeqpIz6LHaaJCoy_qnzQuzZ' }) });
  const { token } = await lg.json();
  const h = { authorization: 'Bearer ' + token };
  for (const q of ['ano=2026&mes=12', 'ano=2026&mes=11']) {
    const rk = await (await fetch(base + '/api/caixas/resultado?' + q, { headers: h })).json();
    console.log(q, '=> rec.entradas:', rk.recorrente.entradas, '| gado.entradas:', rk.gado.entradas, '| sc.saldo:', rk.sem_caixa.saldo_atual);
  }
  const lista = await (await fetch(base + '/api/transacoes?porPagina=50', { headers: h })).json();
  console.log('transações:', JSON.stringify(lista.transacoes.map(t => ({ id: t.id, d: t.descricao, v: t.valor, dt: t.data }))));
})().catch(e => { console.error(e.message); process.exit(1); });
