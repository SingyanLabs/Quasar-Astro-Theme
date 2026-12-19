// 统一群岛生命周期调度器（防重复挂载、路由 FOUC 防护、离屏暂停、GSAP 按需加载）

const GLOBAL_KEY = '__QUASAR_ISLAND_SCHEDULER__';

export function scheduleIdle(fn, timeout = 1500) {
  if (typeof window === 'undefined') return () => {};
  if ('requestIdleCallback' in window) {
    const id = window.requestIdleCallback(() => {
      try {
        fn();
      } catch (err) {
        console.error('[IslandScheduler] Idle error:', err);
      }
    }, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const timer = window.setTimeout(() => {
    try {
      fn();
    } catch (err) {
      console.error('[IslandScheduler] Fallback idle error:', err);
    }
  }, Math.min(timeout, 200));
  return () => window.clearTimeout(timer);
}

export function observeOnce(el, onVisible, options = { rootMargin: '200px 0px', threshold: 0.01 }) {
  if (typeof window === 'undefined' || !el) return () => {};
  if (!('IntersectionObserver' in window)) {
    onVisible();
    return () => {};
  }

  let triggered = false;
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting && !triggered) {
        triggered = true;
        io.disconnect();
        try {
          onVisible();
        } catch (err) {
          console.error('[IslandScheduler] observeOnce error:', err);
        }
        break;
      }
    }
  }, options);

  io.observe(el);
  return () => io.disconnect();
}

let gsapPromise = null;
let draggablePromise = null;

export async function loadGsap(withDraggable = false) {
  if (typeof window === 'undefined') return { gsap: null, Draggable: null };

  if (!gsapPromise) {
    gsapPromise = import('gsap')
      .then((mod) => {
        const gsapInstance = mod.gsap || mod.default;
        if (gsapInstance) {
          gsapInstance.config({ force3D: 'auto' });
          if (gsapInstance.ticker) gsapInstance.ticker.lagSmoothing(1000, 16);
          window.gsap = gsapInstance;
        }
        return gsapInstance;
      })
      .catch((err) => {
        gsapPromise = null;
        console.error('[IslandScheduler] GSAP load failed:', err);
        return null;
      });
  }

  const gsapInstance = await gsapPromise;
  let draggableInstance = window.Draggable || null;

  if (withDraggable && gsapInstance) {
    if (!draggablePromise) {
      draggablePromise = import('gsap/Draggable')
        .then((mod) => {
          const DraggablePlugin = mod.Draggable || mod.default;
          if (DraggablePlugin) {
            gsapInstance.registerPlugin(DraggablePlugin);
            window.Draggable = DraggablePlugin;
          }
          return DraggablePlugin;
        })
        .catch((err) => {
          draggablePromise = null;
          console.error('[IslandScheduler] Draggable load failed:', err);
          return null;
        });
    }
    draggableInstance = await draggablePromise;
  }

  return { gsap: gsapInstance, Draggable: draggableInstance };
}

