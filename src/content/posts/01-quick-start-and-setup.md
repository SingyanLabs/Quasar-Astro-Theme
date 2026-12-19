---
title: "01 · 快速入门、5 种运行模式实战与 Setup 配置向导全书"
subtitle: "Node 26 环境准备、技术栈架构拆解、5 种运行与部署模式生产实战、pnpm setup (TUI) 与 setup:gui 全命令指南"
description: "Quasar v2.0.0 官方 Wiki 01：从零克隆仓库到上线生产，系统拆解 Astro 7 多框架孤岛技术栈、Node 26 与 pnpm-workspace 依赖白名单、5 种运行模式完整配置与托管配方，以及 Setup TUI/GUI 向导与故障排查全书。"
pubDate: 2026-12-19
category: "入门部署"
tags: ["QuickStart", "Setup", "TUI", "GUI", "RuntimeMode", "Node26", "Astro7"]
cover: "/images/wiki/01-quickstart.webp"
readTime: "22 min read"
draft: false
---

欢迎翻开 **Quasar v2.0.0** 官方内置 Wiki 第一章。整套 Wiki 共 12 篇，覆盖从本地初始化、Cloudflare 边缘部署、各内容板块创作，到管理后台、安全密钥与 Strict Nonce CSP 的全部工程细节。阅读完并完成建站后，你可以直接清空 `src/content/posts/` 下的 Wiki 文档，开始书写属于自己的第一篇文章。

本章聚焦最核心的起步与架构问题：**Quasar 到底由哪些技术栈拼装而成？为什么要求 Node 26？5 种运行模式在底层如何工作、各自该怎么构建与上线？以及如何用内置的 TUI / GUI 配置向导在 3 分钟内完成全站初始化。**

---

## 一、技术栈全景拆解：为什么是「多框架同构孤岛」？

现代个人博客常见两个极端：要么退回纯静态生成器，交互呆板、缺乏动态能力；要么套上庞大的单页应用框架（SPA），首屏就要下载数百 KB 运行时，文字还没显示出来手机先发烫。

Quasar v2.0.0 采用 **Astro 7 同构孤岛架构（Co-located Islands Architecture）**，遵循「默认零客户端 JavaScript，按交互场景精准匹配最轻量引擎」的设计原则。`package.json` 与 `astro.config.mjs` 中引入的每一项依赖都有明确且不可替代的边界：

| 架构层次 | 核心技术与版本 | 典型源码位置 | 承担职责与选型理由 |
| :--- | :--- | :--- | :--- |
| **底层框架** | **Astro 7** (`astro ^7.4.14`) | `astro.config.mjs`、`src/pages/`、`src/layouts/` | 静态优先混合渲染（`output: 'static'` + 按需 SSR）、原生 View Transitions（`ClientRouter`）、Markdown 统一管线与零客户端 JS 默认直出。 |
| **分类筛选群岛** | **Svelte 5** (`svelte ^5.25.0`, `@astrojs/svelte ^7.0.5`) | `src/islands/posts/PostsFilter.svelte`、`src/islands/notes/NotesFilter.svelte` | 使用 Svelte 5 Runes（`$props()`、`$state()`）实现零虚拟 DOM 响应式状态，搭配 `client:idle` 空闲水合，编译产物体积极小。 |
| **全站实时搜索** | **SolidJS** (`solid-js ^1.9.5`, `@astrojs/solid-js ^5.1.0`) | `src/islands/navbar/search/SearchResults.solid.tsx` | 细粒度 Signal（`createSignal` / `createMemo`）实现按键级 $O(1)$ DOM 局部更新，通过 `solidJs({ include: ['**/*.solid.tsx', '**/*.solid.jsx'] })` 精准限定作用域，杜绝与 Svelte 冲突。 |
| **首页桌面小部件** | **Lit 3** (`lit ^3.2.1`) | `src/islands/widgets/QuasarQuoteElement.ts`、`QuasarWeatherClock.ts` | 基于浏览器原生 Web Components 标准封装天气时钟与每日语录挂件，跨页切换（View Transitions）时状态稳定、零框架侵入。 |
| **3D 生态地球** | **Three.js** (`three ^0.185.1`) | `src/islands/earth/` | 渲染 58,000 颗星空粒子（低性能模式自动收敛至 4,000）与可交互 3D 气候地球，经 Rollup 拆分为独立 `vendor-three` 与 `island-earth` 分包，仅首页按需加载。 |
| **电影级动效** | **GSAP 3** (`gsap ^3.15.1`) | `src/core/island-scheduler.js`、各孤岛 `engine.js` | 负责开屏字母弹跳、卡片入场、`Draggable` 灵感切片拖拽与 `ScrollTrigger` 视差；同样拆分出 `vendor-gsap`、`vendor-gsap-draggable`、`vendor-gsap-scrolltrigger` 三个按需块。 |
| **安全与鉴权内核** | **ReScript 11** (`rescript ^11.1.4`) | `src/rescript/AdminCrypto.res`、`AdminGitHub.res`、`AdminGuard.res` | 利用 ML 家族的强静态类型与模式匹配编写 PBKDF2 密码验签、HMAC 会话签发、GitHub API 提交与后台守卫逻辑，构建前由 `scripts/verify-rescript-ffi.mjs` 强制校对 FFI 完整性。 |
| **样式与排版** | **Tailwind CSS 3** (`^3.4.19`) + 原生 CSS 变量 + **KaTeX** | `src/layouts/BaseLayout.astro`、`src/islands/*/*.css` | 局部功能样式按孤岛就近隔离；Markdown 通过 `remark-math` + `rehype-katex` 在构建期完成 LaTeX 静态 HTML 编译，客户端零公式解析开销。 |

