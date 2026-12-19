---
title: "10 · Admin 管理后台、ReScript 核心与 gen-admin-secret 安全实战全书"
subtitle: "ReScript 11 强类型安全内核、pnpm admin:secret 密钥向导、5 种鉴权方案、GitHub/KV/R2 绑定与 6 大工作台模块实战"
description: "Quasar v2.0.0 官方 Wiki 第 10 章：从底层源码到生产运维，全面解析 /admin 管理后台的 ReScript 11 密码学与守卫架构、pnpm admin:secret 交互向导、密码/TOTP/Passkey/Google OAuth/Cloudflare Access 五大鉴权配置、GitHub Fine-grained PAT 与 KV/R2 绑定、六大工作台模块及排障手册。"
pubDate: 2026-12-10
category: "进阶指南"
tags: ["Admin", "ReScript", "Security", "TOTP", "WebAuthn", "OAuth", "Cloudflare"]
cover: "/images/wiki/10-admin.webp"
readTime: "24 min read"
draft: false
---

Quasar v2.0.0 内置了一套**零外部数据库、零第三方 CMS 依赖、面向边缘计算原生设计的在线管理工作台 `/admin`**。你不需要额外维护 Headless CMS、MySQL 或独立后台服务器：只要在浏览器中打开 `/admin`，就能在手机、平板或任何陌生电脑上完成 Markdown 写作、LRC 歌词校准、R2 媒体上传、在线编辑 `src/config.ts`、热更新全站 CSP 白名单以及审计登录安全态势。

更关键的是，Quasar 并没有把安全逻辑随意堆砌在松散的 JavaScript 中，而是采用了一套**分层纵深防御架构**：底层密码学、请求守卫与 GitHub Contents API 由强类型函数式语言 **ReScript 11** 编写并经 FFI 边界审计；中间层由 Astro 全局中间件与零信任路由守卫形成双重门禁；应用层提供 5 种可自由组合的现代身份认证机制；前端工作台采用扁平建筑磁贴风黑曜石群岛架构，严格运行在每请求动态 Nonce CSP 之下。

本章将逐行对照源码，带你彻底掌握 `/admin` 的底层原理、完整配置流程与生产排障技巧。

---

## 1. 架构全景：ReScript 11 安全内核、7 大孤岛与 7 个服务端 API

在动手配置环境变量之前，先建立对 `/admin` 全栈结构的清晰认知，能让你在后续排查 403、401、500 或存储同步问题时一眼定位根因。

### 1.1 为什么用 ReScript 11 编写安全核心？

在安全敏感路径（密码哈希校验、HMAC 会话签发、TOTP 动态口令、路径穿越拦截、SSRF 防护、GitHub 原子提交）中，动态语言最容易踩的坑包括：`undefined`/`null` 隐式转换导致的鉴权绕过、字符串拼接引发的 URL 截断、松散类型导致的运行时 `TypeError`，以及非恒定时间比较引入的时序侧信道。

Quasar v2.0.0 将这三大安全基石全部下沉到了 `src/rescript/` 目录，通过 ReScript 11（`rescript@^11.1.4`）在编译期完成代数数据类型（ADT）穷举检查与严格空值收敛，并输出零运行时开销的原生 ESM（`*.res.mjs`）：

| 核心文件 | 编译产物 | 职责与核心安全机制 |
| :--- | :--- | :--- |
| `src/rescript/AdminCrypto.res` | `AdminCrypto.res.mjs` | Web Crypto 具名绑定、恒定时间字节比较 `timingSafeEqualBytes`、PBKDF2-SHA256 派生（自动适配 Cloudflare Workers 100,000 轮上限与 Node 回退）、RFC 6238 Base32 解码与 TOTP ±1 窗口校验、HMAC-SHA256 无状态会话令牌签发/验签、128-bit CSP Nonce 生成 |
| `src/rescript/AdminGitHub.res` | `AdminGitHub.res.mjs` | 面向无磁盘边缘环境的 GitHub Contents API 客户端：不透明 `rawJson` 安全解码、按 `/` 逐段 `encodeURIComponent` 的 `encodeRepoPath`（防止文件名含 `#` 或 `?` 截断请求 URL）、UTF-8 Base64 编解码、自动探测文件 `sha` 实现原子更新与删除 |
| `src/rescript/AdminGuard.res` | `AdminGuard.res.mjs` | 穷举变体 `collection` 白名单（仅限 `posts`/`moments`/`notes`/`music`/`friends`/`config`）、`sanitizeFileName`（≤140 字符、拒绝 `..`/`/`/`\`/控制字符、强制 `.md`/`.mdx`）、`sanitizeMediaKey`（≤220 字符）、`__Host-` 前缀 Cookie 解析与构造、写操作 `verifySameOrigin`（Origin/Referer 防 CSRF）、后台专属 Strict Nonce CSP 拼装、SSRF 过滤 `isSafeExternalHttpUrl` |
| `src/rescript/rescript-modules.d.ts` | TypeScript 类型契约 | 为 TypeScript 业务层声明三个 ReScript 模块的精确函数签名 |
| `scripts/verify-rescript-ffi.mjs` | 构建期 FFI 审计脚本 | 每次 `pnpm build` / `pnpm res:build` 自动运行，阻断开放泛型逃逸并校验 `.d.ts` 与 `.res.mjs` 导出符号 1:1 一致 |

#### 深入理解三个关键底层安全细节

1. **FFI 边界审计（`scripts/verify-rescript-ffi.mjs`）**：
   很多项目在引入 ReScript 与 TypeScript 互操作时，容易在 `.res` 中写出 `'a`、`'req`、`'alg` 等开放泛型，导致类型约束在跨语言边界失效。Quasar 在 `package.json` 的 `build`、`res:build`、`build:node` 命令中强制串联了 `node scripts/verify-rescript-ffi.mjs`：
   - 第一步扫描 `src/rescript/*.res`（剔除注释后），一旦匹配到 `/'(?:a|b|req|alg|res|any)\b/g`（仅允许 `failWith` 使用底类型 `'never`），直接抛出 `[FFI Audit] 检测到开放泛型逃逸` 并中止构建。
   - 第二步解析 `rescript-modules.d.ts` 中每一个 `export function <fnName>`，核对对应 `.res.mjs` 文件的 `export { ... }` 块中是否真实导出该符号，杜绝类型声明漂移。
   - 审计通过时会输出：
     ```text
     [FFI Audit] OK — 3 个 ReScript 模块零开放泛型，XX 个跨边界导出符号 1:1 校验通过
     ```

