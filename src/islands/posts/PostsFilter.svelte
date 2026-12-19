<script lang="ts">
  // Svelte 5 Runes 零虚拟 DOM 文章分类筛选群岛（按需 client:idle 水合）
  interface Props {
    categories: string[];
  }

  let { categories = ['All'] }: Props = $props();
  let activeCategory = $state(categories[0] || 'All');

  function selectCategory(cat: string) {
    if (activeCategory === cat) return;
    activeCategory = cat;

    const grid = document.getElementById('posts-grid');
    if (!grid) return;
    const cards = grid.querySelectorAll<HTMLElement>('.post-card');
    const degradedNow = document.documentElement.classList.contains('perf-degraded');
    const gsap = (window as any).gsap;

    cards.forEach((card) => {
      const cardCat = card.dataset.category || '';
      const shouldShow = cat === 'All' || cardCat === cat;

      if (degradedNow || !gsap) {
        card.style.display = shouldShow ? 'block' : 'none';
        card.style.opacity = shouldShow ? '1' : '0';
      } else if (shouldShow) {
        card.style.display = 'block';
        gsap.fromTo(
          card,
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.26, ease: 'power2.out', clearProps: 'transform' }
        );
      } else {
        gsap.to(card, {
          opacity: 0,
          duration: 0.18,
          onComplete: () => {
            if (activeCategory !== 'All' && cardCat !== activeCategory) {
              card.style.display = 'none';
            }
          },
        });
      }
    });
  }
</script>

<div class="category-filter-bar" data-svelte-island="posts-filter">
  {#each categories as cat (cat)}
    <button
      type="button"
      class="filter-btn"
      class:active={activeCategory === cat}
      data-category={cat}
      aria-pressed={activeCategory === cat}
      onclick={() => selectCategory(cat)}
    >
      {cat}
    </button>
  {/each}
</div>
