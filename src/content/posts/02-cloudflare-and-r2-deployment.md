---
title: "02 · Cloudflare Workers、KV/D1/R2 绑定与统一 CDN 部署全书"
subtitle: "Workers Builds Git 自动部署、wrangler.toml 与 src/worker.ts 逐行解剖、KV/R2/D1 绑定、Build 与 Runtime 变量边界及 sync-r2.mjs 全流程"
description: "Quasar v2.0.0 官方 Wiki 02：面向生产环境的 Cloudflare Workers 部署手册，详述 Git 接入、Cron 定时预热、KV/R2/D1 Dashboard 绑定路径、Build 与 Runtime 环境变量完整对照表、R2 S3 Token 签发、统一 PUBLIC_CDN_URL 媒体增量同步与常见报错排查。"
pubDate: 2026-12-18
category: "入门部署"
tags: ["Cloudflare", "Workers", "R2", "KV", "D1", "Wrangler", "CDN"]
cover: "/images/wiki/02-cloudflare.webp"
readTime: "24 min read"
draft: false
---

**Cloudflare Workers** 是 Quasar v2.0.0 的原生一等公民部署平台。借助 Workers Static Assets（静态资源零冷启动边缘分发）与按需 SSR（服务端动态路由）、KV 边缘键值缓存、R2 零出站费对象存储以及 Cron Trigger 定时预热，你可以在免费额度内跑起一座兼具 3D 生态地球、云相册、全站 Strict Nonce CSP 与在线管理后台的现代化独立站点。

但 Cloudflare Workers Builds 有两处新手极易踩坑的机制：一是 **Build Variables（构建期变量）与 Runtime Variables/Secrets（运行期变量）完全隔离**；二是 **R2 在构建期通过 S3 API 同步媒体，在运行期通过 Binding 供 `/admin` 后台读写**。本章把每一行配置、每一个 Dashboard 点击路径和每一条报错根因一次讲透。

---

## 一、Cloudflare Workers Builds 零门槛 Git 接入全流程

推荐使用 Cloudflare 官方的 **Workers Builds**（直接关联 GitHub / GitLab 仓库，每次 `git push` 自动构建并原子切换线上版本），无需在本地维护复杂的 CI 脚本。

### Step 1：创建 Worker 并关联代码仓库

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，在左侧菜单点击 **Compute (Workers) → Workers & Pages**。
2. 点击右上角 **Create** → 选择 **Workers** 选项卡 → 点击 **Continue with Git**（或 **Connect to Git**）。
3. 授权你的 GitHub 账号，在仓库列表中选中你 Fork 或推送的 Quasar 仓库（建议设为私有仓库以便安全管理草稿与配置，但不影响公开部署）。

### Step 2：填写构建与部署参数

在 **Set up your application** 配置界面，按以下精确值填写：

| 配置项 | 推荐填写值 | 工程说明 |
| :--- | :--- | :--- |
| **Project name** | `quasar-blog`（需与 `wrangler.toml` 的 `name` 一致） | 若修改了项目名，务必同步修改根目录 `wrangler.toml` 第 1 行 `name = '...'`，否则部署时会报 Worker 名称不匹配。 |
| **Production branch** | `main` | 推送到此分支自动触发生产环境发布；其他分支自动生成预览 URL。 |
| **Build command** | `pnpm build` | 依次执行 ReScript 编译 → FFI 校验 → `astro build` → Sitemap 归位 → `scripts/sync-r2.mjs` 媒体同步。 |
| **Deploy command** | `npx wrangler deploy` | 读取根目录 `wrangler.toml`，将 `dist/client` 静态资源与 `src/worker.ts` 边缘函数一并推送至 Workers。 |
| **Root directory** | 留空（`/`） | 除非你的 Quasar 放在 Monorepo 子目录。 |

### Step 3：Node 26 自动探测机制

Cloudflare Workers Builds 构建容器会自动读取仓库根目录的 `.node-version` 文件：

```text
26
```

因此在绝大多数情况下，构建日志开头会自动出现 `Detected .node-version: 26` 并切换至 Node 26 与匹配的 pnpm 版本。如果你在日志中发现容器回落到了旧版 Node（如 Node 20/22），请在 **Settings → Build → Variables and secrets** 中额外添加一条 Build 变量：`NODE_VERSION = 26`。

