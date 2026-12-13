importScripts('config.js');
const CACHE = appCacheName();
const ASSETS = [
  './', 'index.html', 'styles.css', 'config.js', 'logic.js', 'tools.js', 'sync.js', 'app.js', 'crypto.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/fraunces-500.woff2', 'fonts/fraunces-600.woff2'
];
function isCore(url, request) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname;
  return /\.(html|js|css)$/.test(path) || path.endsWith('/manifest.webmanifest') || /\/$/.test(path);
}
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request; const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return; // never touch AI API calls or rate feeds
  if (u.pathname.endsWith('/manifest.webmanifest')) {
    e.respondWith(new Response(JSON.stringify(appManifest()), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } }));
    return;
  }
  if (isCore(u, r)) {
    e.respondWith(fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
      return res;
    }).catch(() => caches.match(r, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
    return;
  }
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => {
    const net = fetch(r).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); } return res; }).catch(() => hit || caches.match('index.html'));
    return hit || net;
  }));
});
