import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4191, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', err => console.error(err));
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true });
  if (!(await button('Files').count())) {
    await button('Command').waitFor();
    if (!(await button('Files').count())) await button('Toggle right sidebar').click();
  }
  await button('Files').click();
  await page.getByPlaceholder('Find files').fill('src');
  await button('Contents').click();
  await page.getByPlaceholder('Search contents').fill('');
  await button('Command').click();
  await button('More launch actions for Codex').click();
  await page.getByText('Terminal Mode', { exact: true }).waitFor();
  await page.getByText('Native Chat', { exact: true }).click();
  const input = page.getByLabel('Message Codex');
  await input.waitFor();
  await button('Command').click();
  if (process.env.KEEL_QA_DIR) await page.screenshot({ path: process.env.KEEL_QA_DIR + '/native.png' });
  await page.evaluate(() => {
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (name, args) => {
        if (name === 'get_hud_snapshot') throw new Error('No resource sampler in this fixture');
        if (name === 'codex_turn') {
          window.calls.push([args.text, args.thread]);
          window.emit = args.output.onmessage;
          window.emit({ type: 'thread', id: 'test-thread' });
          window.emit({ type: 'started' });
          return new Promise((ok, fail) => { window.finish = ok; window.stop = fail; });
        }
        if (name === 'codex_control') {
          window.calls.push(args.action);
          if (args.action === 'steer') window.emit({ type: 'steered' });
          if (args.action === 'stop' || args.action === 'close') window.stop('Stopped');
        }
      }
    };
  });
  async function send(text, key = 'Enter') {
    await input.fill(text);
    await input.press(key);
  }
  await send('First task');
  await button('Steer').waitFor();
  await send('Second task');
  await send('Correction', 'Control+Enter');
  await page.getByText('Correction', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.emit({ type: 'approval', id: 7, method: 'item/commandExecution/requestApproval', command: 'git status' });
  });
  await button('Allow once').click();
  await page.evaluate(() => {
    window.emit({ type: 'message', id: 'm', text: 'Finished first' });
    window.finish();
  });
  await page.getByText('Finished first').waitFor();
  await page.waitForFunction(() => window.calls.length === 4);
  await send('Third task');
  await button('Stop task').click();
  await button('Resume queue').waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), [['First task', null], 'steer', 'approve', ['Second task', 'test-thread'], 'stop']);
  await button('Resume queue').click();
  await button('Steer').waitFor();
  await button('Close chat').click();
  await page.waitForFunction(() => window.calls.at(-1) === 'close');
  console.log('Native launch, queue, steering, approval, resume, interrupt and close passed');
} finally {
  await browser?.close();
  await server.close();
}
