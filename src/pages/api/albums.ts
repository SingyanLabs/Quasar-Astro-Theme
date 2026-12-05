// src/pages/api/albums.ts — Cloudflare Edge HTTP/2 & HTTP/3 相册代理、按需签名视频流解析与游标接口
import type { APIRoute } from 'astro';
import { ALBUMS_CONFIG } from '../../config';

export const prerender = false; // 必须开启 SSR 动态路由

const RPC_ID = 'snAcKc';
const GOOGLE_PHOTOS_MEDIA_HOST = 'lh3.googleusercontent.com';
const GOOGLE_PHOTOS_SHARE_URL_BASE = 'https://photos.app.goo.gl/';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

type CursorPayload = {
  albumId: string;
  shareKey: string | null;
  token: string;
  fSid: string;
  bl: string;
  requestId: number;
};

// 原生 Web API Base64Url 编解码（100% 兼容 Cloudflare Workers Edge，无需 Node Buffer）
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeBase64Url(value: string) {
  const bytes = textEncoder.encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4 || 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return textDecoder.decode(bytes);
}

const encodeCursor = (cursor: CursorPayload) => encodeBase64Url(JSON.stringify(cursor));
const decodeCursor = (cursor: string): CursorPayload => JSON.parse(decodeBase64Url(cursor));

function getEdgeCache(): Cache | null {
  try {
    const c = (globalThis as any).caches?.default;
    return c && typeof c.match === 'function' ? c : null;
  } catch {
    return null;
  }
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
  origin: string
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
  });

  if (!pageRes.ok) return null;
  const html = await pageRes.text();
  const streamUrl = extractSignedVideoStreamUrl(html);

  if (streamUrl && edgeCache) {
    // 签名链接缓存 20 分钟，后续 Range 分段请求零延迟命中
    const metaRes = new Response(JSON.stringify({ streamUrl }), {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=1200',
      },
    });
    edgeCache.put(cacheReq, metaRes).catch(() => {});
  }

  return streamUrl;
}

