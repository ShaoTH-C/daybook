import { expect, test, vi } from 'vitest'
import type { DateKey } from '../src/contract'
import { createFuse, createSealedFuse } from '../src/fuse'
import { createVault, unlock } from '../src/vault'

const D = '2026-09-27' as DateKey
const KEY = 'daybook:draft'

function memory(): Storage {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, String(v))
    },
    removeItem: (k) => {
      m.delete(k)
    },
    clear: () => m.clear(),
  }
}

test('stores the draft as json under daybook:draft and reads it back', () => {
  const s = memory()
  const fuse = createFuse(s)
  fuse.write(D, '下雨了\n第二行', 1000)
  expect(JSON.parse(s.getItem(KEY) ?? '')).toEqual({ date: D, body: '下雨了\n第二行', at: 1000 })
  expect(fuse.read()).toEqual({ date: D, body: '下雨了\n第二行', at: 1000 })
})

test('a later write replaces the earlier draft', () => {
  const fuse = createFuse(memory())
  fuse.write(D, 'a', 1)
  fuse.write('2026-09-28' as DateKey, 'b', 2)
  expect(fuse.read()).toEqual({ date: '2026-09-28', body: 'b', at: 2 })
})

test('an empty body is still a draft', () => {
  const fuse = createFuse(memory())
  fuse.write(D, '', 5)
  expect(fuse.read()).toEqual({ date: D, body: '', at: 5 })
})

test('read is null when nothing is stored', () => {
  expect(createFuse(memory()).read()).toBeNull()
})

test('clear removes the draft', () => {
  const s = memory()
  const fuse = createFuse(s)
  fuse.write(D, 'a', 1)
  fuse.clear()
  expect(s.getItem(KEY)).toBeNull()
  expect(fuse.read()).toBeNull()
})

test('read is null for unparsable json', () => {
  const s = memory()
  s.setItem(KEY, '{"date":"2026-09-27","bo')
  expect(createFuse(s).read()).toBeNull()
})

test.each([
  ['null', 'null'],
  ['a string', '"hello"'],
  ['a number', '42'],
  ['missing at', '{"date":"2026-09-27","body":"x"}'],
  ['missing body', '{"date":"2026-09-27","at":1}'],
  ['at as a string', '{"date":"2026-09-27","body":"x","at":"1"}'],
  ['at as null', '{"date":"2026-09-27","body":"x","at":null}'],
  ['body as a number', '{"date":"2026-09-27","body":5,"at":1}'],
  ['an unpadded date', '{"date":"2026-9-27","body":"x","at":1}'],
  ['a date with a time', '{"date":"2026-09-27T00:00","body":"x","at":1}'],
  ['a day that does not exist', '{"date":"2026-02-31","body":"x","at":1}'],
  ['a month that does not exist', '{"date":"2026-13-01","body":"x","at":1}'],
  ['Feb 29 in a common year', '{"date":"2026-02-29","body":"x","at":1}'],
  ['an infinite at', '{"date":"2026-09-27","body":"x","at":1e999}'],
])('read is null for %s', (_, raw) => {
  const s = memory()
  s.setItem(KEY, raw)
  expect(createFuse(s).read()).toBeNull()
})

test('read accepts Feb 29 in a leap year', () => {
  const s = memory()
  s.setItem(KEY, '{"date":"2028-02-29","body":"x","at":1}')
  expect(createFuse(s).read()).toEqual({ date: '2028-02-29', body: 'x', at: 1 })
})

test('read returns only the draft fields', () => {
  const s = memory()
  s.setItem(KEY, '{"date":"2026-09-27","body":"x","at":1,"extra":true}')
  expect(createFuse(s).read()).toStrictEqual({ date: D, body: 'x', at: 1 })
})

test('read is null when the storage throws', () => {
  const s = memory()
  s.getItem = () => {
    throw new DOMException('corrupted', 'SecurityError')
  }
  expect(createFuse(s).read()).toBeNull()
})

test('a body of exactly 200000 chars is stored', () => {
  const fuse = createFuse(memory())
  const body = 'x'.repeat(200_000)
  fuse.write(D, body, 1)
  expect(fuse.read()?.body).toBe(body)
})

test('a body over 200000 chars is skipped and drops the older draft', () => {
  const s = memory()
  const fuse = createFuse(s)
  fuse.write(D, 'short', 1)
  fuse.write(D, 'x'.repeat(200_001), 2)
  expect(s.getItem(KEY)).toBeNull()
  expect(fuse.read()).toBeNull()
})

test('a storage that throws on write is ignored', () => {
  const s = memory()
  s.setItem = () => {
    throw new DOMException('full', 'QuotaExceededError')
  }
  const fuse = createFuse(s)
  expect(() => fuse.write(D, 'a', 1)).not.toThrow()
  expect(fuse.read()).toBeNull()
})

test('a storage that throws on remove is ignored by clear and by an oversized write', () => {
  const s = memory()
  const fuse = createFuse(s)
  fuse.write(D, 'a', 1)
  s.removeItem = () => {
    throw new DOMException('revoked', 'SecurityError')
  }
  expect(() => fuse.clear()).not.toThrow()
  expect(() => fuse.write(D, 'x'.repeat(200_001), 2)).not.toThrow()
})

test('without storage every call is a no-op', () => {
  const fuse = createFuse(null)
  expect(() => {
    fuse.write(D, 'a', 1)
    fuse.clear()
  }).not.toThrow()
  expect(fuse.read()).toBeNull()
})

test('a sealed draft is on disk as ciphertext and comes back with the key', async () => {
  const { header, vault } = await createVault('long enough', 1, { algo: 'argon2id', m: 256, t: 1, p: 1 })
  const s = memory()
  const fuse = createSealedFuse(vault, s)
  fuse.write(D, '不想让人看见', 1000)
  await vi.waitFor(() => expect(s.getItem(KEY)).not.toBeNull())
  expect(s.getItem(KEY)).not.toContain('不想')
  expect(fuse.read()).toBeNull()
  expect(createFuse(s).read()).toBeNull()
  const again = createSealedFuse(await unlock(header, 'long enough'), s)
  expect(await again.recover()).toEqual({ date: D, body: '不想让人看见', at: 1000 })
})

test('a burst of sealed drafts ends with the last one, and a clear cancels what is still encrypting', async () => {
  const { vault } = await createVault('long enough', 1, { algo: 'argon2id', m: 256, t: 1, p: 1 })
  const s = memory()
  const fuse = createSealedFuse(vault, s)
  for (const body of ['a', 'ab', 'abc']) fuse.write(D, body, 1)
  await vi.waitFor(async () => expect((await fuse.recover())?.body).toBe('abc'))
  fuse.write(D, 'late', 2)
  fuse.clear()
  await new Promise((r) => setTimeout(r, 30))
  expect(s.getItem(KEY)).toBeNull()
})

test('a sealed draft from another key is ignored', async () => {
  const kdf = { algo: 'argon2id', m: 256, t: 1, p: 1 } as const
  const a = await createVault('long enough', 1, kdf)
  const b = await createVault('long enough', 1, kdf)
  const s = memory()
  createSealedFuse(a.vault, s).write(D, 'x', 1)
  await vi.waitFor(() => expect(s.getItem(KEY)).not.toBeNull())
  expect(await createSealedFuse(b.vault, s).recover()).toBeNull()
})
