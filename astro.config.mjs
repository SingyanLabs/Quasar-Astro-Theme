// @ts-check
import fs from 'node:fs';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import node from '@astrojs/node';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import solidJs from '@astrojs/solid-js';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

const isDev = process.argv.includes('dev');
const runtimeMode = String(process.env.QUASAR_RUNTIME_MODE || '').trim().toLowerCase();
const explicitTarget = String(process.env.QUASAR_DEPLOY_TARGET || '').trim().toLowerCase();

const parseFlag = (key, fallback) => {
  const raw = String(process.env[key] || '').trim().toLowerCase();
  if (!raw) return fallback;
  if (['0', 'false', 'off', 'no', 'disable', 'disabled'].includes(raw)) return false;
  if (['1', 'true', 'on', 'yes', 'enable', 'enabled'].includes(raw)) return true;
  return fallback;
};

const explicitSsg =
  runtimeMode === 'ssg' ||
  runtimeMode === 'static' ||
  explicitTarget === 'ssg' ||
  explicitTarget === 'static';

const enableAlbums = parseFlag('QUASAR_ENABLE_ALBUMS', !explicitSsg);
const enableEarthTelemetry = parseFlag('QUASAR_ENABLE_EARTH_TELEMETRY', !explicitSsg);
const enableAdmin = parseFlag('QUASAR_ENABLE_ADMIN', !explicitSsg);

// 当关闭所有依赖 SSR 的部件或显式指定 ssg 模式时，彻底移除服务端适配器，构建 100% 纯静态 SSG 站点
const isPureSsg = !isDev && (explicitSsg || (!enableAlbums && !enableEarthTelemetry && !enableAdmin));

const useNodeAdapter =
  !isPureSsg &&
  (isDev ||
    (explicitTarget !== 'cloudflare' &&
      (explicitTarget === 'node' ||
        ['local-heavy', 'lmdb', 'lmdb-sqlite', 'node-memory', 'memory', 'no-cache', 'nocache'].includes(runtimeMode))));

const readWranglerCdnUrl = () => {
  try {
    if (!fs.existsSync('wrangler.toml')) return '';
    const txt = fs.readFileSync('wrangler.toml', 'utf8');
    for (const key of ['PUBLIC_CDN_URL', 'R2_PUBLIC_BASE_URL']) {
      const m = txt.match(new RegExp(`^[ \t]*${key}[ \t]*=[ \t]*["']([^"']+)["']`, 'm'));
      if (m && m[1].trim()) return m[1].trim();
    }
  } catch {}
  return '';
};
const unwrapBuildCdn = (v) => {
  let s = String(v || '').trim();
  const m = s.match(/^\[[^\]]*\]\((https?:\/\/[^)]+)\)$/);
  if (m) s = m[1].trim();
  return s.replace(/\/+$/, '');
};
const buildPublicCdnUrl = unwrapBuildCdn(
  process.env.PUBLIC_CDN_URL || process.env.R2_PUBLIC_BASE_URL || readWranglerCdnUrl() || ''
);

export default defineConfig({
  site: 'https://demo.singyan.top',
  // Astro 7：纯 SSG 模式零适配器全静态输出；启用 SSR 部件时自动进入混合/按需 SSR 流式渲染
  output: 'static',
  trailingSlash: 'never',

  ...(isPureSsg
    ? {}
    : {
        adapter: useNodeAdapter
          ? node({ mode: 'standalone' })
          : cloudflare({ imageService: 'passthrough', session: false }),
      }),

  compressHTML: true,

  prefetch: {
    prefetchAll: false,
    defaultStrategy: 'hover',
  },

  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [[rehypeKatex, { strict: false, trust: true }]],
    }),
  },

  build: {
    inlineStylesheets: 'auto',
  },

  redirects: {
    '/ie': '/classic',
  },

  vite: {
    define: {
      __QUASAR_BUILD_PUBLIC_CDN_URL__: JSON.stringify(buildPublicCdnUrl),
    },
    ssr: {
      external:
        useNodeAdapter || isPureSsg
          ? ['cloudflare:workers', 'lmdb', 'better-sqlite3', 'node:sqlite']
          : ['lmdb', 'better-sqlite3', 'node:sqlite'],
    },
    build: {
      cssMinify: true,
      cssTarget: ['chrome80', 'safari13.1', 'firefox78'],
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/three')) return 'vendor-three';
            if (id.includes('node_modules/gsap') && id.includes('Draggable')) return 'vendor-gsap-draggable';
            if (id.includes('node_modules/gsap') && id.includes('ScrollTrigger')) return 'vendor-gsap-scrolltrigger';
            if (id.includes('node_modules/gsap')) return 'vendor-gsap';
            if (id.includes('/src/core/island-scheduler')) return 'core-scheduler';
            if (id.includes('/src/islands/earth/engine')) return 'island-earth';
            if (id.includes('node_modules/svelte')) return 'vendor-svelte';
            if (id.includes('node_modules/solid-js')) return 'vendor-solid';
            if (id.includes('node_modules/lit') || id.includes('node_modules/@lit')) return 'vendor-lit';
          },
        },
      },
    },
  },

  integrations: [
    svelte(),
    solidJs({ include: ['**/*.solid.tsx', '**/*.solid.jsx'] }),
    sitemap({
      filter: (page) =>
        !page.includes('/403') &&
        !page.includes('/404') &&
        !/\/(ie|classic)(\/|$)/.test(page) &&
        !page.includes('/relay') &&
        !page.includes('/api/') &&
        !page.includes('/search-index.json') &&
        !page.includes('/earth-telemetry.json') &&
        !/\/admin(\/|$)/.test(page) &&
        (enableAlbums || !/\/albums(\/|$)/.test(page)),
    }),
  ],
});
