/**
 * 5×5 輪轉井字棋 Service Worker (sw.js)
 * 版本：v3.2.1（納入全 60 款圖鑑模組離線快取、自動清除舊快取）
 */

const CACHE_NAME = 'rolling-ttt-pwa-v3.5.5';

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
  './js/catalog_env.js',
  './js/catalog_pieces.js',
  './js/catalog_vfx.js',
  './js/audio.js',
  './js/hub.js',
  './js/app.js',
  './js/worker.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 僅快取同源靜態資源，Firebase 與外部 API 一律直連網路
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
