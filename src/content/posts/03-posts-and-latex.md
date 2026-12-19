---
title: "03 · 文章系统、全站 DIY 视觉定制与 LaTeX 数学排版全书"
subtitle: "Posts 孤岛全组件剖析、SolidJS 全站搜索与 RSS、Markdown 与 Frontmatter 规范、KaTeX 数学排版实景演示及全站 DIY 视觉定制手册"
description: "Quasar v2.0.0 官方 Wiki 03：深入拆解文章系统（/posts）全部组件、0ms 卡片展开引擎、SolidJS 实时模糊搜索与 RSS 聚合，提供完整 Markdown 写作规范、KaTeX 公式实景演示，以及覆盖 SITE_CONFIG、NAVBAR_CONFIG、液态毛玻璃与 SEO 验证文件的全站 DIY 视觉定制手册。"
pubDate: 2026-12-17
category: "核心板块"
tags: ["Posts", "Svelte", "SolidJS", "LaTeX", "KaTeX", "DIY", "SEO", "LiquidGlass"]
cover: "/images/wiki/03-posts.webp"
readTime: "26 min read"
draft: false
---

**文章（Posts）** 是博客的长文主阵地，而**视觉与品牌定制**决定了你的站点是「千篇一律的模板」还是「独一无二的数字星球」。

本章分为四大核心篇章：第一部分彻底拆解 `/posts` 文章系统、SolidJS 全站搜索与 RSS 订阅的底层源码；第二部分给出 Markdown 写作、Frontmatter 字段、封面规格与代码块/灯箱的工程规范；第三部分提供可直接渲染验收的 **LaTeX / KaTeX 出版级数学与物理公式实景展台**；第四部分是一份逐字段精讲的 **全站 DIY 视觉定制手册**，覆盖品牌图标、主题色透传、导航栏增删、液态毛玻璃 CSS 参数、字体替换与站长 SEO 验证文件。

---

## 一、文章系统架构与全部核心组件拆解

Quasar 的文章系统分布在 **页面路由层**、**孤岛交互层（`src/islands/posts/`）** 与 **全站检索/订阅层** 三个平面中，既保证静态 HTML 的秒开速度，又实现了接近原生客户端的丝滑转场。

### 1. 页面路由层

- **文章列表页（`src/pages/posts.astro`）**：
  - 使用 `export const prerender = false;`（纯 SSG 模式下自动静态化），通过 `getCollection('posts')` 加载 `src/content/posts/` 下全部文档。
  - 按 `pubDate` 时间戳降序排列，提取去重后的 `categories = ['All', ...new Set(postsData.map(p => p.category))]`。
  - 计算 `SITE_CONFIG.themeColor` 的 RGB 三元组（如 `#015EFB` → `1, 94, 251`），通过内联 `style="--themeColor: ...; --themeColorRgb: ...;"` 透传给整个视口与外部 CSS 文件。
- **文章正文详情页（`src/pages/posts/[...slug].astro`）**：
  - 声明 `export const prerender = true;`，构建期预渲染每一篇 Markdown 正文，零服务端渲染开销。
  - 调用 Astro 7 的 `const { Content, headings } = await render(post);` 获取渲染正文与标题大纲，自动向 `<BaseLayout type="article">` 注入 `BlogPosting` JSON-LD 结构化数据与 Open Graph / Twitter Card 元信息。
  - 通过 `<link slot="head" ...>` 按需加载带 SRI 完整性校验的 `katex@0.16.21/dist/katex.min.css`，非文章页面完全不加载 KaTeX 样式表。

### 2. `src/islands/posts/` 全部组件与引擎解析

