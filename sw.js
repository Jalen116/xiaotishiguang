/* 肖题拾光 - 离线缓存 Service Worker */
const CACHE = 'xiaoshi-shuati-v58';
// 发布新版本时，这个版本号要和 index.html 里的 ?v= 保持一致
const VER = '58';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css?v=' + VER,
  './js/db.js?v=' + VER,
  './js/legacy.js?v=' + VER,
  './js/parser.js?v=' + VER,
  './js/ocr.js?v=' + VER,
  './js/sample.js?v=' + VER,
  './js/app.js?v=' + VER,
  './js/ai.js?v=' + VER,
  './js/practice.js?v=' + VER,
  './js/guess.js?v=' + VER,
  './js/exam.js?v=' + VER,
  './js/import.js?v=' + VER,
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/brand-mark.png?v=' + VER,
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/xlsx.full.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => (k === CACHE ? null : caches.delete(k)))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
