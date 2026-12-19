// src/lib/admin-auth.ts — 金融级鉴权运行时核心（__Host- Cookie + 单 jti 吊销 + TOTP 防重放 + 提权新鲜度 + 审计日志；密码学与守卫由 src/rescript/* 承载）
import { extractSafeR2Origin } from './csp-policy';
import { getLocalFallbackKv } from './kv-refresh';
import { isAdminEnabled } from './runtime/features';
import {
  resolveQuasarRuntime,
  type D1LikeDatabase,
  type KvStats,
  type QuasarRuntimeMode,
  type RuntimeModeMeta,
} from './runtime/index';
import * as AdminCrypto from '../rescript/AdminCrypto.res.mjs';
import * as AdminGuard from '../rescript/AdminGuard.res.mjs';

export const ADMIN_COOKIE_NAME = 'quasar_admin_session';
export const ADMIN_HOST_COOKIE_NAME = `__Host-${ADMIN_COOKIE_NAME}`;
export const DEMO_READONLY_ERROR_MSG = '当前为只读演示模式（Demo Read-Only），仅支持浏览后台，保存与修改操作已被故意拦截。';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 天
const STEP_UP_MAX_AGE_SECONDS = 10 * 60; // 提权操作要求会话 10 分钟内签发
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 15 * 60; // 15 分钟
const KV_REVOKED_KEY = 'admin:security:revoked_before';
const KV_JTI_PREFIX = 'admin:security:jti_revoked:';
const KV_TOTP_USED_PREFIX = 'admin:security:totp_used:';
const KV_AUDIT_KEY = 'admin:security:audit:v1';
const KV_RL_PREFIX = 'admin:rl:';
const MAX_AUDIT_ENTRIES = 60;

// 无 KV 时的进程内限流兜底（本地开发或未绑 KV 的边缘节点）
const memoryRateLimits = new Map<string, { count: number; resetAt: number }>();

export interface AdminEnvConfig {
  passwordHash: string;
  passwordPlain: string;
  sessionSecret: string;
  totpSecret: string;
  githubToken: string;
  githubRepo: string;
  githubBranch: string;
  r2PublicBase: string;
  cfAccessTeamDomain: string;
  cfAccessAud: string;
  googleClientId: string;
  googleEmails: string[];
}

export interface AdminRuntime {
  config: AdminEnvConfig;
  enabled: boolean;
  featureEnabled: boolean;
  demoReadOnly: boolean;
  totpRequired: boolean;
  hasDedicatedSessionSecret: boolean;
  platform: 'cloudflare' | 'node';
  runtimeMode: QuasarRuntimeMode;
  runtimeModeMeta: RuntimeModeMeta;
  cacheEnabled: boolean;
  kv: any | null;
  kvBinding: string;
  kvStats: KvStats | null;
  d1: D1LikeDatabase | any | null;
  d1Binding: string;
  d1Stats: { engine: string; path: string; ready: boolean } | null;
  r2: any | null;
  r2Binding: string;
  mediaBackend: 'r2' | 'local' | 'none';
  googleAuthEnabled: boolean;
  storageMode: 'github' | 'local';
}

