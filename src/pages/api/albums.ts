// src/pages/api/albums.ts — Cloudflare Edge HTTP/2 & HTTP/3 相册代理、KV 精简存储 + SWR 后台刷新、按需签名视频流解析与游标接口
import type { APIRoute } from 'astro';
import { ALBUMS_CONFIG } from '../../config';
import {
  ALBUM_INIT_TTL_MS,
  ALBUM_KV_PREFIX,
  BROWSER_UA,
  GOOGLE_PHOTOS_MEDIA_HOST,
  GOOGLE_PHOTOS_SHARE_URL_BASE,
  buildCompactKvPayload,
  decodeCursor,
  encodeCursor,
  extractCompactPhotos,
  fetchInitialAlbumPage,
  hydrateCompactPhotos,
  mergeFreshInitialAlbumPage,
  resolveCloudflareRuntime,
  type AlbumPageResult,
  type CompactAlbumKvPayload,
  type LegacyAlbumKvPayload,
} from '../../lib/kv-refresh';

export const prerender = false; // 必须开启 SSR 动态路由

const RPC_ID = 'snAcKc';
const MAX_MEDIA_BUFFER_BYTES = 15 * 1024 * 1024; // 15 MB 单图内存缓冲上限，防 OOM DoS
const MAX_CURSOR_LEN = 4096;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{6,180}$/;
const ALLOWED_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
]);

function isAllowedMediaContentType(raw: string | null): boolean {
  if (!raw) return false;
  const base = raw.split(';')[0].trim().toLowerCase();
  return ALLOWED_MEDIA_TYPES.has(base);
}

function makeTimeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined;
}

function getEdgeCache(): Cache | null {
  try {
    const c = (globalThis as any).caches?.default;
    return c && typeof c.match === 'function' ? c : null;
  } catch {
    return null;
  }
}

function buildAlbumJsonResponse(
  data: AlbumPageResult,
  maxAge: number,
  cacheStatus: string,
  kvBinding: string
) {
  return new Response(
    JSON.stringify({
      photos: data.photos,
      nextCursor: data.nextCursor,
    }),
    {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': `public, max-age=${Math.min(maxAge, 120)}, s-maxage=${maxAge}, stale-while-revalidate=600`,
        'cdn-cache-control': `public, max-age=${maxAge}, stale-while-revalidate=300`,
        'vercel-cdn-cache-control': `public, s-maxage=${maxAge}, stale-while-revalidate=300`,
        'x-albums-cache': cacheStatus,
        'x-albums-kv': kvBinding && kvBinding !== 'none' ? 'configured' : 'none',
        'x-content-type-options': 'nosniff',
      },
    }
  );
}

// 从 Google Photos 单条视频分享页 HTML 中按需提取签名流式 MP4 地址（优先 720p itag=22 / 1080p itag=37 / 360p itag=18）
function extractSignedVideoStreamUrl(html: string): string | null {
  const unescaped = html
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');

  const urlRegex = /https:\/\/[a-zA-Z0-9.-]*(?:googlevideo\.com|googleusercontent\.com)\/videoplayback\?[^"'\s<>\\]+/g;
  const matches = unescaped.match(urlRegex);
  if (!matches || !matches.length) return null;

  const unique = Array.from(new Set(matches.map((u) => u.replace(/[),;]+$/, ''))));
  const scoreUrl = (u: string) => {
    const itagMatch = u.match(/[?&]itag=(\d+)/);
    const itag = itagMatch ? itagMatch[1] : '';
    if (itag === '22') return 100; // 720p Fast-Start H.264 MP4（起播最快最稳）
    if (itag === '37') return 90;  // 1080p H.264 MP4
    if (itag === '18') return 80;  // 360p Fast-Start H.264 MP4
    if (u.includes('mime=video%2Fmp4') || u.includes('mime=video/mp4')) return 60;
    return 10;
  };

  unique.sort((a, b) => scoreUrl(b) - scoreUrl(a));
  return unique[0] || null;
}

