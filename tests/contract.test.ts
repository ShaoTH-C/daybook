import { expect, test } from 'vitest'
import { DAY_START_HOUR, MERGE_DIVIDER, STORAGE_PREFIX } from '../src/contract'

test('constants', () => {
  expect(DAY_START_HOUR).toBe(4)
  expect(STORAGE_PREFIX).toBe('daybook:')
  expect(MERGE_DIVIDER).toContain('---')
})
