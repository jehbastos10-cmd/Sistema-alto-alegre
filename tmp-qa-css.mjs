export default async function run(page, ui) {
  const snap = await ui.snapshot();
  const btnEntrar = snap.match(/@(e\d+) button "Entrar"/)?.[1];
  const campoUser = snap.match(/@(e\d+) textbox\n/)?.[1];
  await ui.fill(campoUser, 'admin');
  await ui.fill('@e2', 'aWeqpIz6LHaaJCoy_qnzQuzZ');
  await ui.click(btnEntrar);
  await page.waitForFunction(() => !document.querySelector('#app').hidden, null, { timeout: 20000 });
  await page.waitForTimeout(1000);
  await page.evaluate(() => { const d = document.querySelector('#modal-dica-diaria'); if (d && d.open) d.close(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  // recarga forçada já em 390px
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.querySelector('#app') || document.querySelector('#app').hidden === false, null, { timeout: 20000 }).catch(() => { });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { const d = document.querySelector('#modal-dica-diaria'); if (d && d.open) d.close(); });
  const out = {};
  for (const pag of ['home', 'gado', 'leite', 'silagem', 'equipamentos', 'planejamento', 'relatorios', 'contas', 'resultados', 'transacoes', 'dashboard']) {
    await page.evaluate(p => { const a = document.querySelector(`.sidebar nav a[data-pagina=${p}]`); if (a) a.click(); }, pag);
    await page.waitForTimeout(1000);
    out[pag] = await page.evaluate(() => {
      const cw = document.documentElement.clientWidth;
      const itens = [];
      for (const el of document.querySelectorAll('.pagina.ativo, .pagina.ativo *')) {
        const rect = el.getBoundingClientRect();
        if (rect.right > cw + 2 && rect.width > 60) {
          const cls = typeof el.className === 'string' ? el.className.split(' ').slice(0, 2).join('.') : '';
          itens.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + '→' + Math.round(rect.right));
          if (itens.length >= 4) break;
        }
      }
      return { ov: document.documentElement.scrollWidth - cw, itens };
    });
    await page.screenshot({ path: `artifacts/f-${pag}.png`, fullPage: true });
  }
  return out;
}
