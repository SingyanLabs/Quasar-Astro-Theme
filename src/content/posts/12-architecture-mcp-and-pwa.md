---
title: "12 · 同构孤岛架构与全站隐藏彩蛋 DIY 全书（MCP、PWA、右键菜单与兼容页）"
subtitle: "island-scheduler.js 孤岛开发、原生 MCP/WebMCP、液态右键菜单、零依赖 PWA、引力拾星 AI 与抗压 403/兼容页"
description: "Quasar v2.0.0 官方 Wiki 第 12 章：全面揭秘同构孤岛调度器源码与自定义孤岛模板、AI 原生 MCP/WebMCP 协议与 curl 实测、液态毛玻璃右键菜单 DIY、零依赖 PWA 与离线引力拾星 36 扇区 AI、抗压单文件 /403 及 /classic 兼容页。"
pubDate: 2026-12-08
category: "进阶指南"
tags: ["Architecture", "Islands", "MCP", "WebMCP", "PWA", "Classic"]
cover: "/images/wiki/12-ecosystem.webp"
readTime: "26 min read"
draft: false
---

在导航栏看得见的文章、语阁、时刻、音乐、相册、友链与 `/admin` 后台之外，Quasar v2.0.0 的代码库底层还埋藏着一整套面向前端极客、AI Agent 生态与极端网络环境的工程巧思。

这一章将带你掀开引擎盖，逐一拆解这些「看不见却决定全站质感」的核心基础设施，并提供可直接复制运行的 DIY 扩展模板——让你不仅会用 Quasar，还能顺手把它改造成完全属于自己的数字实验室。

---

## 1. 同构孤岛调度器（`src/core/island-scheduler.js`）与自定义孤岛开发

许多基于 Astro ViewTransitions（`ClientRouter`）的博客在接入 3D 地球、粒子背景、音频播放器和 GSAP 动效后，很快就会遭遇三大顽疾：**切页后事件监听重复绑定、GPU/Canvas 内存泄漏、以及路由切换瞬间样式闪烁（FOUC）**。

Quasar 通过全局单例调度器 `src/core/island-scheduler.js`（挂载于 `window.__QUASAR_ISLAND_SCHEDULER__`）将全站所有交互孤岛纳入统一生命周期治理。

### 1.1 五大底层核心机制

1. **路由切页 CSS 预加载（彻底消除 FOUC）**：
   调度器拦截 `astro:before-preparation` 事件并包装 `ev.loader`。在目标页 DOM 替换之前，提前扫描 `ev.newDocument` 中的 `<style>` 与 `<link rel="stylesheet">`，通过 `<link rel="preload" as="style">` 并行拉取新样式表并强制触发一次 `getComputedStyle`，确保新页面入场第一帧即拥有完整样式。
2. **统一挂载与自动副作用回收（`astro:page-load` / `astro:before-swap`）**：
   - 每次进入页面触发 `astro:page-load` 时，调度器遍历注册表，按孤岛配置的策略执行 `mount()`，同时为每个孤岛分配独立的 `AbortController` 信号（`signal`）。
   - 离开页面触发 `astro:before-swap` 时，对所有未声明 `persist: true` 的孤岛自动调用 `controller.abort()`、倒序执行 `mount()` 返回的所有清理函数（含异步 `Promise` 返回的清理函数），以及 `config.unmount()`，彻底杜绝僵尸定时器与重复绑定。
3. **五种精细水合策略（`strategy`）**：
   | 策略名 | 触发时机 | 典型适用场景 |
   | :--- | :--- | :--- |
   | `immediate`（默认） | `astro:page-load` 立即挂载 | 首屏核心导航、主题切换 |
   | `idle` | 通过 `requestIdleCallback`（兼容回退 `setTimeout`）在主线程空闲帧挂载 | 非关键装饰、统计、后台预热 |
   | `visible` | 通过 `IntersectionObserver`（默认 `rootMargin: '200px 0px'`）进入视口附近再挂载 | 页底评论区、长页下方的重型图表或 Canvas |
   | `media` | 匹配指定 `mediaQuery`（如 `'(min-width: 1024px)'`）时挂载 | 仅桌面端启用的重型交互 |
   | `interaction` | 首次触发指定事件（默认 `['pointerdown', 'keydown', 'focusin']`）时再加载 | 弹窗搜索框、折叠面板 |
