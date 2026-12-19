// src/middleware.ts — 全局后台安全守门中间件（前置 Session 验签 + 写操作强制同源校验，与各路由内鉴权形成双保险）
import { defineMiddleware } from 'astro:middleware';
import { SEO_CONFIG } from './config';
import {
  createAdminForbiddenResponse,
  generateCspNonce,
  jsonResponse,
  requireAdminSession,
  verifySameOrigin,
} from './lib/admin-auth';
import { applyHttpCachePolicy } from './lib/http-cache';
import { isAdminEnabled, resolveCfEnv, resolveQuasarRuntime } from './lib/runtime/index';
import {
  buildPublicCspHeader,
  buildReportingEndpointsHeader,
  buildReportToHeader,
  collectSiteMarkdownAutoOrigins,
  extractRenderedMediaOrigins,
  extractSafeR2Origin,
  injectNonceIntoHtml,
  loadActiveCspPolicy,
  mergeExtractedOrigins,
} from './lib/csp-policy';

const ROOT_VERIFY_FILE_RE = /^\/[A-Za-z0-9._-]{1,128}\.(txt|html|xml)$/i;

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const { cfEnv } = await resolveCfEnv(context.locals);

  // 全局管理后台开关硬拦截：QUASAR_ENABLE_ADMIN=false 时，彻底关闭 /admin* 与 /api/admin/*（含登录/OAuth/WebAuthn 接口）
  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/');
  if (isAdminPath && !isAdminEnabled(cfEnv)) {
    if (pathname.startsWith('/api/admin/')) {
      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'private, no-store',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
    return new Response('Not Found', {
      status: 404,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  // 零信任后台子路径门禁：除 /admin（登录入口）外，所有 /admin/* 子页面未登录一律硬拦截返回 403（防止路径探测与未授权访问）
  if (pathname.startsWith('/admin/') && pathname !== '/admin/') {
    const auth = await requireAdminSession(context.request, context.locals);
    if ('response' in auth) {
      return createAdminForbiddenResponse();
    }
  }

  if (!pathname.startsWith('/api/admin/')) {
    const reqMethod = context.request.method.toUpperCase();
    if ((reqMethod === 'GET' || reqMethod === 'HEAD') && ROOT_VERIFY_FILE_RE.test(pathname)) {
      const targetName = pathname.slice(1);
      const list = Array.isArray((SEO_CONFIG as any)?.verifyFiles) ? (SEO_CONFIG as any).verifyFiles : [];
      const matched = list.find(
        (item: any) => item && typeof item.filename === 'string' && item.filename.trim().replace(/^\/+/, '') === targetName
      );
      if (matched && typeof matched.content === 'string') {
        const lower = targetName.toLowerCase();
        const contentType = lower.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : lower.endsWith('.xml')
            ? 'application/xml; charset=utf-8'
            : 'text/plain; charset=utf-8';
        return new Response(reqMethod === 'HEAD' ? null : matched.content, {
          status: 200,
          headers: {
            'content-type': contentType,
            'cache-control': 'public, max-age=300',
            'x-content-type-options': 'nosniff',
          },
        });
      }
    }

    const response = await next();
    if (response.status === 101 || response.status === 204 || response.status === 304) return response;

    // Cloudflare Edge Cache (caches.default.match) 返回的 Response 头不可变，必须复制 Headers 后重建 Response
    const headers = new Headers(response.headers);
    let mutated = false;
    const ensureHeader = (name: string, value: string) => {
      if (!headers.has(name)) {
        headers.set(name, value);
        mutated = true;
      }
    };

    ensureHeader('x-content-type-options', 'nosniff');
    if (pathname === '/') {
      ensureHeader('link', '</.well-known/mcp/server-card.json>; rel="describedby"; type="application/json"');
    }
    ensureHeader('referrer-policy', 'strict-origin-when-cross-origin');
    ensureHeader('x-frame-options', 'SAMEORIGIN');
    ensureHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (context.url.protocol === 'https:') {
      ensureHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    let rewrittenBody: string | null = null;
    if (
      !pathname.startsWith('/LABs/') &&
      !pathname.startsWith('/classic') &&
      !headers.has('content-security-policy')
    ) {
      try {
        const qrt = await resolveQuasarRuntime(context.locals, ['SESSION', 'ADMIN_KV', 'KV']);
        const activeCsp = await loadActiveCspPolicy(qrt.isLocalCache ? null : qrt.kv);
        const r2Origin = extractSafeR2Origin(cfEnv);
        const contentType = (headers.get('content-type') || '').toLowerCase();
        const isHtml = contentType.includes('text/html');
        let nonce: string | null = null;
        let extraOrigins: { img?: string[]; media?: string[]; connect?: string[] } | undefined;

        // 严格模式（Strict）对前台 HTML 注入每请求 128-bit Nonce，并合并全站 Markdown 自动放行源 + 当前页渲染出的外链媒体源
        // （确保 Astro ViewTransitions 软跳转从首页切到文章/动态/友链/音乐页时，首屏锁定的 CSP 头已包含全部自动放行源）
        if (isHtml) {
          const siteMd = await collectSiteMarkdownAutoOrigins();
          extraOrigins = siteMd.byDir;
        }
        if (activeCsp.mode === 'strict' && isHtml) {
          nonce = generateCspNonce();
          if (reqMethod !== 'HEAD') {
            const rawHtml = await response.text();
            const pageOrigins = extractRenderedMediaOrigins(rawHtml);
            extraOrigins = mergeExtractedOrigins(extraOrigins, pageOrigins);
            rewrittenBody = injectNonceIntoHtml(rawHtml, nonce);
            headers.delete('content-length');
            mutated = true;
          }
        }

        const isRelayRoute = pathname === '/relay' || pathname.startsWith('/relay/');
        const cspVal = buildPublicCspHeader(activeCsp, {
          r2Origin,
          isHttps: context.url.protocol === 'https:',
          nonce,
          extraOrigins,
          allowAnyHttpsConnect: isRelayRoute,
        });
        ensureHeader('reporting-endpoints', buildReportingEndpointsHeader(context.url.origin));
        ensureHeader('report-to', buildReportToHeader(context.url.origin));
        ensureHeader('content-security-policy', cspVal);
      } catch {}
    }

    if (applyHttpCachePolicy(context.request, context.url, headers, cfEnv)) {
      mutated = true;
    }

    if (!mutated) return response;
    return new Response(rewrittenBody !== null ? rewrittenBody : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  const method = context.request.method.toUpperCase();

  // 所有后台写操作在进入业务路由前强制同源校验（防 CSRF）
  if (method !== 'GET' && method !== 'HEAD' && !verifySameOrigin(context.request)) {
    return jsonResponse({ error: '非法跨站请求来源' }, 403);
  }

  // 显式白名单放行登录/登出入口（其余全部 /api/admin/* 必须先通过 Session 验签）
  if (pathname === '/api/admin/auth') {
    if (method === 'DELETE' && context.url.searchParams.get('scope') === 'all') {
      const runtime = await resolveAdminRuntime(context.locals);
      if (runtime.demoReadOnly) {
        return jsonResponse({ ok: false, error: DEMO_READONLY_ERROR_MSG, code: 'DEMO_READONLY', demoReadOnly: true }, 403);
      }
    }
    return next();
  }

  if (pathname === '/api/admin/google-auth' && method === 'POST') {
    return next();
  }

  if (pathname === '/api/admin/webauthn' && method === 'POST') {
    try {
      const cloned = (await context.request.clone().json()) as { action?: string };
      if (cloned?.action === 'login-options' || cloned?.action === 'login-verify') {
        return next();
      }
    } catch {
      return jsonResponse({ error: '无效请求体' }, 400);
    }
  }

  const auth = await requireAdminSession(context.request, context.locals);
  if ('response' in auth) {
    return auth.response;
  }

  // 只读演示模式（QUASAR_ADMIN_DEMO_READONLY=true）：放行全部 GET/HEAD 浏览，故意拦截所有写入/保存/删除操作
  if (auth.runtime.demoReadOnly && method !== 'GET' && method !== 'HEAD') {
    return jsonResponse(
      { ok: false, error: DEMO_READONLY_ERROR_MSG, code: 'DEMO_READONLY', demoReadOnly: true },
      403
    );
  }

  return next();
});
