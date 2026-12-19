---
title: "05 · 云端相册、边缘缓存与零闪烁灯箱全书"
subtitle: "免 OAuth 接入 Google Photos、Cloudflare 多级边缘缓存、千张级瀑布流分批调度、签名视频流、三段式零闪烁灯箱与 EXIF 解析全解"
description: "Quasar v2.0.0 官方 Wiki 05：完整拆解云端相册（/albums）、/api/albums 边缘代理与限流安全机制、CompactPhotoTuple KV 压缩、Google Photos 共享相册配置、Cron 定时预热、SSG 降级行为与全局零闪烁 Lightbox 引擎。"
pubDate: 2026-12-15
category: "核心板块"
tags: ["Albums", "Lightbox", "Google Photos", "Cloudflare", "KV", "EXIF"]
cover: "/images/wiki/05-albums.webp"
readTime: "20 min read"
draft: false
---

摄影作品与日常实拍动辄单张 5 ~ 15 MB，视频片段更常常超过百兆。如果把这些高像素影像直接塞进博客 Git 仓库，几周内就会撑爆构建体积与 CI 带宽；而如果接入传统的 Google Photos API，又不得不面对 Google Cloud OAuth 审核、Token 7 天过期与繁琐的凭证维护。

Quasar v2.0.0 的 **云端相册（Albums）** 与 **全局零闪烁灯箱（Lightbox）** 给出了另一条优雅路径：**免 OAuth 解析 Google Photos 公开共享相册 + Cloudflare 边缘多级缓存（Edge Cache + KV 精简压缩 + SWR 后台刷新）+ 客户端渐进分批瀑布流 + 三段式离屏预解码灯箱**。你只需要在手机 Google Photos 里把新拍的照片拖进共享相册，博客便会自动同步更新，且全站访客无论访问多少张照片都能享受毫秒级响应与电影级无闪烁预览。

---

## 1. 模块能力与技术栈全景

| 层次 | 核心技术 / 组件 | 承担职责 |
| :--- | :--- | :--- |
| 页面与按需开关 | **Astro 7 SSR (`src/pages/albums.astro`) + `getQuasarFeatures()`** | `prerender = false` 服务端直出；自动注入 `<link rel="preload" as="fetch" href="/api/albums?loadedCount=0">` 与 `lh3.googleusercontent.com` 预连接；纯 SSG 模式下自动降级为引导卡片并隐藏导航入口 |
| 边缘代理与安全网关 | **Astro API Route (`src/pages/api/albums.ts`)** | 统一承担 3 项代理职责：相册 JSON 分页索引、缩略图 HTTP/2 & HTTP/3 边缘缓存代理、Google Photos 签名视频流 Range 透传；内置单 IP `1200 req / 60s` 限流与跨站防盗链 |
| 免 OAuth 解析与 KV 压缩 | **`src/lib/kv-refresh.ts` + `src/islands/albums/google-photos.ts`** | 无需 API Key 直接解析 `https://photos.app.goo.gl/{id}` 的 `AF_initDataCallback` 与 `WIZ_global_data`；通过 `CompactPhotoTuple` 精简元组将 KV 存储体积压缩 **85%+**，并支持增量合并续页 |
| 瀑布流客户端引擎 | **Vanilla JS (`src/islands/albums/engine.js`)** | 首屏 100 张 / 续载 +50 张本地缓冲池分批渲染、最短列优先（Shortest-Column-First）5/4/3 列自适应网格、`IntersectionObserver` 600px 提前预载、空闲预热灯箱脚本 |
| 全局零闪烁灯箱 | **`src/islands/lightbox/` + GSAP 3 + `exifreader`** | 站内所有板块（相册、文章、时刻）共享同一套懒加载灯箱：点击原位飞入缩略图 → 离屏 `img.decode()` 高清叠层交叉淡入 → 顶部胶囊「画圈打钩」微动效 → 前端实时解析 EXIF 机身与曝光参数 |
| 定时预热引擎 | **Cloudflare Workers Cron (`src/worker.ts`)** | 配合 `wrangler.toml` 每 15 分钟唤醒一次 `scheduled()` 触发 `refreshAlbumsKv()`，确保全球边缘节点始终命中热缓存 |

