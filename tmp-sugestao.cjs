const base = 'http://localhost:3000';
(async () => {
  const l = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'aWeqpIz6LHaaJCoy_qnzQuzZ' }) });
  const { token } = await l.json();
  const cats = await (await fetch(base + '/api/planejamento/categorias', { headers: { authorization: 'Bearer ' + token } })).json();
  const lista = Array.isArray(cats) ? cats : cats.categorias || cats;
  const r = lista.find(c => c.nome.toLowerCase() === 'rendimento');
  console.log('categoria:', JSON.stringify(r));
  const s = await (await fetch(base + '/api/transacoes/sugestao-caixa?categoria_id=' + r.id, { headers: { authorization: 'Bearer ' + token } })).json();
  console.log('sugestão:', JSON.stringify(s));
})().catch(e => { console.error(e.message); process.exit(1) });