| 文件路径 | 技术栈 | 核心职责与实现细节 |
| :--- | :--- | :--- |
| `PostCard.astro` | Astro 静态组件 | 渲染列表页单张文章卡片，写入 `data-category`、`data-post-slug`、`data-post-tags` 三个数据属性供筛选与转场引擎读取；封面区锁定 `aspect-ratio: 16 / 9` 与 `loading="lazy"`；无封面文章自动切换紧凑顶部元信息布局。 |
| `PostsFilter.svelte` | **Svelte 5 Runes** (`client:idle`) | 使用 `$props()` 与 `$state()` 管理当前选中分类，零虚拟 DOM 开销。切换分类时若检测到 `window.gsap` 且未处于 `perf-degraded` 低性能模式，触发平滑的 `opacity` + `y: 10 → 0`（0.26s `power2.out`）显隐动画；降级模式下瞬间切换 `display`。 |
| `PostSidebar.astro` | Astro 静态组件 | 桌面端左侧吸顶状态栏（`position: sticky; top: 5.5rem`）与移动端底部悬浮目录抽屉（Drawer Modal）。包含返回链接、分类胶囊、发布日期、阅读时长、`#tags`、按 `depth` 自动缩进的动态目录（TOC）、最近 5 篇推荐文章，以及底部 **8 种内置知识共享（CC）+ 保留所有权利 + CUSTOM 版权协议卡片**（由 `SITE_CONFIG.license` 控制）。 |
| `detail-engine.js` | 原生 ES Module | 挂载于 `astro:page-load`，一次性完成 6 项阅读增强：(1) `IntersectionObserver`（`rootMargin: '-80px 0px -60% 0px'`）同步高亮桌面与移动端目录项；(2) 为 `.markdown-body img` 自动绑定 `cursor: zoom-in` 与全局 Lightbox 灯箱队列；(3) 移动端目录抽屉开关；(4) 自动为 GFM 任务复选框补齐 `aria-label` 无障碍标签；(5) 自动用 `.md-table-wrap` + `.md-table-scroll` 包裹宽表格并动态计算左右边缘渐隐提示（`can-scroll-left` / `can-scroll-right`）；(6) 自动为每个代码块注入顶栏语言标识与「复制 / 已复制」按钮。 |
| `morph-engine.js` | 原生 ES Module + Astro `navigate` | **0ms 卡片拉伸无缝展开转场引擎**。点击列表卡片瞬间（0ms），直接用卡片上的元数据合成目标尺寸容器（缓动曲线 `cubic-bezier(0.32, 0.72, 0, 1)`，展开 420ms / 返回 360ms），并绘制与正文对齐的灰线骨架屏；页面就绪后骨架柔和淡出（120ms），正文墨韵浮现。自动尊重 `perf-degraded` 与系统 `prefers-reduced-motion: reduce`。 |

### 3. SolidJS 全站实时搜索与 `/search-index.json`

导航栏右上角与快捷键唤起的搜索弹窗并非粗糙的 `innerHTML` 拼接，而是由构建期索引与 **SolidJS 细粒度响应式群岛**共同驱动：

1. **构建期索引生成（`src/pages/search-index.json.ts` + `src/islands/navbar/search/index-builder.js`）**：
   - `prerender = true`，构建期通过 Vite `import.meta.glob` 扫描 `/src/content/**/*.{md,mdx}` 与 `/src/pages/**/*.{md,mdx}`，自动排除友链与相册，剥离 Frontmatter、HTML 标签、代码块与 Markdown 符号，输出包含 `title`、`url`、`type`（文章 / 音乐 / 时刻 / 语阁）、`tags`、`content`、`description` 的纯 JSON 索引（`Cache-Control: public, max-age=3600, stale-while-revalidate=86400`）。
2. **SolidJS 零 VDOM 渲染与相关性打分（`src/islands/navbar/search/SearchResults.solid.tsx`）**：
   - 使用 `createSignal` 管理 `query`、`items`、`selectedIndex`，通过 `createMemo` 实时计算得分并取 Top 12：
     - 标题完全匹配：`+120` 分
     - 标题前缀匹配：`+90` 分
     - 标题包含关键词：`+60` 分
     - 分类/板块名匹配：`+25` 分
     - 正文内容匹配：`+20` 分
   - 自动截取关键词前后文片段（前 24 字符 + 后 48 字符），通过自定义事件 `quasar:solid-search-query`、`quasar:solid-search-nav` 与 `quasar:search-select` 与键盘上下箭头、回车跳转无缝联动，彻底杜绝 XSS 注入风险。

