const { chromium } = require('../../ui/node_modules/playwright-core')

;(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } })
    await page.goto('http://localhost:4181', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1600)
    const report = await page.evaluate(() => {
      const vw = window.innerWidth
      const offenders = []
      for (const el of document.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) continue
        if (rect.right > vw + 1 || rect.left < -1) {
          const style = getComputedStyle(el)
          offenders.push({
            tag: el.tagName,
            cls: (el.className && typeof el.className === 'string' ? el.className : '').slice(0, 140),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            position: style.position,
            overflow: style.overflow,
            text: (el.textContent || '').trim().slice(0, 60),
          })
        }
      }
      offenders.sort((a, b) => b.right - a.right)
      return {
        vw,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        offenders: offenders.slice(0, 25),
      }
    })
    console.log(`\n=== ${width} ===`)
    console.log(JSON.stringify(report, null, 2))
    await page.close()
  }
  await browser.close()
})()
