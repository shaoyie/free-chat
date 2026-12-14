import assert from 'node:assert/strict'
import { identity, unlock, distribute, unwrap } from '../web/keys.js'
import { b64, seal, open, aad, bytes } from '../shared.js'
const base = process.env.ORIGIN || 'http://localhost:3080'
const password = crypto.randomUUID(),
  phrase = crypto.randomUUID(),
  id = () => crypto.randomUUID()
const mark = Date.now().toString(36)
function client() {
  let cookie = ''
  return async (name, b = {}, expected = 200) => {
    const res = await fetch(base + '/api/' + name, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', 'x-free-chat': '1', cookie },
      body: JSON.stringify(b),
    })
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    const data = await res.json()
    assert.equal(res.status, expected, name + ' ' + res.status + ' ' + (data.error || ''))
    return data
  }
}
async function register(display) {
  const call = client(),
    username = display + mark
  const { pub, vault, priv } = await identity(phrase)
  const { id } = await call('register', { username, password, display, pub, vault, lang: 'zh' })
  return { call, id, username, display, pub, priv }
}
const a = await register('alice'),
  b = await register('bob'),
  c = await register('cat')
const room = id()
const info = { room, kind: 'private', name: 'Private', ...(await distribute(room, 1, [a])) }
await a.call('create', info)
const change = (who, action, target, props = {}, status) =>
  who.call('manage', { room, action, target, ...props }, status)
const key = async (who, epoch) => {
  const { envelopes } = await who.call('detail', { room })
  return unwrap(
    envelopes.find((x) => x.epoch === epoch),
    who,
    who.priv,
  )
}
async function make(who, k, epoch, text, image = false) {
  const m = { room, mid: id(), kind: image ? 'image' : 'text', epoch, sender: who.id }
  m.body = await seal(k, { text }, aad(m))
  if (image) {
    m.media = { thumb: b64(bytes(48)), full: b64(bytes(60)) }
  }
  return m
}
const k1 = await key(a, 1)
const early = await make(a, k1, 1, 'do not disclose', true)
await a.call('send', early)
const old = (await a.call('history', { room })).list[0]
await change(a, 'invite', b.id)
await b.call('history', { room }, 403)
await b.call('history', { room, seqs: [1] }, 403)
await change(b, 'join', null, { epoch: 1, ...(await distribute(room, 2, [a, b])) })
await b.call('attachment', { id: old.id }, 403)
await a.call('send', await make(a, k1, 1, 'stale'), 409)
const k = await key(b, 2)
assert.deepEqual(k, await key(a, 2))
const first = await make(b, k, 2, '离线 Marker', true)
const [s1, s2] = await Promise.all([b.call('send', first), b.call('send', first)])
assert.equal(s1.seq, s2.seq)
await b.call('send', { ...first, media: { ...first.media, full: b64(bytes(60)) } }, 409)
const messageId = (await b.call('history', { room })).list[0].id
const targeted = await b.call('history', { room, seqs: [old.seq, s1.seq] })
assert.deepEqual(targeted.list.map((m) => m.id), [messageId])
await b.call('history', { room, seqs: Array(51).fill(1) }, 400)
assert.deepEqual((await b.call('attachment', { id: messageId })).data, first.media.thumb)
const start = performance.now()
for (let i = 0; i < 21; i++)
  await Promise.all(
    Array.from({ length: 10 }, async (_, j) => {
      const u = j % 2 ? a : b
      await u.call('send', await make(u, k, 2, '正文' + (i * 10 + j)))
    }),
  )
const all = []
for (;;) {
  const { list } = await b.call('history', { room, after: all.at(-1)?.seq || 0 })
  all.push(...list)
  if (list.length < 50) break
}
assert.deepEqual(
  all.map((m) => m.seq),
  Array.from({ length: 211 }, (_, i) => i + 2),
)
assert.equal(new Set(all.map((m) => m.mid)).size, 211)
const texts = await Promise.all(all.map(async (m) => (await open(k, m.body, aad(m))).text))
assert.equal(new Set(texts).size, 211)
assert(!texts.includes('do not disclose'))
const search = { room, word: 'marker', keys: { 2: b64(k) } }
const page = await b.call('search', search)
assert.equal(page.hits.length, 0)
assert(page.before)
assert.equal((await b.call('search', { ...search, before: page.before })).hits[0].id, messageId)
assert.equal(
  (await b.call('search', { ...search, word: '线', sender: b.username, before: page.before })).hits
    .length,
  1,
)
await b.call('search', { ...search, keys: { 2: b64(bytes(32)) } }, 403)
console.log(
  '210 concurrent sends, pagination, deduplication, decrypt, search in',
  Math.round(performance.now() - start),
  'ms',
)
await c.call('search', search, 403)
await change(b, 'role', a.id, { role: 'member' }, 403)
await change(a, 'role', b.id, { role: 'admin' })
await change(a, 'remove', b.id, { epoch: 2, ...(await distribute(room, 3, [a])) })
for (const [op, payload] of Object.entries({
  history: { room },
  search,
  attachment: { id: messageId },
  detail: { room },
  send: first,
}))
  await b.call(op, payload, 403)
await change(a, 'invite', b.id)
await change(b, 'join', null, { epoch: 3, ...(await distribute(room, 4, [a, b])) })
assert.equal((await b.call('history', { room })).list.length, 0)
assert.equal((await b.call('history', { room, seqs: [old.seq, s1.seq] })).list.length, 0)
assert.equal((await b.call('detail', { room })).envelopes.length, 1)
await change(a, 'role', b.id, { role: 'owner' })
await change(b, 'delete')
const pub = id()
await a.call('create', { room: pub, kind: 'public', name: 'Open' })
await b.call('manage', { action: 'join', room: pub })
await b.call('send', { room: pub, kind: 'text', mid: id(), epoch: 1, body: { text: 'Hello 公开' } })
const response = { room: pub, kind: 'text', mid: id(), epoch: 1, body: { text: 'Reply', replyTo: 1 } }
await b.call('send', { ...response, body: { ...response.body, replyTo: 2 } }, 403)
await b.call('send', response)
assert.deepEqual((await a.call('history', { room: pub, seqs: [2] })).list[0].body, response.body)
assert.equal((await a.call('search', { room: pub, word: 'hello' })).hits[0].body.text, 'Hello 公开')
await a.call('manage', { room: pub, action: 'delete' })
const pass2 = id()
await b.call('security', { password, next: pass2 })
const times = [],
  resume = []
for (let i = 0; i < 10; i++) {
  const t = performance.now()
  await b.call('login', { username: b.username, password: pass2 })
  times.push(performance.now() - t)
  const t2 = performance.now()
  const me = await b.call('me')
  await b.call('rooms')
  resume.push(performance.now() - t2)
  if (!i) assert.equal(await unlock(me, phrase), b.priv)
}
for (const [label, values] of [
  ['login', times],
  ['restore', resume],
]) {
  values.sort((a, b) => a - b)
  console.log(label, 'n=10 p50/p95 ms', Math.round(values[4]), Math.round(values[9]))
}
console.log('OK authorization, room rotation, membership visibility, public search and password change')
