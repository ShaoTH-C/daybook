import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { LockedError, STORAGE_PREFIX, StaleWriteError, VaultChangedError, WrongKeyError } from './contract'
import type { DateKey, EncryptedRow, Entry, Vault, VaultHeader, VaultStore } from './contract'

type Row = Entry | EncryptedRow

interface Schema extends DBSchema {
  entries: { key: DateKey; value: Row }
  meta: { key: 'vault'; value: VaultHeader }
}

const BOTH: ('entries' | 'meta')[] = ['entries', 'meta']

const sealed = (r: Row): r is EncryptedRow => typeof r.body !== 'string'
const sameRow = (a: Row, b: Row | undefined) =>
  a.date === b?.date && a.updatedAt === b.updatedAt && a.createdAt === b.createdAt

async function encode(e: Entry, vault: Vault | null): Promise<Row> {
  return vault ? { ...e, body: await vault.encrypt(e.date, e.body) } : e
}

async function commit(
  tx: { abort(): void; done: Promise<void> },
  queue: (add: (req: Promise<unknown>) => void) => void,
): Promise<void> {
  const reqs: Promise<unknown>[] = [tx.done]
  try {
    queue(req => reqs.push(req))
  } catch (err) {
    try {
      tx.abort()
    } catch {
      // the browser aborted it first
    }
    await Promise.allSettled(reqs)
    throw err
  }
  await Promise.all(reqs)
}

export async function openStore(name = STORAGE_PREFIX + 'db'): Promise<VaultStore> {
  let db: Promise<IDBPDatabase<Schema>> | null = null
  // replaced as a whole, a call that awaits crypto keeps the pair it started with
  let session: { id: string | undefined; vault: Vault | null } = { id: undefined, vault: null }
  let plain = new Map<DateKey, { ct: string; body: string }>()
  let bad: DateKey[] = []

  function conn(): Promise<IDBPDatabase<Schema>> {
    if (db) return db
    const drop = () => {
      if (db === opening) db = null
    }
    const opening = openDB<Schema>(name, 2, {
      upgrade(u, from) {
        if (from < 1) u.createObjectStore('entries', { keyPath: 'date' })
        if (from < 2) u.createObjectStore('meta')
      },
      blocking() {
        void opening.then(d => d.close())
        drop()
      },
      terminated: drop,
    })
    opening.catch(drop)
    return (db = opening)
  }

  async function decode(r: Row): Promise<Entry> {
    if (!sealed(r)) return r
    const seen = plain
    const hit = seen.get(r.date)
    if (hit?.ct === r.body.ct) return { ...r, body: hit.body }
    if (!session.vault) throw new LockedError()
    const body = await session.vault.decrypt(r.date, r.body)
    seen.set(r.date, { ct: r.body.ct, body })
    return { ...r, body }
  }

  async function load(): Promise<Row[]> {
    const { id } = session
    const tx = (await conn()).transaction(BOTH)
    const [header, rows] = await Promise.all([tx.objectStore('meta').get('vault'), tx.objectStore('entries').getAll()])
    if (header?.id !== id) throw new VaultChangedError()
    return rows
  }

  async function convert(header: VaultHeader | undefined, next: Vault | null): Promise<void> {
    const { id } = session
    const rows = await load()
    const before = await Promise.all(rows.map(decode)) // a damaged row throws here, before anything is written
    const after = await Promise.all(before.map(e => encode(e, next)))
    for (const [i, r] of after.entries()) {
      const back = sealed(r) ? await next?.decrypt(r.date, r.body) : r.body
      if (back !== before[i]?.body) throw new Error(`read-back failed for ${r.date}`)
    }

    const tx = (await conn()).transaction(BOTH, 'readwrite', { durability: 'strict' })
    const entries = tx.objectStore('entries')
    const meta = tx.objectStore('meta')
    const [current, now] = await Promise.all([meta.get('vault'), entries.getAll()])
    await commit(tx, add => {
      if (current?.id !== id) throw new VaultChangedError()
      if (now.length !== rows.length || !now.every((r, i) => sameRow(r, rows[i]))) throw new StaleWriteError('convert')
      for (const r of after) add(entries.put(r))
      add(header ? meta.put(header, 'vault') : meta.delete('vault'))
    })
    session.vault?.lock()
    session = { id: header?.id, vault: next }
    plain = new Map()
  }

  await conn()

  return {
    async all() {
      const lost: DateKey[] = []
      const read = await Promise.all(
        (await load()).map(r =>
          decode(r).catch((e: unknown) => {
            if (!(e instanceof WrongKeyError)) throw e
            lost.push(r.date)
            return null
          }),
        ),
      )
      bad = lost
      return read.filter(e => e !== null)
    },

    async get(date) {
      const { id } = session
      const tx = (await conn()).transaction(BOTH)
      const [header, row] = await Promise.all([tx.objectStore('meta').get('vault'), tx.objectStore('entries').get(date)])
      if (header?.id !== id) throw new VaultChangedError()
      return row && decode(row)
    },

    async put(entry, expectedUpdatedAt) {
      const { id, vault } = session
      const row = await encode(entry, vault)
      const tx = (await conn()).transaction(BOTH, 'readwrite')
      const entries = tx.objectStore('entries')
      const [header, existing] = await Promise.all([tx.objectStore('meta').get('vault'), entries.get(entry.date)])
      await commit(tx, add => {
        if (header?.id !== id) throw new VaultChangedError()
        if (existing?.updatedAt !== expectedUpdatedAt) throw new StaleWriteError(entry.date)
        add(entries.put(row))
      })
    },

    async putAll(entries, seen) {
      const { id, vault } = session
      const was = new Map(seen.map(e => [e.date, e]))
      const changed = entries.filter(e => !sameRow(e, was.get(e.date)) || was.get(e.date)?.body !== e.body)
      const rows = await Promise.all(changed.map(e => encode(e, vault)))
      const tx = (await conn()).transaction(BOTH, 'readwrite')
      const store = tx.objectStore('entries')
      const [header, now] = await Promise.all([tx.objectStore('meta').get('vault'), store.getAll()])
      const readable = now.filter(r => !bad.includes(r.date))
      await commit(tx, add => {
        if (header?.id !== id) throw new VaultChangedError()
        if (readable.length !== seen.length || !readable.every(r => sameRow(r, was.get(r.date)))) {
          throw new StaleWriteError('import')
        }
        for (const r of rows) add(store.put(r))
      })
    },

    async persist() {
      try {
        return (await navigator.storage?.persist?.()) ?? false
      } catch {
        return false
      }
    },

    header: async () => (await conn()).get('meta', 'vault'),

    use(header, vault) {
      session = { id: header.id, vault }
      plain = new Map()
      bad = []
    },

    forget() {
      session.vault?.lock()
      session = { id: undefined, vault: null }
      plain = new Map()
      bad = []
    },

    seal: (header, vault) => convert(header, vault),

    unseal: () => convert(undefined, null),

    async rewrap(next) {
      const { id } = session
      const tx = (await conn()).transaction('meta', 'readwrite', { durability: 'strict' })
      const current = await tx.store.get('vault')
      await commit(tx, add => {
        if (!id || current?.id !== id || next.id !== id) throw new VaultChangedError()
        add(tx.store.put(next, 'vault'))
      })
    },

    damaged: () => [...bad].sort(),
  }
}