### Step 4：绑定自定义域名（Custom Domains）

首次部署成功后，Worker 会获得一个 `*.workers.dev` 子域名。强烈建议立即绑定自己的独立域名（国内与海外访问稳定性远高于 `workers.dev`）：

1. 进入当前 Worker → **Settings → Domains & Routes**。
2. 点击 **+ Add** → 选择 **Custom domain**。
3. 输入你的主域名（例如 `blog.example.com` 或根域名 `example.com`），点击 **Add domain**。Cloudflare 会自动签发免费 TLS 证书并写入 DNS 解析记录。
4. 同步更新项目中的 `astro.config.mjs`（`site: 'https://blog.example.com'`）与 `src/config.ts` 中 `BUCKET_CONFIG.actionUrl`、`FRIENDS_CONFIG.siteInfo.url`，确保 Canonical URL、RSS、Sitemap 与 Open Graph 链接全部指向正式域名。

---

## 二、`wrangler.toml` 与 `src/worker.ts` 逐行源码解剖

### 1. `wrangler.toml` 完整配置与逐行解析

根目录下的 `wrangler.toml` 是 Cloudflare Workers 的核心清单文件，源码如下：

```toml
name = 'quasar-blog'
main = "src/worker.ts"
compatibility_flags = ["nodejs_compat"]
compatibility_date = "2026-12-01"

[triggers]
crons = ["*/15 * * * *"]

[observability.logs]
enabled = true
head_sampling_rate = 1
invocation_logs = true
persist = true

[observability.traces]
enabled = true
head_sampling_rate = 0.2
persist = true

# 如部署平台未自动继承 Dashboard 上的 KV 绑定，取消下方注释并填入 quasar-blog-session 的 Namespace ID
# [[kv_namespaces]]
# binding = "SESSION"
# id = "YOUR_KV_NAMESPACE_ID"

# 如需在 /admin 后台直接上传/管理 R2 媒体，取消下方注释并填入你的 R2 存储桶名（或在 Dashboard 绑定）
# [[r2_buckets]]
# binding = "MEDIA_BUCKET"
# bucket_name = "YOUR_R2_BUCKET_NAME"
```

逐段拆解其设计意图：

- **`name = 'quasar-blog'`**：Worker 的全局唯一服务名，必须与 Cloudflare Dashboard 中创建的 Worker 名称一致。
- **`main = "src/worker.ts"`**：指向 Quasar 自定义的 Worker 入口，而非 `@astrojs/cloudflare` 默认的纯 HTTP 入口。这样既能拦截 Astro SSR 请求，又能挂载 `scheduled()` 定时触发器。
- **`compatibility_flags = ["nodejs_compat"]`** 与 **`compatibility_date = "2026-12-01"`**：开启 Workers 运行时的 Node.js 兼容层（支持 `node:crypto`、`node:buffer` 等模块），供 PBKDF2 加密、HTML/Markdown 解析与 Astro 7 服务端渲染安全调用。
- **`[triggers]` → `crons = ["*/15 * * * *"]`**：每 15 分钟在边缘后台自动唤醒一次 `scheduled()` 函数，主动拉取最新 NASA EONET 地球气候事件并按需刷新相册首屏缓存，彻底消除用户首访时的冷等待。
- **`[observability.logs]`**：开启全量（`head_sampling_rate = 1`）实时调用日志与持久化（`persist = true`），便于在 Cloudflare Dashboard **Observability → Logs** 中直接查看 `[cron-warm]` 预热结果、CSP 拦截告警与 API 异常堆栈。
- **`[observability.traces]`**：以 20% 采样率（`head_sampling_rate = 0.2`）记录分布式链路追踪，定位慢查询或上游 API 超时，同时避免消耗过多追踪额度。
- **KV / R2 绑定注释块**：如果你习惯用 GitOps（一切声明在代码中），取消注释并填入真实 ID/桶名；如果你习惯在 Cloudflare Dashboard 图形化管理，则保持注释状态即可（**切记不要在 `wrangler.toml` 中保留占位符 `YOUR_KV_NAMESPACE_ID` 同时取消注释，否则部署会直接失败**）。

