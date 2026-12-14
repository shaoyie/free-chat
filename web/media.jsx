import React, { useEffect, useRef, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { loadImage, stickerUrl } from './client'
import { useChat } from './ui'

function usePlayback(enabled) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let onScreen = false
    const update = () => setVisible(onScreen && !document.hidden)
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1).isIntersecting
      update()
    })
    observer.observe(ref.current)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [enabled])
  return { ref, playing: enabled && visible }
}

export function StickerImage({ hash, animated, alt, pick }) {
  // Legacy imports have no flag, so request a still for them too.
  const dynamic = animated !== false && /^[a-f0-9]{64}$/.test(hash)
  const { ref, playing } = usePlayback(dynamic)
  const image = <img ref={ref} alt={alt} src={stickerUrl(hash, dynamic && !playing)} />
  if (!pick) return image
  return (
    <button type="button" title={alt} onClick={pick}>
      {image}
    </button>
  )
}

// Share decryption with quotes only while the decoded message is still in memory.
const thumbnails = new WeakMap()
function imageThumbnail(m) {
  if (!thumbnails.has(m)) {
    const thumb = loadImage(m, false).catch(() => {
      thumbnails.delete(m)
      return 'error'
    })
    thumbnails.set(m, thumb)
  }
  return thumbnails.get(m)
}

function useThumbnail(m, ref) {
  const [src, set] = useState('')
  useEffect(() => {
    if (m.kind !== 'image') return
    let live = true
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((x) => x.isIntersecting)) {
          observer.disconnect()
          imageThumbnail(m).then((url) => {
            if (live) set(url)
          })
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(ref.current)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [m, ref])
  return m.kind === 'sticker' ? stickerUrl(m.value.sticker, true) || 'error' : src
}

export function QuoteThumbnail({ m }) {
  const { t } = useChat()
  const ref = useRef(null)
  const src = useThumbnail(m, ref)
  const [failed, setFailed] = useState(false)
  const sticker = m.kind === 'sticker'
  const alt = sticker ? m.value.text || t('贴纸', 'Sticker') : m.value.gif ? 'GIF' : t('图片', 'Photo')
  return (
    <span className="quote-thumb" ref={ref}>
      {failed || src === 'error' ? (
        <ImageOff size={18} aria-label={t('缩略图不可用', 'Thumbnail unavailable')} />
      ) : src ? (
        <img
          className={sticker ? 'contain' : undefined}
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : null}
    </span>
  )
}

export function Photo({ m, zoom }) {
  const { run, t } = useChat()
  const { ref, playing } = usePlayback(!!m.value.gif)
  const src = useThumbnail(m, ref)
  const [animation, show] = useState(null)
  const request = useRef(null)
  function full() {
    if (!request.current) {
      request.current = loadImage(m, true).finally(() => {
        request.current = null
      })
    }
    return request.current
  }
  useEffect(() => {
    if (!playing) {
      show(null)
      return
    }
    let live = true
    full()
      .then((url) => {
        if (live) show(url)
      })
      .catch(() => {
        if (live) show(null) // Keep the preview available if the full GIF fails to load.
      })
    return () => {
      live = false
    }
  }, [playing])
  const current = (playing && animation) || src
  return (
    <button
      className="photo"
      ref={ref}
      onClick={() => run(async () => zoom(animation || (await full())))}
    >
      {current && current !== 'error' ? (
        <img src={current} alt={m.value.gif ? 'GIF' : t('图片', 'Photo')} />
      ) : current ? (
        t('无法加载', 'Unavailable')
      ) : (
        '…'
      )}
      {m.value.gif && !playing && <span className="gif-badge">GIF</span>}
    </button>
  )
}

export function AttachmentPreview({ image }) {
  const { ref, playing } = usePlayback(image.gif)
  const [url, set] = useState(null)
  useEffect(() => {
    if (!image.gif) return
    const src = URL.createObjectURL(new Blob([image.full], { type: 'image/gif' }))
    set(src)
    return () => URL.revokeObjectURL(src)
  }, [image])
  return <img ref={ref} src={(playing && url) || image.thumb} alt={image.gif ? 'GIF' : ''} />
}
