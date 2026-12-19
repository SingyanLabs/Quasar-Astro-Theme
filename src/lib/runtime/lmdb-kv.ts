// src/lib/runtime/lmdb-kv.ts — 本地重量级 LMDB KV 适配器（对标 Cloudflare KV，支持 TTL / 元数据 / 前缀列表；未安装原生 lmdb 时优雅降级）
import { createMemoryKvStore, type KvListOptions, type KvListResult, type KvPutOptions, type KvStats, type QuasarKvStore } from './memory-kv';

interface LmdbRecord {
  v: string;
  exp: number | null;
  meta?: Record<string, any>;
}

const GLOBAL_LMDB_KEY = '__quasarLmdbInstance';

async function openNativeLmdb(): Promise<{ db: any; dbPath: string } | null> {
  const g = globalThis as any;
  if (g[GLOBAL_LMDB_KEY] !== undefined) {
    return g[GLOBAL_LMDB_KEY];
  }
  try {
    const path = await import('node:path');
    const fs = await import('node:fs/promises');
    const lmdbPkgName = 'lmdb';
    const lmdbMod: any = await import(/* @vite-ignore */ lmdbPkgName);
    const open = lmdbMod?.open || lmdbMod?.default?.open;
    if (typeof open !== 'function') {
      g[GLOBAL_LMDB_KEY] = null;
      return null;
    }
    const cwd = typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : '.';
    const dbPath = process.env?.QUASAR_LMDB_PATH || path.join(cwd, '.quasar-cache', 'lmdb');
    await fs.mkdir(dbPath, { recursive: true });
    const db = open({
      path: dbPath,
      compression: true,
      maxDbs: 8,
    });
    g[GLOBAL_LMDB_KEY] = { db, dbPath };
    return g[GLOBAL_LMDB_KEY];
  } catch {
    g[GLOBAL_LMDB_KEY] = null;
    return null;
  }
}

export function createLmdbKvStore(): QuasarKvStore {
  const fallbackStore = createMemoryKvStore({
    namespace: 'lmdb_fallback',
    fileName: 'kv-lmdb-fallback.json',
    maxItems: 4000,
    persistToDisk: true,
    engineLabel: 'lmdb-disk-fallback',
  });

  let hits = 0;
  let misses = 0;
  let activeDbPath = '.quasar-cache/lmdb';
  let usingFallback = false;

  return {
    async get(key: string, type?: 'text' | 'json') {
      const ctx = await openNativeLmdb();
      if (!ctx) {
        usingFallback = true;
        return fallbackStore.get(key, type);
      }
      usingFallback = false;
      activeDbPath = ctx.dbPath;

      const rec = ctx.db.get(key) as LmdbRecord | string | undefined;
      if (rec === undefined || rec === null) {
        misses += 1;
        return null;
      }

      let rawValue: string;
      if (typeof rec === 'string') {
        rawValue = rec;
      } else {
        if (rec.exp !== null && rec.exp <= Date.now()) {
          await ctx.db.remove(key);
          misses += 1;
          return null;
        }
        rawValue = rec.v;
      }

      hits += 1;
      if (type === 'json') {
        try {
          return JSON.parse(rawValue);
        } catch {
          return null;
        }
      }
      return rawValue;
    },

    async put(key: string, value: string, options?: KvPutOptions) {
      const ctx = await openNativeLmdb();
      if (!ctx) {
        usingFallback = true;
        return fallbackStore.put(key, value, options);
      }
      usingFallback = false;
      activeDbPath = ctx.dbPath;

      const now = Date.now();
      let exp: number | null = null;
      if (options?.expirationTtl && options.expirationTtl > 0) {
        exp = now + options.expirationTtl * 1000;
      } else if (options?.expiration && options.expiration > 0) {
        exp = options.expiration * 1000;
      }

      const rec: LmdbRecord = {
        v: String(value),
        exp,
        meta: options?.metadata,
      };
      await ctx.db.put(key, rec);
    },

    async delete(key: string) {
      const ctx = await openNativeLmdb();
      if (!ctx) {
        usingFallback = true;
        return fallbackStore.delete(key);
      }
      usingFallback = false;
      await ctx.db.remove(key);
    },

    async list(options?: KvListOptions): Promise<KvListResult> {
      const ctx = await openNativeLmdb();
      if (!ctx) {
        usingFallback = true;
        return fallbackStore.list ? fallbackStore.list(options) : { keys: [], list_complete: true };
      }
      usingFallback = false;
      const prefix = options?.prefix || '';
      const limit = options?.limit || 1000;
      const now = Date.now();
      const keys: KvListResult['keys'] = [];

      const rangeOpts = prefix ? { start: prefix, end: `${prefix}\uffff` } : {};
      for (const { key, value } of ctx.db.getRange(rangeOpts)) {
        const name = String(key);
        if (prefix && !name.startsWith(prefix)) break;
        const rec = value as LmdbRecord | string;
        if (typeof rec === 'object' && rec && rec.exp !== null && rec.exp <= now) {
          continue;
        }
        keys.push({
          name,
          expiration: typeof rec === 'object' && rec?.exp ? Math.floor(rec.exp / 1000) : undefined,
          metadata: typeof rec === 'object' ? rec?.meta : undefined,
        });
        if (keys.length >= limit) break;
      }
      return { keys, list_complete: keys.length < limit };
    },

    stats(): KvStats {
      if (usingFallback && fallbackStore.stats) {
        return { ...fallbackStore.stats(), engine: 'lmdb (disk-fallback)', fallback: true };
      }
      return {
        engine: 'lmdb-native',
        entries: -1,
        hits,
        misses,
        evictions: 0,
        fallback: false,
        path: activeDbPath,
      };
    },
  };
}
