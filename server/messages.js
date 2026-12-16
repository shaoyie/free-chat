import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { sql, transaction, publicKey } from './db.js'
import { uuid, bin, access, check } from './rooms.js'
import { aad, open, seal, un64, digest } from '../shared.js'
const pos = z.int().positive()
const media = z.object({
  thumb: z.string().base64().min(40).max(800000),
  full: z.string().base64().min(40).max(15_000_000),
})
const content = z.object({
  text: z.string().max(8000),
  replyTo: pos.optional(),
  sticker: z.string().max(100).optional(),
  animated: z.boolean().optional(),
  gif: z.boolean().optional(),
  fileKey: bin(32).optional(),
  thumbKey: bin(32).optional(),
})
const wire = z.object({
  room: uuid,
  mid: uuid,
  epoch: pos,
  kind: z.enum(['text', 'image', 'sticker']),
  body: z.union([z.string().base64().min(40).max(64000), content]),
  media: media.optional(),
})
const cipher = (x) => Buffer.from(x, 'base64')
export async function send(uid, b) {
  const m = { ...wire.parse(b), sender: uid },
    hash = createHmac('sha256', publicKey('fingerprint')).update(JSON.stringify(m)).digest('hex')
  check(!!m.media === (m.kind === 'image'))
  return transaction(async (q) => {
    await q('SELECT id FROM rooms WHERE id=? FOR UPDATE', [m.room])
    const r = await access(q, m.room, uid)
    const [old] = await q('SELECT seq,fingerprint FROM messages WHERE sender=? AND mid=?', [
      uid,
      m.mid,
    ])
    if (old) {
      check(old.fingerprint === hash && old.seq >= r.firstSeq, 'changed', 409)
      return { seq: old.seq }
    }
    check(m.epoch === r.epoch, 'changed', 409)
    const pub = r.kind === 'public'
    check(pub === (typeof m.body === 'object'))
    if (pub && m.body.replyTo !== undefined)
      check(m.body.replyTo >= r.firstSeq && m.body.replyTo <= r.seq)
    const body = pub ? await seal(publicKey(m.room), m.body, aad(m)) : m.body
    const seq = r.seq + 1
    const { insertId } = await q(
      'INSERT INTO messages (room,seq,sender,mid,epoch,kind,body,fingerprint) VALUES (?,?,?,?,?,?,?,?)',
      [m.room, seq, uid, m.mid, r.epoch, m.kind, body, hash],
    )
    if (m.media)
      await q('INSERT INTO media VALUES (?,?,?)', [
        insertId,
        cipher(m.media.thumb),
        cipher(m.media.full),
      ])
    await q('UPDATE rooms SET seq=?,updated=NOW(3) WHERE id=?', [seq, m.room])
    const users = await q("SELECT uid FROM members WHERE room=? AND role<>'invited'", [m.room])
    return { seq, notify: users.map((x) => x.uid) }
  })
}
const visible = ` FROM messages a JOIN members m ON m.room=a.room AND m.uid=? JOIN users u ON a.sender=u.id
 LEFT JOIN message_changes c ON c.room=a.room AND c.seq=a.seq
 WHERE a.room=? AND m.role<>'invited' AND a.seq>=m.firstSeq `
const modifyWindow = 'INTERVAL 5 MINUTE'
const cols = `SELECT a.id,a.room,a.seq,a.mid,a.kind,a.epoch,a.body,a.sender,a.sent,u.display,u.username,
 CAST(COALESCE(c.revision,0) AS UNSIGNED) revision,COALESCE(c.recalled,0) recalled,
 GREATEST(0,TIMESTAMPDIFF(MICROSECOND,NOW(3),a.sent + ${modifyWindow}) DIV 1000) modifyMs `