### 4. 全站聚合 RSS 订阅源（`src/pages/rss.xml.ts`）

访问 `/rss.xml` 会返回符合 RSS 2.0 与 Atom `rel="self"` 规范的静态 XML 文件（`prerender = true`）。与普通博客仅输出文章不同，Quasar 的 RSS 引擎会并行抓取并按时间倒序聚合三大内容集合：
- **文章（`posts`）** → `/posts/<slug>`
- **语阁（`notes`）** → `/notes/<slug>`（标题自动追加 `· 语阁`）
- **时刻（`moments`）** → `/moments/<slug>`（标题自动追加 `· 时刻`，摘要截取前 240 字符）

同时 `BaseLayout.astro` 已在 `<head>` 注入 `<link rel="alternate" type="application/rss+xml" title={SITE_CONFIG.title} href="/rss.xml" />`，主流 RSS 阅读器（Follow、Reeder、Inoreader、NetNewsWire）输入你的主域名即可自动发现订阅源。

---

## 二、Markdown 写作规范、Frontmatter 字段与排版能力

### 1. 文件命名与 Content Collections

所有长文均存放在 `src/content/posts/` 目录下，支持 `.md`（推荐使用小写英文短横线命名，如 `2026-astro-islands-guide.md`，文件名将直接作为 URL 的 `<slug>`，即 `/posts/2026-astro-islands-guide`）。

Astro 7 开箱即自动发现 `src/content/posts/` 集合；如果你希望在团队协作或大规模写作时启用**构建期严格 Zod 强类型校验**（缺必填字段直接报错），可在项目 `src/content.config.ts` 中添加以下可选 Schema 定义：

```ts
// src/content.config.ts（可选：启用构建期 Zod 强类型校验）
import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    description: z.string().optional(),
    pubDate: z.coerce.date(),
    category: z.string().default('Uncategorized'),
    tags: z.array(z.string()).default([]),
    cover: z.string().optional(),
    readTime: z.string().default('5 min read'),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };
```

### 2. 文章 Frontmatter 完整字段参考

```yaml
---
title: "用 Astro 7 与 Cloudflare Workers 打造毫秒级独立博客"
subtitle: "从孤岛架构拆解到 R2 边缘缓存实战"
description: "摘要文案，将同时用于文章列表卡片预览、SEO Meta Description、Open Graph 分享卡片与 RSS 摘要。"
pubDate: 2026-12-17
category: "工程架构"
tags: ["Astro", "Cloudflare", "WebPerf"]
cover: "/images/posts/astro-workers-cover.webp"
readTime: "12 min read"
draft: false
---
```

| 字段名 | 类型 | 是否推荐 | 作用与回退逻辑 |
| :--- | :--- | :--- | :--- |
| `title` | `string` | **必填** | 文章主标题，同时用于 `<title>`、`<h1>`、JSON-LD `headline` 与搜索权重最高字段。 |
| `pubDate` | `YYYY-MM-DD` | **必填** | 发布日期，决定列表页与 RSS 的倒序排列；缺失时默认取当前日期（详情页回退 `2026-01-01`）。 |
| `category` | `string` | 推荐 | 归属分类，直接生成列表页顶部的 Svelte 5 筛选胶囊；留空则取 `tags[0]`，再无则显示 `Uncategorized`。 |
| `subtitle` | `string` | 推荐 | 副标题，显示在正文大标题下方，也会作为 `description` 缺失时的回退摘要。 |
| `description` | `string` | 推荐 | 精炼摘要（建议 60–140 字），`BaseLayout.astro` 会自动清洗 HTML 并截断至 160 字符以符合 SEO 规范。 |
| `tags` | `string[]` | 推荐 | 渲染在详情页左侧栏元信息卡片底部（`#Tag`），同时写入搜索索引。 |
| `cover` | `string` | 推荐 | 封面图路径（推荐放 `public/images/...`，写 `/images/...` 以便 R2 自动同步重写）。 |
| `readTime` | `string` | 可选 | 阅读预计耗时，如 `"10 min read"` 或 `"约 8 分钟"`，默认 `"5 min read"`。 |
| `draft` | `boolean` | 可选 | 标记草稿状态。 |

