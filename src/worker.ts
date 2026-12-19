// src/worker.ts — Cloudflare Workers 自定义入口：代理 Astro HTTP 请求并响应 15 分钟 Cron Trigger 主动预热 KV
import { handle } from '@astrojs/cloudflare/handler';
import { refreshEarthTelemetryKv, refreshAlbumsKv } from './lib/kv-refresh';

function bindActiveCloudflareContext(env: Record<string, any>, ctx: any) {
  const g = globalThis as any;
  if (env && typeof env === 'object') {
    g.__quasarCfEnv = env;
  }
  if (ctx && typeof ctx === 'object') {
    g.__quasarCfCtx = ctx;
  }
}

export default {
  async fetch(request: Request, env: Record<string, any>, ctx: any) {
    bindActiveCloudflareContext(env, ctx);
    return handle(request, env, ctx);
  },

  async scheduled(_controller: any, env: Record<string, any>, ctx: any) {
    bindActiveCloudflareContext(env, ctx);
    const task = Promise.allSettled([
      refreshEarthTelemetryKv(env),
      refreshAlbumsKv(env),
    ]).then(([earth, albums]) => {
      console.log(
        `[cron-warm] earth=${earth.status === 'fulfilled' ? earth.value : 'err'} albums=${albums.status === 'fulfilled' ? albums.value : 'err'}`
      );
    });

    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
