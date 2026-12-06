/**
 * 部件九：PWA 離線快取與版本同步 Service Worker (sw.js)
 * 版本：v3.9.1
 * - 統一快取版本為 rolling-ttt-v3.9.1，啟用時自動清除所有舊版快取
 * - 新增 admin.html 與 js/telemetry.js 至應用程式殼層清單
 * - 針對同源程式碼與樣式採用網路優先（離線自動降級快取），徹底避免更新後載入舊版 JS/Worker
 */

const APP_VERSION = '3.9.1';
const CACHE_NAME = `rolling-ttt-v${APP_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './css/style.css',
  './data/puzzles.json',
  './js/config.js',
  './js/engine.js',
  './js/puzzle_solver.js',
  './js/audio.js',
  './js/catalog_pieces.js',
  './js/catalog_vfx.js',
  './js/catalog_env.js',
  './js/cosmetics.js',
  './js/account.js',
  './js/network.js',
  './js/telemetry.js',
  './js/worker.js',
  './js/hub.js',
  './js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
          )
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
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 每日題庫永遠優先抓取最新雲端資料，離線時才回退快取
  if (url.pathname.endsWith('/daily_puzzle.json')) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // 同源 HTML / JS / CSS / JSON：網路優先確保即時取得最新版本，離線自動無縫切換快取
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.ok && resp.type === 'basic') {
          const copy = resp.clone();
          const cleanUrl = `${url.origin}${url.pathname}`;
          caches.open(CACHE_NAME).then((cache) => cache.put(cleanUrl, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return caches.match('./index.html', { ignoreSearch: true });
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});