2. **Cloudflare Workers 的 PBKDF2 100,000 轮红线**：
   Cloudflare Workers 内置的 Web Crypto API 对 `PBKDF2` 的迭代轮数设有严格上限：**100,000 轮**（超过会直接抛错）。在 `AdminCrypto.res` 的 `derivePbkdf2Sha256` 中：
   - 当 `iterations <= 100000` 时，直接调用原生 `crypto.subtle.importKey` + `deriveBits`。
   - 当 `iterations > 100000` 时（例如你从旧系统迁移了 200,000 轮的哈希），优先动态尝试 `import('node:crypto')` 的 `pbkdf2Sync` 回退；若运行在不支持该回退的边缘环境，`/api/admin/auth` 会捕获异常并明确提示你重新运行 `pnpm admin:secret` 生成 100,000 轮哈希。
   - 同时，`verifyPassword` 会将迭代次数钳位在 `[10000, 300000]` 区间，避免恶意或损坏的哈希字符串耗尽 CPU。

3. **金融级 `__Host-` Cookie 与 SSRF 拦截**：
   - 在 `AdminGuard.res` 中，`resolveSessionCookieName` 检测到请求协议为 `https:` 时，会自动将 Cookie 名称升级为 `__Host-quasar_admin_session`（同时附带 `Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=604800`）。根据浏览器安全规范，`__Host-` 前缀强制要求 Cookie 必须来自 HTTPS、不得设置 `Domain` 属性且 `Path=/`，彻底阻断子域名劫持或 Cookie 投毒攻击；而在本地 `http://localhost:4321` 开发时，自动回退为普通名称 `quasar_admin_session`，免去配置本地自签名证书的烦恼。
   - 在线歌词预览接口 `/api/admin/lyrics` 等需要代发外网请求的场景，均会先经过 `AdminGuard.isSafeExternalHttpUrl` 过滤，强制拦截 `localhost`、`*.localhost`、`*.local`、`*.internal`、`0.0.0.0`、`127.*`、`10.*`、`172.16.0.0/12`、`192.168.*`、云厂商元数据段 `169.254.*` 以及 IPv6 回环/内网地址（`[::]`、`[::1]`、`fc*`/`fd*`/`fe80*`），防止 SSRF 探测内网。

### 1.2 前端工作台群岛架构（`src/islands/admin/`）

管理后台采用**按需 SSR + 单外壳多群岛路由**架构，入口文件为 `src/pages/admin/index.astro`（默认渲染 `overview`）与 `src/pages/admin/[module].astro`（独立 URL 模块路由，内置零信任双重验签：中间件 `src/middleware.ts` 与路由内部均调用 `requireAdminSession`，未登录访问任何 `/admin/*` 子路径一律硬返回 HTTP `403 Forbidden`，防止攻击者枚举模块路径）。

核心骨架由 3 个装配模块与 **7 大独立功能孤岛**组成：

- **引导与外壳层**：
  - `src/islands/admin/admin-boot.ts`：负责后台 SSR 鉴权状态探测、生成每请求 128-bit `cspNonce`、注入 `X-Frame-Options: DENY` / `Referrer-Policy: no-referrer` / `Cache-Control: private, no-store` / 后台专属 Strict Nonce CSP，并装配传递给前端的 `bootState`。
  - `src/islands/admin/modules.ts`：注册 10 个独立 URL 路由（`/admin/overview`、`/admin/security`、`/admin/posts`、`/admin/moments`、`/admin/notes`、`/admin/music`、`/admin/friends`、`/admin/config`、`/admin/media`、`/admin/settings`），映射到 5 类工作区孤岛。
  - `src/islands/admin/AdminWorkspaceShell.astro` & `admin.css`：扁平建筑磁贴风黑曜石工作台外壳与统一客户端状态机。
- **7 大 Admin 孤岛组件**：
  1. `AdminLoginIsland.astro`：统一登录门户，支持密码 + TOTP 表单、Passkey / 硬件安全密钥一键免密登录按钮，以及按需加载的 Google Identity Services 登录按钮。
  2. `AdminSidebarIsland.astro`：左侧导航轨，提供 10 个子路由直达、当前存储模式（`GitHub` / `Local`）与 KV/R2 绑定状态徽章，以及安全退出入口。
  3. `OverviewIsland.astro`：系统概览仪表盘，聚合运行时模式、缓存/KV/D1/R2 健康度、一键刷新地球遥测与相册缓存、清空边缘缓存等运维操作。
  4. `SecurityIsland.astro`：全息安全态势中心，内置安全等级评估、Node.js 漏洞紧急告警横幅、异常登录告警标记已读、全局注销所有设备按钮，以及三大底部磨砂滑出抽屉（近期登录审计、核心程序与版本、CSP 策略与白名单管理）。
  5. `EditorIsland.astro`：多集合内容工作台，复用同一套高性能编辑器支持 `posts`、`moments`、`notes`、`music`、`friends` 与 `config`（`src/config.ts`），并在音乐模式下联动 LRC 歌词预览与在线编辑。
  6. `MediaIsland.astro`：双模媒体库面板（Cloudflare R2 优先，本地 Node 自动切换至 `public/images/uploads`），支持拖拽上传、分页浏览、预览、复制直链与删除。
  7. `SettingsIsland.astro`：后台偏好与鉴权配置面板，支持注册/管理 Passkey 与硬件安全密钥、配置本地 Google OAuth 环境变量及查看当前运行时参数。

### 1.3 服务端 7 大 API 端点全景（`src/pages/api/admin/`）

所有 `/api/admin/*` 接口均设置 `export const prerender = false`（强制动态 SSR），且全部返回 `Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow`、`X-Frame-Options: DENY` 与 `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`。在进入业务逻辑前，全局中间件 `src/middleware.ts` 会对除登录入口以外的全部接口强制执行 **Session 验签 + 非 GET/HEAD 请求同源校验（`verifySameOrigin`）**。

