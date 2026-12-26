// 'YYYY-MM-DD', local time, only date.ts makes these
export type DateKey = string & { readonly __brand: 'DateKey' }

export const DAY_START_HOUR = 4

export const STORAGE_PREFIX = 'daybook:'

export const MERGE_DIVIDER = '\n\n---\n\n'

export interface Entry {
  date: DateKey
  body: string // '' = cleared, the record stays
  createdAt: number // epoch ms
  updatedAt: number
}

export class StaleWriteError extends Error {}
export class ArchiveError extends Error {}
export class VaultChangedError extends Error {}

export interface Store {
  all(): Promise<Entry[]>
  get(date: DateKey): Promise<Entry | undefined>
  // StaleWriteError unless the stored updatedAt matches, undefined = must not exist yet
  put(entry: Entry, expectedUpdatedAt: number | undefined): Promise<void>
  putAll(entries: Entry[], seen: Entry[]): Promise<void>
  persist(): Promise<boolean>
}

export interface VaultStore extends Store {
  header(): Promise<VaultHeader | undefined>
  use(header: VaultHeader, vault: Vault): void
  forget(): void
  seal(header: VaultHeader, vault: Vault): Promise<void>
  unseal(): Promise<void>
  rewrap(next: VaultHeader): Promise<void>
  damaged(): DateKey[]
}

export type JournalEvent =
  | { type: 'change'; date: DateKey; source: 'local' | 'external' }
  | { type: 'reset' }

export interface Journal {
  get(date: DateKey): Entry | undefined
  save(date: DateKey, body: string, now: number): Promise<void>
  dates(): DateKey[]
  all(): Entry[]
  onThisDay(date: DateKey): Entry[]
  refresh(): Promise<void>
  importMerge(incoming: Entry[]): Promise<MergeResult>
  exclusive<T>(job: () => Promise<T>): Promise<T>
  subscribe(fn: (e: JournalEvent) => void): () => void
}

export interface MergeResult {
  added: number
  updated: number
  unchanged: number
  conflicts: number
}

export interface Archive {
  pack(entries: Entry[], exportedAt: number): Uint8Array
  unpack(bytes: Uint8Array): Entry[]
  // empty never overwrites text, a body that contains the other wins
  // else newer + MERGE_DIVIDER + older, counted as a conflict
  merge(current: Entry[], incoming: Entry[]): { entries: Entry[]; result: MergeResult }
}

export interface ArchiveJson {
  app: 'daybook'
  version: 1
  exportedAt: number
  entries: Entry[]
}

export interface DateLib {
  today(now: Date): DateKey
  shift(date: DateKey, days: number): DateKey
  parse(s: string): DateKey | null
  label(date: DateKey): string
}

export interface Autosave {
  touch(snapshot: { date: DateKey; body: string }): void
  flush(): Promise<void>
  dispose(): Promise<void>
  dirty(): boolean
}

export interface Draft {
  date: DateKey
  body: string
  at: number
}

export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface DraftFuse {
  write(date: DateKey, body: string, at: number): void
  read(): Draft | null
  clear(): void
}

// read() is always null, decrypting is async
export interface SealedFuse extends DraftFuse {
  recover(): Promise<Draft | null>
}

export interface SearchHit {
  entry: Entry
  line: string
  marks: [number, number][]
  at: number
  more: number
}

export type Route =
  | { view: 'write'; date: DateKey }
  | { view: 'archive' }

export const VAULT_FORMAT = 1

// m in KiB
export type KdfParams =
  | { algo: 'argon2id'; m: number; t: number; p: number }
  | { algo: 'hkdf' }

export interface WrappedKey {
  kdf: KdfParams
  salt: string
  iv: string
  ct: string
}

export const LOCK_AFTER_MIN = 10

export interface VaultHeader {
  id: string // one per DEK, survives a passphrase change
  format: number
  createdAt: number
  passphrase: WrappedKey
  recovery?: WrappedKey
}

export interface EncryptedBody {
  iv: string
  ct: string
}

export interface EncryptedRow {
  date: DateKey
  createdAt: number
  updatedAt: number
  body: EncryptedBody
}

export class LockedError extends Error {}
export class WrongKeyError extends Error {}
export class VaultFormatError extends Error {}

export interface Vault {
  encrypt(date: DateKey, body: string): Promise<EncryptedBody>
  decrypt(date: DateKey, body: EncryptedBody): Promise<string>
  locked(): boolean
  lock(): void
}
