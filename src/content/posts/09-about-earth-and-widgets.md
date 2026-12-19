---
title: "09 · 关于页六大章节、3D 生态地球、Lit 挂件与开屏动画 DIY 全书"
subtitle: "连续滚动六幕叙事、机械翻页时间沙盒、Three.js 自研地球与 NASA EONET 遥测、PerformanceGuard 帧率守护、Lit 3 磁吸挂件与抛物线开屏深度定制"
description: "Quasar v2.0.0 官方 Wiki 09：全面拆解关于页（/about）六大章节与 ABOUT_CONFIG 定制、首页 3D WebGL 生态地球着色器与实时天文遥测架构、PerformanceGuard 自动降级、Lit 3 原生 Web Components 磁吸挂件，以及 INTRO_CONFIG 抛物线开屏多字长实战配置。"
pubDate: 2026-12-11
category: "核心板块"
tags: ["About", "Three.js", "WebGL", "NASA EONET", "Lit 3", "GSAP", "Intro", "Performance"]
cover: "/images/wiki/09-about.webp"
readTime: "22 min read"
draft: false
---

如果说文章、时刻与语阁承载了博客的「文字灵魂」，那么**抛物线开屏幕布**、**首页 3D 生态地球与 Lit 磁吸挂件**，以及**关于页六大连续叙事章节**，就是 Quasar v2.0.0 最具辨识度的视觉名片。

本章是一份面向深度定制者的工程全书：无论你是想在 5 分钟内改完 `src/config.ts` 把博客彻底变成自己的品牌，还是想深入理解 Three.js 零黑球着色器、NASA EONET 实时风暴遥测、Lit 3 Light DOM 挂件与抛物线索引数学，都能在这里找到 100% 对齐源码的答案。

---

## 第一部分：关于页六大叙事章节（`/about`）与 `ABOUT_CONFIG` 全定制

关于页路由位于 `src/pages/about.astro`（`prerender = false`），它摒弃了传统「长文档从上往下滚」的单调结构，采用**「静止 3D 地球地平线底座（`transition:persist="earth-canvas"`，`deferMs={4000}`）+ 连续滚动粘性叙事跑道（`#about-scroll-runway` + `#about-sticky-stage`）+ 六幕严格非重叠接力」**的电影级编排。

### 1.1 `src/islands/about/` 全组件与引擎架构表

| 文件路径 | 模块/章节 | 对应 `ABOUT_CONFIG` 键 | 核心机制与交互亮点 |
| :--- | :--- | :--- | :--- |
| `src/islands/about/StageCapabilities.astro` | 第 1 幕：能力矩阵 (`#stage-capabilities`) | `name`, `manifesto`, `skills` + `SITE_CONFIG.avatar` | 展示个人头像（`fetchpriority="high"` 预加载）、`About Me.` 标题、6 枚玻璃态能力徽章与个人宣言 |
| `src/islands/about/StageMosaic.astro` | 第 2 幕：特征切片 (`#stage-mosaic`) | `mosaicHeader`, `mosaicMatrix` | 可自由拖拽的倾斜玻璃卡片墙。滚入 `u ∈ (0.35, 1.85)` 时才**按需加载 GSAP `Draggable`**，按下放大 `1.08x` 并自动提升 `zIndex: 50` |
| `src/islands/about/StageDeepdive.astro` | 第 3 幕：设计支柱 (`#stage-deepdive`) | `deepDives` (`sectionHeader`, `sectionSub`, `pillars`) | 三栏核心理念卡片 + 三道体积聚光灯（`#spotlight-1/2/3`）随滚动进度 `d2 = u - 2` 动态向左右扫开 |
| `src/islands/about/StageRetirement.astro` | 第 4 幕：时间沙盒 (`#stage-retirement`) | `retirement` (`title`, `subtitle`, `leftTitle`, `description`, `startDate`, `targetDate`, `clockCaption`, `labels`) | 三列 Bento 布局：左侧说明、中间剩余年/月/日、右侧 6 位车站式机械翻页时钟（`card-h1..s2`）与 **6 位小数高精度时代进度条**。仅在 `|u - 3| < 0.85` 时运转，离开自动停表省电 |
| `src/islands/about/StageTechStack.astro` | 第 5 幕：技术选型 (`#stage-techstack`) | `techStack` (`title`, `subtitle`, `leftCard`, `rightCard`) | 顶部 SVG 电路树（`#tech-path-left/right`，`stroke-dasharray="260"`）随滚动实时绘制，连接左右双卡问答展台 |
| `src/islands/about/StageContact.astro` | 第 6 幕：保持联系 (`#stage-contact`) | `contact` (`title`, `subtitle`, `wechatRewardImg`, `links`) | 支持任意数量内联 SVG 社交图标卡片 + 可选微信赞赏码（留空自动展示优雅 SVG 占位框） |
| `src/islands/about/FloatingDock.astro` | 底部悬浮 Dock (`#dock-island`) | `dockLabels` | 桌面端横排毛玻璃药丸栏；移动端自动折叠为不挤压变形的胶囊按钮 + 上方独立弹出菜单，与右侧章节轨道 `#about-scroll-rail` 双向同步 |
| `src/islands/about/engine.js` | 连续滚动调度引擎 | `registerIsland('about-island')` | 60fps 阻尼插值（`currentU += diff * 0.14`），静止时自动取消 `requestAnimationFrame` 实现零 CPU 空转；支持 `ArrowUp` / `ArrowDown` / `PageUp` / `PageDown` 键盘切幕 |

