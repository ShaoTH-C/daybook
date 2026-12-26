type Attrs = Record<string, string | boolean>

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false) continue
    if (k === 'class') e.className = String(v)
    else e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...kids)
  return e
}

export function firstLine(body: string, max = 40): string {
  const line = body.split('\n').map(s => s.trim()).find(s => s) ?? ''
  const chars = Array.from(line)
  return chars.length > max ? chars.slice(0, max).join('') + '…' : line
}

export function firstLines(body: string, n: number): string {
  return body.split('\n').filter(s => s.trim()).slice(0, n).join('\n')
}

// ’ is an apostrophe unless a ‘ came with it
export function quotes(s: string): string {
  if (!/\p{Script=Han}/u.test(s)) return /\p{L}/u.test(s) ? 'latin' : ''
  return s.includes('’') && !s.includes('‘') ? 'mixed' : 'han'
}