### 3. 封面图规格、Shiki 代码块与 Lightbox 灯箱集成

- **封面图最佳规格**：卡片封面容器锁定 `aspect-ratio: 16 / 9`（`object-fit: cover`）。推荐使用 **1600×900 或 1280×720 的 WebP 格式**，单张体积控制在 80–200 KB；无封面文章完全合法，卡片会自动隐藏封面框并呈现优雅的纯文字排版。
- **Shiki 代码块**：Astro 7 内置 Shiki 语法高亮，在构建期生成零客户端 JS 的精准着色代码；`detail-engine.js` 会在页面加载时自动为每个 `<pre>` 包裹 `.md-code-block` 顶栏，展示语言标签并提供一键复制。
  > **写法提醒**：不要使用未注册的生僻语言标识（例如歌词文本请统一使用 `text` 而非 `lrc`），以免触发 Shiki 警告。
- **正文插图与全局 Lightbox 灯箱**：在 Markdown 中直接写标准图片语法 `![图片说明文字](/images/posts/demo.webp)` 即可。`detail-engine.js` 会自动收集正文内所有 `.markdown-body img` 组成幻灯片画廊，自动补充 `loading="lazy"` 与放大镜光标，点击任意插图直接弹出全屏高帧率灯箱，支持缩放、键盘左右切换与 `alt` 标题展示。
- **宽表格自适应**：标准 GFM 表格无需手写外层 `<div>`，`detail-engine.js` 会自动包裹滚动容器并在移动端/窄屏下于左右边缘渲染渐隐提示阴影。

---

## 三、LaTeX / KaTeX 数学排版实景演示

Quasar 在 `astro.config.mjs` 中通过 `remark-math` + `rehype-katex`（配置 `{ strict: false, trust: true }`）实现**构建期纯静态公式编译**——所有数学符号直接输出为语义化 HTML + MathML，浏览器端无需下载任何 JS 渲染引擎。下面是一组涵盖行内公式、块级公式、多行对齐、矩阵、分段函数以及物理/机器学习经典方程的实景测试样例：

### 1. 行内公式（Inline Math）

使用单个美元符号 `$...$` 包裹：欧拉恒等式 $e^{i\pi} + 1 = 0$ 将数学中最重要的五个常数联系在一起；在相对论中，静质量为 $m_0$、动量为 $p$ 的粒子满足质能关系 $E^2 = (pc)^2 + (m_0 c^2)^2$；而对于复杂度分析，快速排序的平均时间复杂度为 $\mathcal{O}(n \log n)$，空间复杂度为 $\mathcal{O}(\log n)$。

### 2. 独立块级公式（Display Math）

使用双美元符号 `$$...$$` 独占段落，例如高斯积分与傅里叶变换对：

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx = \sqrt{\pi}, \qquad \hat{f}(\xi) = \int_{-\infty}^{+\infty} f(x)\,e^{-2\pi i x \xi}\,dx
$$

### 3. 多行等号对齐推导（`aligned` 环境）

利用 `\begin{aligned} ... \end{aligned}` 与 `&` 对齐符号书写清晰的步骤推导（以巴塞尔问题与黎曼 $\zeta$ 函数为例）：

