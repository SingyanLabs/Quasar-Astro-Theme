// src/pages/api/admin/webauthn.ts — 纯 Web Crypto 实现的 FIDO2 / WebAuthn 接口（支持 Passkey 通行密钥 & 硬件安全密钥）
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
  type AdminRuntime,
} from '../../../lib/admin-auth';
import { getLocalFallbackKv } from '../../../lib/kv-refresh';

export const prerender = false;

const CREDENTIALS_KV_KEY = 'admin:webauthn:credentials:v1';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface StoredWebAuthnCred {
  id: string; // base64url credentialId
  name: string;
  kind: 'passkey' | 'security-key';
  publicKeySpki: string; // base64url SubjectPublicKeyInfo DER
  alg: number; // -7 (ES256) or -257 (RS256)
  signCount?: number;
  createdAt: string;
}

const KV_CHAL_USED_PREFIX = 'admin:webauthn:used_chal:';

async function consumeWebAuthnChallenge(challenge: string, runtime: AdminRuntime): Promise<boolean> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(challenge));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const key = `${KV_CHAL_USED_PREFIX}${hex}`;
  const store = runtime.kv || getLocalFallbackKv();
  try {
    const used = await store.get(key);
    if (used) return false;
    await store.put(key, '1', { expirationTtl: 360 });
  } catch {}
  return true;
}

function b64uEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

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

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function signChallengeToken(
  payload: { challenge: string; purpose: 'register' | 'login'; kind?: string; exp: number },
  secret: string
): Promise<string> {
  const encoded = b64uEncode(textEncoder.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, textEncoder.encode(`webauthn:${encoded}`)));
  return `${encoded}.${b64uEncode(sig)}`;
}

async function verifyChallengeToken(
  token: string,
  expectedPurpose: 'register' | 'login',
  secret: string
): Promise<{ challenge: string; kind?: string } | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sigStr] = parts;
  const providedSig = b64uDecode(sigStr);
  if (!providedSig) return null;

  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, textEncoder.encode(`webauthn:${encoded}`)));
  if (!timingSafeEqual(providedSig, expectedSig)) return null;

  const rawBytes = b64uDecode(encoded);
  if (!rawBytes) return null;
  try {
    const parsed = JSON.parse(textDecoder.decode(rawBytes));
    if (parsed.purpose !== expectedPurpose) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    if (typeof parsed.challenge !== 'string' || !parsed.challenge) return null;
    return { challenge: parsed.challenge, kind: parsed.kind };
  } catch {
    return null;
  }
}

// ASN.1 DER ECDSA 签名转为 Web Crypto 所需的 IEEE P1363 (r || s, 64 bytes)
function derToP1363(der: Uint8Array, size = 32): Uint8Array | null {
  if (der.length < 8 || der[0] !== 0x30) return null;
  let offset = 2;
  if (der[1] & 0x80) {
    const lenBytes = der[1] & 0x7f;
    offset = 2 + lenBytes;
  }
  if (der[offset] !== 0x02) return null;
  const rLen = der[offset + 1];
  const rStart = offset + 2;
  const rBytes = der.slice(rStart, rStart + rLen);
  offset = rStart + rLen;

  if (der[offset] !== 0x02) return null;
  const sLen = der[offset + 1];
  const sStart = offset + 2;
  const sBytes = der.slice(sStart, sStart + sLen);

  const fit = (src: Uint8Array) => {
    let s = src;
    while (s.length > 0 && s[0] === 0x00) s = s.slice(1);
    if (s.length > size) return null;
    const out = new Uint8Array(size);
    out.set(s, size - s.length);
    return out;
  };

  const r = fit(rBytes);
  const s = fit(sBytes);
  if (!r || !s) return null;
  const combined = new Uint8Array(size * 2);
  combined.set(r, 0);
  combined.set(s, size);
  return combined;
}