### 2. `src/worker.ts` 与 `src/lib/kv-refresh.ts` 协作机制

查看 `src/worker.ts` 完整源码：

```ts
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
```

这里暗藏了三层架构巧思：

1. **三层兜底的 `env` 注入**：`src/lib/runtime/index.ts` 的 `resolveCfEnv()` 会依次尝试 (1) Astro 7 / `@astrojs/cloudflare` v14 标准的 `import('cloudflare:workers')`、(2) 旧版 `locals.runtime.env`、(3) `src/worker.ts` 挂载的 `globalThis.__quasarCfEnv`。无论 Astro 或适配器小版本如何迭代，KV/R2/D1 绑定与机密变量永远不会丢失。
2. **`Promise.allSettled` 故障隔离**：每 15 分钟 Cron 触发时，`refreshEarthTelemetryKv(env)` 与 `refreshAlbumsKv(env)` 并行执行且互不牵连——即使 Google Photos 偶尔超时，NASA 气候遥测依然正常写入 KV，并在日志中输出清晰的状态摘要（如 `[cron-warm] earth=updated albums=fresh`）。
3. **精打细算的 KV 写入配额（`src/lib/kv-refresh.ts`）**：
   - 地球气候遥测键名为 `eonet:v3:latest`，TTL 为 **15 分钟**（`EARTH_REFRESH_TTL_MS = 15 * 60 * 1000`），与 Cron 周期严丝合缝；若 NASA 上游超时，自动回落至 5 个活跃火山/气旋基准兜底点位。
   - 云相册键名前缀为 `albums:v1:init:`，自动增量刷新间隔设为 **12 小时**（`ALBUM_INIT_TTL_MS = 12 * 60 * 60 * 1000`），避免每 15 分钟无意义消耗 Cloudflare 免费版每天 1,000 次 KV 写入额度；同时将每张照片压缩为 6 元素精简元组 `CompactPhotoTuple = [id, mediaPath, width, height, takenMs, durationMs]`，剥离重复的 `https://lh3.googleusercontent.com/` 前缀，单 Key 体积直降 **85% 以上**。

---

## 三、Dashboard 绑定实操指南：KV、R2 与可选 D1

> **重要提醒**：如果你通过 `wrangler.toml` 部署，一旦在 `wrangler.toml` 中声明了 `[[kv_namespaces]]` 或 `[[r2_buckets]]`，`wrangler deploy` 会以配置文件为准覆盖 Dashboard 绑定。因此建议**二选一**：要么全部在 Dashboard 绑定（保持 `wrangler.toml` 中对应块为注释），要么全部写在 `wrangler.toml` 中（注意不要将含真实 ID 的私人 `wrangler.toml` 推到公开开源仓库）。

### 1. 创建并绑定 KV 命名空间（`SESSION` · 强烈推荐）

KV 用于存储地球气候遥测缓存、云相册首屏索引、后台登录态、WebAuthn Passkey 挑战值、防爆破限流计数器以及动态 CSP 策略覆盖。

**第一步：创建 KV 命名空间**
1. Cloudflare Dashboard 左侧栏点击 **Storage & Databases → Workers KV**。
2. 点击 **Create a namespace**，名称填写 `quasar-blog-session`，点击 **Add**。
3. 记下列表中的 **ID**（32 位十六进制字符串，若需写入 `wrangler.toml` 会用到）。

**第二步：绑定至 Worker**
1. 回到你的 Worker（**Compute → Workers & Pages → `quasar-blog`**）。
2. 进入 **Settings → Bindings**，点击 **+ Add** → 选择 **KV namespace**。
3. **Variable name** 严格填写 `SESSION`（全大写），**KV namespace** 选择刚刚创建的 `quasar-blog-session`，点击 **Deploy / Save**。

> **底层容错顺序**：`src/lib/runtime/index.ts` 按 `['SESSION', 'ADMIN_KV', 'KV', 'EARTH_TELEMETRY_KV']` 顺序探测 KV。如果你复用旧命名空间，叫这 4 个名字之一均可识别，但官方标准统一为 `SESSION`。

