import { open, un64 } from '../shared.js'

// Static photos (including existing history) contain a JSON-encoded data URL.
export async function openPhoto(data, key, context, full) {
  const result = await open(un64(key), data, context + (full ? '/full' : '/thumb'))
  if (typeof result !== 'string') throw Error('imageError')
  const prefix = /^data:(image\/(?:webp|png|jpeg));base64,/.exec(result)
  if (!prefix) throw Error('imageError')
  if (!full) return result
  return new Blob([un64(result.slice(prefix[0].length))], { type: prefix[1] })
}
