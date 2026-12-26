import 'fake-indexeddb/auto'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { STORAGE_PREFIX, StaleWriteError, VaultChangedError, WrongKeyError } from '../src/contract'
import type { DateKey, Entry, Vault, VaultHeader } from '../src/contract'
import { merge } from '../src/archive'
import { createJournal } from '../src/journal'
import { openStore } from '../src/store'
import { createVault, rewrapPassphrase, unlock } from '../src/vault'
import { damageRow, makeV1, rawRows } from './v1'

const FAST = { algo: 'argon2id', m: 256, t: 1, p: 1 } as const
const PW = 'long enough to test'

let n = 0
const fresh = () => STORAGE_PREFIX + 'sealed-' + n++
const day = (s: string) => s as DateKey

const V1: Entry[] = [
  { date: day('2024-02-29'), body: 'leap day\r\nwith a windows line end', createdAt: 10, updatedAt: 20 },
  { date: day('2025-12-22'), body: '下雨了。🌧️', createdAt: 30, updatedAt: 40 },
  { date: day('2026-12-21'), body: '', createdAt: 50, updatedAt: 60 },
  { date: day('2026-12-22'), body: '  indented\n\n', createdAt: 70, updatedAt: 80 },
]

let header: VaultHeader
let vault: Vault

beforeAll(async () => {
  header = (await createVault(PW, 1, FAST)).header
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function v1() {
  const name = fresh()
  await makeV1(name, V1)
  return name
}

async function sealedStore(name?: string) {
  const at = name ?? (await v1())
  const store = await openStore(at)
  vault = await unlock(header, PW)
  await store.seal(header, vault)
  return { name: at, store }
}

async function reopen(name: string, secret = PW) {
  const store = await openStore(name)
  const h = await store.header()
  if (!h) throw new Error('no header')
  store.use(h, await unlock(h, secret))
  return store
}

const isSealed = (raw: Awaited<ReturnType<typeof rawRows>>) => raw.rows.every(r => typeof r.body !== 'string')
const text = (v: unknown) => JSON.stringify(v)

describe('a version 1 database', () => {
  test('opens with every entry unchanged', async () => {
    const name = await v1()
    const store = await openStore(name)
    expect(await store.all()).toEqual(V1)
    expect(await store.header()).toBeUndefined()
    expect((await rawRows(name)).rows).toEqual(V1)
  })

  test('is encrypted, reopened with the password, and decrypted again without losing a byte', async () => {
    const { name } = await sealedStore()
    const raw = await rawRows(name)
    expect(isSealed(raw)).toBe(true)
    for (const e of V1.filter(e => e.body)) expect(text(raw)).not.toContain(text(e.body).slice(1, -1))

    const store = await reopen(name)
    expect(await store.all()).toEqual(V1)
    expect(await store.get(day('2025-12-22'))).toEqual(V1[1])

    await store.unseal()
    expect(await rawRows(name)).toEqual({ rows: V1, header: undefined })
    expect(await (await openStore(name)).all()).toEqual(V1)
  })

  test('an empty one can be encrypted too', async () => {
    const name = fresh()
    await makeV1(name, [])
    const { store } = await sealedStore(name)
    await store.put(V1[1] as Entry, undefined)
    expect(await (await reopen(name)).all()).toEqual([V1[1]])
  })
})

describe('a conversion that fails', () => {
  const cases: [string, () => void][] = [
    [
      'a write throws halfway',
      () => {
        const real = IDBObjectStore.prototype.put
        let left = 2
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
          if (left-- === 0) throw new DOMException('disk trouble', 'UnknownError')
          return real.apply(this, args)
        })
      },
    ],
    [
      'the browser aborts the transaction after the writes were queued',
      () => {
        const real = IDBObjectStore.prototype.put
        let left = 3
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
          const req = real.apply(this, args)
          if (left-- === 0) this.transaction.abort()
          return req
        })
      },
    ],
    [
      'the header cannot be written',
      () => {
        const real = IDBObjectStore.prototype.put
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
          if (this.name === 'meta') throw new DOMException('full', 'QuotaExceededError')
          return real.apply(this, args)
        })
      },
    ],
  ]

  test.each(cases)('leaves the plain diary alone when %s', async (_, breakIt) => {
    const name = await v1()
    const store = await openStore(name)
    breakIt()
    await expect(store.seal(header, await unlock(header, PW))).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await rawRows(name)).toEqual({ rows: V1, header: undefined })
    expect(await store.all()).toEqual(V1)
    await store.put({ ...(V1[3] as Entry), body: 'still writable', updatedAt: 90 }, 80)
    expect((await store.get(day('2026-12-22')))?.body).toBe('still writable')
  })

  test.each(cases.slice(0, 2))('leaves the encrypted diary readable when %s while turning it off', async (_, breakIt) => {
    const { name, store } = await sealedStore()
    breakIt()
    await expect(store.unseal()).rejects.toThrow()
    vi.restoreAllMocks()
    expect(isSealed(await rawRows(name))).toBe(true)
    expect(await store.all()).toEqual(V1)
    expect(await (await reopen(name)).all()).toEqual(V1)
  })

  test('nothing is written when an encrypted row does not read back the same', async () => {
    const name = await v1()
    const store = await openStore(name)
    const good = await unlock(header, PW)
    const broken: Vault = { ...good, decrypt: async () => 'something else' }
    await expect(store.seal(header, broken)).rejects.toThrow('read-back')
    expect(await rawRows(name)).toEqual({ rows: V1, header: undefined })
  })

  test('a save from another window during the conversion stops it', async () => {
    const name = await v1()
    const store = await openStore(name)
    const other = await openStore(name)
    const good = await unlock(header, PW)
    const late = { ...(V1[3] as Entry), body: 'typed meanwhile', updatedAt: 99 }
    const slow: Vault = {
      ...good,
      async decrypt(d, b) {
        if (d === V1[0]?.date) await other.put(late, 80)
        return good.decrypt(d, b)
      },
    }
    await expect(store.seal(header, slow)).rejects.toBeInstanceOf(StaleWriteError)
    expect(await store.all()).toEqual([...V1.slice(0, 3), late])
    expect(await store.header()).toBeUndefined()
  })
})

