---
title: "04 · 沉浸音乐室、跨页播放器与音频 DIY 全书"
subtitle: "全局单例跨页不断音架构、Web Audio 实时低频脉动、阻尼弹簧歌词引擎、导航栏/右键联动、Admin 歌词编辑与 R2 托管全解"
description: "Quasar v2.0.0 官方 Wiki 04：系统拆解音乐室（/music）的全局单例播放器架构、src/islands/music/ 全部组件源码、IndexedDB 五库持久化、LRC 同步歌词规范、/api/admin/lyrics 在线编辑、Cloudflare R2 音频托管与 CSP 自动放行机制。"
pubDate: 2026-12-16
category: "核心板块"
tags: ["Music", "Audio", "LRC", "WebAudio", "Islands", "R2", "CSP"]
cover: "/images/wiki/04-music.webp"
readTime: "18 min read"
draft: false
---

**沉浸音乐室（Music Room）** 是 Quasar v2.0.0 中最具工程含金量的交互孤岛之一。不同于传统静态博客把 `<audio>` 嵌在单个页面里、一点击文章链接就立刻断音的做法，Quasar 将音频播放引擎提升为挂载在 `window.__QUASAR_AUDIO_PLAYER__` 上的**全站单例**，配合 Astro View Transitions 生命周期回收机制、Web Audio API 实时频谱分析、基于阻尼谐振子方程的逐行弹簧歌词，以及顶栏与全局右键菜单的双向事件总线，让博客拥有接近原生桌面音乐客户端的听音体验。

无论你是想在博客里放几首自己喜欢的 Lo-Fi / 纯音乐做背景音，还是想借助 Cloudflare R2 搭建个人无损 FLAC 私人听音室，本手册都将从底层架构到实战 DIY 一步步带你彻底掌握。

---

## 1. 音乐室能做什么？技术栈全景

在动手配置曲库前，先快速了解音乐室的核心能力矩阵与底层技术栈选型：

| 技术层次 | 核心技术 / API | 在音乐室中的具体职责 |
| :--- | :--- | :--- |
| 页面与数据注入 | **Astro 7 + Content Collections** | `src/pages/music.astro` 在服务端读取 `src/content/music/*.md`，将曲单序列化进 `#playlist-data-store` 隐藏节点，并把首曲封面注入 `<link rel="preload" fetchpriority="high">` 保首屏 LCP |
| 零阻塞按需调度 | **Island Scheduler (`src/core/island-scheduler.js`)** | 监听 `#music-island-root` 的 `pointerdown`（交互优先瞬间唤醒）或 `scheduleIdle(boot, 600)`（主线程空闲自动唤醒），动态 `import('../islands/music/engine.js')`，不阻塞首屏解析 |
| 全局持久化音频 | **HTML5 `<audio>` 单例 + Media Session API** | 挂载在 `window.__QUASAR_AUDIO_PLAYER__`，跨越 Astro 软路由切换不断流；对接操作系统锁屏与媒体快捷键（播放/暂停/上下曲） |
| 实时声学与流体视觉 | **Web Audio API (`AnalyserNode`) + Offscreen Canvas + GSAP 3** | 256 点 FFT 频谱采样驱动 `#music-bg` 低频鼓点缩放（`scale3d`）；12×12 离屏画布提取封面主色并区分深/浅主题映射 HSL；GSAP 3 驱动 4 个流体光斑与弹簧歌词 |
| 客户端五库缓存 | **IndexedDB (`QuasarMusicDB` v2)** | 持久化缓存元数据、内嵌封面、LRC 文本、实测音质规格、深浅流体调色板五大仓库，二次切歌零重复拉取 |
| 自动标签回退 | **`jsmediatags` v3.9.5（按需加载）** | 仅当某首曲目在 Markdown 中未填标题、歌手、专辑或封面时，才动态加载 `cdnjs` 上的 `jsmediatags` 读取音频文件内嵌 ID3 标签与专辑封面 |
| 后台歌词管理 | **Astro SSR API (`/api/admin/lyrics`)** | 支持在 `/admin` 后台在线预览与编辑 `.lrc` / `.txt` 文件，自动适配本地 `public/`、GitHub Contents API、Cloudflare R2 与外链只读预览 |

---

## 2. 源码目录与组件深度拆解

音乐室遵循 Quasar 的**就近自治孤岛架构（Co-located Islands）**，页面入口位于 `src/pages/music.astro`，全部视图模板、样式与客户端引擎集中在 `src/islands/music/` 目录。

### 2.1 页面入口：`src/pages/music.astro`

`music.astro` 声明了 `export const prerender = false;` 以兼容动态路由与 R2 链接重写，核心流程只有四步：

