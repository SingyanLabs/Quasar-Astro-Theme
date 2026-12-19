---
title: "08 · 极简友链、外链守卫与多星归结 Relay 完全手册（Friends）"
subtitle: "极简友链名录、一键复制 JSON 本站信息、双轨外链弹窗（GentleModal × 迷你 3D 地球 ExternalLinkGuard）、开往 Relay 星尘归结与 CSP 头像自动放行"
description: "Quasar v2.0.0 官方 Wiki 08：从组件源码到实战部署，深度详解友链页（/friends）、多星归结中转页（/relay）、全站外链守卫（ExternalLinkGuard）的架构机制、Markdown Schema、FRIENDS_CONFIG 与 externalGuard 字段手册、自建随机串门池及 CSP 自动放行原理。"
pubDate: 2026-12-12
category: "核心板块"
tags: ["Friends", "Relay", "ExternalGuard", "Travellings", "CSP", "WebGL", "Community"]
cover: "/images/wiki/08-friends.webp"
readTime: "16 min read"
draft: false
---

独立博客之所以在算法信息流泛滥的时代依然迷人，是因为博客之间存在着一张由真诚链接织就的「星系网络」。在 Quasar v2.0.0 中，**友链（Friends）** 并不是一张孤立的静态表格，而是由三大模块精密耦合而成的完整社交出站体验：

1. **极简友链大厅（`/friends`）**：克制留白的玻璃质感卡片、公平随机洗牌、一键复制单项或完整 JSON 的本站名片，以及专属的「温和前往提醒弹窗（`GentleModal`）」与剪贴板轻提示（`Toast`）。
2. **全站外链安全守卫（`ExternalLinkGuard`）**：潜伏在全站全局布局中，自动为站外链接补全 `rel="noopener noreferrer"`，并在点击站外链接时弹出内嵌**迷你 3D 实时地球**的跃迁确认卡与圆形 `clip-path` 主题色全屏扩散转场。
3. **多星归结中转页（`/relay`）**：专为「开往（Travellings）」等友链接力计划打造的星际中转站，使用原生 Canvas 2D 绘制 **72 颗黄金角分布星尘向中心类星体奇点螺旋归结**的动画，同时兼顾 `js` 动态调度与 `html` 兜底跳转，并自动携带 CSP `nonce` 确保严格安全策略下零拦截。

---

## 1. 整体架构与双轨出站拦截机制

在阅读源码之前，最值得先弄清的是 Quasar 独创的**「双轨出站拦截机制」**：为什么在文章页点击外部链接会弹出带迷你 3D 地球的 `ExternalLinkGuard`，而在友链页点击好友卡片却弹出更轻盈的 `GentleModal`？

答案藏在 `FriendCard.astro` 第 25 行与 `ExternalLinkGuard.astro` 第 155 行的精妙契约中：

- **全站默认轨道（`ExternalLinkGuard.astro`）**：在 `document` 的捕获阶段（`{ capture: true }`）监听所有 `<a>` 标签点击事件。只要目标链接不是 `#`、`javascript:`、`mailto:`、`tel:`，且 `targetUrl.hostname !== window.location.hostname`，就会自动拦截并唤起带 3D 迷你地球的安全守卫弹窗。
- **友链专属轨道（`GentleModal.astro` + `engine.js`）**：所有好友卡片的 `<a>` 标签都显式声明了 `data-gentle="true"`。当 `ExternalLinkGuard` 检测到 `anchor.dataset.gentle === 'true'` 时会主动放行，交由 `src/islands/friends/engine.js` 接管，展示带有目标站点名称与旋转轨道指示器的温和跳转弹窗。

| 模块域 | 技术栈 | 核心文件 | 职责说明 |
| :--- | :--- | :--- | :--- |
| **友链主路由** | Astro SSR (`prerender = false`) | `src/pages/friends.astro` | 加载 `friends` 集合、根据 `relay.type` 计算接力入口地址、拼装 5 大友链孤岛组件 |
| **多星归结路由** | Astro SSR (`prerender = false`) | `src/pages/relay.astro` | 将 `FRIENDS_CONFIG.relay` 安全挂载到 `#relay-config` 的 `data-*` 属性上，驱动 `/relay` 跃迁动画 |
| **友链交互引擎** | Island Scheduler (`strategy: 'idle'`) | `src/islands/friends/engine.js` | 客户端 Fisher-Yates 二次洗牌、`GentleModal` 弹窗与圆形扩张转场、本站信息一键复制与 `Toast` 反馈 |
| **中转调度引擎** | 原生 ESM + CSP Nonce 透传 | `src/islands/friends/relay-engine.js` | 850ms 黄金窗口后动态注入 `jsUrl`（自动继承页面 `<script nonce>`），加载失败无缝回退 `htmlUrl` |
| **全站外链守卫** | Island Scheduler + 按需 3D Earth | `src/islands/external-guard/ExternalLinkGuard.astro` | 自动注入 `noopener noreferrer`、指针悬停预热 `earth/engine.js`、拦截外链并渲染迷你 3D 地球 |
| **安全策略引擎** | Astro Middleware + 自动扫描器 | `src/lib/csp-policy.ts` | 自动提取全部友链 `avatar` 外链域名并注入全站 `img-src` 白名单，彻底告别头像裂图 |

