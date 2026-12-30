// Aplikacja otwiera się z pamięci telefonu, a nową wersję pobiera w tle.
// Nazwa pamięci zostaje „dad-N”: po niej serwer poznaje wersję, a telefon starą pamięć.
// Po każdej zmianie w static/ podnieś liczbę tutaj i VERSION w app.js. Serwer podaje ją w /api/me.
const C = 'dad-10';
const FILES = ['/', '/app.css', '/app.js', '/manifest.webmanifest', '/icon-180.png', '/icon-192.png', '/beton.jpg', '/archivo-latin.woff2', '/archivo-latin-ext.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES.map(x => new Request(x, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const net = fetch(e.request).then(async r => { if (r.ok) (await caches.open(C)).put(e.request, r.clone()); return r; });
  e.respondWith(caches.open(C).then(c => c.match(e.request)).then(hit => { if (hit) { e.waitUntil(net.catch(() => {})); return hit; } return net; }));
});