1. **安全读取集合**：调用 `getCollection('music')`，并用 `try/catch` 兜底，即使你清空了 `src/content/music/` 目录，页面也不会崩溃。
2. **标准化曲目 ID**：将 `post.id` 剥离 `.md` / `.mdx` 后缀及可能存在的 `music/` 前缀，生成干净的 `id` 字段（用于全站搜索跳转与 URL `#hash` 锚点定位）。
3. **直出首屏骨架与数据岛**：
   - 取出 `initialSong = playlist[0]`，在 `<head>` 中预加载其封面图；
   - 将完整 `playlist` 数组序列化到 `<div id="playlist-data-store" data-json={...} hidden aria-hidden="true"></div>`；
   - 将 `initialSong` 直接传给 `<MusicPlayerLeft initialSong={initialSong} />`，确保 JS 引擎尚未加载完毕时，首屏封面、歌名、歌手与音质徽章就已经完整可见。
4. **注册孤岛调度器**：通过 `registerIsland('music-island', ...)` 实现双触发唤醒——用户只要点击播放器任意区域（`pointerdown`）就立刻拉起 `engine.js`，否则等待主线程空闲 600ms 后静默水合。

### 2.2 孤岛组件全表（`src/islands/music/`）

| 文件路径 | 体积 / 定位 | 核心 DOM 结构与功能职责 |
| :--- | :--- | :--- |
| `Background.astro` | 10 行轻量外壳 | 渲染 `#music-bg`（`.music-bg-fluid`）容器及其内部 4 个弥散色块 `#blob-1` ~ `#blob-4`，上方覆盖 `.music-bg-overlay` 柔光遮罩层，实现 Apple Music 风格的流动氛围背景 |
| `PlayerLeft.astro` | 81 行左侧主控台 | 包含唱片封面盒（`#cover-box` / `#music-cover`）、可拖拽进度条（`#progress-container` / `#progress-fill`）、等宽时间与音质徽章（`#time-current`、`#quality-badge`、`#time-remaining`）、曲目元信息（`#music-title`、`#music-artist-album`）以及 6 枚带 `player-` 前缀的控制按钮（杜绝与顶栏 ID 冲突） |
| `RightPanels.astro` | 29 行右侧双视口 | 包含 `.music-right-viewport` 下的两个切换面板：默认激活的歌词面板 `#panel-lyrics`（内含 `#lyrics-container` 与 `#lyrics-wrapper`）和播放队列面板 `#panel-queue`（内置实时模糊搜索框 `#queue-search-input` 与列表 `#queue-items-list`） |
| `engine.js` | 1,260 行音频与动效核心 | 承载全局单例播放器、IndexedDB 缓存、Web Audio 节拍分析、流体背景取色、阻尼弹簧歌词、移动端物理吞吐 CD 动效、音质码率探测、MediaSession 与跨页跳转逻辑 |
| `style.css` | 响应式与深浅主题样式 | 定义桌面端双栏网格（`> 992px`）、移动端单栏切换（`<= 992px`）、液态毛玻璃按钮、`html.light-mode` 浅色适配以及 `html.perf-degraded` 低性能降级静态样式 |

> **关键细节**：`PlayerLeft.astro` 中的所有控制按钮均统一使用 `player-` 前缀（`#player-btn-prev`、`#player-btn-play`、`#player-btn-next`、`#player-btn-mode`、`#player-btn-lyric`、`#player-btn-toggle-view`），这样在 Astro View Transitions 过渡帧中，即使顶栏的 `#nav-play-btn` 与 `#nav-lyric-btn` 同时存在于 DOM 中，也绝不会发生 ID 冲突。

---

## 3. 核心架构解密：跨页不断音与引擎黑科技

理解 `src/islands/music/engine.js` 的设计逻辑，不仅能帮你排障，还能让你放心地二次开发。

### 3.1 `window.__QUASAR_AUDIO_PLAYER__` 如何穿越 View Transitions？

Astro 的 View Transitions（`ClientRouter`）在切换页面时会替换 `<body>` 内部节点，所有挂载在旧 DOM 上的事件监听器与局部组件状态都会被销毁。Quasar 通过**「音频核心常驻 `window`，UI 视图按需绑定与回收」**的分离模式彻底解决了断音问题：