4. **离屏动画自动暂停（`offscreenObserver`）**：
   调度器借助 `IntersectionObserver`（`rootMargin: '180px 0px'`）与 `MutationObserver`，自动监测页面中所有 `canvas`、`video`、`.animate-entrance` 以及带 `data-pause-offscreen` 属性的元素：
   - 滚出视口时自动添加 `.is-offscreen` 类（注入 `animation-play-state: paused !important`）并派发冒泡事件 `quasar:pause`；
   - 滚回视口时移除该类并派发 `quasar:resume`，让自定义 WebGL / Canvas 孤岛零成本实现离屏休眠省电。
5. **GSAP 单例按需加载（`loadGsap(withDraggable)`）**：
   避免在多个孤岛中重复打包或竞态初始化 GSAP，首次调用时动态 `import('gsap')`（并配置 `force3D: 'auto'` 与 `lagSmoothing(1000, 16)`），需要拖拽时再动态加载 `gsap/Draggable`。

### 1.2 DIY 实战：编写一个标准的 Quasar 自定义孤岛

将下面的完整模板保存为 `src/islands/reading-pulse/ReadingPulse.astro`，在任意页面引入即可自动融入 Quasar 的调度体系，零内存泄漏且完全兼容 Strict Nonce CSP：

```astro
---
// src/islands/reading-pulse/ReadingPulse.astro
interface Props {
  label?: string;
}
const { label = '实时阅读脉搏' } = Astro.props;
---

<div class="quasar-pulse-widget" data-pulse-root data-pause-offscreen>
  <span class="pulse-dot" aria-hidden="true"></span>
  <span class="pulse-label">{label}</span>
  <strong class="pulse-value" data-pulse-percent>0%</strong>
</div>

<script>
  import { registerIsland } from '../../core/island-scheduler.js';

  registerIsland('reading-pulse', {
    selector: '[data-pulse-root]',
    strategy: 'visible',      // 进入视口附近才水合，不抢占首屏主线程
    idleTimeout: 1000,
    persist: false,           // 切页时自动卸载回收
    async mount({ root, signal, loadGsap }) {
      const percentEl = root.querySelector('[data-pulse-percent]');
      if (!percentEl) return;

      let paused = false;
      const updateProgress = () => {
        if (paused) return;
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const pct = Math.min(100, Math.max(0, Math.round((window.scrollY / maxScroll) * 100)));
        percentEl.textContent = `${pct}%`;
      };

      // 1. 所有事件监听均绑定 { signal }，切页时由调度器自动解绑
      window.addEventListener('scroll', updateProgress, { passive: true, signal });
      root.addEventListener('quasar:pause', () => { paused = true; }, { signal });
      root.addEventListener('quasar:resume', () => { paused = false; updateProgress(); }, { signal });

      updateProgress();

      // 2. 按需单例加载 GSAP 执行入场动效
      const { gsap } = await loadGsap(false);
      let tween = null;
      if (gsap && !signal.aborted) {
        tween = gsap.fromTo(root, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.45 });
      }

      // 3. 返回清理函数，astro:before-swap 时自动触发
      return () => {
        if (tween) tween.kill();
      };
    },
  });
</script>
```

---

## 2. AI 原生协议：MCP Server（`POST /mcp`）与客户端 WebMCP 实战

Quasar v2.0.0 不仅面向人类读者，还原生实现了 Anthropic / 开源社区推动的 **Model Context Protocol（MCP）**，让 Claude Desktop、Cursor、Cherry Studio 以及新一代支持 `navigator.modelContext` 的 AI 浏览器能够用标准结构化协议直接检索和阅读你的博客。