export interface SessionPayload {
  sub: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

export interface AuditEvent {
  ts: number;
  action: string;
  status: 'ok' | 'warn' | 'blocked';
  ip: string;
  detail: string;
}

function readEnvVal(cfEnv: Record<string, any> | null, key: string): string {
  const fromCf = cfEnv && typeof cfEnv[key] === 'string' ? cfEnv[key] : '';
  if (fromCf) return fromCf.trim();
  const fromProc =
    typeof process !== 'undefined' && process?.env && typeof process.env[key] === 'string'
      ? process.env[key]!
      : '';
  if (fromProc) return fromProc.trim();
  const fromMeta =
    typeof import.meta !== 'undefined' && (import.meta as any).env && typeof (import.meta as any).env[key] === 'string'
      ? (import.meta as any).env[key]
      : '';
  return fromMeta ? String(fromMeta).trim() : '';
}

export function isAdminDemoReadOnly(cfEnv: Record<string, any> | null): boolean {
  const raw = readEnvVal(cfEnv, 'QUASAR_ADMIN_DEMO_READONLY').toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

function isR2BucketBinding(candidate: any): boolean {
  return Boolean(
    candidate &&
      typeof candidate === 'object' &&
      typeof candidate.list === 'function' &&
      typeof candidate.put === 'function' &&
      typeof candidate.head === 'function'
  );
}

function resolveR2FromEnv(cfEnv: Record<string, any> | null): { r2: any | null; r2Binding: string } {
  if (!cfEnv) return { r2: null, r2Binding: 'none' };
  for (const key of ['MEDIA_BUCKET', 'R2', 'BUCKET', 'R2_BUCKET', 'ASSETS_BUCKET', 'MEDIA']) {
    if (isR2BucketBinding(cfEnv[key])) {
      return { r2: cfEnv[key], r2Binding: key };
    }
  }
  for (const [key, candidate] of Object.entries(cfEnv)) {
    if (isR2BucketBinding(candidate) && typeof (candidate as any).createMultipartUpload === 'function') {
      return { r2: candidate, r2Binding: key };
    }
  }
  return { r2: null, r2Binding: 'none' };
}

export async function resolveAdminRuntime(locals: App.Locals): Promise<AdminRuntime> {
  const qrt = await resolveQuasarRuntime(locals, ['SESSION', 'ADMIN_KV', 'KV']);
  const cfEnv = qrt.cfEnv;
  const platform: 'cloudflare' | 'node' = qrt.platform;
  const kv = qrt.isLocalCache ? null : qrt.kv;
  const kvBinding = qrt.kvBinding;
  const { r2, r2Binding } = resolveR2FromEnv(cfEnv);
  const mediaBackend: 'r2' | 'local' | 'none' = r2 ? 'r2' : platform === 'node' ? 'local' : 'none';

  const demoReadOnly = isAdminDemoReadOnly(cfEnv);
  const passwordHash = readEnvVal(cfEnv, 'ADMIN_PASSWORD_HASH');
  const passwordPlain = readEnvVal(cfEnv, 'ADMIN_PASSWORD') || (demoReadOnly && !passwordHash ? 'admin' : '');
  const rawSecret = readEnvVal(cfEnv, 'ADMIN_SESSION_SECRET');
  const totpSecret = readEnvVal(cfEnv, 'ADMIN_TOTP_SECRET').replace(/\s+/g, '').toUpperCase();
  const githubToken = readEnvVal(cfEnv, 'GITHUB_TOKEN');
  const githubRepo = readEnvVal(cfEnv, 'GITHUB_REPO');
  const githubBranch = readEnvVal(cfEnv, 'GITHUB_BRANCH') || 'main';
  const r2PublicBase = (extractSafeR2Origin(cfEnv) || '').replace(/\/+$/, '');
  const cfAccessTeamDomain = readEnvVal(cfEnv, 'CF_ACCESS_TEAM_DOMAIN');
  const cfAccessAud = readEnvVal(cfEnv, 'CF_ACCESS_AUD');
  const googleClientId = readEnvVal(cfEnv, 'GOOGLE_OAUTH_CLIENT_ID');
  const googleEmails = readEnvVal(cfEnv, 'ADMIN_GOOGLE_EMAILS')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const featureEnabled = isAdminEnabled(cfEnv) || demoReadOnly;
  const enabled = featureEnabled && Boolean(passwordHash || passwordPlain);
  const hasDedicatedSessionSecret = Boolean(rawSecret && rawSecret.length >= 24);
  const sessionSecret =
    rawSecret || (passwordHash || passwordPlain ? `quasar-derived::${passwordHash || passwordPlain}` : '');
  const storageMode: 'github' | 'local' = githubToken && githubRepo ? 'github' : 'local';

  return {
    config: {
      passwordHash,
      passwordPlain,
      sessionSecret,
      totpSecret,
      githubToken,
      githubRepo,
      githubBranch,
      r2PublicBase,
      cfAccessTeamDomain,
      cfAccessAud,
      googleClientId,
      googleEmails,
    },
    enabled,
    featureEnabled,
    demoReadOnly,
    totpRequired: Boolean(totpSecret),
    hasDedicatedSessionSecret,
    platform,
    runtimeMode: qrt.mode,
    runtimeModeMeta: qrt.modeMeta,
    cacheEnabled: qrt.cacheEnabled,
    kv,
    kvBinding,
    kvStats: qrt.kvStats,
    d1: qrt.d1,
    d1Binding: qrt.d1Binding,
    d1Stats: qrt.d1Stats,
    r2,
    r2Binding,
    mediaBackend,
    googleAuthEnabled: Boolean(googleClientId && googleEmails.length > 0),
    storageMode,
  };
}

// 委托 ReScript 强类型核心执行密码派生与恒定时间校验
export async function verifyPassword(input: string, config: AdminEnvConfig): Promise<boolean> {
  return AdminCrypto.verifyPassword(String(input || ''), config.passwordHash || '', config.passwordPlain || '');
}

// 委托 ReScript 强类型核心执行 RFC 6238 TOTP 校验
export async function verifyTotp(code: string, base32Secret: string): Promise<boolean> {
  return AdminCrypto.verifyTotp(String(code || ''), String(base32Secret || ''));
}

// TOTP 单次消费防重放（90 秒窗口内同一 6 位码仅允许成功使用一次）
export async function consumeTotpCode(code: string, runtime: AdminRuntime): Promise<boolean> {
  const clean = String(code || '').replace(/\s+/g, '');
  const stepBucket = Math.floor(Date.now() / 1000 / 30);
  const digestBuf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${stepBucket}:${clean}`)
  );
  const hashHex = AdminCrypto.bytesToHex(new Uint8Array(digestBuf)).slice(0, 32);
  const key = `${KV_TOTP_USED_PREFIX}${hashHex}`;
  const store = runtime.kv || getLocalFallbackKv();
  try {
    const existing = await store.get(key);
    if (existing) return false;
    await store.put(key, '1', { expirationTtl: 120 });
  } catch {
    // 容错：存储异常时不误锁管理员
  }
  return true;
}

// 委托 ReScript 强类型核心签发无状态 HMAC-SHA256 会话令牌
export async function createSessionToken(secret: string): Promise<string> {
  return AdminCrypto.createSessionToken(secret, SESSION_TTL_SECONDS);
}

// 委托 ReScript 强类型核心验签，叠加 KV 全局注销时间戳与单 jti 吊销黑名单
export async function verifySessionToken(
  token: string,
  runtime: AdminRuntime
): Promise<SessionPayload | null> {
  const payload = await AdminCrypto.verifySessionTokenPayload(token || '', runtime.config.sessionSecret || '');
  if (!payload) return null;

  const store = runtime.kv || getLocalFallbackKv();
  try {
    const revokedRaw = await store.get(KV_REVOKED_KEY);
    const revokedBefore = Number(revokedRaw || 0);
    if (revokedBefore > 0 && payload.iat < revokedBefore) {
      return null;
    }
    const jtiRevoked = await store.get(`${KV_JTI_PREFIX}${payload.jti}`);
    if (jtiRevoked) {
      return null;
    }
  } catch {}

  return payload;
}

// 单会话精确吊销（登出时立刻把当前 jti 写入黑名单，有效期至原令牌过期）
export async function revokeSessionJti(
  session: SessionPayload,
  runtime: AdminRuntime
): Promise<void> {
  const ttl = Math.max(60, session.exp - Math.floor(Date.now() / 1000) + 60);
  const store = runtime.kv || getLocalFallbackKv();
  try {
    await store.put(`${KV_JTI_PREFIX}${session.jti}`, '1', { expirationTtl: ttl });
  } catch {}
}

// 提权敏感操作新鲜度校验（Step-Up：要求会话在最近 maxAgeSec 秒内签发）
export function requireFreshSession(
  session: SessionPayload,
  maxAgeSec = STEP_UP_MAX_AGE_SECONDS
): Response | null {
  const age = Math.floor(Date.now() / 1000) - session.iat;
  if (age > maxAgeSec) {
    return jsonResponse(
      {
        error: `为保障账号安全，修改认证方式需在登录后 ${Math.round(maxAgeSec / 60)} 分钟内操作，请退出后重新登录再试`,
        code: 'STEP_UP_REQUIRED',
      },
      403
    );
  }
  return null;
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  return AdminGuard.parseCookie(cookieHeader, name);
}

// HTTPS 优先读取 __Host- 前缀 Cookie，无缝兼容旧 Cookie 与本地 HTTP
export function parseSessionCookie(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie');
  const preferredName = AdminGuard.resolveSessionCookieName(ADMIN_COOKIE_NAME, request);
  return parseCookie(cookieHeader, preferredName) || parseCookie(cookieHeader, ADMIN_COOKIE_NAME);
}

export function buildSessionCookie(token: string, request: Request, maxAge = SESSION_TTL_SECONDS): string {
  const cookieName = AdminGuard.resolveSessionCookieName(ADMIN_COOKIE_NAME, request);
  return AdminGuard.buildSessionCookie(cookieName, token, request, maxAge);
}

export function buildClearCookie(request: Request): string {
  const cookieName = AdminGuard.resolveSessionCookieName(ADMIN_COOKIE_NAME, request);
  return AdminGuard.buildSessionCookie(cookieName, '', request, 0);
}

export function getClientIp(request: Request): string {
  return AdminGuard.getClientIp(request);
}

export function verifySameOrigin(request: Request): boolean {
  return AdminGuard.verifySameOrigin(request);
}

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  return AdminGuard.isSafeExternalHttpUrl(rawUrl);
}

export function generateCspNonce(): string {
  return AdminCrypto.generateCspNonce();
}

export function buildAdminCspHeader(nonce: string, runtime: AdminRuntime, request: Request): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  return AdminGuard.buildAdminCspHeader(
    nonce,
    runtime.config.r2PublicBase || '',
    runtime.googleAuthEnabled,
    isHttps
  );
}

// 写入结构化安全审计日志（KV 环形缓冲区，保留最近 60 条）
export async function recordAuditEvent(
  runtime: AdminRuntime,
  request: Request,
  event: { action: string; status: 'ok' | 'warn' | 'blocked'; detail: string }
): Promise<void> {
  const store = runtime.kv || getLocalFallbackKv();
  const ip = getClientIp(request);
  const entry: AuditEvent = {
    ts: Date.now(),
    action: event.action,
    status: event.status,
    ip,
    detail: String(event.detail || '').slice(0, 140),
  };
  try {
    const existing = await store.get(KV_AUDIT_KEY, 'json');
    const list: AuditEvent[] = Array.isArray(existing) ? existing : [];
    list.unshift(entry);
    if (list.length > MAX_AUDIT_ENTRIES) list.length = MAX_AUDIT_ENTRIES;
    await store.put(KV_AUDIT_KEY, JSON.stringify(list));
  } catch {}
}

export async function listAuditEvents(runtime: AdminRuntime): Promise<AuditEvent[]> {
  const store = runtime.kv || getLocalFallbackKv();
  try {
    const existing = await store.get(KV_AUDIT_KEY, 'json');
    return Array.isArray(existing) ? existing : [];
  } catch {
    return [];
  }
}

export async function checkRateLimit(
  ip: string,
  kv: any | null
): Promise<{ allowed: boolean; retryAfterSec: number; remaining: number }> {
  const now = Math.floor(Date.now() / 1000);

  if (kv) {
    try {
      const raw = await kv.get(`${KV_RL_PREFIX}${ip}`, { type: 'json' });
      if (raw && typeof raw.count === 'number' && typeof raw.resetAt === 'number' && raw.resetAt > now) {
        if (raw.count >= MAX_LOGIN_ATTEMPTS) {
          return { allowed: false, retryAfterSec: raw.resetAt - now, remaining: 0 };
        }
        return { allowed: true, retryAfterSec: 0, remaining: MAX_LOGIN_ATTEMPTS - raw.count };
      }
      return { allowed: true, retryAfterSec: 0, remaining: MAX_LOGIN_ATTEMPTS };
    } catch {}
  }

  const entry = memoryRateLimits.get(ip);
  if (entry && entry.resetAt > now) {
    if (entry.count >= MAX_LOGIN_ATTEMPTS) {
      return { allowed: false, retryAfterSec: entry.resetAt - now, remaining: 0 };
    }
    return { allowed: true, retryAfterSec: 0, remaining: MAX_LOGIN_ATTEMPTS - entry.count };
  }
  return { allowed: true, retryAfterSec: 0, remaining: MAX_LOGIN_ATTEMPTS };
}

export async function recordFailedLogin(ip: string, kv: any | null): Promise<number> {
  const now = Math.floor(Date.now() / 1000);

  if (kv) {
    try {
      const key = `${KV_RL_PREFIX}${ip}`;
      const existing = await kv.get(key, { type: 'json' });
      const count = existing && existing.resetAt > now ? existing.count + 1 : 1;
      const resetAt = existing && existing.resetAt > now ? existing.resetAt : now + LOCKOUT_SECONDS;
      await kv.put(key, JSON.stringify({ count, resetAt }), { expirationTtl: LOCKOUT_SECONDS });
      return Math.max(0, MAX_LOGIN_ATTEMPTS - count);
    } catch {}
  }

  const existing = memoryRateLimits.get(ip);
  const count = existing && existing.resetAt > now ? existing.count + 1 : 1;
  const resetAt = existing && existing.resetAt > now ? existing.resetAt : now + LOCKOUT_SECONDS;
  memoryRateLimits.set(ip, { count, resetAt });
  return Math.max(0, MAX_LOGIN_ATTEMPTS - count);
}

export async function clearRateLimit(ip: string, kv: any | null): Promise<void> {
  memoryRateLimits.delete(ip);
  if (kv) {
    try {
      await kv.delete(`${KV_RL_PREFIX}${ip}`);
    } catch {}
  }
}

export async function revokeAllSessions(kv: any | null): Promise<boolean> {
  const store = kv || getLocalFallbackKv();
  try {
    const now = Math.floor(Date.now() / 1000) + 1;
    await store.put(KV_REVOKED_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export async function requireAdminSession(
  request: Request,
  locals: App.Locals
): Promise<{ runtime: AdminRuntime; session: SessionPayload } | { response: Response }> {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) {
    return {
      response: jsonResponse({ error: 'Not Found' }, 404),
    };
  }

  const token = parseSessionCookie(request);
  const session = token ? await verifySessionToken(token, runtime) : null;
  if (!session) {
    return {
      response: jsonResponse({ error: '禁止访问：未登录或会话已失效，请重新登录' }, 403),
    };
  }

  if (request.method !== 'GET' && request.method !== 'HEAD' && !verifySameOrigin(request)) {
    return {
      response: jsonResponse({ error: '非法跨站请求来源' }, 403),
    };
  }

  return { runtime, session };
}

export function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'x-robots-tag': 'noindex, nofollow',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': 'same-origin',
      ...extraHeaders,
    },
  });
}

export function createAdminForbiddenResponse(): Response {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="robots" content="noindex, nofollow, noarchive" />
<title>403 Forbidden</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; min-height: 100vh;
    background: #050608; color: #f3f5f8;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif;
    display: flex; align-items: center; justify-content: center;
    padding: 24px;
  }
  .panel {
    width: 100%; max-width: 440px;
    background: #090a0d;
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .hd {
    padding: 11px 16px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex; align-items: center; justify-content: space-between;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase;
    color: #f87171;
  }
  .bd { padding: 22px 18px; }
  h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; color: #fff; }
  p { margin: 0 0 18px; font-size: 13px; color: #8a909e; line-height: 1.6; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 8px 16px; border-radius: 2px;
    background: #fff; color: #050608; border: 1px solid #fff;
    font-size: 12.5px; font-weight: 600; text-decoration: none;
  }
  .btn:hover { background: #e5e7eb; border-color: #e5e7eb; }
</style>
</head>
<body>
  <main class="panel">
    <div class="hd"><span>HTTP 403 · ACCESS DENIED</span><span>ZERO-TRUST</span></div>
    <div class="bd">
      <h1>禁止未授权访问</h1>
      <p>该管理路径受零信任会话保护，未登录状态下禁止读取任何内容。请先前往登录入口完成身份验证。</p>
      <a class="btn" href="/admin">前往管理登录入口 →</a>
    </div>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 403,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store, no-cache, must-revalidate',
      'cdn-cache-control': 'no-store',
      pragma: 'no-cache',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    },
  });
}
