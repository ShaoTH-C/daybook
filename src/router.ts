import type { Route } from './contract'
import { parse, today } from './date'

export function parseHash(hash: string): Route | null {
  if (hash === '#/archive') return { view: 'archive' }
  const m = /^#\/d\/(\d{4}-\d{2}-\d{2})$/.exec(hash)
  const date = m ? parse(m[1] ?? '') : null
  return date ? { view: 'write', date } : null
}

export function hashFor(r: Route): string {
  return r.view === 'archive' ? '#/archive' : `#/d/${r.date}`
}

export function go(r: Route): void {
  location.hash = hashFor(r)
}

export function startRouter(handle: (r: Route) => Promise<void>, now: () => Date, signal?: AbortSignal): void {
  let chain = Promise.resolve()
  let seen: string | null = null
  const run = () => {
    const hash = location.hash
    if (hash === seen) return
    const r = parseHash(hash)
    if (!r) {
      location.replace(hashFor({ view: 'write', date: today(now()) }))
      run()
      return
    }
    seen = hash
    chain = chain.then(() => handle(r))
  }
  addEventListener('hashchange', run, { signal })
  run()
}
