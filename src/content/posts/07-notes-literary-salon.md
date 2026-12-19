---
title: "07 · 星空语阁、洗牌算法与 FLIP 专注阅读完全手册（Notes）"
subtitle: "Astro + Svelte 5 孤岛协同、Fisher-Yates 洗牌、「此刻一语」随机抽签、macOS 吸入式光盘 × 神奇效果卷页与全站搜索联动"
description: "Quasar v2.0.0 官方 Wiki 07：从架构原理到实战 DIY，全面解析语阁（/notes）的组件分工、Markdown 内容 Schema、防孤行排版引擎、Fisher-Yates 原地洗牌、FLIP + 32 段余弦 clip-path 专注阅读面板、/notes/[slug] 静态 SEO 路由与排障清单。"
pubDate: 2026-12-13
category: "核心板块"
tags: ["Notes", "Svelte 5", "FLIP", "clip-path", "GSAP", "Typography", "SEO"]
cover: "/images/wiki/07-notes.webp"
readTime: "16 min read"
draft: false
---

如果说「文章（Posts）」是沉淀体系化长文的书架，「时刻（Moments）」是记录当下碎片的胶片流，那么 **语阁（Notes）** 就是 Quasar 为文字爱好者打造的一座**星空纸媒书房**。它专门用来安放那些曾经击中过你的书摘、歌词、电影对白、诗句与三言两语的批注。

与传统博客按时间倒序僵硬罗列的「摘抄本」不同，语阁在设计上反其道而行之：

- **打破时间暴政**：每次进入 `/notes`，前端会执行原地 Fisher-Yates 洗牌算法，并重新编排印刷体页码（`01`、`02`、`03`…），让旧句与新摘拥有平等的相遇概率。
- **仪式感抽签**：卷首常驻「此刻一语（Featured Epigraph）」聚焦卡，支持一键不重复随机换句，点击即可从当前卡片左缘直接展开赏析卷页。
- **纸媒级排印细节**：动态按需加载 `Noto Serif SC`（400/700/900 三字重），并内置中文/英文双语**防单字孤行引擎（`applyNoOrphanToElement`）**，杜绝段落末尾出现孤零零的单个汉字或英文单词。
- **macOS 级专注卷页**：桌面端点击任意条目时，采用基于 FLIP 测量 + 32 段余弦 S 曲线 `clip-path: polygon(...)` + 3D 透视旋入的「吸入式光盘 × 神奇效果（Slot-Loading macOS Genie）」；移动端自动切换为顺滑的底部轻浮全屏卷页，关闭时精准归位且零滚动位置丢失。
- **SEO 与 SPA 体验兼得**：列表页 `/notes` 为动态直出（`prerender = false`），每条语录同时预渲染为独立静态页 `/notes/[slug]`（`prerender = true`），自带完整 Schema.org `Article` JSON-LD，并与导航栏全站搜索 `/search-index.json` 深度打通。

---

## 1. 整体架构与技术栈选型

语阁板块完美体现了 Quasar v2.0.0「**零多余运行时、按需异构水合**」的孤岛哲学：静态骨架由 Astro 在服务端直出，轻量级分类筛选交给 Svelte 5 Runes，而复杂的 DOM 洗牌、历史栈同步与 60fps 卷页动效则封装在原生 Web Component `<notes-widget>` 中，GSAP 仅在非降级环境需要播放动画时才通过 `loadGsap(false)` 异步按需拉取。

