const { chromium } = require('../../ui/node_modules/playwright-core')

;(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto('http://localhost:4181', { waitUntil: 'networkidle' })
  await page.waitForTimeout(2800)
  const before = await page.evaluate(() => ({
    scrollY: window.scrollY,
    docTop: document.documentElement.scrollTop,
    header: document.querySelector('header')?.getBoundingClientRect(),
    h1: document.querySelector('h1')?.getBoundingClientRect(),
    hero: document.getElementById('top')?.getBoundingClientRect(),
    bodyStyle: document.body.getAttribute('style'),
  }))
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(500)
  const after = await page.evaluate(() => ({
    scrollY: window.scrollY,
    header: document.querySelector('header')?.getBoundingClientRect(),
    h1: document.querySelector('h1')?.getBoundingClientRect(),
  }))
  await page.screenshot({ path: 'shots/hero-fixed.png' })
  console.log(JSON.stringify({ before, after }, null, 2))
  await browser.close()
})()