### 2.1 服务端架构与自动发现机制

- **服务端点**：`src/pages/mcp.ts`（`export const prerender = false`），严格遵循 **Streamable HTTP · JSON-RPC 2.0** 协议（`protocolVersion: "2025-06-18"`）。
- **安全与护栏**：
  - **严格只读且自动过滤草稿**：所有文章检索强制 `.filter((p) => !p.data.draft)`，绝不泄露未发布草稿或后台数据；`get_post` 正文截断上限 24,000 字符防止上下文溢出。
  - **免鉴权跨源开放**：返回 `Access-Control-Allow-Origin: *` 与 `Cross-Origin-Resource-Policy: cross-origin`，方便任何外部 AI 客户端直连。
  - **内置防刷限流与包体限制**：单 IP 每分钟上限 **60 次请求**（超限返回 HTTP `429` + JSON-RPC 错误码 `-32000`），请求体上限 **16 KB**（超限返回 `413`）。
- **三重自动发现入口**：
  1. `GET /mcp`：动态根据 `SITE_CONFIG` 生成实时 MCP Server Card JSON。
  2. `GET /.well-known/mcp.json`（位于 `public/.well-known/mcp.json`）与 `/.well-known/mcp/server-card.json`：静态 RFC 8615 发现元数据。
  3. 首页 `/` 的 HTTP 响应头自动注入 `Link: </.well-known/mcp/server-card.json>; rel="describedby"; type="application/json"`。

### 2.2 暴露的 4 个标准工具与 1 个只读资源

| 工具 / 资源名 | 参数签名 | 返回内容说明 |
| :--- | :--- | :--- |
| `list_posts` | `{ limit?: 1..50 (默认 15), tag?: string }` | 按发布日期倒序返回已发布文章的 `slug`、`title`、`subtitle`、`description`、`pubDate`、`category`、`tags`、`url` |
| `get_post` | `{ slug: string }`（必填） | 按 `slug` 返回单篇文章完整元数据及 Markdown 正文（最多 24,000 字符） |
| `search_blog` | `{ query: string, limit?: 1..30 (默认 10) }` | 跨 `posts`（文章）、`notes`（语阁）、`moments`（时刻）三大集合进行不区分大小写的关键词全文检索 |
| `get_site_info` | `{}` | 返回站点标题、简介及 `/posts`、`/notes`、`/moments`、`/about`、`/privacy`、`/rss.xml`、`/mcp` 全部公开路由 |
| `mcp://server-card.json` | 通过 `resources/list` 与 `resources/read` 访问 | 返回当前站点的标准 MCP Server Card 元数据 |

### 2.3 真实 `curl` 联调测试命令

启动本地开发服务器（`pnpm dev`）或针对已上线域名，直接运行以下 3 条 `curl` 命令即可完成全协议握手与工具验证：

```bash
# 1. JSON-RPC 2.0 协议握手（initialize）
curl -s -X POST https://blog.example.com/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2025-06-18",
      "capabilities": {},
      "clientInfo": { "name": "curl-test", "version": "1.0.0" }
    }
  }' | jq .

# 2. 拉取全部可用工具列表（tools/list）
curl -s -X POST https://blog.example.com/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq .

# 3. 调用 search_blog 工具跨集合检索关键词（tools/call）
curl -s -X POST https://blog.example.com/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "search_blog",
      "arguments": { "query": "CSP", "limit": 5 }
    }
  }' | jq .
```

### 2.4 接入 AI 客户端（Cursor / Claude / MCP Inspector）

任何支持 **Streamable HTTP** 的 MCP 客户端只需填入你的博客端点 URL 即可零认证直连。以 Cursor（`.cursor/mcp.json`）或同类客户端配置为例：

```json
{
  "mcpServers": {
    "my-quasar-blog": {
      "type": "streamable-http",
      "url": "https://blog.example.com/mcp"
    }
  }
}
```

