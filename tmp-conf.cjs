const base = 'http://localhost:3000';
(async () => {
  const l = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'aWeqpIz6LHaaJCoy_qnzQuzZ' }) });
  const { token } = await l.json();
  for (const q of ['ano=2026', 'ano=2026&mes=12', 'ano=2026&mes=11']) {
    const r = await (await fetch(base + '/api/caixas/resultado?' + q, { headers: { authorization: 'Bearer ' + token } })).json();
    console.log(q, '=>', JSON.stringify({ g: r.gado, rc: r.recorrente, t: r.total, sc: r.sem_caixa }));
  }
})().catch(e => { console.error(e.message); process.exit(1) });
