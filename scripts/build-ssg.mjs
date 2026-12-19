#!/usr/bin/env node
// scripts/build-ssg.mjs — 纯 SSG 静态站构建器：构建期临时隔离 SSR 专属路由，输出零服务端依赖的纯静态 dist/ 产物，结束后 100% 自动还原
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const stashRoot = path.join(root, '.quasar-ssg-stash');

const enableAlbums = ['1', 'true', 'on', 'yes'].includes(
  String(process.env.QUASAR_ENABLE_ALBUMS || 'false').trim().toLowerCase()
);

const ssrOnlyPaths = [
  'src/pages/api',
  'src/pages/earth-telemetry.json.ts',
  'src/pages/admin/index.astro',
  'src/pages/admin/[module].astro',
];

if (!enableAlbums) {
  ssrOnlyPaths.push('src/pages/albums.astro');
}

const moved = [];

function restoreAll() {
  for (let i = moved.length - 1; i >= 0; i--) {
    const { from, to } = moved[i];
    try {
      if (fs.existsSync(to)) {
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.renameSync(to, from);
      }
    } catch (err) {
      console.error(`[build-ssg] 还原失败 ${to} -> ${from}:`, err?.message || err);
    }
  }
  try {
    if (fs.existsSync(stashRoot)) {
      fs.rmSync(stashRoot, { recursive: true, force: true });
    }
  } catch {}
}

process.on('SIGINT', () => {
  restoreAll();
  process.exit(130);
});
process.on('SIGTERM', () => {
  restoreAll();
  process.exit(143);
});

try {
  if (fs.existsSync(stashRoot)) {
    fs.rmSync(stashRoot, { recursive: true, force: true });
  }
  fs.mkdirSync(stashRoot, { recursive: true });

  for (const rel of ssrOnlyPaths) {
    const src = path.join(root, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(stashRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    moved.push({ from: src, to: dst });
  }

  console.log(`[build-ssg] 已进入纯 SSG 静态站模式（隔离 ${moved.length} 项 SSR 路由，离线 3D 地球=ON，Albums=${enableAlbums ? 'ON' : 'OFF'}）`);

  const env = {
    ...process.env,
    QUASAR_RUNTIME_MODE: 'ssg',
    QUASAR_DEPLOY_TARGET: 'ssg',
    QUASAR_ENABLE_ALBUMS: enableAlbums ? 'true' : 'false',
    QUASAR_ENABLE_DYNAMIC_EARTH: 'true',
    QUASAR_ENABLE_EARTH_TELEMETRY: 'false',
    QUASAR_ENABLE_ADMIN: 'false',
  };
  delete env.http_proxy;
  delete env.https_proxy;
  delete env.HTTP_PROXY;
  delete env.HTTPS_PROXY;
  delete env.all_proxy;
  delete env.ALL_PROXY;

  const res = spawnSync('npx', ['astro', 'build'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });

  if (res.status !== 0) {
    process.exitCode = res.status || 1;
  } else {
    const sitemapIndex = path.join(root, 'dist', 'sitemap-index.xml');
    const sitemapXml = path.join(root, 'dist', 'sitemap.xml');
    if (fs.existsSync(sitemapIndex)) {
      fs.renameSync(sitemapIndex, sitemapXml);
    }
    console.log('[build-ssg] 纯 SSG 静态站构建完成！输出目录：dist/（可直接部署至 GitHub Pages / Cloudflare Pages / Netlify / Nginx）');
  }
} finally {
  restoreAll();
}
