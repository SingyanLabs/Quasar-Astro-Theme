---
title: "06 · 时刻动态与时间线流完全手册（Moments）"
subtitle: "桌面双栏与移动端双视图切换、年月时间轴筛选、黄金比例心形粒子点赞、双轨本地持久化、独立 /moments/[slug] SEO 单页与 Admin 随时发布"
description: "Quasar v2.0.0 官方 Wiki 06：系统拆解时刻动态板块（/moments 与 /moments/[slug]）的路由与孤岛架构、src/content/moments/*.md 全字段规范与多场景模板、黄金比例点赞微动效、IndexedDB+LocalStorage 持久化、CSP 自动放行及 DIY 定制指南。"
pubDate: 2026-12-14
category: "核心板块"
tags: ["Moments", "Timeline", "Microblog", "Lightbox", "SEO", "JSON-LD"]
cover: "/images/wiki/06-moments.webp"
readTime: "18 min read"
draft: false
---

长文（Posts）适合沉淀体系化的深度思考，而日常生活里更多的是转瞬即逝的片刻——一杯深夜热美式、一段刚调通的动画曲线、一张随手拍下的晚霞。**时刻（Moments）** 是 Quasar v2.0.0 内置的轻量级微动态时间线板块：它把「朋友圈 / 即刻」的随手记录感与独立博客的永久数据主权合二为一，既能在桌面端提供双栏时间轴沉浸浏览，也能在手机端一键切换完整信息流与紧凑列表，更自动为每一条动态生成自带 `SocialMediaPosting` 结构化数据的独立 SEO 单页 `/moments/[slug]`。

---

## 1. 时刻板块能做什么？技术栈全景

| 层次 | 核心技术 / 组件 | 承担职责 |
| :--- | :--- | :--- |
| 双路由混合渲染 | **Astro 7 SSR (`moments.astro`) + SSG (`moments/[slug].astro`)** | 主页 `/moments` 服务端按需渲染全量时间线；每条动态在构建期通过 `getStaticPaths()` 预渲染独立静态单页 `/moments/[slug]`，注入专属 Open Graph 与 `SocialMediaPosting` JSON-LD |
| 时间线与双视图交互 | **Vanilla JS (`src/islands/moments/engine.js`) + GSAP 3** | 年月下拉组合筛选、无刷新 `history.pushState` 详情切换、`popstate` 浏览器前进后退同步、移动端「完整信息流 / 紧凑列表」双视图持久化、全站搜索精准直达跳转 |
| 黄金比例点赞微动效 | **纯 CSS 关键帧 + SVG 渐变叠加层 + 双轨持久化** | 点击心形按钮在卡片正中绽放 240×240 黄金比例粒子脉冲，同步将「我」弹簧气泡推入点赞队列；状态同时持久化到 `localStorage` 与 IndexedDB（`QuasarMoments` v2） |
| 媒体展示与零闪烁灯箱 | **九宫格响应式网格（`count-1` ~ `count-9`）+ 全局 `Lightbox`** | 单图自适应构图、2~9 图九宫格自动排布；点击任意配图派发 `quasar:open-lightbox`，无缝对接全站零闪烁灯箱与原图 EXIF 解析 |
| 移动端随手发动态 | **Quasar Admin (`/admin/content` → `/api/admin/content`)** | 手机浏览器登录后台即可在线撰写并提交至 GitHub/本地磁盘，同时自动计入后台「全站写作打卡热力图」（`posts + moments + notes`） |
| 外链与 R2 零配置安全 | **Strict Nonce CSP 自动扫描 (`src/lib/csp-policy.ts`)** | 自动提取每条动态的 `thumbnail`、`images[]` 与正文中的 HTTPS 外链域名并放行至 `img-src`，无需手动维护白名单 |

---

## 2. 源码目录与组件深度拆解

### 2.1 双路由入口（`src/pages/`）

