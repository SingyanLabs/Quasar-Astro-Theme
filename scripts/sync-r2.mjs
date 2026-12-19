/**
 * 构建后增量同步 public/{music,moments,images} 至 Cloudflare R2（零外部 SDK 依赖，纯 Node.js SigV4）
 *
 * 必需环境变量（未设置时自动静默跳过，不影响本地构建）：
 *   R2_ACCOUNT_ID        - Cloudflare Account ID
 *   R2_ACCESS_KEY_ID     - R2 API Token Access Key ID
 *   R2_SECRET_ACCESS_KEY - R2 API Token Secret Access Key
 *   R2_BUCKET            - 目标 R2 Bucket 名称
 *
 * 可选环境变量：
 *   PUBLIC_CDN_URL       - R2 绑定的自定义域名（如 https://cdn.example.com）；设置后自动重写 dist/client 静态媒体链接并清理已上传副本
 *   R2_PRUNE_DIST        - 设为 "false" 时保留 dist/client 中的媒体副本（默认在配置 PUBLIC_CDN_URL 后自动清理）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SYNC_DIRS = ['music', 'moments', 'images'];
const EARTH_ORIGIN_BASE = 'https://unpkg.com/three-globe@2.45.7/example/img';
const REMOTE_MIRRORS = [
  { key: 'earth/earth-blue-marble.jpg', url: `${EARTH_ORIGIN_BASE}/earth-blue-marble.jpg` },
  { key: 'earth/earth-night.jpg', url: `${EARTH_ORIGIN_BASE}/earth-night.jpg` },
  { key: 'earth/earth-water.png', url: `${EARTH_ORIGIN_BASE}/earth-water.png` },
];
const PUBLIC_DIR = path.resolve('public');
const DIST_CLIENT_DIR = path.resolve('dist/client');
const DIST_SERVER_DIR = path.resolve('dist/server');
const WRANGLER_TOML_PATH = path.resolve('wrangler.toml');
const CONCURRENCY = 6;

const MIME_TYPES = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.lrc': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

function getMimeType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function md5Hex(data) {
  return crypto.createHash('md5').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeR2Key(key) {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

function signRequest({ method, host, canonicalUri, headers, payloadHash, accessKeyId, secretAccessKey }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const allHeaders = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...headers,
  };

  const sortedKeys = Object.keys(allHeaders)
    .map((k) => k.toLowerCase())
    .sort();

  const lowered = {};
  for (const [k, v] of Object.entries(allHeaders)) {
    lowered[k.toLowerCase()] = String(v).trim();
  }

  const canonicalHeaders = sortedKeys.map((k) => `${k}:${lowered[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...allHeaders,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}


function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readStringField(block, key, fallback = '') {
  const re = new RegExp(`${key}\\s*:\\s*(?:'((?:\\\\'|[^'])*)'|"((?:\\\\"|[^"])*)")`);
  const m = block.match(re);
  if (!m) return fallback;
  return (m[1] ?? m[2] ?? fallback).replace(/\\(['"])/g, '$1');
}

function loadBucketConfig() {
  const cfgPath = path.resolve('src/config.ts');
  const raw = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : '';
  const siteBlock = raw.match(/export\s+const\s+SITE_CONFIG\s*=\s*\{([\s\S]*?)\n\};/)?.[1] || '';
  const bucketBlock = raw.match(/export\s+const\s+BUCKET_CONFIG\s*=\s*\{([\s\S]*?)\n\};/)?.[1] || '';

  const siteTitle = readStringField(siteBlock, 'title', 'Quasar Blog');
  const themeColor = readStringField(siteBlock, 'themeColor', '#015EFB');
  const logoSvgMatch = siteBlock.match(/logoIconPath\s*:\s*`([\s\S]*?)`/);
  const logoIconSvg = logoSvgMatch ? logoSvgMatch[1].trim() : '';
  const actionUrl = readStringField(bucketBlock, 'actionUrl', 'https://example.com/');
  let siteOrigin = 'https://example.com';
  try { siteOrigin = new URL(actionUrl).origin; } catch {}

  return {
    themeColor,
    logoIconSvg,
    siteOrigin,
    pageTitle: readStringField(bucketBlock, 'pageTitle', `Edge Node | ${siteTitle}`),
    tag: readStringField(bucketBlock, 'tag', 'QUASAR · EDGE NODE'),
    title: readStringField(bucketBlock, 'title', '星轨之外，静默流转'),
    subtitle: readStringField(bucketBlock, 'subtitle', '此域仅用于边缘分发，暂不提供公开浏览。'),
    actionText: readStringField(bucketBlock, 'actionText', `前往 ${siteTitle}`),
    actionUrl,
  };
}

function hexToRgbTuple(hex) {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = Number.parseInt(full, 16);
  if (Number.isNaN(n)) return '1, 94, 251';
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function renderBucketIndexHtml() {
  const cfg = loadBucketConfig();
  const rgb = hexToRgbTuple(cfg.themeColor);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" type="image/svg+xml" href="${cfg.logoIconSvg ? `data:image/svg+xml,${encodeURIComponent(cfg.logoIconSvg)}` : `${escapeHtml(cfg.siteOrigin)}/favicon.svg`}" />
  <link rel="icon" type="image/x-icon" href="${escapeHtml(cfg.siteOrigin)}/favicon.ico" />
  <link rel="apple-touch-icon" href="${escapeHtml(cfg.siteOrigin)}/pwa-192.png" />
  <title>${escapeHtml(cfg.pageTitle)}</title>
  <style>
    :root {
      --themeColor: ${escapeHtml(cfg.themeColor)};
      --themeRgb: ${rgb};
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #030305;
      color: #ffffff;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    @keyframes riseIn {
      0% { opacity: 0; transform: translate3d(0, 18px, 0) scale(0.97); filter: blur(8px); }
      100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); filter: blur(0); }
    }
    @keyframes lineDraw {
      0% { opacity: 0; transform: scaleX(0); }
      100% { opacity: 1; transform: scaleX(1); }
    }
    @keyframes dotPulse {
      0%, 100% { opacity: 0.95; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.82); }
    }

    .orbit-viewport {
      position: relative;
      width: 100vw;
      height: 100vh;
      height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      overflow: hidden;
      background:
        radial-gradient(ellipse 68% 52% at 50% 38%, rgba(var(--themeRgb), 0.11) 0%, rgba(3, 3, 5, 0.92) 64%, #030305 100%);
    }
    .orbit-canvas {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      height: 100dvh;
      pointer-events: none;
      z-index: 1;
      display: block;
    }

    .orbit-stage {
      position: relative;
      z-index: 2;
      width: 100%;
      max-width: 520px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
    }

    .singularity-space {
      width: 156px;
      height: 156px;
      margin-bottom: 18px;
      pointer-events: none;
    }

    /* 羽化光学暗幕：无笨重边框，让文字与星轨自然分层 */
    .editorial-cluster {
      position: relative;
      width: 100%;
      padding: 26px 28px 30px;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .editorial-cluster::before {
      content: '';
      position: absolute;
      inset: -12px -24px;
      border-radius: 999px;
      background: radial-gradient(ellipse at center, rgba(3, 3, 6, 0.72) 0%, rgba(3, 3, 6, 0.28) 54%, transparent 78%);
      pointer-events: none;
      z-index: -1;
    }

    .orbit-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 14px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.09);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.18em;
      color: rgba(219, 234, 254, 0.86);
      margin-bottom: 18px;
      opacity: 0;
      animation: riseIn 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.26s forwards;
    }
    .orbit-pill-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--themeColor);
      box-shadow: 0 0 10px rgba(var(--themeRgb), 0.9);
      animation: dotPulse 2.6s ease-in-out infinite;
    }

    .orbit-title {
      font-size: clamp(1.7rem, 4.2vw, 2.25rem);
      font-weight: 800;
      letter-spacing: -0.025em;
      line-height: 1.24;
      background: linear-gradient(180deg, #ffffff 42%, rgba(210, 224, 248, 0.68) 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin-bottom: 12px;
      opacity: 0;
      animation: riseIn 0.78s cubic-bezier(0.16, 1, 0.3, 1) 0.42s forwards;
    }

    .orbit-subtitle {
      font-size: 0.92rem;
      font-weight: 400;
      letter-spacing: 0.02em;
      color: rgba(226, 232, 244, 0.56);
      line-height: 1.65;
      max-width: 360px;
      margin-bottom: 24px;
      opacity: 0;
      animation: riseIn 0.78s cubic-bezier(0.16, 1, 0.3, 1) 0.56s forwards;
    }

    .hairline {
      width: 148px;
      height: 1px;
      background: linear-gradient(90deg, transparent, rgba(var(--themeRgb), 0.72), rgba(255, 255, 255, 0.24), transparent);
      margin-bottom: 24px;
      transform-origin: center;
      opacity: 0;
      animation: lineDraw 0.75s cubic-bezier(0.16, 1, 0.3, 1) 0.66s forwards;
    }

    .orbit-action {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 22px;
      border-radius: 999px;
      font-size: 0.84rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #f5f5f7;
      text-decoration: none;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.12);
      backdrop-filter: blur(18px) saturate(180%);
      -webkit-backdrop-filter: blur(18px) saturate(180%);
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
      transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.28s ease, background 0.28s ease, box-shadow 0.28s ease;
      opacity: 0;
      animation: riseIn 0.78s cubic-bezier(0.16, 1, 0.3, 1) 0.78s forwards;
    }
    .orbit-action .arrow {
      display: inline-block;
      transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .orbit-action:hover {
      transform: translateY(-2px);
      background: rgba(var(--themeRgb), 0.18);
      border-color: rgba(var(--themeRgb), 0.55);
      box-shadow: 0 12px 32px rgba(var(--themeRgb), 0.26);
    }
    .orbit-action:hover .arrow {
      transform: translateX(3px);
    }

    @media (prefers-color-scheme: light) {
      html, body { background: #f5f5f7; color: #1d1d1f; }
      .orbit-viewport {
        background: radial-gradient(ellipse 68% 52% at 50% 38%, rgba(var(--themeRgb), 0.07) 0%, #f5f5f7 70%);
      }
      .editorial-cluster::before {
        background: radial-gradient(ellipse at center, rgba(245, 245, 247, 0.82) 0%, rgba(245, 245, 247, 0.35) 56%, transparent 80%);
      }
      .orbit-pill {
        background: rgba(255, 255, 255, 0.72);
        border-color: rgba(0, 0, 0, 0.08);
        color: #1d1d1f;
      }
      .orbit-title {
        background: linear-gradient(180deg, #1d1d1f 40%, #52525b 100%);
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
      }
      .orbit-subtitle { color: #6e6e73; }
      .hairline {
        background: linear-gradient(90deg, transparent, rgba(var(--themeRgb), 0.48), rgba(0, 0, 0, 0.12), transparent);
      }
      .orbit-action {
        color: #1d1d1f;
        background: rgba(255, 255, 255, 0.78);
        border-color: rgba(0, 0, 0, 0.09);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.06);
      }
      .orbit-action:hover {
        color: var(--themeColor);
        background: rgba(255, 255, 255, 0.96);
        border-color: rgba(var(--themeRgb), 0.38);
        box-shadow: 0 10px 26px rgba(var(--themeRgb), 0.14);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .orbit-pill, .orbit-title, .orbit-subtitle, .hairline, .orbit-action {
        opacity: 1;
        animation: none;
      }
      .orbit-pill-dot { animation: none; }
    }
  </style>
</head>
<body>
  <div class="orbit-viewport">
    <canvas class="orbit-canvas" id="orbit-canvas" aria-hidden="true"></canvas>
    <main class="orbit-stage">
      <div class="singularity-space" id="singularity-space" aria-hidden="true"></div>
      <div class="editorial-cluster">
        <div class="orbit-pill">
          <span class="orbit-pill-dot" aria-hidden="true"></span>
          <span>${escapeHtml(cfg.tag)}</span>
        </div>
        <h1 class="orbit-title">${escapeHtml(cfg.title)}</h1>
        <p class="orbit-subtitle">${escapeHtml(cfg.subtitle)}</p>
        <div class="hairline" aria-hidden="true"></div>
        <a class="orbit-action" href="${escapeHtml(cfg.actionUrl)}">
          <span>${escapeHtml(cfg.actionText)}</span>
          <span class="arrow" aria-hidden="true">&rarr;</span>
        </a>
      </div>
    </main>
  </div>
  <script>
    (() => {
      const canvas = document.getElementById('orbit-canvas');
      if (!canvas) return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const spaceEl = document.getElementById('singularity-space');
      const lightMq = window.matchMedia('(prefers-color-scheme: light)');
      const accentRgb = '${rgb}';

      let w = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 375);
      let h = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 667);
      let cx = w / 2, cy = h * 0.36;
      let maxR = Math.hypot(w, h) * 0.56;
      let targetPx = 0, targetPy = 0, curPx = 0, curPy = 0;

      const resize = () => {
        w = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 375);
        h = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 667);
        maxR = Math.hypot(w, h) * 0.56;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (spaceEl) {
          const r = spaceEl.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            cx = r.left + r.width / 2;
            cy = r.top + r.height / 2;
          } else {
            cx = w / 2;
            cy = h * 0.36;
          }
        } else {
          cx = w / 2;
          cy = h * 0.36;
        }
      };
      resize();
      window.addEventListener('resize', () => { resize(); if (reduced) render(performance.now()); }, { passive: true });
      window.addEventListener('orientationchange', () => setTimeout(() => { resize(); if (reduced) render(performance.now()); }, 120), { passive: true });
      window.addEventListener('load', () => { resize(); if (reduced) render(performance.now()); }, { once: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => { resize(); if (reduced) render(performance.now()); }, { passive: true });
      }
      if (lightMq && typeof lightMq.addEventListener === 'function') {
        lightMq.addEventListener('change', () => { if (reduced) render(performance.now()); });
      }
      window.addEventListener('pointermove', (e) => {
        targetPx = (e.clientX / Math.max(1, w) - 0.5) * 18;
        targetPy = (e.clientY / Math.max(1, h) - 0.5) * 14;
      }, { passive: true });

      const STAR_COUNT = 96;
      const stars = Array.from({ length: STAR_COUNT }, (_, i) => {
        const shell = (i + 0.5) / STAR_COUNT;
        const dir = i % 5 === 0 ? -1 : 1;
        return {
          angle: i * 2.399963 + (Math.random() - 0.5) * 0.24,
          shell,
          ecc: 0.76 + Math.random() * 0.3,
          tilt: (Math.random() - 0.5) * 0.58,
          speed: dir * (0.00011 + (1 - shell) * 0.00028),
          radius: 0.75 + Math.random() * 1.0,
          phase: Math.random() * Math.PI * 2,
          delay: shell * 0.22,
          depth: 0.35 + shell * 0.9,
          isAccent: i % 3 === 0,
          history: [],
        };
      });

      const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
      const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
      const startTime = performance.now();

      const render = (now) => {
        const isLight = lightMq.matches;
        // 移动端开启「减弱动态效果 / 省电模式」时，直接渲染已完全舒展的静态星空与类星体核心，不再停在 elapsed=0 导致空白
        const elapsed = reduced ? 2400 : Math.max(0, now - startTime);
        const coreIntro = easeOutCubic(Math.min(1, elapsed / 750));

        curPx += (targetPx - curPx) * 0.05;
        curPy += (targetPy - curPy) * 0.05;
        const ocx = cx + curPx * 0.25;
        const ocy = cy + curPy * 0.25;

        ctx.clearRect(0, 0, w, h);

        // 1. 细腻同心参考星轨（随入场柔和舒展）
        const guideRadii = [32, 86, 174];
        for (let g = 0; g < guideRadii.length; g++) {
          const r = guideRadii[g] * (0.35 + 0.65 * coreIntro);
          ctx.strokeStyle = isLight
            ? \`rgba(0, 0, 0, \${0.048 * coreIntro})\`
            : \`rgba(255, 255, 255, \${0.06 * coreIntro})\`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(ocx, ocy, r, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 2. 开场单次柔光脉冲环（从奇点向外释放星群）
        if (elapsed < 1300) {
          const wt = Math.min(1, elapsed / 1300);
          const wr = 18 + easeOutExpo(wt) * 165;
          ctx.strokeStyle = isLight
            ? \`rgba(\${accentRgb}, \${(1 - wt) * 0.32})\`
            : \`rgba(147, 197, 253, \${(1 - wt) * 0.38})\`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(ocx, ocy, wr, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 3. 分散环绕群星：先由中心螺旋舒展至各自轨道，随后持续优雅公转
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          const localT = Math.max(0, Math.min(1, (elapsed / 1450) - s.delay));
          if (localT <= 0) continue;
          const spread = easeOutExpo(localT);
          const swirl = (1 - spread) * 1.15;
          const theta = s.angle - swirl + (reduced ? 0 : elapsed * s.speed);
          const radialPulse = 1 + Math.sin(elapsed * 0.0008 + s.phase) * 0.025;
          const orbitR = 46 + Math.pow(s.shell, 0.82) * Math.max(60, maxR - 46);
          const rNow = orbitR * spread * radialPulse;

          const lx = Math.cos(theta) * rNow;
          const ly = Math.sin(theta) * rNow * s.ecc;
          const ct = Math.cos(s.tilt), st = Math.sin(s.tilt);
          const x = ocx + curPx * s.depth + (lx * ct - ly * st);
          const y = ocy + curPy * s.depth + (lx * st + ly * ct);

          if (!reduced) {
            s.history.push({ x, y });
            if (s.history.length > 10) s.history.shift();
          }

          const twinkle = 0.56 + 0.44 * Math.sin(elapsed * 0.0018 + s.phase);
          const alpha = Math.min(1, localT * 2.2) * twinkle;

          if (s.history.length > 2) {
            for (let k = 1; k < s.history.length; k++) {
              const segAlpha = (k / s.history.length) * alpha * (isLight ? 0.28 : 0.38);
              ctx.strokeStyle = s.isAccent
                ? (isLight ? \`rgba(\${accentRgb}, \${segAlpha})\` : \`rgba(96, 165, 250, \${segAlpha})\`)
                : (isLight ? \`rgba(30, 58, 138, \${segAlpha * 0.65})\` : \`rgba(255, 255, 255, \${segAlpha})\`);
              ctx.lineWidth = s.radius * (0.35 + (k / s.history.length) * 0.55);
              ctx.beginPath();
              ctx.moveTo(s.history[k - 1].x, s.history[k - 1].y);
              ctx.lineTo(s.history[k].x, s.history[k].y);
              ctx.stroke();
            }
          }

          ctx.fillStyle = s.isAccent
            ? (isLight ? 'rgb(' + accentRgb + ')' : '#93c5fd')
            : (isLight ? '#1e3a8a' : '#ffffff');
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, s.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // 4. 中央光学类星体点光源 + 精密高光轨道弧
        const breathe = 1 + Math.sin(elapsed * 0.0022) * 0.04;
        const mistR = 92 * coreIntro * breathe;
        const mistGrad = ctx.createRadialGradient(ocx, ocy, 0, ocx, ocy, Math.max(1, mistR));
        mistGrad.addColorStop(0, \`rgba(\${accentRgb}, \${(isLight ? 0.22 : 0.38) * coreIntro})\`);
        mistGrad.addColorStop(0.45, \`rgba(\${accentRgb}, \${(isLight ? 0.08 : 0.14) * coreIntro})\`);
        mistGrad.addColorStop(1, \`rgba(\${accentRgb}, 0)\`);
        ctx.fillStyle = mistGrad;
        ctx.beginPath();
        ctx.arc(ocx, ocy, mistR, 0, Math.PI * 2);
        ctx.fill();

        const glintA = elapsed * 0.0014 - Math.PI / 2;
        ctx.strokeStyle = isLight ? \`rgba(\${accentRgb}, \${0.55 * coreIntro})\` : \`rgba(147, 197, 253, \${0.75 * coreIntro})\`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(ocx, ocy, 32 * (0.35 + 0.65 * coreIntro), glintA, glintA + 0.92);
        ctx.stroke();

        const coreR = 26 * coreIntro * breathe;
        const coreGrad = ctx.createRadialGradient(ocx, ocy, 0, ocx, ocy, Math.max(1, coreR));
        if (isLight) {
          coreGrad.addColorStop(0, \`rgba(\${accentRgb}, 0.96)\`);
          coreGrad.addColorStop(0.18, \`rgba(\${accentRgb}, 0.65)\`);
          coreGrad.addColorStop(0.45, \`rgba(\${accentRgb}, 0.20)\`);
          coreGrad.addColorStop(1, \`rgba(\${accentRgb}, 0)\`);
        } else {
          coreGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
          coreGrad.addColorStop(0.14, 'rgba(224, 242, 254, 0.88)');
          coreGrad.addColorStop(0.36, \`rgba(\${accentRgb}, 0.38)\`);
          coreGrad.addColorStop(0.7, \`rgba(\${accentRgb}, 0.08)\`);
          coreGrad.addColorStop(1, \`rgba(\${accentRgb}, 0)\`);
        }
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(ocx, ocy, coreR, 0, Math.PI * 2);
        ctx.fill();

        if (!reduced) requestAnimationFrame(render);
      };
      requestAnimationFrame(render);
    })();
  </script>
</body>
</html>
`;
}

function collectFiles(dir, baseDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      out.push({ full, key: rel });
    }
  }
  return out;
}

const CF_IMG_TRANSFORM_OPTS = 'format=webp,quality=100,metadata=keep,onerror=redirect';
const TRANSFORMABLE_IMG_RE = /^(?:moments|images)\/.+\.(?:jpe?g|png)$/i;

function readCdnFromWranglerToml() {
  try {
    if (!fs.existsSync(WRANGLER_TOML_PATH)) return '';
    const txt = fs.readFileSync(WRANGLER_TOML_PATH, 'utf8');
    for (const key of ['PUBLIC_CDN_URL', 'R2_PUBLIC_BASE_URL']) {
      const m = txt.match(new RegExp(`^[ \t]*${key}[ \t]*=[ \t]*["']([^"']+)["']`, 'm'));
      if (m && m[1].trim()) return m[1].trim();
    }
  } catch {}
  return '';
}

function injectBuildR2OriginIntoDist(cdnBase) {
  if (!cdnBase) return 0;
  let injected = 0;
  if (fs.existsSync(DIST_SERVER_DIR)) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(mjs|js|cjs)$/i.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          if (content.includes('__QUASAR_BUILD_R2_ORIGIN__')) {
            fs.writeFileSync(full, content.split('__QUASAR_BUILD_R2_ORIGIN__').join(cdnBase), 'utf8');
            injected++;
          }
        }
      }
    };
    walk(DIST_SERVER_DIR);
  }
  const distHeadersPath = path.join(DIST_CLIENT_DIR, '_headers');
  if (fs.existsSync(distHeadersPath)) {
    try {
      const origin = new URL(cdnBase).origin;
      const rawHeaders = fs.readFileSync(distHeadersPath, 'utf8');
      if (!rawHeaders.includes(origin)) {
        const nextHeaders = rawHeaders.replace(
          /(connect-src\s+[^;\r\n]+)/,
          `$1 ${origin}`
        );
        if (nextHeaders !== rawHeaders) {
          fs.writeFileSync(distHeadersPath, nextHeaders, 'utf8');
          injected++;
        }
      }
    } catch {}
  }
  return injected;
}

