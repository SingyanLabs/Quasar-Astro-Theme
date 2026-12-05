---
title: "内容创作指南：Markdown、LaTeX 数学公式与无版权音乐"
subtitle: "五大 Content Collections 规范、KaTeX 实时渲染演示与 LRC 歌词格式"
description: "掌握 posts、notes、moments、friends 与 music 五大内容集合的 Frontmatter 写法，含原生 LaTeX 数学公式渲染效果演示。"
pubDate: 2026-12-02
category: "Documentation"
tags: ["Markdown", "LaTeX", "KaTeX", "Music"]
readTime: "5 min read"
draft: false
---

Quasar 无需外部数据库，所有内容均以 Markdown 文件形式存放在 `src/content/` 下，并由 `src/content.config.ts` 提供构建期 Zod 类型校验。

---

## 1. 文章（`src/content/posts/`）

支持 `.md` 与 `.mdx`，并原生支持 **LaTeX 数学公式**（由 `remark-math` + `rehype-katex` 驱动）。

### Frontmatter 字段
```yaml
---
title: "文章标题"                 # 必填
subtitle: "副标题（可选）"         # 可选
description: "文章摘要，用于 SEO"  # 可选
pubDate: 2026-12-05              # 发布日期
category: "技术"                  # 分类（默认 Uncategorized）
tags: ["Astro", "WebGL"]         # 标签数组
cover: "/images/cover.webp"      # 封面图路径（可选）
readTime: "6 min read"           # 阅读时长（默认 5 min read）
draft: false                     # 设为 true 时不公开发布
---
```

### LaTeX 数学公式写法
- **行内公式**：使用单个美元符号包裹，例如 `质能方程 $E = mc^2$ 描述了质量与能量的等价关系。`
- **块级公式**：使用双美元符号独立成段，移动端超长公式自动支持横向平滑滚动：
  ```latex
  $$
  \int_{-\infty}^{+\infty} e^{-x^2} \, dx = \sqrt{\pi}
  $$
  ```

---

## 2. 语阁（`src/content/notes/`）

用于存放书摘、歌词片段、格言与短思。

```yaml
---
title: "小王子 · 驯服"
author: "Antoine de Saint-Exupéry"
quote: "正是你为你的玫瑰花费的时间，才使你的玫瑰变得如此重要。"
category: "文学"
---

这里可以写下更长的赏析或随感正文，点击卡片展开阅读层后即可完整呈现。
```

---

## 3. 时刻（`src/content/moments/`）

用于发布类朋友圈的图文轻动态。

```yaml
---
day: "05"
month: "2026-12"
title: "冬日晴空"
subtitle: "午后微风与咖啡"
time: "14:30"
location: "Hong Kong"
thumbnail: "/images/moments/thumb.webp"
images:
  - "/images/moments/photo-1.webp"
  - "/images/moments/photo-2.webp"
likes:
  - "Quasar"
comments:
  - user: "Guest"
    text: "光线真舒服！"
---

正文支持标准 Markdown，配图点击后自动调用全局零闪烁灯箱预览。
```

---

## 4. 友链（`src/content/friends/`）

每个友链对应一个 Markdown 文件，`order` 越小排序越靠前。

```yaml
---
name: "Quasar Official"
url: "https://github.com/SingyanLabs/Quasar-Astro-Theme"
avatar: "/pwa-192.png"
description: "A cosmic-inspired Astro theme."
order: 1
---
```

---

## 5. 音乐室与无版权音乐（`src/content/music/` & `public/music/`）

Quasar 2.0 RC 开源版默认内置 3 首 **CC0 无版权环境纯音乐**（`Event Horizon`、`Blue Marble Echoes`、`Starlight Nocturne`），音频、矢量封面与同步 LRC 歌词全部存放在 `public/music/` 下，无任何版权风险。

### 添加或替换曲目
1. 将音频文件（推荐 `.mp3` / `.m4a`）、封面图（`.webp` / `.jpg` / `.svg`）与同步歌词（`.lrc`）放入 `public/music/`。
2. 在 `src/content/music/` 新建 `.md` 文件：

```yaml
---
title: "Event Horizon"
artist: "Quasar Soundscapes (CC0)"
album: "Orbital Drift"
audioUrl: "/music/event-horizon.mp3"
lyricUrl: "/music/event-horizon.lrc"
coverUrl: "/music/event-horizon.svg"
---
```

### LRC 同步歌词格式示例
```lrc
[ti:Event Horizon]
[ar:Quasar Soundscapes (CC0)]
[al:Orbital Drift]
[00:00.00]Event Horizon — Quasar Soundscapes (CC0 Public Domain)
[00:04.00]Beyond the quiet rim of night, starlight begins to bend
[00:10.00]A cobalt pulse across the void where time and distance blend
```

播放时，音乐室主视图、顶部导航栏歌词条以及移动端抽屉歌词卡都会依据 `[mm:ss.xx]` 时间戳自动同步高亮与淡入淡出。
---

## 6. 附：LaTeX 数学公式实时渲染演示

Quasar 2.0 RC 内置 `remark-math` 与 `rehype-katex`，你可以直接在文章中书写行内公式，例如欧拉恒等式 $e^{i\pi} + 1 = 0$ 或质能方程 $E = mc^2$。

块级公式同样开箱即用，移动端超长公式会自动启用横向平滑滚动：

$$
\mathcal{F}(\omega) = \int_{-\infty}^{+\infty} f(t) e^{-i\omega t} \, dt
$$

$$
\nabla \times \mathbf{E} = -\frac{\partial \mathbf{B}}{\partial t}, \qquad \nabla \times \mathbf{B} = \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
$$