| 文件路径 | 渲染模式 | 核心机制 |
| :--- | :---: | :--- |
| `src/pages/moments.astro` | `prerender = false` | 读取 `getCollection('moments')`，通过 `getYear()`、`getMonth()`、`parseMomentTimestamp()` 智能解析多种日期格式并按时间倒序排列；渲染左侧时间轴 `.sidebar-timeline`（含 `#year-dropdown`、`#month-dropdown`、`#view-mode-btn`）与右侧详情区 `.main-detail-area`（默认首条 `active`），并将全量元数据序列化至 `<script id="moments-json" type="application/json">` |
| `src/pages/moments/[slug].astro` | `prerender = true` | 通过 `getStaticPaths()` 为 `src/content/moments/` 中每一个文件生成独立静态页面；自动推导精确到秒的 `+08:00` ISO 时间 `momentIsoDate`、截取 160 字摘要 `momentDesc`、构建完整的 `Schema.org SocialMediaPosting` JSON-LD，并将当前 `slug` 设为初始激活卡片（`data-active-slug={slug}`），让访客打开单条分享链接时立刻聚焦该条动态，同时仍可无缝浏览上下文时间线 |

### 2.2 孤岛组件全表（`src/islands/moments/`）

| 文件路径 | 定位与职责 |
| :--- | :--- |
| `Moments.astro` | 模块化组装容器，演示如何组合 `MomentsSidebar` 与 `MomentsDetailCard` 构成双栏视口 `.split-viewport` |
| `Sidebar.astro` | 左侧时间轴归档栏组件，包含年份/月份选择器、移动端视图切换按钮 `#view-mode-btn`，以及逐条交错入场（`animation-delay: index * 0.04s`）的 `.timeline-item` 日期徽标、缩略图与标题摘要 |
| `DetailCard.astro` | 单条动态详情卡片组件：读取 `SITE_CONFIG.avatar` / `author` / `logo` 渲染发布者头部，内置 `formatSafeMomentHtml()` 防 XSS 转义换行渲染正文，按图片数量输出 `.detail-media-grid.count-N`，渲染时间戳与定位标签 `.location-tag`，集成 `MomentsLikeButton` 与评论列表 `.comments-section` |
| `LikeButton.astro` | 独立点赞群岛：封装 `.post-like-btn` 心形触发器与 `.likes-section` 点赞者队列（包含默认收起、点赞后弹簧展开并推开好友标签的 `.avatar-tag.my-like-tag`） |
| `engine.js` | 636 行客户端交互引擎：统一采用事件委托（`window._quasarMomentsClickHandler`）处理下拉筛选、无刷新切卡、点赞双轨落盘、黄金比例心形动画、灯箱呼出、移动端信息流 `IntersectionObserver` 级联动画，以及全站搜索跳转（`quasar:moment-jump` / `sessionStorage.quasar_jump_key` / `popstate`） |
| `style.css` | 双栏视口布局、九宫格 `.count-1` ~ `.count-9` 媒体排布、自定义玻璃下拉菜单、移动端双视图断点（`<= 992px`）及浅色模式 `html.light-mode` 视觉适配 |

---

## 3. `src/content/moments/*.md` 字段规范与实战模板

每一条动态都是 `src/content/moments/` 目录下的一个 Markdown 文件。推荐使用 `YYYY-MM-DD.md`（若同一天发多条可加后缀，如 `2026-12-14-night.md`）作为文件名，这样既方便排序，也能让 `/moments/2026-12-14` 的独立单页 URL 语义清晰、对 SEO 友好。

### 3.1 Frontmatter 完整字段参考表

| 字段名 | 类型 | 是否必填 | 解析规则与页面展示位置 |
| :--- | :--- | :---: | :--- |
| `day` | `string` | **必填** | 两位数日期字符串（如 `"05"`、`"14"`），展示在时间轴左侧大号日历数字 `.day-num`，并参与 `parseMomentTimestamp()` 精确排序 |
| `month` | `string` | **必填** | 支持 `"2026-12"` 或 `"12月"` 格式；`getMonth()` 与 `getYear()` 会自动从中提取年份与月份（如 `"2026"` 与 `"12月"`）用于归档下拉筛选 |
| `year` | `string` | 可选 | 显式指定年份（如 `"2026"`）。若 `month` 已写成 `"2026-12"` 或 `time` 包含完整年份（如 `"2026-12-14 23:40"`），引擎会自动提取，无需重复填写 |
| `title` | `string` | **必填** | 动态主标题，显示在左侧时间轴列表、详情卡发布者副标题、灯箱底栏以及 `/moments/[slug]` 的 `<title>` 和 JSON-LD `headline` |
| `subtitle` | `string` | **必填** | 一句话副标题/导语，显示在时间轴摘要行；正文为空时也作为 SEO `description` 兜底 |
| `time` | `string` | **必填** | 发布时间字符串（如 `"23:40"` 或 `"2026-12-14 23:40"`），显示在详情卡底部时间行；`parseMomentTimestamp()` 会用正则提取 `HH:mm[:ss]` 精确到秒排序 |
| `location` | `string` | 可选 | 打卡地理位置（如 `"Hong Kong"`、`"Earth Orbit"`），有值时渲染带定位图标的 `.location-tag`，同时自动写入 JSON-LD `contentLocation` |
| `thumbnail` | `string` | 推荐填写 | 左侧时间轴缩略图与单页分享的 Open Graph 封面图；若留空，页面会自动回退取用 `images[0]` |
| `images` | `string[]` | 可选 | 配图数组，支持 `0` 到 `9` 张及以上（网格样式自动映射 `count-1` ~ `count-9`）；支持站内路径、R2 链接或外部 HTTPS 图床 |
| `likes` | `string[]` | 可选 | 预设点赞好友昵称数组（如 `["Quasar", "Astro"]`）；访客自己点赞后会在队列最前面滑出专属的红色「我」标签 |
| `comments` | `Array<{ user: string; text: string }>` | 可选 | 静态留言/备忘评论数组，常用于记录朋友互动或后期给自己补充的「后续进展」 |

