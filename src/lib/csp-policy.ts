// src/lib/csp-policy.ts — 全站前台 CSP 安全策略引擎（默认严格模式 Strict，支持按指令白名单放行或切换宽松模式 Relaxed）
import defaultPolicyJson from './csp-defaults.json';
import { getLocalFallbackKv } from './kv-refresh';
import { getCollection } from 'astro:content';
import { FRIENDS_CONFIG } from '../config';

export type CspMode = 'strict' | 'relaxed';
export type CspDirectiveKey = 'script' | 'style' | 'img' | 'media' | 'connect' | 'font' | 'frame';

export const ALL_CSP_DIRECTIVES: CspDirectiveKey[] = [
  'script',
  'style',
  'img',
  'media',
  'connect',
  'font',
  'frame',
];

export interface CspWhitelistEntry {
  origin: string;
  directives: CspDirectiveKey[];
  note?: string;
}

export interface CspAutoAllowedEntry {
  origin: string;
  directives: CspDirectiveKey[];
  category: string;
  note: string;
}

export interface CspPolicyConfig {
  mode: CspMode;
  whitelist: CspWhitelistEntry[];
  blockedAutoOrigins?: string[];
  updatedAt?: number;
  source?: 'kv' | 'default';
}

export const KV_CSP_POLICY_KEY = 'admin:security:csp:v1';

