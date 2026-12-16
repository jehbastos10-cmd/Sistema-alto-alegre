export default async function run(page, ui) {
  await page.setViewportSize({ width: 390, height: 844 });
  const snap = await ui.snapshot();
  const btnEntrar = snap.match(/@(e\d+) button "Entrar"/)?.[1];
  const campoUser = snap.match(/@(e\d+) textbox\n/)?.[1];
  await ui.fill(campoUser, 'admin');
  await ui.fill('@e2', 'aWeqpIz6LHaaJCoy_qnzQuzZ');
  await ui.click(btnEntrar);
  await page.waitForFunction(() => !document.querySelector('#app').hidden, null, { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const d = document.querySelector('#modal-dica-diaria'); if (d && d.open) d.close(); });
  await page.evaluate(() => document.querySelector('.sidebar nav a[data-pagina=contas]').click());
  await page.waitForTimeout(1000);
  return await page.evaluate(() => {
    const f = document.querySelector('.filtros-periodo');
    const rect = f.getBoundingClientRect();
    const cs = getComputedStyle(f);
    const topo = document.querySelector('.topo');
    return { left: Math.round(rect.left), width: Math.round(rect.width), right: Math.round(rect.right), pos: cs.position, gridArea: cs.gridArea, justify: cs.justifySelf, topoCols: getComputedStyle(topo).gridTemplateColumns, topoDisplay: getComputedStyle(topo).display };
  });
}
