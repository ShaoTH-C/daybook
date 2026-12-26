// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
import { startRouter } from '../src/router'
import { today } from '../src/date'
import type { Route } from '../src/contract'

const now = () => new Date(2026, 8, 27, 12)

beforeEach(() => {
  location.hash = ''
})

const flush = () => new Promise(r => setTimeout(r, 0))

test('empty hash becomes today and is handled once', async () => {
  const handle = vi.fn(async (_r: Route) => {})
  startRouter(handle, now)
  await flush()
  expect(location.hash).toBe(`#/d/${today(now())}`)
  expect(handle).toHaveBeenCalledTimes(1)
  expect(handle.mock.calls[0]?.[0]).toEqual({ view: 'write', date: today(now()) })
})

test('invalid hash is replaced by today', async () => {
  location.hash = '#/d/2026-02-30'
  const handle = vi.fn(async () => {})
  startRouter(handle, now)
  await flush()
  expect(location.hash).toBe(`#/d/${today(now())}`)
  expect(handle).toHaveBeenCalledTimes(1)
})

test('navigations are serialized in order', async () => {
  const order: string[] = []
  let release: () => void = () => {}
  const handle = vi.fn(async (r: { view: string }) => {
    order.push('start:' + r.view)
    if (r.view === 'write') await new Promise<void>(res => (release = res))
    order.push('end:' + r.view)
  })
  startRouter(handle, now)
  await flush()
  location.hash = '#/archive'
  await flush()
  expect(order).toEqual(['start:write'])
  release()
  await flush()
  expect(order).toEqual(['start:write', 'end:write', 'start:archive', 'end:archive'])
})
