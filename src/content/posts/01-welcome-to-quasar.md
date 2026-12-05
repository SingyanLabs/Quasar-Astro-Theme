---
title: "欢迎使用 Quasar 2.0 RC：全站板块与交互模块导览"
subtitle: "11 大内置板块与同构孤岛功能全景说明"
description: "详细介绍 Quasar 2.0 RC 各个页面板块、交互孤岛（开屏、3D 地球、文章、语阁、时刻、相册、音乐、友链、右键菜单与 PWA）的用途与工作原理。"
pubDate: 2026-12-05
category: "Documentation"
tags: ["Quasar", "Guide", "Modules"]
readTime: "6 min read"
draft: false
---

本文档详细介绍 Quasar 2.0 RC 各个页面板块、交互孤岛（Islands）以及底层功能模块的用途与工作原理，方便开发者理解、裁剪或二次开发。

---

## 1. 开屏动画（`src/islands/intro/`）
- **组件文件**：`Intro.astro`、`IntroWord.astro`、`engine.js`
- **功能用途**：首次进入首页时播放主题默认的 **Quasar** 蓝色方块抛物线弹跳入场动画。蓝点依次在字母 `u` → `r` → `a` 之间完成三段弹性抛物线跃迁，待页面资源就绪后从中心扩张为全屏主题色圆幕并平滑淡出。
- **联动机制**：
  - 扩张淡出瞬间派发 `intro-reveal` 事件（并设置 `window.__quasarIntroRevealed = true`），通知 3D 地球同步拉起入场推镜动画。
  - 淡出完成后派发 `intro-complete` 事件（设置 `window._introHasPlayed = true`），触发首页标题、底部简介逐字淡入以及天气定位请求。
  - 开启低性能模式（`perf-degraded`）或路由返回首页时自动跳过，避免重复打扰。

## 2. 3D 生态地球（`src/islands/earth/`）
- **组件文件**：`Earth.astro`、`engine.js`、`style.css`
- **构建期数据源**：`src/pages/earth-telemetry.json.ts`（构建期拉取 NASA EONET v3 实时风暴与地表热异常事件快照）
- **核心视觉与特性**：
  - **零黑球程序化底纹**：在 NASA 高清贴图下载完成前，着色器自动渲染深海蓝星、柔和陆地与极地冰盖底纹；贴图就绪后在 `0.45s` 内平滑交叉淡入，彻底告别黑球闪现。
  - **实时天文与生态层**：真实太阳晨昏线与三波段瑞利散射、行星风带流动云层、台风螺旋雨带、火山/野火地表热斑、全球洋流流线、高精度环形山月球、天文经纬轨道环、星座星图与深色银河 / 浅色晴空双境穹顶。
  - **移动端与性能适配**：自动计算移动端相机视距，着色器针对移动端 fp16 精度防溢出优化；支持 `mini` 迷你模式（用于外链安全守卫弹窗）。

## 3. 首页互动挂件（`src/islands/widgets/`）
- **WeatherWidget（天气与实时时钟）**：支持浏览器定位与 IP 定位回退，展示当前天气与未来 3 小时预报；桌面端支持卡片磁吸拖拽（`magnetic-drag.js` 按需加载 `gsap/Draggable`）；移动端默认收起在屏外，点击右下角悬浮按钮展开时才启动时钟与定位请求。
- **QuoteWidget（每日语录）**：展示 `SITE_CONFIG.quotes` 语录库，呼吸灯每完成 5 次周期自动轮换，点击呼吸球可手动切换。
- **StudioWidget / BioFooter**：展示工作室入口与左下角个人简介，支持开屏后逐字入场动效。

## 4. 全局液态毛玻璃导航栏与站内检索（`src/islands/navbar/`）
- **子组件**：`Navbar.astro`、`Logo.astro`、`Progress.astro`、`Center.astro`、`Actions.astro`、`mobile/MobileDrawer.astro`、`search/SearchModal.astro`
- **功能用途**：
  - 黑曜石液态毛玻璃背景（深浅双模式自适应），在 View Transitions 切页时保持静止不闪烁。
  - **文章阅读进度环**：进入文章详情页后，左侧自动显示环形阅读进度与当前章节标题平滑切换。
  - **跨页迷你音乐控制器**：音乐播放时顶部自动展开曲目名、环形进度、播放/暂停、音量与实时歌词条。
  - **全站模糊检索（`Cmd/Ctrl + K`）**：首次打开搜索框时才按需加载 `search/engine.js` 与构建期生成的 `/search-index.json`，支持文章、语阁、时刻与友链检索。
  - **主题切换与性能降级开关**：一键切换深/浅色模式与高性能/轻量模式，顶部弹出带倒计时圆环的状态提示胶囊。

