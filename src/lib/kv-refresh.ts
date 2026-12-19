// src/lib/kv-refresh.ts — 地球遥测与相册共享 KV 缓存刷新核心（供 API 路由与 Workers Cron Trigger 共同复用）
import { ALBUMS_CONFIG } from '../config';
import {
  detectRuntimeMode,
  getStoreForLocalMode,
  resolveQuasarRuntime,
  type QuasarKvStore,
} from './runtime/index';

export const EARTH_KV_KEY = 'eonet:v3:latest';
export const EARTH_REFRESH_TTL_MS = 15 * 60 * 1000;

export const ALBUM_KV_PREFIX = 'albums:v1:init:';
export const ALBUM_INIT_TTL_MS = 12 * 60 * 60 * 1000; // 12 小时自动触发后台增量同步（节省 KV 写入额度，支持后台手动即时刷新）

export const GOOGLE_PHOTOS_MEDIA_HOST = 'lh3.googleusercontent.com';
export const GOOGLE_PHOTOS_MEDIA_PREFIX = `https://${GOOGLE_PHOTOS_MEDIA_HOST}/`;
export const GOOGLE_PHOTOS_SHARE_URL_BASE = 'https://photos.app.goo.gl/';
export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface EarthEvent {
  id: string;
  title: string;
  category: 'storm' | 'wildfire' | 'volcano' | 'earthquake' | 'landslide' | 'flood' | 'dust' | 'ice' | 'snow';
  lat: number;
  lon: number;
  intensity: number;
  date: string;
}

export interface TelemetryPayload {
  updatedAt: number;
  generatedAt: string;
  source: string;
  events: EarthEvent[];
}

export type CursorPayload = {
  albumId: string;
  shareKey: string | null;
  token: string;
  fSid: string;
  bl: string;
  requestId: number;
};

export type AlbumPageResult = {
  photos: any[];
  nextCursor: string | null;
};

// 精简元组：[id, mediaPath(去前缀), width, height, takenMs, durationMs]，单 key 体积直降 85%+
export type CompactPhotoTuple = [string, string, number | null, number | null, number | null, number | null];

export type AlbumInitFetchResult = AlbumPageResult & {
  albumId: string;
  shareKey: string | null;
  compactPhotos: CompactPhotoTuple[];
};

export type CompactAlbumKvPayload = {
  v: 2;
  u: number;
  a: string;
  k: string | null;
  c: string | null;
  p: CompactPhotoTuple[];
};

export type LegacyAlbumKvPayload = AlbumPageResult & {
  updatedAt: number;
};

// 离线或超时时的气候基准兜底（常见活跃火山与季风气旋带）
const FALLBACK_EVENTS: EarthEvent[] = [
  { id: 'fallback-kilauea', title: 'Kilauea Volcano', category: 'volcano', lat: 19.4069, lon: -155.2834, intensity: 0.85, date: '' },
  { id: 'fallback-etna', title: 'Mount Etna', category: 'volcano', lat: 37.751, lon: 14.9934, intensity: 0.78, date: '' },
  { id: 'fallback-sakurajima', title: 'Sakurajima', category: 'volcano', lat: 31.585, lon: 130.657, intensity: 0.72, date: '' },
  { id: 'fallback-wpac', title: 'Western Pacific Low', category: 'storm', lat: 16.5, lon: 136.0, intensity: 0.9, date: '' },
  { id: 'fallback-natl', title: 'North Atlantic Cyclone', category: 'storm', lat: 24.0, lon: -62.0, intensity: 0.75, date: '' },
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeBase64Url(value: string) {
  const bytes = textEncoder.encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4 || 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return textDecoder.decode(bytes);
}

export const encodeCursor = (cursor: CursorPayload) => encodeBase64Url(JSON.stringify(cursor));
export const decodeCursor = (cursor: string): CursorPayload => JSON.parse(decodeBase64Url(cursor));

export function resolveKvFromEnv(
  cfEnv: Record<string, any> | null | undefined,
  bindingOrder: string[]
): { kv: any; kvBinding: string } {
  if (!cfEnv) return { kv: null, kvBinding: 'none' };
  for (const name of bindingOrder) {
    const candidate = cfEnv[name];
    if (candidate && typeof candidate.get === 'function' && typeof candidate.put === 'function') {
      return { kv: candidate, kvBinding: name };
    }
  }
  return { kv: null, kvBinding: 'none' };
}


// ==================== 本地/自托管通用 KV 兜底（非 Cloudflare 环境自动启用） ====================
export interface KvLikeStore {
  get(key: string, type?: 'text' | 'json'): Promise<any>;
  put(key: string, value: string): Promise<void>;
  delete?(key: string): Promise<void>;
}

const LOCAL_CACHE_REL_DIR = '.quasar-cache';
const LOCAL_CACHE_FILE = 'kv-store.json';

function getMemoryKvMap(): Map<string, string> {
  const g = globalThis as any;
  if (!g.__quasarLocalKvStore) {
    g.__quasarLocalKvStore = new Map<string, string>();
  }
  return g.__quasarLocalKvStore as Map<string, string>;
}

async function getLocalCacheFilePath(): Promise<{ fs: any; filePath: string; dirPath: string } | null> {
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const cwd = typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : null;
    if (!cwd) return null;
    const dirPath = path.join(cwd, LOCAL_CACHE_REL_DIR);
    const filePath = path.join(dirPath, LOCAL_CACHE_FILE);
    return { fs, filePath, dirPath };
  } catch {
    return null;
  }
}

