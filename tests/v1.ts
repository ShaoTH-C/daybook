import type { Entry } from '../src/contract'

export function makeV1(name: string, entries: Entry[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('entries', { keyPath: 'date' })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('entries', 'readwrite')
      for (const e of entries) tx.objectStore('entries').put(e)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
  })
}

export function damageRow(name: string, date: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('entries', 'readwrite')
      const rows = tx.objectStore('entries')
      const req = rows.get(date)
      req.onsuccess = () => {
        const row = req.result
        const flip = row.body.ct.startsWith('A') ? 'B' : 'A'
        rows.put({ ...row, body: { ...row.body, ct: flip + row.body.ct.slice(1) } })
      }
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
    }
  })
}

export function rawRows(name: string): Promise<{ rows: { date: string; body: unknown }[]; header: unknown }> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['entries', 'meta'])
      const rows = tx.objectStore('entries').getAll()
      const header = tx.objectStore('meta').get('vault')
      tx.oncomplete = () => {
        db.close()
        resolve({ rows: rows.result, header: header.result })
      }
    }
  })
}
