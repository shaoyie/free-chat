import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ImageCache, retain, release } from '../web/image-cache.js'

const room = { id: 'one', role: 'member', firstSeq: 1, revision: 0 }
const photo = (id) => ({
  room: room.id,
  id,
  mid: String(id),
  kind: 'image',
  value: { fileKey: 'f', thumbKey: 't' },
})
const get = (cache, id, full = false) =>
  new Promise((resolve) => cache.subscribe(photo(id), full, resolve))

test('share downloads with quotes and re-opened rooms, keep full images separate and evict by bytes', async () => {
  const calls = []
  const cache = new ImageCache(async (m, full) => {
    calls.push(m.id)
    return full ? new Blob(['abcd']) : 'ab'
  }, 8)
  cache.sync([room])
  assert.deepEqual(await Promise.all([get(cache, 1), get(cache, 1)]), ['ab', 'ab'])
  assert.equal((await get(cache, 1, true)).size, 4)
  cache.sync([{ ...room, seq: 2 }])
  await get(cache, 1)
  await get(cache, 2)
  await get(cache, 1)
  await get(cache, 1, true)
  assert.deepEqual(calls, [1, 1, 2, 1])
  cache.sync([])
})

test('reuse the URL between opens and revoke it after eviction and the last viewer closes', async () => {
  const cache = new ImageCache(async () => new Blob(['photo']))
  cache.sync([room])
  const first = await get(cache, 1, true)
  const url = retain(first)
  release(first)
  const second = await get(cache, 1, true)
  assert.equal(retain(second), url)
  cache.sync([])
  assert.equal(await (await fetch(url)).text(), 'photo')
  release(second)
  await assert.rejects(fetch(url))
})

test('discard cached and in-flight results on revisions and membership changes, allow retry on error', async () => {
  let calls = 0
  const cache = new ImageCache(async () => {
    if (++calls === 1) throw Error('network')
    return 'ok'
  })
  cache.sync([room])
  assert.equal(await get(cache, 1), 'error')
  const pending = get(cache, 1)
  cache.sync([{ ...room, revision: 1 }])
  await pending
  await get(cache, 1)
  cache.sync([{ ...room, revision: 1, firstSeq: 3 }])
  await get(cache, 1)
  cache.sync([])
  cache.sync([room])
  await get(cache, 1)
  assert.equal(calls, 5)
})

test('bound background transfers, promote zoom, cancel only after the last viewer leaves', async () => {
  const requests = new Map()
  const cache = new ImageCache(
    (m, full, signal) =>
      new Promise((resolve, reject) => {
        requests.set(m.id, { signal, resolve })
        signal.addEventListener('abort', () => reject(signal.reason))
      }),
  )
  const stop = [1, 2, 3, 4, 5].map((id) => cache.subscribe(photo(id), true, assert.fail))
  assert.equal(requests.size, 3)
  stop[3]()
  const zoom = new Promise((resolve) => cache.subscribe(photo(5), true, resolve, true))
  assert.equal(requests.size, 4)
  stop[4]()
  assert.equal(requests.get(5).signal.aborted, false)
  requests.get(5).resolve(new Blob(['zoom']))
  assert.equal((await zoom).size, 4)
  for (const cancel of stop.slice(0, 3)) cancel()
  assert(requests.get(1).signal.aborted)
  assert(!requests.has(4))
  cache.sync([])
})