async function resolveSignedVideoUrl(
  albumId: string,
  videoId: string,
  shareKey: string | null,
  edgeCache: Cache | null,
  origin: string,
  scheduleBg: (p: Promise<unknown>) => void
): Promise<string | null> {
  const cacheReq = new Request(
    `${origin}/api/albums?_vstream=${encodeURIComponent(albumId)}:${encodeURIComponent(videoId)}`,
    { method: 'GET' }
  );

  if (edgeCache) {
    const hit = await edgeCache.match(cacheReq);
    if (hit) {
      try {
        const data = await hit.json();
        if (typeof data?.streamUrl === 'string' && data.streamUrl) return data.streamUrl;
      } catch {}
    }
  }

  const photoPageUrl = `https://photos.google.com/share/${encodeURIComponent(albumId)}/photo/${encodeURIComponent(videoId)}${
    shareKey ? `?key=${encodeURIComponent(shareKey)}` : ''
  }`;

  const pageRes = await fetch(photoPageUrl, {
    headers: {
      'user-agent': BROWSER_UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
    signal: makeTimeoutSignal(10000),
  });

  if (!pageRes.ok) return null;
  const html = await pageRes.text();
  const streamUrl = extractSignedVideoStreamUrl(html);

  if (streamUrl && edgeCache) {
    const metaRes = new Response(JSON.stringify({ streamUrl }), {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=1200',
      },
    });
    scheduleBg(edgeCache.put(cacheReq, metaRes));
  }

  return streamUrl;
}

// 公开代理端点基于 IP 的边缘滑动窗口限流（防止脚本高频盗刷 Worker 与上游相册配额）
const ALBUMS_RL_WINDOW_MS = 60_000;
const ALBUMS_RL_MAX_REQUESTS = 1200; // 单 IP 每分钟最高 1200 次请求，充分满足千张级瀑布流相册连续浏览
const albumsIpRateMap = new Map<string, { count: number; resetAt: number }>();

