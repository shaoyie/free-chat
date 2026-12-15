import React, { createContext, useContext, useState } from 'react'
import { X, Languages, MessageCircle, LockKeyhole, Hash } from 'lucide-react'
export const Context = createContext()
export const useChat = () => useContext(Context)
export function Logo() {
  return (
    <div className="logo">
      <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
        <path d="M3 18Q3 3 20 3Q37 3 37 19Q37 34 21 34L9 38L10 31Q3 27 3 18Z" fill="var(--accent)" />
        <path d="M11 17h18M11 23h10" stroke="white" strokeWidth="3" strokeLinecap="round" />
        <circle cx="32" cy="8" r="5" fill="#ffb772" stroke="white" strokeWidth="2.5" />
      </svg>
      Free Chat
    </div>
  )
}
export function Icon({ label, children, ...props }) {
  return (
    <button type="button" title={label} aria-label={label} {...props}>
      {children}
    </button>
  )
}
export function Language() {
  const { lang, change } = useChat()
  return (
    <button type="button" className="subtle" onClick={() => change(lang === 'en' ? 'zh' : 'en')}>
      <Languages size={18} />
      {lang === 'en' ? '中文' : 'English'}
    </button>
  )
}
export function Modal({ title, children, close }) {
  const { t } = useChat()
  return (
    <div className="shade" onMouseDown={(e) => e.target === e.currentTarget && close?.()}>
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          {close && (
            <Icon label={t('关闭', 'Close')} onClick={close}>
              <X />
            </Icon>
          )}
        </header>
        {children}
      </section>
    </div>
  )
}
export function Form({ submit, children, label, disabled }) {
  const { fail, t } = useChat(),
    [busy, set] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        const data = Object.fromEntries(new FormData(e.currentTarget))
        set(true)
        try {
          await submit(data, e.currentTarget)
        } catch (err) {
          fail(err)
        } finally {
          set(false)
        }
      }}
    >
      {children}
      {label && (
        <button className="primary" disabled={busy || disabled}>
          {busy ? t('处理中…', 'Working…') : label}
        </button>
      )}
    </form>
  )
}
export function Field({ title, ...props }) {
  return (
    <label>
      {title}
      <input required {...props} />
    </label>
  )
}
export function Password({ title, name = 'password', ...props }) {
  const { t } = useChat()
  return (
    <Field
      type="password"
      title={title || t('登录密码', 'Login password')}
      placeholder={t('至少 10 个字符', 'At least 10 characters')}
      name={name}
      minLength={10}
      maxLength={256}
      {...props}
    />
  )
}
export function Username() {
  const { t } = useChat()
  return (
    <Field
      title={t('用户名', 'Username')}
      name="username"
      pattern="[a-zA-Z0-9_]{3,32}"
      placeholder={t('3–32 位字母、数字或下划线', '3–32 letters, digits or underscores')}
    />
  )
}
export function Avatar({ name = '', kind }) {
  const I = kind === 'public' ? Hash : kind === 'private' ? LockKeyhole : MessageCircle
  return (
    <span className={'avatar c' + (name.codePointAt(0) % 5 || 0)}>
      {kind && kind !== 'direct' ? <I /> : Array.from(name)[0]?.toUpperCase()}
    </span>
  )
}
export function kindName(t, kind) {
  return kind === 'direct'
    ? t('私聊', 'Direct')
    : kind === 'public'
      ? t('公开房间', 'Public room')
      : t('私密房间', 'Private room')
}