async function importCredentialPublicKey(spkiB64u: string, alg: number): Promise<CryptoKey> {
  const spki = b64uDecode(spkiB64u);
  if (!spki) throw new Error('无效公钥编码');
  if (alg === -7) {
    return crypto.subtle.importKey(
      'spki',
      spki,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  }
  if (alg === -257) {
    return crypto.subtle.importKey(
      'spki',
      spki,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
  }
  throw new Error(`不支持的密钥算法 (${alg})，仅支持 ES256 (-7) 与 RS256 (-257)`);
}

function getCredStore(runtime: AdminRuntime) {
  return runtime.kv || getLocalFallbackKv();
}

async function loadCredentials(runtime: AdminRuntime): Promise<StoredWebAuthnCred[]> {
  try {
    const raw = await getCredStore(runtime).get(CREDENTIALS_KV_KEY, 'json');
    if (Array.isArray(raw)) return raw;
  } catch {}
  return [];
}

async function saveCredentials(runtime: AdminRuntime, list: StoredWebAuthnCred[]) {
  await getCredStore(runtime).put(CREDENTIALS_KV_KEY, JSON.stringify(list));
}

function resolveRpInfo(request: Request) {
  const url = new URL(request.url);
  return {
    rpId: url.hostname,
    origin: url.origin,
  };
}

export const GET: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) return jsonResponse({ error: 'Not Found' }, 404);

  const creds = await loadCredentials(runtime);
  const auth = await requireAdminSession(request, locals);
  const isAuthed = !('response' in auth);

  if (isAuthed) {
    return jsonResponse({
      ok: true,
      credentials: creds.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        alg: c.alg,
        createdAt: c.createdAt,
      })),
    });
  }

  return jsonResponse({
    ok: true,
    total: creds.length,
    hasPasskey: creds.some((c) => c.kind === 'passkey'),
    hasSecurityKey: creds.some((c) => c.kind === 'security-key'),
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) return jsonResponse({ error: 'Not Found' }, 404);

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求体' }, 400);
  }

  const action = String(body.action || '');
  const { rpId, origin } = resolveRpInfo(request);

  // ==================== 1. 注册前准备（需管理员已登录） ====================
  if (action === 'register-options') {
    const auth = await requireAdminSession(request, locals);
    if ('response' in auth) return auth.response;

    const kind: 'passkey' | 'security-key' = body.kind === 'security-key' ? 'security-key' : 'passkey';
    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    const challenge = b64uEncode(rand);
    const challengeToken = await signChallengeToken(
      { challenge, purpose: 'register', kind, exp: Date.now() + CHALLENGE_TTL_MS },
      runtime.config.sessionSecret
    );

    const existing = await loadCredentials(runtime);
    const userId = b64uEncode(textEncoder.encode('quasar-admin-owner'));

    return jsonResponse({
      ok: true,
      challengeToken,
      publicKey: {
        challenge,
        rp: { name: 'Quasar Admin Studio', id: rpId },
        user: {
          id: userId,
          name: 'admin',
          displayName: 'Site Administrator',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        timeout: 60000,
        attestation: 'none',
        excludeCredentials: existing.map((c) => ({ id: c.id, type: 'public-key' })),
        authenticatorSelection:
          kind === 'passkey'
            ? {
                authenticatorAttachment: 'platform',
                residentKey: 'preferred',
                userVerification: 'preferred',
              }
            : {
                authenticatorAttachment: 'cross-platform',
                residentKey: 'discouraged',
                userVerification: 'discouraged',
              },
      },
    });
  }

  // ==================== 2. 完成注册并保存公钥（需管理员已登录） ====================
  if (action === 'register-verify') {
    const auth = await requireAdminSession(request, locals);
    if ('response' in auth) return auth.response;
    const stepUpErr = requireFreshSession(auth.session);
    if (stepUpErr) return stepUpErr;

    const verifiedChallenge = await verifyChallengeToken(
      String(body.challengeToken || ''),
      'register',
      runtime.config.sessionSecret
    );
    if (!verifiedChallenge) {
      return jsonResponse({ error: '注册挑战已过期，请重试' }, 400);
    }

    const credId = String(body.id || '').trim();
    const clientDataBytes = b64uDecode(String(body.clientDataJSON || ''));
    const publicKeySpki = String(body.publicKeySpki || '').trim();
    const alg = Number(body.alg || -7);
    if (!credId || !clientDataBytes || !publicKeySpki) {
      return jsonResponse({ error: '浏览器未返回完整公钥数据，请使用新版 Chrome / Edge / Safari' }, 400);
    }

    let clientData: any;
    try {
      clientData = JSON.parse(textDecoder.decode(clientDataBytes));
    } catch {
      return jsonResponse({ error: 'clientDataJSON 解析失败' }, 400);
    }

    if (clientData.type !== 'webauthn.create') {
      return jsonResponse({ error: '无效的 WebAuthn 注册类型' }, 400);
    }
    if (clientData.challenge !== verifiedChallenge.challenge) {
      return jsonResponse({ error: '挑战值校验失败' }, 400);
    }
    if (clientData.origin !== origin) {
      return jsonResponse({ error: `来源不匹配：${clientData.origin}` }, 400);
    }

    // 校验公钥可被 Web Crypto 正确导入
    try {
      await importCredentialPublicKey(publicKeySpki, alg);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || '公钥格式校验失败' }, 400);
    }

    const kind: 'passkey' | 'security-key' =
      verifiedChallenge.kind === 'security-key' ? 'security-key' : 'passkey';
    const fallbackName = kind === 'passkey' ? 'Passkey 通行密钥' : '硬件安全密钥';
    const name = String(body.name || '').trim().slice(0, 48) || fallbackName;

    const list = await loadCredentials(runtime);
    const filtered = list.filter((c) => c.id !== credId);
    filtered.push({
      id: credId,
      name,
      kind,
      publicKeySpki,
      alg,
      createdAt: new Date().toISOString(),
    });
    await saveCredentials(runtime, filtered);

    return jsonResponse({ ok: true, id: credId, name, kind });
  }

  // ==================== 3. 登录挑战下发（公开） ====================
  if (action === 'login-options') {
    const kind = body.kind === 'passkey' || body.kind === 'security-key' ? body.kind : null;
    const creds = await loadCredentials(runtime);
    if (!creds.length) {
      return jsonResponse(
        { error: '尚未绑定任何 Passkey 或硬件安全密钥，请先使用密码登录后在「后台设置」中绑定' },
        400
      );
    }

    const filtered = kind ? creds.filter((c) => c.kind === kind) : creds;
    if (kind && !filtered.length) {
      return jsonResponse(
        {
          error:
            kind === 'passkey'
              ? '尚未绑定 Passkey 通行密钥，请先在「后台设置」中绑定'
              : '尚未绑定硬件安全密钥，请先在「后台设置」中绑定',
        },
        400
      );
    }

    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    const challenge = b64uEncode(rand);
    const challengeToken = await signChallengeToken(
      { challenge, purpose: 'login', kind: kind || undefined, exp: Date.now() + CHALLENGE_TTL_MS },
      runtime.config.sessionSecret
    );

    return jsonResponse({
      ok: true,
      challengeToken,
      publicKey: {
        challenge,
        rpId,
        timeout: 60000,
        userVerification: kind === 'passkey' ? 'preferred' : 'discouraged',
        allowCredentials: filtered.map((c) => ({
          id: c.id,
          type: 'public-key',
          transports: c.kind === 'passkey' ? ['internal', 'hybrid'] : ['usb', 'nfc', 'ble'],
        })),
      },
    });
  }

  // ==================== 4. 验签并签发管理员会话（公开） ====================
  if (action === 'login-verify') {
    const ip = getClientIp(request);
    const rate = await checkRateLimit(ip, runtime.kv);
    if (!rate.allowed) {
      await recordAuditEvent(runtime, request, { action: 'LOGIN_RATE_LIMITED', status: 'blocked', detail: 'WebAuthn 登录触发 IP 限流' });
      return jsonResponse({ error: `尝试次数过多，请 ${Math.ceil(rate.retryAfter / 60)} 分钟后再试` }, 429);
    }
    const verifiedChallenge = await verifyChallengeToken(
      String(body.challengeToken || ''),
      'login',
      runtime.config.sessionSecret
    );
    if (!verifiedChallenge) {
      return jsonResponse({ error: '登录挑战已过期，请重试' }, 400);
    }

    const credId = String(body.id || '').trim();
    const clientDataBytes = b64uDecode(String(body.clientDataJSON || ''));
    const authDataBytes = b64uDecode(String(body.authenticatorData || ''));
    const sigBytes = b64uDecode(String(body.signature || ''));
    if (!credId || !clientDataBytes || !authDataBytes || !sigBytes) {
      return jsonResponse({ error: '缺少必要验签参数' }, 400);
    }

    const creds = await loadCredentials(runtime);
    const cred = creds.find((c) => c.id === credId);
    if (!cred) {
      return jsonResponse({ error: '未识别的安全密钥，请确认已在后台绑定' }, 401);
    }

    let clientData: any;
    try {
      clientData = JSON.parse(textDecoder.decode(clientDataBytes));
    } catch {
      return jsonResponse({ error: 'clientDataJSON 解析失败' }, 400);
    }

    if (clientData.type !== 'webauthn.get') {
      return jsonResponse({ error: '无效的认证类型' }, 400);
    }
    if (clientData.challenge !== verifiedChallenge.challenge) {
      return jsonResponse({ error: '挑战值校验失败' }, 401);
    }
    if (clientData.origin !== origin) {
      return jsonResponse({ error: '来源域名不匹配' }, 401);
    }

    // 校验 rpIdHash 与 User Presence 标志位
    if (authDataBytes.length < 37) {
      return jsonResponse({ error: 'authenticatorData 长度异常' }, 400);
    }
    const expectedRpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(rpId)));
    const actualRpIdHash = authDataBytes.slice(0, 32);
    if (!timingSafeEqual(expectedRpIdHash, actualRpIdHash)) {
      return jsonResponse({ error: 'RP ID 校验失败' }, 401);
    }
    const challengeFresh = await consumeWebAuthnChallenge(verifiedChallenge.challenge, runtime);
    if (!challengeFresh) {
      await recordFailedLogin(ip, runtime.kv);
      await recordAuditEvent(runtime, request, { action: 'WEBAUTHN_REPLAY', status: 'blocked', detail: '拦截到重放的 WebAuthn Challenge' });
      return jsonResponse({ error: '登录挑战已失效，请重新发起验证' }, 401);
    }
    const flags = authDataBytes[32];
    if ((flags & 0x01) === 0) {
      return jsonResponse({ error: '未检测到用户确认操作 (UP)' }, 401);
    }
    const signCount =
      ((authDataBytes[33] << 24) >>> 0) +
      (authDataBytes[34] << 16) +
      (authDataBytes[35] << 8) +
      authDataBytes[36];

    // 验签：signedData = authenticatorData || SHA-256(clientDataJSON)
    const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
    const signedData = new Uint8Array(authDataBytes.length + clientDataHash.length);
    signedData.set(authDataBytes, 0);
    signedData.set(clientDataHash, authDataBytes.length);

    let verified = false;
    try {
      const pubKey = await importCredentialPublicKey(cred.publicKeySpki, cred.alg);
      if (cred.alg === -7) {
        const p1363 = derToP1363(sigBytes, 32);
        if (!p1363) return jsonResponse({ error: 'ECDSA 签名格式异常' }, 400);
        verified = await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          pubKey,
          p1363,
          signedData
        );
      } else if (cred.alg === -257) {
        verified = await crypto.subtle.verify(
          { name: 'RSASSA-PKCS1-v1_5' },
          pubKey,
          sigBytes,
          signedData
        );
      }
    } catch {
      verified = false;
    }

    if (!verified) {
      await recordFailedLogin(ip, runtime.kv);
      await recordAuditEvent(runtime, request, { action: 'WEBAUTHN_FAIL', status: 'warn', detail: `密钥签名校验失败 (${cred.name})` });
      return jsonResponse({ error: '安全密钥签名验证失败' }, 401);
    }

    // FIDO2 signCount 克隆检测：若硬件密钥计数器支持递增且出现回退，立刻拦截
    const prevCount = typeof cred.signCount === 'number' ? cred.signCount : 0;
    if (prevCount > 0 && signCount > 0 && signCount <= prevCount) {
      await recordFailedLogin(ip, runtime.kv);
      await recordAuditEvent(runtime, request, { action: 'CLONE_DETECTED', status: 'blocked', detail: `安全密钥计数器回退 (${signCount} <= ${prevCount})，疑似克隆` });
      return jsonResponse({ error: '检测到安全密钥计数器异常，已拦截登录' }, 401);
    }
    if (signCount > prevCount) {
      cred.signCount = signCount;
      await saveCredentials(runtime, creds);
    }

    await clearRateLimit(ip, runtime.kv);
    const token = await createSessionToken(runtime.config.sessionSecret);
    await recordAuditEvent(runtime, request, { action: 'LOGIN_WEBAUTHN', status: 'ok', detail: `${cred.kind === 'passkey' ? 'Passkey' : '硬件安全密钥'} 登录 (${cred.name})` });
    return jsonResponse(
      { ok: true, method: cred.kind, name: cred.name },
      200,
      { 'set-cookie': buildSessionCookie(token, request) }
    );
  }

  return jsonResponse({ error: '不支持的操作类型' }, 400);
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;
  const stepUpErr = requireFreshSession(auth.session);
  if (stepUpErr) return stepUpErr;

  let body: { id?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求' }, 400);
  }
  const id = String(body.id || '').trim();
  if (!id) return jsonResponse({ error: '缺少凭证 ID' }, 400);

  const list = await loadCredentials(auth.runtime);
  const next = list.filter((c) => c.id !== id);
  await saveCredentials(auth.runtime, next);
  await recordAuditEvent(auth.runtime, request, { action: 'WEBAUTHN_DELETE', status: 'warn', detail: `移除安全凭证 (${id.slice(0, 12)}...)` });
  return jsonResponse({ ok: true, remaining: next.length });
};