配置完成后，直接在对话中问 AI：「请用 `my-quasar-blog` 查一下我博客里关于 Strict Nonce CSP 的文章并总结三层放行机制」，AI 就会自动依次调用 `search_blog` → `get_post` 精准作答。

### 2.5 客户端 WebMCP 桥接（`src/islands/webmcp/WebMcpBridge.astro`）

除了面向外部客户端的服务端 `/mcp`，Quasar 还在页面前端内置了渐进增强型的 **WebMCP 桥接脚本**：
- 启动时检测 `navigator.modelContext`（或 `document.modelContext`）是否存在 `registerTool` 方法；**普通浏览器检测不存在直接 `return`，零内存与 CPU 开销**。
- 当访客使用支持 WebMCP 标准的 AI 浏览器访问你的博客时，自动注册两个浏览器内工具：
  1. `search_blog`：直接代理请求同源 `POST /mcp`，让浏览器侧边栏 AI 随时跨页检索全站内容。
  2. `get_page_context`：读取当前页面的 `document.title`、`window.location.href` 以及 `#main-content` 的前 1,200 字符纯文本摘要，让 AI 瞬间理解读者正在浏览的段落。

---

## 3. 全局液态毛玻璃右键菜单（`src/islands/context-menu/`）与 DIY 扩展

在桌面端任意页面空白处、文字、链接或图片上点击鼠标右键，Quasar 会弹出与黑曜石主题浑然一体的**液态毛玻璃上下文菜单**。

### 3.1 架构巧思与交互特性

- **首次右键零负担按需加载（`ContextMenu.astro`）**：首屏不加载菜单 JS 与样式！只有当用户第一次触发 `contextmenu` 事件时，才并行注入 `/styles/context-menu.css` 并动态 `import('./engine.js')`。
- **捕获阶段监听 + 原生菜单随时逃生**：
  - 监听绑定在 `window` 的 **`{ capture: true }` 捕获阶段**，确保即使在 3D 地球（Three.js `OrbitControls`）或可拖拽卡片（GSAP `Draggable`）上方右键也不会被吞噬。
  - **按住 `Shift + 右键`** 直接放行并呼出浏览器原生菜单（开发者调试「检查元素」必备快捷键）。
  - 光标位于 `input`、`textarea`、`[contenteditable="true"]` 或 `select` 输入框内时自动跳过，绝不干扰正常打字复制粘贴。
- **上下文感知功能矩阵（`engine.js`）**：
  1. **顶部四格快捷导航**：返回上一页、前进下一页、刷新页面、平滑回到顶部。
  2. **跨页迷你音乐控制条**：自动探测全局音频实例 `window.__QUASAR_AUDIO_PLAYER__`，有曲目加载时自动浮现播放/暂停/切歌控件。
  3. **动态上下文区**：
     - 选中文字时：复制选中文字（`⌘C`）、站内搜索该词（自动唤起全局搜索框并回填）、用 Google 搜索；
     - 右键链接时：新标签页打开、复制链接地址；
     - 右键图片时：派发 `quasar:open-lightbox` 事件用站内灯箱查看大图、复制图片直链。
  4. **探索与系统区**：全局搜索（`⌘K`）、**随机漫游本站**（读取 `/search-index.json` 随机抽取非当前页并由 Astro `navigate()` 软跳转）、切换深浅色模式、切换效能降级模式、全屏沉浸浏览。
  5. **快捷直达与分享区**：6 大频道胶囊（首页/文章/语阁/时刻/音乐/相册）、复制当前页链接、**复制 Markdown 引用**（`[标题](URL)`）、打印/导出 PDF、订阅 RSS 源。

### 3.2 DIY 实战：给右键菜单添加自定义菜单项

打开 `src/islands/context-menu/engine.js`，只需两步即可加入你自己的高频动作（例如「一键前往 LABs 灵感工坊」或「复制纯文本标题」）：