function ensureScheduler() {
  if (typeof window === 'undefined') return null;
  if (window[GLOBAL_KEY]) return window[GLOBAL_KEY];

  const registry = new Map();
  let pageLoadActive = false;

  // 路由切换 CSS 预加载，消除 View Transitions FOUC
  document.addEventListener('astro:before-preparation', (ev) => {
    const originalLoader = ev.loader;
    if (typeof originalLoader !== 'function') return;

    ev.loader = async function () {
      await originalLoader();
      if (!ev.newDocument) return;

      const existingStyles = new Set(
        Array.from(document.head.querySelectorAll('style')).map((s) => s.textContent)
      );
      ev.newDocument.querySelectorAll('style').forEach((style) => {
        if (!existingStyles.has(style.textContent)) {
          document.head.appendChild(style.cloneNode(true));
          existingStyles.add(style.textContent);
        }
      });

      const linkPromises = Array.from(
        ev.newDocument.querySelectorAll('link[rel="stylesheet"]')
      ).map((link) => {
        const href = link.getAttribute('href');
        if (!href || document.head.querySelector(`link[href="${href}"]`)) {
          return Promise.resolve();
        }
        return new Promise((resolve) => {
          const preloader = document.createElement('link');
          preloader.rel = 'preload';
          preloader.as = 'style';
          preloader.href = href;
          preloader.onload = () => resolve();
          preloader.onerror = () => resolve();
          document.head.appendChild(preloader);
        });
      });

      await Promise.all(linkPromises);
      if (document.body) void window.getComputedStyle(document.body).color;
    };
  });

  // 离屏动画暂停与浏览器特征标记
  const isFirefox =
    typeof window.InstallTrigger !== 'undefined' ||
    /firefox/i.test(navigator.userAgent);
  if (isFirefox) document.documentElement.classList.add('is-firefox');

  if (!document.getElementById('quasar-visibility-guard-style')) {
    const style = document.createElement('style');
    style.id = 'quasar-visibility-guard-style';
    style.textContent = '.is-offscreen{animation-play-state:paused!important;}';
    document.head.appendChild(style);
  }

  let offscreenObserver = null;
  if ('IntersectionObserver' in window) {
    offscreenObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const el = entry.target;
          if (entry.isIntersecting) {
            el.classList.remove('is-offscreen');
            el.dispatchEvent(new CustomEvent('quasar:resume', { bubbles: true }));
          } else {
            el.classList.add('is-offscreen');
            el.dispatchEvent(new CustomEvent('quasar:pause', { bubbles: true }));
          }
        });
      },
      { rootMargin: '180px 0px 180px 0px', threshold: 0 }
    );
  }

  const scanAndObserveOffscreen = () => {
    if (!offscreenObserver) return;
    document
      .querySelectorAll('canvas,video,.animate-entrance,[data-pause-offscreen]')
      .forEach((el) => offscreenObserver.observe(el));
  };

  let scanRaf = null;
  const debouncedScan = () => {
    if (scanRaf !== null) return;
    scanRaf = window.requestAnimationFrame(() => {
      scanAndObserveOffscreen();
      scanRaf = null;
    });
  };

  let domObserver = null;
  const attachDomObserver = () => {
    if (domObserver) domObserver.disconnect();
    if (!document.body || !('MutationObserver' in window)) return;
    domObserver = new MutationObserver(debouncedScan);
    domObserver.observe(document.body, { childList: true, subtree: true });
  };

  // 后台仅标记状态，不休眠 GSAP Ticker
  document.addEventListener('visibilitychange', () => {
    document.documentElement.classList.toggle('is-tab-hidden', document.hidden);
  });

  // 群岛挂载与卸载调度（保证每个页面生命周期仅挂载一次，避免首屏竞态打断动画）
  const unmountIsland = (id) => {
    const entry = registry.get(id);
    if (!entry) return;
    entry.mounted = false;
    if (entry.controller) {
      entry.controller.abort();
      entry.controller = null;
    }
    while (entry.cleanups.length > 0) {
      const cleanup = entry.cleanups.pop();
      try {
        if (typeof cleanup === 'function') cleanup();
      } catch (err) {
        console.error(`[IslandScheduler] Cleanup "${id}" error:`, err);
      }
    }
    if (typeof entry.config.unmount === 'function') {
      try {
        entry.config.unmount();
      } catch (err) {
        console.error(`[IslandScheduler] Unmount "${id}" error:`, err);
      }
    }
  };

  const mountIsland = (id) => {
    const entry = registry.get(id);
    if (!entry || entry.mounted) return;

    const {
      selector,
      strategy = 'immediate',
      idleTimeout = 1200,
      rootMargin = '200px 0px',
      mediaQuery = '',
      events = ['pointerdown', 'keydown', 'focusin'],
      mount,
    } = entry.config;
    const root = selector ? document.querySelector(selector) : document;
    if (selector && !root) return;

    entry.mounted = true;
    const controller = new AbortController();
    entry.controller = controller;
    const { signal } = controller;

    const executeMount = () => {
      if (signal.aborted) return;
      try {
        const res = mount({ root, signal, loadGsap, scheduleIdle, observeOnce });
        if (typeof res === 'function') {
          entry.cleanups.push(res);
        } else if (res && typeof res.then === 'function') {
          res
            .then((cleanup) => {
              if (signal.aborted) {
                if (typeof cleanup === 'function') cleanup();
              } else if (typeof cleanup === 'function') {
                entry.cleanups.push(cleanup);
              }
            })
            .catch((err) => {
              console.error(`[IslandScheduler] Async mount "${id}" error:`, err);
            });
        }
      } catch (err) {
        console.error(`[IslandScheduler] Mount "${id}" error:`, err);
      }
    };

    if (strategy === 'idle') {
      entry.cleanups.push(scheduleIdle(executeMount, idleTimeout));
    } else if (strategy === 'visible' && root instanceof Element) {
      const stop = observeOnce(
        root,
        () => entry.cleanups.push(scheduleIdle(executeMount, idleTimeout)),
        { rootMargin, threshold: 0.01 }
      );
      entry.cleanups.push(stop);
    } else if (strategy === 'media' && mediaQuery && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(mediaQuery);
      if (mql.matches) {
        entry.cleanups.push(scheduleIdle(executeMount, idleTimeout));
      } else {
        const onChange = (ev) => {
          if (ev.matches) {
            mql.removeEventListener?.('change', onChange);
            executeMount();
          }
        };
        mql.addEventListener?.('change', onChange);
        entry.cleanups.push(() => mql.removeEventListener?.('change', onChange));
      }
    } else if (strategy === 'interaction') {
      const target = root instanceof Element ? root : document;
      let fired = false;
      const trigger = () => {
        if (fired) return;
        fired = true;
        events.forEach((evName) => target.removeEventListener(evName, trigger, { capture: true }));
        executeMount();
      };
      events.forEach((evName) => target.addEventListener(evName, trigger, { capture: true, passive: true }));
      entry.cleanups.push(() => {
        events.forEach((evName) => target.removeEventListener(evName, trigger, { capture: true }));
      });
    } else {
      executeMount();
    }
  };

  const mountAll = () => {
    pageLoadActive = true;
    if (offscreenObserver) offscreenObserver.disconnect();
    scanAndObserveOffscreen();
    attachDomObserver();
    registry.forEach((_, id) => mountIsland(id));
  };

  const unmountAll = () => {
    pageLoadActive = false;
    if (domObserver) domObserver.disconnect();
    if (offscreenObserver) offscreenObserver.disconnect();
    registry.forEach((entry, id) => {
      if (!entry.config.persist) unmountIsland(id);
    });
  };

  document.addEventListener('astro:before-swap', unmountAll);
  document.addEventListener('astro:page-load', mountAll);

  // 兜底：若页面未启用 ClientRouter，在 DOMContentLoaded 后触发挂载
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scanAndObserveOffscreen();
      attachDomObserver();
    }, { once: true });
  } else {
    scanAndObserveOffscreen();
    attachDomObserver();
  }

  const api = {
    registerIsland(id, config) {
      if (registry.has(id)) unmountIsland(id);
      registry.set(id, { config, cleanups: [], controller: null, mounted: false });
      // 仅在 astro:page-load 已经触发后（例如动态导入的子岛）才立即挂载，避免与初始 astro:page-load 冲突
      if (pageLoadActive) mountIsland(id);
    },
    unmountIsland,
    scheduleIdle,
    observeOnce,
    loadGsap,
    rescanVisibility: scanAndObserveOffscreen,
  };

  window[GLOBAL_KEY] = api;
  window.loadGsap = loadGsap;
  return api;
}

export function registerIsland(id, config) {
  const scheduler = ensureScheduler();
  if (scheduler) scheduler.registerIsland(id, config);
}

ensureScheduler();
