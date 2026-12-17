const { chromium } = require('../../ui/node_modules/playwright-core')

const browserPath = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = process.env.QA_PORT || '4183'
const BASE = `http://localhost:${PORT}/rusted-orca`

;(async () => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true })
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('nonexistent-route')) {
      errors.push(`HTTP ${res.status()} ${res.url()}`)
    }
  })

  // 1. Overview page + sharp WebP screenshot + boot comparison (no sub-option clutter or zoom)
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  const homeShotOk = await page.evaluate(() => {
    const img = document.querySelector('img[src*="keel-live-workspace.webp"]')
    return Boolean(
      img &&
        img.complete &&
        img.naturalWidth === 2874 &&
        getComputedStyle(img).transform === 'none',
    )
  })
  const bootCompareVisible = await page.evaluate(() => {
    const sec = document.querySelector('#benchmarks-preview')
    if (!sec) return false
    const txt = sec.innerText
    return (
      txt.includes('Cold boot') &&
      txt.includes('80 ms') &&
      txt.includes('75x faster') &&
      txt.includes('17.88') &&
      txt.includes('360–760 MiB') &&
      txt.includes('42x')
    )
  })
  const memIdleSwitched = await page
    .locator('#benchmarks-preview')
    .getByRole('button', { name: 'Idle' })
    .click()
    .then(() =>
      page.evaluate(() => document.querySelector('#benchmarks-preview')?.innerText.includes('11.53')),
    )
  await page.locator('#benchmarks-preview').getByRole('button', { name: '12 terminals' }).click()
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'shots/qa-home.png' })

  const benchmarksStyleCheck = await page.evaluate((idleOk) => {
    const sec = document.querySelector('#benchmarks-preview')
    if (!sec) return { ok: false, reason: 'missing section' }
    const smallFonts = []
    for (const el of sec.querySelectorAll('*')) {
      const text = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent.trim())
        .join('')
      if (!text) continue
      const fs = parseFloat(getComputedStyle(el).fontSize)
      if (fs < 12) smallFonts.push({ text, fs })
    }
    return {
      ok: smallFonts.length === 0 && Boolean(idleOk),
      smallFonts,
    }
  }, memIdleSwitched)

  // 2. Direct deep-link visit to each sub-page (verifies GitHub Pages static index.html per route)
  const routeChecks = {}
  for (const [slug, expectedHeading] of [
    ['/download', /Download Keel/i],
    ['/workbench', /The Workbench/i],
    ['/benchmarks', /Measured Benchmarks/i],
    ['/architecture', /Pure-Rust Engine Architecture/i],
    ['/cli', /CLI & Quickstart/i],
    ['/docs', /Docs, Config & Roadmap/i],
  ]) {
    await page.goto(`${BASE}${slug}/`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(450)
    const count = await page.getByRole('heading', { level: 1, name: expectedHeading }).count()
    routeChecks[slug] = count
    await page.screenshot({ path: `shots/qa-${slug.slice(1)}.png` })
  }

  // Interactive HeroWorkbench & theme screenshot toggle on /workbench
  await page.goto(`${BASE}/workbench/`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: /feat\/ui-parity/i }).click()
  await page.waitForTimeout(300)
  const uiParityVisible = await page.getByText(/SettingsModal\.tsx/i).count()
  await page.getByRole('tab', { name: 'light' }).click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: 'shots/qa-workbench-light.png' })

  // 3-card VS Code style OS download grid check on /download
  await page.goto(`${BASE}/download/`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Arm64' }).click()
  await page.waitForTimeout(200)
  const downloadCardsOk = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('h2')).map((h) => h.textContent?.trim())
    const has3 = ['Windows', 'macOS', 'Linux'].every((os) => headings.includes(os))
    const hasArm = document.body.innerText.includes('aarch64-pc-windows-msvc')
    return has3 && hasArm
  })

  // 4. Architecture interactive crate explorer
  await page.goto(`${BASE}/architecture/`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'engine-pty' }).click()
  await page.waitForTimeout(200)
  const crateSwitched = await page.getByText(/4\.00 MiB capped byte ring/i).count()

  // 5. CLI tabs
  await page.goto(`${BASE}/cli/`, { waitUntil: 'networkidle' })
  await page.getByRole('tab', { name: 'worktree' }).click()
  await page.waitForTimeout(250)
  const cliSwitched = await page.getByText(/porcelain-v2 git worktree/i).count()

  // 6. Docs FAQ disclosure
  await page.goto(`${BASE}/docs/`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /Does it eliminate Electron/i }).click()
  await page.waitForTimeout(400)
  const faqExpanded = await page
    .getByRole('button', { name: /Does it eliminate Electron/i })
    .getAttribute('aria-expanded')

  // 7. Command Palette route jump
  await page.keyboard.press('Control+K')
  await page.waitForTimeout(250)
  await page.getByPlaceholder(/Navigate pages/i).fill('bench')
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(450)
  const paletteUrl = page.url()

  // 8. 404 fallback page check
  await page.goto(`${BASE}/nonexistent-route`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  const notFoundVisible = await page.getByText(/This page does not exist/i).count()

  // 9. Responsive overflow audit across pages & viewports
  const widths = []
  for (const [width, height, dpr, name] of [
    [390, 844, 2, 'mobile'],
    [1024, 768, 1, 'laptop'],
    [1440, 900, 1, 'wide'],
  ]) {
    const view = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
    for (const slug of ['/', '/download/', '/workbench/', '/benchmarks/', '/architecture/']) {
      await view.goto(`${BASE}${slug}`, { waitUntil: 'networkidle' })
      await view.waitForTimeout(350)
      const metrics = await view.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      widths.push({
        viewport: name,
        slug,
        overflow: metrics.scrollWidth - metrics.innerWidth,
      })
    }
    if (name === 'mobile') {
      await view.goto(`${BASE}/`, { waitUntil: 'networkidle' })
      await view.screenshot({ path: 'shots/qa-mobile-home.png' })
      await view.getByRole('button', { name: /Open menu/i }).click()
      await view.waitForTimeout(400)
      await view.screenshot({ path: 'shots/qa-mobile-menu.png' })
    }
    await view.close()
  }

  // 10. Verify zero glow effects or Lenis globals remain in rendered DOM
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  const cleanliness = await page.evaluate(() => ({
    hasLenisGlobal: '__keelLenis' in window,
    blurBlobs: document.querySelectorAll('.blur-2xl, .blur-3xl, .spotlight-card').length,
  }))

  console.log(
    JSON.stringify(
      {
        errors,
        homeShotOk,
        bootCompareVisible,
        benchmarksStyleCheck,
        downloadCardsOk,
        uiParityVisible,
        routeChecks,
        crateSwitched,
        cliSwitched,
        faqExpanded,
        paletteUrl,
        notFoundVisible,
        cleanliness,
        widths,
      },
      null,
      2,
    ),
  )

  await browser.close()
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
