// src/lib/runtime/index.ts — 统一云端/本地 4 模式运行时解析中心（Cloudflare / LMDB+SQLite / Node Memory / No-Cache）
import { detectRuntimeMode, RUNTIME_MODE_CATALOG, type QuasarRuntimeMode, type RuntimeModeMeta } from './modes';
import { createMemoryKvStore, type KvStats, type QuasarKvStore } from './memory-kv';
import { createLmdbKvStore } from './lmdb-kv';
import { createNoCacheKvStore } from './nocache-kv';
import { createSqliteD1Adapter, type D1LikeDatabase } from './sqlite-d1';

export { detectRuntimeMode, normalizeRuntimeMode, RUNTIME_MODE_CATALOG } from './modes';
export { getQuasarFeatures, isAdminEnabled, filterNavItems, type QuasarFeatureFlags } from './features';
export type { QuasarRuntimeMode, RuntimeModeMeta } from './modes';
export type { QuasarKvStore, KvStats } from './memory-kv';
export type { D1LikeDatabase, D1PreparedStatement, D1Result } from './sqlite-d1';

export interface ResolvedQuasarRuntime {
  mode: QuasarRuntimeMode;
  modeMeta: RuntimeModeMeta;
  platform: 'cloudflare' | 'node';
  cfEnv: Record<string, any> | null;
  kv: QuasarKvStore | any | null;
  kvBinding: string;
  d1: D1LikeDatabase | any | null;
  d1Binding: string;
  waitUntil: ((p: Promise<unknown>) => void) | null;
  isLocalCache: boolean;
  cacheEnabled: boolean;
  kvStats: KvStats | null;
  d1Stats: { engine: string; path: string; ready: boolean } | null;
}

export async function resolveCfEnv(locals?: App.Locals | null): Promise<{
  cfEnv: Record<string, any> | null;
  waitUntil: ((p: Promise<unknown>) => void) | null;
}> {
  let cfEnv: Record<string, any> | null = null;
  let modWaitUntil: ((p: Promise<unknown>) => void) | null = null;

  // 1. Astro 7 / @astrojs/cloudflare v14 标准静态字面量导入（切勿用变量或 @vite-ignore，否则 Workers 运行时无法解析）
  try {
    const mod: any = await import('cloudflare:workers');
    if (mod?.env && typeof mod.env === 'object') {
      cfEnv = mod.env;
    }
    if (typeof mod?.waitUntil === 'function') {
      modWaitUntil = (p) => mod.waitUntil(p);
    }
  } catch {
    // 非 Cloudflare Workers 环境（本地 Node.js / SSG 构建）
  }

  // 2. 兼容旧版 locals.runtime.env
  if (!cfEnv && (locals as any)?.runtime?.env) {
    cfEnv = (locals as any).runtime.env;
  }

  // 3. src/worker.ts fetch/scheduled 入口注入的运行时兜底
  const g = globalThis as any;
  if (!cfEnv && g.__quasarCfEnv && typeof g.__quasarCfEnv === 'object') {
    cfEnv = g.__quasarCfEnv;
  }

  const cfCtx = (locals as any)?.cfContext || (locals as any)?.runtime?.ctx || g.__quasarCfCtx;
  const waitUntil =
    cfCtx && typeof cfCtx.waitUntil === 'function'
      ? (p: Promise<unknown>) => cfCtx.waitUntil(p)
      : modWaitUntil;

  return { cfEnv, waitUntil };
}

function resolveBindingFromCfEnv(
  cfEnv: Record<string, any> | null | undefined,
  bindingOrder: string[],
  predicate: (candidate: any) => boolean
): { value: any; name: string } {
  if (!cfEnv) return { value: null, name: 'none' };
  for (const name of bindingOrder) {
    const candidate = cfEnv[name];
    if (predicate(candidate)) {
      return { value: candidate, name };
    }
  }
  return { value: null, name: 'none' };
}

let singletonLmdbKv: QuasarKvStore | null = null;
let singletonMemoryKv: QuasarKvStore | null = null;
let singletonWorkersMemoryKv: QuasarKvStore | null = null;
let singletonNoCacheKv: QuasarKvStore | null = null;

