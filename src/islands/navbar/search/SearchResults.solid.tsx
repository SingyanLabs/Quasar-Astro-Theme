// SolidJS 细粒度 Signal 全局搜索结果群岛（零 VDOM、按键级 O(1) 精准更新、无 innerHTML 拼接 XSS 风险）
import { createSignal, createMemo, For, Show, onMount, onCleanup } from 'solid-js';

export interface SearchIndexItem {
  title?: string;
  url?: string;
  type?: string;
  category?: string;
  content?: string;
  snippet?: string;
}

interface RankedResult {
  item: SearchIndexItem;
  score: number;
  snippet: string;
}

function scoreItem(item: SearchIndexItem, lowerQuery: string): number {
  const title = String(item.title || '').toLowerCase();
  const content = String(item.content || item.snippet || '').toLowerCase();
  const cat = String(item.category || item.type || '').toLowerCase();
  let score = 0;
  if (title === lowerQuery) score += 120;
  else if (title.startsWith(lowerQuery)) score += 90;
  else if (title.includes(lowerQuery)) score += 60;
  if (cat.includes(lowerQuery)) score += 25;
  if (content.includes(lowerQuery)) score += 20;
  return score;
}

function buildSnippet(text: string, keyword: string): string {
  const clean = String(text || '');
  if (!clean) return '';
  const idx = clean.toLowerCase().indexOf(keyword.toLowerCase());
  if (idx === -1) return clean.length > 72 ? `${clean.slice(0, 72)}...` : clean;
  const start = Math.max(0, idx - 24);
  const end = Math.min(clean.length, idx + keyword.length + 48);
  return `${start > 0 ? '...' : ''}${clean.slice(start, end)}${end < clean.length ? '...' : ''}`;
}

export default function SearchResultsIsland() {
  const [query, setQuery] = createSignal('');
  const [items, setItems] = createSignal<SearchIndexItem[]>([]);
  const [selectedIndex, setSelectedIndex] = createSignal(-1);

  const ranked = createMemo<RankedResult[]>(() => {
    const q = query().trim();
    if (!q) return [];
    const lower = q.toLowerCase();
    const out: RankedResult[] = [];
    const list = items();
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const s = scoreItem(item, lower);
      if (s > 0) {
        out.push({
          item,
          score: s,
          snippet: buildSnippet(item.content || item.snippet || '', q),
        });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 12);
  });

  onMount(() => {
    const onQueryEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ query?: string; index?: SearchIndexItem[] }>).detail || {};
      if (Array.isArray(detail.index)) {
        setItems(detail.index);
      }
      if (typeof detail.query === 'string') {
        setQuery(detail.query);
        setSelectedIndex(detail.query.trim() ? 0 : -1);
      }
    };

    const onNavEvent = (e: Event) => {
      const dir = (e as CustomEvent<{ dir?: number; open?: boolean }>).detail || {};
      const list = ranked();
      if (!list.length) return;
      if (dir.open) {
        const idx = selectedIndex();
        const target = list[idx >= 0 ? idx : 0];
        if (target?.item?.url) {
          window.dispatchEvent(new CustomEvent('quasar:search-select', { detail: { url: target.item.url } }));
        }
        return;
      }
      if (typeof dir.dir === 'number') {
        setSelectedIndex((prev) => {
          const next = prev + dir.dir!;
          if (next < 0) return list.length - 1;
          if (next >= list.length) return 0;
          return next;
        });
      }
    };

    window.addEventListener('quasar:solid-search-query', onQueryEvent);
    window.addEventListener('quasar:solid-search-nav', onNavEvent);
    onCleanup(() => {
      window.removeEventListener('quasar:solid-search-query', onQueryEvent);
      window.removeEventListener('quasar:solid-search-nav', onNavEvent);
    });
  });

  const handleClick = (url?: string) => (ev: MouseEvent) => {
    if (!url) return;
    ev.preventDefault();
    window.dispatchEvent(new CustomEvent('quasar:search-select', { detail: { url } }));
  };

  return (
    <ul class="modal-results-list" id="modal-results-list" data-solid-island="search-results">
      <Show
        when={query().trim().length > 0}
        fallback={<li class="modal-empty-state">输入关键词开始搜索...</li>}
      >
        <Show
          when={ranked().length > 0}
          fallback={<li class="modal-empty-state">未找到与「{query()}」相关的内容</li>}
        >
          <For each={ranked()}>
            {(entry, idx) => {
              const badge = entry.item.type || entry.item.category || '文章';
              return (
                <li
                  class={`modal-result-item${selectedIndex() === idx() ? ' selected' : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx())}
                >
                  <a
                    href={entry.item.url || '#'}
                    class="result-card-link"
                    onClick={handleClick(entry.item.url)}
                  >
                    <div class="result-card-header">
                      <span class="result-card-title">{entry.item.title || '无标题'}</span>
                      <span class={`result-card-badge badge-${badge}`}>{badge}</span>
                    </div>
                    <Show when={entry.snippet}>
                      <div class="result-card-snippet">{entry.snippet}</div>
                    </Show>
                  </a>
                </li>
              );
            }}
          </For>
        </Show>
      </Show>
    </ul>
  );
}
