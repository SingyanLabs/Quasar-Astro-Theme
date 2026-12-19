// src/lib/runtime/memory-kv.ts — 纯 Node.js 内存加速型 LRU + TTL KV 适配器（零原生依赖）

export interface KvPutOptions {
  expirationTtl?: number;
  expiration?: number;
  metadata?: Record<string, any>;
}

export interface KvListOptions {
  prefix?: string;
  limit?: number;
}

export interface KvListResult {
  keys: Array<{ name: string; expiration?: number; metadata?: Record<string, any> }>;
  list_complete: boolean;
}

export interface KvStats {
  engine: string;
  entries: number;
  hits: number;
  misses: number;
  evictions: number;
  fallback?: boolean;
  path?: string;
}

export interface QuasarKvStore {
  get(key: string, type?: 'text' | 'json'): Promise<any>;
  put(key: string, value: string, options?: KvPutOptions): Promise<void>;
  delete(key: string): Promise<void>;
  list?(options?: KvListOptions): Promise<KvListResult>;
  stats?(): KvStats;
}

interface MemoryEntry {
  value: string;
  expiresAt: number | null;
  metadata?: Record<string, any>;
}

interface MemoryState {
  map: Map<string, MemoryEntry>;
  hydrated: boolean;
  persistTimer: ReturnType<typeof setTimeout> | null;
  hits: number;
  misses: number;
  evictions: number;
}

const MAX_ITEMS_DEFAULT = 1500;
const LOCAL_CACHE_REL_DIR = '.quasar-cache';

function getGlobalMemoryState(namespace: string): MemoryState {
  const g = globalThis as any;
  const key = `__quasarMemKv_${namespace}`;
  if (!g[key]) {
    g[key] = {
      map: new Map<string, MemoryEntry>(),
      hydrated: false,
      persistTimer: null,
      hits: 0,
      misses: 0,
      evictions: 0,
    } satisfies MemoryState;
  }
  return g[key] as MemoryState;
}

async function resolveDiskPath(fileName: string): Promise<{ fs: any; filePath: string; dirPath: string } | null> {
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const cwd = typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : null;
    if (!cwd) return null;
    const dirPath = path.join(cwd, LOCAL_CACHE_REL_DIR);
    return { fs, dirPath, filePath: path.join(dirPath, fileName) };
  } catch {
    return null;
  }
}

export function createMemoryKvStore(options?: {
  namespace?: string;
  fileName?: string;
  maxItems?: number;
  persistToDisk?: boolean;
  engineLabel?: string;
}): QuasarKvStore {
  const namespace = options?.namespace || 'default';
  const fileName = options?.fileName || 'kv-memory.json';
  const envMax =
    typeof process !== 'undefined' && process.env?.QUASAR_MEM_CACHE_MAX_ITEMS
      ? Number(process.env.QUASAR_MEM_CACHE_MAX_ITEMS)
      : NaN;
  const maxItems = Number.isFinite(envMax) && envMax > 50 ? envMax : options?.maxItems || MAX_ITEMS_DEFAULT;
  const persistToDisk = options?.persistToDisk !== false;
  const engineLabel = options?.engineLabel || 'node-memory-lru';

  const state = getGlobalMemoryState(namespace);

  async function hydrate() {
    if (state.hydrated || !persistToDisk) {
      state.hydrated = true;
      return;
    }
    state.hydrated = true;
    const ctx = await resolveDiskPath(fileName);
    if (!ctx) return;
    try {
      const raw = await ctx.fs.readFile(ctx.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      const now = Date.now();
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') {
            state.map.set(k, { value: v, expiresAt: null });
          } else if (v && typeof v === 'object' && typeof (v as any).value === 'string') {
            const exp = typeof (v as any).expiresAt === 'number' ? (v as any).expiresAt : null;
            if (exp === null || exp > now) {
              state.map.set(k, { value: (v as any).value, expiresAt: exp, metadata: (v as any).metadata });
            }
          }
        }
      }
    } catch {
      // 首次冷启动或文件不存在
    }
  }

  function schedulePersist() {
    if (!persistToDisk) return;
    if (state.persistTimer) return;
    state.persistTimer = setTimeout(async () => {
      state.persistTimer = null;
      const ctx = await resolveDiskPath(fileName);
      if (!ctx) return;
      try {
        await ctx.fs.mkdir(ctx.dirPath, { recursive: true });
        const now = Date.now();
        const dump: Record<string, MemoryEntry> = {};
        for (const [k, entry] of state.map.entries()) {
          if (entry.expiresAt !== null && entry.expiresAt <= now) {
            state.map.delete(k);
            continue;
          }
          dump[k] = entry;
        }
        await ctx.fs.writeFile(ctx.filePath, JSON.stringify(dump), 'utf-8');
      } catch {
        // 只读环境静默退回纯内存
      }
    }, 180);
  }

  function evictIfNeeded() {
    while (state.map.size > maxItems) {
      const oldestKey = state.map.keys().next().value;
      if (oldestKey === undefined) break;
      state.map.delete(oldestKey);
      state.evictions += 1;
    }
  }

  return {
    async get(key: string, type?: 'text' | 'json') {
      await hydrate();
      const entry = state.map.get(key);
      if (!entry) {
        state.misses += 1;
        return null;
      }
      if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
        state.map.delete(key);
        state.misses += 1;
        return null;
      }
      // LRU refresh
      state.map.delete(key);
      state.map.set(key, entry);
      state.hits += 1;

      if (type === 'json') {
        try {
          return JSON.parse(entry.value);
        } catch {
          return null;
        }
      }
      return entry.value;
    },

    async put(key: string, value: string, putOpts?: KvPutOptions) {
      await hydrate();
      const now = Date.now();
      let expiresAt: number | null = null;
      if (putOpts?.expirationTtl && putOpts.expirationTtl > 0) {
        expiresAt = now + putOpts.expirationTtl * 1000;
      } else if (putOpts?.expiration && putOpts.expiration > 0) {
        expiresAt = putOpts.expiration * 1000;
      }
      state.map.delete(key);
      state.map.set(key, {
        value: String(value),
        expiresAt,
        metadata: putOpts?.metadata,
      });
      evictIfNeeded();
      schedulePersist();
    },

    async delete(key: string) {
      await hydrate();
      state.map.delete(key);
      schedulePersist();
    },

    async list(listOpts?: KvListOptions): Promise<KvListResult> {
      await hydrate();
      const prefix = listOpts?.prefix || '';
      const limit = listOpts?.limit || 1000;
      const now = Date.now();
      const keys: KvListResult['keys'] = [];
      for (const [name, entry] of state.map.entries()) {
        if (entry.expiresAt !== null && entry.expiresAt <= now) {
          state.map.delete(name);
          continue;
        }
        if (prefix && !name.startsWith(prefix)) continue;
        keys.push({
          name,
          expiration: entry.expiresAt ? Math.floor(entry.expiresAt / 1000) : undefined,
          metadata: entry.metadata,
        });
        if (keys.length >= limit) break;
      }
      return { keys, list_complete: keys.length < limit };
    },

    stats(): KvStats {
      return {
        engine: engineLabel,
        entries: state.map.size,
        hits: state.hits,
        misses: state.misses,
        evictions: state.evictions,
      };
    },
  };
}
