// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  vi.resetModules()
})

test.each(['?demo', '?demo=en#/archive', '?demo=zh'])('old link %s leaves private storage alone', async query => {
  document.body.innerHTML = '<main id="app"></main>'
  history.replaceState(null, '', '/daybook/' + query)
  const open = vi.spyOn(indexedDB, 'open')
  const remove = vi.spyOn(indexedDB, 'deleteDatabase')
  const storage = vi.spyOn(window, 'localStorage', 'get')

  await import('../src/main')

  expect(document.querySelector('#app a')?.getAttribute('href')).toBe('./')
  expect(document.querySelector('textarea')).toBeNull()
  expect(open).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  expect(storage).not.toHaveBeenCalled()
})