### 2. 创建并绑定 R2 存储桶（`MEDIA_BUCKET` · 媒体库与后台上传必需）

R2 负责托管博客的 `public/images/`、`public/moments/`、`public/music/` 以及 3 张 NASA 地球贴图，且 Cloudflare R2 **不收取任何出站带宽费用**。

**第一步：创建 R2 存储桶与自定义域名**
1. Cloudflare Dashboard 左侧栏点击 **Storage & Databases → R2 Object Storage**。
2. 点击 **Create bucket**，Bucket name 填写如 `quasar-media`，Location 选 Automatic，点击 **Create bucket**。
3. 进入新建的存储桶 → 切换至 **Settings** 标签页 → 找到 **Custom Domains** 区域 → 点击 **Connect Domain**。
4. 输入你的媒体子域名（例如 `cdn.example.com`，需托管在当前 Cloudflare 账号的 DNS 下），点击 **Continue → Connect Domain**。等待 1 分钟状态变为 **Active**。
   - **强烈建议绑定自定义域名而非使用 `pub-xxx.r2.dev`**：`r2.dev` 有官方限速、不支持 Cloudflare Image Transformations，且在部分地区稳定性不如自定义域名。

**第二步：绑定至 Worker（供 `/admin` 后台在线上传/删图）**
1. 回到 Worker → **Settings → Bindings** → 点击 **+ Add** → 选择 **R2 bucket**。
2. **Variable name** 严格填写 `MEDIA_BUCKET`，**R2 bucket** 选择 `quasar-media`，保存。

### 3. 可选绑定 D1 关系型数据库（`DB`）

Quasar 的常规博客阅读、KV 缓存与 GitHub 写文章均**不强制依赖 D1**。仅当你希望在纯云端持久化扩展审计日志或自定义结构化数据表时，才需要绑定 D1：

1. 左侧栏点击 **Storage & Databases → D1 SQL Database** → **Create**，名称填写 `quasar-db`。
2. 回到 Worker → **Settings → Bindings** → **+ Add** → **D1 database**。
3. **Variable name** 填写 `DB`（代码兼容顺序：`['DB', 'QUASAR_DB', 'D1']`），选择 `quasar-db` 并保存。

---

## 四、铁律：Build Variables vs Runtime Variables / Secrets 完全对照表

Cloudflare Workers Builds 中有**两处**极其相似的环境变量配置面板，放错位置会导致「构建时拿不到 CDN 域名」或「线上 `/admin` 提示未配置密码」：

1. **构建期面板（Build Variables）**
   - **Dashboard 路径**：`Worker → Settings → Build → Variables and secrets`
   - **生效时机**：仅在 Git 触发 `pnpm build` 与 `node scripts/sync-r2.mjs` 期间注入 `process.env`，**不会**带入线上 Worker 运行时（除非脚本将其写入构建产物）。
2. **运行期面板（Runtime Variables and Secrets）**
   - **Dashboard 路径**：`Worker → Settings → Variables and Secrets`（或通过命令行 `npx wrangler secret put <KEY>`）
   - **生效时机**：在线上用户访问页面、调用 `/api/*`、或 15 分钟 Cron 触发时注入 `env` 对象。**Type 分为 `Text`（明文可见）与 `Secret`（加密不可逆读取）**。

下表汇总了 `.env.example` 与全站源码中的**全部环境变量**，请严格按列对号入座：