$$
\begin{aligned}
\zeta(s) &= \sum_{n=1}^{\infty} \frac{1}{n^s} = \prod_{p \in \mathbb{P}} \frac{1}{1 - p^{-s}}, \quad \operatorname{Re}(s) > 1 \\
\zeta(2) &= 1 + \frac{1}{2^2} + \frac{1}{3^2} + \frac{1}{4^2} + \cdots = \frac{\pi^2}{6} \\
\Gamma(z) &= \int_{0}^{\infty} t^{z-1} e^{-t}\,dt
\end{aligned}
$$

### 4. 矩阵、行列式与线性代数（`bmatrix` / `pmatrix`）

三维空间绕 $z$ 轴旋转 $\theta$ 角的旋转矩阵 $R_z(\theta)$ 及其正交性质：

$$
R_z(\theta) =
\begin{bmatrix}
\cos\theta & -\sin\theta & 0 \\
\sin\theta & \cos\theta & 0 \\
0 & 0 & 1
\end{bmatrix},
\qquad
\det\bigl(R_z(\theta)\bigr) = \cos^2\theta + \sin^2\theta = 1,
\qquad
R_z(\theta)^\top R_z(\theta) = I_3
$$

### 5. 分段函数（`cases` 环境）

机器学习中常用的 Leaky ReLU 激活函数与平滑 Huber 损失函数：

$$
L_\delta(y, \hat{y}) =
\begin{cases}
\dfrac{1}{2}(y - \hat{y})^2, & \text{当 } |y - \hat{y}| \le \delta \\[8pt]
\delta \left(|y - \hat{y}| - \dfrac{1}{2}\delta\right), & \text{当 } |y - \hat{y}| > \delta
\end{cases}
$$

### 6. 物理学与深度学习经典方程组

**麦克斯韦方程组（微分形式）**与 **Transformer 缩放点积注意力（Scaled Dot-Product Attention）**：

$$
\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0}, & \nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t} \\
\nabla \cdot \mathbf{B} &= 0, & \nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}
$$

$$
\operatorname{Attention}(Q, K, V) = \operatorname{softmax}\!\left(\frac{Q K^\top}{\sqrt{d_k}}\right) V
$$

> **排版避坑提示**：在 Markdown 正文中书写普通金额（如 `\$19.99` 到 `\$49.99`）时，如果同一段落出现两个美元符号 `$`，`remark-math` 会将其误判为行内数学公式。请用反斜杠转义 `\$` 或直接写作 `USD 19.99`。

---

## 四、全站 DIY 视觉定制手册

Quasar 将 80% 以上的品牌、色彩、导航与 SEO 配置集中在 `src/config.ts`，同时将液态毛玻璃与字体系统清晰解耦在 `src/layouts/BaseLayout.astro` 与 `src/islands/navbar/Navbar.astro`。无需重写复杂组件，按以下配方即可把站点改造成完全属于你的视觉风格。

### 1. `SITE_CONFIG` 逐字段全量参考（`src/config.ts`）

| 字段路径 | 类型 | 生效范围与定制说明 |
| :--- | :--- | :--- |
| `title` | `string` | 浏览器标题栏后缀、导航栏左侧品牌名、RSS `<title>`、Open Graph `og:site_name` 与 PWA 应用名。 |
| `logo` | `string` | 简短品牌标识与 JSON-LD 默认作者名。 |
| `subtitle` | `string` | 站点副标题，用于 RSS 频道描述与默认摘要拼接。 |
| `logoIconPath` | `string` (内联 SVG) | 顶栏左侧 22×22 品牌图标（零额外网络请求），同时被 `scripts/sync-r2.mjs` 复用作 R2 落地页 Favicon。 |
| `avatar.src` / `avatar.alt` | `string` | 站点头像与默认 Open Graph 分享图（替换为你自己的 `public/images/avatar.webp`）。 |
| `themeColor` | `string` (`#RRGGBB`) | **全站核心强调色**（默认 `#015EFB`）。自动透传至 `Navbar` 进度条、`Posts` 标题悬停色、`PostSidebar` 蓝点与当前目录高亮、`INTRO_CONFIG` 动画、以及 R2 落地页极光光晕。 |
| `notFoundMessage` / `forbiddenMessage` | `string` | `/404` 与 `/403` 异常页自定义提示文案。 |
| `externalGuard.*` | `object` | 外链安全守卫弹窗的 `subtitle`、`titlePrefix`、`description`、`cancelText`、`continueText`。 |
| `bioHeader` / `bioTitle` / `bioDesc` | `string` | 首页左下角个人简介区三段式文案，并自动拼接为首页默认 SEO `description`。 |
| `quotes` | `string[]` | 首页每日语录挂件轮播池，支持 `"句子——作者"` 或 `"句子|作者"` 两种分隔语法。 |
| `greetings.{morning,afternoon,evening,night}` | `object` | 首页天气时钟挂件按本地小时段切换的问候语。 |
| `copyRight` | `string` | 页脚版权声明归属名。 |
| `redStar1` / `redStar2` / `redStar3` | `string` | 首页底部三枚技术/个人特色徽章标签。 |
| `license`（扩展可选） | `object` | 控制 `PostSidebar.astro` 底部的文章版权协议卡片（详见下方配方）。 |

