<script lang="ts">
  // Svelte 5 Runes 零虚拟 DOM 语阁分类筛选群岛（按需 client:idle 水合）
  interface Props {
    categories: string[];
  }

  let { categories = ['全部'] }: Props = $props();
  let activeFilter = $state(categories[0] || '全部');

  function selectFilter(cat: string) {
    activeFilter = cat;
    window.dispatchEvent(new CustomEvent('quasar:notes-filter', { detail: { filter: cat } }));
  }
</script>

<nav
  class="category-filter-bar focus-hide animate-entrance"
  id="category-filter-bar"
  data-svelte-island="notes-filter"
  style="--stagger: 2;"
>
  {#each categories as cat (cat)}
    <button
      type="button"
      class="filter-btn"
      class:active={activeFilter === cat}
      data-filter={cat}
      aria-pressed={activeFilter === cat}
      onclick={() => selectFilter(cat)}
    >
      {cat}
    </button>
  {/each}
</nav>