---

## 2. 源码目录与核心组件全表

### 2.1 相册页面与服务端代理

| 文件路径 | 核心职责与关键导出 |
| :--- | :--- |
| `src/pages/albums.astro` | 校验 `getQuasarFeatures().enableAlbums`；开启时在 `<head>` 预拉 `/api/albums?loadedCount=0` 并渲染 `Header` + `Masonry` + 加载 `engine.js`；关闭（如纯 SSG 模式）时优雅展示静态模式提示卡片 |
| `src/pages/api/albums.ts` | 相册核心边缘接口，提供三种查询形态：`?loadedCount=0[&cursor=...]`（相册数据分页）、`?mediaUrl=...`（缩略图边缘缓存代理）、`?videoId=...&albumId=...`（签名视频流 Range 透传与 `=dv` 兜底） |
| `src/lib/kv-refresh.ts` | 供 API 路由、Admin 手动刷新与 Workers Cron 共用的底层核心：`fetchInitialAlbumPage()`、`fetchAlbumCursorPage()`、`extractCompactPhotos()`、`hydrateCompactPhotos()`、`mergeFreshInitialAlbumPage()`、`refreshAlbumsKv()`、`refreshAlbumsIncrementalStep()` |

### 2.2 相册孤岛（`src/islands/albums/`）

| 文件路径 | 定位与职责 |
| :--- | :--- |
| `Header.astro` | 读取 `ALBUMS_CONFIG.title` 与 `ALBUMS_CONFIG.subtitle`，渲染相册页顶部标题区 |
| `Masonry.astro` | 渲染 `#masonry-grid` 瀑布流容器与底部的无限滚动触发哨兵 `#scroll-sentinel`（内含 `#loading-spinner`） |
| `engine.js` | 398 行纯 Vanilla JS 渲染引擎：维护 `bufferedPhotos`、`displayPool`、`cardCache` 与 `seenIds`，驱动最短列优先瀑布流、顶栏状态胶囊 `#album-cache-status` 同步、图片淡入与切页自动 `AbortController` 回收 |
| `google-photos.ts` | 独立的纯 TypeScript 无 OAuth 共享相册全量抓取器（导出 `PhotoData` 接口与 `fetchAllPhotos()`），供脚本或构建期批量拉取场景使用，严格使用 `JSON.parse` 禁用 `eval` |
| `style.css` | 瀑布流响应式列间距、引力占位渐变背景、`.is-loaded` 淡入过渡、视频播放角标 `.video-badge` 与深浅主题适配 |

### 2.3 全局灯箱孤岛（`src/islands/lightbox/`）

| 文件路径 | 定位与职责 |
| :--- | :--- |
| `Lightbox.astro` | 挂载在 `BaseLayout` 中的全局模态框外壳（`#lightbox`）与**零成本事件委托桩**（`__quasarLightboxStubBound`）。首屏**不加载**灯箱 JS 和 CSS，直到用户首次点击图片或触发 `window.openLightbox()` / `quasar:open-lightbox` 时，才并行加载 `/styles/lightbox.css` 与 `engine.js` |
| `engine.js` | 704 行核心预览引擎：实现原位 FLIP 飞入/收回动画、双层 `<img>`（`#lb-base-img` + `#lb-temp-img`）零闪烁高清替换、`#lb-hd-status` 胶囊状态机、`injectVideo()` 视频播放、`parseAndShowExif()` 动态 EXIF 解析、键盘（`Esc` / `←` / `→`）与移动端滑动/下拉关闭手势 |
| `style.css` | 灯箱黑曜石毛玻璃背景、底栏 EXIF 信息条、`.hd-status-pill` SVG 描边动画（`.hd-ring-spin` / `.hd-ring-done` / `.hd-check`）与错误提示态样式 |