### Vite Rollup 分包策略（`astro.config.mjs`）

为了确保 Lighthouse 性能评分与长效浏览器缓存命中率，`astro.config.mjs` 的 `vite.build.rollupOptions.output.manualChunks` 对重型第三方依赖做了显式分包隔离：

```js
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
}
```

这意味着：读者点开一篇纯技术文章时，浏览器**完全不会下载** `vendor-three`（Three.js）或 `vendor-gsap-draggable`；而当文章页需要分类筛选时，也只会懒加载几 KB 的 `vendor-svelte`。

---

## 二、环境准备：Node 26、`.node-version` 与 `pnpm-workspace.yaml`

在执行任何安装命令之前，请先确认你的本地与 CI 运行时满足以下硬性要求。

### 1. 为什么锁定 Node 26？

查看项目根目录的 `.node-version` 与 `package.json`：

```text
# .node-version
26
```

```json
// package.json
"engines": {
  "node": ">=26"
}
```

锁定 Node 26 并非盲目追新，而是出于三个直接的工程收益：

1. **内置 `node:sqlite` 零编译运行**：在 `local-heavy` 本地重量级模式下，`src/lib/runtime/sqlite-d1.ts` 会优先调用 Node.js 原生内置的 `node:sqlite`（`DatabaseSync`）开启 WAL 模式，完全不需要在 VPS 上安装 `python3`、`make`、`g++` 去现场编译 `better-sqlite3` 的 C++ 插件。
2. **Cloudflare Workers Builds 自动对齐**：Cloudflare 构建容器会自动识别根目录的 `.node-version` 文件并切换到 Node 26，无需你在后台反复手动维护 `NODE_VERSION` 环境变量。
3. **Astro 7 与 ESM 原生性能**：Astro 7.4+ 与 Vite 底层在 Node 26 上具备更快的模块解析与内置 `fetch` / Web Crypto 兼容度，确保 `scripts/sync-r2.mjs` 与 `scripts/setup.mjs` 能够以零外部依赖运行。

#### 本地切换 Node 26 的推荐命令

```bash
# 方式 A：使用 fnm（推荐，自动读取 .node-version）
fnm install 26
fnm use 26

# 方式 B：使用 nvm
nvm install 26
nvm use 26

# 方式 C：通过 Corepack 激活 pnpm
corepack enable
corepack prepare pnpm@latest --activate

# 验证版本
node -v   # 应输出 v26.x.x
pnpm -v   # 应输出 10.x.x 或 9.x.x
```

### 2. 解密 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies`

pnpm v10 出于供应链安全考虑，默认阻止依赖包的 `postinstall` 原生构建脚本。如果缺少白名单，`rescript` 编译器二进制、`esbuild`、`lmdb` 或 `workerd` 将无法完成初始化，导致 `rescript build` 或 `wrangler` 直接报错。

Quasar 已在根目录内置 `pnpm-workspace.yaml` 精准放行了 7 个必需的构建型依赖：

```yaml
onlyBuiltDependencies:
  - esbuild
  - exifreader
  - lmdb
  - msgpackr-extract
  - rescript
  - sharp
  - workerd
```

- `esbuild` / `workerd`：Vite 打包器与 Cloudflare Workers 本地运行时。
- `rescript`：编译 `src/rescript/*.res` 的 OCaml/ReScript 编译器二进制。
- `lmdb` / `msgpackr-extract`：`local-heavy` 本地重量级模式的可选高速 KV 存储引擎。
- `sharp` / `exifreader`：图片处理与相册 EXIF 元数据解析。

> **注意**：在 `package.json` 中，`lmdb` 被声明在 `optionalDependencies` 而非 `dependencies`。这样即使在不支持原生 C++ 编译的受限环境（如某些轻量容器或 ARM 边缘节点）执行 `pnpm install`，安装也不会中断，`local-heavy` 也会在运行时自动降级到 JSON 落盘缓存。

### 3. 克隆仓库并完成首次安装

```bash
git clone https://github.com/SingyanLabs/Quasar-Astro-Theme.git my-blog
cd my-blog
pnpm install
```

### 3. 如果遇到 `ERR_PNPM_IGNORED_BUILDS`：手动执行 `pnpm approve-builds`

在 **pnpm v10 / v11** 中，如果本地缺失 `pnpm-workspace.yaml`、升级了依赖版本或覆盖合并代码后遇到 `Error: ERR_PNPM_IGNORED_BUILDS`（提示 `Ignored build scripts: lmdb, msgpackr-extract, rescript` 等），直接运行以下命令交互放行即可：

```bash
pnpm approve-builds
```

终端会出现多选列表，操作步骤如下：

1. 使用方向键移动，按 **`Space`（空格）** 勾选以下 6 个核心原生/编译型依赖（也可以按 `a` 全选）：
   - `esbuild`（Astro / Vite 编译打包）
   - `exifreader`（相册与灯箱 EXIF 解析）
   - `lmdb`（`local-heavy` 本地持久化 KV 引擎）
   - `msgpackr-extract`（`lmdb` 二进制序列化加速模块）
   - `rescript`（`/admin` 强类型安全核心编译器）
   - `workerd`（Cloudflare Workers 本地调试运行时）
