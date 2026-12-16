import test from 'node:test'
import assert from 'node:assert/strict'
import { identity, unlock, protect, unwrap, distribute } from '../web/keys.js'
import { bytes, seal, open, sealBytes, openBytes, b64, un64 } from '../shared.js'
import { openPhoto } from '../web/photo.js'

test('existing photo format works with binary and JSON responses, retaining type and authentication checks', async () => {
  const key = bytes(32)
  const pixels = bytes(4096)
  const url = 'data:image/webp;base64,' + b64(pixels)
  const box = await seal(key, url, 'message/full')
  for (const data of [box, un64(box).buffer]) {
    const blob = await openPhoto(data, b64(key), 'message', true)
    assert.equal(blob.type, 'image/webp')
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), pixels)
    await assert.rejects(openPhoto(data, b64(key), 'message', false))
  }
  const wrongType = await seal(key, 'data:text/plain;base64,AAAA', 'message/full')
  await assert.rejects(openPhoto(wrongType, b64(key), 'message', true))
})

test('binary attachments round-trip without text conversion and bind their purpose', async () => {
  const key = bytes(32)
  const payload = bytes(4096)
  const box = await sealBytes(key, payload, 'message/gif')
  assert.deepEqual(new Uint8Array(await openBytes(key, box, 'message/gif')), payload)
  await assert.rejects(openBytes(key, box, 'message/thumb'))
  await assert.rejects(openBytes(bytes(32), box, 'message/gif'))
})
test('offline recipient recovers the same key, survives vault rotation, rejects substitution and tampering', async () => {
  const a = { ...(await identity('alice-phrase')), id: 'alice' },
    b = { ...(await identity('bob-phrase')), id: 'bob' }
  const dist = await distribute('r', 3, [a, b])
  const wrap = (i) => ({ room: 'r', epoch: 3, ...dist.boxes[i], commitment: dist.commitment })
  const key = await unwrap(wrap(0), a, a.priv),
    box = await seal(key, '离线消息', 'r3')
  await assert.rejects(unlock(b, 'wrong-password'))
  await assert.rejects(unwrap(wrap(1), a, a.priv))
  await assert.rejects(unwrap({ ...wrap(1), epoch: 2 }, b, b.priv))
  const priv = await unlock(b, b.recovery, true)
  const next = await protect(priv, b.pub, 'new-passphrase')
  const key2 = await unwrap(wrap(1), b, await unlock({ ...b, ...next }, 'new-passphrase'))
  assert.equal(await open(key2, box, 'r3'), '离线消息')
  await assert.rejects(open(key2, box, 'r4'))
  await assert.rejects(open(key2, (box[0] === 'A' ? 'B' : 'A') + box.slice(1), 'r3'))
})
