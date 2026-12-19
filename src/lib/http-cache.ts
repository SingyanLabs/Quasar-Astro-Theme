// src/lib/http-cache.ts — 全站 SSR / API / 静态路由分层缓存与 CDN 缓存键策略（按语言、主题变体与登录态隔离，防动态渲染拖垮成本）
import { detectRuntimeMode, type QuasarRuntimeMode } from './runtime/modes';

export interface CacheKeyDimensions {
  lang: string;
  theme: 'dark' | 'light' | 'auto';
  authState: 'auth' | 'anon';
  mode: QuasarRuntimeMode;
}

const ADMIN_COOKIE_RE = /(?:^|;\s*)(?:__Host-)?quasar_admin_session=/;
const THEME_COOKIE_RE = /(?:^|;\s*)(?:quasar_theme|theme)=(dark|light)/i;

export function extractCacheDimensions(request: Request, cfEnv?: Record<string, any> | null): CacheKeyDimensions {
  const cookie = request.headers.get('cookie') || '';
  const authState: 'auth' | 'anon' = ADMIN_COOKIE_RE.test(cookie) ? 'auth' : 'anon';

  const acceptLang = (request.headers.get('accept-language') || 'zh-CN').split(',')[0]?.trim().toLowerCase() || 'zh-cn';
  const lang = acceptLang.replace(/[^a-z0-9-]/g, '').slice(0, 12) || 'zh-cn';

  const themeCookieMatch = cookie.match(THEME_COOKIE_RE);
  const themeHint = (request.headers.get('sec-ch-prefers-color-scheme') || '').toLowerCase();
  const theme: 'dark' | 'light' | 'auto' = themeCookieMatch
    ? (themeCookieMatch[1].toLowerCase() as 'dark' | 'light')
    : themeHint === 'light' || themeHint === 'dark'
      ? (themeHint as 'dark' | 'light')
      : 'auto';

  const mode = detectRuntimeMode(cfEnv);
  return { lang, theme, authState, mode };
}

export function buildCdnCacheKey(pathname: string, dims: CacheKeyDimensions): string {
  if (dims.authState === 'auth' || pathname.startsWith('/admin') || pathname.startsWith('/api/admin')) {
    return `bypass:auth:${dims.mode}`;
  }
  return `v1:${dims.mode}:${dims.lang}:${dims.theme}:${dims.authState}:${pathname}`;
}

function mergeVary(existing: string | null, additions: string[]): string {
  const set = new Set<string>();
  if (existing) {
    existing.split(',').forEach((item) => {
      const clean = item.trim();
      if (clean) set.add(clean);
    });
  }
  for (const add of additions) set.add(add);
  return Array.from(set).join(', ');
}

export function applyHttpCachePolicy(
  request: Request,
  url: URL,
  headers: Headers,
  cfEnv?: Record<string, any> | null
): boolean {
  const method = request.method.toUpperCase();
  const pathname = url.pathname;
  const dims = extractCacheDimensions(request, cfEnv);
  let mutated = false;

  const setIfMissing = (name: string, value: string) => {
    if (!headers.has(name)) {
      headers.set(name, value);
      mutated = true;
    }
  };
  const forceSet = (name: string, value: string) => {
    if (headers.get(name) !== value) {
      headers.set(name, value);
      mutated = true;
    }
  };

  // 1. 后台、鉴权接口、已登录态或非 GET/HEAD 写请求：强制私有不缓存，绝不污染 CDN
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/');

  if (
    (method !== 'GET' && method !== 'HEAD') ||
    isAdminRoute ||
    (dims.authState === 'auth' && !pathname.startsWith('/_astro/'))
  ) {
    forceSet('cache-control', 'private, no-store, no-cache, must-revalidate');
    forceSet('cdn-cache-control', 'no-store');
    forceSet('vary', mergeVary(headers.get('vary'), ['Cookie', 'Accept-Encoding']));
    forceSet('x-quasar-cache-key', buildCdnCacheKey(pathname, dims));
    forceSet('x-quasar-runtime-mode', dims.mode);
    // 流式渲染保障：通知反向代理不缓冲 SSR 流
    if (isAdminRoute) {
      setIfMissing('x-accel-buffering', 'no');
    }
    return mutated;
  }

  // 2. 无缓存直读模式（no-cache）：所有非静态资源动态路由跳过 CDN 与浏览器缓存
  if (dims.mode === 'no-cache' && !pathname.startsWith('/_astro/')) {
    forceSet('cache-control', 'no-store, no-cache, must-revalidate');
    forceSet('cdn-cache-control', 'no-store');
    forceSet('x-quasar-cache-key', `nocache:${pathname}`);
    forceSet('x-quasar-runtime-mode', dims.mode);
    return mutated;
  }

  // 3. 构建产物指纹静态资源（/_astro/*）：永久强缓存
  if (pathname.startsWith('/_astro/')) {
    setIfMissing('cache-control', 'public, max-age=31536000, immutable');
    return mutated;
  }

  // 4. 可缓存的公开 SSR API（/api/albums、/earth-telemetry.json）
  if (pathname === '/api/albums' || pathname === '/earth-telemetry.json') {
    setIfMissing('cache-control', 'public, max-age=180, s-maxage=900, stale-while-revalidate=1800');
    setIfMissing('cdn-cache-control', 'public, max-age=900, stale-while-revalidate=1800');
    forceSet('vary', mergeVary(headers.get('vary'), ['Accept-Encoding', 'Accept-Language']));
    forceSet('x-quasar-cache-key', buildCdnCacheKey(pathname, dims));
    forceSet('x-quasar-runtime-mode', dims.mode);
    return mutated;
  }

  // 5. 公开 HTML 页面（预渲染静态页 + 混合渲染页）：支持 SWR 与按语言/主题变体区分缓存键
  const contentType = (headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || !pathname.includes('.')) {
    setIfMissing('cache-control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    setIfMissing('cdn-cache-control', 'public, max-age=3600, stale-while-revalidate=86400');
    forceSet(
      'vary',
      mergeVary(headers.get('vary'), ['Accept-Encoding', 'Accept-Language', 'Sec-CH-Prefers-Color-Scheme'])
    );
    forceSet('x-quasar-cache-key', buildCdnCacheKey(pathname, dims));
    forceSet('x-quasar-runtime-mode', dims.mode);
    setIfMissing('x-accel-buffering', 'no');
    return mutated;
  }

  return mutated;
}
