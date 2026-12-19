// src/lib/runtime/modes.ts — 4 种运行与缓存模式定义与环境变量解析
// 1. cloudflare  : Cloudflare Workers 纯云（KV + D1 + R2 + Edge Cache）
// 2. local-heavy : 本地重量级 Node.js + LMDB（对标 KV）+ SQLite（对标 D1）
// 3. node-memory : 纯 Node.js 内存加速型（零原生依赖 LRU+TTL 内存缓存 + 异步落盘）
// 4. no-cache    : 无缓存直读型（极简低内存，数据缓存直通上游，仅保留安全鉴权状态）

export type QuasarRuntimeMode = 'cloudflare' | 'local-heavy' | 'node-memory' | 'no-cache' | 'ssg';

export interface RuntimeModeMeta {
  id: QuasarRuntimeMode;
  label: string;
  shortLabel: string;
  description: string;
  kvEngine: string;
  dbEngine: string;
  cacheEnabled: boolean;
}

export const RUNTIME_MODE_CATALOG: Record<QuasarRuntimeMode, RuntimeModeMeta> = {
  cloudflare: {
    id: 'cloudflare',
    label: 'Cloudflare 纯云模式',
    shortLabel: 'CF Cloud',
    description: 'Cloudflare Workers + KV + D1 + R2 + Edge Cache 全边缘托管',
    kvEngine: 'Cloudflare KV',
    dbEngine: 'Cloudflare D1',
    cacheEnabled: true,
  },
  'local-heavy': {
    id: 'local-heavy',
    label: '本地重量级 (Node.js + LMDB + SQLite)',
    shortLabel: 'LMDB + SQLite',
    description: '对标 KV 的 LMDB 内存映射引擎 + 对标 D1 的 SQLite WAL 本地数据库',
    kvEngine: 'LMDB (KV-Compat)',
    dbEngine: 'SQLite WAL (D1-Compat)',
    cacheEnabled: true,
  },
  'node-memory': {
    id: 'node-memory',
    label: '纯 Node.js 内存加速型',
    shortLabel: 'Node Memory',
    description: '零原生依赖，进程内 LRU + TTL 极速内存缓存（带轻量 JSON 异步持久化）',
    kvEngine: 'In-Memory LRU + TTL',
    dbEngine: 'In-Memory Table Store',
    cacheEnabled: true,
  },
  'no-cache': {
    id: 'no-cache',
    label: '无缓存直读型',
    shortLabel: 'No Cache',
    description: '关闭内容与遥测缓存层，极低内存占用，每次请求直读实时源（安全鉴权状态仍正常保留）',
    kvEngine: 'Bypass (Auth-Only)',
    dbEngine: 'Disabled',
    cacheEnabled: false,
  },
  ssg: {
    id: 'ssg',
    label: '纯 SSG 静态站模式',
    shortLabel: 'Pure SSG',
    description: '关闭相册/遥测/后台等 SSR 依赖部件，零服务端适配器，输出纯静态 HTML/CSS/JS',
    kvEngine: 'None (Static)',
    dbEngine: 'None (Static)',
    cacheEnabled: false,
  },
};

export function normalizeRuntimeMode(raw: string | undefined | null): QuasarRuntimeMode | null {
  if (!raw) return null;
  const v = String(raw).trim().toLowerCase();
  if (v === 'cloudflare' || v === 'cf' || v === 'cloud') return 'cloudflare';
  if (v === 'local-heavy' || v === 'lmdb' || v === 'lmdb-sqlite' || v === 'heavy') return 'local-heavy';
  if (v === 'node-memory' || v === 'memory' || v === 'mem' || v === 'node-mem') return 'node-memory';
  if (v === 'no-cache' || v === 'nocache' || v === 'none' || v === 'direct') return 'no-cache';
  if (v === 'ssg' || v === 'static' || v === 'pure-ssg') return 'ssg';
  return null;
}

export function readRuntimeEnv(cfEnv: Record<string, any> | null | undefined, key: string): string {
  const fromCf = cfEnv && typeof cfEnv[key] === 'string' ? cfEnv[key] : '';
  if (fromCf) return fromCf.trim();
  const fromProc =
    typeof process !== 'undefined' && process?.env && typeof process.env[key] === 'string'
      ? process.env[key]!
      : '';
  if (fromProc) return fromProc.trim();
  const fromMeta =
    typeof import.meta !== 'undefined' &&
    (import.meta as any).env &&
    typeof (import.meta as any).env[key] === 'string'
      ? (import.meta as any).env[key]
      : '';
  return fromMeta ? String(fromMeta).trim() : '';
}

export function detectRuntimeMode(cfEnv: Record<string, any> | null | undefined): QuasarRuntimeMode {
  const explicit = normalizeRuntimeMode(
    readRuntimeEnv(cfEnv, 'QUASAR_RUNTIME_MODE') || readRuntimeEnv(cfEnv, 'QUASAR_CACHE_MODE')
  );
  if (explicit) return explicit;
  // 未显式指定时：检测到 Cloudflare Workers 环境自动启用 cloudflare，否则默认纯 Node.js 内存加速型
  if (cfEnv) return 'cloudflare';
  return 'node-memory';
}
