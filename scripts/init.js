import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
if (existsSync('.env') || existsSync('secrets/master'))
  throw Error('Existing installation. Keep your .env and secrets/master or restore them from backup.')
mkdirSync('secrets', { recursive: true, mode: 0o700 })
const secret = () => randomBytes(32).toString('hex')
writeFileSync('secrets/master', secret(), { flag: 'wx', mode: 0o600 })
writeFileSync(
  '.env',
  `DB_PASSWORD=${secret()}
ROOT_PASSWORD=${secret()}
PORT=3080
ORIGIN=http://localhost:3080
REGISTRATION=true
STICKER_ORIGINS=
APP_UID=${process.getuid?.() || 1000}
APP_GID=${process.getgid?.() || 1000}
`,
  { flag: 'wx', mode: 0o600 },
)
