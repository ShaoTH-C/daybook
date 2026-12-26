// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { unzipSync, strFromU8 } from 'fflate'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { startApp } from '../src/app'
import { pack } from '../src/archive'
import type { DateKey, Entry, KeyValue, VaultHeader } from '../src/contract'
import { detectEnv } from '../src/env'
import { createSealedFuse } from '../src/fuse'
import { setLang, t } from '../src/i18n'
import { openStore } from '../src/store'
import { unlock } from '../src/vault'
import { damageRow, makeV1, rawRows } from './v1'

const FAST = { algo: 'argon2id', m: 256, t: 1, p: 1 } as const
const PW = 'long enough to test'
const NOW = new Date(2026, 11, 22, 18)
const day = (s: string) => s as DateKey
const at = NOW.getTime() - 3 * 864e5

const V1: Entry[] = [
  { date: day('2025-12-22'), body: '飞机晚点四个小时。\n在机场吃了面。', createdAt: at, updatedAt: at },
  { date: day('2026-12-20'), body: 'Soup, and rain all day.', createdAt: at, updatedAt: at },
  { date: day('2026-12-22'), body: '今天下雨。', createdAt: at, updatedAt: at },
]

let n = 0
let name: string
let root: HTMLElement
let storage: KeyValue
let files: { name: string; bytes: Uint8Array }[]

