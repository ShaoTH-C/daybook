import { VaultChangedError } from '../contract'
import type { DateKey, Entry } from '../contract'
import { parse, shift, today } from '../date'
import { createAutosave } from '../autosave'
import { merge } from '../archive'
import { countWords } from '../count'
import { fold, ranges, terms } from '../search'
import { h, firstLines, quotes } from '../dom'
import { go } from '../router'
import { dayLabel, t } from '../i18n'
import type { Ctx, View } from './view'

const fieldSizing = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content')

const lf = (s: string) => s.replace(/\r\n?/g, '\n')

export function mountWrite(root: HTMLElement, ctx: Ctx, date: DateKey): View {
  const { journal, env, now } = ctx
  const unsaved = ctx.unsaved?.date === date ? ctx.unsaved.body : null
  ctx.unsaved = null
  let base = lf(journal.get(date)?.body ?? '')
  let composing = false
  let pendingSync = false
  let saveError: string | null = null

  const ta = h('textarea', {
    spellcheck: 'false',
    autocapitalize: 'off',
    autocomplete: 'off',
    autocorrect: 'off',
    placeholder: t.placeholder,
    'aria-label': dayLabel(date),
  })
  ta.value = unsaved ?? base
  const head = h('header', { class: 'head' })
  const page = h('div', { class: 'page' }, ta)
  const foot = h('p', { class: 'foot' })
  const past = h('section', { class: 'past' })
  const notes = h('div', { class: 'notes' })
  root.replaceChildren(head, page, foot, past, notes)

  const autosave = createAutosave(journal, ctx.fuse, {
    now: () => now().getTime(),
    onError(e) {
      saveError = e instanceof VaultChangedError ? t.copyFirst : t.saveFailed(e instanceof Error ? e.message : String(e))
      renderNotes()
    },
  })
  if (unsaved) autosave.touch({ date, body: unsaved })

  function autosize() {
    if (fieldSizing) return
    ta.style.height = 'auto'
    ta.style.height = ta.scrollHeight + 'px'
  }

  function setValue(body: string) {
    ta.value = body
    if (document.activeElement === ta) ta.setSelectionRange(body.length, body.length)
    page.querySelector('.marks')?.remove()
    autosize()
    renderCount()
  }

  function renderCount() {
    const c = countWords(ta.value)
    foot.textContent = c ? t.words(c) : ''
    if (!composing) page.className = `page ${quotes(ta.value)}`
  }

  function renderHead() {
    const td = today(now())
    const picker = h('input', { type: 'date', max: td, value: date, tabindex: '-1', 'aria-hidden': 'true' })
    picker.addEventListener('change', () => {
      const d = parse(picker.value)
      if (d) go({ view: 'write', date: d })
    })
    const pick = h('button', { class: 'pick', type: 'button' }, dayLabel(date))
    pick.addEventListener('click', () => {
      try {
        picker.showPicker()
      } catch {
        picker.focus()
      }
    })
    const prev = h('button', { class: 'nav prev', type: 'button', 'aria-label': t.prevDay })
    prev.addEventListener('click', () => go({ view: 'write', date: shift(date, -1) }))
    const next = h('button', { class: 'nav next', type: 'button', 'aria-label': t.nextDay, disabled: date >= td })
    next.addEventListener('click', () => go({ view: 'write', date: shift(date, 1) }))
    head.replaceChildren(
      prev,
      h('span', { class: 'date' }, pick, picker),
      next,
      h('span', { class: 'spacer' }),
      ...(date === td ? [] : [h('a', { href: `#/d/${td}` }, t.today)]),
      h('a', { href: '#/archive' }, t.list),
    )
  }

  function renderPast() {
    const items = journal.onThisDay(date)
    past.hidden = items.length === 0
    const y = Number(date.slice(0, 4))
    past.replaceChildren(
      ...items.map(e => {
        const text = firstLines(e.body, 3)
        return h(
          'a',
          { class: 'item', href: `#/d/${e.date}` },
          h('span', { class: 'when' }, `${t.yearsAgo(y - Number(e.date.slice(0, 4)))} · ${dayLabel(e.date)}`),
          h('p', { class: quotes(text) }, text),
        )
      }),
    )
  }

  function renderNotes() {
    const out: HTMLElement[] = []
    if (saveError) out.push(h('p', { class: 'bad' }, saveError))
    const all = journal.all()
    const last = env.lastExport()
    const at = now().getTime()
    const since = last ?? all.reduce((min, e) => Math.min(min, e.createdAt), at)
    const days = (at - since) / 864e5
    const changed = all.some(e => e.updatedAt > (last ?? 0))
    const limit = env.persisted() === false ? 7 : 14
    if (changed && days > limit) {
      out.push(
        h('p', {}, last ? t.lastExport(Math.floor(days)) : t.neverExported, ' · ', h('a', { href: '#/archive' }, t.export)),
      )
    }
    if (!all.length && !ta.value) {
      const other = h('button', { type: 'button' }, t.other)
      other.addEventListener('click', ctx.setLang)
      out.push(h('p', {}, other))
      if (env.ios) out.push(h('p', {}, env.standalone ? t.iosApp : t.iosTab))
    }
    notes.replaceChildren(...out)
  }

  let queued = false
  function renderSoon() {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      renderPast()
      renderNotes()
    })
  }

  function onLocal() {
    const b = lf(journal.get(date)?.body ?? '')
    if (ta.value === base && ta.value !== b) setValue(b)
    base = b
    saveError = null
  }

  function syncExternal() {
    const cur = journal.get(date)
    const b = lf(cur?.body ?? '')
    if (b === ta.value) {
      base = b
      return
    }
    if (composing) {
      pendingSync = true
      return
    }
    if (ta.value === base) {
      setValue(b)
      base = b
      return
    }
    const at = now().getTime()
    const mine: Entry = { date, body: ta.value, createdAt: cur?.createdAt ?? at, updatedAt: at }
    const merged = merge(cur ? [{ ...cur, body: b }] : [], [mine]).entries[0]
    if (merged) {
      setValue(merged.body)
      autosave.touch({ date, body: merged.body })
    }
    base = b
  }

  const unsub = journal.subscribe(e => {
    if (e.type === 'reset') {
      syncExternal()
    } else if (e.date === date) {
      e.source === 'external' ? syncExternal() : onLocal()
    }
    renderSoon()
  })

  const off = new AbortController()
  const { signal } = off

  let counting: ReturnType<typeof setTimeout> | undefined
  const onInput = () => {
    autosave.touch({ date, body: ta.value })
    autosize()
    page.querySelector('.marks')?.remove()
    root.classList.add('typing')
    clearTimeout(counting)
    counting = setTimeout(renderCount, 200)
  }
  ta.addEventListener('input', onInput)
  ta.addEventListener('compositionstart', () => {
    composing = true
  })
  ta.addEventListener('compositionend', () => {
    composing = false
    onInput()
    if (pendingSync) {
      pendingSync = false
      syncExternal()
    }
  })

  const calm = () => root.classList.remove('typing')
  for (const type of ['pointermove', 'wheel', 'touchmove']) addEventListener(type, calm, { passive: true, signal })

  document.addEventListener(
    'keydown',
    e => {
      if (!e.altKey || e.isComposing) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        go({ view: 'write', date: shift(date, -1) })
      } else if (e.key === 'ArrowDown' && date < today(now())) {
        e.preventDefault()
        go({ view: 'write', date: shift(date, 1) })
      }
    },
    { signal },
  )

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState !== 'visible') return
      renderHead()
      renderNotes()
    },
    { signal },
  )

  function showHits(query: string, at: number) {
    const layer = h('div', { class: 'marks', 'aria-hidden': 'true' })
    let from = 0
    let target: HTMLElement | undefined
    for (const [a, b] of ranges(fold(ta.value), terms(query))) {
      const mark = h('mark', {}, ta.value.slice(a, b))
      if (a >= at) target ??= mark
      layer.append(ta.value.slice(from, a), mark)
      from = b
    }
    layer.append(ta.value.slice(from))
    page.prepend(layer)
    const y = target?.getBoundingClientRect().top ?? 0
    if (y > innerHeight * 0.6) scrollTo(0, scrollY + y - innerHeight * 0.35)
  }

  renderHead()
  renderPast()
  renderNotes()
  renderCount()
  autosize()
  scrollTo(0, 0)

  const jump = ctx.jump?.date === date ? ctx.jump : null
  ctx.jump = null
  if (env.desktop) {
    const caret = jump ? jump.at : ta.value.length
    ta.focus({ preventScroll: jump !== null })
    ta.setSelectionRange(caret, caret)
  }
  if (jump) showHits(jump.query, jump.at)

  return {
    async dispose() {
      if (composing) ta.blur() // commits the composition, so its text gets saved too
      await autosave.dispose()
      if (autosave.dirty()) {
        renderNotes()
        return false
      }
      unsub()
      off.abort()
      clearTimeout(counting)
      root.classList.remove('typing')
      root.replaceChildren()
      return true
    },

    async settled() {
      if (composing) return false
      await autosave.flush()
      return !autosave.dirty()
    },
  }
}
