// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import sitemap from '@astrojs/sitemap';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

export default defineConfig({
  // 替换为你的站点域名 / Replace with your site URL
  site: 'https://example.com',
  output: 'static',
  trailingSlash: 'never',

  // 默认使用标准 Node.js 适配器（按需可在 docs/DEPLOYMENT.md 查看 Vercel / Netlify / Cloudflare 等平台切换方式）
  adapter: node({ mode: 'standalone' }),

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

  vite: {
    build: {
      cssMinify: true,
      minify: 'esbuild',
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
          },
        },
      },
    },
  },

  integrations: [
    sitemap({
      filter: (page) =>
        !page.includes('/403') &&
        !page.includes('/404') &&
        !page.includes('/relay') &&
        !page.includes('/api/') &&
        !page.includes('/search-index.json') &&
        !page.includes('/earth-telemetry.json') &&
        !/\/admin\//.test(page),
    }),
  ],
});
