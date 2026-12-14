import React, { useEffect, useRef, useState } from 'react'
import { loadImage, stickerUrl } from './client'
import { useChat } from './ui'

// Only watch visibility while the user is interacting with this particular item.
function usePlayback(enabled) {
  const ref = useRef(null)
  const [intent, setIntent] = useState(false)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!intent) return
    let onScreen = false
    const update = () => setVisible(onScreen && !document.hidden && document.hasFocus())
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      update()
    })
    observer.observe(ref.current)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [intent])
  const stop = () => {
    setIntent(false)
    setVisible(false)
  }
  const events = enabled
    ? {
        onPointerEnter: (e) => {
          if (e.pointerType !== 'touch') setIntent(true)
        },
        onPointerLeave: (e) => {
          if (e.pointerType !== 'touch') stop()
        },
        onPointerDown: (e) => {
          if (e.pointerType === 'touch') {
            e.currentTarget.focus({ preventScroll: true })
            setIntent(true)
          }
        },
        onFocus: () => setIntent(true),
        onBlur: stop,
      }
    : {}
  return { ref, playing: enabled && intent && visible, events }
}

export function StickerImage({ hash, animated, alt, pick }) {
  // Legacy imports have no flag, so request a still for them too.
  const dynamic = animated !== false && /^[a-f0-9]{64}$/.test(hash)
  const { ref, playing, events } = usePlayback(dynamic)
  const image = <img alt={alt} src={stickerUrl(hash, dynamic && !playing)} />
  if (!dynamic && !pick) return image
  return (
    <button
      type="button"
      ref={ref}
      {...events}
      title={alt}
      onClick={
        pick ||
        ((e) => {
          e.currentTarget.focus()
        })
      }
    >
      {image}
    </button>
  )
}

export function Photo({ m, zoom }) {
  const { run, t } = useChat()
  const { ref, playing, events } = usePlayback(!!m.value.gif)
  const [src, set] = useState('')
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
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((x) => x.isIntersecting)) {
          observer.disconnect()
          loadImage(m, false)
            .then(set)
            .catch(() => set('error'))
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [m.id])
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
        if (live) set('error')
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
      {...events}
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
  const { ref, playing, events } = usePlayback(image.gif)
  const [url, set] = useState(null)
  useEffect(() => {
    if (!image.gif) return
    const src = URL.createObjectURL(new Blob([image.full], { type: 'image/gif' }))
    set(src)
    return () => URL.revokeObjectURL(src)
  }, [image])
  return (
    <img
      ref={ref}
      {...events}
      tabIndex={image.gif ? 0 : undefined}
      src={(playing && url) || image.thumb}
      alt={image.gif ? 'GIF' : ''}
    />
  )
}
