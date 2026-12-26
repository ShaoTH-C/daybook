import { describe, expect, test } from 'vitest'
import { hashFor, parseHash } from '../src/router'

describe('parseHash', () => {
  test('archive', () => {
    expect(parseHash('#/archive')).toEqual({ view: 'archive' })
  })

  test('write with a real date', () => {
    expect(parseHash('#/d/2026-09-27')).toEqual({ view: 'write', date: '2026-09-27' })
  })

  test('rejects bad shapes and impossible dates', () => {
    for (const h of ['', '#/', '#/d/', '#/d/2026-9-27', '#/d/2026-02-30', '#/d/2026-09-27/x', '#/archive/', '#/foo']) {
      expect(parseHash(h)).toBeNull()
    }
  })
})

describe('hashFor', () => {
  test('round-trips', () => {
    for (const h of ['#/archive', '#/d/2028-02-29']) {
      const r = parseHash(h)
      expect(r && hashFor(r)).toBe(h)
    }
  })
})