| 变量名 | 存放面板 | 类型 | 必填性 | 作用与取值示例 |
| :--- | :--- | :--- | :--- | :--- |
| `PUBLIC_CDN_URL` | **Build Variables**（推荐同时在 Runtime Text 或 `wrangler.toml [vars]` 保留一份） | Text | 启用 R2 时必填 | 统一 CDN 根域名，如 `https://cdn.example.com`（末尾不加 `/`）。构建期供 `astro.config.mjs` 注入静态常量与 `sync-r2.mjs` 重写链接、注入 CSP 源；运行期供 `middleware.ts` 动态放行 CSP。 |
| `R2_ACCOUNT_ID` | **Build Variables** | Text | 同步 R2 必填 | Cloudflare 32 位 Account ID（Dashboard 右侧栏或 URL 中可见）。 |
| `R2_BUCKET` | **Build Variables** | Text | 同步 R2 必填 | R2 存储桶名称，如 `quasar-media`。 |
| `R2_ACCESS_KEY_ID` | **Build Variables** | Secret | 同步 R2 必填 | R2 S3 API Token 的 Access Key ID。 |
| `R2_SECRET_ACCESS_KEY` | **Build Variables** | Secret | 同步 R2 必填 | R2 S3 API Token 的 Secret Access Key。 |
| `CF_IMAGE_TRANSFORM` | **Build Variables** | Text | 可选（默认 `true`） | 设为 `false` 关闭 `/cdn-cgi/image/...` 自动重写；若账号未开通 Image Transformations 建议设为 `false`（即便开启，前端也有自动回退机制）。 |
| `R2_PRUNE_DIST` | **Build Variables** | Text | 可选（默认 `true`） | 配置 `PUBLIC_CDN_URL` 后默认自动清理 `dist/client` 中已同步至 R2 的媒体副本，避免超出 Workers 静态资源体积限制；设为 `false` 则保留双份。 |
| `QUASAR_RUNTIME_MODE` | **Runtime Variables**（纯 SSG 放 Build） | Text | 可选（CF 自动为 `cloudflare`） | 显式锁定运行模式：`cloudflare` / `local-heavy` / `node-memory` / `no-cache` / `ssg`。 |
| `QUASAR_DEPLOY_TARGET` | **Build Variables** | Text | 可选（build 默认 `cloudflare`） | 指定 Astro 适配器目标：`cloudflare` / `node` / `ssg`。 |
| `QUASAR_ENABLE_DYNAMIC_EARTH` | Build + Runtime | Text | 可选（默认 `true`） | 控制 3D WebGL 地球开关。 |
| `QUASAR_ENABLE_ALBUMS` | Build + Runtime | Text | 可选（默认 `true`） | 控制 `/albums` 与 `/api/albums` 开关；关闭后导航栏与 Sitemap 自动隐藏相册。 |
| `QUASAR_ENABLE_EARTH_TELEMETRY` | Build + Runtime | Text | 可选（默认 `true`） | 控制 `/earth-telemetry.json` 气候遥测开关。 |
| `QUASAR_ENABLE_ADMIN` | Build + Runtime | Text | 可选（默认 `true`） | 控制 `/admin` 与 `/api/admin/*` 全局总开关；设为 `false` 时中间件硬返回 404。 |
| `ADMIN_PASSWORD_HASH` | **Runtime Secrets** | **Secret** | 启用 Admin 必填 | 后台管理员 PBKDF2 密码哈希（`pbkdf2:...`），通过 `pnpm admin:secret` 生成。 |
| `ADMIN_SESSION_SECRET` | **Runtime Secrets** | **Secret** | 启用 Admin 必填 | 至少 32 位随机字符，用于签发与校验管理员 Session Cookie。 |
| `ADMIN_TOTP_SECRET` | **Runtime Secrets** | **Secret** | 可选 | TOTP 2FA（如 Google Authenticator / 1Password）Base32 密钥。 |
| `GITHUB_TOKEN` | **Runtime Secrets** | **Secret** | CF 端使用 Admin 写文章必填 | GitHub Fine-grained PAT（仅授予目标仓库 `Contents: Read and write` 权限）。因为 Workers 无本地磁盘，后台发文章、改配置全靠它直写 GitHub 触发自动重建。 |
| `GITHUB_REPO` | **Runtime Variables** | Text | CF 端使用 Admin 写文章必填 | 目标仓库路径，格式 `owner/repo`（如 `YourName/my-quasar-blog`）。 |
| `GITHUB_BRANCH` | **Runtime Variables** | Text | 可选（默认 `main`） | 后台提交写入的分支名。 |
| `ADMIN_GOOGLE_EMAILS` | **Runtime Secrets** | **Secret** | 可选 | 允许通过 Google OAuth 登录后台的邮箱白名单（多个用英文逗号分隔）。 |
| `GOOGLE_OAUTH_CLIENT_ID` | **Runtime Variables** | Text | 可选 | Google Cloud Console 申请的 OAuth 2.0 Web Client ID。 |
| `CF_ACCESS_TEAM_DOMAIN` | **Runtime Variables** | Text | 可选 | Cloudflare Zero Trust 团队域名（如 `yourteam.cloudflareaccess.com`）。 |
| `CF_ACCESS_AUD` | **Runtime Variables** | Text | 可选 | Cloudflare Access Application 的 AUD 校验标签。 |