### 3.2 三大高频场景复制即用模板

#### 模板 A：单图氛围动态（随手拍 + 定位打卡）

创建 `src/content/moments/2026-12-14-coffee.md`：

```yaml
---
day: "14"
month: "2026-12"
title: "冬夜与热美式"
subtitle: "把今年最后一个大版本打磨完的深夜"
time: "23:40"
location: "Hong Kong"
thumbnail: "/images/wiki/06-moments.webp"
images:
  - "/images/wiki/06-moments.webp"
likes:
  - "Quasar"
comments: []
---

窗外海风很凉，桌上的热美式刚刚好。趁着夜深把 Quasar 2.0 的最后几处细节全部收尾，切页动画和灯箱预解码丝滑得像原生客户端。
```

#### 模板 B：多图九宫格画廊动态（2 ~ 9 张配图 + 互动评论）

创建 `src/content/moments/2026-12-16-citywalk.md`：

```yaml
---
day: "16"
month: "2026-12"
title: "港岛西环落日散步"
subtitle: "用 35mm 定焦收下四张蓝调时刻"
time: "18:25"
location: "Kennedy Town, Hong Kong"
thumbnail: "https://cdn.example.com/moments/20261216-01.webp"
images:
  - "https://cdn.example.com/moments/20261216-01.webp"
  - "https://cdn.example.com/moments/20261216-02.webp"
  - "https://cdn.example.com/moments/20261216-03.webp"
  - "https://cdn.example.com/moments/20261216-04.webp"
likes:
  - "Quasar"
  - "Astro"
  - "Three.js"
comments:
  - user: "Alex"
    text: "第二张海面反光太通透了，点开灯箱还能看到完整 EXIF！"
  - user: "作者补充"
    text: "用的是 35mm f/1.8，ISO 100 手持直出，原图已传 R2。"
---

从坚尼地城一路走到卑路乍湾海滨长廊，刚好赶上太阳沉进海平面的最后十分钟。点击任意一张照片即可呼出全站零闪烁灯箱左右滑动浏览全套四图。
```

#### 模板 C：纯文字碎碎念 / 读书摘录（无配图 + 自我追评）

创建 `src/content/moments/2026-12-18-thought.md`：

```yaml
---
day: "18"
month: "2026-12"
title: "关于工具与克制的一点想法"
subtitle: "少即是多，慢即是快"
time: "09:15"
location: "Desk"
thumbnail: "/pwa-192.png"
images: []
likes: []
comments:
  - user: "Note to Self"
    text: "每季度清理一次不必要的依赖，保持站点永远轻盈。"
---

好的个人博客不应该是一个塞满花哨挂件的游乐场，而应该像一间光线充足、陈设克制的书房：平时安静退居内容之后，需要交互时又能给出恰到好处的物理反馈。
```

> **排版贴士**：`images` 数组支持 1 ~ 9 张的专属网格比例（`.detail-media-grid.count-1` 到 `.count-9`）。如果是 4 张图，会自动呈现优雅的 2×2 田字格；3、5、6、7、8、9 张则自动对齐为三列九宫格；如果超过 9 张，页面会自动用 `Math.min(images.length, 9)` 锁定为 `count-9` 网格类名，同时全部图片依然可在灯箱中完整翻阅。

