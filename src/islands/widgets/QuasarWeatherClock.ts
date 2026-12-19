// Lit 3 原生 Web Component：实时时钟与问候语头部（自动随 DOM 卸载清理定时器，零内存泄漏）
import { LitElement, html } from 'lit';

interface GreetingsMap {
  morning: string;
  afternoon: string;
  evening: string;
  night: string;
}

export class QuasarWeatherClock extends LitElement {
  static properties = {
    greetingsJson: { type: String, attribute: 'data-greetings' },
    timeStr: { state: true },
    ampm: { state: true },
    greeting: { state: true },
  };

  greetingsJson = '{}';
  timeStr = '00:00:00';
  ampm = 'AM';
  greeting = '你好';

  private greetings: GreetingsMap = {
    morning: '早上好 ☀️',
    afternoon: '下午好 🌤️',
    evening: '晚上好 🌙',
    night: '夜深了 🌌',
  };
  private timer: number | null = null;

  createRenderRoot() {
    this.innerHTML = '';
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    try {
      const parsed = JSON.parse(this.greetingsJson || this.dataset.greetings || '{}');
      this.greetings = { ...this.greetings, ...parsed };
    } catch {}
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 1000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick() {
    const now = new Date();
    const h24 = now.getHours();
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    const h12 = String(h24 % 12 || 12).padStart(2, '0');

    this.timeStr = `${h12}:${m}:${s}`;
    this.ampm = h24 >= 12 ? 'PM' : 'AM';
    if (h24 >= 5 && h24 < 12) this.greeting = this.greetings.morning;
    else if (h24 >= 12 && h24 < 18) this.greeting = this.greetings.afternoon;
    else if (h24 >= 18 && h24 < 23) this.greeting = this.greetings.evening;
    else this.greeting = this.greetings.night;
  }

  render() {
    return html`
      <div class="widget-header">
        <span class="greeting-text" id="widget-greeting">${this.greeting}</span>
        <span class="live-clock" id="widget-clock">
          ${this.timeStr}
          <span class="ampm" style="font-size:0.75em;opacity:0.8;margin-left:2px;">${this.ampm}</span>
        </span>
      </div>
    `;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('quasar-weather-clock')) {
  customElements.define('quasar-weather-clock', QuasarWeatherClock);
}
