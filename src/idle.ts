const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel', 'touchmove'] as const

export function lockWhenIdle(limit: number, lock: () => Promise<boolean>, signal: AbortSignal, now = Date.now): void {
  let last = now()
  let busy = false

  async function check() {
    const t = now()
    if (t < last) last = t // clock was set back
    if (t - last < limit || busy) return
    busy = true
    try {
      await lock()
    } finally {
      busy = false
    }
  }

  // timers stop during sleep, the first movement after waking is not activity
  const seen = () => {
    if (now() - last >= limit) void check()
    else last = now()
  }

  for (const s of SIGNS) addEventListener(s, seen, { signal, passive: true, capture: true })
  document.addEventListener('visibilitychange', () => void check(), { signal })
  addEventListener('pageshow', () => void check(), { signal })
  const timer = setInterval(() => void check(), 15_000)
  signal.addEventListener('abort', () => clearInterval(timer))
}
