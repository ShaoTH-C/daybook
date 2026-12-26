import { describe, expect, test } from 'vitest'
import type { DateKey, Entry } from '../src/contract'
import { fold, preview, ranges, search, terms } from '../src/search'

const entry = (body: string, date = '2026-09-27'): Entry => ({ date: date as DateKey, body, createdAt: 1, updatedAt: 1 })
const marked = (e: Entry, q: string) => {
  const { line, marks } = preview(e, q)
  return marks.map(([a, b]) => line.slice(a, b))
}

describe('fold', () => {
  test('ignores case and full-width forms without moving anything', () => {
    expect(fold('ＡＢＣ　Tea，好')).toBe('abc tea,好')
  })

  test('keeps the length of characters whose lower case is longer', () => {
    const s = 'İstanbul and İzmir'
    expect(fold(s)).toHaveLength(s.length)
    expect(fold(s).slice(1, 8)).toBe('stanbul')
  })
})

describe('search', () => {
  const rain = entry('今天下雨了，鞋子湿透。', '2026-01-01')
  const tea = entry('Tea with Grandma.\nShe asked about the bridge.', '2026-01-02')
  const both = entry('下雨，喝 TEA。', '2026-01-03')
  const all = [rain, tea, both]

  test('finds Chinese in the middle of a sentence', () => {
    expect(search(all, '下雨')).toEqual([rain, both])
    expect(search(all, '湿透')).toEqual([rain])
  })

  test('ignores case', () => {
    expect(search(all, 'tea')).toEqual([tea, both])
    expect(search(all, 'GRANDMA')).toEqual([tea])
  })

  test('several words must all be there, on any line and in any order', () => {
    expect(search(all, 'bridge tea')).toEqual([tea])
    expect(search(all, 'tea 雨')).toEqual([both])
    expect(search(all, 'tea　雨')).toEqual([both])
  })

  test('nothing to search for finds nothing', () => {
    expect(search(all, '')).toEqual([])
    expect(search(all, '  　')).toEqual([])
  })

  test('punctuation and pattern characters are taken literally', () => {
    const e = entry('cost (approx.) $5 [a-z]*')
    expect(search([e], '(approx.)')).toEqual([e])
    expect(search([e], '.*')).toEqual([])
  })
})

describe('preview', () => {
  test('shows the matching line, not the first one', () => {
    const e = entry('第一行\n第二行说到了下雨\n第三行')
    expect(preview(e, '下雨').line).toBe('第二行说到了下雨')
    expect(marked(e, '下雨')).toEqual(['下雨'])
  })

  test('marks every hit on the line in the original spelling', () => {
    expect(marked(entry('Tea, tea and TEA'), 'tea')).toEqual(['Tea', 'tea', 'TEA'])
  })

  test('prefers the line with the most words and counts the other lines', () => {
    const e = entry('tea\nbridge\ntea on the bridge\nnothing')
    const p = preview(e, 'tea bridge')
    expect(p.line).toBe('tea on the bridge')
    expect(p.more).toBe(2)
  })

  test('cuts a long line around the hit and says so', () => {
    const e = entry('好'.repeat(300) + '下雨' + '坏'.repeat(300))
    const p = preview(e, '下雨')
    expect(p.line.startsWith('…好')).toBe(true)
    expect(p.line.endsWith('坏…')).toBe(true)
    expect(p.line.length).toBeLessThan(160)
    expect(marked(e, '下雨')).toEqual(['下雨'])
    expect(p.at).toBe(300)
  })

  test('starts a cut Latin line at a word', () => {
    const e = entry('it was somewhere around seventeen eighteen needle here')
    expect(preview(e, 'needle').line).toBe('…eighteen needle here')
  })

  test('does not split an emoji at the cut', () => {
    const e = entry('🌧️'.repeat(40) + 'x needle')
    expect(preview(e, 'needle').line).not.toMatch(/^…[\udc00-\udfff]/)
  })

  test('a hit after an earlier line is located in the whole text', () => {
    const e = entry('ab\ncd needle')
    expect(e.body.slice(preview(e, 'needle').at)).toBe('needle')
  })
})

test('overlapping words give one range', () => {
  expect(ranges('abcabc', ['ab', 'bc', 'abc'])).toEqual([
    [0, 3],
    [3, 6],
  ])
})

test('repeated and mixed-case words are searched once', () => {
  expect(terms('Tea tea ＴＥＡ')).toEqual(['tea'])
})
