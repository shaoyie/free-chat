// Run in a separate Node process against an isolated test database.
// All calls are sequential, so the pool reuses the same session and its simulated clock.
import assert from 'node:assert/strict'
import { pool, sql } from '../server/db.js'
import { create } from '../server/rooms.js'
import { send, history, modify, attachment } from '../server/messages.js'

const uid = crypto.randomUUID()
const room = crypto.randomUUID()
const read = async () => (await history(uid, { room })).list
const apply = (seq, action, revision = 0) =>
  modify(uid, { room, seq, action, revision, text: 'corrected' })
try {
  await sql('SET TIMESTAMP=1800000000')
  await sql("INSERT INTO users VALUES (?,?, 'Test','', '', JSON_OBJECT(), 'en')", [uid, uid.slice(0, 32)])
  await create(uid, { room, kind: 'public', name: 'Edit window' })
  const data = Buffer.alloc(36).toString('base64')
  for (const kind of ['text', 'image', 'sticker']) {
    await send(uid, {
      room, kind, epoch: 1, mid: crypto.randomUUID(), body: { text: 'original' },
      media: kind === 'image' ? { thumb: data, full: data } : undefined,
    })
  }
  const [first, photo] = await read()
  assert.equal(first.modifyMs, 300000)
  await sql('SET TIMESTAMP=1800000299')
  const { revision } = await apply(1, 'edit')
  await apply(3, 'recall')
  const [edited] = await read()
  assert.equal(edited.modifyMs, 1000)
  assert.equal(edited.sent.getTime(), first.sent.getTime())
  assert.equal(edited.body.text, 'corrected')
  await sql('SET TIMESTAMP=1800000300')
  for (const action of ['edit', 'recall']) {
    for (const [seq, version] of [[1, revision], [2, 0]])
      await assert.rejects(apply(seq, action, version), { message: 'windowClosed', statusCode: 403 })
  }
  assert.equal((await read())[0].modifyMs, 0)
  assert.equal((await attachment(uid, { id: photo.id, full: true })).data, data)
  await sql('SET TIMESTAMP=1800000301')
  await assert.rejects(apply(1, 'recall', revision), { message: 'windowClosed' })
  assert.equal((await read())[0].body.text, 'corrected')
  console.log('OK edit and recall at 299s, rejection at 300s and later, original deadline and media intact')
} finally {
  await sql('DELETE FROM rooms WHERE id=?', [room])
  await sql('DELETE FROM users WHERE id=?', [uid])
  await pool.end()
}
