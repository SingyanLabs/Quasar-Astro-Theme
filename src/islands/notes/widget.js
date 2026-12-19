import { loadGsap } from '../../core/island-scheduler.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// C² 连续五次平滑函数，彻底杜绝速度拐点
function smootherstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

// 接近 Apple AppKit / UIKit 的优雅减速曲线
function easeOutQuint(t) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 5);
}

function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * 防单字/单词孤行：确保段落或句子末尾至少两个汉字（或两个英文单词）绑定在一起，
 * 绝不出现最后一个字或最后一个词单独落在一行的情况（作者名除外）。
 */
function applyNoOrphanToElement(el) {
  if (!el) return;
  const raw = el.textContent || '';
  const trimmed = raw.trimEnd();
  if (!trimmed) return;

  const punctMatch = trimmed.match(/([，。！？；：、”’）》」』…—.,!?;:'"\)\]]+)$/);
  const punct = punctMatch ? punctMatch[1] : '';
  const stem = punct ? trimmed.slice(0, -punct.length) : trimmed;
  if (!stem) return;

  let tail = '';
  let head = '';

  const engMatch = stem.match(/^(.*\s)(\S+\s+[A-Za-z0-9'’-]+)$/);
  if (engMatch) {
    head = engMatch[1];
    tail = engMatch[2] + punct;
  } else {
    const chars = Array.from(stem);
    if (chars.length <= 2) return;
    const cutIdx = chars.length - 2;
    head = chars.slice(0, cutIdx).join('');
    tail = chars.slice(cutIdx).join('') + punct;
  }

  if (!head || !tail) return;
  el.textContent = '';
  el.appendChild(document.createTextNode(head));
  const span = document.createElement('span');
  span.className = 'no-orphan';
  span.textContent = tail;
  el.appendChild(span);
}

/**
 * macOS 级优雅吸入式光盘 × 神奇效果（Slot-Loading macOS Genie）：
 * 1. 两段式自然物理节奏：先沿着竖线高度平缓滑出槽口（避免过早剧烈张开造成的尖锐刀锋折角），
 *    随着身位拉开再通过 32 段细腻余弦 S 曲线丝滑舒展至完整高度；
 * 2. 叠加密合左侧书脊的微幅 3D 透视旋入（perspective 1500px + rotateY 8° → 0°），赋予真实的 macOS 空间纵深；
 * 3. 纯 GPU 合成独立阴影层，零 drop-shadow 掉帧、零手工硬切倒角，原生 10px 柔润圆角。
 */
function applySlotDiscGenieFrame(clipEl, wrap, panel, t, metrics, isClosing = false) {
  const p = clamp(t, 0, 1);
  const { L, T, W, H, slitX, slitTop, slitBot, slitCenterY, panelCenterY } = metrics;

  if (p >= 0.999) {
    if (clipEl) clipEl.style.clipPath = '';
    wrap.style.transform = '';
    panel.style.clipPath = '';
    panel.style.opacity = '1';
    return;
  }

  // 外层 2D 视口级竖线硬裁剪：无论 3D 透视如何旋转，左侧绝不可能越过 slitX 穿模哪怕 1px！
  if (clipEl) {
    clipEl.style.clipPath = `inset(0px 0px 0px ${Math.max(0, slitX).toFixed(1)}px)`;
  }

  if (p <= 0.001) {
    const startX = slitX - L - W;
    const startY = slitCenterY - panelCenterY;
    wrap.style.transform = `translate3d(${startX.toFixed(2)}px, ${startY.toFixed(2)}px, 0) perspective(1500px) rotateY(7.5deg)`;
    panel.style.clipPath = `polygon(${W}px ${H * 0.5}px, ${W}px ${H * 0.5}px, ${W}px ${H * 0.5}px)`;
    panel.style.opacity = '0';
    return;
  }

  // 优雅的 macOS 减速位移 + 微微 3D 翻页纵深感
  const slideEase = isClosing ? easeInOutCubic(p) : easeOutQuint(p);
  const moveX = (slitX - L - W) * (1 - slideEase);
  const moveY = (slitCenterY - panelCenterY) * (1 - smootherstep(p));
  const rotY = (1 - smootherstep(p)) * 7.5;

  wrap.style.transform = `translate3d(${moveX.toFixed(2)}px, ${moveY.toFixed(2)}px, 0) perspective(1500px) rotateY(${rotY.toFixed(2)}deg)`;

  // 严格以竖线 slitX 为左边界，绝不越过竖线向左侧漏出
  const localSlotX = slitX - (L + moveX);
  const clipLeft = clamp(localSlotX, 0, W);
  const visibleW = Math.max(1.5, W - clipLeft);

  const localSlitTop = clamp(slitTop - (T + moveY), 0, H - 32);
  const localSlitBot = clamp(slitBot - (T + moveY), localSlitTop + 32, H);

  // 延迟舒展系数：初出槽口时先保持温柔的槽口高度（彻底消除尖锐折角），展开过 14% 后再丝滑绽放
  const bloomStage = smootherstep(clamp((p - 0.14) / 0.86, 0, 1));
  const detachedOpen = smootherstep(clamp((p - 0.54) / 0.46, 0, 1));



  // 32 段超细腻余弦 S 曲线 + 柔润手工多边形圆弧切角（与 10px 终态圆角无缝衔接）
  const SEGMENTS = 32;
  const topPts = [];
  const botPts = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const u = i / SEGMENTS;
    const x = clipLeft + u * visibleW;
    const bell = 0.5 - 0.5 * Math.cos(Math.PI * u);

    // 柔和的钟形过渡：前沿领先舒展但受 bloomStage 温柔约束，永不出现尖锐楔角
    const flare = clamp(bloomStage * (0.22 + 0.78 * bell) + detachedOpen * (1 - bell) * 0.78, 0, 1);
    const smoothFlare = smootherstep(flare);

    const yTop = localSlitTop * (1 - smoothFlare);
    const yBot = localSlitBot + (H - localSlitBot) * smoothFlare;

    topPts.push([x, yTop]);
    botPts.push([x, yBot]);
  }

  // 手工多边形多点圆弧切角：右侧双角始终柔润过渡，脱离槽口后左侧双角也同步切角
  const r = Math.min(9, visibleW * 0.14);
  if (r >= 1.2) {
    const lastTop = topPts[topPts.length - 1];
    const lastBot = botPts[botPts.length - 1];
    topPts[topPts.length - 1] = [lastTop[0] - r, lastTop[1]];
    topPts.push([lastTop[0] - r * 0.5, lastTop[1] + r * 0.13]);
    topPts.push([lastTop[0] - r * 0.13, lastTop[1] + r * 0.5]);
    topPts.push([lastTop[0], lastTop[1] + r]);

    botPts[botPts.length - 1] = [lastBot[0] - r, lastBot[1]];
    botPts.push([lastBot[0] - r * 0.5, lastBot[1] - r * 0.13]);
    botPts.push([lastBot[0] - r * 0.13, lastBot[1] - r * 0.5]);
    botPts.push([lastBot[0], lastBot[1] - r]);

    if (clipLeft <= 1) {
      const firstTop = topPts[0];
      const firstBot = botPts[0];
      topPts[0] = [firstTop[0] + r, firstTop[1]];
      topPts.unshift([firstTop[0] + r * 0.5, firstTop[1] + r * 0.13]);
      topPts.unshift([firstTop[0] + r * 0.13, firstTop[1] + r * 0.5]);
      topPts.unshift([firstTop[0], firstTop[1] + r]);

      botPts[0] = [firstBot[0] + r, firstBot[1]];
      botPts.unshift([firstBot[0] + r * 0.5, firstBot[1] - r * 0.13]);
      botPts.unshift([firstBot[0] + r * 0.13, firstBot[1] - r * 0.5]);
      botPts.unshift([firstBot[0], firstBot[1] - r]);
    }
  }

  const topStr = topPts.map(([px, py]) => `${px.toFixed(2)}px ${py.toFixed(2)}px`);
  const botStr = botPts.reverse().map(([px, py]) => `${px.toFixed(2)}px ${py.toFixed(2)}px`);
  panel.style.clipPath = `polygon(${topStr.join(', ')}, ${botStr.join(', ')})`;
  panel.style.opacity = String(clamp(smootherstep(p * 4.2), 0, 1).toFixed(3));
}

export class NotesWidget extends HTMLElement {
  connectedCallback() {
    this.container = this.querySelector('#notes-container');
    this.listEl = this.querySelector('#notes-list');
    if (!this.container) return;

    this.items = Array.from(this.querySelectorAll('.note-item'));
    this.filterBtns = this.querySelectorAll('.filter-btn');
    this.currentFeaturedId = '';
    this.activeItem = null;
    this.activeOriginEl = null;
    this.lastSpineSnapshot = null;
    this.isTransitioning = false;

    this.ensureOverlay();

    const activeSlug = this.getAttribute('data-active-slug');
    if (!activeSlug && this.items.length > 1) {
      this.shuffleListItems();
    }

    this.items.forEach((item) => {
      applyNoOrphanToElement(item.querySelector('.item-quote'));
    });

    this.initFeaturedQuote();
    this.bindEvents();
    this.checkJumpTarget();
  }

  disconnectedCallback() {
    document.body.style.overflow = '';
  }

  isDegraded = () =>
    document.documentElement.classList.contains('perf-degraded') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  isMobileViewport = () =>
    Boolean(window.matchMedia?.('(max-width: 768px)')?.matches);

  ensureOverlay = () => {
    let overlay = this.querySelector('#notes-sheet-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'notes-sheet-overlay';
      overlay.className = 'notes-sheet-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML = `
        <div class="notes-sheet-scrim" data-sheet-close="true"></div>
        <div class="notes-sheet-slot" aria-hidden="true"></div>
        <div class="notes-sheet-clip">
          <div class="notes-sheet-wrap">
            <article class="notes-sheet-panel" role="dialog" aria-modal="true" aria-label="语阁赏析">
              <div class="sheet-inner"></div>
            </article>
          </div>
        </div>
      `;
      this.appendChild(overlay);
    }
    this.overlay = overlay;
    this.scrim = overlay.querySelector('.notes-sheet-scrim');
    this.slotEl = overlay.querySelector('.notes-sheet-slot');
    this.clipEl = overlay.querySelector('.notes-sheet-clip');
    this.wrap = overlay.querySelector('.notes-sheet-wrap');
    this.panel = overlay.querySelector('.notes-sheet-panel');
    this.sheetInner = overlay.querySelector('.sheet-inner');

    this.scrim?.addEventListener('click', () => this.exitFocus(true));
  };

  positionSlotLine = (spine) => {
    if (!this.slotEl || !spine) return;
    this.slotEl.style.left = `${spine.x.toFixed(1)}px`;
    this.slotEl.style.top = `${spine.top.toFixed(1)}px`;
    this.slotEl.style.height = `${spine.height.toFixed(1)}px`;
  };

  shuffleListItems = () => {
    if (!this.listEl || this.items.length <= 1) return;
    for (let i = this.items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    }
    const frag = document.createDocumentFragment();
    this.items.forEach((item, idx) => {
      item.dataset.index = String(idx);
      item.style.setProperty('--stagger', String(idx + 3));
      const folio = item.querySelector('.folio-num');
      if (folio) folio.textContent = String(idx + 1).padStart(2, '0');
      frag.appendChild(item);
    });
    this.listEl.appendChild(frag);
  };

  pickRandomFeatured = async (animate = false) => {
    if (!this.items.length) return;
    const pool = this.items.length > 1
      ? this.items.filter((el) => el.dataset.id !== this.currentFeaturedId)
      : this.items;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    if (!chosen) return;

    this.currentFeaturedId = chosen.dataset.id || '';
    const box = this.querySelector('#notes-featured-epigraph');
    const textEl = this.querySelector('#featured-quote-text');
    const titleEl = this.querySelector('#featured-quote-title');
    const authorEl = this.querySelector('#featured-quote-author');
    const catEl = this.querySelector('#featured-quote-cat');
    if (!box || !textEl) return;

    const applyContent = () => {
      box.dataset.featuredId = this.currentFeaturedId;
      textEl.textContent = chosen.dataset.quote || chosen.dataset.title || '';
      applyNoOrphanToElement(textEl);
      const rawTitle = (chosen.dataset.title || '').trim();
      const hasWorkTitle = Boolean(rawTitle && rawTitle.toUpperCase() !== 'N/A');
      if (titleEl) {
        if (hasWorkTitle) {
          titleEl.textContent = `《${rawTitle}》`;
          titleEl.style.display = '';
        } else {
          titleEl.textContent = '';
          titleEl.style.display = 'none';
        }
      }
      if (catEl) catEl.textContent = chosen.dataset.category || '摘录';
      if (authorEl) {
        const author = (chosen.dataset.author || '').trim();
        if (author) {
          authorEl.innerHTML = hasWorkTitle
            ? `<span class="dot-sep">·</span>${author}`
            : author;
          authorEl.style.display = '';
        } else {
          authorEl.style.display = 'none';
        }
      }
    };

    if (animate && !this.isDegraded()) {
      const { gsap } = await loadGsap(false);
      if (gsap && textEl.isConnected) {
        const targets = [textEl, titleEl, authorEl].filter(Boolean);
        gsap.to(targets, {
          opacity: 0,
          y: -6,
          duration: 0.2,
          ease: 'power2.in',
          onComplete: () => {
            applyContent();
            gsap.fromTo(
              targets,
              { opacity: 0, y: 8 },
              { opacity: 1, y: 0, duration: 0.38, ease: 'power3.out', clearProps: 'transform,opacity' }
            );
          },
        });
        return;
      }
    }
    applyContent();
  };

  initFeaturedQuote = () => {
    const shuffleBtn = this.querySelector('#featured-shuffle-btn');
    const trigger = this.querySelector('#featured-quote-trigger');
    if (!trigger) return;

    this.pickRandomFeatured(false);

    shuffleBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      shuffleBtn.classList.add('is-spinning');
      this.pickRandomFeatured(true);
      setTimeout(() => shuffleBtn.classList.remove('is-spinning'), 420);
    });

    const openFeaturedNote = () => {
      const target = this.items.find((el) => el.dataset.id === this.currentFeaturedId);
      if (target) this.enterFocus(target, true, trigger);
    };

    trigger.addEventListener('click', openFeaturedNote);
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openFeaturedNote();
      }
    });
  };

  resetFilterToAll = () => {
    this.filterBtns?.forEach((b) => b.classList.remove('active'));
    const allBtn = Array.from(this.filterBtns || []).find((b) => b.dataset.filter === '全部');
    if (allBtn) allBtn.classList.add('active');
    this.items.forEach((item) => { item.style.display = 'block'; });
  };

  measureOriginSpine = (targetItem, originEl = null) => {
    const isEpigraph = Boolean(originEl && originEl.classList?.contains('epigraph-body'));
    const anchor = isEpigraph
      ? originEl
      : (targetItem?.querySelector('.item-trigger') || targetItem);

    if (anchor) {
      const r = anchor.getBoundingClientRect();
      const inView = r.bottom > -40 && r.top < window.innerHeight + 40 && r.height > 10;
      if (inView) {
        const inset = isEpigraph ? 0 : 28;
        const top = r.top + inset;
        const height = Math.max(36, r.height - inset * 2);
        return {
          x: r.left,
          top,
          bot: top + height,
          height,
          centerY: top + height * 0.5,
        };
      }
    }

    if (this.lastSpineSnapshot) {
      return this.lastSpineSnapshot;
    }

    const fallbackH = 96;
    const fallbackTop = window.innerHeight * 0.5 - fallbackH * 0.5;
    return {
      x: Math.max(24, (window.innerWidth - Math.min(720, window.innerWidth - 36)) * 0.5),
      top: fallbackTop,
      bot: fallbackTop + fallbackH,
      height: fallbackH,
      centerY: window.innerHeight * 0.5,
    };
  };

  populateSheet = (targetItem) => {
    if (!this.sheetInner || !targetItem) return;
    const category = targetItem.dataset.category || '摘录';
    const quote = targetItem.dataset.quote || targetItem.dataset.title || '';
    const rawTitle = (targetItem.dataset.title || '').trim();
    const hasWorkTitle = Boolean(rawTitle && rawTitle.toUpperCase() !== 'N/A');
    const author = (targetItem.dataset.author || '').trim();
    const articleSource = targetItem.querySelector('.book-article');
    const articleHTML = articleSource ? articleSource.innerHTML : '';

    const metaParts = [];
    if (hasWorkTitle) metaParts.push(`<span>《${rawTitle}》</span>`);
    if (author) {
      metaParts.push(hasWorkTitle ? `<span><span class="dot-sep">·</span>${author}</span>` : `<span>${author}</span>`);
    }

    this.sheetInner.innerHTML = `
      <div class="sheet-header">
        <span class="sheet-category">${category}</span>
        <button type="button" class="sheet-close-x js-sheet-close" aria-label="关闭赏析">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
      <p class="sheet-quote"></p>
      <div class="sheet-meta">
        <span class="meta-dash" aria-hidden="true">——</span>
        ${metaParts.join('')}
      </div>
      <div class="sheet-divider" aria-hidden="true"></div>
      <div class="sheet-article">${articleHTML}</div>
      <div class="sheet-footer">
        <button class="back-link-btn js-sheet-close" type="button">
          <svg class="back-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M19 12H5M12 19l-7-7 7-7"/>
          </svg>
          <span>返回语阁目录</span>
        </button>
      </div>
    `;

    const quoteEl = this.sheetInner.querySelector('.sheet-quote');
    if (quoteEl) {
      quoteEl.textContent = quote;
      applyNoOrphanToElement(quoteEl);
    }

    this.sheetInner.querySelectorAll('.sheet-article p').forEach((pEl) => {
      applyNoOrphanToElement(pEl);
    });

    this.sheetInner.querySelectorAll('.js-sheet-close').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.exitFocus(true);
      });
    });

    if (this.panel) this.panel.scrollTop = 0;
  };

  computeSlotMetrics = (targetItem, originEl = null) => {
    const spine = this.measureOriginSpine(targetItem, originEl);
    this.lastSpineSnapshot = spine;
    this.positionSlotLine(spine);

    this.wrap.style.transform = '';
    this.panel.style.clipPath = '';
    const panelRect = this.panel.getBoundingClientRect();

    return {
      spine,
      L: panelRect.left,
      T: panelRect.top,
      W: Math.max(panelRect.width, 1),
      H: Math.max(panelRect.height, 1),
      slitX: spine.x,
      slitTop: spine.top,
      slitBot: spine.bot,
      slitCenterY: spine.centerY,
      panelCenterY: panelRect.top + panelRect.height * 0.5,
    };
  };

  enterFocus = async (targetItem, updateHistory = true, originEl = null, immediate = false) => {
    if (!this.overlay || !this.wrap || !this.panel || !targetItem || this.isTransitioning) return;
    this.isTransitioning = true;
    this.activeItem = targetItem;
    this.activeOriginEl = originEl;

    this.items.forEach((el) => el.classList.remove('is-slot-active'));
    targetItem.classList.add('is-slot-active');

    this.populateSheet(targetItem);

    const noteId = targetItem.dataset.id || targetItem.dataset.title;
    if (updateHistory && noteId) {
      const targetPath = `/notes/${encodeURIComponent(noteId)}`;
      if (window.location.pathname !== targetPath) {
        history.pushState(null, '', targetPath);
      }
    }

    this.overlay.classList.add('is-open');
    this.overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    if (immediate || this.isDegraded()) {
      this.scrim.style.opacity = '1';
      if (this.slotEl) this.slotEl.style.opacity = '0';
      if (this.clipEl) this.clipEl.style.clipPath = '';
      this.wrap.style.transform = '';
      this.panel.style.clipPath = '';
      this.panel.style.opacity = '1';
      this.panel.classList.add('is-settled');
      this.isTransitioning = false;
      return;
    }

    const isMobile = this.isMobileViewport();
    const { gsap } = await loadGsap(false);
    if (!gsap || !this.panel.isConnected) {
      this.scrim.style.opacity = '1';
      this.panel.style.opacity = '1';
      this.panel.classList.add('is-settled');
      this.isTransitioning = false;
      return;
    }

    const header = this.sheetInner.querySelector('.sheet-header');
    const quote = this.sheetInner.querySelector('.sheet-quote');
    const meta = this.sheetInner.querySelector('.sheet-meta');
    const divider = this.sheetInner.querySelector('.sheet-divider');
    const paragraphs = Array.from(this.sheetInner.querySelectorAll('.sheet-article p'));
    const articleFallback = paragraphs.length ? [] : [this.sheetInner.querySelector('.sheet-article')].filter(Boolean);
    const footer = this.sheetInner.querySelector('.sheet-footer');
    const allTextNodes = [header, quote, meta, divider, ...paragraphs, ...articleFallback, footer].filter(Boolean);

    gsap.killTweensOf([this.scrim, this.slotEl, this.wrap, this.panel, ...allTextNodes]);
    this.panel.classList.remove('is-settled');
    this.panel.scrollTop = 0;

    // 移动端全屏卷页：跳过窄屏受限的横滑光盘形变，改用流畅的底部轻浮全屏展开 + 错落落墨动效
    if (isMobile) {
      if (this.slotEl) this.slotEl.style.opacity = '0';
      if (this.clipEl) this.clipEl.style.clipPath = '';
      this.panel.style.clipPath = '';
      gsap.set(this.wrap, { y: 42, scale: 0.982, clearProps: 'x,rotationY' });
      gsap.set(this.panel, { opacity: 0 });
      gsap.set(allTextNodes, { opacity: 0 });

      const tl = gsap.timeline({
        onComplete: () => {
          this.wrap.style.transform = '';
          this.panel.style.opacity = '1';
          this.panel.classList.add('is-settled');
          this.isTransitioning = false;
        },
      });

      tl.to(this.scrim, { opacity: 1, duration: 0.28, ease: 'power2.out' }, 0);
      tl.to(this.wrap, { y: 0, scale: 1, duration: 0.42, ease: 'power3.out', clearProps: 'transform' }, 0);
      tl.to(this.panel, { opacity: 1, duration: 0.26, ease: 'power2.out' }, 0);

      if (header) {
        tl.fromTo(header, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.28, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.1);
      }
      if (quote) {
        tl.fromTo(quote, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.38, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.14);
      }
      if (meta) {
        tl.fromTo(meta, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.32, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.2);
      }
      if (divider) {
        tl.fromTo(divider, { scaleX: 0, opacity: 0, transformOrigin: 'left center' }, { scaleX: 1, opacity: 1, duration: 0.34, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.23);
      }
      const bodyTargets = paragraphs.length ? paragraphs : articleFallback;
      if (bodyTargets.length) {
        tl.fromTo(bodyTargets, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.38, stagger: 0.05, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.26);
      }
      if (footer) {
        tl.fromTo(footer, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.36);
      }
      return;
    }

    const metrics = this.computeSlotMetrics(targetItem, originEl);
    if (this.slotEl) {
      gsap.set(this.slotEl, { opacity: 1, scaleY: 1 });
    }

    // 恢复逐个文字节点的精致落墨浮现
    gsap.set(allTextNodes, { opacity: 0 });
    applySlotDiscGenieFrame(this.clipEl, this.wrap, this.panel, 0, metrics, false);

    const state = { p: 0 };
    const tl = gsap.timeline({
      onComplete: () => {
        if (this.clipEl) this.clipEl.style.clipPath = '';
        this.wrap.style.transform = '';
        this.panel.style.clipPath = '';
        this.panel.style.opacity = '1';
        this.panel.classList.add('is-settled');
        this.isTransitioning = false;
      },
    });

    tl.to(this.scrim, { opacity: 1, duration: 0.42, ease: 'power2.out' }, 0);

    // 0.64s 从容优雅的 macOS 神奇效果吐出
    tl.to(
      state,
      {
        p: 1,
        duration: 0.64,
        ease: 'none',
        onUpdate: () => applySlotDiscGenieFrame(this.clipEl, this.wrap, this.panel, state.p, metrics, false),
      },
      0
    );

    // 卷页舒展过半后，逐个文字节点依次错落落墨
    if (header) {
      tl.fromTo(
        header,
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.34, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.26
      );
    }
    if (quote) {
      tl.fromTo(
        quote,
        { opacity: 0, y: 8 },
        { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.30
      );
    }
    if (meta) {
      tl.fromTo(
        meta,
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.34, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.35
      );
    }
    if (divider) {
      tl.fromTo(
        divider,
        { scaleX: 0, opacity: 0, transformOrigin: 'left center' },
        { scaleX: 1, opacity: 1, duration: 0.36, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.38
      );
    }
    const bodyTargets = paragraphs.length ? paragraphs : articleFallback;
    if (bodyTargets.length) {
      tl.fromTo(
        bodyTargets,
        { opacity: 0, y: 9 },
        { opacity: 1, y: 0, duration: 0.42, stagger: 0.055, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.41
      );
    }
    if (footer) {
      tl.fromTo(
        footer,
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.32, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.52
      );
    }
  };

  exitFocus = async (updateHistory = true) => {
    if (!this.overlay || !this.overlay.classList.contains('is-open') || this.isTransitioning) return;
    this.isTransitioning = true;

    const finishClose = () => {
      this.overlay.classList.remove('is-open');
      this.overlay.setAttribute('aria-hidden', 'true');
      this.scrim.style.opacity = '0';
      if (this.slotEl) {
        this.slotEl.style.opacity = '0';
        this.slotEl.style.transform = '';
      }
      if (this.clipEl) this.clipEl.style.clipPath = '';
      this.wrap.style.transform = '';
      this.panel.classList.remove('is-settled');
      this.panel.style.clipPath = '';
      this.panel.style.opacity = '';
      document.body.style.overflow = '';
      this.items.forEach((el) => el.classList.remove('is-slot-active'));
      this.activeItem = null;
      this.activeOriginEl = null;
      this.lastSpineSnapshot = null;

      if (updateHistory && window.location.pathname !== '/notes') {
        history.pushState(null, '', '/notes');
      }
      this.isTransitioning = false;
    };

    if (this.isDegraded()) {
      finishClose();
      return;
    }

    const { gsap } = await loadGsap(false);
    if (!gsap || !this.panel.isConnected) {
      finishClose();
      return;
    }

    const textEls = Array.from(this.sheetInner.children);
    if (this.isMobileViewport()) {
      this.panel.classList.remove('is-settled');
      const tl = gsap.timeline({ onComplete: finishClose });
      tl.to(textEls, { opacity: 0, y: 8, duration: 0.16, ease: 'power1.in' }, 0);
      tl.to(this.wrap, { y: 38, scale: 0.985, duration: 0.28, ease: 'power2.in' }, 0.03);
      tl.to(this.panel, { opacity: 0, duration: 0.24, ease: 'power2.in' }, 0.05);
      tl.to(this.scrim, { opacity: 0, duration: 0.24, ease: 'power2.in' }, 0.06);
      return;
    }

    const metrics = this.computeSlotMetrics(this.activeItem, this.activeOriginEl);
    const state = { p: 1 };

    if (this.slotEl) {
      gsap.set(this.slotEl, { opacity: 1, scaleY: 1 });
    }

    this.panel.classList.remove('is-settled');
    const tl = gsap.timeline({ onComplete: finishClose });

    // 先轻柔淡出内部字迹
    tl.to(textEls, { opacity: 0, duration: 0.14, ease: 'power1.in' }, 0);

    // 优雅收束并顺滑吸入竖线正中
    tl.to(
      state,
      {
        p: 0,
        duration: 0.48,
        ease: 'none',
        onUpdate: () => applySlotDiscGenieFrame(this.clipEl, this.wrap, this.panel, state.p, metrics, true),
      },
      0.05
    );

    tl.to(this.scrim, { opacity: 0, duration: 0.36, ease: 'power2.in' }, 0.14);

    if (this.slotEl) {
      tl.to(
        this.slotEl,
        { scaleY: 0, opacity: 0, duration: 0.18, ease: 'power2.in' },
        0.53
      );
    }
  };

  handleJump = (targetKey, immediate = false) => {
    if (!targetKey) return;
    const cleanKey = decodeURIComponent(targetKey).replace(/^\/notes\/?/, '').replace('#', '').trim();
    if (!cleanKey) return;

    let targetItem = this.items.find((item) => {
      const id = item.dataset.id || '';
      const title = item.dataset.title || '';
      return id === cleanKey || title === cleanKey;
    });

    if (!targetItem) {
      targetItem = this.items.find((item) => {
        const id = item.dataset.id || '';
        const title = item.dataset.title || '';
        return id.includes(cleanKey) || cleanKey.includes(id) || title.includes(cleanKey);
      });
    }

    if (targetItem) {
      this.enterFocus(targetItem, false, null, immediate);
    }
  };

  checkJumpTarget = () => {
    const datasetSlug = this.getAttribute('data-active-slug');
    const pendingJumpKey = sessionStorage.getItem('quasar_jump_key') || datasetSlug;

    if (pendingJumpKey) {
      sessionStorage.removeItem('quasar_jump_key');
      this.handleJump(pendingJumpKey, Boolean(datasetSlug));
      return;
    }

    const pathname = window.location.pathname;
    if (pathname.startsWith('/notes/')) {
      const pathSlug = pathname.replace(/^\/notes\/?/, '');
      if (pathSlug) this.handleJump(pathSlug, true);
    }
  };

  bindEvents() {
    this.items.forEach((item) => {
      const trigger = item.querySelector('.item-trigger');

      trigger?.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this.enterFocus(item, true);
      });
    });

    this.filterBtns?.forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (this.overlay?.classList.contains('is-open')) {
          await this.exitFocus(true);
        }

        this.filterBtns?.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        const filter = btn.dataset.filter;
        const matched = [];
        this.items.forEach((item) => {
          const cat = item.dataset.category;
          const show = filter === '全部' || cat === filter;
          item.style.display = show ? 'block' : 'none';
          if (show) matched.push(item);
        });

        if (!this.isDegraded() && matched.length > 0) {
          const { gsap } = await loadGsap(false);
          if (gsap && this.isConnected) {
            gsap.fromTo(
              matched.slice(0, 12),
              { opacity: 0, y: 12 },
              {
                opacity: 1,
                y: 0,
                duration: 0.38,
                stagger: 0.03,
                ease: 'power3.out',
                clearProps: 'transform,opacity',
              }
            );
          }
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.overlay?.classList.contains('is-open')) {
        this.exitFocus(true);
      }
    });

    window.addEventListener('popstate', () => {
      const path = window.location.pathname;
      if (path.startsWith('/notes/')) {
        this.handleJump(path.replace(/^\/notes\/?/, ''), false);
      } else {
        this.exitFocus(false);
      }
    });

    window.removeEventListener('quasar:moment-jump', this.onSearchJump);
    window.addEventListener('quasar:moment-jump', this.onSearchJump);
  }

  onSearchJump = (e) => {
    const key = e.detail?.key || e.detail?.title;
    if (key) this.handleJump(key, false);
  };
}

if (!customElements.get('notes-widget')) {
  customElements.define('notes-widget', NotesWidget);
}