1. **音频实例永不销毁**：首次初始化时检查 `window.__QUASAR_AUDIO_PLAYER__`；若不存在则创建 `new Audio()` 并设置 `crossOrigin = 'anonymous'`（为后续 Web Audio API 跨域频谱采样铺路）。整个浏览器标签页存活期间，全站永远共享这一个 `HTMLAudioElement`。
2. **自定义状态挂载在实例上**：当前播放曲目 `audio.currentSong`、已解析歌词数组 `audio.lyricsData`、当前高亮句 `audio.currentLyric` 与 `audio.currentLyricIndex`，以及复用的 Web Audio 节点（`audio._audioCtx`、`audio._analyser`、`audio._sourceNode`）全部附着在单例上，离开 `/music` 页面后状态丝毫不丢。
3. **切页精准清理副作用（`window.__QUASAR_MUSIC_CLEANUP__`）**：
   - `engine.js` 内部通过 `addAudioListener` 和 `addWindowListener` 注册所有与 `/music` 页面 DOM 强相关的事件，并把解绑函数收集到 `cleanupFns`；
   - 当用户点击导航离开 `/music` 触发 `astro:before-swap` 时，立刻调用 `window.__QUASAR_MUSIC_CLEANUP__()`：停止 `requestAnimationFrame` 节拍循环（`rAFBeatId`）、移除旧 DOM 相关的音频与窗口监听、清理 GSAP 歌词补间动画；
   - **唯独不调用 `audio.pause()`**，音频流在后台继续播放，并由常驻顶栏继续接管进度与歌词展示。
4. **重返音乐室无缝同步（`isReenteringPage`）**：
   - 当用户从其他页面再次回到 `/music`，`astro:page-load` 触发 `window.__QUASAR_BOOT_MUSIC__()`；
   - 引擎比对 `audio.currentSong.audioUrl` 与当前歌单，自动定位回正在播放的曲目索引；
   - 检测到 `isReenteringPage = true` 时，**跳过 `audio.pause()` 与 `audio.load()`**，直接复用内存中的 `audio.lyricsData` 瞬间渲染歌词并对齐到当前秒数，实现真正的「零卡顿、零重载重入」。
5. **竞态锁（`currentSessionId`）**：快速连续点击「下一首」时，每次调用 `loadSong()` 都会自增 `currentSessionId`。所有异步回调（拉取 LRC、HEAD 请求测码率、`jsmediatags` 解析、切歌动画回调）执行前都会校验 `sessionId !== currentSessionId`，一旦过期立刻丢弃，彻底杜绝「A 歌响起却显示 B 歌歌词」的竞态 Bug。

### 3.2 Web Audio 实时低频脉动与自适应双模流体背景

- **低频鼓点脉动（Beat Analyser）**：在非降级模式下，引擎通过 `audioCtx.createMediaElementSource(audio)` 将音频接入 `AnalyserNode`（`fftSize = 256`、`smoothingTimeConstant = 0.70`）。每帧 `requestAnimationFrame` 读取前 4 个低频频段（Bass）与整体响度，经过非对称线性插值（上升平滑系数 `0.35`，回落 `0.12`），实时驱动 `#music-bg` 的 `transform: scale3d(...)`，让背景光晕随鼓点呼吸。暂停时则平滑衰减回 `1.0` 并自动停止 rAF 循环，不空耗电量。
- **封面 12×12 离屏取色与深浅双调色板**：切换封面时，`updateFluidMeshBackground()` 将封面绘制到 12×12 离屏 `<canvas>`：
  - **暗色模式（Dark）**：直接采样 4 个角区像素（索引 `14`、`22`、`118`、`130`），保留封面原汁原味的深邃氛围；
  - **浅色模式（Light）**：调用 `sampleRegionAvg` 对左上、右上、左下、右下四个主视觉区域求 RGB 均值并转 HSL，将饱和度克制在 `<= 0.56`、明度温和映射到 `36% ~ 52%`，既忠实还原封面色相，又保证浅色模式下纯白歌词依然清晰可读；
  - 全局 `MutationObserver`（`window.__quasarMusicThemeObs`）监听 `<html>` 的 `class` 变化，切换深浅主题时零延迟重绘光斑与歌词配色，并将调色板写入 `QuasarMusicDB.meshStore`。

### 3.3 Apple Music 级阻尼弹簧歌词与移动端「物理吞吐 CD」

- **180ms 视觉提前量**：常量 `LYRIC_OFFSET = 0.18` 让歌词高亮比人声提前 180 毫秒触发，抵消人眼视觉追踪延迟。
- **真实阻尼谐振子曲线（`makeSpringEase`）**：歌词滚动并非生硬的整体容器平移，而是将外层 `#lyrics-wrapper` 归零，对屏幕视野内的每一行 `.music-lyric-row` 独立计算物理弹簧曲线与交错延迟（后续行每行叠加 `44ms`，最多 6 行，避免大跨度拖尾致晕），远离当前行的节点（`relDist < -6 || relDist > 10`）直接裁剪隐藏以节省合成开销。
- **景深柔焦与前奏五点倒计时**：已唱过的歌词瞬间通过原生 CSS `transition` 施加 `2.8px ~ 9.5px` 渐变高斯模糊退隐（Firefox 下自动关闭 `filter: blur` 防掉帧），下一句保持零模糊清晰预览；若第一句歌词前存在前奏，在距离首句 `<= 5` 秒时自动点亮 `#lyrics-countdown` 的 5 颗呼吸圆点。
- **移动端物理吞吐 CD 交互（`<= 992px`）**：手机竖屏下点击歌词或播放列表按钮时，`setViewMode()` 会用 `getBoundingClientRect()` 实时测量封面底边到进度条中线（`.music-progress-track`）的精确像素间距，驱动封面向下滑入进度条缝隙并同步动态更新 `clipPath: inset(0% 0% X% 0%)`，仿佛把一张实体 CD 推入吸入式光驱；关闭面板时则严格执行物理镜像倒放，将封面从缝隙中平滑吐出。

