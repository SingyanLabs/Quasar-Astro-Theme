// 站点专属毛玻璃右键菜单引擎（首次右键按需加载，集成快捷直达、跨页音乐控制、随机漫游、选词搜索与全屏导出）
import { navigate } from 'astro:transitions/client';

let globalBound = false;
let toastTimer = null;
let cachedIndex = null;

function showToast(text) {
  const el = document.getElementById('quasar-ctx-toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

async function copyText(str, okMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(str);
    showToast(okMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(okMsg);
  }
}

async function jumpRandomPage() {
  try {
    if (!cachedIndex) {
      const res = await fetch('/search-index.json');
      if (res.ok) cachedIndex = await res.json();
    }
    const pool = (Array.isArray(cachedIndex) ? cachedIndex : []).filter(
      (item) => item?.url && item.url !== window.location.pathname
    );
    if (!pool.length) {
      showToast('暂无可漫游的内容');
      return;
    }
    const picked = pool[Math.floor(Math.random() * pool.length)];
    showToast(`正在前往：${picked.title}`);
    navigate(picked.url);
  } catch {
    showToast('漫游加载失败，请稍后重试');
  }
}

export function closeContextMenu() {
  const menu = document.getElementById('quasar-context-menu');
  if (!menu) return;
  menu.classList.remove('active');
  menu.setAttribute('aria-hidden', 'true');
  menu.setAttribute('inert', '');
}

function bindGlobalDismiss() {
  if (globalBound) return;
  globalBound = true;
  document.addEventListener('click', (e) => {
    if (!e.target?.closest?.('#quasar-context-menu')) closeContextMenu();
  });
  window.addEventListener('scroll', closeContextMenu, { passive: true });
  window.addEventListener('resize', closeContextMenu, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu();
  });
  document.addEventListener('astro:before-swap', closeContextMenu);
}

const ICONS = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>',
  forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>',
  reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>',
  top: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>',
  compass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  theme: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
  perf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
  markdown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  rss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>',
};

const QUICK_ROUTES = [
  { label: '首页', path: '/' },
  { label: '文章', path: '/posts' },
  { label: '语阁', path: '/notes' },
  { label: '时刻', path: '/moments' },
  { label: '音乐', path: '/music' },
  { label: '相册', path: '/albums' },
];

