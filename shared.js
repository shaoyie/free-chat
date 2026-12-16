// Wire format: base64(12-byte IV || ciphertext || 16-byte GCM tag).
export const bytes = (n) => crypto.getRandomValues(new Uint8Array(n))
export const encode = (text) => new TextEncoder().encode(text)
export function b64(data) {
  const a = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (a.toBase64) return a.toBase64()
  let s = ''
  for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768))
  return btoa(s)
}
export const un64 = (s) => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : decode64(s))
export const digest = async (data) => b64(await crypto.subtle.digest('SHA-256', data))
export const aad = (m) => JSON.stringify(['fc1', m.room, m.sender, m.mid, m.epoch, m.kind])
export function seal(key, value, context) {
  return sealBytes(key, encode(JSON.stringify(value)), context)
}
export async function sealBytes(key, value, context) {
  const iv = bytes(12)
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt'])
  const raw = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encode(context) },
    k,
    value,
  )
  const out = new Uint8Array(12 + raw.byteLength)
  out.set(iv)
  out.set(new Uint8Array(raw), 12)
  return b64(out)
}
export async function open(key, box, context) {
  const data = await openBytes(key, box, context)
  return JSON.parse(new TextDecoder().decode(data))
}
export async function openBytes(key, box, context) {
  const raw = typeof box === 'string' ? un64(box) : new Uint8Array(box)
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt'])
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: encode(context) },
    k,
    raw.subarray(12),
  )
}
function decode64(s) {
  const raw = atob(s),
    a = new Uint8Array(raw.length)
  for (let i = 0; i < a.length; i++) a[i] = raw.charCodeAt(i)
  return a
}
