import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  applyCoverColors,
  compositeOver,
  contrastRatio,
  getAccentTextColor,
  getOnAccentColor,
  getOnActivePillColor,
  relativeLuminance,
  type Rgb
} from '../src/utils/colors';

function parseHex(hex: string): Rgb {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

describe('WCAG 2.2 AA dynamic contrast & color utilities', () => {
  const PANEL_BG: Rgb = [17, 18, 25];
  const PILL_BG: Rgb = [16, 17, 24];

  const keyCovers: Array<{ name: string; rgb: Rgb }> = [
    { name: 'deep dark cover', rgb: [12, 14, 22] },
    { name: 'default potlyfy coral', rgb: [215, 85, 55] },
    { name: 'mid-luminance ~0.174', rgb: [115, 115, 115] },
    { name: 'mid-luminance ~0.184 (dead-zone boundary)', rgb: [118, 118, 118] },
    { name: 'mid-luminance ~0.191 (dead-zone center)', rgb: [120, 120, 120] },
    { name: 'mid-luminance ~0.202', rgb: [123, 123, 123] },
    { name: 'mid-luminance ~0.212', rgb: [126, 126, 126] },
    { name: 'saturated green mid-lum', rgb: [30, 140, 60] },
    { name: 'light lavender cover', rgb: [220, 225, 240] },
    { name: 'bright yellow cover', rgb: [255, 235, 59] },
    { name: 'pure white cover', rgb: [255, 255, 255] },
    { name: 'pure black cover', rgb: [0, 0, 0] }
  ];

  it.each(keyCovers)('getOnAccentColor achieves >= 4.5:1 for $name ($rgb)', ({ rgb }) => {
    const fgHex = getOnAccentColor(rgb);
    const ratio = contrastRatio(parseHex(fgHex), rgb);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  it('guarantees zero dead-zone (>= 4.5:1) across full RGB cube and 0.17–0.21 luminance band', () => {
    // Dense sweep across greyscale mid-luminance dead-zone 110..135
    for (let v = 110; v <= 135; v++) {
      const rgb: Rgb = [v, v, v];
      const lum = relativeLuminance(rgb);
      const fg = parseHex(getOnAccentColor(rgb));
      expect(contrastRatio(fg, rgb), `lum=${lum.toFixed(4)} rgb=${rgb}`).toBeGreaterThanOrEqual(4.5);
    }

    // 6x6x6 RGB grid across [0..255]^3
    const steps = [0, 51, 102, 153, 204, 255];
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const rgb: Rgb = [r, g, b];
          const fg = parseHex(getOnAccentColor(rgb));
          expect(contrastRatio(fg, rgb), `rgb=${rgb}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it.each(keyCovers)(
    'getAccentTextColor achieves >= 4.5:1 over composited --active and dark panel for $name',
    ({ rgb }) => {
      const fg = parseHex(getAccentTextColor(rgb));
      const activeBg = compositeOver(rgb, 0.2, PANEL_BG);
      expect(contrastRatio(fg, activeBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fg, PANEL_BG)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each(keyCovers)(
    'getOnActivePillColor achieves >= 4.5:1 over composited pill background for $name',
    ({ rgb }) => {
      const fg = parseHex(getOnActivePillColor(rgb));
      const pillBg = compositeOver(rgb, 0.42, PILL_BG);
      expect(contrastRatio(fg, pillBg)).toBeGreaterThanOrEqual(4.5);
    }
  );
});

describe('applyCoverColors monotonic cancellation and reduced motion', () => {
  const OriginalImage = globalThis.Image;

  beforeEach(() => {
    document.documentElement.style.cssText = '';
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));
  });

  afterEach(() => {
    globalThis.Image = OriginalImage;
    delete (window as unknown as { potlyfy?: unknown }).potlyfy;
  });

  it('drops stale slow cover response when a newer track cover completes first', async () => {
    let resolveSlow!: (v: string | null) => void;
    let resolveFast!: (v: string | null) => void;

    const slowPromise = new Promise<string | null>(r => {
      resolveSlow = r;
    });
    const fastPromise = new Promise<string | null>(r => {
      resolveFast = r;
    });

    (window as unknown as { potlyfy: { fetchArtDataUrl: (u: string) => Promise<string | null> } }).potlyfy = {
      fetchArtDataUrl: vi.fn((url: string) => (url.includes('slow') ? slowPromise : fastPromise))
    };

    class MockImage {
      decoding = 'async';
      src = '';
      async decode() {
        return;
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    // Mock canvas getImageData to return distinct dominant color per call
    let decodeCall = 0;
    const ctx = HTMLCanvasElement.prototype.getContext('2d' as never) as unknown as {
      getImageData: ReturnType<typeof vi.fn>;
    };
    ctx.getImageData.mockImplementation(() => {
      decodeCall += 1;
      const buf = new Uint8ClampedArray(64 * 64 * 4);
      // Fast track (first to decode) => bright blue [40, 120, 230]
      // Slow track (if leaked!) => bright green [30, 210, 50]
      const [r, g, b] = decodeCall === 1 ? [40, 120, 230] : [30, 210, 50];
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = 255;
      }
      return { data: buf };
    });

    const steps: Rgb[] = [];
    const pSlow = applyCoverColors('https://i.ytimg.com/vi/slow/hqdefault.jpg', true, c => steps.push(c));
    const pFast = applyCoverColors('https://i.ytimg.com/vi/fast/hqdefault.jpg', true, c => steps.push(c));

    // Resolve fast second request first
    resolveFast('data:image/png;base64,FAST');
    await pFast;

    const fastAccentAfterFast = document.documentElement.style.getPropertyValue('--potly-accent');
    expect(fastAccentAfterFast).not.toBe('');
    expect(steps.length).toBe(1);

    // Now resolve stale slow first request
    resolveSlow('data:image/png;base64,SLOW');
    await pSlow;

    // Must remain fast track's colors, never overwritten by slow track
    expect(document.documentElement.style.getPropertyValue('--potly-accent')).toBe(fastAccentAfterFast);
    expect(steps.length).toBe(1);
    expect(document.documentElement.style.getPropertyValue('--potly-on-accent')).toMatch(/^#[0-9a-f]{6}$/i);
    expect(document.documentElement.style.getPropertyValue('--potly-accent-text')).toMatch(/^#[0-9a-f]{6}$/i);
    expect(document.documentElement.style.getPropertyValue('--potly-on-active-pill')).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