| 层级 | 技术栈 | 核心文件 | 职责说明 |
| :--- | :--- | :--- | :--- |
| **主列表路由** | Astro SSR (`prerender = false`) | `src/pages/notes.astro` | 读取 `notes` 内容集合、动态汇总 `categories`、异步加载 `Noto Serif SC`、渲染 `<notes-widget>` |
| **独立详情路由** | Astro SSG (`prerender = true`) | `src/pages/notes/[slug].astro` | 通过 `getStaticPaths()` 为每条语录生成静态 HTML，注入 Open Graph、`Article` JSON-LD 与 `data-active-slug` |
| **分类筛选孤岛** | Svelte 5 (`$props` / `$state`) | `src/islands/notes/NotesFilter.svelte` | 以 `client:idle` 延迟水合，管理按钮 `active` / `aria-pressed` 状态并派发 `quasar:notes-filter` 自定义事件 |
| **交互调度引擎** | Native Web Component + GSAP 3 | `src/islands/notes/widget.js` | 注册 `<notes-widget>`，统一接管洗牌、抽签、防孤行、Slot-Disc Genie 卷页、`history.pushState` 与搜索深链跳转 |
| **星空与纸媒样式** | 纯 CSS（零 JS 星空） | `src/islands/notes/style.css` | 双层 `radial-gradient` 闪烁星空、深浅双色纸媒排印、`.notes-sheet-overlay` 卷页容器与响应式断点 |
| **全站搜索索引** | Astro 构建期静态生成 | `src/pages/search-index.json.ts` + `src/islands/navbar/search/index-builder.js` | 在构建期扫描 `src/content/notes/*.{md,mdx}`，生成 `type: "语阁"` 的搜索条目 |

### 1.1 `src/islands/notes/` 全组件清单

语阁的全部前端模块都内聚在 `src/islands/notes/` 目录下，做到「一目录自治，删改不伤全局」：

| 文件路径 | 组件/模块名 | 接收 Props / 关键 DOM 钩子 | 功能详解 |
| :--- | :--- | :--- | :--- |
| `src/islands/notes/Header.astro` | `NotesHeader` | `title`, `subtitle`, `tagline?` | 渲染卷首主标题（`h1.main-title`，竖向金属质感渐变字）与副标题，附带 `--stagger: 1` 入场延迟与 `focus-hide` 类 |
| `src/islands/notes/FeaturedQuote.astro` | `FeaturedQuote` | `initialItem` (`id`, `category`, `quote`, `title`, `author`) | 卷首「此刻一语」随机抽签卡片（`#notes-featured-epigraph`）。内置「换一句」旋转按钮（`#featured-shuffle-btn`）与支持键盘 `Enter`/`Space` 触发的 `#featured-quote-trigger` |
| `src/islands/notes/CategoryFilter.astro` | `CategoryFilter` | `categories: string[]` | 轻量级 Astro 包装壳，向 `NotesFilter.svelte` 透传分类数组并挂载 `client:idle` 水合指令 |
| `src/islands/notes/NotesFilter.svelte` | `NotesFilter` | `categories = ['全部']` | Svelte 5 Runes 书签式分类栏（`#category-filter-bar`），底部高亮线采用 `scaleX(0 → 1)` 弹性过渡，无障碍支持 `aria-pressed` |
| `src/islands/notes/NoteItem.astro` | `NoteItem` | `item`, `index`, `focusState?` | 单条语录卡片（`article.note-item`）。左侧为等宽印刷页码 `.folio-num`（`01` 起），中间展示分类标签、金句与出处，右侧为「品读」箭头；底部隐藏 `.book-article` 承载服务端编译好的 Markdown 正文 HTML |
| `src/islands/notes/widget.js` | `NotesWidget` | 自定义元素 `<notes-widget>`、`data-active-slug` | 全页面交互中枢（约 896 行），完整实现防孤行、洗牌、抽签动画、macOS 卷页形变、移动端底部抽屉、History API 与搜索跳转 |
| `src/islands/notes/style.css` | 全局孤岛样式 | `.notes-viewport`, `.notes-starry-backdrop`, `.notes-sheet-overlay` | 控制纯 CSS 双频闪烁星空、书房排版比例（`max-width: 820px`）、深浅双色变量与降级模式样式 |

### 1.2 中文字体按需异步加载与顶栏状态联动

`Noto Serif SC` 三个字重（400、700、900）的切片体积不小，如果直接写死在全局 `<head>` 中会拖慢首页和文章页的 LCP。因此，`src/pages/notes.astro` 与 `src/pages/notes/[slug].astro` 在 `<Fragment slot="head">` 中内置了一段精巧的内联加载脚本：