2. 按 **`Enter`（回车）** 确认选项。
3. 当提示 `Do you approve?` 时输入 **`yes`** 并回车。

pnpm 会自动补跑这 6 个包的 `install / postinstall` 脚本，并将白名单写回 `pnpm-workspace.yaml`（`onlyBuiltDependencies`），后续执行 `pnpm dev` / `pnpm build` 即可畅通无阻。

`pnpm install` 结束后会自动触发 `postinstall` 钩子（`node scripts/setup.mjs --postinstall-hint`）。该钩子具备 **CI 安全检测**——在非交互式终端或 CI 环境中不会阻塞构建；在本地终端中则会打印简洁的向导入口提示。

如果急着先看页面效果，直接运行：

```bash
pnpm dev
```

脚本会先执行 `rescript build` 编译安全内核，随后启动 `astro dev`（默认监听 `http://localhost:4321`）。在开发模式下，`astro.config.mjs` 会自动启用 `@astrojs/node` 适配器，运行时默认回落至 `node-memory`（零依赖内存加速型），无需任何 Cloudflare 账号或数据库即可体验全站 100% 功能。

---

## 三、5 种运行与部署模式全解与生产实战

Quasar v2.0.0 最大的架构突破之一，是通过 `src/lib/runtime/` 统一抽象了云端与本地的 KV、D1 与特性开关，让同一份代码无缝适配 **5 种运行与部署模式**。

### 运行时解析核心机制

在深入每种模式前，先看懂 `src/lib/runtime/` 目录下的 7 个文件如何协作：

- `src/lib/runtime/modes.ts`：定义 5 种合法模式枚举 `QuasarRuntimeMode`（`'cloudflare' | 'local-heavy' | 'node-memory' | 'no-cache' | 'ssg'`）、别名归一化（`normalizeRuntimeMode`）与自动探测（`detectRuntimeMode`）。读取优先级为：`Cloudflare env` > `process.env` > `import.meta.env`；未显式设置 `QUASAR_RUNTIME_MODE`（或旧别名 `QUASAR_CACHE_MODE`）时，检测到 Cloudflare Workers 环境自动启用 `cloudflare`，否则默认 `node-memory`。
- `src/lib/runtime/features.ts`：解析 4 个动态部件开关（`QUASAR_ENABLE_DYNAMIC_EARTH`、`QUASAR_ENABLE_ALBUMS`、`QUASAR_ENABLE_EARTH_TELEMETRY`、`QUASAR_ENABLE_ADMIN`），并输出 `filterNavItems()` 在关闭相册时自动隐藏导航栏中的 `/albums`。
- `src/lib/runtime/index.ts`：统一入口 `resolveQuasarRuntime()`。在 Cloudflare Workers 上按 `['SESSION', 'ADMIN_KV', 'KV', 'EARTH_TELEMETRY_KV']` 顺序探测 KV 绑定、按 `['DB', 'QUASAR_DB', 'D1']` 探测 D1 绑定；若 Workers 尚未绑定 KV，自动退回到 `CF_EPHEMERAL_LRU`（禁用磁盘写入，防止触发 `node:fs` 异常）。
- `src/lib/runtime/lmdb-kv.ts`：对标 Cloudflare KV 的本地 LMDB 内存映射引擎。
- `src/lib/runtime/sqlite-d1.ts`：对标 Cloudflare D1 的本地 SQLite WAL 引擎。
- `src/lib/runtime/memory-kv.ts`：零原生依赖的进程内 `Map` LRU + TTL 缓存与 180ms 防抖落盘引擎。
- `src/lib/runtime/nocache-kv.ts`：跳过内容与遥测缓存、仅保留安全鉴权状态的直读适配器。

### 5 种模式总览与特性支持矩阵

| 维度 / 能力 | 1. `cloudflare` | 2. `local-heavy` | 3. `node-memory` | 4. `no-cache` | 5. `ssg` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CLI 别名 / Preset** | `cf` / `cloud` | `heavy` / `lmdb` / `lmdb-sqlite` | `memory` / `mem` / `node-mem` | `nocache` / `none` / `direct` | `static` / `pure-ssg` |
| **Astro 适配器** | `@astrojs/cloudflare` | `@astrojs/node` (standalone) | `@astrojs/node` (standalone) | `@astrojs/node` (standalone) | **无适配器（零服务端）** |
| **KV 缓存引擎** | Cloudflare KV (`SESSION`) | 原生 LMDB（异常自动降级 JSON） | 进程内 LRU + TTL + JSON 落盘 | 旁路直读（仅留 256 条鉴权状态） | 无（纯静态） |
| **关系型数据库 (D1)** | Cloudflare D1（可选） | `node:sqlite` WAL / `better-sqlite3` | 内存表存储 | 禁用 | 无（纯静态） |
| **文章 / 语阁 / 时刻 / 音乐 / 友链 / 关于** | 完整支持 | 完整支持 | 完整支持 | 完整支持 | 完整支持 |
| **3D 生态地球（WebGL）** | 完整支持 + 实时气候遥测 | 完整支持 + 实时气候遥测 | 完整支持 + 实时气候遥测 | 完整支持（直读上游遥测） | **保留离线 3D 地球**（关闭服务端遥测） |
| **云相册（`/albums` + `/api/albums`）** | 完整支持 + Cron 预热 | 完整支持 + LMDB 缓存 | 完整支持 + 内存缓存 | 完整支持（每次直读上游） | 默认关闭（可按需覆写） |
| **Admin 后台（`/admin`）** | 完整支持（GitHub API 读写） | 完整支持（本地磁盘直写） | 完整支持（本地磁盘直写） | 完整支持（保留鉴权与限流） | **关闭**（构建期隔离路由） |
| **内存占用参考** | 无服务器按需分配 | 中高（mmap 映射加速） | 低~中（可控 `MAX_ITEMS`） | **极低**（适合 256MB~512MB 容器） | **零服务端内存** |
| **典型托管平台** | Cloudflare Workers | 自建 VPS / 独服 / NAS | VPS / Docker / Railway / Fly.io | 极低配小鸡 / Serverless 容器 | GitHub Pages / CF Pages / Netlify / Nginx |