> **命令行批量写入 Runtime Secrets 技巧**：如果你已在本机安装并登录 Wrangler（`npx wrangler login`），可以直接用命令行灌入机密，避免手误复制空格：
> ```bash
> npx wrangler secret put ADMIN_PASSWORD_HASH
> npx wrangler secret put ADMIN_SESSION_SECRET
> npx wrangler secret put GITHUB_TOKEN
> ```

---

## 五、深度剖析：`PUBLIC_CDN_URL`、R2 S3 Token 与 `scripts/sync-r2.mjs` 全流程

很多开发者好奇：为什么我只把图片放进 `public/images/`，在 Markdown 里照常写 `/images/cover.webp`，部署到 Cloudflare 后所有图片、音乐和地球贴图就神奇地走上了自己的 R2 CDN，而且完全不用改一行源码？

这一切都由零外部依赖的 `scripts/sync-r2.mjs`（纯 Node.js 手写 AWS SigV4 签名）在 `pnpm build` 末尾自动完成。

### 1. 如何创建最小权限的 R2 S3 API Token

1. 在 Cloudflare Dashboard 进入 **Storage & Databases → R2 Object Storage**。
2. 点击右侧的 **Manage R2 API Tokens**（或 **API → Manage API tokens**）。
3. 点击 **Create API token**（建议选 **Create Account API token** 以避免个人账号变动影响 CI）：
   - **Token name**：`quasar-build-sync`
   - **Permissions**：选择 **Object Read & Write**（只需读写对象，不需要 Admin 删桶权限）。
   - **Specify bucket(s)**：勾选 **Apply to specific buckets only** → 选中你的 `quasar-media` 存储桶。
   - **TTL**：按需选择 `Forever` 或定期轮换。
4. 点击 **Create API Token**，页面将**仅显示一次**以下三项信息：
   - **Access Key ID** → 填入 Build Variables 的 `R2_ACCESS_KEY_ID`（Secret）
   - **Secret Access Key** → 填入 Build Variables 的 `R2_SECRET_ACCESS_KEY`（Secret）
   - 端点 URL `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` 中的 32 位前缀 → 填入 Build Variables 的 `R2_ACCOUNT_ID`（Text）

### 2. `scripts/sync-r2.mjs` 的 6 步精密流水线

每次执行 `pnpm build`（或单独运行 `pnpm sync:r2`）时，脚本按以下 6 个阶段严格执行：

#### 阶段一：统一域名解析与构建期 CSP 注入
脚本按优先级读取 `PUBLIC_CDN_URL` → `R2_PUBLIC_BASE_URL` → `wrangler.toml` 中的对应字段，自动兼容 Markdown 链接误粘贴并去除末尾斜杠。一旦检测到有效域名，立即调用 `injectBuildR2OriginIntoDist(cdnBase)` 将该 CDN 源写入构建产物中的 CSP 放行清单，保证图片与音频在 Strict CSP 下零拦截。

> 如果未配置 4 个 R2 凭证变量，脚本会打印 `[sync-r2] R2 上传凭证未配置，已跳过自动上传（本地构建不受影响）。` 并安全退出（状态码 0），绝不阻塞本地开发或纯静态构建。

#### 阶段二：6 并发 ETag 增量同步（零重复流量）
脚本扫描 `public/music/`、`public/moments/`、`public/images/` 三个目录，以 `CONCURRENCY = 6` 并发池逐个处理：
1. 计算本地文件二进制内容的 **MD5 哈希**（`localMd5`）。
2. 使用纯手写 `AWS4-HMAC-SHA256`（`region = 'auto'`, `service = 's3'`）签名，向 `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com/<R2_BUCKET>/<key>` 发起 `HEAD` 请求。
3. 比对响应头 `etag` 与 `localMd5`：
   - **完全一致**：直接跳过上传（`skipped++`），耗时仅几十毫秒。
   - **不存在或内容已修改**：发起 `PUT` 上传，同时自动写入精准 `Content-Type` 与永久缓存头 `Cache-Control: public, max-age=31536000, immutable`。

