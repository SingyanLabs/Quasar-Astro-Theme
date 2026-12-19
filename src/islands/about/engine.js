// 关于页连续滚动叙事引擎（静止 3D 地球底座 + 右侧章节轨道 + 六幕玻璃卡片交错进场 + 按需 Draggable）
import { registerIsland } from '../../core/island-scheduler.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smootherstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

registerIsland('about-island', {
  selector: '#about-viewport',
  strategy: 'immediate',
  mount({ loadGsap, signal }) {
    const viewport = document.getElementById('about-viewport');
    const runway = document.getElementById('about-scroll-runway');
    if (!viewport || !runway) return;

    viewport.classList.remove('opacity-0');

    let gsapRef = window.gsap || null;
    let draggableInitialized = false;
    const ensureGsap = async (withDraggable = false) => {
      if (gsapRef && (!withDraggable || window.Draggable)) {
        return { gsap: gsapRef, Draggable: window.Draggable };
      }
      const mod = await loadGsap(withDraggable);
      if (mod?.gsap) gsapRef = mod.gsap;
      return mod || { gsap: gsapRef, Draggable: window.Draggable };
    };

    const isDegraded = () =>
      document.documentElement.classList.contains('perf-degraded') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    const stages = [
      document.getElementById('stage-capabilities'),
      document.getElementById('stage-mosaic'),
      document.getElementById('stage-deepdive'),
      document.getElementById('stage-retirement'),
      document.getElementById('stage-techstack'),
      document.getElementById('stage-contact'),
    ];
    const TOTAL_STAGES = stages.length;
    const MAX_STAGE_INDEX = TOTAL_STAGES - 1;

    // 缓存需要连续联动的环境光与 SVG 电路节点
    const s2Cards = Array.from(stages[1]?.querySelectorAll('.mosaic-drag-card') || []);
    const s3Spot1 = document.getElementById('spotlight-1');
    const s3Spot2 = document.getElementById('spotlight-2');
    const s3Spot3 = document.getElementById('spotlight-3');
    const s5Dot = document.getElementById('tech-main-dot');
    const s5PathLeft = document.getElementById('tech-path-left');
    const s5PathRight = document.getElementById('tech-path-right');

    const scrollCue = document.getElementById('about-scroll-cue');
    const railIndex = document.getElementById('about-rail-index');
    const railFill = document.getElementById('about-rail-fill');
    const railTicks = Array.from(document.querySelectorAll('.rail-tick'));
    const dockMobileTrigger = document.getElementById('dock-mobile-trigger');
    const dockPopoverMenu = document.getElementById('dock-popover-menu');
    const dockTriggerText = document.getElementById('dock-trigger-text');
    const allDockButtons = Array.from(document.querySelectorAll('.dock-btn, .dock-popover-item'));

    // 初始化灵感切片卡片原始倾角（同时写入 CSS 变量供玻璃进场动画读取）
    s2Cards.forEach((card) => {
      const rot = parseFloat(card.getAttribute('data-rot')) || 0;
      card.style.setProperty('--card-rot', `${rot}deg`);
      card.style.transform = `rotate(${rot}deg)`;
    });

    // 按需初始化第 2 幕卡片拖拽
    async function initCardDraggable() {
      if (draggableInitialized || signal.aborted) return;
      draggableInitialized = true;
      const { gsap, Draggable } = await ensureGsap(true);
      if (!gsap || !Draggable || signal.aborted) {
        draggableInitialized = false;
        return;
      }
      gsap.registerPlugin(Draggable);

      const existing = Draggable.get('.mosaic-drag-card');
      if (existing) {
        if (Array.isArray(existing)) existing.forEach((d) => d.kill());
        else existing.kill();
      }

      Draggable.create('.mosaic-drag-card', {
        type: 'x,y',
        edgeResistance: 0.65,
        zIndexBoost: true,
        onPress() {
          gsap.to(this.target, { scale: 1.08, zIndex: 50, duration: 0.16 });
        },
        onRelease() {
          gsap.to(this.target, { scale: 1, duration: 0.18 });
        },
      });
    }

    // 移动端：点击胶囊开关上方弹出菜单
    const onDockTriggerClick = (e) => {
      e.stopPropagation();
      const open = dockPopoverMenu.classList.toggle('is-open');
      dockMobileTrigger.classList.toggle('is-active', open);
      dockMobileTrigger.setAttribute('aria-expanded', String(open));
    };
    const onDocClickClosePopover = (e) => {
      if (!dockPopoverMenu.contains(e.target) && !dockMobileTrigger.contains(e.target)) {
        dockPopoverMenu.classList.remove('is-open');
        dockMobileTrigger.classList.remove('is-active');
        dockMobileTrigger.setAttribute('aria-expanded', 'false');
      }
    };
    if (dockMobileTrigger && dockPopoverMenu) {
      dockMobileTrigger.addEventListener('click', onDockTriggerClick);
      document.addEventListener('click', onDocClickClosePopover);
    }

    // 第 4 幕退休倒计时引擎（仅在接近第 4 幕时运转，离开自动暂停省电）
    const retirementSection = document.getElementById('stage-retirement');
    const targetDateStr = retirementSection?.dataset.targetDate;
    const startDateStr = retirementSection?.dataset.startDate;
    let retirementActive = false;

    if (targetDateStr && startDateStr) {
      const targetDate = new Date(targetDateStr);
      const startDate = new Date(startDateStr);
      const totalTimeSpan = targetDate - startDate;

      function setFlapDigitWithAnimation(cardId, newValue) {
        const card = document.getElementById(cardId);
        if (!card) return;
        const topInner = card.querySelector('.top .digit-inner');
        const bottomInner = card.querySelector('.bottom .digit-inner');
        if (!topInner || !bottomInner || topInner.textContent === newValue) return;

        topInner.textContent = newValue;
        bottomInner.textContent = newValue;
        if (gsapRef && !isDegraded()) {
          gsapRef.killTweensOf(card);
          gsapRef.fromTo(
            card,
            { rotationX: 45, transformOrigin: 'center top' },
            { rotationX: 0, duration: 0.28, ease: 'back.out(3.5)', clearProps: 'transform' }
          );
        }
      }

      function updateCountdown() {
        const now = new Date();
        const diffTime = targetDate - now;
        if (diffTime <= 0) return;

        let years = targetDate.getFullYear() - now.getFullYear();
        let months = targetDate.getMonth() - now.getMonth();
        let days = targetDate.getDate() - now.getDate();

        if (days < 0) {
          months -= 1;
          const previousMonth = new Date(now.getFullYear(), now.getMonth(), 0);
          days += previousMonth.getDate();
        }
        if (months < 0) {
          years -= 1;
          months += 12;
        }

        const rHours = String(23 - now.getHours()).padStart(2, '0');
        const rMinutes = String(59 - now.getMinutes()).padStart(2, '0');
        const rSeconds = String(59 - now.getSeconds()).padStart(2, '0');

        const yEl = document.getElementById('val-year');
        const mEl = document.getElementById('val-month');
        const dEl = document.getElementById('val-day');
        if (yEl) yEl.textContent = String(years).padStart(2, '0');
        if (mEl) mEl.textContent = String(months).padStart(2, '0');
        if (dEl) dEl.textContent = String(days).padStart(2, '0');

        setFlapDigitWithAnimation('card-h1', rHours[0]);
        setFlapDigitWithAnimation('card-h2', rHours[1]);
        setFlapDigitWithAnimation('card-m1', rMinutes[0]);
        setFlapDigitWithAnimation('card-m2', rMinutes[1]);
        setFlapDigitWithAnimation('card-s1', rSeconds[0]);
        setFlapDigitWithAnimation('card-s2', rSeconds[1]);
      }

      function renderHighPrecisionProgress() {
        const now = new Date();
        const elapsedTime = now - startDate;
        const currentPercent = clamp((elapsedTime / totalTimeSpan) * 100, 0, 100);
        const progressText = document.getElementById('progress-text');
        const progressBarFill = document.getElementById('progress-bar-fill');
        if (progressText) progressText.textContent = currentPercent.toFixed(6) + '%';
        if (progressBarFill) progressBarFill.style.width = currentPercent + '%';
      }

      if (window._aboutCountdownTimer) clearInterval(window._aboutCountdownTimer);
      if (window._aboutProgressRaf) cancelAnimationFrame(window._aboutProgressRaf);
      if (window._aboutProgressTimer) clearTimeout(window._aboutProgressTimer);
      window._aboutCountdownTimer = null;
      window._aboutProgressRaf = null;
      window._aboutProgressTimer = null;

      window._startAboutRetirementTimers = () => {
        if (retirementActive) return;
        retirementActive = true;
        updateCountdown();
        renderHighPrecisionProgress();
        window._aboutCountdownTimer = setInterval(() => {
          if (retirementActive && !document.hidden) updateCountdown();
        }, 1000);
        const tick = () => {
          if (!retirementActive || !document.getElementById('about-viewport')) {
            window._aboutProgressRaf = null;
            return;
          }
          renderHighPrecisionProgress();
          window._aboutProgressRaf = null;
          window._aboutProgressTimer = setTimeout(() => {
            if (retirementActive && document.getElementById('about-viewport')) {
              window._aboutProgressRaf = requestAnimationFrame(tick);
            }
          }, 120);
        };
        window._aboutProgressRaf = requestAnimationFrame(tick);
      };

      window._stopAboutRetirementTimers = () => {
        retirementActive = false;
        if (window._aboutCountdownTimer) { clearInterval(window._aboutCountdownTimer); window._aboutCountdownTimer = null; }
        if (window._aboutProgressRaf) { cancelAnimationFrame(window._aboutProgressRaf); window._aboutProgressRaf = null; }
        if (window._aboutProgressTimer) { clearTimeout(window._aboutProgressTimer); window._aboutProgressTimer = null; }
      };
    }

    let currentActiveIndex = -1;
    function syncNavigationIndicators(u) {
      const normalized = clamp(u / MAX_STAGE_INDEX, 0, 1);
      if (railFill) railFill.style.transform = `scaleY(${Math.max(0.06, normalized).toFixed(4)})`;

      if (scrollCue) {
        const cueOpacity = clamp(1 - u / 0.22, 0, 1) * 0.72;
        scrollCue.style.opacity = cueOpacity.toFixed(3);
      }

      const nearest = clamp(Math.round(u), 0, MAX_STAGE_INDEX);
      if (nearest !== currentActiveIndex) {
        currentActiveIndex = nearest;
        if (railIndex) railIndex.textContent = `${String(nearest + 1).padStart(2, '0')} / ${String(TOTAL_STAGES).padStart(2, '0')}`;

        railTicks.forEach((t, idx) => t.classList.toggle('active', idx === nearest));
        allDockButtons.forEach((btn) => {
          const idx = parseInt(btn.dataset.index, 10);
          const isActive = idx === nearest;
          btn.classList.toggle('active', isActive);
          if (isActive && dockTriggerText && btn.dataset.label) {
            dockTriggerText.textContent = `${nearest + 1} / ${TOTAL_STAGES} · ${btn.dataset.label}`;
          }
        });
      }
    }

    // 核心：按滚动进度 u ∈ [0, 5] 切换 6 大幕，并触发每幕专属的玻璃卡片弹性进场动画
    function renderScrollScene(u) {
      const degraded = isDegraded();
      const vw = window.innerWidth;
      const isMobile = vw <= 768;

      syncNavigationIndicators(u);

      // 进入第 2 幕附近时按需激活卡片拖拽
      if (u > 0.35 && u < 1.85 && !draggableInitialized) {
        initCardDraggable();
      }

      // 靠近第 4 幕时启动翻页倒计时，离开后自动休眠
      if (Math.abs(u - 3) < 0.85) {
        window._startAboutRetirementTimers?.();
      } else {
        window._stopAboutRetirementTimers?.();
      }

      stages.forEach((stage, i) => {
        if (!stage) return;
        const delta = u - i;
        const absDelta = Math.abs(delta);

        // 严格非重叠接力：离开视窗区间后完全隐藏并复位进场标记，再次进入时重新播放玻璃进场动画
        if (absDelta >= 0.50) {
          stage.style.opacity = '0';
          stage.style.visibility = 'hidden';
          stage.style.pointerEvents = 'none';
          stage.style.transform = '';
          stage.classList.remove('active', 'stage-entered');
          return;
        }

        // 舞台本身保持居中定格（不做整屏拖拉滚动），仅做极轻的淡入淡出与纵深微缩放；
        // 真正的“进场感”交给各幕玻璃卡片的独立交错弹性入场动画！
        const vis = absDelta <= 0.18
          ? 1
          : smootherstep(1 - (absDelta - 0.18) / 0.32);
        const scale = degraded ? 1 : (0.975 + 0.025 * vis);

        stage.style.visibility = 'visible';
        stage.style.opacity = vis.toFixed(3);
        stage.style.transform = degraded ? '' : `scale(${scale.toFixed(4)})`;
        stage.style.pointerEvents = absDelta < 0.36 ? 'auto' : 'none';
        stage.classList.toggle('active', absDelta < 0.48);
        if (absDelta < 0.48 && !stage.classList.contains('stage-entered')) {
          stage.classList.add('stage-entered');
        }
      });

      if (degraded) return;

      // —— 第 3 幕（深度聚焦）：三道体积聚光灯随滚动左右扫开 ——
      const d2 = u - 2;
      if (Math.abs(d2) < 0.65) {
        const focus2 = smootherstep(1 - Math.abs(d2) / 0.65);
        const spreadX = (isMobile ? 0.16 : 0.27) * vw * focus2;
        if (s3Spot1) {
          s3Spot1.style.transform = `translate3d(${(-spreadX).toFixed(1)}px, 0, 0) scale(${(0.74 + 0.26 * focus2).toFixed(3)})`;
          s3Spot1.style.opacity = (0.48 * focus2).toFixed(3);
        }
        if (s3Spot2) {
          s3Spot2.style.opacity = (0.44 * focus2).toFixed(3);
        }
        if (s3Spot3) {
          s3Spot3.style.transform = `translate3d(${spreadX.toFixed(1)}px, 0, 0) scale(${(0.74 + 0.26 * focus2).toFixed(3)})`;
          s3Spot3.style.opacity = (0.48 * focus2).toFixed(3);
        }
      }

      // —— 第 5 幕（技术栈电路树）：SVG 左右分支随滚动实时绘制 ——
      const d4 = u - 4;
      if (Math.abs(d4) < 0.65) {
        const drawP = smootherstep(1 - Math.abs(d4) / 0.65);
        const dashOffset = 260 * (1 - smootherstep(clamp((drawP - 0.08) / 0.72, 0, 1)));
        if (s5Dot) {
          const dotS = smootherstep(clamp(drawP * 1.8, 0, 1));
          s5Dot.style.transform = `scale(${dotS.toFixed(3)})`;
          s5Dot.style.opacity = dotS.toFixed(3);
        }
        if (s5PathLeft) {
          s5PathLeft.style.strokeDasharray = '260';
          s5PathLeft.style.strokeDashoffset = dashOffset.toFixed(1);
          s5PathLeft.style.opacity = drawP.toFixed(3);
        }
        if (s5PathRight) {
          s5PathRight.style.strokeDasharray = '260';
          s5PathRight.style.strokeDashoffset = dashOffset.toFixed(1);
          s5PathRight.style.opacity = drawP.toFixed(3);
        }
      }
    }

    // 60fps 惯性阻尼滚动循环（静止时自动休眠，零空转 CPU）
    let targetU = 0;
    let currentU = 0;
    let rafId = null;

    function getMaxScroll() {
      const docMax = Math.max(
        (runway.offsetHeight || window.innerHeight * 6) - window.innerHeight,
        document.documentElement.scrollHeight - window.innerHeight
      );
      return Math.max(1, docMax);
    }

    function computeTargetUFromScroll() {
      const scrolled = window.scrollY || document.documentElement.scrollTop || 0;
      return clamp((scrolled / getMaxScroll()) * MAX_STAGE_INDEX, 0, MAX_STAGE_INDEX);
    }

    function animateFrame() {
      if (signal.aborted) {
        rafId = null;
        return;
      }
      const diff = targetU - currentU;
      if (isDegraded() || Math.abs(diff) < 0.0006) {
        currentU = targetU;
        renderScrollScene(currentU);
        rafId = null;
        return;
      }
      currentU += diff * 0.14;
      renderScrollScene(currentU);
      rafId = requestAnimationFrame(animateFrame);
    }

    function scheduleUpdate() {
      targetU = computeTargetUFromScroll();
      if (!rafId) {
        rafId = requestAnimationFrame(animateFrame);
      }
    }

    function scrollToStage(stageIdx) {
      const clampedIdx = clamp(stageIdx, 0, MAX_STAGE_INDEX);
      const targetY = (clampedIdx / MAX_STAGE_INDEX) * getMaxScroll();
      if (dockPopoverMenu) dockPopoverMenu.classList.remove('is-open');
      if (dockMobileTrigger) {
        dockMobileTrigger.classList.remove('is-active');
        dockMobileTrigger.setAttribute('aria-expanded', 'false');
      }
      window.scrollTo({
        top: targetY,
        behavior: isDegraded() ? 'auto' : 'smooth',
      });
    }

    // 绑定底部 Dock 与右侧轨道点击跳转
    const onNavClick = (e) => {
      const targetIdx = parseInt(e.currentTarget.dataset.index ?? e.currentTarget.dataset.target, 10);
      if (!Number.isNaN(targetIdx)) scrollToStage(targetIdx);
    };
    allDockButtons.forEach((btn) => btn.addEventListener('click', onNavClick));
    railTicks.forEach((tick) => tick.addEventListener('click', onNavClick));

    // 键盘上下键 / PageUp / PageDown 快速切幕
    const onKeyDown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        if (currentActiveIndex < MAX_STAGE_INDEX) {
          e.preventDefault();
          scrollToStage(currentActiveIndex + 1);
        }
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        if (currentActiveIndex > 0) {
          e.preventDefault();
          scrollToStage(currentActiveIndex - 1);
        }
      }
    };

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    window.addEventListener('keydown', onKeyDown);

    // 首帧立即渲染
    targetU = computeTargetUFromScroll();
    currentU = targetU;
    renderScrollScene(currentU);

    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('keydown', onKeyDown);
      if (dockMobileTrigger && dockPopoverMenu) {
        dockMobileTrigger.removeEventListener('click', onDockTriggerClick);
        document.removeEventListener('click', onDocClickClosePopover);
      }
      allDockButtons.forEach((btn) => btn.removeEventListener('click', onNavClick));
      railTicks.forEach((tick) => tick.removeEventListener('click', onNavClick));
      if (rafId) cancelAnimationFrame(rafId);
      window._stopAboutRetirementTimers?.();
      if (window.Draggable) {
        const existing = window.Draggable.get('.mosaic-drag-card');
        if (Array.isArray(existing)) existing.forEach((d) => d.kill());
        else existing?.kill?.();
      }
      if (gsapRef) gsapRef.killTweensOf('#about-viewport *');
    };
  },
});
