---
title: "11 · Strict Nonce CSP 安全策略、pnpm csp 与白名单排障全书"
subtitle: "每请求 128-bit 加密 Nonce、三层自动放行架构、ViewTransitions SPA 锁死破解、pnpm csp 工具链与 DevTools 实战排障"
description: "Quasar v2.0.0 官方 Wiki 第 11 章：深入拆解 Strict Nonce CSP 中间件引擎、三层自动放行机制（含全站 Markdown 扫描破解 Astro 软切页 CSP 锁死）、7 大指令与主流第三方插件放行配方、pnpm csp 命令行与 /admin 实时白名单管理，以及 Chrome DevTools 违规排障全流程。"
pubDate: 2026-12-09
category: "进阶指南"
tags: ["CSP", "Security", "Nonce", "Middleware", "Headers", "DevTools"]
cover: "/images/wiki/11-csp.webp"
readTime: "23 min read"
draft: false
---

在现代 Web 安全体系中，**Content-Security-Policy（内容安全策略，简称 CSP）** 是抵御跨站脚本攻击（XSS）、恶意第三方脚本注入与数据外泄的最后一道、也是最硬核的浏览器级防线。然而绝大多数个人博客在配置 CSP 时往往陷入两个极端：要么彻底放弃不配，要么为了图省事在 `script-src` 中塞入 `'unsafe-inline'` 与 `'unsafe-eval'`——而一旦开启 `'unsafe-inline'`，CSP 防御 XSS 的核心价值几乎归零。

Quasar v2.0.0 在 `src/middleware.ts` 与 `src/lib/csp-policy.ts` 中构建了一套**面向现代 Astro 孤岛与 ViewTransitions 架构深度定制的 Strict Nonce CSP 引擎**。它默认彻底移除 `script-src` 中的 `'unsafe-inline'`（满足 Mozilla Observatory A+ 评分标准），同时通过**三层自动放行机制**，让你日常写 Markdown 插图、挂 R2 音频、加友链头像时几乎感受不到 CSP 的存在；只有接入第三方评论、统计脚本或嵌入式视频时，才需要用一条命令或在后台点几下完成精准放行。

---

## 1. 整体架构与六大核心文件职责

在修改任何规则之前，先理清 Quasar CSP 引擎在「请求处理 → 策略合成 → 静态兜底 → 违规回传 → 运维工具」五个环节的完整数据流：

| 核心文件路径 | 角色定位 | 关键源码机制 |
| :--- | :--- | :--- |
| `src/middleware.ts` | 动态响应头与 Nonce 注入网关 | 为每一次前台 HTML 请求实时生成 128-bit 随机 `nonce`，重写页面内联 `<script>` 标签并下发 `Content-Security-Policy`、`Reporting-Endpoints`、`Report-To` 及全套安全响应头 |
| `src/lib/csp-policy.ts` | 策略引擎与三层白名单合成器 | 负责域名安全归一化（`normalizeCspOrigin`）、内置与 `PUBLIC_CDN_URL` 放行、全站 Markdown 媒体扫描（`collectSiteMarkdownAutoOrigins`）、单页 HTML 扫描（`extractRenderedMediaOrigins`）及 KV 15 秒内存缓存 |
| `src/lib/csp-defaults.json` | Git 持久化的默认策略基线 | 仓库内置的静态默认配置（默认 `{"mode":"strict","whitelist":[]}`），在未绑定 KV 或 KV 为空时作为基线生效 |
| `public/_headers` | Cloudflare 静态资源与特殊路由兜底 | 为纯静态资源（`/_astro/*`、`/images/*`）、保留老旧事件处理器的 `/classic*` 提供精准匹配的静态安全响应头 |
| `src/pages/api/csp-report.ts` | 浏览器 CSP 违规上报接收端点 | 兼容现代 Reporting API v1 与传统 `csp-report` 格式，内置每 IP 限流（20 次/分钟）、8KB 体积限制、URI 脱敏与 40 条 KV 环形日志 |
| `scripts/csp-policy.mjs` | 本地 CLI 与交互式管理向导（`pnpm csp`） | 零外部依赖脚本，支持命令行增删改查或交互菜单操作，自动双向同步写入 `src/lib/csp-defaults.json` 与 `public/_headers` |

