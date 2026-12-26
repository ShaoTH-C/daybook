import 'fake-indexeddb/auto'
import { describe, expect, test, vi } from 'vitest'
import { MERGE_DIVIDER, STORAGE_PREFIX, StaleWriteError } from '../src/contract'
import type { DateKey, Entry, JournalEvent, Store } from '../src/contract'
import { merge } from '../src/archive'
import { createJournal } from '../src/journal'
import { openStore } from '../src/store'

const d = (s: string) => s as DateKey

const entry = (date: string, body: string, updatedAt = 1, createdAt = updatedAt): Entry => ({
  date: d(date),
  body,
  createdAt,
  updatedAt,
})

const byDate = (a: Entry, b: Entry) => (a.date < b.date ? -1 : 1)

function fakeStore(initial: Entry[]) {
  const rows = new Map(initial.map((e) => [e.date, e]))
  return {
    rows,
    all: vi.fn(async () => [...rows.values()].sort(byDate)),
    get: vi.fn(async (date: DateKey) => rows.get(date)),
    put: vi.fn(async (e: Entry, expected: number | undefined) => {
      if (rows.get(e.date)?.updatedAt !== expected) throw new StaleWriteError(e.date)
      rows.set(e.date, e)
    }),
    putAll: vi.fn(async (es: Entry[], _seen: Entry[]) => {
      for (const e of es) rows.set(e.date, e)
    }),
    persist: vi.fn(async () => false),
  } satisfies Store & { rows: Map<DateKey, Entry> }
}

function setup(stored: Entry[] = [], seed: Entry[] = stored) {
  const store = fakeStore(stored)
  const j = createJournal(store, merge, seed)
  const events: JournalEvent[] = []
  j.subscribe((e) => events.push(e))
  return { store, j, events }
}