// 严格校验白名单源：仅允许 https://（或本地 http://localhost / http://127.0.0.1），拒绝分号、空白、通配协议、data:/javascript: 等注入
const SAFE_HOST_RE = /^(\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/i;

export function normalizeCspOrigin(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/[\s;,'"`<>\\]/.test(trimmed)) return null;
  if (/^(javascript|data|vbscript|blob|file):/i.test(trimmed)) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  // 支持 https://*.example.com 通配子域
  const wildcardMatch = candidate.match(/^(https?):\/\/(\*\.[a-z0-9.-]+(?::\d{1,5})?)(\/.*)?$/i);
  if (wildcardMatch) {
    const proto = wildcardMatch[1].toLowerCase();
    const host = wildcardMatch[2].toLowerCase();
    if (proto !== 'https') return null;
    if (!SAFE_HOST_RE.test(host)) return null;
    return `https://${host}`;
  }

  try {
    const parsed = new URL(candidate);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'https:' && !(proto === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
      return null;
    }
    if (!SAFE_HOST_RE.test(parsed.host)) return null;
    return `${proto}//${parsed.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

export function normalizeCspDirectives(raw: unknown): CspDirectiveKey[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...ALL_CSP_DIRECTIVES];
  const set = new Set<CspDirectiveKey>();
  for (const item of raw) {
    const key = String(item || '').trim().toLowerCase();
    if (key === 'all' || key === '*') return [...ALL_CSP_DIRECTIVES];
    if ((ALL_CSP_DIRECTIVES as string[]).includes(key)) {
      set.add(key as CspDirectiveKey);
    }
  }
  return set.size > 0 ? Array.from(set) : [...ALL_CSP_DIRECTIVES];
}

export function normalizeCspPolicy(raw: unknown, source: 'kv' | 'default' = 'default'): CspPolicyConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const mode: CspMode = obj.mode === 'relaxed' ? 'relaxed' : 'strict';
  const listRaw = Array.isArray(obj.whitelist) ? obj.whitelist : [];
  const dedup = new Map<string, CspWhitelistEntry>();

  for (const item of listRaw) {
    if (typeof item === 'string') {
      const origin = normalizeCspOrigin(item);
      if (origin && !dedup.has(origin)) {
        dedup.set(origin, { origin, directives: [...ALL_CSP_DIRECTIVES] });
      }
      continue;
    }
    if (item && typeof item === 'object') {
      const origin = normalizeCspOrigin((item as any).origin || '');
      if (!origin) continue;
      const directives = normalizeCspDirectives((item as any).directives);
      const note = typeof (item as any).note === 'string' ? (item as any).note.trim().slice(0, 60) : '';
      const existing = dedup.get(origin);
      if (existing) {
        const merged = Array.from(new Set([...existing.directives, ...directives])) as CspDirectiveKey[];
        dedup.set(origin, { origin, directives: merged, note: note || existing.note });
      } else {
        dedup.set(origin, note ? { origin, directives, note } : { origin, directives });
      }
    }
    if (dedup.size >= 40) break;
  }

  const blockedRaw = Array.isArray(obj.blockedAutoOrigins) ? obj.blockedAutoOrigins : [];
  const blockedSet = new Set<string>();
  for (const item of blockedRaw) {
    if (typeof item !== 'string') continue;
    const norm = normalizeCspOrigin(item);
    if (norm) blockedSet.add(norm);
    if (blockedSet.size >= 80) break;
  }

  return {
    mode,
    whitelist: Array.from(dedup.values()),
    blockedAutoOrigins: Array.from(blockedSet),
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : undefined,
    source,
  };
}

export function getDefaultCspPolicy(): CspPolicyConfig {
  return normalizeCspPolicy(defaultPolicyJson, 'default');
}

declare const __QUASAR_BUILD_PUBLIC_CDN_URL__: string | undefined;

function unwrapCdnUrl(raw: unknown): string {
  let s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  // 剥离误粘贴的首尾单/双引号或反引号
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'")) ||
      (s.startsWith('`') && s.endsWith('`')))
  ) {
    s = s.slice(1, -1).trim();
  }
  // 解包误粘贴的 Markdown 链接 [text](https://...)
  const mdLinkMatch = s.match(/^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/);
  if (mdLinkMatch) s = mdLinkMatch[1].trim();
  return s;
}

export function extractSafeR2Origin(cfEnv: Record<string, any> | null): string | null {
  let metaCdn = '';
  try {
    metaCdn = unwrapCdnUrl((import.meta as any)?.env?.PUBLIC_CDN_URL);
  } catch {}
  let buildDefined = '';
  try {
    if (typeof __QUASAR_BUILD_PUBLIC_CDN_URL__ === 'string') {
      buildDefined = unwrapCdnUrl(__QUASAR_BUILD_PUBLIC_CDN_URL__);
    }
  } catch {}
  const raw =
    unwrapCdnUrl(cfEnv?.PUBLIC_CDN_URL) ||
    unwrapCdnUrl(cfEnv?.R2_PUBLIC_BASE_URL) ||
    unwrapCdnUrl(typeof process !== 'undefined' ? process?.env?.PUBLIC_CDN_URL : '') ||
    unwrapCdnUrl(typeof process !== 'undefined' ? process?.env?.R2_PUBLIC_BASE_URL : '') ||
    metaCdn ||
    buildDefined ||
    '';
  return raw ? normalizeCspOrigin(raw) : null;
}

const SAFE_NONCE_RE = /^[A-Za-z0-9+/=_-]{8,128}$/;
const SCRIPT_OPEN_TAG_RE = /<script\b([^>]*)>/gi;

export function injectNonceIntoHtml(html: string, nonce: string): string {
  if (!html || !nonce || !SAFE_NONCE_RE.test(nonce)) return html;
  return html.replace(SCRIPT_OPEN_TAG_RE, (match, attrs: string) => {
    if (/\bnonce\s*=/i.test(attrs)) return match;
    if (/\btype\s*=\s*["']application\/(?:ld\+json|json)["']/i.test(attrs)) return match;
    return `<script nonce="${nonce}"${attrs}>`;
  });
}


export function buildReportingEndpointsHeader(origin: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const endpointUrl = cleanOrigin ? `${cleanOrigin}/api/csp-report` : '/api/csp-report';
  return `csp-endpoint="${endpointUrl}"`;
}

export function buildReportToHeader(origin: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const endpointUrl = cleanOrigin ? `${cleanOrigin}/api/csp-report` : '/api/csp-report';
  return JSON.stringify({
    group: 'csp-endpoint',
    max_age: 10886400,
    endpoints: [{ url: endpointUrl }],
  });
}

const HTML_MEDIA_ATTR_RE =
  /(?:\b(?:src|data-src|data-original|data-cover|data-audio|data-lyric|poster)\s*=\s*["']|\burl\(\s*["']?|["'](?:avatar|cover|coverUrl|thumbnail|audioUrl|lyricUrl|image|img|src)["']\s*:\s*["'])(https:\/\/[^"'\s)<>\\]+)/gi;

export interface ExtractedPageOrigins {
  img: string[];
  media: string[];
  connect: string[];
}

// 自动提取页面（含 Markdown 渲染出的友链图标、文章配图、动态相册、音乐封面/音频/歌词）中的外链源，仅放行 img/media/connect，绝不放宽 script-src
export function extractRenderedMediaOrigins(html: string, maxOrigins = 48): ExtractedPageOrigins {
  const imgSet = new Set<string>();
  const mediaSet = new Set<string>();
  const connectSet = new Set<string>();
  if (!html) return { img: [], media: [], connect: [] };

  let match: RegExpExecArray | null;
  HTML_MEDIA_ATTR_RE.lastIndex = 0;
  while ((match = HTML_MEDIA_ATTR_RE.exec(html)) !== null) {
    const fullUrl = match[1];
    const origin = normalizeCspOrigin(fullUrl);
    if (!origin) continue;
    const prefix = match[0].toLowerCase();
    const lowerUrl = fullUrl.toLowerCase();

    if (
      prefix.includes('audio') ||
      prefix.includes('poster') ||
      /\.(?:mp3|m4a|flac|wav|ogg|aac|mp4|webm|m3u8)(?:[?#]|$)/i.test(lowerUrl)
    ) {
      if (mediaSet.size < maxOrigins) mediaSet.add(origin);
    } else if (prefix.includes('lyric') || /\.lrc(?:[?#]|$)/i.test(lowerUrl)) {
      if (connectSet.size < maxOrigins) connectSet.add(origin);
    } else {
      if (imgSet.size < maxOrigins) imgSet.add(origin);
    }

    if (imgSet.size >= maxOrigins && mediaSet.size >= maxOrigins) break;
  }

  return {
    img: Array.from(imgSet),
    media: Array.from(mediaSet),
    connect: Array.from(connectSet),
  };
}

export function mergeExtractedOrigins(
  ...parts: Array<Partial<Record<CspDirectiveKey, string[]>> | null | undefined>
): ExtractedPageOrigins {
  const img = new Set<string>();
  const media = new Set<string>();
  const connect = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    for (const o of part.img || []) img.add(o);
    for (const o of part.media || []) media.add(o);
    for (const o of part.connect || []) connect.add(o);
  }
  return {
    img: Array.from(img),
    media: Array.from(media),
    connect: Array.from(connect),
  };
}

export interface SiteMarkdownAutoOriginsResult {
  entries: CspAutoAllowedEntry[];
  byDir: ExtractedPageOrigins;
}

const SITE_MD_ORIGINS_TTL_MS = 5 * 60 * 1000;
let cachedSiteMdOrigins: { value: SiteMarkdownAutoOriginsResult; expiresAt: number } | null = null;

export function invalidateSiteAutoOriginsCache(): void {
  cachedSiteMdOrigins = null;
}

// 扫描全站 Markdown 内容集合（友链/音乐/动态/文章/笔记）中的外链媒体源并按 origin 合并指令，
// 供中间件在所有路由（含首页）统一放行，彻底解决 Astro ViewTransitions 软跳转沿用首屏 CSP 导致外链被拦的问题。
export async function collectSiteMarkdownAutoOrigins(forceRefresh = false): Promise<SiteMarkdownAutoOriginsResult> {
  const now = Date.now();
  if (!forceRefresh && cachedSiteMdOrigins && cachedSiteMdOrigins.expiresAt > now) {
    return cachedSiteMdOrigins.value;
  }

  const byOrigin = new Map<string, { origin: string; directives: Set<CspDirectiveKey>; note: string }>();
  const imgSet = new Set<string>();
  const mediaSet = new Set<string>();
  const connectSet = new Set<string>();
  const mdUrlRe = /https:\/\/[a-zA-Z0-9.-]+(?::\d+)?[^"'\s)<>\\]*/gi;
  const bodyMediaRe =
    /!\[[^\]]*\]\((https:\/\/[^)\s]+)\)|<(?:img|video|audio|source)[^>]+src=["'](https:\/\/[^"']+)["']/gi;

  const collect = (rawUrl: unknown, dirs: Array<'img' | 'media' | 'connect'>, note: string) => {
    if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://')) return;
    const origin = normalizeCspOrigin(rawUrl);
    if (!origin) return;
    const key = origin.toLowerCase();
    const existing = byOrigin.get(key);
    if (existing) {
      for (const d of dirs) existing.directives.add(d);
    } else if (byOrigin.size < 80) {
      byOrigin.set(key, { origin, directives: new Set(dirs), note });
    }
    for (const d of dirs) {
      if (d === 'img') imgSet.add(origin);
      else if (d === 'media') mediaSet.add(origin);
      else if (d === 'connect') connectSet.add(origin);
    }
  };

  const scanBody = (body: unknown, label: string) => {
    const bodyStr = String(body || '');
    if (!bodyStr) return;
    const matches = bodyStr.match(bodyMediaRe) || [];
    for (const m of matches) {
      const lower = m.toLowerCase();
      const urls = m.match(mdUrlRe) || [];
      for (const u of urls) {
        const isMedia =
          lower.startsWith('<video') ||
          lower.startsWith('<audio') ||
          lower.startsWith('<source') ||
          /\.(?:mp3|m4a|flac|wav|ogg|aac|mp4|webm|m3u8)(?:[?#]|$)/i.test(u);
        collect(u, isMedia ? ['media'] : ['img'], label);
      }
    }
  };

  try {
    const [mdFriends, mdMusic, mdMoments, mdPosts, mdNotes] = await Promise.all([
      getCollection('friends' as any).catch(() => []),
      getCollection('music' as any).catch(() => []),
      getCollection('moments' as any).catch(() => []),
      getCollection('posts' as any).catch(() => []),
      getCollection('notes' as any).catch(() => []),
    ]);

    for (const f of mdFriends as any[]) {
      collect(f?.data?.avatar, ['img'], `友链头像 · ${f?.data?.name || f?.id || ''}`);
    }
    for (const m of mdMusic as any[]) {
      collect(m?.data?.coverUrl, ['img'], `音乐封面 · ${m?.data?.title || m?.id || ''}`);
      collect(m?.data?.audioUrl, ['media'], `音乐音频 · ${m?.data?.title || m?.id || ''}`);
      collect(m?.data?.lyricUrl, ['connect'], `音乐歌词 · ${m?.data?.title || m?.id || ''}`);
    }
    for (const mo of mdMoments as any[]) {
      collect(mo?.data?.thumbnail, ['img'], `动态配图 · ${mo?.data?.title || mo?.id || ''}`);
      if (Array.isArray(mo?.data?.images)) {
        for (const img of mo.data.images) {
          collect(img, ['img'], `动态相册 · ${mo?.data?.title || mo?.id || ''}`);
        }
      }
      scanBody(mo?.body, `动态正文 · ${mo?.data?.title || mo?.id || ''}`);
    }
    for (const p of mdPosts as any[]) {
      collect(p?.data?.cover || p?.data?.image, ['img'], `文章封面 · ${p?.data?.title || p?.id || ''}`);
      scanBody(p?.body, `文章配图 · ${p?.data?.title || p?.id || ''}`);
    }
    for (const n of mdNotes as any[]) {
      collect(n?.data?.cover || n?.data?.image, ['img'], `笔记配图 · ${n?.data?.title || n?.id || ''}`);
      scanBody(n?.body, `笔记配图 · ${n?.data?.title || n?.id || ''}`);
    }
  } catch {}

  const entries: CspAutoAllowedEntry[] = Array.from(byOrigin.values()).map((item) => ({
    origin: item.origin,
    directives: Array.from(item.directives),
    category: 'MD 自动放行',
    note: item.note,
  }));

  const result: SiteMarkdownAutoOriginsResult = {
    entries,
    byDir: {
      img: Array.from(imgSet),
      media: Array.from(mediaSet),
      connect: Array.from(connectSet),
    },
  };
  cachedSiteMdOrigins = { value: result, expiresAt: now + SITE_MD_ORIGINS_TTL_MS };
  return result;
}

function getConfiguredRelayOrigins(): { scriptOrigin: string | null; connectOrigins: string[] } {
  try {
    const relayJs = (FRIENDS_CONFIG as any)?.relay?.jsUrl;
    const origin = typeof relayJs === 'string' && relayJs ? normalizeCspOrigin(relayJs) : null;
    if (!origin) return { scriptOrigin: null, connectOrigins: [] };
    const connectOrigins = [origin];
    try {
      const host = new URL(origin).hostname.toLowerCase();
      const parts = host.split('.');
      if (parts.length >= 2) {
        const apex = parts.slice(-2).join('.');
        connectOrigins.push(`https://${apex}`, `https://*.${apex}`);
      }
    } catch {}
    return { scriptOrigin: origin, connectOrigins };
  } catch {
    return { scriptOrigin: null, connectOrigins: [] };
  }
}


