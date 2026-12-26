import { STORAGE_PREFIX } from './contract'
import type { KeyValue } from './contract'

const K_EXPORT = STORAGE_PREFIX + 'lastExport'
const K_PERSIST = STORAGE_PREFIX + 'persisted'
const K_LANG = STORAGE_PREFIX + 'lang'

export function browserStorage(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

export interface Env {
  ios: boolean
  standalone: boolean
  desktop: boolean
  lastExport(): number | null
  setLastExport(t: number): void
  persisted(): boolean | null
  setPersisted(v: boolean): void
  lang(): string | null
  setLang(v: string): void
}

export function detectEnv(storage: KeyValue | null): Env {
  const lsGet = (k: string) => {
    try {
      return storage?.getItem(k) ?? null
    } catch {
      return null
    }
  }
  const lsSet = (k: string, v: string) => {
    try {
      storage?.setItem(k, v)
    } catch {
      // private mode or a full quota
    }
  }
  const ua = navigator.userAgent
  const ios = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return {
    ios,
    standalone,
    desktop: matchMedia('(hover: hover) and (pointer: fine)').matches,
    lastExport() {
      const n = Number(lsGet(K_EXPORT))
      return n > 0 ? n : null
    },
    setLastExport(t) {
      lsSet(K_EXPORT, String(t))
    },
    persisted() {
      const v = lsGet(K_PERSIST)
      return v === null ? null : v === '1'
    },
    setPersisted(v) {
      lsSet(K_PERSIST, v ? '1' : '0')
    },
    lang: () => lsGet(K_LANG),
    setLang(v) {
      lsSet(K_LANG, v)
    },
  }
}
