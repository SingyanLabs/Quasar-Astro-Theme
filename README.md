<div align="right">
  <a title="中文" href="/README-CN.md">中文</a>
</div>
<div align="left">
<img src="./.source/Quasar-logo.svg" height="220" alt="Quasar Logo" />

# 🌌 Quasar v2.0 RC - A cosmic-inspired Astro theme

> A cosmic-inspired Astro theme grounded in Earth-like stability. Clean, performant, and crafted for a seamless blogging experience.
>
> Built on Astro v7 with a co-located **Islands Architecture**, static-first SSG routing, zero-dependency PWA offline support, built-in LaTeX math, CC0 royalty-free demo music, and silky View Transitions.

![Version](https://img.shields.io/badge/Version-2.0_RC-015EFB?style=for-the-badge)
![Astro](https://img.shields.io/badge/Astro-v7-FF5D01?style=for-the-badge&logo=astro&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Ready-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-v24+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Offline_Ready-015EFB?style=for-the-badge&logo=pwa&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-success?style=for-the-badge)

## 📚 Documentation

All theme documentation is integrated directly as starter posts under `src/content/posts/`, so you can read them both in GitHub and live inside `/posts`:

| Built-in Doc Post | What You'll Learn |
| :--- | :--- |
| [🧩 01 · Modules & Features](./src/content/posts/01-welcome-to-quasar.md) | Deep dive into all 11 sections & interactive islands (Intro, 3D Earth, Posts, Notes, Moments, Albums, Music, Friends, Context Menu, PWA) |
| [🏗️ 02 · Architecture & Performance](./src/content/posts/02-architecture-and-performance.md) | Co-located Islands Architecture, `island-scheduler.js` lifecycle, chunk splitting & Lighthouse 100 optimizations |
| [⚙️ 03 · Configuration Guide](./src/content/posts/03-configuration-guide.md) | Field-by-field reference for `src/config.ts`, navigation customization, Earth coordinates & theme color |
| [✍️ 04 · Content & LaTeX Guide](./src/content/posts/04-content-and-latex-guide.md) | Frontmatter schemas for all 5 Content Collections, live KaTeX math showcase & CC0 music/LRC format |
| [🚀 05 · Multi-Platform Deployment](./src/content/posts/05-multi-platform-deployment.md) | Platform-agnostic deployment for Node.js, Vercel, Netlify, Cloudflare Pages & pure static hosting |

## ✨ What's New in 2.0 RC

* ⚡ **Desktop 100 Lighthouse Performance**: Deferred Three.js & split GSAP plugin chunking, zero-reflow navbar mount, lazy-loaded Lightbox & ContextMenu stylesheets, and split Latin/CJK Google Fonts loading.
* 🪐 **Zero-Black-Flash 3D Earth**: Procedural sapphire-planet shader fallback renders immediately from frame 1 and crossfades smoothly into NASA Blue Marble textures, with responsive mobile framing and 60fps degraded-mode animations.
* 📐 **Native LaTeX Math**: Built-in `remark-math` + `rehype-katex` via Astro 7's `unified` Markdown pipeline with async KaTeX CSS on article pages and horizontal scroll on mobile.
* 🎵 **CC0 Royalty-Free Demo Music**: Ships with 3 original CC0 public-domain ambient tracks (`public/music/`), minimalist cosmic SVG covers, and synchronized `.lrc` lyrics out of the box.
* 🔌 **Platform-Agnostic Defaults**: Decoupled from vendor lock-in—ships with `@astrojs/node` standalone adapter by default and clean swap instructions for any host.

## 📸 Screenshots

<img src="./.source/Screenshot-desktop.png" height="320" alt="Quasar Screenshot Desktop" />
<img src="./.source/Screenshot-mobile.png" height="320" alt="Quasar Screenshot Mobile" />

📢 **Demo**: [Quasar Official](https://demo.singyan.top/)

## 🚀 Core Features

* 🎬 **Signature `Quasar` Parabolic Intro (`src/islands/intro/`)**: Elastic 3-bounce blue dot animation across the `Quasar` wordmark that expands into a full-screen portal synced with the 3D Earth entrance.
* 🪐 **Living 3D Earth & Interactive Home (`src/islands/earth/`, `src/islands/widgets/`)**: Real-time solar terminator, Rayleigh scattering, trade-wind clouds, NASA EONET v3 telemetry (`/earth-telemetry.json`), cratered Moon, orbital rings, constellations, plus draggable Weather, Quote, and Studio glass widgets.
* 📝 **Long-form Posts & Starry Notes (`src/islands/posts/`, `src/islands/notes/`)**: Type-safe Markdown + LaTeX math, lazy search index (`/search-index.json`), RSS (`/rss.xml`), JSON-LD structured data, Fisher-Yates shuffled Notes salon with FLIP reading folio and `/notes/[slug]` SEO routes.
* 📸 **Accelerated Photo Albums & Zero-Flash Lightbox (`src/islands/albums/`, `src/islands/lightbox/`)**: Masonry gallery with IndexedDB caching, WebP thumbnails, instant Lightbox with pre-decoded HD crossfade, EXIF metadata, and animated draw-circle → checkmark readiness badge.
* 💭 **Moments (`src/islands/moments/`)**: Timeline microblogging feed with year/month filtering, interactive likes, adaptive mobile view switching, and `/moments/[slug]` pages.
* 🎵 **Immersive Cross-Page Music Room (`src/islands/music/`)**: Persistent Vanilla JS audio engine (`window.__QUASAR_AUDIO_PLAYER__`) with synced LRC lyrics, dynamic backdrop, navbar mini-controls, and context-menu playback shortcuts.
* 🤝 **Friends, Multi-Star Relay & Liquid Glass Context Menu (`src/islands/friends/`, `src/islands/context-menu/`)**: Minimalist friend cards with one-click JSON copy, `ExternalLinkGuard` with mini Earth, `/relay` warp gateway, and global custom right-click menu.
* 🛰️ **Zero-Dependency PWA, Offline Mini-Game & Hardened Error Pages**: Installable PWA (`manifest.json`, `sw.js`), 60fps **Orbital Drift** offline Canvas mini-game with 36-sector Auto-Pilot AI, `/404`, and standalone zero-dependency `/403`.

## 🚀 Quick Start

Requires Node.js `v24` or higher (`pnpm` recommended).

```bash
git clone https://github.com/SingyanLabs/Quasar-Astro-Theme.git
cd Quasar-Astro-Theme
pnpm install
pnpm dev
# Open http://localhost:4321/
```

Build and preview production locally:

```bash
pnpm build
pnpm preview
```

## 📜 License

Licensed under the [MIT License](https://mit-license.org/). Feel free to modify and distribute, provided the original copyright notice is preserved.

---

<div align="center">

*Architected with ❤️ by [SingyanLabs](https://github.com/singyanlabs), powered by Google Gemini.*

**✨ If this theme helps you, please give us a ⭐ Star! ✨**

</div>