### 1.2 `engine.js` 的滚动跑道动力学

在 `src/islands/about/engine.js` 中，页面总滚动距离被线性映射为一个无量纲连续变量 $u \in [0, 5]$（对应 6 个章节索引 `0` 到 `5`）：

- **严格非重叠接力**：任意时刻，只有满足 $|u - i| < 0.50$ 的那一幕才会处于可见状态；离开该区间立即重置 `opacity: 0`、`visibility: hidden` 与 `stage-entered` 类，再次滚入时重新播放玻璃卡片交错入场动效。
- **居中微缩放定格**：在 $|u - i| \le 0.18$ 的核心驻留区内，舞台保持满透明度（`vis = 1`），仅在边缘通过五次平滑曲线 `smootherstep` 完成 `scale(0.975 → 1.0)` 的轻微纵深呼吸。
- **按需懒激活与自动休眠**：GSAP `Draggable` 仅在滚动靠近第 2 幕时才异步拉取；第 4 幕机械翻页时钟（`setInterval 1000ms`）与 6 位小数进度条（`120ms` 节流 `rAF`）仅在接近第 4 幕且 `document.hidden === false` 时运行，滚离第 4 幕或切走标签页立刻清理定时器。

### 1.3 `ABOUT_CONFIG` 逐字段 DIY 实战范例

#### 1) 定制第 4 幕「时间沙盒」与双语标签分隔规则

`StageRetirement.astro` 在服务端使用 `.split(' / ')` 将 `leftTitle` 与 `labels` 拆分为英文主标与中文副标，因此修改时**请务必保留 ` / `（前后各一个空格）**：

```ts
retirement: {
  title: 'Time Sandbox · 建站十年刻度',
  subtitle: '记录这座数字花园从第一行代码走向下一个十年的每一秒。',
  leftTitle: 'Garden Era / 数字花园纪元',
  description: '从 2025 年写下第一篇博客起，希望在 2035 年依然保有对世界的好奇心。',
  startDate: '2025-03-01T00:00:00',   // ISO 8601 本地或带时区时间
  targetDate: '2035-03-01T00:00:00',  // 目标里程碑（必须晚于 startDate）
  clockCaption: 'MECHANICAL FLIP TICKER · 听，时间落下的声音',
  labels: {
    year: 'Years Left / 剩余年岁',
    month: 'Months Left / 剩余月份',
    day: 'Days Left / 剩余天数',
  },
},
```

#### 2) 定制第 6 幕自定义 SVG 社交图标与赞赏码

`StageContact.astro` 使用 `set:html={link.iconSvg}` 直接渲染内联 SVG，并继承 `currentColor` 自动适配深浅色模式。要添加新平台（如 X / Telegram / RSS / Bilibili），只需按统一 `viewBox="0 0 24 24"` 规范追加对象；启用赞赏码只需把图片放到 `public/images/reward.webp` 并填入路径：

