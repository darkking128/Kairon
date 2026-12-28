// 先用手上的檔案馬上開，背景再整套更新，下次打開就是新版。只處理自己的檔案，不碰 Google 與 AI 的請求。
const CACHE = 'butler';
const FILES = ['./', 'style.css', 'app.js', 'google.js', 'ai.js', 'logic.js', 'demo.js', 'kai.woff2', 'config.js', 'host.js', 'i18n.js', 'vendor/anthropic.js', 'manifest.webmanifest', 'icon-192.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })))));
});
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
// 全部拿到才一起換，免得新舊檔案混著用。GitHub Pages 讓瀏覽器留舊檔 10 分鐘，no-cache 要求每次都確認
async function update() {
  const cache = await caches.open(CACHE);
  const got = await Promise.all(FILES.map(f => fetch(f, { cache: 'no-cache' })));
  if (!got.every(r => r.ok)) return;
  const old = await (await cache.match('app.js'))?.text(), now = await got[FILES.indexOf('app.js')].clone().text(); // 版號寫在 app.js，每版都會變
  await Promise.all(FILES.map((f, i) => cache.put(f, got[i])));
  if (old && old !== now) (await clients.matchAll()).forEach(c => c.postMessage('updated'));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const page = e.request.mode === 'navigate';
  if (page) e.waitUntil(update().catch(() => {})); // 沒網路就下次再更新
  e.respondWith(caches.open(CACHE).then(c => c.match(page ? './' : e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