export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const mediaUrl = url.searchParams.get('mediaUrl');
  const videoId = url.searchParams.get('videoId');
  const albumIdParam = url.searchParams.get('albumId');
  const shareKeyParam = url.searchParams.get('key');
  const fallbackParam = url.searchParams.get('fallback');
  const cursor = url.searchParams.get('cursor');
  const loadedCount = Number.parseInt(url.searchParams.get('loadedCount') || '0', 10);
  const shareId = url.searchParams.get('shareId') || ALBUMS_CONFIG.googleSharedId;
  const shareUrl = `${GOOGLE_PHOTOS_SHARE_URL_BASE}${shareId}`;
  const edgeCache = getEdgeCache();

  // 0. 按需解析 Google Photos 签名流媒体视频 + Range 分段流式透传（解决 IP 绑定与大文件慢起播，失败自动兜底 =dv）
  if (videoId && albumIdParam) {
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
        url.origin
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
        });

        if (videoRes.ok || videoRes.status === 206) {
          const outHeaders = new Headers({
            'content-type': videoRes.headers.get('content-type') || 'video/mp4',
            'accept-ranges': videoRes.headers.get('accept-ranges') || 'bytes',
            'cache-control': 'public, max-age=1800',
            'x-content-type-options': 'nosniff',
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

    // 签名流解析失败或上游拒绝时，立即 302 回退至稳定直连 =dv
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

      const contentType = response.headers.get('content-type') || 'image/webp';
      const responseHeaders = new Headers({
        'content-type': contentType,
        'cache-control': 'public, max-age=31536000, s-maxage=31536000, immutable',
        'cdn-cache-control': 'public, s-maxage=31536000, immutable',
        'vercel-cdn-cache-control': 'public, s-maxage=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });

      const safePassthrough = ['accept-ranges', 'content-range', 'etag', 'last-modified'];
      for (const name of safePassthrough) {
        const val = response.headers.get(name);
        if (val) responseHeaders.set(name, val);
      }

      // 图片响应缓冲为 ArrayBuffer 并附带精确 content-length，避免 Vercel/Node Serverless 透传 undici 流时出现 Pending 挂起
      const isVideoStream = contentType.startsWith('video/') || Boolean(forwardedRange);
      let outBody: BodyInit | null = response.body;
      if (!isVideoStream) {
        const buf = await response.arrayBuffer();
        responseHeaders.set('content-length', String(buf.byteLength));
        outBody = buf;
      }

      const outResponse = new Response(outBody, {
        status: response.status,
        headers: responseHeaders,
      });

      if (edgeCache && cacheKey && response.status === 200) {
        edgeCache.put(cacheKey, outResponse.clone()).catch(() => {});
      }

      return outResponse;
    } catch {
      return new Response('Error fetching Google Photos media', { status: 500 });
    }
  }

  // 2. Cursor 游标相册数据抓取（Edge Cache + SWR）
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

  try {
    const jsonCacheKey = new Request(url.toString(), { method: 'GET' });
    if (edgeCache) {
      const cachedJson = await edgeCache.match(jsonCacheKey);
      if (cachedJson) return cachedJson;
    }

    let nextCursorToken: string | null = null;
    let parsedPhotos: any[] = [];

    if (cursor) {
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
      });

      const text = await response.text();
      const pageData = parseBatchExecuteResponse(text);

      parsedPhotos = toPhotoItems(pageData[1], loadedCount, cursorPayload.albumId, cursorPayload.shareKey);
      const nextToken = pageData[2] || '';

      nextCursorToken = nextToken
        ? encodeCursor({
            ...cursorPayload,
            token: nextToken,
            requestId: cursorPayload.requestId + 100000,
          })
        : null;
    } else {
      const response = await fetch(shareUrl, {
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          cookie: 'SOCS=CAESHAgBEhJnd3NfMjAyNDA4MTUtMF9SQzEaAmVuIAEaBgiA_LyaBg',
        },
        redirect: 'follow',
      });

      const html = await response.text();
      const resolvedUrl = response.url;

      const initData = parseInitDataAsync(html);
      const globalData = parseGlobalData(html);
      const albumId = initData[3]?.[0];

      if (typeof albumId !== 'string') throw new Error('Could not find album id');

      const albumShareKey = initData[3]?.[19];
      const shareKey =
        typeof albumShareKey === 'string' && albumShareKey
          ? albumShareKey
          : new URL(resolvedUrl).searchParams.get('key');

      parsedPhotos = toPhotoItems(initData[1], 0, albumId, shareKey);
      const nextToken = initData[2] || '';

      nextCursorToken = nextToken
        ? encodeCursor({
            albumId,
            shareKey,
            token: nextToken,
            fSid: globalData.FdrFJe,
            bl: globalData.cfb2h,
            requestId: 100000,
          })
        : null;
    }

    const maxAge = cursor ? 3600 : 300;
    const jsonRes = new Response(
      JSON.stringify({
        photos: parsedPhotos,
        nextCursor: nextCursorToken,
      }),
      {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': `public, max-age=${maxAge}, s-maxage=${maxAge}, stale-while-revalidate=86400`,
          'cdn-cache-control': `public, max-age=${maxAge}, stale-while-revalidate=86400`,
          'vercel-cdn-cache-control': `public, s-maxage=${maxAge}, stale-while-revalidate=86400`,
        },
      }
    );

    if (edgeCache) {
      edgeCache.put(jsonCacheKey, jsonRes.clone()).catch(() => {});
    }

    return jsonRes;
  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: '获取相册失败', message: error?.message || 'Unknown error' }),
      { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } }
    );
  }
};