---

## 3. 从零接入 Google Photos 共享相册（保姆级步骤）

整个接入过程完全免费，不需要开通 Google Cloud 计费，也不需要申请 OAuth 客户端密钥。

### 步骤 1：在 Google Photos 创建公开共享相册

1. 打开手机端或网页版 **Google Photos（Google 相册）**，点击左侧 **相册 → 创建相册**，输入相册名称并添加你想展示的照片或短视频。
2. 进入该相册，点击右上角的 **共享（Share）** 图标，选择 **创建链接（Create link）**。
3. 系统会生成一条形如 `https://photos.app.goo.gl/AbCdEfGhIjKlMnOp8` 的公开短链接。
4. **验证可访问性**：打开浏览器的**无痕/隐私窗口**（未登录任何 Google 账号），粘贴该短链接并回车。只要能正常看到相册里的照片，说明权限设置正确。

> **隐私提示**：请仅将希望公开展示的摄影作品放入此共享相册，切勿把包含个人敏感证件或家庭隐私的照片放进公开分享相册；同时建议在 Google Photos 相册选项中关闭「允许他人添加照片」与「显示位置信息」（若不想暴露拍摄经纬度）。

### 步骤 2：提取 `googleSharedId` 并写入 `src/config.ts`

从刚才复制的短链接 `https://photos.app.goo.gl/AbCdEfGhIjKlMnOp8` 中，截取最后一段路径 `AbCdEfGhIjKlMnOp8`（不含斜杠与域名），填入 `src/config.ts` 的 `ALBUMS_CONFIG`：

```ts
// src/config.ts
export const ALBUMS_CONFIG = {
  nav: 'Albums',
  title: 'Quasar Albums',
  subtitle: '光影流转之处，留存每一个值得回望的瞬间。',
  // 填入 Google Photos 公开分享链接末尾 ID（留空则展示空状态引导）
  googleSharedId: 'AbCdEfGhIjKlMnOp8',
};
```

保存后重启本地开发服务器（或推送部署），访问 `/albums` 即可看到相册照片如瀑布般展开。

### 步骤 3：日常更新照片的极简工作流

配置完成后，以后想往博客相册加新照片时：
- 只需在手机 Google Photos 里把新照片勾选加入这个共享相册，**完全不用改一行代码，也不用重新构建博客**；
- 如果你迫不及待想让新照片立刻出现（不等 12 小时自动 SWR 刷新），可以直接在 `/admin` 后台点击相册缓存增量刷新按钮，秒级同步最新照片。

---

## 4. 四层加速缓存与安全限流架构深度解析

为了让数百甚至数千张照片在任何网络环境下都能秒开，同时保护你的 Cloudflare Worker 免费额度不被恶意脚本刷爆，Quasar 在边缘与客户端构建了严密的四层缓存与安全防线。

### 4.1 边缘与运行时四级缓存流转

当浏览器请求 `GET /api/albums?loadedCount=0` 时，服务端按以下优先级逐层命中：

1. **L1 · Cloudflare 单节点 Edge Cache（`caches.default`，延迟 `< 1ms`）**：
   - `getEdgeCache()` 直接检索当前边缘 PoP 节点的 `caches.default`；命中即立刻返回 JSON，零 KV 读取消耗、零上游请求。
   - 缩略图代理（`?mediaUrl=...`）同样写入 `caches.default`，并附加 `cache-control: public, max-age=31536000, s-maxage=31536000, immutable` 与 `cf: { cacheEverything: true, cacheTtl: 31536000 }`，利用 Cloudflare HTTP/2 与 HTTP/3 多路复用把缩略图永远锁定在边缘。