1. 在文件顶部的 `ICONS` 对象中新增一个 `viewBox="0 0 24 24"` 的轻量 SVG 字符串：
   ```js
   // src/islands/context-menu/engine.js
   const ICONS = {
     // ... 保留原有图标
     flask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/></svg>',
   };
   ```
2. 在 `exploreActions` 或 `shareActions` 数组中追加一项（内置 `showToast()`、`copyText()` 与 `navigate()` 工具可直接复用）：
   ```js
   exploreActions.push({
     icon: ICONS.flask,
     label: '进入 LABs 灵感工坊',
     run: () => {
       showToast('正在跃迁至 3D LABs...');
       navigate('/LABs');
     },
   });
   ```

如果想把新频道加入底部的快捷胶囊栏，直接修改 `QUICK_ROUTES` 数组即可。

---

## 4. 零依赖 PWA（`manifest.json` + `sw.js`）与 `/offline` 引力拾星小游戏

Quasar 没有引入庞大且容易与 Astro ViewTransitions 冲突的 Workbox / 第三方 PWA 插件，而是手写了一套不足 260 行、逻辑极其透明的原生 PWA 体系。

### 4.1 应用清单（`public/manifest.json`）

- 采用 `"display": "standalone"` 独立窗口模式，桌面端 Chrome/Edge 与手机端 Safari/Android 均可一键「添加到主屏幕」获得类原生 App 体验。
- 预置 4 个图标规格（`pwa-192.png` 与 `pwa-512.png`，均同时声明 `any` 与 `maskable` 适配 Android 自适应圆角图标）以及 4 个长按图标快捷方式（`shortcuts`：文章 `/posts`、语阁 `/notes`、时刻 `/moments`、友链 `/friends`）。
- 建议建站时将 `name`、`short_name`、`description`、`theme_color` 修改为与你 `src/config.ts` 一致的站点品牌信息。

### 4.2 Service Worker 缓存策略全解（`public/sw.js`）

`public/sw.js` 在 `public/_headers` 中被强制配置为 `Cache-Control: public, max-age=0, must-revalidate`，确保浏览器每次访问都能第一时间探测到新版 SW。

#### 三大缓存桶与四级路由策略

- **缓存版本常量**：`const CACHE_VERSION = 'quasar-pwa-v5';`（派生出 `quasar-pwa-v5-static`、`quasar-pwa-v5-pages`、`quasar-pwa-v5-runtime` 三个缓存桶；`activate` 阶段自动清理所有不以当前 `CACHE_VERSION` 开头的旧桶）。
- **安装期预缓存（`PRECACHE_URLS`）**：自动预热首页、`/offline`、全部核心栏目页、`/search-index.json`、`/earth-telemetry.json` 及站点图标。
- **严格排除敏感路径（`isBypassedPath`）**：对 `/admin`、`/admin/*`、`/api/admin/*`、`/api/csp-report`、`/mcp`、`/classic*`、`/.well-known/*` 一律直接 `return` 放行，**绝不拦截、绝不缓存任何后台与鉴权数据**。
- **四级精准匹配规则**：
  1. **HTML 页面与 Astro ViewTransitions 拉取（`networkFirstPage`）**：
     - 特别兼容 Astro `ClientRouter` 软切页发出的非 `navigate` 模式 `fetch()`，并对路径末尾斜杠做 `normalizePageUrl` 归一化，查找缓存时开启 `{ ignoreVary: true }` 避免边缘节点 `Vary` 响应头差异导致缓存击穿。
     - **4.5 秒弱网防假死**：当本地已有该页缓存时，网络请求若超过 `4500ms` 自动 `AbortController` 超时并立刻秒开缓存；断网且命中未缓存页面时，自动回退展示 `/offline` 离线页。
  2. **公开动态 API（`/api/*`）**：网络优先 + 离线回退缓存（无缓存返回 `503 {"offline":true}`）。
  3. **Astro 哈希构建包（`/_astro/*`）与本地静态资源**：缓存优先（`cacheFirst`），实现毫秒级二次加载。
  4. **可缓存外链（Google Fonts、jsDelivr KaTeX、unpkg `three-globe` 纹理）**：`staleWhileRevalidate`（先返回缓存、后台静默更新），保证离线时数学公式和 3D 地球依然完整渲染。