### 1.1 请求生命周期拆解：`src/middleware.ts` 如何注入每请求加密 Nonce

当访客请求博客任意前台页面（例如 `/posts/hello-world`）时，`src/middleware.ts` 按以下精确顺序执行：

1. **特殊路径豁免判定**：
   - `/admin`、`/admin/*` 由 `admin-boot.ts` + `AdminGuard.res` 注入更严苛的后台专属 CSP（`frame-ancestors 'none'`，按需放行 Google OAuth），中间件不重复覆盖。
   - `/classic*`（IE/老旧浏览器兼容页）明确跳过中间件严格 Nonce 注入，交由 `public/_headers` 的专属规则兜底。
   - 若上游响应已经自带 `content-security-policy` 响应头，中间件也会尊重既有策略不覆盖。
2. **基础安全头补全（`ensureHeader`）**：
   因为 Cloudflare Edge Cache（`caches.default.match`）返回的 `Response.headers` 是只读不可变的，中间件会先 `new Headers(response.headers)` 复制一份可变头部，并补齐：
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: strict-origin-when-cross-origin`
   - `X-Frame-Options: SAMEORIGIN`
   - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
   - HTTPS 环境下自动追加 `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - 首页 `/` 自动注入 `Link: </.well-known/mcp/server-card.json>; rel="describedby"; type="application/json"`（RFC 8615 / MCP 发现头）。
3. **加载生效 CSP 策略与 `PUBLIC_CDN_URL`**：
   调用 `loadActiveCspPolicy(kv)`（15 秒轻量进程内缓存，KV 优先、缺失回退 `csp-defaults.json`），并通过 `extractSafeR2Origin(cfEnv)` 读取你的 R2/CDN 域名。
4. **Strict 模式 Nonce 生成与 HTML 重写**：
   当 `activeCsp.mode === 'strict'` 且响应类型为 `text/html` 时：
   - 调用 ReScript 核心 `AdminCrypto.generateCspNonce()`，用 `crypto.getRandomValues(new Uint8Array(16))` 生成每次请求绝对唯一的 **128-bit Base64URL 随机 Nonce**。
   - 对非 `HEAD` 请求读取完整 HTML 文本，先执行 `extractRenderedMediaOrigins(rawHtml)` 提取当前页额外渲染出的 HTTPS 媒体域，再执行 `injectNonceIntoHtml(rawHtml, nonce)`。
   - `injectNonceIntoHtml` 使用正则 `/<script\b([^>]*)>/gi` 精准扫描所有 `<script>` 开标签，**自动跳过已有 `nonce=` 属性的标签，以及 `type="application/ld+json"` / `type="application/json"` 等结构化数据块**，其余全部注入 `nonce="<随机值>"`，并删除旧的 `content-length` 头以防字节长度失配。
5. **拼装下发最终 CSP 与上报头**：
   - 若当前路径为友链接力页 `/relay`，自动传入 `allowAnyHttpsConnect: true` 允许客户端探测友链连通性。
   - 调用 `buildPublicCspHeader(...)` 生成最终策略字符串，同时附加 `Reporting-Endpoints: csp-endpoint="https://你的域名/api/csp-report"` 与兼容旧版浏览器的 `Report-To` 响应头。

> **安全收益**：在 Strict 模式下，即使攻击者通过某种方式在页面 HTML 中注入了 `<script>alert(1)</script>` 或 `<img src=x onerror=alert(1)>`，因为攻击者永远无法猜中当前请求动态生成的 128-bit 随机 Nonce，浏览器会直接拒绝执行恶意脚本并立刻向 `/api/csp-report` 发送告警。