2. **L2 · Runtime KV 全球共享缓存（`ALBUMS_KV` → `EARTH_TELEMETRY_KV` → `SESSION` → 本地兜底）**：
   - 键名为 `albums:v1:init:${shareId}`（常量 `ALBUM_KV_PREFIX`）。
   - **精简元组压缩（`CompactPhotoTuple` v2）**：KV 里绝不直接存冗长的完整 URL JSON 对象，而是将每张照片压缩为 6 元素数组 `[id, mediaPath, width, height, takenMs, durationMs]`（去掉了重复的 `https://lh3.googleusercontent.com/` 前缀以及 10 个派生分辨率 URL），**单 Key 存储体积直降 85%+**！读取时由 `hydrateCompactPhotos()` 在 Worker 内存中瞬时还原全部 URL。
   - **12 小时 SWR 后台增量合并**：常量 `ALBUM_INIT_TTL_MS = 12 * 60 * 60 * 1000`。若缓存已超过 12 小时，接口依然**立即返回旧数据（`x-albums-cache: KV-STALE-REVALIDATING`）不阻塞访客**，同时通过 `ctx.waitUntil` 在后台调用 `fetchInitialAlbumPage()` 并执行 `mergeFreshInitialAlbumPage()`——把新照片置顶，同时完整保留历史翻页已索引的深层照片，防止后台刷新把上千张的全量索引覆盖回首页 300 张！
3. **L3 · 客户端渐进分批缓冲池与 DOM 节点复用**：
   - 即使 `/api/albums` 一次性返回了 300+ 张照片索引，`src/islands/albums/engine.js` 也不会一口气往 DOM 塞入 300 个 `<img>` 标签，而是先全部存入内存缓冲池 `bufferedPhotos`，再按 `INITIAL_BATCH = 100`（首屏）、`NEXT_BATCH = 50`（后续滚动）切分进 `displayPool`。
   - 同时配合 `cardCache` 复用已创建的卡片 DOM 节点，窗口缩放触发列数重排（5 列 `>=1024px` / 4 列 `>=640px` / 3 列 `<640px`）时无需重新创建图片元素或重新下载；底部的 `#scroll-sentinel` 由 `IntersectionObserver`（`rootMargin: '600px'`）监听，滚到距离底部还有 600px 时就提前展开下一批。
   - **首屏 LCP 极致倾斜**：只有前 6 张（移动端前 4 张，`eagerCutoff`）设置 `loading="eager"` 且前 4 张加 `fetchPriority="high"`，其余全部走 `loading="lazy"` 按需加载。
4. **L4 · 浏览器端单连接 IndexedDB 持久化设计**：
   - 在整个 Quasar 架构中，所有高频大对象客户端缓存（如音乐室 `QuasarMusicDB`、时刻 `QuasarMoments` 等）均严格采用**单连接复用模式（Singleton IDB Connection）**，避免重复 `indexedDB.open()` 造成事务阻塞；而相册缩略图在强缓存 `immutable`（1 年）与 `/api/albums?mediaUrl=` 边缘代理加持下，二次访问直接命中浏览器磁盘缓存与 HTTP Cache，无需在 IndexedDB 里重复存一份占空间的 Base64 副本。

### 4.2 边缘安全与速率限制机制（`src/pages/api/albums.ts`）

因为 `/api/albums` 是面向公网的代理接口，源码内置了 6 道严格的安全护栏：