1. **幂等防重**：通过 `window.__quasarSerifFontLoaded` 标记保证整个会话内只插入一次 `<link rel="stylesheet">`，哪怕通过 View Transitions 反复进出 `/notes` 也不会重复请求。
2. **顶栏微光反馈**：调用 `document.fonts.check('900 16px "Noto Serif SC"')` 检测字体是否已在本地缓存；若未就绪，自动给顶栏 `#quasar-navbar-element` 加上 `is-font-loading` 类，提示访客宋体正在铺陈。
3. **8 秒熔断保护**：内置 `setTimeout(..., 8000)` 安全定时器，即便 Google Fonts 在弱网或受限网络下超时，也能准时撤掉加载状态，绝不让顶栏卡在加载态。
4. **无 JS 兜底**：附带 `<noscript><link rel="stylesheet" href={serifFontHref} /></noscript>`，保障极端环境下的可读性。

---

## 2. 内容创作指南：`src/content/notes/*.md` Schema 与范例

语阁的内容存放在 `src/content/notes/` 目录下，每条语录对应一个独立的 `.md` 文件。文件名（不含后缀）会自动成为该条语录的 `entry.id`，并直接映射为独立路由 `/notes/<文件名>`。

### 2.1 Frontmatter 字段完整说明

| 字段名 | 类型 | 必填 | 默认值 / 兜底逻辑 | 展示位置与特殊规则 |
| :--- | :--- | :---: | :--- | :--- |
| `title` | `string` | 否 | 缺省时列表与抽签区不显示书名号；详情页标题回退为 `quote` 或 `slug` | 作品名/书名/歌名/片名，渲染时自动包裹中文书名号 `《...》`。**特殊技巧**：若语录无出处作品，可留空或显式写 `title: "N/A"`，组件会自动隐藏 `《》` 与分隔点 `·` |
| `author` | `string` | 否 | 留空时不渲染作者节点；JSON-LD 作者回退为 `SITE_CONFIG.logo` | 原作者、歌手、导演、角色名或出处人名。当同时存在有效 `title` 时自动前置间隔点 `·` |
| `quote` | `string` | 否 | 留空时回退展示 `title` | 语录核心金句，高亮显示在目录卡片、「此刻一语」抽签区、卷页顶部以及详情页 SEO `description` 中 |
| `category` | `string` | 否 | 列表卡片显示 `摘录`，`data-category` 为 `未分类` | 自动聚合生成顶部分类筛选栏按钮（如「设计」「随笔」「歌词」「电影」「书摘」「诗句」「工程」） |
| `subtitle` | `string` | 否 | 无 | 可选副标题，仅在 `quote` 与正文均为空时作为 `/notes/[slug]` 的 SEO 描述兜底 |
| `description` | `string` | 否 | 无 | 可选自定义摘要，仅在未填写 `quote` 时优先用于 `/notes/[slug]` 的 `<meta name="description">` |
| `slug` | `string` | 否 | 文件名 | 若设置则覆盖全站搜索索引 `/search-index.json` 中的 `cleanSlug`（建议直接通过规范的英文/拼音文件名控制路由，避免前后端 slug 不一致） |

> **命名建议**：推荐采用「两位序号 + 英文关键词」或纯英文短横线命名，例如 `01-simplicity.md`、`cosmos-pale-blue-dot.md`、`film-interstellar-love.md`。避免在文件名中使用空格、`#`、`?` 或生僻符号，确保分享链接 `/notes/film-interstellar-love` 简洁美观且不易被社交平台截断。

### 2.2 四类高频场景复制即用模板

#### 场景一：经典书摘与哲思批注

```markdown
---
title: "小王子"
author: "Antoine de Saint-Exupéry"
quote: "完美不是无以复加，而是无可删减。"
category: "书摘"
---

这句话常被引用在工业设计与软件架构领域。真正的克制并非「少做一点」，而是反复推敲每一处冗余之后，留下的每一像素与每一行代码都承担着不可替代的职责。

在 Quasar 的界面设计里，从导航栏的毛玻璃层次到语阁的留白比例，本质上都是在做减法：把舞台还给文字本身，让读者的视线自然落到句子上。
```

