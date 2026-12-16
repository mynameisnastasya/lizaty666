import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
const out = process.argv[2]
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  for (const width of [390, 320, 430, 1200]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1200 ? 920 : 844 },
      isMobile: width < 600,
      hasTouch: width < 600,
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
      timezoneId: width === 320 ? 'Pacific/Honolulu' : 'Asia/Tokyo',
    })
    const p = await context.newPage()
    const faults = []
    p.on('pageerror', (e) => faults.push(e.message))
    p.setDefaultTimeout(10000)
    const dialog = p.locator('dialog[open]')
    const child = (s) => dialog.locator(s)
    const click = (s) => child(s).click()
    const snap = async (name) => {
      await p.waitForTimeout(400)
      assert.equal(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
        'overflow ' + width + ' ' + name,
      )
      const short = await dialog
        .locator('button:visible')
        .evaluateAll((bs) => bs.filter((b) => b.offsetHeight < 44 || b.offsetWidth < 44).map((b) => b.id))
      assert.deepEqual(short, [])
      if (width === 390 || name === 'calendar')
        await p.screenshot({ path: out + '/' + name + '-' + width + '.png' })
    }
    await p.goto('http://127.0.0.1:' + (process.argv[3] || 4187) + '/app')
    const entry = p.locator('#guest .banner')
    await entry.waitFor()
    await p.waitForTimeout(1200)
    if (width === 390) await p.screenshot({ path: out + '/entry.png' })
    await entry.click()
    await child('#day1').waitFor()
    assert.equal(await child('.box').count(), 12)
    await snap('calendar')
    await click('#day2')
    assert.match(await child('#locked').innerText(), /18 декабря/)
    await click('#map')
    await click('#demo')
    await child('#cities button').first().waitFor()
    await snap('form')
    await click('#submit')
    await child('#message')
      .getByText(/Выбери город/)
      .waitFor()
    await child('#cities button').first().click()
    if (width === 390) {
      await p.route('**/_api/unpack/calculate', (r) => r.abort(), { times: 1 })
      await click('#submit')
      await child('#message')
        .getByText(/соединение/)
        .waitFor()
    }
    await click('#submit')
    await child('details').waitFor()
    assert.match(await child('.headline').innerText(), /Весы · Марс/)
    await snap('result')
    await click('summary')
    assert.equal(await child('li').count(), 12)
    await snap('houses')
    await click('summary')
    await click('#day1')
    await child('article').waitFor()
    await snap('personal')
    assert.match(await child('article h1').innerText(), /А тебе самой он понравился\?/)
    assert.match(await child('.synthesis').innerText(), /исключила себя из голосования/)
    assert.equal(await child('article > h3').count(), 3)
    assert.match(await child('.takeaway').innerText(), /я могу забыть, что тоже выбираю/)
    if (width === 390) {
      await child('article h2')
        .first()
        .evaluate((a) => a.scrollIntoView({ block: 'center' }))
      await snap('mars')
      await child('.synthesis').evaluate((a) => a.scrollIntoView({ block: 'start' }))
      await snap('together')
      await child('.practice').evaluate((a) => a.scrollIntoView({ block: 'start' }))
      await snap('practice')
      await child('.takeaway').evaluate((a) => a.scrollIntoView({ block: 'center' }))
      await snap('rule')
    }
    assert.match(await child('article').innerText(), /Марс в первом доме/)
    assert.equal(await child('.practice h3').count(), 3)
    await p.keyboard.press('Escape')
    await child('#day1').waitFor()
    assert.ok(await child('#day1').evaluate((b) => b.matches(':focus')))
    await click('#day1')
    await child('article').waitFor()
    await click('#close')
    assert.match(await child('.rail').innerText(), /1 из 12/)
    await click('#map')
    await click('#unknown')
    await click('#submit')
    await click('#day1')
    await child('article').waitFor()
    await snap('general')
    const general = await child('article').innerText()
    assert.match(general, /Общее письмо/)
    assert.doesNotMatch(general, /нет планет|начинается в|Марс/)
    await click('#done')
    await click('#close')
    await p.reload()
    await entry.click()
    await child('#day1').waitFor()
    assert.match(await child('.rail').innerText(), /1 из 12/)
    assert.equal(await child('.headline').count(), 0)
    assert.deepEqual(faults, [])
    console.log('PASS', width)
    await context.close()
  }
} finally {
  await browser.close()
}
