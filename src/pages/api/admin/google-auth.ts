// src/pages/api/admin/google-auth.ts — Google Identity Services / Chrome 已登录谷歌账号免密登录验签接口
import type { APIRoute } from 'astro';
import {
  buildSessionCookie,
  checkRateLimit,
  clearRateLimit,
  createSessionToken,
  getClientIp,
  jsonResponse,
  recordAuditEvent,
  recordFailedLogin,
  requireAdminSession,
  requireFreshSession,
  resolveAdminRuntime,
  verifySameOrigin,
} from '../../../lib/admin-auth';

export const prerender = false;

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;

let cachedJwks: { keys: any[]; fetchedAt: number } | null = null;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function b64uDecode(str: string): Uint8Array | null {
  try {
    const clean = String(str || '').trim();
    const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((clean.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function getGoogleJwks(forceRefresh = false): Promise<any[]> {
  if (!forceRefresh && cachedJwks && Date.now() - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`获取 Google 公钥集失败 (${res.status})`);
  const data: any = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) return jsonResponse({ error: 'Not Found' }, 404);

  if (!verifySameOrigin(request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  if (!runtime.googleAuthEnabled) {
    return jsonResponse(
      { error: '未配置 GOOGLE_OAUTH_CLIENT_ID 或 ADMIN_GOOGLE_EMAILS 环境变量' },
      400
    );
  }

  const ip = getClientIp(request);
  const rl = await checkRateLimit(ip, runtime.kv);
  if (!rl.allowed) {
    const mins = Math.ceil(rl.retryAfterSec / 60);
    return jsonResponse(
      { error: `连续失败次数过多，请约 ${mins} 分钟后再试`, retryAfterSec: rl.retryAfterSec },
      429
    );
  }

  let body: { credential?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求体' }, 400);
  }

  const jwt = String(body.credential || '').trim();
  const parts = jwt.split('.');
  if (parts.length !== 3) {
    return jsonResponse({ error: '无效的 Google ID Token' }, 400);
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const headerBytes = b64uDecode(headerB64);
  const payloadBytes = b64uDecode(payloadB64);
  const sigBytes = b64uDecode(sigB64);
  if (!headerBytes || !payloadBytes || !sigBytes) {
    return jsonResponse({ error: 'Token 编码格式异常' }, 400);
  }

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(textDecoder.decode(headerBytes));
    payload = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return jsonResponse({ error: 'Token JSON 解析失败' }, 400);
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return jsonResponse({ error: '不支持的 Google Token 签名算法' }, 400);
  }

  // 1. 优先使用 Google 官方 JWKS 验证 RS256 密码学签名（先验签再信 Claims）
  try {
    let keys = await getGoogleJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) {
      keys = await getGoogleJwks(true);
      jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    }
    if (!jwk) {
      await recordFailedLogin(ip, runtime.kv);
      return jsonResponse({ error: '未找到匹配的 Google 公钥 (kid)' }, 401);
    }

    const pubKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const verified = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      pubKey,
      sigBytes,
      textEncoder.encode(`${headerB64}.${payloadB64}`)
    );
    if (!verified) {
      await recordFailedLogin(ip, runtime.kv);
      return jsonResponse({ error: 'Google ID Token 签名验证失败' }, 401);
    }
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Google 验签异常' }, 500);
  }

  // 2. 签名通过后再严格校验 iss / aud / exp / nbf / iat 与白名单邮箱
  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    await recordFailedLogin(ip, runtime.kv);
    return jsonResponse({ error: '非法的 Token 签发方' }, 401);
  }
  if (payload.aud !== runtime.config.googleClientId) {
    await recordFailedLogin(ip, runtime.kv);
    return jsonResponse({ error: 'Google Client ID 不匹配' }, 401);
  }
  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    return jsonResponse({ error: 'Google 登录凭证已过期，请重试' }, 401);
  }
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) {
    return jsonResponse({ error: 'Google 登录凭证尚未生效' }, 401);
  }
  if (typeof payload.iat === 'number' && payload.iat > now + 60) {
    return jsonResponse({ error: 'Google 登录凭证签发时间异常' }, 401);
  }

  const email = String(payload.email || '').trim().toLowerCase();
  if (!email || payload.email_verified !== true) {
    await recordFailedLogin(ip, runtime.kv);
    return jsonResponse({ error: '该谷歌账号邮箱未通过验证' }, 401);
  }
  if (!runtime.config.googleEmails.includes(email)) {
    await recordFailedLogin(ip, runtime.kv);
    await recordAuditEvent(runtime, request, { action: 'GOOGLE_DENIED', status: 'blocked', detail: '非白名单 Google 账号尝试登录' });
    return jsonResponse({ error: '该谷歌账号不在管理员白名单内' }, 403);
  }

  await clearRateLimit(ip, runtime.kv);
  const token = await createSessionToken(runtime.config.sessionSecret);
  await recordAuditEvent(runtime, request, { action: 'LOGIN_GOOGLE', status: 'ok', detail: `Google RS256 验签登录 (${email})` });
  return jsonResponse(
    { ok: true, method: 'google', email, name: payload.name || email },
    200,
    { 'set-cookie': buildSessionCookie(token, request) }
  );
};