#### 场景二：歌词摘录与听歌随笔

```markdown
---
title: "晴天"
author: "周杰伦"
quote: "故事的小黄花，从出生那年就飘着。"
category: "歌词"
---

前奏的木吉他分解和弦一响起，几乎不需要任何铺垫，夏末放学后的操场与走廊微风就会瞬间涌回记忆里。

有些旋律的魔力不在于技巧有多复杂，而在于它把一段共同的青春封存进了简单的和弦走向里，隔着十几年再按播放键，气味与光线依然完整无损。
```

#### 场景三：电影对白与影评短札

```markdown
---
title: "星际穿越"
author: "Christopher Nolan"
quote: "不要温和地走进那个良夜，老年应当在日暮时燃烧咆哮。"
category: "电影"
---

狄兰·托马斯的这首诗在《星际穿越》中被反复吟诵，成了人类在绝境中对抗熵增与遗忘的战歌。

当飞船掠过土星光环、在漆黑宇宙中显得微不足道时，支撑宇航员继续向未知深空航行的，恰恰是这股近乎固执的倔强。
```

#### 场景四：无特定作品名的个人随感（演示 `N/A` 隐藏书名号）

```markdown
---
title: "N/A"
author: "Quasar 笔记"
quote: "把每一处看不见的加载延迟都打磨干净，优雅的动画才真正拥有重量。"
category: "工程"
---

用户往往说不出一个网站为什么「用起来很顺手」，但身体会诚实地感知到掉帧、布局抖动（CLS）和字体闪烁（FOUT）。

从 3D 地球的零黑球着色器到语阁的异步宋体加载，性能工程从来不是视觉设计的对立面，而是美学得以成立的地基。
```

> **提示**：当 `title` 设为 `"N/A"`（不区分大小写）或完全省略时，`NoteItem.astro`、`FeaturedQuote.astro` 以及 `widget.js` 内的 `populateSheet()` 都会将 `hasWorkTitle` 判定为 `false`，页面上只会优雅地呈现 `—— Quasar 笔记`，绝不会出现突兀的 `《N/A》`。

---

## 3. 核心算法与交互机制深潜

语阁看似克制平静，实则在 `src/islands/notes/widget.js` 中藏着四套精雕细琢的前端工程机制。理解它们，你就能随心所欲地二次定制交互体验。

### 3.1 Fisher-Yates 原地洗牌与页码重排

在 `NotesWidget.connectedCallback()` 中，引擎会首先检查当前容器是否存在 `data-active-slug` 属性：

- **访问 `/notes`（无 `data-active-slug`）**：且列表条目数 `> 1` 时，立即调用 `shuffleListItems()`。
- **直接访问 `/notes/[slug]`（存在 `data-active-slug`）**：跳过洗牌，保留服务端静态渲染顺序，确保直接打开专注阅读页时背景目录稳定不跳动。

洗牌核心实现位于 `src/islands/notes/widget.js` 第 254–269 行：

```js
shuffleListItems = () => {
  if (!this.listEl || this.items.length <= 1) return;
  // 标准 Knuth / Fisher-Yates 原地等概率洗牌（O(n) 时间复杂度）
  for (let i = this.items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
  }
  // 使用 DocumentFragment 一次性批量重排 DOM，避免多次回流
  const frag = document.createDocumentFragment();
  this.items.forEach((item, idx) => {
    item.dataset.index = String(idx);
    item.style.setProperty('--stagger', String(idx + 3));
    const folio = item.querySelector('.folio-num');
    if (folio) folio.textContent = String(idx + 1).padStart(2, '0');
    frag.appendChild(item);
  });
  this.listEl.appendChild(frag);
};
```