describe('windows that missed the switch', () => {
  test('one still in plain text cannot write into an encrypted diary', async () => {
    const name = await v1()
    const other = await openStore(name)
    await other.all()
    await sealedStore(name)
    await expect(other.put({ ...(V1[3] as Entry), body: 'plain', updatedAt: 99 }, 80)).rejects.toBeInstanceOf(VaultChangedError)
    await expect(other.putAll([{ ...(V1[0] as Entry), body: 'plain' }], V1)).rejects.toBeInstanceOf(VaultChangedError)
    await expect(other.all()).rejects.toBeInstanceOf(VaultChangedError)
    expect(isSealed(await rawRows(name))).toBe(true)
  })

  test('one with a key cannot write ciphertext into a diary that is plain again', async () => {
    const { name, store } = await sealedStore()
    const other = await reopen(name)
    await store.unseal()
    await expect(other.put({ ...(V1[3] as Entry), body: 'x', updatedAt: 99 }, 80)).rejects.toBeInstanceOf(VaultChangedError)
    expect((await rawRows(name)).rows).toEqual(V1)
  })

  test('one that is unlocked keeps working after a password change', async () => {
    const { name, store } = await sealedStore()
    const other = await reopen(name)
    await store.rewrap(await rewrapPassphrase(header, PW, 'another password', FAST))
    await other.put({ ...(V1[3] as Entry), body: 'after', updatedAt: 99 }, 80)
    expect((await (await reopen(name, 'another password')).get(day('2026-12-22')))?.body).toBe('after')
    await expect(reopen(name)).rejects.toBeInstanceOf(WrongKeyError)
  })
})

describe('working on an encrypted diary', () => {
  test('saves, merges and imports go in as ciphertext and come back as text', async () => {
    const { name, store } = await sealedStore()
    const j = createJournal(store, merge)
    await j.refresh()
    await j.save(day('2026-12-22'), 'a new line', 200)
    await j.importMerge([{ date: day('2026-01-01'), body: 'from a backup', createdAt: 1, updatedAt: 1 }])
    const raw = await rawRows(name)
    expect(isSealed(raw)).toBe(true)
    expect(text(raw)).not.toContain('from a backup')

    const back = createJournal(await reopen(name), merge)
    await back.refresh()
    expect(back.get(day('2026-12-22'))?.body).toBe('a new line')
    expect(back.get(day('2026-01-01'))?.body).toBe('from a backup')
    expect(back.dates()).toHaveLength(4)
  })

  test('two unlocked windows merge like they do in plain text', async () => {
    const { name, store } = await sealedStore()
    const a = createJournal(store, merge)
    const b = createJournal(await reopen(name), merge)
    await Promise.all([a.refresh(), b.refresh()])
    await a.save(day('2025-12-22'), 'from a', 300)
    await b.save(day('2025-12-22'), 'from b', 400)
    expect(b.get(day('2025-12-22'))?.body).toContain('from a')
    expect(b.get(day('2025-12-22'))?.body).toContain('from b')
  })

  test('a store that forgot its key reads nothing', async () => {
    const { store } = await sealedStore()
    store.forget()
    await expect(store.all()).rejects.toBeInstanceOf(VaultChangedError)
  })
})

describe('a damaged row', () => {
  async function damage() {
    const { name, store } = await sealedStore()
    await damageRow(name, '2025-12-22')
    return { name, store, before: (await rawRows(name)).rows }
  }

  test('is reported, hides nothing else and is never overwritten by a save', async () => {
    const { name, store, before } = await damage()
    const j = createJournal(store, merge)
    await j.refresh()
    expect(store.damaged()).toEqual(['2025-12-22'])
    expect(j.get(day('2024-02-29'))?.body).toBe(V1[0]?.body)
    await expect(j.save(day('2025-12-22'), 'over it', 500)).rejects.toBeInstanceOf(WrongKeyError)
    expect((await rawRows(name)).rows).toEqual(before)
  })

  test('blocks turning encryption off, which would drop it', async () => {
    const { name, store, before } = await damage()
    await expect(store.unseal()).rejects.toBeInstanceOf(WrongKeyError)
    expect((await rawRows(name)).rows).toEqual(before)
  })

  test('is left alone by an unrelated import and restored by a backup that has the day', async () => {
    const { store } = await damage()
    const j = createJournal(store, merge)
    await j.refresh()
    await j.importMerge([{ date: day('2026-01-01'), body: 'unrelated', createdAt: 1, updatedAt: 1 }])
    await j.refresh()
    expect(store.damaged()).toEqual(['2025-12-22'])
    await j.importMerge([V1[1] as Entry])
    await j.refresh()
    expect(store.damaged()).toEqual([])
    expect(j.get(day('2025-12-22'))?.body).toBe(V1[1]?.body)
  })
})
