import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4189, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1380, height: 740 } });
  page.setDefaultTimeout(18000);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(server.resolvedUrls.local[0]);
  const sidebar = page.locator('[data-keel-sidebar]');
  for (const state of ['working', 'done', 'needs-input']) {
    await sidebar.locator('[data-agent-status="' + state + '"]').first().waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  const row = sidebar.locator('.branch-row').nth(1);
  await row.hover();
  const actions = row.getByRole('button', { name: 'Worktree actions' });
  const card = await row.locator('[data-worktree-card-surface]').boundingBox();
  const menu = await actions.boundingBox();
  assert.ok(menu.x >= card.x + card.width / 2 && menu.x + menu.width <= card.x + card.width);
  await actions.click();
  await page.getByRole('menu').first().waitFor();
  await page.keyboard.press('Escape');
  await sidebar.locator('.branch-head button[aria-expanded]').first().click();
  assert.equal(await sidebar.locator('.branch-head button[aria-expanded]').first().getAttribute('aria-expanded'), 'false');
  await sidebar.locator('.branch-head button[aria-expanded]').first().click();
  await row.waitFor();
  await row.hover();
  await actions.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  if (process.env.KEEL_QA_DIR) await sidebar.screenshot({ path: process.env.KEEL_QA_DIR + '/sidebar.png' });
  const loadedChat = () => page.evaluate(() => performance.getEntriesByType('resource')
    .some(entry => /\/KeelChat-[^/]+\.js$/.test(entry.name)));
  assert.equal(await loadedChat(), false, 'chat stays off the initial load path');
  await button('Command').click();
  await button('Keel Chat').first().click();
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('Keep this draft');
  assert.equal(await loadedChat(), true);
  await page.locator('[data-keel-tab]').first().click();
  await page.locator('[data-keel-tab]').last().getByRole('button').first().click();
  assert.equal(await input.inputValue(), 'Keep this draft');
  await button('Choose model').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Deep Infra', { exact: true }).waitFor().catch(async error => {
    console.log((await dialog.innerText()).slice(0, 360));
    throw error;
  });
  const total = await dialog.locator('.kc-option').count();
  const enabled = await dialog.locator('.kc-option:enabled').count();
  console.log({ total, enabled });
  assert.ok(enabled >= 290);
  assert.equal(await dialog.locator('.kc-logo').count(), total);
  // Scroll a previously off-screen provider into view, then check every asset independently.
  const masks = dialog.locator('[data-mask]');
  assert.ok(await masks.count() > 100);
  assert.equal(await masks.last().evaluate(el => el.style.maskImage), '');
  await masks.last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-mask]')).at(-1)?.style.maskImage);
  const broken = await dialog.locator('.kc-logo').evaluateAll(async marks => {
    const result = await Promise.all(marks.map(async mark => {
      const image = new Image();
      image.src = mark.src || mark.dataset.mask;
      try { await image.decode(); return null; }
      catch { return mark.parentElement.textContent; }
    }));
    return result.filter(Boolean);
  });
  assert.deepEqual(broken, []);
  if (process.env.KEEL_QA_DIR) await dialog.screenshot({ path: process.env.KEEL_QA_DIR + '/providers.png' });
  await dialog.getByText('Deep Infra', { exact: true }).click();
  await dialog.locator('input[type=password]').fill('test-only-key');
  await dialog.getByRole('button', { name: 'Choose model' }).click();
  await dialog.locator('.kc-item').first().waitFor();
  await dialog.locator('.kc-item .kc-option').first().click();
  await page.route('https://api.deepinfra.com/**', async route => {
    assert.equal(route.request().headers().authorization, 'Bearer test-only-key');
    await route.fulfill({ json: { choices: [{ message: { content: 'Local response' } }] } });
  });
  await button('Send message').click();
  await page.getByText('Local response').waitFor();
  assert.ok(!JSON.stringify(await page.context().storageState()).includes('test-only-key'));
  await button('Close chat').click();
  console.log('Sidebar activity, chat tabs, catalog and key-only setup passed');
} finally {
  await browser?.close();
  await server.close();
}
