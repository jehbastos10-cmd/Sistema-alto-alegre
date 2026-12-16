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
  return await page.evaluate(() => {
    let regraNovas = 0;
    for (const sheet of document.styleSheets) {
      try { for (const rule of sheet.cssRules) if (rule.cssText && rule.cssText.includes('min-width: 0 !important')) regraNovas++; } catch { }
    }
    const card = document.querySelector('#card-locais-rebanho') || document.querySelector('.tabela-card');
    const sub = document.querySelector('.sub-abas');
    return { regraNovas, cardW: card ? Math.round(card.getBoundingClientRect().width) : null, subW: sub ? Math.round(sub.getBoundingClientRect().width) : null, subOverflow: sub ? getComputedStyle(sub).overflowX : null };
  });
}
