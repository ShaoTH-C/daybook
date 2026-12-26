import { DAY_START_HOUR } from './contract'
import type { DateKey, DateLib } from './contract'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function cal(y: number, m: number, d: number): Date {
  const t = new Date(2000, 0, 1)
  t.setFullYear(y, m - 1, d) // new Date(y, ...) reads 0-99 as 1900-1999
  return t
}

function fields(s: string): [number, number, number] {
  return [Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10))]
}

function key(t: Date): DateKey {
  return `${pad(t.getFullYear(), 4)}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}` as DateKey
}

export function today(now: Date): DateKey {
  const back = now.getHours() < DAY_START_HOUR ? 1 : 0
  return key(cal(now.getFullYear(), now.getMonth() + 1, now.getDate() - back))
}

export function shift(date: DateKey, days: number): DateKey {
  const [y, m, d] = fields(date)
  return key(cal(y, m, d + days))
}

export function parse(s: string): DateKey | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const [y, m, d] = fields(s)
  const k = key(cal(y, m, d))
  return k === s ? k : null
}

export const weekday = (date: DateKey): number => cal(...fields(date)).getDay()

export function label(date: DateKey): string {
  const [y, m, d] = fields(date)
  return `${y}年${m}月${d}日 ${WEEKDAYS[weekday(date)]}`
}

export const dateLib: DateLib = { today, shift, parse, label }
