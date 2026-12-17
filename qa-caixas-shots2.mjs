export default async function run(page, ui) {
  await page.locator('input[type=text], input:not([type])').first().fill('admin');
  await page.locator('input[type=password]').first().fill('aWeqpIz6LHaaJCoy_qnzQuzZ');
  await page.locator('button[type=submit], button:has-text("Entrar")').first().click();
  await page.waitForTimeout(3000);
  await page.locator('button:has-text("Começar o dia")').first().click().catch(() => { });
  await page.evaluate(() => document.querySelector('a[data-pagina="dashboard"]')?.click());
  await page.waitForTimeout(2500);
  await page.locator('.dashboard-caixas').scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'qa-caixas-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1200);
  await page.locator('.dashboard-caixas').scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'qa-caixas-390.png' });
  return 'ok';
}