---

## 4. 核心交互引擎解密（`src/islands/moments/engine.js`）

### 4.1 年月双维度时间轴筛选与自动解锁

- 顶部筛选栏包含 `#year-dropdown` 与 `#month-dropdown` 两枚自定义液态毛玻璃下拉组件（`.custom-dropdown`），服务端构建时自动从全站动态中去重提取所有存在记录的年份（降序）与月份（升序）。
- 点击任意选项时，`filterTimeline(true)` 同时比对每条 `.timeline-item` 的 `data-year` 与 `data-month`，同步控制左侧列表显隐和右侧移动端信息流卡片的 `.feed-visible` 类名，并立即触发可视卡片内 `img[data-src]` 的懒加载（`ensureLoad`）。
- **搜索直达自动解绑筛选**：如果用户先筛选了「2025年」，接着通过 `Ctrl+K` 全站搜索跳转至一条「2026年」的动态，`handleMomentJump()` 会自动检测到当前筛选器不是 `all`，立刻将年份与月份重置为「全部」并刷新列表，确保目标卡片 100% 平滑聚焦，绝不会出现「搜到了却看不见」的死角。

### 4.2 黄金比例心形粒子点赞与双轨持久化

点击任意动态右下角的 `.post-like-btn` 时，引擎会同步完成三件事：

1. **240×240 黄金比例中心爆发动画（`playCardCenterHeartAnimation`）**：
   - 在当前 `article.detail-card` 正中央动态注入 `.qm-heart-anim-overlay` 叠加层，包含四层独立元素：
     - 径向渐变光晕 `.qm-anim-glow`（`qmGoldenAura`，缩放轨迹 `0.382 → 1.272 → 2.058`）；
     - 脉冲扩散环 `.qm-anim-ring`（`qmGoldenRing`，缩放轨迹 `0.618 → 1.618 → 2.618`）；
     - 8 颗按 45° 均匀分布的红/粉/琥珀色粒子 `.dot.d1` ~ `.d8`（`qmGoldenDot` 向外喷射 `116px` 消散）；
     - 72×72 线性渐变红心 SVG `.qm-anim-heart`（`qmGoldenHeart` 弹性放大并轻盈上浮淡出）。
   - 850ms 动画结束后自动从 DOM 移除叠加层，零节点残留。
2. **弹簧「我」标签滑入队列**：`.avatar-tag.my-like-tag` 通过弹性贝塞尔曲线 `cubic-bezier(0.34, 1.56, 0.64, 1)` 将 `max-width` 从 `0` 弹开至 `42px`，优雅地把后面的好友昵称标签向右推开；如果原本无人点赞，还会自动展开 `.likes-section`。
3. **LocalStorage + IndexedDB 双轨本地持久化**：
   - 立即写入 `localStorage['quasar_moments_likes_store']`（同步读取，切页回来首帧零闪烁还原红心）；
   - 同时异步写入名为 `QuasarMoments`（版本 `2`）的 IndexedDB 数据库 `likes` 仓库（键为 `post_${momentId}`），并在 `pageshow` 与 `astro:page-load` 时调用 `restoreLikesUI()` 双向同步校准。

### 4.3 移动端双视图模式（完整信息流 vs 紧凑列表）

在屏幕宽度 `<= 992px` 的手机与平板设备上，右上角会自动浮现视图切换按钮 `#view-mode-btn`，支持两种截然不同的阅读姿势，偏好自动存入 `localStorage['moments_mobile_view_mode']`：

- **完整信息流模式（`view-mode-feed`，默认）**：类似微信朋友圈/即刻的沉浸纵览体验，所有符合筛选条件的动态卡片直接依次展开；由 `initCardScrollObserver()` 挂载 `IntersectionObserver`（`rootMargin: '0px 0px -20px 0px'`），卡片滑入视口时按 `0.08s` 级联交错触发入场动效与 `.media-box` 弹性缩放（低性能降级模式下自动跳过动画直接展示）。
- **紧凑列表模式（`view-mode-list`）**：保留左侧日期+缩略图紧凑目录，点击某一条再展开单条详情，适合在动态数量超过上百条时快速回溯检索。

### 4.4 无刷新 URL 同步与全局灯箱无缝联动

