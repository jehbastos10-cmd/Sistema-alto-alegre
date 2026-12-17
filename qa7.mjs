export default async function run(page) {
  const r = { respostas: [] };
  page.on('response', async res => {
    if (res.url().includes('/caixas/resultado')) {
      r.respostas.push({ url: res.url(), status: res.status(), body: (await res.text()).slice(0, 160) });
    }
  });
  page.on('console', m => { if (m.type() === 'error') r.respostas.push({ console: m.text().slice(0, 120) }); });
  await page.locator('input:visible').first().fill('admin');
  await page.locator('input[type=password]:visible').first().fill('aWeqpIz6LHaaJCoy_qnzQuzZ');
  await page.locator('button:visible:has-text("Entrar")').first().click();
  await page.waitForSelector('#hcg-entradas', { timeout: 30000, state: 'visible' });
  await page.locator('button:visible:has-text("Começar o dia")').first().click().catch(() => { });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const s = document.getElementById('filtro-mes'); s.value = '11'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(2500);
  r.novRecEntradas = await page.locator('#hcr-entradas').textContent();
  r.mesSel = await page.evaluate(() => document.getElementById('filtro-mes').value);
  // limpeza QA19b se existir
  r.limpeza = await page.evaluate(async () => {
    const lista = await (await fetch('/api/transacoes?porPagina=50&de=2026-12-01&ate=2026-12-31')).json();
    let n = 0;
    for (const t of lista.transacoes.filter(x => x.descricao === 'QA19b')) { await fetch('/api/transacoes/' + t.id, { method: 'DELETE' }); n++; }
    return n;
  });
  return r;
}
