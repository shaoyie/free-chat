import { z } from 'zod'
import { sql, transaction } from './db.js'
export const uuid = z.string().uuid().lowercase()
export const bin = (n) =>
  z
    .string()
    .base64()
    .refine((v) => Buffer.from(v, 'base64').length === n)
export function check(ok, message = 'denied', status = 403) {
  if (!ok) throw Object.assign(Error(message), { statusCode: status })
}
export const roster = (q, room) =>
  q(
    `SELECT u.id,u.username,u.display,u.pub,m.role,m.readSeq FROM members m JOIN users u ON m.uid=u.id WHERE m.room=?`,
    [room],
  )
export async function access(q, room, uid, allowInvite = false) {
  const [r] = await q(
    'SELECT r.*,m.role,m.firstSeq,m.readSeq FROM rooms r JOIN members m ON m.room=r.id WHERE r.id=? AND m.uid=?',
    [room, uid],
  )
  check(r && (allowInvite || r.role !== 'invited'))
  return r
}
export async function listing(uid) {
  return sql(
    `SELECT r.id,r.kind,r.about,r.updated,r.seq,r.epoch,m.firstSeq,m.readSeq,m.role,
 (SELECT CAST(COALESCE(MAX(c.revision),0) AS UNSIGNED) FROM message_changes c WHERE c.room=r.id) AS revision,
 IF(r.kind='direct',(SELECT u.display FROM members n JOIN users u ON u.id=n.uid WHERE n.room=r.id AND u.id<>m.uid LIMIT 1),r.name) AS name
 FROM members m JOIN rooms r ON r.id=m.room WHERE m.uid=? ORDER BY r.updated DESC`,
    [uid],
  )
}
export async function detail(uid, b) {
  const room = uuid.parse(b.room)
  return transaction(async (q) => {
    const r = await access(q, room, uid, true)
    const members = await roster(q, room)
    const envelopes = await q('SELECT * FROM envelopes WHERE uid=? AND room=?', [uid, room])
    return { room: r, members, envelopes }
  })
}
const boxes = z.object({
  commitment: bin(32),
  boxes: z.array(z.object({ uid: uuid, box: bin(80) })).max(500),
})
async function rotate(q, room, epoch, people, b) {
  const d = boxes.parse(b)
  const targets = new Set(people.map((p) => p.id))
  check(targets.size === d.boxes.length, 'changed', 409)
  for (const x of d.boxes) {
    check(targets.delete(x.uid), 'changed', 409)
    await q('INSERT INTO envelopes VALUES (?,?,?,?,?)', [room, epoch, x.uid, x.box, d.commitment])
  }
}
const title = z.string().trim().min(1).max(80)
export async function create(uid, b) {
  const room = uuid.parse(b.room),
    kind = z.enum(['public', 'private', 'direct']).parse(b.kind)
  const target = kind === 'direct' ? uuid.parse(b.target) : null
  check(target !== uid)
  const pair = target ? [uid, target].sort().join(':') : null
  const people = target ? [uid, target] : [uid]
  try {
    return await transaction(async (q) => {
      if (target) check((await q('SELECT id FROM users WHERE id=?', [target])).length)
      await q('INSERT INTO rooms (id,name,kind,pairId) VALUES (?,?,?,?)', [
        room,
        target ? '' : title.parse(b.name),
        kind,
        pair,
      ])
      for (const id of people)
        await q('INSERT INTO members VALUES (?,?,?,1,0)', [room, id, target ? 'member' : 'owner'])
      if (kind !== 'public')
        await rotate(
          q,
          room,
          1,
          people.map((id) => ({ id })),
          b,
        )
      return { id: room, notify: people }
    })
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY' && pair) {
      const [old] = await sql('SELECT id FROM rooms WHERE pairId=?', [pair])
      if (old) return old
    }
    throw e
  }
}
// Serializing membership and sends on the room row makes an epoch boundary atomic.
export async function manage(uid, b) {
  const room = uuid.parse(b.room),
    action = b.action
  const target = ['join', 'leave', 'decline'].includes(action)
    ? uid
    : b.target
      ? uuid.parse(b.target)
      : null
  return transaction(async (q) => {
    const [r] = await q('SELECT * FROM rooms WHERE id=? FOR UPDATE', [room])
    check(r && r.kind !== 'direct')
    const users = await roster(q, room),
      me = users.find((p) => p.id === uid),
      other = users.find((p) => p.id === target)
    const owner = me?.role === 'owner',
      admin = owner || me?.role === 'admin'
    const active = users.filter((p) => p.role !== 'invited')
    let next
    switch (action) {
      case 'edit':
        check(admin)
        await q('UPDATE rooms SET name=?,about=? WHERE id=?', [
          title.parse(b.name),
          z.string().max(400).parse(b.about),
          room,
        ])
        break
      case 'delete':
        check(owner)
        await q('DELETE FROM rooms WHERE id=?', [room])
        break
      case 'role': {
        check(owner && other && other !== me && other.role !== 'invited')
        const role = z.enum(['member', 'admin', 'owner']).parse(b.role)
        if (role === 'owner')
          await q("UPDATE members SET role='admin' WHERE room=? AND uid=?", [room, uid])
        await q('UPDATE members SET role=? WHERE room=? AND uid=?', [role, room, target])
        break
      }
      case 'invite':
        check(
          admin &&
            !other &&
            target &&
            users.length < 500 &&
            (await q('SELECT id FROM users WHERE id=?', [target])).length,
        )
        await q("INSERT INTO members VALUES (?,?,'invited',?,?)", [room, target, r.seq + 1, r.seq])
        break
      case 'join':
        check((me?.role === 'invited' || (!me && r.kind === 'public')) && active.length < 500)
        await q(
          "INSERT INTO members VALUES (?,?,'member',?,?) ON DUPLICATE KEY UPDATE role='member',firstSeq=?,readSeq=?",
          [room, uid, r.seq + 1, r.seq, r.seq + 1, r.seq],
        )
        next = [...active, { id: uid }]
        break
      case 'decline':
      case 'leave':
      case 'remove':
        check(
          other &&
            other.role !== 'owner' &&
            (action === 'decline'
              ? other.role === 'invited'
              : action === 'leave'
                ? other.role !== 'invited'
                : admin && other !== me && (owner || other.role !== 'admin')),
        )
        await q('DELETE FROM members WHERE room=? AND uid=?', [room, target])
        if (other.role !== 'invited') next = active.filter((p) => p.id !== target)
        break
      default:
        check(false)
    }
    if (next && r.kind === 'private') {
      check(r.epoch === b.epoch, 'changed', 409)
      await rotate(q, room, r.epoch + 1, next, b)
      await q('UPDATE rooms SET epoch=epoch+1 WHERE id=?', [room])
    }
    return { notify: [...new Set([...users.map((p) => p.id), target].filter(Boolean))] }
  })
}