| API 路由 | 支持方法 | 核心职责与安全护栏 |
| :--- | :--- | :--- |
| `/api/admin/auth` | `GET` / `POST` / `DELETE` | `GET` 探测登录态与后端能力；`POST` 执行 PBKDF2 密码 + TOTP 校验（含每 IP 5 次失败锁 15 分钟分布式限流、TOTP 120 秒防重放）；`DELETE` 登出并吊销当前 `jti`，带 `?all=1` 时写入 `admin:security:revoked_before` 全局吊销所有设备会话 |
| `/api/admin/webauthn` | `GET` / `POST` / `DELETE` | 纯 Web Crypto 实现的 FIDO2/WebAuthn 服务端，支持 ES256 (`-7`) 与 RS256 (`-257`) 算法、ASN.1 DER 转 IEEE P1363 验签、5 分钟 HMAC 签名 Challenge + 防重放；新增或删除密钥强制校验 **10 分钟 Step-Up 会话新鲜度** |
| `/api/admin/google-auth` | `GET` / `POST` / `PUT` | `POST` 拉取 Google 官方 JWKS（`https://www.googleapis.com/oauth2/v3/certs`，缓存 1 小时）先验 RS256 签名再核验 `iss`/`aud`/`exp`/`nbf`/`iat`/`email_verified` 与白名单邮箱；`GET`/`PUT` 供已登录管理员查看或在本地 Node 模式热写 `.env`（需 Step-Up 新鲜会话） |
| `/api/admin/content` | `GET` / `PUT` / `DELETE` | 全站 6 大集合（`posts`/`moments`/`notes`/`music`/`friends`/`config`）列表、读取、保存与删除；自动路由至本地磁盘或 `AdminGitHub` 原子提交；严禁删除 `config` |
| `/api/admin/media` | `GET` / `POST` / `DELETE` | R2 与本地 `public/images/uploads` 双模媒体管理；内置扩展名白名单与**文件头魔数校验**（`verifyImageMagicBytes` 检查 JPEG/PNG/GIF/WebP/AVIF 字节签名），严拒 `svg`/`html`/`xml`/`js`/`php`/`sh` 等可执行脚本伪装上传 |
| `/api/admin/lyrics` | `GET` / `PUT` | 音乐 LRC/TXT 歌词在线预览与保存，兼容本地 `public/`、GitHub 仓库、Cloudflare R2 及经过 SSRF 校验的外链只读预览 |
| `/api/admin/system` | `GET` / `POST` | 系统与安全态势总控：`GET` 汇总运行时、依赖版本、登录审计、CSP 违规日志与当前策略；`POST` 支持 `ack-security-warn`、`update-csp`、`refresh-earth`、`refresh-albums`、`refresh-albums-step`、`refresh-all`、`clear-csp-reports`、`clear-cache` |

---

## 2. `pnpm admin:secret` 密钥与 TOTP 二维码向导全流程实战

千万不要手动把明文密码塞进 `ADMIN_PASSWORD`，也不要自己随便编造短字符串当作 `ADMIN_SESSION_SECRET`。Quasar 提供了一个零外部依赖、支持真彩 ANSI 渲染与原生 ISO/IEC 18004 二维码编码的交互式终端向导：**`scripts/gen-admin-secret.mjs`**。

### 2.1 启动向导

在项目根目录执行：

```bash
pnpm admin:secret
# 等价于：node scripts/gen-admin-secret.mjs
```

### 2.2 四步交互流程详解

#### Step 1/4：设置后台管理密码

- 向导会以 `•` 星号实时遮罩你的输入，并在右侧动态显示 4 格密码强度指示条（综合评估长度 ≥ 8、长度 ≥ 12、大小写混合、数字、特殊符号 5 项维度，给出「弱 / 一般 / 强 / 极强」评级）。
- 密码长度**强制至少 8 位**，随后需要二次输入确认一致。建议直接生成 16 位以上的随机强密码并存入 1Password / Bitwarden。

#### Step 2/4：选择登录安全级别

使用键盘上下方向键（或 `j`/`k`）选择并按 `Enter` 确认：

- **选项 1（强烈推荐）**：`密码 + TOTP 6 位动态码（双因素认证）` — 兼容 Google Authenticator、1Password、Bitwarden、Apple 密码、Authy 等所有 RFC 6238 验证器。
- **选项 2**：`仅管理密码 + 无状态签名 Cookie` — 仅生成密码哈希与会话密钥，不启用 TOTP（后续仍可在后台绑定 Passkey 或 Google 登录）。

#### Step 3/4：本地加密派生与二维码编译

所有密钥运算均在你的本地机器离线完成，绝不上传任何第三方服务器：

1. **生成 `ADMIN_PASSWORD_HASH`**：
   调用 Node `crypto.randomBytes(16)` 生成 128-bit 随机盐值，使用 `crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256')` 进行 **100,000 轮 PBKDF2-SHA256** 密钥派生，输出标准四段式格式：
   ```text
   pbkdf2:100000:<32位hex盐值>:<64位hex派生哈希>
   ```
   100,000 轮恰好精准命中 Cloudflare Workers Web Crypto 的最大允许轮数，既最大化离线暴力破解成本，又保证边缘节点零报错。
2. **生成 `ADMIN_SESSION_SECRET`**：
   调用 `crypto.randomBytes(32).toString('hex')` 生成 256-bit（64 位十六进制字符）高熵密钥，专门用于签发与验证无状态 HMAC-SHA256 会话令牌。
   > **安全提醒**：`admin-auth.ts` 要求独立的 `ADMIN_SESSION_SECRET` 长度不少于 24 字符（`hasDedicatedSessionSecret`）；若缺失虽然会临时回退为基于密码哈希的派生密钥，但在安全态势面板会扣分告警，强烈建议始终配置独立密钥。
3. **生成 `ADMIN_TOTP_SECRET` 与终端 ASCII 二维码**（若开启 TOTP）：
   - 随机生成 20 字节（160-bit）熵并编码为 32 位标准 Base32 字符串（字母表 `A-Z2-7`）。
   - 拼装标准 URI：
     ```text
     otpauth://totp/QuasarBlog:Admin?secret=<BASE32_SECRET>&issuer=QuasarBlog&algorithm=SHA1&digits=6&period=30
     ```
   - 脚本内置了完整的 **ISO/IEC 18004 QR Code 编码器**（支持 Version 1–10、EC Level M 纠错、GF(256) Reed-Solomon 纠错多项式与 Mask 0 掩码），并以高对比度白底黑块 Unicode 半块字符（`█`、`▀`、`▄`）直接绘制在终端里。

#### Step 4/4：手机扫码绑定、实时核验与写入配置

1. 打开手机上的验证器 App，扫描终端打印的高对比度二维码（若终端字体不支持块状字符，也可直接手动输入下方每 4 位分组的 `手动密钥 (Base32)`）。
2. **即时时钟与算法核验**：扫码后，向导会提示：
   ```text
   › 扫码后可输入手机显示的 6 位验证码核验（回车跳过）:
   ```
   输入手机上当前显示的 6 位数字。脚本会在 `[-1, 0, 1]` 三个 30 秒时间窗口内进行本地 HMAC-SHA1 比对，通过即显示 `✔ 绑定核验通过！手机验证器与服务端算法/时钟完全一致。`；如果提示不通过，请先检查手机与电脑的系统时间是否已开启自动网络校准。