这套实现有三个容易被忽略的工程亮点：
1. **严格等概率**：相比 `Array.prototype.sort(() => Math.random() - 0.5)` 在不同 JS 引擎下的分布偏差，Fisher-Yates 保证了每一种排列组合的概率严格相等。
2. **单次回流**：所有节点先挂载到离屏 `DocumentFragment`，最后一次 `appendChild(frag)` 提交浏览器，哪怕语阁收录了 200 条语录也能在 1ms 内完成重排。
3. **印刷页码与入场延迟同步刷新**：洗牌后会重新计算 `folio-num`（`01`、`02`…）与 CSS 变量 `--stagger`（从 `3` 开始递增，紧接在 Header 的 `1`、FeaturedQuote 的 `1.5` 和 CategoryFilter 的 `2` 之后），保证视觉入场波浪永远自上而下顺滑流动。

### 3.2 「此刻一语」随机抽签与无重复切换

`FeaturedQuote.astro` 在服务端先以 `noteItems[0]` 完成首屏 SSR 占位（保证零 CLS 布局偏移），客户端 `initFeaturedQuote()` 挂载后立即调用 `pickRandomFeatured(false)` 静默替换为随机一句。

点击右上角「换一句」按钮（`#featured-shuffle-btn`）时：
1. **防连抽重复**：当条目数 `> 1` 时，自动过滤掉 `el.dataset.id === this.currentFeaturedId`，保证每次点击必然换到新句子。
2. **图标旋动与文字错落换幕**：按钮加上 `is-spinning` 类（420ms 后移除）；在非降级模式下，按需加载 GSAP 将 `[textEl, titleEl, authorEl]` 向上轻微淡出（`y: -6, opacity: 0, duration: 0.2`），在 `onComplete` 回调中更新文本并执行防孤行处理，再从下方浮现（`y: 8 → 0, duration: 0.38, ease: 'power3.out'`）。
3. **原位展开赏析**：点击 `.epigraph-body`（或聚焦后按 `Enter` / 空格键），会携带 `originEl = trigger` 调用 `enterFocus(target, true, trigger)`，让专注阅读卷页直接从「此刻一语」卡片左侧书脊滑出。

### 3.3 中英双语防孤行排版引擎（`applyNoOrphanToElement`）

中文排印最忌讳段尾最后一个字掉到下一行形成「孤字」（Widow/Orphan），英文同样忌讳末尾孤词。Quasar 在 `widget.js` 第 28–61 行实现了一个零依赖的轻量级防孤行处理器：

- **正则剥离尾标点**：先将句末连续的中英文标点（如 `，。！？；：、”’）》」』…—.,!?;:'")]`）与正文分离。
- **英文双词绑定**：若匹配到英文词尾（`/^(.*\s)(\S+\s+[A-Za-z0-9'’-]+)$/`），将最后两个单词连同标点包裹进 `<span class="no-orphan">`（CSS 中设置 `white-space: nowrap`）。
- **中文双字绑定**：否则通过 `Array.from(stem)` 按 Unicode 码点安全切分（不截断 Emoji 或代理对字符），将最后两个汉字连同标点绑定在一起；若总字数 `<= 2` 则跳过处理。
- **覆盖范围**：自动作用于目录页每条 `.item-quote`、「此刻一语」的 `#featured-quote-text`，以及专注阅读卷页里的 `.sheet-quote` 和每一段 `.sheet-article p`。

### 3.4 macOS 吸入式光盘 × 神奇效果卷页（FLIP + 32 段 `clip-path`）

这是语阁最具辨识度的交互灵魂。当你点击任意一条语录卡片时，引擎并不是生硬地弹出一个居中模态框，而是模拟了一张精美书页从卡片左侧**竖直书脊槽口（Slot）**被流畅吐出并舒展的物理过程：

1. **First（锚点测量 `measureOriginSpine`）**：
   - 计算被点击卡片 `.item-trigger`（或「此刻一语」`.epigraph-body`）在视口中的 `getBoundingClientRect()`。
   - 提取左侧书脊槽口的精确视口坐标：`slitX = r.left`，`slitTop = r.top + inset`（普通列表卡片内缩 `28px`，抽签卡为 `0`），并同步将发光槽口线 `.notes-sheet-slot` 定位到该处。
   - 若卡片滚出视口外（如通过浏览器前进/后退触发），自动回退到上次快照 `lastSpineSnapshot` 或视口垂直中心。