### 1.1 `src/islands/friends/` 与 `external-guard/` 全组件对照表

| 文件路径 | 组件/引擎 | 关键 DOM / Props | 细节特性 |
| :--- | :--- | :--- | :--- |
| `src/islands/friends/FriendCard.astro` | `FriendCard` | `name`, `url`, `avatar`, `description` | 自动解析 `url` 提取干净主域（去除 `www.`）；头像强制 `loading="lazy" decoding="async"`；描述超两行自动 `-webkit-line-clamp: 2` 省略；自带 `data-gentle="true"` 豁免全局守卫 |
| `src/islands/friends/ExchangeCard.astro` | `ExchangeCard` | `tag`, `title`, `description`, `buttonText`, `link` | 友链申请引导横幅。若 `link` 以 `http` 开头自动设 `target="_blank"`，否则 `_self`（支持 `mailto:` 或页内锚点 `#site-info-panel`） |
| `src/islands/friends/SiteInfoPanel.astro` | `SiteInfoPanel` | `tag`, `url`, `avatar` | 2×2 等宽网格展示 `NAME`、`URL`、`DESCRIPTION`、`AVATAR` 四项本站名片（`NAME` 与 `DESCRIPTION` 自动复用 `SITE_CONFIG.title` 与 `SITE_CONFIG.subtitle`），右上角提供一键复制完整格式化 JSON 按钮 |
| `src/islands/friends/GentleModal.astro` | `GentleModal` | `#gentle-nav-modal`, `#gentle-transition-overlay` | 旋转轨道微加载器 + 目标站点名高亮 + 圆形 `clip-path` 全屏主题色扩散转场（正常 `820ms` / 降级 `320ms`） |
| `src/islands/friends/Toast.astro` | `Toast` | `#copy-toast` | 底部悬浮毛玻璃胶囊提示，复制单个字段或 JSON 后自动展示 `2000ms` 淡出 |
| `src/islands/friends/RelayCard.astro` | `RelayCard` | `pageTitle`, `pageSubtitle`, `targetUrl` | 内置 Canvas 2D 多星归结引擎（72 颗黄金角 `2.399963 rad` 星尘 + 8 帧光丝尾迹 + 中心高斯光学奇点 + 扩散光波）、0.8s 进度条与手动兜底链接 |
| `src/islands/friends/engine.js` | `initFriendsPage` | `registerIsland('friends-page')` | `idleTimeout: 500` 空闲水合，所有事件监听器统一绑定 `{ signal }`，View Transitions 切页自动零泄漏回收 |
| `src/islands/friends/relay-engine.js` | `initFastRelay` | `initFastRelay()` | 绑定 `astro:page-load`，监听 `astro:before-preparation` 及时取消定时器，防止中途返回时误触发跳转 |
| `src/islands/external-guard/ExternalLinkGuard.astro` | `ExternalLinkGuard` | `#quasar-external-guard`, `#guard-earth-container` | 悬浮外链即通过 `pointerover` 预加载 `earth/engine.js`；弹窗关闭或切页立刻调用 `destroyGuardEarth()` 释放 WebGL 上下文 |

---

## 2. 友链内容写法：`src/content/friends/*.md` Schema 与排序逻辑

每位好友站点对应 `src/content/friends/` 目录下的一个独立 Markdown 文件（无需正文，仅保留 YAML Frontmatter 即可）。

### 2.1 字段完整 Schema

```yaml
---
name: "Astro"
url: "https://astro.build"
avatar: "/pwa-192.png"
description: "The web framework for content-driven websites."
order: 1
---
```

