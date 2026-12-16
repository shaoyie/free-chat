import React, { useState, useEffect, useEffectEvent, useRef, useMemo, useLayoutEffect } from 'react'
import {
  ArrowLeft,
  Search,
  Ellipsis,
  SendHorizontal,
  ImagePlus,
  Sticker,
  Smile,
  X,
  ChevronDown,
  LockKeyhole,
  Check,
  CheckCheck,
  Camera,
  Reply,
  Pencil,
  Clock3,
} from 'lucide-react'
import { useChat, Avatar, Icon, kindName } from './ui'
import {
  api,
  keysFor,
  builtin,
  upload,
  message,
  preview,
  decode,
  modifyMessage,
  stickerUrl,
} from './client'
import { Photo, Lightbox, StickerImage, AttachmentPreview } from './media'
import EmojiPicker from './emoji'
import { Quote, useQuotes } from './quote'
import MessageEditor from './message-editor'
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
      <div className="row scroll sticker-tabs">
        {[{ id: 'recent', name: { [loc]: t('最近', 'Recent') } }, ...packs].map((p) => (
          <button
            aria-label={p.name[loc]}
            title={p.name[loc]}
            aria-pressed={!q && name === p.id}
            className={!q && name === p.id ? 'active' : ''}
            key={p.id}
            onClick={() => {
              select(p.id)
              query('')
            }}
          >
            {p.stickers?.length ? (
              <img src={stickerUrl(p.stickers[0].hash, true)} alt="" />
            ) : (
              <Clock3 size={19} />
            )}
          </button>
        ))}
      </div>
      <div className="grid">
        {items?.map((s, i) => (
          <StickerImage
            key={s.hash + i}
            hash={s.hash}
            animated={s.animated}
            alt={s.name[loc]}
            pick={() => {
              localStorage.setItem(
                storage,
                JSON.stringify([s.hash, ...recent.filter((h) => h !== s.hash)].slice(0, 24)),
              )
              pick(s)
            }}
          />
        ))}
      </div>
    </div>
  )
}
export default function Chat({ current: r, show, go, drafts, jump, version, sync }) {
  const { t, user, priv, lang, run, fail } = useChat()
  const saved = drafts.current[r.id]
  const [list, render] = useState([]),
    [d, details] = useState(),
    [draft, write] = useState(saved?.text || ''),
    [replyTo, reply] = useState(saved?.replyTo >= r.firstSeq ? saved.replyTo : undefined),
    [selected, select] = useState(null),
    [editing, manage] = useState(null),
    [img, attach] = useState(),
    [picker, toggle] = useState(false),
    [big, zoom] = useState(),
    [pending, retry] = useState(),
    [progress, set] = useState(null),
    [ready, loaded] = useState(false),
    [bottom, atEnd] = useState(true)
  const area = useRef(),
    composer = useRef(),
    shiftEnter = useRef(false),
    files = useRef(),
    camera = useRef(),
    input = useRef(),
    abort = useRef(),
    sticky = useRef(true),
    offset = useRef(),
    pageRequest = useRef(null)
  const room = r.id,
    keyring = useRef({}),
    first = list[0]?.seq,
    last = list.at(-1)?.seq
  const original = useQuotes(list, room, r.firstSeq, replyTo, keyring, ready, r.revision)
  const seenRevision = useRef(r.revision)
  const [focus, highlight] = useState(jump)
  const [browsing, browse] = useState(!!jump)
  const latest = useRef(false)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    // One timeout per conversation, scheduled for the next expiring action.
    let next = editing?.modifyUntil > now ? editing.modifyUntil : Infinity
    for (const m of list)
      if (m.sender === user.id && m.modifyUntil > now) next = Math.min(next, m.modifyUntil)
    if (!Number.isFinite(next)) return
    const refresh = () => tick(Date.now())
    const timer = setTimeout(refresh, Math.max(0, next - Date.now()))
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [list, editing, now, user.id])
  // Reads in the previous room can trigger a sync during navigation. Finish the first
  // page before catching up, unless membership or the key epoch changes.
  const [opening, setOpening] = useState({ version, seq: r.seq })
  const refresh = opening?.version ?? version
  const sequence = opening?.seq ?? r.seq
  function loadFailed(error) {
    setOpening(null)
    fail(error)
  }
  // Start both requests in the same render cycle. Only private message decryption needs the keys.
  const roomInfo = useRef()
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const data = await api('detail', { room }, controller.signal)
      const ring =
        r.kind === 'public'
          ? {}
          : d?.room.epoch === data.room.epoch
            ? keyring.current
            : await keysFor(data, user, priv)
      if (controller.signal.aborted) return
      keyring.current = ring
      details(data)
      return data.room.epoch
    }
    roomInfo.current = load().catch((error) => {
      if (!controller.signal.aborted) loadFailed(error)
    })
    return () => controller.abort()
  }, [room, r.epoch, sequence, refresh])
  const epoch = d?.room.epoch
  function append(batch) {
    render((prev) =>
      [...new Map([...prev, ...batch].map((m) => [m.seq, m])).values()].sort(
        (a, b) => a.seq - b.seq,
      ),
    )
  }
  useEffect(() => {
    if (ready && (browsing || (last ?? r.firstSeq - 1) >= r.seq)) return
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const args = last
        ? { after: last }
        : focus
          ? { before: focus.seq + 20 }
          : !latest.current && r.seq - r.readSeq > 50
            ? { after: r.readSeq }
            : {}
      const [data, keyEpoch] = await Promise.all([
        api('history', { room, ...args }, signal),
        r.kind === 'public' || epoch === r.epoch ? r.epoch : roomInfo.current,
      ])
      if (signal.aborted || keyEpoch == null) return
      if (data.epoch !== r.epoch || data.first !== r.firstSeq || keyEpoch !== data.epoch) {
        setOpening(null)
        return sync()
      }
      const adjusted = data.list.filter((m) => m.seq >= r.firstSeq)
      const batch = await Promise.all(adjusted.map((m) => decode(m, keyring.current)))
      if (!signal.aborted) {
        append(batch)
        loaded(true)
        setOpening(null)
      }
    }
    load().catch((error) => {
      if (!signal.aborted) loadFailed(error)
    })
    return () => controller.abort()
  }, [last, ready, sequence, r.epoch, refresh, browsing, focus, r.revision])
  // Edits keep the same sequence number. Catch up even if a socket notification was missed.
  useEffect(() => {
    if (!ready || epoch !== r.epoch || seenRevision.current >= r.revision) return
    let live = true
    run(async () => {
      while (seenRevision.current < r.revision) {
        const data = await api('history', { room, sinceRevision: seenRevision.current })
        if (data.epoch !== epoch || !live) return
        const batch = await Promise.all(data.list.map((m) => decode(m, keyring.current)))
        if (!live) return
        const updates = new Map(batch.map((m) => [m.seq, m]))
        render((prev) => prev.map((m) => updates.get(m.seq) ?? m))
        if (batch.some((m) => m.recalled && m.kind === 'image')) zoom(null)
        seenRevision.current = batch.length < 50 ? r.revision : batch.at(-1).revision
      }
    })
    return () => {
      live = false
    }
  }, [ready, epoch, r.epoch, r.revision, version])
  useLayoutEffect(() => {
    return () => pageRequest.current?.abort()
  }, [r.revision])
  useEffect(() => {
    if (browsing && ready && last >= r.seq) browse(false)
  }, [browsing, ready, last, r.seq])
  async function loadPage(earlier) {
    if (pageRequest.current || !ready) return
    const request = new AbortController()
    pageRequest.current = request
    try {
      const cursor = earlier ? { before: first } : { after: last }
      const res = await api('history', { room, ...cursor }, request.signal)
      if (!area.current || res.epoch !== r.epoch) return
      const batch = await Promise.all(res.list.map((m) => decode(m, keyring.current)))
      if (!area.current || request.signal.aborted) return
      if (earlier) offset.current = area.current.scrollHeight - area.current.scrollTop
      else sticky.current = false
      append(batch)
    } catch (e) {
      if (!request.signal.aborted) throw e
    } finally {
      pageRequest.current = null
    }
  }
  function locate(seq) {
    pageRequest.current?.abort()
    highlight({ seq })
    if (seq < first || seq > last) {
      browse(true)
      loaded(false)
      render([])
    }
  }
  function showLatest() {
    pageRequest.current?.abort()
    highlight(null)
    sticky.current = true
    atEnd(true)
    if (browsing && last < r.seq) {
      latest.current = true
      browse(false)
      loaded(false)
      render([])
    } else area.current.scrollTop = area.current.scrollHeight
  }
  useLayoutEffect(() => {
    if (!focus || !ready) return
    area.current.querySelector('.focused')?.scrollIntoView({ block: 'center' })
    scroll()
  }, [focus, ready])
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    if (offset.current) {
      el.scrollTop = el.scrollHeight - offset.current
      offset.current = 0
    } else if (sticky.current) el.scrollTop = el.scrollHeight
    scroll()
  }, [first, last, replyTo, list])
  useEffect(() => {
    if (
      !last ||
      !sticky.current ||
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
  function edit(v, target = replyTo) {
    write(v)
    reply(target)
    drafts.current[room] = { text: v, replyTo: target }
  }
  function chooseReply(seq) {
    edit(draft, seq)
    closePicker()
  }
  function selectMessage(event) {
    const target = event.target
    const seq = target.closest('[data-message]')?.dataset.message
    if (!seq || target.closest('button') || window.getSelection()?.type === 'Range') {
      select(null)
      return
    }
    select((current) => (current === seq ? null : seq))
  }
  function closePicker() {
    toggle(false)
    input.current.focus({ preventScroll: true })
  }
  function insertEmoji(emoji) {
    const field = input.current
    const { selectionStart, selectionEnd } = field
    if (field.value.length - (selectionEnd - selectionStart) + emoji.length > field.maxLength) {
      fail(Error('tooLong'))
      return false
    }
    field.setRangeText(emoji, selectionStart, selectionEnd, 'end')
    edit(field.value)
    closePicker()
    return true
  }
  useEffect(() => {
    if (!picker) return
    function dismiss(event) {
      if (!composer.current.contains(event.target)) toggle(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [picker])
  const busy = progress !== null
  async function send(sticker, again = false) {
    if (!ready || busy || (!again && (pending || (!draft.trim() && !img && !sticker)))) return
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
          replyTo,
        )
      }
      abort.current = new AbortController()
      await upload(payload, set, abort.current.signal)
      retry(null)
      edit(payload.kind === 'sticker' ? draft : '', null)
      if (payload.kind !== 'sticker') attach(null)
      if (area.current) showLatest()
      await sync()
    } catch (e) {
      if (payload && e.message !== 'changed') retry(payload)
      else retry(null)
      fail(e)
      sync()
    } finally {
      set(null)
    }
  }
  // Some software keyboards only emit beforeinput for the return key.
  const onBeforeInput = useEffectEvent((event) => {
    if (event.isComposing || shiftEnter.current || !event.cancelable) return
    if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') {
      event.preventDefault()
      send()
    }
  })
  useEffect(() => {
    const field = input.current
    field.addEventListener('beforeinput', onBeforeInput)
    return () => field.removeEventListener('beforeinput', onBeforeInput)
  }, [])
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
  const date = useMemo(
    () => new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', year: 'numeric' }),
    [lang],
  )
  const time = useMemo(
    () => new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }),
    [lang],
  )
  const dt = (v) => date.format(new Date(v))
  const other = d?.members.find((p) => p.id !== user.id)
  return (
    <main
      className="chat"
      onClickCapture={selectMessage}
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
          <button className="older" onClick={() => run(() => loadPage(true))}>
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
              {(!i || dt(m.sent) !== dt(list[i - 1].sent)) && (
                <div className="date">{dt(m.sent)}</div>
              )}
              <div
                data-selected={selected === String(m.seq) || undefined}
                className={
                  'line ' + (mine ? 'mine ' : '') + (focus?.seq === m.seq ? 'focused' : '')
                }
              >
                {!mine && <Avatar name={m.display} />}
                <div data-message={m.seq}>
                  {!mine && r.kind !== 'direct' && <small>{m.display}</small>}
                  <div
                    className={
                      'bubble ' + (m.recalled ? 'recalled' : m.kind === 'sticker' ? 'sticker' : '')
                    }
                  >
                    {m.replyTo && <Quote original={original(m.replyTo)} locate={locate} />}
                    {m.recalled ? (
                      t('消息已撤回', 'Message recalled')
                    ) : m.broken ? (
                      t('消息无法解密', 'Cannot decrypt')
                    ) : m.kind === 'sticker' ? (
                      <StickerImage
                        alt={m.value.text}
                        hash={m.value.sticker}
                        animated={m.value.animated}
                      />
                    ) : (
                      <>
                        {m.kind === 'image' && <Photo m={m} zoom={zoom} />}
                        {m.value.text}
                      </>
                    )}
                  </div>
                  <time>
                    {!!m.revision && !m.recalled && <span>{t('已编辑', 'Edited')}</span>}
                    {time.format(new Date(m.sent))}{' '}
                    {mine &&
                      (r.kind === 'direct' && other?.readSeq >= m.seq ? (
                        <CheckCheck size={15} />
                      ) : (
                        <Check size={14} />
                      ))}
                  </time>
                </div>
                {!m.recalled && (
                  <span className="message-actions">
                    {!m.broken && (
                      <Icon
                        className="reply"
                        label={t('引用回复', 'Reply')}
                        disabled={busy || !!pending}
                        onClick={() => chooseReply(m.seq)}
                      >
                        <Reply />
                      </Icon>
                    )}
                    {mine && m.modifyUntil > now && (
                      <Icon label={t('消息操作', 'Message actions')} onClick={() => manage(m)}>
                        <Pencil />
                      </Icon>
                    )}
                  </span>
                )}
              </div>
            </React.Fragment>
          )
        })}
        {browsing && last < r.seq && (
          <button className="older" onClick={() => run(() => loadPage(false))}>
            {t('加载更新消息', 'Newer messages')}
          </button>
        )}
      </div>
      <div
        className="composer"
        ref={composer}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (picker) closePicker()
            else if (replyTo && !busy && !pending) chooseReply(null)
          }
        }}
      >
        {(!bottom || browsing) && ready && (
          <Icon className="down" label={t('最新消息', 'Latest')} onClick={showLatest}>
            <ChevronDown />
          </Icon>
        )}
        {picker === 'stickers' && <Stickers pick={(s) => send(s)} />}
        {picker === 'emoji' && <EmojiPicker pick={insertEmoji} close={closePicker} />}
        {replyTo && (
          <div className="row replying">
            <Reply size={18} />
            <Quote original={original(replyTo)} locate={locate} />
            <Icon
              label={t('取消引用', 'Cancel reply')}
              disabled={busy || !!pending}
              onClick={() => chooseReply(null)}
            >
              <X />
            </Icon>
          </div>
        )}
        {img && (
          <div className="row attachment">
            <AttachmentPreview image={img} />
            <Icon
              label={t('移除', 'Remove')}
              disabled={busy || !!pending}
              onClick={() => attach(null)}
            >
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
            aria-expanded={picker === 'stickers'}
            onClick={() => toggle(picker === 'stickers' ? false : 'stickers')}
          >
            <Sticker />
          </Icon>
          <Icon
            disabled={busy || !!pending}
            label={t('表情', 'Emoji')}
            aria-haspopup="dialog"
            aria-expanded={picker === 'emoji'}
            onClick={() => toggle(picker === 'emoji' ? false : 'emoji')}
          >
            <Smile />
          </Icon>
          <textarea
            ref={input}
            rows={1}
            value={draft}
            readOnly={busy || !!pending}
            enterKeyHint="send"
            title={t('Enter 发送，Shift+Enter 换行', 'Enter to send, Shift+Enter for a new line')}
            maxLength={8000}
            placeholder={t('输入消息…', 'Message…')}
            onChange={(e) => edit(e.target.value)}
            onPointerDown={() => toggle(false)}
            onBlur={() => {
              shiftEnter.current = false
            }}
            onKeyUp={() => {
              shiftEnter.current = false
            }}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault()
                file(e.clipboardData.files[0])
              }
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              shiftEnter.current = e.shiftKey
              if (e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
              e.preventDefault()
              if (!e.repeat) send()
            }}
          />
          <Icon
            className="primary send"
            label={t('发送', 'Send')}
            disabled={!ready || busy || !!pending || (!draft.trim() && !img)}
            onClick={() => {
              input.current.focus()
              send()
            }}
          >
            <SendHorizontal />
          </Icon>
        </div>
      </div>
      {editing && (
        <MessageEditor
          message={editing}
          expired={editing.modifyUntil <= now}
          close={() => manage(null)}
          save={async (action, text) => {
            try {
              await modifyMessage(
                editing,
                action,
                text,
                r.kind === 'public',
                keyring.current[editing.epoch],
              )
            } finally {
              await sync()
            }
          }}
        />
      )}
      {big && <Lightbox image={big} close={() => zoom(null)} />}
    </main>
  )
}
