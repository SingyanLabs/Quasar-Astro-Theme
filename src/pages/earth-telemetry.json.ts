import type { APIRoute } from 'astro';
import {
  EARTH_KV_KEY,
  EARTH_REFRESH_TTL_MS,
  fetchNasaEonetSnapshot,
  mergeEarthTelemetrySnapshots,
  resolveCloudflareRuntime,
  type TelemetryPayload,
} from '../lib/kv-refresh';

// 启用 Cloudflare 边缘动态路由：优先秒返 KV 缓存，超 15 分钟通过 waitUntil 后台静默刷新 NASA EONET v3
export const prerender = false;

function buildJsonResponse(payload: TelemetryPayload, cacheStatus: string, kvBinding: string) {
  return new Response(
    JSON.stringify({
      generatedAt: payload.generatedAt,
      source: payload.source,
      events: payload.events,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=1800',
        'X-Earth-Telemetry-Cache': cacheStatus,
        'X-Earth-Telemetry-KV': kvBinding && kvBinding !== 'none' ? 'configured' : 'none',
        'X-Content-Type-Options': 'nosniff',
      },
    }
  );
}

export const GET: APIRoute = async ({ locals }) => {
  const { kv, kvBinding, waitUntil } = await resolveCloudflareRuntime(locals, [
    'EARTH_TELEMETRY_KV',
    'SESSION',
  ]);

  const scheduleBg = (promise: Promise<unknown>) => {
    const safePromise = promise.catch(() => {});
    if (waitUntil) {
      waitUntil(safePromise);
    }
  };

  // 1. 优先读取 Cloudflare KV 缓存（< 5ms 响应）
  if (kv) {
    try {
      const cached = (await kv.get(EARTH_KV_KEY, 'json')) as TelemetryPayload | null;
      if (cached && Array.isArray(cached.events) && cached.events.length > 0) {
        const isStale = Date.now() - Number(cached.updatedAt || 0) > EARTH_REFRESH_TTL_MS;
        if (isStale) {
          scheduleBg(
            fetchNasaEonetSnapshot().then((fresh) => {
              if (fresh.source === 'nasa-eonet-kv') {
                const merged = mergeEarthTelemetrySnapshots(cached, fresh);
                return kv.put(EARTH_KV_KEY, JSON.stringify(merged));
              }
            })
          );
          return buildJsonResponse(cached, 'STALE-REVALIDATING', kvBinding);
        }
        return buildJsonResponse(cached, 'HIT', kvBinding);
      }
    } catch {}
  }

  // 2. 冷启动首次拉取：直接 await 写入 KV，确保 Worker 退出前落盘成功
  const fresh = await fetchNasaEonetSnapshot();
  const { _meta: _m, ...cleanFresh } = fresh;
  if (kv && typeof kv.put === 'function' && cleanFresh.source === 'nasa-eonet-kv') {
    try {
      await kv.put(EARTH_KV_KEY, JSON.stringify(cleanFresh));
    } catch {}
  }

  return buildJsonResponse(cleanFresh, kv ? 'MISS' : 'DIRECT', kvBinding);
};