---

## 2. 深度拆解：三层自动放行机制（为什么几乎不用手动配？）

很多开发者对 Strict CSP 望而却步，是因为担心「每写一篇文章贴张外链图，或者加个新友链头像，就要改一次 CSP 白名单」。Quasar 设计了**三层递进式自动放行引擎**，彻底消除了日常写作的运维摩擦。

### 第一层：内置核心基线 + `PUBLIC_CDN_URL` 置顶放行

在 `src/lib/csp-policy.ts` 的 `listBuiltinAutoAllowedOrigins(r2Origin)` 中，系统首先装载两类可信源：

1. **你的 R2 / 自定义 CDN 域名置顶放行**：
   `extractSafeR2Origin(cfEnv)` 会按优先级依次检查 `cfEnv.PUBLIC_CDN_URL`、`cfEnv.R2_PUBLIC_BASE_URL`、`process.env.PUBLIC_CDN_URL`、`import.meta.env.PUBLIC_CDN_URL` 与构建期常量 `__QUASAR_BUILD_PUBLIC_CDN_URL__`。
   - 贴心容错：内置 `unwrapCdnUrl()` 函数，即使你在后台环境变量里不小心多粘贴了首尾双引号、单引号、反引号，甚至是 Markdown 链接格式 `[cdn](https://cdn.example.com)`，引擎都会自动剥离解包并提取纯净 Origin。
   - 识别成功后，使用 `entries.unshift(...)` 将其**置顶**到自动放行列表首位，赋予 `['img', 'media', 'connect']` 三项权限，在 `/admin/security` 面板中清晰标注为 **`媒体存储 · PUBLIC_CDN_URL（R2 / 自定义 CDN）`**。
2. **10 个主题原生依赖域名 + 动态友链接力域**：
   | 分类 | 自动放行域名 | 放行指令 | 用途说明 |
   | :--- | :--- | :--- | :--- |
   | 基础字体 | `https://fonts.googleapis.com` | `style` | Google Fonts 样式表 |
   | 基础字体 | `https://fonts.gstatic.com` | `font` | Google Fonts 字体文件 |
   | 文章公式 | `https://cdn.jsdelivr.net` | `style`, `font` | KaTeX 数学公式样式与字体（带 SRI 校验） |
   | 音乐引擎 | `https://cdnjs.cloudflare.com` | `script` | `jsmediatags` 音频元信息解析库 |
   | 相册图床 | `https://lh3.googleusercontent.com` | `img`, `media` | Google Photos 公开相册图片与视频 |
   | 3D 地球 | `https://unpkg.com` | `img`, `connect` | 地球贴图与静态纹理 |
   | 3D 地球 | `https://eonet.gsfc.nasa.gov` | `connect` | NASA 自然事件遥测 API |
   | 天气挂件 | `https://api.bigdatacloud.net` | `connect` | 逆地理城市定位接口 |
   | 天气挂件 | `https://api.open-meteo.com` | `connect` | Open-Meteo 实时气象预报 |
   | 天气挂件 | `https://ipwho.is` | `connect` | IP 兜底定位服务 |
   | 友链接力 | 自动读取 `FRIENDS_CONFIG.relay.jsUrl` | `script`, `connect` | 自动解析 Relay 脚本域及其主域/泛子域 |

### 第二层：全站 Markdown 自动扫描（破解 Astro ViewTransitions SPA CSP 锁死难题）

这是一个极其隐蔽却致命的浏览器机制坑点，值得每个 Astro 开发者彻底理解：

