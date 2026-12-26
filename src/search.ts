import type { Entry, SearchHit } from './contract'

const BEFORE = 18
const LINE = 140

const cache = new WeakMap<Entry, string>()

// keeps the length, so indexes fit the original too
export function fold(s: string): string {
  const low = s.toLowerCase()
  const same = low.length === s.length ? low : Array.from({ length: s.length }, (_, i) => one(s.charAt(i))).join('')
  return same.replace(/[\uff01-\uff5e\u3000]/g, c => (c === '\u3000' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0)))
}

function one(c: string): string {
  const l = c.toLowerCase()
  return l.length === 1 ? l : c
}

function folded(e: Entry): string {
  let f = cache.get(e)
  if (f === undefined) cache.set(e, (f = fold(e.body)))
  return f
}

export const terms = (query: string): string[] => [...new Set(fold(query).split(/\s+/).filter(Boolean))]

export function ranges(foldedText: string, words: string[]): [number, number][] {
  const all: [number, number][] = []
  for (const w of words) {
    for (let i = foldedText.indexOf(w); i !== -1; i = foldedText.indexOf(w, i + w.length)) all.push([i, i + w.length])
  }
  all.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const out: [number, number][] = []
  for (const r of all) {
    const last = out.at(-1)
    if (last && r[0] < last[1]) last[1] = Math.max(last[1], r[1])
    else out.push(r)
  }
  return out
}

function hit(entry: Entry, words: string[]): SearchHit {
  const text = folded(entry)
  let first = -1
  let from = 0
  let to = 0
  let best = 0
  let lines = 0
  for (let start = 0; start <= text.length; ) {
    const nl = text.indexOf('\n', start)
    const end = nl === -1 ? text.length : nl
    const line = text.slice(start, end)
    const n = words.filter(w => line.includes(w)).length
    if (n) lines++
    if (n > best) {
      best = n
      from = start
      to = end
      first = start + (ranges(line, words)[0]?.[0] ?? 0)
    }
    start = end + 1
  }

  let a = first - from > BEFORE + 6 ? first - BEFORE : from
  if (a > from && /\w\w/.test(text.slice(a - 1, a + 1))) a += Math.max(0, text.slice(a, first).search(/\s/) + 1)
  let b = Math.min(to, a + LINE)
  if (isLow(entry.body, a)) a--
  if (isLow(entry.body, b)) b++
  const head = a > from ? '…' : ''
  const marks = ranges(text.slice(a, b), words).map(([x, y]): [number, number] => [x + head.length, y + head.length])
  return {
    entry,
    line: head + entry.body.slice(a, b) + (b < to ? '…' : ''),
    marks,
    at: first,
    more: lines - 1,
  }
}

const isLow = (s: string, i: number) => {
  const c = s.charCodeAt(i)
  return c >= 0xdc00 && c <= 0xdfff
}

export function search(entries: Entry[], query: string): Entry[] {
  const words = terms(query)
  if (!words.length) return []
  return entries.filter(e => {
    const text = folded(e)
    return words.every(w => text.includes(w))
  })
}

export const preview = (entry: Entry, query: string): SearchHit => hit(entry, terms(query))
