// src/pages/api/admin/system.ts — 后台系统状态聚合 & 维护接口（全站概览遥测 + 全内容日/周/月创作打卡统计 + 一键刷新 KV 缓存）
import type { APIRoute } from 'astro';
import { jsonResponse, listAuditEvents, recordAuditEvent, requireAdminSession } from '../../../lib/admin-auth';
import { KV_CSP_REPORTS_KEY, type CspViolationRecord } from '../csp-report';
import {
  buildPublicCspHeader,
  extractSafeR2Origin,
  collectSiteMarkdownAutoOrigins,
  listBuiltinAutoAllowedOrigins,
  loadActiveCspPolicy,
  normalizeCspDirectives,
  normalizeCspOrigin,
  saveActiveCspPolicy,
  type CspMode,
  type CspWhitelistEntry,
} from '../../../lib/csp-policy';
import {
  listCollectionFiles,
  readContentFile,
  type AdminCollection,
  type ContentFileMeta,
} from '../../../lib/admin-storage';
import { ALBUMS_CONFIG, SITE_CONFIG } from '../../../config';
import pkgJson from '../../../../package.json';
import {
  ALBUM_KV_PREFIX,
  EARTH_KV_KEY,
  getLocalFallbackKv,
  refreshAlbumsIncrementalStep,
  refreshAlbumsKv,
  refreshEarthTelemetryKv,
} from '../../../lib/kv-refresh';

export const prerender = false;

const CONTENT_COLLECTIONS: Exclude<AdminCollection, 'config'>[] = [
  'posts',
  'moments',
  'notes',
  'music',
  'friends',
];

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function toUtc8(d: Date): Date {
  return new Date(d.getTime() + 8 * 3600 * 1000);
}

