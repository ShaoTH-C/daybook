import { describe, expect, test, vi } from 'vitest'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { archive, merge, pack, unpack } from '../src/archive'
import { ArchiveError, MERGE_DIVIDER } from '../src/contract'
import type { DateKey, Entry } from '../src/contract'
import { parse } from '../src/date'

const entry = (date: string, body: string, createdAt = 1000, updatedAt = createdAt): Entry => ({
  date: date as DateKey,
  body,
  createdAt,
  updatedAt,
})

const T = new Date(2026, 8, 27, 21, 30).getTime()

const sample = [
  entry('2026-09-27', '今天下雨 🌧️👨‍👩‍👧\r\nsecond line\r\n', T - 5000, T - 1000),
  entry('2024-02-29', 'leap day', T - 90000, T - 80000),
  entry('2026-01-01', '', T - 70000, T - 60000),
  entry('2025-12-31', 'no newline at end', T - 50000, T - 50000),
]
const sorted = [...sample].sort((a, b) => a.date.localeCompare(b.date))

const text = (s: string) => new TextEncoder().encode(s)
const json = (v: unknown) => text(JSON.stringify(v))
const file = (entries: unknown[]) => json({ app: 'daybook', version: 1, exportedAt: T, entries })

describe('pack / unpack', () => {
  test('round-trips every entry, sorted by date', () => {
    expect(unpack(pack(sample, T))).toEqual(sorted)
  })

  test('the archive object exposes the same functions', () => {
    expect(archive.unpack(archive.pack(sample, T))).toEqual(sorted)
  })

  test('packing the same input twice gives the same bytes, whatever the clock says', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(T)
      const a = pack(sample, T)
      vi.setSystemTime(T + 3_600_000)
      const b = pack(sample, T)
      expect(b).toEqual(a)
    } finally {
      vi.useRealTimers()
    }
  })

  test('packing gives the same bytes in every timezone', () => {
    const zones = ['UTC', 'America/New_York', 'Asia/Shanghai', 'Pacific/Kiritimati']
    try {
      const runs = zones.map(tz => {
        vi.stubEnv('TZ', tz)
        return { offset: new Date(T).getTimezoneOffset(), bytes: pack(sample, T) }
      })
      expect(new Set(runs.map(r => r.offset)).size).toBe(zones.length)
      const [first, ...rest] = runs
      for (const r of rest) expect(r.bytes).toEqual(first?.bytes)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('stamps the zip entries with exportedAt read as UTC', () => {
    const at = Date.UTC(2026, 8, 27, 13, 45, 18)
    const zip = pack(sample, at)
    const dos = new DataView(zip.buffer, zip.byteOffset).getUint32(10, true)
    expect([
      (dos >>> 25) + 1980,
      (dos >>> 21) & 15,
      (dos >>> 16) & 31,
      (dos >>> 11) & 31,
      (dos >>> 5) & 63,
      (dos & 31) * 2,
    ]).toEqual([2026, 9, 27, 13, 45, 18])
  })

  test.each([
    ['1980-01-01T00:00:00Z', Date.UTC(1980, 0, 1)],
    ['2099-12-31T23:59:58Z', Date.UTC(2099, 11, 31, 23, 59, 58)],
  ])('accepts exportedAt at the edge of the zip date range, %s', (_, at) => {
    expect(unpack(pack(sample, at))).toEqual(sorted)
  })

  test.each([
    ['the epoch', 0],
    ['a timestamp in seconds', Math.floor(T / 1000)],
    ['the last second of 1979', Date.UTC(1979, 11, 31, 23, 59, 59)],
    ['2100-01-01', Date.UTC(2100, 0, 1)],
    ['NaN', NaN],
    ['Infinity', Infinity],
  ])('rejects exportedAt at %s with an ArchiveError', (_, at) => {
    expect(() => pack(sample, at)).toThrow(ArchiveError)
    expect(() => pack(sample, at)).toThrow('exportedAt')
  })

  test('writes one .md per non-empty entry holding the body byte for byte', () => {
    const files = unzipSync(pack(sample, T))
    const names = Object.keys(files).filter(n => n.startsWith('entries/')).sort()
    expect(names).toEqual(['entries/2024-02-29.md', 'entries/2025-12-31.md', 'entries/2026-09-27.md'])
    for (const e of sample.filter(e => e.body)) {
      const bytes = files[`entries/${e.date}.md`]
      expect(bytes).toEqual(text(e.body))
      expect(new TextDecoder().decode(bytes)).toBe(e.body)
    }
  })

  test('daybook.json holds all entries, empty ones included, pretty-printed', () => {
    const raw = unzipSync(pack(sample, T))['daybook.json']
    const expected = JSON.stringify({ app: 'daybook', version: 1, exportedAt: T, entries: sorted }, null, 2)
    expect(new TextDecoder().decode(raw)).toBe(expected)
  })

  test('drops fields that are not part of an entry', () => {
    const extra = { ...entry('2026-09-27', 'x'), mood: 'fine' }
    const raw = unzipSync(pack([extra], T))['daybook.json']
    expect(JSON.parse(new TextDecoder().decode(raw)).entries).toEqual([entry('2026-09-27', 'x')])
    expect(unpack(file([extra]))).toEqual([entry('2026-09-27', 'x')])
  })

  test('packs an empty journal', () => {
    expect(unpack(pack([], T))).toEqual([])
  })

  test('ignores the .md files and trusts daybook.json', () => {
    const zip = zipSync({
      'daybook.json': file([entry('2026-09-27', 'from json')]),
      'entries/2026-09-27.md': strToU8('edited by hand'),
    })
    expect(unpack(zip)).toEqual([entry('2026-09-27', 'from json')])
  })

  test('imports a bare daybook.json', () => {
    expect(unpack(file(sample))).toEqual(sorted)
  })

  test('imports a bare daybook.json with a UTF-8 BOM', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...file(sample)])
    expect(unpack(withBom)).toEqual(sorted)
  })

  test('round-trips dates in years 0000-0099', () => {
    const early = [entry('0000-02-29', 'year zero'), entry('0050-01-01', 'x'), entry('0099-12-31', '')]
    expect(unpack(pack(early, T))).toEqual(early)
  })

  test.each([
    '0050-01-01',
    '0000-02-29',
    '0100-02-29',
    '1900-02-29',
    '2000-02-29',
    '2026-02-29',
    '2026-04-31',
    '2026-00-10',
    '2026-09-00',
    '9999-12-31',
    '+02026-09-27',
    '2026-09-27 ',
  ])('accepts the date %s exactly when date.parse does', s => {
    const bytes = file([entry(s, 'x')])
    if (parse(s)) expect(unpack(bytes)).toEqual([entry(s, 'x')])
    else expect(() => unpack(bytes)).toThrow('entries[0].date')
  })
})