- **桌面端点击左侧时间轴条目**：虽然每个 `.timeline-item` 都是标准的 `<a href="/moments/{id}">` 语义化链接（保障右键新标签页打开、中键点击与搜索引擎爬虫抓取），但左键普通点击会被 `engine.js` 拦截，通过 `history.pushState(null, '', '/moments/' + encodeURIComponent(targetId))` 瞬间切换右侧激活卡片并播放 GSAP 错峰入场动画（`animateCardIn`），同时地址栏实时更新为该动态的独立链接，直接复制浏览器 URL 即可分享！按浏览器后退/前进键时，`popstate` 监听会自动切回对应动态。
- **点击任意配图呼出灯箱**：`engine.js` 收集当前卡片 `.detail-media-grid` 下的全部图片，构造包含 `src`、`previewSrc`、原始 `exifSrc`（保留 `momentsData` 里的原始 URL 供 EXIF 解析）、`title`、`date`、`location` 的画廊数组，并把被点击的 `<img>` 作为 `originEl` 派发 `quasar:open-lightbox`，触发原位飞入零闪烁预览。

---

## 5. `/moments/[slug]` 独立单页 SEO 与 JSON-LD 架构

很多静态博客的动态/说说页面只有一个单页 `/moments`，导致单条动态无法被 Google 收录，发给朋友也只能打开整页慢慢翻。Quasar 专门设计了 `src/pages/moments/[slug].astro`（`export const prerender = true`），在构建时自动为每条动态生成独立静态页：

1. **精准 `SocialMediaPosting` 结构化数据**：
   ```json
   {
     "@context": "https://schema.org",
     "@type": "SocialMediaPosting",
     "headline": "冬夜与热美式",
     "articleBody": "窗外海风很凉，桌上的热美式刚刚好...",
     "description": "窗外海风很凉，桌上的热美式刚刚好...",
     "datePublished": "2026-12-14T23:40:00+08:00",
     "url": "https://example.com/moments/2026-12-14-coffee",
     "image": "https://example.com/images/wiki/06-moments.webp",
     "contentLocation": { "@type": "Place", "name": "Hong Kong" },
     "author": { "@type": "Person", "name": "Quasar", "url": "https://example.com" },
     "publisher": { "@type": "Organization", "name": "Quasar Blog" }
   }
   ```
2. **智能 ISO 8601 时间推导**：优先组合 `year` + `month` + `day` + `time` 中的时分秒拼接 `+08:00` 标准时间戳；若字段缺失则自动回退从文件名 `slug` 前缀（如 `2026-12-14`）提取日期。
3. **社交分享卡片（Open Graph / Twitter Card）**：自动将 `thumbnail || images[0]` 注入 `BaseLayout` 的 `image` 属性，把 `type="article"` 与 160 字正文摘要传给 Meta 标签，把链接贴到微信、Telegram、X 或 Discord 时都能直接展示图文卡片。

---

## 6. R2 图床、零双重请求优化与 CSP 自动放行

### 6.1 为什么配图加载不闪烁、不重复请求？

早期版本曾尝试用 IndexedDB 缓存 Base64 图片，但这会导致在 R2 CDN 场景下同一张图同时发一次 `fetch` 转 Base64、又由 `<img>` 加载一次网络图。在 Quasar v2.0.0 中，`src/islands/moments/engine.js` 已将 `initImageCache` 置空停用，全部配图交由全站统一的 `LazyLoad` 孤岛单次直连 R2 / 边缘 CDN（享受 1 年 `immutable` 强缓存），彻底消除了重复流量与闪烁。

### 6.2 外链与 R2 配图免配置 CSP

无论你把动态配图放在本地 `public/images/`、绑定的 Cloudflare R2 存储桶（`PUBLIC_CDN_URL`），还是外部图床，`src/lib/csp-policy.ts` 的 `collectSiteMarkdownAutoOrigins()` 都会自动扫描 `src/content/moments/*.md` 中的：
- `thumbnail` 字段；
- `images` 数组中的每一项；
- 动态正文中的 Markdown 图片 `![...](https://...)` 与 `<img src="https://...">`；

并将解析出的 HTTPS 域名统一合并进全站 `img-src` 白名单（带 5 分钟内存缓存）。即使访客从首页 `/` 通过 Astro View Transitions 软跳转到 `/moments`，配图也依然顺畅放行，不会被 Strict Nonce CSP 误拦截。

---

## 7. 在 `/admin` 后台随时随地发布时刻

