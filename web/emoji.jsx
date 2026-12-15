import React, { useEffect, useRef, useState } from 'react'
import {
  Clock3,
  Smile,
  Hand,
  Leaf,
  Apple,
  Car,
  Trophy,
  Lightbulb,
  Heart,
  Flag,
  X,
} from 'lucide-react'
import { Icon, useChat } from './ui'

const categories = [
  [-1, Clock3, '最近使用', 'Recent'],
  [0, Smile, '笑脸和情感', 'Smileys & emotion'],
  [1, Hand, '人物和手势', 'People & gestures'],
  [3, Leaf, '动物和自然', 'Animals & nature'],
  [4, Apple, '食物和饮料', 'Food & drink'],
  [5, Car, '旅行和地点', 'Travel & places'],
  [6, Trophy, '活动', 'Activities'],
  [7, Lightbulb, '物品', 'Objects'],
  [8, Heart, '符号', 'Symbols'],
  [9, Flag, '旗帜', 'Flags'],
]

let catalogPromise
function loadCatalog() {
  catalogPromise ??= import('virtual:emoji-catalog').then(({ default: data }) => {
    // Older system fonts can render newer emoji as empty or multiple glyphs.
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return data
    ctx.font = '24px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
    const sample = ctx.measureText('😀')
    if (!sample.actualBoundingBoxAscent) return data
    return data.filter(([emoji]) => {
      const size = ctx.measureText(emoji)
      return size.actualBoundingBoxAscent > 0 && size.width < sample.width * 1.6
    })
  })
  return catalogPromise
}

function readRecent(storage) {
  try {
    const values = JSON.parse(localStorage.getItem(storage))
    return Array.isArray(values) ? values.slice(0, 24) : []
  } catch {
    return []
  }
}

export default function EmojiPicker({ pick, close }) {
  const { user, t, lang } = useChat()
  const storage = 'recent-emoji-' + user.id
  const [recent] = useState(() => readRecent(storage))
  const [catalog, setCatalog] = useState(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(categories[1])
  const grid = useRef(null)
  const shortcuts = useRef(null)

  useEffect(() => {
    loadCatalog().then(setCatalog, () => {
      catalogPromise = null
      setCatalog([])
    })
  }, [])

  const word = query.trim().toLowerCase()
  const recentItems = catalog
    ? recent.map((char) => catalog.find(([emoji]) => emoji === char)).filter(Boolean)
    : []
  const items = !catalog
    ? []
    : word
      ? catalog.filter(([emoji, , en, zh, tags]) =>
          [emoji, en, zh, tags].join(' ').toLowerCase().includes(word),
        )
      : category[0] === -1
        ? recentItems
        : catalog.filter(([, group]) => group === category[0])

  function choose(emoji) {
    if (!pick(emoji)) return
    try {
      localStorage.setItem(
        storage,
        JSON.stringify([emoji, ...recent.filter((item) => item !== emoji)].slice(0, 24)),
      )
    } catch {
      // The picker still works when browser storage is unavailable.
    }
  }

  function navigate(e) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }
    const step = steps[e.key]
    if (!step) return
    e.preventDefault()
    const buttons = e.currentTarget.children
    const index = Array.prototype.indexOf.call(buttons, e.target)
    if (step === 8 && e.currentTarget === shortcuts.current) grid.current.children[index]?.focus()
    else if (step === -8 && index < 8 && shortcuts.current)
      shortcuts.current.children[Math.min(index, shortcuts.current.children.length - 1)].focus()
    else buttons[index + step]?.focus()
  }

  function emojiButton([emoji, , en, zh], index) {
    return (
      <button
        type="button"
        title={lang === 'zh' ? zh : en}
        key={emoji}
        tabIndex={index === 0 ? 0 : -1}
        onClick={() => choose(emoji)}
      >
        {emoji}
      </button>
    )
  }

  return (
    <div className="picker emoji-picker" role="dialog" aria-label={t('选择表情', 'Choose emoji')}>
      <div className="row">
        <input
          type="search"
          placeholder={t('搜索表情', 'Search emoji')}
          aria-label={t('搜索表情', 'Search emoji')}
          autoFocus={matchMedia('(pointer:fine)').matches}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              const firstRow = shortcuts.current || grid.current
              firstRow.firstElementChild?.focus()
            }
            if (e.key === 'Enter' && word && items.length) {
              e.preventDefault()
              choose(items[0][0])
            }
          }}
        />
        <Icon label={t('关闭', 'Close')} onClick={close}>
          <X />
        </Icon>
      </div>
      <div className="emoji-categories">
        {categories.map((group) => {
          const [id, CategoryIcon, zh, en] = group
          return (
            <Icon
              key={id}
              label={t(zh, en)}
              aria-pressed={!word && category[0] === id}
              onClick={() => {
                setCategory(group)
                setQuery('')
              }}
            >
              <CategoryIcon />
            </Icon>
          )
        })}
      </div>
      {!word && category[0] !== -1 && recentItems.length > 0 && (
        <div
          className="emoji-grid emoji-recent"
          role="group"
          aria-label={t('最近使用', 'Recent')}
          ref={shortcuts}
          onKeyDown={navigate}
        >
          {recentItems.slice(0, 8).map(emojiButton)}
        </div>
      )}
      <small>{word ? t('搜索结果', 'Results') : t(category[2], category[3])}</small>
      <div className="emoji-grid" ref={grid} key={word || category[0]} onKeyDown={navigate}>
        {items.map(emojiButton)}
        {!items.length && (
          <small>
            {!catalog
              ? t('加载中…', 'Loading…')
              : !catalog.length
                ? t('表情加载失败，请刷新页面', 'Could not load emoji. Refresh the page.')
                : word
                  ? t('未找到匹配的表情', 'No emoji found')
                  : t('还没有使用过表情', 'No recent emoji')}
          </small>
        )}
      </div>
    </div>
  )
}
