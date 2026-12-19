// 搜索子岛引擎（首次激活搜索时按需拉取 /search-index.json 并内存缓存）
import { navigate } from 'astro:transitions/client';
import { loadGsap } from '../../../core/island-scheduler.js';

const formatAstroSlug = (str) =>
  str
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\w\-\u4e00-\u9fa5]/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+|-+$/g, '');

let cachedSearchIndexPromise = null;

function loadSearchIndex() {
  if (!cachedSearchIndexPromise) {
    cachedSearchIndexPromise = fetch('/search-index.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((raw) =>
        (Array.isArray(raw) ? raw : []).map((item) => {
          if (!item?.url) return item;
          if (item.url.startsWith('/posts/') || item.url.startsWith('/notes/')) {
            const urlObj = new URL(item.url, window.location.origin);
            const segments = urlObj.pathname.split('/');
            const rawSlug = decodeURIComponent(segments.pop() || '');
            segments.push(formatAstroSlug(rawSlug));
            urlObj.pathname = segments.join('/');
            item.url = urlObj.pathname + urlObj.hash;
          }
          return item;
        })
      )
      .catch((e) => {
        console.error('[SearchEngine] Index fetch failed:', e);
        cachedSearchIndexPromise = null;
        return [];
      });
  }
  return cachedSearchIndexPromise;
}

