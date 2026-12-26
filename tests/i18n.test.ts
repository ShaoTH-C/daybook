// @vitest-environment jsdom
import { expect, test } from 'vitest'
import type { DateKey } from '../src/contract'
import { dayLabel, monthLabel, pickLang, setLang, shortWeekday, t } from '../src/i18n'

const D = '2026-09-27' as DateKey

test('follows the browser unless a choice was saved', () => {
  expect(pickLang(null, 'zh-CN')).toBe('zh')
  expect(pickLang(null, 'zh')).toBe('zh')
  expect(pickLang(null, 'en-US')).toBe('en')
  expect(pickLang(null, 'fr')).toBe('en')
  expect(pickLang('en', 'zh-CN')).toBe('en')
  expect(pickLang('nonsense', 'zh-CN')).toBe('zh')
})

test('dates in both languages', () => {
  setLang('zh')
  expect([dayLabel(D), monthLabel(D), shortWeekday(D)]).toEqual(['2026年9月27日 周日', '2026年9月', '周日'])
  setLang('en')
  expect([dayLabel(D), monthLabel(D), shortWeekday(D)]).toEqual(['Sun, Sep 27, 2026', 'September 2026', 'Sun'])
  expect(document.documentElement.lang).toBe('en')
})

test('counts read naturally', () => {
  setLang('en')
  expect([t.words(1), t.words(1234), t.found(1), t.lastExport(1), t.lastExport(0)]).toEqual([
    '1 word',
    '1,234 words',
    '1 entry',
    'Last export: 1 day ago',
    'Last export: today',
  ])
  setLang('zh')
  expect([t.words(1234), t.yearsAgo(1), t.yearsAgo(3)]).toEqual(['1,234 字', '去年', '3 年前'])
})