async function hydrateLocalKvFromDisk(store: Map<string, string>) {
  const g = globalThis as any;
  if (g.__quasarLocalKvHydrated) return;
  g.__quasarLocalKvHydrated = true;
  const ctx = await getLocalCacheFilePath();
  if (!ctx) return;
  try {
    const raw = await ctx.fs.readFile(ctx.filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') store.set(k, v);
      }
    }
  } catch {
    // 首次冷启动或文件不存在时忽略
  }
}

async function persistLocalKvToDisk(store: Map<string, string>) {
  const ctx = await getLocalCacheFilePath();
  if (!ctx) return;
  try {
    await ctx.fs.mkdir(ctx.dirPath, { recursive: true });
    const obj: Record<string, string> = {};
    for (const [k, v] of store.entries()) obj[k] = v;
    await ctx.fs.writeFile(ctx.filePath, JSON.stringify(obj), 'utf-8');
  } catch {
    // 只读文件系统或无磁盘权限时静默退回纯内存缓存
  }
}

export function getLocalFallbackKv(): QuasarKvStore {
  const mode = detectRuntimeMode(null);
  const localMode = mode === 'cloudflare' ? 'node-memory' : mode;
  return getStoreForLocalMode(localMode).store;
}

// 兼容旧签名：内部统一交由 4 模式运行时中心解析（Cloudflare / LMDB+SQLite / Node Memory / No-Cache）
export async function resolveCloudflareRuntime(locals: App.Locals, bindingOrder: string[]) {
  const rt = await resolveQuasarRuntime(locals, bindingOrder);
  return {
    kv: rt.kv,
    kvBinding: rt.kvBinding,
    d1: rt.d1,
    d1Binding: rt.d1Binding,
    waitUntil: rt.waitUntil,
    isLocalCache: rt.isLocalCache,
    mode: rt.mode,
    cacheEnabled: rt.cacheEnabled,
  };
}

function mapEonetCategory(catId: string): EarthEvent['category'] | null {
  if (catId === 'severeStorms') return 'storm';
  if (catId === 'wildfires') return 'wildfire';
  if (catId === 'volcanoes') return 'volcano';
  if (catId === 'earthquakes') return 'earthquake';
  if (catId === 'landslides') return 'landslide';
  if (catId === 'floods') return 'flood';
  if (catId === 'dustHaze') return 'dust';
  if (catId === 'seaLakeIce') return 'ice';
  if (catId === 'snow') return 'snow';
  return null;
}

export interface EarthFetchMeta {
  hasEonet: boolean;
  hasUsgs: boolean;
  eonetEvents: EarthEvent[];
  usgsEvents: EarthEvent[];
}

export type TelemetrySnapshotWithMeta = TelemetryPayload & {
  _meta?: EarthFetchMeta;
};

function isUsgsEvent(ev: EarthEvent): boolean {
  if (!ev) return false;
  if (typeof ev.id === 'string' && ev.id.startsWith('EONET_')) return false;
  if (typeof ev.id === 'string' && ev.id.startsWith('fallback-')) return false;
  return ev.category === 'earthquake';
}