2. **Last（终态量测 `computeSlotMetrics`）**：
   - 将正文内容注入 `#notes-sheet-overlay` 内的 `.sheet-inner`，先清空 `transform` 与 `clipPath` 测出终态面板的 `L, T, W, H` 与中心纵坐标 `panelCenterY`。
3. **Invert & Play（每帧实时几何形变 `applySlotDiscGenieFrame`）**：
   - **视口级硬裁剪防穿模**：外层 `.notes-sheet-clip` 施加 `clip-path: inset(0px 0px 0px ${slitX}px)`，确保面板在 3D 旋转过程中左侧绝不越过书脊线泄露 1 像素。
   - **空间纵深与位移动力学**：容器 `.notes-sheet-wrap` 同步执行 `translate3d(moveX, moveY, 0) perspective(1500px) rotateY(rotY)`，其中展开使用 `easeOutQuint(p)` 模拟 Apple AppKit 优雅减速，收起使用 `easeInOutCubic(p)`，`rotateY` 从 `7.5deg` 随 `smootherstep(p)` 柔和归零。
   - **两段式 32 段余弦 S 曲线**：展开前 14% 保持槽口高度平缓滑出（消除尖锐折角），随后通过 `bloomStage` 与 `detachedOpen` 驱动 `SEGMENTS = 32` 组上下边界点，以钟形余弦曲线 `bell = 0.5 - 0.5 * Math.cos(Math.PI * u)` 生成平滑的多边形 `clip-path: polygon(...)`，并在四角手工插入多点圆弧切角（`r = Math.min(9, visibleW * 0.14)`），最终在 `p >= 0.999` 时移除 `clipPath` 与原生 `10px` 圆角无缝交接。
   - **逐节点错落落墨**：卷页展开至 `0.26s` 后，依次对 `.sheet-header` → `.sheet-quote` → `.sheet-meta` → `.sheet-divider`（`scaleX: 0 → 1`）→ 正文段落（`stagger: 0.055s`）→ `.sheet-footer` 播放细腻的浮现动画。
4. **滚动位置零丢失与历史栈闭环**：
   - 打开卷页时，底层列表**不销毁、不重排**，仅在 `document.body.style.overflow = 'hidden'` 下锁定背景滚动，同时执行 `history.pushState(null, '', '/notes/' + encodeURIComponent(noteId))` 更新地址栏。
   - 点击遮罩、右上角关闭按钮、底部「返回语阁目录」或按下 `Escape` 键时，反向播放 `0.48s` 吸入动画，在 `finishClose()` 中解除 `overflow` 锁定并把 URL 恢复为 `/notes`。底层列表的 `window.scrollY` 自始至终原封不动，彻底避免了传统 FLIP 折叠列表方案容易引发的滚动跳变。
   - 同时监听 `window.addEventListener('popstate', ...)`，支持浏览器原生前进/后退按钮无缝开合卷页。

### 3.5 移动端与性能降级自适应策略

- **移动端（`max-width: 768px`）**：`isMobileViewport()` 命中时自动跳过窄屏下局促的横向光盘形变，改用从底部轻浮升起的全屏阅读抽屉（`y: 42 → 0, scale: 0.982 → 1, duration: 0.42s`）配合错落落墨动效，关闭时平滑下沉退出。
- **降级与减少动态效果模式**：当 `html.perf-degraded` 存在或系统开启 `prefers-reduced-motion: reduce` 时，`isDegraded()` 返回 `true`，卷页跳过 GSAP 动画直接一步到位开合，确保低性能设备与晕动症用户同样拥有干脆利落的阅读体验。

---

## 4. `/notes/[slug]` SEO 独立路由与全站搜索打通

许多单页弹窗式语录页最大的痛点是「无法直接分享某一条句子」且「搜索引擎抓不到正文」。Quasar 通过**双路由同构渲染**完美化解了这个矛盾：

### 4.1 静态预渲染与结构化数据（`src/pages/notes/[slug].astro`）

