import React, { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { io } from 'socket.io-client'
import {
  Plus,
  LockKeyhole,
  LockKeyholeOpen,
  Settings2,
  Search,
  RefreshCw,
  ShieldCheck,
  MessagesSquare,
} from 'lucide-react'
import {
  Context,
  useChat,
  Logo,
  Form,
  Field,
  Username,
  Password,
  Language,
  Modal,
  Icon,
  Avatar,
  kindName,
} from './ui'
import { api, errors, builtin, stickerUrl, loadImage } from './client'
import { ImageCache } from './image-cache'
import { identity, unlock, protect } from './keys'
import { NewRoom, Manage, SearchRooms } from './rooms'
import Chat from './chat'
import './style.css'

function PasswordPair({ name, title, confirmTitle, error, clear }) {
  const confirmName = name + 'Confirm'
  return (
    <div className="password-pair" onInput={error ? clear : undefined}>
      <Password name={name} title={title} autoComplete="new-password" />
      <Password
        name={confirmName}
        title={confirmTitle}
        autoComplete="new-password"
        aria-invalid={!!error}
        aria-describedby={error ? confirmName + '-error' : undefined}
      />
      {error && (
        <small id={confirmName + '-error'} role="alert">
          {error}
        </small>
      )}
    </div>
  )
}

function Account() {
  const { t, lang, init, saveKey } = useChat()
  const [register, set] = useState(false)
  const [mismatch, setMismatch] = useState(null)
  async function submit(data, form) {
    const { username, display, password, phrase } = data
    let keys
    if (register) {
      for (const name of ['password', 'phrase']) {
        if (data[name] !== data[name + 'Confirm']) {
          setMismatch(name)
          form.elements.namedItem(name + 'Confirm').focus()
          return
        }
      }
      if (phrase === password) throw Error('different')
      keys = await identity(phrase)
    }
    await api(register ? 'register' : 'login', {
      username,
      display,
      password,
      lang,
      pub: keys?.pub,
      vault: keys?.vault,
    })
    if (keys) saveKey(keys)
    await init()
  }
  return (
    <main className="landing">
      <nav>
        <Logo />
        <Language />
      </nav>
      <div className="welcome">
        <div className="hero">
          <div className="drawing">
            <div className="paper back">
              <i />
              <i />
            </div>
            <div className="paper front">
              <i />
              <i />
            </div>
            <img alt="" src={stickerUrl('hello')} />
            <b>✦</b>
            <em>✦</em>
          </div>
          <h1>{t('随时聊，慢慢读。', 'Catch up anytime.')}</h1>
          <p>
            {t(
              '和朋友分享照片、贴纸和日常。换台设备，也能接着聊。',
              'Share photos, stickers and everyday moments. Pick up where you left off on any device.',
            )}
          </p>
        </div>
        <section className={register ? 'card registration' : 'card'}>
          <h2>{register ? t('创建账户', 'Create account') : t('欢迎回来', 'Welcome back')}</h2>
          <p>
            {register
              ? t('设置独立密保密码，用于解锁私密聊天。', 'Set a separate passphrase for private chats.')
              : t('登录 Free Chat，继续你的会话。', 'Sign in to continue your conversations.')}
          </p>
          {!crypto.subtle ? (
            <strong>{t('请使用 HTTPS 或 localhost 访问', 'Open over HTTPS or localhost')}</strong>
          ) : (
            <Form
              key={register}
              submit={submit}
              label={register ? t('注册', 'Create account') : t('登录', 'Sign in')}
            >
              <Username />
              {register && <Field title={t('显示名称', 'Display name')} name="display" maxLength={60} />}
              {register ? (
                <>
                  <PasswordPair
                    name="password"
                    title={t('登录密码', 'Login password')}
                    confirmTitle={t('确认登录密码', 'Confirm login password')}
                    error={
                      mismatch === 'password' &&
                      t('两次输入的登录密码不一致', 'Login passwords do not match')
                    }
                    clear={() => setMismatch(null)}
                  />
                  <PasswordPair
                    name="phrase"
                    title={t('密保密码', 'Private passphrase')}
                    confirmTitle={t('确认密保密码', 'Confirm passphrase')}
                    error={
                      mismatch === 'phrase' && t('两次输入的密保密码不一致', 'Passphrases do not match')
                    }
                    clear={() => setMismatch(null)}
                  />
                </>
              ) : (
                <Password autoComplete="current-password" />
              )}
            </Form>
          )}
          <button
            className="link"
            onClick={() => {
              setMismatch(null)
              set(!register)
            }}
          >
            {register
              ? t('已有账户？登录', 'Already registered? Sign in')
              : t('还没有账户？注册', 'New here? Create account')}
          </button>
        </section>
      </div>
    </main>
  )
}
function Settings({ close }) {
  const { user, t, lang, init, saveKey, run } = useChat()
  const [mode, set] = useState('profile'),
    [recovery, recover] = useState(false)
  async function submit({ display, next, password, old }) {
    if (mode === 'profile') await api('profile', { display, lang })
    else {
      let keys
      if (mode === 'vault') {
        if (password === next) throw Error('different')
        const priv = await unlock(user, old, recovery)
        keys = { priv, ...(await protect(priv, user.pub, next)) }
      }
      await api('security', { password, next: mode === 'login' ? next : undefined, vault: keys?.vault })
      if (keys) saveKey(keys)
    }
    await init()
    close()
  }
  return (
    <Modal title={t('设置', 'Settings')} close={close}>
      <div className="row">
        <Avatar name={user.display} />
        <strong>@{user.username}</strong>
        <Language />
      </div>
      <select aria-label={t('设置项', 'Options')} value={mode} onChange={(e) => set(e.target.value)}>
        <option value="profile">{t('个人资料', 'Profile')}</option>
        <option value="login">{t('修改登录密码', 'Change login password')}</option>
        <option value="vault">{t('修改或恢复密保密码', 'Change or recover passphrase')}</option>
        <option value="sessions">{t('退出其他设备', 'Sign out other devices')}</option>
      </select>
      <Form key={mode} submit={submit} label={t('保存', 'Save')}>
        {mode === 'profile' ? (
          <Field
            title={t('显示名称', 'Display name')}
            name="display"
            defaultValue={user.display}
            maxLength={60}
          />
        ) : (
          <>
            <Password />
            {mode === 'vault' && (
              <>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={recovery}
                    onChange={(e) => recover(e.target.checked)}
                  />
                  {t('使用恢复密钥', 'Use recovery key')}
                </label>
                <Password
                  title={recovery ? t('恢复密钥', 'Recovery key') : t('旧密保密码', 'Old passphrase')}
                  name="old"
                />
              </>
            )}
            {mode !== 'sessions' && (
              <Password
                name="next"
                title={
                  mode === 'vault'
                    ? t('新密保密码', 'New passphrase')
                    : t('新登录密码', 'New login password')
                }
              />
            )}
            <small>{t('保存后其他设备将退出登录。', 'Saving signs out other devices.')}</small>
          </>
        )}
      </Form>
      <button
        className="danger"
        onClick={() =>
          run(async () => {
            await api('logout')
            location.reload()
          })
        }
      >
        {t('退出登录', 'Sign out')}
      </button>
    </Modal>
  )
}
function Home() {
  const { user, t, priv, setPriv, lang, images } = useChat()
  const [rooms, setRooms] = useState([]),
    [selected, select] = useState(null),
    [modal, show] = useState(''),
    [query, filter] = useState(''),
    [version, refresh] = useState(0),
    [offline, network] = useState(false),
    [jump, locate] = useState(null)
  const drafts = useRef({}),
    timer = useRef()
  const current = rooms.find((x) => x.id === selected)
  useLayoutEffect(() => () => images.sync([]), [images])
  useLayoutEffect(() => images.sync(rooms), [images, rooms])
  useEffect(() => {
    if (selected && !current && ['manage', 'search'].includes(modal)) show('')
  }, [selected, current, modal])
  const close = () => show('')
  function lock() {
    setPriv(null)
    drafts.current = {}
    show('')
    locate(null)
  }
  useEffect(() => {
    if (!priv) return
    function touch() {
      clearTimeout(timer.current)
      timer.current = setTimeout(lock, 30 * 60 * 1000)
    }
    const events = ['pointerdown', 'keydown', 'touchstart']
    events.forEach((ev) => window.addEventListener(ev, touch))
    touch()
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, touch))
      clearTimeout(timer.current)
    }
  }, [priv])
  const revision = useRef(0)
  async function sync() {
    const n = ++revision.current
    try {
      const data = await api('rooms')
      if (n !== revision.current) return
      for (const id of Object.keys(drafts.current))
        if (!data.rooms.some((r) => r.id === id && r.role !== 'invited')) delete drafts.current[id]
      setRooms(data.rooms)
      network(false)
      refresh((v) => v + 1)
    } catch {
      network(true)
    }
  }
  useEffect(() => {
    sync()
    const socket = io({ transports: ['websocket'] })
    socket.on('sync', sync).on('connect', sync)
    const tick = setInterval(sync, 15000)
    window.addEventListener('focus', sync)
    return () => {
      socket.close()
      clearInterval(tick)
      window.removeEventListener('focus', sync)
    }
  }, [])
  function go(id, seq) {
    select(id)
    locate(seq ? { seq, ts: Date.now() } : null)
    close()
    if (!id || !rooms.some((r) => r.id === id && r.role !== 'invited')) sync()
  }
  const unlockForm = (
    <Form
      submit={async (b) => {
        setPriv(await unlock(user, b.pass, b.recover))
        close()
      }}
      label={t('解锁', 'Unlock')}
    >
      <Password
        title={t('密保密码或恢复密钥', 'Passphrase or recovery key')}
        name="pass"
        autoComplete="off"
      />
      <label className="row">
        <input type="checkbox" name="recover" />
        {t('这是恢复密钥', 'Use recovery key')}
      </label>
      <small>
        {t(
          '仅在当前标签页解锁，闲置 30 分钟后自动锁定。',
          'Unlocked in this tab until 30 minutes of inactivity.',
        )}
      </small>
    </Form>
  )
  const blocked = current && current.kind !== 'public' && !priv
  const actions = { go, show, rooms, sync, version, current, close }
  return (
    <div className={'shell ' + (current ? 'opened' : '')}>
      <aside>
        <header>
          <Logo />
          <Icon className="primary add" label={t('发起聊天', 'New chat')} onClick={() => show('new')}>
            <Plus />
          </Icon>
        </header>
        <div className="find">
          <Search size={17} />
          <input
            placeholder={t('查找会话', 'Filter chats')}
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </div>
        <div className="section">
          <strong>{t('会话', 'Chats')}</strong>
          <button onClick={() => show('global')}>
            <Search size={15} />
            {t('搜索消息', 'Search messages')}
          </button>
        </div>
        <div className="roomlist">
          {rooms
            .filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
            .map((r) => (
              <button
                key={r.id}
                className={'room ' + (selected === r.id ? 'selected' : '')}
                onClick={() => go(r.id)}
              >
                <Avatar name={r.name} kind={r.kind} />
                <div>
                  <strong>{r.name}</strong>
                  <small>
                    {r.role === 'invited' ? t('收到邀请', 'Invitation') : kindName(t, r.kind)}
                  </small>
                </div>
                <span>
                  <time>
                    {new Date(r.updated).toLocaleDateString(lang, { month: 'short', day: 'numeric' })}
                  </time>
                  {r.role !== 'invited' && r.seq > r.readSeq && <b>{r.seq - r.readSeq}</b>}
                </span>
              </button>
            ))}
          {!rooms.length && <p>{t('点击 + 创建或加入会话', 'Use + to start or join a chat')}</p>}
        </div>
        <footer>
          <Avatar name={user.display} />
          <strong>{user.display}</strong>
          <Icon
            label={priv ? t('锁定', 'Lock') : t('解锁', 'Unlock')}
            onClick={
              priv
                ? lock
                : () => {
                    if (blocked) document.querySelector('.empty [name=pass]')?.focus()
                    else show('unlock')
                  }
            }
          >
            {priv ? <LockKeyholeOpen /> : <LockKeyhole />}
          </Icon>
          <Icon label={t('设置', 'Settings')} onClick={() => show('settings')}>
            <Settings2 />
          </Icon>
        </footer>
      </aside>
      {!current ? (
        <div className="empty">
          <MessagesSquare size={56} />
          <h2>{t('从一句你好开始', 'Start with a hello')}</h2>
          <p>{t('选择左侧会话，或发起新的聊天。', 'Pick a conversation or start a new one.')}</p>
          <button className="primary" onClick={() => show('new')}>
            <Plus />
            {t('发起聊天', 'New chat')}
          </button>
        </div>
      ) : blocked || current.role === 'invited' ? (
        <div className="empty">
          <ShieldCheck size={48} />
          <h2>{current.name}</h2>
          {blocked ? unlockForm : <Manage {...actions} inline />}
          <button onClick={() => go(null)}>{t('返回列表', 'Back to chats')}</button>
        </div>
      ) : (
        <Chat
          key={current.id + '-' + current.firstSeq + '-' + (jump?.ts || 0)}
          {...actions}
          jump={jump}
          drafts={drafts}
        />
      )}
      {offline && (
        <button className="offline" onClick={sync}>
          <RefreshCw />
          {t('连接中断，重试', 'Offline. Retry')}
        </button>
      )}
      {modal === 'new' && <NewRoom {...actions} />}
      {modal === 'unlock' && (
        <Modal close={close} title={t('解锁私密聊天', 'Unlock private chats')}>
          {unlockForm}
        </Modal>
      )}
      {modal === 'settings' && <Settings close={close} />}
      {modal === 'manage' && current && <Manage {...actions} />}
      {(modal === 'search' || modal === 'global') && (
        <SearchRooms {...actions} global={modal === 'global'} />
      )}
    </div>
  )
}
function App() {
  const [user, setUser] = useState(),
    [priv, setPriv] = useState(null),
    [lang, language] = useState(
      localStorage.lang || (navigator.language.startsWith('zh') ? 'zh' : 'en'),
    ),
    [key, backup] = useState(''),
    [error, report] = useState('')
  const images = useMemo(() => new ImageCache(loadImage), [user?.id, priv])
  const t = (zh, en) => (lang === 'zh' ? zh : en)
  function fail(e) {
    report(t(...(errors[e.message] || errors.network)))
  }
  const run = (fn) => Promise.resolve().then(fn).catch(fail)
  const init = async () => {
    const me = await api('me')
    setUser(me)
    language(me.lang)
  }
  function change(next) {
    language(next)
    if (user) run(() => api('profile', { display: user.display, lang: next }))
  }
  function saveKey(keys) {
    setPriv(keys.priv)
    backup(keys.recovery)
  }
  useEffect(() => {
    localStorage.lang = lang
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])
  useEffect(() => {
    const expired = () => {
      setUser(null)
      setPriv(null)
      backup('')
    }
    window.addEventListener('expired', expired)
    init().catch((e) => {
      if (e.message !== 'expired') {
        fail(e)
        setUser(null)
      }
    })
    return () => window.removeEventListener('expired', expired)
  }, [])
  useEffect(() => {
    if (error) {
      const id = setTimeout(() => report(''), 5500)
      return () => clearTimeout(id)
    }
  }, [error])
  return (
    <Context.Provider value={{ user, lang, t, priv, setPriv, fail, run, change, saveKey, init, images }}>
      {user ? <Home key={user.id} /> : user === null ? <Account /> : <Logo />}
      {key && (
        <Modal title={t('保存恢复密钥', 'Save recovery key')}>
          <p>
            {t(
              '请离线保存。若密保密码和密钥均丢失，私密历史可能永久无法恢复。',
              'Store this offline. Losing both your passphrase and key may permanently lock you out of private history.',
            )}
          </p>
          <code>{key}</code>
          <a download="free-chat-recovery.txt" href={'data:text/plain,' + encodeURIComponent(key)}>
            {t('下载恢复密钥', 'Download key')}
          </a>
          <button className="primary" onClick={() => backup('')}>
            {t('我已保存', 'I saved my key')}
          </button>
        </Modal>
      )}
      {error && (
        <button className="toast" role="alert" onClick={() => report('')}>
          {error}
        </button>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
