// src/islands/admin/admin-boot.ts — 后台 SSR 鉴权、CSP 与引导状态装配器（供 /admin 与 /admin/[module] 共用）
import type { AstroGlobal } from 'astro';
import { SITE_CONFIG } from '../../config';
import {
  buildAdminCspHeader,
  generateCspNonce,
  parseSessionCookie,
  resolveAdminRuntime,
  verifySessionToken,
} from '../../lib/admin-auth';
import { getLocalFallbackKv } from '../../lib/kv-refresh';
import { RUNTIME_MODE_CATALOG } from '../../lib/runtime/modes';
import type { AdminModuleId } from './modules';

export interface AdminPageBootResult {
  disabledResponse?: Response;
  cspNonce: string;
  hasPasskey: boolean;
  hasSecurityKey: boolean;
  hasAnyPasswordless: boolean;
  bootState: Record<string, any>;
}

export async function prepareAdminPage(
  Astro: AstroGlobal,
  initialTab: AdminModuleId
): Promise<AdminPageBootResult> {
  const runtime = await resolveAdminRuntime(Astro.locals);
  if (!runtime.enabled) {
    return {
      disabledResponse: new Response('Not Found', {
        status: 404,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'x-robots-tag': 'noindex, nofollow',
        },
      }),
      cspNonce: '',
      hasPasskey: false,
      hasSecurityKey: false,
      hasAnyPasswordless: false,
      bootState: {},
    };
  }

  const cspNonce = generateCspNonce();
  Astro.response.headers.set('x-robots-tag', 'noindex, nofollow');
  Astro.response.headers.set('cache-control', 'private, no-store, no-cache, must-revalidate');
  Astro.response.headers.set('cdn-cache-control', 'no-store');
  Astro.response.headers.set('x-accel-buffering', 'no');
  Astro.response.headers.set('content-security-policy', buildAdminCspHeader(cspNonce, runtime, Astro.request));
  Astro.response.headers.set('x-frame-options', 'DENY');
  Astro.response.headers.set('x-content-type-options', 'nosniff');
  Astro.response.headers.set('referrer-policy', 'no-referrer');
  Astro.response.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  Astro.response.headers.set('cross-origin-opener-policy', 'same-origin-allow-popups');
  Astro.response.headers.set('cross-origin-resource-policy', 'same-origin');
  if (new URL(Astro.request.url).protocol === 'https:') {
    Astro.response.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains; preload');
  }

  const token = parseSessionCookie(Astro.request);
  const session = token ? await verifySessionToken(token, runtime) : null;

  let hasPasskey = false;
  let hasSecurityKey = false;
  try {
    const credStore = runtime.kv || getLocalFallbackKv();
    const creds = await credStore.get('admin:webauthn:credentials:v1', 'json');
    if (Array.isArray(creds)) {
      hasPasskey = creds.some((c: any) => c?.kind === 'passkey');
      hasSecurityKey = creds.some((c: any) => c?.kind === 'security-key');
    }
  } catch {}

  const hasAnyPasswordless = hasPasskey || hasSecurityKey || runtime.googleAuthEnabled;

  const bootState = {
    siteName: SITE_CONFIG.title || 'Quasar Blog',
    logo: SITE_CONFIG.logo || 'Quasar',
    themeColor: SITE_CONFIG.themeColor || '#015EFB',
    initialTab,
    authenticated: Boolean(session),
    demoReadOnly: runtime.demoReadOnly,
    totpRequired: runtime.totpRequired,
    platform: runtime.platform,
    runtimeMode: runtime.runtimeMode,
    runtimeModeMeta: runtime.runtimeModeMeta,
    runtimeCatalog: Object.values(RUNTIME_MODE_CATALOG),
    cacheEnabled: runtime.cacheEnabled,
    kvEnhanced: Boolean(runtime.kv),
    kvBinding: runtime.kvBinding,
    d1Binding: runtime.d1Binding,
    r2Available: Boolean(runtime.r2),
    r2PublicBase: runtime.config.r2PublicBase,
    mediaBackend: runtime.mediaBackend,
    hasPasskey,
    hasSecurityKey,
    googleAuthEnabled: runtime.googleAuthEnabled,
    googleClientId: runtime.googleAuthEnabled ? runtime.config.googleClientId : '',
    googleEmailCount: runtime.config.googleEmails.length,
    storageMode: runtime.storageMode,
    githubRepo: runtime.storageMode === 'github' ? runtime.config.githubRepo : null,
  };

  return {
    cspNonce,
    hasPasskey,
    hasSecurityKey,
    hasAnyPasswordless,
    bootState,
  };
}
