<div align="right">
  <a title="English" href="/README.md">English</a>
</div>
<div align="left">
<img src="./.source/Quasar-logo.svg" height="220" alt="Quasar Logo" />

# 🌌 Quasar v2.0 RC - A cosmic-inspired Astro theme

> 一款灵感源自宇宙的 Astro 主题，以地球的稳定性为基础。设计简洁、性能卓越，为流畅地书写博客而生。
>
> 基于 Astro v7 构建，采用**同构就近孤岛架构（Co-located Islands Architecture）**、静态优先路由、零依赖全局 PWA 离线支持、原生 LaTeX 数学公式、内置 CC0 无版权示例音乐与电影级视图过渡。

![Version](https://img.shields.io/badge/Version-2.0_RC-015EFB?style=for-the-badge)
![Astro](https://img.shields.io/badge/Astro-v7-FF5D01?style=for-the-badge&logo=astro&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Ready-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-v24+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Offline_Ready-015EFB?style=for-the-badge&logo=pwa&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-success?style=for-the-badge)

## 📚 完整文档中心

全部主题说明文档已直接整合在 `src/content/posts/` 目录下，克隆运行后即可在博客的「文章（`/posts`）」频道直接阅读并体验实时排版与 LaTeX 公式渲染：

| 内置说明文章 | 内容说明 |
| :--- | :--- |
| [🧩 01 · 全站板块与交互模块导览](./src/content/posts/01-welcome-to-quasar.md) | 全站 11 大板块与交互孤岛详细说明（开屏、3D 地球、文章、语阁、时刻、相册、音乐、友链、右键菜单、PWA） |
| [🏗️ 02 · 孤岛架构与 Lighthouse 满分实践](./src/content/posts/02-architecture-and-performance.md) | 同构就近孤岛架构、`island-scheduler.js` 生命周期、代码分包策略与首屏零阻塞优化原理 |
| [⚙️ 03 · 站点配置手册（src/config.ts）](./src/content/posts/03-configuration-guide.md) | `src/config.ts` 全量配置字段说明、频道裁剪、地球坐标与主题色定制 |
| [✍️ 04 · 内容创作、LaTeX 公式与无版权音乐](./src/content/posts/04-content-and-latex-guide.md) | 五大 Content Collections 规范、可实时渲染的 KaTeX 数学公式演示与 CC0 音乐/LRC 替换教程 |
| [🚀 05 · 多平台部署指南](./src/content/posts/05-multi-platform-deployment.md) | 平台无关部署说明：Node.js 自托管、Vercel、Netlify、Cloudflare Pages 与纯静态托管适配步骤 |

## ✨ 2.0 RC 更新亮点

* ⚡ **桌面端 Lighthouse 满分性能**：重构为同构就近孤岛架构，拆离 GSAP 插件与 Three.js 按需加载、消除顶栏首屏强制重排、灯箱与右键菜单样式按需注入、中英文字体分离延迟加载。
* 🪐 **零黑球闪现的 3D 生态地球**：内置程序化深海蓝星着色器底纹，从第 1 帧即呈现通透蔚蓝星球并平滑过渡至 NASA 实景贴图；支持移动端自适应视距与 60fps 流畅低性能模式。
* 📐 **文章页原生 LaTeX 数学公式**：通过 Astro 7 官方 `unified` 管道集成 `remark-math` + `rehype-katex`，文章页按需异步加载 KaTeX 样式，完整适配深浅双模式与移动端横向滚动。
* 🎵 **内置 CC0 无版权示例音乐**：移除全部版权曲目，预置 3 首原创 CC0 无版权环境纯音乐（`public/music/`）、极简宇宙矢量封面与同步 LRC 歌词，克隆即享完整播放体验。
* 🔌 **平台无关、去厂商绑定**：移除特定平台配置依赖，默认内置标准 `@astrojs/node` 独立适配器，可在任意平台自由部署。

## 📸 截图预览 (Screenshots)

<img src="./.source/Screenshot-desktop.png" height="320" alt="Quasar Screenshot Desktop" />
<img src="./.source/Screenshot-mobile.png" height="320" alt="Quasar Screenshot Mobile" />

📢 **在线预览**: [Quasar Official](https://demo.singyan.top/)

## 🚀 核心功能图鉴 (Core Features)

* 🎬 **主题专属 `Quasar` 开屏动画（`src/islands/intro/`）**：标志性蓝色方块在 `Quasar` 字标上完成三段弹性抛物线跃迁，随后从中心扩张为全屏蓝幕并与 3D 地球推镜无缝衔接。
* 🪐 **动态 3D 生态地球 & 互动主页（`src/islands/earth/`、`src/islands/widgets/`）**：实时太阳晨昏线、三波段瑞利散射、行星风带流动云层、NASA EONET v3 遥测（`/earth-telemetry.json`）、环形山月球、天文轨道环、星座星图与深浅双境穹顶，搭配可磁吸拖拽的天气、语录与工作室毛玻璃挂件。
* 📝 **深度长文 & 星空语阁（`src/islands/posts/`、`src/islands/notes/`）**：类型安全 Markdown + LaTeX 数学公式、按需检索索引（`/search-index.json`）、RSS（`/rss.xml`）与 JSON-LD；语阁支持 Fisher-Yates 随机洗牌、「此刻一语」随机抽签、FLIP 展开专注阅读与独立 `/notes/[slug]` 路由。
* 📸 **相册系统 & 零闪烁灯箱（`src/islands/albums/`、`src/islands/lightbox/`）**：瀑布流排版、单连接 IndexedDB 缓存、WebP 缩略图与视频流解析；灯箱支持离屏预解码无闪烁高清替换、EXIF 相机信息及「画圈 → 打钩」高清就绪提示。
* 💭 **瞬间动态（`src/islands/moments/`）**：类朋友圈时间线记录流，支持年月筛选、互动点赞、移动端双视图切换及独立 `/moments/[slug]` 单页。
* 🎵 **沉浸跨页音乐室（`src/islands/music/`）**：跨页持久化原生音频引擎（`window.__QUASAR_AUDIO_PLAYER__`），支持 LRC 同步歌词、动态封面氛围背景，并与顶栏迷你播放器及全局右键菜单实时同步。
* 🤝 **极简友链、Relay 中转 & 液态毛玻璃右键菜单（`src/islands/friends/`、`src/islands/context-menu/`）**：极简友链卡片与一键复制 JSON、带迷你地球的外链安全守卫弹窗、多星归结 `/relay` 跃迁页与全局液态毛玻璃右键菜单。
* 🛰️ **全局 PWA、离线拾星小游戏 & 抗压异常页**：零外部依赖 PWA（`manifest.json`、`sw.js`）、60fps 离线「引力拾星」Canvas 小游戏（含 36 扇区自动避障 AI）、`/404` 与零依赖单文件 `/403`。

## 🚀 快速开始 (Quick Start)

Node.js 环境要求：`v24` 或更高版本，推荐使用 `pnpm`。

```bash
git clone https://github.com/SingyanLabs/Quasar-Astro-Theme.git
cd Quasar-Astro-Theme
pnpm install
pnpm dev
# 启动后访问 http://localhost:4321/
```

构建生产版本并本地预览：

```bash
pnpm build
pnpm preview
```

## 📜 许可证 (License)

本项目采用 [MIT License](https://mit-license.org/) 开源协议。允许自由二次开发与分发，请保留原仓库版权声明。

---

<div align="center">

*由 [SingyanLabs](https://github.com/singyanlabs) 倾❤️打造，Google Gemini 强力驱动。*

**✨ 若本主题对您有所裨益，还请不吝点亮一枚 ⭐ Star！ ✨**

</div>