#### DIY 配方 A：替换自定义内联 SVG 品牌图标

`src/islands/navbar/Logo.astro` 通过 `<Fragment set:html={SITE_CONFIG.logoIconPath} />` 直接渲染内联 SVG，容器尺寸固定为 `22px × 22px`。替换时只需确保 `<svg>` 包含 `viewBox` 且 `width="100%" height="100%"`：

```ts
// src/config.ts -> SITE_CONFIG
logoIconPath: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%">
  <defs>
    <linearGradient id="myBrandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#34D399" />
      <stop offset="100%" stop-color="#059669" />
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="26" height="26" rx="8" fill="url(#myBrandGrad)" />
  <circle cx="16" cy="16" r="5" fill="#FFFFFF" />
</svg>`,
```

#### DIY 配方 B：一键切换全局主题强调色（`themeColor` 透传链路）

修改 `SITE_CONFIG.themeColor`（例如改为翡翠绿 `#10B981`、琥珀金 `#F59E0B` 或星云紫 `#8B5CF6`）后，色彩会沿着两条链路自动生效：
1. **组件动态注入**：`Navbar.astro` 通过 `define:vars={{ themeColor: SITE_CONFIG.themeColor }}`、`posts.astro` 与 `[...slug].astro` 通过内联 `style="--themeColor: ...; --themeColorRgb: ...;"` 自动更新。
2. **全局根变量同步**：为确保全局跳转按钮 `.skip-to-content` 等未单独注入变量的区域也完全统一，建议同步修改 `src/layouts/BaseLayout.astro` 第 289 行的 `:root { --themeColor: #10B981; }`。

#### DIY 配方 C：定制文章侧边栏版权协议（`SITE_CONFIG.license`）

`src/islands/posts/PostSidebar.astro` 内置了 8 套现成协议预设（`'CC BY-NC-SA 4.0'`、`'CC BY 4.0'`、`'CC BY-SA 4.0'`、`'CC BY-NC 4.0'`、`'CC BY-ND 4.0'`、`'CC BY-NC-ND 4.0'`、`'CC0 1.0'`、`'ALL_RIGHTS_RESERVED'`），以及 `'CUSTOM'` 自定义模式与 `'OFF'` 关闭开关。在 `SITE_CONFIG` 中新增如下对象即可切换：

```ts
// src/config.ts -> SITE_CONFIG
license: {
  enabled: true,
  type: 'CC BY 4.0', // 或 'ALL_RIGHTS_RESERVED' / 'CUSTOM' / 'OFF'
  customText: '',    // 可选：覆写默认说明文案
  customUrl: '',     // 可选：覆写跳转协议链接
},
```

### 2. `NAVBAR_CONFIG` 逐字段参考与导航栏裁剪配方

