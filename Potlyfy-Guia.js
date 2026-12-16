// Potlyfy Desktop — Barra Lateral (capas reais persistentes + redimensionamento horizontal)
(() => {
  'use strict';
  if (location.hostname !== 'music.youtube.com' || window.top !== window) return;
  if (window.__potlyfyGuideLoaded) return;
  window.__potlyfyGuideLoaded = true;

  const WIDTH_KEY = 'potlyfy.guideWidth';
  const CACHE_KEY = 'potlyfy.sidebar.art.v2';
  const OLD_CACHE_KEY = 'potlyfy.sidebar.art.v1';

  const covers = new Map();
  const attempts = new Map();
  const pending = new Set();
  const queue = [];
  let activeFetches = 0;
  let cacheTimer = 0;
  let preferredWidth = Number(localStorage.getItem(WIDTH_KEY)) || 286;

  function isValidCoverUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const parsed = new URL(url, location.href);
      if (parsed.protocol !== 'https:') return false;
      if (!/(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|youtube\.com)$/.test(parsed.hostname)) return false;
      // Ignora ícones/logos genéricos do YouTube Music
      if (/favicon|logo|youtube_music|default_avatar|transparent/i.test(parsed.pathname)) return false;
      return true;
    } catch {
      return false;
    }
  }

  function remember(id, url) {
    if (!id || !isValidCoverUrl(url)) return;
    const normalized = new URL(url, location.href).href;
    if (covers.get(id) === normalized) return;
    covers.set(id, normalized);
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify([...covers].slice(-180)));
      } catch { /* ignora quota */ }
    }, 400);
  }

  // Carrega cache persistente imediatamente (migra também v1 se existir)
  for (const k of [OLD_CACHE_KEY, CACHE_KEY]) {
    try {
      const list = JSON.parse(localStorage.getItem(k) || '[]');
      if (Array.isArray(list)) {
        for (const [id, url] of list) remember(id, url);
      }
    } catch { /* ignora cache inválido */ }
  }

  let lastAppliedWidth = -1;
  // ===== Redimensionamento Horizontal da Barra Lateral =====
  function applyGuideWidth(app, grip, width, force = false) {
    const limit = Math.min(460, Math.floor(window.innerWidth * 0.38));
    const actual = Math.max(220, Math.min(limit, Math.round(width)));
    if (!force && actual === lastAppliedWidth) return actual;
    lastAppliedWidth = actual;
    document.documentElement.style.setProperty('--potly-guide-width', actual + 'px');
    app.style.setProperty('--potly-guide-width', actual + 'px');
    app.style.setProperty('--ytmusic-guide-width', actual + 'px');
    const drawer = app.querySelector('#guide');
    if (drawer) drawer.style.setProperty('--app-drawer-width', actual + 'px');
    if (grip) {
      grip.setAttribute('aria-valuemax', String(Math.max(220, limit)));
      grip.setAttribute('aria-valuenow', String(actual));
    }
    return actual;
  }

  function installGrip(app, guide) {
    let grip = guide.querySelector('#potly-grip');
    if (!grip) {
      grip = document.createElement('div');
      grip.id = 'potly-grip';
      grip.tabIndex = 0;
      grip.title = 'Arraste para ajustar a largura. Dois cliques restauram o padrão.';
      grip.setAttribute('role', 'separator');
      grip.setAttribute('aria-label', 'Largura da biblioteca');
      grip.setAttribute('aria-orientation', 'vertical');
      grip.setAttribute('aria-valuemin', '220');

      const saveWidth = () => localStorage.setItem(WIDTH_KEY, String(preferredWidth));
      const setWidth = w => { preferredWidth = applyGuideWidth(app, grip, w); };

      grip.onpointerdown = event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        document.documentElement.setAttribute('data-potly-resizing', '');
        grip.setPointerCapture(event.pointerId);
      };
      grip.onpointermove = event => {
        if (!grip.hasPointerCapture(event.pointerId)) return;
        setWidth(event.clientX + 12);
      };
      grip.onlostpointercapture = () => {
        document.documentElement.removeAttribute('data-potly-resizing');
        saveWidth();
      };
      grip.ondblclick = () => {
        setWidth(286);
        saveWidth();
      };
      grip.onkeydown = event => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const cur = Number(grip.getAttribute('aria-valuenow')) || preferredWidth;
        const map = { ArrowRight: cur + 14, ArrowLeft: cur - 14, Home: 220, End: 460 };
        setWidth(map[event.key]);
        saveWidth();
      };

      guide.append(grip);

      const ro = new ResizeObserver(() => {
        if (!grip.isConnected) ro.disconnect();
        else applyGuideWidth(app, grip, preferredWidth);
      });
      ro.observe(document.documentElement);
    }

    app.setAttribute('data-potly-dock', '');
    applyGuideWidth(app, grip, preferredWidth);
  }

  // ===== Extração & Persistência das Capas Reais das Playlists =====
  function extractPlaylistId(node) {
    const data = node.data || node.__data?.data || {};
    const endpoint = data.navigationEndpoint || data.title?.runs?.[0]?.navigationEndpoint;
    const browse = endpoint?.browseEndpoint?.browseId;
    if (browse?.startsWith('VL')) return browse.slice(2);
    if (browse?.startsWith('MPRE')) return browse;
    if (browse === 'LM' || browse === 'SE') return browse;
    const href = node.querySelector('a[href*="list="]')?.href;
    return (
      data.playlistId ||
      data.mouseOverButton?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
      (href && new URL(href).searchParams.get('list')) ||
      ''
    );
  }

  function decodeEscapedHexJson(raw) {
    try {
      const unescaped = raw.replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      return JSON.parse(unescaped);
    } catch {
      return null;
    }
  }

  async function lookupPlaylistArt(id) {
    const response = await fetch('/playlist?list=' + encodeURIComponent(id), {
      mode: 'same-origin',
      credentials: 'include',
      signal: AbortSignal.timeout(9000)
    });
    if (!response.ok || covers.has(id)) return;
    const html = await response.text();

    // 1. Tenta og:image / twitter:image (descartando logos genéricos)
    const metaTag = html.match(/<meta\b[^>]*(?:og:image|twitter:image)[^>]*>/i)?.[0];
    const metaUrl = metaTag?.match(/content=["']([^"']+)["']/i)?.[1]?.replaceAll('&amp;', '&');
    if (isValidCoverUrl(metaUrl)) {
      remember(id, metaUrl);
      return;
    }

    // 2. Tenta ytInitialData (tanto JSON puro quanto string escapada \x7b...)
    let parsed = null;
    const escapedMatch = html.match(/ytInitialData['"]?\s*,\s*data:\s*'([^']+)'/);
    if (escapedMatch) parsed = decodeEscapedHexJson(escapedMatch[1]);
    if (!parsed) {
      const rawMatch = html.match(/(?:var )?ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
      if (rawMatch) {
        try { parsed = JSON.parse(rawMatch[1]); } catch { /* ignora */ }
      }
    }
    if (parsed) {
      const header =
        parsed.header?.musicDetailHeaderRenderer ||
        parsed.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
          ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer;
      const thumbs =
        header?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
        header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      if (thumbs?.length) {
        remember(id, thumbs.at(-1).url);
        return;
      }
    }

    // 3. Fallback direto por URL de thumbnail de playlist presente no HTML
    const directThumb = html.match(/https:\/\/(?:i\.ytimg\.com\/pl_c|yt3\.googleusercontent\.com|lh3\.googleusercontent\.com)\/[^"'\\\s<>]+/i)?.[0];
    if (directThumb) remember(id, directThumb.replace(/\\u0026/g, '&'));
  }

  function drainQueue() {
    while (activeFetches < 2 && queue.length) {
      const id = queue.shift();
      if (covers.has(id)) {
        pending.delete(id);
        continue;
      }
      const tries = (attempts.get(id) || 0) + 1;
      attempts.set(id, tries);
      activeFetches++;
      lookupPlaylistArt(id)
        .catch(() => {})
        .finally(() => {
          activeFetches--;
          if (covers.has(id)) {
            pending.delete(id);
            schedule();
          } else {
            setTimeout(() => {
              pending.delete(id);
              schedule();
            }, 3500 * tries);
          }
          drainQueue();
        });
    }
  }

  function createLikedBadge() {
    const badge = document.createElement('div');
    badge.className = 'potly-art-liked';
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
    return badge;
  }

  function update() {
    const app = document.querySelector('ytmusic-app');
    if (!app) return;

    const isHome = location.pathname === '/';
    if (app.hasAttribute('data-potly-home') !== isHome) {
      app.toggleAttribute('data-potly-home', isHome);
    }
    const guide = app.querySelector('#guide-wrapper');
    if (!guide) return;

    installGrip(app, guide);

    // Só colhe capas da página quando estamos na Home/Biblioteca ou na capa principal da playlist aberta (evita varrer 200+ faixas!)
    if (location.pathname === '/playlist') {
      const id = new URL(location.href).searchParams.get('list');
      if (id && !covers.has(id)) {
        const img = app.querySelector('ytmusic-browse-response:not([hidden]) ytmusic-responsive-header-renderer ytmusic-thumbnail-renderer img');
        if (img?.complete && img.naturalWidth > 0) {
          remember(id, img.currentSrc || img.src);
        }
      }
    } else if (location.pathname === '/' || location.pathname.startsWith('/library')) {
      for (const card of app.querySelectorAll('ytmusic-two-row-item-renderer')) {
        const id = extractPlaylistId(card);
        if (!id || covers.has(id)) continue;
        const img = card.querySelector('img');
        if (img?.complete && img.naturalWidth > 0) {
          remember(id, img.currentSrc || img.src);
        }
      }
    }

    // Aplica capas persistentes em cada playlist da barra lateral
    for (const entry of guide.querySelectorAll('ytmusic-guide-entry-renderer:not([is-primary])')) {
      const item = entry.querySelector('#item') || entry.querySelector('tp-yt-paper-item');
      if (!item) continue;

      const id = extractPlaylistId(entry);
      if (!id || !/^[\w-]{2,120}$/.test(id)) continue;

      // Músicas que gostei (LM): exibe badge One UI de coração se não houver imagem própria
      if (id === 'LM' && !covers.has(id)) {
        if (!item.querySelector('.potly-art-liked') && !item.querySelector('.potly-art')) {
          item.prepend(createLikedBadge());
        }
        continue;
      }

      const dataThumbs = entry.data?.thumbnail?.thumbnails || entry.__data?.data?.thumbnail?.thumbnails;
      if (dataThumbs?.length) remember(id, dataThumbs.at(-1).url);

      let art = item.querySelector('.potly-art');
      if (art && art.dataset.playlist !== id) {
        art.remove();
        art = null;
      }

      if (!covers.has(id)) {
        if (!pending.has(id) && (attempts.get(id) || 0) < 3 && !id.startsWith('MPRE')) {
          pending.add(id);
          queue.push(id);
        }
        continue;
      }

      const url = covers.get(id);
      if (!art) {
        item.querySelector('.potly-art-liked')?.remove();
        art = document.createElement('img');
        art.className = 'potly-art';
        art.dataset.playlist = id;
        art.alt = '';
        art.decoding = 'async';
        art.loading = 'eager';
        art.referrerPolicy = 'no-referrer';
        art.onload = () => { art.hidden = false; };
        art.onerror = () => {
          // Mantém oculto se falhar, mas só invalida cache após 2 falhas para não apagar em oscilação de rede
          const fails = Number(art.dataset.fails || 0) + 1;
          art.dataset.fails = String(fails);
          art.hidden = true;
          if (fails >= 2 && covers.get(id) === art.src) {
            covers.delete(id);
            attempts.delete(id);
            schedule();
          }
        };
        art.src = url;
        art.hidden = !(art.complete && art.naturalWidth > 0);
        item.prepend(art);
      } else {
        if (art.src !== url) {
          art.dataset.fails = '0';
          art.src = url;
        }
        // Corrige bug clássico onde imagem já em cache ficava com hidden=true após reciclagem do Polymer
        if (art.complete && art.naturalWidth > 0 && art.hidden) {
          art.hidden = false;
        }
      }
    }

    drainQueue();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      update();
    }, 220);
  }

  document.addEventListener('yt-navigate-finish', schedule);
  document.addEventListener('load', event => {
    if (event.target?.closest?.('ytmusic-two-row-item-renderer, ytmusic-responsive-header-renderer')) {
      schedule();
    }
  }, true);

  let watchedGuide = null;
  const guideObserver = new MutationObserver(schedule);
  function watchGuide() {
    const guide = document.querySelector('#guide-wrapper');
    if (!guide || guide === watchedGuide) return;
    watchedGuide = guide;
    guideObserver.disconnect();
    guideObserver.observe(guide, { childList: true, subtree: true });
    schedule();
  }

  watchGuide();
  setInterval(() => {
    if (document.hidden) return;
    watchGuide();
    const missing = watchedGuide?.querySelector(
      'ytmusic-guide-entry-renderer:not([is-primary]):not(:has(.potly-art, .potly-art-liked))'
    );
    const hiddenLoaded = watchedGuide?.querySelector('img.potly-art[hidden]');
    if (missing || hiddenLoaded) schedule();
  }, 3000);

  schedule();
})();