- 在 `astro build` 构建期，`getStaticPaths()` 会遍历 `src/content/notes/` 下的全部文件，为每一条语录生成独立的静态 HTML（`export const prerender = true`）。
- 页面自动清洗 Markdown 源码（`extractCleanText` 剥离代码块、HTML 标签、图片与链接语法），按以下优先级拼接 160 字符以内的 SEO 描述：
  - 若填写了 `quote`：`“${quote}” —— ${author}。${cleanBody}`
  - 否则按 `description` → `subtitle` → `cleanBody` → `NOTES_CONFIG.subtitle` 依次兜底。
- 自动向 `<BaseLayout type="article">` 注入标准 Schema.org `Article` JSON-LD，包含 `headline`、`description`、`url`、`inLanguage: 'zh-CN'`、`articleSection`（对应 `category`）、`author` 与 `publisher`。
- `<notes-widget>` 携带 `data-active-slug={slug}`。访客通过外部链接直接打开 `/notes/01-simplicity` 时，`checkJumpTarget()` 会识别 `datasetSlug`，以 `immediate = true` 无闪烁直接展开该条语录的专注卷页；关闭后平滑退回完整的语阁目录。

### 4.2 与全站搜索（`/search-index.json`）的联动链路

打开 `src/islands/navbar/search/index-builder.js` 可以看到，构建期索引生成器会自动扫描 `/src/content/**/*.{md,mdx}`：

1. 将 `src/content/notes/*.md` 自动归类为 `type: "语阁"`。
2. 生成标准跳转链接 `url: "/notes/<cleanSlug>"` 与 `rawId`。
3. 索引 `title`、`content`（清洗后的正文 + `subtitle` / `description`）与 `tags`。
4. 当访客在顶栏搜索框命中某条语录时：
   - 若当前已在 `/notes` 页面，搜索组件可直接派发 `quasar:moment-jump` 事件（`detail: { key }`），`<notes-widget>` 监听到后立即调用 `handleJump(key, false)` 丝滑展开对应卷页；
   - 若从其他页面跳转而来，则通过 `sessionStorage.setItem('quasar_jump_key', ...)` 或直达 `/notes/[slug]` 触发 `checkJumpTarget()` 自动定位展开。

---

## 5. `NOTES_CONFIG` 配置与深度 DIY 指南

### 5.1 修改语阁卷首文案（`src/config.ts`）

打开 `src/config.ts`，找到 `NOTES_CONFIG`：

```ts
// 语阁（Notes）页头部文案
export const NOTES_CONFIG = {
  title: 'Quasar Notes',
  subtitle: '在星海般散落的句读之间，安放每一次灵光与共鸣。',
};
```

你可以直接替换为自己的中文书房名号，例如：

```ts
export const NOTES_CONFIG = {
  title: '星海语阁',
  subtitle: '收藏那些在深夜亮起微光的诗句、对白、歌词与只言片语。',
};
```

### 5.2 DIY 1：自定义分类顺序或固定展示顺序（关闭随机洗牌）

- **想关闭每次进页的随机洗牌，改为严格按文件名排序？**
  打开 `src/islands/notes/widget.js`，注释掉第 192–194 行的洗牌调用即可：

```js
// const activeSlug = this.getAttribute('data-active-slug');
// if (!activeSlug && this.items.length > 1) {
//   this.shuffleListItems();
// }
```

- **想自定义顶部分类标签的固定排列顺序？**
  默认情况下，`src/pages/notes.astro` 通过 `Set` 按文件读取顺序收集 `categories`。你可以将其改为自定义优先排序：

```ts
const preferredOrder = ['书摘', '诗句', '歌词', '电影', '设计', '工程', '随笔'];
const sortedCats = Array.from(catSet).sort((a, b) => {
  const ia = preferredOrder.indexOf(a);
  const ib = preferredOrder.indexOf(b);
  if (ia === -1 && ib === -1) return a.localeCompare(b, 'zh-CN');
  if (ia === -1) return 1;
  if (ib === -1) return -1;
  return ia - ib;
});
categories = ['全部', ...sortedCats];
```

### 5.3 DIY 2：定制星空幕布色温与书房阅读宽度