```ts
contact: {
  title: 'Connect · 保持联系',
  subtitle: '欢迎通过邮件、GitHub 或 RSS 与我建立连接。',
  wechatRewardImg: '/images/reward.webp', // 留空 '' 则自动展示优雅二维码占位图标
  links: [
    {
      name: 'GitHub',
      url: 'https://github.com/yourname',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path></svg>`,
    },
    {
      name: 'RSS',
      url: '/rss.xml',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11a9 9 0 0 1 9 9"></path><path d="M4 4a16 16 0 0 1 16 16"></path><circle cx="5" cy="19" r="1"></circle></svg>`,
    },
    {
      name: 'Email',
      url: 'mailto:hello@example.com',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>`,
    },
  ],
},
```

---

## 第二部分：3D 生态地球（`src/islands/earth/`）深度技术剖析

Quasar 的 3D 地球并非直接套用现成组件库，而是在 `src/islands/earth/engine.js`（约 1,912 行）中基于 **Three.js + 9 套自研 GLSL 着色器**打造的天文与地理生态可视化引擎。

### 2.1 零黑球程序化蓝星着色器（Procedural Zero-Black-Flash）

传统 WebGL 地球在高清贴图尚未下载完成时，首屏往往会短暂闪现一颗漆黑的球体。Quasar 通过 `uTexReady` uniform 彻底终结了这一问题：

- **第 1 帧即时成球**：当 `uTexReady < 0.999` 时，`earthFragmentShader` 直接在 GPU 中用双频 3D 噪声（`thermalNoise(localDir * 2.4)` + `thermalNoise(localDir * 5.2)`）实时生成深海蔚蓝底色 `vec3(0.06, 0.21, 0.48)`、有机大陆轮廓与高纬度极地冰盖（`abs(localDir.y) ∈ [0.76, 0.94]`），并同步合成模拟海洋高光遮罩 `rawSpec = 1.0 - pLand`。
- **三级纹理降级链**：贴图加载严格遵循 `1) 同源静态资源 (/earth) → 2) R2 Bucket（构建期重写）→ 3) unpkg CDN 兜底`，一旦 NASA Blue Marble 昼夜贴图与高光贴图就绪，`uTexReady` 平滑从 `0.0` 过渡到 `1.0`，视觉上毫无断层感。
- **通透冷蓝 × 物理磨砂双路径融合**：着色器同时计算「路径 A（清透冷蓝高反差贴图光照）」与「路径 B（`pow(2.2)` 线性反照率 + 软包裹朗伯光照 + `acesFilm` 色调映射）」，并按深色 `52%` / 浅色 `62%` 的比例混合，既保留了深空夜景城市灯火的温暖闪烁，又让浅色晴空模式下的地球拥有温润不塑料的立体体积感。

### 2.2 真实 UTC 太阳晨昏线与三色暮光带

`getLiveSunDirection()` 每秒根据真实 UTC 时间与当年积日 `dayOfYear` 计算太阳直射点：

- **季节太阳赤纬**：$\delta = -23.44^\circ \times \cos\left(\frac{2\pi}{365} \times (\text{dayOfYear} + 10)\right)$，冬至约 $-23.44^\circ$、夏至约 $+23.44^\circ$。
- **太阳直射经度**：$\lambda_\odot = (12 - \text{utcHours}) \times 15^\circ$（UTC 12:00 直射本初子午线 $0^\circ$，UTC 04:00 直射东经 $120^\circ$）。
- **三波段晨昏暮光**：在昼夜交界线 `rawDot = dot(normal, uSunDirection)` 附近，着色器叠加了三层高斯带——金色暮光（`goldenBand`，中心 `+0.02`）、绯红晚霞（`crimsonBand`，中心 `-0.05`）与靛蓝天文暮光（`indigoBand`，中心 `-0.14`），外层叠加半径 `54.8` 的 `BackSide` 大气散射壳，真实还原从近地轨道俯瞰晨昏线的色彩过渡。

### 2.3 NASA EONET v3 实时地球遥测（`/earth-telemetry.json`）

地球表面那些缓缓旋转的热带气旋、若隐若现的火山热斑与地震同心波纹，并非随机装饰，而是接入了 **NASA Earth Observatory Natural Event Tracker (EONET) v3** 的全球实时生态事件：

1. **边缘 KV 秒级缓存架构（`src/pages/earth-telemetry.json.ts`）**：
   - 优先读取 Cloudflare KV（`EARTH_TELEMETRY_KV` 或回退 `SESSION`）中的 `EARTH_KV_KEY` 缓存，命中时 `< 5ms` 返回并附带响应头 `X-Earth-Telemetry-Cache: HIT`。
   - 若缓存超过 `EARTH_REFRESH_TTL_MS`（15 分钟），立即返回旧缓存（`STALE-REVALIDATING`），同时通过 Cloudflare `waitUntil()` 在后台静默拉取 NASA EONET v3 新快照并与历史事件合并落盘，**完全不阻塞访客请求**。
   - 前端 `loadEarthTelemetry()` 额外在 `localStorage` 中缓存 `quasar_earth_eonet_v1`（TTL 6 小时），避免频繁重复拉取。
2. **三大 GPU 实时灾害可视化通道**：
   - **热带气旋 / 台风（`uStorms[6]`，最多 6 个）**：在浮云层 `cloudFragmentShader` 中绘制旋转螺旋雨带，并按真实副热带高压边缘抛物线路径循环演进（生成 → 西移增强 → 高纬转向 → 消散重生）。
   - **火山与野火热斑（`uThermalEvents[10]`，最多 10 个）**：通过 `w` 分量正负号区分火山（`+`，熔岩橙红 `vec3(1.0, 0.28, 0.06)`）与野火（`-`，灼热金橙 `vec3(1.0, 0.52, 0.12)`），在夜间半球尤为醒目。
   - **地质与水文灾害脉冲（`uGeoEvents[12]`，最多 12 个）**：通过 `floor(w)` 打包类型、`fract(w)` 打包强度——`1` 为地震双环扩散同心波纹，`2` 为滑坡/沙尘暖赭脉动斑，`3` 为洪涝/冰山/暴雪青蓝扩散环。

### 2.4 Worley 环形山月球、经典星座、洋流与双境天幕

- **Worley 环形山月球（`moonFragmentShader`）**：不依赖任何外部月球贴图，纯 GLSL 通过 3×3×3 邻域 **Worley 细胞噪声（`craterField`）** 实时雕刻撞击坑碗底与隆起坑缘，配合 **Lommel-Seeliger 月面反射模型**、地照微光（`earthshine`）与浅色模式下的日间半透明淡蓝融合。
- **天球星座星图（`CONSTELLATIONS`）**：在深空背景精确绘制了北斗七星、仙后座 W 形、猎户座腰带与天鹅座十字四组经典星座连线，深浅模式自动切换星点与连线配色。
- **13 条全球洋流与双境穹顶**：内置黑潮、墨西哥湾流、秘鲁寒流、南极绕极流等 13 条暖/寒流脉动光带；外层天空穹顶（`nebulaFragmentShader`）在深色模式呈现倾斜银河与尘埃暗带，浅色模式无缝切换为高空丝滑卷云与暖金晨曦。

### 2.5 `EARTH_CONFIG` 定制、移动端 fp16 防溢出与 `PerformanceGuard` 自动降级

#### 1) `EARTH_CONFIG` 经纬度与渲染定制（`src/config.ts`）

```ts
export const EARTH_CONFIG = {
  focusLocation: {
    name: 'Hong Kong',   // 初始镜头对焦城市名（仅作标注）
    latitude: 22.3193,   // 北纬为正，南纬为负
    longitude: 114.1694, // 东经为正，西经为负
  },
  rendering: {
    starsCount: 58000,   // 桌面端默认星空粒子数（移动端自动封顶 6500，Firefox 封顶 24000）
    saturation: 0.88,    // 地球与大气饱和度（推荐 0.75 ~ 1.05）
  },
};
```

常用城市坐标速查：北京 `(39.9042, 116.4074)`、上海 `(31.2304, 121.4737)`、香港 `(22.3193, 114.1694)`、东京 `(35.6762, 139.6503)`、伦敦/格林威治 `(51.4769, 0.0005)`、旧金山 `(37.7749, -122.4194)`。

#### 2) 移动端 fp16 精度保护与错峰编译

移动端 GPU（尤其是 iOS Safari 与部分中端 Android 芯片）默认容易将片元着色器降为 16 位半精度浮点（`mediump` / fp16），导致高倍噪声坐标溢出出现马赛克或光斑条带。Quasar 采取了三项硬核优化：

- **强制 `highp` 精度**：`WebGLRenderer` 显式声明 `precision: 'highp'`，同时在 `earthFragmentShader`、`moonFragmentShader`、`nebulaFragmentShader` 与 `cloudFragmentShader` 顶部全部显式声明 `precision highp float;`。
- **四阶段错峰编译降低 TBT**：首帧仅编译地球本体与大气层；随后在 `320ms`（云层）、`720ms`（洋流 + 轨道环 + 星座）、`1120ms`（银河/晴空穹顶）、`1520ms`（月球 + NASA 遥测拉取）分批挂载重型着色器，彻底抹平主线程阻塞尖峰。
- **OrbitControls 交互时懒加载**：用户未触碰画布时不下载 `OrbitControls.js`，直到首次 `pointerenter` 或 `pointerdown` 才动态导入。

#### 3) `PerformanceGuard` 实时帧率守护（`src/islands/perf-guard/PerformanceGuard.astro`）

为了防止老旧设备或省电模式下的核显被 3D 场景拖卡，`PerformanceGuard` 会在页面空闲 `3000ms` 后挂载，并在启动预热 `3500ms` 后开始每秒统计一次真实渲染帧率（页面隐藏时自动暂停计数）：

- **自动降级阈值**：若连续 **3 秒**检测到 `fps < 42`（只要有 1 秒恢复 `>= 42` 计数器就减 1），立即触发 `triggerDegrade()`：
  1. 在 `localStorage` 与 `sessionStorage` 写入 `quasar-perf = 'degraded'`。
  2. 给 `<html>` 与 `#quasar-navbar-element` 添加 `perf-degraded` 类，并向顶栏弹出 `NAVBAR_CONFIG.perfWarning` 温和提示。
  3. 派发 `earth-quality-engine` 事件，地球引擎立刻将 `renderer.setPixelRatio(1.0)`、星空粒子上限从 `58000` 收敛至 `4000`、隐藏云层/洋流/轨道环/星座/星云层与流星雨，并将动画速度系数调整为 `0.78`。
- **手动一键恢复**：访客随时可以在顶栏性能按钮触发 `quasar-perf-force` 事件，重新切回 `high` 满血画质。

---

## 第三部分：Lit 3 原生 Web Components 首页挂件与磁吸拖拽

首页右侧悬浮的玻璃小组件与左下角简介区全部位于 `src/islands/widgets/`。Quasar 选用极轻量的 **Lit 3** 编写标准 Web Components，并巧妙采用 **Light DOM 模式**（重写 `createRenderRoot() { this.innerHTML = ''; return this; }`），从而 100% 复用全局毛玻璃 `.glass-widget`、深浅色切换 `html.light-mode` 与降级样式，无需在 Shadow DOM 里重复打包 CSS。

### 3.1 `src/islands/widgets/` 全组件速查表

| 文件路径 | 自定义标签 / 组件 | 职责与核心特性 |
| :--- | :--- | :--- |
| `QuasarWeatherClock.ts` | `<quasar-weather-clock>` | Lit 3 实时 12 小时制时钟（`HH:MM:SS AM/PM`）与 4 时段动态问候语，组件卸载时在 `disconnectedCallback()` 自动清理 `setInterval`，零内存泄漏 |
| `WeatherWidget.astro` | `WeatherWidget` | 外层天气卡片（`#weather-widget-island`）。通过浏览器定位或回退定位调用 **BigDataCloud** 反向地理编码获取中文城市名，并调用 **Open-Meteo** 免费 API 拉取实时气温与未来 3 小时逐时预报（支持点击 `#relocate-btn` 重新定位） |
| `QuasarQuoteElement.ts` | `<quasar-quote-card>` | Lit 3 每日语录挂件（`#quote-widget-island`）。右上角带主题色呼吸球按钮（`#refresh-quote-btn`）：支持手动点击切换，同时监听呼吸球 CSS `@animationiteration`，**每呼吸 5 个周期（约 12 秒）自动轮播下一句** |
| `QuoteWidget.astro` | `QuoteWidget` | 服务端首屏预渲染第 1 条语录防白屏，再把 `SITE_CONFIG.quotes` 序列化写入 `data-quotes` 交由 Lit 接管 |
| `StudioWidget.astro` | `StudioWidget` | 右侧下方版权与特性徽标卡片，自动取当年年份，展示 `SITE_CONFIG.copyRight` 与 `redStar1` / `redStar2` / `redStar3` |
| `BioFooter.astro` | `BioFooter` | 首页左下角固定简介区，读取 `bioHeader`、`bioTitle`、`bioDesc` 并内嵌 `/privacy` 隐私政策入口 |
| `magnetic-drag.js` | `attachMagneticDrag()` | 基于按需加载的 GSAP `Draggable` + 离屏 Canvas 2D 实现的**磁吸拖拽粒子引擎** |

### 3.2 `magnetic-drag.js` 磁吸粒子力学与 `SITE_CONFIG` 定制

当你拖动首页的天气或语录玻璃卡片时：

- **磁吸回弹半径**：`SNAP_THRESHOLD = 220`（像素）。松手时若卡片中心距离原位 `< 220px`，自动以 `ease: 'back.out(1.2)'` 弹性吸回原位；拖出 `220px` 外则可自由停留在桌面任意角落。
- **圆角矩形边缘粒子流**：`getRoundedRectPoint()` 精确沿卡片的圆角周长采样，在回弹阈值内持续发射 `6 ~ 48` 颗主题色微光粒子（55% 贴边闪烁、45% 沿正弦曲线飞向原位归巢）；低性能模式下自动隐藏 Canvas 并将宽高清零。

在 `src/config.ts` 中即可一站式定制所有挂件文案：

```ts
export const SITE_CONFIG = {
  // 首页左下角个人简介
  bioHeader: 'Hello, Welcome to Quasar',
  bioTitle: '在星辰与代码之间，记录思考与生活',
  bioDesc: '基于 Astro v7 孤岛架构，融合 3D 生态地球、液态毛玻璃与原生 LaTeX 公式。',

  // 首页每日语录（支持 "句子——作者"、"句子|作者" 或纯句子三种格式）
  quotes: [
    '穿越逆境，直抵繁星。——Quasar',
    '保持热爱，奔赴山海。| 独立博客志',
    'Simplicity is the ultimate sophistication.——Leonardo da Vinci',
  ],

  // 按本地小时数自动切换：[5,12) morning、[12,18) afternoon、[18,23) evening、其余 night
  greetings: {
    morning: '早安，愿今天思路清澈 ☀️',
    afternoon: '午后好，来杯咖啡歇一歇 🌤️',
    evening: '晚上好，欢迎回到星空书房 🌙',
    night: '夜深了，早点休息 🌌',
  },

  // 右下角 StudioWidget 版权与三枚红星标签
  copyRight: 'Quasar Theme',
  redStar1: 'Islands Architecture',
  redStar2: '3D WebGL Earth',
  redStar3: 'Zero-Dependency PWA',
};
```

---

## 第四部分：抛物线蓝点开屏幕布（`src/islands/intro/` + `INTRO_CONFIG`）

首次进入站点时，黑色极简幕布上会出现你的品牌词，一颗主题色圆角方块从天而降，在三个字母之间完成优雅的**两段抛物线弹跳 + 字母弹性压缩回弹**，最终稳稳落定并放大 `450` 倍化作圆形幕布揭开首页 3D 地球。

### 4.1 架构与安全熔断机制

- **`Intro.astro`**：根据 `INTRO_CONFIG.enabled` 决定是否渲染 `#intro-container`；若当前会话已播放过（`window._introHasPlayed`）或处于降级模式（`perf-degraded`），内联脚本在首帧渲染前就立即 `display: none` 隐藏幕布。此外内置 **6000ms 安全兜底定时器**，万一外部网络导致动画脚本异常未启动，6 秒后自动撤幕并派发 `intro-reveal` 与 `intro-complete`，绝不黑屏卡死。
- **`IntroWord.astro`**：负责按字符拆解 `word`、计算三个落点索引、为命中 `stemIndex` 的小写 `'i'` **自动替换为无点土耳其字母 `'ı'`**（让蓝点完美化身字母 `i` 上方的那一点！）。
- **`engine.js`**：
  1. 蓝点从 `y: -400` 自由落体砸向 `bounce1Index`（`#letter-n1`），字母 `scaleY: 0.55, scaleX: 1.2` 受压并弹性复原；
  2. 沿 `0.9s` 抛物线跃向 `bounce2Index`（`#letter-n2`）并旋转 `180°`；
  3. 沿 `0.8s` 抛物线跃向最终停泊位 `stemIndex`（`#i-stem`）并再旋转 `180°`；
  4. 若页面尚未加载完毕，蓝点会在 `stemIndex` 上方以 `0.45s` 节拍轻盈原地小跳等待（最长 `1200ms` 强制放行）；
  5. 触发 `triggerExpand()`：蓝点放大 `scale: 450`、`borderRadius: '50%'`，在第 `1.05s` 派发 `intro-reveal` 唤醒首页 3D 地球同步播放入场推进动画，随后淡出幕布。

### 4.2 `INTRO_CONFIG` 全字段精讲与防撞算法

```ts
export const INTRO_CONFIG = {
  enabled: true,      // 设为 false 彻底关闭开屏动画
  word: 'Quasar',     // 开屏展示词（建议 3 ~ 10 个字符）
  dotColor: '',       // 弹跳方块颜色；留空自动继承 SITE_CONFIG.themeColor (#015EFB)
  bgColor: '#030303', // 开屏幕布背景色（深浅模式均保持一致）
  bounce1Index: 2,    // 第 1 落点字符下标（从 0 开始）
  bounce2Index: 5,    // 第 2 落点字符下标（从 0 开始）
  stemIndex: 1,       // 第 3 落点 / 最终落定字符下标（从 0 开始）
};
```

> **防越界与防重复保护**：`IntroWord.astro` 内置了 `clampIdx()` 与 `pickDistinct()`。如果你不小心把某个索引填超了单词长度，或把两个索引填成了同一个数字，组件会自动回退并挑选尚未占用的字符下标，保证动画绝不崩溃。不过为了抛物线轨迹**先向右跃、再向左折返**（或错落有致）的最佳视觉节奏，强烈建议手动按字符下标精准规划！

### 4.3 不同字长品牌词的实战配置对照表

记住黄金口诀：**下标从 `0` 开始数，优先让 `stemIndex` 落在小写字母 `i` 上（自动变无点 `ı`），并让 `bounce1 → bounce2 → stem` 形成跨度舒展的折返轨迹**。

#### 示例 1：3 字符短词（如 `Ray`：`0:R, 1:a, 2:y`）

```ts
export const INTRO_CONFIG = {
  enabled: true,
  word: 'Ray',
  dotColor: '',
  bgColor: '#030303',
  bounce1Index: 0, // R（左起落）
  bounce2Index: 2, // y（向右大跨步）
  stemIndex: 1,    // a（回落正中收尾）
};
```

#### 示例 2：5 字符含 `i` 品牌词（如 `Pixel`：`0:P, 1:i, 2:x, 3:e, 4:l`）

```ts
export const INTRO_CONFIG = {
  enabled: true,
  word: 'Pixel',
  dotColor: '#015EFB',
  bgColor: '#030303',
  bounce1Index: 2, // x（中段起跳）
  bounce2Index: 4, // l（跃至末尾）
  stemIndex: 1,    // i → 自动渲染为无点 'ı'，蓝点最终化身 i 的点！
};
```

#### 示例 3：6 字符默认词（如 `Quasar`：`0:Q, 1:u, 2:a, 3:s, 4:a, 5:r`）

```ts
export const INTRO_CONFIG = {
  enabled: true,
  word: 'Quasar',
  dotColor: '',
  bgColor: '#030303',
  bounce1Index: 2, // 第一个 a
  bounce2Index: 5, // 末尾 r
  stemIndex: 1,    // 落定在 u 上方
};
```

#### 示例 4：8 字符长词含 `i`（如 `Stardust` 或 `Luminous`：`0:L, 1:u, 2:m, 3:i, 4:n, 5:o, 6:u, 7:s`）

```ts
export const INTRO_CONFIG = {
  enabled: true,
  word: 'Luminous',
  dotColor: '#38BDF8',
  bgColor: '#05070D',
  bounce1Index: 1, // u（左侧偏前）
  bounce2Index: 6, // u（大跨度跃至右侧）
  stemIndex: 3,    // i → 自动变 'ı'，蓝点完美折返落定词中！
};
```

#### 示例 5：4 字中文站点名（如 `星尘手记`：`0:星, 1:尘, 2:手, 3:记`）

```ts
export const INTRO_CONFIG = {
  enabled: true,
  word: '星尘手记',
  dotColor: '#F59E0B',
  bgColor: '#09090B',
  bounce1Index: 1, // 尘
  bounce2Index: 3, // 记
  stemIndex: 0,    // 星（最终停在「星」字上方展开）
};
```

> **重要提醒**：`word` 至少需要 **3 个字符**才能让三个落点（`bounce1Index`、`bounce2Index`、`stemIndex`）各司其职；若品牌名只有 1~2 个字，建议加上空格或后缀（如 `AI Lab`、`云 栖`），或者将 `INTRO_CONFIG.enabled` 设为 `false` 直接跳过开屏。

---

## 第五部分：综合排障清单（Troubleshooting）

| 现象 | 根因排查 | 解决方案 |
| :--- | :--- | :--- |
| **关于页第 4 幕时间沙盒显示 `00` 不动** | `ABOUT_CONFIG.retirement.targetDate` 晚于或等于当前时间（`diffTime <= 0` 直接 return），或日期格式无法被 `new Date()` 解析 | 确保 `targetDate` 晚于当前时间且使用标准 ISO 格式（如 `'2035-01-01T00:00:00'`），且 `startDate < targetDate` |
| **关于页第 6 幕社交图标没有颜色或看不见** | 自定义 `iconSvg` 写死了黑色 `stroke="#000"`，或缺少 `viewBox="0 0 24 24"` | 统一改为 `stroke="currentColor"`（或 `fill="currentColor"`）并保留 `viewBox="0 0 24 24"`，自动随深浅色切换 |
| **3D 地球没有台风/火山热斑** | 1) `enableEarthTelemetry` 特性开关未开启；2) 浏览器离线或 NASA EONET 接口暂时不可达且 KV 尚未热身 | 访问 `/earth-telemetry.json` 检查返回 JSON 里的 `events` 数组与 `X-Earth-Telemetry-Cache` 响应头，确认网络与 KV 绑定正常 |
| **首页刚打开时 3D 地球突然变朴素（无云层/无星座）** | `PerformanceGuard` 检测到连续 3 秒 `fps < 42`，已自动进入 `perf-degraded` 降级保护 | 点击顶栏性能切换图标手动恢复满血模式，或在控制台执行 `localStorage.removeItem('quasar-perf')` 后刷新重测 |
| **首页天气挂件一直显示「未知位置 / 无法获取天气」** | 用户拒绝了浏览器定位权限，或网络拦截了 `api.open-meteo.com` / `api.bigdatacloud.net` | 确认浏览器未阻止定位与上述两个域名；若站点开启了 Strict CSP，确认这两个源已在 `connect-src` 白名单内 |
| **修改了 `INTRO_CONFIG.word` 后开屏黑屏或直接跳过** | `word` 少于 3 个字符导致找不到 `#letter-n1`/`#letter-n2`/`#i-stem` 三个独立元素，触发了 `engine.js` 第 43 行的安全跳过逻辑 | 将 `word` 保持在 3 个字符以上，并确保 `bounce1Index`、`bounce2Index`、`stemIndex` 在 `[0, word.length - 1]` 范围内 |
| **本地调试改了 `INTRO_CONFIG`，刷新后为什么不播开屏？** | `window._introHasPlayed` 仅在单页 View Transitions 软跳转时持久化；如果硬刷新仍不播，通常是因为曾触发过 `perf-degraded` | 在浏览器 DevTools 执行 `localStorage.removeItem('quasar-perf'); sessionStorage.removeItem('quasar-perf');` 后硬刷新即可重新观赏开屏 |