export function getStoreForLocalMode(
  mode: QuasarRuntimeMode,
  isCloudflareWorkers = false
): { store: QuasarKvStore; binding: string } {
  if (isCloudflareWorkers) {
    if (mode === 'no-cache' || mode === 'ssg') {
      if (!singletonNoCacheKv) singletonNoCacheKv = createNoCacheKvStore();
      return { store: singletonNoCacheKv, binding: 'NO_CACHE' };
    }
    // Cloudflare Workers 无本地磁盘：禁用 persistToDisk，避免触发 node:fs / setTimeout 异常
    if (!singletonWorkersMemoryKv) {
      singletonWorkersMemoryKv = createMemoryKvStore({
        namespace: 'cf_ephemeral_memory',
        fileName: 'kv-memory.json',
        persistToDisk: false,
        engineLabel: 'cf-ephemeral-lru',
      });
    }
    return { store: singletonWorkersMemoryKv, binding: 'CF_EPHEMERAL_LRU' };
  }
  if (mode === 'local-heavy') {
    if (!singletonLmdbKv) singletonLmdbKv = createLmdbKvStore();
    return { store: singletonLmdbKv, binding: 'LOCAL_LMDB' };
  }
  if (mode === 'no-cache' || mode === 'ssg') {
    if (!singletonNoCacheKv) singletonNoCacheKv = createNoCacheKvStore();
    return { store: singletonNoCacheKv, binding: 'NO_CACHE' };
  }
  if (!singletonMemoryKv) {
    singletonMemoryKv = createMemoryKvStore({
      namespace: 'node_memory',
      fileName: 'kv-memory.json',
      persistToDisk: true,
      engineLabel: 'node-memory-lru',
    });
  }
  return { store: singletonMemoryKv, binding: 'NODE_MEMORY_LRU' };
}

export async function resolveQuasarRuntime(
  locals?: App.Locals | null,
  kvBindingOrder: string[] = ['SESSION', 'ADMIN_KV', 'KV', 'EARTH_TELEMETRY_KV'],
  d1BindingOrder: string[] = ['DB', 'QUASAR_DB', 'D1']
): Promise<ResolvedQuasarRuntime> {
  const { cfEnv, waitUntil } = await resolveCfEnv(locals);

  const isWorkersRuntime =
    Boolean(cfEnv) ||
    typeof (globalThis as any).WebSocketPair !== 'undefined' ||
    (typeof navigator !== 'undefined' && /Cloudflare-Workers/i.test(navigator.userAgent || ''));

  const platform: 'cloudflare' | 'node' = isWorkersRuntime ? 'cloudflare' : 'node';
  const mode = detectRuntimeMode(cfEnv);
  const modeMeta = RUNTIME_MODE_CATALOG[mode];

  // 1. Cloudflare 纯云模式
  if (mode === 'cloudflare' && cfEnv) {
    const kvRes = resolveBindingFromCfEnv(
      cfEnv,
      kvBindingOrder,
      (c) => Boolean(c && typeof c.get === 'function' && typeof c.put === 'function')
    );
    const d1Res = resolveBindingFromCfEnv(
      cfEnv,
      d1BindingOrder,
      (c) => Boolean(c && typeof c.prepare === 'function')
    );

    if (kvRes.value) {
      return {
        mode,
        modeMeta,
        platform,
        cfEnv,
        kv: kvRes.value,
        kvBinding: kvRes.name,
        d1: d1Res.value,
        d1Binding: d1Res.name,
        waitUntil,
        isLocalCache: false,
        cacheEnabled: true,
        kvStats: { engine: 'cloudflare-kv', entries: -1, hits: -1, misses: -1, evictions: 0 },
        d1Stats: d1Res.value ? { engine: 'cloudflare-d1', path: d1Res.name, ready: true } : null,
      };
    }
  }

  // 2. 本地 3 模式或 Workers 未绑 KV 时的纯内存兜底（严禁在 Workers 上触发本地磁盘写入）
  const effectiveLocalMode: QuasarRuntimeMode = mode === 'cloudflare' ? 'node-memory' : mode;
  const { store, binding } = getStoreForLocalMode(effectiveLocalMode, isWorkersRuntime);
  const d1 = !isWorkersRuntime && effectiveLocalMode === 'local-heavy' ? await createSqliteD1Adapter() : null;

  return {
    mode: isWorkersRuntime ? mode : effectiveLocalMode,
    modeMeta: RUNTIME_MODE_CATALOG[isWorkersRuntime ? mode : effectiveLocalMode],
    platform,
    cfEnv,
    kv: store,
    kvBinding: binding,
    d1,
    d1Binding: d1 ? 'LOCAL_SQLITE_D1' : 'none',
    waitUntil,
    isLocalCache: true,
    cacheEnabled: effectiveLocalMode !== 'no-cache' && effectiveLocalMode !== 'ssg',
    kvStats: typeof store.stats === 'function' ? store.stats() : null,
    d1Stats: d1 && typeof d1.stats === 'function' ? d1.stats() : null,
  };
}
