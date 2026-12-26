// @vitest-environment jsdom
import type { Mock } from 'vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAutosave } from '../src/autosave'
import type { Autosave, DateKey, DraftFuse, Journal } from '../src/contract'

const D = '2026-09-27' as DateKey

let area: HTMLTextAreaElement
let live: Autosave[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  area = document.body.appendChild(document.createElement('textarea'))
})

afterEach(async () => {
  await Promise.all(live.map((a) => a.dispose()))
  live = []
  area.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function setup(opts: { delayMs?: number; onError?: (e: unknown) => void } = {}) {
  const save = vi.fn<Journal['save']>().mockResolvedValue(undefined)
  const fuse: { [K in keyof DraftFuse]: Mock<DraftFuse[K]> } = {
    write: vi.fn(),
    read: vi.fn(() => null),
    clear: vi.fn(),
  }
  const autosave = createAutosave({ save } as Pick<Journal, 'save'> as Journal, fuse, opts)
  live.push(autosave)
  return { autosave, save, fuse }
}

function deferred() {
  let resolve!: () => void
  let reject!: (e: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function fire(target: EventTarget, type: string) {
  target.dispatchEvent(new Event(type, { bubbles: true }))
}

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  fire(document, 'visibilitychange')
}

test('a burst of touches collapses into one save of the last body', async () => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  await vi.advanceTimersByTimeAsync(300)
  autosave.touch({ date: D, body: 'ab' })
  await vi.advanceTimersByTimeAsync(300)
  autosave.touch({ date: D, body: 'abc' })
  await vi.advanceTimersByTimeAsync(499)
  expect(save).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledExactlyOnceWith(D, 'abc', 1100)
})

test('the debounce delay is configurable', async () => {
  const { autosave, save } = setup({ delayMs: 50 })
  autosave.touch({ date: D, body: 'a' })
  await vi.advanceTimersByTimeAsync(50)
  expect(save).toHaveBeenCalledExactlyOnceWith(D, 'a', 50)
})

test('touches during an IME composition are ignored, the one after compositionend saves', async () => {
  const { autosave, save, fuse } = setup()
  fire(area, 'compositionstart')
  autosave.touch({ date: D, body: 'n' })
  autosave.touch({ date: D, body: 'ni' })
  await vi.advanceTimersByTimeAsync(1000)
  await autosave.flush()
  expect(save).not.toHaveBeenCalled()
  expect(fuse.write).not.toHaveBeenCalled()

  fire(area, 'compositionend')
  autosave.touch({ date: D, body: '你' })
  await vi.advanceTimersByTimeAsync(500)
  expect(save).toHaveBeenCalledExactlyOnceWith(D, '你', 1500)
})

test('a touch from the textarea own compositionend handler is not ignored', async () => {
  const { autosave, save } = setup()
  area.addEventListener('compositionend', () => autosave.touch({ date: D, body: '你好' }))
  fire(area, 'compositionstart')
  fire(area, 'compositionend')
  await autosave.flush()
  expect(save).toHaveBeenCalledExactlyOnceWith(D, '你好', 0)
})

test('flush with nothing typed does not save', async () => {
  const { autosave, save } = setup()
  await autosave.flush()
  expect(save).not.toHaveBeenCalled()
})

test('flush right after a save does not save again', async () => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  await autosave.flush()
  await autosave.flush()
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).toHaveBeenCalledOnce()
})

test('hiding the page starts the save before the event handler returns', () => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  setVisibility('hidden')
  expect(save).toHaveBeenCalledExactlyOnceWith(D, 'a', 0)
})

test('the page becoming visible does not save', () => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  setVisibility('visible')
  expect(save).not.toHaveBeenCalled()
})

test.each([
  ['pagehide', () => window],
  ['focusout', () => area],
])('%s starts the save before the event handler returns', (type, target) => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  fire(target(), type)
  expect(save).toHaveBeenCalledExactlyOnceWith(D, 'a', 0)
})

test('a failed save stays dirty, reports the error, and the next flush retries', async () => {
  const onError = vi.fn()
  const { autosave, save, fuse } = setup({ onError })
  const err = new Error('quota')
  save.mockRejectedValueOnce(err)
  autosave.touch({ date: D, body: 'a' })
  await expect(autosave.flush()).resolves.toBeUndefined()
  expect(onError).toHaveBeenCalledExactlyOnceWith(err)
  expect(fuse.clear).not.toHaveBeenCalled()

  await autosave.flush()
  expect(save).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith(D, 'a', 0)
  expect(fuse.clear).toHaveBeenCalledOnce()
})

test('a failed save without onError does not throw', async () => {
  const { autosave, save } = setup()
  save.mockRejectedValueOnce(new Error('quota'))
  autosave.touch({ date: D, body: 'a' })
  await expect(autosave.flush()).resolves.toBeUndefined()
})

test('a touch during a failed save is what the retry saves', async () => {
  const { autosave, save } = setup({ onError: () => {} })
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  const p = autosave.flush()
  autosave.touch({ date: D, body: 'ab' })
  d.reject(new Error('quota'))
  await p
  await autosave.flush()
  expect(save.mock.calls.map((c) => c[1])).toEqual(['a', 'ab'])
})