function rewriteDistUrls(cdnBase, syncedKeys, enableImageTransform = true) {
  if (syncedKeys.size === 0) return 0;

  // 同时遍历 dist/client（静态预渲染产物）与 dist/server（SSR 服务端路由与内容集合产物），
  // 彻底避免 SSR 页面中的 /music、/moments、/images 仍指向主域名而 404！
  const textFiles = [];
  const walk = (dir, isServer) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, isServer);
      else if (/\.(html|json|xml|css|js|mjs|cjs)$/i.test(entry.name)) {
        textFiles.push({ full, isServer });
      }
    }
  };
  const distRoot = path.resolve('dist');
  if (fs.existsSync(distRoot)) {
    for (const entry of fs.readdirSync(distRoot, { withFileTypes: true })) {
      const full = path.join(distRoot, entry.name);
      const isClientDir = entry.name === 'client';
      if (entry.isDirectory()) {
        walk(full, !isClientDir);
      } else if (/\.(html|json|xml|css|js|mjs|cjs)$/i.test(entry.name)) {
        textFiles.push({ full, isServer: true });
      }
    }
  }

  const keyList = Array.from(syncedKeys);
  const directReplacements = [];
  const transformedReplacements = [];
  for (const key of keyList) {
    const rawPath = `/${key}`;
    const encodedPath = `/${key.split('/').map(encodeURIComponent).join('/')}`;
    const isAvatar = key.toLowerCase() === 'images/avatar.webp';
    const canTransform = enableImageTransform && (TRANSFORMABLE_IMG_RE.test(key) || isAvatar);
    const activeOpts = isAvatar
      ? 'width=256,fit=scale-down,quality=88,format=auto,onerror=redirect'
      : CF_IMG_TRANSFORM_OPTS;
    const transformedRaw = canTransform
      ? `${cdnBase}/cdn-cgi/image/${activeOpts}${rawPath}`
      : `${cdnBase}${rawPath}`;
    const transformedEncoded = canTransform
      ? `${cdnBase}/cdn-cgi/image/${activeOpts}${encodedPath}`
      : `${cdnBase}${encodedPath}`;

    directReplacements.push([rawPath, `${cdnBase}${rawPath}`]);
    transformedReplacements.push([rawPath, transformedRaw]);
    if (encodedPath !== rawPath) {
      directReplacements.push([encodedPath, `${cdnBase}${encodedPath}`]);
      transformedReplacements.push([encodedPath, transformedEncoded]);
    }
  }
  // 长路径优先替换，避免前缀误匹配
  directReplacements.sort((a, b) => b[0].length - a[0].length);
  transformedReplacements.sort((a, b) => b[0].length - a[0].length);

  let touched = 0;
  for (const { full: file, isServer } of textFiles) {
    let content = fs.readFileSync(file, 'utf8');
    let changed = false;
    if (content.includes(EARTH_ORIGIN_BASE)) {
      content = content.split(EARTH_ORIGIN_BASE).join(`${cdnBase}/earth`);
      changed = true;
    }
    // 静态 HTML/JSON 中的 moments & images 栅格照片启用 Image Transformations；SSR 服务端脚本、RSS XML 与前端 JS 保持直链
    const useTransform = !isServer && enableImageTransform && /\.(html|json)$/i.test(file);
    const activeList = useTransform ? transformedReplacements : directReplacements;
    for (const [from, to] of activeList) {
      if (content.includes(from)) {
        // 避免重复拼接已有 cdnBase 或误伤路径中间段
        const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(?<!https?:\\/\\/[^"'\\s)>\`]*)(?<![A-Za-z0-9_.-])${escaped}`, 'g');
        const next = content.replace(re, to);
        if (next !== content) {
          content = next;
          changed = true;
        }
      }
    }
    if (changed) {
      fs.writeFileSync(file, content, 'utf8');
      touched++;
    }
  }
  return touched;
}

function pruneDistCopies(syncedKeys) {
  let removed = 0;
  for (const key of syncedKeys) {
    const distFile = path.join(DIST_CLIENT_DIR, key);
    if (fs.existsSync(distFile)) {
      fs.unlinkSync(distFile);
      removed++;
    }
  }
  return removed;
}

async function main() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  let rawCdn = (process.env.PUBLIC_CDN_URL || process.env.R2_PUBLIC_BASE_URL || readCdnFromWranglerToml() || '').trim();
  const mdLinkMatch = rawCdn.match(/^\[[^\]]*\]\((https?:\/\/[^)]+)\)$/);
  if (mdLinkMatch) rawCdn = mdLinkMatch[1].trim();
  if (rawCdn && !/^https?:\/\//i.test(rawCdn)) rawCdn = `https://${rawCdn}`;
  const cdnBase = rawCdn.replace(/\/+$/, '');
  const shouldPrune = Boolean(cdnBase) && process.env.R2_PRUNE_DIST !== 'false';

  if (cdnBase) {
    const injectedCount = injectBuildR2OriginIntoDist(cdnBase);
    console.log(`[sync-r2] 已向 ${injectedCount} 个产物注入构建期 R2 CSP 源: ${cdnBase}`);
  }

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    console.log('[sync-r2] R2 上传凭证未配置，已跳过自动上传（本地构建不受影响）。');
    return;
  }

  const files = [];
  for (const sub of SYNC_DIRS) {
    collectFiles(path.join(PUBLIC_DIR, sub), PUBLIC_DIR, files);
  }
  files.push({
    full: 'index.html',
    key: 'index.html',
    buffer: Buffer.from(renderBucketIndexHtml(), 'utf8'),
    skipRewrite: true,
  });

  if (files.length === 0) {
    console.log('[sync-r2] 未在 public/{music,moments,images} 中发现待同步文件。');
    return;
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const emptyHash = sha256Hex('');
  let uploaded = 0;
  let skipped = 0;
  const syncedKeys = new Set();

  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const item = files[cursor++];
      const body = item.buffer || fs.readFileSync(item.full);
      const localMd5 = md5Hex(body);
      const canonicalUri = `/${bucket}/${encodeR2Key(item.key)}`;
      const endpoint = `https://${host}${canonicalUri}`;

      // 1. HEAD 校验远端 ETag，与本地 MD5 一致则跳过
      const headHeaders = signRequest({
        method: 'HEAD',
        host,
        canonicalUri,
        headers: {},
        payloadHash: emptyHash,
        accessKeyId,
        secretAccessKey,
      });
      const headRes = await fetch(endpoint, { method: 'HEAD', headers: headHeaders });
      if (headRes.ok) {
        const remoteEtag = (headRes.headers.get('etag') || '').replace(/"/g, '').toLowerCase();
        if (remoteEtag === localMd5) {
          skipped++;
          if (!item.skipRewrite) syncedKeys.add(item.key);
          continue;
        }
      }

      // 2. PUT 增量上传
      const payloadHash = sha256Hex(body);
      const putHeaders = signRequest({
        method: 'PUT',
        host,
        canonicalUri,
        headers: {
          'content-type': getMimeType(item.full),
          'cache-control': 'public, max-age=31536000, immutable',
        },
        payloadHash,
        accessKeyId,
        secretAccessKey,
      });
      const putRes = await fetch(endpoint, {
        method: 'PUT',
        headers: putHeaders,
        body,
      });
      if (!putRes.ok) {
        const errText = await putRes.text().catch(() => '');
        throw new Error(`上传失败 ${item.key}: HTTP ${putRes.status} ${errText.slice(0, 160)}`);
      }
      uploaded++;
      if (!item.skipRewrite) syncedKeys.add(item.key);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, () => worker()));

  // 同步 3 张 NASA 地球贴图：
  // 1) 构建时检测 three-globe 最新版本与上游 ETag/大小，有更新则拉取最新贴图；
  // 2) 同时写入 dist/client/earth/（供 Workers 同源优先高速读取）并同步更新至 R2 earth/ 作为备用兜底。
  let earthMirrored = 0;
  let earthBundled = 0;
  let latestEarthBase = EARTH_ORIGIN_BASE;
  try {
    const verRes = await fetch('https://registry.npmjs.org/three-globe/latest', {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (verRes.ok) {
      const verMeta = await verRes.json();
      if (verMeta?.version && /^[0-9]+\.[0-9]+\.[0-9]+/.test(verMeta.version)) {
        latestEarthBase = `https://unpkg.com/three-globe@${verMeta.version}/example/img`;
        console.log(`[sync-r2] 检测到 three-globe 最新版本: ${verMeta.version}`);
      }
    }
  } catch {
    // 网络超时则回退固定基准版本
  }

  const distEarthDir = path.join(DIST_CLIENT_DIR, 'earth');
  if (fs.existsSync(DIST_CLIENT_DIR)) {
    fs.mkdirSync(distEarthDir, { recursive: true });
  }

  for (const item of REMOTE_MIRRORS) {
    const fileName = path.basename(item.key);
    const upstreamUrl = `${latestEarthBase}/${fileName}`;
    const canonicalUri = `/${bucket}/${encodeR2Key(item.key)}`;
    const endpoint = `https://${host}${canonicalUri}`;

    let r2Exists = false;
    let r2SourceEtag = '';
    let r2Size = 0;
    try {
      const headHeaders = signRequest({
        method: 'HEAD',
        host,
        canonicalUri,
        headers: {},
        payloadHash: emptyHash,
        accessKeyId,
        secretAccessKey,
      });
      const headRes = await fetch(endpoint, { method: 'HEAD', headers: headHeaders });
      if (headRes.ok) {
        r2Exists = true;
        r2SourceEtag = (headRes.headers.get('x-amz-meta-source-etag') || '').trim();
        r2Size = Number(headRes.headers.get('content-length') || 0);
      }
    } catch {}

    // 探测上游最新版本 ETag / 大小，判断是否需要更新
    let upstreamEtag = '';
    let upstreamSize = 0;
    let upstreamReachable = false;
    try {
      const upHead = await fetch(upstreamUrl, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
      if (upHead.ok) {
        upstreamReachable = true;
        upstreamEtag = (upHead.headers.get('etag') || '').replace(/"/g, '').trim();
        upstreamSize = Number(upHead.headers.get('content-length') || 0);
      }
    } catch {}

    const needsR2Update =
      !r2Exists ||
      (upstreamReachable &&
        ((upstreamEtag && r2SourceEtag && upstreamEtag !== r2SourceEtag) ||
          (upstreamSize > 0 && r2Size > 0 && upstreamSize !== r2Size) ||
          (upstreamEtag && !r2SourceEtag)));

    let fileBuf = null;

    if (needsR2Update || !r2Exists) {
      try {
        const remoteRes = await fetch(upstreamReachable ? upstreamUrl : item.url, {
          signal: AbortSignal.timeout(15000),
        });
        if (remoteRes.ok) {
          fileBuf = Buffer.from(await remoteRes.arrayBuffer());
          const fetchedEtag = (remoteRes.headers.get('etag') || upstreamEtag || '').replace(/"/g, '').trim();
          const putHeaders = signRequest({
            method: 'PUT',
            host,
            canonicalUri,
            headers: {
              'content-type': getMimeType(item.key),
              'cache-control': 'public, max-age=604800, stale-while-revalidate=86400',
              ...(fetchedEtag ? { 'x-amz-meta-source-etag': fetchedEtag } : {}),
            },
            payloadHash: sha256Hex(fileBuf),
            accessKeyId,
            secretAccessKey,
          });
          const putRes = await fetch(endpoint, { method: 'PUT', headers: putHeaders, body: fileBuf });
          if (putRes.ok) {
            earthMirrored++;
          } else {
            console.warn(`[sync-r2] 地球贴图上传 R2 失败 (${item.key}): HTTP ${putRes.status}`);
          }
        } else {
          console.warn(`[sync-r2] 地球贴图上游拉取失败 (${item.key}): HTTP ${remoteRes.status}`);
        }
      } catch (e) {
        console.warn(`[sync-r2] 地球贴图拉取异常 (${item.key}): ${e?.message || e}`);
      }
    }

    // 若上游未更新且 R2 已有，则直接从 R2 拉取一份写入 dist/client/earth/ 打包进 Workers 静态资源
    if (!fileBuf && r2Exists) {
      try {
        const getHeaders = signRequest({
          method: 'GET',
          host,
          canonicalUri,
          headers: {},
          payloadHash: emptyHash,
          accessKeyId,
          secretAccessKey,
        });
        const r2Get = await fetch(endpoint, { method: 'GET', headers: getHeaders, signal: AbortSignal.timeout(15000) });
        if (r2Get.ok) {
          fileBuf = Buffer.from(await r2Get.arrayBuffer());
        }
      } catch {}
    }

    if (fileBuf && fs.existsSync(distEarthDir)) {
      fs.writeFileSync(path.join(distEarthDir, fileName), fileBuf);
      earthBundled++;
    }
  }

  console.log(`[sync-r2] 同步完成：本地新上传 ${uploaded} 个，跳过 ${skipped} 个，地球贴图更新 R2 ${earthMirrored} 张、打包进 Workers ${earthBundled} 张。`);

  if (cdnBase) {
    const enableImageTransform = process.env.CF_IMAGE_TRANSFORM !== 'false';
    const rewritten = rewriteDistUrls(cdnBase, syncedKeys, enableImageTransform);
    console.log(
      `[sync-r2] 已将 ${rewritten} 个产物文件中的媒体路径重写至 ${cdnBase}${enableImageTransform ? '（已启用 Cloudflare Image Transformations）' : ''}`
    );
    if (shouldPrune) {
      const removed = pruneDistCopies(syncedKeys);
      console.log(`[sync-r2] 已清理 dist/client 中 ${removed} 个已托管至 R2 的媒体副本。`);
    }
  }
}

main().catch((err) => {
  console.error('[sync-r2] 同步异常:', err?.message || err);
  process.exit(1);
});
