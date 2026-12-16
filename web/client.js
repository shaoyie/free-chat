import { aad, open, openBytes, seal, sealBytes, un64, b64, bytes } from '../shared.js'
import { openPhoto } from './photo.js'
import { unwrap } from './keys.js'
import cats from '../examples/cats/pack.json'
const local = import.meta.glob('../examples/cats/*.webp', { eager: true, import: 'default' })
export const builtin = {
  ...cats,
  id: 'builtin',
  stickers: cats.stickers.map((s) => ({ ...s, hash: s.id })),
}
export function stickerUrl(id, still = false) {
  return /^[a-f0-9]{64}$/.test(id)
    ? '/api/sticker/' + id + (still ? '?still=1' : '')
    : local['../examples/cats/' + id + '.webp']
}
export async function api(name, body = {}, signal) {
  const headers = { 'content-type': 'application/json', 'x-free-chat': '1' }
  if (name === 'attachment') headers.accept = 'application/octet-stream'
  const response = await fetch('/api/' + name, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  if (response.ok && name === 'attachment' && response.headers.get('content-type') === headers.accept)
    return response.arrayBuffer()
  const data = await response.json()
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('expired'))
    throw Error(data.error)
  }
  return data
}
export function upload(payload, progress, signal) {
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('POST', '/api/send')
    req.setRequestHeader('x-free-chat', '1')
    req.setRequestHeader('Content-Type', 'application/json')
    req.upload.onprogress = (e) => progress(Math.floor((e.loaded * 100) / e.total))
    req.responseType = 'json'
    req.onload = () => {
      if (req.status === 401) window.dispatchEvent(new Event('expired'))
      return req.status === 200 ? resolve(req.response) : reject(Error(req.response?.error || 'network'))
    }
    req.onerror = req.ontimeout = req.onabort = () => reject(Error('network'))
    req.timeout = 90000
    signal.addEventListener('abort', () => req.abort(), { once: true })
    req.send(JSON.stringify(payload))
  })
}
export async function keysFor(detail, user, priv) {
  const keys = {}
  for (const x of detail.envelopes) {
    try {
      keys[x.epoch] = await unwrap(x, user, priv)
    } catch {
      keys[x.epoch] = null
    }
  }
  return keys
}
export async function decode(m, keys) {
  if (m.recalled) return m
  // Use the remaining time from MySQL so device clock offsets do not change the window.
  const modifyUntil = m.modifyMs > 0 ? Date.now() + Number(m.modifyMs) : 0
  try {
    const value = typeof m.body === 'string' ? await open(keys[m.epoch], m.body, aad(m)) : m.body
    if (typeof value.text !== 'string' || (value.sticker && typeof value.sticker !== 'string'))
      throw Error()
    const seq = value.replyTo
    const replyTo = Number.isSafeInteger(seq) && seq > 0 && seq < m.seq ? seq : undefined
    return { ...m, value, replyTo, modifyUntil }
  } catch {
    return { ...m, broken: true, modifyUntil }
  }
}
export async function modifyMessage(m, action, text, isPublic, key) {
  const { room, seq, revision } = m
  const payload = { room, seq, revision, action }
  if (action === 'edit') {
    if (isPublic) payload.text = text
    else {
      if (!key) throw Error('badKey')
      // Keep the original epoch and attachment keys, with a fresh IV for the new body.
      payload.body = await seal(key, { ...m.value, text }, aad(m))
    }
  }
  return api('modify', payload)
}
export async function preview(file) {
  if (!file || file.size > 10 * 1024 * 1024) throw Error('imageError')
  const head = Array.from(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
  if (!/^(ffd8ff|89504e470d0a1a0a|47494638|52494646.{8}57454250)/.test(head)) throw Error('imageError')
  const image = await createImageBitmap(file)
  try {
    if (image.width * image.height > 32000000) throw Error('imageError')
    function scale(max) {
      const ratio = Math.min(1, max / Math.max(image.width, image.height)),
        canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * ratio))
      canvas.height = Math.max(1, Math.round(image.height * ratio))
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/webp', 0.86)
    }
    // Keep all GIF frames. Encrypt the binary directly so a 10 MiB GIF fits the upload limit.
    if (/^47494638(37|39)61/.test(head)) {
      return { gif: true, full: await file.arrayBuffer(), thumb: scale(420) }
    }
    const data = { full: scale(2560), thumb: scale(420) }
    if (data.full.length > 11000000) throw Error('imageError')
    return data
  } finally {
    image.close()
  }
}
export async function message(user, r, key, text, image, sticker, replyTo) {
  const m = {
    mid: crypto.randomUUID(),
    room: r.id,
    epoch: r.epoch,
    sender: user.id,
    kind: image ? 'image' : sticker ? 'sticker' : 'text',
  }
  const value = { text }
  if (replyTo) value.replyTo = replyTo
  if (sticker) {
    value.sticker = sticker.hash
    value.animated = sticker.animated
    value.text = sticker.name['zh-CN'] + ' ' + sticker.name.en
  }
  if (image) {
    const k = bytes(32),
      t = bytes(32)
    value.fileKey = b64(k)
    value.thumbKey = b64(t)
    if (image.gif) value.gif = true
    m.media = {
      full: image.gif
        ? await sealBytes(k, image.full, aad(m) + '/gif')
        : await seal(k, image.full, aad(m) + '/full'),
      thumb: await seal(t, image.thumb, aad(m) + '/thumb'),
    }
  }
  m.body = r.kind === 'public' ? value : await seal(key, value, aad(m))
  return m
}
// Start the worker alongside the download. Keep large JSON and base64 conversions off the UI thread.
async function fullPhoto(m, signal) {
  let worker
  const { fileKey: key } = m.value
  const context = aad(m)
  let abort
  try {
    const ready = new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      try {
        worker = new Worker(new URL('./photo-worker.js', import.meta.url), { type: 'module' })
        worker.onmessage = () => resolve(true)
        worker.onerror = () => resolve(false)
      } catch {
        resolve(false)
      }
    })
    const [response, available] = await Promise.all([
      api('attachment', { id: m.id, full: true }, signal),
      ready,
    ])
    signal.removeEventListener('abort', abort)
    signal.throwIfAborted()
    const data = response.data ?? response
    if (!available) return openPhoto(data, key, context, true)
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = (event) => event.data ? resolve(event.data) : reject(Error('imageError'))
      worker.onerror = () => reject(Error('imageError'))
      worker.postMessage({ data, key, context }, data instanceof ArrayBuffer ? [data] : [])
    })
  } finally {
    signal.removeEventListener('abort', abort)
    worker?.terminate()
  }
}
export async function loadImage(m, full, signal) {
  if (full && !m.value.gif) return fullPhoto(m, signal)
  const response = await api('attachment', { id: m.id, full }, signal)
  const data = response.data ?? response
  signal.throwIfAborted()
  if (!full) return openPhoto(data, m.value.thumbKey, aad(m), false)
  const raw = await openBytes(un64(m.value.fileKey), data, aad(m) + '/gif')
  if (!/^GIF8[79]a$/.test(new TextDecoder().decode(raw.slice(0, 6)))) throw Error('imageError')
  return new Blob([raw], { type: 'image/gif' })
}
export const errors = {
  credentials: ['用户名或登录密码有误', 'Check your username and password'],
  closed: ['已关闭注册', 'Registration closed'],
  expired: ['登录已过期', 'Session expired'],
  badKey: ['密保密码或恢复密钥有误', 'Incorrect passphrase or recovery key'],
  missing: ['未找到其他用户', 'No other user found'],
  taken: ['用户名已经存在', 'Username taken'],
  changed: ['房间已更新，请刷新后重试', 'Room changed. Refresh and retry.'],
  outdated: ['消息已更新，请重新打开后再试', 'Message changed. Reopen it and try again.'],
  windowClosed: ['消息已发送满 5 分钟，无法编辑或撤回', 'The 5-minute window to edit or recall this message has closed.'],
  invalid: ['请检查填写内容', 'Check your input'],
  tooLong: [
    '插入后会超过 8000 字符的消息上限',
    'Adding this emoji would exceed the 8,000 character limit',
  ],
  denied: ['无权执行该操作', 'Access denied'],
  limit: ['请求过于频繁，请稍后再试', 'Too many requests. Try again later.'],
  imageError: [
    '请选择 10 MiB 以内的 JPEG、PNG、GIF 或 WebP 图片',
    'Choose JPEG, PNG, GIF or WebP up to 10 MiB',
  ],
  origin: ['访问地址与 ORIGIN 配置不符', 'Address must match ORIGIN'],
  server: ['服务器错误，请重试', 'Server error. Try again.'],
  different: ['请设置不同的密保密码', 'Choose a separate passphrase'],
  unlock: ['请先解锁私密消息', 'Unlock private chats first'],
  damaged: ['消息验证失败', 'Message verification failed'],
  network: ['网络错误，请重试', 'Connection error. Try again.'],
}
