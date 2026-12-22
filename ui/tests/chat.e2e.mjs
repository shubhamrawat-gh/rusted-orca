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
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => console.error(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Command').click();
  await button('Keel Chat').click();
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command === 'list_worktree_files') return [{ path: 'src/main.rs', size: 64, is_dir: false }];
        if (command === 'read_worktree_file') return { content: 'fn main() {}', size: 12 };
        if (command === 'hub') {
          const a = args.action;
          if(a.op === 'save') window.savedChat = a;
          if(a.op === 'list') return a.kind === 'history' ? [[window.savedChat.id,window.savedChat.title,Date.now(),'']] : [];
          if(a.op === 'read') return window.savedChat.body;
          return;
        }
        if (!command.startsWith('chat_')) throw Error('No desktop service in browser test');
        if (command === 'chat_commands') return [
          { name: 'check-files', description: 'Review files', template: 'Check $1 against $2' }
        ];
        if (command === 'chat_catalog') return [{
          id: 'deepinfra', name: 'Deep Infra', url: 'https://api.deepinfra.com/v1/openai', ready: true
        }];
        if (command === 'chat_models') return [
          { id: 'mock/glm-5.3', name: 'GLM-5.3', context: 100000, reasoning: true }
        ];
        if (command === 'chat_send') {
          window.turn = args.request;
          if (args.request.messages.length > 1) {
            window.delta = chunk => args.output.onmessage(chunk);
            return new Promise(resolve => { window.finish = resolve; });
          }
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
  await button('GLM-5.3').click();
  if (process.env.KEEL_QA_DIR) await page.screenshot({ path: process.env.KEEL_QA_DIR + '/picker017.png' });
  await page.keyboard.press('Escape');
  await button('Thinking level').click();
  const slider = page.getByRole('slider', { name: 'Reasoning effort' });
  await slider.press('End');
  assert.equal(await slider.getAttribute('aria-valuetext'), 'High');
  await button('Reset thinking level').click();
  assert.equal(await slider.getAttribute('aria-valuetext'), 'Default');
  assert.equal(await button('Reset thinking level').count(), 0);
  const rail = await slider.boundingBox();
  await page.mouse.move(rail.x + 9, rail.y + rail.height / 2);
  await page.mouse.down();
  await page.mouse.move(rail.x + rail.width - 6, rail.y + rail.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.equal(await slider.getAttribute('aria-valuetext'), 'High');
  await page.locator('.kc-light[data-on=true] canvas').waitFor();
  const alpha = await page.locator('.kc-light').evaluate(async light => {
    await Promise.all(light.getAnimations().map(animation => animation.finished));
    return Number(getComputedStyle(light).opacity);
  });
  assert.ok(alpha > 0 && alpha <= .3);
  if (process.env.KEEL_QA_DIR) await page.screenshot({ path: process.env.KEEL_QA_DIR + '/level017.png' });
  await page.keyboard.press('Escape');
  await page.getByLabel('Message', { exact: true }).fill('hello');
  if (process.env.KEEL_QA_DIR) await page.locator('.kc-composer').screenshot({ path: process.env.KEEL_QA_DIR + '/composer017.png' });
  await button('Send message').click();
  await page.getByText('Test reply').waitFor();
  const turn = await page.evaluate(() => window.turn);
  assert.deepEqual(turn.context, { project_id: 'proj-keel', worktree_id: 'wt-main' });
  await button('Share project context').click();
  assert.equal(await button('Share project context').getAttribute('aria-pressed'), 'false');
  assert.equal(turn.model, 'mock/glm-5.3');
  assert.equal(turn.effort, 'high');
  assert.deepEqual(turn.messages, [{ role: 'user', content: 'hello' }]);
  const bubble = page.locator('.kc-bubble').first();
  const bounds = await bubble.boundingBox();
  assert.ok(bounds.width < 100 && bounds.x > 550);
  await button('Thinking level').click();
  await slider.press('Home');
  await slider.press('ArrowRight');
  await page.keyboard.press('Escape');
  await page.getByLabel('Message', { exact: true }).fill('Show me a table');
  await button('Send message').click();
  await page.getByText('Thinking\u2026').waitFor();
  assert.equal(await page.evaluate(() => window.turn.context), undefined);
  await page.getByText(/Switched to GLM-5.3/).waitFor();
  await page.evaluate(() => {
    for (const part of ['**Current status**\n\n', '| Name | Status |\n|---|---|\n', '| Keel | Ready |\n\n',
      'Run \x60cargo test\x60 to check the workspace.\n\n', '![Blocked](https://example.invalid/test.png)']) window.delta(part);
  });
  await page.locator('.kc-prose table').waitFor();
  assert.equal(await page.locator('.kc-prose img').count(), 0);
  await page.locator('.kc-light canvas').waitFor({ state: 'detached' });
  await page.getByText('Writing\u2026').waitFor();
  if (process.env.KEEL_QA_DIR) await page.screenshot({ path: process.env.KEEL_QA_DIR + '/thread017.png' });
  await page.evaluate(() => window.delta('\n\n' + 'First paragraph.\n\n'.repeat(35)));
  const thread = page.locator('.kc-thread');
  const atBottom = () => page.waitForFunction(() => {
    const el = document.querySelector('.kc-thread');
    return el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 3;
  });
  await atBottom();
  await thread.evaluate(el => { el.scrollTop = 30; });
  await button('Jump to latest').waitFor();
  await page.evaluate(() => window.delta('Last paragraph.'));
  await page.getByText('Last paragraph.').waitFor();
  assert.equal(await thread.evaluate(el => el.scrollTop), 30);
  await button('Jump to latest').click();
  await atBottom();
  await page.evaluate(() => window.finish());
  await button('Stop reply').waitFor({ state: 'hidden' });
  await page.getByText('Last paragraph.').waitFor();
  const message = page.getByLabel('Message', { exact: true });
  await message.fill('@main');
  await page.locator('.kc-suggestions button').first().waitFor();
  await message.press('Enter');
  await page.getByTitle('Remove src/main.rs').click();
  await message.fill('Look at /src');
  assert.equal(await page.locator('.kc-suggestions').count(), 0);
  await message.fill('/');
  await page.getByText('/model', { exact: true }).waitFor();
  assert.equal(await page.locator('.kc-suggestions svg').count(), 0);
  if (process.env.KEEL_QA_DIR) await page.locator('.kc-suggestions').screenshot({ path: process.env.KEEL_QA_DIR + '/slash018.png' });
  await message.fill('/mdl-unknown');
  await message.press('Enter');
  await page.getByText(/Unknown command/).waitFor();
  await message.fill('/model');
  await message.press('Enter');
  await page.getByLabel('Search models').waitFor();
  await page.keyboard.press('Escape');
  await message.fill('/undo');
  await message.press('Enter');
  assert.equal(await message.inputValue(), 'Show me a table');
  await message.fill('/redo');
  await message.press('Enter');
  await page.getByText('Last paragraph.').waitFor();
  await message.fill('/check-f');
  await message.press('Tab');
  assert.equal(await message.inputValue(), '/check-files ');
  await message.fill('/check-files ui engine');
  await message.press('Enter');
  await page.waitForFunction(() => window.turn.messages.at(-1).content === 'Check ui against engine');
  await page.evaluate(() => { window.delta('Reviewed.'); window.finish(); });
  await button('Stop reply').waitFor({ state: 'hidden' });
  await message.fill('/sum');
  await message.press('Enter');
  await page.waitForFunction(() => window.turn.messages.at(-1).content === 'Summarize the conversation so far.');
  await page.evaluate(() => { window.delta('Summary.'); window.finish(); });
  await button('Stop reply').waitFor({ state: 'hidden' });
  await button('Add context').click();
  await message.press('Escape');
  await page.locator('.kc-composer input[type=file]').setInputFiles({
    name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('example attachment')
  });
  await page.getByTitle('Remove notes.md').click();
  await button('Add context').click();
  if (process.env.KEEL_QA_DIR) {
    await page.locator('.kc-suggestions').evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
    await page.screenshot({ path: process.env.KEEL_QA_DIR + '/prompt017.png' });
  }
  await button('Providers').click();
  await button('Add custom provider').click();
  await page.getByPlaceholder('http://localhost:11434/v1').waitFor();
  await button('Close picker').click();
  await message.fill('Queued test');
  await message.press('Enter');
  await button('Stop reply').waitFor();
  await message.fill('Next question');
  await message.press('Enter');
  await page.getByTitle('Remove queued prompt').waitFor();
  await page.evaluate(() => { window.delta('First answer'); window.finish(); });
  await page.waitForFunction(() => window.turn.messages.at(-1).content === 'Next question');
  await page.evaluate(() => { window.delta('Saved answer'); window.finish(); });
  await page.waitForFunction(() => window.savedChat?.body.includes('Saved answer'));
  await button('Close chat').click();
  await button('Open orchestration').click();
  await page.getByLabel('Orchestration view').selectOption('history');
  await button('Resume').click();
  await page.getByText('Saved answer', {exact:true}).waitFor();
  await page.evaluate(() => { delete window.__TAURI_INTERNALS__; });
  await button('Close chat').click();
  console.log('Chat model search, favorites, reasoning effort, stream and custom provider form passed.');
} finally {
  await browser?.close();
  await server.close();
}
