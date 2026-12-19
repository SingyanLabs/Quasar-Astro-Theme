<div align="right">
  <a title="English" href="/README.md">English</a>
</div>

<div align="left">
<img src="./.source/Quasar-logo.svg" height="200" alt="Quasar Logo" />

# Quasar v2.0.0 — 灵感源自宇宙的 Astro v7 博客主题

> 以地球般的稳定性为根基，Quasar 是一款基于 Astro v7 与**同构就近孤岛架构（Co-located Islands Architecture）**打造的个人博客与数字花园主题。它将黑曜石极简编辑美学与实时 3D WebGL 地球、跨页不断音音乐室、ReScript 11 加固的 `/admin` 管理后台、5 种灵活部署形态、Strict Nonce CSP、MCP / WebMCP 端点及零依赖 PWA 离线体验融为一体。

![Version](https://img.shields.io/badge/Version-2.0.0-015EFB?style=for-the-badge)
![Astro](https://img.shields.io/badge/Astro-v7-FF5D01?style=for-the-badge&logo=astro&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-v26+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers_Ready-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)
![ReScript](https://img.shields.io/badge/ReScript-11-E84F4F?style=for-the-badge&logo=rescript&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-success?style=for-the-badge)

</div>

## 🌐 在线体验与官方链接

| 入口 | 链接 | 说明 |
| :--- | :--- | :--- |
| **在线演示站** | [demo.singyan.top](https://demo.singyan.top/) | 通过 `demo` 分支自动部署于 **Cloudflare Workers（`no-cache` 形态）** |
| **只读后台预览** | [demo.singyan.top/admin](https://demo.singyan.top/admin) | 默认密码：**`admin`** · 只读演示模式（`QUASAR_ADMIN_DEMO_READONLY=true`，可完整浏览 6 大后台模块，点击保存或修改将故意返回 `403` 拦截） |
| **官方 Wiki 文档** | [theme-wiki.singyan.top](https://theme-wiki.singyan.top/) | 完整安装教程、配置详解、部署方案、安全策略与进阶玩法 |
| **真实用户案例** | [singyan.top](https://singyan.top/) | 正在生产环境长期运行的 Quasar 真实站点 |

## 📸 界面预览

<table>
  <tr>
    <td width="76%"><img src="./.source/Screenshot-desktop.png" alt="Quasar 桌面端截图" width="100%" /></td>
    <td width="24%"><img src="./.source/Screenshot-mobile.png" alt="Quasar 移动端截图" width="100%" /></td>
  </tr>
</table>

## 🌌 主题介绍

Quasar 为追求独特质感与工程严谨性的创作者、开发者与独立博主而生。它拒绝臃肿的单页应用全量打包，坚持以 Astro v7 零运行时 HTML 为底座，借助中央调度器（`src/core/island-scheduler.js`）按需唤醒交互孤岛——既保持极速首屏，又在进入文章、音乐、相册、语阁与 3D 地球等空间时呈现细腻流畅的交互体验。

### 全站页面与体验亮点

* **首页与实时 3D 地球（`/` 与 `/about`）**：基于 Three.js 构建的可拖拽 WebGL 地球（内置昼夜光照、大气层着色器与可选 NASA EONET 全球自然事件实时遥测），搭配 Lit 磁吸互动挂件与六大叙事章节关于页。
* **文章系统与原生 LaTeX（`/posts`）**：强类型 Astro Content Collections，内置 Svelte 5 分类标签筛选、SolidJS 实时全文检索、滚动联动目录（TOC）、代码高亮，以及原生 `remark-math` + `rehype-katex` 数学公式排版。
* **跨页不断音音乐室（`/music`）**：基于 View Transitions 实现跨页面持续播放，支持同步 `.lrc` 歌词滚动、封面动态环境光晕、全局右键快捷控音，开箱内置 3 首 CC0 无版权氛围音轨（`public/music/`）。
* **云端相册与零闪烁灯箱（`/albums`）**：瀑布流影像画廊，支持边缘缓存与浏览器 IndexedDB 双层加速、零闪烁平滑 Lightbox 灯箱、视频流播放与按需 EXIF 拍摄参数解析。
* **时刻动态时间线（`/moments`）**：按年月归档的轻量碎片流，支持多图灯箱、心形点赞动画、移动端双视图切换以及独立 SEO 单页 `/moments/[slug]`。
* **星空语阁与专注阅读（`/notes`）**：摘录与短句沙龙，集成 Svelte 分类筛选、Fisher-Yates 真随机洗牌、「此刻一语」每日抽签、FLIP 动画专注卷页与 `/notes/[slug]` 独立链接。
* **极简友链与多星归结（`/friends` 与 `/relay`）**：克制留白的友链名片、一键复制本站 JSON 信息、迷你 3D 地球外链安全守卫与 `/relay` 随机中转页。
* **细节彩蛋与离线韧性**：定制全局右键菜单、优雅降级的 `/classic` 经典页、`/403` 防护页，以及零依赖 PWA Service Worker 与 `/offline` 离线拾星小游戏。

### 底层架构与安全特性

* **同构多框架就近孤岛**：在 `src/islands/` 中各取所长地融合 **Astro v7**、**Svelte 5**、**SolidJS**、**Lit**、**Three.js** 与 **GSAP 3**，互不拖累首屏体积。
* **零信任 `/admin` 控制台**：底层由强类型 **ReScript 11**（`src/rescript/`）承担密码学与安全守卫，支持 PBKDF2-SHA256、TOTP 2FA、Passkey / 硬件安全密钥、Google OAuth、Cloudflare Access，以及面向演示站的 `QUASAR_ADMIN_DEMO_READONLY` 只读模式。
* **Strict Nonce CSP 安全策略**：按请求动态签发加密 Nonce，具备三层自动域名放行（内置基础域 + 全站 Markdown 外链扫描 + `PUBLIC_CDN_URL`），并提供 `pnpm csp` 命令行与 `/admin` 可视化白名单管理。
* **统一 CDN 与 R2 构建同步**：配置单个 `PUBLIC_CDN_URL` 即可接入 Cloudflare R2 或任意自定义 CDN；`scripts/sync-r2.mjs` 在构建期自动同步媒体资源并重写静态与 SSR 链接。
* **原生 AI 协议支持**：开箱暴露只读 **MCP**（`/mcp`、`/.well-known/mcp.json`）服务端与渐进增强型 **WebMCP** 浏览器工具注册。

## 🎛️ 5 种运行与部署模式

支持通过 `pnpm setup`（终端 TUI）或 `pnpm setup:gui`（本地网页可视化向导）一键切换云端边缘、自建 Node.js 或纯静态部署：

| 运行模式（`QUASAR_RUNTIME_MODE`） | 适配器 | 缓存 / 存储 | 适用场景 | 构建 / 启动命令 |
| :--- | :--- | :--- | :--- | :--- |
| **`cloudflare`** | `@astrojs/cloudflare` | Cloudflare KV + D1 + R2 | 完整边缘生产环境（支持 Cron 预热与 R2 媒体） | `pnpm build` |
| **`no-cache`**（CF 或 Node） | Cloudflare / Node | 无缓存（直通代理） | 零绑定 Cloudflare Workers 演示站或无状态边缘部署 | `QUASAR_RUNTIME_MODE=no-cache` |
| **`local-heavy`** | `@astrojs/node` | 磁盘 LMDB + SQLite | 自建 VPS / Docker，追求本地持久化高速缓存 | `pnpm build:node && pnpm start:heavy` |
| **`node-memory`** | `@astrojs/node` | 进程内 LRU 内存 | 轻量 Node.js 服务器，无需原生磁盘数据库 | `pnpm build:node && pnpm start:memory` |
| **`ssg`** | 无适配器（纯静态） | 纯静态 HTML | GitHub Pages / Cloudflare Pages / Netlify 静态托管 | `pnpm build:ssg` |

## 🚀 快速开始

环境要求：**Node.js `v26+`**（已通过 `.node-version` 锁定）与 **`pnpm` v10+**。

```bash
# 1. 克隆仓库
git clone https://github.com/SingyanLabs/Quasar-Astro-Theme.git
cd Quasar-Astro-Theme

# 2. 安装依赖
pnpm install
# 若 pnpm v10/v11 提示 ERR_PNPM_IGNORED_BUILDS，请执行放行：
# pnpm approve-builds（空格勾选 esbuild, exifreader, lmdb, msgpackr-extract, rescript, workerd，回车并输入 yes）

# 3. 交互式初始化配置（推荐）
pnpm setup          # 终端交互式 TUI 向导
pnpm setup:gui      # 本地暗色网页版配置中心（仅监听 127.0.0.1）
pnpm admin:secret   # 生成 PBKDF2 密码哈希、会话密钥与 TOTP 二维码

# 4. 启动本地开发
pnpm dev            # http://localhost:4321/

# 5. 生产构建
pnpm build          # Cloudflare Workers + R2 同步（默认）
pnpm build:node     # 独立 Node.js 服务端
pnpm build:ssg      # 纯静态 SSG 输出（dist/）
```

更详尽的部署指南、配置字段说明、CSP 调优与 DIY 进阶教程，请查阅 **[Quasar 官方 Wiki](https://theme-wiki.singyan.top/)**。

## 🔄 Cloudflare 演示分支自动化工作流

`.github/workflows/sync-demo-branch.yml` 会在每次推送至 `main`（或手动触发）时，自动将最新代码同步到孤立分支 `demo`，供 **Cloudflare Workers Builds** 直接构建部署：

* 自动将站点域名切换为 `https://demo.singyan.top`，并同步更新 `robots.txt` 与 `security.txt`。
* 生成零绑定 `wrangler.toml`，以 **`QUASAR_RUNTIME_MODE = "no-cache"`** 形态运行，无需配置 KV、D1 或 R2。
* 注入 `QUASAR_ADMIN_DEMO_READONLY = "true"` 与默认密码 `admin`，开放 `/admin` 供访客完整浏览 6 大后台模块，同时在服务端中间件与存储层双重拦截所有保存/修改/删除请求（故意返回 `HTTP 403`）。

## ✍️ 内容目录与核心配置

* **内容集合（`src/content/`）**：`posts/`（文章）、`notes/`（语阁）、`moments/`（时刻）、`friends/`（友链）、`music/`（音乐）
* **全局配置（`src/config.ts`）**：集中管理 `SITE_CONFIG`、`NAVBAR_CONFIG`、`EARTH_CONFIG`、`ALBUMS_CONFIG`、`FRIENDS_CONFIG`、`ABOUT_CONFIG`、`BUCKET_CONFIG`、`INTRO_CONFIG` 与 `SEO_CONFIG`
* **环境变量说明**：全部运行时开关、密钥与 CDN 参数见 `.env.example`。

## 📜 开源协议

本项目基于 [MIT License](./LICENSE) 开源。欢迎自由二次开发与分发，请保留原仓库版权声明。

<div align="center">

*由 [SingyanLabs](https://github.com/SingyanLabs) 倾 ❤️ 打造，Google Gemini 强力驱动。*

**✨ 如果 Quasar 对你有所帮助，欢迎点亮一枚 ⭐ Star！ ✨**

</div>
