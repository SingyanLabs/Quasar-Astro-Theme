// src/lib/runtime/sqlite-d1.ts — 本地重量级 SQLite D1 兼容适配器（对标 Cloudflare D1：优先使用 Node.js 内置 node:sqlite，其次 better-sqlite3）

export interface D1Result<T = Record<string, any>> {
  results: T[];
  success: boolean;
  meta: {
    duration: number;
    changes?: number;
    last_row_id?: number;
    engine: string;
  };
}

export interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = Record<string, any>>(colName?: string): Promise<T | null>;
  all<T = Record<string, any>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1LikeDatabase {
  prepare(sql: string): D1PreparedStatement;
  exec(sql: string): Promise<{ count: number; duration: number }>;
  batch<T = Record<string, any>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  stats?(): { engine: string; path: string; ready: boolean };
}

const GLOBAL_SQLITE_KEY = '__quasarSqliteD1';

const INIT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS quasar_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  ip TEXT NOT NULL,
  detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quasar_audit_ts ON quasar_audit_logs(ts DESC);

CREATE TABLE IF NOT EXISTS quasar_cache_meta (
  cache_key TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  ttl_seconds INTEGER NOT NULL DEFAULT 0,
  byte_size INTEGER NOT NULL DEFAULT 0
);
`;

async function openSqliteHandle(): Promise<{ db: any; engine: string; dbPath: string } | null> {
  const g = globalThis as any;
  if (g[GLOBAL_SQLITE_KEY] !== undefined) {
    return g[GLOBAL_SQLITE_KEY];
  }

  try {
    const path = await import('node:path');
    const fs = await import('node:fs/promises');
    const cwd = typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : '.';
    const dirPath = path.join(cwd, '.quasar-cache');
    await fs.mkdir(dirPath, { recursive: true });
    const dbPath = process.env?.QUASAR_SQLITE_PATH || path.join(dirPath, 'quasar.sqlite');

    // 1. 优先使用 Node.js 22.5+ / Node 26 内置 node:sqlite（零编译、极速）
    try {
      const nodeSqliteId = 'node:sqlite';
      const sqliteMod: any = await import(/* @vite-ignore */ nodeSqliteId);
      if (sqliteMod?.DatabaseSync) {
        const db = new sqliteMod.DatabaseSync(dbPath);
        db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;');
        db.exec(INIT_SCHEMA_SQL);
        g[GLOBAL_SQLITE_KEY] = { db, engine: 'node:sqlite (WAL)', dbPath };
        return g[GLOBAL_SQLITE_KEY];
      }
    } catch {
      // fallback to better-sqlite3
    }

    // 2. 备选 better-sqlite3
    try {
      const betterId = 'better-sqlite3';
      const betterMod: any = await import(/* @vite-ignore */ betterId);
      const Database = betterMod?.default || betterMod;
      if (typeof Database === 'function') {
        const db = new Database(dbPath);
        db.pragma('journal_mode = WAL');
        db.pragma('synchronous = NORMAL');
        db.exec(INIT_SCHEMA_SQL);
        g[GLOBAL_SQLITE_KEY] = { db, engine: 'better-sqlite3 (WAL)', dbPath };
        return g[GLOBAL_SQLITE_KEY];
      }
    } catch {
      // no sqlite available
    }

    g[GLOBAL_SQLITE_KEY] = null;
    return null;
  } catch {
    g[GLOBAL_SQLITE_KEY] = null;
    return null;
  }
}

export async function createSqliteD1Adapter(): Promise<D1LikeDatabase | null> {
  const handle = await openSqliteHandle();
  if (!handle) return null;

  const { db, engine, dbPath } = handle;

  function makePrepared(sql: string, boundArgs: any[] = []): D1PreparedStatement {
    return {
      bind(...values: any[]) {
        return makePrepared(sql, values);
      },
      async first<T = Record<string, any>>(colName?: string): Promise<T | null> {
        const stmt = db.prepare(sql);
        const row = stmt.get(...boundArgs);
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T | null;
        return row as T;
      },
      async all<T = Record<string, any>>(): Promise<D1Result<T>> {
        const t0 = Date.now();
        const stmt = db.prepare(sql);
        const rows = stmt.all(...boundArgs) as T[];
        return {
          results: Array.isArray(rows) ? rows : [],
          success: true,
          meta: { duration: Date.now() - t0, engine },
        };
      },
      async run(): Promise<D1Result> {
        const t0 = Date.now();
        const stmt = db.prepare(sql);
        const info = stmt.run(...boundArgs);
        return {
          results: [],
          success: true,
          meta: {
            duration: Date.now() - t0,
            changes: Number(info?.changes ?? 0),
            last_row_id: Number(info?.lastInsertRowid ?? 0),
            engine,
          },
        };
      },
    };
  }

  return {
    prepare(sql: string) {
      return makePrepared(sql);
    },
    async exec(sql: string) {
      const t0 = Date.now();
      db.exec(sql);
      return { count: 1, duration: Date.now() - t0 };
    },
    async batch<T = Record<string, any>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      for (const stmt of statements) {
        out.push(await stmt.all<T>());
      }
      return out;
    },
    stats() {
      return { engine, path: dbPath, ready: true };
    },
  };
}
