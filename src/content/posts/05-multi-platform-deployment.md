---
title: "多平台部署指南：Node.js、Vercel、Netlify 与纯静态托管"
subtitle: "平台无关架构，两行代码自由切换 Astro 部署适配器"
description: "从本地开发到生产上线，涵盖 Node.js 独立运行、Vercel、Netlify、Cloudflare Pages 及纯静态托管的完整配置步骤。"
pubDate: 2026-12-01
category: "Documentation"
tags: ["Deployment", "Node.js", "Astro"]
readTime: "4 min read"
draft: false
---

Quasar 2.0 RC 采用**平台无关**的标准 Astro v7 架构：默认内置 `@astrojs/node` 独立运行适配器，不绑定任何特定云厂商，你可以自由部署到自建服务器、Docker、Vercel、Netlify 或 Cloudflare Pages。

---

## 1. 环境要求与本地运行

- **Node.js**：`v24` 或更高版本（项目内置 `.nvmrc`）
- **包管理器**：推荐使用 `pnpm`

```bash
# 安装依赖
pnpm install

# 启动本地开发服务器（默认 http://localhost:4321）
pnpm dev

# 构建生产包并本地预览
pnpm build
pnpm preview
```

---

## 2. Node.js 服务器直接部署（默认开箱即用）

默认配置使用 `@astrojs/node`（`mode: 'standalone'`），执行 `pnpm build` 后直接运行服务端入口即可：

```bash
pnpm build
HOST=0.0.0.0 PORT=4321 node ./dist/server/entry.mjs
```

可配合 `systemd`、`pm2` 或 Nginx / Caddy 反向代理启用 HTTPS 与 Brotli 压缩。

---

## 3. 部署到 Vercel

1. 安装 Vercel 适配器：
   ```bash
   pnpm add @astrojs/vercel
   ```
2. 修改 `astro.config.mjs`：
   ```js
   import vercel from '@astrojs/vercel';

   export default defineConfig({
     // ...其他配置保持不变
     adapter: vercel(),
   });
   ```
3. 推送到 GitHub 后在 Vercel 控制台导入仓库，构建命令填写 `pnpm build` 即可。

---

## 4. 部署到 Netlify

1. 安装 Netlify 适配器：
   ```bash
   pnpm add @astrojs/netlify
   ```
2. 修改 `astro.config.mjs`：
   ```js
   import netlify from '@astrojs/netlify';

   export default defineConfig({
     // ...其他配置保持不变
     adapter: netlify(),
   });
   ```

---

## 5. 可选：部署到 Cloudflare Pages

如果你希望使用 Cloudflare Pages，按以下步骤自行接入即可：

1. 安装适配器：
   ```bash
   pnpm add @astrojs/cloudflare
   pnpm add -D wrangler
   ```
2. 修改 `astro.config.mjs`：
   ```js
   import cloudflare from '@astrojs/cloudflare';

   export default defineConfig({
     // ...其他配置保持不变
     adapter: cloudflare({ imageService: 'passthrough', session: false }),
   });
   ```
3. 在项目根目录按需创建 `wrangler.toml` 与 `public/_headers`（为 `/_astro/*` 配置 `Cache-Control: public, max-age=31536000, immutable`）。

---

## 6. 纯静态托管（GitHub Pages / 静态对象存储）

如果你不使用需要动态代理的相册接口（`src/pages/api/albums.ts`）：
1. 删除 `src/pages/api/albums.ts`（并在 `src/config.ts` 中移除相册导航项）。
2. 从 `astro.config.mjs` 中移除 `adapter` 字段。
3. 执行 `pnpm build`，将生成的 `dist/` 目录直接上传至 GitHub Pages、Nginx 静态目录或任意静态托管服务即可。