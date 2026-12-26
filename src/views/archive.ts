import type { Entry } from '../contract'
import { today } from '../date'
import { pack, unpack } from '../archive'
import { preview, search, terms } from '../search'
import { h, firstLine, quotes } from '../dom'
import { dayLabel, monthLabel, shortWeekday, t } from '../i18n'
import { mountVault } from './vault'
import type { Ctx, View } from './view'

const PAGE = 100

const key = () => (history.state as { daybook?: number } | null)?.daybook

export function mountArchive(root: HTMLElement, ctx: Ctx): View {
  const { journal, env, now } = ctx
  const box = h('input', {
    type: 'search',
    class: 'search',
    placeholder: t.search,
    'aria-label': t.search,
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
  })
  const count = h('p', { class: 'count', role: 'status' })
  const list = h('div', { class: 'list' })
  const tools = h('section', { class: 'tools' })
  root.replaceChildren(
    h('header', { class: 'head' }, h('a', { class: 'back', href: `#/d/${today(now())}` }, t.today)),
    box,
    count,
    list,
    tools,
  )
  let msg: { text: string; bad?: boolean } | null = null
  let shown = PAGE

  function month(entries: Entry[]): HTMLElement {
    const first = entries[0] as Entry
    const section = h(
      'section',
      { class: 'month' },
      h('h2', {}, monthLabel(first.date)),
      ...entries.map(e => {
        const line = firstLine(e.body, 60)
        return h(
          'a',
          { class: 'row', href: `#/d/${e.date}` },
          h('span', { class: 'd' }, h('b', {}, String(Number(e.date.slice(8)))), ` ${shortWeekday(e.date)}`),
          h('span', { class: `t ${quotes(line)}` }, line),
        )
      }),
    )
    section.style.setProperty('--rows', String(entries.length))
    return section
  }

  function result(e: Entry): HTMLElement {
    const hit = preview(e, box.value)
    const line = h('p', { class: quotes(hit.line) })
    let from = 0
    for (const [a, b] of hit.marks) {
      line.append(hit.line.slice(from, a), h('mark', {}, hit.line.slice(a, b)))
      from = b
    }
    line.append(hit.line.slice(from))
    const link = h(
      'a',
      { class: 'item', href: `#/d/${e.date}` },
      h('span', { class: 'when' }, dayLabel(e.date), ...(hit.more ? [h('span', { class: 'more' }, t.moreLines(hit.more))] : [])),
      line,
    )
    link.addEventListener('click', () => {
      ctx.jump = { date: e.date, query: box.value, at: hit.at }
    })
    return link
  }

  function renderResults(found: Entry[], from = 0) {
    list.append(...found.slice(from, shown).map(result))
    if (found.length <= shown) return
    const more = h('button', { class: 'again', type: 'button' }, t.showMore)
    more.addEventListener('click', () => {
      more.remove()
      const at = shown
      shown += PAGE
      renderResults(found, at)
    })
    list.append(more)
  }

  function renderList() {
    const all = journal.all().reverse()
    box.hidden = !all.length
    if (terms(box.value).length) {
      const found = search(all, box.value)
      count.textContent = found.length ? t.found(found.length) : t.notFound(box.value.trim())
      list.replaceChildren()
      renderResults(found)
      return
    }
    count.textContent = ''
    if (!all.length) {
      list.replaceChildren(h('p', { class: 'empty' }, t.empty))
      return
    }
    const months = new Map<string, Entry[]>()
    for (const e of all) {
      const m = e.date.slice(0, 7)
      const same = months.get(m)
      same ? same.push(e) : months.set(m, [e])
    }
    list.replaceChildren(...[...months.values()].map(month))
  }

  function newSearch() {
    shown = PAGE
    renderList()
  }

  const off = new AbortController()
  let composing = false
  box.addEventListener('compositionstart', () => {
    composing = true
  })
  box.addEventListener('compositionend', () => {
    composing = false
    newSearch()
  })
  box.addEventListener('input', () => {
    if (!composing) newSearch()
  })
  document.addEventListener(
    'keydown',
    e => {
      if (e.isComposing) return
      const links = [...list.querySelectorAll('a')]
      const at = links.indexOf(document.activeElement as HTMLAnchorElement)
      const searching = document.activeElement === box
      if (e.key === 'Enter' && searching && box.value.trim()) links[0]?.click()
      else if (e.key === 'Escape' && searching && box.value) {
        box.value = ''
        newSearch()
      } else if (e.key === 'ArrowDown' && (searching || at >= 0)) links[at + 1]?.focus()
      else if (e.key === 'ArrowUp' && at >= 0) (links[at - 1] ?? box).focus()
      else return
      e.preventDefault()
    },
    { signal: off.signal },
  )

  const exportBtn = h('button', { type: 'button' }, t.export)
  const importBtn = h('button', { type: 'button' }, t.import)
  const file = h('input', { type: 'file', accept: '.zip,.json,application/zip,application/json' })
  const status = h('p', { role: 'status' })
  const vaultBox = h('div', { class: 'vault' })
  const other = h('button', { type: 'button' }, t.other)
  other.addEventListener('click', ctx.setLang)
  tools.replaceChildren(
    h('div', { class: 'acts' }, exportBtn, importBtn),
    file,
    status,
    vaultBox,
    h('div', { class: 'acts' }, other),
  )

  function renderStatus() {
    const last = env.lastExport()
    const when = last ? t.lastExport(Math.floor((now().getTime() - last) / 864e5)) : t.neverExported
    status.replaceChildren(`${when} · ${ctx.vault.on() ? t.plainFile : t.keepCopy}`)
    if (msg) status.append(h('span', { class: msg.bad ? 'bad' : 'good' }, msg.text))
  }

  // a[download] is unreliable in iOS standalone
  async function deliver(bytes: Uint8Array, name: string): Promise<boolean> {
    const f = new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/zip' })
    if (!env.desktop && navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: name })
      } catch (e) {
        if ((e as Error).name === 'AbortError') return false
        throw e
      }
      return true
    }
    const url = URL.createObjectURL(f)
    const a = h('a', { href: url, download: name })
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return true
  }

  async function doExport() {
    const at = now().getTime()
    try {
      if (await deliver(pack(journal.all(), at), `daybook-${today(now())}.zip`)) {
        env.setLastExport(at)
        msg = { text: t.exported }
      }
    } catch (e) {
      msg = { text: t.exportFailed(e instanceof Error ? e.message : String(e)), bad: true }
    }
    renderStatus()
  }

  async function doImport() {
    const f = file.files?.[0]
    file.value = ''
    if (!f) return
    try {
      const incoming = unpack(new Uint8Array(await f.arrayBuffer()))
      if (env.desktop && !ctx.vault.on() && journal.all().length) {
        await deliver(pack(journal.all(), now().getTime()), `daybook-backup-${today(now())}.zip`)
      }
      const r = await journal.importMerge(incoming)
      await journal.refresh()
      msg = { text: t.imported(r) }
    } catch (e) {
      msg = { text: t.importFailed(e instanceof Error ? e.message : String(e)), bad: true }
    }
    renderList()
    renderStatus()
    vaultView.render()
  }

  exportBtn.addEventListener('click', () => void doExport())
  importBtn.addEventListener('click', () => file.click())
  file.addEventListener('change', () => void doImport())

  const vaultView = mountVault(vaultBox, ctx, { exportCopy: doExport, changed: renderStatus })

  let queued = false
  const unsub = journal.subscribe(() => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      renderList()
      vaultView.render()
    })
  })

  const href = (a: Element | null) => a?.getAttribute('href') ?? ''

  // months off screen only have an estimated height, it settles in the first frames
  function putBack(row: string, top: number, frames = 6) {
    const link = [...list.querySelectorAll('a')].find(a => href(a) === row)
    if (!link || !frames || off.signal.aborted) return
    const by = link.getBoundingClientRect().top - top
    if (Math.abs(by) >= 1) scrollBy(0, by)
    requestAnimationFrame(() => putBack(row, top, frames - 1))
  }

  const left = ctx.trail.get(key() ?? -1)
  if (left) {
    box.value = left.query
    shown = left.shown
  }
  renderList()
  renderStatus()
  scrollTo(0, 0)
  if (env.desktop) box.focus({ preventScroll: true })
  if (left) putBack(left.href, left.top)

  list.addEventListener('click', e => {
    const link = (e.target as Element).closest('a')
    if (!link) return
    const id = key() ?? Date.now()
    ctx.trail.set(id, { query: box.value, shown, href: href(link), top: link.getBoundingClientRect().top })
    history.replaceState({ daybook: id }, '')
  })

  return {
    async dispose() {
      unsub()
      off.abort()
      root.replaceChildren()
      return true
    },
    settled: async () => vaultView.idle() && !box.value,
  }
}