describe('unpack rejects', () => {
  test('a zip without daybook.json', () => {
    const zip = zipSync({ 'entries/2026-09-27.md': strToU8('hi') })
    expect(() => unpack(zip)).toThrow(ArchiveError)
    expect(() => unpack(zip)).toThrow('daybook.json')
  })

  test('a damaged zip', () => {
    expect(() => unpack(pack(sample, T).slice(0, 40))).toThrow(ArchiveError)
  })

  test.each([
    ['empty input', new Uint8Array()],
    ['plain text', text('dear diary')],
    ['invalid UTF-8', new Uint8Array([0x7b, 0xff, 0x7d])],
    ['JSON null', text('null')],
    ['a JSON array', json([])],
    ['another app', json({ app: 'dayone', version: 1, exportedAt: T, entries: [] })],
    ['a future version', json({ app: 'daybook', version: 2, exportedAt: T, entries: [] })],
    ['entries that is not an array', json({ app: 'daybook', version: 1, exportedAt: T, entries: {} })],
  ])('%s', (_, bytes) => {
    expect(() => unpack(bytes)).toThrow(ArchiveError)
  })

  const ok = entry('2026-09-26', 'fine')
  const next = { ...ok, date: '2026-09-27' }

  test.each([
    ['not an object', null, 'entries[1]'],
    ['a date without zero padding', { ...ok, date: '2026-9-27' }, 'entries[1].date'],
    ['a date with a time part', { ...ok, date: '2026-09-27T00:00' }, 'entries[1].date'],
    ['Feb 30', { ...ok, date: '2026-02-30' }, 'entries[1].date'],
    ['Feb 29 in a common year', { ...ok, date: '2025-02-29' }, 'entries[1].date'],
    ['month 13', { ...ok, date: '2026-13-01' }, 'entries[1].date'],
    ['a numeric date', { ...ok, date: 20260927 }, 'entries[1].date'],
    ['a date seen before', { ...ok, body: 'again' }, 'entries[1].date'],
    ['a missing body', { ...next, body: undefined }, 'entries[1].body'],
    ['a numeric body', { ...next, body: 42 }, 'entries[1].body'],
    ['a negative createdAt', { ...next, createdAt: -1 }, 'entries[1].createdAt'],
    ['a string createdAt', { ...next, createdAt: '1000' }, 'entries[1].createdAt'],
    ['a missing updatedAt', { ...next, updatedAt: undefined }, 'entries[1].updatedAt'],
    ['a null updatedAt', { ...next, updatedAt: null }, 'entries[1].updatedAt'],
  ])('a record with %s, naming its index and field', (_, bad, where) => {
    const bytes = file([ok, bad])
    expect(() => unpack(bytes)).toThrow(ArchiveError)
    expect(() => unpack(bytes)).toThrow(where)
  })

  test('an infinite timestamp', () => {
    const raw = '{"app":"daybook","version":1,"exportedAt":0,"entries":[' +
      '{"date":"2026-09-27","body":"","createdAt":0,"updatedAt":1e999}]}'
    expect(() => unpack(text(raw))).toThrow(ArchiveError)
    expect(() => unpack(text(raw))).toThrow('entries[0].updatedAt')
  })
})