| 字段名 | 类型 | 必填 | 默认值 | 说明与注意事项 |
| :--- | :--- | :---: | :--- | :--- |
| `name` | `string` | 是 | 无 | 好友站点名称，同时用于 `FriendCard` 标题、`GentleModal` 提示语以及 CSP 自动白名单备注 |
| `url` | `string` | 是 | 无 | 好友站点完整链接，必须包含 `https://` 或 `http://` 协议头，以便 `new URL(url)` 正确解析域名 |
| `avatar` | `string` | 是 | 无 | 站点头像地址。支持站内相对路径（如 `/images/friends/alice.webp`）或外部 HTTPS 链接（如 `https://cdn.example.org/avatar.png`）；外部 HTTPS 源会被 CSP 自动扫描放行 |
| `description` | `string` | 是 | 无 | 一句话站点简介，卡片最多展示 2 行（超出自动截断省略），建议控制在 15–42 个汉字以内 |
| `order` | `number` | 否 | `99` | 逻辑权重字段（数值越小越靠前）。注意默认渲染启用了**公平随机洗牌**，如需严格按 `order` 排序请参考下文 DIY 章节 |

### 2.2 关于「排序」与「双层公平随机洗牌」的真相

阅读源码后你会发现一个非常有意思的设计细节：虽然 `src/content/friends/*.md` 支持填写 `order` 字段，但 Quasar 默认把友链展示设计为**「绝对公平随机排序」**：

1. **服务端初洗（`src/pages/friends.astro` 第 20–22 行）**：SSR 渲染时执行 `.sort(() => Math.random() - 0.5)`。
2. **客户端精洗（`src/islands/friends/engine.js` 第 9–17 行）**：页面水合后在 `.friends-grid` 上再次执行标准 **Fisher-Yates 原地洗牌**，确保即便 CDN 缓存了 HTML 或通过 View Transitions 复用页面，每次来访的排列次序都真正随机，不让后加入的朋友永远沉在页底。

**如果你希望改为「严格按 `order` 字段固定排序」**：

第一步，修改 `src/pages/friends.astro` 第 20–22 行：

```ts
friendsList = friendsEntries
  .map((entry) => entry.data)
  .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
```

第二步，注释掉 `src/islands/friends/engine.js` 第 9–17 行的客户端随机重排代码块即可：

```js
// 如需按 order 固定排序，注释下方随机打乱逻辑
// const grid = viewport.querySelector('.friends-grid');
// if (grid) { ... }
```

---

## 3. `FRIENDS_CONFIG` 与 `SITE_CONFIG.externalGuard` 全字段 DIY 手册

友链、中转页与全站外链守卫的所有文案和行为开关都集中在 `src/config.ts`，无需修改组件模板。

### 3.1 `FRIENDS_CONFIG` 完整字段参考

```ts
export const FRIENDS_CONFIG = {
  title: 'Quasar Friends',
  subtitle: '穿过代码与网络的荒野，记录那些保有温度、真实与独立思考的个人站点。',
  relay: {
    text: '开往 · 友链接力计划',
    type: 'js' as 'js' | 'html',
    jsUrl: 'https://www.travellings.cn/assets/js/go.js',
    htmlUrl: 'https://www.travellings.cn/go.html',
    pageTitle: '正在接收下一个星系信号...',
    pageSubtitle: '随机拜访一位闪烁着思想温度的数字邻居',
  },
  exchange: {
    tag: '// EXCHANGE',
    title: '交换星系坐标？',
    description: '如果你也在数字荒野中营建着属于自己的独立星球，欢迎随时发送信号建立连接。',
    buttonText: '发送信号',
    link: 'mailto:hello@example.com',
  },
  siteInfoTag: '// 本站信息',
  siteInfo: {
    url: 'example.com',
    avatar: '/pwa-192.png',
  },
};
```

