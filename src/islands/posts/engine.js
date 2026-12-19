import { registerIsland, loadGsap } from '../../core/island-scheduler.js';

registerIsland('posts-list', {
  selector: '.posts-viewport',
  strategy: 'immediate',
  async mount({ root, signal }) {
    const header = root.querySelector('.posts-header');
    const filterBtns = root.querySelectorAll('.filter-btn');
    const postCards = root.querySelectorAll('.post-card');
    const isPerfDegraded = document.documentElement.classList.contains('perf-degraded');
    const isReturningFromMorph = window.__quasarPostMorphState?.mode === 'out';

    // 从文章详情飞出返回列表时，跳过整页卡片渐入，让目标卡片无缝落位不闪烁
    if (!isPerfDegraded && !isReturningFromMorph && postCards.length > 0) {
      const { gsap } = await loadGsap(false);
      if (gsap && !signal.aborted && root.isConnected) {
        gsap.killTweensOf([header, postCards]);
        if (header) {
          gsap.fromTo(
            header,
            { opacity: 0, y: 18 },
            { opacity: 1, y: 0, duration: 0.42, ease: 'power3.out', clearProps: 'transform,opacity' }
          );
        }
        gsap.fromTo(
          postCards,
          { opacity: 0, y: 20, scale: 0.985 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.44,
            stagger: 0.04,
            delay: 0.03,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          }
        );
      }
    }

    // 若已由 Svelte 5 群岛接管筛选交互，跳过重复原生事件绑定
    if (root.querySelector('[data-svelte-island="posts-filter"]')) return;
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const selectedCategory = btn.dataset.category;
        filterBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        const degradedNow = document.documentElement.classList.contains('perf-degraded');
        postCards.forEach((card) => {
          const cardCat = card.dataset.category;
          const shouldShow = selectedCategory === 'All' || cardCat === selectedCategory;

          if (degradedNow) {
            card.style.display = shouldShow ? 'block' : 'none';
            card.style.opacity = shouldShow ? '1' : '0';
          } else if (shouldShow) {
            card.style.display = 'block';
            if (window.gsap) {
              window.gsap.fromTo(
                card,
                { opacity: 0, y: 10 },
                { opacity: 1, y: 0, duration: 0.28, ease: 'power2.out', clearProps: 'transform' }
              );
            } else {
              card.style.opacity = '1';
            }
          } else if (window.gsap) {
            window.gsap.to(card, {
              opacity: 0,
              duration: 0.2,
              onComplete: () => { card.style.display = 'none'; },
            });
          } else {
            card.style.display = 'none';
          }
        });
      }, { signal });
    });
  },
});
