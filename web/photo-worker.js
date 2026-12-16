import { openPhoto } from './photo.js'

self.onmessage = async ({ data: { data, key, context } }) => {
  try {
    self.postMessage(await openPhoto(data, key, context, true))
  } catch {
    self.postMessage(null)
  }
}
self.postMessage('ready')