function upsertEnvContent(raw: string, updates: Record<string, string>): string {
  const lines = raw ? raw.split(/\r?\n/) : [];
  const seen = new Set<string>();
  const out = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && Object.prototype.hasOwnProperty.call(updates, m[1])) {
      const k = m[1];
      seen.add(k);
      return `${k}=${updates[k]}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) {
      if (out.length > 0 && out[out.length - 1].trim() !== '') out.push('');
      out.push(`${k}=${v}`);
    }
  }
  return out.join('\n').replace(/\n*$/, '\n');
}

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  return jsonResponse({
    ok: true,
    enabled: auth.runtime.googleAuthEnabled,
    platform: auth.runtime.platform,
    canWriteEnv: auth.runtime.platform === 'node' || auth.runtime.storageMode === 'local',
    clientId: auth.runtime.config.googleClientId || '',
    emails: auth.runtime.config.googleEmails.join(', '),
  });
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;
  const stepUpErr = requireFreshSession(auth.session);
  if (stepUpErr) return stepUpErr;

  let body: { clientId?: string; emails?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求体' }, 400);
  }

  const clientId = String(body.clientId || '').trim();
  const emails = String(body.emails || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .join(',');

  if (clientId && !clientId.endsWith('.apps.googleusercontent.com')) {
    return jsonResponse({ error: 'Google Client ID 格式通常以 .apps.googleusercontent.com 结尾，请检查是否完整' }, 400);
  }
  if (clientId && !emails) {
    return jsonResponse({ error: '请至少填写一个允许免密登录的管理员 Google 邮箱' }, 400);
  }

  if (auth.runtime.platform === 'cloudflare' && auth.runtime.storageMode !== 'local') {
    return jsonResponse(
      { error: 'Cloudflare Workers 线上环境不支持直接修改 .env，请在 Cloudflare Dashboard → Variables and Secrets 中配置' },
      400
    );
  }

  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const envPath = path.resolve(process.cwd(), '.env');
    let existing = '';
    try {
      existing = await fs.readFile(envPath, 'utf-8');
    } catch {
      existing = '';
    }
    const nextContent = upsertEnvContent(existing, {
      GOOGLE_OAUTH_CLIENT_ID: clientId,
      ADMIN_GOOGLE_EMAILS: emails,
    });
    await fs.writeFile(envPath, nextContent, 'utf-8');

    // 同步更新当前 Node 进程环境变量，无需重启即可立即生效
    if (typeof process !== 'undefined' && process.env) {
      process.env.GOOGLE_OAUTH_CLIENT_ID = clientId;
      process.env.ADMIN_GOOGLE_EMAILS = emails;
    }

    return jsonResponse({
      ok: true,
      enabled: Boolean(clientId && emails),
      clientId,
      emails,
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '写入 .env 失败' }, 500);
  }
};
