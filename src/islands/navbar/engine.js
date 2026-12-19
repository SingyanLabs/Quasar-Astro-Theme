// 顶栏核心交互引擎（含按需子岛激活：搜索模态框 + 移动端抽屉）
import { loadGsap } from '../../core/island-scheduler.js';

if (typeof window !== 'undefined' && !window.__QUASAR_ROUTE_PROGRESS_BOUND__) {
  window.__QUASAR_ROUTE_PROGRESS_BOUND__ = true;

  document.addEventListener('astro:before-preparation', () => {
    window.__QUASAR_WAS_ROUTING__ = true;
    const navbar = document.getElementById('quasar-navbar-element');
    if (navbar) {
      navbar.classList.remove('is-route-done');
      navbar.classList.add('is-routing');
    }
  });

  document.addEventListener('astro:page-load', () => {
    const navbar = document.getElementById('quasar-navbar-element');
    const drawerClose = document.getElementById('mobile-drawer-close');
    if (drawerClose) drawerClose.classList.remove('is-loading');
    const savedPerf = localStorage.getItem('quasar-perf') || sessionStorage.getItem('quasar-perf');
    const isDegraded = savedPerf === 'degraded';
    document.documentElement.classList.toggle('perf-degraded', isDegraded);
    if (navbar) {
      navbar.classList.toggle('perf-degraded', isDegraded);
      navbar.classList.remove('is-routing');
      if (window.__QUASAR_WAS_ROUTING__ && !isDegraded) {
        window.__QUASAR_WAS_ROUTING__ = false;
        navbar.classList.remove('is-route-done');
        void navbar.offsetWidth;
        navbar.classList.add('is-route-done');
        if (window.__QUASAR_ROUTE_DONE_TIMER__) clearTimeout(window.__QUASAR_ROUTE_DONE_TIMER__);
        window.__QUASAR_ROUTE_DONE_TIMER__ = setTimeout(() => {
          document.getElementById('quasar-navbar-element')?.classList.remove('is-route-done');
        }, 760);
      } else {
        window.__QUASAR_WAS_ROUTING__ = false;
      }
    }
  });
}

