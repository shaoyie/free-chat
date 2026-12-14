import test from 'node:test'
import assert from 'node:assert/strict'
import { identity, unlock, protect, unwrap, distribute } from '../web/keys.js'
import { seal, open } from '../shared.js'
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
