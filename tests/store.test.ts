import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { STORAGE_PREFIX, StaleWriteError } from '../src/contract'
import type { DateKey, Entry } from '../src/contract'
import { openStore } from '../src/store'

let n = 0
const fresh = () => STORAGE_PREFIX + 'test-' + n++

const entry = (date: string, body: string, updatedAt = 1, createdAt = 1): Entry => ({
  date: date as DateKey,
  body,
  createdAt,
  updatedAt,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('put / get', () => {
  test('a put entry comes back from get', async () => {
    const s = await openStore(fresh())
    const e = entry('2026-09-27', '今天')
    await s.put(e, undefined)
    expect(await s.get(e.date)).toEqual(e)
  })

  test('get of a missing date is undefined', async () => {
    const s = await openStore(fresh())
    expect(await s.get('2026-01-01' as DateKey)).toBeUndefined()
  })

  test('put with the stored updatedAt overwrites', async () => {
    const s = await openStore(fresh())
    await s.put(entry('2026-09-27', 'a', 1), undefined)
    await s.put(entry('2026-09-27', 'ab', 2), 1)
    expect((await s.get('2026-09-27' as DateKey))?.body).toBe('ab')
  })

  test('put with a wrong expected updatedAt rejects and leaves the record alone', async () => {
    const s = await openStore(fresh())
    const first = entry('2026-09-27', 'mine', 5)
    await s.put(first, undefined)
    await expect(s.put(entry('2026-09-27', 'theirs', 9), 4)).rejects.toBeInstanceOf(StaleWriteError)
    expect(await s.get(first.date)).toEqual(first)
  })

  test('put expecting absence rejects when a record exists', async () => {
    const s = await openStore(fresh())
    await s.put(entry('2026-09-27', 'there', 3), undefined)
    await expect(s.put(entry('2026-09-27', 'new', 4), undefined)).rejects.toBeInstanceOf(StaleWriteError)
    expect((await s.get('2026-09-27' as DateKey))?.body).toBe('there')
  })

  test('put expecting a record rejects when there is none', async () => {
    const s = await openStore(fresh())
    await expect(s.put(entry('2026-09-27', 'x', 2), 1)).rejects.toBeInstanceOf(StaleWriteError)
    expect(await s.get('2026-09-27' as DateKey)).toBeUndefined()
  })

  test('the store still works after a stale write', async () => {
    const s = await openStore(fresh())
    await s.put(entry('2026-09-27', 'a', 1), undefined)
    await expect(s.put(entry('2026-09-27', 'b', 2), 7)).rejects.toBeInstanceOf(StaleWriteError)
    await s.put(entry('2026-09-27', 'c', 3), 1)
    expect((await s.get('2026-09-27' as DateKey))?.body).toBe('c')
  })
})

describe('all', () => {
  test('returns every record ascending by date regardless of insert order', async () => {
    const s = await openStore(fresh())
    for (const d of ['2026-03-01', '2024-12-31', '2026-02-28', '2025-01-01']) {
      await s.put(entry(d, d), undefined)
    }
    expect((await s.all()).map((e) => e.date)).toEqual(['2024-12-31', '2025-01-01', '2026-02-28', '2026-03-01'])
  })

  test('keeps cleared records', async () => {
    const s = await openStore(fresh())
    await s.put(entry('2026-09-27', ''), undefined)
    expect(await s.all()).toHaveLength(1)
  })

  test('is empty for a new database', async () => {
    const s = await openStore(fresh())
    expect(await s.all()).toEqual([])
  })
})

describe('putAll', () => {
  test('writes new and changed entries and leaves the others in place', async () => {
    const s = await openStore(fresh())
    const kept = entry('2026-01-01', 'old')
    const was = entry('2026-01-02', 'old too')
    await s.put(kept, undefined)
    await s.put(was, undefined)
    const next = [kept, entry('2026-01-02', 'new', 4), entry('2026-01-03', '', 5)]
    await s.putAll(next, [kept, was])
    expect(await s.all()).toEqual(next)
  })

  test('never deletes: a day missing from the list stays', async () => {
    const s = await openStore(fresh())
    const a = entry('2026-01-01', 'a')
    await s.put(a, undefined)
    await s.putAll([], [a])
    expect(await s.all()).toEqual([a])
  })

  test('is committed once it resolves: a second connection sees it', async () => {
    const name = fresh()
    const s = await openStore(name)
    await s.putAll([entry('2026-05-05', 'x')], [])
    const other = await openStore(name)
    expect(await other.all()).toEqual([entry('2026-05-05', 'x')])
  })

  test('rejects and writes nothing when a row changed since it was read', async () => {
    const s = await openStore(fresh())
    const a = entry('2026-01-01', 'a', 1)
    await s.put(a, undefined)
    const seen = await s.all()
    await s.put(entry('2026-01-01', 'ab', 2), 1)
    await expect(s.putAll([entry('2026-01-02', 'new')], seen)).rejects.toBeInstanceOf(StaleWriteError)
    expect(await s.all()).toEqual([entry('2026-01-01', 'ab', 2)])
  })

  test('rejects when a day appeared since it was read', async () => {
    const s = await openStore(fresh())
    await s.put(entry('2026-01-01', 'a'), undefined)
    await expect(s.putAll([entry('2026-01-01', 'mine', 9)], [])).rejects.toBeInstanceOf(StaleWriteError)
    expect((await s.get('2026-01-01' as DateKey))?.body).toBe('a')
  })

  test('a bad record rolls back everything', async () => {
    const s = await openStore(fresh())
    const kept = entry('2026-01-01', 'keep me')
    await s.put(kept, undefined)
    const bad = { body: 'no date', createdAt: 1, updatedAt: 1 } as unknown as Entry
    await expect(s.putAll([entry('2026-02-02', 'fine'), bad], [kept])).rejects.toThrow()
    expect(await s.all()).toEqual([kept])
  })
})

describe('persist', () => {
  test('is false when navigator.storage is absent', async () => {
    vi.stubGlobal('navigator', {})
    const s = await openStore(fresh())
    expect(await s.persist()).toBe(false)
  })

  test('passes through the browser answer', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { storage: { persist } })
    const s = await openStore(fresh())
    expect(await s.persist()).toBe(true)
    expect(persist).toHaveBeenCalledOnce()
  })

  test('is false instead of throwing when the browser rejects', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.reject(new Error('nope')) } })
    const s = await openStore(fresh())
    expect(await s.persist()).toBe(false)
  })
})

test('closes itself when another window upgrades the database', async () => {
  const name = fresh()
  const s = await openStore(name)
  await s.put(entry('2026-09-27', 'a'), undefined)
  const upgraded = await openDB(name, 3)
  expect(upgraded.version).toBe(3)
  upgraded.close()
  await expect(s.get('2026-09-27' as DateKey)).rejects.toThrow()
})