#### 发版后如何正确升级缓存版本？

当你大规模修改了站点布局样式、图标或预缓存列表后，只需修改 `public/sw.js` 第 2 行递增版本号：

```js
// public/sw.js
const CACHE_VERSION = 'quasar-pwa-v6'; // 原为 quasar-pwa-v5
```

部署上线后，新访客与回访用户的浏览器会在后台下载新版 `sw.js`，通过 `self.skipWaiting()` + `self.clients.claim()` 立即激活，并在 `activate` 钩子中自动清空 `v5` 旧缓存桶。

### 4.3 断网彩蛋：`/offline` 引力拾星（Orbital Drift）与 36 扇区 AI 领航

即使你现在网络畅通，也可以直接在浏览器地址栏访问 `/offline` 试玩这颗内置彩蛋（源码位于 `src/pages/offline.astro`）：

- **60fps 全屏 Canvas 引力游戏**：玩家操控环绕中心引力核旋转的弧形护盾，接住飞向轨道的星光粒子得分，同时躲避赤红陨尘；每次拾星通过原生 **Web Audio API** 实时合成五声音阶正弦波音效（`pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]`，零外部音频文件依赖）。
- **36 扇区零碰撞自动领航 AI（`computeAutoPilotAngle`）**：
  - 点击界面上的「自动拾星」开关即可交由内置 AI 托管。
  - 算法将 360° 环形轨道等分为 **`SECTORS = 36`** 个离散扇区（每扇区 10°），在每一帧实时预测所有即将过轨的赤红陨尘（`hazards`）与星光（`stars`）的到达时间（`eta`）与落点角度（`predAngle`），按安全裕度 `SAFE_MARGIN = ARC_HALF + 0.34` 强力排斥所有危险扇区，在绝对安全的扇区中寻找引力收益最高的最优角度平滑巡航。

---

## 5. 抗压单文件 `/403` 与极简 `/404` 异常页

### 5.1 零外部子请求的抗 DDoS `/403` 屏蔽页（`src/pages/403.astro`）

当网站遭遇 CC / DDoS 攻击、被 Cloudflare WAF 触发拦截时，普通框架的 403 页面往往会带出一连串 CSS、JS、字体和图标请求，反而把攻击流量放大 5~10 倍！

`src/pages/403.astro` 是专为高并发抗压设计的**极致加固单文件静态页**：
- 显式声明 `export const prerender = true`，构建时固化为纯静态 HTML，不消耗 Worker 动态算力。
- **100% 零外部子请求**：所有 CSS 动画、深浅色 `localStorage` 探测脚本与 SVG 全部 `is:inline` 内联在单一 HTML 文档中，不加载 `BaseLayout`、不加载字体、不加载任何图片或 JS 包。
- **可一键接入 Cloudflare WAF Custom Error Response**：部署后直接打开 `https://blog.example.com/403`，右键查看源代码并复制整个精简 HTML，粘贴到 Cloudflare Dashboard → **Rules → Custom Errors（或 Custom Responses）**，即可让 WAF 拦截页与你的博客黑曜石美学保持 100% 视觉统一。
- 提示语可在 `src/config.ts` 中通过 `SITE_CONFIG.forbiddenMessage` 自定义。

### 5.2 `/404` 轨道迷失页（`src/pages/404.astro`）