| 配置路径 | 类型 | 作用与 DIY 建议 |
| :--- | :--- | :--- |
| `title` / `subtitle` | `string` | `/friends` 页面顶部大标题与副标题 |
| `relay.text` | `string` | 副标题右侧脉冲绿/蓝点接力按钮文字（`#relay-btn`） |
| `relay.type` | `'js' \| 'html'` | **核心路由开关**：设为 `'js'` 时按钮跳往站内 `/relay` 播放多星归结动画再调度；设为 `'html'` 时按钮直接在新标签页打开 `relay.htmlUrl` |
| `relay.jsUrl` | `string` | `type: 'js'` 模式下延迟 `850ms` 动态注入的跳转脚本地址 |
| `relay.htmlUrl` | `string` | `type: 'html'` 模式的直连地址，同时也是 `jsUrl` 加载失败时的自动兜底地址与页面底部手动链接 |
| `relay.pageTitle` / `pageSubtitle` | `string` | `/relay` 中转页中央显示的主副文案 |
| `exchange.tag` / `title` / `description` / `buttonText` | `string` | 底部「交换友链」引导卡片的角标、标题、说明与按钮文案 |
| `exchange.link` | `string` | 点击申请按钮的跳转地址。可填 `mailto:you@yourdomain.com`、GitHub Issues 申请页（`https://github.com/yourname/yourrepo/issues/new`），或留空/填 `#site-info-panel` 引导向下滚动 |
| `siteInfoTag` | `string` | 本站名片面板左上角等宽标签（默认 `// 本站信息`） |
| `siteInfo.url` | `string` | 本站对外展示的域名或完整 URL（建议写带协议的完整地址如 `https://yourdomain.com`，方便博友一键复制 JSON 后直接填入） |
| `siteInfo.avatar` | `string` | 本站对外提供的头像地址（建议填绝对 URL 如 `https://yourdomain.com/images/avatar.webp`，便于其他博客直接引用） |

### 3.2 `SITE_CONFIG.externalGuard` 全字段参考与工作细节

```ts
export const SITE_CONFIG = {
  // ...
  externalGuard: {
    subtitle: 'OUTGOING REDIRECT',
    titlePrefix: '即将离开',
    description: '您点击的链接指向站外第三方页面，请注意账号与信息安全。',
    cancelText: '返回安全区',
    continueText: '继续访问',
  },
};
```

| 字段名 | 默认值 | 渲染位置与交互说明 |
| :--- | :--- | :--- |
| `subtitle` | `'OUTGOING REDIRECT'` | 弹窗顶部全大写等宽副标 |
| `titlePrefix` | `'即将离开'` | 与 `SITE_CONFIG.title` 自动拼接为 `<h2>{titlePrefix} {SITE_CONFIG.title}</h2>` |
| `description` | `'您点击的链接指向站外第三方页面...'` | 提示正文，位于呼吸脉冲蓝光分割线（`.divider-bar`）上方 |
| `cancelText` | `'返回安全区'` | 左侧胶囊取消按钮文案；弹窗打开时自动聚焦此按钮，且支持按 `Escape` 键或点击遮罩关闭 |
| `continueText` | `'继续访问'` | 右侧圆形主题色悬浮按钮（`#quasar-continue-btn`）的 `title` 与 `aria-label`（视觉上为极简向右箭头图标） |

**`ExternalLinkGuard` 的三大隐藏工程优化**：

1. **悬停零延迟预热**：监听 `document.addEventListener('pointerover', ...)`，只要用户鼠标刚滑过任意站外链接（尚未点击），后台就会提前异步 `import('../earth/engine.js')`，等用户真正点击时迷你 3D 地球几乎瞬间成型。
2. **用完即焚防 WebGL 泄漏**：迷你地球仅渲染 `starRatio={0.08}` 且 `mini={true}`（锁定 80 颗星点、跳过云层/洋流/星云/月球重型着色器）；弹窗一旦关闭或路由切换，立即执行 `destroyGuardEarth()` 彻底销毁 WebGLRenderer 与几何体缓冲。
3. **点击点圆形扩散转场**：点击继续访问后，计算按钮中心屏幕坐标写入 CSS 变量 `--x`、`--y`，驱动 `#guard-transition-overlay` 从 `clip-path: circle(0px at var(--x) var(--y))` 平滑扩张至 `150vmax`，随后在 `950ms`（降级模式 `350ms`）后调用 `window.open(target, '_blank', 'noopener,noreferrer')` 并复位弹窗。

> **免拦截白名单技巧**：如果你在某个自定义组件中希望某个外部链接跳过 `ExternalLinkGuard` 直接跳转，只需给该 `<a>` 标签加上 `data-gentle="true"` 属性（且不加 `.friend-card-link` 类），即可干净放行。

---

## 4. 多星归结 Relay：`js` vs `html` 模式与自建随机串门池

### 4.1 开往（Travellings）`js` 模式与 `html` 模式深度对比