### 3.4 `QuasarMusicDB` 五大 IndexedDB 缓存仓库与码率探测

`engine.js` 打开名为 `QuasarMusicDB`（版本 `2`）的本地数据库，按音频 URL 为键分别维护 5 个仓库：

| Object Store | 缓存内容 | 工程收益 |
| :--- | :--- | :--- |
| `metaStore` | `{ title, artist, album }` | 避免重复触发 `jsmediatags` 解析音频头部 |
| `coverStore` | 封面 URL 或 ID3 提取出的 Base64 图片 | 即使原音频未配单独封面图，二次访问也能秒显内嵌专辑图 |
| `lyricStore` | 原始 `.lrc` 文本字符串 | 切歌或重返页面时歌词零网络耗时秒出 |
| `specStore` | `{ text, className }`（如 `FLAC 24bit / Hi-Res • 2480kbps`） | 缓存 `detectRealAudioSpecs()` 的 `HEAD` 探测结果 |
| `meshStore` | `v2:{imgSrc}` 对应的 `{ dark, light }` 四色光斑调色板 | 跳过离屏 Canvas 重绘与像素遍历 |

其中 `detectRealAudioSpecs()` 会在音频 `loadedmetadata` 获取到精确时长 `audio.duration` 后，向 `audioUrl` 发送一次轻量 `HTTP HEAD` 请求读取 `content-length`，按公式 $\text{kbps} = \text{round}\left(\frac{\text{fileSize} \times 8}{\text{duration} \times 1000}\right)$ 计算真实平均码率：凡扩展名属于 `FLAC`、`WAV`、`ALAC`、`APE` 均点亮金色无损徽章（`.lossless`），码率超过 `2000 kbps` 自动标注 `24bit / Hi-Res`，否则标注 `16bit / 44.1kHz`。

---

## 4. 全站联动：顶栏、搜索框与全局右键菜单

音乐室通过两个自定义全局事件与全站其他孤岛松耦合通信：
- `nav-update-music-ui`：通知顶部导航栏刷新播放状态、曲目标题与进度环；
- `quasar:lyric-change`（`detail: { lyric, index }`）：实时广播当前高亮歌词文本。

### 4.1 顶部液态导航栏（`src/islands/navbar/`）

只要任意曲目加载了 `audio.src`，顶栏右侧 `src/islands/navbar/Actions.astro` 便会自动浮现三组迷你控件：
1. **播放/暂停按钮（`#nav-play-btn`）**：内置环形进度指示器（`#nav-pause-countdown-bar`），在站内任何页面一键控制启停；
2. **桌面端顶栏歌词开关（`#nav-lyric-btn`）**：点击后将当前滚动的实时歌词嵌入顶栏中央胶囊展示；
3. **悬停音量气泡（`#nav-volume-wrapper`）**：悬停展开 `#nav-volume-slider`（`0 ~ 1`，步进 `0.01`），点击喇叭图标快速静音/恢复；
4. **移动端歌词卡片（`src/islands/navbar/mobile/MobileDrawer.astro`）**：手机端打开汉堡抽屉菜单时，若音乐正在播放，抽屉内会自动展示实时歌词看板，标题可通过 `src/config.ts` 中的 `NAVBAR_CONFIG.mobileLyricTitle` 自定义（默认为 `'Lyric Card'`）。

### 4.2 全站模糊搜索直达点歌

在任意页面按下 `Ctrl + K`（macOS 为 `Cmd + K`）打开站内搜索框，输入歌名或歌手点击结果时：
- 若当前已在 `/music` 页面，搜索孤岛（`src/islands/navbar/search/engine.js`）直接派发 `window.dispatchEvent(new CustomEvent('quasar:play-song', { detail: { key, title } }))`，音乐引擎调用 `findSongIndex()` 按 `id` → 精确 `title` → 模糊 `title` → 音频文件名四级匹配并立即切歌播放；
- 若当前在其他页面，搜索孤岛会将目标曲目写入 `sessionStorage.setItem('quasar_jump_key', key)` 后跳转至 `/music`，引擎启动后自动消费该键并切歌；
- 你也可以直接在文章或外部分享中使用带锚点的直达链接（如 `/music#01-event-horizon`），引擎同样会在启动时自动识别 `window.location.hash` 并定位播放。

