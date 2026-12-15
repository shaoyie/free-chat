import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import staticFiles from '@fastify/static'
import rateLimit from '@fastify/rate-limit'
import { Server } from 'socket.io'
import { resolve } from 'node:path'
import { argon2, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import sharp from 'sharp'
import { init, sql, sha } from './db.js'
import { create, detail, manage, listing, bin, check } from './rooms.js'
import { send, modify, history, read, search, attachment } from './messages.js'

const origin = new URL(process.env.ORIGIN || 'http://localhost:3080').origin
if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
  throw Error('Use HTTPS for remote clients')
const app = Fastify({ bodyLimit: 16_000_000 })
await app.register(cookie)
await app.register(rateLimit, { global: false })
await app.register(staticFiles, { root: resolve('dist') })
app.addHook('onRequest', async (req, res) => {
  res
    .header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'no-referrer')
    .header(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self' " +
        origin.replace(/^http/, 'ws') +
        "; img-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    )
  if (req.url.startsWith('/api')) res.header('Cache-Control', 'no-store')
  if (req.method === 'POST')
    check(req.headers.origin === origin && req.headers['x-free-chat'] === '1', 'origin')
})
app.setErrorHandler((e, req, res) => {
  if (e instanceof z.ZodError) return res.code(400).send({ error: 'invalid' })
  if (e.code === 'ER_DUP_ENTRY') return res.code(409).send({ error: 'taken' })
  const status = e.statusCode || 500
  if (status >= 500) console.error('Request failed', req.routeOptions.url, e.code || e.name)
  res.code(status).send({
    error:
      status === 429
        ? 'limit'
        : status >= 500
          ? 'server'
          : /^[a-zA-Z]+$/.test(e.message)
            ? e.message
            : 'invalid',
  })
})
const io = new Server(app.server, {
  allowRequest: (req, cb) => cb(null, req.headers.origin === origin),
  transports: ['websocket'],
})
async function session(token) {
  const [s] = await sql('SELECT uid FROM sessions WHERE token=? AND expires>NOW()', [sha(token || '')])
  check(s, 'expired', 401)
  return s.uid
}
io.use(async (socket, next) => {
  try {
    const token = app.parseCookie(socket.request.headers.cookie || '').fc
    const id = await session(token)
    socket.data.token = sha(token)
    socket.join(id)
    next()
  } catch {
    next(Error('expired'))
  }
})
const password = z.string().min(10).max(256),
  lang = z.enum(['zh', 'en']),
  display = z.string().trim().min(1).max(60)
const vault = z.object({ salt: bin(16), passwordBox: bin(74), recoveryBox: bin(74) })
async function hash(pass, salt = randomBytes(16).toString('hex')) {
  const h = await promisify(argon2)('argon2id', {
    message: password.parse(pass),
    nonce: Buffer.from(salt, 'hex'),
    memory: 65536,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  })
  return salt + ':' + h.toString('hex')
}
async function verify(user, pass) {
  const value = await hash(pass, user?.passwordHash.slice(0, 32))
  check(user && timingSafeEqual(Buffer.from(value), Buffer.from(user.passwordHash)), 'credentials')
}
const authLimit = { config: { rateLimit: { max: 20, timeWindow: 60000 } } }
for (const op of ['login', 'register']) {
  app.post('/api/' + op, authLimit, async (req, res) => {
    const b = req.body,
      username = z
        .string()
        .regex(/^[a-zA-Z0-9_]{3,32}$/)
        .parse(b.username)
        .toLowerCase()
    let uid
    if (op === 'register') {
      check(process.env.REGISTRATION !== 'false', 'closed')
      uid = randomUUID()
      await sql('INSERT INTO users VALUES (?,?,?,?,?,?,?)', [
        uid,
        username,
        display.parse(b.display),
        await hash(b.password),
        bin(32).parse(b.pub),
        JSON.stringify(vault.parse(b.vault)),
        lang.parse(b.lang),
      ])
    } else {
      const [u] = await sql('SELECT id,passwordHash FROM users WHERE username=?', [username])
      await verify(u, b.password)
      uid = u.id
    }
    const token = randomBytes(32).toString('hex')
    await sql('DELETE FROM sessions WHERE expires<=NOW() OR token=?', [sha(req.cookies.fc || '')])
    await sql('INSERT INTO sessions VALUES (?,?,DATE_ADD(NOW(),INTERVAL 30 DAY))', [sha(token), uid])
    res.setCookie('fc', token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: origin.startsWith('https:'),
      maxAge: 2592000,
    })
    return { id: uid }
  })
}
const routes = {
  create,
  detail,
  manage,
  send,
  modify,
  history,
  read,
  search,
  attachment,
  async me(uid) {
    return (await sql('SELECT id,username,display,pub,vault,lang FROM users WHERE id=?', [uid]))[0]
  },
  async rooms(uid) {
    return { rooms: await listing(uid) }
  },
  async discover(uid) {
    return {
      rooms: await sql(
        "SELECT id,name,about FROM rooms WHERE kind='public' AND NOT EXISTS (SELECT 1 FROM members WHERE uid=? AND room=rooms.id) ORDER BY updated DESC",
        [uid],
      ),
    }
  },
  async person(uid, b) {
    const [user] = await sql('SELECT id,username,display,pub FROM users WHERE username=?', [
      z.string().max(32).parse(b.username),
    ])
    check(user && user.id !== uid, 'missing', 404)
    return user
  },
  async profile(uid, b) {
    await sql('UPDATE users SET display=?,lang=? WHERE id=?', [
      display.parse(b.display),
      lang.parse(b.lang),
      uid,
    ])
    return {}
  },
  async security(uid, b, req) {
    const [user] = await sql('SELECT passwordHash FROM users WHERE id=?', [uid])
    await verify(user, b.password)
    if (b.next) await sql('UPDATE users SET passwordHash=? WHERE id=?', [await hash(b.next), uid])
    if (b.vault)
      await sql('UPDATE users SET vault=? WHERE id=?', [JSON.stringify(vault.parse(b.vault)), uid])
    await sql('DELETE FROM sessions WHERE uid=? AND token<>?', [uid, sha(req.cookies.fc)])
    for (const client of await io.in(uid).fetchSockets())
      if (client.data.token !== sha(req.cookies.fc)) {
        client.emit('sync')
        client.disconnect(true)
      }
    return {}
  },
  async logout(uid, b, req, res) {
    await sql('DELETE FROM sessions WHERE token=?', [sha(req.cookies.fc)])
    res.clearCookie('fc', { path: '/' })
    for (const client of await io.in(uid).fetchSockets())
      if (client.data.token === sha(req.cookies.fc)) {
        client.emit('sync')
        client.disconnect(true)
      }
    return {}
  },
  async packs() {
    return { packs: (await sql('SELECT manifest FROM packs ORDER BY packId')).map((x) => x.manifest) }
  },
}
for (const [name, handler] of Object.entries(routes)) {
  const max = { search: 100, security: 10, person: 50, create: 50, send: 150, modify: 150 }[name] || 1000
  app.post(
    '/api/' + name,
    {
      config: {
        rateLimit: {
          max,
          timeWindow: 60000,
          keyGenerator: (req) =>
            ['security', 'search', 'send', 'person', 'create'].includes(name)
              ? req.ip + sha(req.cookies.fc || '')
              : sha(req.cookies.fc || ''),
        },
      },
    },
    async (req, res) => {
      const result = await handler(await session(req.cookies.fc), req.body || {}, req, res)
      if (result.notify) {
        for (const id of result.notify) io.to(id).emit('sync')
        delete result.notify
      }
      return result
    },
  )
}
app.get('/api/sticker/:hash', async (req, res) => {
  await session(req.cookies.fc)
  const [s] = await sql('SELECT data FROM stickers WHERE hash=?', [
    z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(req.params.hash),
  ])
  check(s, 'missing', 404)
  if (req.query.still === '1') {
    // Old sticker packs have no animation metadata. Decode only frame zero.
    const image = sharp(s.data, { pages: 1, limitInputPixels: 16000000 })
    if ((await image.metadata()).pages > 1) {
      return res
        .type('image/webp')
        .send(await image.resize({ width: 256, withoutEnlargement: true }).webp().toBuffer())
    }
  }
  res.type('image/webp').send(s.data)
})
app.get('/health', async () => {
  await sql('SELECT 1')
  return { ok: true }
})
await init()
await app.listen({ host: '0.0.0.0', port: Number(process.env.HTTP_PORT || 3000) })
console.log('Free Chat ready', origin)
