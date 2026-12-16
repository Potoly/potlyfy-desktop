// Potlyfy Desktop — Miniplayer, Liquid Wave (OneUiWaveBarView), Capa/Clipe e Painel de Aparência
(() => {
  'use strict';
  if (location.hostname !== 'music.youtube.com' || window.top !== window) return;
  if (window.__potlyfyPlayerLoaded) return;
  window.__potlyfyPlayerLoaded = true;

  const getRoot = () => document.documentElement;
  const APPEARANCE_KEY = 'potlyfy.appearance.v1';
  const VIEW_KEY = 'potlyfy.mediaView';

  // Foco de teclado vs clique do mouse (impede contorno branco ao clicar na barra de progresso)
  document.addEventListener('pointerdown', () => getRoot()?.removeAttribute('data-potly-keyboard'), true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Tab') getRoot()?.setAttribute('data-potly-keyboard', '');
  }, true);

  // Atalho global Ctrl+Shift+P garantido diretamente no renderer (além do menu Opções)
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      event.stopPropagation();
      toggleAppearancePanel();
    }
  }, true);

  // Clicar na capa alterna play/pause sem abrir tela cheia indesejada
  function handleCoverClick(event) {
    const player = event.target?.closest?.('ytmusic-player');
    if (!player || player.getAttribute('player-ui-state') === 'FULLSCREEN' || document.fullscreenElement) return;
    if (player.getAttribute('player-ui-state') !== 'MINIPLAYER' && !event.target.closest('#song-media-window, #song-image')) return;
    if (event.target.closest('button, a, input, [role="slider"], #potly-view')) return;
    const toggle = document.querySelector('ytmusic-player-bar #play-pause-button');
    if (!toggle) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && event.detail <= 1) toggle.click();
  }
  for (const type of ['tap', 'click', 'dblclick']) {
    document.addEventListener(type, handleCoverClick, true);
  }

  // ===== 1. CONFIGURAÇÕES DE APARÊNCIA =====
  const fields = [
    ['opacity', 'Transparência da barra', 0, 95, 1, 28, '%'],
    ['width', 'Largura da barra', 620, 1440, 10, 880, 'px'],
    ['blur', 'Desfoque do vidro', 0, 28, 1, 14, 'px'],
    ['light', 'Luz ambiente', 0, 5, 0.1, 4, ''],
    ['wave', 'Liquid Wave · altura', 0, 100, 1, 88, '%'],
    ['fps', 'Quadros da onda (FPS)', 15, 60, 15, 60, '']
  ];

  const defaults = Object.fromEntries(fields.map(([name, , , , , value]) => [name, value]));
  defaults.dynamic = true;
  defaults.marquee = true;

  let settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}');
    for (const [name, , min, max] of fields) {
      if (Number.isFinite(saved[name])) {
        settings[name] = Math.min(max, Math.max(min, saved[name]));
      }
    }
    if (typeof saved.dynamic === 'boolean') settings.dynamic = saved.dynamic;
    if (typeof saved.marquee === 'boolean') settings.marquee = saved.marquee;
  } catch { /* volta ao padrão */ }

  let syncPanelInputs = [];

  function applySettings() {
    const rEl = getRoot();
    if (!rEl) return;
    rEl.style.setProperty('--potly-opacity', String(+(1 - settings.opacity / 100).toFixed(3)));
    rEl.style.setProperty('--potly-width', settings.width + 'px');
    rEl.style.setProperty('--potly-light', String(settings.light));
    rEl.style.setProperty('--potly-blur', settings.blur + 'px');
    rEl.toggleAttribute('data-potly-static', !settings.dynamic);
    readTargetAccent();
    updateMarquee();
    wakeWave();
  }

  function saveSettings() {
    applySettings();
    try {
      localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ ...settings, version: 2 }));
    } catch { /* ignora quota */ }
  }

  function ensureAppearancePanel() {
    if (document.getElementById('potly-settings') && document.getElementById('potly-panel')) return;
    document.getElementById('potly-settings')?.remove();
    document.getElementById('potly-panel')?.remove();

    const button = document.createElement('button');
    button.id = 'potly-settings';
    button.type = 'button';
    button.textContent = 'Aparência';
    button.title = 'Aparência do Potlyfy (Ctrl+Shift+P)';

    const dialog = document.createElement('dialog');
    dialog.id = 'potly-panel';
    dialog.setAttribute('aria-label', 'Aparência do Potlyfy');

    const title = document.createElement('h2');
    title.textContent = 'Aparência do Potlyfy';
    dialog.append(title);

    syncPanelInputs = [];
    for (const [name, labelText, min, max, step, , unit] of fields) {
      const row = document.createElement('label');
      row.textContent = labelText;
      const meter = document.createElement('output');
      const input = document.createElement('input');
      Object.assign(input, { type: 'range', min, max, step });
      const render = () => {
        input.value = String(settings[name]);
        meter.textContent = Number(settings[name]).toLocaleString('pt-BR') + unit;
      };
      syncPanelInputs.push(render);
      input.oninput = () => {
        settings[name] = input.valueAsNumber;
        render();
        applySettings();
      };
      input.onchange = saveSettings;
      row.append(meter, input);
      dialog.append(row);
    }

    const addCheckbox = (keyName, labelText) => {
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      lbl.append(chk);
      syncPanelInputs.push(() => { chk.checked = Boolean(settings[keyName]); });
      chk.onchange = () => {
        settings[keyName] = chk.checked;
        saveSettings();
      };
      dialog.append(lbl);
    };

    addCheckbox('dynamic', 'Usar as cores da capa');
    addCheckbox('marquee', 'Rolagem suave em títulos longos');

    const actions = document.createElement('div');
    actions.className = 'potly-actions';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Restaurar padrões';
    resetBtn.onclick = () => {
      settings = { ...defaults };
      syncPanelInputs.forEach(fn => fn());
      saveSettings();
    };

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'potly-btn-primary';
    doneBtn.textContent = 'Concluir';
    doneBtn.onclick = () => dialog.close();

    actions.append(resetBtn, doneBtn);
    dialog.append(actions);

    dialog.onclose = saveSettings;
    dialog.onkeydown = event => {
      if (event.key === 'Escape') dialog.close();
      event.stopPropagation();
    };
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
        dialog.close();
      }
    };

    button.onclick = () => toggleAppearancePanel(true);
    document.body.append(button, dialog);
  }

  function toggleAppearancePanel(forceOpen = false) {
    ensureAppearancePanel();
    const dialog = document.getElementById('potly-panel');
    if (!dialog) return;
    if (dialog.open) {
      if (!forceOpen) dialog.close();
      return;
    }
    syncPanelInputs.forEach(fn => fn());
    dialog.showModal();
  }

  // ===== 2. MINIPLAYER MARQUEE SUAVE (SEM QUEBRAR BINDING DO POLYMER) =====
  let lastMarqueeSig = '';
  const measureSpan = document.createElement('span');
  measureSpan.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;white-space:nowrap;pointer-events:none;';

  function measureTextWidth(el, text) {
    if (!document.body) return 0;
    if (!measureSpan.isConnected) document.body.append(measureSpan);
    const cs = getComputedStyle(el);
    measureSpan.style.font = cs.font;
    measureSpan.style.letterSpacing = cs.letterSpacing;
    measureSpan.textContent = text;
    return measureSpan.getBoundingClientRect().width;
  }

  function applyMarqueeToElement(el, canonicalText) {
    if (!el) return;
    const hostWidth = el.clientWidth;
    if (!canonicalText || hostWidth <= 10) return;

    // Nunca mutar filhos internos do yt-formatted-string diretamente sem sincronizar com canonicalText
    const existingTrack = el.querySelector(':scope > .potly-marquee-track');
    const textWidth = measureTextWidth(el, canonicalText);
    const overflow = textWidth - hostWidth;

    if (!settings.marquee || overflow <= 6) {
      if (existingTrack) {
        el.classList.remove('potly-marquee-host');
        el.style.removeProperty('--potly-marquee-shift');
        el.style.removeProperty('--potly-marquee-dur');
        el.textContent = canonicalText;
      } else if (el.textContent.trim() !== canonicalText) {
        el.textContent = canonicalText;
      }
      return;
    }

    const track = existingTrack || document.createElement('span');
    track.className = 'potly-marquee-track';
    if (track.textContent !== canonicalText) track.textContent = canonicalText;
    if (!existingTrack) {
      el.textContent = '';
      el.append(track);
    }
    el.classList.add('potly-marquee-host');
    const shift = Math.ceil(overflow + 16);
    const dur = Math.max(8, Math.min(22, shift / 18 + 6));
    el.style.setProperty('--potly-marquee-shift', shift + 'px');
    el.style.setProperty('--potly-marquee-dur', dur.toFixed(1) + 's');
  }

  function getCanonicalTitle(titleEl) {
    // Prioriza sempre o título oficial da faixa atual (attributo title atualizado pelo Polymer ou API do player)
    const fromAttr = titleEl?.getAttribute('title')?.trim();
    const fromPlayer = document.querySelector('#movie_player')?.getVideoData?.()?.title?.trim();
    const fromRaw = titleEl?.querySelector(':scope > .potly-marquee-track')
      ? ''
      : titleEl?.textContent?.replace(/\s+/g, ' ').trim();
    return fromAttr || fromPlayer || fromRaw || '';
  }

  function updateMarquee(force = false) {
    const ciw = document.querySelector('ytmusic-player-bar .content-info-wrapper');
    if (!ciw) return;
    const titleEl = ciw.querySelector('.title');
    const bylineEl = ciw.querySelector('.byline, .subtitle');
    const titleText = getCanonicalTitle(titleEl);
    const bylineAttr = bylineEl?.getAttribute('title')?.trim();
    const bylineRaw = bylineEl?.querySelector(':scope > .potly-marquee-track')
      ? (bylineAttr || bylineEl.textContent.replace(/\s+/g, ' ').trim())
      : bylineEl?.textContent?.replace(/\s+/g, ' ').trim();
    const bylineText = bylineAttr || bylineRaw || '';

    const sig = [
      settings.marquee,
      Math.round(ciw.clientWidth),
      titleText,
      bylineText
    ].join('|');
    if (!force && sig === lastMarqueeSig) return;
    lastMarqueeSig = sig;
    applyMarqueeToElement(titleEl, titleText);
    applyMarqueeToElement(bylineEl, bylineText);
  }

  // ===== 3. LIQUID WAVE (Port fiel de OneUiWaveBarView.kt) =====
  let bar = null;
  let slider = null;
  let media = null;
  let surface = null;
  let paint = null;
  let cssWidth = 0;
  let scheduled = 0;
  let lastFrameMs = 0;
  let currentAmp = 0;
  let currentThumb = 5.5;
  let phase = 0;
  let displayProg = null;
  let scrub = null;

  // Transição suave de cor em ponto flutuante (como OneUiWaveBarView.kt)
  let targetR = 215, targetG = 85, targetB = 55;
  let dispR = 215, dispG = 85, dispB = 55;
  let hasInitColor = false;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const WAVE_HEIGHT = 26;
  const BASE_Y = 19;

  function parseRgbString(str) {
    const parts = (str || '').split(',').map(n => Number(n.trim()));
    if (parts.length >= 3 && parts.every(Number.isFinite)) {
      return [
        Math.max(0, Math.min(255, parts[0])),
        Math.max(0, Math.min(255, parts[1])),
        Math.max(0, Math.min(255, parts[2]))
      ];
    }
    return [215, 85, 55];
  }

  function readTargetAccent() {
    const rEl = getRoot();
    const raw = settings.dynamic && rEl ? rEl.style.getPropertyValue('--potly-accent') : '215, 85, 55';
    const [r, g, b] = parseRgbString(raw || '215, 85, 55');
    targetR = r;
    targetG = g;
    targetB = b;
    if (!hasInitColor) {
      dispR = r;
      dispG = g;
      dispB = b;
      hasInitColor = true;
    }
    wakeWave();
  }

  function wakeWave() {
    if (!scheduled && media && surface && !document.hidden) {
      scheduled = requestAnimationFrame(drawWave);
    }
  }

  function resizeWave() {
    if (!surface || !paint) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    cssWidth = surface.clientWidth || slider?.clientWidth || 0;
    if (cssWidth <= 0) return;
    surface.width = Math.round(cssWidth * ratio);
    surface.height = Math.round(WAVE_HEIGHT * ratio);
    paint.setTransform(ratio, 0, 0, ratio, 0, 0);
    wakeWave();
  }

  function drawSmoothWaveLayer(padX, playX, usableW, ampScale, speedMult, phaseOffset, maxAmpPx, freq, fillStyle) {
    const span = playX - padX;
    if (span <= 3 || ampScale <= 0.01) return;

    const steps = 36;
    paint.beginPath();
    paint.moveTo(padX, BASE_Y);
    let prevX = padX;
    let prevY = BASE_Y;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = padX + t * span;
      const uGlobal = (x - padX) / usableW;
      const env = Math.sin(t * Math.PI);
      const waveA = Math.sin(uGlobal * Math.PI * freq + phase * speedMult + phaseOffset);
      const waveB = Math.sin(uGlobal * Math.PI * (freq * 0.56) - phase * (speedMult * 0.68) + phaseOffset * 1.35);
      const hNorm = Math.max(0, 0.56 + 0.34 * waveA + 0.24 * waveB);
      const y = BASE_Y - hNorm * env * maxAmpPx * ampScale;

      const midX = (prevX + x) * 0.5;
      const midY = (prevY + y) * 0.5;
      paint.quadraticCurveTo(prevX, prevY, midX, midY);
      prevX = x;
      prevY = y;
    }

    paint.lineTo(playX, BASE_Y);
    paint.closePath();
    paint.fillStyle = fillStyle;
    paint.fill();
  }

  function drawWave(now) {
    scheduled = 0;
    if (!media || !surface?.isConnected || document.hidden) return;

    if (!Number.isFinite(media.duration) || media.duration <= 0) {
      bar?.removeAttribute('data-wave-ready');
      surface.hidden = true;
      displayProg = null;
      return;
    }

    if (surface.hidden) {
      surface.hidden = false;
      resizeWave();
    }
    if (!cssWidth) {
      resizeWave();
      if (!cssWidth) return;
    }

    const minFrameGap = 1000 / Math.max(15, settings.fps) - 1;
    if (lastFrameMs && now - lastFrameMs < minFrameGap) {
      wakeWave();
      return;
    }

    const dt = lastFrameMs ? Math.min(0.06, Math.max(0.001, (now - lastFrameMs) / 1000)) : 0.016;
    lastFrameMs = now;

    // Interpolação suave da cor da onda
    const colorMoving =
      Math.abs(dispR - targetR) > 0.4 ||
      Math.abs(dispG - targetG) > 0.4 ||
      Math.abs(dispB - targetB) > 0.4;
    if (colorMoving) {
      const kColor = Math.min(1, 1 - Math.exp(-dt * 4.5));
      dispR += (targetR - dispR) * kColor;
      dispG += (targetG - dispG) * kColor;
      dispB += (targetB - dispB) * kColor;
    } else {
      dispR = targetR;
      dispG = targetG;
      dispB = targetB;
    }
    const r = Math.round(dispR);
    const g = Math.round(dispG);
    const b = Math.round(dispB);

    const playing = !media.paused && !media.ended;
    const muted = media.muted || media.volume <= 0.0005;
    const vol = muted ? 0 : Math.min(1, Math.max(0.01, media.volume));
    const heightScale = settings.wave / 100;

    // Funciona claramente mesmo em volumes baixos (1% a 10%): piso orgânico mínimo + reação ao volume
    const targetAmp = playing
      ? (muted ? 0.22 : 0.52 + 0.62 * Math.pow(vol, 0.42)) * heightScale
      : 0;

    currentAmp += (targetAmp - currentAmp) * Math.min(1, dt * 10);

    const targetThumb = scrub !== null ? 7.5 : 5.4;
    currentThumb += (targetThumb - currentThumb) * Math.min(1, dt * 16);

    if (playing && currentAmp > 0.01 && !reducedMotion.matches) {
      phase = (phase + dt * 2.75) % (Math.PI * 40);
    }

    const targetProg = scrub !== null ? scrub : Math.max(0, Math.min(1, media.currentTime / media.duration));
    if (displayProg === null || reducedMotion.matches) {
      displayProg = targetProg;
    } else {
      const diff = targetProg - displayProg;
      if (Math.abs(diff) > 0.0008) {
        const rate = scrub !== null ? 32 : 13.5;
        displayProg += diff * (1 - Math.exp(-dt * rate));
      } else {
        displayProg = targetProg;
      }
    }

    const padX = 10;
    const usableW = Math.max(1, cssWidth - padX * 2);
    const playX = padX + Math.max(0, Math.min(1, displayProg)) * usableW;

    paint.clearRect(0, 0, cssWidth, WAVE_HEIGHT);
    paint.lineCap = 'round';

    // 1. Linha de fundo não reproduzida
    paint.beginPath();
    paint.moveTo(padX, BASE_Y);
    paint.lineTo(padX + usableW, BASE_Y);
    paint.lineWidth = 3;
    paint.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    paint.stroke();

    // 2. Ondas Liquid Wave em 2 camadas com gradiente vertical One UI
    if (currentAmp > 0.01 && playX > padX + 3) {
      const backGrad = paint.createLinearGradient(0, Math.max(0, BASE_Y - 17), 0, BASE_Y);
      backGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.88)`);
      backGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.16)`);

      const frontGrad = paint.createLinearGradient(0, Math.max(0, BASE_Y - 13), 0, BASE_Y);
      frontGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      frontGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.34)`);

      drawSmoothWaveLayer(padX, playX, usableW, currentAmp, 0.85, 0.4, 15, 7.2, backGrad);
      drawSmoothWaveLayer(padX, playX, usableW, currentAmp, 1.25, 2.1, 11.5, 9.6, frontGrad);
    }

    // 3. Linha de progresso reproduzida
    paint.beginPath();
    paint.moveTo(padX, BASE_Y);
    paint.lineTo(playX, BASE_Y);
    paint.lineWidth = 3.2;
    paint.strokeStyle = `rgb(${r}, ${g}, ${b})`;
    paint.stroke();

    // 4. Thumb circular branco com borda na cor da música
    paint.beginPath();
    paint.arc(playX, BASE_Y, currentThumb, 0, Math.PI * 2);
    paint.fillStyle = '#ffffff';
    paint.fill();
    paint.lineWidth = 2.4;
    paint.strokeStyle = `rgb(${r}, ${g}, ${b})`;
    paint.stroke();

    if (bar && !bar.hasAttribute('data-wave-ready')) {
      bar.setAttribute('data-wave-ready', '');
    }

    const settling =
      colorMoving ||
      Math.abs(targetAmp - currentAmp) > 0.005 ||
      Math.abs(targetThumb - currentThumb) > 0.08 ||
      Math.abs(targetProg - displayProg) > 0.0008;

    if ((playing && !reducedMotion.matches) || scrub !== null || settling) {
      wakeWave();
    }
  }

  function updateScrub(event) {
    if (!slider) return;
    const box = slider.getBoundingClientRect();
    const padX = 10;
    scrub = Math.max(0, Math.min(1, (event.clientX - box.left - padX) / Math.max(1, box.width - padX * 2)));
    wakeWave();
  }

  function releaseScrub() {
    if (scrub === null) return;
    scrub = null;
    // Remove foco do slider após clique com mouse (zero contorno branco)
    if (!getRoot()?.hasAttribute('data-potly-keyboard')) {
      slider?.blur?.();
      if (document.activeElement && document.activeElement.closest?.('#progress-bar')) {
        document.activeElement.blur?.();
      }
    }
    wakeWave();
  }

  document.addEventListener('pointermove', event => { if (scrub !== null) updateScrub(event); }, true);
  document.addEventListener('pointerup', releaseScrub, true);
  document.addEventListener('pointercancel', releaseScrub, true);

  const waveResizeObserver = new ResizeObserver(() => {
    resizeWave();
    updateMarquee();
  });

  function attachWave() {
    const nextSlider = document.querySelector('ytmusic-player-bar #progress-bar');
    const nextVideo =
      document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('ytmusic-player video') ||
      document.querySelector('video');

    if (!nextSlider || !nextVideo) return;
    if (nextVideo !== media) {
      media = nextVideo;
      displayProg = null;
    }

    if (slider !== nextSlider || !surface?.isConnected) {
      bar?.removeAttribute('data-wave-ready');
      slider?.removeEventListener('pointerdown', updateScrub, true);
      slider = nextSlider;
      bar = slider.closest('ytmusic-player-bar');
      waveResizeObserver.disconnect();
      surface?.remove();

      surface = document.createElement('canvas');
      surface.className = 'potly-wave';
      surface.setAttribute('aria-hidden', 'true');
      bar.append(surface);
      paint = surface.getContext('2d');

      slider.addEventListener('pointerdown', updateScrub, true);
      waveResizeObserver.observe(bar);
      resizeWave();
    }
    wakeWave();
  }

  // ===== 4. SELETOR CAPA / CLIPE (Sem interromper a música!) =====
  let viewController = null;

  function installViewSwitch() {
    const page = document.querySelector('ytmusic-player-page');
    const main = page?.querySelector('#main-panel');
    if (!page || !main) return;

    if (viewController && viewController.main === main && viewController.group.isConnected && viewController.image.isConnected) {
      viewController.refresh();
      return;
    }

    viewController?.dispose();
    viewController = null;

    const group = document.createElement('div');
    group.id = 'potly-view';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Alternar entre Capa e Clipe');

    const coverBtn = document.createElement('button');
    coverBtn.type = 'button';
    coverBtn.textContent = 'Capa';

    const clipBtn = document.createElement('button');
    clipBtn.type = 'button';
    clipBtn.textContent = 'Clipe';

    group.append(coverBtn, clipBtn);

    const stillImg = document.createElement('img');
    stillImg.className = 'potly-still';
    stillImg.alt = 'Capa da música';
    stillImg.hidden = true;
    stillImg.onclick = () => document.querySelector('ytmusic-player-bar #play-pause-button')?.click();

    main.prepend(group);
    main.append(stillImg);

    let preferCover = localStorage.getItem(VIEW_KEY) !== 'clip';
    if (!localStorage.getItem(VIEW_KEY)) {
      // Padrão inicial: segue o estado atual (Capa se áudio, Clipe se vídeo)
      const currentPlayer = document.querySelector('ytmusic-player');
      preferCover = !currentPlayer?.hasAttribute('video-mode');
    }

    let sources = [];
    let currentSig = '';
    let coverReady = false;

    function getPlayerEl() {
      return main.querySelector('ytmusic-player') || document.querySelector('ytmusic-player');
    }

    function hasVideoStream() {
      const vid = document.querySelector('#movie_player video.html5-main-video, ytmusic-player video');
      const player = getPlayerEl();
      const nativeVideoBtn = page.querySelector('ytmusic-av-toggle:not([toggle-disabled]) .video-button');
      const hasNativeVideo = Boolean(nativeVideoBtn && !nativeVideoBtn.disabled);
      const isVideoMode = Boolean(player?.hasAttribute('video-mode') || (vid && vid.videoWidth > 0));
      return { hasNativeVideo, isVideoMode, nativeVideoBtn };
    }

    function renderView() {
      const { hasNativeVideo, isVideoMode } = hasVideoStream();
      // Em modo Capa, mostra a capa em alta resolução por cima do vídeo SEM interromper o áudio!
      const showStill = preferCover && coverReady && isVideoMode;
      stillImg.hidden = !showStill;
      main.toggleAttribute('data-potly-still', showStill);

      const clipAvailable = isVideoMode || hasNativeVideo;
      coverBtn.disabled = false;
      clipBtn.disabled = !clipAvailable;
      clipBtn.title = clipAvailable ? 'Mostrar clipe' : 'Esta faixa não possui clipe disponível';

      const isCoverActive = preferCover || !clipAvailable;
      coverBtn.setAttribute('aria-pressed', String(isCoverActive));
      clipBtn.setAttribute('aria-pressed', String(!isCoverActive));
    }

    function refreshCover() {
      if (!main.isConnected) return;
      const details = document.querySelector('#movie_player')?.getPlayerResponse?.()?.videoDetails;
      const barThumb = document.querySelector('ytmusic-player-bar img.image, ytmusic-player-bar .middle-controls img');
      const songThumb = document.querySelector('#song-image img');

      const candidates = [];
      if (details?.thumbnail?.thumbnails?.length) {
        for (const item of [...details.thumbnail.thumbnails].reverse()) {
          if (item?.url) candidates.push(item.url);
        }
      }
      for (const el of [songThumb, barThumb]) {
        const u = el?.currentSrc || el?.src;
        if (u && !u.startsWith('data:')) {
          // Aumenta resolução de capas googleusercontent (w120-h120 -> w800-h800)
          candidates.push(u.replace(/=w\d+-h\d+[^&]*/i, '=w800-h800-l90-rj'));
          candidates.push(u);
        }
      }

      const urls = [...new Set(candidates.filter(Boolean))];
      const sig = JSON.stringify([details?.videoId || '', urls[0] || '']);
      if (sig !== currentSig) {
        currentSig = sig;
        coverReady = false;
        sources = urls;
        if (sources.length) {
          stillImg.src = sources.shift();
          if (stillImg.complete && stillImg.naturalWidth > 0) coverReady = true;
        } else {
          stillImg.removeAttribute('src');
        }
      }
      renderView();
    }

    stillImg.onload = () => {
      coverReady = true;
      renderView();
    };
    stillImg.onerror = () => {
      if (sources.length) stillImg.src = sources.shift();
      else renderView();
    };

    coverBtn.onclick = () => {
      preferCover = true;
      localStorage.setItem(VIEW_KEY, 'cover');
      // Não clica no toggle nativo se já temos a capa pronta (evita interromper a música!)
      if (!coverReady) refreshCover();
      renderView();
    };

    clipBtn.onclick = () => {
      const { hasNativeVideo, isVideoMode, nativeVideoBtn } = hasVideoStream();
      if (!isVideoMode && !hasNativeVideo) return;
      preferCover = false;
      localStorage.setItem(VIEW_KEY, 'clip');
      // Só aciona o botão nativo se o stream atual for somente áudio (sem vídeo)
      if (!isVideoMode && hasNativeVideo) {
        nativeVideoBtn?.click();
      }
      renderView();
    };

    const observer = new MutationObserver(refreshCover);
    observer.observe(page, { attributes: true, attributeFilter: ['player-page-open', 'player-fullscreened', 'has-av-switcher'] });
    const playerEl = getPlayerEl();
    if (playerEl) observer.observe(playerEl, { attributes: true, attributeFilter: ['video-mode', 'playback-mode'] });

    const onMediaEvent = () => refreshCover();
    document.addEventListener('loadedmetadata', onMediaEvent, true);
    document.addEventListener('loadeddata', onMediaEvent, true);

    viewController = {
      main,
      group,
      image: stillImg,
      refresh: refreshCover,
      dispose() {
        observer.disconnect();
        document.removeEventListener('loadedmetadata', onMediaEvent, true);
        document.removeEventListener('loadeddata', onMediaEvent, true);
        main.removeAttribute('data-potly-still');
        group.remove();
        stillImg.remove();
      }
    };

    refreshCover();
  }

  // ===== 4B. VOLUME VERTICAL FLUTUANTE (Liquid Glass acima do ícone de som) =====
  let volPop = null;
  let volFill = null;
  let volThumb = null;
  let volPctEl = null;

  function readVolumePct() {
    const player = document.querySelector('#movie_player');
    if (player && typeof player.getVolume === 'function') {
      if (typeof player.isMuted === 'function' && player.isMuted()) return 0;
      const v = Number(player.getVolume());
      if (Number.isFinite(v)) return Math.max(0, Math.min(100, Math.round(v)));
    }
    const vid = document.querySelector('video');
    if (vid) {
      if (vid.muted) return 0;
      return Math.max(0, Math.min(100, Math.round(vid.volume * 100)));
    }
    return 100;
  }

  function renderVolumeUI(pct) {
    if (!volPop?.isConnected) return;
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    if (volFill) volFill.style.height = `${v}%`;
    if (volThumb) volThumb.style.bottom = `${v}%`;
    if (volPctEl) volPctEl.textContent = `${v}%`;
    volPop.setAttribute('aria-valuenow', String(v));
  }

  function syncVolumeFromPlayer() {
    renderVolumeUI(readVolumePct());
  }

  function applyVolumePct(pct) {
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    const player = document.querySelector('#movie_player');
    const vid = document.querySelector('video');
    const nativeSlider = document.querySelector('ytmusic-player-bar #volume-slider');

    if (player && typeof player.setVolume === 'function') {
      if (v > 0 && typeof player.isMuted === 'function' && player.isMuted()) {
        player.unMute?.();
      }
      player.setVolume(v);
    }
    if (vid) {
      if (v > 0 && vid.muted) vid.muted = false;
      vid.volume = v / 100;
    }
    if (nativeSlider && 'value' in nativeSlider) {
      nativeSlider.value = v;
      nativeSlider.dispatchEvent(new Event('immediate-value-change', { bubbles: true }));
      nativeSlider.dispatchEvent(new Event('change', { bubbles: true }));
    }
    renderVolumeUI(v);
    wakeWave();
  }

  function installVerticalVolume() {
    const host = document.querySelector('ytmusic-player-bar .right-controls-buttons');
    if (!host) return;
    if (host.querySelector('#potly-vol-pop')) {
      syncVolumeFromPlayer();
      return;
    }

    const pop = document.createElement('div');
    pop.id = 'potly-vol-pop';
    pop.setAttribute('role', 'slider');
    pop.setAttribute('aria-label', 'Volume');
    pop.setAttribute('aria-valuemin', '0');
    pop.setAttribute('aria-valuemax', '100');
    pop.tabIndex = 0;

    const card = document.createElement('div');
    card.className = 'potly-vol-card';

    const pctLabel = document.createElement('span');
    pctLabel.className = 'potly-vol-pct';
    pctLabel.textContent = '100%';

    const track = document.createElement('div');
    track.className = 'potly-vol-track';

    const rail = document.createElement('div');
    rail.className = 'potly-vol-rail';

    const fill = document.createElement('div');
    fill.className = 'potly-vol-fill';

    const thumb = document.createElement('div');
    thumb.className = 'potly-vol-thumb';

    rail.append(fill, thumb);
    track.append(rail);
    card.append(pctLabel, track);
    pop.append(card);
    host.append(pop);

    volPop = pop;
    volFill = fill;
    volThumb = thumb;
    volPctEl = pctLabel;

    const updateFromClientY = (clientY) => {
      const rect = rail.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = 1 - (clientY - rect.top) / rect.height;
      applyVolumePct(Math.max(0, Math.min(1, ratio)) * 100);
    };

    track.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pop.setAttribute('data-dragging', '');
      track.setPointerCapture?.(e.pointerId);
      updateFromClientY(e.clientY);
    });

    track.addEventListener('pointermove', (e) => {
      if (!pop.hasAttribute('data-dragging')) return;
      e.preventDefault();
      updateFromClientY(e.clientY);
    });

    const endDrag = (e) => {
      if (!pop.hasAttribute('data-dragging')) return;
      pop.removeAttribute('data-dragging');
      try { track.releasePointerCapture?.(e.pointerId); } catch {}
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);

    const onWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 1 : 2;
      const delta = e.deltaY < 0 ? step : -step;
      applyVolumePct(readVolumePct() + delta);
    };
    pop.addEventListener('wheel', onWheel, { passive: false });
    if (!host.dataset.potlyVolWheel) {
      host.dataset.potlyVolWheel = '1';
      host.addEventListener('wheel', onWheel, { passive: false });
      host.addEventListener('click', () => setTimeout(syncVolumeFromPlayer, 40));
    }

    syncVolumeFromPlayer();
  }

  // ===== 5. INICIALIZAÇÃO & OBSERVADORES LEVES =====
  let accentObserver = null;
  let titleObserver = null;
  let observedTitleEl = null;

  function watchTitleChanges() {
    const titleEl = document.querySelector('ytmusic-player-bar .content-info-wrapper .title');
    if (!titleEl || titleEl === observedTitleEl) return;
    observedTitleEl = titleEl;
    titleObserver?.disconnect();
    titleObserver = new MutationObserver(() => updateMarquee());
    titleObserver.observe(titleEl, { attributes: true, attributeFilter: ['title'] });
  }

  for (const ev of ['loadedmetadata', 'durationchange', 'play', 'yt-navigate-finish']) {
    document.addEventListener(ev, () => {
      attachWave();
      installViewSwitch();
      installVerticalVolume();
      watchTitleChanges();
      updateMarquee();
    }, true);
  }

  for (const ev of ['pause', 'volumechange', 'seeking', 'seeked', 'timeupdate', 'visibilitychange']) {
    document.addEventListener(ev, (e) => {
      wakeWave();
      if (e.type === 'volumechange') syncVolumeFromPlayer();
    }, true);
  }

  function start() {
    const rEl = getRoot();
    if (rEl && !accentObserver) {
      accentObserver = new MutationObserver(readTargetAccent);
      accentObserver.observe(rEl, {
        attributes: true,
        attributeFilter: ['style', 'data-potly-static']
      });
    }
    ensureAppearancePanel();
    applySettings();
    readTargetAccent();
    attachWave();
    installViewSwitch();
    installVerticalVolume();
    watchTitleChanges();
    updateMarquee(true);

    window.ipcRenderer?.on('potlyfy:appearance', () => toggleAppearancePanel(true));

    setInterval(() => {
      if (document.hidden) return;
      ensureAppearancePanel();
      installViewSwitch();
      installVerticalVolume();
      watchTitleChanges();
      if (!media?.isConnected || !surface?.isConnected || !slider?.isConnected) {
        attachWave();
      }
    }, 2500);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