| 防护项 | 具体参数与实现 | 防御目标 |
| :--- | :--- | :--- |
| **滑动窗口 IP 限流** | `ALBUMS_RL_WINDOW_MS = 60_000`，`ALBUMS_RL_MAX_REQUESTS = 1200`（按 `cf-connecting-ip` 或 `x-forwarded-for` 统计，超限返回 `429` + `Retry-After`） | 既充分满足千张级瀑布流连续浏览，又阻断自动化爬虫高频刷爆 Worker 配额 |
| **跨站防盗链拦截** | 校验请求头 `sec-fetch-site === 'cross-site'` 直接返回 `403` | 禁止第三方网站把你的 `/api/albums` 当免费图床代理使用 |
| **锁定站点 `shareId`** | 严格比对 URL 参数 `shareId` 与 `ALBUMS_CONFIG.googleSharedId`，不一致返回 `403` | 防止攻击者传入任意外部相册 ID 引发代理滥用与 KV 写放大攻击 |
| **上游主机与 MIME 白名单** | `mediaUrl` 仅允许 `https://lh3.googleusercontent.com`；响应头仅放行 `image/jpeg|png|webp|avif|gif` 与 `video/mp4|webm`，并附加 `Content-Security-Policy: default-src 'none'; sandbox` 与 `X-Content-Type-Options: nosniff` | 彻底杜绝 SSRF 探测与伪装 HTML/SVG 的 XSS 攻击 |
| **单图 15 MB 内存上限** | `MAX_MEDIA_BUFFER_BYTES = 15 * 1024 * 1024`，超限返回 `413` | 防止恶意超大响应体触发 Cloudflare Worker 内存 OOM |
| **参数长度与正则校验** | `SAFE_ID_RE = /^[A-Za-z0-9_-]{6,180}$/`，`MAX_CURSOR_LEN = 4096`，`loadedCount` 钳制在 `0 ~ 5000` | 防止超长游标或畸形参数注入 |

---

## 5. Google Photos 视频流解析与 `=dv` 优雅回退

如果你的共享相册里既拍了照片又拍了 Live Photo / 实况短视频，Quasar 会自动识别 `videoMetadata`（`item[9]['76647426']` 中的时长 `durationMs`），并在瀑布流卡片右上角渲染一枚播放角标 `.video-badge`。

点击视频卡片后，播放链路如下：

1. **按需解析签名流媒体地址（`resolveSignedVideoUrl`）**：
   - `/api/albums?videoId={id}&albumId={albumId}&key={shareKey}&fallback={dvFallback}` 会请求单条视频的分享页 HTML，调用 `extractSignedVideoStreamUrl()` 正则提取 `googlevideo.com` / `googleusercontent.com` 的 `/videoplayback?...` 签名流地址。
   - **画质与起播速度智能打分**：
     - `itag=22`（720p Fast-Start H.264 MP4）得分 **100**（起播最快、拖动最稳，默认首选）；
     - `itag=37`（1080p H.264 MP4）得分 **90**；
     - `itag=18`（360p Fast-Start H.264 MP4）得分 **80**；
     - 其他 `video/mp4` 得分 **60**。
   - 提取结果会在 `caches.default` 中缓存 **1200 秒（20 分钟）**，避免重复抓取上游页面。
2. **Range 分段流式透传（解决 IP 绑定与快进卡顿）**：
   - 因为 Google 的 `videoplayback` 签名链接往往绑定解析时的出口 IP，直接把链接重定向给访客浏览器可能会返回 403。因此 `/api/albums` 由 Worker 代理转发客户端的 `Range` 请求头，直接将上游 `206 Partial Content` 视频流与 `content-range` / `accept-ranges` 透传给 `<video>` 标签，支持任意进度条秒拖。
3. **双层 `=dv` 兜底机制**：
   - 如果服务端未能提取到签名流（或上游超时），接口会立刻返回 `302` 重定向至 `safeFallback`（即 `https://lh3.googleusercontent.com/...=dv` 原生下载视频流）；
   - 同时前端灯箱的 `injectVideo()` 也绑定了 `video.onerror` 监听：一旦主视频流播放报错，自动切换为 `item.fallbackVideoSrc`（`=dv`）并重新 `load()` + `play()`，最大程度保证视频可播。

---

## 6. 零闪烁全局灯箱三段式流水线（Lightbox）

全站所有图片点击（`/albums` 瀑布流、`/posts` 文章插图、`/moments` 九宫格动态）共用 `src/islands/lightbox/` 这一套零闪烁灯箱。点击图片后，它拒绝「先黑屏转圈 2 秒再突然闪出大图」的廉价体验，而是执行精密的三段式电影级加载：

### 阶段 1：原位缩略图秒开 + FLIP 几何飞入

