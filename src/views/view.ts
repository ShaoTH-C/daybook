import type { DateKey, Draft, DraftFuse, Journal } from '../contract'
import type { Env } from '../env'

export interface View {
  dispose(): Promise<boolean>
  settled(): Promise<boolean>
}

export interface VaultControl {
  available: boolean
  on(): boolean
  damaged(): DateKey[]
  prepare(password: string): Promise<{ code: string; apply(): Promise<void> }>
  change(secret: string, next: string): Promise<void>
  off(): Promise<void>
  lock(): Promise<boolean>
}

export interface Ctx {
  journal: Journal
  fuse: DraftFuse
  env: Env
  vault: VaultControl
  now: () => Date
  jump: { date: DateKey; query: string; at: number } | null
  unsaved: Draft | null
  // not in history.state, browsers write that to disk
  trail: Map<number, { query: string; shown: number; href: string; top: number }>
  setLang(): void
}