```ts
export const NAVBAR_CONFIG = {
  searchBox: '🔍 搜索文章、语阁、时刻与友链...',
  navItems: [
    { label: '文章', url: '/posts' },
    { label: '音乐', url: '/music' },
    { label: '相册', url: '/albums' },
    { label: '时刻', url: '/moments' },
    { label: '语阁', url: '/notes' },
    { label: '友链', url: '/friends' },
    { label: '关于', url: '/about' },
  ],
  perfWarning: '❗ 运转偶现波澜，已将动效轻轻收束',
  perfRestored: '✨ 微澜平息，完整动效将重新舒展',
  perfManualDegraded: '🎐 随心而静，已将动效轻轻收束',
  themeLight: '☀️ 日光漫入，明亮场景已就绪',
  themeDark: '🌑 夜幕低垂，暗黑场景已就绪',
  mobileMenuTitle: 'Quasar Menu',
  mobileLyricTitle: 'Lyric Card',
};
```

- **增删或重排导航项**：直接编辑 `navItems` 数组顺序即可，桌面端 `Center.astro` 与移动端抽屉 `MobileDrawer.astro` 会同步生效。甚至可以直接加入站外链接（如 `{ label: 'GitHub', url: 'https://github.com/yourname' }`），会自动受到外链安全守卫弹窗保护。
- **动态隐藏相册**：当环境变量 `QUASAR_ENABLE_ALBUMS=false`（或纯 SSG 模式）时，`Center.astro` 调用 `filterNavItems(NAVBAR_CONFIG.navItems)` 会自动过滤掉 `url === '/albums'` 的入口，无需你手动注释代码。
- **性能与主题 Toast 文案**：`perfWarning`（FPS 低于阈值自动降级提示）、`perfRestored`、`perfManualDegraded`、`themeLight`、`themeDark` 均可改成符合你个人风格的语气。

### 3. 液态毛玻璃（Liquid Glass）视觉参数微调

Quasar 的招牌黑曜石/白玉液态毛玻璃样式统一定义在两处：
- **顶栏背景**：`src/islands/navbar/Navbar.astro` 中的 `.liquid-glass-bg`
- **首页小工具与全局卡片**：`src/layouts/BaseLayout.astro` 中的 `.glass-widget` 与 `.unified-glass-card`

核心默认值如下（暗黑模式 / 明亮模式 / 性能降级模式三态联动）：

```css
/* 暗黑模式液态毛玻璃（顶栏与首页挂件同源参数） */
.liquid-glass-bg,
.glass-widget {
  background: rgba(5, 5, 7, 0.64);
  -webkit-backdrop-filter: blur(28px) saturate(210%);
  backdrop-filter: blur(28px) saturate(210%);
  border: 1px solid rgba(255, 255, 255, 0.07);
}

/* 明亮模式（html.light-mode） */
html.light-mode .glass-widget {
  background: rgba(255, 255, 255, 0.78) !important;
  -webkit-backdrop-filter: blur(24px) saturate(190%) !important;
  backdrop-filter: blur(24px) saturate(190%) !important;
  border-color: rgba(0, 0, 0, 0.08) !important;
}

/* 低性能降级模式（html.perf-degraded）：拉高不透明度减少合成开销 */
html.perf-degraded .glass-widget {
  background: rgba(5, 5, 7, 0.92) !important;
}
```

> **Firefox Gecko 专属优化提示**：`BaseLayout.astro` 内置了 `@supports (-moz-appearance: none)` 规则块，在 Firefox 上自动将模糊半径柔和收敛至 `blur(12px) saturate(145%)` 并开启 `contain: layout style`，在完整保留毛玻璃质感的前提下显著降低 Gecko 引擎的 GPU 合成开销。若自定义高模糊度（如 `blur(40px)`），请务必同步测试暗黑、明亮与低性能三种状态。

### 4. 中英文字体分离加载与自定义字体替换

为了避免庞大的中文字体文件阻塞首屏绘制，`src/layouts/BaseLayout.astro` 采用了**拉丁字体同步加载 + 中文字体 `requestIdleCallback` 空闲异步加载**的双轨策略：

