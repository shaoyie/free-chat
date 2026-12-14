import React, { useEffect, useMemo, useState } from 'react'
import { api, decode } from './client'
import { useChat } from './ui'

// Never copy the original text into a reply. Resolve only the reader's visible history.
export function useQuotes(list, room, firstSeq, replyTo, keyring, ready) {
  const [extra, cache] = useState(new Map())
  const messages = useMemo(() => {
    const all = new Map(extra)
    for (const entry of list) all.set(entry.seq, entry)
    return all
  }, [list, extra])
  useEffect(() => {
    if (!ready) return
    const refs = new Set([replyTo, ...list.map((m) => m.replyTo)])
    const seqs = [...refs].filter((seq) => seq >= firstSeq && !messages.has(seq)).slice(0, 50)
    if (!seqs.length) return
    const controller = new AbortController()
    async function resolve() {
      const found = new Map(seqs.map((seq) => [seq, null]))
      try {
        const result = await api('history', { room, seqs }, controller.signal)
        for (const m of result.list) found.set(m.seq, await decode(m, keyring.current))
      } finally {
        if (!controller.signal.aborted) cache((prev) => new Map([...prev, ...found]))
      }
    }
    resolve().catch(() => {}) // A failed lookup must not prevent reading the reply itself.
    return () => controller.abort()
  }, [messages, list, replyTo, firstSeq, room, ready, keyring])
  return (seq) => (seq < firstSeq ? null : messages.get(seq))
}

export function Quote({ original, locate }) {
  const { t } = useChat()
  if (!original || original.broken)
    return (
      <span className="quote">
        {original === undefined
          ? t('正在加载原消息…', 'Loading original…')
          : t('原消息不可用', 'Original message unavailable')}
      </span>
    )
  const { value, display, kind, seq } = original
  const label =
    kind === 'image'
      ? value.gif
        ? '[GIF] '
        : t('[图片] ', '[Photo] ')
      : kind === 'sticker'
        ? t('[贴纸] ', '[Sticker] ')
        : ''
  return (
    <button
      type="button"
      className="quote"
      title={t('查看原消息', 'View original')}
      onClick={() => locate(seq)}
    >
      <strong>{display}</strong>
      <span>
        {label}
        {value.text.replace(/\s+/g, ' ').slice(0, 160)}
      </span>
    </button>
  )
}
