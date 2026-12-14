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
  await a.locator('textarea').fill(text)
  await button(a, '发送')
  await visible(a, text)
  await wait(a, 'button[aria-label=发送图片]:enabled')
  await a.locator('input[type=file]').first().setInputFiles('examples/cats/love.webp')
  await wait(a, '.attachment')
  await a.locator('textarea').fill('蓝天')
  await button(a, '发送')
  await wait(a, '.photo img')
  await button(a, '贴纸')
  await a.locator('.grid img').first().click()
  await wait(a, '.sticker img')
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
  await wait(b, '.sticker img')
  await b.locator('.photo').first().click()
  await wait(b, '.lightbox img')
  await b.locator('.lightbox').click()
  if (process.env.MOTION) await receiveMotion(b)
  await checkComposer(b, true)
  await visible(a, 'Soft keyboard')
  await b.locator('textarea').fill('Received!')
  await button(b, 'Send')
  await visible(a, 'Received!')
  await layout(b)
  if (process.env.SHOTS) {
    await a.screenshot({ path: '/tmp/fc-chat.png' })
    await b.screenshot({ path: '/tmp/fc-mobile.png' })
  }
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
  await visible(a, 'group text')
  await layout(a)
  assert.deepEqual(errors, [])
  console.log(
    'OK offline DM, image, sticker, recovery, search, live chat, invitation, group rekey, locale, responsive layout',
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
