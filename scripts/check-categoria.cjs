// Verifica no navegador que editar uma transação trocando o tipo não gera
// "Categoria incompatível com o tipo." (a categoria oculta é corrigida sozinha).
require('dotenv').config();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(48);
delete process.env.SEED_USERNAME; delete process.env.SEED_PASSWORD;
const { start } = require('../src/server');
const { chromium } = require('playwright-core');
const path = require('node:path');

(async () => {
  process.env.SEED_USERNAME = 'check_admin';
  process.env.SEED_PASSWORD = 'senha-super-secreta-123';
  const { seed } = require('../src/db/seed');
  await seed();
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(base);
    await page.locator('#login-usuario').fill('check_admin');
    await page.locator('#login-senha').fill('senha-super-secreta-123');
    await page.locator('#form-login button').click();
    await page.locator('#app').waitFor({ state: 'visible' });

    // Cria uma receita com categoria de receita
    await page.locator('a[data-pagina=transacoes]').click();
    await page.getByRole('button', { name: /novo lançamento/i }).first().click().catch(() => { });
    const btnNovo = page.locator('#btn-trans-novo, [data-acao="abrirModal"]:not([data-id])').first();
    await btnNovo.click({ timeout: 5000 }).catch(async () => { await page.evaluate(() => abrirModal(null)); });
    await page.locator('#modal-trans').waitFor({ state: 'visible' });
    await page.locator('#tr-tipo').selectOption('receita');
    await page.locator('#tr-desc').fill('Venda de leite');
    await page.locator('#tr-valor').fill('100');
    await page.locator('#form-trans button[type=submit]').click();
    await page.locator('#modal-trans').waitFor({ state: 'hidden', timeout: 5000 });
    console.log('✅ lançamento de receita salvo sem erro de categoria');

    // Edita trocando o tipo para despesa: antes da correção o toast mostrava "Categoria incompatível"
    await page.locator('#tabela-trans tbody tr').filter({ hasText: 'Venda de leite' }).getByTitle('Editar').click();
    await page.locator('#modal-trans').waitFor({ state: 'visible' });
    await page.locator('#tr-tipo').selectOption('despesa');
    await page.locator('#form-trans button[type=submit]').click();
    await page.waitForTimeout(600);
    const toast = await page.locator('#toast').textContent();
    console.log('toast após trocar tipo:', JSON.stringify(toast.trim()));
    if (/incompat/i.test(toast)) throw new Error('Ainda mostra erro de categoria incompatível');
    console.log('✅ edição com troca de tipo não mostra erro de categoria');
  } finally {
    await browser.close(); server.close(); process.exit(0);
  }
})().catch(e => { console.error('FALHA:', e.message); process.exit(1); });
