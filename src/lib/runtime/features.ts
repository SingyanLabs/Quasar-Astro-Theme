// src/lib/runtime/features.ts — SSR 部件按需开关与纯 SSG 静态站模式判定
// 支持通过环境变量（含 Cloudflare Workers runtime env）开关依赖 SSR 的部件（相册、动态地球/遥测、管理后台）；关闭后可零适配器构建纯 SSG 静态站

function readEnvFlag(key: string, cfEnv?: Record<string, any> | null): string {
  const fromCf =
    cfEnv && typeof cfEnv[key] === 'string'
      ? cfEnv[key]
      : cfEnv && typeof cfEnv[key] === 'boolean'
        ? String(cfEnv[key])
        : '';
  if (fromCf) return fromCf.trim().toLowerCase();

  const fromProc =
    typeof process !== 'undefined' && process?.env && typeof process.env[key] === 'string'
      ? process.env[key]!
      : '';
  if (fromProc) return fromProc.trim().toLowerCase();

  const fromMeta =
    typeof import.meta !== 'undefined' &&
    (import.meta as any).env &&
    typeof (import.meta as any).env[key] === 'string'
      ? String((import.meta as any).env[key])
      : '';
  return fromMeta.trim().toLowerCase();
}

function parseBoolEnv(key: string, defaultValue: boolean, cfEnv?: Record<string, any> | null): boolean {
  const raw = readEnvFlag(key, cfEnv);
  if (!raw) return defaultValue;
  if (['0', 'false', 'off', 'no', 'disable', 'disabled'].includes(raw)) return false;
  if (['1', 'true', 'on', 'yes', 'enable', 'enabled'].includes(raw)) return true;
  return defaultValue;
}

export interface QuasarFeatureFlags {
  isPureSsg: boolean;
  enableAlbums: boolean;
  enableDynamicEarth: boolean;
  enableEarthTelemetry: boolean;
  enableAdmin: boolean;
}

export function getQuasarFeatures(cfEnv?: Record<string, any> | null): QuasarFeatureFlags {
  const runtimeMode = readEnvFlag('QUASAR_RUNTIME_MODE', cfEnv) || readEnvFlag('QUASAR_CACHE_MODE', cfEnv);
  const deployTarget = readEnvFlag('QUASAR_DEPLOY_TARGET', cfEnv);
  const explicitSsg = runtimeMode === 'ssg' || runtimeMode === 'static' || deployTarget === 'ssg' || deployTarget === 'static';

  const enableAlbums = parseBoolEnv('QUASAR_ENABLE_ALBUMS', !explicitSsg, cfEnv);
  const enableDynamicEarth = parseBoolEnv('QUASAR_ENABLE_DYNAMIC_EARTH', true, cfEnv);
  const enableEarthTelemetry = enableDynamicEarth && parseBoolEnv('QUASAR_ENABLE_EARTH_TELEMETRY', !explicitSsg, cfEnv);
  const enableAdmin = parseBoolEnv('QUASAR_ENABLE_ADMIN', !explicitSsg, cfEnv);

  const isPureSsg = explicitSsg || (!enableAlbums && !enableEarthTelemetry && !enableAdmin);

  return {
    isPureSsg,
    enableAlbums,
    enableDynamicEarth,
    enableEarthTelemetry,
    enableAdmin,
  };
}

export function isAdminEnabled(cfEnv?: Record<string, any> | null): boolean {
  return getQuasarFeatures(cfEnv).enableAdmin;
}

export function filterNavItems<T extends { url?: string }>(items: T[], cfEnv?: Record<string, any> | null): T[] {
  const { enableAlbums } = getQuasarFeatures(cfEnv);
  if (enableAlbums) return items;
  return items.filter((item) => String(item?.url || '').replace(/\/$/, '') !== '/albums');
}