下面按顺序给出 **5 种模式的逐项生产实战手册**。

---

### 模式 1：`cloudflare`（Cloudflare 纯云边缘模式 · 官方首选）

#### 适用场景
希望零运维、全球边缘 300+ 节点低延迟分发、免费额度充裕（Workers 每日 10 万次免费请求 + R2 10GB 免费存储且零出站流量费 + KV 边缘缓存），并需要定时 Cron 预热地球气候数据与 Google Photos 相册的正式个人博客。

#### 底层实现文件
- 入口文件：`src/worker.ts`（代理 `@astrojs/cloudflare/handler` 并响应 `scheduled` Cron 任务）
- 适配配置：`astro.config.mjs`（启用 `cloudflare({ imageService: 'passthrough', session: false })`）
- 运行时解析：`src/lib/runtime/index.ts`（自动探测 `cloudflare:workers` 的 `env` 与 `waitUntil`）
- 缓存刷新：`src/lib/kv-refresh.ts` + `src/lib/http-cache.ts`

#### 完整 `.env` 示例（本地调试 / 对齐参考）

```bash
QUASAR_RUNTIME_MODE=cloudflare
QUASAR_DEPLOY_TARGET=cloudflare

QUASAR_ENABLE_DYNAMIC_EARTH=true
QUASAR_ENABLE_ALBUMS=true
QUASAR_ENABLE_EARTH_TELEMETRY=true
QUASAR_ENABLE_ADMIN=true

# 统一 CDN 域名（同步媒体与自动放行 CSP）
PUBLIC_CDN_URL=https://cdn.example.com

# R2 S3 API 构建期同步凭证（本地执行 pnpm sync:r2 时读取；云端放 Build Variables）
R2_ACCOUNT_ID=your_32_char_cloudflare_account_id
R2_BUCKET=quasar-media
R2_ACCESS_KEY_ID=your_r2_access_key_id
R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
CF_IMAGE_TRANSFORM=true
R2_PRUNE_DIST=true
```

#### 构建与部署命令

```bash
# 方式 A：使用内置命令构建（含 ReScript 编译、FFI 校验、Astro 构建、Sitemap 归位、R2 增量同步）
pnpm build:cf

# 方式 B：通过 Wrangler 手动发布至 Cloudflare Workers
npx wrangler deploy

# 方式 C：本地模拟 Workers 环境预览
pnpm preview
```

#### 生产托管配方（Cloudflare Workers Builds Git 自动部署）
1. 将代码推送至 GitHub 私有或公开仓库。
2. 在 Cloudflare Dashboard 进入 **Workers & Pages → Create → Continue with Git**，关联仓库。
3. 构建命令填写 `pnpm build`（根目录 `.node-version` 会自动启用 Node 26），部署命令填写 `npx wrangler deploy`。
4. 在 **Settings → Bindings** 绑定 KV（变量名 `SESSION`）与 R2（变量名 `MEDIA_BUCKET`），在 **Build Variables** 与 **Runtime Secrets** 分层填入变量（详见本 Wiki 第二章）。

---

### 模式 2：`local-heavy`（本地重量级 · Node.js + LMDB + SQLite WAL）

#### 适用场景
拥有独立 VPS、物理服务器或家庭 NAS（建议内存 ≥ 1GB），追求媲美云端 KV/D1 的持久化吞吐与毫秒级冷重启恢复能力，且希望在 `/admin` 后台直接读写本地 Markdown 文件而无需经过 GitHub API。

#### 底层实现文件
- KV 引擎：`src/lib/runtime/lmdb-kv.ts`（调用 `lmdb` 的 `open({ path, compression: true, maxDbs: 8 })`，支持 TTL、Metadata 与前缀范围遍历 `getRange`；若原生 `lmdb` 未编译成功，自动降级为 `lmdb-disk-fallback` 4000 条持久化存储）
- D1 引擎：`src/lib/runtime/sqlite-d1.ts`（优先调用 Node 26 内置 `node:sqlite`，其次 `better-sqlite3`，自动开启 `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;`，自动建表 `quasar_audit_logs` 与 `quasar_cache_meta`）
- 适配器：`@astrojs/node`（`mode: 'standalone'`，产物入口 `./dist/server/entry.mjs`）

#### 完整 `.env` 示例

