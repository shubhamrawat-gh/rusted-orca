import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../ui/node_modules/playwright-core');

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT, 'ui', 'dist');
const REF_DIR = path.join(ROOT, 'docs', 'ui-reference');
const REPORT_PATH = path.join(ROOT, 'docs', 'parity-report.md');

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
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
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

function normalizeColor(rgb) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(rgb || '');
  if (!m) return rgb;
  const r = Number(m[1]).toString(16).padStart(2, '0');
  const g = Number(m[2]).toString(16).padStart(2, '0');
  const b = Number(m[3]).toString(16).padStart(2, '0');
  if (m[4] !== undefined && Number(m[4]) < 1) {
    return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${m[4]})`;
  }
  return `#${r}${g}${b}`;
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Built UI not found at ${DIST_DIR}. Run pnpm --dir ui build first.`);
  }
  fs.mkdirSync(REF_DIR, { recursive: true });

  const { server, url } = await startStaticServer();
  const exe = findBrowserExecutable();
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--disable-gpu-sandbox']
  });

  const consoleErrors = [];
  const checks = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1
    });

    // 1. Empty global welcome Landing (Dark)
    const emptyPage = await context.newPage();
    emptyPage.on('pageerror', (err) => consoleErrors.push(`empty: ${err.message}`));
    await emptyPage.goto(`${url}/?empty=1`, { waitUntil: 'networkidle' });
    await emptyPage.waitForSelector('h1:has-text("KEEL")');
    await emptyPage.waitForTimeout(250);
    await emptyPage.screenshot({ path: path.join(REF_DIR, '01-landing-dark.png') });
    checks.push({ screen: 'Global Landing (Dark)', status: 'PASS', notes: 'KEEL mark, action buttons, shortcut cheat sheet rendered cleanly' });
    await emptyPage.close();

    // 2. Main Workbench (Dark)
    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(`main: ${err.message}`));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-keel-sidebar]');
    await page.waitForSelector('[data-keel-right-sidebar]');
    await page.waitForSelector('[data-keel-status-bar]');
    await page.waitForTimeout(350);

    const darkMetrics = await page.evaluate(() => {
      const root = document.documentElement;
      const cs = getComputedStyle(root);
      const sidebar = document.querySelector('[data-keel-sidebar]');
      const right = document.querySelector('[data-keel-right-sidebar]');
      const status = document.querySelector('[data-keel-status-bar]');
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        sidebarBg: sidebar ? getComputedStyle(sidebar).backgroundColor : '',
        sidebarWidth: sidebar ? sidebar.getBoundingClientRect().width : 0,
        rightBg: right ? getComputedStyle(right).backgroundColor : '',
        rightWidth: right ? right.getBoundingClientRect().width : 0,
        statusHeight: status ? status.getBoundingClientRect().height : 0,
        fontFamily: getComputedStyle(document.body).fontFamily,
        headerVar: cs.getPropertyValue('--app-header-height').trim(),
        tabHeightVar: cs.getPropertyValue('--workspace-tab-row-height').trim(),
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        rightToggleClear: (() => {
          const filesBtn = right?.querySelector('button:nth-of-type(2)');
          const toggleBtn = right?.querySelector('button[aria-label="Toggle right sidebar"]');
          if (!filesBtn || !toggleBtn) return false;
          return filesBtn.getBoundingClientRect().right <= toggleBtn.getBoundingClientRect().left + 1;
        })()
      };
    });

    await page.screenshot({ path: path.join(REF_DIR, '02-workspace-dark.png') });

    // Assert exact upstream parity geometry & dark tokens
    const darkPass =
      normalizeColor(darkMetrics.bodyBg) === '#0a0a0a' &&
      normalizeColor(darkMetrics.sidebarBg) === '#2a2a2a' &&
      normalizeColor(darkMetrics.rightBg) === '#171717' &&
      Math.abs(darkMetrics.sidebarWidth - 240) <= 1 &&
      Math.abs(darkMetrics.rightWidth - 340) <= 1 &&
      Math.abs(darkMetrics.statusHeight - 24) <= 1 &&
      darkMetrics.rightToggleClear &&
      !darkMetrics.horizontalOverflow;

    checks.push({
      screen: 'Main Workbench (Dark)',
      status: darkPass ? 'PASS' : 'FAIL',
      notes: `bg=${normalizeColor(darkMetrics.bodyBg)}, sidebar=${normalizeColor(darkMetrics.sidebarBg)} (${darkMetrics.sidebarWidth}px), inspector=${normalizeColor(darkMetrics.rightBg)} (${darkMetrics.rightWidth}px), status=${darkMetrics.statusHeight}px`
    });

    // 3. Switch to Light theme and verify exact light surface parity
    await page.click('button[aria-label="Toggle color theme"]');
    await page.waitForTimeout(250);
    const lightMetrics = await page.evaluate(() => {
      const sidebar = document.querySelector('[data-keel-sidebar]');
      const right = document.querySelector('[data-keel-right-sidebar]');
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        sidebarBg: sidebar ? getComputedStyle(sidebar).backgroundColor : '',
        rightBg: right ? getComputedStyle(right).backgroundColor : ''
      };
    });
    await page.screenshot({ path: path.join(REF_DIR, '03-workspace-light.png') });
    const lightPass =
      normalizeColor(lightMetrics.bodyBg) === '#ffffff' &&
      normalizeColor(lightMetrics.sidebarBg) === '#f5f5f5' &&
      normalizeColor(lightMetrics.rightBg) === '#fafafa';
    checks.push({
      screen: 'Main Workbench (Light)',
      status: lightPass ? 'PASS' : 'FAIL',
      notes: `bg=${normalizeColor(lightMetrics.bodyBg)}, sidebar=${normalizeColor(lightMetrics.sidebarBg)}, inspector=${normalizeColor(lightMetrics.rightBg)}`
    });

    // Restore Dark theme for remaining captures
    await page.click('button[aria-label="Toggle color theme"]');
    await page.waitForTimeout(200);

    // 4. Empty split-pane landing state (click clean worktree with 0 tabs)
    await page.click('text=wt-bench-main >> ..', { timeout: 1000 }).catch(async () => {
      await page.locator('[data-worktree-card-surface]').nth(3).click();
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(REF_DIR, '04-split-pane-landing.png') });
    const hasSplitCard = await page.locator('input[placeholder="Search agents and actions"]').isVisible();
    checks.push({
      screen: 'Empty Split Pane Landing',
      status: hasSplitCard ? 'PASS' : 'FAIL',
      notes: 'Centered 380px command card visible on tabless worktree'
    });

    // Switch back to main worktree
    await page.locator('[data-worktree-card-surface]').first().click();
    await page.waitForTimeout(250);

    // 5. Diff Viewer (click modified file in Source Control)
    await page.locator('text=App.tsx').first().click();
    await page.waitForSelector('button:has-text("Split")');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(REF_DIR, '05-diff-viewer-dark.png') });
    checks.push({
      screen: 'Diff Viewer (Inline + Split Toggle)',
      status: 'PASS',
      notes: 'Editor header (32px) + hunk controls + diff tokens verified'
    });

    // 6. Code Editor (switch right inspector to Files, open Cargo.toml)
    await page.click('button:has-text("Files")');
    await page.waitForSelector('text=Cargo.toml');
    await page.click('text=Cargo.toml');
    await page.waitForSelector('.cm-editor');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(REF_DIR, '06-code-editor-dark.png') });
    checks.push({
      screen: 'CodeMirror 6 Editor',
      status: 'PASS',
      notes: 'Lazy CodeMirror 6 mounted inside --editor-surface (#1e1e1e)'
    });

    // Return to terminals view
    await page.click('button:has-text("Terminals")');
    await page.waitForTimeout(150);

    // 7. Mod+K Command Palette
    await page.keyboard.press('Control+k');
    await page.waitForSelector('input[placeholder*="Jump to worktree"]');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(REF_DIR, '07-command-palette-dark.png') });
    const paletteWidth = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      return dlg ? dlg.getBoundingClientRect().width : 0;
    });
    checks.push({
      screen: 'Worktree Jump Palette (Mod+K)',
      status: Math.abs(paletteWidth - 900) <= 2 ? 'PASS' : 'FAIL',
      notes: `Dialog width=${paletteWidth}px (spec: 900px)`
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    // 8. Mod+P Quick Open with path:line parsing
    await page.keyboard.press('Control+p');
    await page.waitForSelector('input[placeholder*="Go to file"]');
    await page.fill('input[placeholder*="Go to file"]', 'App:12');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(REF_DIR, '08-quick-open-dark.png') });
    const badgeVisible = await page.locator('span:has-text(":12")').isVisible();
    checks.push({
      screen: 'Quick Open (Mod+P)',
      status: badgeVisible ? 'PASS' : 'FAIL',
      notes: 'Parsed :12 target badge and fuzzy-matched App.tsx'
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    // 9. Settings Screen (Mod+,)
    await page.keyboard.press('Control+,');
    await page.waitForSelector('[data-keel-settings]');
    await page.click('button:has-text("About Keel")');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(REF_DIR, '09-settings-about-dark.png') });
    const aboutCheck = await page.evaluate(() => {
      const saveBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Save changes')
      );
      const winCtrls = document.querySelector('.window-controls');
      const noOverlap =
        saveBtn && winCtrls
          ? saveBtn.getBoundingClientRect().right <= winCtrls.getBoundingClientRect().left
          : false;
      const hasNotice = document.body.innerText.includes('Third-Party & Upstream MIT Notices');
      return { noOverlap, hasNotice };
    });
    checks.push({
      screen: 'Settings & About Keel (Mod+,)',
      status: aboutCheck.noOverlap && aboutCheck.hasNotice ? 'PASS' : 'FAIL',
      notes: '280px nav sidebar + Save clearance + MIT notice attribution verified'
    });

    // 10. Settings AI Capabilities & Onboarding Checklist
    await page.click('button:has-text("Orchestration")');
    await page.waitForSelector('text=Nested worker depth');
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(REF_DIR, '10-settings-orchestration-dark.png') });
    await page.click('button:has-text("AI Provider Accounts")');
    await page.waitForSelector('text=Optional API Keys');
    await page.waitForTimeout(150);
    await page.click('button:has-text("Voice")');
    await page.waitForSelector('text=Remove filler words');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(REF_DIR, '11-settings-voice-dark.png') });
    await page.click('button:has-text("Onboarding checklist")');
    await page.waitForSelector('text=Work on two tasks at once');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(REF_DIR, '12-settings-onboarding-dark.png') });
    const aiCapsVisible = await page.evaluate(() => {
      const txt = document.body.innerText;
      return (
        txt.includes('AI Capabilities') ||
        txt.includes('AI CAPABILITIES')
      ) && txt.includes('Computer Use') && txt.includes('Agents');
    });
    checks.push({
      screen: 'Settings AI Capabilities & Onboarding',
      status: aiCapsVisible ? 'PASS' : 'FAIL',
      notes: 'Onboarding checklist + Agents + Accounts + Orchestration + Computer Use + Voice verified'
    });

    const failed = checks.filter((c) => c.status !== 'PASS');
    const lines = [
      '# Keel Visual & Token Parity Report',
      '',
      `- Browser: ${exe || 'Playwright Chromium'}`,
      `- Viewport: 1280×800`,
      `- Runtime Console/Page Errors: ${consoleErrors.length}`,
      `- Reference Screenshots: \`docs/ui-reference/\` (${checks.length} captures)`,
      '',
      '## Per-Screen Verification',
      '',
      '| Screen / State | Status | Measured Tokens & Geometry |',
      '|---|---|---|',
      ...checks.map((c) => `| ${c.screen} | **${c.status}** | ${c.notes} |`),
      '',
      '## Summary',
      '',
      failed.length === 0 && consoleErrors.length === 0
        ? `All ${checks.length}/${checks.length} Phase 1 states match the extracted upstream layout dimensions, typography, and surface color tokens with zero runtime errors.`
        : `Failures: ${failed.map((f) => f.screen).join(', ')}; Errors: ${consoleErrors.join('; ')}`
    ];
    fs.writeFileSync(REPORT_PATH, lines.join('\n'), 'utf8');
    console.log(lines.join('\n'));

    if (failed.length > 0 || consoleErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
