// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { lockWhenIdle } from '../src/idle'

const MIN = 60_000
let off: AbortController

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  off = new AbortController()
})

afterEach(() => {
  off.abort()
  vi.useRealTimers()
})

function watch(answer = true) {
  const lock = vi.fn(async () => answer)
  lockWhenIdle(10 * MIN, lock, off.signal)
  return lock
}

const wait = (min: number) => vi.advanceTimersByTimeAsync(min * MIN)

test('locks after ten quiet minutes and not before', async () => {
  const lock = watch()
  await wait(9.7)
  expect(lock).not.toHaveBeenCalled()
  await wait(0.6)
  expect(lock).toHaveBeenCalled()
})

test('typing, moving the mouse and scrolling keep it open', async () => {
  const lock = watch()
  for (const type of ['input', 'pointermove', 'wheel', 'keydown']) {
    await wait(9)
    document.dispatchEvent(new Event(type, { bubbles: true }))
  }
  await wait(9)
  expect(lock).not.toHaveBeenCalled()
})

test('waking a laptop up by moving the mouse locks instead of extending', () => {
  const lock = watch()
  vi.setSystemTime(Date.now() + 60 * MIN)
  document.dispatchEvent(new Event('pointermove', { bubbles: true }))
  expect(lock).toHaveBeenCalledOnce()
})

test('coming back to a page left open checks at once', () => {
  const lock = watch()
  vi.setSystemTime(Date.now() + 11 * MIN)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(lock).toHaveBeenCalledOnce()
})

test('keeps trying while something could not be saved', async () => {
  const lock = watch(false)
  await wait(11)
  expect(lock.mock.calls.length).toBeGreaterThan(1)
})

test('a clock set back does not postpone the lock for hours', async () => {
  const lock = watch()
  vi.setSystemTime(Date.now() - 5 * 60 * MIN)
  await wait(11)
  expect(lock).toHaveBeenCalled()
})

test('stops with the session', async () => {
  const lock = watch()
  off.abort()
  await wait(30)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(lock).not.toHaveBeenCalled()
})