export function listBuiltinAutoAllowedOrigins(r2Origin?: string | null): CspAutoAllowedEntry[] {
  const relay = getConfiguredRelayOrigins();
  const entries: CspAutoAllowedEntry[] = [
    { origin: 'https://fonts.googleapis.com', directives: ['style'], category: '基础字体', note: 'Google Fonts 样式表' },
    { origin: 'https://fonts.gstatic.com', directives: ['font'], category: '基础字体', note: 'Google Fonts 字体文件' },
    { origin: 'https://cdn.jsdelivr.net', directives: ['style', 'font'], category: '文章公式', note: 'KaTeX 数学公式样式与字体 (SRI)' },
    { origin: 'https://cdnjs.cloudflare.com', directives: ['script'], category: '音乐引擎', note: 'jsmediatags 音频标签解析' },
    { origin: 'https://lh3.googleusercontent.com', directives: ['img', 'media'], category: '相册图床', note: 'Google Photos 公开相册图片与视频' },
    { origin: 'https://unpkg.com', directives: ['img', 'connect'], category: '3D 地球', note: '地球贴图与静态纹理' },
    { origin: 'https://eonet.gsfc.nasa.gov', directives: ['connect'], category: '3D 地球', note: 'NASA 自然事件遥测数据' },
    { origin: 'https://api.bigdatacloud.net', directives: ['connect'], category: '天气挂件', note: '逆地理城市定位接口' },
    { origin: 'https://api.open-meteo.com', directives: ['connect'], category: '天气挂件', note: 'Open-Meteo 实时气象预报' },
    { origin: 'https://ipwho.is', directives: ['connect'], category: '天气挂件', note: 'IP 兜底定位服务' },
  ];

  const seen = new Set(entries.map((e) => e.origin.toLowerCase()));
  if (relay.scriptOrigin && !seen.has(relay.scriptOrigin.toLowerCase())) {
    seen.add(relay.scriptOrigin.toLowerCase());
    entries.push({
      origin: relay.scriptOrigin,
      directives: ['script', 'connect'],
      category: '友链接力',
      note: 'Relay 跳转脚本与接口',
    });
  }
  for (const co of relay.connectOrigins) {
    if (!seen.has(co.toLowerCase())) {
      seen.add(co.toLowerCase());
      entries.push({
        origin: co,
        directives: ['connect'],
        category: '友链接力',
        note: 'Relay 主备接口域',
      });
    }
  }
  const cleanR2 = r2Origin ? normalizeCspOrigin(unwrapCdnUrl(r2Origin)) : null;
  if (cleanR2 && !seen.has(cleanR2.toLowerCase())) {
    seen.add(cleanR2.toLowerCase());
    entries.unshift({
      origin: cleanR2,
      directives: ['img', 'media', 'connect'],
      category: '媒体存储',
      note: 'PUBLIC_CDN_URL（R2 / 自定义 CDN）',
    });
  }
  return entries;
}