describe('save', () => {
  test('a new entry is written, kept in memory and announced as local', async () => {
    const { store, j, events } = setup()
    await j.save(d('2026-09-27'), '今天下雨', 1000)
    const e = entry('2026-09-27', '今天下雨', 1000)
    expect(j.get(d('2026-09-27'))).toEqual(e)
    expect(store.rows.get(d('2026-09-27'))).toEqual(e)
    expect(store.put).toHaveBeenCalledWith(e, undefined)
    expect(events).toEqual([{ type: 'change', date: '2026-09-27', source: 'local' }])
  })

  test('an edit passes the previous updatedAt as the expected value', async () => {
    const { store, j } = setup([entry('2026-09-27', 'a', 100)])
    await j.save(d('2026-09-27'), 'ab', 200)
    expect(store.put).toHaveBeenCalledWith(entry('2026-09-27', 'ab', 200, 100), 100)
  })

  test('the same body again is a no-op: no write, no bump, no event', async () => {
    const { store, j, events } = setup([entry('2026-09-27', 'same', 100)])
    await j.save(d('2026-09-27'), 'same', 999)
    expect(store.put).not.toHaveBeenCalled()
    expect(j.get(d('2026-09-27'))?.updatedAt).toBe(100)
    expect(events).toEqual([])
  })

  test('a whitespace-only body is stored as empty', async () => {
    const { store, j } = setup([entry('2026-09-27', 'x', 100)])
    await j.save(d('2026-09-27'), '  \n\t ', 200)
    expect(store.rows.get(d('2026-09-27'))?.body).toBe('')
    expect(j.get(d('2026-09-27'))?.body).toBe('')
  })

  test('whitespace again after clearing is a no-op', async () => {
    const { store, j } = setup([entry('2026-09-27', '', 100)])
    await j.save(d('2026-09-27'), '   ', 200)
    expect(store.put).not.toHaveBeenCalled()
  })

  test('an empty save on a day with no record writes nothing', async () => {
    const { store, j, events } = setup()
    await j.save(d('2026-09-27'), ' ', 100)
    expect(store.put).not.toHaveBeenCalled()
    expect(j.get(d('2026-09-27'))).toBeUndefined()
    expect(events).toEqual([])
  })

  test('a non-blank body is stored verbatim, surrounding whitespace included', async () => {
    const { j } = setup()
    await j.save(d('2026-09-27'), '  indented\n\n', 100)
    expect(j.get(d('2026-09-27'))?.body).toBe('  indented\n\n')
  })

  test('createdAt survives clearing and writing again', async () => {
    const { j } = setup()
    const day = d('2026-09-27')
    await j.save(day, 'first', 100)
    await j.save(day, '', 200)
    expect(j.get(day)).toEqual(entry('2026-09-27', '', 200, 100))
    await j.save(day, 'second', 300)
    expect(j.get(day)).toEqual(entry('2026-09-27', 'second', 300, 100))
  })

  test('a stale write merges with the stored version and is announced as external', async () => {
    const theirs = entry('2026-09-27', 'their text', 50, 10)
    const { store, j, events } = setup([theirs], [entry('2026-09-27', 'old', 20, 10)])
    await j.save(d('2026-09-27'), 'my text', 100)
    const merged = entry('2026-09-27', 'my text' + MERGE_DIVIDER + 'their text', 100, 10)
    expect(store.put).toHaveBeenLastCalledWith(merged, 50)
    expect(store.rows.get(d('2026-09-27'))).toEqual(merged)
    expect(j.get(d('2026-09-27'))).toEqual(merged)
    expect(events).toEqual([{ type: 'change', date: '2026-09-27', source: 'external' }])
  })

  test('a record written elsewhere that memory never saw is merged, not overwritten', async () => {
    const { store, j } = setup([entry('2026-09-27', 'from the other tab', 50)], [])
    await j.save(d('2026-09-27'), 'from this tab', 100)
    expect(store.rows.get(d('2026-09-27'))?.body).toBe('from this tab' + MERGE_DIVIDER + 'from the other tab')
  })

  test('when the stored body already contains mine, the stored one is kept', async () => {
    const { store, j } = setup([entry('2026-09-27', 'hello world', 50)], [entry('2026-09-27', 'hel', 20)])
    await j.save(d('2026-09-27'), 'hello', 100)
    expect(store.rows.get(d('2026-09-27'))).toEqual(entry('2026-09-27', 'hello world', 50, 20))
    expect(j.get(d('2026-09-27'))?.body).toBe('hello world')
  })

  test('a merge that changes the stored body moves updatedAt past the stored one on a clock tie', async () => {
    const { store, j } = setup([entry('2026-09-27', 'theirs', 500)], [entry('2026-09-27', 'old', 100)])
    await j.save(d('2026-09-27'), 'mine', 500)
    expect(store.rows.get(d('2026-09-27'))).toEqual(entry('2026-09-27', 'theirs' + MERGE_DIVIDER + 'mine', 501, 100))
  })

  test('a merge written with a past clock still moves updatedAt forward', async () => {
    const { store, j } = setup([entry('2026-09-27', 'theirs', 500)], [entry('2026-09-27', 'the', 100)])
    await j.save(d('2026-09-27'), 'theirs and mine', 300)
    expect(store.rows.get(d('2026-09-27'))).toEqual(entry('2026-09-27', 'theirs and mine', 501, 100))
  })

  test('a save whose clock is not ahead of the stored version still gets a newer updatedAt', async () => {
    const { store, j } = setup([entry('2026-09-27', 'a', 100)])
    await j.save(d('2026-09-27'), 'ab', 100)
    expect(store.put).toHaveBeenCalledWith(entry('2026-09-27', 'ab', 101, 100), 100)
    await j.save(d('2026-09-27'), 'abc', 50)
    expect(j.get(d('2026-09-27'))).toEqual(entry('2026-09-27', 'abc', 102, 100))
  })

  test('gives up after three merge attempts and leaves memory alone', async () => {
    const { store, j, events } = setup([entry('2026-09-27', 'a', 10)])
    store.put.mockRejectedValue(new StaleWriteError('always'))
    await expect(j.save(d('2026-09-27'), 'b', 100)).rejects.toBeInstanceOf(StaleWriteError)
    expect(store.put).toHaveBeenCalledTimes(4)
    expect(j.get(d('2026-09-27'))?.body).toBe('a')
    expect(events).toEqual([])
  })

  test('succeeds when a later merge attempt gets through', async () => {
    const { store, j, events } = setup([entry('2026-09-27', 'a', 10)], [entry('2026-09-27', 'a', 5)])
    store.put.mockRejectedValueOnce(new StaleWriteError('race')).mockRejectedValueOnce(new StaleWriteError('race'))
    await j.save(d('2026-09-27'), 'ab', 100)
    expect(store.put).toHaveBeenCalledTimes(3)
    expect(j.get(d('2026-09-27'))?.body).toBe('ab')
    expect(events).toEqual([{ type: 'change', date: '2026-09-27', source: 'external' }])
  })

  test('any other store error reaches the caller untouched, without retry', async () => {
    const { store, j, events } = setup([entry('2026-09-27', 'a', 10)])
    const quota = new DOMException('full', 'QuotaExceededError')
    store.put.mockRejectedValueOnce(quota)
    await expect(j.save(d('2026-09-27'), 'b', 100)).rejects.toBe(quota)
    expect(store.put).toHaveBeenCalledOnce()
    expect(j.get(d('2026-09-27'))?.body).toBe('a')
    expect(events).toEqual([])
  })

  test('listeners see the new state already in memory', async () => {
    const { j } = setup()
    let seen: string | undefined
    j.subscribe(() => {
      seen = j.get(d('2026-09-27'))?.body
    })
    await j.save(d('2026-09-27'), 'x', 1)
    expect(seen).toBe('x')
  })
})