在 `src/islands/notes/style.css` 中，你可以轻松调整视觉氛围：

1. **调整书房阅读宽度**：修改 `.notes-container` 的 `max-width`（默认 `820px`）。偏爱更紧凑的古典纸书单栏感可设为 `720px`；内容较长可放宽至 `900px`。
2. **调整星空光晕色温**：修改 `.notes-starry-backdrop` 的顶部径向渐变色（默认采用 Quasar 皇家蓝 `rgba(1, 94, 251, 0.16)`）：

```css
/* 替换为暖金琥珀星云氛围 */
.notes-starry-backdrop {
  background:
    radial-gradient(ellipse 85% 50% at 50% -5%, rgba(217, 155, 67, 0.14) 0%, rgba(28, 20, 12, 0.12) 45%, transparent 78%),
    radial-gradient(ellipse 55% 38% at 85% 18%, rgba(245, 198, 120, 0.08) 0%, transparent 70%);
}
```

3. **替换自托管宋体字体**：若面向国内网络环境希望免去 Google Fonts 请求，可将 `src/pages/notes.astro` 与 `src/pages/notes/[slug].astro` 中的 `serifFontHref` 替换为国内镜像或自己托管在 R2 上的分片字体 CSS 地址（记得在 `/admin` CSP 白名单中放行对应字体源，或直接使用同源 `/fonts/...`）。

### 5.4 DIY 3：在 Svelte 分类栏中显示每个分类的条目数量

如果你希望分类按钮显示成 `全部 (12)`、`书摘 (5)`，只需在 `src/pages/notes.astro` 统计各分类计数并传入 `CategoryFilter`，再微调 `src/islands/notes/NotesFilter.svelte` 的按钮模板即可。因为 `widget.js` 筛选时依赖的是 `btn.dataset.filter` 而非按钮文本，所以加上数量角标后完全不破坏现有筛选逻辑。

---

## 6. 常见问题与排障清单（Troubleshooting）

| 现象 | 根因排查 | 解决方案 |
| :--- | :--- | :--- |
| **新增的 `.md` 文件在 `/notes` 没显示** | 文件未放在 `src/content/notes/` 下，或 Frontmatter YAML 语法报错（如中文冒号、未转义的双引号） | 运行 `npm run dev` 查看终端 `[Notes DEV] 文件 ... 解析异常` 日志；若金句内包含双引号 `"`，外层改用单引号 `'` 或用 `\"` 转义 |
| **卡片上出现了奇怪的 `《N/A》` 或重复标题** | 填写了 `title: "暂无"` 等自定义占位词，而组件仅对空字符串和 `"N/A"` 隐藏书名号 | 无出处作品时请直接省略 `title` 字段，或严格写作 `title: "N/A"` |
| **点击卡片直接整页刷新跳转，没有播放卷页动画** | 按住了 `Ctrl`/`Cmd`/`Shift` 点击（组件刻意保留了新标签页打开的原生快捷键行为），或 `<script src="../islands/notes/widget.js">` 未加载成功 | 确认是普通左键单击；打开浏览器控制台检查是否有 CSP 拦截或脚本报错 |
| **卷页展开没有 3D 神奇效果，而是瞬间弹出** | 当前触发了性能降级模式（`html.perf-degraded`）或操作系统开启了「减弱动态效果（`prefers-reduced-motion: reduce`）」 | 检查顶栏性能模式开关是否被设为静默/低动效模式，或检查系统辅助功能设置 |
| **字体一直是黑体，没有变成宋体** | 网络无法直连 `fonts.googleapis.com`，8 秒超时熔断后回退到了系统字体栈 | 将 `serifFontHref` 更换为国内可访问的字体 CDN，或把精简子集后的 `.woff2` 放入 `public/fonts/` 同源加载 |
| **直接访问 `/notes/中文文件名` 偶尔 404** | 不同托管平台对 URL 编码后的非 ASCII 静态文件路径处理不一致 | 统一使用纯英文小写与短横线命名 `src/content/notes/` 下的文件（如 `04-zen-design.md`） |
