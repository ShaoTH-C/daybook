import type { DraftFuse, EncryptedBody, KeyValue, SealedFuse, Vault } from './contract'
import { STORAGE_PREFIX } from './contract'
import { parse } from './date'

const KEY = STORAGE_PREFIX + 'draft'
const MAX_BODY = 200_000

function safe(f: () => void) {
  try {
    f()
  } catch {
    // best-effort
  }
}

const local = () => (typeof localStorage === 'undefined' ? null : localStorage)

export function createFuse(storage: KeyValue | null = local()): DraftFuse {
  return {
    write(date, body, at) {
      if (!storage) return
      if (body.length > MAX_BODY) safe(() => storage.removeItem(KEY))
      else safe(() => storage.setItem(KEY, JSON.stringify({ date, body, at })))
    },

    read() {
      if (!storage) return null
      let v: unknown
      try {
        v = JSON.parse(storage.getItem(KEY) ?? 'null')
      } catch {
        return null
      }
      if (typeof v !== 'object' || v === null) return null
      const { date: raw, body, at } = v as Record<string, unknown>
      const date = typeof raw === 'string' ? parse(raw) : null
      if (!date || typeof body !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return null
      return { date, body, at }
    },

    clear() {
      if (storage) safe(() => storage.removeItem(KEY))
    },
  }
}

export function createSealedFuse(vault: Vault, storage: KeyValue | null = local()): SealedFuse {
  let latest = 0
  return {
    write(date, body, at) {
      const n = ++latest
      if (!storage) return
      if (body.length > MAX_BODY) {
        safe(() => storage.removeItem(KEY))
        return
      }
      vault.encrypt(date, body).then(
        sealed => {
          if (n === latest) safe(() => storage.setItem(KEY, JSON.stringify({ date, at, sealed })))
        },
        () => undefined,
      )
    },

    read: () => null,

    async recover() {
      if (!storage) return null
      try {
        const v = JSON.parse(storage.getItem(KEY) ?? 'null') as Record<string, unknown> | null
        const date = typeof v?.date === 'string' ? parse(v.date) : null
        if (!v || !date || typeof v.at !== 'number' || !Number.isFinite(v.at) || !v.sealed) return null
        return { date, at: v.at, body: await vault.decrypt(date, v.sealed as EncryptedBody) }
      } catch {
        return null
      }
    },

    clear() {
      latest++
      if (storage) safe(() => storage.removeItem(KEY))
    },
  }
}