export async function modify(uid, b) {
  const room = uuid.parse(b.room)
  const seq = pos.parse(b.seq)
  const action = z.enum(['edit', 'recall']).parse(b.action)
  const expected = z.int().nonnegative().parse(b.revision)
  return transaction(async (q) => {
    // Serialize with sends, membership changes and edits from other devices.
    await q('SELECT id FROM rooms WHERE id=? FOR UPDATE', [room])
    const r = await access(q, room, uid)
    const [m] = await q(cols + visible + ' AND a.seq=? AND a.sender=?', [uid, room, seq, uid])
    check(m)
    check(!m.recalled && m.revision === expected, 'outdated', 409)
    check(m.modifyMs > 0, 'windowClosed', 403)
    const recalled = action === 'recall'
    let body = ''
    if (!recalled) {
      check(m.kind !== 'sticker', 'invalid', 400)
      if (r.kind === 'public') {
        const text = z.string().trim().max(8000).parse(b.text)
        check(text || m.kind === 'image', 'invalid', 400)
        const key = publicKey(room)
        const value = await open(key, m.body, aad(m))
        body = await seal(key, { ...value, text }, aad(m))
      } else {
        body = z.string().base64().min(40).max(64000).parse(b.body)
      }
    }
    // Keep the original fingerprint so a delayed send retry cannot restore old content.
    // Recheck at the write, even if the deadline passed while preparing the ciphertext.
    const result = await q(
      `UPDATE messages SET body=? WHERE id=? AND sent<=NOW(3) AND NOW(3)<sent + ${modifyWindow}`,
      [body, m.id],
    )
    check(result.affectedRows === 1, 'windowClosed', 403)
    if (recalled) await q('DELETE FROM media WHERE messageId=?', [m.id])
    const [next] = await q(
      'SELECT CAST(COALESCE(MAX(revision),0)+1 AS UNSIGNED) revision FROM message_changes WHERE room=?',
      [room],
    )
    await q(
      'INSERT INTO message_changes (room,seq,revision,recalled) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE revision=?, recalled=?',
      [room, seq, next.revision, recalled, next.revision, recalled],
    )
    const users = await q("SELECT uid FROM members WHERE room=? AND role<>'invited'", [room])
    return { revision: next.revision, notify: users.map((x) => x.uid) }
  })
}
export async function history(uid, b) {
  const room = uuid.parse(b.room),
    r = await access(sql, room, uid)
  // Resolve off-page replies under exactly the same visibility rules as ordinary history.
  let list
  if (b.sinceRevision !== undefined) {
    list = await sql(cols + visible + ' AND c.revision>? ORDER BY c.revision LIMIT 50', [
      uid,
      room,
      z.int().nonnegative().parse(b.sinceRevision),
    ])
  } else if (b.seqs !== undefined) {
    const seqs = z.array(pos).min(1).max(50).parse(b.seqs)
    list = await sql(
      cols + visible + ' AND a.seq IN (' + seqs.map(() => '?').join(',') + ') ORDER BY a.seq',
      [uid, room, ...seqs],
    )
  } else {
    const after = b.after !== undefined
    const cursor = after ? z.int().nonnegative().parse(b.after) : pos.parse(b.before ?? r.seq + 1)
    list = await sql(
      cols +
        visible +
        (after ? ' AND a.seq>? ORDER BY a.seq' : ' AND a.seq<? ORDER BY a.seq DESC') +
        ' LIMIT 50',
      [uid, room, cursor],
    )
    if (!after) list.reverse()
  }
  for (const m of list) {
    if (m.recalled) m.body = null
    else if (r.kind === 'public') {
      try {
        m.body = await open(publicKey(room), m.body, aad(m))
      } catch {
        m.body = null
      }
    }
  }
  return { list, latest: r.seq, epoch: r.epoch, first: r.firstSeq }
}
export async function attachment(uid, b, req) {
  const [row] = await sql(
    'SELECT f.' +
      (b.full ? 'fullImage' : 'thumb') +
      ' data FROM messages a JOIN media f ON f.messageId=a.id JOIN members m ON m.room=a.room WHERE m.uid=? AND a.id=? AND a.seq>=m.firstSeq AND m.role<>?',
    [uid, pos.parse(b.id), 'invited'],
  )
  check(row)
  // Fastify sends Buffers as application/octet-stream. Keep JSON for older clients.
  if (req?.headers.accept === 'application/octet-stream') return row.data
  return { data: row.data.toString('base64') }
}
export async function read(uid, b) {
  const room = uuid.parse(b.room)
  const r = await access(sql, room, uid),
    seq = pos.parse(b.seq)
  check(seq <= r.seq)
  const result = await sql(
    'UPDATE members SET readSeq=? WHERE room=? AND uid=? AND readSeq<? AND firstSeq<=?',
    [seq, room, uid, seq, seq],
  )
  const users = result.affectedRows
    ? await sql("SELECT uid FROM members WHERE room=? AND role<>'invited'", [room])
    : []
  return { notify: users.map((x) => x.uid) }
}
const norm = (s) => s.normalize('NFKC').toLowerCase()
export async function search(uid, b) {
  const room = uuid.parse(b.room),
    r = await access(sql, room, uid)
  const word = norm(z.string().trim().min(1).max(150).parse(b.word))
  const args = [uid, room, pos.parse(b.before ?? r.seq + 1)]
  let query = cols + visible + ' AND a.seq<? AND COALESCE(c.recalled,0)=0'
  if (b.sender) {
    query += ' AND u.username=?'
    args.push(z.string().max(32).parse(b.sender))
  }
  for (const [date, op] of [
    [b.start, '>='],
    [b.end, '<'],
  ])
    if (date) {
      query += ' AND a.sent' + op + '?'
      args.push(new Date(z.iso.datetime().parse(date)))
    }
  const list = await sql(query + ' ORDER BY a.seq DESC LIMIT 200', args)
  const keys = new Map(),
    hits = []
  let failed = 0
  try {
    if (r.kind !== 'public') {
      const es = await sql('SELECT epoch,commitment FROM envelopes WHERE uid=? AND room=?', [
        uid,
        room,
      ])
      for (const { epoch, commitment } of es) {
        if (!b.keys?.[epoch]) continue
        const key = un64(bin(32).parse(b.keys[epoch]))
        check((await digest(key)) === commitment, 'badKey')
        keys.set(epoch, key)
      }
    }
    for (const m of list) {
      const key = r.kind === 'public' ? publicKey(room) : keys.get(m.epoch)
      check(key, 'changed', 409)
      try {
        const value = await open(key, m.body, aad(m))
        const { text } = value
        if (r.kind === 'public') m.body = value
        if (typeof text === 'string' && norm(text).includes(word)) hits.push(m)
      } catch {
        failed++
      }
    }
    return { hits, before: list.length === 200 ? list.at(-1).seq : null, failed }
  } finally {
    for (const key of keys.values()) key.fill(0)
    delete b.keys
  }
}