| 对比维度 | `type: 'js'`（默认推荐） | `type: 'html'` |
| :--- | :--- | :--- |
| **点击 `/friends` 接力按钮去向** | 打开本站 `/relay` 路由 | 直接新标签页跳转 `relay.htmlUrl`（如 `https://www.travellings.cn/go.html`） |
| **视觉体验** | 播放 72 颗星尘向类星体奇点汇聚的 Canvas 2D 动画 + 品牌统一深浅色界面 | 离开本站，直接展示第三方中转页 |
| **调度机制** | 延迟 `850ms` 后动态创建 `<script src={jsUrl} async>` 并自动透传页面 CSP `nonce` | 浏览器直接导航 |
| **异常容错** | 若 `jsUrl` 超时、404 或被网络阻断，`tag.onerror` 自动调用 `window.location.replace(targetUrl)` 降级到 `htmlUrl`；同时提供底部手动点击链接 | 依赖目标页面本身可用性 |
| **CSP 要求** | 需确保 `jsUrl` 所在源（如 `https://www.travellings.cn`）在 CSP `script-src` 允许列表或通过 `strict-dynamic` + `nonce` 放行 | 无需放行外部脚本 |

> **关键源码细节**：在 `src/islands/friends/relay-engine.js` 第 16–20 行，Quasar 会主动读取当前页面上已注入的 `document.querySelector('script[nonce]')?.nonce`，并将其赋给动态创建的外部 `<script>` 标签。这意味着即便站点开启了最严格的 **Strict CSP（`strict-dynamic`）**，`/relay` 依然能够安全放行合法的接力脚本，而无需放宽全站 `script-src`。

### 4.2 实战 DIY：如何搭建你自己的私有「星系随机串门池」？

如果你不想依赖第三方「开往」，而是希望点击「随机串门」时，**只从你自己的友链列表（或指定圈子）中随机拜访一位好友**，只需 3 分钟就能零第三方依赖实现：

#### 方案 A：创建极简本地脚本 `public/js/my-relay.js`

在 `public/js/my-relay.js` 中写入：

```js
// public/js/my-relay.js — 私有星系随机跃迁脚本
(() => {
  const pool = [
    'https://astro.build',
    'https://github.com/SingyanLabs/Quasar-Astro-Theme',
    // 在此追加你想纳入随机池的好友站点 URL
  ];
  const pick = pool[Math.floor(Math.random() * pool.length)];
  if (pick) window.location.replace(pick);
})();
```

然后修改 `src/config.ts`：

```ts
relay: {
  text: '星际漫游 · 随机拜访一位朋友',
  type: 'js' as 'js' | 'html',
  jsUrl: '/js/my-relay.js',
  htmlUrl: '/friends',
  pageTitle: '正在锁定邻近星系坐标...',
  pageSubtitle: '从本站友链星图中随机跃迁至一位创作者的小窝',
},
```

#### 方案 B：动态读取 `src/content/friends/` 自动生成随机池端点

更优雅的做法是新建一个 Astro 端点 `src/pages/api/relay-go.js.ts`，直接从 `getCollection('friends')` 读取所有友链，无需手工维护两份名单：

```ts
// src/pages/api/relay-go.js.ts
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

export const prerender = false;

export const GET: APIRoute = async () => {
  const entries = await getCollection('friends');
  const urls = entries.map((e) => e.data.url).filter(Boolean);
  const target = urls.length
    ? urls[Math.floor(Math.random() * urls.length)]
    : '/friends';

  return new Response(
    `window.location.replace(${JSON.stringify(target)});`,
    {
      status: 200,
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }
  );
};
```

随后把 `FRIENDS_CONFIG.relay.jsUrl` 指向 `'/api/relay-go.js'`，从此每新增一个好友 `.md` 文件，私有随机串门池就会自动纳入这位新朋友！

---

## 5. 友链头像外链的 CSP 自动放行原理

在开启严格内容安全策略（Strict CSP）的博客里，友链页是最容易「全军覆没」的重灾区——20 位好友的头像可能分散在 GitHub、Gravatar、jsDelivr、Cloudflare R2、又拍云和各自独立域名下，手动逐一维护 `img-src` 白名单简直是一场噩梦。

Quasar v2.0.0 在 `src/lib/csp-policy.ts` 中彻底根治了这一痛点，构建了一套**全自动、双保险、且绝不放宽 `script-src` 的媒体源扫描机制**：

1. **全站 Markdown 集合扫描（`collectSiteMarkdownAutoOrigins`）**：
   - 并发读取 `friends`、`music`、`moments`、`posts`、`notes` 五大集合。
   - 遍历 `src/content/friends/` 中每一条友链记录的 `f.data.avatar`，只要是以 `https://` 开头的合法外链，就会通过 `normalizeCspOrigin()` 剥离路径与参数，提取出安全的 `https://<host>` 源并仅加入 `img` 指令集，同时自动打上可读备注（`友链头像 · <好友名称>`）。
   - 结果带有 5 分钟内存缓存（`SITE_MD_ORIGINS_TTL_MS = 5 * 60 * 1000`），且上限保护为 80 个去重源，避免响应头膨胀。
