import React, { useState } from 'react'
import { Modal, useChat } from './ui'
import { errors } from './client'

export default function MessageEditor({ message, expired, save, close }) {
  const { t, run } = useChat()
  const editable = !message.broken && message.kind !== 'sticker'
  const initial = message.value?.text ?? ''
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [rejected, setRejected] = useState(false)
  const closed = expired || rejected
  const disabled = busy || text.trim() === initial || (!text.trim() && message.kind === 'text')
  function submit(action) {
    if (busy || closed || (action === 'edit' && disabled)) return
    if (
      action === 'recall' &&
      !confirm(
        t(
          '确定为所有人撤回这条消息吗？此操作无法撤销。',
          'Recall this message for everyone? This cannot be undone.',
        ),
      )
    )
      return
    if (Date.now() >= message.modifyUntil) {
      setRejected(true)
      return
    }
    setBusy(true)
    run(async () => {
      try {
        await save(action, text.trim())
        close()
      } catch (e) {
        if (e.message !== 'windowClosed') throw e
        setRejected(true)
      } finally {
        setBusy(false)
      }
    })
  }
  return (
    <Modal
      title={editable ? t('编辑消息', 'Edit message') : t('消息操作', 'Message actions')}
      close={busy ? null : close}
    >
      <div
        className="message-editor"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy && !e.nativeEvent.isComposing) close()
        }}
      >
        {editable && (
          <textarea
            autoFocus
            aria-label={
              message.kind === 'image' ? t('图片说明', 'Caption') : t('消息内容', 'Message text')
            }
            placeholder={message.kind === 'image' ? t('添加图片说明', 'Add a caption') : undefined}
            maxLength={8000}
            rows={4}
            readOnly={busy || closed}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229)
                return
              e.preventDefault()
              if (!e.repeat) submit('edit')
            }}
          />
        )}
        {closed ? (
          <p role="status">{t(...errors.windowClosed)}</p>
        ) : (
          <div className="row">
            <button className="danger" disabled={busy} onClick={() => submit('recall')}>
              {t('撤回消息', 'Recall message')}
            </button>
            {editable && (
              <button className="primary" disabled={disabled} onClick={() => submit('edit')}>
                {t('保存修改', 'Save changes')}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