### 4.3 全局自定义右键菜单（`src/islands/context-menu/engine.js`）

当你在全站任意页面右键唤出 Quasar 自定义菜单时，只要 `window.__QUASAR_AUDIO_PLAYER__?.src` 已有加载曲目，菜单顶部快捷区下方就会自动插入一条 `.qcm-music-bar` 迷你控制条：
- 左侧显示当前歌名与歌手，点击直接软跳转回 `/music`；
- 右侧提供一键播放/暂停按钮，阅读长文时无需把鼠标移到顶栏即可随时控音。

---

## 5. `src/content/music/*.md` 完整写法与实战模板

每一首曲目都是 `src/content/music/` 目录下的一个独立 Markdown 文件（无需正文内容，全靠 Frontmatter 描述）。默认歌单顺序由文件名按字典序决定，强烈建议使用 `01-`、`02-`、`03-` 两位数前缀。

### 5.1 Frontmatter 字段规范表

| 字段名 | 类型 | 是否必填 | 作用与回退行为 |
| :--- | :--- | :---: | :--- |
| `title` | `string` | 推荐必填 | 曲目名称。留空时引擎会先尝试按音频文件名 `歌名-歌手.mp3` 拆分，再回退调用 `jsmediatags` 读取内嵌 ID3 标题 |
| `artist` | `string` | 推荐必填 | 歌手 / 创作者名称。留空时同上自动回退解析，最终兜底 `'未知歌手'` |
| `album` | `string` | 可选 | 所属专辑名称。留空时兜底 `'未知專輯'` |
| `audioUrl` | `string` | **必填** | 音频文件地址。支持站内相对路径（`/music/xxx.mp3`）或任意 HTTPS / R2 外链，支持浏览器原生可解码的 MP3、M4A、OGG、FLAC、WAV |
| `lyricUrl` | `string` | 可选 | 同步歌词 `.lrc` 文件路径或 HTTPS 链接。留空则歌词面板居中展示「純音樂」 |
| `coverUrl` | `string` | 可选 | 正方形专辑封面路径或外链（支持 WebP / JPG / PNG / SVG）。留空时尝试读取音频内嵌 ID3 封面，若仍无则自动展示内置红心黑胶 SVG（`DEFAULT_VINYL_COVER`） |

### 5.2 四种常见场景的复制即用模板

#### 模板 A：站内静态音频 + 同步歌词 + 矢量封面（标准写法）

创建 `src/content/music/04-midnight-rain.md`：

```yaml
---
title: "Midnight Rain"
artist: "Quasar Acoustic"
album: "Late Night Coding"
audioUrl: "/music/midnight-rain.mp3"
lyricUrl: "/music/midnight-rain.lrc"
coverUrl: "/music/midnight-rain.webp"
---
```

#### 模板 B：Cloudflare R2 托管无损 FLAC 音轨（触发金色 Hi-Res 徽章）

创建 `src/content/music/05-aurora-lossless.md`：

```yaml
---
title: "Aurora Borealis (24-bit Master)"
artist: "Nordic Synth Lab"
album: "Polaris Sessions"
audioUrl: "https://cdn.example.com/music/aurora-borealis.flac"
lyricUrl: "https://cdn.example.com/music/aurora-borealis.lrc"
coverUrl: "https://cdn.example.com/music/aurora-borealis.webp"
---
```

#### 模板 C：纯音乐 / 白噪音（无歌词模式）

创建 `src/content/music/06-deep-focus-rain.md`：

```yaml
---
title: "雨夜书房 · 专注白噪音"
artist: "Ambient Field"
album: "Focus Loops"
audioUrl: "https://cdn.example.com/music/deep-focus-rain.mp3"
lyricUrl: ""
coverUrl: "/music/event-horizon.svg"
---
```

#### 模板 D：极简全自动模式（仅填音频外链，交由 `jsmediatags` 自动提取 ID3 与内嵌封面）

```yaml
---
title: ""
artist: ""
album: ""
audioUrl: "https://cdn.example.com/music/Starlight-Voyager.mp3"
lyricUrl: ""
coverUrl: ""
---
```

> **提示**：如果你依赖 `jsmediatags` 自动读取外链 MP3 的 ID3 封面，目标音频服务器必须返回正确的 CORS 响应头（`Access-Control-Allow-Origin: *`），否则浏览器会拦截跨域二进制读取。推荐显式填写 `title`、`artist`、`coverUrl`，可省去一次额外 CDN 脚本加载与跨域头部探测。

---

## 6. `.lrc` 同步歌词格式规范与制作技巧

