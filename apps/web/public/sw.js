/* Frameloom service worker: installable app + an offline page.
 * Deliberately small: only hashed build files and the offline page are cached. Pages, API
 * calls and media always go to the network, so no private data is stored on the device. */
const VERSION = 'v1'
const SHELL = `frameloom-shell-${VERSION}`
const BUILD = `frameloom-build-${VERSION}`
const SHELL_FILES = ['/offline.html', '/favicon.svg', '/icons/icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(SHELL_FILES))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== BUILD).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Pages: always the network; the offline page only when there is none.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')))
    return
  }

  // Hashed build output never changes, so cache it on first use.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(BUILD).then(async (cache) => {
        const hit = await cache.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok) cache.put(req, res.clone())
        return res
      }),
    )
  }
})
