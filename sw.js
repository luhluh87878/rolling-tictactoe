/**
 * 5×5 輪轉井字棋 Service Worker (sw.js)
 * 版本：v3.6.0（補齊 puzzle_solver.js 離線快取、快取 Firebase 套件防 4G 波動斷線）
 */

const CACHE_NAME = 'rolling-ttt-pwa-v4.0.0';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/config.js',
  './js/engine.js',
  './js/puzzle_solver.js',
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

const FIREBASE_SDK_URLS = [
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all([
        ...CORE_ASSETS.map((url) =>
          fetch(url, { cache: 'reload', credentials: 'same-origin' })
            .then((res) => (res && res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        ),
        ...FIREBASE_SDK_URLS.map((url) =>
          fetch(url)
            .then((res) => (res && (res.ok || res.type === 'opaque') ? cache.put(url, res) : null))
            .catch(() => null)
        )
      ]))
      .then(() => self.skipWaiting())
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

  if (FIREBASE_SDK_URLS.includes(req.url)) {
    event.respondWith(
      caches.match(req.url).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req.url, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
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