Quasar 的歌词解析器（`parseLrc`）采用标准正则 `/\[(\d{2}):(\d{2})\.(\d{2,3})\]/`，兼容 2 位百分秒（`.xx`）和 3 位毫秒（`.xxx`）两种时间精度，并会自动按时间升序排列。

### 6.1 标准 `.lrc` 文件示范

将文件保存为 **UTF-8（无 BOM）** 编码，例如 `public/music/event-horizon.lrc`：

```text
[ti:Event Horizon]
[ar:Quasar Soundscapes (CC0)]
[al:Orbital Drift]
[00:00.00]Event Horizon — Quasar Soundscapes (CC0 Public Domain)
[00:04.00]Beyond the quiet rim of night, starlight begins to bend
[00:10.00]A cobalt pulse across the void where time and distance blend
[00:16.50]Drifting through the silent arc, unhurried, weightless, clear
[00:23.00]Every distant constellation feels softly, gently near
[00:29.50]Event Horizon · Royalty-Free CC0 Demo Track for Quasar 2.0 RC
```

### 6.2 编写与排错要点

1. **避免同一行写多个时间戳**：当前解析器每行使用 `timeReg.exec(line)` 提取首个时间戳（如 `[00:12.40]`）。如果从网上下载的压缩版 LRC 出现 `[00:12.40][01:28.10]副歌歌词`，请先将其拆成两行独立时间戳，否则第二遍副歌时不会高亮。
2. **元数据标签自动忽略**：`[ti:...]`、`[ar:...]`、`[al:...]`、`[by:...]` 等元信息行不匹配数字时间戳，会被解析器安全跳过，不会误渲染到歌词流中。
3. **空行过滤**：只有时间戳没有文字的空行（如 `[00:45.00]`）会被 `if (text)` 过滤掉；如果你希望在间奏处留白停顿，可以放一个全角或音乐符号（如 `[00:45.00] ♪`）。
4. **善用前奏倒计时**：只要第一句歌词的时间戳大于 `00:05.00`（例如 `[00:14.20]`），引擎就会在前奏最后 5 秒自动触发 `#lyrics-countdown` 的五点渐亮倒计时动画。

---

## 7. 开箱即用的 3 首 CC0 内置示范曲库

克隆 Quasar 仓库后，你无需寻找任何素材即可直接体验完整的音乐室功能。仓库在 `src/content/music/` 与 `public/music/` 下内置了 3 首 **CC0（无版权公有领域）** 宇宙氛围原创音轨，配套极简矢量 SVG 封面与同步歌词：

| 歌单文件 | 曲名 | 音频文件（`public/music/`） | 歌词与封面 |
| :--- | :--- | :--- | :--- |
| `01-event-horizon.md` | Event Horizon | `event-horizon.mp3`（~564 KB） | `event-horizon.lrc` / `event-horizon.svg` |
| `02-blue-marble-echoes.md` | Blue Marble Echoes | `blue-marble-echoes.mp3`（~564 KB） | `blue-marble-echoes.lrc` / `blue-marble-echoes.svg` |
| `03-starlight-nocturne.md` | Starlight Nocturne | `starlight-nocturne.mp3`（~564 KB） | `starlight-nocturne.lrc` / `starlight-nocturne.svg` |

当你准备上线个人歌单时，直接删除上述 3 组文件并放入自己的曲目即可。

---

## 8. `/api/admin/lyrics` 后台歌词在线编辑助手

在浏览器登录 `/admin/content` 编辑 `music` 集合条目时，无需切回本地编辑器修改 `.lrc` 文件——后台内置的歌词编辑器直接对接 `src/pages/api/admin/lyrics.ts`（需通过 `requireAdminSession` 管理员鉴权）。

### 8.1 四种后端存储的自动路由机制

| `lyricUrl` 形态 | `GET /api/admin/lyrics?url=...` | `PUT /api/admin/lyrics` | 写入权限与细节 |
| :--- | :--- | :--- | :--- |
| 站内路径（`/music/*.lrc`）+ 本地模式 | 读取本地 `public/<rel>` | 自动创建父目录并 UTF-8 写入 `public/<rel>` | 可读写；路径经 `sanitizeRelativeLyricPath` 校验，仅放行 `.lrc` / `.txt` 并防 `..` 目录穿越 |
| 站内路径（`/music/*.lrc`）+ GitHub 模式 | 调用 GitHub Contents API 读取 `public/<rel>` 并返回 `sha` | Base64 编码后提交 Commit `chore(music): update lyrics <rel>` | 可读写；自动处理新建或带 `sha` 覆盖更新 |
| 已绑定 Cloudflare R2 域名路径 | 匹配 `r2PublicBase` 前缀后直接 `r2.get(key)` | 直接 `r2.put(key, content)`，附带 `text/plain; charset=utf-8` 与 `max-age=300` | 可读写；秒级生效，无需触发重新构建 |
| 其他第三方 `http(s)://` 外链 | 经 `isSafeExternalHttpUrl`（防 SSRF 内网探测）校验后代理拉取 | 返回 `400` 提示只读 | 仅支持在线预览，如需编辑请迁移至 `/music/*.lrc` 或自有 R2 |