```bash
QUASAR_RUNTIME_MODE=local-heavy
QUASAR_DEPLOY_TARGET=node

# 服务监听地址与端口（@astrojs/node standalone 标准变量）
HOST=127.0.0.1
PORT=4321

# 本地引擎存储路径（可指向持久化挂载卷）
QUASAR_LMDB_PATH=/var/lib/quasar/lmdb
QUASAR_SQLITE_PATH=/var/lib/quasar/quasar.sqlite

# 动态部件开关
QUASAR_ENABLE_DYNAMIC_EARTH=true
QUASAR_ENABLE_ALBUMS=true
QUASAR_ENABLE_EARTH_TELEMETRY=true
QUASAR_ENABLE_ADMIN=true

# Admin 管理后台安全密钥（通过 pnpm admin:secret 生成）
ADMIN_PASSWORD_HASH=pbkdf2:sha256:600000:...
ADMIN_SESSION_SECRET=replace_with_at_least_32_random_characters_here
```

#### 构建与启动命令

```bash
# 1. 构建 Node standalone 产物
pnpm build:node

# 2. 启动本地重量级服务（自动注入 QUASAR_RUNTIME_MODE=local-heavy）
pnpm start:heavy
```

#### 生产托管配方（Linux `systemd` + `Nginx` 反向代理）

先创建数据目录并赋权：

```bash
sudo mkdir -p /var/lib/quasar
sudo chown -R www-data:www-data /var/lib/quasar
```

编写 `/etc/systemd/system/quasar-blog.service`：

```ini
[Unit]
Description=Quasar v2.0.0 Blog (local-heavy LMDB+SQLite)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/quasar-blog
EnvironmentFile=/opt/quasar-blog/.env
Environment=NODE_ENV=production
Environment=QUASAR_RUNTIME_MODE=local-heavy
ExecStart=/usr/local/bin/node /opt/quasar-blog/dist/server/entry.mjs
Restart=always
RestartSec=3
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

启用并启动服务：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now quasar-blog
sudo systemctl status quasar-blog
```

配套 Nginx 反向代理配置（`/etc/nginx/sites-available/quasar.conf`）：

```nginx
server {
    listen 80;
    server_name blog.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name blog.example.com;

    ssl_certificate     /etc/letsencrypt/live/blog.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/blog.example.com/privkey.pem;

    # 静态指纹资源直接长效缓存
    location /_astro/ {
        proxy_pass http://127.0.0.1:4321;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    location / {
        proxy_pass http://127.0.0.1:4321;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

### 模式 3：`node-memory`（纯 Node.js 内存加速型 · 本地默认推荐）

#### 适用场景
Docker 容器部署、Railway / Render / Fly.io 等 PaaS 平台，或是不想折腾任何原生二进制编译的中小规模自托管博客。零原生 C++ 依赖、启动速度极快，且重启前通过异步 JSON 落盘保留核心缓存与登录状态。

#### 底层实现文件
- KV 引擎：`src/lib/runtime/memory-kv.ts`（基于 ES `Map` 插入顺序实现 $O(1)$ LRU 淘汰 + TTL 过期清理；默认容量上限 `QUASAR_MEM_CACHE_MAX_ITEMS=1500`；写操作触发 180ms 防抖异步落盘至 `.quasar-cache/kv-memory.json`，在只读容器文件系统中静默退回纯内存而不报错）
- 适配器：`@astrojs/node`（`mode: 'standalone'`）

#### 完整 `.env` 示例

```bash
QUASAR_RUNTIME_MODE=node-memory
QUASAR_DEPLOY_TARGET=node

HOST=0.0.0.0
PORT=4321

# 内存 LRU 最大条目数（必须 > 50，默认 1500）
QUASAR_MEM_CACHE_MAX_ITEMS=1500

QUASAR_ENABLE_DYNAMIC_EARTH=true
QUASAR_ENABLE_ALBUMS=true
QUASAR_ENABLE_EARTH_TELEMETRY=true
QUASAR_ENABLE_ADMIN=true

ADMIN_PASSWORD_HASH=pbkdf2:sha256:600000:...
ADMIN_SESSION_SECRET=replace_with_at_least_32_random_characters_here
```

#### 构建与启动命令

```bash
pnpm build:node
pnpm start:memory
```

#### 生产托管配方（多阶段 `Dockerfile` + `docker-compose.yml`）

在项目根目录创建 `Dockerfile`：

```dockerfile
FROM node:26-slim AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@latest --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml rescript.json ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build:node

FROM node:26-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    QUASAR_RUNTIME_MODE=node-memory
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
RUN mkdir -p /app/.quasar-cache && chown -R node:node /app
USER node
EXPOSE 4321
CMD ["node", "./dist/server/entry.mjs"]
```

配套 `docker-compose.yml`：

```yaml
services:
  quasar:
    build: .
    container_name: quasar-blog
    restart: unless-stopped
    ports:
      - "127.0.0.1:4321:4321"
    env_file:
      - .env
    environment:
      - QUASAR_RUNTIME_MODE=node-memory
      - QUASAR_MEM_CACHE_MAX_ITEMS=2000
    volumes:
      - quasar_cache:/app/.quasar-cache
      - ./src/content:/app/src/content

volumes:
  quasar_cache:
