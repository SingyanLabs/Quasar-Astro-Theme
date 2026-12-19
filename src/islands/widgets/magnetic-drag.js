// 首页卡片磁吸拖拽粒子引擎（按需异步加载 GSAP Draggable，低性能模式自动静音）
import { loadGsap } from '../../core/island-scheduler.js';

export async function attachMagneticDrag(card, canvasClass, signal) {
  if (!card || !card.parentNode || signal?.aborted) return () => {};
  const { gsap, Draggable } = await loadGsap(true);
  if (!gsap || !Draggable || signal?.aborted || !card.isConnected) return () => {};

  const existing = Draggable.get(card);
  if (existing) existing.kill();

  const SNAP_THRESHOLD = 220;
  let canvas = card.parentNode.querySelector(`.${canvasClass}`);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = canvasClass;
    canvas.setAttribute('aria-hidden', 'true');
    // 必须在插入 flex 容器前就脱离文档流，防止低性能模式跳过尺寸计算时默认 300×150 的静态 canvas 把下方卡片撑开
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '0';
    canvas.style.left = '0px';
    canvas.style.top = '0px';
    canvas.width = 0;
    canvas.height = 0;
    card.parentNode.insertBefore(canvas, card);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const isLowPerfMode = () => {
    const navbar = document.getElementById('quasar-navbar-element');
    return (
      (typeof window._quasarAnimationSpeedMultiplier !== 'undefined' &&
        window._quasarAnimationSpeedMultiplier < 0.5) ||
      document.documentElement.classList.contains('perf-degraded') ||
      navbar?.classList.contains('perf-degraded')
    );
  };

  const updateCanvasDimensions = () => {
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '0';
    if (isLowPerfMode()) {
      canvas.style.display = 'none';
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    canvas.style.display = '';
    const rect = card.getBoundingClientRect();
    canvas.width = rect.width + SNAP_THRESHOLD * 2;
    canvas.height = rect.height + SNAP_THRESHOLD * 2;
    canvas.style.left = `${card.offsetLeft - SNAP_THRESHOLD}px`;
    canvas.style.top = `${card.offsetTop - SNAP_THRESHOLD}px`;
  };
  updateCanvasDimensions();

  let particles = [];
  let animFrameId = null;
  let isSnapping = false;

  const getThemeColor = () => getComputedStyle(card).getPropertyValue('--themeColor').trim() || '#015EFB';

  const getRoundedRectPoint = (x, y, w, h, r, p) => {
    r = Math.min(r, w / 2, h / 2);
    const wSeg = w - 2 * r;
    const hSeg = h - 2 * r;
    const arcLen = (Math.PI / 2) * r;
    const L = 2 * wSeg + 2 * hSeg + 4 * arcLen;
    let d = (((p % 1) + 1) % 1) * L;

    if (d < wSeg) return { x: x + r + d, y, nx: 0, ny: -1 };
    d -= wSeg;
    if (d < arcLen) {
      const a = -Math.PI / 2 + (d / arcLen) * (Math.PI / 2);
      return { x: x + w - r + Math.cos(a) * r, y: y + r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
    }
    d -= arcLen;
    if (d < hSeg) return { x: x + w, y: y + r + d, nx: 1, ny: 0 };
    d -= hSeg;
    if (d < arcLen) {
      const a = (d / arcLen) * (Math.PI / 2);
      return { x: x + w - r + Math.cos(a) * r, y: y + h - r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
    }
    d -= arcLen;
    if (d < wSeg) return { x: x + w - r - d, y: y + h, nx: 0, ny: 1 };
    d -= wSeg;
    if (d < arcLen) {
      const a = Math.PI / 2 + (d / arcLen) * (Math.PI / 2);
      return { x: x + r + Math.cos(a) * r, y: y + h - r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
    }
    d -= arcLen;
    if (d < hSeg) return { x, y: y + h - r - d, nx: -1, ny: 0 };
    d -= hSeg;
    const a = Math.PI + (d / arcLen) * (Math.PI / 2);
    return { x: x + r + Math.cos(a) * r, y: y + r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
  };

  let dragger = null;

  const renderParticles = (curX, curY) => {
    if (isLowPerfMode() || signal?.aborted) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles = [];
      if (animFrameId) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      return;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const dist = Math.hypot(curX, curY);
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const borderRadius = parseFloat(getComputedStyle(card).borderRadius) || 20;

    const homeX = SNAP_THRESHOLD;
    const homeY = SNAP_THRESHOLD;
    const cardX = SNAP_THRESHOLD + curX;
    const cardY = SNAP_THRESHOLD + curY;

    if (dist < SNAP_THRESHOLD && dist > 2) {
      const pullCurve = Math.pow(1 - dist / SNAP_THRESHOLD, 1.1);
      const spawnCount = Math.floor(pullCurve * 42) + 6;
      const themeColor = getThemeColor();

      for (let i = 0; i < spawnCount; i++) {
        const p = Math.random();
        const p1 = getRoundedRectPoint(cardX, cardY, w, h, borderRadius, p);
        const p2 = getRoundedRectPoint(homeX, homeY, w, h, borderRadius, p);
        const isBorderHugger = Math.random() < 0.55;
        particles.push({
          x: p1.x + p1.nx * (Math.random() - 0.5) * 1.5,
          y: p1.y + p1.ny * (Math.random() - 0.5) * 1.5,
          targetX: isBorderHugger ? p1.x + p1.nx * (Math.random() - 0.5) * 3 : p2.x,
          targetY: isBorderHugger ? p1.y + p1.ny * (Math.random() - 0.5) * 3 : p2.y,
          size: Math.random() * 0.8 + 0.4,
          alpha: pullCurve * (0.6 + Math.random() * 0.4),
          color: themeColor,
          speed: isBorderHugger ? 0.012 + Math.random() * 0.02 : 0.02 + Math.random() * 0.04 * (pullCurve + 0.4),
          progress: 0,
          twinklePhase: Math.random() * Math.PI * 2,
          curveAmp: isBorderHugger ? 0 : (Math.random() - 0.5) * 24 * (1 - pullCurve),
        });
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.progress += pt.speed;
      pt.twinklePhase += 0.25;

      const linearX = pt.x + (pt.targetX - pt.x) * pt.progress;
      const linearY = pt.y + (pt.targetY - pt.y) * pt.progress;
      const perpX = -(pt.targetY - pt.y);
      const perpY = pt.targetX - pt.x;
      const len = Math.hypot(perpX, perpY) || 1;
      const curveOffset = Math.sin(pt.progress * Math.PI) * pt.curveAmp;
      const currentAlpha = pt.alpha * (1 - pt.progress) * (0.8 + 0.2 * Math.sin(pt.twinklePhase));

      if (pt.progress >= 1 || currentAlpha <= 0) {
        particles.splice(i, 1);
        continue;
      }

      ctx.beginPath();
      ctx.arc(linearX + (perpX / len) * curveOffset, linearY + (perpY / len) * curveOffset, pt.size, 0, Math.PI * 2);
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = currentAlpha;
      ctx.shadowColor = pt.color;
      ctx.shadowBlur = 6;
      ctx.fill();
    }
    ctx.restore();

    if (particles.length > 0 || isSnapping || (dragger?.isDragging && dist < SNAP_THRESHOLD)) {
      animFrameId = requestAnimationFrame(() => renderParticles(dragger.x, dragger.y));
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      animFrameId = null;
    }
  };

  const startLoop = () => {
    if (isLowPerfMode() || animFrameId) return;
    animFrameId = requestAnimationFrame(() => renderParticles(dragger.x, dragger.y));
  };

  dragger = Draggable.create(card, {
    type: 'x,y',
    edgeResistance: 0,
    dragResistance: 0,
    onDragStart() {
      updateCanvasDimensions();
      startLoop();
    },
    onDrag() {
      startLoop();
    },
    onRelease() {
      if (Math.hypot(this.x, this.y) < SNAP_THRESHOLD) {
        isSnapping = true;
        gsap.to(this.target, {
          x: 0,
          y: 0,
          duration: 0.5,
          ease: 'back.out(1.2)',
          onUpdate: () => {
            dragger.x = gsap.getProperty(this.target, 'x');
            dragger.y = gsap.getProperty(this.target, 'y');
          },
          onComplete: () => {
            isSnapping = false;
            gsap.set(this.target, { clearProps: 'transform' });
            ctx.clearRect(0, 0, canvas.width, canvas.height);
          },
        });
      } else {
        isSnapping = false;
      }
    },
  })[0];

  return () => {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    dragger?.kill();
    canvas?.remove();
  };
}