> **为什么「只扫描当前页 HTML」在 Astro ViewTransitions 下会失效？**
> 当访客首次打开博客首页 `/` 时，浏览器会记录首页 HTTP 响应头中的 `Content-Security-Policy` 并将其**永久锁定在当前 Document 上下文**。接下来访客点击文章链接时，Astro `ClientRouter`（ViewTransitions）执行的是 **SPA 软切换**——它通过 `fetch()` 拉取目标页 HTML 并替换 `<body>`，**浏览器不会用新页面的 `Content-Security-Policy` 响应头去替换已经锁定的旧策略**！
> 因此，如果首页的 CSP 头里不包含文章页里外链图床的域名，从首页点进文章时图片就会被浏览器拦截，刷新（F5 硬加载）后又诡异地恢复正常！

Quasar 用 `collectSiteMarkdownAutoOrigins()` 从根源上终结了这一顽疾：
- 每次处理 HTML 请求（包括首页 `/`）时，并行扫描全部 5 个 Content Collections（`friends`、`music`、`moments`、`posts`、`notes`），结果在内存中缓存 **5 分钟（`SITE_MD_ORIGINS_TTL_MS = 300_000`）**，上限 80 个域名，几乎零 CPU 开销：
  - `friends`：提取 `data.avatar` → `img`
  - `music`：提取 `data.coverUrl` → `img`、`data.audioUrl` → `media`、`data.lyricUrl` → `connect`
  - `moments`：提取 `data.thumbnail`、`data.images[]` 及正文中的 Markdown/HTML 图片音视频 → `img` / `media`
  - `posts` / `notes`：提取 `data.cover` / `data.image` 及正文 `![...](https://...)` / `<img|video|audio|source src="...">` → `img` / `media`
- 同时叠加 `extractRenderedMediaOrigins(rawHtml)` 扫描当前页渲染出的 `src`、`data-src`、`data-cover`、`data-audio`、`data-lyric`、`poster`、`url(...)` 等属性（上限 48 个域名）。
- **核心安全红线**：第二层自动扫描**永远只放行 `img`、`media`、`connect` 三类非执行资源，绝不自动放宽 `script-src` 或 `frame-src`**！即使某篇文章误引了不受信任的外链图床，也绝不可能演变为脚本执行漏洞。

### 第三层：持久化自定义白名单与自动源黑名单

当你需要接入外部 JS（评论系统、网站统计）或外部 `iframe`（B站、YouTube 视频）时，进入第三层自定义配置：
- **自定义白名单（`whitelist`）**：最多支持 40 条规则，每条包含 `origin`（归一化为 `https://host` 或 `https://*.domain`）、`directives`（7 大指令任意组合）与可选 `note` 备注（≤60 字符）。
- **自动源屏蔽黑名单（`blockedAutoOrigins`）**：最多支持 80 条。如果第一层或第二层自动收录了某个你不想放行的域名（例如你禁用了天气挂件，想彻底封死 `https://ipwho.is`），可在 `/admin/security` 的 CSP 抽屉中一键将其加入屏蔽列表，引擎在 `allowAuto()` 阶段会直接跳过该域名。
- **双模切换（`strict` vs `relaxed`）**：
  - `strict`（默认强烈推荐）：`default-src 'self'`，配合每请求 Nonce 彻底禁用 `script-src 'unsafe-inline'`，严格按三层白名单放行。
  - `relaxed`（兼容调试模式）：为 7 大指令追加 `https:` 通配协议放行，适合你在调试复杂第三方插件时临时定位问题（排障完成后务必切回 `strict` 并改为精准白名单）。

---

## 3. 七大 CSP 指令速查与主流第三方插件放行配方

### 3.1 7 大可配置指令详解

`ALL_CSP_DIRECTIVES` 定义了全部 7 个面向用户开放的细粒度指令简写（除此之外，`object-src 'none'`、`base-uri 'self'`、`form-action 'self'`、`frame-ancestors 'self'`、`worker-src 'self' blob:`、`manifest-src 'self'` 由引擎硬编码锁死以保证安全底线）：