```

一键启动：`docker compose up -d --build`。

---

### 模式 4：`no-cache`（无缓存直读型 · 极致低内存）

#### 适用场景
运行在 256MB～512MB 极低配内存容器、低频访问的个人展示站，或者前方已有独立 Varnish / Cloudflare CDN 全站缓存层、希望服务端完全不占内存做二次缓存的场景。

#### 底层实现文件
- KV 引擎：`src/lib/runtime/nocache-kv.ts`
- **关键安全设计**：`no-cache` 并非把 KV 置为 `null` 导致后台崩溃，而是精准拦截——所有内容缓存、地球气候遥测与相册缓存均直接旁路（`get()` 返回 `null`，`put()` 空操作），但以下 3 个安全鉴权前缀会被路由至最多 256 条的微缩存储（`.quasar-cache/kv-auth-only.json`）：
  - `admin:security:`（后台登录锁与安全状态）
  - `admin:webauthn:`（Passkey / WebAuthn 挑战值）
  - `admin:rl:`（防爆破限流计数器）

#### 完整 `.env` 示例

```bash
QUASAR_RUNTIME_MODE=no-cache
QUASAR_DEPLOY_TARGET=node

HOST=0.0.0.0
PORT=4321

QUASAR_ENABLE_DYNAMIC_EARTH=true
QUASAR_ENABLE_ALBUMS=true
QUASAR_ENABLE_EARTH_TELEMETRY=true
QUASAR_ENABLE_ADMIN=true

ADMIN_PASSWORD_HASH=pbkdf2:sha256:600000:...
ADMIN_SESSION_SECRET=replace_with_at_least_32_random_characters_here
```

#### 构建与启动命令

```bash
pnpm build:node
pnpm start:nocache
```

在容器环境中可叠加 `--max-old-space-size=192` 严格限制 V8 堆内存：

```bash
QUASAR_RUNTIME_MODE=no-cache node --max-old-space-size=192 ./dist/server/entry.mjs
```

---

### 模式 5：`ssg`（纯 SSG 静态站模式 · 零服务端适配器）

#### 适用场景
希望部署到 **GitHub Pages、Cloudflare Pages（纯静态）、Netlify、Vercel Static、对象存储静态网站（OSS/COS/S3）或纯 Nginx 静态目录**，完全不需要服务端进程，也不需要维护任何密钥。

#### 底层实现机制（`scripts/build-ssg.mjs` + `astro.config.mjs`）
在混合渲染框架中，如果页面目录里还留着 `export const prerender = false` 的 API 路由，直接移除适配器会导致 Astro 构建报错。Quasar 的 `scripts/build-ssg.mjs` 巧妙解决了这一痛点：

1. **构建前安全暂存**：自动将 SSR 专属路由临时移入 `.quasar-ssg-stash/`：
   - `src/pages/api`
   - `src/pages/earth-telemetry.json.ts`
   - `src/pages/admin/index.astro` 与 `src/pages/admin/[module].astro`
   - 若 `QUASAR_ENABLE_ALBUMS=false`（默认），同时暂存 `src/pages/albums.astro`
2. **零适配器静态构建**：注入 `QUASAR_RUNTIME_MODE=ssg`、`QUASAR_DEPLOY_TARGET=ssg`、`QUASAR_ENABLE_DYNAMIC_EARTH=true`、`QUASAR_ENABLE_EARTH_TELEMETRY=false`、`QUASAR_ENABLE_ADMIN=false`，使 `astro.config.mjs` 中的 `isPureSsg` 为 `true`，彻底移除服务端适配器。
3. **产物整理与 100% 自动还原**：将 `dist/sitemap-index.xml` 归位为 `dist/sitemap.xml`；并在 `finally` 块及 `SIGINT` / `SIGTERM` 信号处理器中无条件将暂存文件 100% 还原，绝不污染你的 Git 工作区。
4. **保留离线 3D 地球**：即使在纯 SSG 下，首页的 Three.js 3D 地球依然完整运行，只是跳过 `/earth-telemetry.json` 动态气候叠加层。

#### 完整 `.env` 示例

```bash
QUASAR_RUNTIME_MODE=ssg
QUASAR_DEPLOY_TARGET=ssg

QUASAR_ENABLE_DYNAMIC_EARTH=true
QUASAR_ENABLE_ALBUMS=false
QUASAR_ENABLE_EARTH_TELEMETRY=false
QUASAR_ENABLE_ADMIN=false
```

#### 构建与本地验证命令

```bash
# 1. 构建纯静态站点至 dist/
pnpm build:ssg

# 2. 用任意静态服务器预览 dist/
npx serve dist -l 4321
```

#### 生产托管配方（GitHub Actions 自动部署至 GitHub Pages）

在 `.github/workflows/deploy-pages.yml` 中写入以下工作流：

```yaml
name: Deploy Quasar SSG to GitHub Pages

on:
  push:
    branches: ["main"]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: "pages"
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: ".node-version"
          cache: "pnpm"
      - run: pnpm install --frozen-lockfile
      - run: pnpm res:build
      - run: pnpm build:ssg
      - uses: actions/upload-pages-artifact@v3
        with:
          path: ./dist

  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    needs: build
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

> **提示**：如部署到自定义域名，请在 `public/CNAME` 写入你的域名，并同步修改 `astro.config.mjs` 的 `site: 'https://your-domain.com'`。

---

## 四、Setup 交互式配置向导全解（TUI 与 GUI 双引擎）

手写 `.env`、`wrangler.toml` 和 `src/config.ts` 既枯燥又容易写错变量名。Quasar v2.0.0 内置了两套零外部依赖的官方配置向导：**终端真彩 TUI（`scripts/setup.mjs`）** 与 **本地暗色网页工作室 GUI（`scripts/setup-gui.mjs`）**。

