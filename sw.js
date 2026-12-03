/**
 * Service Worker：離線快取與版本清理 (sw.js)
 * 版本：v3.0.0（網路優先策略、ignoreSearch 離線相容、自動清除舊版快取）
 */

const CACHE_NAME = 'rolling-ttt-pwa-v3.1.0';


const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/config.js',
  './js/engine.js',
  './js/account.js',
  './js/network.js',
  './js/cosmetics.js',
  './js/audio.js',
  './js/hub.js',
  './js/worker.js',
  './js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((asset) => cache.add(new Request(asset, { cache: 'reload' })))
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  // 外部連線（Firebase Auth / Realtime DB / CDN）直接放行，不攔截快取
  if (url.origin !== location.origin) return;

  // 網路優先（Network First）：有網路時抓取最新版並更新快取；斷網時自動讀取本機快取（忽略 ?v= 參數）
  event.respondWith(
    fetch(event.request)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkRes;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((cachedRes) => {
          if (cachedRes) return cachedRes;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true });
          }
          return Response.error();
        })
      )
  );
});
