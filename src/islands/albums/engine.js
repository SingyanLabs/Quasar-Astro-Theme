// src/islands/albums/engine.js — 渐进分批渲染（首屏 100 张 / 续载 +50 张）、引力占位图与零主线程阻塞优化
(() => {
  const INITIAL_BATCH = 100;
  const NEXT_BATCH = 50;

  let bufferedPhotos = []; // 已从接口拉回的完整缓冲池
  let displayPool = [];    // 当前已呈现到画廊的列表（首屏 100，后续每次 +50）
  let seenIds = new Set();
  let nextCursor = null;
  let apiExhausted = false;
  let isLoading = false;
  const cardCache = [];
  let renderedCount = 0;
  let columnHeights = [];
  let fetchAbortController = null;
  let scrollObserver = null;
  let resizeHandler = null;

  const isDegradedMode = () => document.documentElement.classList.contains('perf-degraded');

  function getColumnCount() {
    const w = window.innerWidth;
    if (w >= 1024) return 5;
    if (w >= 640) return 4;
    return 3;
  }

  function updateNavbarStatus(text, showSpinner = false) {
    const currentPath = window.location.pathname.replace(/\/$/, '');
    if (currentPath !== '/albums') {
      const albumCacheStatus = document.getElementById('album-cache-status');
      if (albumCacheStatus) {
        albumCacheStatus.classList.remove('active');
        albumCacheStatus.style.setProperty('display', 'none', 'important');
      }
      return;
    }

    const statusTextDisplay = document.getElementById('status-text-display');
    const albumCacheStatus = document.getElementById('album-cache-status');
    const navSpinner = document.getElementById('nav-spinner');

    if (statusTextDisplay) statusTextDisplay.innerText = text;

    if (albumCacheStatus) {
      if (text) {
        albumCacheStatus.classList.add('active');
        albumCacheStatus.style.removeProperty('display');
      } else {
        albumCacheStatus.classList.remove('active');
        albumCacheStatus.style.setProperty('display', 'none', 'important');
      }
    }

    if (navSpinner) {
      if (showSpinner) navSpinner.classList.add('active');
      else navSpinner.classList.remove('active');
    }
  }

  function showSpinner(show) {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) spinner.style.display = show ? 'block' : 'none';
  }

  function hasMoreToReveal() {
    return displayPool.length < bufferedPhotos.length || !apiExhausted;
  }

  // 从缓冲池切出下一批（首屏 100 张，后续每次 50 张），避免一次性挂 300+ 张图片消耗流量与内存
  function revealNextSlice() {
    const batchSize = displayPool.length === 0 ? INITIAL_BATCH : NEXT_BATCH;
    const nextEnd = Math.min(bufferedPhotos.length, displayPool.length + batchSize);
    if (nextEnd <= displayPool.length) return false;

    for (let i = displayPool.length; i < nextEnd; i++) {
      displayPool.push(bufferedPhotos[i]);
    }
    renderGrid(false);

    if (!hasMoreToReveal()) {
      showSpinner(false);
      updateNavbarStatus(`已加载全部，共 ${displayPool.length} 张`, false);
    } else {
      showSpinner(true);
      updateNavbarStatus(`已呈现 ${displayPool.length} 张照片&视频`, false);
    }
    return true;
  }

  async function fetchNextPage() {
    const currentPath = window.location.pathname.replace(/\/$/, '');
    if (currentPath !== '/albums' || isLoading || !hasMoreToReveal()) return;

    // 1. 若本地缓冲池里还有未呈现的照片，直接再展开 50 张，零网络请求
    if (displayPool.length > 0 && displayPool.length < bufferedPhotos.length) {
      revealNextSlice();
      return;
    }

    if (apiExhausted) return;

    isLoading = true;
    showSpinner(true);

    if (displayPool.length === 0) {
      updateNavbarStatus('正在同步 Google Photos 画廊 ...', true);
    } else {
      updateNavbarStatus(`已呈现 ${displayPool.length} 张照片&视频 (同步中...)`, true);
    }

    try {
      if (fetchAbortController) fetchAbortController.abort();
      fetchAbortController = new AbortController();

      const params = new URLSearchParams({ loadedCount: String(bufferedPhotos.length) });
      if (nextCursor) params.set('cursor', nextCursor);

      const res = await fetch(`/api/albums?${params.toString()}`, {
        signal: fetchAbortController.signal,
        mode: 'cors',
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error('画廊同步暂缓！');

      const data = await res.json();

      if (data.photos && data.photos.length > 0) {
        nextCursor = data.nextCursor || null;
        if (!nextCursor) apiExhausted = true;

        for (const p of data.photos) {
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            bufferedPhotos.push(p);
          }
        }

        revealNextSlice();
      } else {
        apiExhausted = true;
        showSpinner(false);
        updateNavbarStatus(
          data.unconfigured
            ? '尚未配置相册 ID（请在 src/config.ts 填写 googleSharedId）'
            : `已加载全部，共 ${displayPool.length} 张`,
          false
        );
      }
    } catch (e) {
      if (e.name === 'AbortError' || e.code === 20 || window.location.pathname.replace(/\/$/, '') !== '/albums') return;
      showSpinner(false);
      updateNavbarStatus('画廊同步暂缓！', false);
    } finally {
      isLoading = false;
    }
  }

  function renderGrid(isFullReset = false) {
    const gridContainer = document.getElementById('masonry-grid');
    if (!gridContainer) return;

    const colCount = getColumnCount();
    let columns = Array.from(gridContainer.children);

    if (isFullReset || columns.length !== colCount) {
      gridContainer.innerHTML = '';
      columns = [];
      for (let i = 0; i < colCount; i++) {
        const col = document.createElement('div');
        col.className = 'masonry-column-flex';
        gridContainer.appendChild(col);
        columns.push(col);
      }
      columnHeights = new Array(colCount).fill(0);
      renderedCount = 0;
    } else if (columnHeights.length !== colCount) {
      columnHeights = new Array(colCount).fill(0);
    }

    // 最短列优先（Shortest-Column-First）瀑布流排布 + DocumentFragment 批量挂载，数百张图底部依然齐整
    const colFragments = columns.map(() => document.createDocumentFragment());
    for (let i = renderedCount; i < displayPool.length; i++) {
      const photo = displayPool[i];
      let shortestCol = 0;
      for (let c = 1; c < colCount; c++) {
        if (columnHeights[c] < columnHeights[shortestCol]) shortestCol = c;
      }
      colFragments[shortestCol].appendChild(getOrCreateCard(photo, i));
      const ratio = photo.width && photo.height ? photo.height / photo.width : 0.75;
      columnHeights[shortestCol] += Math.min(2.4, Math.max(0.45, ratio)) + 0.06;
    }
    colFragments.forEach((frag, idx) => {
      if (frag.childNodes.length > 0) columns[idx].appendChild(frag);
    });

    renderedCount = displayPool.length;

    if (window.initLazyLoad) window.initLazyLoad();

    // 在浏览器空闲时预热灯箱脚本，避免抢占首屏 LCP 带宽与主线程
    if (!window.__QUASAR_LB_WARMED__) {
      window.__QUASAR_LB_WARMED__ = true;
      const warm = () => { import('../lightbox/engine.js').catch(() => {}); };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(warm, { timeout: 3000 });
      } else {
        setTimeout(warm, 1200);
      }
    }
  }

  function getOrCreateCard(photo, index) {
    if (cardCache[index]) return cardCache[index];
    const card = createPhotoCard(photo, index);
    cardCache[index] = card;
    return card;
  }

  function createPhotoCard(photo, index) {
    const card = document.createElement('div');
    card.className = 'masonry-item-card group';
    card.dataset.index = String(index);

    const aspect = photo.width && photo.height ? `${photo.width} / ${photo.height}` : '4 / 3';
    card.style.aspectRatio = aspect;

    const img = document.createElement('img');
    img.className = 'photo-img opacity-hidden';
    img.alt = photo.mediaType === 'video' ? `相册视频 #${index + 1}` : `相册照片 #${index + 1}`;
    img.dataset.noPlaceholder = 'true'; // 占位图直接由外层卡片承担，避免双层叠影
    if (photo.width && photo.height) {
      img.width = photo.width;
      img.height = photo.height;
    }
    img.style.aspectRatio = aspect;
    img.decoding = 'async';

    // 仅首屏可见区域前 6 张（移动端前 4 张）优先直载，其余走按需懒加载，显著加速 LCP 并省流量
    const eagerCutoff = window.innerWidth < 640 ? 4 : 6;
    if (index < eagerCutoff) {
      img.loading = 'eager';
      if (index < 4) img.fetchPriority = 'high';
      img.src = photo.thumbUrl;
    } else {
      img.loading = 'lazy';
      img.dataset.src = photo.thumbUrl;
    }

    const revealCard = () => {
      if (card.dataset.animated === 'true') return;
      card.dataset.animated = 'true';

      // 先让照片在引力占位图上方顺滑淡入并微幅落位，待淡入完成后再撤掉占位背景，杜绝闪现
      requestAnimationFrame(() => {
        img.classList.remove('opacity-hidden');
      });
      setTimeout(() => {
        card.classList.add('is-loaded');
      }, 480);

      if (index >= eagerCutoff && window.gsap && !isDegradedMode()) {
        window.gsap.fromTo(
          card,
          { y: 12 },
          { y: 0, duration: 0.46, ease: 'power3.out', clearProps: 'transform' }
        );
      }
    };

    img.addEventListener('load', revealCard, { once: true });
    img.addEventListener('error', () => {
      if (photo.fallbackThumbUrl && img.dataset.fallbackApplied !== 'true') {
        img.dataset.fallbackApplied = 'true';
        img.src = photo.fallbackThumbUrl;
      } else {
        card.classList.add('is-loaded');
      }
    });

    if (img.complete && img.naturalWidth > 0) {
      revealCard();
    }

    card.appendChild(img);

    if (photo.mediaType === 'video') {
      const badge = document.createElement('div');
      badge.className = 'video-badge';
      badge.innerHTML =
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z"/></svg>';
      card.appendChild(badge);
    }

    card.onclick = () => {
      const lightboxItems = displayPool.map((p, i) => {
        const cachedCard = cardCache[i];
        const cardImg = cachedCard ? cachedCard.querySelector('img') : null;
        const currentPreviewSrc =
          cardImg && cardImg.src && !cardImg.classList.contains('opacity-hidden')
            ? cardImg.src
            : p.thumbUrl || p.previewUrl;

        return {
          previewSrc: currentPreviewSrc,
          src: p.mediaType === 'video' ? p.previewUrl || p.thumbUrl : p.originalLikeUrl || p.displayUrl,
          videoSrc: p.mediaType === 'video' ? p.videoUrl || p.displayUrl : null,
          fallbackVideoSrc: p.mediaType === 'video' ? p.fallbackVideoUrl : null,
          type: p.mediaType,
          isAlbum: true,
          width: p.width || null,
          height: p.height || null,
          title: p.mediaType === 'video' ? '视频' : '图片',
          date: p.takenAt ? new Date(p.takenAt).toLocaleString() : '未知拍摄时间',
        };
      });

      if (window.openLightbox) {
        window.openLightbox(lightboxItems, index, {}, card);
      } else {
        import('../lightbox/engine.js')
          .then(() => {
            if (window.openLightbox) window.openLightbox(lightboxItems, index, {}, card);
          })
          .catch(() => {});
      }
    };

    return card;
  }

  const cleanupAlbums = () => {
    if (fetchAbortController) {
      fetchAbortController.abort();
      fetchAbortController = null;
    }
    if (scrollObserver) {
      scrollObserver.disconnect();
      scrollObserver = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
  };

  const initAlbumsEngine = () => {
    const currentPath = window.location.pathname.replace(/\/$/, '');
    if (currentPath !== '/albums') return;

    cleanupAlbums();

    bufferedPhotos = [];
    displayPool = [];
    seenIds = new Set();
    nextCursor = null;
    apiExhausted = false;
    isLoading = false;
    cardCache.length = 0;
    renderedCount = 0;
    columnHeights = [];

    let resizeTimeout;
    resizeHandler = () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        renderGrid(true);
      }, 150);
    };
    window.addEventListener('resize', resizeHandler);

    const sentinel = document.getElementById('scroll-sentinel');
    if (sentinel) {
      scrollObserver = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting) fetchNextPage();
        },
        { rootMargin: '600px' }
      );
      scrollObserver.observe(sentinel);
    }

    fetchNextPage();
  };

  document.addEventListener('astro:before-preparation', () => {
    cleanupAlbums();
    const albumCacheStatus = document.getElementById('album-cache-status');
    if (albumCacheStatus) {
      albumCacheStatus.classList.remove('active');
      albumCacheStatus.style.display = 'none';
    }
  });

  // Astro ClientRouter 在首次进入和路由切换时均会稳定触发 astro:page-load，避免与 DOMContentLoaded 重复初始化
  document.addEventListener('astro:page-load', initAlbumsEngine);
})();
