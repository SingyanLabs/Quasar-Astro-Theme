---
title: "站点配置手册：一文掌握 src/config.ts 全量定制"
subtitle: "品牌信息、导航裁剪、3D 地球坐标与双主题文案配置指南"
description: "逐字段说明 src/config.ts 中 SITE_CONFIG、NAVBAR_CONFIG、EARTH_CONFIG、FRIENDS_CONFIG 与 ABOUT_CONFIG 的用法。"
pubDate: 2026-12-03
category: "Documentation"
tags: ["Configuration", "Guide"]
readTime: "4 min read"
draft: false
---

Quasar 将站点 80% 以上的个性化选项集中在 `src/config.ts` 中。只需修改这一个文件，即可完成站点名称、主题色、导航栏、3D 地球视角、相册与个人信息的定制。

---

## 1. 基础站点配置（`SITE_CONFIG`）

```ts
export const SITE_CONFIG = {
  title: "Quasar Blog",                    // 浏览器标签页与 SEO 站点标题
  logo: "Quasar",                          // 首页大标题与顶栏 Logo 文字
  subtitle: "A cosmic-inspired digital garden", // 首页副标题
  logoIconPath: `<svg ...>...</svg>`,      // 顶栏左侧内联 SVG 图标
  avatar: {
    src: "/images/Avatar.webp",            // 默认头像与 OG 分享封面图
    alt: "Quasar Profile",
  },
  themeColor: "#015EFB",                   // 全局主题强调色（开屏蓝点、进度条、高亮）
  notFoundMessage: "哎呀，你访问的星球似乎已经迷失在宇宙深处了...",
  forbiddenMessage: "访问被拒绝，此区域受到严密安全保护...",
  bioHeader: "Hello, Here is Quasar",      // 首页左下角问候标题
  bioTitle: "记录思考、光影与生活碎片",       // 首页左下角主简介
  bioDesc: "一段简短的自我介绍...",           // 首页左下角详细描述
  quotes: [                                // 每日一句语录库（支持 "内容——作者" 或 "内容|作者"）
    "穿越逆境，直抵繁星。——Quasar",
  ],
  greetings: {                             // 天气卡片按时段显示的问候语
    morning: "早上好 ☀️",
    afternoon: "下午好 🌤️",
    evening: "晚上好 🌙",
    night: "夜深了，早点休息 🌌",
  },
  copyRight: "Quasar Blog",                // 页脚版权归属
};
```

### 外链安全守卫文案（`SITE_CONFIG.externalGuard`）
控制点击外部链接时弹窗的标题、提示语与按钮文案：
- `subtitle`：顶部英文小标（如 `OUTGOING REDIRECT`）
- `titlePrefix`：主标题前缀（如 `即将离开`）
- `description`：安全提醒正文
- `cancelText` / `continueText`：取消与继续访问按钮文案

---

## 2. 导航栏与状态提示（`NAVBAR_CONFIG`）

```ts
export const NAVBAR_CONFIG = {
  searchBox: "🔍 探索站内内容...",
  navItems: [
    { label: "文章", url: "/posts" },
    { label: "音乐", url: "/music" },
    { label: "相册", url: "/albums" },
    { label: "时刻", url: "/moments" },
    { label: "语阁", url: "/notes" },
    { label: "友链", url: "/friends" },
    { label: "关于", url: "/about" },
  ],
  perfWarning: "❗ 运转偶现波澜，已将动效轻轻收束",
  perfRestored: "✨ 微澜平息，完整动效将重新舒展",
  perfManualDegraded: "🎐 随心而静，已将动效轻轻收束",
  themeLight: "☀️ 日光漫入，明亮场景已就绪",
  themeDark: "🌑 夜幕低垂，暗黑场景已就绪",
  mobileMenuTitle: "Blog Menu",
  mobileLyricTitle: "Lyric Card",
};
```

> **裁剪频道提示**：如果不打算使用某个板块（例如相册或音乐），直接从 `navItems` 数组中移除对应项即可，无需修改导航栏组件代码。

---

## 3. 3D 地球渲染配置（`EARTH_CONFIG`）

```ts
export const EARTH_CONFIG = {
  focusLocation: {
    name: "Greenwich",   // 初始对焦地名标识
    latitude: 51.4769,   // 初始聚焦纬度（北纬为正，南纬为负）
    longitude: 0.0005,   // 初始聚焦经度（东经为正，西经为负）
  },
  rendering: {
    starsCount: 58000,   // 背景星空粒子总数（低性能模式会自动限制在 4000 以内）
    saturation: 0.88,    // 地球与大气饱和度系数
  },
};
```

---

## 4. 其他全局文件配置

| 文件路径 | 用途说明 |
| :--- | :--- |
| `astro.config.mjs` | 修改 `site: 'https://example.com'` 为你的真实域名（用于生成 Canonical URL、RSS 与 `sitemap.xml`） |
| `public/robots.txt` | 将 `Sitemap:` 行替换为你的真实域名 |
| `public/manifest.json` | 修改 PWA 安装后的应用名称（`name` / `short_name`）、描述与图标 |
| `src/islands/intro/IntroWord.astro` | 默认展示 `Quasar` 开屏字标；如需改为自定义英文单词，可同步调整字母 `id` 与 `src/islands/intro/engine.js` 中的落点引用 |