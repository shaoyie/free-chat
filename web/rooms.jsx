import React, { useState, useEffect, useRef } from 'react'
import { Plus, LockKeyhole } from 'lucide-react'
import { useChat, Modal, Form, Username, Field, Avatar, kindName } from './ui'
import { api, keysFor, decode } from './client'
import { distribute } from './keys'
import { b64 } from '../shared'
export function NewRoom({ close, go, show }) {
  const { user, t, priv, run } = useChat()
  const [kind, set] = useState('direct'),
    [rooms, list] = useState([])
  useEffect(() => {
    run(async () => list((await api('discover')).rooms))
  }, [])
  async function submit({ username, name }) {
    const room = crypto.randomUUID()
    const other = kind === 'direct' ? await api('person', { username }) : null
    const data = kind === 'public' ? {} : await distribute(room, 1, other ? [user, other] : [user])
    go((await api('create', { kind, room, target: other?.id, name, ...data })).id)
  }
  return (
    <Modal close={close} title={t('发起聊天', 'New chat')}>
      <div className="tabs">
        {['direct', 'private', 'public'].map((k) => (
          <button key={k} onClick={() => set(k)} className={k === kind ? 'active' : ''}>
            {kindName(t, k)}
          </button>
        ))}
      </div>
      {kind !== 'public' && !priv ? (
        <button className="primary" onClick={() => show('unlock')}>
          <LockKeyhole />
          {t('先解锁私密聊天', 'Unlock private chats first')}
        </button>
      ) : (
        <Form
          key={kind}
          submit={submit}
          label={kind === 'direct' ? t('开始聊天', 'Start chat') : t('创建房间', 'Create room')}
        >
          {kind === 'direct' ? (
            <Username />
          ) : (
            <Field title={t('房间名称', 'Room name')} name="name" maxLength={80} />
          )}
        </Form>
      )}
      <h3>{t('加入公开房间', 'Join a public room')}</h3>
      {rooms.length === 0 && <small>{t('暂无可加入的房间', 'No rooms available')}</small>}
      {rooms.map((r) => (
        <button
          key={r.id}
          className="item"
          onClick={() =>
            run(async () => {
              await api('manage', { room: r.id, action: 'join' })
              go(r.id)
            })
          }
        >
          <Avatar name={r.name} kind="public" />
          <strong>{r.name}</strong>
          <Plus />
        </button>
      ))}
    </Modal>
  )
}
export function Manage({ current, close, go, sync, inline, version }) {
  const { user, t, run } = useChat(),
    [d, load] = useState(null)
  const room = current.id,
    owner = current.role === 'owner',
    admin = owner || current.role === 'admin'
  useEffect(() => {
    run(async () => load(await api('detail', { room })))
  }, [room, version])
  if (!d) return null
  async function change(action, target, rest = {}) {
    const epoch = d.room.epoch
    let keys = {}
    const member = d.members.find((m) => m.id === target)
    if (
      current.kind === 'private' &&
      (action === 'join' ||
        action === 'leave' ||
        (action === 'remove' && member?.role !== 'invited'))
    ) {
      const next = d.members.filter((m) =>
        action === 'join'
          ? m.role !== 'invited' || m.id === user.id
          : m.role !== 'invited' && m.id !== (target || user.id),
      )
      keys = await distribute(room, epoch + 1, next)
    }
    await api('manage', { action, room, target, epoch, ...keys, ...rest })
    if (['leave', 'delete', 'decline'].includes(action)) go(null)
    else {
      await sync()
      if (['join', 'edit'].includes(action)) close()
    }
  }
  const button = (action, name, m, role) => (
    <button
      className={['delete', 'leave', 'remove'].includes(action) ? 'danger' : 'subtle'}
      onClick={() =>
        run(async () => {
          if (['delete', 'leave', 'remove'].includes(action) || role === 'owner') {
            if (!confirm(name + '?')) return
          }
          await change(action, m?.id, { role })
        })
      }
    >
      {name}
    </button>
  )
  if (inline)
    return (
      <div>
        <p>{current.about}</p>
        <div className="row">
          {button('join', t('接受邀请', 'Accept invitation'))}
          {button('decline', t('拒绝', 'Decline'))}
        </div>
      </div>
    )
  return (
    <Modal close={close} title={t('会话详情', 'Chat details')}>
      {admin ? (
        <>
          <Form submit={(b) => change('edit', null, b)} label={t('保存信息', 'Update room')}>
            <Field
              title={t('房间名称', 'Room name')}
              name="name"
              defaultValue={current.name}
              maxLength={80}
            />
            <Field
              title={t('简介', 'About')}
              name="about"
              defaultValue={current.about}
              maxLength={400}
              required={false}
            />
          </Form>
          <Form
            submit={async (b) => {
              const m = await api('person', b)
              await change('invite', m.id)
            }}
            label={t('邀请成员', 'Invite member')}
          >
            <Username />
          </Form>
        </>
      ) : (
        <p>{current.about || current.name}</p>
      )}
      <h3>
        {t('成员', 'Members')} · {d.members.length}
      </h3>
      {d.members.map((m) => (
        <div key={m.id} className="member">
          <div className="row">
            <Avatar name={m.display} />
            <strong>
              {m.display} <small>@{m.username}</small>
            </strong>
            <small>
              {
                {
                  owner: t('房主', 'Owner'),
                  admin: t('管理员', 'Admin'),
                  member: t('成员', 'Member'),
                  invited: t('待加入', 'Invited'),
                }[m.role]
              }
            </small>
          </div>
          {m.id !== user.id && admin && m.role !== 'owner' && (owner || m.role !== 'admin') && (
            <div className="row wrap">
              {owner && m.role !== 'invited' && (
                <>
                  {button(
                    'role',
                    m.role === 'admin' ? t('撤销管理', 'Demote') : t('设为管理', 'Make admin'),
                    m,
                    m.role === 'admin' ? 'member' : 'admin',
                  )}
                  {button('role', t('转让', 'Transfer'), m, 'owner')}
                </>
              )}
              {button('remove', t('移除', 'Remove'), m)}
            </div>
          )}
        </div>
      ))}
      {current.kind !== 'direct' &&
        (owner
          ? button('delete', t('解散并删除房间', 'Delete room and history'))
          : button('leave', t('退出房间', 'Leave room')))}
    </Modal>
  )
}
export function SearchRooms({ current, rooms, close, global, go }) {
  const { user, priv, t, run } = useChat()
  const [include, set] = useState(false),
    [hits, results] = useState([]),
    [next, more] = useState(null),
    [busy, working] = useState(false),
    [done, finish] = useState(false),
    [bad, count] = useState(0)
  const abort = useRef()
  useEffect(() => () => abort.current?.abort(), [])
  const requiresKey = global ? include : current.kind !== 'public'
  const revisions = new Map(rooms.map((r) => [r.id, r.revision]))
  const currentHits = hits.filter((m) => revisions.get(m.room) === m.roomRevision)
  async function scan(state) {
    const ctl = new AbortController()
    abort.current = ctl
    working(true)
    more(null)
    try {
      const { targets, before, query } = state
      for (let i = 0; i < targets.length; i++) {
        const r = targets[i]
        let keys = {},
          wire = {}
        if (r.kind !== 'public') {
          const d = await api('detail', { room: r.id }, ctl.signal)
          keys = await keysFor(d, user, priv)
          for (const [epoch, key] of Object.entries(keys)) if (key) wire[epoch] = b64(key)
        }
        const res = await api(
          'search',
          { room: r.id, ...query, before: i === 0 ? before : null, keys: wire },
          ctl.signal,
        )
        const list = await Promise.all(
          res.hits.map(async (m) => ({
            ...(await decode(m, keys)),
            name: r.name,
            roomRevision: r.revision,
          })),
        )
        results((prev) => prev.concat(list))
        count((n) => n + res.failed)
        if (res.before) {
          more({ targets: targets.slice(i), before: res.before, query })
          return
        }
      }
      finish(true)
    } catch (e) {
      if (!ctl.signal.aborted) throw e
    } finally {
      working(false)
    }
  }
  function submit({ word, sender, start, end }) {
    const targets = global
      ? rooms.filter((r) => r.role !== 'invited' && (include || r.kind === 'public'))
      : [current]
    results([])
    count(0)
    finish(false)
    return scan({
      targets,
      query: {
        word,
        sender,
        start: start && new Date(start).toISOString(),
        end: end && new Date(end).toISOString(),
      },
    })
  }
  return (
    <Modal
      close={close}
      title={global ? t('搜索消息', 'Search messages') : t('搜索当前会话', 'Search this chat')}
    >
      <Form submit={submit} disabled={busy} label={t('搜索', 'Search')}>
        <Field title={t('关键词', 'Keyword')} name="word" maxLength={150} autoFocus />
        <details>
          <summary>{t('发送者和时间', 'Sender and time')}</summary>
          <Field name="sender" title={t('用户名', 'Username')} required={false} />
          <Field type="datetime-local" name="start" title={t('开始', 'From')} required={false} />
          <Field
            type="datetime-local"
            name="end"
            title={t('截止（不含）', 'Until (exclusive)')}
            required={false}
          />
        </details>
        {global && (
          <label className="row">
            <input
              type="checkbox"
              disabled={!priv || busy}
              checked={include}
              onChange={(e) => {
                set(e.target.checked)
                more(null)
              }}
            />
            {priv
              ? t('包含全部私密会话', 'Include all private chats')
              : t('请先解锁以搜索私密消息', 'Unlock to include private chats')}
          </label>
        )}
        {requiresKey && (
          <label className="consent">
            <input type="checkbox" required />
            {t(
              '同意临时向服务器提交所选会话的密钥。服务器可读取这些密钥覆盖的全部消息。',
              'Share the selected chat keys temporarily with the server. It can read all messages covered by those keys.',
            )}
          </label>
        )}
      </Form>
      {busy && (
        <button onClick={() => abort.current.abort()}>{t('取消搜索', 'Cancel search')}</button>
      )}
      {currentHits.length !== hits.length && (
        <small>
          {t('消息已更新，请重新搜索', 'Messages changed. Search again for updated results.')}
        </small>
      )}
      {currentHits.map((m) => (
        <button className="result" key={m.id} onClick={() => go(m.room, m.seq)}>
          <small>
            {m.name} · {m.display}
          </small>
          <strong>{m.value?.text}</strong>
        </button>
      ))}
      {next && !busy && (
        <button onClick={() => run(() => scan(next))}>
          {t('继续搜索更早消息', 'Continue with older messages')}
        </button>
      )}
      {done && (
        <small>
          {hits.length
            ? t('搜索完成', 'End of results')
            : t('未找到匹配消息', 'No matching messages')}
        </small>
      )}
      {!!bad && (
        <small>
          {bad} {t('条消息无法解密', 'unreadable messages')}
        </small>
      )}
    </Modal>
  )
}