3. **写入 `.env` 或导出至 Cloudflare Secrets**：
   最后一步让你选择：
   - **一键写入本地 `.env` 文件**：安全 upsert 更新项目根目录 `.env`（`.gitignore` 默认忽略 `.env`，绝不会误提交至 Git），本地立即执行 `pnpm dev` 即可访问 `http://localhost:4321/admin` 体验。
   - **仅在终端查看**：直接复制终端输出的 `Cloudflare Worker Secrets / .env 配置清单`，手动录入线上环境。

### 2.3 将密钥同步到 Cloudflare Workers Secrets（生产必做）

本地 `.env` **不会**自动同步到 Cloudflare 线上环境！生产部署时，你可以通过 **Wrangler CLI** 或 **Cloudflare Dashboard** 两种方式写入加密 Secret：

#### 方式 A：使用 Wrangler CLI 批量写入（推荐，最快最稳）

```bash
# 依次执行，按提示粘贴对应值（输入时不可见，粘贴后直接回车）
pnpm wrangler secret put ADMIN_PASSWORD_HASH
pnpm wrangler secret put ADMIN_SESSION_SECRET
pnpm wrangler secret put ADMIN_TOTP_SECRET
```

> 如果你的 `wrangler.toml` 配置了多个环境（如 `--env production`），记得在命令后追加对应环境参数。

#### 方式 B：在 Cloudflare Dashboard 网页端配置

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，进入 **Workers & Pages** → 点击你的博客 Worker 项目。
2. 切换到 **Settings（设置）** → **Variables and Secrets（变量和机密）**。
3. 点击 **Add（添加）**，将以下三项的 Type 全部选择为 **`Secret`（加密机密）**（切勿选 Plaintext）：
   - `ADMIN_PASSWORD_HASH`
   - `ADMIN_SESSION_SECRET`
   - `ADMIN_TOTP_SECRET`（如启用 2FA）
4. 点击 **Deploy / Save** 生效。保存后 Secret 值将永久不可明文回看，只能覆盖更新。

---

## 3. 五种登录鉴权方式全套实操教程

Quasar `/admin` 支持 **5 种身份认证方式**，它们既可以循序渐进叠加，也可以在生产环境按需组合。

| 编号 | 鉴权方式 | 必需环境变量 / 绑定 | 适用场景与安全等级 |
| :--- | :--- | :--- | :--- |
| **1** | **密码登录（必选基线）** | `ADMIN_PASSWORD_HASH`、`ADMIN_SESSION_SECRET` | 激活 `/admin` 的最低前提；没有密码哈希时 `/admin` 默认返回 404 |
| **2** | **TOTP 2FA 双重验证** | `ADMIN_TOTP_SECRET` | 强烈推荐的生产基线，防密码泄露与撞库 |
| **3** | **Passkey / 硬件安全密钥** | Cloudflare KV `SESSION`（本地自动回退内存/文件 KV） | 日常高频登录首选：Touch ID / Face ID / Windows Hello / YubiKey 一键免密 |
| **4** | **Google 一键免密登录** | `GOOGLE_OAUTH_CLIENT_ID`、`ADMIN_GOOGLE_EMAILS` | 跨设备/新电脑免输密码，仅放行白名单已验证邮箱 |
| **5** | **Cloudflare Access Zero Trust** | `CF_ACCESS_TEAM_DOMAIN`、`CF_ACCESS_AUD` + CF Zero Trust 策略 | 边缘零信任前置闸机，未过身份验证的流量甚至碰不到 Worker 代码 |

### 3.1 方式一：PBKDF2 密码登录（必选基线）

只要配置了 `ADMIN_PASSWORD_HASH`（且 `QUASAR_ENABLE_ADMIN` 不为 `false`），`resolveAdminRuntime` 就会将 `runtime.enabled` 置为 `true`。

登录请求发送到 `POST /api/admin/auth` 后，内部执行严格的状态机：
1. **同源防 CSRF 校验**：`verifySameOrigin(request)` 核对 `Origin` 或 `Referer` 的 Host 与当前站点完全一致。
2. **分布式防爆破限流**：通过 `cf-connecting-ip`（或 `x-forwarded-for` 首段）识别客户端 IP，查询 KV 键 `admin:rl:<ip>`。同一 IP 连续失败 **5 次**后，触发 **15 分钟（900 秒）** 强制锁定并返回 HTTP `429 Too Many Requests`，同时记录 `LOGIN_BLOCKED` 审计日志。
3. **恒定时间密码校验**：调用 `AdminCrypto.verifyPassword` 派生 PBKDF2-SHA256 哈希并以 `timingSafeEqualBytes` 逐字节异或比对。
4. **签发 7 天无状态会话**：校验通过后清空该 IP 的限流计数，调用 `createSessionToken` 签发格式为 `<base64url(payload)>.<base64url(HMAC-SHA256)>` 的令牌（载荷包含 `sub: "admin"`、`iat`、`exp = iat + 604800` 及 128-bit 随机 `jti`），通过 `Set-Cookie` 写入 `__Host-quasar_admin_session`。

### 3.2 方式二：TOTP 6 位动态码双重验证

配置 `ADMIN_TOTP_SECRET` 后，`runtime.totpRequired` 自动变为 `true`，登录界面会自动展开 6 位验证码输入框。

- **标准兼容**：严格遵循 RFC 6238（HMAC-SHA1、6 位数字、30 秒步长），容忍 `[-1, 0, +1]` 共 3 个时间窗口（±30 秒时钟偏差）。
- **防重放保护（`consumeTotpCode`）**：这是普通博客常忽略的高级防护——即使攻击者窃听了你刚刚提交的 6 位动态码，在同一个 30 秒周期内也无法二次复用。服务端会将 `SHA-256("<stepBucket>:<code>")` 写入 KV 键 `admin:security:totp_used:<hash>`（TTL 120 秒），重复提交会直接返回 `401` 并记录 `TOTP_REPLAY` 阻断事件。

### 3.3 方式三：Passkey 通行密钥与硬件安全密钥（WebAuthn）

Quasar 的 `/api/admin/webauthn` 端点**完全基于原生 Web Crypto API 手写实现**，不依赖任何沉重的第三方 FIDO2 库，完美运行在 Cloudflare Workers 边缘节点。

#### 前置条件
1. 线上环境必须使用 **HTTPS 域名**（WebAuthn 规范硬性要求；本地开发允许 `http://localhost:4321`，但不能用局域网 IP 如 `http://192.168.1.x`）。
2. 线上环境必须在 `wrangler.toml` 或 Cloudflare Dashboard 中绑定 KV 命名空间 **`SESSION`**（用于持久化存储公钥列表 `admin:webauthn:credentials:v1` 与已消费的 Challenge 防重放记录 `admin:webauthn:used_chal:*`）。本地 Node 模式会自动使用本地回退 KV。