> **安全提醒**：`lyrics.ts` 严格限制了文件扩展名（仅允许 `.lrc` 与 `.txt`）并锁定 `public/` 根目录边界；所有外部链接拉取前都会经过 `isSafeExternalHttpUrl` 拦截私有网段与回环地址。

---

## 9. Cloudflare R2 音频托管与 CSP 自动放行

单首无损 FLAC 动辄 30 ~ 60 MB，即便是 320kbps MP3 也有 8 ~ 12 MB，直接提交到 Git 仓库不仅会拖慢构建速度，还容易触发 Cloudflare Workers 静态资源体积限制。最佳实践是**全量音频托管至 Cloudflare R2**。

### 9.1 自动化同步方案（推荐）

1. 在 `.env` 与 Cloudflare 构建变量中配置 `PUBLIC_CDN_URL=https://cdn.example.com`（指向你绑定了自定义域名的 R2 存储桶，详见 **02 篇**）。
2. 把音频、歌词与封面照常放在本地 `public/music/`，Markdown 中照常写站内相对路径 `/music/xxx.mp3`。
3. 部署前运行 R2 同步脚本（`scripts/sync-r2.mjs`），脚本会自动将 `public/music/` 增量上传到 R2，并在构建阶段把资源路径无缝指向你的 R2 CDN 域名。
4. 如果你使用 **Admin 后台媒体库** 直接上传音频到 R2，复制返回的 `https://cdn.example.com/music/...` 填入 `audioUrl` 即可。

### 9.2 CORS 跨域配置（启用 Web Audio 鼓点脉动与 Canvas 取色的前提）

由于音乐室为 `<audio>` 和封面 `new Image()` 开启了 `crossOrigin = 'anonymous'`，请务必在 Cloudflare R2 存储桶的 **Settings → CORS Policy** 中添加以下规则，否则 Web Audio 频谱分析会被浏览器的同源策略静音或报错：

```json
[
  {
    "AllowedOrigins": [
      "https://example.com",
      "http://localhost:4321"
    ],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "Origin", "Accept"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 86400
  }
]
```

> **为什么必须暴露 `Content-Length`？** 音乐室的 `detectRealAudioSpecs()` 依靠 `HEAD` 响应里的 `Content-Length` 计算真实码率（kbps）；如果不配置 `ExposeHeaders`，跨域请求下前端将读不到文件大小，只能回退显示「高清 / 无损」而无法展示精确码率。

### 9.3 Strict Nonce CSP 自动放行原理

你**无需**为了外链音频或封面手动去改写 CSP 响应头。`src/lib/csp-policy.ts` 内置了双层自动放行机制：

1. **R2 源自动全链路放行**：`extractSafeR2Origin()` 读取 `PUBLIC_CDN_URL` / `R2_PUBLIC_BASE_URL` 后，自动将该域名加入 `img-src`、`media-src`、`connect-src`；
2. **全站 Markdown 自动扫描（`collectSiteMarkdownAutoOrigins`）**：服务端中间件会扫描 `src/content/music/*.md`（带 5 分钟内存缓存），自动将每首歌的：
   - `coverUrl` 域名加入 `img-src`；
   - `audioUrl` 域名加入 `media-src`；
   - `lyricUrl` 域名加入 `connect-src`（供 `fetch(url)` 拉取 `.lrc`）；
   - 同时内置放行 `https://cdnjs.cloudflare.com`（用于按需加载 `jsmediatags`）。

因此即使访客先打开首页 `/` 再通过 View Transitions 软跳转到 `/music`，首屏下发的严格 CSP 策略也已经提前放行了所有音乐外链源，绝不会出现资源被拦截的尴尬。

---

## 10. 进阶 DIY 定制指南

### 10.1 隐藏音乐室频道

如果你的博客不需要音乐板块，打开 `src/config.ts`，从 `NAVBAR_CONFIG.navItems` 中删除音乐条目即可：

```ts
export const NAVBAR_CONFIG = {
  navItems: [
    { label: '文章', url: '/posts' },
    // { label: '音乐', url: '/music' }, // 注释或删除此行即可在顶栏隐藏
    { label: '相册', url: '/albums' },
    // ...
  ],
};
```

### 10.2 定制默认黑胶 SVG 与个性化封面

