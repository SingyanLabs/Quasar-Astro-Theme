export const initFastRelay = () => {
  const configEl = document.getElementById('relay-config');
  if (!configEl || configEl.dataset.relayStarted === 'true') return;
  configEl.dataset.relayStarted = 'true';

  const jsUrl = configEl.dataset.js;
  const targetUrl = configEl.dataset.target || 'https://www.travellings.cn/go.html';

  // 等待星尘归结与进度条完成（~850ms）后再加载外部跳转脚本，既保证动效观赏完整又避免阻塞首屏 FCP/LCP
  const timer = window.setTimeout(() => {
    if (!document.getElementById('relay-config')) return;
    if (jsUrl) {
      const tag = document.createElement('script');
      tag.src = jsUrl;
      tag.async = true;
      const activeNonce = document.querySelector('script[nonce]')?.nonce;
      if (activeNonce) {
        tag.setAttribute('nonce', activeNonce);
        tag.nonce = activeNonce;
      }
      tag.onerror = () => window.location.replace(targetUrl);
      document.body.appendChild(tag);
    } else {
      window.location.replace(targetUrl);
    }
  }, 850);

  document.addEventListener('astro:before-preparation', () => window.clearTimeout(timer), { once: true });
};
