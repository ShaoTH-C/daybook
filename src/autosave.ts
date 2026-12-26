import type { Autosave, DateKey, DraftFuse, Journal } from './contract'

type Snapshot = { date: DateKey; body: string }

export function createAutosave(
  journal: Journal,
  fuse: DraftFuse,
  opts: { delayMs?: number; now?: () => number; doc?: Document; onError?: (e: unknown) => void } = {},
): Autosave & { dirty(): boolean } {
  const { delayMs = 500, now = Date.now, doc = document, onError } = opts
  let pending: Snapshot | null = null
  let saving: Promise<void> | null = null
  let composing = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function flush(): Promise<void> {
    if (saving) return saving.then(flush)
    const s = pending
    if (!s) return Promise.resolve()
    clearTimeout(timer)
    pending = null
    saving = journal
      .save(s.date, s.body, now())
      .then(
        () => {
          if (!pending) fuse.clear()
        },
        (e: unknown) => {
          pending ??= s
          onError?.(e)
        },
      )
      .finally(() => {
        saving = null
      })
    return saving
  }

  const listeners: [EventTarget | null, string, () => void, boolean][] = [
    [doc, 'compositionstart', () => { composing = true }, true],
    [doc, 'compositionend', () => { composing = false }, true],
    [doc, 'focusout', flush, true],
    [doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') void flush() }, false],
    [doc.defaultView, 'pagehide', flush, false],
  ]
  for (const [target, type, fn, capture] of listeners) target?.addEventListener(type, fn, capture)

  return {
    touch(s) {
      if (composing) return
      pending = s
      fuse.write(s.date, s.body, now())
      clearTimeout(timer)
      timer = setTimeout(flush, delayMs)
    },

    flush,

    dirty: () => pending !== null || saving !== null,

    async dispose() {
      let seen: Snapshot | null
      do {
        seen = pending
        await flush()
      } while (pending && pending !== seen)
      if (pending) return
      clearTimeout(timer)
      for (const [target, type, fn, capture] of listeners) target?.removeEventListener(type, fn, capture)
    },
  }
}
