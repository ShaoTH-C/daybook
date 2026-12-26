import { StaleWriteError } from './contract'
import type { Archive, DateKey, Entry, Journal, JournalEvent, MergeResult, Store } from './contract'

const MERGE_ATTEMPTS = 3

const blank = (body: string) => body.trim() === ''
const byDate = (a: Entry, b: Entry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

const bump = (prev: number | undefined, now: number) => (prev === undefined || now > prev ? now : prev + 1)

export function createJournal(store: Store, merge: Archive['merge'], seed: Entry[] = []): Journal {
  const mem = new Map<DateKey, Entry>(seed.map((e) => [e.date, e]))
  const listeners = new Set<(e: JournalEvent) => void>()

  const emit = (...events: JournalEvent[]) => {
    const errors: unknown[] = []
    for (const e of events) {
      for (const fn of listeners) {
        try {
          fn(e)
        } catch (err) {
          errors.push(err)
        }
      }
    }
    if (errors.length) throw errors[0]
  }

  // a refresh that began before a save committed would bring back the old text
  let tail: Promise<unknown> = Promise.resolve()
  function exclusive<T>(job: () => Promise<T>): Promise<T> {
    const run = tail.then(job)
    tail = run.catch(() => undefined)
    return run
  }

  const visible = () => [...mem.values()].filter((e) => !blank(e.body)).sort(byDate)

  async function mergeInto(mine: Entry, attempts = MERGE_ATTEMPTS): Promise<void> {
    const theirs = await store.get(mine.date)
    let next = merge(theirs ? [theirs] : [], [mine]).entries[0] ?? mine
    if (theirs && next.body !== theirs.body) next = { ...next, updatedAt: bump(theirs.updatedAt, next.updatedAt) }
    try {
      await store.put(next, theirs?.updatedAt)
    } catch (err) {
      if (err instanceof StaleWriteError && attempts > 1) return mergeInto(mine, attempts - 1)
      throw err
    }
    mem.set(next.date, next)
    emit({ type: 'change', date: next.date, source: 'external' })
  }

  async function save(date: DateKey, body: string, now: number): Promise<void> {
    const text = blank(body) ? '' : body
    const cur = mem.get(date)
    if ((cur?.body ?? '') === text) return
    const entry: Entry = { date, body: text, createdAt: cur?.createdAt ?? now, updatedAt: bump(cur?.updatedAt, now) }
    try {
      await store.put(entry, cur?.updatedAt)
    } catch (err) {
      if (err instanceof StaleWriteError) return mergeInto(entry)
      throw err
    }
    mem.set(date, entry)
    emit({ type: 'change', date, source: 'local' })
  }

  async function refresh(): Promise<void> {
    const stored = new Map((await store.all()).map((e) => [e.date, e]))
    const changed: DateKey[] = []
    for (const [date, e] of stored) {
      const m = mem.get(date)
      if (!m || m.body !== e.body || m.updatedAt !== e.updatedAt) changed.push(date)
    }
    for (const date of mem.keys()) {
      if (!stored.has(date)) changed.push(date)
    }
    mem.clear()
    for (const [date, e] of stored) mem.set(date, e)
    emit(...changed.map((date): JournalEvent => ({ type: 'change', date, source: 'external' })))
  }

  async function importMerge(incoming: Entry[], attempts = MERGE_ATTEMPTS): Promise<MergeResult> {
    const seen = await store.all()
    const { entries, result } = merge(seen, incoming)
    // or another window could write over the merged body unnoticed
    const was = new Map(seen.map((e) => [e.date, e]))
    const next = entries.map((e) => {
      const w = was.get(e.date)
      return w && w.body !== e.body ? { ...e, updatedAt: bump(w.updatedAt, e.updatedAt) } : e
    })
    try {
      await store.putAll(next, seen)
    } catch (err) {
      if (err instanceof StaleWriteError && attempts > 1) return importMerge(incoming, attempts - 1)
      throw err
    }
    mem.clear()
    for (const e of next) mem.set(e.date, e)
    emit({ type: 'reset' })
    return result
  }

  return {
    get: (date) => mem.get(date),

    save: (date, body, now) => exclusive(() => save(date, body, now)),

    dates: () => visible().map((e) => e.date),

    all: visible,

    onThisDay(date) {
      const md = date.slice(4)
      return visible()
        .filter((e) => e.date < date && e.date.slice(4) === md)
        .reverse()
    },

    refresh: () => exclusive(refresh),

    importMerge: (incoming) => exclusive(() => importMerge(incoming)),

    exclusive,

    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}
