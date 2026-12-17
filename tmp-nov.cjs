const base = 'http://localhost:3000';
(async () => {
  const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'aWeqpIz6LHaaJCoy_qnzQuzZ' }) });
  const { token } = await lg.json();
  const h = { authorization: 'Bearer ' + token };
  const rk = await (await fetch(base + '/api/caixas/resultado?ano=2026&mes=11', { headers: h })).json();
  console.log('novembro:', JSON.stringify(rk, null, 1));
})().catch(e => { console.error(e.message); process.exit(1); });
