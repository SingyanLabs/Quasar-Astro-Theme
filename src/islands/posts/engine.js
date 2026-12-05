import { registerIsland, loadGsap } from '../../core/island-scheduler.js';

registerIsland('posts-list', {
  selector: '.posts-viewport',
  strategy: 'immediate',
  async mount({ root, signal }) {
    const header = root.querySelector('.posts-header');
    const filterBtns = root.querySelectorAll('.filter-btn');
    const postCards = root.querySelectorAll('.post-card');
    const isPerfDegraded = document.documentElement.classList.contains('perf-degraded');

    if (!isPerfDegraded && postCards.length > 0) {
      const { gsap } = await loadGsap(false);
      if (gsap && !signal.aborted && root.isConnected) {
        gsap.killTweensOf([header, postCards]);
        if (header) {
          gsap.fromTo(
            header,
            { opacity: 0, y: 18 },
            { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out', clearProps: 'transform,opacity' }
          );
        }
        gsap.fromTo(
          postCards,
          { opacity: 0, y: 26, scale: 0.98 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.55,
            stagger: 0.06,
            delay: 0.06,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          }
        );
      }
    }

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