### 1. 全部命令与 CLI 参数速查表

| 命令 / 参数 | 底层执行 | 核心作用 |
| :--- | :--- | :--- |
| `pnpm setup` | `node scripts/setup.mjs` | 启动交互式向导（在交互终端中会询问使用网页 GUI 还是终端 TUI；按 5 步完成全量配置）。 |
| `pnpm setup:gui` | `node scripts/setup-gui.mjs` | 直接启动本地电影级暗色网页工作室（仅监听 `127.0.0.1:4329`，自动打开浏览器）。 |
| `node scripts/setup.mjs --gui` | `scripts/setup.mjs` 转发至 `setup-gui.mjs` | 与 `pnpm setup:gui` 等效。 |
| `node scripts/setup.mjs --tui-only` | `scripts/setup.mjs` | 强制停留在终端真彩 TUI，不弹出网页 GUI 提示（适合 SSH 远程服务器）。 |
| `pnpm status` | `node scripts/setup.mjs --status` | 查看当前 `.env` 生效配置、运行模式、部件开关状态、自动脱敏后的密钥摘要与推荐执行命令。 |
| `pnpm admin:on` | `node scripts/setup.mjs --admin=on` | 一键开启 `/admin` 管理后台（保留原有密码哈希与会话密钥，CF 模式下自动同步 `wrangler.toml`）。 |
| `pnpm admin:off` | `node scripts/setup.mjs --admin=off` | 一键关闭 `/admin` 与 `/api/admin/*`（中间件硬拦截返回 404，保留原密钥方便日后随时重开）。 |
| `node scripts/setup.mjs --preset=cf` | `scripts/setup.mjs` | 快速写入 Cloudflare 纯云模式预设。 |
| `node scripts/setup.mjs --preset=heavy` | `scripts/setup.mjs` | 快速写入 `local-heavy`（LMDB + SQLite）预设。 |
| `node scripts/setup.mjs --preset=memory` | `scripts/setup.mjs` | 快速写入 `node-memory`（纯内存加速）预设。 |
| `node scripts/setup.mjs --preset=nocache` | `scripts/setup.mjs` | 快速写入 `no-cache`（无缓存直读）预设。 |
| `node scripts/setup.mjs --preset=ssg` | `scripts/setup.mjs` | 快速写入 `ssg`（纯静态站）预设。 |
| `pnpm admin:secret` | `node scripts/gen-admin-secret.mjs` | 独立生成 PBKDF2 密码哈希、32+ 位会话密钥与可选 TOTP 2FA Base32 密钥。 |
| `pnpm csp` | `node scripts/csp-policy.mjs` | 管理并同步全站 Strict Nonce CSP 策略与 `_headers` 文件。 |

### 2. `pnpm setup`（终端 TUI）5 步工作流详解

在 SSH 或本地终端运行 `node scripts/setup.mjs --tui-only`，向导会带你走完以下 5 个连贯步骤：

1. **Step 1 · 站点品牌与基础信息**：直接读取并回写 `src/config.ts`（`SITE_CONFIG`、`ABOUT_CONFIG`、`EARTH_CONFIG`、`ALBUMS_CONFIG`、`INTRO_CONFIG`、`FRIENDS_CONFIG`、`BUCKET_CONFIG`）与 `astro.config.mjs` 的 `site` 字段，包括站点标题、副标题、主题色 `#015EFB`、作者名、3D 地球默认聚焦经纬度与开屏动画词。
2. **Step 2 · 运行模式与部署目标**：在 `cloudflare` / `local-heavy` / `node-memory` / `no-cache` / `ssg` 五种模式中单选，自动写入 `QUASAR_RUNTIME_MODE` 与 `QUASAR_DEPLOY_TARGET`。
3. **Step 3 · 动态部件开关**：交互式配置 4 个 `QUASAR_ENABLE_*` 开关，实时提示纯 SSG 自动触发条件。
4. **Step 4 · R2 媒体库与 CDN 配置**：配置 `PUBLIC_CDN_URL`、R2 账号/存储桶/API 凭证以及 `CF_IMAGE_TRANSFORM` / `R2_PRUNE_DIST`；若填入自定义 CDN 域名，自动联动放行 CSP 策略。
5. **Step 5 · Admin 安全与落点清单**：自动调用 `scripts/gen-admin-secret.mjs` 生成高强度 `ADMIN_PASSWORD_HASH` 与 `ADMIN_SESSION_SECRET`，配置可选 GitHub PAT、Google OAuth、Cloudflare Zero Trust。完成后**仅一次性明文展示**需要填入 Cloudflare Dashboard 的机密清单（后续执行 `pnpm status` 将全部脱敏隐藏）。

### 3. `pnpm setup:gui`（本地网页工作室）安全架构

运行 `pnpm setup:gui` 后，Node.js 会启动一个零依赖本地 HTTP 服务：

- **严格本机回环绑定**：仅监听 `127.0.0.1`（默认端口 `4329`，可通过环境变量 `QUASAR_SETUP_PORT=5000 pnpm setup:gui` 自定义），局域网与公网均无法访问。
- **一次性会话令牌保护**：每次启动随机生成内存级 Session Token，所有保存接口校验令牌与同源头，防止跨站请求伪造。
- **可视化联动编辑**：支持实时预览主题色、地图经纬度选点、一键生成 Admin 密钥、导出 Cloudflare Build/Runtime 分层变量清单，点击保存即原子写入 `.env`、`wrangler.toml`、`src/config.ts` 与 `astro.config.mjs`。
- **安全退出**：配置完成后按 `Ctrl+C` 或点击网页左下角关闭按钮即可销毁服务。

