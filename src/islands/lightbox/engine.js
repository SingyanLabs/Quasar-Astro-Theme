// 灯箱按需引擎（首次点击图片或触发 openLightbox 时动态加载样式、GSAP 与 ExifReader）
import { loadGsap } from '../../core/island-scheduler.js';

let initialized = false;
let currentGallery = [];
let activeIndex = 0;
let isOpen = false;
let isSwitching = false;
let loadToken = 0;
let activeOriginEl = null;
let touchStartX = 0;
let touchStartY = 0;
let exifModulePromise = null;

const isDegradedMode = () => document.documentElement.classList.contains('perf-degraded');

const calculateFitDimension = (imgEl, containerEl) => {
  const rect = containerEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const naturalW = imgEl.naturalWidth || rect.width;
  const naturalH = imgEl.naturalHeight || rect.height;
  const containerRatio = rect.width / rect.height;
  const imgRatio = naturalW / naturalH;
  const fitW = imgRatio > containerRatio ? rect.width : rect.height * imgRatio;
  const fitH = imgRatio > containerRatio ? rect.width / imgRatio : rect.height;
  return { fitW, fitH, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
};

const resolveOriginElement = (index, originHint) => {
  const lastClicked = window.__quasarLastLbTarget;
  if (originHint && originHint.nodeType === 1 && !originHint.closest('#lightbox')) {
    return originHint.closest('img, .media-box, [data-src]') || originHint;
  }
  if (lastClicked && lastClicked.nodeType === 1 && document.body.contains(lastClicked)) {
    const grid = lastClicked.closest('.detail-media-grid, .media-grid, .detail-card, .gallery-grid, .masonry-item-card, [data-gallery]');
    if (grid) {
      const rawItems = Array.from(grid.querySelectorAll('.media-box, img, [data-src]'));
      const uniqueItems = rawItems.filter((el) => !rawItems.some((p) => p !== el && p.contains(el)));
      if (uniqueItems[index]) return uniqueItems[index];
    }
    return lastClicked.closest('img, .media-box, [data-src]') || lastClicked;
  }
  return null;
};

const setHdStatus = (mode) => {
  const pill = document.getElementById('lb-hd-status');
  const text = document.getElementById('lb-hd-status-text');
  if (!pill) return;
  if (mode === 'hidden') {
    pill.style.display = 'none';
    pill.classList.remove('is-loading', 'is-done');
    return;
  }
  pill.style.display = 'inline-flex';
  if (mode === 'loading') {
    pill.classList.remove('is-done');
    pill.classList.add('is-loading');
    if (text) text.textContent = '高清加载中';
  } else if (mode === 'done') {
    pill.classList.remove('is-loading');
    // 强制重排以确保画圈打钩动画每次从头完整播放
    void pill.offsetWidth;
    pill.classList.add('is-done');
    if (text) text.textContent = '高清已就绪';
  }
};

const formatAlbumFooterTitle = (item, imgEl = null, softwareOrVendor = '') => {
  const w = item?.width || imgEl?.naturalWidth || 0;
  const h = item?.height || imgEl?.naturalHeight || 0;
  const parts = [];
  if (w && h) parts.push(`宽 ${w} px × 高 ${h} px`);
  if (softwareOrVendor) parts.push(softwareOrVendor);
  if (!parts.length) parts.push(item?.type === 'video' ? '视频' : '高清原图');
  return parts.join('  ·  ');
};

const parseAndShowExif = async (imgUrl, item = null, imgEl = null, token = loadToken) => {
  const exifContainer = document.getElementById('lightbox-exif');
  const exifCamera = document.getElementById('exif-camera');
  const exifParam = document.getElementById('exif-param');
  const footerTitle = document.getElementById('footer-title');
  const isAlbum = Boolean(item?.isAlbum || window.location.pathname.replace(/\/$/, '') === '/albums');

  if (!exifContainer) return;
  if (exifCamera) exifCamera.textContent = '';
  if (exifParam) exifParam.textContent = '';

  const candidateUrl = imgUrl || item?.exifSrc || '';
  if (!candidateUrl || candidateUrl.startsWith('data:image/svg')) {
    exifContainer.style.display = 'none';
    return;
  }

  const readTagsFromSource = async (ExifReader, source) => {
    if (!source) return null;
    if (source.startsWith('data:')) {
      const commaIdx = source.indexOf(',');
      if (commaIdx === -1) return null;
      const bin = atob(source.slice(commaIdx + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return ExifReader.load(bytes.buffer);
    }
    return ExifReader.load(source, { async: true });
  };

  try {
    if (!exifModulePromise) exifModulePromise = import('exifreader');
    const ExifReader = (await exifModulePromise).default || (await exifModulePromise);

    let tags = null;
    try {
      tags = await readTagsFromSource(ExifReader, candidateUrl);
    } catch {}

    const hasUsefulExif = (t) =>
      Boolean(t && (t.Make?.description || t.Model?.description || t.FocalLength || t.FNumber || t.ExposureTime || t.ISOSpeedRatings || t.ISO));

    // 若经过 /cdn-cgi/image/ 或缓存副本未能读到 EXIF，自动回退读取原始 R2 图片 EXIF
    if (!hasUsefulExif(tags)) {
      const fallbackExifUrl =
        (item?.exifSrc && item.exifSrc !== candidateUrl ? item.exifSrc : '') ||
        (candidateUrl.includes('/cdn-cgi/image/') ? candidateUrl.replace(/\/cdn-cgi\/image\/[^/]+\//, '/') : '');
      if (fallbackExifUrl) {
        try {
          const fallbackTags = await readTagsFromSource(ExifReader, fallbackExifUrl);
          if (hasUsefulExif(fallbackTags)) tags = fallbackTags;
        } catch {}
      }
    }

    if (token !== loadToken || !tags) {
      if (token === loadToken) exifContainer.style.display = 'none';
      return;
    }

    const make = (tags.Make?.description || '').trim();
    const model = (tags.Model?.description || '').trim();
    const software = (tags.Software?.description || '').trim();
    let camera = model;
    if (make && model && !model.toLowerCase().includes(make.toLowerCase())) camera = `${make} ${model}`;

    // 相册页底栏标题展示 Pixel 像素尺寸与 Software / 厂商信息
    if (isAlbum && footerTitle) {
      const exifW = Number(tags['Image Width']?.value || tags.PixelXDimension?.value || 0);
      const exifH = Number(tags['Image Height']?.value || tags.PixelYDimension?.value || 0);
      const enriched = {
        ...item,
        width: item?.width || exifW || imgEl?.naturalWidth || 0,
        height: item?.height || exifH || imgEl?.naturalHeight || 0,
      };
      const vendorLabel = software || make || '';
      footerTitle.textContent = formatAlbumFooterTitle(enriched, imgEl, vendorLabel);
    }

    const params = [
      tags.FocalLength ? `${tags.FocalLength.description}mm` : '',
      tags.FNumber ? `f/${tags.FNumber.description}` : '',
      tags.ExposureTime ? `${tags.ExposureTime.description}s` : '',
      tags.ISOSpeedRatings || tags.ISO ? `ISO ${tags.ISOSpeedRatings?.description || tags.ISO?.description}` : '',
    ].filter(Boolean).join('  ');

    if (camera || params) {
      if (camera && exifCamera) exifCamera.textContent = `📷 ${camera}`;
      if (params && exifParam) exifParam.textContent = `⚙️ ${params}`;
      exifContainer.style.display = 'flex';
    } else {
      exifContainer.style.display = 'none';
    }
  } catch {
    exifContainer.style.display = 'none';
  }
};

const injectVideo = (item) => {
  const containerEl = document.getElementById('media-frame-container');
  const lbLoader = document.getElementById('lb-loader');
  if (!containerEl || !item.videoSrc) return;
  if (containerEl.querySelector('video')) return;

  const video = document.createElement('video');
  video.className = 'lightbox-layer';
  video.controls = true;
  video.autoplay = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (item.previewSrc) video.poster = item.previewSrc;
  video.style.zIndex = '3';

  const hideLoader = () => {
    if (lbLoader) lbLoader.style.display = 'none';
  };
  video.addEventListener('loadeddata', hideLoader, { once: true });
  video.addEventListener('canplay', hideLoader, { once: true });
  video.addEventListener('playing', hideLoader, { once: true });

  video.onerror = () => {
    if (item.fallbackVideoSrc && video.dataset.fallbackApplied !== 'true') {
      video.dataset.fallbackApplied = 'true';
      video.src = item.fallbackVideoSrc;
      video.load();
      video.play().catch(() => {});
    }
  };

  video.src = item.videoSrc;
  containerEl.appendChild(video);
  video.play().catch(() => {});
};

async function renderLightboxIndex(index, direction = 'next', originElHint = null) {
  if (!currentGallery.length) return;
  const { gsap } = await loadGsap(false);

  loadToken++;
  const currentToken = loadToken;

  const lightbox = document.getElementById('lightbox');
  const lbBaseImg = document.getElementById('lb-base-img');
  const lbTempImg = document.getElementById('lb-temp-img');
  const lbLoader = document.getElementById('lb-loader');
  const lbErrorTip = document.getElementById('lb-error-tip');
  const containerEl = document.getElementById('media-frame-container');
  const lbIndex = document.getElementById('lightbox-index');
  const lbDate = document.getElementById('lightbox-date');
  const lbLocation = document.getElementById('lightbox-location');
  const footerLink = document.getElementById('footer-link');
  const footerTitle = document.getElementById('footer-title');
  const closeBtn = document.getElementById('lightbox-close-btn');

  if (!lightbox || !lbBaseImg || !lbTempImg || !containerEl) return;
  if (isOpen && index === activeIndex && !isSwitching) return;

  const isNewOpen = !isOpen;
  activeIndex = index;
  const item = currentGallery[index];
  const highResUrl = typeof item === 'string' ? item : item.src;
  const previewUrl = (typeof item === 'object' && item.previewSrc) ? item.previewSrc : highResUrl;
  const isDegraded = isDegradedMode();

  containerEl.querySelectorAll('video').forEach((v) => v.remove());
  activeOriginEl = resolveOriginElement(index, originElHint);
  let preOriginRect = null;
  if (activeOriginEl?.getBoundingClientRect) {
    const r = activeOriginEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      preOriginRect = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, width: r.width, height: r.height };
    }
  }

  if (lbErrorTip) lbErrorTip.style.display = 'none';
  if (lbIndex) lbIndex.innerText = `#${index + 1} / ${currentGallery.length}`;
  if (lbDate) lbDate.innerText = item.date || '';
  if (lbLocation) {
    if (item.location) {
      lbLocation.innerText = `📍 ${item.location}`;
      lbLocation.style.display = 'inline-block';
    } else {
      lbLocation.style.display = 'none';
    }
  }
  const isAlbumPage = Boolean(item?.isAlbum || window.location.pathname.replace(/\/$/, '') === '/albums');
  if (footerTitle) {
    footerTitle.innerText = isAlbumPage ? formatAlbumFooterTitle(item) : (item.title || '');
  }
  setHdStatus('hidden');
  if (footerLink) footerLink.href = item.videoSrc || highResUrl;

  const applyDimensions = (imgEl) => {
    const fitData = calculateFitDimension(imgEl, containerEl);
    if (fitData) {
      imgEl.style.width = `${fitData.fitW}px`;
      imgEl.style.height = `${fitData.fitH}px`;
    }
    return fitData;
  };

  // 无闪烁高清替换：先离屏完整解码 GPU 纹理，再用叠层柔化覆盖后静默换底，杜绝黑帧与尺寸跳变
  const upgradeToHighResSeamless = async (targetBaseImg, overlayImg, url, token, onDone) => {
    setHdStatus('loading');
    try {
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = url;
      if (typeof pre.decode === 'function') {
        await pre.decode();
      } else {
        await new Promise((resolve, reject) => {
          pre.onload = resolve;
          pre.onerror = reject;
        });
      }
      if (loadToken !== token) return;

      // 等待入场飞入或切图动画完全结束后再静默替换
      while (isSwitching && loadToken === token) {
        await new Promise((r) => setTimeout(r, 32));
      }
      if (loadToken !== token) return;

      targetBaseImg.onload = null;
      targetBaseImg.onerror = null;

      // 用预解码高清图覆盖在 overlayImg 上淡入，底图全程不消失
      overlayImg.onload = null;
      overlayImg.onerror = null;
      overlayImg.src = url;
      if (typeof overlayImg.decode === 'function') {
        await overlayImg.decode().catch(() => {});
      }
      if (loadToken !== token) return;

      // 严格锁定与底图完全一致的像素尺寸，彻底杜绝高清替换时的 1px 抖动与闪跳
      overlayImg.style.width = targetBaseImg.style.width;
      overlayImg.style.height = targetBaseImg.style.height;

      targetBaseImg.style.zIndex = '1';
      overlayImg.style.zIndex = '2';
      overlayImg.style.display = 'block';
      overlayImg.classList.remove('opacity-hidden');

      if (gsap && !isDegraded) {
        gsap.set(overlayImg, { x: 0, y: 0, scale: 1, opacity: 0, force3D: true });
        await new Promise((resolve) => {
          gsap.to(overlayImg, { opacity: 1, duration: 0.18, ease: 'power2.out', onComplete: resolve });
        });
      } else {
        overlayImg.style.opacity = '1';
      }
      if (loadToken !== token) return;

      // 高清层已完全覆盖，静默替换底层 src 并等待浏览器真实合成两帧后再撤除叠层（零闪烁）
      targetBaseImg.src = url;
      if (typeof targetBaseImg.decode === 'function') {
        await targetBaseImg.decode().catch(() => {});
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (loadToken !== token) return;

      overlayImg.style.display = 'none';
      overlayImg.style.opacity = '0';
      overlayImg.style.zIndex = '';
      overlayImg.classList.add('opacity-hidden');
      overlayImg.src = '';

      setHdStatus('done');
      if (onDone) onDone();
    } catch {
      setHdStatus('hidden');
    }
  };

  if (isNewOpen) {
    isOpen = true;
    isSwitching = true;
    document.documentElement.classList.add('lightbox-open');
    document.body.classList.add('lightbox-open');
    lightbox.classList.add('active');
    lightbox.setAttribute('aria-hidden', 'false');
    lightbox.removeAttribute('inert');
    closeBtn?.focus();

    if (gsap) {
      gsap.killTweensOf([lbBaseImg, lbTempImg, '.lightbox-content', '.lightbox-backdrop']);
      gsap.set([lbBaseImg, lbTempImg, '.lightbox-content', '.lightbox-backdrop'], { clearProps: 'all' });
      gsap.set(lbTempImg, { display: 'none', opacity: 0 });
    }

    lbBaseImg.style.display = 'block';
    lbTempImg.style.display = 'none';
    lbBaseImg.className = 'lightbox-layer opacity-hidden';
    if (lbLoader) lbLoader.style.display = 'none';

    let hasAnimated = false;
    const startFlyIn = () => {
      if (hasAnimated || loadToken !== currentToken) return;
      hasAnimated = true;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (loadToken !== currentToken) return;
          if (lbLoader) lbLoader.style.display = 'none';
          if (lbErrorTip) lbErrorTip.style.display = 'none';

          const fitData = applyDimensions(lbBaseImg);
          lbBaseImg.style.display = 'block';
          lbBaseImg.classList.remove('opacity-hidden');

          if (gsap && !isDegraded && fitData && preOriginRect) {
            const deltaX = preOriginRect.cx - fitData.cx;
            const deltaY = preOriginRect.cy - fitData.cy;
            const scale = preOriginRect.height / fitData.fitH;
            gsap.set(lbBaseImg, { x: deltaX, y: deltaY, scale, opacity: 1, transformOrigin: '50% 50%', force3D: true });
            gsap.fromTo('.lightbox-content', { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'power2.out', force3D: true });
            gsap.to(lbBaseImg, {
              x: 0,
              y: 0,
              scale: 1,
              duration: 0.38,
              ease: 'power3.out',
              force3D: true,
              onComplete: () => {
                if (loadToken === currentToken) {
                  isSwitching = false;
                  if (item.videoSrc) injectVideo(item);
                }
              },
            });
          } else {
            lbBaseImg.style.opacity = '1';
            if (gsap && !isDegraded) {
              gsap.fromTo('.lightbox-content', { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'power2.out', force3D: true });
              gsap.fromTo(
                lbBaseImg,
                { scale: 0.88, opacity: 0, x: 0, y: 0 },
                {
                  scale: 1,
                  opacity: 1,
                  duration: 0.35,
                  ease: 'power3.out',
                  force3D: true,
                  onComplete: () => {
                    if (loadToken === currentToken) {
                      isSwitching = false;
                      if (item.videoSrc) injectVideo(item);
                    }
                  },
                }
              );
            } else {
              isSwitching = false;
              if (item.videoSrc) injectVideo(item);
            }
          }
        });
      });
    };

    const handleImageError = () => {
      if (hasAnimated || loadToken !== currentToken) return;
      hasAnimated = true;
      if (lbLoader) lbLoader.style.display = 'none';
      lbBaseImg.style.display = 'none';
      if (lbErrorTip) lbErrorTip.style.display = 'flex';
      if (footerTitle) footerTitle.innerText = item.title || '资源加载失败，可尝试在新标签页打开';
      if (gsap && !isDegraded) gsap.fromTo('.lightbox-content', { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power2.out', force3D: true });
      isSwitching = false;
    };

    lbBaseImg.onload = startFlyIn;
    lbBaseImg.onerror = handleImageError;
    lbBaseImg.src = previewUrl;
    if (lbBaseImg.complete) {
      if (lbBaseImg.naturalWidth === 0) handleImageError();
      else startFlyIn();
    } else if (lbLoader) {
      lbLoader.style.display = 'block';
    }

    if (highResUrl !== previewUrl) {
      upgradeToHighResSeamless(lbBaseImg, lbTempImg, highResUrl, currentToken, () => {
        parseAndShowExif(highResUrl, item, lbBaseImg, currentToken);
      });
    } else {
      parseAndShowExif(highResUrl, item, lbBaseImg, currentToken);
    }
  } else {
    isSwitching = true;
    if (lbLoader) lbLoader.style.display = 'block';

    const currentImg = lbBaseImg;
    const nextImg = lbTempImg;
    const exitX = direction === 'next' ? -window.innerWidth : window.innerWidth;
    const enterX = direction === 'next' ? window.innerWidth : -window.innerWidth;
    if (gsap) gsap.killTweensOf([currentImg, nextImg]);

    let loadFinished = false;
    const finalizeUpgrade = () => {
      if (highResUrl !== previewUrl) {
        upgradeToHighResSeamless(currentImg, nextImg, highResUrl, currentToken, () => {
          parseAndShowExif(highResUrl, item, lbBaseImg, currentToken);
          if (item.videoSrc) injectVideo(item);
        });
      } else {
        parseAndShowExif(highResUrl, item, lbBaseImg, currentToken);
        if (item.videoSrc) injectVideo(item);
      }
    };

    const handleSwitchLoad = () => {
      if (loadFinished || loadToken !== currentToken) return;
      loadFinished = true;
      if (lbLoader) lbLoader.style.display = 'none';
      if (lbErrorTip) lbErrorTip.style.display = 'none';

      applyDimensions(nextImg);
      nextImg.style.display = 'block';
      nextImg.classList.remove('opacity-hidden');

      if (gsap && !isDegraded) {
        gsap.set(nextImg, { x: enterX, opacity: 0.6, display: 'block', scale: 1, force3D: true });
        gsap.set(currentImg, { x: 0, opacity: 1, scale: 1, force3D: true });
        const tl = gsap.timeline({
          onComplete: () => {
            if (loadToken !== currentToken) return;
            const finishSwap = () => {
              if (loadToken !== currentToken) return;
              applyDimensions(currentImg);
              currentImg.style.display = 'block';
              currentImg.classList.remove('opacity-hidden');
              gsap.set(currentImg, { x: 0, opacity: 1, scale: 1, force3D: true });
              gsap.set(nextImg, { x: 0, opacity: 0, display: 'none', force3D: true });
              nextImg.classList.add('opacity-hidden');
              nextImg.src = '';
              isSwitching = false;
              finalizeUpgrade();
            };
            currentImg.onload = null;
            currentImg.onerror = null;
            currentImg.src = nextImg.src;
            if (typeof currentImg.decode === 'function') {
              currentImg.decode().then(finishSwap, finishSwap);
            } else {
              finishSwap();
            }
          },
        });
        tl.to(currentImg, { x: exitX, opacity: 0, duration: 0.32, ease: 'power3.out', force3D: true }, 0);
        tl.to(nextImg, { x: 0, opacity: 1, duration: 0.32, ease: 'power3.out', force3D: true }, 0);
      } else {
        currentImg.src = previewUrl;
        applyDimensions(currentImg);
        currentImg.style.display = 'block';
        currentImg.style.opacity = '1';
        currentImg.classList.remove('opacity-hidden');
        nextImg.style.display = 'none';
        nextImg.src = '';
        isSwitching = false;
        finalizeUpgrade();
      }
    };

    const handleSwitchError = () => {
      if (loadFinished || loadToken !== currentToken) return;
      loadFinished = true;
      if (lbLoader) lbLoader.style.display = 'none';
      currentImg.style.display = 'none';
      nextImg.style.display = 'none';
      if (lbErrorTip) lbErrorTip.style.display = 'flex';
      if (footerTitle) footerTitle.innerText = item.title || '资源加载失败，可尝试在新标签页打开';
      isSwitching = false;
    };

    nextImg.onload = handleSwitchLoad;
    nextImg.onerror = handleSwitchError;
    nextImg.src = previewUrl;
    if (nextImg.complete) {
      if (nextImg.naturalWidth > 0) handleSwitchLoad();
      else handleSwitchError();
    }
  }
}

export function closeLightbox() {
  if (!isOpen) return;
  loadToken++;
  setHdStatus('hidden');

  const lightbox = document.getElementById('lightbox');
  const lbBaseImg = document.getElementById('lb-base-img');
  const lbTempImg = document.getElementById('lb-temp-img');
  const containerEl = document.getElementById('media-frame-container');
  const lbLoader = document.getElementById('lb-loader');
  const lbErrorTip = document.getElementById('lb-error-tip');
  const exifContainer = document.getElementById('lightbox-exif');
  const backdrop = document.getElementById('lightbox-close-area');
  if (!lightbox) return;

  isOpen = false;
  isSwitching = false;
  containerEl?.querySelectorAll('video').forEach((v) => v.remove());

  let closingOriginRect = null;
  if (currentGallery[activeIndex]) {
    const targetEl = resolveOriginElement(activeIndex, null);
    if (targetEl?.getBoundingClientRect) {
      const r = targetEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        closingOriginRect = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, width: r.width, height: r.height };
      }
    }
  }

  const fitData = lbBaseImg && containerEl ? calculateFitDimension(lbBaseImg, containerEl) : null;
  const gsap = window.gsap;

  const doClose = () => {
    lightbox.classList.remove('active');
    lightbox.setAttribute('aria-hidden', 'true');
    lightbox.setAttribute('inert', '');
    document.documentElement.classList.remove('lightbox-open');
    document.body.classList.remove('lightbox-open');

    if (lbBaseImg) {
      lbBaseImg.src = '';
      lbBaseImg.style.width = '';
      lbBaseImg.style.height = '';
      lbBaseImg.style.transform = '';
      lbBaseImg.style.display = 'block';
    }
    if (lbTempImg) {
      lbTempImg.src = '';
      lbTempImg.style.width = '';
      lbTempImg.style.height = '';
      lbTempImg.style.transform = '';
      lbTempImg.style.display = 'none';
    }
    if (gsap) {
      gsap.killTweensOf([lbBaseImg, lbTempImg, '.lightbox-content', '.lightbox-backdrop']);
      requestAnimationFrame(() => {
        if (!isOpen) {
          gsap.set([lbBaseImg, lbTempImg, '.lightbox-content', '.lightbox-backdrop'], { clearProps: 'all' });
        }
      });
    }
    if (lbLoader) lbLoader.style.display = 'none';
    if (lbErrorTip) lbErrorTip.style.display = 'none';
    if (exifContainer) exifContainer.style.display = 'none';
    if (backdrop) backdrop.style.opacity = '';
  };

  if (gsap && !isDegradedMode() && lbBaseImg && fitData && closingOriginRect) {
    const deltaX = closingOriginRect.cx - fitData.cx;
    const deltaY = closingOriginRect.cy - fitData.cy;
    const scale = closingOriginRect.height / fitData.fitH;
    gsap.to(lbBaseImg, { x: deltaX, y: deltaY, scale, opacity: 0, duration: 0.32, ease: 'power2.inOut', force3D: true });
    gsap.to('.lightbox-content', { opacity: 0, duration: 0.25, ease: 'power2.in' });
    gsap.to('.lightbox-backdrop', { opacity: 0, duration: 0.32, ease: 'power2.inOut', onComplete: doClose });
  } else {
    doClose();
  }
}

