#!/usr/bin/env node
// scripts/setup-gui.mjs — Quasar 电影级暗色网页版 GUI 安装配置中心（零外部依赖，仅监听 127.0.0.1）
// 视觉语言复刻 Admin 后台（深空黑曜石 + 电青光晕 + 细微星图点阵 + 玻璃质感卡片）
// 用法：npm run setup:gui  或  node scripts/setup.mjs --gui

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { stdout } from 'node:process';
import { readCspPolicyFile, writeCspPolicyAndHeaders } from './csp-policy.mjs';

const ROOT = process.cwd();
const ENV_PATH = path.join(ROOT, '.env');
const WRANGLER_PATH = path.join(ROOT, 'wrangler.toml');

const CONFIG_TS_PATH = path.join(ROOT, 'src', 'config.ts');
const ASTRO_CFG_PATH = path.join(ROOT, 'astro.config.mjs');

function findExportBlockRange(src, exportName) {
  const re = new RegExp(`export\\s+const\\s+${exportName}\\s*=\\s*\\{`);
  const m = re.exec(src);
  if (!m) return null;
  let depth = 0;
  let start = m.index + m[0].length - 1;
  let inStr = null;
  let escaped = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}

function extractTsProp(block, key) {
  const re = new RegExp(`(^|\\n)(\\s*)${key}\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|true|false|-?\\d+(?:\\.\\d+)?)`);
  const m = block.match(re);
  if (!m) return '';
  const raw = m[3];
  if (raw === 'true' || raw === 'false' || /^-?\d/.test(raw)) return raw;
  try {
    if (raw.startsWith('"')) return JSON.parse(raw);
    return raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  } catch {
    return raw.slice(1, -1);
  }
}

function replaceTsPropInBlock(block, key, value, type = 'string') {
  const re = new RegExp(`((?:^|\\n)\\s*${key}\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|true|false|-?\\d+(?:\\.\\d+)?)`);
  let formatted;
  if (type === 'boolean') formatted = value ? 'true' : 'false';
  else if (type === 'number') formatted = String(Number(value));
  else formatted = JSON.stringify(String(value));
  if (!re.test(block)) return block;
  return block.replace(re, `$1${formatted}`);
}