export function initSearchEngine(signal) {
  const navbarMain = document.getElementById('quasar-navbar-element');
  const searchToggleBtn = document.getElementById('search-trigger-btn');
  const centerSearchBar = document.getElementById('nav-center-search-bar');
  const searchInput = document.getElementById('center-search-input');
  const clearBtn = document.getElementById('search-clear-btn');
  const overlay = document.getElementById('search-modal-overlay');
  const backdrop = document.getElementById('search-modal-backdrop');
  const closeChip = document.getElementById('modal-close-chip');
  const resultsList = document.getElementById('modal-results-list');
  const queryLabel = document.getElementById('modal-query-label');

  if (!centerSearchBar || !searchInput || !overlay) return;

  if (!overlay.classList.contains('active')) {
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('inert', '');
  }

  if (overlay.parentElement !== document.body) {
    document.body.appendChild(overlay);
  }

  let searchIndex = null;
  let isSearchActive = false;
  let isModalOpen = false;
  let activeIndex = -1;
  const checkDegraded = () => document.documentElement.classList.contains('perf-degraded');

  const ensureIndexLoaded = async () => {
    if (searchIndex !== null) return searchIndex;
    searchIndex = await loadSearchIndex();
    return searchIndex;
  };

  const openModal = () => {
    if (isModalOpen) return;
    isModalOpen = true;
    overlay.classList.add('active');
    overlay.setAttribute('aria-hidden', 'false');
    overlay.removeAttribute('inert');

    if (!checkDegraded()) {
      loadGsap(false).then(({ gsap }) => {
        if (!gsap || !isModalOpen) return;
        gsap.fromTo(
          overlay.querySelector('.search-modal-container'),
          { opacity: 0, scale: 0.96, y: -10 },
          { opacity: 1, scale: 1, y: 0, duration: 0.22, ease: 'power3.out', force3D: true }
        );
      });
    }
  };

  const closeModal = () => {
    if (!isModalOpen) return;
    isModalOpen = false;
    const hideNow = () => {
      overlay.classList.remove('active');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.setAttribute('inert', '');
    };
    if (window.gsap && !checkDegraded()) {
      window.gsap.to(overlay.querySelector('.search-modal-container'), {
        opacity: 0,
        scale: 0.96,
        y: -6,
        duration: 0.16,
        ease: 'power2.in',
        onComplete: hideNow,
      });
    } else {
      hideNow();
    }
  };

  const expandCenterSearch = () => {
    isSearchActive = true;
    centerSearchBar.classList.add('active');
    searchToggleBtn?.classList.add('is-active');
    searchToggleBtn?.setAttribute('aria-expanded', 'true');
    navbarMain?.classList.add('search-active');
    ensureIndexLoaded();
    setTimeout(() => searchInput.focus(), 60);
  };

  const collapseCenterSearch = () => {
    isSearchActive = false;
    searchInput.value = '';
    centerSearchBar.classList.remove('active');
    clearBtn?.classList.remove('visible');
    searchToggleBtn?.classList.remove('is-active');
    searchToggleBtn?.setAttribute('aria-expanded', 'false');
    navbarMain?.classList.remove('search-active');
    closeModal();
  };

  const handleToggle = (e) => {
    e?.stopPropagation?.();
    if (isSearchActive) {
      if (searchInput.value.trim() !== '') {
        searchInput.value = '';
        renderResults('');
        clearBtn?.classList.remove('visible');
        searchInput.focus();
      } else {
        collapseCenterSearch();
      }
    } else {
      expandCenterSearch();
    }
  };

  const makeSnippet = (text, keyword) => {
    if (!text) return '';
    const strText = String(text);
    const matchPos = strText.toLowerCase().indexOf(String(keyword).toLowerCase());
    if (matchPos === -1) return strText.length > 70 ? strText.slice(0, 70) + '...' : strText;
    const start = Math.max(0, matchPos - 25);
    const end = Math.min(strText.length, matchPos + keyword.length + 45);
    let snippet = strText.slice(start, end);
    if (start > 0) snippet = '...' + snippet;
    if (end < strText.length) snippet += '...';
    return snippet;
  };

  const setActiveIndex = (index) => {
    const items = resultsList.querySelectorAll('.modal-result-item');
    if (!items.length) return;
    items.forEach((item) => item.classList.remove('selected'));
    if (index >= 0 && index < items.length) {
      activeIndex = index;
      items[activeIndex].classList.add('selected');
      items[activeIndex].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else {
      activeIndex = -1;
    }
  };

  // SolidJS 细粒度结果卡片点击回调（复用 View Transition 与 navigate 跳转）
  window.addEventListener('quasar:search-select', (ev) => {
    const url = ev?.detail?.url;
    if (!url) return;
    collapseCenterSearch();
    try {
      navigate(url);
    } catch {
      window.location.href = url;
    }
  }, { signal });

  const renderResults = (query) => {
    const isSolidIsland = Boolean(resultsList?.hasAttribute('data-solid-island'));
    activeIndex = -1;
    const trimmed = query.trim().toLowerCase();

    if (!trimmed) {
      if (isSolidIsland) {
        window.dispatchEvent(new CustomEvent('quasar:solid-search-query', { detail: { query: '' } }));
      } else {
        resultsList.innerHTML = '';
      }
      clearBtn?.classList.remove('visible');
      closeModal();
      return;
    }

    clearBtn?.classList.add('visible');
    openModal();
    if (queryLabel) queryLabel.innerText = `“${query}” 的检索结果`;

    if (searchIndex === null) {
      if (!isSolidIsland) {
        resultsList.innerHTML = '<li class="modal-empty-state">正在加载全站索引...</li>';
      }
      ensureIndexLoaded().then(() => {
        if (!signal.aborted && searchInput.value === query) {
          renderResults(query);
        }
      });
      return;
    }

    if (isSolidIsland) {
      window.dispatchEvent(new CustomEvent('quasar:solid-search-query', { detail: { query, index: searchIndex } }));
      return;
    }

    resultsList.innerHTML = '';

    const matches = searchIndex.filter((item) => {
      if (!item) return false;
      return (
        String(item.title || '').toLowerCase().includes(trimmed) ||
        (Array.isArray(item.tags) && item.tags.some((t) => String(t || '').toLowerCase().includes(trimmed))) ||
        String(item.description || '').toLowerCase().includes(trimmed) ||
        String(item.content || '').toLowerCase().includes(trimmed)
      );
    });

    if (matches.length === 0) {
      resultsList.innerHTML = `<li class="modal-empty-state">未找到包含 “${query}” 的相关内容</li>`;
      return;
    }

    matches.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'modal-result-item';
      li.dataset.index = idx.toString();
      const snippetText = makeSnippet(item.content || item.description, trimmed);

      li.innerHTML = `
        <a href="${item.url}" class="result-card-link">
          <div class="result-card-header">
            <span class="result-card-title">${item.title}</span>
            <span class="result-card-badge badge-${item.type}">${item.type}</span>
          </div>
          ${snippetText ? `<div class="result-card-snippet">${snippetText}</div>` : ''}
        </a>
      `;

      li.querySelector('.result-card-link')?.addEventListener('click', (e) => {
        e.preventDefault();
        try {
          const targetUrl = new URL(item.url, window.location.origin);
          const targetPath = targetUrl.pathname.replace(/\/+$/, '') || '/';
          const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
          const hashKey = decodeURIComponent(targetUrl.hash.replace('#', '')) || item.title || item.rawId;

          sessionStorage.setItem('quasar_jump_key', hashKey);
          sessionStorage.setItem('quasar_jump_title', item.title);

          if (targetPath === currentPath) {
            collapseCenterSearch();
            window.location.hash = '#' + encodeURIComponent(hashKey);
            window.dispatchEvent(new CustomEvent('quasar:play-song', { detail: { key: hashKey, title: item.title } }));
            window.dispatchEvent(new CustomEvent('quasar:moment-jump', { detail: { key: hashKey, title: item.title } }));
            return;
          }

          // 保留被点击卡片用于共享元素 View Transition 展开动效（与文章卡片打开详情页一致）
          if (!checkDegraded()) {
            const pathSegments = targetPath.split('/').filter(Boolean);
            if (pathSegments[0] === 'posts' && pathSegments[1]) {
              const postSlug = decodeURIComponent(pathSegments.slice(1).join('/'));
              const titleEl = li.querySelector('.result-card-title');
              li.style.viewTransitionName = `card-bg-${postSlug}`;
              if (titleEl) titleEl.style.viewTransitionName = `card-title-${postSlug}`;
            } else {
              li.style.viewTransitionName = 'quasar-search-expand';
            }
          }

          document.addEventListener('astro:after-swap', () => {
            collapseCenterSearch();
          }, { once: true });

          navigate(item.url);
        } catch {
          collapseCenterSearch();
          window.location.href = item.url;
        }
      });

      li.addEventListener('mouseenter', () => setActiveIndex(idx));
      resultsList.appendChild(li);
    });

    if (window.gsap && !checkDegraded()) {
      window.gsap.fromTo(
        resultsList.querySelectorAll('.modal-result-item'),
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.2, stagger: 0.025, ease: 'power2.out', force3D: true }
      );
    }
  };

  searchToggleBtn?.addEventListener('click', handleToggle, { signal });
  window.addEventListener('quasar:toggle-search', handleToggle, { signal });
  backdrop?.addEventListener('click', collapseCenterSearch, { signal });
  closeChip?.addEventListener('click', collapseCenterSearch, { signal });
  searchInput.addEventListener('input', (e) => renderResults(e.target.value), { signal });

  if (clearBtn) {
    const handleClear = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      searchInput.value = '';
      renderResults('');
      searchInput.focus();
    };
    clearBtn.addEventListener('click', handleClear, { signal });
    clearBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); }, { signal });
  }

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      isSearchActive ? collapseCenterSearch() : expandCenterSearch();
      return;
    }
    if (e.key === 'Escape' && isSearchActive) {
      e.preventDefault();
      collapseCenterSearch();
      searchToggleBtn?.focus();
      return;
    }
    if (!isModalOpen) return;

    const items = resultsList.querySelectorAll('.modal-result-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) setActiveIndex(activeIndex + 1 < items.length ? activeIndex + 1 : 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setActiveIndex(activeIndex - 1 >= 0 ? activeIndex - 1 : items.length - 1);
    } else if (e.key === 'Enter' && activeIndex >= 0 && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].querySelector('a')?.click();
    }
  }, { signal });

  signal.addEventListener('abort', () => {
    if (overlay.parentElement === document.body) overlay.remove();
  }, { once: true });
}