```ts
// src/layouts/BaseLayout.astro（第 89-92 行）
const latinFontsHref =
  'https://fonts.googleapis.com/css2?family=Google+Sans+Flex:opsz,wght@6..144,400..900&family=Plus+Jakarta+Sans:wght@300;700;900&display=swap';
const cjkFontsHref =
  'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;700;900&display=swap';
```

如果你想更换为「霞鹜文楷（LXGW WenKai）」或「思源宋体（Noto Serif SC）」等文艺/出版风格字体：
1. 将 `cjkFontsHref` 替换为目标字体 CSS 链接（例如国内加速镜像或自托管到 R2 的 `@font-face` 样式表）。
2. 修改 `BaseLayout.astro` 第 295 行的全局 `font-family` 栈：
   ```css
   html, body {
     font-family: 'Noto Serif SC', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'PingFang SC', serif;
   }
   ```
3. **别忘了同步 CSP**：如果引入了新的第三方字体域名（非 `fonts.googleapis.com` / `fonts.gstatic.com`），请通过 `pnpm csp` 或 `/admin` 的 CSP 面板将该域名加入 `style-src` 与 `font-src` 放行清单。

### 5. `SEO_CONFIG`：搜索引擎验证 Meta 与根目录验证文件

接入 Google Search Console、Bing Webmaster Tools、百度搜索资源平台或 IndexNow 时，通常需要「添加 `<meta>` 验证标签」或「在网站根目录放置 `xxx.txt` / `xxx.html` 验证文件」。Quasar 在 `src/config.ts` 中提供了开箱即用的 `SEO_CONFIG`：

```ts
// src/config.ts
export const SEO_CONFIG = {
  // 1. 自动注入到全站 <head> 中（由 src/layouts/BaseLayout.astro 渲染）
  metaTags: [
    { name: 'google-site-verification', content: 'your-google-verification-token' },
    { name: 'msvalidate.01', content: 'your-bing-verification-token' },
    { name: 'baidu-site-verification', content: 'your-baidu-verification-token' },
  ],

  // 2. 自动发布至站点根目录 /<filename>（仅允许 .txt / .html / .xml）
  verifyFiles: [
    { filename: 'baidu_verify_codeva-xxxxx.html', content: 'codeva-xxxxx' },
    { filename: '8a7b6c5d4e3f2a1b.txt', content: '8a7b6c5d4e3f2a1b' },
  ],
};
```

#### 双重保险路由机制（静态预渲染 + 运行时中间件）

为什么推荐把验证文件写在 `SEO_CONFIG.verifyFiles` 而不是直接扔进 `public/`？因为你可以直接在 `/admin` 后台的 SEO 面板中在线增删验证文件，无需本地翻找目录。其底层由两套代码共同护航：

1. **构建期静态输出（`src/pages/[verifyFile].ts`）**：声明 `export const prerender = true;`，严格校验文件名正则 `/^[A-Za-z0-9._-]{1,128}\.(txt|html|xml)$/i`，在 `astro build` 时直接生成 `dist/client/<filename>`，自动匹配 `text/plain`、`text/html` 或 `application/xml` 的 `Content-Type`，确保纯 SSG 与 Cloudflare Workers Static Assets 直接返回 `200 OK`。
2. **运行时中间件直出（`src/middleware.ts`）**：对根目录 `.txt` / `.html` / `.xml` 的 `GET` / `HEAD` 请求进行前置拦截匹配，确保在动态 SSR 环境下同样稳定返回 `200 OK` 与 `X-Content-Type-Options: nosniff`。

至此，你已经全面掌握了 Quasar v2.0.0 的起步部署、Cloudflare 边缘架构、文章创作与全站视觉 DIY。接下来可以根据兴趣按需探索 **音乐室（04）**、**云相册与灯箱（05）**、**时刻时间轴（06）** 与 **管理后台及安全体系（10–11）**。
