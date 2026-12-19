// Quasar 全局 PWA 离线 Service Worker（v3：完整兼容 Astro ViewTransitions、忽略 Vary 失配、规范化路由键、严格排除后台路由）
const CACHE_VERSION = 'quasar-pwa-v5';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const PRECACHE_URLS = [
  '/',
  '/offline',
  '/posts',
  '/notes',
  '/moments',
  '/friends',
  '/about',
  '/albums',
  '/music',
  '/privacy',
  '/search-index.json',
  '/earth-telemetry.json',
  '/manifest.json',
  '/favicon.svg',
  '/favicon.ico',
  '/favicon-48.png',
  '/pwa-192.png',
  '/pwa-512.png',
];

const STATIC_EXT_RE = /\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|css|js|mjs|json|xml|txt|mp3|m4a|ogg|wav|mp4|webm|pdf|map)$/i;

const isBypassedPath = (pathname) =>
  pathname === '/admin' ||
  pathname.startsWith('/admin/') ||
  pathname.startsWith('/api/admin/') ||
  pathname === '/api/csp-report' ||
  pathname === '/mcp' ||
  pathname.startsWith('/classic') ||
  pathname.startsWith('/.well-known/');

const normalizePageUrl = (rawUrl) => {
  const u = new URL(rawUrl, self.location.origin);
  let p = u.pathname || '/';
  if (p.length > 1 && p.endsWith('/')) {
    p = p.replace(/\/+$/, '') || '/';
  }
  return `${u.origin}${p}${u.search}`;
};

const isHtmlPageRequest = (request, url) => {
  if (request.mode === 'navigate') return true;
  const accept = (request.headers.get('accept') || '').toLowerCase();
  if (accept.includes('text/html')) return true;
  // Astro ClientRouter (ViewTransitions) 使用 fetch() 预取页面，Accept 常为 */* 且 mode 非 navigate
  if (
    !url.pathname.startsWith('/_astro/') &&
    !url.pathname.startsWith('/api/') &&
    !url.pathname.startsWith('/images/') &&
    !url.pathname.startsWith('/earth/') &&
    !STATIC_EXT_RE.test(url.pathname)
  ) {
    return true;
  }
  return false;
};

const isCacheableExternal = (url) =>
  url.hostname === 'fonts.googleapis.com' ||
  url.hostname === 'fonts.gstatic.com' ||
  url.hostname === 'cdn.jsdelivr.net' ||
  (url.hostname === 'unpkg.com' && url.pathname.includes('three-globe'));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      const pageCache = await caches.open(PAGE_CACHE);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (rawPath) => {
          try {
            const res = await fetch(new Request(rawPath, { cache: 'reload' }));
            if (!res || !res.ok) return;
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) {
              await pageCache.put(normalizePageUrl(rawPath), res);
            } else {
              await staticCache.put(new URL(rawPath, self.location.origin).toString(), res);
            }
          } catch {}
        })
      );
    })()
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
    return;
  }
  if (event.data?.type === 'CACHE_CURRENT_PAGE' && typeof event.data.url === 'string') {
    event.waitUntil(
      (async () => {
        try {
          const u = new URL(event.data.url, self.location.origin);
          if (u.origin !== self.location.origin || isBypassedPath(u.pathname)) return;
          const key = normalizePageUrl(u.toString());
          const pageCache = await caches.open(PAGE_CACHE);
          const exists = await pageCache.match(key, { ignoreVary: true });
          if (exists) return;
          const res = await fetch(key, { credentials: 'same-origin' });
          if (res && res.ok && (res.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
            await pageCache.put(key, res);
          }
        } catch {}
      })()
    );
  }
});

const fetchWithTimeout = async (request, ms) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(request, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
};

const cacheFirst = async (request, cacheName, event) => {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && (res.ok || res.type === 'opaque')) {
      event.waitUntil(cache.put(request, res.clone()).catch(() => {}));
    }
    return res;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
};

const staleWhileRevalidate = async (request, cacheName, event) => {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  const fetchPromise = fetch(request)
    .then((res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        event.waitUntil(cache.put(request, res.clone()).catch(() => {}));
      }
      return res;
    })
    .catch(() => null);
  return cached || (await fetchPromise) || new Response('', { status: 504, statusText: 'Offline' });
};

const networkFirstPage = async (request, url, event) => {
  const pageCache = await caches.open(PAGE_CACHE);
  const canonicalKey = normalizePageUrl(url.toString());
  const cachedPage =
    (await pageCache.match(canonicalKey, { ignoreVary: true })) ||
    (await pageCache.match(request, { ignoreVary: true }));

  try {
    // 已有缓存时设置 4.5s 弱网超时，避免假在线环境无限转圈；无缓存时等待完整网络响应
    const res = cachedPage ? await fetchWithTimeout(request, 4500) : await fetch(request);
    if (res && res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        event.waitUntil(pageCache.put(canonicalKey, res.clone()).catch(() => {}));
      }
    }
    return res;
  } catch {
    if (cachedPage) return cachedPage;
    const offlineKey = normalizePageUrl('/offline');
    const offlinePage =
      (await pageCache.match(offlineKey, { ignoreVary: true })) ||
      (await caches.match('/offline', { ignoreVary: true }));
    if (offlinePage) return offlinePage;
    return new Response('<h1>当前处于离线状态</h1><p>该页面尚未缓存，请联网后再试。</p>', {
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

  // 严格放行后台、鉴权、CSP 遥测与 MCP 接口，绝不缓存敏感数据
  if (sameOrigin && isBypassedPath(url.pathname)) return;

  // 1. 页面导航与 Astro ViewTransitions 页面拉取：网络优先 + 规范化路径键持久缓存 + 离线秒开
  if (sameOrigin && isHtmlPageRequest(request, url)) {
    event.respondWith(networkFirstPage(request, url, event));
    return;
  }

  // 2. 公开动态 API（如 /api/albums）：网络优先 + 忽略 Vary 离线缓存降级
  if (sameOrigin && url.pathname.startsWith('/api/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME_CACHE);
        try {
          const res = await fetch(request);
          if (res && res.ok) {
            event.waitUntil(cache.put(request, res.clone()).catch(() => {}));
          }
          return res;
        } catch {
          const cached = await cache.match(request, { ignoreVary: true });
          return (
            cached ||
            new Response('{"offline":true}', {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            })
          );
        }
      })()
    );
    return;
  }

  // 3. Astro 哈希静态包与本地静态资源：缓存优先（忽略 Vary）
  if (sameOrigin && (url.pathname.startsWith('/_astro/') || STATIC_EXT_RE.test(url.pathname))) {
    event.respondWith(cacheFirst(request, STATIC_CACHE, event));
    return;
  }

  // 4. Google 字体、KaTeX CDN 与地球纹理：SWR 策略支持离线渲染
  if (!sameOrigin && isCacheableExternal(url)) {
    event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE, event));
  }
});
