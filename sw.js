/* Cache-first for the Stockfish files and third-party libs, so the heavy download happens once. */
const CACHE = 'chess-zen-v1';
const THIRD = ['cdnjs.cloudflare.com', 'unpkg.com', 'chessboardjs.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const engine = url.origin === location.origin && url.pathname.includes('/engine/') && !url.pathname.endsWith('manifest.json');
  if (!engine && !THIRD.includes(url.hostname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
    return res;
  })());
});