function checkAlbumsRateLimit(request: Request): { allowed: boolean; retryAfterSec: number } {
  const ip =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local';
  const now = Date.now();
  const entry = albumsIpRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (albumsIpRateMap.size > 1000) albumsIpRateMap.clear();
    albumsIpRateMap.set(ip, { count: 1, resetAt: now + ALBUMS_RL_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= ALBUMS_RL_MAX_REQUESTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export const GET: APIRoute = async ({ request, locals }) => {
  const rl = checkAlbumsRateLimit(request);
  if (!rl.allowed) {
    return new Response('Too Many Requests', {
      status: 429,
      headers: { 'retry-after': String(rl.retryAfterSec), 'cache-control': 'no-store' },
    });
  }
  // 阻断第三方站点跨站盗链代理（防带宽与 Worker 配额盗刷；本站同源与直接打开均正常放行）
  if ((request.headers.get('sec-fetch-site') || '').toLowerCase() === 'cross-site') {
    return new Response('Forbidden cross-site proxy request', { status: 403 });
  }

  const url = new URL(request.url);
  const mediaUrl = url.searchParams.get('mediaUrl');
  const videoId = url.searchParams.get('videoId');
  const albumIdParam = url.searchParams.get('albumId');
  const shareKeyParam = url.searchParams.get('key');
  const fallbackParam = url.searchParams.get('fallback');
  const cursor = url.searchParams.get('cursor');
  const loadedCount = Math.max(0, Math.min(5000, Number.parseInt(url.searchParams.get('loadedCount') || '0', 10) || 0));

  // 严格锁死 shareId 为站点配置项，防止任意外部相册代理与 KV 写放大攻击
  const requestedShareId = url.searchParams.get('shareId');
  const configuredShareId = ALBUMS_CONFIG.googleSharedId || '';
  if (requestedShareId && requestedShareId !== configuredShareId) {
    return new Response('Forbidden shareId', { status: 403 });
  }
  const shareId = configuredShareId;
  const shareUrl = `${GOOGLE_PHOTOS_SHARE_URL_BASE}${shareId}`;
  const edgeCache = getEdgeCache();
  const { kv, kvBinding, waitUntil } = await resolveCloudflareRuntime(locals, [
    'ALBUMS_KV',
    'EARTH_TELEMETRY_KV',
    'SESSION',
  ]);

  const scheduleBg = (promise: Promise<unknown>) => {
    const safePromise = promise.catch(() => {});
    if (waitUntil) {
      waitUntil(safePromise);
    }
  };

  // 0. 按需解析 Google Photos 签名流媒体视频 + Range 分段流式透传（解决 IP 绑定与大文件慢起播，失败自动兜底 =dv）
  if (videoId && albumIdParam) {
    if (
      !SAFE_ID_RE.test(videoId) ||
      !SAFE_ID_RE.test(albumIdParam) ||
      (shareKeyParam && !SAFE_ID_RE.test(shareKeyParam))
    ) {
      return new Response('Invalid video parameters', { status: 400 });
    }
    const safeFallback = (() => {
      if (!fallbackParam) return null;
      try {
        const parsed = new URL(fallbackParam);
        return parsed.protocol === 'https:' && parsed.hostname === GOOGLE_PHOTOS_MEDIA_HOST ? fallbackParam : null;
      } catch {
        return null;
      }
    })();

    try {
      const signedStreamUrl = await resolveSignedVideoUrl(
        albumIdParam,
        videoId,
        shareKeyParam,
        edgeCache,
        url.origin,
        scheduleBg
      );

      if (signedStreamUrl) {
        const rangeHeader = request.headers.get('range');
        const upstreamHeaders: Record<string, string> = {
          'user-agent': BROWSER_UA,
          accept: '*/*',
        };
        if (rangeHeader) upstreamHeaders.range = rangeHeader;

        const videoRes = await fetch(signedStreamUrl, {
          headers: upstreamHeaders,
          redirect: 'follow',
          signal: makeTimeoutSignal(15000),
        });

        if (videoRes.ok || videoRes.status === 206) {
          const vType = videoRes.headers.get('content-type') || 'video/mp4';
          if (!vType.toLowerCase().startsWith('video/')) {
            return new Response('Unsupported upstream video type', { status: 415 });
          }
          const outHeaders = new Headers({
            'content-type': vType,
            'accept-ranges': videoRes.headers.get('accept-ranges') || 'bytes',
            'cache-control': 'public, max-age=1800',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
          });
          for (const h of ['content-range', 'content-length']) {
            const v = videoRes.headers.get(h);
            if (v) outHeaders.set(h, v);
          }
          return new Response(videoRes.body, {
            status: videoRes.status,
            headers: outHeaders,
          });
        }
      }
    } catch {}

    if (safeFallback) {
      return Response.redirect(safeFallback, 302);
    }
    return new Response('Video stream unavailable', { status: 404 });
  }

  // 1. 媒体缩略图边缘缓存代理（兼容 Cloudflare HTTP/2 & HTTP/3 多路复用）
  if (mediaUrl) {
    try {
      const parsedUrl = new URL(mediaUrl);
      if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== GOOGLE_PHOTOS_MEDIA_HOST) {
        return new Response('Invalid Google Photos media URL', { status: 400 });
      }

      const forwardedRange = request.headers.get('range');
      const cacheKey = !forwardedRange ? new Request(url.toString(), { method: 'GET' }) : null;

      if (edgeCache && cacheKey) {
        const cached = await edgeCache.match(cacheKey);
        if (cached) return cached;
      }

      const upstreamHeaders: Record<string, string> = {
        'user-agent': BROWSER_UA,
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      };
      if (forwardedRange) upstreamHeaders.range = forwardedRange;

      const fetchInit: RequestInit & { cf?: Record<string, unknown> } = {
        headers: upstreamHeaders,
        signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(12000) : undefined,
      };
      if (edgeCache) {
        fetchInit.cf = {
          cacheEverything: true,
          cacheTtl: 31536000,
        };
      }

      const response = await fetch(mediaUrl, fetchInit);
      if (!response.ok && response.status !== 206) {
        return new Response('Failed to fetch Google Photos media', { status: response.status });
      }

      const contentType = response.headers.get('content-type') || '';
      if (!isAllowedMediaContentType(contentType)) {
        return new Response('Unsupported media content type', { status: 415 });
      }
      const upstreamLen = Number(response.headers.get('content-length') || '0');
      const isVideoStream = contentType.toLowerCase().startsWith('video/') || Boolean(forwardedRange);
      if (!isVideoStream && upstreamLen > MAX_MEDIA_BUFFER_BYTES) {
        return new Response('Media payload too large', { status: 413 });
      }

      const responseHeaders = new Headers({
        'content-type': contentType,
        'cache-control': 'public, max-age=31536000, s-maxage=31536000, immutable',
        'cdn-cache-control': 'public, s-maxage=31536000, immutable',
        'vercel-cdn-cache-control': 'public, s-maxage=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      });

      const safePassthrough = ['accept-ranges', 'content-range', 'etag', 'last-modified'];
      for (const name of safePassthrough) {
        const val = response.headers.get(name);
        if (val) responseHeaders.set(name, val);
      }

      let outBody: BodyInit | null = response.body;
      if (!isVideoStream) {
        const buf = await response.arrayBuffer();
        if (buf.byteLength > MAX_MEDIA_BUFFER_BYTES) {
          return new Response('Media payload too large', { status: 413 });
        }
        responseHeaders.set('content-length', String(buf.byteLength));
        outBody = buf;
      }

      const outResponse = new Response(outBody, {
        status: response.status,
        headers: responseHeaders,
      });

      if (edgeCache && cacheKey && response.status === 200) {
        scheduleBg(edgeCache.put(cacheKey, outResponse.clone()));
      }

      return outResponse;
    } catch {
      return new Response('Error fetching Google Photos media', { status: 500 });
    }
  }

  // 2. Cursor 游标相册数据抓取（Edge Cache + Cloudflare KV 精简全球缓存 + waitUntil SWR）
  if (!cursor && !shareId) {
    return new Response(
      JSON.stringify({ photos: [], nextCursor: null, unconfigured: true }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=60',
        },
      }
    );
  }

  const jsonCacheKey = new Request(url.toString(), { method: 'GET' });
  const kvKey = !cursor && shareId ? `${ALBUM_KV_PREFIX}${shareId}` : null;

  try {
    // 2a. 先查单节点 Edge Cache（< 1ms）
    if (edgeCache) {
      const cachedJson = await edgeCache.match(jsonCacheKey);
      if (cachedJson) return cachedJson;
    }

    // 2b. 相册首屏：优先读 Cloudflare KV 精简缓存并在内存瞬时展开 URL（超 15 分钟后台静默刷新）
    if (kv && kvKey) {
      try {
        const cachedRaw = (await kv.get(kvKey, 'json')) as CompactAlbumKvPayload | LegacyAlbumKvPayload | null;
        let cachedPage: AlbumPageResult | null = null;
        let isStale = false;

        if (
          cachedRaw &&
          (cachedRaw as CompactAlbumKvPayload).v === 2 &&
          Array.isArray((cachedRaw as CompactAlbumKvPayload).p) &&
          (cachedRaw as CompactAlbumKvPayload).p.length > 0
        ) {
          const compact = cachedRaw as CompactAlbumKvPayload;
          cachedPage = {
            photos: hydrateCompactPhotos(compact.p, 0, compact.a, compact.k),
            nextCursor: compact.c ?? null,
          };
          isStale = Date.now() - Number(compact.u || 0) > ALBUM_INIT_TTL_MS;
        } else if (
          cachedRaw &&
          Array.isArray((cachedRaw as LegacyAlbumKvPayload).photos) &&
          (cachedRaw as LegacyAlbumKvPayload).photos.length > 0
        ) {
          const legacy = cachedRaw as LegacyAlbumKvPayload;
          cachedPage = {
            photos: legacy.photos,
            nextCursor: legacy.nextCursor ?? null,
          };
          isStale = true;
        }

        if (cachedPage) {
          const res = buildAlbumJsonResponse(
            cachedPage,
            300,
            isStale ? 'KV-STALE-REVALIDATING' : 'KV-HIT',
            kvBinding
          );

          if (edgeCache && !isStale) {
            scheduleBg(edgeCache.put(jsonCacheKey, res.clone()));
          }

          if (isStale) {
            const existingCompact =
              cachedRaw && (cachedRaw as CompactAlbumKvPayload).v === 2
                ? (cachedRaw as CompactAlbumKvPayload)
                : null;
            scheduleBg(
              fetchInitialAlbumPage(shareUrl).then(async (fresh) => {
                if (fresh.compactPhotos.length > 0) {
                  const merged = mergeFreshInitialAlbumPage(existingCompact, fresh);
                  await kv.put(kvKey, JSON.stringify(merged));
                  if (edgeCache) {
                    const mergedPage: AlbumPageResult = {
                      photos: hydrateCompactPhotos(merged.p, 0, merged.a, merged.k),
                      nextCursor: merged.c ?? null,
                    };
                    const freshRes = buildAlbumJsonResponse(mergedPage, 300, 'KV-HIT', kvBinding);
                    await edgeCache.put(jsonCacheKey, freshRes);
                  }
                }
              })
            );
          }

          return res;
        }
      } catch {}
    }

    // 2c. 游标翻页或 KV 冷启动直连抓取
    let result: AlbumPageResult;
    if (cursor) {
      if (cursor.length > MAX_CURSOR_LEN) {
        return new Response(JSON.stringify({ error: 'Invalid cursor' }), {
          status: 400,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      const cursorPayload = decodeCursor(cursor);

      const endpoint = new URL('https://photos.google.com/_/PhotosUi/data/batchexecute');
      endpoint.search = new URLSearchParams({
        rpcids: RPC_ID,
        'source-path': `/share/${cursorPayload.albumId}`,
        'f.sid': cursorPayload.fSid,
        bl: cursorPayload.bl,
        hl: 'en-US',
        'soc-app': '165',
        'soc-platform': '1',
        'soc-device': '1',
        _reqid: String(cursorPayload.requestId),
        rt: 'c',
      }).toString();

      const body = new URLSearchParams({
        'f.req': JSON.stringify([
          [[RPC_ID, JSON.stringify([cursorPayload.albumId, cursorPayload.token, null, cursorPayload.shareKey]), null, 'generic']],
        ]),
      });

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'x-same-domain': '1',
          'user-agent': BROWSER_UA,
        },
        body,
        signal: makeTimeoutSignal(10000),
      });

      const text = await response.text();
      const pageData = parseBatchExecuteResponse(text);

      const parsedPhotos = hydrateCompactPhotos(
        extractCompactPhotos(pageData[1]),
        loadedCount,
        cursorPayload.albumId,
        cursorPayload.shareKey
      );
      const nextToken = pageData[2] || '';

      const nextCursorToken = nextToken
        ? encodeCursor({
            ...cursorPayload,
            token: nextToken,
            requestId: cursorPayload.requestId + 100000,
          })
        : null;

      result = { photos: parsedPhotos, nextCursor: nextCursorToken };
    } else {
      const initResult = await fetchInitialAlbumPage(shareUrl);
      result = { photos: initResult.photos, nextCursor: initResult.nextCursor };

      if (kv && kvKey && typeof kv.put === 'function' && initResult.compactPhotos.length > 0) {
        try {
          await kv.put(kvKey, JSON.stringify(buildCompactKvPayload(initResult)));
        } catch {}
      }
    }

    const maxAge = cursor ? 3600 : 60;
    const cacheStatus = cursor ? 'EDGE-MISS' : kv ? 'KV-MISS' : 'DIRECT';
    const jsonRes = buildAlbumJsonResponse(result, maxAge, cacheStatus, kvBinding);

    if (edgeCache) {
      scheduleBg(edgeCache.put(jsonCacheKey, jsonRes.clone()));
    }

    return jsonRes;
  } catch {
    return new Response(
      JSON.stringify({ error: '获取相册失败' }),
      { status: 500, headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' } }
    );
  }
};

function parseBatchExecuteResponse(text: string) {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (!line.startsWith('[')) continue;
    try {
      const payload = JSON.parse(line);
      const entry = payload.find((item: any) => item?.[0] === 'wrb.fr' && item?.[1] === RPC_ID);
      if (typeof entry?.[2] === 'string') return JSON.parse(entry[2]);
    } catch {}
  }
  throw new Error('Could not parse page response');
}
