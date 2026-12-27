// 有網路就用最新版，沒網路才用快取，所以更新後不必改版本號。只處理自己的檔案，不碰 Google 與 AI 的請求。
const CACHE = 'butler';
const FILES = ['./', 'style.css', 'app.js', 'google.js', 'ai.js', 'logic.js', 'demo.js', 'kai.woff2', 'config.js', 'host.js', 'i18n.js', 'vendor/anthropic.js', 'manifest.webmanifest', 'icon-192.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' }); // GitHub Pages 讓瀏覽器留舊檔 10 分鐘，要求每次都確認
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