#### 分步绑定指南
1. 先使用「密码 + TOTP」登录 `/admin`。
   > **注意 Step-Up 新鲜度要求**：出于账号安全，新增或删除 WebAuthn 密钥属于高危提权操作，服务端会调用 `requireFreshSession(session, 600)` 检查当前会话是否在 **最近 10 分钟内签发**。如果你的登录会话已经超过 10 分钟，系统会返回 `code: "STEP_UP_REQUIRED"`，此时只需退出并重新登录一次即可。
2. 在左侧导航栏点击 **后台设置（`/admin/settings`）**，找到 **Passkey / 硬件安全密钥** 卡片。
3. 选择密钥类型：
   - **Passkey 通行密钥**（`kind: 'passkey'`）：调用设备内置生物识别（macOS Touch ID、iPhone Face ID、Windows Hello、Android 指纹或 1Password/iCloud 钥匙串同步通行密钥）。
   - **硬件安全密钥**（`kind: 'security-key'`）：调用外置 USB / NFC FIDO2 密钥（如 YubiKey 5、Google Titan 等）。
4. 输入设备备注名（例如 `MacBook Pro Touch ID` 或 `YubiKey 5C NFC`），点击注册并按浏览器弹窗完成生物验证或轻触安全密钥。
5. 服务端会验证 5 分钟有效期的 HMAC-SHA256 签名 Challenge 令牌、提取 SPKI DER 格式公钥（支持 **ES256 `-7`** 椭圆曲线 P-256 与 **RS256 `-257`** RSA 算法），并将元数据存入 KV。
6. **后续免密登录**：下次访问 `/admin` 时，登录页会自动检测到已绑定的 Passkey / 安全密钥并展示免密登录按钮。点击后完成一次指纹/面容验证，后端自动执行 ASN.1 DER 到 IEEE P1363 签名格式转换与 `crypto.subtle.verify` 验签，通过后直接签发 7 天管理员会话（绕过手动输入密码与 TOTP）。

### 3.4 方式四：Google OAuth 一键免密登录

接入 Google Identity Services（GIS）后，你在已登录 Chrome 谷歌账号的设备上访问 `/admin`，即可直接点击「使用 Google 账号登录」。服务端 `/api/admin/google-auth` **绝不轻信前端传来的邮箱字段**，而是严格遵循「先拉取 Google 官方 JWKS 验签 RS256，再校验 `iss` / `aud` / `exp` / `nbf` / `iat` / `email_verified`，最后比对白名单邮箱」的零信任流程。

#### 第一步：在 Google Cloud Console 创建 OAuth 2.0 客户端 ID