### 4. `QUASAR_ENABLE_*` 特性开关完整参考

这 4 个环境变量支持 `1/0`、`true/false`、`on/off`、`yes/no`、`enable/disable` 等布尔写法，同时在构建期（`astro.config.mjs`）与运行期（`src/lib/runtime/features.ts`、`src/middleware.ts`）生效：

| 环境变量 | 默认值（常规 / SSG） | 关闭后的实际效果 |
| :--- | :--- | :--- |
| `QUASAR_ENABLE_DYNAMIC_EARTH` | `true` / `true` | 关闭首页 3D WebGL 地球渲染；同时会强制联动关闭 `enableEarthTelemetry`。 |
| `QUASAR_ENABLE_ALBUMS` | `true` / `false` | 导航栏自动隐藏「相册」入口（`filterNavItems()`），SSG 模式下构建期隔离 `src/pages/albums.astro`。 |
| `QUASAR_ENABLE_EARTH_TELEMETRY` | `true` / `false` | 停止向 `/earth-telemetry.json` 拉取 NASA EONET 实时气候灾难点位，3D 地球保持纯净静态自转。 |
| `QUASAR_ENABLE_ADMIN` | `true` / `false` | `src/middleware.ts` 对 `/admin`、`/admin/*`、`/api/admin/*` 直接返回 `404 Not Found`（带 `private, no-store` 与 `noindex, nofollow`），彻底隐藏后台入口。 |

> **自动纯 SSG 触发规则**：在 `astro.config.mjs` 中，只要非 dev 环境下满足 `(!enableAlbums && !enableEarthTelemetry && !enableAdmin)`，即使未显式指定 `QUASAR_RUNTIME_MODE=ssg`，构建系统也会自动判定 `isPureSsg = true` 并移除服务端适配器。

---

## 五、常见安装与启动故障排查表

| 报错现象 / 症状 | 根本原因 | 精准解决方案 |
| :--- | :--- | :--- |
| `Unsupported engine: wanted {"node":">=26"}` 或 `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite` | 本地 Node 版本低于 26（例如停留在 Node 18/20）。 | 执行 `fnm install 26 && fnm use 26` 或 `nvm install 26 && nvm use 26`，然后重新 `pnpm install`。 |
| `rescript: command not found` 或 `Ignored build scripts: rescript, esbuild` | pnpm v10 拦截了依赖构建脚本，或使用了旧版未同步 `pnpm-workspace.yaml` 的 lockfile。 | 确认根目录存在 `pnpm-workspace.yaml`，执行 `pnpm approve-builds` 或删除 `node_modules` 后重新 `pnpm install`。 |
| `verify-rescript-ffi.mjs` 构建期报错失败 | 修改了 `src/rescript/*.res` 但未重新编译生成 `.res.mjs`，导致 FFI 导出不匹配。 | 手动执行 `pnpm res:clean && pnpm res:build`，确认零报错后再运行 `pnpm build`。 |
| `pnpm dev` / `pnpm build` 卡在网络请求或报错 `ECONNREFUSED 127.0.0.1:7890` | 终端残留了失效的代理环境变量（`http_proxy` / `https_proxy`）。 | `pnpm build` 已内置 `env -u http_proxy ...` 自动剥离代理；若 `pnpm dev` 受影响，先执行 `unset http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY`。 |
| `local-heavy` 模式下日志显示 `lmdb (disk-fallback)` | 当前系统架构或容器缺少原生编译工具，`optionalDependencies` 中的 `lmdb` 未安装成功。 | 不影响业务运行（已自动降级为 4000 条 JSON 持久化存储）。若需原生 LMDB 性能，在 Debian/Ubuntu 安装 `build-essential` 后执行 `pnpm rebuild lmdb`。 |
| 访问 `/admin` 返回 `404 Not Found` | `.env` 或 Cloudflare Runtime Variables 中 `QUASAR_ENABLE_ADMIN=false`，或处于 `ssg` 模式。 | 执行 `pnpm admin:on`（或在 Cloudflare Dashboard 将 `QUASAR_ENABLE_ADMIN` 设为 `true`）后重启/重新部署。 |
| `pnpm setup:gui` 提示端口 4329 被占用 | 本机已有另一个 Setup GUI 进程或其它服务占用 4329 端口。 | 指定临时端口启动：`QUASAR_SETUP_PORT=4339 pnpm setup:gui`。 |
| `pnpm build:ssg` 中途被强杀，发现 `src/pages/api` 不见了 | 进程收到无法捕获的 `SIGKILL` (`kill -9`)，未能执行 `finally` 还原钩子。 | 检查根目录是否存在 `.quasar-ssg-stash/`，将其中的 `src/pages/...` 移回对应路径，或直接执行 `git checkout -- src/pages/` 瞬间还原。 |

完成本地初始化与运行模式选型后，请继续阅读 **《02 · Cloudflare Workers、KV/D1/R2 绑定与统一 CDN 部署全书》**，把你的 Quasar 站点正式推上全球边缘网络。
