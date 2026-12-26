import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { ArchiveError, MERGE_DIVIDER } from './contract'
import type { Archive, ArchiveJson, DateKey, Entry, MergeResult } from './contract'
import { parse } from './date'

const byDate = (a: Entry, b: Entry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

const copy = (e: Entry): Entry => ({
  date: e.date,
  body: e.body,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
})

// fflate uses local getters, UTC fields keep the bytes the same in every zone
function zipTime(at: number): Date {
  const t = new Date(at)
  const y = t.getUTCFullYear()
  if (!(y >= 1980 && y <= 2099)) throw new ArchiveError(`exportedAt ${at} is outside the zip date range 1980-2099`)
  return new Date(y, t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds())
}

export function pack(entries: Entry[], exportedAt: number): Uint8Array {
  const mtime = zipTime(exportedAt)
  const sorted = entries.map(copy).sort(byDate)
  const json: ArchiveJson = { app: 'daybook', version: 1, exportedAt, entries: sorted }
  const files: Zippable = { 'daybook.json': strToU8(JSON.stringify(json, null, 2)) }
  for (const e of sorted) {
    if (e.body) files[`entries/${e.date}.md`] = strToU8(e.body)
  }
  return zipSync(files, { mtime })
}

export function unpack(bytes: Uint8Array): Entry[] {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  return validate(parseJson(isZip ? jsonFromZip(bytes) : bytes))
}

function jsonFromZip(zip: Uint8Array): Uint8Array {
  let files
  try {
    files = unzipSync(zip, { filter: f => f.name === 'daybook.json' })
  } catch (e) {
    throw new ArchiveError('damaged zip', { cause: e })
  }
  const json = files['daybook.json']
  if (!json) throw new ArchiveError('daybook.json missing from zip')
  return json
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    // TextDecoder drops the BOM
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (e) {
    throw new ArchiveError('not valid JSON', { cause: e })
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function validate(data: unknown): Entry[] {
  if (!isObject(data) || data.app !== 'daybook') throw new ArchiveError('not a daybook export')
  if (data.version !== 1) throw new ArchiveError(`unsupported version: ${String(data.version)}`)
  if (!Array.isArray(data.entries)) throw new ArchiveError('entries is not an array')

  const seen = new Set<string>()
  return data.entries
    .map((r: unknown, i): Entry => {
      if (!isObject(r)) throw new ArchiveError(`entries[${i}]: not an object`)
      const fail = (field: string, why: string) => new ArchiveError(`entries[${i}].${field}: ${why}`)
      const time = (field: 'createdAt' | 'updatedAt') => {
        const v = r[field]
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
        throw fail(field, 'not a non-negative finite number')
      }

      const date = typeof r.date === 'string' ? parse(r.date) : null
      if (!date) throw fail('date', 'not a real YYYY-MM-DD date')
      if (seen.has(date)) throw fail('date', `${date} appears more than once`)
      seen.add(date)
      const { body } = r
      if (typeof body !== 'string') throw fail('body', 'not a string')
      return { date, body, createdAt: time('createdAt'), updatedAt: time('updatedAt') }
    })
    .sort(byDate)
}

export function merge(current: Entry[], incoming: Entry[]): { entries: Entry[]; result: MergeResult } {
  const result: MergeResult = { added: 0, updated: 0, unchanged: 0, conflicts: 0 }
  const out = new Map<DateKey, Entry>()
  for (const e of current) out.set(e.date, copy(e))

  for (const inc of incoming) {
    const cur = out.get(inc.date)
    if (!cur) {
      out.set(inc.date, copy(inc))
      result.added++
      continue
    }
    const createdAt = Math.min(cur.createdAt, inc.createdAt)
    const updatedAt = Math.max(cur.updatedAt, inc.updatedAt)

    if (cur.body === inc.body) {
      out.set(inc.date, { ...cur, createdAt, updatedAt })
      result.unchanged++
    } else if (cur.body.includes(inc.body)) {
      // '' is contained in everything, so an empty side never wins
      out.set(inc.date, { ...cur, createdAt })
      result.unchanged++
    } else if (inc.body.includes(cur.body)) {
      out.set(inc.date, { ...copy(inc), createdAt })
      result.updated++
    } else {
      const [newer, older] = inc.updatedAt > cur.updatedAt ? [inc, cur] : [cur, inc]
      out.set(inc.date, { date: inc.date, body: newer.body + MERGE_DIVIDER + older.body, createdAt, updatedAt })
      result.conflicts++
    }
  }

  return { entries: [...out.values()].sort(byDate), result }
}

export const archive: Archive = { pack, unpack, merge }
