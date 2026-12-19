// src/pages/api/admin/auth.ts — 后台登录、状态探测、退出与全局会话注销
import type { APIRoute } from 'astro';
import {
  buildClearCookie,
  buildSessionCookie,
  checkRateLimit,
  clearRateLimit,
  consumeTotpCode,
  createSessionToken,
  getClientIp,
  jsonResponse,
  parseSessionCookie,
  recordAuditEvent,
  recordFailedLogin,
  resolveAdminRuntime,
  revokeAllSessions,
  revokeSessionJti,
  verifyPassword,
  verifySameOrigin,
  verifySessionToken,
  verifyTotp,
} from '../../../lib/admin-auth';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) {
    return jsonResponse({ enabled: false }, 404);
  }

  const token = parseSessionCookie(request);
  const session = token ? await verifySessionToken(token, runtime) : null;

  if (!session) {
    return jsonResponse({
      enabled: true,
      authenticated: false,
      totpRequired: runtime.totpRequired,
    });
  }

  return jsonResponse({
    enabled: true,
    authenticated: true,
    totpRequired: runtime.totpRequired,
    kvEnhanced: Boolean(runtime.kv),
    kvBinding: runtime.kvBinding,
    r2Available: Boolean(runtime.r2),
    storageMode: runtime.storageMode,
    githubRepo: runtime.storageMode === 'github' ? runtime.config.githubRepo : null,
    expiresAt: session.exp * 1000,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) {
    return jsonResponse({ error: 'Not Found' }, 404);
  }

  if (!verifySameOrigin(request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const ip = getClientIp(request);
  const rl = await checkRateLimit(ip, runtime.kv);
  if (!rl.allowed) {
    const mins = Math.ceil(rl.retryAfterSec / 60);
    await recordAuditEvent(runtime, request, { action: 'LOGIN_BLOCKED', status: 'blocked', detail: '触发分布式限流锁定' });
    return jsonResponse(
      { error: `连续失败次数过多，请约 ${mins} 分钟后再试`, retryAfterSec: rl.retryAfterSec },
      429
    );
  }

  let body: { password?: string; totp?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '请求格式错误' }, 400);
  }

  let passwordOk = false;
  try {
    passwordOk = await verifyPassword(String(body.password || ''), runtime.config);
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('100000') || msg.toLowerCase().includes('pbkdf2')) {
      return jsonResponse(
        { error: '当前 ADMIN_PASSWORD_HASH 迭代轮数超过 Cloudflare Workers 100,000 轮限制，请重新运行 node scripts/gen-admin-secret.mjs 生成 100,000 轮哈希并更新 Secret' },
        500
      );
    }
    return jsonResponse({ error: `密码校验异常：${msg || '内部错误'}` }, 500);
  }
  if (!passwordOk) {
    const remaining = await recordFailedLogin(ip, runtime.kv);
    await recordAuditEvent(runtime, request, { action: 'PASSWORD_FAIL', status: 'warn', detail: `密码校验失败（剩余 ${remaining} 次）` });
    return jsonResponse(
      { error: remaining > 0 ? `密码错误，还可尝试 ${remaining} 次` : '连续失败次数过多，已临时锁定 15 分钟' },
      401
    );
  }

  if (runtime.totpRequired) {
    const totpInput = String(body.totp || '');
    const totpOk = await verifyTotp(totpInput, runtime.config.totpSecret);
    if (!totpOk) {
      const remaining = await recordFailedLogin(ip, runtime.kv);
      await recordAuditEvent(runtime, request, { action: 'TOTP_FAIL', status: 'warn', detail: `二步验证码错误（剩余 ${remaining} 次）` });
      return jsonResponse(
        { error: remaining > 0 ? `6 位动态验证码错误，还可尝试 ${remaining} 次` : '连续失败次数过多，已临时锁定 15 分钟' },
        401
      );
    }
    const freshTotp = await consumeTotpCode(totpInput, runtime);
    if (!freshTotp) {
      await recordAuditEvent(runtime, request, { action: 'TOTP_REPLAY', status: 'blocked', detail: '拦截到重复使用的 6 位动态码' });
      return jsonResponse({ error: '该 6 位动态验证码已被使用，请等待下一周期新验证码' }, 401);
    }
  }

  await clearRateLimit(ip, runtime.kv);
  const token = await createSessionToken(runtime.config.sessionSecret);
  await recordAuditEvent(runtime, request, {
    action: 'LOGIN_PASSWORD',
    status: 'ok',
    detail: runtime.totpRequired ? 'PBKDF2 + TOTP 登录成功' : 'PBKDF2 密码登录成功',
  });

  return jsonResponse(
    {
      ok: true,
      kvEnhanced: Boolean(runtime.kv),
      storageMode: runtime.storageMode,
      r2Available: Boolean(runtime.r2),
    },
    200,
    { 'set-cookie': buildSessionCookie(token, request) }
  );
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const runtime = await resolveAdminRuntime(locals);
  if (!runtime.enabled) {
    return jsonResponse({ error: 'Not Found' }, 404);
  }

  if (!verifySameOrigin(request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const url = new URL(request.url);
  let revokedAll = false;

  const token = parseSessionCookie(request);
  const session = token ? await verifySessionToken(token, runtime) : null;
  if (session) {
    await revokeSessionJti(session, runtime);
    if (url.searchParams.get('all') === '1') {
      revokedAll = await revokeAllSessions(runtime.kv);
      await recordAuditEvent(runtime, request, { action: 'REVOKE_ALL', status: 'warn', detail: '已全局吊销所有设备会话' });
    } else {
      await recordAuditEvent(runtime, request, { action: 'LOGOUT', status: 'ok', detail: '单会话已退出并吊销 jti' });
    }
  }

  return jsonResponse(
    { ok: true, revokedAll },
    200,
    { 'set-cookie': buildClearCookie(request) }
  );
};
