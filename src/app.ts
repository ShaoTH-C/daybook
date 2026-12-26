import { LOCK_AFTER_MIN, STORAGE_PREFIX, VaultChangedError, WrongKeyError } from './contract'
import type { DateKey, Draft, KeyValue, Route, Vault, VaultStore } from './contract'
import { createJournal } from './journal'
import { merge } from './archive'
import { createFuse, createSealedFuse } from './fuse'
import { today } from './date'
import { lockWhenIdle } from './idle'
import { hashFor, startRouter } from './router'
import { DEFAULT_ARGON2, createVault, formatRecoveryCode, rewrapPassphrase, unlock } from './vault'
import { lang, setLang } from './i18n'
import { askPassword } from './views/lock'
import { mountArchive } from './views/archive'
import { mountWrite } from './views/write'
import type { Ctx, VaultControl, View } from './views/view'
import type { Env } from './env'

export interface AppOptions {
  store: VaultStore
  storage: KeyValue | null
  env: Env
  now: () => Date
  kdf?: typeof DEFAULT_ARGON2
}

export interface App {
  settled(): Promise<boolean>
}

export function startApp(root: HTMLElement, o: AppOptions, fail: (e: unknown) => void): App {
  history.scrollRestoration = 'manual' // the list page puts itself back
  let view: View | null = null
  const trail: Ctx['trail'] = new Map()

  async function run() {
    for (;;) {
      const opened = (await o.store.header()) ? await askPassword(root, o.store.header, o.env.desktop) : null
      if (opened) o.store.use(opened.header, opened.vault)
      try {
        await session(opened?.vault ?? null)
      } catch (e) {
        if (!(e instanceof VaultChangedError)) throw e
      }
      o.store.forget()
      trail.clear()
    }
  }

  async function session(key: Vault | null): Promise<void> {
    const { store, storage, env, now, kdf = DEFAULT_ARGON2 } = o
    const over = new AbortController()
    const { signal } = over
    let route: Route | null = null

    const draft = (key ? await createSealedFuse(key, storage).recover() : null) ?? createFuse(storage).read()
    const readable = (date: DateKey) =>
      store.get(date).catch((e: unknown) => {
        if (e instanceof WrongKeyError) return undefined
        throw e
      })
    const first = await Promise.all([readable(today(now())), draft ? readable(draft.date) : undefined])
    const journal = createJournal(store, merge, first.filter(e => e !== undefined))

    let unsaved: Draft | null = null

    // before any view exists, or the first keystroke would replace the draft
    if (draft) {
      const { date, body, at } = draft
      const page = journal.get(date)
      try {
        if (!page || page.updatedAt < at) await journal.save(date, body, at)
        else await journal.importMerge([{ ...page, body, updatedAt: at }])
        createFuse(storage).clear()
      } catch (e) {
        if (!(e instanceof WrongKeyError)) throw e
        unsaved = draft // the day is damaged, its page shows the text again
        location.replace(hashFor({ view: 'write', date }))
      }
    }

    let end: () => void = () => undefined
    const ended = new Promise<void>(resolve => (end = resolve))

    let turn: Promise<unknown> = Promise.resolve()
    function inTurn<T>(job: () => Promise<T>): Promise<T> {
      const run = turn.then(job)
      turn = run.catch(() => undefined)
      return run
    }

    const leave = () =>
      inTurn(async () => {
        if (signal.aborted) return true
        if (view && !(await view.dispose())) return false
        view = null
        await journal.exclusive(async () => undefined)
        over.abort()
        end()
        return true
      })

    const others = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(STORAGE_PREFIX + 'lock')
    if (others) {
      others.onmessage = () => {
        if (key) void leave()
      }
      signal.addEventListener('abort', () => others.close())
    }

    const fuse = () => (key ? createSealedFuse(key, storage) : createFuse(storage))

    let watch: AbortController | null = null
    signal.addEventListener('abort', () => watch?.abort())
    function watchIdle() {
      watch?.abort()
      if (!key) return
      watch = new AbortController()
      lockWhenIdle(LOCK_AFTER_MIN * 60_000, leave, watch.signal, () => now().getTime())
    }

    async function switchTo(next: Vault | null) {
      key = next
      ctx.fuse = fuse()
      ctx.fuse.clear()
      watchIdle()
      await journal.refresh()
    }

    const vault: VaultControl = {
      available: globalThis.crypto?.subtle !== undefined,
      on: () => key !== null,
      damaged: () => store.damaged(),
      async prepare(password) {
        const made = await createVault(password, now().getTime(), kdf)
        return {
          code: formatRecoveryCode(made.recoveryCode),
          async apply() {
            // has to open the stored header, not just the key still in memory
            const reopened = await unlock(made.header, password)
            await journal.exclusive(() => store.seal(made.header, reopened))
            await switchTo(reopened)
          },
        }
      },
      async change(secret, next) {
        const header = await store.header()
        if (!header) throw new VaultChangedError()
        const changed = await rewrapPassphrase(header, secret, next, kdf)
        await unlock(changed, next)
        await store.rewrap(changed)
      },
      async off() {
        await journal.exclusive(() => store.unseal())
        await switchTo(null)
      },
      async lock() {
        others?.postMessage('lock')
        return leave()
      },
    }

    const ctx: Ctx = {
      journal,
      fuse: fuse(),
      env,
      vault,
      now,
      jump: null,
      unsaved,
      trail,
      setLang() {
        const next = lang === 'zh' ? 'en' : 'zh'
        setLang(next)
        env.setLang(lang)
        if (route) void show(route, true)
      },
    }

    const mount = (r: Route) => (r.view === 'archive' ? mountArchive(root, ctx) : mountWrite(root, ctx, r.date))

    const show = (r: Route, again = false) =>
      inTurn(async () => {
        if (signal.aborted) return
        if (view && route) {
          if (hashFor(r) === hashFor(route) && !again) return
          if (!(await view.dispose())) {
            if (!again) location.replace(hashFor(route))
            return
          }
        }
        view = mount(r)
        route = r
      })

    startRouter(show, now, signal)

    watchIdle()

    const refresh = async () => {
      try {
        await journal.refresh()
      } catch (e) {
        if (!(e instanceof VaultChangedError)) throw e
        await leave()
      }
    }
    await refresh()
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') void refresh()
      },
      { signal },
    )
    addEventListener('focus', () => void refresh(), { signal })

    const askPersist = async () => env.setPersisted(await store.persist())
    if (journal.all().length) void askPersist()
    else {
      const off = journal.subscribe(e => {
        if (e.type === 'change' && e.source === 'local') {
          off()
          void askPersist()
        }
      })
    }

    await ended
  }

  run().catch(fail)

  return { settled: async () => (view ? view.settled() : true) }
}