function ensureMenuNodes() {
  let menu = document.getElementById('quasar-context-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'quasar-context-menu';
    menu.className = 'quasar-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '站点快捷菜单');
    document.body.appendChild(menu);
  } else if (menu.parentElement !== document.body) {
    document.body.appendChild(menu);
  }
  let toast = document.getElementById('quasar-ctx-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'quasar-ctx-toast';
    toast.className = 'quasar-ctx-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  return menu;
}

export function openContextMenu(clientX, clientY, target) {
  bindGlobalDismiss();
  const menu = ensureMenuNodes();
  if (!menu) return;

  const selectedText = window.getSelection?.()?.toString().trim() || '';
  const anchorEl = target?.closest?.('a[href]');
  const imgEl = target?.closest?.('img');
  const isLight = document.documentElement.classList.contains('light-mode');
  const isDegraded = document.documentElement.classList.contains('perf-degraded');
  const isFullscreen = Boolean(document.fullscreenElement);
  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';

  const contextActions = [];

  if (selectedText) {
    const shortSel = selectedText.length > 10 ? `${selectedText.slice(0, 10)}…` : selectedText;
    contextActions.push({
      icon: ICONS.copy,
      label: '复制选中文字',
      kbd: '⌘C',
      run: () => copyText(selectedText, '已复制选中文字'),
    });
    contextActions.push({
      icon: ICONS.search,
      label: `站内搜索「${shortSel}」`,
      run: () => {
        const searchBtn = document.getElementById('search-trigger-btn');
        if (searchBtn) searchBtn.click();
        else window.dispatchEvent(new CustomEvent('quasar:toggle-search'));
        setTimeout(() => {
          const input = document.getElementById('center-search-input');
          if (input) {
            input.value = selectedText;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
          }
        }, 120);
      },
    });
    contextActions.push({
      icon: ICONS.ext,
      label: '用 Google 搜索',
      run: () => window.open(`https://www.google.com/search?q=${encodeURIComponent(selectedText)}`, '_blank', 'noopener,noreferrer'),
    });
  }

  if (anchorEl?.href) {
    contextActions.push({
      icon: ICONS.ext,
      label: '新标签页打开链接',
      run: () => window.open(anchorEl.href, '_blank', 'noopener,noreferrer'),
    });
    contextActions.push({
      icon: ICONS.link,
      label: '复制链接地址',
      run: () => copyText(anchorEl.href, '已复制链接地址'),
    });
  }

  if (imgEl?.src) {
    contextActions.push({
      icon: ICONS.image,
      label: '灯箱查看大图',
      run: () => {
        window.dispatchEvent(
          new CustomEvent('quasar:open-lightbox', {
            detail: {
              images: [{ src: imgEl.currentSrc || imgEl.src, previewSrc: imgEl.currentSrc || imgEl.src, title: imgEl.alt || '图片' }],
              index: 0,
              originEl: imgEl,
            },
          })
        );
      },
    });
    contextActions.push({
      icon: ICONS.copy,
      label: '复制图片地址',
      run: () => copyText(imgEl.currentSrc || imgEl.src, '已复制图片地址'),
    });
  }

  const exploreActions = [
    {
      icon: ICONS.search,
      label: '全局搜索',
      kbd: '⌘K',
      run: () => {
        const searchBtn = document.getElementById('search-trigger-btn');
        if (searchBtn) searchBtn.click();
        else window.dispatchEvent(new CustomEvent('quasar:toggle-search'));
      },
    },
    {
      icon: ICONS.compass,
      label: '随机漫游本站',
      run: () => jumpRandomPage(),
    },
    {
      icon: ICONS.theme,
      label: isLight ? '切换深色模式' : '切换浅色模式',
      run: () => {
        const btn = document.getElementById('theme-toggle-btn') || document.getElementById('mobile-theme-btn');
        if (btn) btn.click();
        else {
          const nextLight = !document.documentElement.classList.contains('light-mode');
          document.documentElement.classList.toggle('light-mode', nextLight);
          localStorage.setItem('theme', nextLight ? 'light' : 'dark');
        }
      },
    },
    {
      icon: ICONS.perf,
      label: isDegraded ? '恢复性能模式' : '切换效能模式',
      run: () => {
        const btn = document.getElementById('perf-toggle-btn') || document.getElementById('mobile-perf-btn');
        if (btn) btn.click();
      },
    },
    {
      icon: ICONS.fullscreen,
      label: isFullscreen ? '退出全屏浏览' : '沉浸全屏浏览',
      run: () => {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        else document.documentElement.requestFullscreen?.().catch(() => {});
      },
    },
  ];

  const shareActions = [
    {
      icon: ICONS.link,
      label: '复制当前页链接',
      run: () => copyText(window.location.href, '已复制当前页面链接'),
    },
    {
      icon: ICONS.markdown,
      label: '复制 Markdown 引用',
      run: () => copyText(`[${document.title}](${window.location.href})`, '已复制 Markdown 引用'),
    },
    {
      icon: ICONS.print,
      label: '打印 / 导出 PDF',
      run: () => setTimeout(() => window.print(), 120),
    },
    {
      icon: ICONS.rss,
      label: '订阅 RSS 源',
      run: () => window.open('/rss.xml', '_blank', 'noopener,noreferrer'),
    },
  ];

  menu.innerHTML = '';

  // 1. 顶部四格快捷导航栏
  const quickRow = document.createElement('div');
  quickRow.className = 'qcm-quick-row';
  [
    { title: '返回上一页', icon: ICONS.back, run: () => history.back() },
    { title: '前进下一页', icon: ICONS.forward, run: () => history.forward() },
    { title: '刷新页面', icon: ICONS.reload, run: () => window.location.reload() },
    { title: '回到顶部', icon: ICONS.top, run: () => window.scrollTo({ top: 0, behavior: 'smooth' }) },
  ].forEach((q) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qcm-quick-btn';
    btn.title = q.title;
    btn.setAttribute('aria-label', q.title);
    btn.innerHTML = q.icon;
    btn.onclick = () => {
      closeContextMenu();
      q.run();
    };
    quickRow.appendChild(btn);
  });
  menu.appendChild(quickRow);

  // 2. 跨页迷你音乐控制条（有曲目加载时自动浮现）
  const audio = window.__QUASAR_AUDIO_PLAYER__;
  if (audio?.src) {
    const song = audio.currentSong || {};
    const bar = document.createElement('div');
    bar.className = 'qcm-music-bar';
    bar.innerHTML = `
      <div class="qcm-music-info" title="前往音乐页">
        <span class="qcm-music-title">${song.title || '正在播放音乐'}</span>
        <span class="qcm-music-sub">${song.artist || (audio.paused ? '已暂停' : '正在播放')}</span>
      </div>
      <button type="button" class="qcm-music-play-btn" aria-label="${audio.paused ? '继续播放' : '暂停播放'}">
        ${audio.paused ? ICONS.play : ICONS.pause}
      </button>
    `;
    bar.querySelector('.qcm-music-info')?.addEventListener('click', () => {
      closeContextMenu();
      if (currentPath !== '/music') navigate('/music');
    });
    bar.querySelector('.qcm-music-play-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
      closeContextMenu();
    });
    menu.appendChild(bar);
  }

  // 3. 站点快捷直达胶囊（6 宫格）
  const navGrid = document.createElement('div');
  navGrid.className = 'qcm-nav-grid';
  QUICK_ROUTES.forEach((r) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    const active = r.path === '/' ? currentPath === '/' : currentPath === r.path || currentPath.startsWith(`${r.path}/`);
    pill.className = `qcm-nav-pill${active ? ' is-current' : ''}`;
    pill.textContent = r.label;
    pill.onclick = () => {
      closeContextMenu();
      if (currentPath !== r.path) navigate(r.path);
    };
    navGrid.appendChild(pill);
  });
  menu.appendChild(navGrid);

  const appendDivider = () => {
    const d = document.createElement('div');
    d.className = 'qcm-divider';
    menu.appendChild(d);
  };

  const appendItems = (list) => {
    list.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qcm-item';
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `
        <span class="qcm-item-left">${item.icon}<span>${item.label}</span></span>
        ${item.kbd ? `<span class="qcm-kbd">${item.kbd}</span>` : ''}
      `;
      btn.onclick = () => {
        closeContextMenu();
        item.run();
      };
      menu.appendChild(btn);
    });
  };

  if (contextActions.length > 0) {
    appendDivider();
    appendItems(contextActions);
  }
  appendDivider();
  appendItems(exploreActions);
  appendDivider();
  appendItems(shareActions);

  const hint = document.createElement('div');
  hint.className = 'qcm-hint';
  hint.textContent = 'Shift + 右键 可呼出系统菜单';
  menu.appendChild(hint);

  // 智能防溢出定位
  menu.style.left = '0px';
  menu.style.top = '0px';
  menu.classList.add('active');
  menu.setAttribute('aria-hidden', 'false');
  menu.removeAttribute('inert');

  const rect = menu.getBoundingClientRect();
  const pad = 10;
  let x = clientX;
  let y = clientY;
  let originX = 'left';
  let originY = 'top';

  if (x + rect.width + pad > window.innerWidth) {
    x = Math.max(pad, clientX - rect.width);
    originX = 'right';
  }
  if (y + rect.height + pad > window.innerHeight) {
    y = Math.max(pad, clientY - rect.height);
    originY = 'bottom';
  }

  menu.style.transformOrigin = `${originY} ${originX}`;
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
}