## 5. 文章系统与 LaTeX 数学公式（`src/islands/posts/` & `src/pages/posts/`）
- **功能用途**：
  - 列表页支持按分类筛选、阅读时长估算与卡片入场编排。
  - 详情页支持自动生成目录（TOC）、代码语法高亮（Prism）、阅读进度联动以及图片点击灯箱预览。
  - **原生 LaTeX 数学公式**：通过 Astro 7 `unified` 管道内置 `remark-math` + `rehype-katex`，支持行内公式 `$E = mc^2$` 与块级公式 `$$...$$`；KaTeX 样式仅在文章详情页异步加载，并针对深浅模式与移动端超长公式横向滚动做了完整适配。

## 6. 星空语阁（`src/islands/notes/` & `src/pages/notes/`）
- **功能用途**：文学摘录与灵感卡片空间。
  - 每次访问采用 Fisher-Yates 算法随机洗牌，页首配有「此刻一语（`FeaturedQuote`）」随机抽签高亮卡片。
  - 点击卡片触发 FLIP + `clip-path` 电影级展开专注阅读层，关闭时精准恢复原滚动位置。
  - 每条语阁均预渲染独立的 SEO 友好路由 `/notes/[slug]`，方便分享与搜索引擎收录。

## 7. 时刻时间线（`src/islands/moments/` & `src/pages/moments/`）
- **功能用途**：类朋友圈 / 即刻轻动态时间流。
  - 支持按年份与月份筛选、多图宫格预览（联动零闪烁灯箱）、互动点赞粒子动效。
  - 移动端支持列表视图与沉浸流视图无缝切换，顶栏采用与导航栏同源的液态毛玻璃。
  - 每条动态均生成独立预渲染单页 `/moments/[slug]`。

## 8. 边缘加速相册与零闪烁灯箱（`src/islands/albums/`、`src/islands/lightbox/`、`src/pages/api/albums.ts`）
- **相册系统**：支持对接共享相册数据源，内置瀑布流排版、单连接 IndexedDB 本地缓存（避免重复下载缩略图）、WebP 自适应缩放与视频流解析回退。
- **零闪烁灯箱（Lightbox）**：
  - 样式表（`public/styles/lightbox.css`）与引擎（`engine.js`）在首次点击图片时按需加载，零首屏开销。
  - 支持从缩略图位置平滑缩放展开、离屏预解码高清原图无闪烁替换、底部展示像素尺寸（`W × H px`）与 EXIF 相机/参数信息，并配有「画圈 → 打钩」高清就绪状态胶囊。

## 9. 跨页沉浸音乐室（`src/islands/music/` & `src/pages/music.astro`）
- **功能用途**：
  - 基于全局持久化音频实例 `window.__QUASAR_AUDIO_PLAYER__`，切换博客任意页面音乐不中断。
  - 支持 LRC 同步滚动歌词、动态氛围封面背景，并与顶栏迷你播放器及全局右键菜单实时双向同步。
  - 主题默认内置 3 首 **CC0 无版权环境纯音乐**（`public/music/`）及配套矢量封面与同步 LRC 歌词，开箱即用。

## 10. 友链、外链守卫与多星归结中转页（`src/islands/friends/`、`src/islands/external-guard/`、`src/pages/relay.astro`）
- **友链页**：现代极简留白卡片布局、一键复制本站 JSON 信息面板，以及原点扩散式 `GentleModal` 交互弹窗。
- **外链安全守卫（`ExternalLinkGuard`）**：点击站外链接时弹出带迷你 3D 地球的安全确认框。
- **Relay 中转页（`/relay`）**：支持携带目标地址参数执行单次多星归结跃迁动效后平滑跳转。

## 11. 全局液态毛玻璃右键菜单、PWA 与异常页
- **自定义右键菜单（`src/islands/context-menu/`）**：在页面任意空白或文字处右键呼出（按住 `Shift + 右键` 可临时使用浏览器原生菜单），支持快捷导航、跨页切歌/暂停、随机漫游、选词搜索等；样式表与引擎均按需懒加载。
- **全局 PWA（`public/manifest.json`、`public/sw.js`）**：零第三方依赖的离线缓存方案，支持桌面端与手机端安装为独立 App。
- **离线小游戏（`/offline`）**：断网访问未缓存页面时自动展示 60fps「引力拾星」Canvas 小游戏，内置 36 扇区避障自动领航 AI。
- **异常页（`/404`、`/403`）**：`/404` 保留原点扩散返回首页动效；`/403` 为 100% 零外部依赖单文件静态页，可在极端流量下零子请求独立响应。