// 增量保底合并：若本次抓取中 NASA EONET 或 USGS 任一数据源超时/抖动，自动保留 KV 中另一数据源的历史有效事件，
// 防止后台自动刷新因为 EONET 偶发超时而把 50+ 条全量灾害覆盖成仅剩十几条 USGS 地震数据
export function mergeEarthTelemetrySnapshots(
  existing: TelemetryPayload | null | undefined,
  fresh: TelemetrySnapshotWithMeta
): TelemetryPayload {
  const { _meta, ...cleanFresh } = fresh;
  if (cleanFresh.source !== 'nasa-eonet-kv') {
    return existing && Array.isArray(existing.events) && existing.events.length > 0 ? existing : cleanFresh;
  }
  if (!existing || existing.source !== 'nasa-eonet-kv' || !Array.isArray(existing.events) || existing.events.length === 0) {
    return cleanFresh;
  }
  if (!_meta) return cleanFresh;

  const finalEonet = _meta.hasEonet
    ? _meta.eonetEvents
    : existing.events.filter((ev) => !isUsgsEvent(ev));
  const finalUsgs = _meta.hasUsgs
    ? _meta.usgsEvents
    : existing.events.filter((ev) => isUsgsEvent(ev));

  const seen = new Set<string>();
  const merged: EarthEvent[] = [];
  for (const ev of [...finalEonet, ...finalUsgs]) {
    if (!ev || !ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);
    merged.push(ev);
  }

  return {
    updatedAt: cleanFresh.updatedAt,
    generatedAt: cleanFresh.generatedAt,
    source: 'nasa-eonet-kv',
    events: merged.slice(0, 65),
  };
}

export async function fetchNasaEonetSnapshot(): Promise<TelemetrySnapshotWithMeta> {
  const eonetCtrl = new AbortController();
  const usgsCtrl = new AbortController();
  const eonetTimer = setTimeout(() => eonetCtrl.abort(), 14000);
  const usgsTimer = setTimeout(() => usgsCtrl.abort(), 8000);
  const now = Date.now();

  try {
    // 并行拉取 NASA EONET v3 全品类自然/地质灾害（14s 独立超时，应对 NASA 接口偶发慢响应）+ USGS 实时 24h M4.5+ 全球地震数据（8s 独立超时）
    const [eonetRes, usgsRes] = await Promise.allSettled([
      fetch(
        'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=40&category=severeStorms,wildfires,volcanoes,earthquakes,landslides,floods,dustHaze,seaLakeIce,snow',
        { signal: eonetCtrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'Quasar-Earth-Telemetry/1.0' } }
      ),
      fetch(
        'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
        { signal: usgsCtrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'Quasar-Earth-Telemetry/1.0' } }
      ),
    ]);

    const eonetEvents: EarthEvent[] = [];
    const usgsEvents: EarthEvent[] = [];

    if (eonetRes.status === 'fulfilled' && eonetRes.value.ok) {
      const json: any = await eonetRes.value.json();
      const rawEvents: any[] = Array.isArray(json?.events) ? json.events : [];
      for (const ev of rawEvents) {
        const catId = ev?.categories?.[0]?.id || '';
        const category = mapEonetCategory(catId);
        if (!category) continue;
        const geoms: any[] = Array.isArray(ev?.geometry) ? ev.geometry : [];
        const latest = geoms[geoms.length - 1];
        const coords = latest?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;

        const lon = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

        const mag = Number(latest?.magnitudeValue || 0);
        const intensity =
          category === 'storm'
            ? Math.min(1.0, Math.max(0.55, mag > 0 ? mag / 110 : 0.82))
            : category === 'volcano'
              ? 0.85
              : category === 'earthquake'
                ? Math.min(1.0, Math.max(0.55, mag > 0 ? (mag - 3.0) / 4.5 : 0.72))
                : 0.75;

        eonetEvents.push({
          id: String(ev.id || `EONET_${category}-${eonetEvents.length}`),
          title: String(ev.title || category),
          category,
          lat,
          lon,
          intensity,
          date: String(latest?.date || ''),
        });
      }
    }

    if (usgsRes.status === 'fulfilled' && usgsRes.value.ok) {
      const usgsJson: any = await usgsRes.value.json();
      const features: any[] = Array.isArray(usgsJson?.features) ? usgsJson.features : [];
      const sortedQuakes = features
        .filter((f) => Array.isArray(f?.geometry?.coordinates) && f.geometry.coordinates.length >= 2)
        .sort((a, b) => Number(b?.properties?.mag || 0) - Number(a?.properties?.mag || 0))
        .slice(0, 25);

      for (const q of sortedQuakes) {
        const coords = q.geometry.coordinates;
        const lon = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const mag = Number(q?.properties?.mag || 4.5);
        const intensity = Math.min(1.0, Math.max(0.52, (mag - 3.5) / 4.0));
        usgsEvents.push({
          id: String(q.id || `usgs-${usgsEvents.length}`),
          title: String(q?.properties?.title || `M${mag.toFixed(1)} Earthquake`),
          category: 'earthquake',
          lat,
          lon,
          intensity,
          date: q?.properties?.time ? new Date(q.properties.time).toISOString() : '',
        });
      }
    }

    const events = [...eonetEvents, ...usgsEvents];
    if (events.length > 0) {
      return {
        updatedAt: now,
        generatedAt: new Date(now).toISOString(),
        source: 'nasa-eonet-kv',
        events: events.slice(0, 65),
        _meta: {
          hasEonet: eonetEvents.length > 0,
          hasUsgs: usgsEvents.length > 0,
          eonetEvents,
          usgsEvents,
        },
      };
    }
  } catch {
    // 静默降级至气候基准数据，确保接口永不报错
  } finally {
    clearTimeout(eonetTimer);
    clearTimeout(usgsTimer);
  }

  return {
    updatedAt: now,
    generatedAt: new Date(now).toISOString(),
    source: 'climate-baseline',
    events: FALLBACK_EVENTS,
  };
}