test('every touch writes the fuse with the snapshot and the time', async () => {
  const { autosave, fuse } = setup()
  autosave.touch({ date: D, body: 'a' })
  await vi.advanceTimersByTimeAsync(100)
  autosave.touch({ date: D, body: 'ab' })
  expect(fuse.write.mock.calls).toEqual([
    [D, 'a', 0],
    [D, 'ab', 100],
  ])
})

test('the fuse is cleared once the save resolves', async () => {
  const { autosave, save, fuse } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  const p = autosave.flush()
  expect(fuse.clear).not.toHaveBeenCalled()
  d.resolve()
  await p
  expect(fuse.clear).toHaveBeenCalledOnce()
})

test('the fuse is kept when a newer touch lands during the save', async () => {
  const { autosave, save, fuse } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  const p = autosave.flush()
  autosave.touch({ date: D, body: 'ab' })
  d.resolve()
  await p
  expect(fuse.clear).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(500)
  expect(save).toHaveBeenLastCalledWith(D, 'ab', 500)
  expect(fuse.clear).toHaveBeenCalledOnce()
})

test('a second flush during a save waits for it instead of saving twice', async () => {
  const { autosave, save } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  const first = autosave.flush()
  let done = false
  const second = autosave.flush().then(() => {
    done = true
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(done).toBe(false)
  d.resolve()
  await Promise.all([first, second])
  expect(save).toHaveBeenCalledOnce()
})

test('a flush during a save saves the newer snapshot after it settles', async () => {
  const { autosave, save } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  void autosave.flush()
  autosave.touch({ date: D, body: 'ab' })
  const second = autosave.flush()
  expect(save).toHaveBeenCalledOnce()
  d.resolve()
  await second
  expect(save.mock.calls.map((c) => c[1])).toEqual(['a', 'ab'])
})

test('dispose saves the pending snapshot', async () => {
  const { autosave, save } = setup()
  autosave.touch({ date: D, body: 'a' })
  await autosave.dispose()
  expect(save).toHaveBeenCalledExactlyOnceWith(D, 'a', 0)
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).toHaveBeenCalledOnce()
})

test('dispose also saves a touch that lands while its save is in flight', async () => {
  const { autosave, save } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  autosave.touch({ date: D, body: 'a' })
  const p = autosave.dispose()
  autosave.touch({ date: D, body: 'ab' })
  d.resolve()
  await p
  expect(save.mock.calls.map((c) => c[1])).toEqual(['a', 'ab'])
})

test('dirty is true from a touch until its save commits', async () => {
  const { autosave, save } = setup()
  const d = deferred()
  save.mockReturnValueOnce(d.promise)
  expect(autosave.dirty()).toBe(false)
  autosave.touch({ date: D, body: 'a' })
  expect(autosave.dirty()).toBe(true)
  const p = autosave.flush()
  expect(autosave.dirty()).toBe(true)
  d.resolve()
  await p
  expect(autosave.dirty()).toBe(false)
})

test('dirty stays true after a failed save', async () => {
  const { autosave, save } = setup({ onError: () => {} })
  save.mockRejectedValueOnce(new Error('quota'))
  autosave.touch({ date: D, body: 'a' })
  await autosave.flush()
  expect(autosave.dirty()).toBe(true)
})

test('a dispose whose save fails still resolves, stays dirty, and page events keep retrying', async () => {
  const onError = vi.fn()
  const { autosave, save, fuse } = setup({ onError })
  save.mockRejectedValueOnce(new Error('quota'))
  autosave.touch({ date: D, body: 'a' })
  await expect(autosave.dispose()).resolves.toBeUndefined()
  expect(onError).toHaveBeenCalledOnce()
  expect(autosave.dirty()).toBe(true)
  expect(fuse.clear).not.toHaveBeenCalled()

  fire(area, 'focusout')
  expect(save).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith(D, 'a', 0)
  await vi.advanceTimersByTimeAsync(0)
  expect(autosave.dirty()).toBe(false)
  expect(fuse.clear).toHaveBeenCalledOnce()
})

test('after a failed dispose, touches during a composition are still ignored', async () => {
  const { autosave, save } = setup({ onError: () => {} })
  save.mockRejectedValueOnce(new Error('quota'))
  autosave.touch({ date: D, body: 'a' })
  await autosave.dispose()
  fire(area, 'compositionstart')
  autosave.touch({ date: D, body: 'an' })
  await autosave.flush()
  expect(save).toHaveBeenLastCalledWith(D, 'a', 0)
})

test('a later dispose that saves detaches from page events', async () => {
  const { autosave, save } = setup({ onError: () => {} })
  save.mockRejectedValueOnce(new Error('quota'))
  autosave.touch({ date: D, body: 'a' })
  await autosave.dispose()
  await autosave.dispose()
  expect(save).toHaveBeenCalledTimes(2)
  expect(autosave.dirty()).toBe(false)

  autosave.touch({ date: D, body: 'ab' })
  fire(area, 'focusout')
  fire(window, 'pagehide')
  setVisibility('hidden')
  expect(save).toHaveBeenCalledTimes(2)
})

test('after dispose, composition events no longer gate touches', async () => {
  const { autosave, save } = setup()
  await autosave.dispose()
  fire(area, 'compositionstart')
  autosave.touch({ date: D, body: 'a' })
  await autosave.flush()
  expect(save).toHaveBeenCalledOnce()
})
