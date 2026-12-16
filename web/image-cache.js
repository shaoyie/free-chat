import { aad } from '../shared.js'

// A stable URL lets the browser reuse decoded pixels. The cache and every visible viewer
// each own one reference, so eviction cannot invalidate an image still being displayed.
const urls = new WeakMap()
export function retain(blob) {
  if (!urls.has(blob)) urls.set(blob, { url: URL.createObjectURL(blob), refs: 0 })
  const entry = urls.get(blob)
  entry.refs++
  return entry.url
}
export function release(blob) {
  const entry = urls.get(blob)
  if (--entry.refs === 0) {
    URL.revokeObjectURL(entry.url)
    urls.delete(blob)
  }
}

// One cache per account and unlock session. Only a freshly authorized message can request an image.
export class ImageCache {
  constructor(load, limit = 32 * 1024 * 1024) {
    this.load = load
    this.limit = limit
    this.size = 0
    this.recent = new Map()
    this.pending = new Map()
    this.running = 0
    this.rooms = new Map()
  }

  sync(rooms) {
    const next = new Map(rooms.filter((r) => r.role !== 'invited').map((r) => [r.id, r]))
    const changed = (room) => {
      const before = this.rooms.get(room)
      const after = next.get(room)
      return (
        !after ||
        !before ||
        before.firstSeq !== after.firstSeq ||
        before.revision !== after.revision
      )
    }
    for (const [key, item] of this.recent) if (changed(item.room)) this.drop(key)
    for (const job of this.pending.values()) if (changed(job.m.room)) job.stale = true
    this.rooms = next
  }

  drop(key) {
    const { size, value } = this.recent.get(key)
    if (value instanceof Blob) release(value)
    this.size -= size
    this.recent.delete(key)
  }

  remember(key, room, value) {
    const size = typeof value === 'string' ? value.length * 2 : value.size
    if (size > this.limit) return
    if (value instanceof Blob) retain(value)
    this.recent.set(key, { room, size, value })
    this.size += size
    while (this.size > this.limit || this.recent.size > 256)
      this.drop(this.recent.keys().next().value)
  }

  subscribe(m, full, receive, urgent = false) {
    const key = JSON.stringify([
      m.id,
      aad(m),
      full,
      full && !!m.value.gif,
      full ? m.value.fileKey : m.value.thumbKey,
    ])
    const hit = this.recent.get(key)
    if (hit) {
      this.recent.delete(key)
      this.recent.set(key, hit)
      receive(hit.value)
      return
    }
    let job = this.pending.get(key)
    if (!job) {
      job = { key, m, full, listeners: new Set(), controller: new AbortController() }
      this.pending.set(key, job)
    }
    job.listeners.add(receive)
    // Leave network capacity for messages. An explicit zoom can bypass the background queue.
    if (urgent && !job.started) this.start(job)
    else this.pump()
    return () => {
      job.listeners.delete(receive)
      if (!job.listeners.size && this.pending.get(key) === job) {
        this.pending.delete(key)
        job.controller.abort()
      }
    }
  }

  pump() {
    // Thumbnails precede automatic GIF playback, even when scrolling quickly.
    for (const full of [false, true]) {
      for (const job of this.pending.values()) {
        if (this.running >= 3) return
        if (!job.started && job.full === full) this.start(job)
      }
    }
  }

  async start(job) {
    job.started = true
    this.running++
    const { key, m, full, controller, listeners } = job
    let value
    try {
      value = await this.load(m, full, controller.signal)
      if (!controller.signal.aborted && !job.stale) this.remember(key, m.room, value)
    } catch {
      value = 'error'
    } finally {
      this.running--
      if (this.pending.get(key) === job) this.pending.delete(key)
      this.pump()
    }
    for (const receive of listeners) receive(value)
  }
}