describe('visibility', () => {
  const seed = [
    entry('2026-03-01', 'c'),
    entry('2025-01-01', 'a'),
    entry('2025-06-01', ''),
    entry('2026-01-01', 'b'),
    entry('2026-02-01', ' \n '),
  ]

  test('dates() lists non-empty days ascending', () => {
    const { j } = setup(seed)
    expect(j.dates()).toEqual(['2025-01-01', '2026-01-01', '2026-03-01'])
  })

  test('all() lists non-empty entries ascending', () => {
    const { j } = setup(seed)
    expect(j.all().map((e) => e.body)).toEqual(['a', 'b', 'c'])
  })

  test('get() still returns a cleared entry', () => {
    const { j } = setup(seed)
    expect(j.get(d('2025-06-01'))).toEqual(entry('2025-06-01', ''))
  })

  test('an empty journal has no dates', () => {
    const { j } = setup()
    expect(j.dates()).toEqual([])
    expect(j.all()).toEqual([])
  })
})

describe('onThisDay', () => {
  test('same day in earlier years only, newest first, non-empty', () => {
    const { j } = setup([
      entry('2022-09-27', '2022'),
      entry('2024-09-27', '2024'),
      entry('2025-09-27', ''),
      entry('2026-09-27', 'today'),
      entry('2027-09-27', 'later'),
      entry('2025-09-26', 'day before'),
      entry('2025-10-27', 'month after'),
    ])
    expect(j.onThisDay(d('2026-09-27')).map((e) => e.date)).toEqual(['2024-09-27', '2022-09-27'])
  })

  test('Feb 29 matches only Feb 29', () => {
    const { j } = setup([
      entry('2020-02-29', 'leap 2020'),
      entry('2023-02-28', 'feb 28'),
      entry('2023-03-01', 'mar 1'),
      entry('2024-02-29', 'leap 2024'),
    ])
    expect(j.onThisDay(d('2028-02-29')).map((e) => e.date)).toEqual(['2024-02-29', '2020-02-29'])
    expect(j.onThisDay(d('2025-02-28')).map((e) => e.date)).toEqual(['2023-02-28'])
    expect(j.onThisDay(d('2025-03-01')).map((e) => e.date)).toEqual(['2023-03-01'])
  })

  test('nothing when no earlier year has the day', () => {
    const { j } = setup([entry('2026-09-27', 'only today')])
    expect(j.onThisDay(d('2026-09-27'))).toEqual([])
  })
})

