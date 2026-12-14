import mysql from 'mysql2/promise'
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: 'chat',
  password: process.env.DB_PASSWORD,
  database: 'chat',
  charset: 'utf8mb4',
  timezone: 'Z',
  connectionLimit: 12,
})
export const sha = (s) => createHash('sha256').update(s).digest('hex')
const master = readFileSync(process.env.MASTER_FILE || 'secrets/master', 'utf8').trim()
if (!/^[a-f0-9]{64}$/.test(master)) throw Error('Invalid master')
export const publicKey = (room) =>
  createHmac('sha256', Buffer.from(master, 'hex'))
    .update('public/v1/' + room)
    .digest()
export const sql = async (q, args = [], db = pool) => (await db.execute(q, args))[0]
export async function init() {
  for (const q of readFileSync(new URL('./schema.sql', import.meta.url), 'utf8').split(';'))
    if (q.trim()) await sql(q)
  const v = sha(publicKey('check'))
  if (!(await sql('SELECT id FROM config WHERE id=1')).length) {
    if ((await sql('SELECT id FROM users LIMIT 1')).length) throw Error('Missing key verifier')
    await sql('INSERT IGNORE INTO config VALUES (1,?)', [v])
  }
  if ((await sql('SELECT verifier FROM config WHERE id=1'))[0].verifier !== v)
    throw Error('Wrong server master key')
}
export async function transaction(run) {
  const db = await pool.getConnection()
  try {
    await db.beginTransaction()
    const result = await run((q, args) => sql(q, args, db))
    await db.commit()
    return result
  } catch (e) {
    await db.rollback()
    throw e
  } finally {
    db.release()
  }
}