export async function refreshEarthTelemetryKv(cfEnv: Record<string, any> | null | undefined) {
  const { kv: cfKv } = resolveKvFromEnv(cfEnv, ['EARTH_TELEMETRY_KV', 'SESSION']);
  const kv = cfKv || getLocalFallbackKv();
  const [existing, fresh] = await Promise.all([
    kv.get(EARTH_KV_KEY, 'json').catch(() => null) as Promise<TelemetryPayload | null>,
    fetchNasaEonetSnapshot(),
  ]);
  if (fresh.source !== 'nasa-eonet-kv') {
    if (!existing) {
      const { _meta: _m, ...cleanFallback } = fresh;
      await kv.put(EARTH_KV_KEY, JSON.stringify(cleanFallback));
      return true;
    }
    return false;
  }
  const merged = mergeEarthTelemetrySnapshots(existing, fresh);
  await kv.put(EARTH_KV_KEY, JSON.stringify(merged));
  return true;
}

function localGooglePhotosMediaUrl(mediaUrl: string) {
  return `/api/albums?mediaUrl=${encodeURIComponent(mediaUrl)}`;
}

export function extractCompactPhotos(items: any[]): CompactPhotoTuple[] {
  if (!Array.isArray(items)) return [];

  const tuples: CompactPhotoTuple[] = [];
  for (const item of items) {
    const media = item[1];
    const metadata = item[9];
    const videoMetadata = metadata?.['76647426'];
    const baseUrl = media?.[0];
    if (
      typeof item[0] !== 'string' ||
      typeof baseUrl !== 'string' ||
      !baseUrl.startsWith(GOOGLE_PHOTOS_MEDIA_PREFIX)
    ) {
      continue;
    }

    const width = typeof media?.[1] === 'number' ? media[1] : null;
    const height = typeof media?.[2] === 'number' ? media[2] : null;
    const takenMs = typeof item[2] === 'number' ? item[2] : null;
    const durationMs = typeof videoMetadata?.[0] === 'number' ? videoMetadata[0] : null;
    tuples.push([item[0], baseUrl.slice(GOOGLE_PHOTOS_MEDIA_PREFIX.length), width, height, takenMs, durationMs]);
  }
  return tuples;
}