| 指令简写 | 标准 CSP 指令 | 默认基础值（Strict 模式） | 典型触发与放行场景 |
| :--- | :--- | :--- | :--- |
| `script` | `script-src` | `'self' 'nonce-<随机值>'` | 第三方统计 JS（Umami、Plausible、Cloudflare Web Analytics）、评论组件脚本（Twikoo、Waline）、外部 CDN JS |
| `style` | `style-src` | `'self' 'unsafe-inline'` | 第三方评论样式表、外链 CSS 框架、自定义外部字体样式表 |
| `img` | `img-src` | `'self' data: blob:` | 未经 Markdown 正文直接引用的外链图片（如 JS 动态插入的头像、统计像素点、GitHub Shields 徽章） |
| `media` | `media-src` | `'self' blob:` | 通过 JS 动态加载的外部音频/视频流、HLS `.m3u8` 分片源 |
| `connect` | `connect-src` | `'self'` | `fetch()` / `XMLHttpRequest` / `WebSocket` / `sendBeacon` 目标接口（评论后端 API、统计上报端点、实时数据接口） |
| `font` | `font-src` | `'self' data:` | 第三方 CDN 托管的 `.woff2` / `.ttf` 字体文件（如自建字体 CDN、阿里/霞鹜文楷外部 CDN） |
| `frame` | `frame-src` | `'self'` | 页面内嵌的 `<iframe>`（Giscus 评论框、Bilibili / YouTube 视频播放器、CodePen / Figma 嵌入卡片） |

### 3.2 主流第三方服务一键复制放行配方表

以下是博客最常集成的第三方服务最小权限放行配方（遵循**最小权限原则**，绝不给只需要 `img` 的域名开放 `script`），可直接复制命令在终端运行：

| 第三方服务 | 所需放行域名与精确指令 | 一键 `pnpm csp` 复制命令 |
| :--- | :--- | :--- |
| **Giscus 评论** | `https://giscus.app` (`script,style,frame,connect`) | `pnpm csp -- --add=https://giscus.app --scope=script,style,frame,connect --note="Giscus 评论"` |
| **Twikoo 评论** | 前端 CDN `https://cdn.staticfile.net` (`script,style`) + 自建后端 `https://twikoo.example.com` (`connect,img`) | `pnpm csp -- --add=https://cdn.staticfile.net --scope=script,style --note="Twikoo 前端"`<br>`pnpm csp -- --add=https://twikoo.example.com --scope=connect,img --note="Twikoo 后端"` |
| **Umami 自建统计** | `https://umami.example.com` (`script,connect`) | `pnpm csp -- --add=https://umami.example.com --scope=script,connect --note="Umami 统计"` |
| **Plausible 统计** | `https://plausible.io` (`script,connect`) | `pnpm csp -- --add=https://plausible.io --scope=script,connect --note="Plausible 统计"` |
| **Cloudflare Web Analytics** | `https://static.cloudflareinsights.com` (`script`) + `https://cloudflareinsights.com` (`connect`) | `pnpm csp -- --add=https://static.cloudflareinsights.com --scope=script --note="CF Analytics JS"`<br>`pnpm csp -- --add=https://cloudflareinsights.com --scope=connect --note="CF Analytics 上报"` |
| **Bilibili 嵌入式播放器** | `https://player.bilibili.com` (`frame`) + `https://*.hdslb.com` (`img`) | `pnpm csp -- --add=https://player.bilibili.com --scope=frame --note="B站播放器"`<br>`pnpm csp -- --add=https://*.hdslb.com --scope=img --note="B站封面图"` |
| **YouTube 嵌入式播放器** | `https://www.youtube.com` / `https://www.youtube-nocookie.com` (`frame`) + `https://i.ytimg.com` (`img`) | `pnpm csp -- --add=https://www.youtube-nocookie.com --scope=frame --note="YouTube 隐私嵌入"`<br>`pnpm csp -- --add=https://i.ytimg.com --scope=img --note="YouTube 缩略图"` |
| **外部图床 / 动态徽章** | 如 `https://img.shields.io`、`https://images.unsplash.com`、`https://s2.loli.net` (`img`) | `pnpm csp -- --add=https://img.shields.io --scope=img --note="Shields 徽章"` |

