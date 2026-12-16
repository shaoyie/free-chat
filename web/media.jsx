import React, { useEffect, useRef, useState } from 'react'
import { ImageOff, X } from 'lucide-react'
import { stickerUrl } from './client'
import { retain, release } from './image-cache'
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

function useThumbnail(m, ref, preview) {
  const { images } = useChat()
  const [src, set] = useState('')
  useEffect(() => {
    if (m.kind !== 'image' || preview) return
    let live = true
    let unsubscribe
    const observer = new IntersectionObserver(
      (items) => {
        if (!live) return
        unsubscribe?.()
        if (!items.at(-1).isIntersecting) return
        unsubscribe = images.subscribe(m, false, (value) => {
          observer.disconnect()
          set(value)
        })
      },
      { rootMargin: '200px' },
    )
    observer.observe(ref.current)
    return () => {
      live = false
      unsubscribe?.()
      observer.disconnect()
    }
  }, [m, ref, images, preview])
  return m.kind === 'sticker' ? stickerUrl(m.value.sticker, true) || 'error' : preview || src
}

function useFull(m, enabled, urgent = false) {
  const { images } = useChat()
  const [src, set] = useState('')
  useEffect(() => {
    set('')
    if (!enabled) return
    let blob
    const unsubscribe = images.subscribe(
      m,
      true,
      (value) => {
        if (value === 'error') return set('error')
        blob = value
        set(retain(blob))
      },
      urgent,
    )
    return () => {
      unsubscribe?.()
      if (blob) release(blob)
    }
  }, [m, enabled, urgent, images])
  return enabled && src
}

export function QuoteThumbnail({ m }) {
  const { t } = useChat()
  const ref = useRef(null)
  const src = useThumbnail(m, ref)
  const [failed, setFailed] = useState(false)
  const sticker = m.kind === 'sticker'
  const alt = sticker
    ? m.value.text || t('贴纸', 'Sticker')
    : m.value.gif
      ? 'GIF'
      : t('图片', 'Photo')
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
  const { t } = useChat()
  const { ref, playing } = usePlayback(!!m.value.gif)
  const src = useThumbnail(m, ref)
  const animation = useFull(m, playing)
  const current = animation && animation !== 'error' ? animation : src
  return (
    <button className="photo" ref={ref} onClick={() => zoom({ m, preview: src })}>
      {current && current !== 'error' ? (
        <img decoding="async" src={current} alt={m.value.gif ? 'GIF' : t('图片', 'Photo')} />
      ) : current ? (
        t('无法加载', 'Unavailable')
      ) : (
        '…'
      )}
      {m.value.gif && !playing && <span className="gif-badge">GIF</span>}
    </button>
  )
}

export function Lightbox({ image: { m, preview }, close }) {
  const { t } = useChat()
  const ref = useRef(null)
  const thumb = useThumbnail(m, ref, preview)
  const src = useFull(m, true, true)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const error = failed || src === 'error'
  return (
    <div className="shade lightbox" ref={ref} onClick={close}>
      {!loaded && thumb && thumb !== 'error' && (
        <img className="preview" src={thumb} alt={t('预览', 'Preview')} />
      )}
      {src && !error && (
        <img
          src={src}
          decoding="async"
          hidden={!loaded}
          alt={t('大图', 'Full size')}
          onLoad={(event) => {
            event.currentTarget.decode().then(
              () => setLoaded(true),
              () => setFailed(true),
            )
          }}
          onError={() => setFailed(true)}
        />
      )}
      {!loaded && (
        <span role="status">
          {error
            ? t('无法加载大图', 'Full image unavailable')
            : t('正在加载大图…', 'Loading full image…')}
        </span>
      )}
      <X />
    </div>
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
