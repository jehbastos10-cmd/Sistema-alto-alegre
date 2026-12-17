ÇA export default async function run(page) {
  const r = {};
  await page.locator('input:visible').first().fill('admin');
  await page.locator('input[type=password]:visible').first().fill('aWeqpIz6LHaaJCoy_qnzQuzZ');
  await page.locator('button:visible:has-text("Entrar")').first().click();
  await page.waitForFunction(() => document.querySelector('#hcg-entradas')?.offsetParent !== null, { timeout: 60000 });
  await page.locator('button:visible:has-text("Começar o dia")').first().click().catch(() => { });
  await page.waitForTimeout(1500);
  // criar QA19b em dezembro (rec, 100)
  r.criado = await page.evaluate(async () => {
    const cats = await (await fetch('/api/planejamento/categorias')).json();
    const lista = Array.isArray(cats) ? cats : cats.categorias || cats;
    const leite = lista.find(c => c.nome.toLowerCase() === 'leite');
    const lr = await fetch('/api/transacoes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tipo: 'receita', categoria_id: leite.id, descricao: 'QA19b', valor: 100, data: '2026-12-10', status: 'pago', forma_pagamento: 'pix', caixa: 'recorrente' }) });
    return lr.status;
  });
  // esperar a Home refletir (recarrega a home)
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.value = '12'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.querySelector('#hcr-entradas')?.textContent.includes('100'), { timeout: 40000 });
  r.dezRecEntradas = await page.locator('#hcr-entradas').textContent();
  await page.screenshot({ path: 'qa8-dez.png' });
  // transferência de 10
  await page.evaluate(async () => {
    await fetch('/api/caixas/transferir', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caixa_origem: 'gado', caixa_destino: 'recorrente', valor: 10, data: '2026-12-16' }) });
  });
  // recarregar home e conferir saldo incluindo transferência
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(2500);
  r.dezSaldoGado = await page.locator('#hcg-saldo').textContent();
  r.dezSaldoRec = await page.locator('#hcr-saldo').textContent();
  r.dezHeaderGado = await page.locator('#home-caixa-gado').textContent();
  r.dezHeaderRec = await page.locator('#home-caixa-recorrente').textContent();
  await page.screenshot({ path: 'qa8-dez-tr.png' });
  // novembro: entradas devem zerar
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.value = '11'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => !document.querySelector('#hcr-entradas')?.textContent.includes('100'), { timeout: 40000 });
  r.novRecEntradas = await page.locator('#hcr-entradas').textContent();
  r.novGadoLucro = await page.locator('#hcg-lucro').textContent();
  r.novSaldoGado = await page.locator('#hcg-saldo').textContent();
  r.novSaldoRec = await page.locator('#hcr-saldo').textContent();
  await page.screenshot({ path: 'qa8-nov.png' });
  // limpeza
  r.limpeza = await page.evaluate(async () => {
    const lista = await (await fetch('/api/transacoes?porPagina=50&de=2026-12-01&ate=2026-12-31')).json();
    let n = 0;
    for (const t of lista.transacoes.filter(x => x.descricao === 'QA19b' || x.descricao.startsWith('Transferência'))) { await fetch('/api/transacoes/' + t.id, { method: 'DELETE' }); n++; }
    return n;
  });
  return r;
}