- 早在页面空闲时，`Lightbox.astro` 的极简事件委托桩就捕获了用户点击的元素（`window.__quasarLastLbTarget`）。
- 点开瞬间，灯箱优先取用浏览器内存里**已经渲染好的当前缩略图**（`previewSrc`）赋给底层 `#lb-base-img`，跳过网络等待直接零延迟展示。
- 接着通过 `resolveOriginElement()` 与 `calculateFitDimension()` 计算出「点击卡片在屏幕上的中心坐标与高度」到「灯箱居中适配尺寸」的精确几何差值（`deltaX`、`deltaY`、`scale`），用 GSAP `power3.out`（0.38s）把图片从原位置平滑飞入屏幕正中；关闭时（`closeLightbox`）同样反向计算坐标，精准缩回原卡片位置。

### 阶段 2：离屏 `img.decode()` 预解码 + 双层零闪烁交叉淡入

当原图地址 `highResUrl` 不同于缩略图 `previewUrl` 时，引擎自动调用 `upgradeToHighResSeamless(lbBaseImg, lbTempImg, highResUrl, currentToken)`：

1. **后台离屏解码**：创建内存 `pre = new Image()` 并执行 `await pre.decode()`，等待浏览器将高清原图完整下载并解码成 GPU 纹理；期间如果正在执行飞入或左右切图动画（`isSwitching === true`），会礼貌等待动画彻底结束再替换，避免掉帧。
2. **像素级尺寸锁死**：将高清图赋给顶层 `#lb-temp-img`（`zIndex: 2`），并将其 `style.width` 与 `style.height` **严格锁定为与底图 `#lb-base-img` 完全一致的像素值**，彻底消除高清图与缩略图因四舍五入宽高比相差 1px 导致的画面跳动。
3. **顶层淡入 + 双帧静默换底**：用 GSAP 将顶层高清图在 `0.18s` 内从 `opacity: 0` 交叉淡入至 `1`；完全覆盖底图后，静默把 `#lb-base-img.src` 替换为高清 URL 并 `decode()`，再等待**连续两帧 `requestAnimationFrame`** 确认浏览器已真实合成到底层后，才撤除并清空 `#lb-temp-img`。全过程肉眼完全看不到任何黑帧、白屏或闪烁。

### 阶段 3：底栏「画圈 → 打钩」微动效胶囊（`#lb-hd-status`）

高清升级期间，灯箱右下角同步通过 `setHdStatus()` 驱动精致的 SVG 胶囊徽章：
- **加载中（`.is-loading`）**：显示旋转加载环（`.hd-ring-spin`）与文案「高清加载中」；
- **就绪瞬间（`.is-done`）**：强制触发重排（`void pill.offsetWidth`）重置 SVG 路径动画，流畅播放「闭合描边圆环（`.hd-ring-done`）→ 画出对钩（`.hd-check`）」，文案切换为「高清已就绪」。

### 便捷交互与手势支持

- **键盘导航**：`Escape` 关闭灯箱，`ArrowLeft` / `ArrowRight` 切换上一张 / 下一张（切换时同样采用双图水平滑动时间线 + `loadToken` 防竞态中断）；
- **触屏手势**：单指水平滑动超过 `40px`（且水平位移大于垂直位移 `1.4` 倍）切换上下张；单指向下拉动超过 `100px`（且垂直位移大于水平位移 `1.5` 倍）直接顺手关闭灯箱。

---

## 7. 前端 EXIF 元数据解析（`exifreader`）

高清图就绪后，灯箱会自动调用 `parseAndShowExif(highResUrl, item, lbBaseImg, currentToken)`，按需动态 `import('exifreader')`（首屏零体积负担）直接解析图片二进制头部：

