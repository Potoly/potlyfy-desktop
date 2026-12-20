export type Rgb = [number, number, number];

const FALLBACK: Rgb = [215, 85, 55];
const DARK_INK: Rgb = [11, 11, 14];
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const PANEL_BG: Rgb = [17, 18, 25];
const PILL_BG: Rgb = [16, 17, 24];

let currentAccent: Rgb = [...FALLBACK];
let currentMirror: Rgb = [...FALLBACK];
let animFrame = 0;
let coverRequestCounter = 0;

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, Math.round(v)));
}

function toHex(rgb: Rgb): string {
  return (
    '#' +
    rgb
      .map(c => clampByte(c).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function relativeLuminance(rgb: Rgb): number {
  const linearize = (channel: number) => {
    const s = Math.max(0, Math.min(1, channel / 255));
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = linearize(rgb[0]);
  const g = linearize(rgb[1]);
  const b = linearize(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(rgb1: Rgb, rgb2: Rgb): number {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function compositeOver(fgRgb: Rgb, alpha: number, bgRgb: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    clampByte(fgRgb[0] * a + bgRgb[0] * (1 - a)),
    clampByte(fgRgb[1] * a + bgRgb[1] * (1 - a)),
    clampByte(fgRgb[2] * a + bgRgb[2] * (1 - a))
  ];
}

export function getOnAccentColor(accentRgb: Rgb): string {
  if (contrastRatio(DARK_INK, accentRgb) >= 4.5) {
    return '#0b0b0e';
  }
  const blackContrast = contrastRatio(BLACK, accentRgb);
  const whiteContrast = contrastRatio(WHITE, accentRgb);
  return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
}

export function getAccentTextColor(accentRgb: Rgb): string {
  const compositedActiveBg = compositeOver(accentRgb, 0.2, PANEL_BG);
  const meetsBoth = (candidate: Rgb) =>
    contrastRatio(candidate, compositedActiveBg) >= 4.5 &&
    contrastRatio(candidate, PANEL_BG) >= 4.5;

  const base: Rgb = [
    clampByte(accentRgb[0]),
    clampByte(accentRgb[1]),
    clampByte(accentRgb[2])
  ];
  if (meetsBoth(base)) {
    return toHex(base);
  }

  let lo = 0;
  let hi = 1;
  let best: Rgb = WHITE;

  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    const candidate: Rgb = [
      clampByte(base[0] + (255 - base[0]) * mid),
      clampByte(base[1] + (255 - base[1]) * mid),
      clampByte(base[2] + (255 - base[2]) * mid)
    ];
    if (meetsBoth(candidate)) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  if (!meetsBoth(best)) {
    return '#ffffff';
  }
  return toHex(best);
}

export function getOnActivePillColor(accentRgb: Rgb): string {
  return getOnAccentColor(compositeOver(accentRgb, 0.42, PILL_BG));
}

function applyRootCssVars(accent: Rgb, mirror: Rgb): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const style = document.documentElement.style;
  style.setProperty('--potly-accent', accent.join(', '));
  style.setProperty('--potly-mirror', mirror.join(', '));
  style.setProperty('--potly-on-accent', getOnAccentColor(accent));
  style.setProperty('--potly-accent-text', getAccentTextColor(accent));
  style.setProperty('--potly-on-active-pill', getOnActivePillColor(accent));
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function extractPaletteFromImage(img: HTMLImageElement): [Rgb, Rgb] {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [FALLBACK, FALLBACK];
  ctx.drawImage(img, 0, 0, 64, 64);
  const pixels = ctx.getImageData(0, 0, 64, 64).data;
  const bins = new Map<number, { r: number; g: number; b: number; count: number; weight: number }>();

  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const high = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    if (high < 24 || low > 240) continue;
    const sat = high > 0 ? (high - low) / high : 0;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(key) || { r: 0, g: 0, b: 0, count: 0, weight: 0 };
    bin.r += r; bin.g += g; bin.b += b; bin.count++;
    bin.weight += 0.14 + sat * 2.1 + (high - low) / 140;
    bins.set(key, bin);
  }

  const winner = [...bins.values()].sort((a, b) => b.weight - a.weight)[0];
  if (!winner || !winner.count) return [FALLBACK, FALLBACK];

  const raw: Rgb = [
    winner.r / winner.count,
    winner.g / winner.count,
    winner.b / winner.count
  ];
  const peak = Math.max(1, ...raw);
  const targetPeak = Math.max(192, Math.min(238, peak));
  const bright = raw.map(v => Math.min(255, (v * targetPeak) / peak));
  const minCh = Math.min(...bright);
  const lift = Math.max(0, 62 - minCh);
  const accent = bright.map(v => Math.round(Math.min(255, v + lift * (1 - v / 255)))) as Rgb;

  const mirrorScale = Math.max(1, 165 / peak);
  const mirror = raw.map(v => Math.round(Math.min(245, v * mirrorScale))) as Rgb;
  return [accent, mirror];
}

export function transitionDynamicColors(
  nextAccent: Rgb,
  nextMirror: Rgb,
  onStep?: (accent: Rgb) => void
) {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(animFrame);
  }

  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    currentAccent = [...nextAccent];
    currentMirror = [...nextMirror];
    applyRootCssVars(currentAccent, currentMirror);
    onStep?.(currentAccent);
    return;
  }

  const fromA: Rgb = [...currentAccent];
  const fromM: Rgb = [...currentMirror];
  const start = performance.now();
  const duration = 1100;
  let lastPaint = 0;

  function step(now: number) {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    if (t < 1 && lastPaint && now - lastPaint < 32) {
      animFrame = requestAnimationFrame(step);
      return;
    }
    lastPaint = now;
    const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);
    currentAccent = fromA.map((v, i) => Math.round(v + (nextAccent[i] - v) * ease)) as Rgb;
    currentMirror = fromM.map((v, i) => Math.round(v + (nextMirror[i] - v) * ease)) as Rgb;
    applyRootCssVars(currentAccent, currentMirror);
    onStep?.(currentAccent);
    if (t < 1) {
      animFrame = requestAnimationFrame(step);
    }
  }
  animFrame = requestAnimationFrame(step);
}

export async function applyCoverColors(
  coverUrl: string,
  dynamic: boolean,
  onStep?: (accent: Rgb) => void
) {
  const reqId = ++coverRequestCounter;

  if (!dynamic || !coverUrl) {
    transitionDynamicColors(FALLBACK, FALLBACK, onStep);
    return;
  }

  try {
    const dataUrl = await window.potlyfy.fetchArtDataUrl(coverUrl);
    if (reqId !== coverRequestCounter || !dataUrl) return;

    const img = new Image();
    img.decoding = 'async';
    img.src = dataUrl;
    await img.decode();
    if (reqId !== coverRequestCounter) return;

    const [accent, mirror] = extractPaletteFromImage(img);
    transitionDynamicColors(accent, mirror, onStep);
  } catch {}
}