function formatYmd(shifted: Date): string {
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDateInfo(baseDate: Date, deltaDays: number): { date: string; weekday: string } {
  const shifted = toUtc8(new Date(baseDate.getTime() + deltaDays * 86400 * 1000));
  return {
    date: formatYmd(shifted),
    weekday: WEEKDAY_LABELS[shifted.getUTCDay()],
  };
}

function isoWeekKey(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function monthKey(ymd: string): string {
  return ymd.slice(0, 7);
}

function pad2(n: number | string): string {
  return String(n).padStart(2, '0');
}

// 兼容 posts (pubDate/date/updatedDate)、moments (time: "2026年08月16日" 或 year+month+day) 及文件名日期
function extractContentDate(content: string, fileName: string): string | null {
  const head = content.slice(0, 1200);

  // 1. 标准 ISO 日期字段：pubDate / date / updatedDate / createdAt
  const isoField = head.match(/(?:pubDate|updatedDate|createdAt|date)\s*:\s*['"]?(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/i);
  if (isoField) {
    return `${isoField[1]}-${pad2(isoField[2])}-${pad2(isoField[3])}`;
  }

  // 2. 中文时间字段（Moments 常用）：time: "2026年08月16日 17:36"
  const cnTime = head.match(/time\s*:\s*['"]?(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (cnTime) {
    return `${cnTime[1]}-${pad2(cnTime[2])}-${pad2(cnTime[3])}`;
  }

  // 3. 分离的 year / month / day 字段（Moments）
  const yM = head.match(/^year\s*:\s*['"]?(\d{4})/m);
  const mM = head.match(/^month\s*:\s*['"]?(\d{1,2})/m);
  const dM = head.match(/^day\s*:\s*['"]?(\d{1,2})/m);
  if (yM && mM && dM) {
    return `${yM[1]}-${pad2(mM[1])}-${pad2(dM[1])}`;
  }

  // 4. 文件名中的 YYYY-MM-DD（例如 2026-08-16.md）
  const fnMatch = fileName.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (fnMatch) {
    return `${fnMatch[1]}-${pad2(fnMatch[2])}-${pad2(fnMatch[3])}`;
  }

  return null;
}

const NODE_ADVISORY_KV_KEY = 'admin:security:node_advisory:v1';
const SEC_ACK_FAIL_KV_KEY = 'admin:security:ack_fail_ts:v1';
const NODE_ADVISORY_TTL_MS = 6 * 60 * 60 * 1000;

interface NodeReleaseSummary {
  version: string;
  date: string;
  lts: string | false;
  security: boolean;
}

interface NodeAdvisorySnapshot {
  fetchedAt: number;
  source: 'nodejs.org' | 'fallback';
  latestByMajor: Record<string, NodeReleaseSummary>;
  latestSecurityByMajor: Record<string, NodeReleaseSummary>;
  latestGlobalSecurity: NodeReleaseSummary | null;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

// 从 nodejs.org/dist/index.json 拉取官方安全修复公告（KV/本地缓存 6 小时，3.5s 超时不阻塞）
async function getNodeSecurityAdvisory(cacheKv: any): Promise<NodeAdvisorySnapshot> {
  try {
    const cached = (await cacheKv.get(NODE_ADVISORY_KV_KEY, 'json')) as NodeAdvisorySnapshot | null;
    if (cached && cached.fetchedAt && Date.now() - cached.fetchedAt < NODE_ADVISORY_TTL_MS) {
      return cached;
    }
  } catch {}

  const fallback: NodeAdvisorySnapshot = {
    fetchedAt: Date.now(),
    source: 'fallback',
    latestByMajor: {
      '26': { version: 'v26.0.0', date: '2026-04-22', lts: false, security: false },
    },
    latestSecurityByMajor: {
      '20': { version: 'v20.19.0', date: '2025-03-13', lts: 'Iron', security: true },
      '22': { version: 'v22.14.0', date: '2025-02-11', lts: 'Jod', security: true },
      '24': { version: 'v24.0.0', date: '2025-05-06', lts: 'Krypton', security: true },
      '26': { version: 'v26.0.0', date: '2026-04-22', lts: false, security: true },
    },
    latestGlobalSecurity: { version: 'v24.0.0', date: '2025-05-06', lts: 'Krypton', security: true },
  };

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch('https://nodejs.org/dist/index.json', {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Quasar-Security-Audit/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const list = (await res.json()) as Array<{ version?: string; date?: string; lts?: string | false; security?: boolean }>;
    if (!Array.isArray(list) || !list.length) return fallback;

    const latestByMajor: Record<string, NodeReleaseSummary> = {};
    const latestSecurityByMajor: Record<string, NodeReleaseSummary> = {};
    let latestGlobalSecurity: NodeReleaseSummary | null = null;

    // index.json 默认按最新到最旧排列，只扫前 240 条即可覆盖全部在役主版本
    for (const item of list.slice(0, 240)) {
      const ver = String(item?.version || '');
      const m = ver.match(/^v(\d+)\./);
      if (!m) continue;
      const major = m[1];
      const summary: NodeReleaseSummary = {
        version: ver,
        date: String(item?.date || ''),
        lts: item?.lts ? String(item.lts) : false,
        security: Boolean(item?.security),
      };
      if (!latestByMajor[major]) latestByMajor[major] = summary;
      if (summary.security) {
        if (!latestSecurityByMajor[major]) latestSecurityByMajor[major] = summary;
        if (!latestGlobalSecurity) latestGlobalSecurity = summary;
      }
    }

    const snap: NodeAdvisorySnapshot = {
      fetchedAt: Date.now(),
      source: 'nodejs.org',
      latestByMajor,
      latestSecurityByMajor,
      latestGlobalSecurity,
    };
    try {
      await cacheKv.put(NODE_ADVISORY_KV_KEY, JSON.stringify(snap), { expirationTtl: 6 * 3600 });
    } catch {}
    return snap;
  } catch {
    return fallback;
  }
}

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  const startedAt = Date.now();
  const runtime = auth.runtime;

  const results = await Promise.all(
    CONTENT_COLLECTIONS.map(async (col) => {
      try {
        const files = await listCollectionFiles(runtime, col);
        const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
        return { col, files, totalBytes, ok: true as const };
      } catch (err: any) {
        return { col, files: [] as ContentFileMeta[], totalBytes: 0, ok: false as const, error: err?.message };
      }
    })
  );

  const collections: Record<string, { count: number; totalBytes: number; ok: boolean }> = {};
  const recentFiles: Array<{ collection: string; name: string; path: string; size: number }> = [];
  const filesByCol: Record<string, ContentFileMeta[]> = {};
  let totalEntries = 0;
  let totalBytes = 0;

  for (const item of results) {
    collections[item.col] = {
      count: item.files.length,
      totalBytes: item.totalBytes,
      ok: item.ok,
    };
    filesByCol[item.col] = item.files;
    totalEntries += item.files.length;
    totalBytes += item.totalBytes;
    for (const f of item.files.slice(0, 3)) {
      recentFiles.push({
        collection: item.col,
        name: f.name,
        path: f.path,
        size: f.size,
      });
    }
  }

  // 聚合全站写作打卡日期：同时统计 posts + moments + notes（支持 frontmatter 日期、文件名日期、本地 mtime 与 GitHub 提交记录）
  const activityDates = new Set<string>();
  const activityWeeks = new Set<string>();
  const activityMonths = new Set<string>();

  const recordDate = (ymd: string | null) => {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
    activityDates.add(ymd);
    activityWeeks.add(isoWeekKey(ymd));
    activityMonths.add(monthKey(ymd));
  };

  // 先直接提取 moments 文件名日期（零 I/O）
  for (const f of filesByCol.moments || []) {
    const fnDate = extractContentDate('', f.name);
    if (fnDate) recordDate(fnDate);
  }

  if (runtime.storageMode === 'github') {
    // 线上 GitHub 模式：1 次提交记录 API 覆盖 posts / moments / notes 全部最近更新
    try {
      const { githubToken, githubRepo, githubBranch } = runtime.config;
      const commitRes = await fetch(
        `https://api.github.com/repos/${githubRepo}/commits?sha=${encodeURIComponent(githubBranch)}&path=src/content&per_page=100`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${githubToken}`,
            'User-Agent': 'Quasar-Admin/1.0',
            'X-GitHub-Api-Version': '2022-11-28',
          },
        }
      );
      if (commitRes.ok) {
        const commits = (await commitRes.json()) as any[];
        for (const c of Array.isArray(commits) ? commits : []) {
          const iso = c?.commit?.author?.date || c?.commit?.committer?.date;
          if (iso) {
            const dt = new Date(iso);
            if (!Number.isNaN(dt.getTime())) recordDate(formatYmd(toUtc8(dt)));
          }
        }
      }
    } catch {}

    // 同时抽样读取 posts 与 moments 的 frontmatter 日期（防止历史导入文章的 pubDate 与 commit 日期不同）
    const ghTargets: Array<{ col: 'posts' | 'moments'; name: string }> = [
      ...(filesByCol.posts || []).slice(0, 20).map((f) => ({ col: 'posts' as const, name: f.name })),
      ...(filesByCol.moments || []).slice(0, 15).map((f) => ({ col: 'moments' as const, name: f.name })),
    ];
    await Promise.all(
      ghTargets.map(async ({ col, name }) => {
        try {
          const data = await readContentFile(runtime, col, name);
          recordDate(extractContentDate(data.content, name));
        } catch {}
      })
    );
  } else {
    // 本地磁盘模式：完整扫描 posts、moments、notes 全部文件（读取 frontmatter 日期 + 文件实际修改时间 mtime）
    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const scanCols: Array<'posts' | 'moments' | 'notes'> = ['posts', 'moments', 'notes'];

      await Promise.all(
        scanCols.flatMap((col) =>
          (filesByCol[col] || []).map(async (f) => {
            try {
              const full = path.resolve(process.cwd(), 'src/content', col, f.name);
              const [stat, raw] = await Promise.all([
                fs.stat(full),
                col === 'notes' ? Promise.resolve('') : fs.readFile(full, 'utf8'),
              ]);
              const fmDate = raw ? extractContentDate(raw, f.name) : extractContentDate('', f.name);
              if (fmDate) recordDate(fmDate);
              // notes 没有 frontmatter 日期；posts/moments 若近期编辑更新过也以 mtime 补充记录
              if (stat?.mtime && !Number.isNaN(stat.mtime.getTime())) {
                const mtimeDate = formatYmd(toUtc8(stat.mtime));
                if (col === 'notes' || !fmDate) {
                  recordDate(mtimeDate);
                }
              }
            } catch {}
          })
        )
      );
    } catch {}
  }

  const now = new Date();
  const nowUtc8 = toUtc8(now);
  const todayStr = formatYmd(nowUtc8);

  // 1) 日卡（近 7 天）
  const wroteToday = activityDates.has(todayStr);
  let dailyStreak = 0;
  let dOff = wroteToday ? 0 : -1;
  while (dOff > -365) {
    if (activityDates.has(shiftDateInfo(now, dOff).date)) {
      dailyStreak++;
      dOff--;
    } else break;
  }
  const dailyItems = [];
  let dailyCount = 0;
  for (let d = -6; d <= 0; d++) {
    const info = shiftDateInfo(now, d);
    const done = activityDates.has(info.date);
    if (done) dailyCount++;
    dailyItems.push({ key: info.date, label: d === 0 ? '今' : info.weekday, done, isCurrent: d === 0 });
  }

  // 2) 周卡（近 6 周）
  const curWeek = isoWeekKey(todayStr);
  const wroteThisWeek = activityWeeks.has(curWeek);
  let weeklyStreak = 0;
  let wOff = wroteThisWeek ? 0 : -1;
  while (wOff > -52) {
    const wk = isoWeekKey(shiftDateInfo(now, wOff * 7).date);
    if (activityWeeks.has(wk)) {
      weeklyStreak++;
      wOff--;
    } else break;
  }
  const weeklyItems = [];
  let weeklyCount = 0;
  for (let w = -5; w <= 0; w++) {
    const wk = isoWeekKey(shiftDateInfo(now, w * 7).date);
    const done = activityWeeks.has(wk);
    if (done) weeklyCount++;
    weeklyItems.push({
      key: wk,
      label: w === 0 ? '本周' : wk.split('-')[1],
      done,
      isCurrent: w === 0,
    });
  }

  // 3) 月卡（近 6 个月）
  const curY = nowUtc8.getUTCFullYear();
  const curM = nowUtc8.getUTCMonth();
  const ymAt = (deltaMonths: number) => {
    const dt = new Date(Date.UTC(curY, curM + deltaMonths, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    return { key: `${y}-${String(m).padStart(2, '0')}`, m };
  };
  const curMonth = ymAt(0).key;
  const wroteThisMonth = activityMonths.has(curMonth);
  let monthlyStreak = 0;
  let mOff = wroteThisMonth ? 0 : -1;
  while (mOff > -36) {
    if (activityMonths.has(ymAt(mOff).key)) {
      monthlyStreak++;
      mOff--;
    } else break;
  }
  const monthlyItems = [];
  let monthlyCount = 0;
  for (let m = -5; m <= 0; m++) {
    const info = ymAt(m);
    const done = activityMonths.has(info.key);
    if (done) monthlyCount++;
    monthlyItems.push({
      key: info.key,
      label: m === 0 ? '本月' : `${info.m}月`,
      done,
      isCurrent: m === 0,
    });
  }

  // KV / 本地持久缓存键状态检测（Cloudflare KV 优先，非 CF 环境自动回落本地 .quasar-cache）
  const albumShareId = ALBUMS_CONFIG.googleSharedId || '';
  const albumKvKey = albumShareId ? `${ALBUM_KV_PREFIX}${albumShareId}` : null;
  const cacheKv = runtime.kv || getLocalFallbackKv();
  const cacheBackend = runtime.kv ? 'cloudflare-kv' : 'local-cache';

  let kvKeys: {
    backend: 'cloudflare-kv' | 'local-cache';
    earthCached: boolean;
    earthCount: number;
    earthUpdatedAt: number | null;
    albumsCached: boolean;
    albumsCount: number;
    albumsUpdatedAt: number | null;
    albumsConfigured: boolean;
    checked: boolean;
  } = {
    backend: cacheBackend,
    earthCached: false,
    earthCount: 0,
    earthUpdatedAt: null,
    albumsCached: false,
    albumsCount: 0,
    albumsUpdatedAt: null,
    albumsConfigured: Boolean(albumShareId),
    checked: false,
  };

  try {
    const [earthVal, albumsVal] = await Promise.all([
      cacheKv.get(EARTH_KV_KEY, 'json'),
      albumKvKey ? cacheKv.get(albumKvKey, 'json') : Promise.resolve(null),
    ]);
    kvKeys = {
      backend: cacheBackend,
      earthCached: Boolean(earthVal && Array.isArray(earthVal.events) && earthVal.events.length > 0),
      earthCount: Array.isArray(earthVal?.events) ? earthVal.events.length : 0,
      earthUpdatedAt: Number(earthVal?.updatedAt || 0) || null,
      albumsCached: Boolean(
        albumsVal &&
          ((Array.isArray(albumsVal.p) && albumsVal.p.length > 0) ||
            (Array.isArray(albumsVal.photos) && albumsVal.photos.length > 0))
      ),
      albumsCount: Array.isArray(albumsVal?.p)
        ? albumsVal.p.length
        : Array.isArray(albumsVal?.photos)
          ? albumsVal.photos.length
          : 0,
      albumsUpdatedAt: Number(albumsVal?.u || albumsVal?.updatedAt || 0) || null,
      albumsConfigured: Boolean(albumShareId),
      checked: true,
    };
  } catch {
    kvKeys.checked = false;
  }

  // 实时可量化安全态势评分（100 分制：登录态 / 认证加固 / 失败登录统计 / 运行时与 Node 版本 / 核心程序与插件版本 / 传输与 CSP / 审计追踪）
  let activePasskeys = 0;
  let activeSecurityKeys = 0;
  try {
    const creds = await cacheKv.get('admin:webauthn:credentials:v1', 'json');
    if (Array.isArray(creds)) {
      activePasskeys = creds.filter((c: any) => c?.kind === 'passkey').length;
      activeSecurityKeys = creds.filter((c: any) => c?.kind === 'security-key').length;
    }
  } catch {}

  const auditLog = await listAuditEvents(runtime);
  const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
  const cutoff7d = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const isFailureEvent = (e: { action: string; status: string }) =>
    e.status === 'blocked' ||
    e.status === 'warn' ||
    /FAIL|REPLAY|CLONE|RATE_LIMITED|failed|replay|clone/i.test(e.action);
  const isLoginSuccessEvent = (e: { action: string; status: string }) =>
    e.status === 'ok' && /^LOGIN_|^login\./i.test(e.action);

  const recent24h = auditLog.filter((e) => e.ts >= cutoff24h);
  const recent7d = auditLog.filter((e) => e.ts >= cutoff7d);
  const recentSuccess24h = recent24h.filter(isLoginSuccessEvent).length;
  const failed24h = recent24h.filter(isFailureEvent).length;
  const failed7d = recent7d.filter(isFailureEvent).length;
  const lastLoginEvent = auditLog.find(isLoginSuccessEvent) || null;
  const lastFailEvent = auditLog.find(isFailureEvent) || null;

  let ackFailTs = 0;
  try {
    const rawAck = await cacheKv.get(SEC_ACK_FAIL_KV_KEY);
    ackFailTs = Number(rawAck || 0) || 0;
  } catch {}

  const isHttps = new URL(request.url).protocol === 'https:';
  const nowSec = Math.floor(Date.now() / 1000);
  const sessionAgeSec = Math.max(0, nowSec - auth.session.iat);
  const sessionExpiresInSec = Math.max(0, auth.session.exp - nowSec);
  const stepUpFresh = sessionAgeSec <= 600;

  // 检测真实运行环境与 Node.js 官方安全公告威胁版本（同步 nodejs.org/dist/index.json）
  const rawNodeVersion =
    typeof process !== 'undefined' && process?.versions?.node ? String(process.versions.node) : '';
  const isWorkersRuntime = runtime.platform === 'cloudflare';
  const nodeMajor = rawNodeVersion ? parseInt(rawNodeVersion.split('.')[0] || '0', 10) : 0;
  const declaredNodeEngine = String((pkgJson as any)?.engines?.node || '>=26');
  const nodeAdvisorySnap = await getNodeSecurityAdvisory(cacheKv);
  const branchSecurity = nodeMajor ? nodeAdvisorySnap.latestSecurityByMajor[String(nodeMajor)] || null : null;
  const branchLatest = nodeMajor ? nodeAdvisorySnap.latestByMajor[String(nodeMajor)] || null : null;

  let nodeThreatLevel: 'safe' | 'warn' | 'critical' = 'safe';
  let nodeAdvisoryMsg = '';
  let nodeRecommendedVersion: string | null = null;

  if (isWorkersRuntime) {
    nodeThreatLevel = 'safe';
    nodeAdvisoryMsg = nodeAdvisorySnap.latestGlobalSecurity
      ? `边缘 V8 自动滚动安全补丁（Node 官方最近安全公告：${nodeAdvisorySnap.latestGlobalSecurity.version} · ${nodeAdvisorySnap.latestGlobalSecurity.date}）`
      : '边缘 V8 Isolate 由 Cloudflare 自动滚动安全补丁';
  } else if (rawNodeVersion) {
    if (nodeMajor < 20) {
      nodeThreatLevel = 'critical';
      nodeRecommendedVersion = nodeAdvisorySnap.latestByMajor['26']?.version || nodeAdvisorySnap.latestByMajor['24']?.version || 'v26.x';
      nodeAdvisoryMsg = `Node.js v${rawNodeVersion} 已停止官方安全维护（EOL），存在未修复的高危 CVE 风险，请紧急升级至 ${nodeRecommendedVersion}`;
    } else if (branchSecurity && compareSemver(rawNodeVersion, branchSecurity.version) < 0) {
      nodeThreatLevel = 'critical';
      nodeRecommendedVersion = branchLatest?.version || branchSecurity.version;
      nodeAdvisoryMsg = `检测到 Node.js 官方安全公告（${branchSecurity.date}）：当前 v${rawNodeVersion} 落后于安全修复版 ${branchSecurity.version}（涉及高危 CVE 修复），请紧急升级至 ${nodeRecommendedVersion}`;
    } else if (branchLatest && compareSemver(rawNodeVersion, branchLatest.version) < 0) {
      nodeThreatLevel = 'warn';
      nodeRecommendedVersion = branchLatest.version;
      nodeAdvisoryMsg = `当前 Node.js v${rawNodeVersion} 已覆盖该分支最新安全补丁，常规最新版为 ${branchLatest.version}`;
    } else {
      nodeThreatLevel = 'safe';
      nodeAdvisoryMsg = branchSecurity
        ? `当前 Node.js v${rawNodeVersion} 已包含官方最新安全修复（${branchSecurity.version} · ${branchSecurity.date}）`
        : `当前 Node.js v${rawNodeVersion} 处于官方受支持安全基线`;
    }
  } else {
    nodeThreatLevel = 'warn';
    nodeAdvisoryMsg = '未能读取运行时版本号';
  }

  const nodeRuntimeStatus: 'pass' | 'warn' = nodeThreatLevel === 'safe' ? 'pass' : 'warn';
  const nodeScore = nodeThreatLevel === 'critical' ? 0 : nodeThreatLevel === 'warn' ? 11 : 15;
  const nodeRuntimeLabel = isWorkersRuntime
    ? 'CF Workers (V8 自动更新)'
    : rawNodeVersion
      ? `Node.js v${rawNodeVersion}`
      : 'Unknown Runtime';
  const nodeRuntimeDetail = nodeAdvisoryMsg;

  // 解析 package.json 全部核心程序、运行依赖、开发工具链与可选依赖版本
  const deps: Record<string, string> = {
    ...((pkgJson as any)?.dependencies || {}),
  };
  const devDeps: Record<string, string> = {
    ...((pkgJson as any)?.devDependencies || {}),
  };
  const optDeps: Record<string, string> = {
    ...((pkgJson as any)?.optionalDependencies || {}),
  };
  const allDeps: Record<string, string> = { ...deps, ...devDeps, ...optDeps };
  const cleanVer = (v?: string) => String(v || 'N/A').replace(/^[^\d]*/, '') || 'N/A';
  const majorOf = (v?: string) => parseInt(cleanVer(v).split('.')[0] || '0', 10) || 0;

  const astroVer = cleanVer(allDeps['astro']);
  const cfAdapterVer = cleanVer(allDeps['@astrojs/cloudflare']);
  const rescriptVer = cleanVer(allDeps['rescript']);
  const totalPlugins = Object.keys(allDeps).length;

  const pkgCatalog: Array<{
    key: string;
    label?: string;
    role: string;
    minMajor?: number;
  }> = [
    { key: 'astro', label: 'Astro', role: 'Web 核心框架', minMajor: 5 },
    { key: '@astrojs/cloudflare', role: 'Cloudflare 边缘部署适配器', minMajor: 12 },
    { key: '@astrojs/node', role: 'Node.js 独立服务端适配器', minMajor: 8 },
    { key: 'rescript', label: 'ReScript', role: '强类型安全内核', minMajor: 11 },
    { key: 'typescript', label: 'TypeScript', role: '类型系统与静态编译器', minMajor: 5 },
    { key: 'wrangler', label: 'Wrangler', role: 'Cloudflare Workers CLI 工具链', minMajor: 4 },
    { key: 'tailwindcss', label: 'Tailwind CSS', role: '原子化 CSS 样式引擎', minMajor: 3 },
    { key: '@astrojs/tailwind', role: 'Astro Tailwind 集成插件' },
    { key: '@astrojs/markdown-remark', role: 'Markdown / Remark 解析引擎' },
    { key: '@astrojs/sitemap', role: 'SEO 站点地图生成器' },
    { key: '@astrojs/solid-js', role: 'Astro SolidJS 群岛集成' },
    { key: '@astrojs/svelte', role: 'Astro Svelte 群岛集成' },
    { key: 'solid-js', label: 'SolidJS', role: '细粒度响应式前端运行时' },
    { key: 'svelte', label: 'Svelte', role: '编译型组件前端框架' },
    { key: 'lit', label: 'Lit', role: 'Web Components 轻量组件库' },
    { key: 'three', label: 'Three.js', role: 'WebGL 3D 地球与粒子引擎' },
    { key: 'gsap', label: 'GSAP', role: '动效与滚动时间轴引擎' },
    { key: 'exifreader', label: 'ExifReader', role: '相册图片 EXIF 元数据解析' },
    { key: 'remark-math', role: 'Markdown 数学公式语法解析' },
    { key: 'rehype-katex', role: 'KaTeX 数学公式服务端渲染' },
    { key: 'prismjs', label: 'Prism.js', role: '代码块语法高亮引擎' },
    { key: 'lmdb', label: 'LMDB', role: '本地重量级嵌入式 KV 存储（可选）' },
  ];

  const coveredKeys = new Set<string>();
  const corePackages: Array<{
    name: string;
    role: string;
    version: string;
    status: 'pass' | 'warn' | 'critical';
  }> = [
    {
      name: 'Quasar',
      role: '核心应用程序',
      version: `v${String((pkgJson as any)?.version || '2.0.0')}`,
      status: 'pass',
    },
    {
      name: isWorkersRuntime ? 'Cloudflare Workers' : 'Node.js Runtime',
      role: '底层运行时引擎',
      version: isWorkersRuntime ? 'V8 Isolate (Auto)' : rawNodeVersion ? `v${rawNodeVersion}` : 'Unknown',
      status: nodeRuntimeStatus,
    },
  ];

  for (const spec of pkgCatalog) {
    if (!allDeps[spec.key]) continue;
    coveredKeys.add(spec.key);
    const ver = cleanVer(allDeps[spec.key]);
    const ok = spec.minMajor ? majorOf(allDeps[spec.key]) >= spec.minMajor : ver !== 'N/A';
    corePackages.push({
      name: spec.label || spec.key,
      role: spec.role,
      version: `v${ver}`,
      status: ok ? 'pass' : 'warn',
    });
  }

  // 动态兜底：自动纳入 package.json 中新增的任意依赖，确保 100% 全覆盖
  for (const [pkgName, rawVer] of Object.entries(allDeps)) {
    if (coveredKeys.has(pkgName)) continue;
    const role = deps[pkgName]
      ? '运行时依赖插件'
      : devDeps[pkgName]
        ? '开发与构建工具链'
        : '可选扩展依赖';
    corePackages.push({
      name: pkgName,
      role,
      version: `v${cleanVer(rawVer)}`,
      status: 'pass',
    });
  }

  // 逐项真实计分（总分 100）
  const sessionPts =
    (isHttps ? 5 : 2) +
    (runtime.hasDedicatedSessionSecret ? 5 : 2) +
    (sessionExpiresInSec > 0 ? 5 : 0);

  const keyTotal = activePasskeys + activeSecurityKeys;
  const authPts =
    (runtime.config.passwordHash ? 10 : 0) +
    (runtime.totpRequired ? 8 : 0) +
    (keyTotal > 0 ? 7 : 0);

  const failPts =
    (runtime.kv ? 5 : 2) +
    (failed24h === 0 ? 10 : failed24h <= 3 ? 6 : 2);

  const pkgPts =
    (majorOf(allDeps['astro']) >= 5 ? 4 : 1) +
    (majorOf(allDeps['@astrojs/cloudflare']) >= 12 ? 4 : 1) +
    (majorOf(allDeps['rescript']) >= 11 ? 4 : 1) +
    (majorOf(allDeps['wrangler']) >= 4 && majorOf(allDeps['tailwindcss']) >= 3 ? 3 : 1);

  const activeCsp = await loadActiveCspPolicy(runtime.kv, true);
  const cspReportStore = runtime.kv || getLocalFallbackKv();
  const rawCspReports = await cspReportStore.get(KV_CSP_REPORTS_KEY, 'json').catch(() => null);
  const cspReports: CspViolationRecord[] = Array.isArray(rawCspReports) ? rawCspReports.slice(0, 30) : [];
  const cspR2Origin = extractSafeR2Origin(runtime.cfEnv) || normalizeCspOrigin(runtime.config.r2PublicBase || '');
  const autoAllowed = listBuiltinAutoAllowedOrigins(cspR2Origin);
  const siteMdAuto = await collectSiteMarkdownAutoOrigins();
  const autoMap = new Map(autoAllowed.map((e) => [e.origin.toLowerCase(), e]));
  for (const mdEntry of siteMdAuto.entries) {
    const key = mdEntry.origin.toLowerCase();
    const existing = autoMap.get(key);
    if (existing) {
      existing.directives = Array.from(new Set([...existing.directives, ...mdEntry.directives]));
    } else {
      autoAllowed.push(mdEntry);
      autoMap.set(key, mdEntry);
    }
  }
  const activeCspHeader = buildPublicCspHeader(activeCsp, {
    r2Origin: cspR2Origin,
    isHttps,
    nonce: activeCsp.mode === 'strict' ? 'DYNAMIC_PER_REQUEST' : null,
    extraOrigins: siteMdAuto.byDir,
  });
  const cspStrictBonus = activeCsp.mode === 'strict' ? 0 : -2;
  const transportPts = Math.max(0, (isHttps ? 10 : 6) + cspStrictBonus);
  const auditPts = kvKeys.checked || auditLog.length > 0 ? 5 : 2;

  const securityChecks = [
    {
      id: 'session-state',
      title: '当前登录态与会话隔离',
      category: 'SESSION',
      points: sessionPts,
      maxPoints: 15,
      status: sessionPts >= 15 ? 'pass' : 'warn',
      detail: `${isHttps ? '__Host- Cookie 已激活' : '本地 HTTP Cookie（上线 HTTPS 自动升为 __Host-）'} · ${runtime.hasDedicatedSessionSecret ? '独立 256-bit 会话密钥' : '未单独设 ADMIN_SESSION_SECRET (-3)'} · 剩余 ${Math.floor(sessionExpiresInSec / 3600)}h ${Math.floor((sessionExpiresInSec % 3600) / 60)}m`,
    },
    {
      id: 'auth-hardening',
      title: '认证加固状态（哈希 · TOTP · Passkey）',
      category: 'AUTH',
      points: authPts,
      maxPoints: 25,
      status: authPts >= 18 ? 'pass' : 'warn',
      detail: `PBKDF2 哈希: ${runtime.config.passwordHash ? '已启用 (+10)' : '明文密码 (-10)'} · TOTP 2FA: ${runtime.totpRequired ? '已开启 (+8)' : '未开启 (-8)'} · 密钥: ${keyTotal > 0 ? `${activePasskeys} Passkey / ${activeSecurityKeys} 硬件 (+7)` : '未绑定 (-7)'}`,
    },
    {
      id: 'failed-logins',
      title: '失败登录统计与防爆破监测',
      category: 'BRUTE',
      points: failPts,
      maxPoints: 15,
      status: failed24h === 0 && runtime.kv ? 'pass' : 'warn',
      detail: `近 24h 失败/拦截 ${failed24h} 次（7 天 ${failed7d} 次） · ${runtime.kv ? `Cloudflare KV (${runtime.kvBinding}) 分布式限流已挂载` : '本地缓存限流（未绑定 KV -3）'}`,
    },
    {
      id: 'runtime-node',
      title: '运行时与 Node / Workers 引擎版本',
      category: 'RUNTIME',
      points: nodeScore,
      maxPoints: 15,
      status: nodeRuntimeStatus,
      detail: nodeRuntimeDetail,
    },
    {
      id: 'core-packages',
      title: '核心程序与依赖插件版本健康度',
      category: 'VERSIONS',
      points: pkgPts,
      maxPoints: 15,
      status: pkgPts >= 14 ? 'pass' : 'warn',
      detail: `Astro v${astroVer} · CF Adapter v${cfAdapterVer} · ReScript v${rescriptVer} · 共监测 ${totalPlugins} 个核心与扩展依赖`,
    },
    {
      id: 'transport-csp',
      title: '传输加密与全站 CSP 策略基线',
      category: 'NETWORK',
      points: transportPts,
      maxPoints: 10,
      status: isHttps && activeCsp.mode === 'strict' ? 'pass' : 'warn',
      detail: isHttps
        ? activeCsp.mode === 'strict'
          ? `HTTPS + HSTS + 前台严格 CSP（白名单 ${activeCsp.whitelist.length} 项）+ 后台动态 Nonce CSP 全开`
          : `HTTPS + HSTS 已开启，但前台处于宽松 CSP 模式（-2，放行任意 https: 资源；白名单 ${activeCsp.whitelist.length} 项）`
        : `本地 HTTP 开发态（-4）· 前台 CSP：${activeCsp.mode === 'strict' ? '严格模式' : '宽松模式 (-2)'}（白名单 ${activeCsp.whitelist.length} 项）`,
    },
    {
      id: 'audit-trail',
      title: '近期登录审计与敏感操作留痕',
      category: 'AUDIT',
      points: auditPts,
      maxPoints: 5,
      status: auditPts >= 5 ? 'pass' : 'warn',
      detail: lastLoginEvent
        ? `最近登录: ${lastLoginEvent.action} (${lastLoginEvent.ip || '-'}) · 环形缓冲区已留存 ${auditLog.length} 条记录`
        : `审计存储已就绪（当前留存 ${auditLog.length} 条事件）`,
    },
  ];

  const securityScore = securityChecks.reduce((sum, c) => sum + c.points, 0);
  const passCount = securityChecks.filter((c) => c.status === 'pass').length;
  const securityGrade = nodeThreatLevel === 'critical' ? 'CRITICAL' : securityScore >= 90 ? 'OPTIMAL' : securityScore >= 75 ? 'HARDENED' : 'ATTENTION';
  const deductions = securityChecks
    .filter((c) => c.points < c.maxPoints)
    .map((c) => `${c.title.split('（')[0]} (-${c.maxPoints - c.points})`);

  return jsonResponse({
    ok: true,
    collections,
    totals: {
      entries: totalEntries,
      totalBytes,
    },
    recentFiles: recentFiles.slice(0, 10),
    writingStreak: {
      today: todayStr,
      scope: 'posts + moments + notes',
      daily: { streak: dailyStreak, doneCurrent: wroteToday, countInWindow: dailyCount, totalWindow: 7, items: dailyItems },
      weekly: { streak: weeklyStreak, doneCurrent: wroteThisWeek, countInWindow: weeklyCount, totalWindow: 6, items: weeklyItems },
      monthly: { streak: monthlyStreak, doneCurrent: wroteThisMonth, countInWindow: monthlyCount, totalWindow: 6, items: monthlyItems },
    },
    runtime: {
      platform: runtime.platform,
      storageMode: runtime.storageMode,
      githubRepo: runtime.storageMode === 'github' ? runtime.config.githubRepo : null,
      githubBranch: runtime.storageMode === 'github' ? runtime.config.githubBranch : null,
      kvBound: Boolean(runtime.kv),
      kvBinding: runtime.kvBinding,
      r2Bound: Boolean(runtime.r2),
      mediaBackend: runtime.mediaBackend,
      r2PublicBase: runtime.config.r2PublicBase,
      totpRequired: runtime.totpRequired,
    },
    kvKeys,
    security: {
      score: securityScore,
      grade: securityGrade,
      passCount,
      totalChecks: securityChecks.length,
      deductions,
      checks: securityChecks,
      packages: corePackages,
      csp: {
        mode: activeCsp.mode,
        whitelist: activeCsp.whitelist,
        blockedAutoOrigins: activeCsp.blockedAutoOrigins || [],
        autoAllowed,
        header: activeCspHeader,
        r2Origin: cspR2Origin,
        source: activeCsp.source || 'default',
        updatedAt: activeCsp.updatedAt || null,
        reports: cspReports,
      },
      nodeAdvisory: {
        threatLevel: nodeThreatLevel,
        currentVersion: rawNodeVersion ? `v${rawNodeVersion}` : null,
        isWorkers: isWorkersRuntime,
        branchSecurityRelease: branchSecurity,
        branchLatestRelease: branchLatest,
        latestGlobalSecurity: nodeAdvisorySnap.latestGlobalSecurity,
        recommendedVersion: nodeRecommendedVersion,
        message: nodeAdvisoryMsg,
        source: nodeAdvisorySnap.source,
        checkedAt: nodeAdvisorySnap.fetchedAt,
        advisoryUrl: 'https://nodejs.org/en/blog/vulnerability',
      },
      metrics: {
        activePasskeys,
        activeSecurityKeys,
        googleAuthEnabled: runtime.googleAuthEnabled,
        googleEmailCount: runtime.config.googleEmails.length,
        passwordHashed: Boolean(runtime.config.passwordHash),
        totpRequired: runtime.totpRequired,
        recentSuccess24h,
        failed24h,
        failed7d,
        recentEventsTotal: auditLog.length,
        sessionAgeSec,
        sessionExpiresInSec,
        stepUpFresh,
        cookiePrefix: isHttps ? '__Host-' : 'STANDARD',
        cspMode: activeCsp.mode === 'strict' ? (isHttps ? 'STRICT' : 'STRICT (HTTP)') : 'RELAXED',
        runtimeEngine: nodeRuntimeLabel,
        nodeVersion: rawNodeVersion || null,
        declaredNodeEngine,
        astroVersion: astroVer,
        rescriptVersion: rescriptVer,
        totalPlugins,
        lastLogin: lastLoginEvent,
        lastFail: lastFailEvent,
        ackFailTs,
      },
      auditLog: auditLog.slice(0, 50),
    },
    runtimeProfile: {
      mode: runtime.runtimeMode,
      label: runtime.runtimeModeMeta.label,
      shortLabel: runtime.runtimeModeMeta.shortLabel,
      kvEngine: runtime.runtimeModeMeta.kvEngine,
      dbEngine: runtime.runtimeModeMeta.dbEngine,
      kvBinding: runtime.kvBinding,
      d1Binding: runtime.d1Binding,
      cacheEnabled: runtime.cacheEnabled,
      kvStats: runtime.kvStats,
      d1Stats: runtime.d1Stats,
    },
    latencyMs: Date.now() - startedAt,
    serverTime: now.toISOString(),
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  let body: {
    action?: string;
    ackTs?: number;
    cursor?: string | null;
    page?: number;
    mode?: string;
    whitelist?: Array<{ origin?: string; directives?: string[]; note?: string } | string>;
  } = {};
  try {
    body = await request.json();
  } catch {}

  const action = body.action || 'refresh-all';
  const envProxy = auth.runtime.kv ? { [auth.runtime.kvBinding]: auth.runtime.kv } : null;
  const backend = auth.runtime.kv ? 'cloudflare-kv' : auth.runtime.runtimeMode;

  try {
    const result: Record<string, string | boolean | number> = { backend };
    if (action === 'ack-security-warn') {
      const cacheKv = auth.runtime.kv || getLocalFallbackKv();
      const nowMs = Date.now();
      const reqTs = Number(body.ackTs || 0);
      const safeAckTs = reqTs > 0 && reqTs <= nowMs + 5000 ? Math.max(nowMs, reqTs) : nowMs;
      await cacheKv.put(SEC_ACK_FAIL_KV_KEY, String(safeAckTs));
      result.ackFailTs = safeAckTs;
      return jsonResponse({ ok: true, result });
    }
    if (action === 'update-csp') {
      const nextMode: CspMode = body.mode === 'relaxed' ? 'relaxed' : 'strict';
      const rawList = Array.isArray(body.whitelist) ? body.whitelist : [];
      const cleanList: CspWhitelistEntry[] = [];
      const invalidOrigins: string[] = [];
      const seen = new Set<string>();

      for (const item of rawList) {
        const rawOrigin = typeof item === 'string' ? item : String(item?.origin || '');
        if (!rawOrigin.trim()) continue;
        const norm = normalizeCspOrigin(rawOrigin);
        if (!norm) {
          invalidOrigins.push(rawOrigin.trim().slice(0, 80));
          continue;
        }
        if (seen.has(norm)) continue;
        seen.add(norm);
        const directives = typeof item === 'string' ? normalizeCspDirectives(null) : normalizeCspDirectives(item?.directives);
        const note = typeof item === 'object' && item?.note ? String(item.note).trim().slice(0, 60) : '';
        cleanList.push(note ? { origin: norm, directives, note } : { origin: norm, directives });
      }

      if (invalidOrigins.length > 0) {
        return jsonResponse(
          { error: `存在不合法的白名单域名（仅允许 https:// 域名或 *.domain）：${invalidOrigins.join(', ')}` },
          400
        );
      }

      const rawBlocked = Array.isArray(body?.blockedAutoOrigins) ? body.blockedAutoOrigins : [];
      const cleanBlocked: string[] = [];
      for (const item of rawBlocked) {
        if (typeof item !== 'string') continue;
        const norm = normalizeCspOrigin(item);
        if (norm && !cleanBlocked.includes(norm)) cleanBlocked.push(norm);
      }
      const saved = await saveActiveCspPolicy(auth.runtime.kv, {
        mode: nextMode,
        whitelist: cleanList,
        blockedAutoOrigins: cleanBlocked,
      });
      const r2Origin = extractSafeR2Origin(auth.runtime.cfEnv) || normalizeCspOrigin(auth.runtime.config.r2PublicBase || '');
      const isHttpsReq = new URL(request.url).protocol === 'https:';
      const siteMdPost = await collectSiteMarkdownAutoOrigins(true);
      const header = buildPublicCspHeader(saved, {
        r2Origin,
        isHttps: isHttpsReq,
        nonce: saved.mode === 'strict' ? 'DYNAMIC_PER_REQUEST' : null,
        extraOrigins: siteMdPost.byDir,
      });

      // 本地 Node 运行态同步落盘至 src/lib/csp-defaults.json 与 public/_headers
      let syncedFiles = false;
      if (auth.runtime.platform === 'node') {
        try {
          const fs = await import('node:fs/promises');
          const path = await import('node:path');
          const defaultsPath = path.join(process.cwd(), 'src', 'lib', 'csp-defaults.json');
          await fs.writeFile(
            defaultsPath,
            JSON.stringify({ mode: saved.mode, whitelist: saved.whitelist, blockedAutoOrigins: saved.blockedAutoOrigins || [] }, null, 2) + '\n',
            'utf-8'
          );
          const headersPath = path.join(process.cwd(), 'public', '_headers');
          const rawHeaders = await fs.readFile(headersPath, 'utf-8');
          const staticCsp = buildPublicCspHeader(saved, { r2Origin, isHttps: true, extraOrigins: siteMdPost.byDir });
          const replaced = rawHeaders.replace(
            /(\/\*\r?\n[\s\S]*?^[ \t]*Content-Security-Policy:[ \t]*)([^\r\n]+)/m,
            `$1${staticCsp}`
          );
          if (replaced !== rawHeaders) {
            await fs.writeFile(headersPath, replaced, 'utf-8');
          }
          syncedFiles = true;
        } catch {}
      }

      await recordAuditEvent(auth.runtime, request, {
        action: 'csp.update',
        status: 'ok',
        detail: `mode=${saved.mode}, whitelist=${saved.whitelist.length}${syncedFiles ? ', synced_files' : ''}`,
      });

      return jsonResponse({
        ok: true,
        csp: {
          mode: saved.mode,
          whitelist: saved.whitelist,
          blockedAutoOrigins: saved.blockedAutoOrigins || [],
          header,
          r2Origin,
          source: saved.source || 'kv',
          updatedAt: saved.updatedAt || Date.now(),
          syncedFiles,
        },
      });
    }
    if (action === 'refresh-earth' || action === 'refresh-all') {
      const ok = await refreshEarthTelemetryKv(envProxy);
      result.earth = ok ? 'ok' : 'fallback';
    }
    const purgeAlbumEdgeCache = async () => {
      try {
        const edgeCache = (globalThis as any).caches?.default;
        if (!edgeCache || typeof edgeCache.delete !== 'function') return;
        const origin = new URL(request.url).origin;
        await Promise.allSettled([
          edgeCache.delete(new Request(`${origin}/api/albums`, { method: 'GET' })),
          edgeCache.delete(new Request(`${origin}/api/albums?loadedCount=0`, { method: 'GET' })),
        ]);
      } catch {}
    };

    if (action === 'refresh-albums-step') {
      if (!ALBUMS_CONFIG.googleSharedId) {
        return jsonResponse({
          ok: true,
          result: { backend, albums: 'unconfigured', done: true, page: 0, totalCount: 0, batchCount: 0, nextCursor: null },
        });
      }
      const step = await refreshAlbumsIncrementalStep(envProxy, {
        shareId: ALBUMS_CONFIG.googleSharedId,
        cursor: typeof body.cursor === 'string' && body.cursor ? body.cursor : null,
        page: Number(body.page) || 1,
      });
      if (step.done || step.page === 1) {
        await purgeAlbumEdgeCache();
      }
      return jsonResponse({ ok: true, result: { backend, ...step } });
    }
    if (action === 'refresh-albums' || action === 'refresh-all') {
      if (!ALBUMS_CONFIG.googleSharedId) {
        result.albums = 'unconfigured';
      } else {
        const ok = await refreshAlbumsKv(envProxy);
        await purgeAlbumEdgeCache();
        result.albums = ok ? 'ok' : 'empty';
      }
    }
    if (action === 'clear-csp-reports') {
      const cacheKv = auth.runtime.kv || getLocalFallbackKv();
      if (typeof cacheKv.delete === 'function') {
        await cacheKv.delete(KV_CSP_REPORTS_KEY);
      } else {
        await cacheKv.put(KV_CSP_REPORTS_KEY, '[]');
      }
      return jsonResponse({ ok: true, clearedReports: true });
    }
    if (action === 'clear-cache') {
      const cacheKv = auth.runtime.kv || getLocalFallbackKv();
      if (typeof cacheKv.delete === 'function') {
        await cacheKv.delete(EARTH_KV_KEY);
        if (ALBUMS_CONFIG.googleSharedId) {
          await cacheKv.delete(`${ALBUM_KV_PREFIX}${ALBUMS_CONFIG.googleSharedId}`);
        }
      }
      await purgeAlbumEdgeCache();
      result.cleared = true;
    }
    return jsonResponse({ ok: true, result });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '系统任务执行失败' }, 500);
  }
};
