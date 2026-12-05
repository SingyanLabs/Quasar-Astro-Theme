// Quasar 全局 PWA 离线 Service Worker
const CACHE_VERSION = 'quasar-pwa-v2';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const PRECACHE_URLS = [
  '/',
  '/offline',
  '/posts',
  '/notes',
  '/moments',
  '/friends',
  '/about',
  '/search-index.json',
  '/earth-telemetry.json',
  '/manifest.json',
  '/pwa-192.png',
  '/pwa-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          fetch(new Request(url, { cache: 'reload' }))
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => !key.startsWith(CACHE_VERSION))
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

const isCacheableExternal = (url) =>
  url.hostname === 'fonts.googleapis.com' ||
  url.hostname === 'fonts.gstatic.com' ||
  (url.hostname === 'unpkg.com' && url.pathname.includes('three-globe'));

const cacheFirst = async (request, cacheName) => {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && (res.ok || res.type === 'opaque')) {
      cache.put(request, res.clone());
    }
    return res;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
};

const staleWhileRevalidate = async (request, cacheName) => {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const fetchPromise = fetch(request)
    .then((res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(request, res.clone());
      }
      return res;
    })
    .catch(() => null);
  return cached || (await fetchPromise) || new Response('', { status: 504, statusText: 'Offline' });
};

const networkFirstPage = async (request) => {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      cache.put(request, res.clone());
    }
    return res;
  } catch {
    const cached = (await cache.match(request)) || (await caches.match(request));
    if (cached) return cached;
    const offlinePage = await caches.match('/offline');
    if (offlinePage) return offlinePage;
    return new Response('<h1>当前处于离线状态</h1><p>请检查网络连接后重试。</p>', {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const sameOrigin = url.origin === self.location.origin;

  // 1. 页面导航：网络优先 + 自动缓存已访问页面 + 离线兜底 /offline
  if (sameOrigin && (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html'))) {
    event.respondWith(networkFirstPage(request));
    return;
  }

  // 2. 动态 API（如 /api/albums）：网络优先 + 离线缓存降级
  if (sameOrigin && url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then(async (res) => {
          if (res.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            cache.put(request, res.clone());
          }
          return res;
        })
        .catch(() => caches.match(request).then((c) => c || new Response('{"offline":true}', { status: 503, headers: { 'Content-Type': 'application/json' } })))
    );
    return;
  }

  // 3. Astro 哈希静态包与本地静态资源：缓存优先
  if (sameOrigin && (url.pathname.startsWith('/_astro/') || /\.(?:png|jpg|jpeg|webp|svg|ico|woff2?|css|js|json)$/i.test(url.pathname))) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // 4. Google 字体与地球纹理 CDN：SWR 策略支持离线渲染
  if (!sameOrigin && isCacheableExternal(url)) {
    event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE));
  }
});