#### 阶段三：自动生成并上传 `BUCKET_CONFIG` 根目录落地页
如果访客直接用浏览器打开你的 R2 域名根路径 `https://cdn.example.com/`，默认会看到丑陋的 404 或 XML 报错。`sync-r2.mjs` 会自动读取 `src/config.ts` 中的 `BUCKET_CONFIG`、`SITE_CONFIG.themeColor` 与 `SITE_CONFIG.logoIconPath`，生成一份带有深空星轨 Canvas 动效、`<meta name="robots" content="noindex, nofollow" />` 防收录声明与主站跳转按钮的单文件 `index.html`，通过同样的 ETag 增量校验上传至存储桶根目录。

你可以在 `src/config.ts` 自由定制该落地页文案：

```ts
export const BUCKET_CONFIG = {
  pageTitle: 'Edge Node | Quasar Blog',
  tag: 'QUASAR · EDGE NODE',
  title: '星轨之外，静默流转',
  subtitle: '此域仅用于边缘分发，暂不提供公开浏览。',
  actionText: '前往 Quasar Blog',
  actionUrl: 'https://blog.example.com/',
};
```

#### 阶段四：3 张 NASA 地球贴图双保险镜像
首页 3D 地球依赖 3 张高分辨率 NASA 贴图（`earth-blue-marble.jpg`、`earth-night.jpg`、`earth-water.png`）。为了彻底摆脱 `unpkg.com` 在部分地区抽风的风险，脚本会在构建时：
1. 查询 `https://registry.npmjs.org/three-globe/latest` 获取最新版本号（超时则回退基准版 `2.45.7`）。
2. 比对上游贴图的 `ETag` 与 R2 中 `earth/` 对象的 `x-amz-meta-source-etag` 元数据，仅当上游更新时才拉取并同步至 R2（附带 `max-age=604800, stale-while-revalidate=86400`）。
3. 同时将这 3 张贴图写入 `dist/client/earth/` 打包进 Workers 同源静态资源，实现「Workers 同源高速优先 + R2 备用兜底」双重高可用。

#### 阶段五：静态 (`dist/client`) + SSR (`dist/server`) 双端链接重写与 `CF_IMAGE_TRANSFORM`
同步完成后，如果配置了 `PUBLIC_CDN_URL`，脚本会同时扫描 `dist/client` 与 `dist/server` 下的 `.html`、`.json`、`.xml`、`.css`、`.js`、`.mjs`、`.cjs` 文件：
- **长路径优先替换**：按路径长度降序排序，使用负向先行/后行正则避免重复拼接 `https://...` 或误伤路径中间段。
- **Cloudflare Image Transformations 智能优化**：当 `CF_IMAGE_TRANSFORM` 不为 `false` 时，静态 `.html` / `.json` 中的 `moments/` 与 `images/` 下的 `.jpg` / `.jpeg` / `.png` 图片会被自动重写为：
  ```text
  https://cdn.example.com/cdn-cgi/image/format=webp,quality=100,metadata=keep,onerror=redirect/images/photo.jpg
  ```
  而 `images/avatar.webp` 头像会采用专属轻量参数：`width=256,fit=scale-down,quality=88,format=auto,onerror=redirect`。
  SSR 服务端脚本、RSS XML 与前端 JS 则始终保持 R2 直链，确保音乐播放器与 RSS 阅读器兼容性。
- **前端 0 裂图自动兜底**：即使你忘记在 Cloudflare 开启 Image Transformations 导致 `/cdn-cgi/image/...` 返回 404/403，`src/layouts/BaseLayout.astro` 内置了全局捕获期 `error` 事件监听器，会在瞬间剥离 `/cdn-cgi/image/.../` 前缀并无缝回退到 R2 原图直链，访客无感知。

#### 阶段六：`R2_PRUNE_DIST` 静态副本瘦身
Cloudflare Workers Static Assets 对单次部署的文件总体积与文件数有一定限额。当配置了 `PUBLIC_CDN_URL` 且未显式设置 `R2_PRUNE_DIST=false` 时，脚本会自动删除 `dist/client/` 下已经成功同步到 R2 的媒体副本，大幅缩小 Worker 上传包体、加快部署速度。

