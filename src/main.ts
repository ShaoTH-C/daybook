import './style.css'
import { startApp } from './app'
import { h } from './dom'
import { browserStorage, detectEnv } from './env'
import { pickLang, setLang, t } from './i18n'
import { openStore } from './store'
import { keepFresh } from './update'

const root = document.getElementById('app') as HTMLElement
const now = () => new Date()

function fail(e: unknown) {
  root.textContent = t.storageBlocked(e instanceof Error ? e.message : String(e))
}

async function boot() {
  // Old public links must never open a private diary automatically.
  const legacy = new URLSearchParams(location.search).get('demo')
  if (legacy !== null) {
    setLang(pickLang(legacy, navigator.language))
    root.replaceChildren(h('a', { href: './' }, t.openDiary))
    return
  }
  const storage = browserStorage()
  const env = detectEnv(storage)
  setLang(pickLang(env.lang(), navigator.language))
  const app = startApp(root, { store: await openStore(), storage, env, now }, fail)
  if (import.meta.env.PROD) keepFresh(app.settled).catch(() => undefined)
}

boot().catch(fail)
