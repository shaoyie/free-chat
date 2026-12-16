import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { sendMotion, receiveMotion } from './motion.js'
const base = process.env.ORIGIN || 'http://localhost:3080'
const browser = await chromium.launch()
const tag = Date.now().toString(36),
  alice = 'alice' + tag,
  bob = 'bob' + tag
const pass = crypto.randomUUID(),
  phrase = crypto.randomUUID()
const errors = []
const wait = async (p, selector) => p.locator(selector).first().waitFor({ state: 'visible' })
const button = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const fill = (p, name, value) => p.locator('[name="' + name + '"]').fill(value)
const visible = (p, text) => p.getByText(text, { exact: true }).first().waitFor()
async function page(width, locale) {
  const p = await browser.newPage({
    viewport: { width, height: 840 },
    locale,
    isMobile: width < 760,
    hasTouch: width < 760,
  })
  p.setDefaultTimeout(7000)
  if (width === 360) await p.clock.install()
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/me')) console.log('http', r.url(), r.status())
  })
  await p.goto(base)
  await wait(p, '.card')
  return p
}
async function register(p, id, display) {
  await p.locator('.link').click()
  const requests = []
  const track = (req) => {
    if (req.url().endsWith('/api/register')) requests.push(req.postDataJSON())
  }
  p.on('request', track)
  for (const [name, value] of Object.entries({ username: id, display, password: pass, phrase }))
    await fill(p, name, value)
  await layout(p)
  const submit = p.locator('form .primary')
  await fill(p, 'passwordConfirm', pass + 'x')
  await fill(p, 'phraseConfirm', phrase + 'x')
  const zh = (await p.locator('html').getAttribute('lang')) === 'zh-CN'
  for (const [field, value, error] of [
    ['passwordConfirm', pass, zh ? '两次输入的登录密码不一致' : 'Login passwords do not match'],
    ['phraseConfirm', phrase, zh ? '两次输入的密保密码不一致' : 'Passphrases do not match'],
  ]) {
    await submit.click()
    await visible(p, error)
    assert.equal(await p.evaluate(() => document.activeElement.name), field)
    assert.equal(requests.length, 0)
    await fill(p, field, value)
  }
  await submit.click()
  await wait(p, 'code')
  p.off('request', track)
  assert.equal(requests.length, 1)
  assert(
    !('passwordConfirm' in requests[0] || 'phraseConfirm' in requests[0] || 'phrase' in requests[0]),
  )
  assert(!JSON.stringify(requests[0]).includes(phrase))
  const recovery = await p.locator('code').innerText()
  await p.locator('.modal .primary').click()
  await wait(p, 'aside')
  return recovery
}
async function layout(p) {
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
}
async function checkComposer(p, mobile) {
  const field = p.locator('textarea')
  const label = mobile ? 'Emoji' : '表情'
  const prefix = mobile ? 'Mobile' : '桌面'
  await field.fill(prefix + 'x!')
  await field.evaluate((el) => el.setSelectionRange(el.value.length - 2, el.value.length - 1))
  await button(p, label)
  await wait(p, '.emoji-grid button')
  await layout(p)
  if (process.env.SHOTS)
    await p.screenshot({ path: mobile ? '/tmp/fc-emoji-mobile.png' : '/tmp/fc-emoji-desktop.png' })
  await p.locator('.emoji-picker input').fill(mobile ? 'thumbs up' : '赞')
  const thumb = p.locator('.emoji-grid').getByRole('button', { name: '👍', exact: true })
  if (mobile) await thumb.tap()
  else await thumb.click()
  assert.equal(await field.inputValue(), prefix + '👍!')
  assert.equal(await field.evaluate((el) => el.selectionStart), prefix.length + 2)
  await button(p, label)
  const shortcut = p.locator('.emoji-recent button').first()
  assert.equal(await shortcut.textContent(), '👍')
  await p.locator('.emoji-picker input').press('ArrowDown')
  assert(await shortcut.evaluate((el) => document.activeElement === el))
  if (process.env.SHOTS) await p.screenshot({ path: '/tmp/fc-recent-' + mobile + '.png' })
  await shortcut.click()
  assert.equal(await field.inputValue(), prefix + '👍👍!')
  await field.fill(prefix + '👍!')
  await button(p, label)
  await shortcut.waitFor()
  assert.equal(await p.locator('.emoji-recent button').count(), 1)
  await button(p, mobile ? 'Recent' : '最近使用')
  await thumb.waitFor()
  await p.keyboard.press('Escape')
  await p.locator('.emoji-picker').waitFor({ state: 'hidden' })
  await field.press('End')
  await field.press('Shift+Enter')
  await p.keyboard.insertText('第二行')
  const expected = prefix + '👍!\n第二行'
  assert.equal(await field.inputValue(), expected)
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
  await field.dispatchEvent('keydown', { key: 'Enter', repeat: true })
  assert.equal(await field.inputValue(), expected)
  await field.press('Enter')
  const sent = p.locator('.bubble').filter({ hasText: prefix })
  await sent.waitFor()
  assert.equal(await sent.textContent(), expected)
  await wait(p, 'textarea:not([readonly])')
  assert.equal(await field.inputValue(), '')
  if (mobile) {
    await field.fill('Soft keyboard')
    const prevented = await field.evaluate(
      (el) =>
        !el.dispatchEvent(
          new InputEvent('beforeinput', {
            inputType: 'insertLineBreak',
            cancelable: true,
            bubbles: true,
          }),
        ),
    )
    assert(prevented)
    await p.locator('.bubble').filter({ hasText: 'Soft keyboard' }).waitFor()
    await wait(p, 'textarea:not([readonly])')
  }
}
async function checkMobileArrows(p, selected) {
  const arrows = p.locator('.line .reply')
  const shown = await arrows.evaluateAll((buttons) =>
    buttons.filter((button) => {
      const style = getComputedStyle(button)
      if ((style.opacity === '0') !== (style.pointerEvents === 'none'))
        throw Error('Hidden reply arrows must not intercept taps')
      return style.opacity !== '0'
    }).length,
  )
  assert.equal(shown, selected ? 1 : 0)
  if (selected)
    assert.equal(await selected.locator('.reply').evaluate((el) => getComputedStyle(el).opacity), '1')
}
async function checkThumbnail(quote) {
  await quote.scrollIntoViewIfNeeded()
  const image = quote.locator('.quote-thumb img')
  await image.evaluate((el) => el.decode())
  const { width, height } = await image.boundingBox()
  assert(width > 0 && width <= 48 && height === width)
  assert.doesNotMatch(await quote.textContent(), /\[(图片|贴纸|Sticker|Photo|GIF)\]/)
  return image.getAttribute('src')
}
async function checkPhotoLoading(p) {
  const photo = p.locator('.photo').first()
  const thumb = await photo.locator('img').getAttribute('src')
  const path = '**/api/attachment'
  const { promise, resolve } = Promise.withResolvers()
  const requests = []
  await p.route(path, async (route) => {
    const data = route.request().postDataJSON()
    requests.push(data)
    if (data.full) await promise
    await route.continue()
  })
  try {
    await photo.tap()
    // The preview must already be usable with the entire full-size response withheld.
    await wait(p, '.lightbox [role=status]')
    assert.equal(await p.locator('.lightbox .preview').getAttribute('src'), thumb)
    resolve()
    const large = p.locator('.lightbox img[src^="blob:"]')
    await large.evaluate((img) => img.decode())
    await large.tap()
    const { id } = requests.find((r) => r.full)
    await button(p, 'Back')
    await p.locator('button.room').first().tap()
    await photo.tap()
    await large.evaluate((img) => img.decode())
    await large.tap()
    assert.deepEqual(requests.filter((r) => r.id === id), [{ id, full: true }])
    await button(p, 'Back')
    await button(p, 'Lock')
    await p.locator('button.room').first().tap()
    await fill(p, 'pass', phrase)
    await button(p, 'Unlock')
    await photo.locator('img').evaluate((img) => img.decode())
    assert(requests.some((r) => r.id === id && !r.full))
  } finally {
    resolve()
    await p.unroute(path)
  }
}
async function checkOlderReply(p, name) {
  // Seed a full page between the quoted original and its reply, then reopen the room.
  await p.evaluate(async (name) => {
    async function post(path, body) {
      const res = await fetch('/api/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-free-chat': '1' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw Error(path + ' ' + res.status)
      return res.json()
    }
    const { id: room, epoch } = (await post('rooms', {})).rooms.find((r) => r.name === name)
    const originals = (await post('history', { room })).list
    const send = (body) => post('send', { room, epoch, mid: crypto.randomUUID(), kind: 'text', body })
    for (let i = 0; i < 5; i++)
      await Promise.all(Array.from({ length: 10 }, (_, j) => send({ text: 'page ' + (10 * i + j) })))
    for (const m of originals.filter((m) => m.kind !== 'text'))
      await send({ text: 'Earlier ' + m.kind, replyTo: m.seq })
    const { seq } = await send({ text: 'Across pages', replyTo: 1 })
    await post('read', { room, seq })
  }, name)
  await p.reload()
  await p.locator('aside .room').filter({ hasText: name }).click()
  const quote = p.locator('.bubble .quote').filter({ hasText: 'Public hello' })
  await quote.waitFor()
  assert.equal(await p.locator('.line').count(), 50)
  if (process.env.MOTION) {
    const media = (kind) => p.locator('.bubble').filter({ hasText: 'Earlier ' + kind }).locator('.quote')
    assert.match(await checkThumbnail(media('image')), /^data:image\/webp/)
    assert.match(await checkThumbnail(media('sticker')), /\?still=1$/)
  }
  await quote.click()
  await p.locator('.focused').filter({ hasText: 'Public hello' }).waitFor()
  await button(p, 'Newer messages')
  await quote.waitFor()
  await button(p, 'Latest')
  await p.waitForFunction(() => {
    const m = document.querySelector('.messages')
    return m.scrollHeight - m.scrollTop - m.clientHeight < 2
  })
}
async function editMessage(p, line, text, mobile) {
  if (mobile) await line.locator('time').tap()
  else await line.hover()
  await line.getByRole('button', { name: mobile ? 'Message actions' : '消息操作' }).click()
  const editor = p.locator('.message-editor textarea')
  await editor.fill(text)
  const req = p.waitForRequest((r) => r.url().endsWith('/api/modify'))
  if (mobile) await button(p, 'Save changes')
  else await editor.press('Enter')
  const payload = (await req).postDataJSON()
  assert(payload.body && !JSON.stringify(payload).includes(text))
  await p.locator('.message-editor').waitFor({ state: 'hidden' })
}
async function checkChanges(a, b) {
  const own = b.locator('.line.mine').filter({ hasText: 'Received!' })
  await b.locator('.compose textarea').fill('My draft')
  await editMessage(b, own, 'Received, thanks!', true)
  await a.locator('.bubble').filter({ hasText: 'Received, thanks!' }).waitFor()
  assert.equal(await b.locator('.compose textarea').inputValue(), 'My draft')
  await visible(b, 'Edited')
  assert.equal(await a.locator('.line:not(.mine) [aria-label="消息操作"]').count(), 0)
  const photo = a.locator('.line.mine:has(.photo)').first()
  await editMessage(a, photo, '晴天', false)
  await b.locator('.sticker .quote').filter({ hasText: '晴天' }).waitFor()
  await checkThumbnail(b.locator('.sticker .quote').filter({ hasText: '晴天' }))
  await photo.hover()
  await photo.getByRole('button', { name: '消息操作' }).click()
  a.once('dialog', (dialog) => dialog.accept())
  await button(a, '撤回消息')
  await visible(b, 'Message recalled')
  await visible(b, 'Original message recalled')
  assert.equal(await b.locator('.sticker .quote img').count(), 0)
  await visible(a, '消息已撤回')
  const sentSticker = a.locator('.line.mine:has(.sticker)').first()
  await sentSticker.hover()
  await sentSticker.getByRole('button', { name: '消息操作' }).click()
  await wait(a, '.message-editor')
  assert.equal(await a.locator('.message-editor textarea').count(), 0)
  a.once('dialog', (dialog) => dialog.accept())
  await button(a, '撤回消息')
  await b.locator('.bubble').filter({ hasText: 'Received, thanks!' }).getByText('Original message recalled').waitFor()
}
let a, b
try {
  b = await page(390, 'en-US')
  const recovery = await register(b, bob, 'Bob')
  await b.close()
  a = await page(1366, 'zh-CN')
  if (process.env.SHOTS) await a.screenshot({ path: '/tmp/fc-login.png' })
  await register(a, alice, 'Alice')
  await a.locator('aside .add').click()
  await fill(a, 'username', bob)
  await button(a, '开始聊天')
  await wait(a, 'textarea')
  await checkComposer(a, false)
  const text = '周末见，See You!'
  await a.locator('textarea').fill('周木见，See You!')
  await button(a, '发送')
  await editMessage(a, a.locator('.line.mine').filter({ hasText: '周木见' }), text, false)
  await visible(a, text)
  await a.locator('.line').filter({ hasText: text }).locator('.reply').click()
  await a.locator('.replying').filter({ hasText: text }).waitFor()
  await a.keyboard.press('Escape')
  await a.locator('.replying').waitFor({ state: 'hidden' })
  await a.locator('.line').filter({ hasText: text }).locator('.reply').click()
  await wait(a, 'button[aria-label=发送图片]:enabled')
  await a.locator('input[type=file]').first().setInputFiles('examples/cats/love.webp')
  await wait(a, '.attachment')
  await a.locator('textarea').fill('蓝天')
  await button(a, '发送')
  await wait(a, '.photo img')
  await a.locator('.line:has(.photo) .reply').click()
  const preview = a.locator('.replying .quote')
  assert.equal(await checkThumbnail(preview), await a.locator('.photo img').getAttribute('src'))
  assert.match(await preview.textContent(), /蓝天/)
  await button(a, '贴纸')
  const tabIcon = a.locator('.sticker-tabs .active img')
  await tabIcon.evaluate((img) => img.decode())
  assert.equal(await tabIcon.getAttribute('src'), await a.locator('.grid img').first().getAttribute('src'))
  await a.locator('.grid img').first().click()
  await wait(a, '.sticker > img')
  if (process.env.SHOTS) {
    await a.screenshot({ path: '/tmp/fc-chat.png' })
  }
  if (process.env.IMPORTED) {
    await button(a, '贴纸')
    await a.locator('.picker .scroll button').nth(2).click()
    await a.locator('.grid img').nth(2).click()
    await wait(a, '.sticker img[src^="/api/sticker/"]')
  }
  if (process.env.MOTION) await sendMotion(a)
  await layout(a)
  b = await page(360, 'en-US')
  assert.equal(await b.locator('input[type=password]').count(), 1)
  await fill(b, 'username', bob)
  await fill(b, 'password', pass)
  await button(b, 'Sign in')
  await b.locator('button.room').first().click()
  await fill(b, 'pass', recovery)
  await b.locator('[name=recover]').check()
  await button(b, 'Unlock')
  await visible(b, text)
  if (process.env.IMPORTED)
    await b
      .locator('.sticker img[src^="/api/sticker/"]')
      .first()
      .evaluate((img) => img.decode())
  await wait(b, '.photo img')
  await wait(b, '.sticker > img')
  await b.locator('.bubble:has(.photo) .quote').filter({ hasText: text }).waitFor()
  const quotedPhoto = b.locator('.sticker .quote').filter({ hasText: '蓝天' })
  assert.equal(await checkThumbnail(quotedPhoto), await b.locator('.photo img').first().getAttribute('src'))
  await checkMobileArrows(b)
  const photoLine = b.locator('.line:has(.photo)').first()
  await photoLine.locator('time').tap()
  await checkMobileArrows(b, photoLine)
  await checkPhotoLoading(b)
  await checkMobileArrows(b)
  if (process.env.MOTION) await receiveMotion(b)
  await checkComposer(b, true)
  await visible(a, 'Soft keyboard')
  const own = b.locator('.line').filter({ hasText: 'Soft keyboard' })
  const sticker = b.locator('.line:has(.sticker)').first()
  await own.locator('.bubble').tap()
  await checkMobileArrows(b, own)
  await own.locator('.bubble').tap()
  await checkMobileArrows(b)
  await own.locator('.bubble').tap()
  await b.locator('.messages').tap({ position: { x: 3, y: 15 } })
  await checkMobileArrows(b)
  await own.locator('.bubble').tap()
  const stickerImage = sticker.locator('.sticker > img')
  await stickerImage.tap()
  await checkMobileArrows(b, sticker)
  await sticker.locator('.reply').tap()
  const stickerSrc = await stickerImage.getAttribute('src')
  assert.equal(await checkThumbnail(b.locator('.replying .quote')), stickerSrc)
  await checkMobileArrows(b)
  await button(b, 'Cancel reply')
  await stickerImage.tap()
  await sticker.locator('.reply').tap()
  await b.locator('textarea').fill('Received!')
  await button(b, 'Send')
  const quotedSticker = a.locator('.bubble').filter({ hasText: 'Received!' }).locator('.quote')
  assert.equal(await checkThumbnail(quotedSticker), stickerSrc)
  await quotedSticker.locator('img').click()
  await wait(a, '.focused .sticker')
  await layout(b)
  if (process.env.SHOTS) {
    await a.screenshot({ path: '/tmp/fc-chat.png' })
    await b.screenshot({ path: '/tmp/fc-mobile.png' })
  }
  await checkChanges(a, b)
  await button(b, 'Search this chat')
  await fill(b, 'word', 'see you')
  await b.locator('.consent input').check()
  await button(b, 'Search')
  await wait(b, '.result')
  await b.locator('.result').click()
  await wait(b, '.focused')
  await button(b, 'Back')
  await button(b, 'New chat')
  await button(b, 'Private room')
  await fill(b, 'name', 'Friends')
  await button(b, 'Create room')
  await wait(b, '.start')
  await b.locator('textarea').fill('Before invitation')
  await button(b, 'Send')
  await visible(b, 'Before invitation')
  await button(b, 'Chat details')
  await fill(b, 'username', alice)
  await button(b, 'Invite member')
  await visible(b, 'Invited')
  await a.locator('.room').filter({ hasText: 'Friends' }).click()
  await button(a, '接受邀请')
  await wait(a, 'textarea')
  await a.locator('textarea').fill('group text')
  await button(a, '发送')
  await button(b, 'Close')
  await visible(b, 'group text')
  await b.getByText('Before invitation', { exact: true }).tap()
  await b.locator('.line').filter({ hasText: 'Before invitation' }).locator('.reply').tap()
  await b.locator('textarea').fill('After invitation')
  await button(b, 'Send')
  await a.locator('.bubble').filter({ hasText: 'After invitation' }).getByText('原消息不可用').waitFor()
  assert.equal(await a.getByText('Before invitation').count(), 0)
  await a.setViewportSize({ width: 768, height: 820 })
  await layout(a)
  await button(a, '设置')
  await button(a, 'English')
  await visible(a, 'Settings')
  await button(a, 'Close')
  await button(a, 'Lock')
  await fill(a, 'pass', phrase)
  await a.locator('form .primary').click()
  await visible(a, 'group text')
  await button(a, 'New chat')
  await button(a, 'Public room')
  await fill(a, 'name', 'Public ' + tag)
  await button(a, 'Create room')
  await a
    .locator('.chat header h2')
    .filter({ hasText: 'Public ' + tag })
    .waitFor()
  await button(b, 'Back')
  await button(b, 'New chat')
  await b
    .locator('.item')
    .filter({ hasText: 'Public ' + tag })
    .click()
  await b.locator('textarea').fill('Public hello')
  await button(b, 'Send')
  await visible(a, 'Public hello')
  if (process.env.MOTION) {
    await sendMotion(a)
    await receiveMotion(b)
  }
  const timed = b.locator('.line.mine').filter({ hasText: 'Public hello' })
  await timed.locator('time').tap()
  await timed.getByRole('button', { name: 'Message actions' }).tap()
  await b.locator('.message-editor textarea').fill('Unsent correction')
  await b.clock.fastForward(300001)
  await b.locator('.message-editor [role=status]').filter({ hasText: '5-minute' }).waitFor()
  assert.equal(await b.locator('.message-editor button').count(), 0)
  assert.equal(await b.locator('.message-editor textarea').inputValue(), 'Unsent correction')
  await button(b, 'Close')
  await timed.locator('time').tap()
  assert.equal(await timed.getByRole('button', { name: 'Message actions' }).count(), 0)
  await timed.locator('.reply').tap()
  await button(b, 'Cancel reply')
  await checkOlderReply(a, 'Public ' + tag)
  await button(a, 'Search messages')
  await fill(a, 'word', 'public')
  await button(a, 'Search')
  await a.locator('.result').filter({ hasText: 'Public hello' }).click()
  await wait(a, '.focused')
  await button(a, 'Chat details')
  a.once('dialog', (dialog) => dialog.accept())
  await button(a, 'Delete room and history')
  await a.locator('.modal').waitFor({ state: 'hidden' })
  await a.locator('aside .room').filter({ hasText: 'Friends' }).click()
  await fill(a, 'pass', phrase)
  await a.locator('form .primary').click()
  await visible(a, 'group text')
  await layout(a)
  assert.deepEqual(errors, [])
  console.log(
    'OK offline DM, replies, history visibility, image, sticker, recovery, search, live chat, invitation, group rekey, locale, responsive layout',
  )
} catch (e) {
  console.error(errors)
  for (const p of [a, b])
    if (p && !p.isClosed())
      console.log(
        (await p.locator('body').innerText()).replace(/[A-Za-z0-9+/=]{44}/g, '[key]').slice(-400),
      )
  throw e
} finally {
  await browser.close()
}
