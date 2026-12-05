// 移动端抽屉子岛引擎（仅在首次打开抽屉时按需加载）
export function initMobileMenu(signal) {
  const updateLyricVisibility = () => {
    const audio = window.__QUASAR_AUDIO_PLAYER__;
    const hasAudio = !!(audio && (audio.src || audio.currentSong?.audioUrl));
    const mobLyricBox = document.getElementById('mobile-drawer-lyric-box');
    const mobLyricDivider = document.getElementById('mobile-drawer-lyric-divider');
    if (mobLyricBox && mobLyricDivider) {
      const display = hasAudio ? 'block' : 'none';
      mobLyricBox.style.display = display;
      mobLyricDivider.style.display = display;
    }
  };

  window.addEventListener('quasar:lyric-change', (e) => {
    const mobLyric = document.getElementById('mobile-drawer-lyric-text');
    if (!mobLyric) return;
    const newText = e.detail?.lyric || '正在等待歌词...';
    if (mobLyric.innerText === newText) return;

    if (window.gsap && !document.documentElement.classList.contains('perf-degraded')) {
      window.gsap.killTweensOf(mobLyric);
      window.gsap.to(mobLyric, {
        opacity: 0,
        duration: 0.12,
        ease: 'power1.in',
        onComplete: () => {
          mobLyric.innerText = newText;
          window.gsap.fromTo(mobLyric, { opacity: 0 }, { opacity: 1, duration: 0.18, ease: 'power1.out', force3D: true });
        },
      });
    } else {
      mobLyric.innerText = newText;
    }
  }, { signal });

  window.addEventListener('nav-update-music-ui', updateLyricVisibility, { signal });
  updateLyricVisibility();

  const mainAlert = document.getElementById('nav-perf-alert');
  const mainAlertText = document.getElementById('perf-alert-text');
  const mainBar = document.getElementById('countdown-circle-bar');
  const mobAlert = document.getElementById('mobile-drawer-alert');
  const mobAlertText = document.getElementById('mobile-alert-text-display');
  const mobBar = document.getElementById('mobile-countdown-bar');

  if (mainAlert && mobAlert) {
    const syncAlertState = () => {
      const style = window.getComputedStyle(mainAlert);
      const isVisible = (parseFloat(style.opacity || '0') > 0.01 && style.visibility !== 'hidden') || mainAlert.classList.contains('active');
      mobAlert.classList.toggle('active', isVisible);
      if (mainAlertText && mobAlertText) mobAlertText.innerText = mainAlertText.innerText;
      mobAlert.classList.toggle('is-red-warning', mainAlert.classList.contains('is-red-warning'));
      if (mainBar && mobBar) mobBar.style.strokeDashoffset = mainBar.style.strokeDashoffset;
    };

    const observer = new MutationObserver(syncAlertState);
    observer.observe(mainAlert, { attributes: true, attributeFilter: ['style', 'class'] });
    if (mainAlertText) observer.observe(mainAlertText, { childList: true, characterData: true, subtree: true });
    if (mainBar) observer.observe(mainBar, { attributes: true, attributeFilter: ['style'] });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
}