---

## 六、Cloudflare 部署高频报错与排障手册

| 报错现象 / 日志特征 | 根本原因 | 解决方案 |
| :--- | :--- | :--- |
| `Error: Worker name in wrangler.toml does not match...` | Cloudflare Dashboard 创建的 Worker 名称与 `wrangler.toml` 第 1 行 `name` 不一致。 | 统一两者名称（建议都改为你的项目名），推送后重新触发构建。 |
| `上传失败 images/xxx.webp: HTTP 403 AccessDenied` | R2 S3 API Token 权限不足，或 Token 绑定的 Bucket 名称与 `R2_BUCKET` 不一致，或 `R2_ACCOUNT_ID` 填错。 | 在 R2 API Tokens 重新核对权限为 **Object Read & Write**、所选桶名与 `R2_BUCKET` 逐字一致，并确认 Build Variables 中无首尾空格。 |
| `sync-r2` 提示 `R2 上传凭证未配置，已跳过自动上传` | 把 `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` 等填到了 **Runtime Variables** 而非 **Build Variables**。 | 将 4 个 R2 同步凭证与 `PUBLIC_CDN_URL` 移至 **Settings → Build → Variables and secrets**，然后点击 **Retry build**。 |
| 线上打开图片显示正常，但浏览器控制台报错 `Refused to load image ... violates Content-Security-Policy` | `PUBLIC_CDN_URL` 只配在 Build 变量而未同步至 Runtime，或更改了 R2 域名但未重新构建。 | 确保 `PUBLIC_CDN_URL` 同时配置在 Build Variables（供静态页）与 Runtime Text（供 SSR 页 `middleware.ts` 放行），或进入 `/admin` 的 CSP 面板刷新策略。 |
| 访问 `/admin` 提示未配置管理员密钥或登录失败 | `ADMIN_PASSWORD_HASH` / `ADMIN_SESSION_SECRET` 错放在了 Build Variables，或忘记点 Deploy 生效。 | 在 **Settings → Variables and Secrets** 以 **Type: Secret** 添加上述两项，点击 **Save and deploy**。 |
| 在 `/admin` 点击发布文章报错 `GitHub 403 Resource not accessible by personal access token` | `GITHUB_TOKEN` 权限不足，或未选择对应的 `GITHUB_REPO` 仓库。 | 重新生成 GitHub Fine-grained PAT：Repository access 选中你的博客仓库，Repository permissions 中将 **Contents** 设为 **Read and write**，更新 Runtime Secret。 |
| 日志显示 `kvBinding: CF_EPHEMERAL_LRU`，重启后相册/遥测缓存丢失 | 未绑定 KV 命名空间，或变量名拼写错误（例如写成了小写 `session`）。 | 进入 **Settings → Bindings** 添加 KV 绑定，Variable name 严格大写 `SESSION`（或取消 `wrangler.toml` 中 `[[kv_namespaces]]` 注释并填入真实 ID）。 |
| Cloudflare Logs 中看不到 `[cron-warm]` 执行记录 | 未触发 Cron，或 `wrangler.toml` 中 `[triggers]` 被删改。 | 进入 Worker → **Settings → Trigger Events → Cron Triggers** 确认 `*/15 * * * *` 已生效；也可在该页面点击 **Test** 手动触发一次并观察实时日志。 |
| 页面图片出现 `/cdn-cgi/image/` 403 请求（虽然页面自动回退显示了） | 当前域名未在 Cloudflare 开启 **Speed → Optimization → Image Transformations**，但 `CF_IMAGE_TRANSFORM` 默认为 `true`。 | 如不需要在线裁剪转码，在 Build Variables 中添加 `CF_IMAGE_TRANSFORM=false`，即可彻底消除无谓的回退请求。 |

至此，你的 Quasar 站点已经具备了企业级的边缘部署、定时预热与零流量费 R2 CDN 架构。下一章我们将进入核心内容创作与视觉定制：**《03 · 文章系统、全站 DIY 视觉定制与 LaTeX 数学排版全书》**。
