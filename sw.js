/* 肖题拾光 - 离线缓存 Service Worker */
const CACHE = 'xiaoshi-shuati-v65';
// 发布新版本时，这个版本号要和 index.html 里的 ?v= 保持一致
const VER = '65';

// 首屏必需资源：任何一个缓存失败都视为本次安装失败，继续保留旧版完整缓存，避免出现“半套缓存”白屏
const CRITICAL = [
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
  './js/import.js?v=' + VER
];
// 图标与导入解析组件体积较大，逐个缓存；个别失败不影响离线打开应用
const OPTIONAL = [
  './',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/brand-mark.png?v=' + VER,
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './icons/favicon-48.png',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/xlsx.full.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(CRITICAL).then(() =>
        Promise.all(OPTIONAL.map((url) => cache.add(url).catch(() => null)))
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => (k === CACHE ? null : caches.delete(k)))))
      .then(() => self.clients.claim())
  );
});

function offlinePage() {
  return new Response(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>肖题拾光</title>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f4f6fb;color:#172033;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;text-align:center}' +
    '.c{max-width:360px;background:#fff;border-radius:20px;padding:28px 24px;box-shadow:0 18px 44px rgba(23,42,84,.13)}h3{margin:0 0 8px;font-size:18px}p{margin:0 0 18px;font-size:13px;line-height:1.8;color:#55617a}button{width:100%;border:0;border-radius:12px;padding:12px 16px;font-size:15px;font-weight:600;background:#245ee8;color:#fff}</style></head>' +
    '<body><div class="c"><h3>页面暂时没有加载出来</h3><p>当前网络不可用，且本机还没有可用的离线缓存。请连接网络后重试；如果之前已经打开过一次，可以直接再点一次链接或从桌面图标进入。</p><button onclick="location.reload()">重新加载</button></div></body></html>',
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

function isShellPath(pathname) {
  const scopePath = new URL(self.registration.scope).pathname;
  return pathname === scopePath || pathname === scopePath + 'index.html' || pathname === scopePath + 'index.htm';
}

async function handleNavigate(req) {
  try {
    const url = new URL(req.url);
    if (isShellPath(url.pathname)) {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('./index.html');
      if (cached) return cached; // 离线优先：缓存完整时秒开；新版本由新版 Service Worker 安装时整体替换
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          // 缓存被浏览器清理但旧 Worker 仍在时，顺手把首页补回缓存，避免之后离线又打不开
          cache.put('./index.html', res.clone()).catch(() => {});
          return res;
        }
      } catch (e) { /* 网络不可用，走离线提示 */ }
      return offlinePage();
    }
    // 同作用域的其他页面（例如 repair.html）按普通页面处理
    const cache = await caches.open(CACHE);
    const cachedExact = await cache.match(req);
    if (cachedExact) return cachedExact;
    try {
      const res = await fetch(req);
      if (res) return res;
    } catch (e) { /* ignore */ }
    return offlinePage();
  } catch (e) {
    return offlinePage();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== location.origin) return;
  if (url.pathname.indexOf('/api/') >= 0) return; // AI 代理等接口不缓存
  if (req.headers.has('range')) return; // PDF 分段请求交给浏览器与网络

  if (req.mode === 'navigate') {
    event.respondWith(handleNavigate(req));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    if (cached) {
      // 后台静默拉取最新文件并更新缓存
      fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          cache.put(req, copy).catch(() => {});
        }
      }).catch(() => {});
      return cached;
    }
    const res = await fetch(req);
    if (res && res.ok && res.type === 'basic') {
      const copy = res.clone();
      cache.put(req, copy).catch(() => {});
    }
    return res;
  })());
});