async function readSiteConfigState() {
  const exists = await fileExists(CONFIG_TS_PATH);
  const cfg = {
    title: 'Quasar Blog',
    logo: 'Quasar',
    subtitle: '⛰️ 不要紧，山野都有雾灯',
    siteUrl: 'https://example.com',
    themeColor: '#015EFB',
    copyRight: 'Quasar Blog',
    authorName: 'Quasar',
    bioHeader: 'Hello, Welcome to Quasar',
    bioTitle: '在琐碎与热爱中记录每一个闪光的瞬间',
    bioDesc: '',
    earthCity: 'Greenwich',
    earthLat: '51.4769',
    earthLng: '0.0005',
    googleSharedId: '',
    introEnabled: true,
    introWord: 'Quasar',
    exchangeEmail: '',
  };

  if (await fileExists(ASTRO_CFG_PATH)) {
    const astroSrc = await fs.readFile(ASTRO_CFG_PATH, 'utf8');
    const sm = astroSrc.match(/\bsite\s*:\s*['"]([^'"]+)['"]/);
    if (sm) cfg.siteUrl = sm[1];
  }

  if (!exists) return { configExists: false, siteConfig: cfg };
  const src = await fs.readFile(CONFIG_TS_PATH, 'utf8');

  const siteBlk = (() => { const r = findExportBlockRange(src, 'SITE_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const aboutBlk = (() => { const r = findExportBlockRange(src, 'ABOUT_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const earthBlk = (() => { const r = findExportBlockRange(src, 'EARTH_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const albumsBlk = (() => { const r = findExportBlockRange(src, 'ALBUMS_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const introBlk = (() => { const r = findExportBlockRange(src, 'INTRO_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const friendsBlk = (() => { const r = findExportBlockRange(src, 'FRIENDS_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();

  if (siteBlk) {
    cfg.title = extractTsProp(siteBlk, 'title') || cfg.title;
    cfg.logo = extractTsProp(siteBlk, 'logo') || cfg.logo;
    cfg.subtitle = extractTsProp(siteBlk, 'subtitle') || cfg.subtitle;
    cfg.themeColor = extractTsProp(siteBlk, 'themeColor') || cfg.themeColor;
    cfg.copyRight = extractTsProp(siteBlk, 'copyRight') || cfg.copyRight;
    cfg.bioHeader = extractTsProp(siteBlk, 'bioHeader') || cfg.bioHeader;
    cfg.bioTitle = extractTsProp(siteBlk, 'bioTitle') || cfg.bioTitle;
    cfg.bioDesc = extractTsProp(siteBlk, 'bioDesc') || cfg.bioDesc;
  }
  if (aboutBlk) {
    cfg.authorName = extractTsProp(aboutBlk, 'name') || cfg.authorName;
  }
  if (earthBlk) {
    cfg.earthCity = extractTsProp(earthBlk, 'name') || cfg.earthCity;
    cfg.earthLat = extractTsProp(earthBlk, 'latitude') || cfg.earthLat;
    cfg.earthLng = extractTsProp(earthBlk, 'longitude') || cfg.earthLng;
  }
  if (albumsBlk) {
    cfg.googleSharedId = extractTsProp(albumsBlk, 'googleSharedId') || '';
  }
  if (introBlk) {
    const en = extractTsProp(introBlk, 'enabled');
    if (en === 'true' || en === 'false') cfg.introEnabled = en === 'true';
    cfg.introWord = extractTsProp(introBlk, 'word') || cfg.introWord;
  }
  if (friendsBlk) {
    cfg.exchangeEmail = extractTsProp(friendsBlk, 'link') || '';
  }
  return { configExists: true, siteConfig: cfg };
}

async function writeMergedSiteConfig(updates) {
  if (!updates || typeof updates !== 'object') return { updated: false, reason: 'empty' };
  const exists = await fileExists(CONFIG_TS_PATH);
  let astroUpdated = false;

  if (updates.siteUrl && /^https?:\/\/.+/.test(String(updates.siteUrl).trim()) && (await fileExists(ASTRO_CFG_PATH))) {
    const cleanUrl = String(updates.siteUrl).trim().replace(/\/+$/, '');
    const astroSrc = await fs.readFile(ASTRO_CFG_PATH, 'utf8');
    const nextAstro = astroSrc.replace(/(\bsite\s*:\s*)(['"])[^'"]+\2/, `$1'${cleanUrl}'`);
    if (nextAstro !== astroSrc) {
      await fs.writeFile(ASTRO_CFG_PATH, nextAstro, 'utf8');
      astroUpdated = true;
    }
  }

  if (!exists) {
    return { updated: false, astroUpdated, reason: 'missing' };
  }

  let src = await fs.readFile(CONFIG_TS_PATH, 'utf8');
  const patchBlock = (exportName, mutator) => {
    const r = findExportBlockRange(src, exportName);
    if (!r) return;
    const orig = src.slice(r.start, r.end);
    const next = mutator(orig);
    if (next !== orig) src = src.slice(0, r.start) + next + src.slice(r.end);
  };

  patchBlock('SITE_CONFIG', (b) => {
    let out = b;
    if (updates.title) out = replaceTsPropInBlock(out, 'title', updates.title);
    if (updates.logo) out = replaceTsPropInBlock(out, 'logo', updates.logo);
    if (updates.subtitle !== undefined && updates.subtitle !== '') out = replaceTsPropInBlock(out, 'subtitle', updates.subtitle);
    if (updates.themeColor && /^#[0-9a-fA-F]{3,8}$/.test(updates.themeColor.trim())) out = replaceTsPropInBlock(out, 'themeColor', updates.themeColor.trim());
    if (updates.copyRight) out = replaceTsPropInBlock(out, 'copyRight', updates.copyRight);
    if (updates.bioHeader !== undefined && updates.bioHeader !== '') out = replaceTsPropInBlock(out, 'bioHeader', updates.bioHeader);
    if (updates.bioTitle !== undefined && updates.bioTitle !== '') out = replaceTsPropInBlock(out, 'bioTitle', updates.bioTitle);
    if (updates.bioDesc !== undefined && updates.bioDesc !== '') out = replaceTsPropInBlock(out, 'bioDesc', updates.bioDesc);
    return out;
  });

  patchBlock('ABOUT_CONFIG', (b) => (updates.authorName ? replaceTsPropInBlock(b, 'name', updates.authorName) : b));

  patchBlock('EARTH_CONFIG', (b) => {
    let out = b;
    if (updates.earthCity) out = replaceTsPropInBlock(out, 'name', updates.earthCity);
    if (updates.earthLat !== undefined && updates.earthLat !== '' && !Number.isNaN(Number(updates.earthLat))) {
      out = replaceTsPropInBlock(out, 'latitude', Number(updates.earthLat), 'number');
    }
    if (updates.earthLng !== undefined && updates.earthLng !== '' && !Number.isNaN(Number(updates.earthLng))) {
      out = replaceTsPropInBlock(out, 'longitude', Number(updates.earthLng), 'number');
    }
    return out;
  });

  if (updates.googleSharedId !== undefined) {
    patchBlock('ALBUMS_CONFIG', (b) => replaceTsPropInBlock(b, 'googleSharedId', updates.googleSharedId));
  }

  patchBlock('INTRO_CONFIG', (b) => {
    let out = b;
    if (typeof updates.introEnabled === 'boolean') out = replaceTsPropInBlock(out, 'enabled', updates.introEnabled, 'boolean');
    if (updates.introWord) out = replaceTsPropInBlock(out, 'word', updates.introWord);
    return out;
  });

  if (updates.exchangeEmail || updates.siteUrl) {
    patchBlock('FRIENDS_CONFIG', (b) => {
      let out = b;
      if (updates.exchangeEmail) out = replaceTsPropInBlock(out, 'link', updates.exchangeEmail);
      if (updates.siteUrl) {
        const host = String(updates.siteUrl).trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
        if (host) out = replaceTsPropInBlock(out, 'url', host);
      }
      return out;
    });
  }

  if (updates.siteUrl) {
    const cleanUrl = String(updates.siteUrl).trim().replace(/\/+$/, '') + '/';
    patchBlock('BUCKET_CONFIG', (b) => replaceTsPropInBlock(b, 'actionUrl', cleanUrl));
  }

  await fs.writeFile(CONFIG_TS_PATH, src, 'utf8');
  return { updated: true, astroUpdated };
}

const SESSION_TOKEN = crypto.randomBytes(24).toString('hex');
const DEFAULT_PORT = Number(process.env.QUASAR_SETUP_PORT || 4329);

const CF_RUNTIME_TEXT_KEYS = [
  'QUASAR_RUNTIME_MODE',
  'QUASAR_DEPLOY_TARGET',
  'QUASAR_ENABLE_DYNAMIC_EARTH',
  'QUASAR_ENABLE_ALBUMS',
  'QUASAR_ENABLE_EARTH_TELEMETRY',
  'QUASAR_ENABLE_ADMIN',
  'GITHUB_REPO',
  'GITHUB_BRANCH',
  'GOOGLE_OAUTH_CLIENT_ID',
  'CF_ACCESS_TEAM_DOMAIN',
  'CF_ACCESS_AUD',
];

const SECRET_KEYS = new Set([
  'ADMIN_PASSWORD_HASH',
  'ADMIN_SESSION_SECRET',
  'ADMIN_TOTP_SECRET',
  'GITHUB_TOKEN',
  'ADMIN_GOOGLE_EMAILS',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
]);

const ALL_MANAGED_KEYS = [
  'QUASAR_RUNTIME_MODE',
  'QUASAR_DEPLOY_TARGET',
  'QUASAR_ENABLE_DYNAMIC_EARTH',
  'QUASAR_ENABLE_ALBUMS',
  'QUASAR_ENABLE_EARTH_TELEMETRY',
  'QUASAR_ENABLE_ADMIN',
  'QUASAR_LMDB_PATH',
  'QUASAR_SQLITE_PATH',
  'QUASAR_MEM_CACHE_MAX_ITEMS',
  'PUBLIC_CDN_URL',
  'R2_ACCOUNT_ID',
  'R2_BUCKET',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'CF_IMAGE_TRANSFORM',
  'R2_PRUNE_DIST',
  'ADMIN_PASSWORD_HASH',
  'ADMIN_SESSION_SECRET',
  'ADMIN_TOTP_SECRET',
  'GITHUB_TOKEN',
  'GITHUB_REPO',
  'GITHUB_BRANCH',
  'GOOGLE_OAUTH_CLIENT_ID',
  'ADMIN_GOOGLE_EMAILS',
  'CF_ACCESS_TEAM_DOMAIN',
  'CF_ACCESS_AUD',
];

// ============================================================================
// 1. .env & wrangler.toml 无损读写（与 setup.mjs 保持 100% 一致）
// ============================================================================
async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function parseEnvFile(raw) {
  const map = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  return map;
}

async function readEnvState() {
  let exists = false;
  let envMtime = 0;
  let map = new Map();
  try {
    const [raw, stat] = await Promise.all([fs.readFile(ENV_PATH, 'utf8'), fs.stat(ENV_PATH)]);
    exists = true;
    envMtime = Math.floor(stat.mtimeMs);
    map = parseEnvFile(raw);
  } catch {}
  const values = {};
  const secretPresent = {};
  for (const k of ALL_MANAGED_KEYS) {
    const v = map.get(k) || '';
    if (SECRET_KEYS.has(k)) {
      secretPresent[k] = Boolean(v);
      values[k] = ''; // 机密不回传明文，留空代表保留原值
    } else {
      values[k] = v;
    }
  }
  return {
    envExists: exists,
    envMtime,
    wranglerExists: await fileExists(WRANGLER_PATH),
    values,
    secretPresent,
  };
}

async function writeMergedEnv(updates) {
  let exists = false;
  let raw = '';
  try {
    raw = await fs.readFile(ENV_PATH, 'utf8');
    exists = true;
  } catch {}

  const entries = Object.entries(updates).filter(([k, v]) => ALL_MANAGED_KEYS.includes(k) && v !== undefined && v !== null && String(v) !== '');

  if (!exists) {
    const lines = [
      '# ==================== Quasar 配置（由 Setup GUI 生成） ====================',
      ...entries.map(([k, v]) => `${k}=${v}`),
      '',
    ];
    await fs.writeFile(ENV_PATH, lines.join('\n'), 'utf8');
    return entries.length;
  }

  const remaining = new Map(entries);
  const outLines = raw.split(/\r?\n/).map((line) => {
    const m = line.match(/^\s*#?\s*([A-Z0-9_]+)\s*=/);
    if (m && remaining.has(m[1])) {
      const k = m[1];
      const v = remaining.get(k);
      remaining.delete(k);
      return `${k}=${v}`;
    }
    return line;
  });

  if (remaining.size > 0) {
    if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== '') outLines.push('');
    outLines.push('# --- 由 Setup GUI 自动补充 ---');
    for (const [k, v] of remaining.entries()) {
      outLines.push(`${k}=${v}`);
    }
  }

  await fs.writeFile(ENV_PATH, outLines.join('\n').replace(/\n*$/, '\n'), 'utf8');
  return entries.length;
}

function formatTomlString(val) {
  return '"' + String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function sanitizeWorkerName(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'quasar-blog';
}

function buildDefaultWranglerToml({
  workerName = 'quasar-blog',
  useKv = true,
  kvNamespaceId = '',
  useR2 = false,
  r2Bucket = '',
  useD1 = false,
  d1Name = 'quasar-blog-db',
  d1Id = '',
} = {}) {
  const safeName = sanitizeWorkerName(workerName);
  const kvId = String(kvNamespaceId || '').trim();
  const bucket = String(r2Bucket || '').trim();
  const dbName = String(d1Name || 'quasar-blog-db').trim();
  const dbId = String(d1Id || '').trim();

  const sections = [
    `name = ${formatTomlString(safeName)}`,
    'main = "src/worker.ts"',
    'compatibility_flags = ["nodejs_compat"]',
    'compatibility_date = "2026-12-01"',
    '',
    '[triggers]',
    'crons = ["*/15 * * * *"]',
    '',
    '[observability.logs]',
    'enabled = true',
    'head_sampling_rate = 1',
    'invocation_logs = true',
    'persist = true',
    '',
    '[observability.traces]',
    'enabled = true',
    'head_sampling_rate = 0.2',
    'persist = true',
  ];

  if (useKv) {
    sections.push('');
    if (kvId) {
      sections.push(`[[kv_namespaces]]\nbinding = "SESSION"\nid = ${formatTomlString(kvId)}`);
    } else {
      sections.push(`# 已勾选启用 KV（SESSION），请填入 Namespace ID 或在 Cloudflare Dashboard 绑定\n# [[kv_namespaces]]\n# binding = "SESSION"\n# id = "YOUR_KV_NAMESPACE_ID"`);
    }
  }

  if (useR2) {
    sections.push('');
    if (bucket) {
      sections.push(`[[r2_buckets]]\nbinding = "MEDIA_BUCKET"\nbucket_name = ${formatTomlString(bucket)}`);
    } else {
      sections.push(`# 已勾选启用 R2（MEDIA_BUCKET），请填入存储桶名或在 Cloudflare Dashboard 绑定\n# [[r2_buckets]]\n# binding = "MEDIA_BUCKET"\n# bucket_name = "YOUR_R2_BUCKET_NAME"`);
    }
  }

  if (useD1) {
    sections.push('');
    if (dbId) {
      sections.push(`[[d1_databases]]\nbinding = "DB"\ndatabase_name = ${formatTomlString(dbName)}\ndatabase_id = ${formatTomlString(dbId)}`);
    } else {
      sections.push(`# 已勾选启用 D1（DB），请填入 database_id 或在 Cloudflare Dashboard 绑定\n# [[d1_databases]]\n# binding = "DB"\n# database_name = ${formatTomlString(dbName)}\n# database_id = "YOUR_D1_DATABASE_ID"`);
    }
  }

  sections.push('');
  return sections.join('\n');
}

// 无损同步全部非敏感运行变量到 wrangler.toml 的 [vars] 区块（若文件不存在则自动创建；绝不写入密码/Token 等 Secret）
async function syncWranglerVars(varsObj, options = {}) {
  const SAFE_SET = new Set(CF_RUNTIME_TEXT_KEYS);
  const entries = Object.entries(varsObj).filter(([k, v]) => SAFE_SET.has(k) && v !== undefined && v !== null && String(v) !== '');
  const createIfMissing = options.createIfMissing !== false;
  const existed = await fileExists(WRANGLER_PATH);
  if (!existed && !createIfMissing) return { synced: false, created: false, reason: 'missing', keys: [] };
  if (entries.length === 0 && existed) return { synced: false, created: false, reason: 'empty', keys: [] };

  const raw = existed
    ? await fs.readFile(WRANGLER_PATH, 'utf8')
    : buildDefaultWranglerToml({
        workerName: options.workerName || 'quasar-blog',
        useKv: options.useKv !== undefined ? Boolean(options.useKv) : true,
        kvNamespaceId: options.kvNamespaceId || '',
        useR2: options.useR2 !== undefined ? Boolean(options.useR2) : Boolean(options.r2Bucket || varsObj.R2_BUCKET),
        r2Bucket: options.r2Bucket || varsObj.R2_BUCKET || '',
        useD1: Boolean(options.useD1),
        d1Name: options.d1Name || 'quasar-blog-db',
        d1Id: options.d1Id || '',
      });

  const lines = raw.split(/\r?\n/);
  const remaining = new Map(entries);

  let inVars = false;
  let varsStart = -1;
  let varsEnd = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^\[/.test(trimmed)) {
      if (inVars) {
        varsEnd = i;
        inVars = false;
      }
      if (/^\[vars\](\s*#.*)?$/.test(trimmed)) {
        inVars = true;
        varsStart = i;
      }
      continue;
    }
    if (inVars) {
      const m = lines[i].match(/^\s*#?\s*([A-Z0-9_]+)\s*=/);
      if (m && remaining.has(m[1])) {
        const k = m[1];
        lines[i] = `${k} = ${formatTomlString(remaining.get(k))}`;
        remaining.delete(k);
      }
    }
  }
  if (inVars) varsEnd = lines.length;

  if (varsStart === -1 && remaining.size > 0) {
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push('# --- Quasar 运行模式与非敏感变量（由 Setup 向导自动同步） ---');
    lines.push('[vars]');
    for (const [k, v] of remaining.entries()) {
      lines.push(`${k} = ${formatTomlString(v)}`);
    }
  } else if (remaining.size > 0) {
    let insertAt = varsEnd;
    while (insertAt > varsStart + 1 && lines[insertAt - 1].trim() === '') {
      insertAt--;
    }
    const extra = [...remaining.entries()].map(([k, v]) => `${k} = ${formatTomlString(v)}`);
    lines.splice(insertAt, 0, ...extra);
  }

  await fs.writeFile(WRANGLER_PATH, lines.join('\n').replace(/\n*$/, '\n'), 'utf8');
  return { synced: true, created: !existed, count: entries.length, keys: entries.map(([k]) => k) };
}

const QR_EC_M = {
  // [version]: [totalDataCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataInGroup1, numBlocksGroup2, dataInGroup2, alignmentCenters]
  1: [16, 10, 1, 16, 0, 0, []],
  2: [28, 16, 1, 28, 0, 0, [6, 18]],
  3: [44, 26, 1, 44, 0, 0, [6, 22]],
  4: [64, 18, 2, 32, 0, 0, [6, 26]],
  5: [86, 24, 2, 43, 0, 0, [6, 30]],
  6: [108, 16, 4, 27, 0, 0, [6, 34]],
  7: [124, 18, 4, 31, 0, 0, [6, 22, 38]],
  8: [154, 22, 2, 38, 2, 39, [6, 24, 42]],
  9: [182, 22, 3, 36, 2, 37, [6, 26, 46]],
  10: [216, 26, 4, 43, 1, 44, [6, 28, 50]],
};

// GF(256) 乘法与 Reed-Solomon 生成多项式
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function encodeQrMatrix(text) {
  const dataBytes = Buffer.from(text, 'utf8');
  let version = 1;
  for (; version <= 10; version++) {
    const cap = QR_EC_M[version][0];
    const countBits = version <= 9 ? 8 : 16;
    const neededBytes = Math.ceil((4 + countBits + dataBytes.length * 8) / 8);
    if (neededBytes <= cap) break;
  }
  if (version > 10) throw new Error('QR payload too long');

  const [totalData, ecPerBlock, b1, d1, b2, d2, align] = QR_EC_M[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode (0100)
  pushBits(0b0100, 4);
  pushBits(dataBytes.length, version <= 9 ? 8 : 16);
  for (const b of dataBytes) pushBits(b, 8);

  const totalBits = totalData * 8;
  pushBits(0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    codewords.push(v);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalData) codewords.push(padBytes[padIdx++ & 1]);

  // Split blocks & compute Reed-Solomon EC
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + d1));
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + d2));
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }

  // Interleave
  const finalBytes = [];
  const maxDataLen = Math.max(d1, d2);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) finalBytes.push(ec[i]);
  }

  // Build matrix
  const size = version * 4 + 17;
  const mat = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mat[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, 0);
      setFunc(i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, 0);
    setFunc(size - 1 - i, 8, 0);
  }
  setFunc(size - 8, 8, 1);

  // Reserve & write version info (Version >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zigzag
  let bitIdx = 0;
  const totalOutBits = finalBytes.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          let bit = 0;
          if (bitIdx < totalOutBits) {
            bit = (finalBytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          }
          mat[r][c] = bit;
          bitIdx++;
        }
      }
    }
  }

  // Apply mask pattern 0 (best balanced for alphanumeric/URI) & write format info (EC Level M = 00)
  const maskPattern = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunc[r][c] && (r + c) % 2 === 0) {
        mat[r][c] ^= 1;
      }
    }
  }

  // Format bits for EC Level M (00) + mask 0 (000) -> 5-bit data = 0b00000
  const formatData = (0b00 << 3) | maskPattern;
  let rem = formatData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fBits = ((formatData << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) mat[8][i] = (fBits >>> (14 - i)) & 1;
  mat[8][7] = (fBits >>> 8) & 1;
  mat[8][8] = (fBits >>> 7) & 1;
  mat[7][8] = (fBits >>> 6) & 1;
  for (let i = 9; i < 15; i++) mat[14 - i][8] = (fBits >>> (14 - i)) & 1;
  for (let i = 0; i < 8; i++) mat[8][size - 1 - i] = (fBits >>> i) & 1;
  for (let i = 8; i < 15; i++) mat[size - 15 + i][8] = (fBits >>> i) & 1;

  return mat;
}

function renderQrSvg(text) {
  const mat = encodeQrMatrix(text);
  const n = mat.length;
  const quiet = 3;
  const total = n + quiet * 2;
  const paths = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="184" height="184" shape-rendering="crispEdges" role="img" aria-label="TOTP QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#050608"/></svg>`;
}

function generateBase32Secret(byteLen = 20) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

// ============================================================================
// 2. 电影级 Admin 同款暗色 GUI 页面（单文件零依赖 HTML/CSS/JS）
// ============================================================================
const SVG_ICONS = {
  quasar: '<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3M5 17v2.5M6.25 18.25h-2.5"/>',
  idCard: '<rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="9" cy="11" r="2"/><path d="M6.5 16a3.5 3.5 0 0 1 5 0M14 10h4M14 14h3"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5"/>',
  layers: '<polygon points="12 3 21 8 12 13 3 8 12 3"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="1"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  sliders: '<line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2"/>',
  database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v6.5c0 1.66 3.58 3 8 3s8-1.34 8-3V5.5"/><path d="M4 12v6.5c0 1.66 3.58 3 8 3s8-1.34 8-3V12"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9.5 12l1.8 1.8 3.5-3.8"/>',
  rocket: '<path d="M5 19c1.5-4.5 4.5-9 10-13 2-1.4 4-1.8 5-1.5.3 1-.1 3-1.5 5-4 5.5-8.5 8.5-13 10L5 19z"/><circle cx="14.5" cy="9.5" r="1.4"/><path d="M9 15l-3.5.5L4 19l3.5-1.5L9 15z"/>',
  power: '<path d="M12 3v9"/><path d="M18.4 6.6a8 8 0 1 1-12.8 0"/>',
  cloud: '<path d="M17.5 19H7a4.5 4.5 0 0 1-.6-8.96A5.5 5.5 0 0 1 17.2 8.8 4 4 0 0 1 17.5 19z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1"/><line x1="8" y1="20" x2="16" y2="20"/><line x1="12" y1="16" x2="12" y2="20"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><ellipse cx="12" cy="12" rx="4.2" ry="9"/>',
  server: '<rect x="3" y="4" width="18" height="6" rx="1"/><rect x="3" y="14" width="18" height="6" rx="1"/><circle cx="7" cy="7" r=".8" fill="currentColor"/><circle cx="7" cy="17" r=".8" fill="currentColor"/>',
  fileCode: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5z"/><polyline points="14 3 14 8 19 8"/><polyline points="10 13 8 15 10 17"/><polyline points="14 13 16 15 14 17"/>',
  zap: '<polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/>',
  wind: '<path d="M3 8h11a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M3 16h8a2 2 0 1 1-2 2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="1"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6-3-3-4 4"/>',
  activity: '<polyline points="22 12 18 12 15 20 9 4 6 12 2 12"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  key: '<circle cx="8.5" cy="14.5" r="3.5"/><path d="M11 12l8-8M16 7l2 2M18.5 4.5l2 2"/>',
  gitBranch: '<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><path d="M6 8.2v7.6M18 8.2c0 4.5-3.5 5.8-12 5.8"/>',
  terminal: '<polyline points="5 8 10 12 5 16"/><line x1="12" y1="16" x2="19" y2="16"/>',
  fileText: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5z"/><polyline points="14 3 14 8 19 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
  save: '<path d="M19 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h11l4 4v13a1 1 0 0 1-1 1z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
};

function svgIcon(name, size = 15, cls = 'ui-ico') {
  const body = SVG_ICONS[name] || SVG_ICONS.quasar;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function renderGuiHtml(token) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Quasar Setup Studio · 配置中心</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='10' fill='%23050608'/%3E%3Crect x='2' y='2' width='60' height='60' rx='8' fill='none' stroke='%23ffffff' stroke-opacity='0.18' stroke-width='2'/%3E%3Ccircle cx='32' cy='32' r='18' fill='none' stroke='%23ffffff' stroke-width='2.6'/%3E%3Cpath d='M32 8v8M32 48v8M8 32h8M48 32h8' stroke='%2338bdf8' stroke-width='2.8' stroke-linecap='round'/%3E%3Ccircle cx='32' cy='32' r='5.5' fill='%23ffffff'/%3E%3C/svg%3E" />
<style>
  :root {
    --bg: #050608;
    --surface: #0b0c10;
    --panel: #090a0d;
    --tile: #06070a;
    --tile-hover: #0d1016;
    --input: #0c0e13;
    --border: rgba(255, 255, 255, 0.085);
    --border-strong: rgba(255, 255, 255, 0.22);
    --text: #f3f5f8;
    --muted: #8a909e;
    --subtle: #5c6270;
    --accent: #38bdf8;
    --ok: #34d399;
    --amber: #fbbf24;
    --danger: #f87171;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  button, input, select { font-family: inherit; color: inherit; }
  .ui-ico { display: inline-block; flex-shrink: 0; vertical-align: middle; }
  .nav-ico { opacity: 0.62; transition: opacity 0.15s ease, color 0.15s ease; }
  .nav-btn:hover .nav-ico, .nav-btn.active .nav-ico { opacity: 1; color: #ffffff; }
  .brand-emblem {
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.04);
    color: #ffffff;
  }
  .hello-emblem {
    width: 68px;
    height: 68px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: radial-gradient(circle at 50% 30%, rgba(56, 189, 248, 0.22), #07090e 72%);
    color: #ffffff;
    margin-bottom: 22px;
    box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.12), 0 14px 36px rgba(0, 0, 0, 0.55), 0 0 28px rgba(56, 189, 248, 0.16);
  }
  .card-title-row { display: inline-flex; align-items: center; gap: 8px; }
  .card-title-row .ui-ico { color: rgba(255, 255, 255, 0.62); }
  .mode-icon-box {
    width: 34px;
    height: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.03);
    color: rgba(255, 255, 255, 0.8);
    margin-bottom: 4px;
    transition: border-color 0.2s ease, background 0.2s ease, color 0.2s ease;
  }
  .mode-card.selected .mode-icon-box {
    border-color: rgba(255, 255, 255, 0.45);
    background: rgba(255, 255, 255, 0.1);
    color: #ffffff;
  }
  .toggle-lead { display: flex; align-items: flex-start; gap: 12px; }
  .toggle-icon-box {
    width: 32px;
    height: 32px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.025);
    color: rgba(255, 255, 255, 0.72);
    flex-shrink: 0;
    margin-top: 2px;
  }
  .hello-tile-head { display: inline-flex; align-items: center; gap: 6px; }

  .app-shell {
    display: grid;
    grid-template-columns: 256px 1fr;
    height: 100vh;
    overflow: hidden;
    background: var(--bg);
  }

  /* 左侧黑曜石导航栏（1:1 复刻 Admin Sidebar） */
  .sidebar {
    background: var(--surface);
    border-right: 1px solid var(--border);
    padding: 18px 12px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow-y: auto;
  }
  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px 16px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }
  .brand-left {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 13.5px;
    letter-spacing: -0.01em;
    color: #fff;
    white-space: nowrap;
    min-width: 0;
  }
  .brand-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: linear-gradient(135deg, #7dd3fc, #3b82f6);
    box-shadow: 0 0 12px rgba(56, 189, 248, 0.85);
  }
  .brand-badge {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 9.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
    padding: 2px 6px;
    border-radius: 2px;
    border: 1px solid var(--border);
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }

  .nav-group { display: flex; flex-direction: column; gap: 3px; }
  .nav-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 9px 11px;
    border-radius: 2px;
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
    text-align: left;
  }
  .nav-btn:hover { color: var(--text); background: rgba(255, 255, 255, 0.05); }
  .nav-btn.active {
    color: #fff;
    background: rgba(255, 255, 255, 0.10);
    font-weight: 600;
  }
  .nav-left { display: flex; align-items: center; gap: 9px; }
  .step-num {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--subtle);
    padding: 1px 5px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.02);
  }
  .nav-btn.active .step-num {
    color: #fff;
    border-color: rgba(255, 255, 255, 0.25);
    background: rgba(255, 255, 255, 0.08);
  }
  .nav-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--subtle); }
  .nav-dot.ok { background: var(--ok); box-shadow: 0 0 8px rgba(52, 211, 153, 0.7); }

  .sidebar-foot {
    border-top: 1px solid var(--border);
    padding-top: 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .env-pill-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .env-pill-row .pill {
    width: 100%;
    min-height: 24px;
    padding: 3px 6px;
    justify-content: center;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1;
  }
  .env-pill-row .pill:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    padding: 2px 8px;
    border-radius: 2px;
    border: 1px solid var(--border);
    background: rgba(255, 255, 255, 0.03);
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .pill.ok { color: #6ee7b7; border-color: rgba(52, 211, 153, 0.24); background: rgba(52, 211, 153, 0.1); }
  .pill.cyan { color: #7dd3fc; border-color: rgba(56, 189, 248, 0.28); background: rgba(56, 189, 248, 0.09); }
  .pill.amber { color: #fde68a; border-color: rgba(251, 191, 36, 0.28); background: rgba(251, 191, 36, 0.09); }
  .btn-ghost {
    width: 100%;
    padding: 8px 12px;
    border-radius: 2px;
    border: 1px solid rgba(248, 113, 113, 0.24);
    background: rgba(248, 113, 113, 0.08);
    color: #fca5a5;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .btn-ghost:hover { background: rgba(248, 113, 113, 0.18); border-color: rgba(248, 113, 113, 0.45); }

  /* 右侧主工作区（可顺畅独立滚动 + 舒展留白） */
  .main {
    height: 100vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 56px 80px;
    background:
      radial-gradient(680px 360px at 50% 10%, rgba(255, 255, 255, 0.028), transparent 72%),
      var(--bg);
  }
  .main::-webkit-scrollbar, .sidebar::-webkit-scrollbar { width: 6px; height: 6px; }
  .main::-webkit-scrollbar-track, .sidebar::-webkit-scrollbar-track { background: transparent; }
  .main::-webkit-scrollbar-thumb, .sidebar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.14); border-radius: 2px; }
  .main::-webkit-scrollbar-thumb:hover, .sidebar::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.28); }

  .tab-panel {
    display: none;
    max-width: 920px;
    width: 100%;
    margin: 0 auto;
    padding: 36px 0 48px;
  }
  .tab-panel.active { display: block; }
  .tab-panel.active.centered-panel {
    min-height: calc(100vh - 88px);
    display: flex;
    flex-direction: column;
    justify-content: safe center;
  }

  /* Apple / Pixel OOBE 章节进度条与 Hello 欢迎舞台 */
  .chapter-progress {
    position: sticky;
    top: 0;
    z-index: 10;
    height: 2px;
    width: calc(100% + 112px);
    background: rgba(255, 255, 255, 0.06);
    margin: 0 -56px 12px;
  }
  .chapter-progress-bar {
    height: 100%;
    width: 14%;
    background: linear-gradient(90deg, rgba(255,255,255,0.65), #ffffff);
    box-shadow: 0 0 12px rgba(255, 255, 255, 0.45);
    transition: width 0.55s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .hello-stage {
    min-height: calc(100vh - 130px);
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    text-align: center;
    max-width: 780px;
    margin: 0 auto;
    padding: 20px 0 40px;
  }

  /* OOBE 分阶段编排动画：先显示提示语 -> 再依次浮现卡片与表单 -> 最后呈现操作按钮 */
  @keyframes oobePromptIn {
    0% { opacity: 0; transform: translateY(20px); filter: blur(5px); }
    100% { opacity: 1; transform: translateY(0); filter: blur(0); }
  }
  @keyframes oobeBodyIn {
    0% { opacity: 0; transform: translateY(18px); }
    100% { opacity: 1; transform: translateY(0); }
  }
  @keyframes oobeFooterIn {
    0% { opacity: 0; transform: translateY(14px); }
    100% { opacity: 1; transform: translateY(0); }
  }
  .tab-panel.oobe-animating .page-header,
  .tab-panel.oobe-animating .hello-emblem,
  .tab-panel.oobe-animating .hello-word-wrap,
  .tab-panel.oobe-animating .hello-lead {
    opacity: 0;
    animation: oobePromptIn 0.54s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  .tab-panel.oobe-animating .hello-word-wrap { animation-delay: 0.08s; }
  .tab-panel.oobe-animating .hello-lead { animation-delay: 0.18s; }

  .tab-panel.oobe-animating .oobe-body-item {
    opacity: 0;
    animation: oobeBodyIn 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    animation-delay: var(--oobe-delay, 0.38s);
  }
  .tab-panel.oobe-animating .oobe-footer-item {
    opacity: 0;
    animation: oobeFooterIn 0.46s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    animation-delay: var(--oobe-footer-delay, 0.56s);
  }
  .hello-word-wrap {
    min-height: 142px;
    width: 100%;
    min-width: 320px;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 18px;
  }
  .hello-script-svg {
    display: block;
    max-width: 92%;
    height: auto;
    overflow: visible;
    filter: drop-shadow(0 0 18px rgba(255, 255, 255, 0.26));
    transition: opacity 0.45s ease, transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .hello-script-svg.fading {
    opacity: 0;
    transform: translateY(-6px) scale(0.98);
  }
  .hello-script-svg path {
    fill: none;
    stroke: #ffffff;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @keyframes helloStrokeDraw {
    from { stroke-dashoffset: var(--dash-len, 600); }
    to { stroke-dashoffset: 0; }
  }
  .hello-lead {
    margin: 0 0 28px;
    font-size: 15px;
    line-height: 1.7;
    color: var(--muted);
    max-width: 600px;
  }
  .hello-status-grid {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 28px;
  }
  .hello-tile {
    background: var(--tile);
    border: 1px solid rgba(255, 255, 255, 0.1);
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .hello-tile-k {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    letter-spacing: 0.06em;
    color: var(--subtle);
  }
  .hello-tile-v {
    font-size: 12.5px;
    font-weight: 600;
    color: #fff;
  }
  .hello-cta-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .hello-cta {
    padding: 11px 26px;
    font-size: 13.5px;
  }
  .color-input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .color-swatch {
    width: 36px;
    height: 36px;
    padding: 2px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: var(--input);
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (max-width: 720px) {
    .hello-status-grid { grid-template-columns: 1fr; }
    .chapter-progress { margin: -18px 0 18px; }
  }

  @keyframes fadeIn { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }

  .page-header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    padding-bottom: 22px;
    margin-bottom: 26px;
    border-bottom: 1px solid var(--border);
    gap: 16px;
    flex-wrap: wrap;
  }
  .page-eyebrow {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
    font-weight: 600;
    margin-bottom: 8px;
  }
  .page-title {
    margin: 0;
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.025em;
    color: #fff;
    line-height: 1.25;
  }
  .page-desc {
    margin: 10px 0 0;
    font-size: 13.5px;
    color: var(--muted);
    line-height: 1.65;
    max-width: 720px;
  }

  /* 面板容器：1:1 复刻 Admin .arch-panel（更舒展的留白与呼吸感） */
  .card {
    background: var(--panel);
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 0;
    padding: 22px 24px;
    margin-bottom: 22px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin: -22px -24px 20px;
    padding: 14px 24px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.015);
  }
  .card-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.84);
  }
  .card-sub {
    margin: 3px 0 0;
    font-size: 11.5px;
    color: var(--muted);
  }

  /* 模式瓷砖网格：1:1 复刻 Admin .pref-options + .pref-card */
  .mode-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 10px;
  }
  .mode-grid.two-col {
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 12px;
  }
  .wizard-crumb {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 14px;
    padding: 6px 10px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: var(--tile);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: var(--muted);
    letter-spacing: 0.04em;
  }
  .wizard-crumb strong { color: #ffffff; font-weight: 600; }
  .wizard-crumb .sep { color: var(--subtle); }
  .mode-card {
    position: relative;
    padding: 18px 20px;
    border-radius: 0;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: var(--tile);
    cursor: pointer;
    transition: border-color 0.2s ease, background 0.2s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.22s ease;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .mode-card:hover {
    border-color: rgba(255, 255, 255, 0.32);
    background: var(--tile-hover);
    transform: translateY(-2px);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
  }
  .mode-card:active {
    transform: translateY(0) scale(0.992);
  }
  .mode-card.selected {
    border-color: #ffffff;
    background: rgba(255, 255, 255, 0.075);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.25), 0 12px 30px rgba(0, 0, 0, 0.42);
  }
  .mode-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .mode-name {
    font-size: 13px;
    font-weight: 600;
    color: #fff;
  }
  .mode-badge {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    padding: 2px 6px;
    border-radius: 0;
    background: rgba(255, 255, 255, 0.04);
    color: var(--muted);
    border: 1px solid rgba(255, 255, 255, 0.12);
  }
  .mode-card.selected .mode-badge {
    color: var(--ok);
    border-color: rgba(52, 211, 153, 0.35);
    background: rgba(52, 211, 153, 0.08);
  }
  .mode-desc {
    font-size: 11.5px;
    color: var(--muted);
    line-height: 1.5;
    margin: 0;
  }
  .mode-meta {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--subtle);
    margin-top: auto;
    padding-top: 8px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
  }
  .mode-card.selected .mode-meta { color: rgba(255, 255, 255, 0.72); }

  /* 部件开关瓷砖行 */
  .toggle-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    gap: 10px;
  }
  .toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 16px;
    border-radius: 0;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: var(--tile);
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  .toggle-row:hover {
    border-color: rgba(255, 255, 255, 0.24);
    background: var(--tile-hover);
  }
  .toggle-info h4 { margin: 0; font-size: 13px; font-weight: 600; color: #fff; }
  .toggle-info p { margin: 4px 0 0; font-size: 11.5px; color: var(--muted); line-height: 1.5; }
  .switch { position: relative; width: 42px; height: 22px; flex-shrink: 0; }
  .switch input { opacity: 0; width: 0; height: 0; }
  .slider {
    position: absolute;
    inset: 0;
    cursor: pointer;
    border-radius: 2px;
    background: #171a22;
    border: 1px solid rgba(255, 255, 255, 0.16);
    transition: 0.18s;
  }
  .slider::before {
    content: '';
    position: absolute;
    width: 14px;
    height: 14px;
    left: 3px;
    top: 3px;
    border-radius: 1px;
    background: var(--muted);
    transition: 0.18s;
  }
  .switch input:checked + .slider {
    background: rgba(52, 211, 153, 0.18);
    border-color: rgba(52, 211, 153, 0.65);
  }
  .switch input:checked + .slider::before {
    transform: translateX(20px);
    background: #34d399;
  }
  .switch input:disabled + .slider { opacity: 0.4; cursor: not-allowed; }

  /* 表单控件（2 列舒展排布，修复 color-swatch 宽度拉伸） */
  .form-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px 22px;
  }
  @media (max-width: 760px) {
    .form-grid { grid-template-columns: 1fr; }
    .main { padding: 0 20px 64px; }
    .chapter-progress { width: calc(100% + 40px); margin: 0 -20px 12px; }
  }
  .field { display: flex; flex-direction: column; gap: 7px; }
  .field label {
    font-size: 12.5px;
    color: rgba(255, 255, 255, 0.86);
    font-weight: 500;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .field .key-tag {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--subtle);
  }
  .input-wrap { position: relative; display: flex; align-items: center; }
  .field input {
    width: 100%;
    padding: 11px 14px;
    border-radius: 2px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: var(--input);
    color: var(--text);
    font-size: 13px;
    outline: none;
    transition: border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
  }
  .field input.color-swatch {
    width: 42px;
    height: 42px;
    padding: 3px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .field input:focus {
    border-color: rgba(255, 255, 255, 0.48);
    background: #12151d;
    box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.06);
  }
  .field input::placeholder { color: var(--subtle); }

  /* 按钮：1:1 复刻 Admin .btn / .btn-white */
  .btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .btn-primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 16px;
    border-radius: 2px;
    border: 1px solid #ffffff;
    cursor: pointer;
    background: #ffffff;
    color: #050608;
    font-weight: 600;
    font-size: 12.5px;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .btn-primary:hover { background: #e5e7eb; border-color: #e5e7eb; transform: translateY(-1px); }
  .btn-primary:active, .btn-secondary:active { transform: translateY(0) scale(0.985); }
  .btn-secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 2px;
    cursor: pointer;
    border: 1px solid var(--border);
    background: rgba(255, 255, 255, 0.04);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 500;
    transition: all 0.15s ease;
  }
  .btn-secondary:hover { background: rgba(255, 255, 255, 0.09); border-color: var(--border-strong); color: #fff; }
  .btn-copy {
    padding: 3px 8px;
    border-radius: 2px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    cursor: pointer;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: transparent;
    color: var(--muted);
    transition: all 0.15s ease;
  }
  .btn-copy:hover { color: #fff; border-color: rgba(255, 255, 255, 0.4); background: rgba(255, 255, 255, 0.06); }

  /* 提示条 & 清单 */
  .notice {
    padding: 12px 14px;
    border-radius: 0;
    font-size: 12px;
    line-height: 1.55;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-left: 2px solid var(--accent);
    background: var(--tile);
    color: rgba(255, 255, 255, 0.85);
    margin-bottom: 16px;
  }
  .notice.amber {
    border-left-color: var(--amber);
    color: #fde68a;
  }
  .cf-zone { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--border); }
  .cf-zone:first-child { margin-top: 0; padding-top: 0; border-top: none; }
  .cf-zone-title { font-size: 12.5px; font-weight: 600; color: #fff; margin: 0 0 4px; }
  .cf-zone-path { font-size: 11.5px; color: var(--muted); margin: 0 0 10px; }
  .secret-reveal-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; margin-bottom: 12px; border: 1px solid rgba(251,191,36,0.28); background: rgba(251,191,36,0.06); flex-wrap: wrap; }
  .secret-reveal-bar.consumed { border-color: var(--border); background: rgba(255,255,255,0.02); }
  .secret-reveal-note { font-size: 11.5px; color: #fcd34d; line-height: 1.5; }
  .secret-reveal-bar.consumed .secret-reveal-note { color: var(--muted); }
  .btn-reveal { padding: 6px 12px; font-size: 11.5px; font-weight: 500; border: 1px solid rgba(251,191,36,0.45); background: rgba(251,191,36,0.12); color: #fde68a; cursor: pointer; transition: all 0.16s ease; }
  .btn-reveal:hover { background: rgba(251,191,36,0.22); border-color: rgba(251,191,36,0.7); }
  .kv-row.kv-secret-row { align-items: flex-start; gap: 10px; }
  .kv-secret-main { min-width: 0; flex: 1; }
  .kv-secret-val { display: block; margin-top: 6px; padding: 6px 8px; font-family: var(--mono); font-size: 11.5px; color: #fde68a; background: rgba(251,191,36,0.08); border: 1px solid rgba(251,191,36,0.24); word-break: break-all; user-select: all; }
  .kv-actions { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .kv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 0;
    background: var(--tile);
    border: 1px solid rgba(255, 255, 255, 0.08);
    margin-bottom: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
  .kv-key { color: #7dd3fc; }
  .kv-val { color: #e2e8f0; word-break: break-all; }

  .footer-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }
  .toast {
    position: fixed;
    right: 24px;
    bottom: 24px;
    z-index: 99;
    padding: 10px 16px;
    border-radius: 2px;
    font-size: 12.5px;
    font-weight: 500;
    background: #0b0c10;
    border: 1px solid rgba(52, 211, 153, 0.45);
    border-left: 3px solid var(--ok);
    color: #ecfdf5;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.72);
    opacity: 0;
    transform: translateY(8px);
    pointer-events: none;
    transition: 0.2s ease;
  }
  .toast.show { opacity: 1; transform: none; }

  @media (max-width: 900px) {
    .app-shell { grid-template-columns: 1fr; height: auto; overflow: visible; }
    .sidebar { height: auto; border-right: none; border-bottom: 1px solid var(--border); }
    .main { height: auto; overflow: visible; padding: 18px 14px 56px; }
    .toggle-list { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="app-shell">
  <aside class="sidebar">
    <div>
      <div class="brand-row">
        <div class="brand-left"><span class="brand-emblem">${svgIcon('quasar', 14)}</span><span>Quasar Setup</span></div>
        <span class="brand-badge">STUDIO</span>
      </div>
      <nav class="nav-group" id="nav-group">
        <button class="nav-btn active" data-tab="hello"><span class="nav-left"><span class="step-num">00</span>${svgIcon('sparkles', 14, 'ui-ico nav-ico')}<span>Hello</span></span><span class="nav-dot" data-dot="hello"></span></button>
        <button class="nav-btn" data-tab="site-brand"><span class="nav-left"><span class="step-num">01</span>${svgIcon('idCard', 14, 'ui-ico nav-ico')}<span>站点品牌</span></span><span class="nav-dot" id="dot-site" data-dot="site-brand"></span></button>
        <button class="nav-btn" data-tab="site-bio"><span class="nav-left"><span class="step-num">02</span>${svgIcon('user', 14, 'ui-ico nav-ico')}<span>博主名片</span></span><span class="nav-dot" data-dot="site-bio"></span></button>
        <button class="nav-btn" data-tab="site-widgets"><span class="nav-left"><span class="step-num">03</span>${svgIcon('globe', 14, 'ui-ico nav-ico')}<span>地球与相册</span></span><span class="nav-dot" data-dot="site-widgets"></span></button>
        <button class="nav-btn" data-tab="mode-scope"><span class="nav-left"><span class="step-num">02</span>${svgIcon('compass', 14, 'ui-ico nav-ico')}<span>部署位置</span></span><span class="nav-dot" data-dot="mode-scope"></span></button>
        <button class="nav-btn" data-tab="mode-branch"><span class="nav-left"><span class="step-num">03</span>${svgIcon('layers', 14, 'ui-ico nav-ico')}<span id="nav-label-branch">云端平台</span></span><span class="nav-dot" data-dot="mode-branch"></span></button>
        <button class="nav-btn" data-tab="mode-engine"><span class="nav-left"><span class="step-num">04</span>${svgIcon('cpu', 14, 'ui-ico nav-ico')}<span id="nav-label-mode">运行模式</span></span><span class="nav-dot" data-dot="mode-engine"></span></button>
        <button class="nav-btn" data-tab="features"><span class="nav-left"><span class="step-num">03</span>${svgIcon('sliders', 14, 'ui-ico nav-ico')}<span>动态部件</span></span><span class="nav-dot" data-dot="features"></span></button>
        <button class="nav-btn" data-tab="engine"><span class="nav-left"><span class="step-num">04</span>${svgIcon('database', 14, 'ui-ico nav-ico')}<span id="nav-label-engine">引擎与 R2</span></span><span class="nav-dot" id="dot-engine" data-dot="engine"></span></button>
        <button class="nav-btn" data-tab="admin"><span class="nav-left"><span class="step-num">05</span>${svgIcon('shield', 14, 'ui-ico nav-ico')}<span>后台与安全</span></span><span class="nav-dot" id="dot-admin" data-dot="admin"></span></button>
        <button class="nav-btn" data-tab="csp"><span class="nav-left"><span class="step-num">06</span>${svgIcon('lock', 14, 'ui-ico nav-ico')}<span>CSP 安全策略</span></span><span class="nav-dot" id="dot-csp" data-dot="csp"></span></button>
        <button class="nav-btn" data-tab="deploy"><span class="nav-left"><span class="step-num">07</span>${svgIcon('rocket', 14, 'ui-ico nav-ico')}<span>落盘与部署</span></span><span class="nav-dot" id="dot-deploy" data-dot="deploy"></span></button>
      </nav>
    </div>
    <div class="sidebar-foot">
      <div class="env-pill-row" id="sidebar-pills"></div>
      <button class="btn-ghost" id="btn-shutdown" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;">${svgIcon('power', 13)}<span>安全关闭本地向导服务</span></button>
    </div>
  </aside>

  <main class="main">
    <div class="chapter-progress"><div class="chapter-progress-bar" id="chapter-progress-bar"></div></div>

    <!-- CHAPTER 00: Apple / Pixel OOBE Hello -->
    <section class="tab-panel active" id="panel-hello">
      <div class="hello-stage">
        <div class="hello-emblem" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="20" stroke="#ffffff" stroke-opacity="0.92" stroke-width="2.4"/><circle cx="32" cy="32" r="12" stroke="#38bdf8" stroke-opacity="0.35" stroke-width="1.2" stroke-dasharray="3 4"/><path d="M32 6v10M32 48v10M6 32h10M48 32h10" stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round"/><circle cx="32" cy="32" r="5" fill="#ffffff"/></svg></div>
        <div class="hello-word-wrap" id="hello-script-stage" aria-label="你好 / Hello"></div>
        <p class="hello-lead">欢迎来到 Quasar 配置中心。接下来将按章节一步步带你完成站点品牌（<code>src/config.ts</code>）、运行架构、动态部件、云端资源与安全鉴权——全部修改在最后统一无损落盘。</p>
        <div class="hello-status-grid">
          <div class="hello-tile">
            <span class="hello-tile-k hello-tile-head">${svgIcon('fileCode', 12)}SITE CONFIG · src/config.ts</span>
            <span class="hello-tile-v" id="hello-st-config">检测中...</span>
          </div>
          <div class="hello-tile">
            <span class="hello-tile-k hello-tile-head">${svgIcon('fileText', 12)}ENVIRONMENT · .env</span>
            <span class="hello-tile-v" id="hello-st-env">检测中...</span>
          </div>
          <div class="hello-tile">
            <span class="hello-tile-k hello-tile-head">${svgIcon('cloud', 12)}EDGE CONFIG · wrangler.toml</span>
            <span class="hello-tile-v" id="hello-st-wrangler">检测中...</span>
          </div>
        </div>
        <div class="hello-cta-row">
          <button class="btn-primary hello-cta" data-next="site-brand">开始配置 →</button>
          <button class="btn-secondary" data-next="deploy">跳至落盘与部署</button>
        </div>
      </div>
    </section>

    <!-- CHAPTER 01A: 站点品牌与域名 (src/config.ts) -->
    <section class="tab-panel centered-panel" id="panel-site-brand">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 01 · Site Brand (src/config.ts)</div>
          <h1 class="page-title">先为站点设定品牌与域名</h1>
          <p class="page-desc">无损读写 <code>src/config.ts</code> 与 <code>astro.config.mjs</code>，完整保留你原有的 SVG Logo、语录库与社交图标。</p>
        </div>
      </div>

      <div id="config-missing-notice" class="notice amber" style="display:none;">
        未检测到 <code>src/config.ts</code>：请确保项目内已放置 <code>src/config.ts</code>，或先跳过本页完成环境变量配置。
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('idCard', 14)}<span>品牌标识与站点域名</span></h3><p class="card-sub">同步更新 SITE_CONFIG、astro.config.mjs site 与友链本站坐标</p></div></div>
        <div class="form-grid">
          <div class="field"><label>站点标题 <span class="key-tag">SITE_CONFIG.title</span></label><input id="cfg-title" placeholder="Quasar Blog" /></div>
          <div class="field"><label>品牌 Logo 名称 <span class="key-tag">SITE_CONFIG.logo</span></label><input id="cfg-logo" placeholder="Quasar" /></div>
          <div class="field"><label>站点副标题 <span class="key-tag">SITE_CONFIG.subtitle</span></label><input id="cfg-subtitle" placeholder="⛰️ 不要紧，山野都有雾灯" /></div>
          <div class="field"><label>站点主域名 <span class="key-tag">astro.config.mjs</span></label><input id="cfg-site-url" placeholder="https://example.com" /></div>
          <div class="field">
            <label>全局主题色 <span class="key-tag">SITE_CONFIG.themeColor</span></label>
            <div class="color-input-row">
              <input type="color" id="cfg-theme-picker" class="color-swatch" value="#015EFB" />
              <input id="cfg-theme-color" placeholder="#015EFB" />
            </div>
          </div>
          <div class="field"><label>页脚版权归属 <span class="key-tag">SITE_CONFIG.copyRight</span></label><input id="cfg-copyright" placeholder="Quasar Blog" /></div>
        </div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="hello">← 上一步：Hello</button>
        <button class="btn-primary" data-next="site-bio">下一步：博主名片 →</button>
      </div>
    </section>

    <!-- CHAPTER 01B: 博主名片与首页简介 -->
    <section class="tab-panel centered-panel" id="panel-site-bio">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 02 · Author Profile</div>
          <h1 class="page-title">介绍一下你自己</h1>
          <p class="page-desc">用于首页底部名片、关于页署名以及友链交换的联系入口。</p>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('user', 14)}<span>博主名片与首页简介</span></h3><p class="card-sub">对应 SITE_CONFIG 底部简介、ABOUT_CONFIG 与 FRIENDS_CONFIG</p></div></div>
        <div class="form-grid">
          <div class="field"><label>博主名称 <span class="key-tag">ABOUT_CONFIG.name</span></label><input id="cfg-author" placeholder="Quasar" /></div>
          <div class="field"><label>欢迎标语 <span class="key-tag">SITE_CONFIG.bioHeader</span></label><input id="cfg-bio-header" placeholder="Hello, Welcome to Quasar" /></div>
          <div class="field"><label>简介主标 <span class="key-tag">SITE_CONFIG.bioTitle</span></label><input id="cfg-bio-title" placeholder="在琐碎与热爱中记录每一个闪光的瞬间" /></div>
          <div class="field"><label>友链联系邮箱 <span class="key-tag">FRIENDS_CONFIG</span></label><input id="cfg-exchange-email" placeholder="mailto:hello@example.com" /></div>
          <div class="field" style="grid-column:1 / -1;"><label>个人简介正文 <span class="key-tag">SITE_CONFIG.bioDesc</span></label><input id="cfg-bio-desc" placeholder="一句话介绍你自己与这个站点..." /></div>
        </div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="site-brand">← 上一步：站点品牌</button>
        <button class="btn-primary" data-next="site-widgets">下一步：地球与相册 →</button>
      </div>
    </section>

    <!-- CHAPTER 01C: 3D 地球坐标、相册源与开屏动画 -->
    <section class="tab-panel centered-panel" id="panel-site-widgets">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 03 · Earth & Intro</div>
          <h1 class="page-title">设定 3D 地球坐标与开屏体验</h1>
          <p class="page-desc">微调首页 3D 地球默认聚焦城市、Google Photos 相册来源与开屏动画词。</p>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('globe', 14)}<span>3D 地球坐标、相册源与开屏动画</span></h3><p class="card-sub">EARTH_CONFIG / ALBUMS_CONFIG / INTRO_CONFIG 快捷微调</p></div></div>
        <div class="form-grid">
          <div class="field"><label>3D 地球焦点城市 <span class="key-tag">focusLocation.name</span></label><input id="cfg-earth-city" placeholder="Greenwich" /></div>
          <div class="field"><label>纬度 <span class="key-tag">latitude</span></label><input id="cfg-earth-lat" placeholder="51.4769" /></div>
          <div class="field"><label>经度 <span class="key-tag">longitude</span></label><input id="cfg-earth-lng" placeholder="0.0005" /></div>
          <div class="field"><label>Google Photos 分享 ID <span class="key-tag">googleSharedId</span></label><input id="cfg-google-album" placeholder="留空或填入分享 ID" /></div>
          <div class="field"><label>开屏动画词 <span class="key-tag">INTRO_CONFIG.word</span></label><input id="cfg-intro-word" placeholder="Quasar" /></div>
          <div class="field">
            <label>启用首页开屏动画 <span class="key-tag">INTRO_CONFIG.enabled</span></label>
            <div style="display:flex;align-items:center;height:42px;">
              <label class="switch"><input type="checkbox" id="cfg-intro-enabled" checked /><span class="slider"></span></label>
            </div>
          </div>
        </div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="site-bio">← 上一步：博主名片</button>
        <button class="btn-primary" data-next="mode-scope">下一步：部署位置 →</button>
      </div>
    </section>

    <!-- CHAPTER 02: 部署位置（上云 vs 本地） -->
    <section class="tab-panel centered-panel" id="panel-mode-scope">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 02 · Deployment Scope</div>
          <h1 class="page-title">站点准备部署在哪里？</h1>
          <p class="page-desc">先选「上云部署」还是「本地运行」，下一步将只呈现对应架构的精简选项。</p>
        </div>
      </div>
      <div class="card">
        <div class="mode-grid two-col" id="scope-grid"></div>
      </div>
      <div class="footer-nav">
        <button class="btn-secondary" data-next="site-widgets">← 上一步：地球与相册</button>
        <button class="btn-primary" data-next="mode-branch">下一步：云端平台 →</button>
      </div>
    </section>

    <!-- CHAPTER 03: 云端平台（Cloudflare / Other）或 本地形态（SSR / SSG） -->
    <section class="tab-panel centered-panel" id="panel-mode-branch">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 03 · Platform & Rendering</div>
          <h1 class="page-title" id="branch-page-title">选择云端托管平台</h1>
          <p class="page-desc" id="branch-page-desc">根据你的托管平台决定可用的边缘能力与缓存架构。</p>
        </div>
      </div>
      <div class="wizard-crumb" id="branch-crumb"></div>
      <div class="card">
        <div class="mode-grid two-col" id="branch-grid"></div>
      </div>
      <div class="notice" id="cloud-roadmap-notice" style="display:none;">
        <strong>关于更多云服务商适配：</strong>目前上云向导优先深度适配了 <strong>Cloudflare</strong>，还有很多优秀的云服务商（如 Vercel、Netlify、Deno Deploy、AWS、阿里云、腾讯云等）尚未做到一键原生适配——这一点我们坦诚承认，后续也会继续加油逐步补齐。现阶段可先选择「其他云平台（Other）」，以纯 SSG 静态站或无缓存直读 SSR 稳定部署。
      </div>
      <div class="footer-nav">
        <button class="btn-secondary" data-next="mode-scope">← 上一步：部署位置</button>
        <button class="btn-primary" data-next="mode-engine">下一步：运行模式 →</button>
      </div>
    </section>

    <!-- CHAPTER 04: 具体运行模式（CF 3种 / Other 2种 / 本地 SSR 3种；本地 SSG 自动跳过） -->
    <section class="tab-panel centered-panel" id="panel-mode-engine">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 04 · Runtime Mode</div>
          <h1 class="page-title" id="engine-mode-title">选择运行与缓存模式</h1>
          <p class="page-desc" id="engine-mode-desc">仅展示当前路径支持的运行模式，选定后将自动裁剪后续表单。</p>
        </div>
      </div>
      <div class="wizard-crumb" id="engine-mode-crumb"></div>
      <div class="card">
        <div class="mode-grid" id="mode-grid"></div>
      </div>
      <div class="footer-nav">
        <button class="btn-secondary" data-next="mode-branch">← 上一步</button>
        <button class="btn-primary" data-next="features">下一步：动态部件 →</button>
      </div>
    </section>

    <!-- TAB 2: 动态部件 -->
    <section class="tab-panel centered-panel" id="panel-features">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 02 · Feature Toggles</div>
          <h1 class="page-title">按需开关动态部件</h1>
          <p class="page-desc">不需要的模块可直接关闭；纯 SSG 静态站默认保留离线 3D 地球，关闭依赖 SSR 的部件。</p>
        </div>
      </div>
      <div id="ssg-lock-notice" class="notice" style="display:none;">
        当前处于 <strong>纯 SSG 静态站模式</strong>：已自动保留离线 3D WebGL 地球，并关闭云相册、气候遥测与管理后台（零服务端适配器）。如需开启 SSR 部件，请返回前面章节切换为 SSR 动态模式。
      </div>
      <div class="card">
        <div class="toggle-list">
          <div class="toggle-row">
            <div class="toggle-lead"><span class="toggle-icon-box">${svgIcon('globe', 16)}</span><div class="toggle-info">
              <h4>3D WebGL 地球背景</h4>
              <p>QUASAR_ENABLE_DYNAMIC_EARTH · 离线即可渲染，纯 SSG 与 SSR 模式均原生支持。</p>
            </div></div>
            <label class="switch"><input type="checkbox" id="sw-earth" checked /><span class="slider"></span></label>
          </div>
          <div class="toggle-row">
            <div class="toggle-lead"><span class="toggle-icon-box">${svgIcon('image', 16)}</span><div class="toggle-info">
              <h4>云相册 (/albums + /api/albums)</h4>
              <p>QUASAR_ENABLE_ALBUMS · 依赖 SSR 与 R2 / 本地媒体存储。</p>
            </div></div>
            <label class="switch"><input type="checkbox" id="sw-albums" checked /><span class="slider"></span></label>
          </div>
          <div class="toggle-row">
            <div class="toggle-lead"><span class="toggle-icon-box">${svgIcon('activity', 16)}</span><div class="toggle-info">
              <h4>地球服务端气候遥测 (/earth-telemetry.json)</h4>
              <p>QUASAR_ENABLE_EARTH_TELEMETRY · 依赖 SSR 缓存，关闭后仍可保留离线 3D 地球。</p>
            </div></div>
            <label class="switch"><input type="checkbox" id="sw-telemetry" checked /><span class="slider"></span></label>
          </div>
          <div class="toggle-row">
            <div class="toggle-lead"><span class="toggle-icon-box">${svgIcon('shield', 16)}</span><div class="toggle-info">
              <h4>群岛管理后台 (/admin/* + /api/admin/*)</h4>
              <p>QUASAR_ENABLE_ADMIN · 关闭后中间件硬拦截全部后台页面与接口并返回 404，同时无损保留已有密码。</p>
            </div></div>
            <label class="switch"><input type="checkbox" id="sw-admin" checked /><span class="slider"></span></label>
          </div>
        </div>
      </div>
      <div class="footer-nav">
        <button class="btn-secondary" data-next="mode-engine">← 上一步</button>
        <button class="btn-primary" data-next="engine">下一步：引擎与 R2 →</button>
      </div>
    </section>

    <!-- TAB 3: 引擎与 R2 -->
    <section class="tab-panel centered-panel" id="panel-engine">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 03 · Storage & Media</div>
          <h1 class="page-title" id="engine-page-title">缓存引擎与 R2 媒体参数</h1>
          <p class="page-desc" id="engine-page-desc">按当前模式自动展示需要微调的本地存储路径或 Cloudflare R2 同步变量（可全部留空使用默认值）。</p>
        </div>
      </div>

      <div class="card" id="card-local-heavy" style="display:none;">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('database', 14)}<span>本地重量级引擎路径（LMDB + SQLite WAL）</span></h3><p class="card-sub">仅写入本地 .env</p></div></div>
        <div class="form-grid">
          <div class="field"><label>LMDB 数据目录 <span class="key-tag">QUASAR_LMDB_PATH</span></label><input id="in-lmdb" placeholder=".quasar-cache/lmdb" /></div>
          <div class="field"><label>SQLite 数据库文件 <span class="key-tag">QUASAR_SQLITE_PATH</span></label><input id="in-sqlite" placeholder=".quasar-cache/quasar.sqlite" /></div>
        </div>
      </div>

      <div class="card" id="card-node-memory" style="display:none;">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('cpu', 14)}<span>内存加速 LRU 参数</span></h3><p class="card-sub">仅写入本地 .env</p></div></div>
        <div class="form-grid">
          <div class="field"><label>最大缓存条目数 <span class="key-tag">QUASAR_MEM_CACHE_MAX_ITEMS</span></label><input id="in-mem-max" placeholder="1500" /></div>
        </div>
      </div>

      <div class="card" id="card-cf-bindings" style="display:none;">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('cloud', 14)}<span>Cloudflare 边缘绑定按需开关（KV / D1）</span></h3><p class="card-sub">按需勾选是否启用 KV 与 D1；未勾选的项目不会写入 wrangler.toml</p></div></div>
        <div class="toggle-list" style="margin-bottom:12px;">
          <div class="toggle-row">
            <div class="toggle-info">
              <h4>Cloudflare KV（SESSION）</h4>
              <p>用于边缘缓存、后台登录会话与防爆破限流；无缓存直读模式也可按需关闭。</p>
            </div>
            <label class="switch"><input type="checkbox" id="sw-cf-kv" checked /><span class="slider"></span></label>
          </div>
          <div class="toggle-row">
            <div class="toggle-info">
              <h4>Cloudflare D1（DB）</h4>
              <p>可选边缘 SQLite 数据库绑定，按需开启并写入 [[d1_databases]]。</p>
            </div>
            <label class="switch"><input type="checkbox" id="sw-cf-d1" /><span class="slider"></span></label>
          </div>
        </div>
        <div class="form-grid" id="cf-bindings-fields">
          <div class="field" id="field-cf-kv-id"><label>SESSION KV Namespace ID <span class="key-tag">可选</span></label><input id="in-cf-kv-id" placeholder="留空则生成注释占位，可在 Dashboard 绑定" /></div>
          <div class="field" id="field-cf-d1-name" style="display:none;"><label>D1 数据库名称 <span class="key-tag">database_name</span></label><input id="in-cf-d1-name" placeholder="quasar-blog-db" value="quasar-blog-db" /></div>
          <div class="field" id="field-cf-d1-id" style="display:none;"><label>D1 Database ID <span class="key-tag">可选</span></label><input id="in-cf-d1-id" placeholder="留空则生成注释占位，可在 Dashboard 绑定" /></div>
        </div>
      </div>

      <div class="card" id="card-r2">
        <div class="card-head">
          <div><h3 class="card-title card-title-row">${svgIcon('image', 14)}<span>Cloudflare R2 媒体存储与同步（MEDIA_BUCKET）</span></h3><p class="card-sub">Cloudflare 模式始终可选是否启用 R2；开启后展开域名与可选 sync-r2.mjs 上传配置</p></div>
          <label class="switch"><input type="checkbox" id="sw-cf-r2" checked /><span class="slider"></span></label>
        </div>
        <div id="r2-fields-wrap">
          <div class="form-grid">
            <div class="field"><label>R2 / CDN 公共访问域名 <span class="key-tag">PUBLIC_CDN_URL</span></label><input id="in-r2-url" placeholder="https://cdn.example.com" /></div>
            <div class="field"><label>Cloudflare 账户 ID <span class="key-tag">R2_ACCOUNT_ID</span></label><input id="in-r2-acc" placeholder="构建期 sync-r2 可选" /></div>
            <div class="field"><label>R2 存储桶名 <span class="key-tag">R2_BUCKET</span></label><input id="in-r2-bucket" placeholder="例如 quasar-media" /></div>
            <div class="field"><label>R2 Access Key ID <span class="key-tag">Secret</span></label><input type="password" id="in-r2-ak" placeholder="留空保持原值" /></div>
            <div class="field"><label>R2 Secret Access Key <span class="key-tag">Secret</span></label><input type="password" id="in-r2-sk" placeholder="留空保持原值" /></div>
            <div class="field"><label>CF Image Transform <span class="key-tag">CF_IMAGE_TRANSFORM</span></label><input id="in-cf-img" placeholder="false" /></div>
            <div class="field"><label>上传后清理 dist 副本 <span class="key-tag">R2_PRUNE_DIST</span></label><input id="in-r2-prune" placeholder="false" /></div>
          </div>
        </div>
        <div id="r2-disabled-hint" style="display:none;font-size:12px;color:var(--muted);">已关闭 R2 媒体存储：不会写入 R2 环境变量，也不会在 wrangler.toml 中激活 [[r2_buckets]]。</div>
      </div>
      <div class="footer-nav">
        <button class="btn-secondary" data-next="features">← 上一步</button>
        <button class="btn-primary" data-next="admin">下一步：后台与安全 →</button>
      </div>
    </section>

    <!-- TAB 4: 后台与安全 -->
    <section class="tab-panel centered-panel" id="panel-admin">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 04 · Admin Security Studio</div>
          <h1 class="page-title">Admin 后台密码与高级集成</h1>
          <p class="page-desc">内置与终端版 100% 一致的 PBKDF2-SHA256 (100,000 轮) 密码哈希与 TOTP 2FA 生成器，纯本地离线运算。</p>
        </div>
      </div>

      <div id="admin-off-notice" class="notice amber" style="display:none;">
        当前已关闭 <strong>群岛管理后台 (QUASAR_ENABLE_ADMIN=false)</strong>，此处配置可全部跳过；原有密钥不会被删除。
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3 class="card-title card-title-row">${svgIcon('lock', 14)}<span>管理员密码哈希、会话密钥与 TOTP 2FA 生成器</span></h3><p class="card-sub">生成后将随保存自动写入 .env（绝不写入 wrangler.toml）</p></div>
          <span class="pill" id="pill-admin-secret">检测中...</span>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="field"><label>设置新管理员密码（仅本地计算哈希，不落盘明文）</label><input type="password" id="in-new-pw" placeholder="至少 8 位，建议含大小写+数字+符号" /></div>
          <div class="field"><label>生成的 PBKDF2 哈希 <span class="key-tag">ADMIN_PASSWORD_HASH</span></label><input id="in-pw-hash" readonly placeholder="点击下方按钮生成（或留空保留原值）" /></div>
          <div class="field"><label>256-bit 会话密钥 <span class="key-tag">ADMIN_SESSION_SECRET</span></label><input id="in-sess-sec" readonly placeholder="点击下方按钮生成" /></div>
          <div class="field"><label>TOTP 2FA 密钥（可选） <span class="key-tag">ADMIN_TOTP_SECRET</span></label><input id="in-totp-sec" readonly placeholder="点击生成 160-bit Base32 密钥" /></div>
        </div>
        <div class="btn-row">
          <button class="btn-secondary" id="btn-gen-pw">${svgIcon('zap', 14)}<span>生成 PBKDF2 哈希 + 会话密钥</span></button>
          <button class="btn-secondary" id="btn-gen-totp">${svgIcon('key', 14)}<span>额外生成 TOTP 2FA 密钥</span></button>
        </div>
        <div id="totp-uri-box" style="display:none;margin-top:14px;padding:14px;border:1px solid rgba(255,255,255,0.12);background:var(--tile);">
          <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;">
            <div id="totp-qr-wrap" style="padding:8px;background:#ffffff;border:1px solid rgba(255,255,255,0.2);line-height:0;flex-shrink:0;"></div>
            <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:8px;">
              <div style="font-size:12px;font-weight:600;color:#fff;">使用验证器 App 扫描二维码（Google Authenticator / 1Password / Apple 密码）</div>
              <div style="font-size:11.5px;color:var(--muted);">纯本地离线生成 ISO/IEC 18004 二维码，不经过任何外部服务器。</div>
              <div class="kv-row" style="margin:0;"><span class="kv-val" id="totp-uri-text"></span><button class="btn-copy" data-copy-el="totp-uri-text">复制 URI</button></div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('gitBranch', 14)}<span>GitHub 远端内容存储 & 免密登录（可选）</span></h3><p class="card-sub">Cloudflare Workers 无本地磁盘，在线写文章/改 config.ts 需填写 GitHub 仓库与 PAT</p></div></div>
        <div class="form-grid">
          <div class="field"><label>GitHub 仓库 <span class="key-tag">GITHUB_REPO</span></label><input id="in-gh-repo" placeholder="owner/repo" /></div>
          <div class="field"><label>目标分支 <span class="key-tag">GITHUB_BRANCH</span></label><input id="in-gh-branch" placeholder="main" /></div>
          <div class="field"><label>GitHub PAT 令牌 <span class="key-tag">GITHUB_TOKEN (Secret)</span></label><input type="password" id="in-gh-token" placeholder="留空保持原值" /></div>
          <div class="field"><label>Google OAuth Client ID <span class="key-tag">GOOGLE_OAUTH_CLIENT_ID</span></label><input id="in-g-client" placeholder="可选" /></div>
          <div class="field"><label>Google 邮箱白名单 <span class="key-tag">ADMIN_GOOGLE_EMAILS</span></label><input type="password" id="in-g-emails" placeholder="逗号分隔，留空保持原值" /></div>
          <div class="field" id="field-cf-team"><label>CF Access 团队域名 <span class="key-tag">CF_ACCESS_TEAM_DOMAIN</span></label><input id="in-cf-team" placeholder="https://xxx.cloudflareaccess.com" /></div>
          <div class="field" id="field-cf-aud"><label>CF Access AUD Tag <span class="key-tag">CF_ACCESS_AUD</span></label><input id="in-cf-aud" placeholder="可选" /></div>
        </div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="engine">← 上一步</button>
        <button class="btn-primary" data-next="deploy">下一步：落盘与部署 →</button>
      </div>
    </section>

    <!-- TAB CSP: 全站 CSP 安全策略与白名单 -->
    <section class="tab-panel centered-panel" id="panel-csp">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step · Content Security Policy</div>
          <h1 class="page-title">CSP 安全策略与白名单</h1>
          <p class="page-desc">默认启用严格策略（Strict），阻断未授权第三方脚本与内嵌帧；可按需添加放行域名或切换宽松模式，部署后亦可通过 <code>npm run csp</code> 或后台「安全态势」随时调整。</p>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('lock', 14)}<span>选择前台 CSP 防护等级</span></h3><p class="card-sub">保存后将同步写入 src/lib/csp-defaults.json 与 public/_headers</p></div></div>
        <div class="mode-grid" id="gui-csp-mode-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
          <div class="mode-card selected" data-gui-csp-mode="strict">
            <div class="mode-top"><span class="mode-title">严格策略（Strict · 默认）</span><span class="pill green" style="font-size:10px;padding:2px 7px;">推荐</span></div>
            <p class="mode-desc">仅放行本站、字体、R2 域名与下方显式白名单，默认阻断未授权外部脚本与 iframe。</p>
          </div>
          <div class="mode-card" data-gui-csp-mode="relaxed">
            <div class="mode-top"><span class="mode-title">宽松策略（Relaxed）</span><span class="pill amber" style="font-size:10px;padding:2px 7px;">兼容</span></div>
            <p class="mode-desc">放行全部 HTTPS 第三方资源，适合频繁使用外链评论、统计脚本或视频嵌入的场景。</p>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('shield', 14)}<span>自定义白名单域名（选填）</span></h3><p class="card-sub">支持 https://cdn.example.com 或 *.example.com；R2 公开域名会自动放行</p></div></div>
        <div class="form-grid" style="grid-template-columns:1.5fr 0.9fr 1fr auto;align-items:end;">
          <div class="field"><label>放行域名 <span class="key-tag">Origin</span></label><input id="gui-csp-origin" placeholder="https://cdn.example.com" /></div>
          <div class="field"><label>指令范围</label><select id="gui-csp-scope" style="height:36px;padding:0 10px;background:var(--tile);border:1px solid var(--border);color:#fff;border-radius:4px;font-size:12.5px;">
            <option value="all">全部指令</option>
            <option value="script,connect">脚本 + 连接</option>
            <option value="img,media">图片 + 媒体</option>
            <option value="script">仅脚本</option>
            <option value="frame">仅嵌入</option>
            <option value="style,font">样式 + 字体</option>
          </select></div>
          <div class="field"><label>备注（选填）</label><input id="gui-csp-note" placeholder="如：评论 / 统计" /></div>
          <button type="button" class="btn-secondary" id="gui-csp-add" style="height:36px;white-space:nowrap;">+ 添加</button>
        </div>
        <div id="gui-csp-list" style="display:flex;flex-direction:column;gap:8px;margin-top:12px;"></div>
        <div style="margin-top:14px;">
          <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">预览生成的 Content-Security-Policy 响应头：</div>
          <pre id="gui-csp-preview" style="margin:0;padding:10px 12px;background:#050608;border:1px solid var(--border);border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#cbd5e1;white-space:pre-wrap;word-break:break-all;line-height:1.55;"></pre>
        </div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="admin">← 上一步</button>
        <button class="btn-primary" data-next="deploy">下一步：落盘与部署 →</button>
      </div>
    </section>

    <!-- TAB 5: 落盘与部署 -->
    <section class="tab-panel centered-panel" id="panel-deploy">
      <div class="page-header">
        <div>
          <div class="page-eyebrow">Step 05 · Apply & Cloudflare Guide</div>
          <h1 class="page-title">保存配置与 Cloudflare 落点清单</h1>
          <p class="page-desc">点击下方保存即可无损写入本地 .env；Cloudflare 模式支持自动同步非敏感项至 wrangler.toml [vars]。</p>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3 class="card-title card-title-row">${svgIcon('save', 14)}<span>一键写入本地配置文件</span></h3><p class="card-sub">已有且未修改的机密字段会自动保留，不会被清空</p></div>
        </div>
        <div class="toggle-row" id="wrangler-sync-row" style="margin-bottom:12px;">
          <div class="toggle-info">
            <h4 id="wrangler-sync-title">自动创建 / 同步 wrangler.toml [vars]</h4>
            <p id="wrangler-sync-desc">无损写入 QUASAR_*、R2 域名、GITHUB_REPO 等非敏感明文变量，绝不写入密码或 Token。</p>
          </div>
          <label class="switch"><input type="checkbox" id="sw-sync-wrangler" checked /><span class="slider"></span></label>
        </div>
        <div id="wrangler-create-box" style="display:none;margin-bottom:16px;padding:14px 16px;border:1px solid rgba(255,255,255,0.1);background:var(--tile);">
          <div style="font-size:11.5px;color:var(--muted);margin-bottom:10px;">未检测到 <code style="color:#fff;">wrangler.toml</code>，保存时将按以下参数自动生成标准 Cloudflare Workers 配置（若 Step 03 已填 R2 存储桶将自动写入 MEDIA_BUCKET 绑定）：</div>
          <div class="form-grid">
            <div class="field"><label>Worker 项目名称 <span class="key-tag">name</span></label><input id="in-wrangler-name" placeholder="quasar-blog" value="quasar-blog" /></div>
            <div class="field"><label>SESSION KV Namespace ID <span class="key-tag">可选</span></label><input id="in-wrangler-kv" placeholder="留空则生成注释占位，可在 Dashboard 绑定" /></div>
          </div>
        </div>
        <div class="btn-row">
          <button class="btn-primary" id="btn-save">${svgIcon('save', 14)}<span>保存全部配置到 .env</span></button>
          <button class="btn-secondary" id="btn-export-pdf">${svgIcon('fileText', 14)}<span>导出 PDF 手册</span></button>
          <button class="btn-secondary" id="btn-export-md">${svgIcon('fileCode', 14)}<span>导出 Markdown (.md)</span></button>
          <span id="save-status" style="font-size:12.5px;color:var(--muted);"></span>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('terminal', 14)}<span>当前模式常用命令速查</span></h3><p class="card-sub">直接点击右侧按钮复制到终端运行</p></div></div>
        <div id="cmd-list"></div>
      </div>

      <div class="card" id="cf-guide-card">
        <div class="card-head"><div><h3 class="card-title card-title-row">${svgIcon('cloud', 14)}<span>Cloudflare 4 大区域环境变量落点清单</span></h3><p class="card-sub">严格区分 Runtime Text、Runtime Secret、Build Variables 与 Bindings</p></div></div>
        <div id="cf-guide-body"></div>
      </div>

      <div class="footer-nav">
        <button class="btn-secondary" data-next="admin">← 上一步</button>
        <button class="btn-secondary" id="btn-save-bottom">${svgIcon('save', 14)}<span>再次保存</span></button>
      </div>
    </section>
  </main>
</div>

<div class="toast" id="toast"></div>

<script>
const TOKEN = ${JSON.stringify(token)};
const UI_ICONS = ${JSON.stringify(SVG_ICONS)};
function ico(name, size = 18) {
  const b = UI_ICONS[name] || UI_ICONS.quasar;
  return \`<svg class="ui-ico" width="\${size}" height="\${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\${b}</svg>\`;
}
const MODES = [
  { id: 'cloudflare', target: 'cloudflare', name: 'Cloudflare 纯云模式', badge: 'CF Workers', desc: 'Workers + KV + D1 + R2 + Edge Cache 全边缘托管，全球低延迟。', build: 'npm run build:cf', run: 'npx wrangler deploy' },
  { id: 'local-heavy', target: 'node', icon: 'database', name: '本地重量级 (LMDB + SQLite)', badge: 'VPS 推荐', desc: '对标 KV 的 LMDB 内存映射引擎 + 对标 D1 的 SQLite WAL 持久化库。', build: 'npm run build:node', run: 'npm run start:heavy' },
  { id: 'node-memory', target: 'node', icon: 'cpu', name: '纯 Node.js 内存加速型', badge: '默认轻量', desc: '零原生依赖，进程内 LRU + TTL 极速缓存（带轻量异步落盘）。', build: 'npm run build:node', run: 'npm run start:memory' },
  { id: 'no-cache', target: 'node', icon: 'wind', name: '无缓存直读型', badge: '极低内存', desc: '跳过内容与遥测缓存层，极低内存占用（鉴权状态正常保留）。', build: 'npm run build:node', run: 'npm run start:nocache' },
  { id: 'ssg', target: 'ssg', icon: 'fileCode', name: '纯 SSG 静态站模式', badge: '零服务端', desc: '默认保留离线 3D 地球，关闭 SSR 依赖部件，输出纯静态 dist/。', build: 'npm run build:ssg', run: '将 dist/ 部署至 GitHub Pages / CF Pages / Netlify / Nginx' },
];

let state = {
  deployScope: 'local',
  cloudProvider: 'cloudflare',
  localKind: 'ssr',
  mode: 'node-memory',
  deployTarget: 'node',
  envExists: false,
  envMtime: 0,
  wranglerExists: false,
  secretPresent: {},
  secretRevealMode: 'idle',
  revealedSecrets: {},
  visitedTabs: new Set(['hello']),
  currentTab: 'hello',
  savedThisSession: false,
  syncedKeys: [],
};

const $ = (id) => document.getElementById(id);

function showToast(msg, isErr = false) {
  const el = $('toast');
  el.textContent = msg;
  el.style.borderColor = isErr ? 'rgba(248,113,113,0.55)' : 'rgba(52,211,153,0.45)';
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => showToast('已复制到剪贴板')).catch(() => showToast('复制失败，请手动选中复制', true));
}

function playChapterChoreography(panel) {
  if (!panel) return;
  panel.classList.remove('oobe-animating');
  panel.querySelectorAll('.oobe-body-item, .oobe-footer-item').forEach((el) => {
    el.classList.remove('oobe-body-item', 'oobe-footer-item');
    el.style.removeProperty('--oobe-delay');
    el.style.removeProperty('--oobe-footer-delay');
  });

  // 收集正文区块（面包屑、提示条、卡片、状态瓷砖），在提示语之后依次错峰浮现
  const bodyItems = Array.from(panel.querySelectorAll(':scope > .wizard-crumb, :scope > .notice, :scope > .card, .hello-status-grid'))
    .filter((el) => el.style.display !== 'none');
  const baseBodyDelay = panel.id === 'panel-hello' ? 0.34 : 0.36;
  bodyItems.forEach((el, i) => {
    el.classList.add('oobe-body-item');
    el.style.setProperty('--oobe-delay', (baseBodyDelay + i * 0.09).toFixed(2) + 's');
  });

  // 操作按钮区在卡片与表单之后最后呈现
  const footerItems = Array.from(panel.querySelectorAll(':scope > .footer-nav, .hello-cta-row'));
  const footerDelay = baseBodyDelay + Math.max(1, bodyItems.length) * 0.09 + 0.08;
  footerItems.forEach((el) => {
    el.classList.add('oobe-footer-item');
    el.style.setProperty('--oobe-footer-delay', footerDelay.toFixed(2) + 's');
  });

  void panel.offsetWidth;
  panel.classList.add('oobe-animating');
}

function switchTab(tabId) {
  state.currentTab = tabId;
  state.visitedTabs.add(tabId);
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  let activePanel = null;
  document.querySelectorAll('.tab-panel').forEach((p) => {
    const isAct = p.id === 'panel-' + tabId;
    p.classList.toggle('active', isAct);
    if (isAct) activePanel = p;
  });
  const { steps } = getVisibleSteps();
  const idx = steps.findIndex((s) => s.id === tabId);
  const pct = idx >= 0 ? Math.round(((idx + 1) / steps.length) * 100) : 10;
  if ($('chapter-progress-bar')) $('chapter-progress-bar').style.width = pct + '%';
  document.querySelector('.main')?.scrollTo({ top: 0, behavior: 'smooth' });
  if (tabId !== 'deploy' && state.secretRevealMode === 'shown') {
    state.revealedSecrets = {};
    state.secretRevealMode = 'consumed';
  }
  if (tabId === 'deploy') renderDeployTab();
  updateNavDots();
  playChapterChoreography(activePanel);
}

function deriveWizardFromEnv(mode, deployTarget) {
  if (deployTarget === 'cloudflare' || mode === 'cloudflare') {
    state.deployScope = 'cloud';
    state.cloudProvider = 'cloudflare';
  } else if (mode === 'local-heavy' || mode === 'node-memory') {
    state.deployScope = 'local';
    state.localKind = 'ssr';
  } else if (mode === 'ssg') {
    state.deployScope = 'cloud';
    state.cloudProvider = 'other';
  } else {
    state.deployScope = 'local';
    state.localKind = 'ssr';
  }
}

function reconcileModeFromWizard() {
  if (state.deployScope === 'cloud') {
    if (state.cloudProvider === 'cloudflare') {
      state.deployTarget = 'cloudflare';
      if (!['cloudflare', 'no-cache', 'ssg'].includes(state.mode)) state.mode = 'cloudflare';
    } else {
      if (!['ssg', 'no-cache'].includes(state.mode)) state.mode = 'ssg';
      state.deployTarget = state.mode === 'ssg' ? 'ssg' : 'node';
    }
  } else {
    if (state.localKind === 'ssg') {
      state.mode = 'ssg';
      state.deployTarget = 'ssg';
    } else {
      state.deployTarget = 'node';
      if (!['local-heavy', 'node-memory', 'no-cache'].includes(state.mode)) state.mode = 'node-memory';
    }
  }
}

function renderModeWizard() {
  // 1) 部署位置：上云 vs 本地
  const scopeGrid = $('scope-grid');
  if (scopeGrid) {
    const scopes = [
      { id: 'cloud', icon: 'cloud', name: '上云部署', badge: 'Cloud', desc: '部署至 Cloudflare 全球边缘网络，或 GitHub Pages / Vercel / Netlify / 通用云容器等托管平台。', meta: 'Cloudflare · Other Cloud' },
      { id: 'local', icon: 'monitor', name: '本地运行 / 自托管', badge: 'Local', desc: '在本地电脑、家庭实验室或独立 VPS 运行，支持 Node.js SSR 多引擎或纯静态构建预览。', meta: 'Node.js SSR · Local SSG' },
    ];
    scopeGrid.innerHTML = scopes.map((s) => {
      const sel = state.deployScope === s.id ? 'selected' : '';
      return \`<button type="button" class="mode-card \${sel}" data-scope="\${s.id}">
        <span class="mode-icon-box">\${ico(s.icon, 18)}</span>
        <div class="mode-top"><span class="mode-name">\${s.name}</span><span class="mode-badge">\${s.badge}</span></div>
        <p class="mode-desc">\${s.desc}</p>
        <div class="mode-meta">\${s.meta}</div>
      </button>\`;
    }).join('');
    scopeGrid.querySelectorAll('[data-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.deployScope = btn.dataset.scope;
        reconcileModeFromWizard();
        applyModeConstraints();
        renderModeWizard();
        refreshDynamicViews();
      });
    });
  }

  // 2) 分支选择：上云 -> Cloudflare / Other；本地 -> SSR / SSG
  const branchGrid = $('branch-grid');
  const isCloud = state.deployScope === 'cloud';
  if ($('cloud-roadmap-notice')) $('cloud-roadmap-notice').style.display = isCloud ? 'block' : 'none';
  if ($('branch-crumb')) {
    $('branch-crumb').innerHTML = \`当前路径 <span class="sep">/</span> <strong>\${isCloud ? '上云部署' : '本地运行'}</strong>\`;
  }
  if ($('branch-page-title')) {
    $('branch-page-title').textContent = isCloud ? '选择云端托管平台' : '选择本地渲染形态';
  }
  if ($('branch-page-desc')) {
    $('branch-page-desc').textContent = isCloud
      ? 'Cloudflare 支持边缘缓存、无缓存直读与纯静态三种模式（可选 KV / R2 / D1）；其他云平台支持纯 SSG 与无缓存直读。'
      : '选择 SSR 动态服务将进入本地三种缓存引擎选择；选择 SSG 纯静态将直接跳过引擎配置进入动态部件。';
  }
  if (branchGrid) {
    const branches = isCloud
      ? [
          { id: 'cloudflare', icon: 'zap', name: 'Cloudflare', badge: 'CF Edge', desc: '支持 Workers 边缘缓存、无缓存直读与 Pages 纯静态三种形态，自由开关 KV / R2 / D1 绑定。', meta: '下一步：3 种 Cloudflare 模式' },
          { id: 'other', icon: 'globe', name: '其他云平台（Other）', badge: 'Other Cloud', desc: 'GitHub Pages / Vercel / Netlify / Docker / 通用 PaaS，支持纯 SSG 静态站或无缓存直读型 SSR。', meta: '下一步：纯 SSG / 无缓存直读' },
        ]
      : [
          { id: 'ssr', icon: 'server', name: 'SSR 动态服务', badge: 'Node.js SSR', desc: '完整启用本地服务端渲染、管理后台、云相册与遥测，支持三种本地缓存引擎。', meta: '下一步：3 种本地 SSR 引擎' },
          { id: 'ssg', icon: 'fileCode', name: 'SSG 纯静态站', badge: 'Static Build', desc: '零服务端适配器，默认保留离线 3D 地球，输出纯静态 dist/（自动跳过引擎选择）。', meta: '下一步：直接进入动态部件' },
        ];
    const currentBranch = isCloud ? state.cloudProvider : state.localKind;
    branchGrid.innerHTML = branches.map((b) => {
      const sel = currentBranch === b.id ? 'selected' : '';
      return \`<button type="button" class="mode-card \${sel}" data-branch="\${b.id}">
        <span class="mode-icon-box">\${ico(b.icon, 18)}</span>
        <div class="mode-top"><span class="mode-name">\${b.name}</span><span class="mode-badge">\${b.badge}</span></div>
        <p class="mode-desc">\${b.desc}</p>
        <div class="mode-meta">\${b.meta}</div>
      </button>\`;
    }).join('');
    branchGrid.querySelectorAll('[data-branch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isCloud) state.cloudProvider = btn.dataset.branch;
        else state.localKind = btn.dataset.branch;
        reconcileModeFromWizard();
        applyModeConstraints();
        renderModeWizard();
        refreshDynamicViews();
      });
    });
  }

  // 3) 具体运行模式（仅 CF 3种 / Other 2种 / 本地 SSR 3种）
  const modeGrid = $('mode-grid');
  let modeOpts = [];
  let crumbHtml = '';
  let titleText = '选择运行与缓存模式';
  let descText = '';

  if (isCloud && state.cloudProvider === 'cloudflare') {
    crumbHtml = '当前路径 <span class="sep">/</span> <strong>上云部署</strong> <span class="sep">→</span> <strong>Cloudflare</strong>';
    titleText = '选择 Cloudflare 运行模式';
    descText = 'Cloudflare 原生支持以下 3 种运行形态，后续章节可继续按需开关 KV / R2 / D1。';
    modeOpts = [
      { id: 'cloudflare', target: 'cloudflare', icon: 'zap', name: 'Cloudflare 边缘缓存模式', badge: 'CF Edge Cache', desc: 'Workers + KV + D1 + R2 + Edge Cache 全边缘托管，全球低延迟缓存加速。', build: 'npm run build:cf' },
      { id: 'no-cache', target: 'cloudflare', icon: 'wind', name: '无缓存直读型（CF Workers）', badge: 'CF No-Cache', desc: '使用 Cloudflare Workers 边缘运行时，跳过内容与遥测缓存层直读上游，可自由勾选 KV / R2 / D1。', build: 'npm run build:cf' },
      { id: 'ssg', target: 'cloudflare', icon: 'fileCode', name: '纯 SSG 静态站（CF Pages / Assets）', badge: 'CF Static', desc: '100% 纯静态 dist/，零 Workers SSR，默认保留离线 3D 地球，仍可按需启用 R2 外链/同步。', build: 'npm run build:ssg' },
    ];
  } else if (isCloud && state.cloudProvider === 'other') {
    crumbHtml = '当前路径 <span class="sep">/</span> <strong>上云部署</strong> <span class="sep">→</span> <strong>其他云平台</strong>';
    titleText = '选择通用云端运行模式';
    descText = '非 Cloudflare 云端平台推荐以下 2 种零绑定架构（不含 R2 与 CF 边缘依赖）。';
    modeOpts = [
      { id: 'ssg', target: 'ssg', name: '纯 SSG 静态站模式', badge: 'Static', desc: '默认保留离线 3D 地球，零服务端、零 R2、零后台，适用 GitHub Pages / Vercel / Netlify / Nginx。', build: 'npm run build:ssg' },
      { id: 'no-cache', target: 'node', icon: 'wind', name: '无缓存直读型 SSR', badge: 'No-Cache SSR', desc: '跳过内容与遥测缓存层，极低内存占用（鉴权状态正常保留），适用容器 / PaaS / 通用云主机。', build: 'npm run build:node' },
    ];
  } else {
    crumbHtml = '当前路径 <span class="sep">/</span> <strong>本地运行</strong> <span class="sep">→</span> <strong>SSR 动态服务</strong>';
    titleText = '选择本地 Node.js SSR 引擎';
    descText = '本地 SSR 支持以下 3 种缓存与存储引擎，按机器内存与持久化需求任选其一。';
    modeOpts = [
      { id: 'local-heavy', target: 'node', name: '本地重量级 (LMDB + SQLite)', badge: 'VPS / 本地推荐', desc: '对标 KV 的 LMDB 内存映射引擎 + 对标 D1 的 SQLite WAL 持久化库。', build: 'npm run build:node' },
      { id: 'node-memory', target: 'node', name: '纯 Node.js 内存加速型', badge: '默认轻量', desc: '零原生依赖，进程内 LRU + TTL 极速缓存（带轻量异步落盘）。', build: 'npm run build:node' },
      { id: 'no-cache', target: 'node', name: '无缓存直读型', badge: '极低内存', desc: '跳过内容与遥测缓存层，极低内存占用（鉴权状态正常保留）。', build: 'npm run build:node' },
    ];
  }

  if ($('engine-mode-crumb')) $('engine-mode-crumb').innerHTML = crumbHtml;
  if ($('engine-mode-title')) $('engine-mode-title').textContent = titleText;
  if ($('engine-mode-desc')) $('engine-mode-desc').textContent = descText;
  if (modeGrid) {
    modeGrid.innerHTML = modeOpts.map((m) => {
      const sel = state.mode === m.id ? 'selected' : '';
      return \`<button type="button" class="mode-card \${sel}" data-mode="\${m.id}" data-target="\${m.target}">
        <span class="mode-icon-box">\${ico(m.icon, 18)}</span>
        <div class="mode-top"><span class="mode-name">\${m.name}</span><span class="mode-badge">\${m.badge}</span></div>
        <p class="mode-desc">\${m.desc}</p>
        <div class="mode-meta">\${m.build}</div>
      </button>\`;
    }).join('');
    modeGrid.querySelectorAll('.mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        state.deployTarget = btn.dataset.target;
        applyModeConstraints();
        renderModeWizard();
        refreshDynamicViews();
      });
    });
  }
}

function applyModeConstraints() {
  const isSsg = state.mode === 'ssg';
  $('ssg-lock-notice').style.display = isSsg ? 'block' : 'none';
  $('sw-earth').checked = isSsg ? true : $('sw-earth').checked;
  $('sw-earth').disabled = isSsg;
  $('sw-albums').disabled = isSsg;
  $('sw-telemetry').disabled = isSsg;
  $('sw-admin').disabled = isSsg;
  if (isSsg) {
    $('sw-albums').checked = false;
    $('sw-telemetry').checked = false;
    $('sw-admin').checked = false;
  }
}

function getVisibleSteps() {
  const isCf = state.deployTarget === 'cloudflare';
  const isSsg = state.mode === 'ssg';
  const albumsOn = $('sw-albums').checked;
  const adminOn = !isSsg && $('sw-admin').checked;
  const useR2 = isCf && $('sw-cf-r2').checked;
  const useKv = isCf && !isSsg && $('sw-cf-kv').checked;
  const useD1 = isCf && !isSsg && $('sw-cf-d1').checked;
  const showEngine = isCf || state.mode === 'local-heavy' || state.mode === 'node-memory';

  const isCloud = state.deployScope === 'cloud';
  const showModeEngine = !(state.deployScope === 'local' && state.localKind === 'ssg');
  const steps = [
    { id: 'hello', label: 'Hello' },
    { id: 'site-brand', label: '站点品牌' },
    { id: 'site-bio', label: '博主名片' },
    { id: 'site-widgets', label: '地球与相册' },
    { id: 'mode-scope', label: '部署位置' },
    { id: 'mode-branch', label: isCloud ? '云端平台' : '本地形态' },
  ];
  if (showModeEngine) {
    steps.push({ id: 'mode-engine', label: '运行模式' });
  }
  steps.push({ id: 'features', label: '动态部件' });
  if (showEngine) {
    steps.push({
      id: 'engine',
      label: isCf ? (isSsg ? 'Cloudflare R2' : 'CF 资源与 R2') : (state.mode === 'local-heavy' ? '本地存储引擎' : '内存缓存参数'),
    });
  }
  if (adminOn) {
    steps.push({ id: 'admin', label: '后台与安全' });
  }
  steps.push({ id: 'csp', label: 'CSP 安全策略' });
  steps.push({ id: 'deploy', label: '落盘与部署' });
  return { steps, isCf, isSsg, albumsOn, adminOn, showR2: isCf, useR2, useKv, useD1, showEngine };
}

function refreshDynamicViews() {
  const m = MODES.find((x) => x.id === state.mode) || MODES[2];
  const { steps, isCf, adminOn, showR2 } = getVisibleSteps();
  const visibleMap = new Map(steps.map((s, idx) => [s.id, { ...s, num: idx + 1 }]));

  // 动态显示/隐藏侧边栏步骤并自动重新编号 01 / 02 / 03...
  document.querySelector('.main')?.addEventListener('input', () => updateNavDots());
document.querySelector('.main')?.addEventListener('change', () => updateNavDots());
document.querySelectorAll('.nav-btn').forEach((btn) => {
    const info = visibleMap.get(btn.dataset.tab);
    btn.style.display = info ? 'flex' : 'none';
    if (info) {
      const numEl = btn.querySelector('.step-num');
      if (numEl) numEl.textContent = String(info.num - 1).padStart(2, '0');
    }
  });
  if ($('nav-label-branch') && visibleMap.has('mode-branch')) {
    $('nav-label-branch').textContent = visibleMap.get('mode-branch').label;
  }
  if ($('nav-label-engine') && visibleMap.has('engine')) {
    $('nav-label-engine').textContent = visibleMap.get('engine').label;
  }

  // 动态更新每个可见面板的 Step 编号与「上一步 / 下一步」按钮跳转目标
  const totalChapters = Math.max(1, steps.length - 1);
  const totalStr = String(totalChapters).padStart(2, '0');
  steps.forEach((s, idx) => {
    const panel = $('panel-' + s.id);
    if (!panel) return;
    const eyebrow = panel.querySelector('.page-eyebrow');
    if (eyebrow && idx > 0) {
      const suffix = eyebrow.textContent.includes('·') ? eyebrow.textContent.split('·').slice(1).join('·').trim() : s.label;
      eyebrow.textContent = \`Chapter \${String(idx).padStart(2, '0')} / \${totalStr} · \${suffix}\`;
    }
    const prevBtn = panel.querySelector('.footer-nav .btn-secondary[data-next]');
    if (prevBtn && idx > 0) {
      prevBtn.dataset.next = steps[idx - 1].id;
      prevBtn.textContent = \`← 上一步：\${steps[idx - 1].label}\`;
    }
    const nextBtn = panel.querySelector('.footer-nav .btn-primary[data-next]');
    if (nextBtn && idx < steps.length - 1) {
      nextBtn.dataset.next = steps[idx + 1].id;
      nextBtn.textContent = \`下一步：\${steps[idx + 1].label} →\`;
    }
  });

  // 若当前激活的 Tab 已被隐藏，自动切回最后一个可见前置步骤
  const activePanel = document.querySelector('.tab-panel.active');
  const activeTabId = activePanel ? activePanel.id.replace('panel-', '') : 'hello';
  if (!visibleMap.has(activeTabId)) {
    switchTab('features');
  }

  // 按模式与部件精准控制表单卡片显隐（Cloudflare 始终显示 R2 并可开关 KV/R2/D1；非 Cloudflare 隐藏）
  const { isSsg, useR2, useKv, useD1 } = getVisibleSteps();
  $('card-local-heavy').style.display = state.mode === 'local-heavy' ? 'block' : 'none';
  $('card-node-memory').style.display = state.mode === 'node-memory' ? 'block' : 'none';
  $('card-cf-bindings').style.display = isCf && !isSsg ? 'block' : 'none';
  $('field-cf-kv-id').style.display = useKv ? 'flex' : 'none';
  $('field-cf-d1-name').style.display = useD1 ? 'flex' : 'none';
  $('field-cf-d1-id').style.display = useD1 ? 'flex' : 'none';
  $('cf-bindings-fields').style.display = useKv || useD1 ? 'grid' : 'none';
  $('card-r2').style.display = isCf ? 'block' : 'none';
  $('r2-fields-wrap').style.display = useR2 ? 'block' : 'none';
  $('r2-disabled-hint').style.display = useR2 ? 'none' : 'block';
  if ($('engine-page-title')) {
    $('engine-page-title').textContent = isCf
      ? 'Cloudflare R2 媒体与构建期同步参数'
      : (state.mode === 'local-heavy' ? '本地重量级存储路径（LMDB + SQLite）' : '进程内 LRU 内存缓存参数');
  }
  if ($('engine-page-desc')) {
    $('engine-page-desc').textContent = isCf
      ? '配置 R2 公共域名与可选构建期 sync-r2.mjs 上传凭证（可全部留空）。'
      : '非 Cloudflare 模式无需 R2 媒体配置，仅展示当前引擎专属参数（可留空使用默认值）。';
  }
  $('admin-off-notice').style.display = adminOn ? 'none' : 'block';
  if ($('field-cf-team')) $('field-cf-team').style.display = isCf ? 'flex' : 'none';
  if ($('field-cf-aud')) $('field-cf-aud').style.display = isCf ? 'flex' : 'none';

  const pills = [
    \`<span class="pill cyan">\${m.badge}</span>\`,
    state.envExists ? '<span class="pill ok">.env 就绪</span>' : '<span class="pill amber">待生成 .env</span>',
    state.wranglerExists ? '<span class="pill ok">wrangler.toml</span>' : (isCf ? '<span class="pill amber">待生成 wrangler.toml</span>' : ''),
  ].filter(Boolean).join('');
  $('sidebar-pills').innerHTML = pills;
  if ($('hello-st-config')) $('hello-st-config').textContent = state.configExists ? '✔ 已检测到配置文件' : '○ 尚未检测到文件';
  if ($('hello-st-env')) $('hello-st-env').textContent = state.envExists ? '✔ 已存在（无损合并）' : '○ 首次保存时自动生成';
  if ($('hello-st-wrangler')) $('hello-st-wrangler').textContent = state.wranglerExists ? '✔ 已存在（无损同步）' : (isCf ? '○ Cloudflare 模式自动生成' : '— 非 CF 模式无需配置');
  if ($('config-missing-notice')) $('config-missing-notice').style.display = state.configExists ? 'none' : 'block';

  const hasPw = Boolean($('in-pw-hash').value.trim() || state.secretPresent.ADMIN_PASSWORD_HASH);
  $('pill-admin-secret').className = 'pill ' + (hasPw ? 'ok' : 'amber');
  $('pill-admin-secret').textContent = hasPw ? '✔ 已配置管理员密码' : '⚠ 尚未配置管理员密码';
  updateNavDots();
}

function isStepComplete(tabId) {
  if (!state.visitedTabs.has(tabId)) return false;
  const val = (id) => String($(id)?.value ?? '').trim();
  const { isCf, adminOn, useR2 } = getVisibleSteps();
  switch (tabId) {
    case 'hello':
      return state.visitedTabs.size > 1;
    case 'site-brand':
      return Boolean(val('cfg-title') && val('cfg-logo') && val('cfg-site-url'));
    case 'site-bio':
      return Boolean(val('cfg-author') && val('cfg-bio-header') && val('cfg-bio-title'));
    case 'site-widgets':
      return Boolean(val('cfg-earth-city') && val('cfg-earth-lat') !== '' && val('cfg-earth-lng') !== '');
    case 'mode-scope':
      return state.deployScope === 'cloud' || state.deployScope === 'local';
    case 'mode-branch':
      return state.deployScope === 'cloud'
        ? (state.cloudProvider === 'cloudflare' || state.cloudProvider === 'other')
        : (state.localKind === 'ssr' || state.localKind === 'ssg');
    case 'mode-engine':
      return Boolean(state.mode);
    case 'features':
      return true;
    case 'engine':
      if (state.mode === 'local-heavy') return Boolean(val('in-lmdb') && val('in-sqlite'));
      if (state.mode === 'node-memory') return Boolean(val('in-mem-max'));
      if (isCf) {
        if (!useR2) return true;
        return Boolean(val('in-r2-url') || val('in-r2-bucket'));
      }
      return true;
    case 'admin': {
      if (!adminOn) return true;
      const hasPw = Boolean(val('in-pw-hash') || state.secretPresent.ADMIN_PASSWORD_HASH);
      const hasSess = Boolean(val('in-sess-sec') || state.secretPresent.ADMIN_SESSION_SECRET);
      if (!hasPw || !hasSess) return false;
      if (isCf) {
        const hasGhRepo = Boolean(val('in-gh-repo'));
        const hasGhTok = Boolean(val('in-gh-token') || state.secretPresent.GITHUB_TOKEN);
        if (!hasGhRepo || !hasGhTok) return false;
      }
      return true;
    }
    case 'csp':
      return Boolean(state.cspPolicy && (state.cspPolicy.mode === 'strict' || state.cspPolicy.mode === 'relaxed'));
    case 'deploy':
      return Boolean(state.savedThisSession);
    default:
      return false;
  }
}

function updateNavDots() {
  document.querySelectorAll('.nav-dot[data-dot]').forEach((el) => {
    const id = el.dataset.dot;
    el.classList.toggle('ok', isStepComplete(id));
  });
}

function collectPayload() {
  const m = MODES.find((x) => x.id === state.mode) || MODES[2];
  const { isCf, adminOn, useR2 } = getVisibleSteps();
  const payload = {
    QUASAR_RUNTIME_MODE: state.mode,
    QUASAR_DEPLOY_TARGET: state.deployTarget || m.target,
    QUASAR_ENABLE_DYNAMIC_EARTH: String($('sw-earth').checked),
    QUASAR_ENABLE_ALBUMS: String($('sw-albums').checked),
    QUASAR_ENABLE_EARTH_TELEMETRY: String($('sw-telemetry').checked),
    QUASAR_ENABLE_ADMIN: String(adminOn),
  };
  const opt = (key, id) => { const v = $(id).value.trim(); if (v) payload[key] = v; };
  if (state.mode === 'local-heavy') {
    opt('QUASAR_LMDB_PATH', 'in-lmdb');
    opt('QUASAR_SQLITE_PATH', 'in-sqlite');
  }
  if (state.mode === 'node-memory') opt('QUASAR_MEM_CACHE_MAX_ITEMS', 'in-mem-max');
  if (useR2) {
    const r2Url = $('in-r2-url').value.trim();
    if (r2Url) { payload.PUBLIC_CDN_URL = r2Url; }
    opt('R2_ACCOUNT_ID', 'in-r2-acc');
    opt('R2_BUCKET', 'in-r2-bucket');
    opt('R2_ACCESS_KEY_ID', 'in-r2-ak');
    opt('R2_SECRET_ACCESS_KEY', 'in-r2-sk');
    opt('CF_IMAGE_TRANSFORM', 'in-cf-img');
    opt('R2_PRUNE_DIST', 'in-r2-prune');
  }
  if (adminOn) {
    opt('ADMIN_PASSWORD_HASH', 'in-pw-hash');
    opt('ADMIN_SESSION_SECRET', 'in-sess-sec');
    opt('ADMIN_TOTP_SECRET', 'in-totp-sec');
    opt('GITHUB_REPO', 'in-gh-repo');
    opt('GITHUB_BRANCH', 'in-gh-branch');
    opt('GITHUB_TOKEN', 'in-gh-token');
    opt('GOOGLE_OAUTH_CLIENT_ID', 'in-g-client');
    opt('ADMIN_GOOGLE_EMAILS', 'in-g-emails');
    if (isCf) {
      opt('CF_ACCESS_TEAM_DOMAIN', 'in-cf-team');
      opt('CF_ACCESS_AUD', 'in-cf-aud');
    }
  }
  return payload;
}

function renderDeployTab() {
  const m = MODES.find((x) => x.id === state.mode) || MODES[2];
  const payload = collectPayload();
  const isCf = state.deployTarget === 'cloudflare';
  const isCfWorker = isCf && state.mode !== 'ssg';
  $('wrangler-sync-row').style.display = isCfWorker ? 'flex' : 'none';
  $('wrangler-sync-title').textContent = state.wranglerExists
    ? '同步非敏感运行变量到 wrangler.toml [vars]'
    : '自动创建 wrangler.toml 并写入非敏感运行变量 [vars]';
  $('wrangler-sync-desc').textContent = state.wranglerExists
    ? '已检测到本地 wrangler.toml：无损保留原有绑定，仅更新 [vars] 中的非敏感明文变量，绝不写入密码或 Token。'
    : '尚未检测到 wrangler.toml：保存时将自动生成标准 Workers 模板并写入 [vars]，绝不写入密码或 Token。';
  $('wrangler-create-box').style.display = isCfWorker && !state.wranglerExists && $('sw-sync-wrangler').checked ? 'block' : 'none';
  $('cf-guide-card').style.display = isCf ? 'block' : 'none';

  const cmds = [
    { label: '本地开发', cmd: 'npm run dev' },
    { label: '生产构建', cmd: state.mode === 'ssg' ? 'npm run build:ssg' : (isCf ? 'npm run build:cf' : m.build) },
    { label: '启动 / 部署', cmd: state.mode === 'ssg' && isCf ? 'npx wrangler pages deploy dist' : (isCf ? 'npx wrangler deploy' : m.run) },
    { label: '后台快捷开关', cmd: 'npm run admin:off  # 或 npm run admin:on' },
  ];
  $('cmd-list').innerHTML = cmds.map((c) => \`
    <div class="kv-row">
      <div><span class="kv-key">\${c.label}</span> &nbsp; <span class="kv-val">\${c.cmd}</span></div>
      <button class="btn-copy" data-copy="\${c.cmd.replace(/"/g, '&quot;')}">复制</button>
    </div>\`).join('');

  if (isCf) {
    const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escTxt = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const textKeys = ${JSON.stringify(CF_RUNTIME_TEXT_KEYS)}.filter((k) => payload[k]);
    const secretKeys = ['ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'ADMIN_TOTP_SECRET', 'GITHUB_TOKEN', 'ADMIN_GOOGLE_EMAILS'];
    const buildKeys = ['PUBLIC_CDN_URL', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'CF_IMAGE_TRANSFORM', 'R2_PRUNE_DIST'];
    const buildSecretSet = new Set(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']);
    const isRevealed = state.secretRevealMode === 'shown';
    const isConsumed = state.secretRevealMode === 'consumed';
    const getPlainSecret = (k) => (isRevealed ? (payload[k] || state.revealedSecrets[k] || '') : '');
    const hasAnySecret = secretKeys.concat(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']).some((k) => Boolean(payload[k] || state.secretPresent[k]));

    const revealBarHtml = hasAnySecret ? (
      isRevealed
        ? \`<div class="secret-reveal-bar">
            <div class="secret-reveal-note">✦ 机密明文<b>仅本次显示</b>（离开本页或点击收起后将自动销毁，切勿提交至 Git）</div>
            <button type="button" class="btn-reveal" id="btn-hide-secrets">收起并销毁明文</button>
          </div>\`
        : isConsumed
          ? \`<div class="secret-reveal-bar consumed">
              <div class="secret-reveal-note">本轮机密明文已展示一次并自动隐藏（重新保存配置后可再次获取一次，或直接查阅本地 .env）。</div>
            </div>\`
          : \`<div class="secret-reveal-bar">
              <div class="secret-reveal-note">需要直接复制 Secret 填入 Cloudflare Dashboard？支持<b>一次性明文展示</b>（展示后自动锁定）。</div>
              <button type="button" class="btn-reveal" id="btn-reveal-secrets">显示一次机密明文</button>
            </div>\`
    ) : '';

    const z1 = textKeys.map((k) => \`
      <div class="kv-row">
        <div><span class="kv-key">\${k}</span> = <span class="kv-val">"\${escTxt(payload[k])}"</span></div>
        <button class="btn-copy" data-copy="\${escAttr(k + '=' + payload[k])}">复制</button>
      </div>\`).join('');

    const z2 = secretKeys.map((k) => {
      const plain = getPlainSecret(k);
      const has = Boolean(payload[k] || state.secretPresent[k] || plain);
      const cmd = \`npx wrangler secret put \${k}\`;
      return \`<div class="kv-row kv-secret-row">
        <div class="kv-secret-main">
          <div><span class="kv-key">\${k}</span> &nbsp; <span style="color:\${has ? 'var(--ok)' : 'var(--subtle)'}">\${has ? '✔ 已配置' : '○ 可选未填'}</span></div>
          \${plain ? \`<code class="kv-secret-val">\${escTxt(plain)}</code>\` : ''}
        </div>
        <div class="kv-actions">
          \${plain ? \`<button class="btn-copy" data-copy="\${escAttr(plain)}">复制值</button>\` : ''}
          <button class="btn-copy" data-copy="\${escAttr(cmd)}">复制推送命令</button>
        </div>
      </div>\`;
    }).join('');

    const z3 = buildKeys.map((k) => {
      const isSec = buildSecretSet.has(k);
      const plain = isSec ? getPlainSecret(k) : (payload[k] || '');
      const has = Boolean(payload[k] || state.secretPresent[k] || plain);
      return \`<div class="kv-row kv-secret-row">
        <div class="kv-secret-main">
          <div><span class="kv-key">\${k}</span> &nbsp; <span style="color:\${has ? 'var(--ok)' : 'var(--subtle)'}">\${has ? (isSec ? '✔ 已配置 (Secret)' : '✔ ' + escTxt(plain)) : '○ 可选'}</span></div>
          \${isSec && plain ? \`<code class="kv-secret-val">\${escTxt(plain)}</code>\` : ''}
        </div>
        <div class="kv-actions">
          \${plain ? \`<button class="btn-copy" data-copy="\${escAttr(plain)}">复制值</button>\` : \`<button class="btn-copy" data-copy="\${escAttr(k)}">复制键名</button>\`}
        </div>
      </div>\`;
    }).join('');

    $('cf-guide-body').innerHTML = \`
      \${revealBarHtml}
      <div class="cf-zone">
        <h4 class="cf-zone-title">① 运行时明文变量（Runtime Text）</h4>
        <p class="cf-zone-path">写入 <code>wrangler.toml [vars]</code>，或填在 Cloudflare Dashboard → Workers &amp; Pages → 项目 → Settings → Variables and Secrets → Add (Type: Text)</p>
        \${z1}
      </div>
      \${$('sw-admin').checked ? \`<div class="cf-zone">
        <h4 class="cf-zone-title">② 运行时机密密钥（Runtime Secret · 绝不写入 wrangler.toml）</h4>
        <p class="cf-zone-path">填在 Settings → Variables and Secrets → Add (Type: Secret)，或使用右侧 <code>wrangler secret put</code> 命令推送</p>
        \${z2}
      </div>\` : ''}
      <div class="cf-zone">
        <h4 class="cf-zone-title">③ 构建期 R2 同步变量（Build Variables）</h4>
        <p class="cf-zone-path">填在 Settings → Build → Variables and secrets（本地构建直接读取 .env）</p>
        \${z3}
      </div>
      <div class="cf-zone">
        <h4 class="cf-zone-title">④ Cloudflare 资源绑定（Bindings）</h4>
        <p class="cf-zone-path">Settings → Bindings：绑定 <code>SESSION</code> (KV Namespace)、<code>MEDIA_BUCKET</code> (R2 Bucket) 与可选的 <code>DB</code> (D1 Database)</p>
      </div>\`;

    const btnRev = $('btn-reveal-secrets');
    if (btnRev) {
      btnRev.onclick = async () => {
        btnRev.disabled = true;
        btnRev.textContent = '读取中...';
        try {
          const r = await fetch('/api/reveal-secrets', {
            method: 'POST',
            headers: { 'x-setup-token': TOKEN },
          });
          const data = await r.json();
          if (r.ok && data.ok) {
            state.revealedSecrets = data.secrets || {};
            state.secretRevealMode = 'shown';
            toast('已展示一次性机密明文（离开本页后自动销毁）', 'ok');
          } else {
            state.revealedSecrets = {};
            state.secretRevealMode = 'consumed';
            toast(data.error || '本轮机密明文已展示过一次', 'err');
          }
        } catch (err) {
          toast('读取机密失败：' + (err?.message || '网络异常'), 'err');
        }
        renderDeployTab();
      };
    }
    const btnHide = $('btn-hide-secrets');
    if (btnHide) {
      btnHide.onclick = () => {
        state.revealedSecrets = {};
        state.secretRevealMode = 'consumed';
        renderDeployTab();
        toast('已隐藏并销毁页面中的机密明文', 'ok');
      };
    }
  }

  document.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = () => copyText(b.dataset.copy);
  });
}

function collectSiteConfigPayload() {
  return {
    title: $('cfg-title')?.value?.trim() || '',
    logo: $('cfg-logo')?.value?.trim() || '',
    subtitle: $('cfg-subtitle')?.value?.trim() || '',
    siteUrl: $('cfg-site-url')?.value?.trim() || '',
    themeColor: $('cfg-theme-color')?.value?.trim() || '',
    copyRight: $('cfg-copyright')?.value?.trim() || '',
    authorName: $('cfg-author')?.value?.trim() || '',
    bioHeader: $('cfg-bio-header')?.value?.trim() || '',
    bioTitle: $('cfg-bio-title')?.value?.trim() || '',
    bioDesc: $('cfg-bio-desc')?.value?.trim() || '',
    earthCity: $('cfg-earth-city')?.value?.trim() || '',
    earthLat: $('cfg-earth-lat')?.value?.trim() || '',
    earthLng: $('cfg-earth-lng')?.value?.trim() || '',
    googleSharedId: $('cfg-google-album')?.value?.trim() ?? '',
    introWord: $('cfg-intro-word')?.value?.trim() || '',
    introEnabled: $('cfg-intro-enabled')?.checked ?? true,
    exchangeEmail: $('cfg-exchange-email')?.value?.trim() || '',
  };
}

async function saveAll() {
  const payload = collectPayload();
  const isCfWorker = state.deployTarget === 'cloudflare' && state.mode !== 'ssg';
  const syncWrangler = isCfWorker && $('sw-sync-wrangler').checked;
  const wranglerOpts = {
    workerName: $('in-wrangler-name')?.value?.trim() || 'quasar-blog',
    useKv: $('sw-cf-kv')?.checked ?? true,
    kvNamespaceId: $('in-cf-kv-id')?.value?.trim() || $('in-wrangler-kv')?.value?.trim() || '',
    useR2: $('sw-cf-r2')?.checked ?? false,
    useD1: $('sw-cf-d1')?.checked ?? false,
    d1Name: $('in-cf-d1-name')?.value?.trim() || 'quasar-blog-db',
    d1Id: $('in-cf-d1-id')?.value?.trim() || '',
  };
  const siteConfig = collectSiteConfigPayload();
  const res = await fetch('/api/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-token': TOKEN },
    body: JSON.stringify({ values: payload, siteConfig, cspPolicy: state.cspPolicy, syncWrangler, wranglerOpts }),
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || '保存失败', true);
  state.envExists = true;
  state.envMtime = data.envMtime || Date.now();
  if (typeof data.wranglerExists === 'boolean') state.wranglerExists = data.wranglerExists;
  state.secretPresent = data.secretPresent || state.secretPresent;
  state.revealedSecrets = {};
  state.secretRevealMode = 'idle';
  state.syncedKeys = data.syncedKeys || [];
  state.savedThisSession = true;
  updateNavDots();
  if (data.wranglerCreated) {
    $('save-status').textContent = \`✔ 已写入 .env，并自动创建 wrangler.toml（同步 \${data.syncedKeys?.length || 0} 项 [vars]）\`;
  } else if (data.syncedKeys?.length) {
    $('save-status').textContent = \`✔ 已写入 .env，并无损同步 \${data.syncedKeys.length} 项非敏感变量至 wrangler.toml [vars]\`;
  } else {
    $('save-status').textContent = '✔ 全部配置已无损写入本地 .env';
  }
  $('save-status').style.color = 'var(--ok)';
  refreshDynamicViews();
  renderDeployTab();
  showToast(data.configUpdated ? (data.wranglerCreated ? '已写入 config.ts、.env 并创建 wrangler.toml！' : '已无损保存 config.ts 与 .env！') : (data.wranglerCreated ? '已写入 .env 并自动创建 wrangler.toml！' : '配置已安全保存！'));
}

function computeGuiCspPreview() {
  const p = state.cspPolicy || { mode: 'strict', whitelist: [] };
  const isRelaxed = p.mode === 'relaxed';
  const r2Raw = ($('in-r2-url')?.value || '').trim();
  let r2Origin = null;
  try { if (r2Raw) { const u = new URL(/^https?:\/\//i.test(r2Raw) ? r2Raw : 'https://' + r2Raw); r2Origin = u.origin; } } catch {}
  const byDir = {
    script: new Set(["'self'", "'unsafe-inline'"]),
    style: new Set(["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net']),
    font: new Set(["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net']),
    img: new Set(["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com']),
    media: new Set(["'self'", 'blob:']),
    connect: new Set(["'self'"]),
    frame: new Set(["'self'"]),
  };
  if (r2Origin) { byDir.img.add(r2Origin); byDir.media.add(r2Origin); byDir.connect.add(r2Origin); }
  if (isRelaxed) Object.keys(byDir).forEach((k) => byDir[k].add('https:'));
  (p.whitelist || []).forEach((item) => {
    const dirs = Array.isArray(item.directives) && item.directives.length ? item.directives : Object.keys(byDir);
    dirs.forEach((d) => { if (byDir[d]) byDir[d].add(item.origin); });
  });
  return [
    isRelaxed ? "default-src 'self' https:" : "default-src 'self'",
    'script-src ' + Array.from(byDir.script).join(' '),
    'style-src ' + Array.from(byDir.style).join(' '),
    'font-src ' + Array.from(byDir.font).join(' '),
    'img-src ' + Array.from(byDir.img).join(' '),
    'media-src ' + Array.from(byDir.media).join(' '),
    'connect-src ' + Array.from(byDir.connect).join(' '),
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    'frame-src ' + Array.from(byDir.frame).join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "report-uri /api/csp-report",
    'upgrade-insecure-requests',
  ].join('; ');
}

function renderGuiCsp() {
  if (!state.cspPolicy) state.cspPolicy = { mode: 'strict', whitelist: [] };
  document.querySelectorAll('[data-gui-csp-mode]').forEach((card) => {
    card.classList.toggle('selected', card.dataset.guiCspMode === state.cspPolicy.mode);
  });
  const listEl = $('gui-csp-list');
  if (listEl) {
    listEl.innerHTML = '';
    if (!state.cspPolicy.whitelist.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:12px;color:var(--muted);padding:6px 0;';
      empty.textContent = '当前未配置额外白名单域名（严格模式下仅放行本站、字体与 R2 域名）';
      listEl.appendChild(empty);
    } else {
      state.cspPolicy.whitelist.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'kv-row';
        row.style.margin = '0';
        const left = document.createElement('div');
        left.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
        const orig = document.createElement('span');
        orig.className = 'kv-val';
        orig.textContent = item.origin;
        const scope = document.createElement('span');
        scope.className = 'key-tag';
        scope.textContent = (item.directives && item.directives.length === 7) ? 'ALL' : (item.directives || []).join(',');
        left.appendChild(orig);
        left.appendChild(scope);
        if (item.note) {
          const nt = document.createElement('span');
          nt.style.cssText = 'font-size:11.5px;color:var(--muted);';
          nt.textContent = item.note;
          left.appendChild(nt);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-copy';
        btn.textContent = '移除';
        btn.addEventListener('click', () => {
          state.cspPolicy.whitelist.splice(idx, 1);
          renderGuiCsp();
        });
        row.appendChild(left);
        row.appendChild(btn);
        listEl.appendChild(row);
      });
    }
  }
  if ($('gui-csp-preview')) $('gui-csp-preview').textContent = computeGuiCspPreview();
}

document.querySelectorAll('[data-gui-csp-mode]').forEach((card) => {
  card.addEventListener('click', () => {
    if (!state.cspPolicy) state.cspPolicy = { mode: 'strict', whitelist: [] };
    state.cspPolicy.mode = card.dataset.guiCspMode === 'relaxed' ? 'relaxed' : 'strict';
    renderGuiCsp();
    updateNavDots();
  });
});

$('gui-csp-add')?.addEventListener('click', () => {
  if (!state.cspPolicy) state.cspPolicy = { mode: 'strict', whitelist: [] };
  let raw = ($('gui-csp-origin')?.value || '').trim();
  if (!raw) return;
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  raw = raw.replace(/\/+$/, '');
  if (/[\s;,'"\`<>\\]/.test(raw) || !/^https?:\/\/(\*\.)?[a-z0-9.-]+(?::\d{1,5})?$/i.test(raw)) {
    return showToast('白名单域名格式不合法（示例：https://cdn.example.com 或 *.example.com）', true);
  }
  const scopeVal = $('gui-csp-scope')?.value || 'all';
  const directives = scopeVal === 'all' ? ['script', 'style', 'img', 'media', 'connect', 'font', 'frame'] : scopeVal.split(',');
  const note = ($('gui-csp-note')?.value || '').trim().slice(0, 60);
  const idx = state.cspPolicy.whitelist.findIndex((x) => x.origin.toLowerCase() === raw.toLowerCase());
  const entry = note ? { origin: raw, directives, note } : { origin: raw, directives };
  if (idx >= 0) state.cspPolicy.whitelist[idx] = entry;
  else state.cspPolicy.whitelist.push(entry);
  if ($('gui-csp-origin')) $('gui-csp-origin').value = '';
  if ($('gui-csp-note')) $('gui-csp-note').value = '';
  renderGuiCsp();
  showToast('已加入 CSP 白名单草稿');
});

async function init() {
  const res = await fetch('/api/state', { headers: { 'x-setup-token': TOKEN } });
  const data = await res.json();
  state.envExists = data.envExists;
  state.envMtime = data.envMtime || 0;
  state.wranglerExists = data.wranglerExists;
  state.secretPresent = data.secretPresent || {};
  state.cspPolicy = data.cspPolicy && typeof data.cspPolicy === 'object' ? data.cspPolicy : { mode: 'strict', whitelist: [] };
  renderGuiCsp();
  const v = data.values || {};
  state.mode = MODES.some((m) => m.id === v.QUASAR_RUNTIME_MODE) ? v.QUASAR_RUNTIME_MODE : 'node-memory';
  const fallbackTarget = (MODES.find((m) => m.id === state.mode) || MODES[2]).target;
  state.deployTarget = ['cloudflare', 'node', 'ssg'].includes(v.QUASAR_DEPLOY_TARGET) ? v.QUASAR_DEPLOY_TARGET : fallbackTarget;
  deriveWizardFromEnv(state.mode, state.deployTarget);
  const isSsg = state.mode === 'ssg';
  const bFlag = (k, def) => (v[k] ? ['true', '1', 'on', 'yes'].includes(v[k].toLowerCase()) : def);
  $('sw-earth').checked = bFlag('QUASAR_ENABLE_DYNAMIC_EARTH', true);
  $('sw-albums').checked = bFlag('QUASAR_ENABLE_ALBUMS', !isSsg);
  $('sw-telemetry').checked = bFlag('QUASAR_ENABLE_EARTH_TELEMETRY', !isSsg);
  $('sw-admin').checked = bFlag('QUASAR_ENABLE_ADMIN', !isSsg);
  $('in-lmdb').value = v.QUASAR_LMDB_PATH || '';
  $('in-sqlite').value = v.QUASAR_SQLITE_PATH || '';
  $('in-mem-max').value = v.QUASAR_MEM_CACHE_MAX_ITEMS || '';
  $('in-r2-url').value = v.PUBLIC_CDN_URL || v.R2_PUBLIC_BASE_URL || '';
  $('in-r2-acc').value = v.R2_ACCOUNT_ID || '';
  $('in-r2-bucket').value = v.R2_BUCKET || '';
  $('in-cf-img').value = v.CF_IMAGE_TRANSFORM || '';
  $('in-r2-prune').value = v.R2_PRUNE_DIST || '';
  $('in-gh-repo').value = v.GITHUB_REPO || '';
  $('in-gh-branch').value = v.GITHUB_BRANCH || '';
  $('in-g-client').value = v.GOOGLE_OAUTH_CLIENT_ID || '';
  $('in-cf-team').value = v.CF_ACCESS_TEAM_DOMAIN || '';
  $('in-cf-aud').value = v.CF_ACCESS_AUD || '';

  applyModeConstraints();
  state.configExists = Boolean(data.configExists);
  const sc = data.siteConfig || {};
  const setVal = (id, val) => { if ($(id) && val !== undefined && val !== null) $(id).value = String(val); };
  setVal('cfg-title', sc.title);
  setVal('cfg-logo', sc.logo);
  setVal('cfg-subtitle', sc.subtitle);
  setVal('cfg-site-url', sc.siteUrl);
  setVal('cfg-theme-color', sc.themeColor);
  if ($('cfg-theme-picker') && /^#[0-9a-fA-F]{6}$/.test(sc.themeColor || '')) $('cfg-theme-picker').value = sc.themeColor;
  setVal('cfg-copyright', sc.copyRight);
  setVal('cfg-author', sc.authorName);
  setVal('cfg-bio-header', sc.bioHeader);
  setVal('cfg-bio-title', sc.bioTitle);
  setVal('cfg-bio-desc', sc.bioDesc);
  setVal('cfg-earth-city', sc.earthCity);
  setVal('cfg-earth-lat', sc.earthLat);
  setVal('cfg-earth-lng', sc.earthLng);
  setVal('cfg-google-album', sc.googleSharedId);
  setVal('cfg-intro-word', sc.introWord);
  if ($('cfg-intro-enabled')) $('cfg-intro-enabled').checked = sc.introEnabled !== false;
  setVal('cfg-exchange-email', sc.exchangeEmail);

  $('cfg-theme-picker')?.addEventListener('input', (e) => {
    if ($('cfg-theme-color')) $('cfg-theme-color').value = e.target.value.toUpperCase();
  });
  $('cfg-theme-color')?.addEventListener('input', (e) => {
    if (/^#[0-9a-fA-F]{6}$/.test(e.target.value) && $('cfg-theme-picker')) $('cfg-theme-picker').value = e.target.value;
  });

  // Apple 风格手写笔画动画（逐笔绘制「你好」与连笔「hello」循环播放）
  const HELLO_SCRIPTS = [
    {
      label: '你好',
      w: 280,
      h: 128,
      viewBox: '0 0 260 120',
      strokeWidth: 5.4,
      paths: [
        'M 60 22 C 53 40, 40 58, 28 70',
        'M 48 50 C 48 68, 47 86, 46 104',
        'M 86 18 C 82 32, 74 46, 65 56',
        'M 79 38 C 94 36, 110 33, 118 33 C 114 42, 108 49, 103 54',
        'M 92 46 C 92 66, 92 86, 90 100 C 89 106, 83 102, 77 95',
        'M 74 66 C 70 76, 65 84, 60 90',
        'M 106 66 C 112 75, 118 84, 123 91',
        'M 164 24 C 159 46, 152 64, 146 74 C 158 80, 170 88, 179 97',
        'M 178 44 C 175 68, 164 88, 144 102',
        'M 138 56 C 154 53, 172 50, 186 48',
        'M 194 30 C 208 28, 222 26, 228 26 C 221 35, 214 43, 207 49',
        'M 208 50 C 214 66, 214 86, 208 100 C 205 106, 198 102, 192 96',
        'M 186 66 C 204 64, 224 62, 238 61',
      ],
    },
    {
      label: 'hello',
      w: 380,
      h: 128,
      viewBox: '0 0 360 120',
      strokeWidth: 5.2,
      paths: [
        'M 34 86 C 54 78, 86 42, 92 20 C 95 10, 82 8, 76 22 C 68 42, 60 76, 56 98 C 62 76, 76 58, 92 58 C 104 58, 102 74, 98 92 C 96 101, 108 102, 122 92 C 138 80, 152 68, 148 58 C 144 50, 128 54, 122 68 C 116 84, 124 100, 144 98 C 164 96, 188 52, 198 20 C 201 10, 188 8, 182 22 C 174 42, 166 78, 168 94 C 170 103, 186 102, 200 84 C 216 64, 232 38, 240 20 C 243 10, 230 8, 224 22 C 216 42, 208 78, 210 94 C 212 103, 228 102, 244 86 C 254 98, 282 104, 294 84 C 304 66, 286 52, 268 58 C 250 64, 248 90, 268 96 C 284 100, 302 84, 326 68',
      ],
    },
  ];
  let scriptIdx = 0;
  let scriptTimer = null;

  function playHandwrittenGreeting() {
    const stage = $('hello-script-stage');
    if (!stage) return;
    if (!$('panel-hello')?.classList.contains('active')) {
      scriptTimer = setTimeout(playHandwrittenGreeting, 900);
      return;
    }
    const item = HELLO_SCRIPTS[scriptIdx];
    stage.innerHTML = \`<svg class="hello-script-svg" width="\${item.w}" height="\${item.h}" viewBox="\${item.viewBox}" role="img" aria-label="\${item.label}">\${item.paths.map((d) => \`<path d="\${d}" stroke-width="\${item.strokeWidth}" />\`).join('')}</svg>\`;
    const svg = stage.querySelector('svg');
    const paths = Array.from(svg.querySelectorAll('path'));
    let cursorMs = 140;
    const isSingle = paths.length === 1;
    paths.forEach((path) => {
      const len = Math.ceil(path.getTotalLength() || 220);
      const dur = isSingle ? 1950 : Math.max(120, Math.min(260, Math.round(len * 2.4)));
      path.style.setProperty('--dash-len', String(len));
      path.style.strokeDasharray = String(len);
      path.style.strokeDashoffset = String(len);
      path.style.animation = \`helloStrokeDraw \${dur}ms cubic-bezier(0.35, 0, 0.22, 1) \${cursorMs}ms forwards\`;
      cursorMs += isSingle ? dur : Math.round(dur * 0.78);
    });
    const holdMs = cursorMs + 2000;
    clearTimeout(scriptTimer);
    scriptTimer = setTimeout(() => {
      if (svg) svg.classList.add('fading');
      scriptTimer = setTimeout(() => {
        scriptIdx = (scriptIdx + 1) % HELLO_SCRIPTS.length;
        playHandwrittenGreeting();
      }, 480);
    }, holdMs);
  }
  playHandwrittenGreeting();

  renderModeWizard();
  refreshDynamicViews();
  switchTab('hello');
}

document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
document.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.next)));

['sw-cf-kv', 'sw-cf-r2', 'sw-cf-d1'].forEach((id) => {
  $(id)?.addEventListener('change', () => refreshDynamicViews());
});
['sw-albums', 'sw-telemetry', 'sw-admin'].forEach((id) => {
  $(id).addEventListener('change', () => {
    if (state.mode !== 'ssg' && !$('sw-albums').checked && !$('sw-telemetry').checked && !$('sw-admin').checked) {
      state.mode = 'ssg';
      if (state.deployScope === 'local') {
        state.localKind = 'ssg';
        state.deployTarget = 'ssg';
      } else if (state.cloudProvider === 'other') {
        state.deployTarget = 'ssg';
      }
      applyModeConstraints();
      renderModeWizard();
      showToast('已关闭全部 SSR 部件，自动切换为纯 SSG 静态站模式');
    }
    refreshDynamicViews();
  });
});

$('btn-gen-pw').addEventListener('click', async () => {
  const pw = $('in-new-pw').value;
  if (!pw || pw.length < 8) return showToast('请先输入至少 8 位的新管理员密码', true);
  const res = await fetch('/api/generate-secret', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-token': TOKEN },
    body: JSON.stringify({ password: pw, includeTotp: false }),
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || '生成失败', true);
  $('in-pw-hash').value = data.passwordHash;
  $('in-sess-sec').value = data.sessionSecret;
  $('in-new-pw').value = '';
  refreshDynamicViews();
  showToast('已生成 PBKDF2-SHA256 哈希与 256-bit 会话密钥');
});

$('btn-gen-totp').addEventListener('click', async () => {
  const res = await fetch('/api/generate-secret', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-token': TOKEN },
    body: JSON.stringify({ includeTotp: true }),
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || '生成失败', true);
  $('in-totp-sec').value = data.totpSecret;
  $('totp-uri-text').textContent = data.otpauthUri;
  if ($('totp-qr-wrap')) $('totp-qr-wrap').innerHTML = data.qrSvg || '';
  $('totp-uri-box').style.display = 'block';
  showToast('已生成 160-bit Base32 TOTP 密钥');
});

document.querySelector('[data-copy-el="totp-uri-text"]').addEventListener('click', () => {
  copyText($('totp-uri-text').textContent);
});

$('sw-sync-wrangler').addEventListener('change', renderDeployTab);
$('btn-save').addEventListener('click', saveAll);
$('btn-save-bottom').addEventListener('click', saveAll);


function buildExportSnapshot() {
  const m = MODES.find((x) => x.id === state.mode) || MODES[2];
  const { isCf, isSsg, adminOn, useR2, useKv, useD1 } = getVisibleSteps();
  const siteCfg = collectSiteConfigPayload();
  const payload = collectPayload();
  const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
  const scopeLabel = state.deployScope === 'cloud'
    ? (state.cloudProvider === 'cloudflare' ? '上云部署 → Cloudflare' : '上云部署 → 其他云平台')
    : (state.localKind === 'ssg' ? '本地运行 → SSG 纯静态站' : '本地运行 → SSR 动态服务');
  const buildCmd = state.mode === 'ssg' ? 'npm run build:ssg' : (isCf ? 'npm run build:cf' : m.build);
  const runCmd = state.mode === 'ssg' && isCf ? 'npx wrangler pages deploy dist' : (isCf ? 'npx wrangler deploy' : m.run);
  const cmds = [
    { label: '本地开发调试', cmd: 'npm run dev' },
    { label: '生产构建', cmd: buildCmd },
    { label: '启动 / 部署上线', cmd: runCmd },
    { label: '重新打开配置向导', cmd: 'npm run setup:gui' },
  ];
  const secretKeys = new Set(['ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'ADMIN_TOTP_SECRET', 'GITHUB_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'ADMIN_GOOGLE_EMAILS']);
  const envRows = Object.entries(payload).map(([k, v]) => ({
    key: k,
    val: secretKeys.has(k) ? '••••••••（机密已脱敏，详见本地 .env）' : String(v),
  }));
  return { m, isCf, isSsg, adminOn, useR2, useKv, useD1, siteCfg, nowStr, scopeLabel, cmds, envRows };
}

function exportMarkdownGuide() {
  const s = buildExportSnapshot();
  const BT = String.fromCharCode(96);
  const md = [
    '# ' + (s.siteCfg.title || 'Quasar Blog') + ' · Quasar 部署与配置速查手册',
    '',
    '> 导出时间：' + s.nowStr + '  ',
    '> 部署路径：' + s.scopeLabel + ' · **' + s.m.name + '** (' + BT + state.mode + BT + ' / ' + BT + state.deployTarget + BT + ')',
    '',
    '## 1. 站点名片（src/config.ts）',
    '',
    '- **站点标题**：' + (s.siteCfg.title || '-'),
    '- **主域名**：' + (s.siteCfg.siteUrl || '-'),
    '- **主题色**：' + BT + (s.siteCfg.themeColor || '-') + BT,
    '- **博主名称**：' + (s.siteCfg.authorName || '-'),
    '- **3D 地球焦点**：' + (s.siteCfg.earthCity || '-') + ' (' + (s.siteCfg.earthLat || '-') + ', ' + (s.siteCfg.earthLng || '-') + ')',
    '- **开屏动画**：' + (s.siteCfg.introEnabled ? '开启' : '关闭') + '（' + (s.siteCfg.introWord || '-') + '）',
    '',
    '## 2. 运行架构与动态部件',
    '',
    '- **3D WebGL 地球**：' + ($('sw-earth').checked ? '✔ 开启' : '○ 关闭'),
    '- **云相册**：' + ($('sw-albums').checked ? '✔ 开启' : '○ 关闭'),
    '- **气候遥测**：' + ($('sw-telemetry').checked ? '✔ 开启' : '○ 关闭'),
    '- **群岛管理后台**：' + (s.adminOn ? '✔ 开启' : '○ 关闭'),
    ...(s.isCf ? [
      '- **Cloudflare KV (SESSION)**：' + (s.useKv ? '✔ 开启' : '○ 关闭'),
      '- **Cloudflare R2 (MEDIA_BUCKET)**：' + (s.useR2 ? '✔ 开启' : '○ 关闭'),
      '- **Cloudflare D1 (DB)**：' + (s.useD1 ? '✔ 开启' : '○ 关闭'),
    ] : []),
    '',
    '## 3. 常用启动与部署命令速查',
    '',
    ...s.cmds.map((c) => '- **' + c.label + '**：' + BT + c.cmd + BT),
    '',
    '## 4. 环境变量清单（已自动脱敏）',
    '',
    '| 变量名 | 当前值 |',
    '| --- | --- |',
    ...s.envRows.map((r) => '| ' + BT + r.key + BT + ' | ' + BT + r.val.replace(/\|/g, '\\|') + BT + ' |'),
    '',
    '---',
    '_由 Quasar Setup Studio 纯本地离线生成；机密凭证仅保存在本地 .env 与 Cloudflare Secrets 中。_',
  ].join(String.fromCharCode(10));

  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'quasar-setup-guide.md';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  showToast('已导出 Markdown 配置与部署手册（quasar-setup-guide.md）');
}

function exportLightTilePdf() {
  const s = buildExportSnapshot();
  const esc = (str) => String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const win = window.open('', '_blank', 'width=980,height=840');
  const docHtml = \`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>\${esc(s.siteCfg.title || 'Quasar Blog')} · 配置与部署速查手册</title>
<style>
  * { box-sizing: border-box; }
  @page { size: A4; margin: 14mm; }
  body {
    margin: 0;
    padding: 32px;
    background: #f5f7fa;
    color: #0b0d12;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet { max-width: 860px; margin: 0 auto; }
  .print-bar {
    display: flex; justify-content: space-between; align-items: center;
    margin-bottom: 20px; padding: 12px 16px;
    background: #ffffff; border: 1px solid #dfe4ec;
  }
  .print-bar span { font-size: 12px; color: #5c6473; }
  .print-btn {
    padding: 8px 16px; background: #0b0d12; color: #ffffff; border: 1px solid #0b0d12;
    font-size: 12.5px; font-weight: 600; cursor: pointer;
  }
  @media print { body { padding: 0; background: #ffffff; } .print-bar { display: none; } }

  .hero {
    background: #ffffff;
    border: 1px solid #dfe4ec;
    padding: 24px 26px;
    margin-bottom: 16px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
  }
  .eyebrow {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase;
    color: #647084; margin-bottom: 6px;
  }
  .hero h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
  .hero p { margin: 6px 0 0; font-size: 12.5px; color: #5c6473; }
  .badge-dark {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px; padding: 4px 10px; background: #0b0d12; color: #ffffff; white-space: nowrap;
  }

  .panel {
    background: #ffffff;
    border: 1px solid #dfe4ec;
    margin-bottom: 16px;
    break-inside: avoid;
  }
  .panel-hd {
    padding: 11px 18px;
    background: #f8fafc;
    border-bottom: 1px solid #e6ebf2;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
    color: #334155;
  }
  .tile-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    padding: 16px 18px;
  }
  .tile {
    background: #fafbfd;
    border: 1px solid #e5eaf1;
    padding: 11px 13px;
  }
  .tile-k {
    display: block;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px;
  }
  .tile-v { font-size: 12.5px; font-weight: 600; color: #0b0d12; word-break: break-all; }
  .tile-v.ok { color: #059669; }

  .cmd-list { padding: 14px 18px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .cmd-tile { background: #fafbfd; border: 1px solid #e5eaf1; padding: 11px 13px; }
  .cmd-code {
    display: block; margin-top: 6px; padding: 7px 9px;
    background: #ffffff; border: 1px solid #dfe4ec;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #0b0d12;
  }

  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 9px 18px; border-bottom: 1px solid #edf0f5; }
  th { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; text-transform: uppercase; color: #64748b; background: #fafbfd; }
  td code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #0f172a; }
  .foot { margin-top: 14px; font-size: 11px; color: #64748b; text-align: center; }
</style>
</head>
<body>
<div class="sheet">
  <div class="print-bar">
    <span>浅色瓷砖版部署手册已就绪：点击右侧按钮即可保存为 PDF 或直接打印。</span>
    <button class="print-btn" onclick="window.print()">保存为 PDF / 打印</button>
  </div>
  <div class="hero">
    <div>
      <div class="eyebrow">QUASAR CONFIGURATION & DEPLOYMENT HANDBOOK · \${esc(s.nowStr)}</div>
      <h1>\${esc(s.siteCfg.title || 'Quasar Blog')} 配置与启动速查手册</h1>
      <p>部署路径：\${esc(s.scopeLabel)} · \${esc(s.m.name)}（\${esc(state.mode)} / \${esc(state.deployTarget)}）</p>
    </div>
    <span class="badge-dark">\${esc(s.m.badge)}</span>
  </div>

  <div class="panel">
    <div class="panel-hd">01 · SITE IDENTITY & WIDGETS · 站点名片与核心部件</div>
    <div class="tile-grid">
      <div class="tile"><span class="tile-k">站点主域名</span><span class="tile-v">\${esc(s.siteCfg.siteUrl || '-')}</span></div>
      <div class="tile"><span class="tile-k">全局主题色</span><span class="tile-v">\${esc(s.siteCfg.themeColor || '-')}</span></div>
      <div class="tile"><span class="tile-k">博主署名</span><span class="tile-v">\${esc(s.siteCfg.authorName || '-')}</span></div>
      <div class="tile"><span class="tile-k">3D WebGL 地球</span><span class="tile-v \${$('sw-earth').checked ? 'ok' : ''}">\${$('sw-earth').checked ? '● 已开启' : '○ 已关闭'}</span></div>
      <div class="tile"><span class="tile-k">云相册 / 气候遥测</span><span class="tile-v">\${$('sw-albums').checked ? '相册开' : '相册关'} · \${$('sw-telemetry').checked ? '遥测开' : '遥测关'}</span></div>
      <div class="tile"><span class="tile-k">群岛管理后台</span><span class="tile-v \${s.adminOn ? 'ok' : ''}">\${s.adminOn ? '● 已开启（零信任 403）' : '○ 已关闭'}</span></div>
    </div>
  </div>

  <div class="panel">
    <div class="panel-hd">02 · QUICK START COMMANDS · 启动与部署常用命令速查</div>
    <div class="cmd-list">
      \${s.cmds.map((c) => \`<div class="cmd-tile"><span class="tile-k">\${esc(c.label)}</span><code class="cmd-code">\${esc(c.cmd)}</code></div>\`).join('')}
    </div>
  </div>

  <div class="panel">
    <div class="panel-hd">03 · ENVIRONMENT MATRIX · 环境变量清单（机密已自动脱敏）</div>
    <table>
      <thead><tr><th>Variable Key</th><th>Configured Value</th></tr></thead>
      <tbody>
        \${s.envRows.map((r) => \`<tr><td><code>\${esc(r.key)}</code></td><td><code>\${esc(r.val)}</code></td></tr>\`).join('')}
      </tbody>
    </table>
  </div>

  <div class="foot">由 Quasar Setup Studio 纯本地离线生成 · 机密密钥仅存于本地 .env 与 Cloudflare Secrets</div>
</div>
<scr\${''}ipt>setTimeout(() => { try { window.print(); } catch {} }, 320);</scr\${''}ipt>
</body>
</html>\`;
  if (win) {
    win.document.open();
    win.document.write(docHtml);
    win.document.close();
  } else {
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
    document.body.appendChild(iframe);
    const idoc = iframe.contentDocument || iframe.contentWindow.document;
    idoc.open();
    idoc.write(docHtml);
    idoc.close();
    setTimeout(() => {
      try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch {}
      setTimeout(() => iframe.remove(), 2500);
    }, 350);
  }
  showToast('已生成 PDF 手册预览，可直接另存为 PDF');
}

$('btn-export-md')?.addEventListener('click', exportMarkdownGuide);
$('btn-export-pdf')?.addEventListener('click', exportLightTilePdf);

$('btn-shutdown').addEventListener('click', async () => {
  try {
    await fetch('/api/shutdown', { method: 'POST', headers: { 'x-setup-token': TOKEN } });
  } catch {}
  document.body.innerHTML = '<div style="display:flex;height:100vh;align-items:center;justify-content:center;color:#94a3b8;font-family:sans-serif;text-align:center;"><div><h2 style="color:#f1f5f9;margin:0 0 8px;">Quasar Setup Studio 已安全关闭</h2><p style="margin:0;">你可以关闭此标签页并返回终端继续开发或部署。</p></div></div>';
});

init().then(() => {
  setInterval(async () => {
    try {
      const r = await fetch('/api/state', { headers: { 'x-setup-token': TOKEN } });
      if (!r.ok) return;
      const d = await r.json();
      if (d.envMtime && d.envMtime !== state.envMtime) {
        state.envExists = d.envExists;
        state.envMtime = d.envMtime;
        state.secretPresent = d.secretPresent || {};
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'INPUT') {
          const v = d.values || {};
          if (MODES.some((m) => m.id === v.QUASAR_RUNTIME_MODE)) {
            state.mode = v.QUASAR_RUNTIME_MODE;
            const fallbackTarget = (MODES.find((m) => m.id === state.mode) || MODES[2]).target;
            state.deployTarget = ['cloudflare', 'node', 'ssg'].includes(v.QUASAR_DEPLOY_TARGET) ? v.QUASAR_DEPLOY_TARGET : fallbackTarget;
            deriveWizardFromEnv(state.mode, state.deployTarget);
            const isSsg = state.mode === 'ssg';
            const bFlag = (k, def) => (v[k] ? ['true', '1', 'on', 'yes'].includes(v[k].toLowerCase()) : def);
            $('sw-earth').checked = bFlag('QUASAR_ENABLE_DYNAMIC_EARTH', true);
            $('sw-albums').checked = bFlag('QUASAR_ENABLE_ALBUMS', !isSsg);
            $('sw-telemetry').checked = bFlag('QUASAR_ENABLE_EARTH_TELEMETRY', !isSsg);
            $('sw-admin').checked = bFlag('QUASAR_ENABLE_ADMIN', !isSsg);
            applyModeConstraints();
            renderModeWizard();
          }
        }
        refreshDynamicViews();
        if ($('panel-deploy').classList.contains('active')) renderDeployTab();
        showToast('检测到终端 TUI 更新了 .env，网页状态已同步');
      }
    } catch {}
  }, 1800);
});
</script>
</body>
</html>`;
}

// ============================================================================
// 3. 启动本地 HTTP 服务器（严格绑定 127.0.0.1 + 自动打开浏览器）
// ============================================================================
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function openBrowser(url) {
  if (process.env.CI || process.argv.includes('--no-open')) return;
  try {
    const plat = process.platform;
    if (plat === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else if (plat === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  } catch {}
}

let secretsRevealedOnce = false;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(renderGuiHtml(SESSION_TOKEN));
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (req.headers['x-setup-token'] !== SESSION_TOKEN) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Invalid setup session token' }));
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const [envState, cfgState] = await Promise.all([readEnvState(), readSiteConfigState()]);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ...envState, ...cfgState, cspPolicy: readCspPolicyFile() }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/generate-secret') {
        const body = await readJsonBody(req);
        const out = {};
        if (typeof body.password === 'string' && body.password.length >= 8) {
          const salt = crypto.randomBytes(16);
          const derived = crypto.pbkdf2Sync(body.password, salt, 100000, 32, 'sha256');
          out.passwordHash = `pbkdf2:100000:${salt.toString('hex')}:${derived.toString('hex')}`;
          out.sessionSecret = crypto.randomBytes(32).toString('hex');
        }
        if (body.includeTotp) {
          const sec = generateBase32Secret(20);
          const uri = `otpauth://totp/QuasarBlog:Admin?secret=${sec}&issuer=QuasarBlog&algorithm=SHA1&digits=6&period=30`;
          out.totpSecret = sec;
          out.otpauthUri = uri;
          try {
            out.qrSvg = renderQrSvg(uri);
          } catch {}
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/save') {
        const body = await readJsonBody(req);
        const values = body?.values && typeof body.values === 'object' ? body.values : {};
        await writeMergedEnv(values);
        const r2Orig = String(values.PUBLIC_CDN_URL || values.R2_PUBLIC_BASE_URL || '').trim();
        const mergedSiteCfg = body?.siteConfig && typeof body.siteConfig === 'object' ? { ...body.siteConfig } : {};
        let configUpdated = false;
        if (Object.keys(mergedSiteCfg).length > 0) {
          const cfgRes = await writeMergedSiteConfig(mergedSiteCfg);
          configUpdated = Boolean(cfgRes.updated);
        }
        let cspUpdated = false;
        if ((body?.cspPolicy && typeof body.cspPolicy === 'object') || r2Orig) {
          const nextCsp = body?.cspPolicy && typeof body.cspPolicy === 'object'
            ? { ...body.cspPolicy, whitelist: Array.isArray(body.cspPolicy.whitelist) ? [...body.cspPolicy.whitelist] : [] }
            : readCspPolicyDefaults();
          if (r2Orig) {
            const normR2 = /^https?:\/\//i.test(r2Orig) ? r2Orig.replace(/\/+$/, '') : `https://${r2Orig.replace(/\/+$/, '')}`;
            if (!nextCsp.whitelist.some((x) => (x.origin || '').toLowerCase() === normR2.toLowerCase())) {
              nextCsp.whitelist.push({ origin: normR2, directives: ['img', 'media', 'connect'], note: 'R2 公共媒体存储（安装向导自动加入）' });
            }
          }
          writeCspPolicyAndHeaders(nextCsp, { r2Origin: r2Orig });
          cspUpdated = true;
        }
        let syncedKeys = [];
        let wranglerCreated = false;
        if (body?.syncWrangler && values.QUASAR_DEPLOY_TARGET === 'cloudflare' && values.QUASAR_RUNTIME_MODE !== 'ssg') {
          const fullState = await readEnvState();
          const mergedForWrangler = { ...fullState.values, ...values };
          const wOpts = body?.wranglerOpts && typeof body.wranglerOpts === 'object' ? body.wranglerOpts : {};
          const syncRes = await syncWranglerVars(mergedForWrangler, {
            createIfMissing: true,
            workerName: wOpts.workerName || 'quasar-blog',
            useKv: wOpts.useKv !== undefined ? Boolean(wOpts.useKv) : true,
            kvNamespaceId: wOpts.kvNamespaceId || '',
            useR2: wOpts.useR2 !== undefined ? Boolean(wOpts.useR2) : Boolean(mergedForWrangler.R2_BUCKET),
            r2Bucket: mergedForWrangler.R2_BUCKET || '',
            useD1: Boolean(wOpts.useD1),
            d1Name: wOpts.d1Name || 'quasar-blog-db',
            d1Id: wOpts.d1Id || '',
          });
          syncedKeys = syncRes.keys || [];
          wranglerCreated = Boolean(syncRes.created);
        }
        secretsRevealedOnce = false;
        const refreshed = await readEnvState();
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ok: true,
          configUpdated,
          cspUpdated,
          syncedKeys,
          wranglerCreated,
          wranglerExists: refreshed.wranglerExists,
          envMtime: refreshed.envMtime,
          secretPresent: refreshed.secretPresent,
        }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/reveal-secrets') {
        if (secretsRevealedOnce) {
          res.writeHead(410, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({
            ok: false,
            consumed: true,
            error: '本轮机密明文已展示过一次并自动锁定；如需再次查看请重新保存或查阅本地 .env。',
          }));
          return;
        }
        secretsRevealedOnce = true;
        let map = new Map();
        try {
          const raw = await fs.readFile(ENV_PATH, 'utf8');
          map = parseEnvFile(raw);
        } catch {}
        const secrets = {};
        for (const k of SECRET_KEYS) {
          const v = map.get(k) || '';
          if (v) secrets[k] = v;
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, secrets, revealedOnce: true }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/shutdown') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => {
          server.close(() => process.exit(0));
        }, 120);
        return;
      }
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err?.message || 'Bad Request' }));
      return;
    }
  }

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

function listenOn(port) {
  const isEmbedded = process.argv.includes('--embedded');
  server.listen(port, '127.0.0.1', () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    const url = `http://127.0.0.1:${actualPort}`;
    if (isEmbedded) {
      stdout.write(`QUASAR_GUI_READY=${url}\n`);
    } else {
      stdout.write(`\n  \x1b[38;2;56;189;248m✦\x1b[0m \x1b[1mQuasar Setup Studio (Web GUI)\x1b[0m 已启动：\x1b[38;2;56;189;248m${url}\x1b[0m\n`);
      stdout.write(`    仅监听本机 127.0.0.1（带一次性会话令牌保护），按 Ctrl+C 或在网页左下角可安全关闭。\n\n`);
      openBrowser(url);
    }
  });
}

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    listenOn(0);
  } else {
    throw err;
  }
});

listenOn(DEFAULT_PORT);
