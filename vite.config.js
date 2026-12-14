import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import en from 'emojibase-data/en/compact.json' with { type: 'json' }
import zh from 'emojibase-data/zh/compact.json' with { type: 'json' }

// Ship a single searchable list without duplicate records, skin metadata or standalone modifiers.
const chinese = new Map(zh.map((item) => [item.hexcode, item]))
const catalog = en
  .filter((item) => item.group != null && item.group !== 2)
  .map((item) => {
    const translation = chinese.get(item.hexcode)
    const keywords = [...new Set([...(item.tags || []), ...(translation?.tags || [])])].join(' ')
    return [item.unicode, item.group, item.label, translation?.label || item.label, keywords]
  })

export default defineConfig({
  plugins: [
    {
      name: 'emoji-catalog',
      resolveId(id) {
        if (id === 'virtual:emoji-catalog') return '\0' + id
      },
      load(id) {
        if (id === '\0virtual:emoji-catalog') return 'export default ' + JSON.stringify(catalog)
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'emojibase-LICENSE.txt',
          source: readFileSync(new URL('./node_modules/emojibase-data/LICENSE', import.meta.url)),
        })
      },
    },
  ],
})
