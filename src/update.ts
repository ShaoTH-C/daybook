const SETTLE = 1500
const RECHECK = 60 * 60_000

export async function keepFresh(settled: () => Promise<boolean>): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  const updating = sw.controller !== null // false on the first visit
  const reg = await sw.register('./sw.js', { scope: './' })
  let old = false
  let checked = Date.now()

  const hidden = () => document.visibilityState === 'hidden'

  async function swap() {
    if (!hidden() || !(reg.waiting || old)) return
    if (!(await settled()) || !hidden()) return
    if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' })
    else location.reload()
  }

  sw.addEventListener('controllerchange', () => {
    old = updating
    void swap()
  })

  document.addEventListener('visibilitychange', () => {
    if (hidden()) setTimeout(() => void swap(), SETTLE)
    else if (Date.now() - checked > RECHECK) {
      checked = Date.now()
      reg.update().catch(() => undefined)
    }
  })
}
