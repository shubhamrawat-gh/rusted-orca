import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4193 } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const page = await browser.newPage();
  await page.clock.install();
  const response = await page.goto(server.resolvedUrls.local[0]);
  await page.getByRole('button', { name: 'Command', exact: true }).waitFor();
  // Preview restores a terminal, so check the HTML before its dynamic imports run.
  assert.doesNotMatch(await response.text(), /xterm-|KeelChat-|CommandPalettes-/);

  for (const [shortcut, name] of [['Control+k', 'Search everything'], ['Control+p', 'Go to file']]) {
    await page.keyboard.press(shortcut);
    const dialog = page.getByRole('dialog', { name });
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }

  // Use the preview workspace, then stub just the desktop resource sampler.
  await page.evaluate(() => {
    window.samples = 0;
    window.__TAURI_INTERNALS__ = {
      invoke: command => {
        if (command !== 'get_hud_snapshot') return Promise.reject(new Error(command));
        window.samples++;
        return new Promise(resolve => { window.completeSample = resolve; });
      }
    };
    window.setHidden = value => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    window.setHidden(true);
  });
  const count = () => page.evaluate(() => window.samples);
  await page.clock.fastForward(10000);
  assert.equal(await count(), 0);
  await page.evaluate(() => window.setHidden(false));
  assert.equal(await count(), 1);
  await page.clock.fastForward(10000);
  assert.equal(await count(), 1, 'pending scan must not overlap another scan');
  await page.evaluate(() => window.completeSample({
    process_rss_bytes: 1, total_tree_rss_bytes: 1, process_cpu_percent: 0,
    session_count: 0, total_buffer_bytes: 0, per_session_buffers: []
  }));
  await page.clock.fastForward(3100);
  assert.equal(await count(), 2);
  console.log('Deferred modules, keyboard palettes and visibility-aware resource sampling passed.');
} finally {
  await browser?.close();
  await server.close();
}
