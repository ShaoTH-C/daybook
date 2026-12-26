import { expect, test } from 'vitest'
import { countWords } from '../src/count'

test.each([
  ['', 0],
  ['   \n\n', 0],
  ['今天下雨了。', 5],
  ['Rain all day.', 3],
  ['下午改完 report 第3版，还行', 10],
  ["it's a well-known 5.2 kilo cat", 6],
  ['……！？ -- ...', 0],
  ['ひらがなカタカナ', 8],
  ['café naïve', 2],
  ['🌧️ 雨', 1],
])('%j has %i', (text, n) => {
  expect(countWords(text)).toBe(n)
})
