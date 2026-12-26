// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  LockedError,
  VaultFormatError,
  WrongKeyError,
  type DateKey,
  type KdfParams,
} from '../src/contract'
import {
  createVault,
  decodeBase32,
  encodeBase32,
  formatRecoveryCode,
  rewrapPassphrase,
  unlock,
} from '../src/vault'

const FAST: Extract<KdfParams, { algo: 'argon2id' }> = { algo: 'argon2id', m: 8192, t: 1, p: 1 }
const NOW = 1_760_000_000_000
const d = (s: string) => s as DateKey
const PW = 'correct horse battery staple'

describe('vault round-trips', () => {
  it('create, encrypt, then unlock with the passphrase and decrypt', async () => {
    const { header, vault } = await createVault(PW, NOW, FAST)
    const body = 'rain all day'
    const enc = await vault.encrypt(d('2026-10-11'), body)

    const reopened = await unlock(header, PW)
    expect(await reopened.decrypt(d('2026-10-11'), enc)).toBe(body)
  })

  it('handles unicode, emoji and empty bodies', async () => {
    const { vault } = await createVault(PW, NOW, FAST)
    for (const body of ['', '今天下雨了。', 'mixed 中英 🌧️🗝️\nsecond line', ' '.repeat(5)]) {
      const enc = await vault.encrypt(d('2026-01-01'), body)
      expect(await vault.decrypt(d('2026-01-01'), enc)).toBe(body)
    }
  })

  it('uses a fresh IV each time, so the same body encrypts to different ciphertext', async () => {
    const { vault } = await createVault(PW, NOW, FAST)
    const a = await vault.encrypt(d('2026-01-01'), 'same')
    const b = await vault.encrypt(d('2026-01-01'), 'same')
    expect(a.ct).not.toBe(b.ct)
    expect(a.iv).not.toBe(b.iv)
  })
})

describe('wrong keys and tampering', () => {
  it('rejects a wrong passphrase', async () => {
    const { header } = await createVault(PW, NOW, FAST)
    await expect(unlock(header, 'nope')).rejects.toBeInstanceOf(WrongKeyError)
  })

  it('binds ciphertext to its date (AAD): decrypting under another date fails', async () => {
    const { vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'secret')
    await expect(vault.decrypt(d('2026-10-12'), enc)).rejects.toBeInstanceOf(WrongKeyError)
  })

  it('detects a tampered ciphertext byte', async () => {
    const { vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'secret')
    const flipped = { ...enc, ct: enc.ct.slice(0, -2) + (enc.ct.endsWith('A') ? 'B' : 'A') + enc.ct.slice(-1) }
    await expect(vault.decrypt(d('2026-10-11'), flipped)).rejects.toBeInstanceOf(WrongKeyError)
  })
})

describe('recovery key', () => {
  it('a passphrase that looks like a recovery code still works as a passphrase', async () => {
    const looksLikeOne = 'a'.repeat(52)
    const { header } = await createVault(looksLikeOne, NOW, FAST)
    expect((await unlock(header, looksLikeOne)).locked()).toBe(false)
  })

  it('unlocks with the recovery code, including the formatted (hyphenated) form', async () => {
    const { header, recoveryCode, vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'from recovery')

    const byCode = await unlock(header, recoveryCode)
    expect(await byCode.decrypt(d('2026-10-11'), enc)).toBe('from recovery')

    const byFormatted = await unlock(header, formatRecoveryCode(recoveryCode))
    expect(await byFormatted.decrypt(d('2026-10-11'), enc)).toBe('from recovery')
  })

  it('rejects a wrong recovery code', async () => {
    const { header } = await createVault(PW, NOW, FAST)
    await expect(unlock(header, 'AAAA2222BBBB3333')).rejects.toBeInstanceOf(WrongKeyError)
  })
})

describe('change passphrase', () => {
  it('works with the recovery code in place of a forgotten passphrase', async () => {
    const { header, recoveryCode, vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'still here')
    const next = await rewrapPassphrase(header, formatRecoveryCode(recoveryCode), 'remembered this time', FAST)
    expect(next.id).toBe(header.id)
    expect(await (await unlock(next, 'remembered this time')).decrypt(d('2026-10-11'), enc)).toBe('still here')
  })

  it('re-wraps the DEK: new passphrase works, old fails, entries still decrypt, recovery still works', async () => {
    const { header, recoveryCode, vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'kept across rewrap')

    const next = await rewrapPassphrase(header, PW, 'a brand new long passphrase', FAST)

    await expect(unlock(next, PW)).rejects.toBeInstanceOf(WrongKeyError)
    const reopened = await unlock(next, 'a brand new long passphrase')
    expect(await reopened.decrypt(d('2026-10-11'), enc)).toBe('kept across rewrap')

    const byRecovery = await unlock(next, recoveryCode)
    expect(await byRecovery.decrypt(d('2026-10-11'), enc)).toBe('kept across rewrap')
  })

  it('rejects rewrap with the wrong old passphrase', async () => {
    const { header } = await createVault(PW, NOW, FAST)
    await expect(rewrapPassphrase(header, 'wrong', 'whatever else', FAST)).rejects.toBeInstanceOf(WrongKeyError)
  })
})

describe('locking', () => {
  it('throws LockedError after lock()', async () => {
    const { vault } = await createVault(PW, NOW, FAST)
    const enc = await vault.encrypt(d('2026-10-11'), 'x')
    expect(vault.locked()).toBe(false)
    vault.lock()
    expect(vault.locked()).toBe(true)
    await expect(vault.encrypt(d('2026-10-11'), 'y')).rejects.toBeInstanceOf(LockedError)
    await expect(vault.decrypt(d('2026-10-11'), enc)).rejects.toBeInstanceOf(LockedError)
  })
})

describe('base32', () => {
  it('round-trips random bytes', () => {
    for (let i = 0; i < 20; i++) {
      const bytes = crypto.getRandomValues(new Uint8Array(32))
      expect([...decodeBase32(encodeBase32(bytes))]).toEqual([...bytes])
    }
  })

  it('decode ignores spaces, hyphens and case', () => {
    const code = encodeBase32(crypto.getRandomValues(new Uint8Array(32)))
    const messy = formatRecoveryCode(code).toLowerCase().replace(/-/g, ' ')
    expect([...decodeBase32(messy)]).toEqual([...decodeBase32(code)])
  })
})

describe('passphrase characters', () => {
  it('composed and decomposed forms are the same passphrase', async () => {
    const { header } = await createVault('caf\u00e9 au lait', NOW, FAST)
    expect((await unlock(header, 'cafe\u0301 au lait')).locked()).toBe(false)
  })
})

describe('format guard', () => {
  it('refuses an unknown vault format', async () => {
    const { header } = await createVault(PW, NOW, FAST)
    const future = { ...header, format: 999 }
    await expect(unlock(future, PW)).rejects.toBeInstanceOf(VaultFormatError)
  })
})
