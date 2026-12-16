import sharp from 'sharp'
import assert from 'node:assert/strict'

// Two solid red/blue frames let the test distinguish real playback from a URL change.
export async function gifFixture() {
  const raw = { width: 32, height: 64, pageHeight: 32, channels: 3 }
  const frames = [Buffer.from([230, 30, 40]), Buffer.from([30, 90, 240])]
  const data = Buffer.concat(frames.map((pixel) => Buffer.alloc(32 * 32 * 3, pixel)))
  return sharp(data, { raw })
    .gif({ delay: [200, 200], loop: 0 })
    .toBuffer()
}

export async function installMotionPack(importPack) {
  const name = { en: 'Motion', 'zh-CN': '动态测试' }
  const pack = { id: 'motion', name, version: 1, stickers: [{ id: 'flip', name, url: 'flip.gif' }] }
  const result = await importPack('https://stickers.example.org/pack.json', async (url) =>
    url.endsWith('.gif') ? gifFixture() : Buffer.from(JSON.stringify(pack)),
  )
  assert.equal(result.stickers[0].animated, true)
}

async function checkFrames(image) {
  await image.waitFor()
  const colors = new Set()
  for (let i = 0; i < 10; i++) {
    const png = await image.screenshot()
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const pos = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels
    if (data[pos] - data[pos + 2] > 100) colors.add('red')
    if (data[pos + 2] - data[pos] > 100) colors.add('blue')
    if (colors.size === 2) return
    await image.page().waitForTimeout(65)
  }
  assert.deepEqual([...colors].sort(), ['blue', 'red'])
}

export async function sendMotion(page) {
  const file = { name: 'two-frames.gif', mimeType: 'image/gif', buffer: await gifFixture() }
  await page.locator('input[type=file]').first().setInputFiles(file)
  const preview = page.locator('.attachment img')
  await checkFrames(preview)
  await page.locator('.compose .send').click()
  const gif = page.locator('.photo img[alt=GIF]').last()
  await gif.waitFor()
  await page.locator('textarea').focus()
  await checkFrames(gif)
  await page.getByRole('button', { name: /^(贴纸|Stickers)$/ }).click()
  const tab = page.locator('.sticker-tabs').getByRole('button', { name: /^(动态测试|Motion)$/ })
  await tab.click()
  await tab.locator('img').evaluate((img) => img.decode())
  assert.match(await tab.locator('img').getAttribute('src'), /\?still=1$/)
  assert.equal(await tab.textContent(), '')
  if (process.env.SHOTS) await page.screenshot({ path: '/tmp/fc-sticker-tabs.png' })
  const sticker = page.locator('.grid img')
  await checkFrames(sticker)
  await sticker.click()
  const sent = page.locator('.sticker img[alt*="Motion"]').last()
  await checkFrames(sent)
  // Move both items outside the scroll container without touching either image.
  const messages = page.locator('.messages')
  await messages.evaluate((el) => {
    el.lastElementChild.style.marginBottom = '150vh'
    el.scrollTop = el.scrollHeight
  })
  await page.locator('.photo img[alt=GIF][src^="data:image/webp"]').last().waitFor()
  await page.locator('.sticker img[alt*="Motion"][src$="?still=1"]').last().waitFor()
  await messages.evaluate((el) => {
    el.lastElementChild.style.marginBottom = ''
    el.scrollTop = el.scrollHeight
  })
  await checkFrames(gif)
  await checkFrames(sent)
}

export async function receiveMotion(page) {
  const gif = page.locator('.photo img[alt=GIF]')
  await checkFrames(gif)
  await gif.tap()
  await checkFrames(page.locator('.lightbox img:not(.preview)'))
  await page.locator('.lightbox').tap()
  await page.locator('textarea').tap()
  await checkFrames(page.locator('.sticker img[alt*="Motion"]'))
}
