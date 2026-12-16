// Potlyfy Desktop — Motor de Cores Dinâmicas (transição suave de 1,1s, zero CORS)
(() => {
  'use strict';
  if (location.hostname !== 'music.youtube.com' || window.top !== window) return;
  window.stopPotlyfy?.();

  const getRoot = () => document.documentElement;
  const fallback = [215, 85, 55];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let sourceKey = '';
  let animFrame = 0;
  let revision = 0;
  let accent = [...fallback];
  let mirror = [...fallback];
  let nativeId = '';
  let nativeImage = '';
  let observedCover = null;

  function extractPalette(image) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.drawImage(image, 0, 0, 64, 64);
    const pixels = ctx.getImageData(0, 0, 64, 64).data;
    const bins = new Map();

    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const high = Math.max(r, g, b);
      const low = Math.min(r, g, b);
      if (high < 24 || low > 240) continue;

      const sat = high > 0 ? (high - low) / high : 0;
      const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
      const bin = bins.get(key) || { r: 0, g: 0, b: 0, count: 0, weight: 0 };
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bin.count++;
      bin.weight += 0.14 + sat * 2.1 + (high - low) / 140;
      bins.set(key, bin);
    }

    const winner = [...bins.values()].sort((a, b) => b.weight - a.weight)[0];
    if (!winner || !winner.count) return [fallback, fallback];

    const raw = [winner.r / winner.count, winner.g / winner.count, winner.b / winner.count];
    const peak = Math.max(1, ...raw);

    // Acento vibrante e legível para botões, onda, progresso e seleção
    const targetPeak = Math.max(192, Math.min(238, peak));
    const bright = raw.map(v => Math.min(255, (v * targetPeak) / peak));
    const minChannel = Math.min(...bright);
    const lift = Math.max(0, 62 - minChannel);
    const readableAccent = bright.map(v => Math.round(Math.min(255, v + lift * (1 - v / 255))));

    // Cor ambiente (mirror) mais rica e atmosférica para o fundo radial
    const mirrorScale = Math.max(1, 165 / peak);
    const ambientMirror = raw.map(v => Math.round(Math.min(245, v * mirrorScale)));

    return [readableAccent, ambientMirror];
  }

  function transitionColors([nextAccent, nextMirror]) {
    cancelAnimationFrame(animFrame);
    const fromAccent = [...accent];
    const fromMirror = [...mirror];
    const start = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1100;
    let lastPaint = 0;

    function step(now) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      if (t < 1 && lastPaint && now - lastPaint < 40) {
        animFrame = requestAnimationFrame(step);
        return;
      }
      lastPaint = now;
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);
      accent = fromAccent.map((v, i) => Math.round(v + (nextAccent[i] - v) * ease));
      mirror = fromMirror.map((v, i) => Math.round(v + (nextMirror[i] - v) * ease));
      const rEl = getRoot();
      if (rEl) {
        rEl.style.setProperty('--potly-accent', accent.join(', '));
        rEl.style.setProperty('--potly-mirror', mirror.join(', '));
      }
      if (t < 1) animFrame = requestAnimationFrame(step);
    }

    animFrame = requestAnimationFrame(step);
  }

  async function decodeDataOrUrl(src) {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    return extractPalette(img);
  }

  async function readCover(url) {
    if (url.startsWith('data:image/')) {
      return decodeDataOrUrl(url);
    }
    // Primeiro tenta via IPC nativo do processo main (zero bloqueio de CORS)
    if (typeof window.ipcRenderer?.invoke === 'function') {
      try {
        const dataUrl = await window.ipcRenderer.invoke('potlyfy:fetch-art', url);
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
          return await decodeDataOrUrl(dataUrl);
        }
      } catch { /* fallback abaixo */ }
    }
    return decodeDataOrUrl(url);
  }

  async function resolvePalette(urls) {
    for (const url of urls) {
      try {
        return await readCover(url);
      } catch { /* tenta próxima URL */ }
    }
    return [fallback, fallback];
  }

  function collectCoverUrls() {
    const urls = new Set();
    const player = document.querySelector('#movie_player');
    const id = player?.getVideoData?.()?.video_id || '';
    const cover =
      document.querySelector('ytmusic-player-bar img.image, ytmusic-player-bar .middle-controls img') ||
      document.querySelector('ytmusic-player #song-image img');

    if (nativeImage && (!id || id === nativeId)) urls.add(nativeImage);

    const domUrl = cover?.currentSrc || cover?.src;
    if (domUrl && !domUrl.startsWith('data:') && !domUrl.includes('blank')) {
      urls.add(domUrl);
    }

    const thumbs = player?.getPlayerResponse?.()?.videoDetails?.thumbnail?.thumbnails;
    if (Array.isArray(thumbs) && thumbs.length) {
      for (const item of [...thumbs].reverse()) {
        if (item?.url) urls.add(item.url);
      }
    }

    if (id && /^[\w-]{11}$/.test(id)) {
      urls.add('https://i.ytimg.com/vi/' + id + '/hqdefault.jpg');
    }

    return { id, cover, urls: [...urls] };
  }

  const coverObserver = new MutationObserver(() => update());

  function update() {
    const rEl = getRoot();
    if (!rEl) return;
    const media = document.querySelector('#movie_player video, ytmusic-player video, video');
    const paused = Boolean(!media || media.paused || media.ended);
    if (rEl.hasAttribute('data-potly-paused') !== paused) {
      rEl.toggleAttribute('data-potly-paused', paused);
    }

    const { id, cover, urls } = collectCoverUrls();
    if (cover && observedCover !== cover) {
      coverObserver.disconnect();
      coverObserver.observe(cover, { attributes: true, attributeFilter: ['src', 'srcset'] });
      observedCover = cover;
    }

    if (!urls.length) return;
    const key = [id, urls[0]].join('|');
    if (key === sourceKey) return;
    sourceKey = key;

    const ticket = ++revision;
    resolvePalette(urls).then(colors => {
      if (ticket === revision) transitionColors(colors);
    });
  }

  function onArtwork(_, id, imageDataUrl) {
    if (!id || !imageDataUrl?.startsWith('data:image/')) return;
    nativeId = id;
    nativeImage = imageDataUrl;
    sourceKey = '';
    update();
  }

  function onCoverLoad(event) {
    if (event.target?.closest?.('ytmusic-player-bar, #song-image')) update();
  }

  const events = ['play', 'pause', 'loadedmetadata', 'yt-navigate-finish', 'visibilitychange'];
  for (const ev of events) document.addEventListener(ev, update, true);
  document.addEventListener('load', onCoverLoad, true);
  window.ipcRenderer?.on('potlyfy:art', onArtwork);

  const timer = setInterval(() => {
    if (!document.hidden) update();
  }, 2500);

  window.stopPotlyfy = () => {
    revision++;
    coverObserver.disconnect();
    window.ipcRenderer?.off?.('potlyfy:art', onArtwork);
    clearInterval(timer);
    cancelAnimationFrame(animFrame);
    for (const ev of events) document.removeEventListener(ev, update, true);
    document.removeEventListener('load', onCoverLoad, true);
  };

  if (document.body) update();
  else document.addEventListener('DOMContentLoaded', () => update(), { once: true });
})();