export function hydrateCompactPhotos(
  tuples: CompactPhotoTuple[],
  startIndex = 0,
  albumId = '',
  shareKey: string | null = null
) {
  return tuples.map(([id, mediaPath, width, height, takenMs, durationMs], itemIndex) => {
    const baseUrl = `${GOOGLE_PHOTOS_MEDIA_PREFIX}${mediaPath}`;
    const mediaType = durationMs ? 'video' : 'photo';

    const proxyUrl = (params: string) => localGooglePhotosMediaUrl(`${baseUrl}=${params}`);
    const directUrl = (params: string) => `${baseUrl}=${params}`;
    const dvFallback = directUrl('dv');

    const signedVideoEndpoint =
      mediaType === 'video' && albumId
        ? `/api/albums?videoId=${encodeURIComponent(id)}&albumId=${encodeURIComponent(albumId)}${
            shareKey ? `&key=${encodeURIComponent(shareKey)}` : ''
          }&fallback=${encodeURIComponent(dvFallback)}`
        : dvFallback;

    return {
      index: startIndex + itemIndex + 1,
      id,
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
  });
}

export function buildCompactKvPayload(data: AlbumInitFetchResult): CompactAlbumKvPayload {
  return {
    v: 2,
    u: Date.now(),
    a: data.albumId,
    k: data.shareKey,
    c: data.nextCursor,
    p: data.compactPhotos,
  };
}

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

export async function fetchInitialAlbumPage(shareUrl: string): Promise<AlbumInitFetchResult> {
  const response = await fetch(shareUrl, {
    headers: {
      'user-agent': BROWSER_UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      cookie: 'SOCS=CAESHAgBEhJnd3NfMjAyNDA4MTUtMF9SQzEaAmVuIAEaBgiA_LyaBg',
    },
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`Google Photos responded with HTTP ${response.status}`);
  }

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

  const compactPhotos = extractCompactPhotos(initData[1]);
  const parsedPhotos = hydrateCompactPhotos(compactPhotos, 0, albumId, shareKey);
  const nextToken = initData[2] || '';

  const nextCursorToken = nextToken
    ? encodeCursor({
        albumId,
        shareKey,
        token: nextToken,
        fSid: globalData.FdrFJe,
        bl: globalData.cfb2h,
        requestId: 100000,
      })
    : null;

  return {
    albumId,
    shareKey,
    compactPhotos,
    photos: parsedPhotos,
    nextCursor: nextCursorToken,
  };
}

// 将 Google Photos 最新首页（约 300 张）与 KV 中已存在的全相册索引增量合并：
// 新照片置顶、更新首页条目，同时完整保留历史翻页已索引的照片，防止 SWR/Cron/重新部署把全量索引覆盖回 300 张
export function mergeFreshInitialAlbumPage(
  existing: CompactAlbumKvPayload | null | undefined,
  fresh: AlbumInitFetchResult
): CompactAlbumKvPayload {
  const basePayload = buildCompactKvPayload(fresh);
  if (!existing || existing.v !== 2 || !Array.isArray(existing.p) || existing.p.length === 0) {
    return basePayload;
  }

  const seen = new Set(basePayload.p.map((item) => item[0]));
  const merged: CompactPhotoTuple[] = [...basePayload.p];
  for (const item of existing.p) {
    if (Array.isArray(item) && item[0] && !seen.has(item[0])) {
      seen.add(item[0]);
      merged.push(item);
    }
  }

  // 若已有索引覆盖范围大于单页（例如已完成全相册增量索引），保留原有的续页游标状态（已完成则为 null）
  const hadDeeperIndex = existing.p.length > basePayload.p.length;
  return {
    v: 2,
    u: Date.now(),
    a: fresh.albumId || existing.a,
    k: fresh.shareKey ?? existing.k ?? null,
    c: hadDeeperIndex ? (existing.c ?? null) : (fresh.nextCursor ?? null),
    p: merged,
  };
}

export async function refreshAlbumsKv(
  cfEnv: Record<string, any> | null | undefined,
  shareId = ALBUMS_CONFIG.googleSharedId
) {
  if (!shareId) return false;
  const { kv: cfKv } = resolveKvFromEnv(cfEnv, ['ALBUMS_KV', 'EARTH_TELEMETRY_KV', 'SESSION']);
  const kv = cfKv || getLocalFallbackKv();
  const kvKey = `${ALBUM_KV_PREFIX}${shareId}`;
  const shareUrl = `${GOOGLE_PHOTOS_SHARE_URL_BASE}${shareId}`;
  const [existing, fresh] = await Promise.all([
    kv.get(kvKey, 'json').catch(() => null) as Promise<CompactAlbumKvPayload | null>,
    fetchInitialAlbumPage(shareUrl),
  ]);
  if (fresh.compactPhotos.length === 0) return false;
  const merged = mergeFreshInitialAlbumPage(existing, fresh);
  await kv.put(kvKey, JSON.stringify(merged));
  return true;
}

const ALBUM_RPC_ID = 'snAcKc';

function parseAlbumBatchExecuteResponse(text: string) {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (!line.startsWith('[')) continue;
    try {
      const payload = JSON.parse(line);
      const entry = payload.find((item: any) => item?.[0] === 'wrb.fr' && item?.[1] === ALBUM_RPC_ID);
      if (typeof entry?.[2] === 'string') return JSON.parse(entry[2]);
    } catch {}
  }
  throw new Error('Could not parse album cursor response');
}

