export default async function run(page) {
  const r = {};
  await page.locator('input:visible').first().fill('admin');
  await page.locator('input[type=password]:visible').first().fill('aWeqpIz6LHaaJCoy_qnzQuzZ');
  await page.locator('button:visible:has-text("Entrar")').first().click();
  await page.waitForSelector('#hcg-entradas', { timeout: 30000, state: 'visible' });
  await page.locator('button:visible:has-text("Começar o dia")').first().click().catch(() => { });
  await page.waitForTimeout(1200);
  // cria 1 receita de teste em dezembro (recorrente, R$ 100)
  r.criado = await page.evaluate(async () => {
    const cats = await (await fetch('/api/planejamento/categorias')).json();
    const lista = Array.isArray(cats) ? cats : cats.categorias || cats;
    const leite = lista.find(c => c.nome.toLowerCase() === 'leite');
    const lr = await fetch('/api/transacoes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tipo: 'receita', categoria_id: leite.id, descricao: 'QA19b', valor: 100, data: '2026-12-10', status: 'pago', forma_pagamento: 'pix', caixa: 'recorrente' }) });
    return lr.status;
  });
  await page.waitForTimeout(800);
  // transferência de R$ 10 gado -> recorrente
  r.transfer = await page.evaluate(async () => {
    const tr = await fetch('/api/caixas/transferir', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caixa_origem: 'gado', caixa_destino: 'recorrente', valor: 10, data: '2026-12-16' }) });
    return tr.status;
  });
  await page.waitForTimeout(800);
  // dezembro: rec 100 entradas; saldos gado -10, rec 110
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.value = '12'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(1800);
  r.dez = {
    recEntradas: await page.locator('#hcr-entradas').textContent(),
    gadoSaldo: await page.locator('#hcg-saldo').textContent(),
    recSaldo: await page.locator('#hcr-saldo').textContent(),
    // cabeçalho (parte 18) deve bater com os cards (parte 19)
    headerGado: await page.locator('#home-caixa-gado').textContent(),
    headerRec: await page.locator('#home-caixa-recorrente').textContent()
  };
  await page.screenshot({ path: 'qa6-dez.png' });
  // novembro: entradas zeram, saldo continua
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.value = '11'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(1800);
  r.nov = {
    recEntradas: await page.locator('#hcr-entradas').textContent(),
    gadoLucro: await page.locator('#hcg-lucro').textContent(),
    gadoSaldo: await page.locator('#hcg-saldo').textContent(),
    recSaldo: await page.locator('#hcr-saldo').textContent()
  };
  await page.screenshot({ path: 'qa6-nov.png' });
  // limpeza: excluir QA19b e o par de transferência (excluir a saída exclui a entrada)
  r.limpeza = await page.evaluate(async () => {
    const lista = await (await fetch('/api/transacoes?porPagina=50&de=2026-12-01&ate=2026-12-31')).json();
    let n = 0;
    for (const tnd of lista.transacoes.filter(x => x.descricao === 'QA19b' || x.descricao.startsWith('Transferência'))) {
      await fetch('/api/transacoes/' + tnd.id, { method: 'DELETE' });
      n++;
    }
    return n;
  });
  return r;
}