- 将迷你版 3D 地球孤岛 `<Earth id="earth-404" mini={true} />` 直接嵌入巨型数字 `4` 与 `4` 中间，构成「4-地球-4」的星际迷航视觉隐喻。
- 点击「返回主页」按钮时，脚本精确读取按钮的屏幕坐标 `(r.left + r.width / 2, r.top + r.height / 2)` 注入 CSS 变量 `--x` / `--y`，触发 `clip-path: circle(150vmax at var(--x) var(--y))` 原点全屏黑幕扩散转场后平滑回到首页。提示文案通过 `SITE_CONFIG.notFoundMessage` 自定义。

---

## 6. 老旧浏览器兼容页（`/classic` & `/ie`）、隐私合规与 `security.txt`

### 6.1 零现代 JS 依赖的经典兼容页（`/classic` 与 `/ie`）

如果你希望二十年前的 Windows XP + IE、电纸书 Kindle 浏览器、极老旧手机或纯文本低配终端依然能体面地阅读你的博客内容，Quasar 专门保留了 `src/pages/classic.astro`（并在 `astro.config.mjs` 中配置了 `'/ie': '/classic'` 短链重定向，且两者均自动排除在 `sitemap.xml` 之外避免分散 SEO 权重）：

- **构建期全量静态直出**：在服务端将全部已发布文章、语阁（前 24 条）、时刻、音乐清单与友链一次性渲染为经典语义化 HTML，不依赖现代 ES Module、WebGL 或 CSS Grid。
- **WebP 头像自动转 JPEG 兼容**：针对不支持 `.webp` 的老旧浏览器，源码自动将 `.webp` 头像地址改写为 Cloudflare Image Resizing 兼容路径 `/cdn-cgi/image/width=160,fit=scale-down,quality=90,format=jpeg,onerror=redirect/...`，老设备也能正常显示清晰头像。

### 6.2 隐私政策页（`/privacy`）与轻量 GDPR Cookie 声明条

- **`src/pages/privacy.astro`**：自动读取 `SITE_CONFIG.title` 与 `SITE_CONFIG.logo`，以清晰透明的四段式结构向访客公开数据边界：
  - 声明全站零广告追踪、不出售访客数据；
  - 逐一列出站点仅使用的三类严格必要存储：Cloudflare 边缘防机器人 Cookie `__cf_bm`、本地偏好 `localStorage`（`theme` 与 `quasar_cookie_notice_ack`）、以及仅站长登录后台时生效的隔离 Cookie `__Host-quasar_admin_session`；
  - 透明列出前端按需请求的外部接口（Google Fonts、带 SRI 的 jsDelivr KaTeX、首页天气挂件的 Open-Meteo / BigDataCloud / ipwho.is）。
- **`src/islands/cookie-notice/CookieNotice.astro`**：
  - 位于页面右下角的轻量非侵入式悬浮条，兼容 Strict Nonce CSP 与深浅色模式切换，监听 `astro:page-load` 在跨页时保持状态同步。
  - 点击「知道了」后仅在浏览器本地写入 `localStorage.setItem('quasar_cookie_notice_ack', '1')`，此后不再打扰，零服务端请求。

### 6.3 RFC 9116 安全漏洞披露文件（`public/.well-known/security.txt`）

安全研究人员在发现站点潜在漏洞时，会优先检查 `/.well-known/security.txt`。Quasar 已在 `public/.well-known/security.txt` 预置了符合 **RFC 9116** 标准的模板：

```text
Contact: https://example.com/about
Expires: 2027-12-31T23:59:59.000Z
Preferred-Languages: zh-CN, en
Canonical: https://example.com/.well-known/security.txt
Policy: https://example.com/about
```

**上线前必做微调**：将上面的 `example.com` 替换为你自己的真实域名（`Contact` 也可写成 `mailto:security@example.com`），并确保 `Expires` 始终处于未来 1~2 年内的有效 ISO 8601 UTC 时间。同时 `public/_headers` 已为 `/.well-known/*` 自动开启 `Access-Control-Allow-Origin: *` 与 1 小时边缘缓存，方便自动化安全扫描器与 AI Agent 随时读取。
