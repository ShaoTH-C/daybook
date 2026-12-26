import { LOCK_AFTER_MIN } from './contract'
import type { DateKey, MergeResult } from './contract'
import { label, weekday } from './date'

export type Lang = 'zh' | 'en'

const n = (x: number) => x.toLocaleString('en-US')
const plural = (x: number, one: string, many = one + 's') => `${n(x)} ${x === 1 ? one : many}`

const zh = {
  other: 'English',
  today: '今天',
  list: '目录',
  prevDay: '前一天',
  nextDay: '后一天',
  placeholder: '写点什么',
  words: (c: number) => `${n(c)} 字`,
  yearsAgo: (y: number) => (y === 1 ? '去年' : y === 2 ? '前年' : `${y} 年前`),
  saveFailed: (m: string) => `保存失败：${m}`,
  exportFirst: '先导出一份',
  copyFirst: '加密设置已在其他窗口更改，请复制文字后刷新',
  lastExport: (d: number) => `上次导出：${d ? `${n(d)} 天前` : '今天'}`,
  neverExported: '从未导出',
  export: '导出',
  import: '导入',
  iosTab: '请先添加到主屏幕，7 天不打开可能被清空',
  iosApp: 'Safari 中的日记需导出后在此导入',

  search: '搜索',
  found: (c: number) => `${n(c)} 篇`,
  notFound: (q: string) => `没有找到“${q}”`,
  moreLines: (c: number) => `另有 ${n(c)} 处`,
  showMore: '显示更多',
  empty: '还没有日记',

  keepCopy: '清除浏览器数据会删除日记',
  plainFile: '导出文件不加密',
  exported: '已导出',
  exportFailed: (m: string) => `导出失败：${m}`,
  importFailed: (m: string) => `导入失败：${m}`,
  imported: (r: MergeResult) => `新增 ${n(r.added)} 篇，更新 ${n(r.updated)} 篇，合并 ${n(r.conflicts)} 篇，未变 ${n(r.unchanged)} 篇`,

  encrypt: '加密',
  plainNow: '未加密',
  sealedNow: `已加密 · 闲置 ${LOCK_AFTER_MIN} 分钟自动锁定`,
  lockNow: '锁定',
  changePass: '修改密码',
  turnOff: '关闭加密',
  noReset: '忘记密码无法找回',
  password: '密码',
  newPassword: '新密码',
  currentPassword: '当前密码',
  repeat: '确认密码',
  next: '下一步',
  save: '保存',
  cancel: '取消',
  tooShort: '至少 8 个字符',
  mismatch: '两次输入不一致',
  codeOnce: '恢复码只显示一次。密码和恢复码都丢失后，日记无法打开。',
  startEncrypt: '开始加密',
  working: '请稍等…',
  changed: '密码已修改，恢复码不变',
  failed: (m: string) => `操作失败，内容未改动：${m}`,
  damaged: (days: string) => `已损坏：${days}。导入备份可恢复。`,

  locked: '已锁定',
  open: '解锁',
  wrong: '密码错误',
  wrongTryCode: '密码错误，可改用恢复码',

  openDiary: '打开我的日记',
  storageBlocked: (m: string) => `无法打开本地存储：${m}`,
}

const en: typeof zh = {
  other: '中文',
  today: 'Today',
  list: 'All days',
  prevDay: 'Previous day',
  nextDay: 'Next day',
  placeholder: 'Write something',
  words: c => plural(c, 'word'),
  yearsAgo: y => (y === 1 ? 'Last year' : `${y} years ago`),
  saveFailed: m => `Not saved: ${m}`,
  exportFirst: 'Export a copy first',
  copyFirst: 'Encryption was changed in another window. Copy your text, then reload.',
  lastExport: d => `Last export: ${d ? `${plural(d, 'day')} ago` : 'today'}`,
  neverExported: 'Never exported',
  export: 'Export',
  import: 'Import',
  iosTab: 'Add to the home screen first. Safari may clear a diary not opened for 7 days.',
  iosApp: 'Entries written in Safari: export there, import here',

  search: 'Search',
  found: c => plural(c, 'entry', 'entries'),
  notFound: q => `Nothing found for “${q}”`,
  moreLines: c => `${n(c)} more`,
  showMore: 'Show more',
  empty: 'No entries yet',

  keepCopy: 'Clearing browser data deletes the diary',
  plainFile: 'Exports are not encrypted',
  exported: 'Exported',
  exportFailed: m => `Export failed: ${m}`,
  importFailed: m => `Import failed: ${m}`,
  imported: r => `${n(r.added)} added, ${n(r.updated)} updated, ${n(r.conflicts)} merged, ${n(r.unchanged)} unchanged`,

  encrypt: 'Encrypt',
  plainNow: 'Not encrypted',
  sealedNow: `Encrypted · Locks after ${LOCK_AFTER_MIN} idle minutes`,
  lockNow: 'Lock',
  changePass: 'Change password',
  turnOff: 'Turn off encryption',
  noReset: 'A forgotten password cannot be recovered',
  password: 'Password',
  newPassword: 'New password',
  currentPassword: 'Current password',
  repeat: 'Repeat password',
  next: 'Next',
  save: 'Save',
  cancel: 'Cancel',
  tooShort: 'At least 8 characters',
  mismatch: 'Passwords do not match',
  codeOnce: 'The recovery code is shown once. If you lose it and the password, the diary cannot be opened.',
  startEncrypt: 'Encrypt',
  working: 'One moment…',
  changed: 'Password changed, recovery code unchanged',
  failed: m => `Failed, nothing was changed: ${m}`,
  damaged: days => `Damaged: ${days}. Import a backup to restore.`,

  locked: 'Locked',
  open: 'Unlock',
  wrong: 'Wrong password',
  wrongTryCode: 'Wrong password. The recovery code works too.',

  openDiary: 'Open my diary',
  storageBlocked: m => `Cannot open local storage: ${m}`,
}

export let lang: Lang = 'zh'
export let t = zh

export function setLang(l: Lang): void {
  lang = l
  t = l === 'zh' ? zh : en
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en'
}

export const pickLang = (saved: string | null, browser: string): Lang =>
  saved === 'zh' || saved === 'en' ? saved : /^zh\b/i.test(browser) ? 'zh' : 'en'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const parts = (date: DateKey) => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8)) })

export function dayLabel(date: DateKey): string {
  if (lang === 'zh') return label(date)
  const { y, m, d } = parts(date)
  return `${DAYS[weekday(date)]}, ${MONTHS[m - 1]?.slice(0, 3)} ${d}, ${y}`
}

export function monthLabel(date: DateKey): string {
  const { y, m } = parts(date)
  return lang === 'zh' ? `${y}年${m}月` : `${MONTHS[m - 1]} ${y}`
}

export const shortWeekday = (date: DateKey): string =>
  lang === 'zh' ? label(date).slice(-2) : (DAYS[weekday(date)] ?? '')