describe('refresh', () => {
  test('picks up changed, new and vanished entries and announces only those', async () => {
    const same = entry('2026-01-01', 'same', 10)
    const { store, j, events } = setup([same, entry('2026-01-02', 'old', 10), entry('2026-01-03', 'gone', 10)])
    store.rows.set(d('2026-01-02'), entry('2026-01-02', 'edited elsewhere', 20, 10))
    store.rows.set(d('2026-01-04'), entry('2026-01-04', 'new elsewhere', 30))
    store.rows.delete(d('2026-01-03'))

    await j.refresh()

    expect(events).toHaveLength(3)
    expect(events).toEqual(
      expect.arrayContaining([
        { type: 'change', date: '2026-01-02', source: 'external' },
        { type: 'change', date: '2026-01-03', source: 'external' },
        { type: 'change', date: '2026-01-04', source: 'external' },
      ]),
    )
    expect(j.get(d('2026-01-01'))).toEqual(same)
    expect(j.get(d('2026-01-02'))?.body).toBe('edited elsewhere')
    expect(j.get(d('2026-01-03'))).toBeUndefined()
    expect(j.get(d('2026-01-04'))?.body).toBe('new elsewhere')
  })

  test('a change of updatedAt alone counts as a change', async () => {
    const { store, j, events } = setup([entry('2026-01-01', 'x', 10)])
    store.rows.set(d('2026-01-01'), entry('2026-01-01', 'x', 11, 10))
    await j.refresh()
    expect(events).toEqual([{ type: 'change', date: '2026-01-01', source: 'external' }])
  })

  test('is silent when nothing changed', async () => {
    const { j, events } = setup([entry('2026-01-01', 'a'), entry('2026-01-02', '')])
    await j.refresh()
    expect(events).toEqual([])
  })

  test('fills an unseeded journal from the store', async () => {
    const { j } = setup([entry('2026-01-01', 'a'), entry('2026-01-02', 'b')], [])
    await j.refresh()
    expect(j.dates()).toEqual(['2026-01-01', '2026-01-02'])
  })
})

describe('importMerge', () => {
  test('persists the merge, swaps memory, emits one reset and returns the counts', async () => {
    const cleared = entry('2026-01-01', '', 5, 1)
    const { store, j, events } = setup([cleared, entry('2026-01-02', 'mine', 10)])
    const result = await j.importMerge([entry('2026-01-02', 'mine', 10), entry('2026-01-03', 'from backup', 20)])

    expect(result).toEqual({ added: 1, updated: 0, unchanged: 1, conflicts: 0 })
    expect(store.putAll).toHaveBeenCalledOnce()
    expect(store.rows.get(d('2026-01-01'))).toEqual(cleared)
    expect(j.dates()).toEqual(['2026-01-02', '2026-01-03'])
    expect(j.get(d('2026-01-01'))).toEqual(cleared)
    expect(events).toEqual([{ type: 'reset' }])
  })

  test('memory is untouched and the error surfaces when the store rejects', async () => {
    const { store, j, events } = setup([entry('2026-01-01', 'a')])
    const boom = new Error('tx aborted')
    store.putAll.mockRejectedValueOnce(boom)
    await expect(j.importMerge([entry('2026-01-02', 'b')])).rejects.toBe(boom)
    expect(j.dates()).toEqual(['2026-01-01'])
    expect(j.get(d('2026-01-02'))).toBeUndefined()
    expect(events).toEqual([])
  })

  test('a merged day gets a new version token even when the backup is older', async () => {
    const { store, j } = setup([entry('2026-01-01', 'mine', 100)])
    await j.importMerge([entry('2026-01-01', 'from backup', 40)])
    expect(store.rows.get(d('2026-01-01'))).toEqual(
      entry('2026-01-01', 'mine' + MERGE_DIVIDER + 'from backup', 101, 40),
    )
  })

  test('importing the same backup twice changes nothing the second time', async () => {
    const { store, j } = setup([entry('2026-01-01', 'mine', 100)])
    const backup = [entry('2026-01-01', 'from backup', 40), entry('2026-01-02', 'other', 50)]
    await j.importMerge(backup)
    const once = [...store.rows.values()]
    const again = await j.importMerge(backup)
    expect(again).toEqual({ added: 0, updated: 0, unchanged: 2, conflicts: 0 })
    expect([...store.rows.values()]).toEqual(once)
  })

  test('a save from another window between the read and the write is merged, not lost', async () => {
    const { store, j } = setup([entry('2026-01-01', 'start', 10)])
    store.putAll.mockImplementationOnce(async () => {
      store.rows.set(d('2026-01-01'), entry('2026-01-01', 'start and more', 20, 10))
      throw new StaleWriteError('import')
    })
    await j.importMerge([entry('2026-01-02', 'from backup', 5)])
    expect(store.putAll).toHaveBeenCalledTimes(2)
    expect(j.get(d('2026-01-01'))?.body).toBe('start and more')
    expect(j.get(d('2026-01-02'))?.body).toBe('from backup')
  })
})

