// Smoke test the built UI with a deterministic desktop bridge. No provider traffic.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4188, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1100, height: 640 } });
  page.setDefaultTimeout(20000);
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Keel Chat').click();
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command === 'chat_catalog') return [{
          id: 'deepinfra', name: 'Deep Infra', url: 'https://api.deepinfra.com/v1/openai', ready: true
        }];
        if (command === 'chat_models') return [
          { id: 'mock/glm-5.3', name: 'GLM-5.3', context: 100000, reasoning: true }
        ];
        if (command === 'chat_send') {
          window.turn = args.request;
          args.output.onmessage('Test ');
          args.output.onmessage('reply');
        }
      }
    };
  });
  await button('Choose model').click();
  await page.getByText('Deep Infra', { exact: true }).click();
  await page.getByPlaceholder('Search models or enter a model ID').fill('glm53');
  await button('Favorite GLM-5.3').click();
  await page.getByText('Favorites').waitFor();
  await page.getByText('GLM-5.3', { exact: true }).click();
  await page.getByLabel('Reasoning effort').selectOption('high');
  await page.getByLabel('Message', { exact: true }).fill('hello');
  await button('Send message').click();
  await page.getByText('Test reply').waitFor();
  const turn = await page.evaluate(() => window.turn);
  assert.equal(turn.model, 'mock/glm-5.3');
  assert.equal(turn.effort, 'high');
  assert.deepEqual(turn.messages, [{ role: 'user', content: 'hello' }]);
  await button('Providers').click();
  await button('Add custom provider').click();
  await page.getByPlaceholder('http://localhost:11434/v1').waitFor();
  await button('Close picker').click();
  await page.evaluate(() => { delete window.__TAURI_INTERNALS__; });
  await button('Close chat').click();
  console.log('Chat model search, favorites, reasoning effort, stream and custom provider form passed.');
} finally {
  await browser?.close();
  await server.close();
}