1. 访问 [Google Cloud Console](https://console.cloud.google.com/)，创建一个新项目（如 `Quasar Blog Admin`）或选中已有项目。
2. 在左侧菜单进入 **APIs & Services（API 和服务）** → **OAuth consent screen（OAuth 同意屏幕）**（新版控制台路径为 **Google Auth Platform → Branding / Audience**）：
   - User Type 选择 **External（外部）**。
   - 填写应用名称（如 `Quasar Admin`）、用户支持邮箱和开发者联系邮箱，保存即可（个人博客只需保持 Testing 或发布为 Production，因为只请求基础 OpenID 邮箱信息，无需提交 Google 敏感权限审核）。
3. 进入 **Credentials（凭据）**（或 **Google Auth Platform → Clients**）→ 点击 **Create Credentials（创建凭据）** → 选择 **OAuth client ID（OAuth 客户端 ID）**。
4. Application type 选择 **Web application（Web 应用）**，名称填写 `Quasar Admin Web`。
5. **最关键一步：填写 Authorized JavaScript origins（已获授权的 JavaScript 来源）**：
   - 添加你的生产博客域名（不含末尾斜杠）：
     ```text
     https://blog.example.com
     ```
   - 如需在本地测试，同时添加：
     ```text
     http://localhost:4321
     http://localhost
     ```
   > **提示**：GIS 前端弹窗模式使用的是 ID Token 回调，**不需要**填写 Authorized redirect URIs，只需确保 **Authorized JavaScript origins** 与浏览器地址栏的 `origin` 逐字一致即可。
6. 点击 **Create（创建）**，复制生成的 **Client ID**（格式必定以 `.apps.googleusercontent.com` 结尾）。

#### 第二步：配置环境变量

- **生产环境（Cloudflare Workers Dashboard → Settings → Variables and Secrets）**：
  - 添加 Text 变量：`GOOGLE_OAUTH_CLIENT_ID` = `1234567890-xxxxxxxx.apps.googleusercontent.com`
  - 添加 **Secret** 机密：`ADMIN_GOOGLE_EMAILS` = `you@gmail.com`（支持多个管理员邮箱，用英文逗号分隔，如 `alice@gmail.com,bob@example.com`，后端会自动转小写去空格）
- **本地 Node 环境**：
  - 可直接写入项目根目录 `.env`；
  - 更方便的是，在本地登录 `/admin/settings` 后，直接在「Google 一键登录」卡片中填入 Client ID 和邮箱并点击保存——`/api/admin/google-auth` 的 `PUT` 接口（需 10 分钟内新鲜会话）会自动调用 `upsertEnvContent` 写入 `.env` 并同步更新当前 Node 进程的 `process.env`，**无需重启开发服务器即可立即生效**！

> **关于后台 CSP 自动放行**：你完全不用手动为 Google 登录改 CSP！在 `AdminGuard.res` 的 `buildAdminCspHeader` 中，一旦检测到 `googleAuthEnabled === true`，会自动向 `/admin` 的 CSP 精准注入 `https://accounts.google.com/gsi/client`（script）、`https://accounts.google.com/gsi/style`（style）与 `https://accounts.google.com/gsi/`（connect / frame）；未开启时则完全不放行，保持最小攻击面。

### 3.5 方式五：Cloudflare Access Zero Trust 边缘前置零信任

如果你希望给 `/admin` 加上一道「企业级外层护城河」——让未授权访问者连登录表单和 Worker 代码都完全碰不到，可以在 Cloudflare 边缘层部署 **Cloudflare Access（Zero Trust）**。

#### 第一步：在 Cloudflare Zero Trust 创建 Self-hosted Application

1. 登录 [Cloudflare Zero Trust Dashboard](https://one.dash.cloudflare.com/)。
2. 在左侧导航进入 **Access** → **Applications** → 点击 **Add an application** → 选择 **Self-hosted**。
3. 填写应用基础信息：
   - **Application name**：`Quasar Blog Admin`
   - **Session Duration**：建议 `24 hours` 或 `7 days`
   - **Application domain**：
     - Subdomain & Domain 选择你的博客域名（如 `blog.example.com`）
     - **Path** 填写 `admin`（匹配 `/admin` 及 `/admin/*`）；再点击 **Add domain** 增加一条同域名 Path 为 `api/admin` 的规则，确保 API 路径同步受护。
4. 点击 **Next** 配置访问策略（Policy）：
   - **Policy name**：`Allow Owner Only`
   - **Action**：`Allow`
   - **Configure rules → Include**：选择 `Emails`，填入你自己的邮箱（推荐配合 Cloudflare One-Time PIN 邮件一次性验证码、GitHub 或 Google IdP 登录）。
5. 保存应用后，在应用详情页的 **Overview** 中复制 **Application Audience (AUD) Tag**（一长串 64 位十六进制哈希）。
6. 在左侧 **Settings → Custom Pages** 或 **Authentication** 页面顶部查看你的 **Team Domain**（格式为 `your-team-name.cloudflareaccess.com`）。

#### 第二步：在 Worker 中配置环境变量

在 Cloudflare Workers 的 **Variables and Secrets** 中添加两个 Text 变量（`src/lib/admin-auth.ts` 的 `resolveAdminRuntime` 会自动读取它们）：

- `CF_ACCESS_TEAM_DOMAIN` = `your-team-name.cloudflareaccess.com`
- `CF_ACCESS_AUD` = `<你的 64 位 AUD Tag>`

配置完成后，任何访客请求 `https://blog.example.com/admin` 时，Cloudflare 全球边缘节点会先将其拦截到 Zero Trust 身份验证页；只有通过你的 Access 策略（例如验证邮箱 OTP 或企业 IdP）后，边缘节点才会放行请求并附带签名 JWT 头部 `Cf-Access-Jwt-Assertion` 转发至 Worker，与 Quasar 内部的 `__Host-quasar_admin_session` 形成**边缘 + 应用双层零信任纵深防御**。

---

## 4. 在线写入与存储绑定：GitHub Fine-grained PAT、KV 与 R2

`/admin` 的内容和媒体读写采用**双模自适应架构**，在本地开发和云端无服务器环境中无缝切换。

### 4.1 双模内容存储判定逻辑（`src/lib/admin-storage.ts`）

`resolveAdminRuntime` 的判定规则非常直白：

```ts
const storageMode: 'github' | 'local' = githubToken && githubRepo ? 'github' : 'local';
```

- **Local 本地磁盘模式**：未配置 `GITHUB_TOKEN` / `GITHUB_REPO` 时，直接通过 `node:fs/promises` 读写项目根目录下的 `src/content/<collection>/*.md` 与 `src/config.ts`（并做 `full.startsWith(root)` 路径逃逸防线校验）。适合本地 `pnpm dev` 或 VPS Node 自托管部署。
- **GitHub 原子提交模式**（Cloudflare Workers 线上必选）：由于 Cloudflare Workers 没有可写本地文件系统，配置 `GITHUB_TOKEN` + `GITHUB_REPO` + `GITHUB_BRANCH` 后，每次在 `/admin` 点击保存或删除，都会通过 `AdminGitHub.res` 调用 GitHub Contents API 自动完成 Base64 编码与 Git Commit；提交推送到仓库后，Cloudflare Workers Builds / Git 集成即可自动触发增量构建上线。

### 4.2 创建最小权限 GitHub Fine-grained Personal Access Token

**强烈建议**使用 GitHub 新一代 **Fine-grained PAT**，绝不要使用拥有全账号所有仓库读写权限的 Classic Token！按以下步骤精确授权：

1. 登录 GitHub，点击右上角头像 → **Settings** → 左侧最底部 **Developer settings** → **Personal access tokens** → **Fine-grained tokens**。
2. 点击 **Generate new token**：
   - **Token name**：`quasar-blog-admin-prod`
   - **Expiration**：按安全习惯选择 90 天或 1 年（到期前记得轮换）
   - **Repository access**：务必勾选 **Only select repositories**，在下拉框中**仅选择你的博客源码仓库**。
3. 展开 **Permissions → Repository permissions**：
   - 找到 **Contents**，将权限从 `No access` 改为 **`Read and write`**（GitHub 会自动附带只读的 `Metadata: Read-only`）。
   - 其余所有权限（Actions、Issues、Pull requests、Secrets、Workflows 等）全部保持 `No access`！
4. 点击页面底部 **Generate token**，立即复制以 `github_pat_` 开头的密钥。

#### 写入环境变量清单

| 变量名 | 类型 | 示例值 | 说明 |
| :--- | :--- | :--- | :--- |
| `GITHUB_TOKEN` | **Secret** | `github_pat_11ABC...` | 上一步生成的 Fine-grained PAT |
| `GITHUB_REPO` | Text | `your-username/your-blog-repo` | `owner/repo` 格式，不含 `https://github.com/` |
| `GITHUB_BRANCH` | Text | `main` | 可选，默认为 `main` |

### 4.3 KV `SESSION` 命名空间绑定

Cloudflare KV 是 `/admin` 开启高级安全与运维能力的底座，以下功能均依赖 KV：
- 分布式防爆破登录限流（`admin:rl:<ip>`）
- 单会话精确吊销黑名单（`admin:security:jti_revoked:<jti>`）与全设备一键注销时间戳（`admin:security:revoked_before`）
- TOTP 动态码防重放记录（`admin:security:totp_used:*`）
- Passkey / 硬件安全密钥公钥持久化（`admin:webauthn:credentials:v1`）
- 60 条环形安全审计日志（`admin:security:audit:v1`）
- 动态 CSP 白名单（`admin:security:csp:v1`）与违规上报记录（`admin:security:csp_reports:v1`）

`resolveAdminRuntime` 会按优先级自动查找名为 **`SESSION`**、**`ADMIN_KV`** 或 **`KV`** 的绑定。在 `wrangler.toml` 中推荐标准写法：

```toml
[[kv_namespaces]]
binding = "SESSION"
id = "<你的_KV_Namespace_ID>"
```

也可以直接在 Cloudflare Dashboard → Worker → **Settings → Bindings → Add → KV namespace** 中将变量名设为 `SESSION` 并指向你的命名空间。

### 4.4 R2 `MEDIA_BUCKET` 对象存储绑定与 `PUBLIC_CDN_URL`

媒体库（`/api/admin/media`）同样支持双模：
- 在 Cloudflare Workers 上，检测到 R2 绑定后自动切换为 `mediaBackend = 'r2'`。`resolveR2FromEnv` 会按顺序自动识别名为 `MEDIA_BUCKET`、`R2`、`BUCKET`、`R2_BUCKET`、`ASSETS_BUCKET`、`MEDIA` 的绑定（推荐标准命名 **`MEDIA_BUCKET`**）。
- 在本地 Node 模式下若未绑定 R2，自动降级为 `mediaBackend = 'local'`，文件保存在 `public/images/uploads/`，通过 `/images/uploads/...` 访问。

在 `wrangler.toml` 中绑定 R2 并配置公网访问域名：

```toml
[[r2_buckets]]
binding = "MEDIA_BUCKET"
bucket_name = "quasar-blog-media"

[vars]
PUBLIC_CDN_URL = "https://cdn.example.com"
```

> 配置 `PUBLIC_CDN_URL` 后，不仅媒体库上传成功后会自动返回 `https://cdn.example.com/<key>` 直链，全站 CSP 引擎还会自动将该域名置顶放行至 `img-src`、`media-src`、`connect-src`（详见第 11 章）。

---

## 5. 六大在线工作台模块巡礼

登录 `/admin` 后，左侧导航栏将 10 个路由清晰组织为 **6 大核心功能模块**，每个模块均有独立 URL 并支持直达与刷新保活：

### 5.1 概览与系统运维（`/admin/overview`）

对应 `OverviewIsland.astro` 与 `/api/admin/system`：
- **运行态全景卡片**：实时显示部署平台（Cloudflare Workers / Node.js）、当前运行时缓存模式（`cloudflare` / `local-heavy` / `node-memory` / `no-cache`）、KV/D1/R2 绑定名称与连通性、内容写入后端（`GitHub` 仓库名或 `Local` 本地磁盘）。
- **一键运维操作**：
  - **刷新地球遥测（`refresh-earth`）**：立即拉取 NASA EONET 自然事件数据并刷新边缘缓存。
  - **刷新相册缓存（`refresh-albums` / `refresh-albums-step`）**：支持分步拉取 Google Photos 公开相册，避免单个 Worker 请求超时。
  - **一键全量刷新（`refresh-all`）**与**清空系统缓存（`clear-cache`）**。

### 5.2 安全态势中心（`/admin/security`）

对应 `SecurityIsland.astro`：
- **全息安全反应堆与等级评估**：根据是否使用 PBKDF2 哈希、是否配置独立 `ADMIN_SESSION_SECRET`、是否启用 TOTP / Passkey / Google OAuth、近 24h/7d 异常登录次数及运行环境版本，综合呈现绿/黄/红三态防护等级。
- **双告警横幅**：
  - 红色紧急横幅：检测到当前 Node.js 存在官方高危安全公告时自动浮现，附带官方公告直达链接。
  - 黄色异常提醒：近 24 小时出现多次登录失败时提醒核查，点击「标记已读」（`ack-security-warn`）后记录确认时间戳并平滑恢复绿态。
- **全局注销所有设备**：点击右上角「注销所有设备」按钮，调用 `DELETE /api/admin/auth?all=1`，将当前时间戳写入 KV `admin:security:revoked_before`，所有已签发在其他手机或电脑上的会话会在下一次请求时立刻失效。
- **三大底部磨砂滑出抽屉**：
  1. **近期登录审计**：展示最近 60 条环形审计事件（时间戳、动作类型如 `LOGIN_PASSWORD` / `LOGIN_GOOGLE` / `PASSWORD_FAIL` / `TOTP_REPLAY` / `csp.update`、状态、客户端 IP 与详情）。
  2. **核心程序与版本**：列出 Astro、ReScript、Three.js、GSAP 等核心依赖版本清单。
  3. **CSP 策略与白名单**：可视化查看自动放行源、热增删自定义域名白名单、屏蔽误收录的自动源、切换 Strict/Relaxed 模式，并查阅 `/api/csp-report` 收集的最近 40 条浏览器违规上报。

### 5.3 五大内容集合在线编辑器（`/admin/posts` · `moments` · `notes` · `music` · `friends`）

对应 `EditorIsland.astro` + `/api/admin/content` + `/api/admin/lyrics`：
- **统一工作流**：左侧文件列表按中文拼音倒序排列（`localeCompare(..., 'zh-CN')`），支持新建 `.md`/`.mdx` 文件、搜索过滤、Markdown 源码编辑与保存提交（GitHub 模式支持自定义 Commit Message）。
- **音乐 LRC 歌词联动**：在 `/admin/music` 编辑任意曲目时，界面会自动读取 Frontmatter 中的 `lyricUrl`，调用 `/api/admin/lyrics` 加载对应 `.lrc` 文件内容；如果歌词存放在本地 `public/`、GitHub 仓库或 R2 中，可以直接在同一界面修改并保存，外链歌词则提供经过 SSRF 过滤的只读预览。

### 5.4 站点配置在线热编辑（`/admin/config`）

复用了 `EditorIsland.astro`，定向锁定仓库核心配置文件 `src/config.ts`：
- 在线修改站点标题、导航栏、友链配置、相册地址、地球参数或 SEO 验证文件列表。
- 为防止误操作导致全站崩溃，`admin-storage.ts` 在服务端硬编码禁止对 `config` 集合执行 `DELETE` 操作（调用删除会直接返回错误「不允许删除站点配置文件」）。

### 5.5 双模媒体库（`/admin/media`）

对应 `MediaIsland.astro` + `/api/admin/media`：
- **严格上传安检**：服务端不信任浏览器提交的 `file.type`，而是先校验扩展名黑名单（严禁 `svg`/`svgz`/`html`/`htm`/`xhtml`/`xml`/`js`/`mjs`/`cjs`/`php`/`sh`），再对照 `ALLOWED_UPLOAD_MIME_BY_EXT` 白名单（支持 `jpg`/`jpeg`/`png`/`webp`/`gif`/`avif`、音频 `mp3`/`m4a`/`wav`/`flac`/`ogg`、视频 `mp4`/`webm`、歌词 `lrc`/`txt` 与 `pdf`），最后对图片执行 **Magic Bytes 文件头二进制验真**（例如 PNG 必须以 `89 50 4E 47` 开头，WebP 必须匹配 `RIFF....WEBP`），彻底杜绝伪造后缀的 XSS 载荷上传。
- **高效管理**：支持前缀筛选、分页游标加载、缩略图预览、一键复制 Markdown 图片语法或直链 URL，以及安全删除。

### 5.6 后台设置与免密凭据管理（`/admin/settings`）

对应 `SettingsIsland.astro`：
- 集中管理已绑定的 Passkey 通行密钥与硬件安全密钥（查看算法、绑定时间、新增与吊销，强制 10 分钟 Step-Up 会话新鲜度）。
- 管理 Google 一键免密登录配置（本地 Node 模式下支持表单直写 `.env` 并热生效；Cloudflare 模式下清晰展示当前配置状态与 Dashboard 配置指引）。

---

## 6. 彻底关闭管理后台（零暴露与纯静态模式）

如果你习惯纯本地 Git 写作、完全不需要在线 `/admin` 后台，或者打算部署为纯静态站点（GitHub Pages / Cloudflare Pages 纯静态 / Vercel Static），Quasar 提供了**一键硬关闭机制**，确保 `/admin` 及其所有 API 对外彻底隐身。

### 6.1 使用内置 CLI 一键开关

```bash
# 彻底关闭管理后台（自动将 QUASAR_ENABLE_ADMIN=false 写入配置）
pnpm admin:off

# 需要时重新开启
pnpm admin:on

# 查看当前全站功能开关与运行时状态
pnpm status
```

### 6.2 通过环境变量关闭（Cloudflare Workers / CI 推荐）

在 Cloudflare Workers 的 **Variables and Secrets**（或本地 `.env`）中设置：

```env
QUASAR_ENABLE_ADMIN=false
```

`src/lib/runtime/features.ts` 中的 `parseBoolEnv` 支持 `0` / `false` / `off` / `no` / `disable` / `disabled` 任意假值。关闭后，全局中间件 `src/middleware.ts` 会在请求生命周期最前端直接拦截所有 `/admin`、`/admin/*` 与 `/api/admin/*`（包含密码登录、Google OAuth 与 WebAuthn 接口），统一返回带 `Cache-Control: private, no-store` 与 `X-Robots-Tag: noindex, nofollow` 的 **HTTP 404 Not Found**，不泄露任何后台存在痕迹。

### 6.3 纯 SSG 静态站构建

当你执行 `pnpm build:ssg`（或设置 `QUASAR_RUNTIME_MODE=ssg` / `QUASAR_DEPLOY_TARGET=ssg`）时，`getQuasarFeatures()` 会自动将 `enableAdmin`、`enableAlbums` 与 `enableEarthTelemetry` 全部默认关闭，零服务端适配器导出纯静态产物。

---

## 7. 生产环境高频故障排障手册

| 报错现象 / HTTP 状态码 | 根因定位 | 精确解决步骤 |
| :--- | :--- | :--- |
| **访问 `/admin` 返回 `404 Not Found`** | 1. 未配置 `ADMIN_PASSWORD_HASH`（或 `ADMIN_PASSWORD`）<br>2. 设置了 `QUASAR_ENABLE_ADMIN=false` 或处于 `ssg` 模式 | 运行 `pnpm admin:secret` 生成哈希并写入 `.env` 或 Cloudflare Worker Secrets；检查 `QUASAR_ENABLE_ADMIN` 未设为 `false` 后重新部署。 |
| **登录报 `500`：「迭代轮数超过 Cloudflare Workers 100,000 轮限制」** | `ADMIN_PASSWORD_HASH` 第二段轮数 > `100000`（如旧版 200,000 轮），触发了 CF Web Crypto 硬限制 | 重新运行 `pnpm admin:secret` 生成标准 `pbkdf2:100000:...` 哈希，执行 `pnpm wrangler secret put ADMIN_PASSWORD_HASH` 覆盖旧值。 |
| **TOTP 验证码总是提示错误或「已被使用」** | 1. 手机/电脑系统时间偏差超过 ±30 秒<br>2. 同一 30 秒周期内重复提交了刚用过的 6 位码（触发 `consumeTotpCode` 防重放） | 开启设备「自动设置日期与时间」；若刚提交过该验证码，等待下一周期（最多 30 秒）生成新 6 位码后再提交。 |
| **登录或保存内容返回 `403 非法跨站请求来源`** | `AdminGuard.verifySameOrigin` 校验到 `Origin`/`Referer` 的 Host 与 `request.url` 的 Host 不一致（常见于反向代理未透传 `Host` 或混用 `www` 与根域名） | 确认访问域名与反代配置一致；若前置了 Nginx/Caddy，确保正确透传 `Host` 与 `X-Forwarded-Proto` 请求头。 |
| **绑定/删除 Passkey 或修改 Google 配置报 `403` (`STEP_UP_REQUIRED`)** | 触发 10 分钟提权新鲜度保护（`requireFreshSession`），当前会话签发时间已超过 600 秒 | 点击右上角退出登录，重新登录后在 10 分钟内完成密钥绑定或配置修改。 |
| **Passkey 注册失败或登录页不显示 Passkey 按钮** | 1. 使用了非 `localhost` 的 HTTP 地址（如局域网 IP）<br>2. 线上未绑定 KV `SESSION`，重启后公钥丢失 | 线上必须通过 HTTPS 访问，本地开发必须使用 `http://localhost:4321`；在 Cloudflare Worker 中正确绑定 KV `SESSION`。 |
| **Google 登录弹窗报 `Error 400: origin_mismatch` 或 `403 不在管理员白名单内`** | 1. Google Cloud Console 的「已获授权的 JavaScript 来源」未包含当前精确协议+域名<br>2. 当前谷歌账号邮箱未写入 `ADMIN_GOOGLE_EMAILS` | 核对 Cloud Console 中的 Origin（不含末尾 `/`），等待 5 分钟配置生效；检查 `ADMIN_GOOGLE_EMAILS` 拼写并用英文逗号分隔多个邮箱。 |
| **GitHub 模式保存文章报 `403` / `404` / `409`** | `403`：PAT 缺少 `Contents: Read and write` 权限或未勾选该仓库<br>`404`：`GITHUB_REPO` 格式错误或 `GITHUB_BRANCH` 不存在<br>`409`：文件在外部被修改导致 `sha` 冲突 | 检查 `GITHUB_REPO` 是否严格为 `owner/repo`；核对 Fine-grained PAT 权限与有效期；遇到 `409` 刷新编辑器重新拉取最新 `sha` 后再保存。 |
| **连续输错密码被锁 `429 Too Many Requests`** | 触发每 IP 5 次失败锁定 15 分钟的分布式限流 | 等待 15 分钟自动解封；若急需立刻解封，可在 Cloudflare Dashboard → KV → `SESSION` 命名空间中手动删除键 `admin:rl:<你的IP>`。 |
