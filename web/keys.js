import { argon2id } from 'hash-wasm'
import { CipherSuite, KemId, KdfId, AeadId } from 'hpke-js'
import { bytes, b64, un64, encode, seal, open, digest } from '../shared.js'
const suite = new CipherSuite({
  kem: KemId.DhkemX25519HkdfSha256,
  kdf: KdfId.HkdfSha256,
  aead: AeadId.Aes256Gcm,
})
const kem = suite.kem
const derive = (password, salt) =>
  argon2id({
    password,
    salt: un64(salt),
    memorySize: 65536,
    iterations: 3,
    parallelism: 1,
    hashLength: 32,
    outputType: 'binary',
  })
export async function protect(priv, pub, password) {
  const salt = b64(bytes(16)),
    recovery = bytes(32)
  const vault = {
    salt,
    passwordBox: await seal(await derive(password, salt), priv, 'vault1/' + pub),
    recoveryBox: await seal(recovery, priv, 'recover1/' + pub),
  }
  return { vault, recovery: b64(recovery) }
}
export async function identity(password) {
  const pair = await kem.generateKeyPair(),
    pub = b64(await kem.serializePublicKey(pair.publicKey)),
    priv = b64(await kem.serializePrivateKey(pair.privateKey))
  return { pub, priv, ...(await protect(priv, pub, password)) }
}
export async function unlock({ pub, vault }, pass, recover = false) {
  try {
    return recover
      ? await open(un64(pass.trim()), vault.recoveryBox, 'recover1/' + pub)
      : await open(await derive(pass, vault.salt), vault.passwordBox, 'vault1/' + pub)
  } catch {
    throw Error('badKey')
  }
}
const context = (room, epoch, user) => encode(JSON.stringify(['room1', room, epoch, user.id, user.pub]))
export async function distribute(room, epoch, users) {
  const key = bytes(32),
    boxes = []
  for (const user of users) {
    const recipientPublicKey = await kem.deserializePublicKey(un64(user.pub))
    const sender = await suite.createSenderContext({
      recipientPublicKey,
      info: context(room, epoch, user),
    })
    const ct = await sender.seal(key)
    boxes.push({
      uid: user.id,
      box: b64(new Uint8Array([...new Uint8Array(sender.enc), ...new Uint8Array(ct)])),
    })
  }
  return { boxes, commitment: await digest(key) }
}
export async function unwrap({ room, epoch, box, commitment }, user, priv) {
  const raw = un64(box)
  const recipient = await suite.createRecipientContext({
    recipientKey: await kem.deserializePrivateKey(un64(priv)),
    enc: raw.slice(0, 32),
    info: context(room, epoch, user),
  })
  const key = new Uint8Array(await recipient.open(raw.slice(32)))
  if ((await digest(key)) !== commitment) throw Error('badKey')
  return key
}