> **通配子域名语法说明**：`normalizeCspOrigin` 明确支持安全的 HTTPS 泛子域语法 `https://*.example.com`（仅限 `https://`，拒绝 `http://*.example.com` 或 `*` 全局通配符），非常适合拥有 `s1`/`s2`/`i0`/`i1` 多节点子域名的图床和视频 CDN。

---

## 4. `pnpm csp` 命令行工具与 `/admin/security` 实时管理实战

Quasar 为不同使用习惯的站长提供了**本地 CLI + 线上可视化后台**两套完全互通的白名单管理方式。

### 4.1 本地命令行与交互式向导（`scripts/csp-policy.mjs`）

`pnpm csp` 不仅会修改 `src/lib/csp-defaults.json`，还会自动调用 `writeCspPolicyAndHeaders()` 同步更新 `public/_headers` 中 `/*` 段落的静态兜底 `Content-Security-Policy` 响应头，并自动读取 `.env` 中的 `PUBLIC_CDN_URL` / `R2_PUBLIC_BASE_URL` 合并展示。

#### 交互式向导模式

直接运行不带参数的命令，进入菜单向导：

```bash
pnpm csp
# 等价于：node scripts/csp-policy.mjs
```

菜单提供 6 项操作：
- `[1]` 切换为严格策略 (`strict` · 默认推荐)
- `[2]` 切换为宽松策略 (`relaxed` · 放行全部 `https:`)
- `[3]` 添加 / 更新白名单域名（支持直接粘贴完整资源 URL，自动截取纯净 `https://host`）
- `[4]` 删除白名单域名
- `[5]` 清空白名单
- `[0]` 退出

#### 非交互式 CLI 参数速查（适合脚本自动化与快速操作）

> **注意**：使用 `pnpm` 或 `npm` 传递 `--` 后的参数时，建议始终保留双横线 `--`。

```bash
# 1. 查看当前 CSP 模式、.env 识别到的 CDN、白名单列表及完整生成的响应头
pnpm csp -- --status

# 2. 添加白名单（--scope 省略时默认放行全部 7 个指令；强烈建议显式收敛范围）
pnpm csp -- --add=https://umami.example.com --scope=script,connect --note="Umami 统计"

# 3. 支持直接传入完整资源链接，脚本会自动校验安全性并提取规范 Origin
pnpm csp -- --add=https://cdn.example.com/assets/logo.webp --scope=img --note="外部图床"

# 4. 移除指定白名单域名
pnpm csp -- --remove=https://umami.example.com

# 5. 切换严格 / 宽松模式并同步 public/_headers
pnpm csp -- --mode=relaxed
pnpm csp -- --mode=strict

# 6. 清空全部自定义白名单
pnpm csp -- --clear

# 7. 手动修改 csp-defaults.json 后，一键重新同步生成 public/_headers
pnpm csp -- --sync
```

提交 `src/lib/csp-defaults.json` 与 `public/_headers` 到 Git 仓库并重新部署后，这套默认基线就会随代码版本永久生效。

### 4.2 线上热更新：`/admin/security` 实时白名单管理

如果博客已经部署在 Cloudflare Workers 上，突然发现某个新加的外链组件被拦截，**不需要改代码、不需要重新构建部署**，直接在线热修复：

1. 登录 `/admin`，进入左侧 **安全态势 Security（`/admin/security`）**。
2. 点击底部抽屉触发按钮 **「CSP 策略与白名单」**，滑出宽幅磨砂配置面板。
3. 面板清晰分为三大区块：
   - **策略模式与实时响应头预览**：一键切换 `Strict` / `Relaxed`，下方实时预览合成后的完整 `Content-Security-Policy` 头（在预览中动态 Nonce 会占位显示为 `'nonce-DYNAMIC_PER_REQUEST'`）。
   - **自动放行源清单**：列出第一层（`PUBLIC_CDN_URL` 置顶 + 10 个内置域 + Relay）与第二层（全站 Markdown 扫描出的外链域），支持一键将不需要的自动源加入屏蔽黑名单（`blockedAutoOrigins`）。
   - **自定义白名单与违规上报日志**：表单新增/勾选 7 大指令/删除白名单，并可直接查看 `/api/csp-report` 最近捕获的最多 40 条浏览器拦截记录（包含触发页面、被拦截指令、被拦截 URI 与源码行号），点击一键清空日志（`clear-csp-reports`）。
