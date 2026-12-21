import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../../ui/node_modules/playwright-core');

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST_DIR = path.join(ROOT, 'ui', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json'
};

function findBrowserExecutable() {
  const candidates = [
    process.env.KEEL_BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(DIST_DIR, safeRel);
      if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(`UI E2E assertion failed: ${msg}`);
}

async function main() {
  const exe = findBrowserExecutable();
  assert(Boolean(exe), 'No Edge/Chrome browser executable found for Playwright E2E');
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'ui/dist/index.html missing — run pnpm --dir ui build first');

  const { server, url } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--disable-gpu-sandbox']
  });

  const consoleErrors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1360, height: 840 },
      permissions: ['clipboard-read', 'clipboard-write']
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.addInitScript(() => {
      window.__keelClipSpy = {
        clipboardValue: 'PASTED_SINGLE_LINE',
        copies: [],
        reads: 0
      };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.__keelClipSpy.copies.push(text);
            window.__keelClipSpy.clipboardValue = text;
          },
          readText: async () => {
            window.__keelClipSpy.reads += 1;
            return window.__keelClipSpy.clipboardValue;
          }
        }
      });
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('.xterm-screen', { timeout: 10000 });
    await page.waitForSelector('[data-keel-agent-toolbar]', { timeout: 10000 });

    // 0. Verify Sidebar is completely black in dark theme & renders open/working agent logos
    const sidebarBg = await page.locator('[data-keel-sidebar]').evaluate((el) => getComputedStyle(el).backgroundColor);
    assert(sidebarBg === 'rgb(0, 0, 0)', `Expected pure black sidebar rgb(0, 0, 0), got ${sidebarBg}`);
    assert((await page.locator('[data-worktree-agent-stack] [data-agent-logo]').count()) >= 1, 'Expected open/working agent logo marks in sidebar');

    // 1. Verify Agent Toolbar has 1-click preset buttons and muted missing state
    const claudeBtn = page.locator('[data-agent-launcher="claude"] button').first();
    const codexBtn = page.locator('[data-agent-launcher="codex"] button').first();
    const antigravityPill = page.locator('[data-agent-launcher="antigravity"]');
    assert((await claudeBtn.count()) === 1, 'Expected Claude Code quick-launch button');
    assert((await codexBtn.count()) === 1, 'Expected Codex quick-launch button');
    assert((await antigravityPill.getAttribute('data-missing')) === 'true', 'Expected missing binary muted state for uninstalled agent');
    assert((await antigravityPill.innerText()).includes('Install'), 'Expected Install hint badge on missing agent');

    // Click Codex quick-launch -> opens new tab immediately WITHOUT modal prompt blocking
    const tabsBefore = await page.locator('[data-keel-tab]').count();
    await codexBtn.click();
    await page.waitForTimeout(350);
    assert((await page.locator('[role="dialog"]').count()) === 0, 'Quick-launch must not open prompt dialog');
    const tabsAfterCodex = await page.locator('[data-keel-tab]').count();
    assert(tabsAfterCodex === tabsBefore + 1, `Expected new Codex tab (${tabsBefore} -> ${tabsAfterCodex})`);

    // Test Ctrl+Alt+1 triggers first toolbar preset immediately
    await page.keyboard.press('Control+Alt+Digit1');
    await page.waitForTimeout(350);
    const tabsAfterShortcut = await page.locator('[data-keel-tab]').count();
    assert(tabsAfterShortcut === tabsAfterCodex + 1, 'Expected Ctrl+Alt+1 to launch preset tab');

    // Ctrl+click Codex button -> opens as a split pane inside active tab instead of new tab!
    await codexBtn.click({ modifiers: ['Control'] });
    await page.waitForTimeout(350);
    const tabsAfterSplit = await page.locator('[data-keel-tab]').count();
    const panesInTab = await page.locator('[data-pane-id]').count();
    assert(tabsAfterSplit === tabsAfterShortcut && panesInTab >= 2, `Expected Ctrl+Click to open split pane (${tabsAfterSplit} tabs, ${panesInTab} panes)`);

    // Focus back to first terminal tab & test terminal copy/paste + context menu
    const helper = page.locator('.xterm-helper-textarea').first();
    await helper.click({ force: true });

    // 2. Single-line paste via Ctrl+V and Ctrl+Shift+V must fire ONCE per keypress (no double paste)
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(150);
    let clip = await page.evaluate(() => window.__keelClipSpy);
    assert(clip.reads === 1, `Expected 1 clipboard read on Ctrl+V, got ${clip.reads}`);

    await page.keyboard.press('Control+Shift+V');
    await page.waitForTimeout(150);
    clip = await page.evaluate(() => window.__keelClipSpy);
    assert(clip.reads === 2, `Expected 2 clipboard reads after Ctrl+Shift+V, got ${clip.reads}`);

    await page.keyboard.press('Shift+Insert');
    await page.waitForTimeout(150);
    clip = await page.evaluate(() => window.__keelClipSpy);
    assert(clip.reads === 3, `Expected 3 clipboard reads after Shift+Insert, got ${clip.reads}`);

    // 3. Verify Right-click Context Menu opens and has Select all -> then Ctrl+C copies selection
    const xtermArea = page.locator('.xterm-screen').first();
    await xtermArea.click({ button: 'right', force: true });
    await page.waitForSelector('[data-keel-terminal-menu]', { timeout: 5000 });
    const menuText = await page.locator('[data-keel-terminal-menu]').innerText();
    for (const label of ['Copy', 'Paste', 'Select all', 'Search scrollback', 'Clear buffer', 'Terminal diagnostics']) {
      assert(menuText.includes(label), `Missing context menu item: ${label}`);
    }
    await page.locator('[data-keel-terminal-menu]').getByText('Select all').click();
    await page.waitForTimeout(100);
    await page.keyboard.press('Control+C');
    await page.waitForTimeout(150);
    clip = await page.evaluate(() => window.__keelClipSpy);
    assert(clip.copies.length === 1 && clip.copies[0].length > 0, 'Expected Ctrl+C with selection to copy text');

    // 4. Multi-line Unicode paste triggers confirmation dialog, then delivers pasted text cleanly
    await page.evaluate(() => {
      window.__keelClipSpy.clipboardValue = 'echo LINE_ONE_café_🚀\necho LINE_TWO_日本語';
    });
    await page.keyboard.press('Control+V');
    await page.waitForSelector('[data-keel-multiline-confirm]', { timeout: 5000 });
    await page.locator('[data-keel-multiline-confirm]').getByRole('button', { name: 'Paste', exact: true }).click();
    await page.waitForTimeout(250);
    await xtermArea.click({ button: 'right', force: true });
    await page.waitForSelector('[data-keel-terminal-menu]', { timeout: 5000 });
    await page.locator('[data-keel-terminal-menu]').getByText('Select all').click();
    await page.waitForTimeout(100);
    await page.keyboard.press('Control+C');
    await page.waitForTimeout(150);
    clip = await page.evaluate(() => window.__keelClipSpy);
    const copiedBuffer = clip.copies[clip.copies.length - 1] ?? '';
    assert(
      copiedBuffer.includes('café_🚀') && copiedBuffer.includes('LINE_TWO_日本語'),
      `Multiline Unicode paste not reflected in copied xterm buffer: ${copiedBuffer.slice(-200)}`
    );

    // 5. Command Palette -> Terminal diagnostics opens Modal cleanly
    await page.keyboard.press('Control+K');
    await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
    await page.keyboard.type('Terminal diagnostics');
    await page.waitForTimeout(150);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-keel-diagnostics-modal]', { timeout: 5000 });
    const diagText = await page.locator('[data-keel-diagnostics-modal]').innerText();
    assert(
      diagText.includes('Resolved Command:') && diagText.toUpperCase().includes('CHILD ENVIRONMENT KEYS'),
      `Diagnostics modal missing fields: ${diagText}`
    );
    await page.getByLabel('Close terminal diagnostics').click();

    // 6. Test Ctrl+C with NO selection passes through without copying (SIGINT path)
    await page.evaluate(() => {
      document.execCommand?.('selectAll');
      window.__keelClipSpy.copiesBefore = window.__keelClipSpy.copies.length;
    });
    // Clicking clears any selection
    await xtermArea.click({ position: { x: 10, y: 10 }, force: true });
    await page.keyboard.press('Control+C');
    await page.waitForTimeout(100);
    const copiesCountAfterSigint = await page.evaluate(
      () => window.__keelClipSpy.copies.length - window.__keelClipSpy.copiesBefore
    );
    assert(copiesCountAfterSigint === 0, 'Expected Ctrl+C without selection NOT to copy');

    assert(consoleErrors.length === 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
    console.log(JSON.stringify({ ok: true, testsPassed: 6 }, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