const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T & HTMLElement>(sel)
const area = () => $<HTMLTextAreaElement>('textarea')
const seen = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text), { timeout: 4000 })
const button = (text: string) => {
  const b = [...root.querySelectorAll('button, a')].find(e => e.textContent === text)
  if (!b) throw new Error(`no ${text} in ${root.textContent}`)
  return b as HTMLElement
}
const goto = async (hash: string, ready: string) => {
  location.hash = hash
  await vi.waitFor(() => expect($(ready)).not.toBeNull(), { timeout: 4000 })
}
const type = (el: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
  if (!el) throw new Error('no field')
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const submit = () => $('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
const field = (nm: string) => $<HTMLInputElement>(`input[name="${nm}"]`)

async function start() {
  const store = await openStore(name)
  return startApp(root, { store, storage, env: detectEnv(storage), now: () => NOW, kdf: FAST }, e => {
    throw e
  })
}

async function encrypt() {
  await goto('#/archive', '.vault')
  button(t.encrypt).click()
  type(field('new'), PW)
  type(field('again'), PW)
  submit()
  await vi.waitFor(() => expect($('.code')).not.toBeNull(), { timeout: 4000 })
  const code = $('.code')?.textContent?.trim() ?? ''
  submit()
  await seen(t.sealedNow)
  return code
}

async function unlockWith(secret: string) {
  type(field('current'), secret)
  submit()
}

async function lockAndDamage(date: string) {
  button(t.lockNow).click()
  await seen(t.locked)
  await damageRow(name, date)
}

function importFile(entries: Entry[]) {
  const input = $<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('no file input')
  Object.defineProperty(input, 'files', { value: [new File([pack(entries, at) as Uint8Array<ArrayBuffer>], 'daybook.zip')] })
  input.dispatchEvent(new Event('change'))
}

beforeEach(async () => {
  name = `daybook:app-${n++}`
  files = []
  const values = new Map<string, string>()
  storage = {
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => void values.set(k, v),
    removeItem: k => void values.delete(k),
  }
  document.body.innerHTML = '<main id="app"></main>'
  root = document.getElementById('app') as HTMLElement
  location.hash = ''
  history.replaceState(null, '')
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('scrollTo', () => {})
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) files.push({ name: this.download, bytes: new Uint8Array() })
    else if (this.hash) location.hash = this.hash
    this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  const RealFile = File
  vi.stubGlobal(
    'File',
    class extends RealFile {
      constructor(parts: BlobPart[], fileName: string, opts?: FilePropertyBag) {
        super(parts, fileName, opts)
        last = parts[0] as Uint8Array
      }
    },
  )
  setLang('zh')
  await makeV1(name, V1)
})

let last: Uint8Array

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('without a password', () => {
  test('an old diary opens on today with last year below it', async () => {
    await start()
    await seen('去年 · 2025年12月22日 周一')
    expect(area()?.value).toBe('今天下雨。')
    expect($('.foot')?.textContent).toBe('4 字')
    expect((await rawRows(name)).rows).toEqual(V1)
  })

  test('typing is saved and only that day changes', async () => {
    const app = await start()
    await seen('去年')
    type(area(), '今天下雨。鞋湿了。')
    expect(await app.settled()).toBe(true)
    const { rows } = await rawRows(name)
    expect(rows.map(r => r.body)).toEqual([V1[0]?.body, V1[1]?.body, '今天下雨。鞋湿了。'])
  })

  test('search marks the line, opens the day at the hit, and Back finds the same results', async () => {
    await start()
    await seen('去年')
    await goto('#/archive', '.row')
    type($<HTMLInputElement>('.search'), '面')
    expect($('.count')?.textContent).toBe('1 篇')
    expect($('.item mark')?.textContent).toBe('面')
    expect($('.item p')?.textContent).toBe('在机场吃了面。')
    const id = $<HTMLAnchorElement>('.item')
    id?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await goto('#/d/2025-12-22', 'textarea')
    await vi.waitFor(() => expect($('.marks mark')?.textContent).toBe('面'))
    expect(area()?.selectionStart).toBe(V1[0]?.body.indexOf('面'))
    expect($('.marks')?.textContent).toBe(area()?.value)

    type(area(), `${area()?.value}！`)
    expect($('.marks')).toBeNull()
    history.back()
    await vi.waitFor(() => expect($<HTMLInputElement>('.search')?.value).toBe('面'), { timeout: 4000 })
    expect($('.count')?.textContent).toBe('1 篇')
  })

  test('no match says so', async () => {
    await start()
    await goto('#/archive', '.row')
    type($<HTMLInputElement>('.search'), '火星')
    expect($('.count')?.textContent).toBe('没有找到“火星”')
    expect($('.item')).toBeNull()
  })

  test('chinese and latin text are told apart for their quotes', async () => {
    const kinds = (sel: string) => [...root.querySelectorAll(sel)].map(e => ['han', 'latin', 'mixed'].find(c => e.classList.contains(c)))
    await start()
    await goto('#/archive', '.row')
    expect(kinds('.row .t')).toEqual(['han', 'latin', 'han'])
    type($<HTMLInputElement>('.search'), 'rain')
    expect(kinds('.item p')).toEqual(['latin'])
    await goto('#/d/2026-12-22', 'textarea')
    expect(kinds('.page, .past p')).toEqual(['han', 'han'])

    type(area(), '“')
    await vi.waitFor(() => expect(kinds('.page')).toEqual([undefined]))
    area()?.dispatchEvent(new Event('compositionstart'))
    type(area(), '“jintian')
    await new Promise(r => setTimeout(r, 300))
    expect(kinds('.page')).toEqual([undefined])
    type(area(), '“今天”')
    area()?.dispatchEvent(new Event('compositionend'))
    await vi.waitFor(() => expect(kinds('.page')).toEqual(['han']))
    type(area(), 'It wasn’t me.')
    await vi.waitFor(() => expect(kinds('.page')).toEqual(['latin']))
    type(area(), '她说“it’s fine”。')
    await vi.waitFor(() => expect(kinds('.page')).toEqual(['mixed']))
    type(area(), '她说“‘还行’”。')
    await vi.waitFor(() => expect(kinds('.page')).toEqual(['han']))
  })

  test('the list links back to today', async () => {
    await start()
    await goto('#/archive', '.row')
    expect(button('今天').getAttribute('href')).toBe('#/d/2026-12-22')
  })

  test('an import downloads a backup first and reports what changed', async () => {
    await start()
    await goto('#/archive', '.row')
    importFile([{ date: day('2026-12-19'), body: '去还书。', createdAt: at, updatedAt: at }])
    await seen('新增 1 篇，更新 0 篇，合并 0 篇，未变 0 篇')
    expect(files.map(f => f.name)).toEqual(['daybook-backup-2026-12-22.zip'])
    expect((await rawRows(name)).rows.map(r => r.date)).toContain('2026-12-19')
  })

  test('the language switch is remembered', async () => {
    await start()
    await goto('#/archive', '.row')
    button('English').click()
    await seen('December 2026')
    expect(storage.getItem('daybook:lang')).toBe('en')
    setLang('zh')
  })

  test('a new diary stays empty across language and view changes', async () => {
    name += '-empty'
    await start()
    await seen('English')
    expect(area()?.value).toBe('')
    expect($('.notes a')).toBeNull()
    button('English').click()
    await seen('All days')
    expect($('.notes a')).toBeNull()
    await goto('#/archive', '.empty')
    expect($('.empty')?.textContent).toBe('No entries yet')
    expect($('.empty a')).toBeNull()
    button('中文').click()
    await seen('还没有日记')
    expect($('.empty a')).toBeNull()
    expect((await rawRows(name)).rows).toEqual([])
  })

  test('a draft older than the saved page is merged into it, not dropped', async () => {
    storage.setItem('daybook:draft', JSON.stringify({ date: '2026-12-22', body: '另一个窗口里没存上的一段', at: at - 60_000 }))
    await start()
    await vi.waitFor(() => expect(area()?.value).toContain('没存上的一段'))
    const { rows } = await rawRows(name)
    expect(rows.length).toBe(3)
    expect(rows.find(r => r.date === '2026-12-22')?.body).toBe('今天下雨。\n\n---\n\n另一个窗口里没存上的一段')
    expect(storage.getItem('daybook:draft')).toBeNull()
  })

  test('an old draft that is already in the page changes nothing', async () => {
    storage.setItem('daybook:draft', JSON.stringify({ date: '2026-12-22', body: '今天', at: at - 60_000 }))
    await start()
    await seen('去年')
    expect((await rawRows(name)).rows).toEqual(V1)
    expect(storage.getItem('daybook:draft')).toBeNull()
  })

  test('a draft left by a crash is saved before the page can overwrite it', async () => {
    storage.setItem('daybook:draft', JSON.stringify({ date: '2026-12-22', body: '今天下雨。还没存的一句', at: NOW.getTime() }))
    await start()
    await vi.waitFor(() => expect(area()?.value).toBe('今天下雨。还没存的一句'))
    expect((await rawRows(name)).rows.at(-1)?.body).toBe('今天下雨。还没存的一句')
    expect(storage.getItem('daybook:draft')).toBeNull()
  })
})

describe('with a password', () => {
  test('refuses short and mistyped passwords, and changes nothing until the code has been shown', async () => {
    await start()
    await goto('#/archive', '.vault')
    button(t.encrypt).click()
    expect(root.textContent).toContain(t.noReset)
    expect(button(t.exportFirst)).toBeTruthy()
    type(field('new'), 'short')
    type(field('again'), 'short')
    submit()
    await seen(t.tooShort)
    type(field('new'), PW)
    type(field('again'), PW + 'x')
    submit()
    await seen(t.mismatch)
    type(field('again'), PW)
    submit()
    await vi.waitFor(() => expect($('.code')).not.toBeNull(), { timeout: 4000 })
    expect((await rawRows(name)).rows).toEqual(V1)
    button(t.cancel).click()
    await seen(t.plainNow)
    expect((await rawRows(name)).header).toBeUndefined()
  })

  test('encrypt, lock, wrong password, unlock: search, last year and export still work', async () => {
    await start()
    await encrypt()
    const raw = JSON.stringify(await rawRows(name))
    expect(raw).not.toContain('下雨')
    expect(raw).not.toContain('Soup')

    button(t.lockNow).click()
    await seen(t.locked)
    expect(root.textContent).not.toContain('Soup')
    expect(root.querySelectorAll('.row')).toHaveLength(0)

    await unlockWith('not the password')
    await seen(t.wrongTryCode)
    await unlockWith(PW)
    await vi.waitFor(() => expect($('.row')).not.toBeNull(), { timeout: 4000 })

    type($<HTMLInputElement>('.search'), '机场')
    await vi.waitFor(() => expect($('.item p')?.textContent).toBe('在机场吃了面。'))
    button(t.export).click()
    await seen(t.exported)
    expect(root.textContent).toContain('上次导出：今天')
    const zip = unzipSync(last)
    expect(strFromU8(zip['entries/2026-12-20.md'] as Uint8Array)).toBe('Soup, and rain all day.')
    expect(Object.keys(zip)).toHaveLength(4)

    await goto('#/d/2026-12-22', 'textarea')
    await seen('去年 · 2025年12月22日 周一')
  })

  test('typing in an unlocked diary leaves no plain text in the draft slot or the database', async () => {
    const drafts: string[] = []
    const set = storage.setItem
    storage.setItem = (k, v) => {
      if (k === 'daybook:draft') drafts.push(v)
      set(k, v)
    }
    const app = await start()
    await encrypt()
    await goto('#/d/2026-12-22', 'textarea')
    type(area(), '谁也不告诉')
    await vi.waitFor(() => expect(drafts.length).toBe(1))
    expect(drafts[0]).not.toContain('谁也不告诉')
    expect(await app.settled()).toBe(true)
    expect(JSON.stringify(await rawRows(name))).not.toContain('谁也不告诉')
    expect(storage.getItem('daybook:draft')).toBeNull()
  })

  test('the recovery code opens it and can set a new password', async () => {
    await start()
    const code = await encrypt()
    expect(code).toMatch(/^([A-Z2-7]{4} ){12}[A-Z2-7]{4}$/)
    button(t.changePass).click()
    type(field('current'), code.toLowerCase())
    type(field('new'), 'a different one')
    type(field('again'), 'a different one')
    submit()
    await seen(t.changed)
    button(t.lockNow).click()
    await seen(t.locked)
    await unlockWith(PW)
    await seen(t.wrongTryCode)
    await unlockWith('a different one')
    await vi.waitFor(() => expect($('.row')).not.toBeNull(), { timeout: 4000 })
  })

  test('a wrong current password changes nothing', async () => {
    await start()
    await encrypt()
    const before = (await rawRows(name)).header
    button(t.changePass).click()
    type(field('current'), 'wrong one')
    type(field('new'), 'a different one')
    type(field('again'), 'a different one')
    submit()
    await seen(t.wrong)
    expect((await rawRows(name)).header).toEqual(before)
  })

  test('turning it off gives back the plain diary, byte for byte', async () => {
    await start()
    await encrypt()
    button(t.turnOff).click()
    expect((await rawRows(name)).header).toBeDefined()
    submit()
    await seen(t.plainNow)
    expect(await rawRows(name)).toEqual({ rows: V1, header: undefined })
  })

  test('an import downloads no plain backup', async () => {
    await start()
    await encrypt()
    importFile([{ date: day('2026-12-19'), body: '去还书。', createdAt: at, updatedAt: at }])
    await seen('新增 1 篇，更新 0 篇，合并 0 篇，未变 0 篇')
    expect(files).toEqual([])
  })

  test('opens when the entry of today is damaged and names the day', async () => {
    await start()
    await encrypt()
    await lockAndDamage('2026-12-22')
    await unlockWith(PW)
    await seen(t.damaged('2026-12-22'))
    expect(root.querySelectorAll('.row')).toHaveLength(2)
  })

  test('a draft of a damaged day is on its page again and the entry stays as it is', async () => {
    const app = await start()
    await encrypt()
    await lockAndDamage('2026-12-20')
    const { rows, header } = await rawRows(name)
    const key = await unlock(header as VaultHeader, PW)
    createSealedFuse(key, storage).write(day('2026-12-20'), '没存上的一句', NOW.getTime())
    await vi.waitFor(() => expect(storage.getItem('daybook:draft')).not.toBeNull())
    await unlockWith(PW)
    await vi.waitFor(() => expect(area()?.value).toBe('没存上的一句'), { timeout: 4000 })
    expect(location.hash).toBe('#/d/2026-12-20')
    await seen('保存失败')
    expect((await rawRows(name)).rows).toEqual(rows)
    expect((await createSealedFuse(key, storage).recover())?.body).toBe('没存上的一句')
    type(area(), '')
    expect(await app.settled()).toBe(true)
    expect(storage.getItem('daybook:draft')).toBeNull()
  })

  test('turning it off names the damaged day that stops it', async () => {
    await start()
    await encrypt()
    await lockAndDamage('2026-12-20')
    await unlockWith(PW)
    await seen(t.damaged('2026-12-20'))
    button(t.turnOff).click()
    submit()
    await vi.waitFor(() => expect($('.panel .bad')?.textContent).toBe(t.damaged('2026-12-20')))
    expect((await rawRows(name)).header).toBeDefined()
  })

  test('a second window that missed the switch shows the lock instead of writing plain text', async () => {
    await start()
    await seen('去年')
    const other = await openStore(name)
    const { createVault } = await import('../src/vault')
    const made = await createVault(PW, 1, FAST)
    await other.seal(made.header, made.vault)
    window.dispatchEvent(new Event('focus'))
    await seen(t.locked)
    await unlockWith(PW)
    await vi.waitFor(() => expect(area()?.value).toBe('今天下雨。'), { timeout: 4000 })
  })

  test('unlocking after another window turned encryption off opens the plain diary', async () => {
    await start()
    await encrypt()
    button(t.lockNow).click()
    await seen(t.locked)
    const other = await openStore(name)
    const header = await other.header()
    if (!header) throw new Error('no header')
    other.use(header, await unlock(header, PW))
    await other.unseal()
    await unlockWith(PW)
    await vi.waitFor(() => expect($('.row')).not.toBeNull(), { timeout: 4000 })
    expect(root.textContent).toContain(t.plainNow)
  })

  test('text typed in a window that missed the switch stays on the page with an explanation', async () => {
    await start()
    await seen('去年')
    const other = await openStore(name)
    const { createVault } = await import('../src/vault')
    const made = await createVault(PW, 1, FAST)
    await other.seal(made.header, made.vault)
    type(area(), '今天下雨。刚打的字')
    await seen(t.copyFirst)
    expect(area()?.value).toBe('今天下雨。刚打的字')
    expect(JSON.stringify(await rawRows(name))).not.toContain('刚打的字')
  })
})