4. 点击保存后，前端向 `POST /api/admin/system` 发送 `action: "update-csp"`：
   - **Cloudflare Workers 环境**：写入 KV 键 `admin:security:csp:v1`，并立刻刷新当前 Worker 实例的内存缓存 `cachedPolicy`。
   - **本地 Node 环境**：除了写入本地 KV，服务端还会自动同步落盘更新 `src/lib/csp-defaults.json` 与 `public/_headers`（返回 `syncedFiles: true`），并记录一条 `csp.update` 审计事件。

### 4.3 深度解析：Cloudflare KV 最终一致性保护机制

熟悉 Cloudflare KV 的开发者都知道，KV 是全球分布式**最终一致性（Eventual Consistency）**存储：当你在 `/admin/security` 保存新白名单写入 KV 后，虽然当前处理请求的边缘节点立刻更新了内存缓存，但如果你紧接着在 1~60 秒内立刻刷新后台页面，请求被路由到邻近的另一个边缘 POP 节点时，可能还会读到旧的 KV 缓存副本。

Quasar 在前后端协同做了三层一致性保护：
1. **单实例立即写穿缓存**：`saveActiveCspPolicy()` 在 `kv.put` 完成后，立刻用刚规范化的 `normalized` 对象原地覆盖当前实例的 `cachedPolicy`（TTL 15 秒），保证当前节点零延迟生效。
2. **后台写后直读响应状态**：`POST /api/admin/system` (`action: 'update-csp'`) 会把完整的最新策略对象（含 `updatedAt` 时间戳、最新 `header`、`whitelist`、`blockedAutoOrigins`）直接随 HTTP 200 返回，前端直接使用响应载荷刷新视图，不依赖紧随其后的二次 `GET` 回读。
3. **15 秒轻量缓存窗口**：`loadActiveCspPolicy` 对前台流量采用 15 秒内存缓存（`cachedPolicy`），既避免了高并发 PV 下每次请求都打穿 KV 读配额，又确保线上的白名单热更新在全局各边缘节点最晚 15~60 秒内全部同步生效。

---

## 5. Chrome DevTools CSP 违规排障实战手册

当你发现某个外链图片裂图、评论框一片空白、或者第三方统计没有数据时，不要盲目切到 `relaxed` 模式！按下面 5 步标准排障流程，通常 2 分钟就能精准定位并最小权限修复。

### 第 1 步：打开 DevTools Console 抓取红色拦截原话

在 Chrome / Edge 中按 `F12`（macOS 为 `Cmd + Option + I`）切换到 **Console（控制台）**，筛选 `Errors`，寻找以 `Refused to ... because it violates the following Content Security Policy directive:` 开头的报错。

重点提取报错中的**两个黄金字段**：

```text
Refused to load the script 'https://umami.example.com/script.js'
because it violates the following Content Security Policy directive:
"script-src 'self' 'nonce-AbCdEf123456...' https://cdnjs.cloudflare.com".
```

- **被拦截的目标源**：`https://umami.example.com`
- **触发拦截的指令**：`script-src`（对应 Quasar 简写 `script`）

### 第 2 步：核对 Network 面板的 `blocked:csp` 与真实响应头

