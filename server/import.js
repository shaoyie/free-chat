import https from 'node:https'
import { lookup } from 'node:dns/promises'
import { pathToFileURL } from 'node:url'
import ipaddr from 'ipaddr.js'
import sharp from 'sharp'
import { z } from 'zod'
import { init, pool, transaction, sha } from './db.js'

const allowed = (process.env.STICKER_ORIGINS || '').split(',').map((s) => s.trim())
export function validUrl(input) {
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.username || url.password || !allowed.includes(url.origin))
    throw Error('Invalid sticker origin')
  return url
}
export async function download(input, limit) {
  const url = validUrl(input)
  const { address } = await lookup(url.hostname, { family: 4 })
  if (ipaddr.parse(address).range() !== 'unicast') throw Error('Address rejected')
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        family: 4,
        agent: false,
        signal: AbortSignal.timeout(12000),
        lookup: (_h, _o, done) => done(null, address, 4),
      },
      (res) => {
        if (res.statusCode !== 200 || res.socket.remoteAddress !== address) {
          res.destroy()
          reject(Error('Unexpected sticker response'))
          return
        }
        let size = 0
        const parts = []
        res.on('data', (buf) => {
          size += buf.length
          if (size > limit) res.destroy(Error('Too large'))
          else parts.push(buf)
        })
        res.on('error', reject)
        res.on('end', () => resolve(Buffer.concat(parts)))
      },
    )
    req.on('error', reject)
  })
}
const id = z.string().regex(/^[a-z0-9_-]{1,64}$/)
const label = z.string().trim().min(1).max(60)
const name = z.object({ en: label, 'zh-CN': label })
const pack = z.object({
  version: z.literal(1),
  id,
  name,
  stickers: z
    .array(z.object({ id, name, url: z.string().max(2048) }))
    .min(1)
    .max(80),
})
export async function importPack(url, get = download) {
  const manifest = pack.parse(JSON.parse(await get(url, 128 * 1024)))
  if (['builtin', 'recent'].includes(manifest.id)) throw Error('Reserved pack ID')
  const ids = new Set(),
    files = []
  for (const s of manifest.stickers) {
    if (ids.has(s.id)) throw Error('Duplicate sticker')
    ids.add(s.id)
    const input = await get(new URL(s.url, url).href, 2 * 1024 * 1024)
    const image = sharp(input, { animated: true, limitInputPixels: 16000000 })
    const meta = await image.metadata()
    if (
      !['png', 'jpeg', 'webp', 'gif'].includes(meta.format) ||
      meta.width > 2048 ||
      meta.height > 16384 ||
      meta.pages > 120
    )
      throw Error('Invalid image')
    const data = await image.webp().toBuffer()
    s.animated = meta.pages > 1
    s.hash = sha(data)
    delete s.url
    files.push([s.hash, data])
  }
  await transaction(async (q) => {
    for (const file of files) await q('INSERT IGNORE INTO stickers VALUES (?,?)', file)
    await q('INSERT INTO packs VALUES (?,?) ON DUPLICATE KEY UPDATE manifest=?', [
      manifest.id,
      JSON.stringify(manifest),
      JSON.stringify(manifest),
    ])
  })
  return manifest
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await init()
    const m = await importPack(process.argv[2])
    console.log(m.id, m.stickers.length)
  } finally {
    await pool.end()
  }
}
