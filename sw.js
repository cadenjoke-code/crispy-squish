const prefix = 'squishy:' + self.registration.scope + ':'
const version = prefix + 'v4-2'
const files = [
  'index.html', 'dough.js', 'canvas.js', 'art/atlas.js',
  'art/wrap-back.webp', 'art/wrap-front.webp',
  ...Array.from({length: 6}, (_, index) => 'art/crust-' + index + '.webp'),
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
]

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(version)
  await cache.addAll(files.map(file => new Request(new URL(file, self.registration.scope), {cache:'reload'})))
  await self.skipWaiting()
})()))

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key !== version) await caches.delete(key)
  }
  await self.clients.claim()
})()))

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return
  url.search = ''
  if (url.href === self.registration.scope) url.pathname += 'index.html'
  event.respondWith(caches.open(version).then(async cache => (await cache.match(url.href)) || fetch(event.request)))
})
