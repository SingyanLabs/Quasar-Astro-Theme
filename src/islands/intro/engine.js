// 开屏抛物线入场引擎（按需加载 GSAP，清理时正确复位状态）
import { loadGsap } from '../../core/island-scheduler.js';

export async function initIntroEngine(signal) {
  if (typeof window === 'undefined') return () => {};

  const container = document.getElementById('intro-container');
  if (!container) return () => {};

  if (window._introHasPlayed || document.documentElement.classList.contains('perf-degraded')) {
    container.style.display = 'none';
    window._introHasPlayed = true;
    window.__quasarIntroRevealed = true;
    window.dispatchEvent(new Event('intro-reveal'));
    window.dispatchEvent(new Event('intro-complete'));
    return () => {};
  }

  if (container.dataset.engineInited === 'true') return () => {};
  container.dataset.engineInited = 'true';

  window._isPageFullyLoaded = window._isPageFullyLoaded || document.readyState === 'complete';
  if (!window._introLoadTracked) {
    window._introLoadTracked = true;
    window.addEventListener('load', () => { window._isPageFullyLoaded = true; }, { once: true });
    setTimeout(() => {
      window._isPageFullyLoaded = true;
      window._isEarthTexturesLoaded = true;
    }, 1200);
  }

  const { gsap } = await loadGsap(false);
  if (signal?.aborted) {
    if (!window._introHasPlayed) delete container.dataset.engineInited;
    return () => {};
  }

  const dot = document.getElementById('blue-dot');
  const stem = document.getElementById('i-stem');
  const n1 = document.getElementById('letter-n1');
  const n2 = document.getElementById('letter-n2');

  if (!gsap || !dot || !stem || !n1 || !n2) {
    container.style.display = 'none';
    window._introHasPlayed = true;
    window.__quasarIntroRevealed = true;
    window.dispatchEvent(new Event('intro-reveal'));
    window.dispatchEvent(new Event('intro-complete'));
    return () => {};
  }

  const calculateCoordinates = () => {
    const offsetCorrection = (dot.offsetWidth || 24) / 2;
    const fontScale = parseFloat(window.getComputedStyle(n1).fontSize) / 128;
    return {
      stemX: stem.offsetLeft + stem.offsetWidth / 2 - offsetCorrection,
      n1X: n1.offsetLeft + n1.offsetWidth / 2 - offsetCorrection,
      n2X: n2.offsetLeft + n2.offsetWidth / 2 - offsetCorrection,
      nY: n1.offsetTop + 20 * fontScale,
      stemY: stem.offsetTop + 16 * fontScale,
      fontScale,
    };
  };

  let coords = calculateCoordinates();
  const handleResize = () => { coords = calculateCoordinates(); };
  window.addEventListener('resize', handleResize, { passive: true, signal });

  gsap.set([stem, n1, n2], { transformOrigin: '50% 100%' });
  gsap.set(dot, { transformOrigin: '50% 50%' });
  window._dotRot = 0;

  let activeTl = gsap.timeline();
  activeTl
    .set(dot, { x: coords.n1X, y: -400, opacity: 1 })
    .to(dot, { y: coords.nY, duration: 0.6, ease: 'power2.in' })
    .add('hit1')
    .to(n1, { scaleY: 0.55, scaleX: 1.2, duration: 0.1, ease: 'power2.out' }, 'hit1')
    .to(dot, { scaleY: 0.6, scaleX: 1.4, duration: 0.1, ease: 'power2.out' }, 'hit1')
    .add('launch1')
    .to(n1, { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1.2, 0.3)' }, 'launch1')
    .to(dot, { scaleY: 1, scaleX: 1, duration: 0.3, ease: 'power2.out' }, 'launch1');

  const p1 = { p: 0 };
  activeTl.to(p1, {
    p: 1,
    duration: 0.9,
    ease: 'none',
    onUpdate: () => {
      const p = p1.p;
      gsap.set(dot, {
        x: coords.n1X + (coords.n2X - coords.n1X) * p,
        y: coords.nY - 180 * coords.fontScale * 4 * p * (1 - p),
        rotation: window._dotRot + 180 * p,
      });
    },
    onComplete: () => { window._dotRot += 180; },
  }, 'launch1');

  activeTl
    .add('hit2', 'launch1+=0.9')
    .to(n2, { scaleY: 0.55, scaleX: 1.2, duration: 0.1, ease: 'power2.out' }, 'hit2')
    .to(dot, { scaleY: 0.6, scaleX: 1.4, duration: 0.1, ease: 'power2.out' }, 'hit2')
    .add('launch2')
    .to(n2, { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1.2, 0.3)' }, 'launch2')
    .to(dot, { scaleY: 1, scaleX: 1, duration: 0.3, ease: 'power2.out' }, 'launch2');

  const p2 = { p: 0 };
  activeTl.to(p2, {
    p: 1,
    duration: 0.8,
    ease: 'none',
    onUpdate: () => {
      const p = p2.p;
      const baseY = coords.nY + (coords.stemY - coords.nY) * p;
      gsap.set(dot, {
        x: coords.n2X + (coords.stemX - coords.n2X) * p,
        y: baseY - 150 * coords.fontScale * 4 * p * (1 - p),
        rotation: window._dotRot + 180 * p,
      });
    },
    onComplete: () => { window._dotRot += 180; },
  }, 'launch2');

  activeTl
    .add('hit3', 'launch2+=0.8')
    .to(stem, { scaleY: 0.65, scaleX: 1.15, duration: 0.1, ease: 'power2.out' }, 'hit3')
    .to(dot, { scaleY: 0.6, scaleX: 1.4, duration: 0.1, ease: 'power2.out' }, 'hit3')
    .add('launch3')
    .to(stem, { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1.2, 0.3)' }, 'launch3')
    .to(dot, { scaleY: 1, scaleX: 1, duration: 0.3, ease: 'power2.out' }, 'launch3')
    .add(checkLoadStateLoop, 'launch3');

  function checkLoadStateLoop() {
    if (signal?.aborted) return;
    if (window._isPageFullyLoaded || document.readyState !== 'loading') {
      triggerExpand();
      return;
    }
    const loopTl = gsap.timeline();
    activeTl = loopTl;
    const pObj = { p: 0 };
    loopTl
      .to(pObj, {
        p: 1,
        duration: 0.45,
        ease: 'none',
        onUpdate: () => {
          const p = pObj.p;
          gsap.set(dot, {
            y: coords.stemY - 14 * coords.fontScale * 4 * p * (1 - p),
            rotation: window._dotRot + 90 * p,
          });
        },
        onComplete: () => { window._dotRot += 90; },
      })
      .add('hit')
      .to(stem, { scaleY: 0.75, scaleX: 1.1, duration: 0.1, ease: 'power2.out' }, 'hit')
      .to(dot, { scaleY: 0.7, scaleX: 1.3, duration: 0.1, ease: 'power2.out' }, 'hit')
      .add('launch')
      .to(stem, { scaleY: 1, scaleX: 1, duration: 0.4, ease: 'elastic.out(1.5, 0.4)' }, 'launch')
      .to(dot, { scaleY: 1, scaleX: 1, duration: 0.25, ease: 'power2.out' }, 'launch')
      .add(checkLoadStateLoop, 'launch');
  }

  function triggerExpand() {
    if (signal?.aborted) return;
    window.removeEventListener('resize', handleResize);
    const tlOut = gsap.timeline();
    activeTl = tlOut;
    const targetRot = Math.ceil(window._dotRot / 90) * 90;

    tlOut
      .to(dot, { rotation: targetRot, duration: 0.1, ease: 'power2.out' })
      .to(dot, { scale: 450, borderRadius: '50%', duration: 1.6, ease: 'expo.inOut' }, 0)
      .call(() => { window.__quasarIntroRevealed = true; window.dispatchEvent(new Event('intro-reveal')); }, [], 1.05)
      .to(container, {
        opacity: 0,
        duration: 0.8,
        ease: 'power2.inOut',
        onComplete: () => {
          container.style.display = 'none';
          window._introHasPlayed = true;
          window.dispatchEvent(new Event('intro-complete'));
        },
      }, 0.8);
  }

  return () => {
    activeTl?.kill();
    if (!window._introHasPlayed) delete container.dataset.engineInited;
  };
}