1. **提取字段**：
   - 机身与厂商：`Make` + `Model`（自动去重，如 `Model` 已含 `Make` 则不重复拼接），渲染到 `#exif-camera`（`📷 ...`）；
   - 拍摄参数：`FocalLength`（焦距 `mm`）、`FNumber`（光圈 `f/...`）、`ExposureTime`（快门 `...s`）、`ISOSpeedRatings` / `ISO`（感光度），拼装后渲染到 `#exif-param`（`⚙️ ...`）；
   - 相册页底栏专属格式化（`formatAlbumFooterTitle`）：在 `/albums` 页面自动将底栏标题富化为 `宽 4032 px × 高 3024 px  ·  Software/厂商`（优先读取 Google Photos 元数据里的原始宽高，缺失时回退至 EXIF `PixelXDimension` / `PixelYDimension` 或 `naturalWidth`）。
2. **`/cdn-cgi/image/` 与缓存回退机制**：如果某张图片经过了 Cloudflare Image Resizing（`/cdn-cgi/image/...`）被剥离了 EXIF，解析器检测到 `hasUsefulExif(tags)` 为假时，会自动剥离 `/cdn-cgi/image/.../` 前缀或使用 `item.exifSrc` 回退读取 R2 原图中的 EXIF 信息。

---

## 8. Cron 定时预热与全量增量索引

配合 Cloudflare Workers 的 Cron Triggers，你的相册和 3D 地球遥测数据可以实现「零冷启动」。

### 8.1 开启 15 分钟定时预热

在 `wrangler.toml` 中保留（或添加）定时触发器：

```toml
[triggers]
crons = ["*/15 * * * *"]
```

每 15 分钟，Cloudflare 会自动调用 `src/worker.ts` 导出的 `scheduled()` 处理器：

```ts
// src/worker.ts 核心逻辑摘要
async scheduled(_controller: any, env: Record<string, any>, ctx: any) {
  bindActiveCloudflareContext(env, ctx);
  const task = Promise.allSettled([
    refreshEarthTelemetryKv(env),
    refreshAlbumsKv(env),
  ]);
  ctx.waitUntil(task);
}
```

`refreshAlbumsKv()` 会静默拉取 Google Photos 共享相册最新首页，并与 KV 中已有的全相册索引执行 `mergeFreshInitialAlbumPage()` 无损合并，既保证新照片自动上线，又绝不丢失之前翻页积累的老照片。

### 8.2 千张级大相册的全量增量同步（`refreshAlbumsIncrementalStep`）

Google Photos 共享页首屏单次约返回 200 ~ 300 张照片。如果你的相册有上千张作品，后台系统接口支持调用 `refreshAlbumsIncrementalStep()`，利用 `batchexecute`（RPC ID `snAcKc`）按 Base64Url 编码的游标逐页拉取并按 ID 去重追加进同一个 `CompactAlbumKvPayload`（单次安全上限 30 页），把整本千张相册一次性冷沉淀进 Cloudflare KV。

---

## 9. 纯静态 SSG 模式行为与部署矩阵

Quasar 支持 5 种运行模式，相册模块由 `src/lib/runtime/features.ts` 统一判定是否启用：

| 运行模式（`QUASAR_RUNTIME_MODE`） | `enableAlbums` 默认值 | `/albums` 页面表现 |
| :--- | :---: | :--- |
| `cloudflare`（默认生产模式） | `true` | 完整启用：Edge Cache + Cloudflare KV + Cron 定时预热 |
| `local-heavy`（自托管 VPS） | `true` | 完整启用：本地 LMDB/SQLite 持久化缓存替代 KV |
| `node-memory`（Node.js 服务器） | `true` | 完整启用：进程内内存 KV 兜底 + 磁盘 `.quasar-cache/kv-store.json` |
| `no-cache`（无状态直连） | `true` | 启用，每次请求直接抓取 Google Photos 上游，不写缓存 |
| `ssg` / `static`（纯静态托管） | **`false`** | 自动关闭 `/api/albums` 依赖：`filterNavItems()` 会自动从顶栏隐藏「相册」入口；即使手动输入 `/albums` 也会展示友好的 SSG 模式提示卡片，绝不报错 500 |