describe('taking turns', () => {
  test('a save waits for a slow refresh, so old text cannot come back into memory', async () => {
    const { store, j } = setup([entry('2026-01-01', 'abc', 10)])
    let release: () => void = () => {}
    store.all.mockImplementationOnce(async () => {
      const old = [...store.rows.values()]
      await new Promise<void>((r) => (release = r))
      return old
    })
    const refreshing = j.refresh()
    const saving = j.save(d('2026-01-01'), 'ab', 20)
    await new Promise((r) => setTimeout(r, 0))
    release()
    await Promise.all([refreshing, saving])
    expect(j.get(d('2026-01-01'))?.body).toBe('ab')

    await j.save(d('2026-01-01'), 'xyz', 30)
    expect(store.rows.get(d('2026-01-01'))?.body).toBe('xyz')
  })

  test('a failed job does not block the next one', async () => {
    const { j } = setup()
    await expect(j.exclusive(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await j.save(d('2026-01-01'), 'fine', 1)
    expect(j.get(d('2026-01-01'))?.body).toBe('fine')
  })
})

describe('subscribe', () => {
  test('unsubscribe stops delivery to that listener only', async () => {
    const { j, events } = setup()
    const other: JournalEvent[] = []
    const off = j.subscribe((e) => other.push(e))
    await j.save(d('2026-09-27'), 'one', 1)
    off()
    await j.save(d('2026-09-27'), 'two', 2)
    expect(other).toHaveLength(1)
    expect(events).toHaveLength(2)
  })

  test('a throwing listener does not starve the rest, and its error reaches the caller after the write', async () => {
    const { store, j } = setup()
    const boom = new Error('listener bug')
    const after: JournalEvent[] = []
    j.subscribe(() => {
      throw boom
    })
    j.subscribe((e) => after.push(e))
    await expect(j.save(d('2026-09-27'), 'x', 1)).rejects.toBe(boom)
    expect(after).toEqual([{ type: 'change', date: '2026-09-27', source: 'local' }])
    expect(store.rows.get(d('2026-09-27'))?.body).toBe('x')
    expect(j.get(d('2026-09-27'))?.body).toBe('x')
  })

  test('a throwing listener does not cut refresh short: every change reaches every listener', async () => {
    const { store, j, events } = setup([entry('2026-01-01', 'a')])
    store.rows.set(d('2026-01-01'), entry('2026-01-01', 'a2', 2))
    store.rows.set(d('2026-01-02'), entry('2026-01-02', 'b', 2))
    const first = new Error('first')
    let calls = 0
    j.subscribe(() => {
      calls++
      throw calls === 1 ? first : new Error('later')
    })
    await expect(j.refresh()).rejects.toBe(first)
    expect(calls).toBe(2)
    expect(events).toEqual([
      { type: 'change', date: '2026-01-01', source: 'external' },
      { type: 'change', date: '2026-01-02', source: 'external' },
    ])
    expect(j.dates()).toEqual(['2026-01-01', '2026-01-02'])
  })
})

describe('two windows on one database', () => {
  let n = 0
  const day = d('2026-09-27')

  async function windows() {
    const name = STORAGE_PREFIX + 'journal-test-' + n++
    const open = async () => {
      const j = createJournal(await openStore(name), merge)
      const events: JournalEvent[] = []
      j.subscribe((e) => events.push(e))
      return { j, events }
    }
    return { a: await open(), b: await open(), store: await openStore(name) }
  }

  test('refresh picks up what the other window wrote', async () => {
    const { a, b } = await windows()
    await a.j.save(day, 'from a', 100)
    await b.j.refresh()
    expect(b.j.get(day)).toEqual(entry('2026-09-27', 'from a', 100))
    expect(b.events).toEqual([{ type: 'change', date: day, source: 'external' }])
  })

  test('a stale save merges instead of overwriting, and the other window sees the merge', async () => {
    const { a, b, store } = await windows()
    await a.j.save(day, 'x', 100)
    await b.j.refresh()
    await a.j.save(day, 'x from a', 200)
    await b.j.save(day, 'x from b', 300)

    const merged = entry('2026-09-27', 'x from b' + MERGE_DIVIDER + 'x from a', 300, 100)
    expect(await store.get(day)).toEqual(merged)
    expect(b.j.get(day)).toEqual(merged)
    expect(b.events.at(-1)).toEqual({ type: 'change', date: day, source: 'external' })

    await a.j.refresh()
    expect(a.j.get(day)).toEqual(merged)
    expect(a.events.at(-1)).toEqual({ type: 'change', date: day, source: 'external' })
  })

  test('a merge on a clock tie cannot be overwritten by the window it merged against', async () => {
    const { a, b, store } = await windows()
    await a.j.save(day, 'x', 100)
    await b.j.refresh()
    await a.j.save(day, 'xa', 500)
    await b.j.save(day, 'xb', 500)
    expect(await store.get(day)).toEqual(entry('2026-09-27', 'xa' + MERGE_DIVIDER + 'xb', 501, 100))

    await a.j.save(day, 'xa!', 600)
    const body = (await store.get(day))?.body
    expect(body).toContain('xa!')
    expect(body).toContain('xb')
    expect(a.events.at(-1)).toEqual({ type: 'change', date: day, source: 'external' })
  })

  test('a save in the same millisecond as the last write still makes the other window merge', async () => {
    const { a, b, store } = await windows()
    await a.j.save(day, 'x', 100)
    await b.j.refresh()
    await a.j.save(day, 'xa', 100)
    await b.j.save(day, 'xb', 150)
    const body = (await store.get(day))?.body
    expect(body).toContain('xa')
    expect(body).toContain('xb')
  })

  test('an import in one window is seen by the other, whose next save merges instead of clobbering', async () => {
    const { a, b, store } = await windows()
    await a.j.save(day, 'mine', 100)
    await b.j.refresh()
    const result = await b.j.importMerge([
      entry('2026-09-27', 'from backup', 300, 50),
      entry('2026-01-01', 'old day', 40),
    ])
    expect(result).toEqual({ added: 1, updated: 0, unchanged: 0, conflicts: 1 })

    await a.j.save(day, 'mine, more', 400)
    expect((await store.get(day))?.body).toBe('mine, more' + MERGE_DIVIDER + 'from backup' + MERGE_DIVIDER + 'mine')

    await a.j.refresh()
    expect(a.j.dates()).toEqual(['2026-01-01', '2026-09-27'])
    expect(a.j.get(d('2026-01-01'))?.body).toBe('old day')
  })
})
