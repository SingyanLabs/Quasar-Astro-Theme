// 文章列表 ↔ 详情页 0ms 卡片拉伸无缝展开转场引擎（桌面 + 移动端全适配）
// 1. 进入 0ms：桌面端左侧栏 / 移动端顶部栏均即时渲染「返回 / 分类 / 日期 / 阅读时长 / #Tags」，按真实高度对齐正文框，零跳动。
// 2. 加载完成：先让灰线骨架柔和淡出，再撤掉外壳并让正文各段落逐段墨韵浮现。
// 3. 退出 0ms：原侧边栏/移动端顶部栏先平滑滑出淡去，再迎出 3D 前后真遮挡的「星球穿越」SVG 动效（桌面左侧居中 / 移动端顶部精巧胶囊）。
import { navigate } from 'astro:transitions/client';

const MORPH_ROOT_ID = 'quasar-post-morph-root';
const STRETCH_CURVE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const FLY_IN_MS = 420;
const FLY_OUT_MS = 360;
const SKEL_CLEAR_MS = 120;

const prefetchedUrls = new Set();

function isReducedMotion() {
  return (
    document.documentElement.classList.contains('perf-degraded') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLayoutMetrics() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const isMobile = vw <= 64 * rootFont;

  if (isMobile) {
    const width = vw * 0.94;
    const left = (vw - width) / 2;
    return {
      isMobile: true,
      rootFont,
      left,
      top: Math.round(5.5 * rootFont + 120), // 动态测量 mobileMetaBar 后会精确覆写
      width,
      height: Math.max(vh - 200, 440),
      radius: rootFont,
      sidebarLeft: left,
      showSidebar: false,
    };
  }

  const containerWidth = Math.min(vw * 0.92, 102 * rootFont);
  const containerLeft = (vw - containerWidth) / 2;
  const sidebarW = 18.5 * rootFont;
  const gap = 3.5 * rootFont;
  const left = containerLeft + sidebarW + gap;
  const width = Math.max(320, containerWidth - sidebarW - gap);
  const top = 7.5 * rootFont;
  return {
    isMobile: false,
    rootFont,
    left,
    top,
    width,
    height: Math.max(vh - top + 40, 560),
    radius: 1.25 * rootFont,
    sidebarLeft: containerLeft,
    showSidebar: true,
  };
}

function buildSkeletonLinesHtml() {
  return `
    <div class="qpm-skeleton-body" aria-hidden="true">
      <div class="qpm-skel-group">
        <div class="qpm-skel-line" style="width: 96%"></div>
        <div class="qpm-skel-line" style="width: 100%"></div>
        <div class="qpm-skel-line" style="width: 88%"></div>
        <div class="qpm-skel-line" style="width: 64%"></div>
      </div>
      <div class="qpm-skel-group">
        <div class="qpm-skel-line is-heading"></div>
        <div class="qpm-skel-line" style="width: 94%"></div>
        <div class="qpm-skel-line" style="width: 98%"></div>
        <div class="qpm-skel-line" style="width: 82%"></div>
      </div>
      <div class="qpm-skel-group">
        <div class="qpm-skel-line" style="width: 90%"></div>
        <div class="qpm-skel-line" style="width: 72%"></div>
      </div>
    </div>
  `;
}

function buildMetaInnerHtml(meta, includeToc) {
  const category = meta.category || 'Article';
  const date = meta.date || '';
  const readTime = meta.readTime || '5 min read';
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  const tagsHtml = tags.length
    ? `<div class="qpm-tags-wrapper">${tags.map((t) => `<span class="qpm-tag-item">#${escapeHtml(t)}</span>`).join('')}</div>`
    : '';

  return `
    <div class="qpm-back-link">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M19 12H5M12 19l-7-7 7-7"/>
      </svg>
      <span>返回文章列表</span>
    </div>
    <div>
      <div><span class="qpm-cat-pill">${escapeHtml(category)}</span></div>
      <div class="qpm-meta-details">
        ${date ? `<div class="qpm-meta-row">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>
          <span>${escapeHtml(date)}</span>
        </div>` : ''}
        ${readTime ? `<div class="qpm-meta-row">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 16 14"/></svg>
          <span>${escapeHtml(readTime)}</span>
        </div>` : ''}
      </div>
      ${tagsHtml}
    </div>
    ${includeToc ? `
    <div>
      <div class="qpm-toc-title"><span class="qpm-blue-dot"></span> 文章目录</div>
      <div class="qpm-sidebar-skel">
        <div class="qpm-skel-line is-thin" style="width: 74%"></div>
        <div class="qpm-skel-line is-thin" style="width: 62%"></div>
        <div class="qpm-skel-line is-thin" style="width: 82%"></div>
        <div class="qpm-skel-line is-thin" style="width: 56%"></div>
      </div>
    </div>` : ''}
  `;
}

// 3D 前后真遮挡「星球穿越」SVG：背面半环 → 小巧星体 → 正面半环 → 贴合椭圆轨道的环绕卫星（采用与相册加载占位一致的高级银灰/炭灰色系）
function buildWarpPlanetSvgHtml() {
  return `
    <svg class="qpm-warp-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="qpmPlanetCore" cx="36%" cy="32%" r="70%">
          <stop offset="0%" stop-color="var(--qpm-planet-hi, #e4e4e7)" />
          <stop offset="52%" stop-color="var(--qpm-planet-mid, #a1a1aa)" />
          <stop offset="100%" stop-color="var(--qpm-planet-lo, #52525b)" />
        </radialGradient>
        <!-- 完整倾斜椭圆轨道供小卫星贴合运行 -->
        <path id="qpmOrbitPath" d="M 22 69 A 36 12 -22 1 1 90 43 A 36 12 -22 1 1 22 69" />
      </defs>
      <!-- 跃迁流光短线 -->
      <line class="qpm-warp-streak s1" x1="12" y1="30" x2="34" y2="20" stroke="var(--qpm-streak-color, #a1a1aa)" stroke-opacity="0.28" stroke-width="1.4" stroke-linecap="round" />
      <line class="qpm-warp-streak s2" x1="78" y1="92" x2="100" y2="82" stroke="var(--qpm-orbit-front, #e4e4e7)" stroke-opacity="0.46" stroke-width="1.5" stroke-linecap="round" />
      <line class="qpm-warp-streak s3" x1="14" y1="84" x2="30" y2="77" stroke="var(--qpm-streak-color, #a1a1aa)" stroke-opacity="0.22" stroke-width="1.2" stroke-linecap="round" />
      <!-- 1. 背面轨道弧（位于星球后方，绝不穿模） -->
      <path d="M 22 69 A 36 12 -22 0 1 90 43" stroke="var(--qpm-orbit-back, #a1a1aa)" stroke-opacity="0.32" stroke-width="1.6" stroke-linecap="round" />
      <!-- 2. 精致小巧星球本体 (r=13) -->
      <g class="qpm-warp-planet">
        <circle cx="56" cy="56" r="13" fill="url(#qpmPlanetCore)" />
        <path d="M47 51c3-3 7.5-4.2 12-3.4" stroke="#ffffff" stroke-opacity="0.48" stroke-width="1.5" stroke-linecap="round" />
      </g>
      <!-- 3. 正面轨道弧（从星球前方优雅环绕） -->
      <path d="M 90 43 A 36 12 -22 0 1 22 69" stroke="var(--qpm-orbit-front, #e4e4e7)" stroke-opacity="0.82" stroke-width="1.8" stroke-linecap="round" />
      <!-- 4. 沿真实椭圆轨道运行的微小卫星点 -->
      <circle r="2.6" fill="var(--qpm-sat-color, #e4e4e7)">
        <animateMotion dur="1.35s" repeatCount="indefinite" rotate="auto">
          <mpath href="#qpmOrbitPath" />
        </animateMotion>
      </circle>
    </svg>
  `;
}

function buildExitSidebarAndWarpHtml(layout, meta) {
  if (layout.isMobile) {
    return `
      <div class="qpm-exit-mobile-clone" aria-hidden="true">${buildMetaInnerHtml(meta, false)}</div>
      <div class="qpm-mobile-warp-pill" aria-hidden="true">
        ${buildWarpPlanetSvgHtml()}
        <span class="qpm-warp-caption">WARP · POSTS</span>
      </div>
    `;
  }
  return `
    <div class="qpm-exit-sidebar-clone" style="left:${layout.sidebarLeft.toFixed(1)}px" aria-hidden="true">
      ${buildMetaInnerHtml(meta, true)}
    </div>
    <div class="qpm-warp-sidebar" style="left:${layout.sidebarLeft.toFixed(1)}px" aria-hidden="true">
      ${buildWarpPlanetSvgHtml()}
      <span class="qpm-warp-caption">WARP · POSTS</span>
    </div>
  `;
}

function clearMorphOverlay() {
  const state = window.__quasarPostMorphState;
  if (state?.safetyTimer) clearTimeout(state.safetyTimer);
  if (state?.hiddenCard && state.hiddenCard.isConnected) {
    state.hiddenCard.style.visibility = '';
  }
  document.querySelectorAll('.qpm-body-pending').forEach((el) => el.classList.remove('qpm-body-pending'));
  window.__quasarPostMorphState = null;
  document.documentElement.classList.remove('is-post-morphing');
  const existing = document.getElementById(MORPH_ROOT_ID);
  if (existing) existing.remove();
}

function prefetchUrl(href) {
  if (!href || prefetchedUrls.has(href)) return;
  prefetchedUrls.add(href);
  try {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'document';
    link.href = href;
    document.head.appendChild(link);
  } catch {
    // ignore prefetch failures
  }
}

function startFlyInMorph(card, href) {
  clearMorphOverlay();

  const rect = card.getBoundingClientRect();
  const slug = card.dataset.postSlug || '';
  const title = card.querySelector('.post-title')?.textContent?.trim() || '';
  const desc = card.querySelector('.post-desc')?.textContent?.trim() || '';
  const category = card.querySelector('.category-tag')?.textContent?.trim() || card.dataset.category || '';
  const date = card.querySelector('.post-date')?.textContent?.trim() || '';
  const readTime = card.querySelector('.read-time')?.textContent?.trim() || '';
  let tags = [];
  try {
    tags = JSON.parse(card.dataset.postTags || '[]');
  } catch {
    tags = [];
  }
  const coverEl = card.querySelector('.card-cover-box img');
  const coverSrc = coverEl ? (coverEl.currentSrc || coverEl.getAttribute('src') || '') : '';

  window.__quasarLastPostOrigin = {
    slug,
    scrollY: window.scrollY || 0,
  };

  card.style.visibility = 'hidden';

  const layout = getLayoutMetrics();
  document.documentElement.classList.add('is-post-morphing');

  const meta = { category, date, readTime, tags };
  const sidebarMarkup = layout.isMobile
    ? `<div class="qpm-mobile-meta-bar" aria-hidden="true">${buildMetaInnerHtml(meta, false)}</div>`
    : `<aside class="qpm-sidebar-ghost" style="left:${layout.sidebarLeft.toFixed(1)}px" aria-hidden="true">${buildMetaInnerHtml(meta, true)}</aside>`;

  const root = document.createElement('div');
  root.id = MORPH_ROOT_ID;
  root.innerHTML = `
    <div class="qpm-backdrop"></div>
    ${sidebarMarkup}
    <div class="qpm-shell" style="left:${rect.left.toFixed(1)}px;top:${rect.top.toFixed(1)}px;width:${rect.width.toFixed(1)}px;height:${rect.height.toFixed(1)}px;border-radius:16px;clip-path:inset(0 round 16px);">
      <div class="qpm-shell-inner">
        ${coverSrc ? `<div class="qpm-cover-wrap"><img class="qpm-cover-img" src="${escapeHtml(coverSrc)}" alt="" /></div>` : ''}
        <div class="qpm-header">
          <h1 class="qpm-title">${escapeHtml(title)}</h1>
          ${desc ? `<p class="qpm-desc">${escapeHtml(desc)}</p>` : ''}
        </div>
        ${buildSkeletonLinesHtml()}
      </div>
    </div>
  `;

  document.documentElement.appendChild(root);
  const shell = root.querySelector('.qpm-shell');

  // 移动端动态测量顶部元数据条真实高度，精准计算正文框 top，杜绝加载完成瞬间上下跳动
  if (layout.isMobile) {
    const mobileBar = root.querySelector('.qpm-mobile-meta-bar');
    if (mobileBar) {
      const barH = mobileBar.getBoundingClientRect().height;
      layout.top = Math.round(5.5 * layout.rootFont + barH + 1.2 * layout.rootFont);
      layout.height = Math.max(window.innerHeight - layout.top + 36, 420);
    }
  }

  const safetyTimer = setTimeout(clearMorphOverlay, 6000);
  window.__quasarPostMorphState = {
    mode: 'in',
    slug,
    startedAt: performance.now(),
    root,
    shell,
    hiddenCard: card,
    safetyTimer,
  };

  shell.getBoundingClientRect();

  requestAnimationFrame(() => {
    if (!shell || !root.isConnected) return;
    root.classList.add('is-active');
    shell.classList.add('is-expanded');
    shell.style.transition = [
      `left ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
      `top ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
      `width ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
      `height ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
      `border-radius ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
      `clip-path ${FLY_IN_MS}ms ${STRETCH_CURVE}`,
    ].join(', ');
    shell.style.left = `${layout.left.toFixed(1)}px`;
    shell.style.top = `${layout.top.toFixed(1)}px`;
    shell.style.width = `${layout.width.toFixed(1)}px`;
    shell.style.height = `${layout.height.toFixed(1)}px`;
    shell.style.borderRadius = `${layout.radius.toFixed(1)}px`;
    shell.style.clipPath = `inset(0 round ${layout.radius.toFixed(1)}px)`;
  });

  try {
    navigate(href);
  } catch {
    window.location.href = href;
  }
}

function smoothScrollToTopNonlinear() {
  const startY = window.scrollY || document.documentElement.scrollTop || 0;
  if (startY <= 12) return Promise.resolve();

  return new Promise((resolve) => {
    const html = document.documentElement;
    const prevScrollBehavior = html.style.scrollBehavior;
    html.style.scrollBehavior = 'auto';

    // 随滚动距离自适应时长（240ms ~ 500ms），采用 easeOutQuint 非线性缓动：点击即响应，临近文章顶部柔和缓冲停靠
    const duration = Math.min(500, Math.max(240, 175 + Math.sqrt(startY) * 6.2));
    const startTime = performance.now();

    const finish = () => {
      window.scrollTo(0, 0);
      html.style.scrollBehavior = prevScrollBehavior;
      resolve();
    };

    const tick = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // easeOutQuint: 1 - (1 - t)^5
      const eased = 1 - Math.pow(1 - t, 5);
      const nextY = Math.max(0, startY * (1 - eased));
      window.scrollTo(0, nextY);
      if (t < 1 && nextY > 0.5) {
        requestAnimationFrame(tick);
      } else {
        finish();
      }
    };

    requestAnimationFrame(tick);
  });
}

async function triggerFlyOutWithScroll(backHref) {
  if (window.__quasarPostExitScrolling) return;
  window.__quasarPostExitScrolling = true;
  prefetchUrl(backHref);
  try {
    await smoothScrollToTopNonlinear();
  } finally {
    window.__quasarPostExitScrolling = false;
  }
  startFlyOutMorph(backHref);
}

function startFlyOutMorph(backHref) {
  clearMorphOverlay();

  const article = document.querySelector('.main-article-content');
  if (!article) {
    try { navigate(backHref); } catch { window.location.href = backHref; }
    return;
  }

  const rect = article.getBoundingClientRect();
  const slug = article.dataset.postSlug || window.__quasarLastPostOrigin?.slug || '';
  const title = article.querySelector('.article-title')?.textContent?.trim() || '';
  const desc = article.querySelector('.article-subtitle')?.textContent?.trim() || '';
  const coverEl = article.querySelector('.article-cover img');
  const coverSrc = coverEl ? (coverEl.currentSrc || coverEl.getAttribute('src') || '') : '';

  // 抓取当前详情页侧边栏元数据，让旧侧边栏先优雅滑出淡去，再迎出星球穿越 SVG
  const category = document.querySelector('.left-sidebar .category-pill')?.textContent?.trim() || '';
  const metaRows = Array.from(document.querySelectorAll('.left-sidebar .meta-row span')).map((s) => s.textContent?.trim() || '');
  const tags = Array.from(document.querySelectorAll('.left-sidebar .tag-item')).map((t) => (t.textContent || '').replace(/^#/, '').trim()).filter(Boolean);
  const exitMeta = {
    category,
    date: metaRows[0] || '',
    readTime: metaRows[1] || '',
    tags,
  };

  const visibleTop = Math.max(rect.top, 0);
  const visibleHeight = Math.max(260, Math.min(rect.bottom, window.innerHeight) - visibleTop);
  const layout = getLayoutMetrics();

  document.documentElement.classList.add('is-post-morphing');

  const root = document.createElement('div');
  root.id = MORPH_ROOT_ID;
  root.classList.add('is-active');
  root.innerHTML = `
    <div class="qpm-backdrop"></div>
    ${buildExitSidebarAndWarpHtml(layout, exitMeta)}
    <div class="qpm-shell is-expanded" style="left:${rect.left.toFixed(1)}px;top:${visibleTop.toFixed(1)}px;width:${rect.width.toFixed(1)}px;height:${visibleHeight.toFixed(1)}px;border-radius:${layout.radius.toFixed(1)}px;clip-path:inset(0 round ${layout.radius.toFixed(1)}px);">
      <div class="qpm-shell-inner">
        ${coverSrc ? `<div class="qpm-cover-wrap"><img class="qpm-cover-img" src="${escapeHtml(coverSrc)}" alt="" /></div>` : ''}
        <div class="qpm-header">
          <h1 class="qpm-title">${escapeHtml(title)}</h1>
          ${desc ? `<p class="qpm-desc">${escapeHtml(desc)}</p>` : ''}
        </div>
        ${buildSkeletonLinesHtml()}
      </div>
    </div>
  `;

  document.documentElement.appendChild(root);
  const shell = root.querySelector('.qpm-shell');

  const safetyTimer = setTimeout(clearMorphOverlay, 6000);
  window.__quasarPostMorphState = {
    mode: 'out',
    slug,
    startedAt: performance.now(),
    root,
    shell,
    hiddenCard: null,
    safetyTimer,
  };

  requestAnimationFrame(() => {
    if (!shell || !root.isConnected) return;
    shell.style.transition = `transform 150ms ${STRETCH_CURVE}`;
    shell.style.transform = 'scale(0.98) translateZ(0)';
  });

  try {
    navigate(backHref);
  } catch {
    window.location.href = backHref;
  }
}

function animateBodyInkReveal(realBody, realToc, realRecent) {
  if (realBody && realBody.isConnected) {
    realBody.classList.remove('qpm-body-pending');
    const blocks = Array.from(realBody.children);
    blocks.forEach((child, idx) => {
      const delayMs = Math.min(idx, 9) * 34;
      child.style.setProperty('--qpm-delay', `${delayMs}ms`);
      child.classList.add('qpm-block-reveal');
    });
    setTimeout(() => {
      blocks.forEach((child) => {
        child.classList.remove('qpm-block-reveal');
        child.style.removeProperty('--qpm-delay');
      });
    }, 820);
  }

  [realToc, realRecent].forEach((el) => {
    if (!el || !el.isConnected) return;
    el.classList.remove('qpm-body-pending');
    el.classList.add('qpm-reveal-in');
    setTimeout(() => el.classList.remove('qpm-reveal-in'), 440);
  });
}

function finishFlyInOnDetailLoad() {
  const state = window.__quasarPostMorphState;
  if (!state || state.mode !== 'in') return;

  const realBody = document.querySelector('.markdown-body');
  const realToc = document.querySelector('.toc-list');
  const realRecent = document.querySelector('.recent-box');
  if (realBody) realBody.classList.add('qpm-body-pending');
  if (realToc) realToc.classList.add('qpm-body-pending');
  if (realRecent) realRecent.classList.add('qpm-body-pending');

  const elapsed = performance.now() - state.startedAt;
  const waitMs = Math.max(0, FLY_IN_MS - elapsed);

  setTimeout(() => {
    const cur = window.__quasarPostMorphState;
    if (!cur || cur.mode !== 'in') return;
    const { root } = cur;

    root.classList.add('is-clearing-skeleton');

    setTimeout(() => {
      if (window.__quasarPostMorphState !== cur) return;
      clearMorphOverlay();
      animateBodyInkReveal(realBody, realToc, realRecent);
    }, SKEL_CLEAR_MS);
  }, waitMs);
}

function finishFlyOutOnListLoad() {
  const state = window.__quasarPostMorphState;
  if (!state || state.mode !== 'out') return;

  const { root, shell, slug } = state;
  const origin = window.__quasarLastPostOrigin;

  if (origin && typeof origin.scrollY === 'number' && origin.scrollY > 0) {
    window.scrollTo({ top: origin.scrollY, behavior: 'auto' });
  }

  let targetCard = null;
  if (slug) {
    targetCard = document.querySelector(`.post-card[data-post-slug="${CSS.escape(slug)}"]`);
  }

  if (targetCard) {
    targetCard.style.visibility = 'hidden';
    state.hiddenCard = targetCard;
  }

  requestAnimationFrame(() => {
    if (!shell || !root.isConnected) {
      clearMorphOverlay();
      return;
    }

    root.classList.add('is-exiting');
    shell.classList.remove('is-expanded');

    if (targetCard) {
      const r = targetCard.getBoundingClientRect();
      const inView = r.bottom > 0 && r.top < window.innerHeight;
      if (inView) {
        shell.style.transition = [
          `left ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `top ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `width ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `height ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `border-radius ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `clip-path ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
          `transform ${FLY_OUT_MS}ms ${STRETCH_CURVE}`,
        ].join(', ');
        shell.style.transform = 'scale(1) translateZ(0)';
        shell.style.left = `${r.left.toFixed(1)}px`;
        shell.style.top = `${r.top.toFixed(1)}px`;
        shell.style.width = `${r.width.toFixed(1)}px`;
        shell.style.height = `${r.height.toFixed(1)}px`;
        shell.style.borderRadius = '16px';
        shell.style.clipPath = 'inset(0 round 16px)';

        setTimeout(() => {
          if (targetCard && targetCard.isConnected) targetCard.style.visibility = '';
          clearMorphOverlay();
        }, FLY_OUT_MS);
        return;
      }
    }

    if (targetCard) targetCard.style.visibility = '';
    shell.style.transition = `transform 200ms ${STRETCH_CURVE}, opacity 170ms ease`;
    shell.style.transform = 'scale(0.92) translate3d(0, 18px, 0)';
    shell.style.opacity = '0';
    setTimeout(clearMorphOverlay, 200);
  });
}

export function initPostMorphBridge() {
  if (window.__quasarPostMorphBound) return;
  window.__quasarPostMorphBound = true;

  document.addEventListener('pointerenter', (e) => {
    const card = e.target?.closest?.('.post-card');
    if (!card) return;
    const link = card.querySelector('a.card-inner-link');
    if (link?.href) prefetchUrl(link.href);
  }, true);

  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (isReducedMotion()) return;

    const cardLink = e.target?.closest?.('.post-card a.card-inner-link');
    if (cardLink) {
      const card = cardLink.closest('.post-card');
      const href = cardLink.getAttribute('href');
      if (card && href && href.startsWith('/posts/')) {
        e.preventDefault();
        e.stopPropagation();
        startFlyInMorph(card, href);
        return;
      }
    }

    const backLink = e.target?.closest?.('.post-detail-viewport a.back-link');
    if (backLink) {
      const href = backLink.getAttribute('href');
      if (href && (href === '/posts' || href === '/posts/')) {
        e.preventDefault();
        e.stopPropagation();
        triggerFlyOutWithScroll(href);
      }
    }
  }, true);

  document.addEventListener('astro:before-swap', (ev) => {
    const state = window.__quasarPostMorphState;
    if (!state || !ev?.newDocument?.documentElement) return;
    ev.newDocument.documentElement.classList.add('is-post-morphing');

    if (state.mode === 'in') {
      ev.newDocument.querySelector('.markdown-body')?.classList.add('qpm-body-pending');
      ev.newDocument.querySelector('.toc-list')?.classList.add('qpm-body-pending');
      ev.newDocument.querySelector('.recent-box')?.classList.add('qpm-body-pending');
    } else if (state.mode === 'out' && state.slug) {
      const card = ev.newDocument.querySelector(`.post-card[data-post-slug="${CSS.escape(state.slug)}"]`);
      if (card) card.style.visibility = 'hidden';
    }
  });

  document.addEventListener('astro:page-load', () => {
    const state = window.__quasarPostMorphState;
    if (!state) return;
    if (state.mode === 'in') {
      if (document.querySelector('.post-detail-viewport')) {
        finishFlyInOnDetailLoad();
      } else {
        clearMorphOverlay();
      }
    } else if (state.mode === 'out') {
      if (document.querySelector('.posts-viewport')) {
        finishFlyOutOnListLoad();
      } else {
        clearMorphOverlay();
      }
    }
  });
}

initPostMorphBridge();
