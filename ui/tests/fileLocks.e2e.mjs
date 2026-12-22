// Run from ui after building. CHROME_PATH can point to a local Chromium binary.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4187, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 740 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByRole('contentinfo').getByRole('button', { name: 'File locks', exact: true }).click();
  await page.getByText('README.md', { exact: true }).click();
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.type('draft');
  const save = button('Save');
  assert.ok(await save.isEnabled());
  const header = page.locator('.editor-header');
  await header.getByRole('button', { name: /Lock file/ }).click();
  await page.getByRole('button', { name: /refactor split tree/ }).last().click();
  await button('1 lock').waitFor();
  assert.equal(await editor.getAttribute('contenteditable'), 'false');
  assert.ok(await save.isDisabled());
  assert.ok(await page.getByText(/Read only · claude/).isVisible());
  await header.getByRole('button', { name: /Locked by/ }).click();
  await button('Release anyway').click();
  await page.getByRole('contentinfo').getByRole('button', { name: 'File locks', exact: true }).waitFor();
  assert.ok((await editor.innerText()).includes('draft'));
  assert.ok(await save.isEnabled());
  await save.click();
  await page.getByText('Saved README.md').waitFor();
  const tree = page.locator('[data-keel-right-sidebar]');
  for (const name of ['ui', 'src', 'App.tsx']) await tree.getByText(name, { exact: true }).click();
  await header.getByText('ui/src/App.tsx').waitFor();
  await header.getByRole('button', { name: /Lock file/ }).click();
  await page.getByRole('button', { name: /refactor split tree/ }).last().click();
  await button('1 lock').waitFor();
  await button('Lock file · Cargo.toml').click();
  await button('Keel editor').click();
  await button('2 locks').waitFor();
  if (process.env.KEEL_TEST_SCREENSHOT) await page.screenshot({ path: process.env.KEEL_TEST_SCREENSHOT });
  await button('Toggle color theme').click();
  await page.setViewportSize({ width: 960, height: 600 });
  await page.getByRole('button', { name: /Locked by Keel editor/ }).first().click();
  await button('Release lock').click();
  await button('1 lock').waitFor();
  await header.getByRole('button', { name: /Locked by/ }).click();
  await button('Release anyway').click();
  await page.getByRole('contentinfo').getByRole('button', { name: 'File locks', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Project locks, editor access, draft preservation and release passed.');
} finally {
  await browser?.close();
  await server.close();
}
