// Run against a disposable database. Only the fixture downloader uses loopback HTTP.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { installMotionPack } from './motion.js'
import { pool, sql, sha } from '../server/db.js'
process.env.STICKER_ORIGINS = 'https://stickers.example.org,https://127.0.0.1'
const { validUrl, download, importPack } = await import('../server/import.js')
assert.throws(() => validUrl('https://bad.example.org/pack.json'))
assert.throws(() => validUrl('http://stickers.example.org/pack.json'))
await assert.rejects(download('https://127.0.0.1/file', 2048), /rejected/)
const fixture = createServer(async (req, res) => {
  if (!/^\/(pack\.json|[a-z]+\.webp)$/.test(req.url)) return res.writeHead(404).end()
  res.end(await readFile(new URL('../examples/cats' + req.url, import.meta.url)))
}).listen(0, '127.0.0.1')
await once(fixture, 'listening')
try {
  const manifest = await importPack('https://stickers.example.org/pack.json', async (url) => {
    const path = validUrl(url).pathname
    const response = await fetch('http://127.0.0.1:' + fixture.address().port + path)
    return Buffer.from(await response.arrayBuffer())
  })
  fixture.close()
  assert.equal(manifest.stickers.length, 8)
  for (const s of manifest.stickers) {
    const [x] = await sql('SELECT data FROM stickers WHERE hash=?', [s.hash])
    assert.equal(sha(x.data), s.hash)
  }
  await installMotionPack(importPack)
  console.log('OK offline cache, pack import, relative paths, rejected hosts')
} finally {
  fixture.close()
  await pool.end()
}