export function initNavbarEngine(signal) {
  if (typeof document === 'undefined') return () => {};

  const navbarMain = document.getElementById('quasar-navbar-element');
  const savedPerf = localStorage.getItem('quasar-perf') || sessionStorage.getItem('quasar-perf');
  const isInitDegraded = savedPerf === 'degraded';
  if (document.documentElement.classList.contains('perf-degraded') !== isInitDegraded) {
    document.documentElement.classList.toggle('perf-degraded', isInitDegraded);
  }
  if (navbarMain && navbarMain.classList.contains('perf-degraded') !== isInitDegraded) {
    navbarMain.classList.toggle('perf-degraded', isInitDegraded);
  }

  if (!window.__QUASAR_AUDIO_PLAYER__) {
    const a = new Audio();
    a.crossOrigin = 'anonymous';
    window.__QUASAR_AUDIO_PLAYER__ = a;
  } else if (!window.__QUASAR_AUDIO_PLAYER__.crossOrigin) {
    window.__QUASAR_AUDIO_PLAYER__.crossOrigin = 'anonymous';
  }
  const audio = window.__QUASAR_AUDIO_PLAYER__;

  const startFallbackTicker = () => {
    if (audio._fallbackTickerId) return;
    audio._fallbackTickerId = setInterval(() => {
      if (audio && !audio.paused && (audio.src || audio.currentSong)) {
        window.dispatchEvent(new CustomEvent('nav-update-music-progress'));
      }
    }, 120);
  };
  const stopFallbackTicker = () => {
    if (!audio._fallbackTickerId) return;
    clearInterval(audio._fallbackTickerId);
    audio._fallbackTickerId = null;
  };

  if (!audio._persistentEventsBound) {
    audio._persistentEventsBound = true;
    audio.addEventListener('timeupdate', () => {
      window.dispatchEvent(new CustomEvent('nav-update-music-progress'));
    });
    audio.addEventListener('play', () => {
      audio._pausedAt = null;
      if (audio._hideTimer) {
        clearTimeout(audio._hideTimer);
        audio._hideTimer = null;
      }
      startFallbackTicker();
      window.dispatchEvent(new CustomEvent('nav-update-music-ui'));
    });
    audio.addEventListener('pause', () => {
      stopFallbackTicker();
      if (!audio.ended && !audio._pausedAt) audio._pausedAt = Date.now();
      window.dispatchEvent(new CustomEvent('nav-update-music-ui'));
    });
    audio.addEventListener('ended', () => {
      stopFallbackTicker();
      audio._pausedAt = null;
      if (audio._hideTimer) {
        clearTimeout(audio._hideTimer);
        audio._hideTimer = null;
      }
      window.dispatchEvent(new CustomEvent('nav-update-music-ui'));
    });
  }
  if (!audio.paused && (audio.src || audio.currentSong)) startFallbackTicker();

  const qId = (id) => document.getElementById(id);
  const qs = (sel) => document.querySelector(sel);

  const navLeftContainer = qId('nav-left-container');
  const navCenter = qId('nav-center');
  const themeBtn = qId('theme-toggle-btn');
  const mobileThemeBtn = qId('mobile-theme-btn');
  const perfBtn = qId('perf-toggle-btn');
  const mobilePerfBtn = qId('mobile-perf-btn');
  const perfAlert = qId('nav-perf-alert');
  const perfAlertText = qId('perf-alert-text');
  const countdownBar = qId('countdown-circle-bar');

  const backToTopBtn = qId('back-to-top-btn');
  const articleReadingInfo = qId('article-reading-info');
  const progressBar = qId('reading-progress-bar');
  const chapterText = qId('current-chapter-text');

  const navMusicInfo = qId('nav-music-info');
  const navMusicTitle = qId('nav-music-title');
  const navMusicProgressBar = qId('nav-music-progress-bar');
  const navPlayBtn = qId('nav-play-btn');
  const navLyricBtn = qId('nav-lyric-btn');
  const navVolumeWrapper = qId('nav-volume-wrapper');
  const navVolumeBtn = qId('nav-volume-btn');
  const navVolumeSlider = qId('nav-volume-slider');
  const pauseCountdownBar = qId('nav-pause-countdown-bar');
  const navLyricsDisplay = qId('nav-lyrics-display');

  const searchTriggerBtn = qId('search-trigger-btn');
  const mobileMenuToggle = qId('mobile-menu-toggle');
  const mobileDrawerClose = qId('mobile-drawer-close');
  const mobileDrawerOverlay = qId('mobile-drawer-overlay');

  const iconVolHigh = navVolumeWrapper?.querySelector('.icon-vol-high');
  const iconVolMute = navVolumeWrapper?.querySelector('.icon-vol-mute');

  const LYRIC_OFFSET = 0.05;
  let alertTimer = null;
  let lastActiveChapter = '';
  let isNavLyricsOpen = !!audio._isNavLyricsOpen;
  let currentNavLyricText = '';
  let lastLyricChangeTime = 0;

  // 按需激活搜索与移动端抽屉子岛
  let searchLoaded = false;
  let mobileMenuLoaded = false;

  const activateSearchSubIsland = async (openImmediately = false) => {
    if (!searchLoaded) {
      searchLoaded = true;
      const mod = await import('./search/engine.js');
      if (signal.aborted) return;
      mod.initSearchEngine(signal);
    }
    if (openImmediately) {
      window.dispatchEvent(new CustomEvent('quasar:toggle-search'));
    }
  };

  const activateMobileSubIsland = async () => {
    if (mobileMenuLoaded) return;
    mobileMenuLoaded = true;
    const mod = await import('./mobile/engine.js');
    if (!signal.aborted) mod.initMobileMenu(signal);
  };

  const checkDegraded = () => document.documentElement.classList.contains('perf-degraded');
  const isMobile = () => window.innerWidth <= 768;

  const syncNavLeftWidths = () => {
    if (!navLeftContainer) return;
    const hasArticle = articleReadingInfo?.classList.contains('active');
    const hasMusic = navMusicInfo?.classList.contains('active');
    const hasAlbum = qId('album-cache-status')?.classList.contains('active');
    navLeftContainer.classList.toggle('has-active-info', !!(hasArticle || hasMusic || hasAlbum));
    navLeftContainer.classList.toggle('has-both-info', !!(hasArticle && hasMusic));
  };

  const syncNavCenterVisibility = (immediate = false) => {
    if (isMobile() || navbarMain?.classList.contains('search-active') || !navCenter || !navLyricsDisplay) return;
    const degraded = checkDegraded();
    const gsap = window.gsap;

    if (!gsap || immediate || degraded) {
      const showLyrics = !alertTimer && isNavLyricsOpen && audio._controlsVisible;
      const showCenter = !alertTimer && !showLyrics;
      navCenter.style.visibility = showCenter ? 'visible' : 'hidden';
      navCenter.style.opacity = showCenter ? '1' : '0';
      navCenter.style.pointerEvents = showCenter ? 'auto' : 'none';
      navLyricsDisplay.style.visibility = showLyrics ? 'visible' : 'hidden';
      navLyricsDisplay.style.opacity = showLyrics ? '1' : '0';
      navLyricsDisplay.style.pointerEvents = showLyrics ? 'auto' : 'none';
      if (showLyrics) updateNavLyricLine();
      return;
    }

    gsap.killTweensOf([navCenter, navLyricsDisplay]);
    if (alertTimer) {
      gsap.to(navCenter, { opacity: 0, scale: 0.98, pointerEvents: 'none', duration: 0.25, ease: 'power2.out', onComplete: () => { navCenter.style.visibility = 'hidden'; } });
      gsap.to(navLyricsDisplay, { opacity: 0, scale: 0.98, pointerEvents: 'none', duration: 0.25, ease: 'power2.out', onComplete: () => { navLyricsDisplay.style.visibility = 'hidden'; } });
      return;
    }

    if (isNavLyricsOpen && audio._controlsVisible) {
      navCenter.style.visibility = 'hidden';
      gsap.to(navCenter, { opacity: 0, scale: 0.95, pointerEvents: 'none', duration: 0.25, ease: 'power2.out' });
      navLyricsDisplay.style.visibility = 'visible';
      gsap.to(navLyricsDisplay, { opacity: 1, scale: 1, pointerEvents: 'auto', duration: 0.25, ease: 'power2.out', force3D: true });
      updateNavLyricLine();
      return;
    }

    navLyricsDisplay.style.visibility = 'hidden';
    gsap.to(navLyricsDisplay, { opacity: 0, scale: 0.95, pointerEvents: 'none', duration: 0.25, ease: 'power2.in' });
    navCenter.style.visibility = 'visible';
    gsap.to(navCenter, { opacity: 1, scale: 1, pointerEvents: 'auto', duration: 0.25, ease: 'power2.out', force3D: true });
  };

  const showNavbarMusicControls = (immediate = false) => {
    audio._controlsVisible = true;
    navMusicInfo?.classList.add('active');
    syncNavLeftWidths();

    const els = [navMusicInfo, navPlayBtn, navLyricBtn, navVolumeWrapper].filter(Boolean);
    const degraded = checkDegraded();
    const gsap = window.gsap;

    els.forEach((el) => {
      el.style.display = 'flex';
      el.style.pointerEvents = 'auto';
      if (!gsap || immediate || degraded) {
        el.style.opacity = '1';
        el.style.transform = 'scale(1) translateY(0)';
      } else {
        gsap.killTweensOf(el);
        gsap.fromTo(
          el,
          { opacity: 0, scale: 0.88, y: -2 },
          { opacity: 1, scale: 1, y: 0, duration: 0.28, ease: 'power2.out', pointerEvents: 'auto', force3D: true }
        );
      }
    });
    syncNavCenterVisibility(immediate);
  };

  const hideNavbarMusicControls = () => {
    audio._controlsVisible = false;
    navMusicInfo?.classList.remove('active');
    syncNavLeftWidths();

    if (audio._hideTimer) {
      clearTimeout(audio._hideTimer);
      audio._hideTimer = null;
    }

    const pauseCountdownSvg = navPlayBtn?.querySelector('.pause-countdown-svg');
    const gsap = window.gsap;
    if (pauseCountdownSvg) {
      if (gsap) gsap.killTweensOf(pauseCountdownSvg);
      pauseCountdownSvg.style.opacity = '0';
    }
    if (pauseCountdownBar) {
      if (gsap) gsap.killTweensOf(pauseCountdownBar);
      pauseCountdownBar.style.opacity = '0';
      pauseCountdownBar.style.strokeDashoffset = '0';
    }

    const els = [navMusicInfo, navPlayBtn, navLyricBtn, navVolumeWrapper].filter(Boolean);
    const degraded = checkDegraded();

    els.forEach((el) => {
      if (gsap) gsap.killTweensOf(el);
      if (!gsap || degraded) {
        el.style.display = 'none';
        el.style.opacity = '0';
        el.style.transform = 'scale(0.88)';
      } else {
        gsap.to(el, {
          opacity: 0,
          scale: 0.88,
          y: -2,
          duration: 0.2,
          ease: 'power2.inOut',
          pointerEvents: 'none',
          force3D: true,
          onComplete: () => { el.style.display = 'none'; },
        });
      }
    });

    if (isNavLyricsOpen) toggleNavLyrics(false);
    else syncNavCenterVisibility();
  };

  const toggleNavLyrics = (forceState, immediate = false) => {
    isNavLyricsOpen = forceState !== undefined ? forceState : !isNavLyricsOpen;
    audio._isNavLyricsOpen = isNavLyricsOpen;
    if (navLyricBtn) {
      navLyricBtn.classList.toggle('active', isNavLyricsOpen);
      navLyricBtn.setAttribute('aria-pressed', String(isNavLyricsOpen));
    }
    syncNavCenterVisibility(immediate);
  };

  const setNavLyricText = (text) => {
    const matchText = text || '';
    if (matchText === currentNavLyricText) return;
    const now = Date.now();
    if (now - lastLyricChangeTime < 300 && matchText !== '') return;
    lastLyricChangeTime = now;
    currentNavLyricText = matchText;

    const lyricTextEl = qId('nav-lyric-text');
    if (lyricTextEl && !isMobile()) {
      const gsap = window.gsap;
      if (!gsap || checkDegraded()) {
        lyricTextEl.innerText = currentNavLyricText;
      } else {
        gsap.killTweensOf(lyricTextEl);
        gsap.to(lyricTextEl, {
          opacity: 0,
          duration: 0.12,
          ease: 'power1.in',
          onComplete: () => {
            if (currentNavLyricText === matchText) {
              lyricTextEl.innerText = currentNavLyricText;
              gsap.fromTo(lyricTextEl, { opacity: 0 }, { opacity: 1, duration: 0.18, ease: 'power1.out', force3D: true });
            }
          },
        });
      }
    }
    window.dispatchEvent(new CustomEvent('quasar:lyric-change', { detail: { lyric: currentNavLyricText } }));
  };

  const updateNavLyricLine = () => {
    if ((!audio.lyricsData || !audio.lyricsData.length) && audio.currentSong?.lyrics) {
      audio.lyricsData = audio.currentSong.lyrics;
    }
    if (!audio.lyricsData || !audio.lyricsData.length) {
      if (audio.currentLyric) setNavLyricText(audio.currentLyric);
      return;
    }
    const ct = audio.currentTime + LYRIC_OFFSET;
    let matchText = '';
    for (let i = 0; i < audio.lyricsData.length; i++) {
      if (ct >= audio.lyricsData[i].time) matchText = audio.lyricsData[i].text;
      else break;
    }
    setNavLyricText(matchText);
  };

  const updateNavbarMusicUI = () => {
    const currentSong = audio.currentSong;
    const hasSource = !!(audio.src || currentSong?.audioUrl);
    const pauseCountdownSvg = navPlayBtn?.querySelector('.pause-countdown-svg');

    if (navMusicTitle && currentSong) {
      navMusicTitle.innerText = currentSong.displayTitle || currentSong.title || '未知曲目';
    }
    if (navPlayBtn) {
      const isPlaying = !audio.paused;
      navPlayBtn.classList.toggle('is-playing', isPlaying);
      navPlayBtn.setAttribute('aria-pressed', String(isPlaying));
    }
    if (navVolumeSlider) navVolumeSlider.value = String(audio.volume);

    if (iconVolHigh && iconVolMute) {
      const isMuted = audio.volume === 0 || audio.muted;
      iconVolHigh.style.display = isMuted ? 'none' : 'block';
      iconVolMute.style.display = isMuted ? 'block' : 'none';
    }

    if (!hasSource || audio.ended) {
      if (!audio._controlsVisible) return;
      if (pauseCountdownSvg) pauseCountdownSvg.style.opacity = '0';
      hideNavbarMusicControls();
      return;
    }

    if (!audio.paused) {
      audio._pausedAt = null;
      if (audio._hideTimer) {
        clearTimeout(audio._hideTimer);
        audio._hideTimer = null;
      }
      if (pauseCountdownSvg) {
        if (window.gsap) window.gsap.killTweensOf(pauseCountdownSvg);
        pauseCountdownSvg.style.opacity = '0';
      }
      if (pauseCountdownBar) {
        if (window.gsap) window.gsap.killTweensOf(pauseCountdownBar);
        pauseCountdownBar.style.opacity = '0';
        pauseCountdownBar.style.strokeDashoffset = '0';
      }
      showNavbarMusicControls(true);
    } else {
      if (!audio._pausedAt) audio._pausedAt = Date.now();
      const pausedDuration = Date.now() - audio._pausedAt;
      if (pausedDuration < 10000) {
        showNavbarMusicControls(true);
        if (pauseCountdownSvg && pauseCountdownBar && window.gsap && !checkDegraded()) {
          window.gsap.killTweensOf([pauseCountdownSvg, pauseCountdownBar]);
          const initialOffset = Math.min(100.53, (pausedDuration / 10000) * 100.53);
          const remainingSecs = Math.max(0, (10000 - pausedDuration) / 1000);
          window.gsap.set(pauseCountdownSvg, { opacity: 1, force3D: true });
          window.gsap.set(pauseCountdownBar, { strokeDashoffset: initialOffset, opacity: 1, force3D: true });
          window.gsap.to(pauseCountdownBar, {
            strokeDashoffset: 100.53,
            duration: remainingSecs,
            ease: 'none',
            force3D: true,
            onComplete: () => { if (audio.paused) hideNavbarMusicControls(); },
          });
        } else if (pauseCountdownSvg) {
          pauseCountdownSvg.style.opacity = '0';
        }
        if (!audio._hideTimer) {
          audio._hideTimer = setTimeout(() => {
            audio._hideTimer = null;
            if (audio.paused) hideNavbarMusicControls();
          }, 10000 - pausedDuration);
        }
      } else {
        if (pauseCountdownSvg) pauseCountdownSvg.style.opacity = '0';
        hideNavbarMusicControls();
      }
    }
    if (isNavLyricsOpen) toggleNavLyrics(true, true);
  };

  const updateMusicProgress = () => {
    if (!audio.duration || isNaN(audio.duration)) return;
    const pct = (audio.currentTime / audio.duration) * 100;
    if (navMusicProgressBar) {
      navMusicProgressBar.style.strokeDashoffset = (100 - Math.min(100, Math.max(0, pct))).toString();
    }
    updateNavLyricLine();
  };

  async function triggerNavbarNotice(msg, duration = 4000, isRedAlert = false) {
    const { gsap } = await loadGsap(false);
    if (signal.aborted) return;

    if (alertTimer) {
      clearTimeout(alertTimer);
      alertTimer = null;
    }
    if (perfAlertText) perfAlertText.innerText = msg || (isRedAlert ? '性能模式已切换' : '模式已切换');
    perfAlert?.classList.toggle('is-red-warning', isRedAlert);

    if (countdownBar && gsap) {
      gsap.killTweensOf(countdownBar);
      gsap.set(countdownBar, { strokeDashoffset: 0, force3D: true });
      gsap.to(countdownBar, { strokeDashoffset: 50.26, duration: duration / 1000, ease: 'none', force3D: true });
    }

    if (perfAlert) {
      perfAlert.style.visibility = 'visible';
      if (gsap) {
        gsap.killTweensOf(perfAlert);
        if (isMobile()) {
          gsap.fromTo(perfAlert, { yPercent: -100, opacity: 1 }, { yPercent: 0, opacity: 1, duration: 0.35, ease: 'power3.out', force3D: true });
        } else {
          const dur = checkDegraded() ? 0.05 : 0.25;
          gsap.fromTo(perfAlert, { opacity: 0, scale: 0.98 }, { opacity: 1, scale: 1, pointerEvents: 'auto', duration: dur, ease: 'power2.out', force3D: true });
        }
      } else {
        perfAlert.style.opacity = '1';
      }
    }

    alertTimer = setTimeout(() => {
      alertTimer = null;
      if (!perfAlert) return;
      if (gsap) {
        if (isMobile()) {
          gsap.to(perfAlert, { yPercent: -100, duration: 0.3, ease: 'power2.in', force3D: true, onComplete: () => { perfAlert.style.visibility = 'hidden'; } });
        } else {
          const dur = checkDegraded() ? 0.05 : 0.25;
          gsap.to(perfAlert, { opacity: 0, scale: 0.98, pointerEvents: 'none', duration: dur, ease: 'power2.in', force3D: true, onComplete: () => { perfAlert.style.visibility = 'hidden'; syncNavCenterVisibility(); } });
        }
      } else {
        perfAlert.style.opacity = '0';
        perfAlert.style.visibility = 'hidden';
        syncNavCenterVisibility();
      }
    }, duration);

    if (!isMobile()) syncNavCenterVisibility();
  }

  const updateArticleScrollState = () => {
    const scrollY = window.scrollY;
    const shouldShowTop = scrollY > 120;
    if (backToTopBtn && backToTopBtn.classList.contains('visible') !== shouldShowTop) {
      backToTopBtn.classList.toggle('visible', shouldShowTop);
    }

    const markdownContainer = qs('.markdown-body') || qs('.main-article-content');
    if (!markdownContainer) {
      if (articleReadingInfo?.classList.contains('active')) {
        articleReadingInfo.classList.remove('active');
        syncNavLeftWidths();
      }
      return;
    }

    articleReadingInfo?.classList.add('active');
    syncNavLeftWidths();

    const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progressPercent = totalHeight > 0 ? Math.min(100, Math.max(0, (scrollY / totalHeight) * 100)) : 0;
    if (progressBar) progressBar.style.strokeDashoffset = (100 - progressPercent).toString();

    const headings = Array.from(markdownContainer.querySelectorAll('h1, h2, h3, h4'));
    if (headings.length > 0 && chapterText) {
      let currentSection = '';
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= 140) currentSection = heading.innerText || heading.textContent || '';
        else break;
      }
      if (!currentSection && headings[0]?.getBoundingClientRect().top > 140) currentSection = '正文概述';

      if (currentSection && currentSection !== lastActiveChapter) {
        lastActiveChapter = currentSection;
        if (window.gsap && !checkDegraded()) {
          window.gsap.killTweensOf(chapterText);
          if (!chapterText.innerText.trim()) {
            chapterText.innerText = currentSection;
            window.gsap.fromTo(chapterText, { opacity: 0, y: 8, filter: 'blur(3px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.35, ease: 'power2.out', force3D: true });
          } else {
            window.gsap.to(chapterText, {
              opacity: 0,
              y: -6,
              filter: 'blur(3px)',
              duration: 0.18,
              ease: 'power2.in',
              force3D: true,
              onComplete: () => {
                chapterText.innerText = currentSection;
                window.gsap.fromTo(chapterText, { opacity: 0, y: 6, filter: 'blur(3px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.28, ease: 'power2.out', force3D: true });
              },
            });
          }
        } else {
          chapterText.innerText = currentSection;
        }
      }
    }
  };

  const handleThemeToggle = () => {
    const isLight = document.documentElement.classList.toggle('light-mode');
    try { localStorage.setItem('theme', isLight ? 'light' : 'dark'); } catch {}
    document.dispatchEvent(new CustomEvent('theme-change'));
    triggerNavbarNotice(isLight ? navbarMain?.dataset.light : navbarMain?.dataset.dark, 3500, false);
  };

  const handlePerfToggle = () => {
    if (document.documentElement.classList.contains('perf-degraded')) {
      window.dispatchEvent(new CustomEvent('quasar-perf-force'));
    } else {
      window.dispatchEvent(
        new CustomEvent('quasar-perf-status', {
          detail: { status: 'degraded', text: navbarMain?.dataset.manualDegraded },
        })
      );
    }
  };

  const toggleMobileDrawer = (open) => {
    const shouldOpen = open !== undefined ? open : !document.documentElement.classList.contains('mobile-drawer-open');
    document.documentElement.classList.toggle('mobile-drawer-open', shouldOpen);
    mobileMenuToggle?.setAttribute('aria-expanded', String(shouldOpen));
    const drawer = qId('mobile-drawer');
    if (drawer) {
      drawer.setAttribute('aria-hidden', String(!shouldOpen));
      if (shouldOpen) drawer.removeAttribute('inert');
      else drawer.setAttribute('inert', '');
    }
    if (shouldOpen) {
      activateMobileSubIsland();
      mobileDrawerClose?.focus();
    } else if (open === false) {
      mobileMenuToggle?.focus();
    }
  };

  window.addEventListener('scroll', updateArticleScrollState, { passive: true, signal });
  window.addEventListener('nav-update-music-ui', updateNavbarMusicUI, { signal });
  window.addEventListener('nav-update-music-progress', updateMusicProgress, { signal });

  window.addEventListener('quasar:lyric-change', (e) => {
    if (e.detail && e.detail.lyric !== undefined) setNavLyricText(e.detail.lyric);
    else updateNavLyricLine();
  }, { signal });

  window.addEventListener('quasar-perf-status', (e) => {
    const { status, text } = e.detail || {};
    try {
      localStorage.setItem('quasar-perf', status);
      sessionStorage.setItem('quasar-perf', status);
    } catch {}
    const isDegraded = status === 'degraded';
    document.documentElement.classList.toggle('perf-degraded', isDegraded);
    navbarMain?.classList.toggle('perf-degraded', isDegraded);
    window.dispatchEvent(new CustomEvent('earth-quality-engine', { detail: { mode: isDegraded ? 'low' : 'high' } }));
    triggerNavbarNotice(
      text || (isDegraded ? navbarMain?.dataset.manualDegraded : navbarMain?.dataset.restored),
      isDegraded ? 7000 : 4000,
      isDegraded
    );
  }, { signal });

  // 按需唤醒搜索子岛（首次点击或 Cmd/Ctrl+K）
  searchTriggerBtn?.addEventListener('click', (e) => {
    if (!searchLoaded) {
      e.stopPropagation();
      activateSearchSubIsland(true);
    }
  }, { signal });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !searchLoaded) {
      e.preventDefault();
      activateSearchSubIsland(true);
    } else if (e.key === 'Escape' && document.documentElement.classList.contains('mobile-drawer-open')) {
      toggleMobileDrawer(false);
    }
  }, { signal });

  navLyricBtn?.addEventListener('click', () => toggleNavLyrics(), { signal });
  backToTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }), { signal });

  navPlayBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!audio.src && audio.currentSong?.audioUrl) audio.src = audio.currentSong.audioUrl;
    if (!audio.src) return;
    if (audio.paused) {
      navPlayBtn.classList.add('is-playing');
      audio.play().catch(() => navPlayBtn.classList.remove('is-playing'));
    } else {
      navPlayBtn.classList.remove('is-playing');
      audio.pause();
    }
  }, { signal });

  navVolumeSlider?.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    audio.volume = val;
    audio.muted = val === 0;
  }, { signal });

  navVolumeBtn?.addEventListener('click', (e) => {
    if (e.target.classList.contains('volume-slider')) return;
    if (audio.volume > 0) {
      audio._lastVolume = audio.volume;
      audio.volume = 0;
    } else {
      audio.volume = audio._lastVolume || 0.8;
    }
  }, { signal });

  themeBtn?.addEventListener('click', handleThemeToggle, { signal });
  mobileThemeBtn?.addEventListener('click', handleThemeToggle, { signal });
  perfBtn?.addEventListener('click', handlePerfToggle, { signal });
  mobilePerfBtn?.addEventListener('click', handlePerfToggle, { signal });

  mobileMenuToggle?.addEventListener('click', () => toggleMobileDrawer(true), { signal });
  mobileDrawerClose?.addEventListener('click', () => toggleMobileDrawer(false), { signal });
  mobileDrawerOverlay?.addEventListener('click', () => toggleMobileDrawer(false), { signal });

  const mobileDrawerNav = qId('mobile-drawer');
  mobileDrawerNav?.addEventListener('click', (e) => {
    const link = e.target?.closest?.('a.drawer-nav-item');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    if (!href || href.startsWith('#')) return;
    const curPath = window.location.pathname.replace(/\/$/, '') || '/';
    const targetPath = href.replace(/\/$/, '') || '/';
    if (curPath === targetPath) {
      toggleMobileDrawer(false);
      return;
    }
    mobileDrawerClose?.classList.add('is-loading');
    navbarMain?.classList.add('is-routing');
    window.__QUASAR_WAS_ROUTING__ = true;
  }, { signal });

  const initRafId = requestAnimationFrame(() => {
    if (signal.aborted) return;
    updateArticleScrollState();
    updateNavbarMusicUI();
    updateMusicProgress();
    updateNavLyricLine();
  });
  signal.addEventListener('abort', () => cancelAnimationFrame(initRafId), { once: true });

  return () => {
    if (alertTimer) clearTimeout(alertTimer);
    document.documentElement.classList.remove('mobile-drawer-open');
  };
}
