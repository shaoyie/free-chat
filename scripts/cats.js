import sharp from 'sharp'
import { writeFileSync } from 'node:fs'
const moods = [
  ['hello', '你好', 'Hello', '#ffd68c', '✦'],
  ['love', '喜欢', 'Love', '#ffadad', '♥'],
  ['wow', '哇', 'Wow', '#a7e6ff', '!'],
  ['sleep', '晚安', 'Sleep', '#c4bcff', 'z'],
  ['yes', '好哒', 'Yes', '#99e5cb', '✓'],
  ['hmm', '疑问', 'Hmm', '#ffdbac', '?'],
  ['happy', '开心', 'Happy', '#fff19b', '✦'],
  ['sad', '难过', 'Sad', '#c8d8f6', '•'],
]
const stickers = []
for (const [id, zh, en, color, sign] of moods) {
  const closed = ['sleep', 'happy', 'yes'].includes(id)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 120 120">
 <g stroke="#27233f" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">
 <path fill="#ffffff" d="M14 60L16 25Q16 17 23 21L43 34Q60 30 75 34L95 21Q103 17 103 25L106 60Q119 105 60 106Q2 105 14 60Z" stroke="white" stroke-width="11"/>
 <path fill="${color}" d="M14 60L16 25Q16 17 23 21L43 34Q60 30 75 34L95 21Q103 17 103 25L106 60Q119 105 60 106Q2 105 14 60Z"/>
 <path d="M21 38L22 29L30 35 M90 35L97 29L98 38" stroke="#ff898e"/>
 <path d="M6 67l13 3M7 79l12 -2M101 70l13 -3M101 77l12 2"/>
 <path d="M27 76h8M85 76h8" stroke="#fd8486" stroke-width="6"/>
 ${[39, 81].map((x) => (closed ? `<path d="M${x - 5} 63q5 ${id === 'sleep' ? 7 : -7} 10 0" fill="none"/>` : `<ellipse cx="${x}" cy="62" rx="2.8" ry="5" fill="#27233f"/>`)).join('')}
 ${id === 'wow' || id === 'hmm' ? '<ellipse cx="60" cy="77" rx="5" ry="7" fill="#f68089"/>' : id === 'sad' ? '<path d="M53 80q7 -9 14 0" fill="none"/><path d="M40 70v11" stroke="#4289fe"/>' : '<path d="M49 72q5 9 11 0q6 9 11 0" fill="none"/>'}
 </g><text x="58" y="25" text-anchor="middle" font-family="DejaVu Sans" font-size="28" font-weight="bold" fill="#6854d9">${sign}</text></svg>`
  await sharp(Buffer.from(svg))
    .webp({ lossless: true })
    .toFile('examples/cats/' + id + '.webp')
  stickers.push({ id, name: { 'zh-CN': zh, en }, url: id + '.webp' })
}
writeFileSync(
  'examples/cats/pack.json',
  JSON.stringify(
    { id: 'cats', version: 1, name: { 'zh-CN': '小猫日常', en: 'Everyday cats' }, stickers },
    null,
    2,
  ) + '\n',
)
