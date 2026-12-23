// Own files: network first, so updates arrive. Pinned library files: cache first.
const CACHE = 'call-of-ar-2';
const SHELL = ['./', 'style.css', 'game.js', 'rules.js', 'models.js', 'net.js', 'steady.js', 'vision.js', 'manifest.webmanifest', 'icon.svg', 'icon-512.png'];
const LIBS = ['cdn.jsdelivr.net', 'storage.googleapis.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function fetchAndStore(req, fresh) {
  const res = await fetch(req, fresh ? { cache: 'no-cache' } : {});
  if (res.ok) (await caches.open(CACHE)).put(req, res.clone()).catch(() => {});
  return res;
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin)
    e.respondWith(fetchAndStore(e.request, true).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
  else if (LIBS.includes(url.hostname))
    e.respondWith(caches.match(e.request).then(hit => hit || fetchAndStore(e.request)));
});
