// src/lib/runtime/nocache-kv.ts — 无缓存直读型适配器（内容与遥测缓存直通上游，仅保留安全鉴权/限流必需状态）
import { createMemoryKvStore, type KvListOptions, type KvListResult, type KvPutOptions, type KvStats, type QuasarKvStore } from './memory-kv';

const AUTH_CRITICAL_PREFIXES = [
  'admin:security:',
  'admin:webauthn:',
  'admin:rl:',
];

function isAuthCriticalKey(key: string): boolean {
  return AUTH_CRITICAL_PREFIXES.some((p) => key.startsWith(p));
}

export function createNoCacheKvStore(): QuasarKvStore {
  const authOnlyStore = createMemoryKvStore({
    namespace: 'nocache_auth',
    fileName: 'kv-auth-only.json',
    maxItems: 256,
    persistToDisk: true,
    engineLabel: 'no-cache (auth-only)',
  });

  let bypassedReads = 0;

  return {
    async get(key: string, type?: 'text' | 'json') {
      if (isAuthCriticalKey(key)) {
        return authOnlyStore.get(key, type);
      }
      bypassedReads += 1;
      return null;
    },
    async put(key: string, value: string, options?: KvPutOptions) {
      if (isAuthCriticalKey(key)) {
        return authOnlyStore.put(key, value, options);
      }
      // 无缓存模式：跳过所有非鉴权缓存写入
    },
    async delete(key: string) {
      if (isAuthCriticalKey(key)) {
        return authOnlyStore.delete(key);
      }
    },
    async list(options?: KvListOptions): Promise<KvListResult> {
      return authOnlyStore.list ? authOnlyStore.list(options) : { keys: [], list_complete: true };
    },
    stats(): KvStats {
      const authStats = authOnlyStore.stats ? authOnlyStore.stats() : { entries: 0, hits: 0, misses: 0, evictions: 0 };
      return {
        engine: 'no-cache-bypass',
        entries: authStats.entries,
        hits: 0,
        misses: bypassedReads,
        evictions: 0,
      };
    },
  };
}
