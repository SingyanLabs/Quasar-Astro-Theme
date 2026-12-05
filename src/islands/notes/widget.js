import { loadGsap } from '../../core/island-scheduler.js';

export class NotesWidget extends HTMLElement {
  connectedCallback() {
    this.container = this.querySelector('#notes-container');
    this.listEl = this.querySelector('#notes-list');
    if (!this.container) return;

    this.items = Array.from(this.querySelectorAll('.note-item'));
    this.filterBtns = this.querySelectorAll('.filter-btn');
    this.currentFeaturedId = '';
    this.isTransitioning = false;

    // 每次进入或刷新时随机打乱语阁列表（直达单条 /notes/[slug] 时保持聚焦态不闪烁）
    const isPreFocused = this.container.classList.contains('is-focus-mode');
    if (!isPreFocused && this.items.length > 1) {
      this.shuffleListItems();
    }

    this.initFeaturedQuote();
    this.bindEvents();
    this.checkJumpTarget();
  }

  isDegraded = () => document.documentElement.classList.contains('perf-degraded');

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
      if (titleEl) titleEl.textContent = `《${chosen.dataset.title || ''}》`;
      if (catEl) catEl.textContent = chosen.dataset.category || '摘录';
      if (authorEl) {
        const author = chosen.dataset.author || '';
        if (author) {
          authorEl.innerHTML = `<span class="dot-sep">·</span>${author}`;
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
          filter: 'blur(4px)',
          duration: 0.22,
          ease: 'power2.in',
          onComplete: () => {
            applyContent();
            gsap.fromTo(
              targets,
              { opacity: 0, y: 10, filter: 'blur(4px)' },
              { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.42, ease: 'power3.out', clearProps: 'transform,opacity,filter' }
            );
          },
        });
        return;
      }
    }
    applyContent();
  };

  initFeaturedQuote = () => {
    const box = this.querySelector('#notes-featured-epigraph');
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
      if (target) this.enterFocus(target, true, box);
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

  // 退出专注模式（柔和退场 + 精准恢复原滚动位置）
  exitFocus = async (updateHistory = true) => {
    if (!this.container || this.isTransitioning) return;
    const wasFocused = this.container.classList.contains('is-focus-mode');
    if (!wasFocused) return;

    this.isTransitioning = true;
    const restoreItem = this.lastFocusedItem;
    const savedY = this.savedScrollY;

    // 1. 先让当前卷页轻柔淡出上浮，避免生硬瞬间切换
    if (!this.isDegraded() && restoreItem?.isConnected) {
      const { gsap } = await loadGsap(false);
      if (gsap && restoreItem.isConnected) {
        await new Promise((resolve) => {
          gsap.to(restoreItem, {
            opacity: 0,
            y: -12,
            scale: 0.985,
            filter: 'blur(4px)',
            duration: 0.22,
            ease: 'power2.in',
            onComplete: resolve,
          });
        });
        gsap.set(restoreItem, { clearProps: 'transform,opacity,filter' });
      }
    }

    // 2. 退出聚焦状态并原地复原滚动位置
    this.container.classList.remove('is-focus-mode');
    this.items.forEach((item) => {
      item.classList.remove('is-focused', 'hide-up', 'hide-down');
    });

    if (updateHistory && window.location.pathname !== '/notes') {
      history.pushState(null, '', '/notes');
    }

    if (typeof savedY === 'number') {
      window.scrollTo({ top: savedY, behavior: 'instant' });
    } else if (restoreItem?.isConnected) {
      restoreItem.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    this.savedScrollY = null;

    // 3. 卷首与视口内条目柔焦归位
    if (!this.isDegraded()) {
      const { gsap } = await loadGsap(false);
      if (gsap && this.isConnected) {
        const vh = window.innerHeight;
        const chromeEls = Array.from(this.querySelectorAll('.focus-hide')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom >= -80 && r.top <= vh + 80;
        });
        const inViewItems = this.items.filter((el) => {
          if (el.style.display === 'none') return false;
          const r = el.getBoundingClientRect();
          return r.bottom >= -120 && r.top <= vh + 120;
        });
        const revealEls = [...chromeEls, ...inViewItems];
        if (revealEls.length) {
          gsap.fromTo(
            revealEls,
            { opacity: 0, y: 12, filter: 'blur(4px)' },
            {
              opacity: 1,
              y: 0,
              filter: 'blur(0px)',
              duration: 0.44,
              stagger: 0.025,
              ease: 'power3.out',
              clearProps: 'transform,opacity,filter',
            }
          );
        }
      }
    }

    this.isTransitioning = false;
  };

  // 进入专注模式（FLIP 无缝承接 + 卷页电影级展开）
  enterFocus = async (targetItem, updateHistory = true, originEl = null) => {
    if (!this.container || !targetItem || this.isTransitioning) return;
    this.isTransitioning = true;

    const alreadyFocused = this.container.classList.contains('is-focus-mode');
    if (!alreadyFocused) {
      this.savedScrollY = window.scrollY;
    }
    this.lastFocusedItem = targetItem;

    // 1. 记录来源卡片在视口中的初始几何位置（用于 FLIP 平滑承接）
    const sourceNode = originEl || targetItem;
    const firstRect = sourceNode.getBoundingClientRect();

    // 若从「此刻一语」进入，先做一个极短促的轻盈抬升蓄力
    if (originEl && !this.isDegraded()) {
      const { gsap } = await loadGsap(false);
      if (gsap && originEl.isConnected) {
        await new Promise((resolve) => {
          gsap.to(originEl, {
            scale: 1.012,
            opacity: 0.35,
            y: -6,
            duration: 0.16,
            ease: 'power2.out',
            onComplete: resolve,
          });
        });
        gsap.set(originEl, { clearProps: 'transform,opacity' });
      }
    }

    if (targetItem.style.display === 'none') {
      this.resetFilterToAll();
    }

    this.container.classList.add('is-focus-mode');

    let isBelowTarget = false;
    const visibleItems = this.items.filter((item) => item.style.display !== 'none');
    visibleItems.forEach((item) => {
      item.classList.remove('is-focused', 'hide-up', 'hide-down');
      if (item === targetItem) {
        item.classList.add('is-focused');
        isBelowTarget = true;
      } else if (!isBelowTarget) {
        item.classList.add('hide-up');
      } else {
        item.classList.add('hide-down');
      }
    });

    // 立即归零滚动，杜绝布局折叠与 smooth scroll 打架引起的抖动
    window.scrollTo({ top: 0, behavior: 'instant' });

    const noteId = targetItem.dataset.id || targetItem.dataset.title;
    if (updateHistory && noteId) {
      const targetPath = `/notes/${encodeURIComponent(noteId)}`;
      if (window.location.pathname !== targetPath) {
        history.pushState(null, '', targetPath);
      }
    }

    // 2. 计算 FLIP 位移并执行卷页电影级编排
    if (!this.isDegraded()) {
      const { gsap } = await loadGsap(false);
      if (gsap && targetItem.isConnected) {
        const lastRect = targetItem.getBoundingClientRect();
        const rawDy = firstRect.top - lastRect.top;
        const clampedDy = Math.max(-90, Math.min(90, rawDy));

        const topRow = targetItem.querySelector('.item-top-row');
        const quote = targetItem.querySelector('.item-quote');
        const meta = targetItem.querySelector('.item-sub-meta');
        const divider = targetItem.querySelector('.book-divider');
        const article = targetItem.querySelector('.book-article');
        const backBar = targetItem.querySelector('.bottom-back-bar');

        gsap.killTweensOf([targetItem, topRow, quote, meta, divider, article, backBar]);
        const tl = gsap.timeline({
          defaults: { ease: 'expo.out' },
          onComplete: () => { this.isTransitioning = false; },
        });

        tl.fromTo(
          targetItem,
          {
            y: clampedDy,
            scale: 0.968,
            opacity: 0.35,
            clipPath: 'inset(0% 0% 16% 0% round 24px)',
          },
          {
            y: 0,
            scale: 1,
            opacity: 1,
            clipPath: 'inset(0% 0% 0% 0% round 26px)',
            duration: 0.62,
            clearProps: 'transform,opacity,clipPath',
          }
        );

        if (topRow) {
          tl.fromTo(
            topRow,
            { opacity: 0, y: 10 },
            { opacity: 1, y: 0, duration: 0.42, clearProps: 'transform,opacity' },
            '-=0.48'
          );
        }
        if (quote) {
          tl.fromTo(
            quote,
            { opacity: 0, y: 14, filter: 'blur(6px)' },
            { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.56, clearProps: 'transform,opacity,filter' },
            '-=0.44'
          );
        }
        if (meta) {
          tl.fromTo(
            meta,
            { opacity: 0, y: 8 },
            { opacity: 1, y: 0, duration: 0.4, clearProps: 'transform,opacity' },
            '-=0.42'
          );
        }
        if (divider) {
          tl.fromTo(
            divider,
            { scaleX: 0.15, opacity: 0 },
            { scaleX: 1, opacity: 1, duration: 0.5, ease: 'power3.out', clearProps: 'transform,opacity' },
            '-=0.36'
          );
        }
        if (article) {
          tl.fromTo(
            article,
            { opacity: 0, y: 16, filter: 'blur(4px)' },
            { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.58, ease: 'power3.out', clearProps: 'transform,opacity,filter' },
            '-=0.34'
          );
        }
        if (backBar) {
          tl.fromTo(
            backBar,
            { opacity: 0, y: 10 },
            { opacity: 1, y: 0, duration: 0.4, clearProps: 'transform,opacity' },
            '-=0.36'
          );
        }
        return;
      }
    }

    this.isTransitioning = false;
  };

  handleJump = (targetKey) => {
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
      this.enterFocus(targetItem, false);
    }
  };

  checkJumpTarget = () => {
    const datasetSlug = this.getAttribute('data-active-slug');
    const pendingJumpKey = sessionStorage.getItem('quasar_jump_key') || datasetSlug;

    if (pendingJumpKey) {
      sessionStorage.removeItem('quasar_jump_key');
      if (datasetSlug && this.container.classList.contains('is-focus-mode')) return;
      setTimeout(() => this.handleJump(pendingJumpKey), 80);
      return;
    }

    const pathname = window.location.pathname;
    if (pathname.startsWith('/notes/')) {
      const pathSlug = pathname.replace(/^\/notes\/?/, '');
      if (pathSlug) this.handleJump(pathSlug);
    }
  };

  bindEvents() {
    this.items.forEach((item) => {
      const trigger = item.querySelector('.item-trigger');
      const closeBtns = item.querySelectorAll('.js-close');

      trigger?.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (item.classList.contains('is-focused')) {
          this.exitFocus(true);
        } else {
          this.enterFocus(item, true);
        }
      });

      closeBtns.forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.exitFocus(true);
        });
      });
    });

    this.filterBtns?.forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await this.exitFocus(true);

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
              { opacity: 0, y: 14, filter: 'blur(4px)' },
              {
                opacity: 1,
                y: 0,
                filter: 'blur(0px)',
                duration: 0.42,
                stagger: 0.035,
                ease: 'power3.out',
                clearProps: 'transform,opacity,filter',
              }
            );
          }
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.container?.classList.contains('is-focus-mode')) {
        this.exitFocus(true);
      }
    });

    window.addEventListener('popstate', () => {
      const path = window.location.pathname;
      if (path.startsWith('/notes/')) {
        this.handleJump(path.replace(/^\/notes\/?/, ''));
      } else {
        this.exitFocus(false);
      }
    });

    window.removeEventListener('quasar:moment-jump', this.onSearchJump);
    window.addEventListener('quasar:moment-jump', this.onSearchJump);
  }

  onSearchJump = (e) => {
    const key = e.detail?.key || e.detail?.title;
    if (key) this.handleJump(key);
  };
}

if (!customElements.get('notes-widget')) {
  customElements.define('notes-widget', NotesWidget);
}
