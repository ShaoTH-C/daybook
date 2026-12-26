const CJK = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]'
const WORD = `(?!${CJK})[\\p{L}\\p{N}](?:(?!${CJK})[\\p{L}\\p{M}\\p{N}]|['’.-](?=[\\p{L}\\p{N}]))*`
const UNIT = new RegExp(`${CJK}|${WORD}`, 'gu')

export const countWords = (text: string): number => text.match(UNIT)?.length ?? 0