- 当某首歌没有设置 `coverUrl` 且音频内无 ID3 封面时，引擎会使用 `src/islands/music/engine.js` 第 21 行的常量 `DEFAULT_VINYL_COVER`（一枚内置的暗黑红心黑胶 SVG）。你可以直接替换为自己的品牌色 SVG Data URI。
- 推荐为每首歌准备 `600×600` 至 `1000×1000` 的正方形 WebP 或极简 SVG 封面（可参考 `public/music/event-horizon.svg` 的径向渐变几何风格，单文件仅 1.5 KB，秒开且在 12×12 Canvas 取色时能产出极具层次感的流体渐变）。

### 10.3 调整歌词提前量与弹簧手感

如果你觉得蓝牙耳机延迟偏大，或更喜欢干脆利落的滚动手感，可以直接在 `src/islands/music/engine.js` 中微调两个位置：
- **第 22 行**：`const LYRIC_OFFSET = 0.18;` —— 增大数值（如 `0.30`）会让歌词更早跳行，设为 `0` 则严格按时间戳触发。
- **第 1138 ~ 1141 行**：调节 `staggerDelay`（默认 `0.044` 秒/行）和弹簧刚度 `stiffness`（默认 `190`）与阻尼 `damping`（默认 `25.0`），数值越大回弹越克制。

### 10.4 低性能降级模式（`PerformanceGuard`）表现

当全站帧率守护检测到设备掉帧，或用户在顶栏手动点击性能图标切入静默模式（`html.perf-degraded` / `sessionStorage['quasar-perf'] = 'degraded'`）时，音乐室会监听 `quasar-perf-status` 事件并自动执行 4 项优雅降级：
1. 暂停 4 个流体光斑的 GSAP 漂移补间（`pauseFluidAnimation()`），改用静态主色 `--degraded-dominant` 兜底；
2. 跳过 Web Audio `AnalyserNode` 频谱分析与每帧 `scale3d` 缩放；
3. 歌词滚动关闭逐行弹簧与高斯模糊，切回轻量整块 `power3.out` 平移；
4. 移动端切换歌词/列表跳过物理 `clipPath` 吞吐动画，直接瞬切面板。

---

## 11. 常见问题排查（Troubleshooting）

| 现象 | 常见原因 | 排查与解决步骤 |
| :--- | :--- | :--- |
| 点击播放按钮有进度条在走，但完全没有声音 | R2 或第三方音频外链未配置 CORS，导致 `audio.crossOrigin = 'anonymous'` 配合 `createMediaElementSource()` 触发浏览器的跨域静音保护 | 检查浏览器 DevTools Console 是否有 `MediaElementAudioSource outputs zeroes due to CORS access restrictions`。按 **第 9.2 节** 为 R2 存储桶补齐 CORS 策略即可立即恢复 |
| 切歌后背景颜色一直是纯黑，没有提取封面色彩 | 外链封面图缺少 `Access-Control-Allow-Origin` 头，导致 12×12 Canvas 读取 `getImageData()` 时抛出 Tainted Canvas 异常 | 将封面图放到站内 `public/music/` 或配置了 CORS 的 R2 存储桶 |
| 修改了 `.lrc` 文件内容或更新了曲目标题，但浏览器里显示的还是旧版 | `QuasarMusicDB` IndexedDB 按 `audioUrl` / `lyricUrl` 持久化缓存了旧数据 | 打开浏览器 DevTools → **Application → IndexedDB → QuasarMusicDB**，删除对应 store 记录或清空整库后刷新；生产环境更新文件建议更改文件名或加版本号查询串（如 `?v=2`） |
| 音频可以播放，但音质徽章只显示 `FLAC • 无损`，没有显示具体 `kbps` | 目标音频服务器未在 CORS `ExposeHeaders` 中暴露 `Content-Length`，或禁用了 `HEAD` 方法 | 在 R2 CORS 策略中添加 `"AllowedMethods": ["GET", "HEAD"]` 与 `"ExposeHeaders": ["Content-Length"]`，并清空 `QuasarMusicDB` 中的 `specStore` 后重新播放 |
| 在 `/admin` 中编辑歌词提示「外部域名歌词仅支持预览」 | `lyricUrl` 填写的是第三方站外链接，既不是 `/music/...` 相对路径，也不是当前绑定的 R2 公网域名 | 将 `.lrc` 文件迁入 `public/music/` 或上传到绑定的 R2 存储桶，刷新后即可解锁在线保存 |
| 首次打开 `/music` 页面不会自动播放音乐 | 现代浏览器（Chrome / Safari / Firefox）严格执行 Autoplay Policy，禁止在无用户手势前自动发声 | 属于浏览器安全规范的预期行为。引擎中 `safePlayAudio()` 已捕获拒绝异常并回落为播放图标状态，用户点击任意播放键或从站内搜索点击切歌（具备用户手势上下文）即可正常发声 |
