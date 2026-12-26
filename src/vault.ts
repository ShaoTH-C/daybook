import { argon2id } from 'hash-wasm'
import { LockedError, VAULT_FORMAT, VaultFormatError, WrongKeyError } from './contract'
import type {
  DateKey,
  KdfParams,
  Vault,
  VaultHeader,
  WrappedKey,
} from './contract'

type Argon2Params = Extract<KdfParams, { algo: 'argon2id' }>

export const DEFAULT_ARGON2: Argon2Params = { algo: 'argon2id', m: 65536, t: 3, p: 1 }

const subtle = globalThis.crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', { fatal: true })

// WebCrypto's types reject Uint8Array<ArrayBufferLike>
const rand = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)))

function te(s: string): Uint8Array<ArrayBuffer> {
  const src = enc.encode(s)
  const u = new Uint8Array(new ArrayBuffer(src.length))
  u.set(src)
  return u
}

const aad = (date: DateKey) => te(`daybook:${VAULT_FORMAT}:${date}`)

function toB64(u: Uint8Array): string {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const u = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function decodeBase32(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  const u = new Uint8Array(new ArrayBuffer(out.length))
  u.set(out)
  return u
}

export const formatRecoveryCode = (code: string) => (code.match(/.{1,4}/g) ?? []).join('-')

async function argonRaw(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  p: Argon2Params,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await argon2id({
      password: passphrase,
      salt,
      parallelism: p.p,
      iterations: p.t,
      memorySize: p.m,
      hashLength: 32,
      outputType: 'binary',
    }),
  )
}

const importAes = (raw: Uint8Array<ArrayBuffer>, usages: KeyUsage[]) =>
  subtle.importKey('raw', raw, 'AES-GCM', false, usages)

async function recoveryKek(
  codeBytes: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const base = await subtle.importKey('raw', codeBytes, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te('daybook-recovery') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  )
}

async function wrap(kek: CryptoKey, dekBytes: Uint8Array<ArrayBuffer>): Promise<{ iv: string; ct: string }> {
  const iv = rand(12)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, kek, dekBytes))
  return { iv: toB64(iv), ct: toB64(ct) }
}

async function unwrap(kek: CryptoKey, w: WrappedKey): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const raw = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(w.iv) }, kek, fromB64(w.ct))
    return new Uint8Array(raw)
  } catch {
    throw new WrongKeyError('wrong key or corrupt vault')
  }
}

function makeVault(dek: CryptoKey): Vault {
  let key: CryptoKey | null = dek
  return {
    async encrypt(date, body) {
      if (!key) throw new LockedError()
      const iv = rand(12)
      const ct = new Uint8Array(
        await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(date) }, key, te(body)),
      )
      return { iv: toB64(iv), ct: toB64(ct) }
    },
    async decrypt(date, body) {
      if (!key) throw new LockedError()
      try {
        const pt = await subtle.decrypt(
          { name: 'AES-GCM', iv: fromB64(body.iv), additionalData: aad(date) },
          key,
          fromB64(body.ct),
        )
        return dec.decode(pt)
      } catch {
        throw new WrongKeyError('wrong key or corrupt entry')
      }
    },
    locked: () => key === null,
    lock: () => {
      key = null
    },
  }
}

const normal = (passphrase: string) => passphrase.normalize('NFKC')

export async function createVault(
  passphrase: string,
  now: number,
  params: Argon2Params = DEFAULT_ARGON2,
): Promise<{ header: VaultHeader; recoveryCode: string; vault: Vault }> {
  const dekBytes = rand(32)
  const codeBytes = rand(32)
  const rSalt = rand(16)
  const wr = await wrap(await recoveryKek(codeBytes, rSalt, ['encrypt', 'decrypt']), dekBytes)
  const header: VaultHeader = {
    id: toB64(rand(16)),
    format: VAULT_FORMAT,
    createdAt: now,
    passphrase: await wrapWithPassphrase(passphrase, dekBytes, params),
    recovery: { kdf: { algo: 'hkdf' }, salt: toB64(rSalt), iv: wr.iv, ct: wr.ct },
  }
  const dek = await importAes(dekBytes, ['encrypt', 'decrypt'])
  dekBytes.fill(0)
  return { header, recoveryCode: encodeBase32(codeBytes), vault: makeVault(dek) }
}

async function wrapWithPassphrase(
  passphrase: string,
  dekBytes: Uint8Array<ArrayBuffer>,
  params: Argon2Params,
): Promise<WrappedKey> {
  const salt = rand(16)
  const kek = await importAes(await argonRaw(normal(passphrase), salt, params), ['encrypt', 'decrypt'])
  const w = await wrap(kek, dekBytes)
  return { kdf: params, salt: toB64(salt), iv: w.iv, ct: w.ct }
}

async function dekFromPassphrase(header: VaultHeader, passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  const w = header.passphrase
  if (w.kdf.algo !== 'argon2id') throw new VaultFormatError('passphrase wrapper is not argon2id')
  const kek = await importAes(await argonRaw(normal(passphrase), fromB64(w.salt), w.kdf), ['encrypt', 'decrypt'])
  return unwrap(kek, w)
}

async function dekFromRecovery(header: VaultHeader, recoveryCode: string): Promise<Uint8Array<ArrayBuffer>> {
  const w = header.recovery
  if (!w || w.kdf.algo !== 'hkdf') throw new VaultFormatError('no recovery key on this vault')
  return unwrap(await recoveryKek(decodeBase32(recoveryCode), fromB64(w.salt), ['encrypt', 'decrypt']), w)
}

const RECOVERY_CHARS = 52 // 32 bytes in base32
const looksLikeCode = (s: string) => {
  const c = s.replace(/[\s-]/g, '')
  return c.length === RECOVERY_CHARS && /^[A-Za-z2-7]+$/.test(c)
}

async function openDek(header: VaultHeader, secret: string): Promise<Uint8Array<ArrayBuffer>> {
  if (header.format !== VAULT_FORMAT) throw new VaultFormatError(`unsupported vault format ${header.format}`)
  if (header.recovery && looksLikeCode(secret)) {
    try {
      return await dekFromRecovery(header, secret)
    } catch (e) {
      if (!(e instanceof WrongKeyError)) throw e // may still be a passphrase of that length
    }
  }
  return dekFromPassphrase(header, secret)
}

export async function unlock(header: VaultHeader, secret: string): Promise<Vault> {
  const dekBytes = await openDek(header, secret)
  const dek = await importAes(dekBytes, ['encrypt', 'decrypt'])
  dekBytes.fill(0)
  return makeVault(dek)
}

export async function rewrapPassphrase(
  header: VaultHeader,
  secret: string,
  newPassphrase: string,
  params: Argon2Params = DEFAULT_ARGON2,
): Promise<VaultHeader> {
  const dekBytes = await openDek(header, secret)
  const next = { ...header, passphrase: await wrapWithPassphrase(newPassphrase, dekBytes, params) }
  dekBytes.fill(0)
  return next
}
