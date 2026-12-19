// Lit 3 原生 Web Component：每日语录小组件（Light DOM 模式，100% 复用毛玻璃与亮暗色样式，自带标准组件生命周期）
import { LitElement, html } from 'lit';

interface ParsedQuote {
  text: string;
  author: string;
}

function parseQuoteItem(item: any): ParsedQuote {
  if (!item) return { text: '', author: '' };
  if (typeof item === 'object' && item.text) {
    return { text: String(item.text), author: String(item.author || '') };
  }
  const str = String(item);
  if (str.includes('——')) {
    const [t, a] = str.split('——');
    return { text: t.trim(), author: (a || '').trim() };
  }
  if (str.includes('|')) {
    const [t, a] = str.split('|');
    return { text: t.trim(), author: (a || '').trim() };
  }
  return { text: str.trim(), author: '' };
}

export class QuasarQuoteCard extends LitElement {
  static properties = {
    quotesJson: { type: String, attribute: 'data-quotes' },
    currentIdx: { state: true },
    isClicked: { state: true },
  };

  quotesJson = '[]';
  currentIdx = 0;
  isClicked = false;
  private quotesList: ParsedQuote[] = [];
  private breathCount = 0;
  private clickTimer: number | null = null;

  // 使用 Light DOM 保持与全站 glass-widget / light-mode / magnetic-drag 样式无缝一致
  createRenderRoot() {
    this.innerHTML = '';
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.syncQuotes();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.clickTimer !== null) {
      window.clearTimeout(this.clickTimer);
      this.clickTimer = null;
    }
  }

  private syncQuotes() {
    try {
      const raw = JSON.parse(this.quotesJson || this.dataset.quotes || '[]');
      this.quotesList = Array.isArray(raw) ? raw.map(parseQuoteItem) : [];
    } catch {
      this.quotesList = [];
    }
  }

  private switchNext() {
    if (this.quotesList.length <= 1) return;
    this.currentIdx = (this.currentIdx + 1) % this.quotesList.length;
  }

  private handleRefreshClick = () => {
    this.breathCount = 0;
    this.isClicked = true;
    this.switchNext();
    if (this.clickTimer !== null) window.clearTimeout(this.clickTimer);
    this.clickTimer = window.setTimeout(() => {
      this.isClicked = false;
    }, 360);
  };

  private handleBreathIteration = () => {
    this.breathCount += 1;
    if (this.breathCount >= 5) {
      this.breathCount = 0;
      this.switchNext();
    }
  };

  render() {
    if (!this.quotesList.length) this.syncQuotes();
    const active = this.quotesList[this.currentIdx] || { text: '穿越逆境，直抵繁星。', author: '' };

    return html`
      <div class="quote-header">
        <span class="quote-tag">DAILY QUOTE</span>
        <button
          type="button"
          id="refresh-quote-btn"
          class="breathing-sphere-btn ${this.isClicked ? 'is-clicked' : ''}"
          title="点击切换语录"
          aria-label="切换下一条每日语录"
          @click=${this.handleRefreshClick}
        >
          <span class="ring-core" aria-hidden="true"></span>
          <span
            class="ring-outer"
            id="ring-outer-el"
            aria-hidden="true"
            @animationiteration=${this.handleBreathIteration}
          ></span>
        </button>
      </div>
      <div class="quote-body">
        <p class="quote-content" id="widget-quote-text">${active.text}</p>
        <div class="quote-author-wrapper">
          <span class="quote-author" id="widget-quote-author">
            ${active.author ? `— ${active.author}` : ''}
          </span>
        </div>
      </div>
    `;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('quasar-quote-card')) {
  customElements.define('quasar-quote-card', QuasarQuoteCard);
}