1. 切换到 **Network（网络）** 面板，勾选 **Disable cache** 后刷新页面。
2. 找到状态列显示 **`(blocked:csp)`** 的红色请求，记录所有被拦截的请求域名（有时一个插件会同时请求 JS 和 API，分别触发 `script-src` 与 `connect-src`）。
3. 点击第一条 HTML 文档请求（Type 为 `document`），在右侧 **Headers → Response Headers** 中查看实际生效的 `content-security-policy`：
   - 确认 `script-src` 中包含 `'nonce-...'` 且不含 `'unsafe-inline'`（证明 Strict 模式正常接管）。
   - 如果是通过 ViewTransitions 从首页点进来的，请直接查看**首次落地页**的响应头。

### 第 3 步：区分「外部域名被拦」还是「内联脚本/事件处理器被拦」

这是排障中最关键的分水岭：

- **情况 A：外部域名被拦**（报错中出现具体 `https://...` 域名）
  - **解法**：直接按第 3.2 节，使用 `pnpm csp -- --add=<域名> --scope=<对应指令>` 或在 `/admin/security` CSP 抽屉中添加该域名与指令，切勿放开整站 `https:`。
- **情况 B：内联脚本或内联事件处理器被拦**（报错包含 `Refused to execute inline script` 或 `Refused to execute inline event handler`）
  - **常见原因 1**：你在自定义组件或 Markdown HTML 中写了 `<button onclick="doSomething()">` 或 `href="javascript:..."`。Strict Nonce CSP **永远禁止**内联事件属性（Nonce 只能加在 `<script>` 标签上，无法加在 `onclick` 上）。
    - **解法**：改用 `<script>` 块配合 `document.getElementById(...).addEventListener('click', ...)`，中间件会自动为该 `<script>` 注入合法 `nonce`。
  - **常见原因 2**：你在 `BaseLayout` 或页面里通过 `document.createElement('script')` 动态拼接了一段纯内联文本脚本，且没有给它传 `nonce`。
    - **解法**：改为通过静态 `<script>` 模块导入，或尽量避免运行时 `eval` / `new Function` / 拼接内联脚本。
  - **常见原因 3**：纯静态预渲染页绕过了动态中间件，命中的是 `public/_headers` 的兜底策略。
    - **解法**：运行 `pnpm csp -- --sync` 确保 `public/_headers` 已同步最新白名单并重新部署。

### 第 4 步：借助 `/api/csp-report` 捕获访客端隐性拦截

有些拦截只发生在特定浏览器、特定页面或特定访客网络环境中。Quasar 已经全站默认开启了 `Reporting-Endpoints: csp-endpoint="/api/csp-report"` 与 `report-to csp-endpoint`：
- 访客浏览器一旦触发任何 CSP 拦截，会在后台静默发送一条脱敏 JSON 报告到 `POST /api/csp-report`（查询参数与 `#hash` 会被 `sanitizeUri` 自动剥离，不泄露隐私）。
- 你只需定期打开 `/admin/security` → **CSP 策略与白名单** 抽屉，查看 **违规上报日志** 即可掌握全站真实拦截情况。
- 注意：访客本地安装的浏览器插件（如广告拦截器、翻译插件、暗黑模式扩展）有时也会向页面注入未经授权的脚本并产生噪音上报（`sourceFile` 通常以 `chrome-extension://` 或 `moz-extension://` 开头），这类上报属于正常安全拦截，无需将其加入白名单。

### 第 5 步：验证修复结果（含第三方安全评分自检）

白名单生效后，刷新页面确认 Console 零 CSP 报错、Network 零 `(blocked:csp)`，并且可以顺手在以下工具验证你的站点安全基线：
- 在终端用 `curl -sI https://blog.example.com/ | grep -iE 'content-security-policy|strict-transport|x-frame|permissions'` 检查响应头是否完整、且连续两次请求返回的 `'nonce-...'` 值**完全不同**（证明每请求加密随机 Nonce 正常生效）。
- 在 Mozilla HTTP Observatory 或 SecurityHeaders.com 扫描站点，验证默认 Strict Nonce CSP 下的高分安全评级。
