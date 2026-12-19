<div align="right">
  <a title="中文" href="/README-CN.md">简体中文</a>
</div>

<div align="left">
<img src="./.source/Quasar-logo.svg" height="200" alt="Quasar Logo" />

# Quasar v2.0.0 — A Cosmic-Inspired Astro v7 Theme

> Grounded in Earth-like stability, Quasar is a high-craft Astro v7 personal blog & digital garden theme built around a **co-located Islands Architecture**. It pairs an obsidian editorial aesthetic with real-time 3D WebGL Earth visuals, cross-page persistent audio, a ReScript-hardened `/admin` studio, 5 flexible deployment modes, Strict Nonce CSP, MCP/WebMCP endpoints, and zero-dependency PWA offline support.

![Version](https://img.shields.io/badge/Version-2.0.0-015EFB?style=for-the-badge)
![Astro](https://img.shields.io/badge/Astro-v7-FF5D01?style=for-the-badge&logo=astro&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-v26+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers_Ready-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)
![ReScript](https://img.shields.io/badge/ReScript-11-E84F4F?style=for-the-badge&logo=rescript&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-success?style=for-the-badge)

</div>

## 🌐 Live Links & Showcase

| Link | URL | Description |
| :--- | :--- | :--- |
| **Live Demo** | [demo.singyan.top](https://demo.singyan.top/) | Official demo running on **Cloudflare Workers (`no-cache` mode)** |
| **Admin Studio Demo** | [demo.singyan.top/admin](https://demo.singyan.top/admin) | Password: **`admin`** · Read-only preview (`QUASAR_ADMIN_DEMO_READONLY=true` — browse all 6 modules freely; Save/Write actions intentionally return `403`) |
| **Official Wiki** | [theme-wiki.singyan.top](https://theme-wiki.singyan.top/) | Full documentation, configuration guides, deployment tutorials & advanced recipes |
| **Real-World Showcase** | [singyan.top](https://singyan.top/) | Production site powered by Quasar in the wild |

## 📸 Screenshots

<table>
  <tr>
    <td width="76%"><img src="./.source/Screenshot-desktop.png" alt="Quasar Screenshot Desktop" width="100%" /></td>
    <td width="24%"><img src="./.source/Screenshot-mobile.png" alt="Quasar Screenshot Mobile" width="100%" /></td>
  </tr>
</table>

## 🌌 About the Theme

Quasar was designed for writers, developers, and independent creators who want a personal space that feels distinct without sacrificing engineering rigor or page speed. Rather than shipping a bloated SPA bundle, Quasar renders crisp static HTML with Astro v7 and hydrates interactive islands strictly on demand through a central scheduler (`src/core/island-scheduler.js`) — keeping initial loads light while delivering fluid motion and rich interactive rooms.

### Visual & Page Experience

* **Home & Live 3D Earth (`/` & `/about`)**: An interactive WebGL Earth rendered with Three.js (complete with day/night lighting, atmosphere shader, and optional live NASA EONET natural-event telemetry), magnetic Lit widgets, and a multi-chapter narrative About page.
* **Posts & Native LaTeX (`/posts`)**: Type-checked Astro Content Collections with instant Svelte 5 category/tag filtering, SolidJS full-text search, synchronized Table of Contents, code highlighting, and native `remark-math` + `rehype-katex` mathematical typesetting.
* **Persistent Music Room (`/music`)**: Cross-page uninterrupted audio playback across View Transitions, synced `.lrc` lyrics, dynamic cover-art ambient glow, right-click quick controls, and 3 built-in royalty-free CC0 ambient tracks (`public/music/`).
* **Cloud Albums & Zero-Flash Lightbox (`/albums`)**: Masonry photography gallery with edge + IndexedDB caching, smooth zero-flash Lightbox transitions, video stream playback, and on-demand EXIF metadata inspection.
* **Moments Timeline (`/moments`)**: Chronological micro-blogging stream with year/month archives, multi-image Lightbox, heart-burst reactions, dual mobile views, and standalone SEO-friendly `/moments/[slug]` pages.
* **Notes Literary Salon (`/notes`)**: Curated quotes and aphorisms with Svelte filtering, Fisher-Yates shuffle, a "Featured Epigraph" spotlight, FLIP focus-mode reading folio, and `/notes/[slug]` permalinks.
* **Minimalist Friends & Relay (`/friends` & `/relay`)**: Clean friend directory with one-click JSON site-card copy, a mini 3D Earth External Link Guard, and a `/relay` random jump gateway.
* **Hidden Craft & Offline Resilience**: Custom right-click context menu, graceful `/classic` fallback, `/403` security page, and a zero-dependency PWA Service Worker with an interactive `/offline` mini-game.

### Engineering & Security Architecture

* **Co-located Multi-Framework Islands**: Combines **Astro v7**, **Svelte 5**, **SolidJS**, **Lit**, **Three.js**, and **GSAP 3** where each excels, isolated inside `src/islands/`.
* **Zero-Trust `/admin` Studio**: Built on a type-safe **ReScript 11** crypto and guard core (`src/rescript/`) supporting PBKDF2-SHA256 password hashing, optional TOTP 2FA, WebAuthn Passkeys / Hardware Security Keys, Google OAuth, Cloudflare Access, and a built-in `QUASAR_ADMIN_DEMO_READONLY` preview mode.
* **Strict Nonce CSP**: Per-request cryptographic Nonce middleware with 3-tier automatic origin allowlisting (core domains + Markdown external media scanner + `PUBLIC_CDN_URL`), `pnpm csp` CLI management, and live `/admin` whitelist controls.
* **Unified CDN & R2 Sync**: Point a single `PUBLIC_CDN_URL` to Cloudflare R2 or any custom CDN; `scripts/sync-r2.mjs` syncs assets at build time and rewrites static & SSR media URLs automatically.
* **AI-Ready MCP & WebMCP**: Exposes a read-only Model Context Protocol server at `/mcp` (`/.well-known/mcp.json`) alongside progressive WebMCP browser tool registration.

## 🎛️ 5 Runtime & Deployment Modes

Switch cleanly between cloud edge, self-hosted Node.js, or pure static hosting via `pnpm setup` (TUI) or `pnpm setup:gui` (local web studio):

| Mode (`QUASAR_RUNTIME_MODE`) | Adapter | Cache / Storage | Best For | Build / Start |
| :--- | :--- | :--- | :--- | :--- |
| **`cloudflare`** | `@astrojs/cloudflare` | Cloudflare KV + D1 + R2 | Full edge production with Cron warming & R2 media | `pnpm build` |
| **`no-cache`** (CF or Node) | Cloudflare or Node | None (direct passthrough) | Zero-binding Cloudflare Workers demos or stateless edge | `QUASAR_RUNTIME_MODE=no-cache` |
| **`local-heavy`** | `@astrojs/node` | Disk LMDB + SQLite | Self-hosted VPS / Docker with persistent local cache | `pnpm build:node && pnpm start:heavy` |
| **`node-memory`** | `@astrojs/node` | In-process LRU memory | Lightweight Node.js server without native disk DB | `pnpm build:node && pnpm start:memory` |
| **`ssg`** | None (Pure Static) | Static HTML only | GitHub Pages / Cloudflare Pages / Netlify static hosting | `pnpm build:ssg` |

## 🚀 Getting Started

Requires **Node.js `v26+`** (pinned via `.node-version`) and **`pnpm` v10+**.

```bash
# 1. Clone the repository
git clone https://github.com/SingyanLabs/Quasar-Astro-Theme.git
cd Quasar-Astro-Theme

# 2. Install dependencies
pnpm install
# If pnpm v10/v11 prompts ERR_PNPM_IGNORED_BUILDS, approve native/compiler scripts:
# pnpm approve-builds   (select: esbuild, exifreader, lmdb, msgpackr-extract, rescript, workerd)

# 3. Configure interactively (optional)
pnpm setup          # Terminal TUI wizard
pnpm setup:gui      # Local web GUI studio (127.0.0.1)
pnpm admin:secret   # Generate PBKDF2 password hash, session secret & TOTP QR

# 4. Start local development
pnpm dev            # http://localhost:4321/

# 5. Build for production
pnpm build          # Cloudflare Workers + R2 sync (default)
pnpm build:node     # Standalone Node.js server
pnpm build:ssg      # Pure static SSG output (dist/)
```

For step-by-step configuration, Cloudflare Workers setup, CSP tuning, and customization guides, visit the **[Official Quasar Wiki](https://theme-wiki.singyan.top/)**.

## 🔄 Automated Cloudflare Demo Workflow

`.github/workflows/sync-demo-branch.yml` automatically syncs `main` to the orphan `demo` branch for **Cloudflare Workers Builds** on every push to `main` (or manual dispatch):

* Updates canonical site URLs (`astro.config.mjs`, `robots.txt`, `security.txt`) to `https://demo.singyan.top`.
* Generates a zero-binding `wrangler.toml` running in **`QUASAR_RUNTIME_MODE = "no-cache"`** mode.
* Enables `/admin` with `QUASAR_ADMIN_DEMO_READONLY = "true"` and default password `admin`, letting visitors explore the full Admin Studio while intentionally rejecting every write/save API request with `HTTP 403`.

## ✍️ Content & Configuration

* **Content Collections (`src/content/`)**: `posts/`, `notes/`, `moments/`, `friends/`, `music/`
* **Central Config (`src/config.ts`)**: `SITE_CONFIG`, `NAVBAR_CONFIG`, `EARTH_CONFIG`, `ALBUMS_CONFIG`, `FRIENDS_CONFIG`, `ABOUT_CONFIG`, `BUCKET_CONFIG`, `INTRO_CONFIG`, `SEO_CONFIG`
* **Environment Variables**: See `.env.example` for all runtime flags, secrets, and CDN options.

## 📜 License

Licensed under the [MIT License](./LICENSE). Feel free to customize and distribute with the original copyright notice preserved.

<div align="center">

*Architected with ❤️ by [SingyanLabs](https://github.com/SingyanLabs), powered by Google Gemini.*

**✨ If Quasar helps you, consider giving it a ⭐ Star! ✨**

</div>
