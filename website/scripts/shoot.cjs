const { chromium } = require('../../ui/node_modules/playwright-core')

const SECTIONS = [
  ['hero', 'top'],
  ['speed', 'speed'],
  ['features', 'features'],
  ['orchestrate', 'orchestrate'],
  ['cli', 'cli'],
  ['architecture', 'architecture'],
  ['inside', 'inside'],
  ['faq', 'faq'],
  ['get-started', 'get-started'],
]

;(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))

  await page.goto('http://localhost:4181', { waitUntil: 'networkidle' })
  await page.waitForTimeout(2600)
  await page.screenshot({ path: 'shots/hero.png' })

  // Walk the whole page once so every whileInView reveal has fired.
  const height = await page.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < height; y += 700) {
    await page.evaluate((top) => window.scrollTo(0, top), y)
    await page.waitForTimeout(140)
  }
  await page.waitForTimeout(900)

  for (const [name, id] of SECTIONS) {
    await page.evaluate((section) => {
      const node = document.getElementById(section)
      if (node) window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - 78)
    }, id)
    await page.waitForTimeout(1100)
    await page.screenshot({ path: `shots/${name}.png` })
  }

  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(700)
  await page.screenshot({ path: 'shots/full.png', fullPage: true })

  // mobile
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
  await mobile.goto('http://localhost:4181', { waitUntil: 'networkidle' })
  await mobile.waitForTimeout(2200)
  await mobile.screenshot({ path: 'shots/mobile-hero.png' })
  const mobileHeight = await mobile.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < mobileHeight; y += 600) {
    await mobile.evaluate((top) => window.scrollTo(0, top), y)
    await mobile.waitForTimeout(100)
  }
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await mobile.waitForTimeout(600)
  await mobile.screenshot({ path: 'shots/mobile-full.png', fullPage: true })

  console.log(JSON.stringify({ errors, height, mobileHeight }, null, 2))
  await browser.close()
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
