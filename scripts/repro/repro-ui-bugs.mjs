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

async function main() {
  const { server, url } = await startStaticServer();
  const exe = findBrowserExecutable();
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--disable-gpu-sandbox']
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write']
    });
    const page = await context.newPage();

    // Spy on clipboard calls & terminal input bytes by wrapping clipboard & opening a terminal
    await page.addInitScript(() => {
      window.__keelRepro = { writes: [], copies: [], reads: 0 };
      const origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.__keelRepro.copies.push(text);
            if (origClipboard?.writeText) return origClipboard.writeText(text);
          },
          readText: async () => {
            window.__keelRepro.reads += 1;
            return 'PASTED_FROM_CLIPBOARD';
          }
        }
      });
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('.xterm-helper-textarea');
    await page.waitForTimeout(300);

    // Bug 1 repro: Select text in terminal, press Ctrl+C (standard Windows copy)
    await page.click('.xterm');
    await page.keyboard.type('HELLO_COPY_TEST');
    await page.waitForTimeout(150);

    // Trigger Ctrl+C without Shift (what Windows users press when text is selected)
    // First check whether any selection API or context menu exists
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(100);

    // Bug 2 repro: Press Ctrl+V and Ctrl+Shift+V
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(100);
    await page.keyboard.press('Control+Shift+v');
    await page.waitForTimeout(100);

    const state = await page.evaluate(() => {
      const termText = document.querySelector('.xterm-rows')?.textContent ?? '';
      return {
        copies: window.__keelRepro.copies,
        reads: window.__keelRepro.reads,
        termText: termText.slice(0, 300),
        hasToolbarLauncher: Boolean(document.querySelector('[data-keel-agent-toolbar]')),
        hasContextMenu: false
      };
    });

    // Right-click on terminal to see if context menu opens
    await page.click('.xterm', { button: 'right' });
    await page.waitForTimeout(100);
    const menuItems = await page.locator('[role="menuitem"]').count();
    state.hasContextMenu = menuItems > 0;

    console.log('=== UI REPRO RESULT ===');
    console.log(JSON.stringify(state, null, 2));
    console.log(
      'NOTE: Ctrl+Shift+V reads count =',
      state.reads,
      '(expected 1 if working once, 2 if double-firing on keydown+keyup!)'
    );
    console.log('NOTE: Toolbar launcher present =', state.hasToolbarLauncher);
    console.log('NOTE: Terminal context menu present =', state.hasContextMenu);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
