// vite.config.ts fills in the version and the file list
const PREFIX = 'daybook:shell:'
const CACHE = PREFIX + __VERSION__
const FILES = __FILES__ // path -> sha-256

const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')

// while a deploy spreads, a CDN can serve the old index.html with new scripts
async function add(cache, [path, sha]) {
  const res = await fetch(path, { cache: 'reload' })
  const got = hex(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()))
  if (!res.ok || got !== sha) throw new Error(`${path} does not match this version`)
  await cache.put(path, res)
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(cache => Promise.all(Object.entries(FILES).map(f => add(cache, f)))))
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(names => Promise.all(names.filter(n => n.startsWith(PREFIX) && n !== CACHE).map(n => caches.delete(n)))),
  )
})

self.addEventListener('message', e => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', e => {
  const { request } = e
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return
  const wanted = request.mode === 'navigate' ? 'index.html' : request
  e.respondWith(
    caches
      .open(CACHE)
      .then(cache => cache.match(wanted))
      .then(hit => hit ?? fetch(request)),
  )
})
