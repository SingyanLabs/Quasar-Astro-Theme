import { registerIsland } from '../../core/island-scheduler.js';
import { copyToClipboard } from '../../utils/clipboard';

export const initFriendsPage = (root, signal) => {
  const viewport = root || document.querySelector('.friends-viewport');
  if (!viewport) return;

  // 1. 随机打乱友链顺序
  const grid = viewport.querySelector('.friends-grid');
  if (grid) {
    const cards = Array.from(grid.querySelectorAll('.friend-card'));
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    cards.forEach((card) => grid.appendChild(card));
  }

  // 2. 温和前往提醒 Modal 交互
  const modal = document.getElementById('gentle-nav-modal');
  const backdrop = document.getElementById('gentle-backdrop');
  const nameEl = document.getElementById('gentle-target-name');
  const urlEl = document.getElementById('gentle-target-url');
  const cancelBtn = document.getElementById('gentle-cancel-btn');
  const goBtn = document.getElementById('gentle-go-btn');
  const toast = document.getElementById('copy-toast');

  let currentUrl = '';
  let toastTimer = null;

  const transitionOverlay = document.getElementById('gentle-transition-overlay');

  const closeModal = () => {
    modal?.classList.remove('active');
    transitionOverlay?.classList.remove('active');
  };

  cancelBtn?.addEventListener('click', closeModal, { signal });
  backdrop?.addEventListener('click', closeModal, { signal });
  goBtn?.addEventListener(
    'click',
    () => {
      if (!currentUrl) return;
      const target = currentUrl;
      if (transitionOverlay) {
        const rect = goBtn.getBoundingClientRect();
        transitionOverlay.style.transition = 'none';
        transitionOverlay.style.setProperty('--x', `${rect.left + rect.width / 2}px`);
        transitionOverlay.style.setProperty('--y', `${rect.top + rect.height / 2}px`);
        void transitionOverlay.offsetWidth;
        transitionOverlay.style.transition = '';
        transitionOverlay.classList.add('active');

        const isDegraded = document.documentElement.classList.contains('perf-degraded');
        setTimeout(() => {
          window.open(target, '_blank', 'noopener,noreferrer');
          closeModal();
        }, isDegraded ? 320 : 820);
      } else {
        window.open(target, '_blank', 'noopener,noreferrer');
        closeModal();
      }
    },
    { signal }
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && modal?.classList.contains('active')) closeModal();
    },
    { signal }
  );

  viewport.querySelectorAll('.friend-card-link').forEach((link) => {
    link.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        currentUrl = link.href;
        if (nameEl) nameEl.textContent = link.dataset.friendName || '目标站点';
        if (urlEl) urlEl.textContent = link.href;
        modal?.classList.add('active');
      },
      { signal }
    );
  });

  // 3. 本站信息点击复制
  viewport.querySelectorAll('.info-item').forEach((item) => {
    item.addEventListener(
      'click',
      async () => {
        const val = item.dataset.copyVal;
        if (!val) return;
        const success = await copyToClipboard(val);
        if (success && toast) {
          const isJson = val.trim().startsWith('{');
          toast.textContent = isJson ? '已复制完整 JSON 友链信息' : `已复制: ${val}`;
          toast.classList.add('show');
          clearTimeout(toastTimer);
          toastTimer = setTimeout(() => toast.classList.remove('show'), 2000);
        }
      },
      { signal }
    );
  });

  // 4. 触发入场动效
  requestAnimationFrame(() => {
    if (!signal?.aborted) viewport.classList.add('is-loaded');
  });
};

registerIsland('friends-page', {
  selector: '.friends-viewport',
  strategy: 'idle',
  idleTimeout: 500,
  mount({ root, signal }) {
    initFriendsPage(root, signal);
  },
});