describe('merge', () => {
  const D = '2026-09-27'

  test('keeps dates that only one side has and counts incoming ones as added', () => {
    const { entries, result } = merge([entry('2026-09-01', 'mine')], [entry('2026-09-02', 'theirs')])
    expect(entries).toEqual([entry('2026-09-01', 'mine'), entry('2026-09-02', 'theirs')])
    expect(result).toEqual({ added: 1, updated: 0, unchanged: 0, conflicts: 0 })
  })

  test('identical bodies keep the older createdAt and the newer updatedAt', () => {
    const { entries, result } = merge([entry(D, 'same', 200, 300)], [entry(D, 'same', 100, 900)])
    expect(entries).toEqual([entry(D, 'same', 100, 900)])
    expect(result).toEqual({ added: 0, updated: 0, unchanged: 1, conflicts: 0 })
  })

  test('a newer empty body never wipes a non-empty one', () => {
    const { entries, result } = merge([entry(D, 'keep me', 100, 200)], [entry(D, '', 100, 999)])
    expect(entries).toEqual([entry(D, 'keep me', 100, 200)])
    expect(result).toEqual({ added: 0, updated: 0, unchanged: 1, conflicts: 0 })
  })

  test('an older non-empty body replaces an empty one', () => {
    const { entries, result } = merge([entry(D, '', 100, 999)], [entry(D, 'restored', 100, 200)])
    expect(entries).toEqual([entry(D, 'restored', 100, 200)])
    expect(result).toEqual({ added: 0, updated: 1, unchanged: 0, conflicts: 0 })
  })

  test('a longer incoming body that contains the current one wins', () => {
    const { entries, result } = merge([entry(D, 'morning', 100, 500)], [entry(D, 'morning\nevening', 100, 400)])
    expect(entries).toEqual([entry(D, 'morning\nevening', 100, 400)])
    expect(result).toEqual({ added: 0, updated: 1, unchanged: 0, conflicts: 0 })
  })

  test('a current body that contains the incoming one stays, even if the incoming one is newer', () => {
    const { entries, result } = merge([entry(D, 'morning\nevening', 100, 400)], [entry(D, 'evening', 100, 500)])
    expect(entries).toEqual([entry(D, 'morning\nevening', 100, 400)])
    expect(result).toEqual({ added: 0, updated: 0, unchanged: 1, conflicts: 0 })
  })

  test('the winner of a containment keeps the older createdAt', () => {
    const { entries } = merge([entry(D, 'a', 50, 60)], [entry(D, 'ab', 100, 110)])
    expect(entries).toEqual([entry(D, 'ab', 50, 110)])
  })

  test('diverged bodies are joined newer first, with min createdAt and max updatedAt', () => {
    const { entries, result } = merge([entry(D, 'on the phone', 100, 300)], [entry(D, 'on the laptop', 90, 700)])
    expect(entries).toEqual([entry(D, 'on the laptop' + MERGE_DIVIDER + 'on the phone', 90, 700)])
    expect(result).toEqual({ added: 0, updated: 0, unchanged: 0, conflicts: 1 })

    const flipped = merge([entry(D, 'phone', 100, 900)], [entry(D, 'laptop', 90, 700)])
    expect(flipped.entries).toEqual([entry(D, 'phone' + MERGE_DIVIDER + 'laptop', 90, 900)])
  })

  test('diverged bodies with the same updatedAt put the current body first', () => {
    const { entries, result } = merge([entry(D, 'north', 100, 500)], [entry(D, 'south', 90, 500)])
    expect(entries).toEqual([entry(D, 'north' + MERGE_DIVIDER + 'south', 90, 500)])
    expect(result).toEqual({ added: 0, updated: 0, unchanged: 0, conflicts: 1 })
  })

  test('counts every incoming date once and returns entries sorted by date', () => {
    const current = [
      entry('2026-09-05', 'conflict A', 1, 10),
      entry('2026-09-01', 'same'),
      entry('2026-09-03', 'short'),
      entry('2026-09-09', 'only mine'),
    ]
    const incoming = [
      entry('2026-09-05', 'conflict B', 1, 20),
      entry('2026-09-08', 'new'),
      entry('2026-09-03', 'short and longer'),
      entry('2026-09-01', 'same'),
      entry('2026-09-02', 'also new'),
    ]
    const { entries, result } = merge(current, incoming)
    expect(result).toEqual({ added: 2, updated: 1, unchanged: 1, conflicts: 1 })
    expect(entries.map(e => e.date)).toEqual([
      '2026-09-01',
      '2026-09-02',
      '2026-09-03',
      '2026-09-05',
      '2026-09-08',
      '2026-09-09',
    ])
  })

  test('does not mutate or hand back its input objects', () => {
    const current = [entry(D, 'mine', 100, 200), entry('2026-09-01', 'untouched')]
    const incoming = [entry(D, 'mine', 50, 900), entry('2026-09-02', 'new'), entry('2026-09-01', 'diverged', 1, 5000)]
    const before = structuredClone({ current, incoming })
    const { entries } = merge(current, incoming)
    expect({ current, incoming }).toEqual(before)
    for (const e of entries) {
      expect(current).not.toContain(e)
      expect(incoming).not.toContain(e)
    }
  })
})