export async function fetchAlbumCursorPage(cursor: string): Promise<{
  albumId: string;
  shareKey: string | null;
  compactPhotos: CompactPhotoTuple[];
  nextCursor: string | null;
}> {
  const cursorPayload = decodeCursor(cursor);
  const endpoint = new URL('https://photos.google.com/_/PhotosUi/data/batchexecute');
  endpoint.search = new URLSearchParams({
    rpcids: ALBUM_RPC_ID,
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
      [[ALBUM_RPC_ID, JSON.stringify([cursorPayload.albumId, cursorPayload.token, null, cursorPayload.shareKey]), null, 'generic']],
    ]),
  });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'x-same-domain': '1',
        'user-agent': BROWSER_UA,
      },
      body,
      signal: ctrl.signal,
    });
    if (!response.ok) {
      throw new Error(`Google Photos cursor responded with HTTP ${response.status}`);
    }
    const text = await response.text();
    const pageData = parseAlbumBatchExecuteResponse(text);
    const compactPhotos = extractCompactPhotos(pageData[1]);
    const nextToken = pageData[2] || '';
    const nextCursor = nextToken
      ? encodeCursor({
          ...cursorPayload,
          token: nextToken,
          requestId: cursorPayload.requestId + 100000,
        })
      : null;

    return {
      albumId: cursorPayload.albumId,
      shareKey: cursorPayload.shareKey,
      compactPhotos,
      nextCursor,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshAlbumsIncrementalStep(
  cfEnv: Record<string, any> | null | undefined,
  opts: { shareId?: string; cursor?: string | null; page?: number } = {}
): Promise<{
  ok: boolean;
  page: number;
  batchCount: number;
  addedCount: number;
  totalCount: number;
  nextCursor: string | null;
  done: boolean;
}> {
  const shareId = opts.shareId || ALBUMS_CONFIG.googleSharedId;
  if (!shareId) {
    return { ok: false, page: 0, batchCount: 0, addedCount: 0, totalCount: 0, nextCursor: null, done: true };
  }
  const { kv: cfKv } = resolveKvFromEnv(cfEnv, ['ALBUMS_KV', 'EARTH_TELEMETRY_KV', 'SESSION']);
  const kv = cfKv || getLocalFallbackKv();
  const kvKey = `${ALBUM_KV_PREFIX}${shareId}`;
  const page = Math.max(1, Number(opts.page) || 1);

  if (!opts.cursor) {
    const shareUrl = `${GOOGLE_PHOTOS_SHARE_URL_BASE}${shareId}`;
    const fresh = await fetchInitialAlbumPage(shareUrl);
    if (fresh.compactPhotos.length === 0) {
      return { ok: false, page: 1, batchCount: 0, addedCount: 0, totalCount: 0, nextCursor: null, done: true };
    }
    const payload: CompactAlbumKvPayload = {
      v: 2,
      u: Date.now(),
      a: fresh.albumId,
      k: fresh.shareKey,
      c: fresh.nextCursor,
      p: fresh.compactPhotos,
    };
    await kv.put(kvKey, JSON.stringify(payload));
    return {
      ok: true,
      page: 1,
      batchCount: fresh.compactPhotos.length,
      addedCount: fresh.compactPhotos.length,
      totalCount: fresh.compactPhotos.length,
      nextCursor: fresh.nextCursor,
      done: !fresh.nextCursor,
    };
  }

  // 增量续页：读取现有 KV 索引，按 ID 去重追加本页照片并更新游标
  const existing = (await kv.get(kvKey, 'json')) as CompactAlbumKvPayload | null;
  const basePhotos: CompactPhotoTuple[] =
    existing && existing.v === 2 && Array.isArray(existing.p) ? [...existing.p] : [];
  const seen = new Set(basePhotos.map((item) => item[0]));

  const next = await fetchAlbumCursorPage(opts.cursor);
  let addedCount = 0;
  for (const item of next.compactPhotos) {
    if (!seen.has(item[0])) {
      seen.add(item[0]);
      basePhotos.push(item);
      addedCount++;
    }
  }

  const reachedLimit = page >= 30;
  const finalNextCursor = reachedLimit ? null : next.nextCursor;
  const updated: CompactAlbumKvPayload = {
    v: 2,
    u: Date.now(),
    a: existing?.a || next.albumId,
    k: existing?.k ?? next.shareKey,
    c: finalNextCursor,
    p: basePhotos,
  };
  await kv.put(kvKey, JSON.stringify(updated));

  return {
    ok: true,
    page,
    batchCount: next.compactPhotos.length,
    addedCount,
    totalCount: basePhotos.length,
    nextCursor: finalNextCursor,
    done: !finalNextCursor,
  };
}