如果你想在 Cloudflare/Node.js 模式下主动关闭相册板块，只需设置环境变量 `QUASAR_ENABLE_ALBUMS=false` 即可；反之若要在其他环境下显式开启，则设置 `QUASAR_ENABLE_ALBUMS=true`。

---

## 10. 进阶 DIY 与常见问题排查（Troubleshooting）

### 10.1 常用 DIY 定制项

- **调整桌面/平板/手机瀑布流列数**：修改 `src/islands/albums/engine.js` 的 `getColumnCount()`（默认 `>=1024px` 5 列、`>=640px` 4 列、`<640px` 3 列）。
- **调整分批展开数量**：修改 `src/islands/albums/engine.js` 顶部的 `INITIAL_BATCH = 100` 与 `NEXT_BATCH = 50`（如果相册多为竖构图高清图，可调低至 `60` / `30` 进一步压缩首屏流量）。
- **自定义灯箱调用**：你在自定义页面或独立组件中，随时可以手动唤起全局灯箱：

```js
window.openLightbox(
  [
    {
      previewSrc: '/images/thumb.webp',
      src: '/images/full.webp',
      title: '星轨延时摄影',
      date: '2026-12-15',
      location: 'Hong Kong',
    },
  ],
  0
);
```

### 10.2 故障排查清单

| 现象 | 常见原因 | 解决方案 |
| :--- | :--- | :--- |
| 打开 `/albums` 顶栏提示「尚未配置相册 ID」 | `src/config.ts` 中 `ALBUMS_CONFIG.googleSharedId` 仍为空字符串 `''` | 按 **第 3 节** 填入 Google Photos 公开短链末尾的 ID 并重启/重新部署 |
| 填入 ID 后一直提示「画廊同步暂缓！」或 `/api/albums` 返回 500 | 1. 填入了完整 URL 而非末尾短 ID；2. 该相册未开启「通过链接共享」；3. 本地开发网络无法直连 `photos.app.goo.gl` | 检查 `googleSharedId` 是否只保留了短链末尾字符（无 `https://`）；用无痕浏览器确认短链可公开访问；本地开发需确保 Node.js 进程可访问 Google 服务 |
| 手机刚往 Google Photos 传了新照片，但博客相册没立刻显示 | Cloudflare Edge Cache（300s）与 KV 缓存（`ALBUM_INIT_TTL_MS = 12h`）尚在有效期内 | 前往 `/admin` 后台触发一次相册 KV 刷新，或等待 SWR 窗口过期后自动增量更新 |
| 缩略图能显示，但点开灯箱后 EXIF 参数条不显示 | Google Photos 在压缩缩略图与部分 `=w1600-no` 图时会剥离相机 EXIF 标签（Google 平台侧隐私策略）；或者该照片本身不含 EXIF | 相册页底栏依然会稳定展示原始像素宽高（`宽 W px × 高 H px`）；若希望 100% 展示完整光圈/快门/ISO，建议将精选摄影作品托管到 R2 并通过「时刻（Moments）」或文章发布，灯箱会直接读取 R2 原图完整 EXIF |
| 访问 `/albums` 返回 `429 Too Many Requests` | 触发了单 IP 每分钟 1200 次的滑动窗口保护（如被自动化脚本或压测工具高频请求） | 等待响应头 `Retry-After` 指定的秒数后自动恢复；如有超大并发内网共享出口 IP 场景，可在 `src/pages/api/albums.ts` 调高 `ALBUMS_RL_MAX_REQUESTS` |
| 部署到 GitHub Pages / 纯静态托管后导航栏找不到「相册」 | 纯静态模式（`QUASAR_RUNTIME_MODE=ssg`）下 `filterNavItems()` 自动隐藏了依赖 SSR 的相册入口 | 云端相册依赖服务端代理 `/api/albums`，请改用 Cloudflare Workers（免费额度即可完美运行）或 Node.js 部署 |