function parseInitDataAsync(html: string) {
  const callbackScriptPattern = /<script class="(ds:\d+)"[^>]*>(AF_initDataCallback\(\{[\s\S]*?\}\);)<\/script>/g;
  let match;
  while ((match = callbackScriptPattern.exec(html))) {
    const callbackScript = match[2];
    const dataIndex = callbackScript.indexOf('data:');
    const sideChannelIndex = callbackScript.lastIndexOf(', sideChannel:');
    const callbackEndIndex = callbackScript.lastIndexOf('});');
    const dataEndIndex =
      sideChannelIndex > dataIndex
        ? sideChannelIndex
        : callbackEndIndex > dataIndex
          ? callbackEndIndex
          : -1;

    if (dataIndex !== -1 && dataEndIndex !== -1 && dataEndIndex > dataIndex) {
      const rawData = callbackScript.slice(dataIndex + 5, dataEndIndex).trim().replace(/,\s*$/, '');
      const data = JSON.parse(rawData);
      if (Array.isArray(data?.[1]) && Array.isArray(data?.[3])) return data;
    }
  }
  throw new Error('Could not find initData');
}

function parseGlobalData(html: string) {
  const match = html.match(/window\.WIZ_global_data = (\{.*?\});<\/script>/s);
  if (!match) throw new Error('Could not find global data');
  return JSON.parse(match[1]);
}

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

function localGooglePhotosMediaUrl(mediaUrl: string) {
  return `/api/albums?mediaUrl=${encodeURIComponent(mediaUrl)}`;
}

function toPhotoItems(items: any[], startIndex = 0, albumId = '', shareKey: string | null = null) {
  if (!Array.isArray(items)) return [];

  return items
    .map((item, itemIndex) => {
      const media = item[1];
      const metadata = item[9];
      const videoMetadata = metadata?.['76647426'];
      const baseUrl = media?.[0];
      const width = typeof media?.[1] === 'number' ? media[1] : null;
      const height = typeof media?.[2] === 'number' ? media[2] : null;
      const takenMs = typeof item[2] === 'number' ? item[2] : null;
      const durationMs = typeof videoMetadata?.[0] === 'number' ? videoMetadata[0] : null;
      const mediaType = durationMs ? 'video' : 'photo';

      if (
        typeof item[0] !== 'string' ||
        typeof baseUrl !== 'string' ||
        !baseUrl.startsWith('https://lh3.googleusercontent.com/')
      ) {
        return null;
      }

      const proxyUrl = (params: string) => localGooglePhotosMediaUrl(`${baseUrl}=${params}`);
      const directUrl = (params: string) => `${baseUrl}=${params}`;
      const dvFallback = directUrl('dv');

      const signedVideoEndpoint =
        mediaType === 'video' && albumId
          ? `/api/albums?videoId=${encodeURIComponent(item[0])}&albumId=${encodeURIComponent(albumId)}${
              shareKey ? `&key=${encodeURIComponent(shareKey)}` : ''
            }&fallback=${encodeURIComponent(dvFallback)}`
          : dvFallback;

      return {
        index: startIndex + itemIndex + 1,
        id: item[0],
        mediaType,
        baseUrl,
        width,
        height,
        takenAt: takenMs ? new Date(takenMs).toISOString() : null,
        durationMs,
        thumbUrl: proxyUrl('w480-rw-no'),
        fallbackThumbUrl: proxyUrl('w400-no'),

        displayUrl: directUrl('w1600-no'),
        fallbackDisplayUrl: directUrl('w1200-no'),
        previewUrl: directUrl('w1024-no'),
        fallbackPreviewUrl: directUrl('w800-no'),
        originalLikeUrl:
          mediaType === 'photo' && width && height
            ? directUrl(`w${width}-h${height}-no`)
            : directUrl('w2400-no'),
        fallbackOriginalLikeUrl: directUrl('w1600-no'),
        // 视频优先走按需签名流解析（720p/1080p/360p Fast-Start + Range 透传），异常自动回退 =dv
        videoUrl: mediaType === 'video' ? signedVideoEndpoint : null,
        fallbackVideoUrl: mediaType === 'video' ? dvFallback : null,
      };
    })
    .filter(Boolean);
}