日常发一条生活动态不需要打开电脑 IDE 或敲 Git 命令：

1. 用手机或电脑浏览器登录你的后台 `/admin/content`；
2. 在集合切换栏选择 **`moments`**，点击新建条目；
3. 填写标题、日期与正文，配图可直接通过后台内置媒体上传器直传 Cloudflare R2 并自动填入 `thumbnail` 与 `images`；
4. 点击保存后，`/api/admin/content` 会自动根据当前部署模式写入本地磁盘或调用 GitHub API 提交 Commit 触发重新构建；
5. **自动计入写作打卡统计**：`src/pages/api/admin/system.ts` 的全站创作活跃度热力图会同步聚合 `posts + moments + notes` 三大集合的日期，你发出的每一条时刻动态都会点亮后台的打卡方块。

---

## 8. 进阶 DIY 定制与常见问题排查（Troubleshooting）

### 8.1 实用 DIY 定制技巧

1. **修改发布者头像与昵称**：时刻卡片头部的头像、作者名与默认副标题直接读取 `src/config.ts` 的 `SITE_CONFIG.avatar.src`、`SITE_CONFIG.author`（或 `SITE_CONFIG.logo`）与 `SITE_CONFIG.subtitle`，改一处全站自动生效。
2. **自定义点赞心形与粒子主色**：如果你希望点赞粒子匹配站点的星云蓝而非经典的珊瑚红，可以在 `src/pages/moments.astro` 与 `src/pages/moments/[slug].astro` 的 `<style is:global id="moments-style">` 中调整 `.post-like-btn.liked`、`#ff4757` 及 `.dot.d1` ~ `.d8` 色值，并在 `engine.js` 的 `qmGradGolden` SVG 渐变中同步修改起止色。
3. **修改移动端默认视图模式**：在 `src/islands/moments/engine.js` 第 261 行将 `let currentMode = localStorage.getItem('moments_mobile_view_mode') || 'feed';` 改为 `'list'`，即可让首次访问的手机端用户默认进入紧凑列表模式。
4. **隐藏时刻板块**：若暂不需要微动态功能，从 `src/config.ts` 的 `NAVBAR_CONFIG.navItems` 中删除 `{ label: '时刻', url: '/moments' }` 即可。

### 8.2 故障排查清单

| 现象 | 常见原因 | 解决方案 |
| :--- | :--- | :--- |
| 新增一条动态后，排序跑到了最底部或年份下拉里没出现 | `month` / `time` 格式不规范导致 `parseMomentTimestamp()` 返回 `0` 或 `getYear()` 未匹配到 4 位年份 | 确保 Frontmatter 包含标准 `day: "14"`、`month: "2026-12"`、`time: "23:40"`（或在 `time` 中写完整 `"2026-12-14 23:40"`） |
| 某条动态没有配图，左侧时间轴缩略图出现裂图图标 | `thumbnail` 留空且 `images` 也为空数组 `[]` | 为纯文字动态提供一个默认封面作为 `thumbnail`（如 `thumbnail: "/pwa-192.png"` 或你的专属纯文字卡片图） |
| 点赞后刷新页面红心状态消失 | 浏览器开启了无痕隐私模式且禁用了 `localStorage` 与 `IndexedDB`，或第三方清理工具清除了站点数据 | Moments 点赞属于纯前端隐私友好的本地双轨持久化（不消耗数据库写入额度），正常浏览器会话下会永久保留 |
| 点击左侧时间轴条目触发了整页刷新而非平滑切卡 | 按住了 `Ctrl`/`Cmd`/`Shift` 键，或某个自定义脚本导致 `engine.js` 未完成事件委托绑定 | 检查浏览器 Console 是否有脚本报错；普通左键点击应触发 `history.pushState` 无刷新切换，按住修饰键走原生 `<a href>` 新标签页打开属于刻意保留的无障碍特性 |
| 在 `/moments/[slug]` 分享链接到社交软件时没有显示大图预览 | `thumbnail` 填的是相对路径但 `astro.config.mjs` 中未正确配置 `site` 生产域名，导致 `Astro.site` 回退为 `https://example.com` | 在 `astro.config.mjs`（或通过 `pnpm setup`）将 `site` 配置为你的真实线上 HTTPS 域名（如 `https://your-domain.com`），重新构建后 Open Graph 与 JSON-LD 链接即全部自动转为正确绝对地址 |