function bindLightboxDom() {
  const closeBtn = document.getElementById('lightbox-close-btn');
  const closeArea = document.getElementById('lightbox-close-area');
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const contentEl = document.querySelector('.lightbox-content');

  if (closeBtn) closeBtn.onclick = closeLightbox;
  if (closeArea) closeArea.onclick = closeLightbox;
  if (prevBtn) prevBtn.onclick = () => { if (activeIndex > 0) renderLightboxIndex(activeIndex - 1, 'prev'); };
  if (nextBtn) nextBtn.onclick = () => { if (activeIndex < currentGallery.length - 1) renderLightboxIndex(activeIndex + 1, 'next'); };

  if (contentEl && contentEl.dataset.touchBound !== 'true') {
    contentEl.dataset.touchBound = 'true';
    contentEl.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });
    contentEl.addEventListener('touchend', (e) => {
      if (e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && activeIndex < currentGallery.length - 1) renderLightboxIndex(activeIndex + 1, 'next');
        else if (dx > 0 && activeIndex > 0) renderLightboxIndex(activeIndex - 1, 'prev');
      } else if (dy > 100 && Math.abs(dy) > Math.abs(dx) * 1.5) {
        closeLightbox();
      }
    }, { passive: true });
  }
}

export function openLightboxEngine(images, index = 0, meta = {}, originEl = null) {
  if (!initialized) {
    initialized = true;
    document.addEventListener('keydown', (e) => {
      const lightbox = document.getElementById('lightbox');
      if (!lightbox?.classList.contains('active')) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft' && activeIndex > 0) renderLightboxIndex(activeIndex - 1, 'prev');
      if (e.key === 'ArrowRight' && activeIndex < currentGallery.length - 1) renderLightboxIndex(activeIndex + 1, 'next');
    });
    document.addEventListener('astro:page-load', bindLightboxDom);
    document.addEventListener('astro:before-swap', closeLightbox);
  }
  bindLightboxDom();

  if (!images || !images.length) return;
  currentGallery = images.map((img) => {
    if (typeof img === 'string') {
      return { src: img, previewSrc: img, date: meta.date || '', location: meta.location || '', title: meta.title || '' };
    }
    return { ...img, previewSrc: img.previewSrc || img.thumbUrl || img.previewUrl || img.src };
  });
  renderLightboxIndex(index, 'next', originEl);
}
