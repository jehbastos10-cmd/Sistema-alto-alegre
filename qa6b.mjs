export default async function run(page) {
  await page.locator('input:visible').first().fill('admin');
  await page.locator('input[type=password]:visible').first().fill('aWeqpIz6LHaaJCoy_qnzQuzZ');
  await page.locator('button:visible:has-text("Entrar")').first().click();
  await page.waitForTimeout(4000);
  const r = {};
  r.url = page.url();
  r.corpo = (await page.locator('body').textContent()).slice(0, 200);
  r.cookies = (await page.context().cookies()).map(c => c.name);
  r.localStorage = await page.evaluate(() => Object.keys(localStorage));
  return r;
}
