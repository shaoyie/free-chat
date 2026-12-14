import React, { useState, useEffect, useRef, useLayoutEffect } from 'react'
import {
  ArrowLeft,
  Search,
  Ellipsis,
  SendHorizontal,
  ImagePlus,
  Sticker,
  X,
  ChevronDown,
  LockKeyhole,
  Check,
  CheckCheck,
  Camera,
} from 'lucide-react'
import { useChat, Avatar, Icon, kindName } from './ui'
import { api, keysFor, builtin, stickerUrl, upload, message, preview, loadImage, decode } from './client'
function Photo({ m, zoom }) {
  const [src, set] = useState(''),
    { run, t } = useChat(),
    button = useRef()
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
    observer.observe(button.current)
    return () => observer.disconnect()
  }, [m.id])
  return (
    <button
      className="photo"
      ref={button}
      onClick={() => run(async () => zoom(await loadImage(m, true)))}
    >
      {src && src !== 'error' ? (
        <img src={src} alt={t('图片', 'Photo')} />
      ) : src ? (
        t('无法加载', 'Unavailable')
      ) : (
        '…'
      )}
    </button>
  )
}
function Stickers({ pick }) {
  const { lang, t, user, run } = useChat(),
    [packs, list] = useState([builtin]),
    [name, select] = useState('builtin'),
    [q, query] = useState('')
  const loc = lang === 'zh' ? 'zh-CN' : 'en'
  const storage = 'recent-' + user.id
  const recent = JSON.parse(localStorage.getItem(storage) || '[]')
  useEffect(() => {
    run(async () => list([builtin, ...(await api('packs')).packs]))
  }, [])
  const all = packs.flatMap((p) => p.stickers)
  const items = q
    ? all.filter((s) => Object.values(s.name).join(' ').toLowerCase().includes(q.toLowerCase()))
    : name === 'recent'
      ? recent.map((hash) => all.find((s) => s.hash === hash)).filter(Boolean)
      : packs.find((p) => p.id === name)?.stickers
  return (
    <div className="picker">
      <input
        placeholder={t('搜索贴纸', 'Find stickers')}
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      <div className="row scroll">
        {[{ id: 'recent', name: { [loc]: t('最近', 'Recent') } }, ...packs].map((p) => (
          <button
            className={name === p.id ? 'active' : ''}
            key={p.id}
            onClick={() => {
              select(p.id)
              query('')
            }}
          >
            {p.name[loc]}
          </button>
        ))}
      </div>
      <div className="grid">
        {items?.map((s, i) => (
          <button
            key={i}
            title={s.name[loc]}
            onClick={() => {
              localStorage.setItem(
                storage,
                JSON.stringify([s.hash, ...recent.filter((h) => h !== s.hash)].slice(0, 24)),
              )
              pick(s)
            }}
          >
            <img alt={s.name[loc]} src={stickerUrl(s.hash)} />
          </button>
        ))}
      </div>
    </div>
  )
}
export default function Chat({ current: r, show, go, drafts, jump, version, sync }) {
  const { t, user, priv, lang, run, fail } = useChat()
  const [list, render] = useState([]),
    [d, details] = useState(),
    [draft, write] = useState(drafts.current[r.id] || ''),
    [img, attach] = useState(),
    [picker, toggle] = useState(false),
    [big, zoom] = useState(),
    [pending, retry] = useState(),
    [progress, set] = useState(null),
    [ready, loaded] = useState(false),
    [bottom, atEnd] = useState(true)
  const area = useRef(),
    files = useRef(),
    camera = useRef(),
    input = useRef(),
    abort = useRef(),
    sticky = useRef(true),
    offset = useRef(),
    lock = useRef(false)
  const room = r.id,
    keyring = useRef({}),
    first = list[0]?.seq,
    last = list.at(-1)?.seq
  const [focus, highlight] = useState(jump?.seq)
  useEffect(() => {
    let live = true
    run(async () => {
      const data = await api('detail', { room })
      const ring =
        r.kind === 'public'
          ? {}
          : d?.room.epoch === data.room.epoch
            ? keyring.current
            : await keysFor(data, user, priv)
      if (live) {
        keyring.current = ring
        details(data)
      }
    })
    return () => {
      live = false
    }
  }, [room, r.epoch, r.seq, version])
  const epoch = d?.room.epoch
  function append(batch) {
    render((prev) =>
      [...new Map([...prev, ...batch].map((m) => [m.seq, m])).values()].sort((a, b) => a.seq - b.seq),
    )
  }
  useEffect(() => {
    if (!epoch || epoch !== r.epoch || (ready && (last ?? r.firstSeq - 1) >= r.seq)) return
    let live = true
    run(async () => {
      const args = last
        ? { after: last }
        : focus
          ? { before: focus + 20 }
          : r.seq - r.readSeq > 50
            ? { after: r.readSeq }
            : {}
      const data = await api('history', { room, ...args })
      if (!live || data.epoch !== r.epoch) return
      const adjusted = data.list.filter((m) => m.seq >= r.firstSeq)
      const batch = await Promise.all(adjusted.map((m) => decode(m, keyring.current)))
      if (live) {
        append(batch)
        loaded(true)
      }
    })
    return () => {
      live = false
    }
  }, [last, ready, r.seq, epoch, r.epoch, version])
  async function older() {
    if (lock.current || !first || first <= r.firstSeq) return
    lock.current = true
    try {
      const res = await api('history', { room, before: first })
      const batch = await Promise.all(res.list.map((m) => decode(m, keyring.current)))
      offset.current = area.current.scrollHeight - area.current.scrollTop
      append(batch)
    } finally {
      lock.current = false
    }
  }
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    if (offset.current) {
      el.scrollTop = el.scrollHeight - offset.current
      offset.current = 0
    } else if (focus && el.querySelector('.focused')) {
      el.querySelector('.focused').scrollIntoView({ block: 'center' })
      sticky.current = false
      highlight(null)
    } else if (sticky.current) el.scrollTop = el.scrollHeight
  }, [first, last])
  useEffect(() => {
    if (
      !last ||
      !bottom ||
      last <= r.readSeq ||
      document.hidden ||
      list.some((m) => m.broken && m.seq > r.readSeq)
    )
      return
    run(() => api('read', { room, seq: last }))
  }, [bottom, last, r.readSeq, version])
  function scroll() {
    const el = area.current
    sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 42
    atEnd(sticky.current)
  }
  function edit(v) {
    write(v)
    drafts.current[room] = v
  }
  const busy = progress !== null
  async function send(sticker, again = false) {
    if (busy || (!again && !draft.trim() && !img && !sticker)) return
    toggle(false)
    set(0)
    let payload = again ? pending : null
    try {
      if (!payload) {
        if (r.kind !== 'public' && !keyring.current[r.epoch]) throw Error('badKey')
        payload = await message(
          user,
          r,
          keyring.current[r.epoch],
          draft.trim(),
          sticker ? null : img,
          sticker,
        )
      }
      abort.current = new AbortController()
      await upload(payload, set, abort.current.signal)
      retry(null)
      if (payload.kind !== 'sticker') {
        edit('')
        attach(null)
      }
      sticky.current = true
      atEnd(true)
      await sync()
      input.current?.focus()
    } catch (e) {
      if (payload && e.message !== 'changed') retry(payload)
      else retry(null)
      fail(e)
      sync()
    } finally {
      set(null)
    }
  }
  const file = (f) =>
    f &&
    !busy &&
    !pending &&
    run(async () => {
      try {
        attach(await preview(f))
        toggle(false)
      } catch {
        throw Error('imageError')
      }
    })
  const choose = (e) => {
    file(e.target.files[0])
    e.target.value = ''
  }
  const dt = (v) =>
    new Date(v).toLocaleDateString(lang, { month: 'short', day: 'numeric', year: 'numeric' })
  const other = d?.members.find((p) => p.id !== user.id)
  return (
    <main
      className="chat"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        file(e.dataTransfer.files[0])
      }}
    >
      <header>
        <Icon className="mobile" label={t('返回', 'Back')} onClick={() => go(null)}>
          <ArrowLeft />
        </Icon>
        <Avatar name={r.name} kind={r.kind} />
        <div className="grow">
          <h2>{r.name}</h2>
          <small>
            {r.kind !== 'public' && <LockKeyhole size={12} />} {kindName(t, r.kind)}{' '}
            {r.kind === 'direct'
              ? '· @' + (other?.username || '')
              : '· ' +
                (d?.members.filter((m) => m.role !== 'invited').length || 1) +
                t(' 位成员', ' members')}
          </small>
        </div>
        <Icon label={t('搜索当前会话', 'Search this chat')} onClick={() => show('search')}>
          <Search />
        </Icon>
        <Icon label={t('会话详情', 'Chat details')} onClick={() => show('manage')}>
          <Ellipsis />
        </Icon>
      </header>
      <div className="messages" ref={area} onScroll={scroll} onClick={() => toggle(false)}>
        {first > r.firstSeq && (
          <button className="older" onClick={() => run(older)}>
            {t('加载更早消息', 'Earlier messages')}
          </button>
        )}
        {!list.length && ready && (
          <div className="start">
            <Avatar name={r.name} kind={r.kind} />
            <h2>{r.name}</h2>
            <p>{r.about || t('还没有消息，打个招呼吧！', 'No messages yet. Say hello!')}</p>
          </div>
        )}
        {list.map((m, i) => {
          const mine = m.sender === user.id
          return (
            <React.Fragment key={m.id}>
              {(!i || dt(m.sent) !== dt(list[i - 1].sent)) && <div className="date">{dt(m.sent)}</div>}
              <div className={'line ' + (mine ? 'mine ' : '') + (jump?.seq === m.seq ? 'focused' : '')}>
                {!mine && <Avatar name={m.display} />}
                <div>
                  {!mine && r.kind !== 'direct' && <small>{m.display}</small>}
                  <div className={'bubble ' + (m.kind === 'sticker' ? 'sticker' : '')}>
                    {m.broken ? (
                      t('消息无法解密', 'Cannot decrypt')
                    ) : m.kind === 'sticker' ? (
                      <img alt={m.value.text} src={stickerUrl(m.value.sticker)} />
                    ) : (
                      <>
                        {m.kind === 'image' && <Photo m={m} zoom={zoom} />}
                        {m.value.text}
                      </>
                    )}
                  </div>
                  <time>
                    {new Date(m.sent).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}{' '}
                    {mine &&
                      (r.kind === 'direct' && other?.readSeq >= m.seq ? (
                        <CheckCheck size={15} />
                      ) : (
                        <Check size={14} />
                      ))}
                  </time>
                </div>
              </div>
            </React.Fragment>
          )
        })}
      </div>
      <div className="composer">
        {!bottom && (
          <Icon
            className="down"
            label={t('最新消息', 'Latest')}
            onClick={() => {
              area.current.scrollTop = area.current.scrollHeight
              scroll()
            }}
          >
            <ChevronDown />
          </Icon>
        )}
        {picker && <Stickers pick={(s) => send(s)} />}
        {img && (
          <div className="row attachment">
            <img src={img.thumb} alt="" />
            <Icon label={t('移除', 'Remove')} disabled={busy || !!pending} onClick={() => attach(null)}>
              <X />
            </Icon>
          </div>
        )}
        {busy ? (
          <div className="row">
            <progress value={progress} max="100" />
            <button onClick={() => abort.current?.abort()}>{t('取消', 'Cancel')}</button>
          </div>
        ) : (
          pending && (
            <div className="row">
              <button onClick={() => send(null, true)}>{t('重试发送', 'Retry send')}</button>
              <button onClick={() => retry(null)}>{t('放弃重试', 'Discard retry')}</button>
            </div>
          )
        )}
        <div className="compose">
          <input
            hidden
            ref={files}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={choose}
          />
          <input
            hidden
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={choose}
          />
          <Icon
            disabled={busy || !!pending}
            label={t('发送图片', 'Add photo')}
            onClick={() => files.current.click()}
          >
            <ImagePlus />
          </Icon>
          <Icon
            disabled={busy || !!pending}
            className="mobile"
            label={t('拍照', 'Camera')}
            onClick={() => camera.current.click()}
          >
            <Camera />
          </Icon>
          <Icon
            disabled={busy || !!pending}
            label={t('贴纸', 'Stickers')}
            onClick={() => toggle(!picker)}
          >
            <Sticker />
          </Icon>
          <textarea
            ref={input}
            rows={1}
            value={draft}
            disabled={busy || !!pending}
            maxLength={8000}
            placeholder={t('输入消息…', 'Message…')}
            onChange={(e) => edit(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault()
                file(e.clipboardData.files[0])
              }
            }}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                matchMedia('(min-width:761px)').matches
              ) {
                e.preventDefault()
                send()
              }
            }}
          />
          <Icon
            className="primary send"
            label={t('发送', 'Send')}
            disabled={!ready || busy || !!pending || (!draft.trim() && !img)}
            onClick={() => send()}
          >
            <SendHorizontal />
          </Icon>
        </div>
      </div>
      {big && (
        <div className="shade lightbox" onClick={() => zoom(null)}>
          <img src={big} alt={t('大图', 'Full size')} />
          <X />
        </div>
      )}
    </main>
  )
}