export function buildPublicCspHeader(
  policy: CspPolicyConfig,
  options: {
    r2Origin?: string | null;
    isHttps?: boolean;
    nonce?: string | null;
    extraOrigins?: Partial<Record<CspDirectiveKey, string[]>>;
    allowAnyHttpsConnect?: boolean;
  } = {}
): string {
  const normalized = normalizeCspPolicy(policy, policy.source || 'default');
  const isRelaxed = normalized.mode === 'relaxed';
  const r2Origin = options.r2Origin ? normalizeCspOrigin(options.r2Origin) : null;
  const isHttps = options.isHttps !== false;
  const safeNonce =
    typeof options.nonce === 'string' && SAFE_NONCE_RE.test(options.nonce.trim())
      ? options.nonce.trim()
      : null;

  // 严格模式下提供每请求动态 Nonce 时，彻底移除 script-src 中的 'unsafe-inline'（满足 Mozilla Observatory A+ 标准）
  const scriptBase = !isRelaxed && safeNonce ? ["'self'", `'nonce-${safeNonce}'`] : ["'self'", "'unsafe-inline'"];
  const blockedSet = new Set((normalized.blockedAutoOrigins || []).map((o) => o.toLowerCase()));
  const allowAuto = (dir: CspDirectiveKey, origin: string) => {
    if (!origin || blockedSet.has(origin.toLowerCase())) return;
    byDir[dir].add(origin);
  };

  const byDir: Record<CspDirectiveKey, Set<string>> = {
    script: new Set(scriptBase),
    style: new Set(["'self'", "'unsafe-inline'"]),
    font: new Set(["'self'", 'data:']),
    img: new Set(["'self'", 'data:', 'blob:']),
    media: new Set(["'self'", 'blob:']),
    connect: new Set(["'self'"]),
    frame: new Set(["'self'"]),
  };

  for (const autoEntry of listBuiltinAutoAllowedOrigins(r2Origin)) {
    for (const dir of autoEntry.directives) {
      allowAuto(dir, autoEntry.origin);
    }
  }

  if (options.allowAnyHttpsConnect) {
    byDir.connect.add('https:');
  }

  if (options.extraOrigins) {
    for (const dir of ALL_CSP_DIRECTIVES) {
      const list = options.extraOrigins[dir];
      if (!Array.isArray(list)) continue;
      for (const rawOrigin of list) {
        const clean = normalizeCspOrigin(rawOrigin);
        if (clean) allowAuto(dir, clean);
      }
    }
  }

  if (isRelaxed) {
    byDir.script.add('https:');
    byDir.style.add('https:');
    byDir.font.add('https:');
    byDir.img.add('https:');
    byDir.media.add('https:');
    byDir.connect.add('https:');
    byDir.frame.add('https:');
  }

  for (const entry of normalized.whitelist) {
    const origin = normalizeCspOrigin(entry.origin);
    if (!origin) continue;
    for (const dir of normalizeCspDirectives(entry.directives)) {
      byDir[dir].add(origin);
    }
  }

  const directives = [
    isRelaxed ? "default-src 'self' https:" : "default-src 'self'",
    `script-src ${Array.from(byDir.script).join(' ')}`,
    `style-src ${Array.from(byDir.style).join(' ')}`,
    `font-src ${Array.from(byDir.font).join(' ')}`,
    `img-src ${Array.from(byDir.img).join(' ')}`,
    `media-src ${Array.from(byDir.media).join(' ')}`,
    `connect-src ${Array.from(byDir.connect).join(' ')}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-src ${Array.from(byDir.frame).join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "report-to csp-endpoint",
  ];

  if (isHttps) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}

// 轻量 15 秒内存缓存，避免高频页面请求反复查 KV
let cachedPolicy: { value: CspPolicyConfig; expiresAt: number } | null = null;

export function invalidateCspPolicyCache(): void {
  cachedPolicy = null;
}

export async function loadActiveCspPolicy(kv: any | null, bypassCache = false): Promise<CspPolicyConfig> {
  const now = Date.now();
  if (!bypassCache && cachedPolicy && cachedPolicy.expiresAt > now) {
    return cachedPolicy.value;
  }

  const store = kv || getLocalFallbackKv();
  try {
    if (store && typeof store.get === 'function') {
      const saved = await store.get(KV_CSP_POLICY_KEY, 'json');
      if (saved && typeof saved === 'object') {
        const parsed = normalizeCspPolicy(saved, 'kv');
        cachedPolicy = { value: parsed, expiresAt: now + 15000 };
        return parsed;
      }
    }
  } catch {}

  const fallback = getDefaultCspPolicy();
  cachedPolicy = { value: fallback, expiresAt: now + 15000 };
  return fallback;
}

export async function saveActiveCspPolicy(
  kv: any | null,
  input: { mode: CspMode; whitelist: CspWhitelistEntry[]; blockedAutoOrigins?: string[] }
): Promise<CspPolicyConfig> {
  const normalized = normalizeCspPolicy(
    {
      mode: input.mode,
      whitelist: input.whitelist,
      blockedAutoOrigins: input.blockedAutoOrigins || [],
      updatedAt: Date.now(),
    },
    'kv'
  );
  const store = kv || getLocalFallbackKv();
  if (store && typeof store.put === 'function') {
    await store.put(KV_CSP_POLICY_KEY, JSON.stringify(normalized));
  }
  cachedPolicy = { value: normalized, expiresAt: Date.now() + 15000 };
  return normalized;
}