2. **解决 Astro View Transitions 软跳转 CSP 陷阱**：
   - 浏览器在 SPA 软跳转（如从 `/` 首页点击导航栏进入 `/friends`）时，**继续沿用首次加载页面（`/`）下发的 CSP 响应头**，而不是新页面的响应头。
   - 因为 `collectSiteMarkdownAutoOrigins()` 是由中间件在**所有前台路由**统一合并下发的，所以无论访客是从首页软跳进 `/friends`，还是直接刷新 `/friends`，所有好友的外链头像都会 100% 正常显示。
3. **HTML 实时兜底提取（`extractRenderedMediaOrigins`）**：
   - 对 SSR 渲染出的 HTML 再次正则扫描 `src`、`avatar` 等图片属性，做第二道防线（仅放行 `img`/`media`/`connect`，绝不触碰 `script-src`）。
4. **后台可视化管控**：
   - 你可以在 `/admin` 安全中心随时查看所有被自动放行的友链头像域名；如果某位好友的图床域名你不再信任，还可以在 `blockedAutoOrigins` 中将其一键拉黑屏蔽。

> **唯一限制**：出于安全考虑，`normalizeCspOrigin()` **只放行 `https://` 协议**（以及本地调试时的 `http://localhost` / `http://127.0.0.1`），所有明文 `http://` 外链头像都会被拒绝放行。若某位好友的头像仍是 `http://`，建议先尝试改为 `https://`，或下载压缩为 `.webp` 存放在本站 `public/images/friends/` 或 R2 图床中。

---

## 6. 常见问题与排障清单（Troubleshooting）

| 现象 | 根因排查 | 解决方案 |
| :--- | :--- | :--- |
| **某位好友的头像显示裂图，控制台报 CSP `img-src` 违规** | 1) 头像链接是明文 `http://`；2) 头像 URL 发生了 **301/302 跨域重定向**（例如 `gravatar.com` 重定向到了另一个未在 Markdown 中直接出现的 CDN 域名） | 优先将 `http://` 改为 `https://`；若存在跨域重定向，打开浏览器 DevTools Network 面板查看最终落点域名，将该最终源加入 `/admin` CSP 白名单的 `img` 指令，或直接把头像转存到本站 `public/images/friends/` |
| **点击好友卡片后，同时弹出了两个弹窗或直接跳走了** | 自行修改 `FriendCard.astro` 时误删了 `data-gentle="true"` 或 `.friend-card-link` 类名 | 保持 `FriendCard.astro` 中 `<a>` 标签同时拥有 `class="friend-card-link"` 与 `data-gentle="true"` |
| **访问 `/relay` 动画播完了但页面一直停住不动** | `FRIENDS_CONFIG.relay.jsUrl` 在当前网络环境无法访问，且浏览器挂起超时未立刻触发 `onerror` | 等待超时自动跳转，或点击页面底部的「若未自动跳转，点击此处直接前往」；若面向稳定内网/国内环境，建议采用第 4.2 节的私有随机池方案或切换为 `type: 'html'` |
| **外链守卫弹窗里的迷你 3D 地球没有显示** | 1) 站点通过特性开关禁用了 `enableDynamicEarth`；2) 浏览器禁用了 WebGL 或硬件加速；3) 弹窗在 `earth/engine.js` 加载完成前就被关闭 | 检查 `Earth.astro` 的 `enableDynamicEarth` 状态；打开控制台确认无 WebGL 上下文创建失败报错 |
| **一键复制本站信息按钮点击后没反应** | 在非 HTTPS 的局域网 IP（如 `http://192.168.1.5:4321`）下访问时，浏览器会禁用 `navigator.clipboard` 安全上下文 API | 本地调试请使用 `http://localhost:4321`，线上部署务必开启 HTTPS（Cloudflare 默认全站 HTTPS） |
| **新增友链后，全站搜索里搜不到该好友** | 这是**刻意设计**：`src/islands/navbar/search/index-builder.js` 第 31 行与第 58 行显式过滤了 `collection === 'friends'`，避免友链条目污染正文搜索结果 | 若确需让友链可被搜索，可按需修改 `index-builder.js` 的排除条件 |
