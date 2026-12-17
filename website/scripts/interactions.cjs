const { chromium } = require('../../ui/node_modules/playwright-core')

const browserPath = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

async function openPage(browser, width, height, dpr = 1) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
  await page.goto('http://localhost:4181', { waitUntil: 'networkidle' })
  await page.waitForTimeout(2400)
  return page
}

async function scrollTo(page, id, offset = 78) {
  await page.evaluate(
    ({ section, gap }) => {
      const node = document.getElementById(section)
      if (node) window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - gap)
    },
    { section: id, gap: offset },
  )
  await page.waitForTimeout(1200)
}

;(async () => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true })
  const errors = []
  const page = await openPage(browser, 1440, 900)
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'shots/v2-hero.png' })

  // fan-out interaction
  await scrollTo(page, 'orchestrate')
  await page.getByRole('button', { name: /Run fan-out/i }).click()
  await page.waitForTimeout(3200)
  await page.screenshot({ path: 'shots/v2-fanout-running.png' })
  await page.waitForTimeout(2800)
  await page.screenshot({ path: 'shots/v2-fanout-done.png' })

  // palette
  await page.keyboard.press('Control+K')
  await page.waitForTimeout(700)
  await page.screenshot({ path: 'shots/v2-palette.png' })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  // light screenshot toggle
  await scrollTo(page, 'inside')
  await page.getByRole('button', { name: 'light' }).click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: 'shots/v2-inside-light.png' })

  // footer
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(900)
  await page.screenshot({ path: 'shots/v2-footer.png' })

  // desktop 1280
  const mid = await openPage(browser, 1280, 800)
  await mid.screenshot({ path: 'shots/v2-hero-1280.png' })

  // mobile
  const mobile = await openPage(browser, 390, 844, 2)
  await mobile.screenshot({ path: 'shots/v2-mobile.png' })
  await scrollTo(mobile, 'orchestrate')
  await mobile.screenshot({ path: 'shots/v2-mobile-orchestrate.png' })

  console.log(JSON.stringify({ errors }, null, 2))
  await browser.close()
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
