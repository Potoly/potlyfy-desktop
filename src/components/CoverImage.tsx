import React, { useCallback, useEffect, useRef, useState } from 'react';

const RETRY_DELAYS_MS = [1500, 4000, 9000, 18000];
const MAX_RENDERER_ART_CACHE = 400;
const rendererArtCache = new Map<string, string>();

function setRendererArtCache(key: string, value: string): void {
  if (!key || !value) return;
  if (rendererArtCache.has(key)) rendererArtCache.delete(key);
  rendererArtCache.set(key, value);
  while (rendererArtCache.size > MAX_RENDERER_ART_CACHE) {
    const oldest = rendererArtCache.keys().next().value;
    if (!oldest) break;
    rendererArtCache.delete(oldest);
  }
}

function isJsdomEnv(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
}

function withRetryParam(url: string, attempt: number): string {
  if (!url || attempt <= 0 || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('_pt_retry', String(attempt));
    return parsed.toString();
  } catch {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}_pt_retry=${attempt}`;
  }
}

function isProxyableArtUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|youtube\.com|scdn\.co|spotifycdn\.com)$/.test(
        u.hostname
      )
    );
  } catch {
    return false;
  }
}

export interface CoverImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  fallbackArtSize?: number;
  onArtFail?: (src: string) => void;
}

export const CoverImage: React.FC<CoverImageProps> = ({
  src,
  alt = '',
  fallbackArtSize = 0,
  onArtFail,
  onError,
  onLoad,
  referrerPolicy = 'no-referrer',
  ...rest
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const proxyTriedRef = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [dataUrlFallback, setDataUrlFallback] = useState<string | null>(() =>
    src ? rendererArtCache.get(src) || null : null
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearTimer();
    const cached = src ? rendererArtCache.get(src) || null : null;
    proxyTriedRef.current = Boolean(cached);
    setAttempt(0);
    setFailed(false);
    setDataUrlFallback(cached);

    // Proactively load & persist cover art in local PC disk cache (instant on repeat opens / offline)
    let cancelled = false;
    if (
      src &&
      !cached &&
      !isJsdomEnv() &&
      isProxyableArtUrl(src) &&
      typeof window !== 'undefined' &&
      typeof window.potlyfy?.fetchArtDataUrl === 'function'
    ) {
      proxyTriedRef.current = true;
      window.potlyfy
        .fetchArtDataUrl(src, 0)
        .then(dataUrl => {
          if (cancelled) return;
          if (dataUrl) {
            setRendererArtCache(src, dataUrl);
            clearTimer();
            setFailed(false);
            setDataUrlFallback(dataUrl);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [src, clearTimer]);

  const scheduleNextRetry = useCallback(
    (currentAttempt: number) => {
      if (!src) return;
      clearTimer();

      // Immediately try Electron main-process net.fetch fallback on Google/YouTube CDN failures
      if (
        !proxyTriedRef.current &&
        isProxyableArtUrl(src) &&
        typeof window !== 'undefined' &&
        typeof window.potlyfy?.fetchArtDataUrl === 'function'
      ) {
        proxyTriedRef.current = true;
        window.potlyfy
          .fetchArtDataUrl(src, fallbackArtSize)
          .then(dataUrl => {
            if (dataUrl) {
              setRendererArtCache(src, dataUrl);
              clearTimer();
              setFailed(false);
              setDataUrlFallback(dataUrl);
            } else {
              onArtFail?.(src);
            }
          })
          .catch(() => {
            onArtFail?.(src);
          });
      } else if (currentAttempt >= 1) {
        onArtFail?.(src);
      }

      if (currentAttempt < RETRY_DELAYS_MS.length) {
        const delay = RETRY_DELAYS_MS[currentAttempt];
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setAttempt(a => a + 1);
        }, delay);
      }
    },
    [src, fallbackArtSize, clearTimer, onArtFail]
  );

  // Watchdog for silent broken images (complete && naturalWidth === 0) in real browser
  useEffect(() => {
    if (!src || dataUrlFallback || isJsdomEnv()) return;
    const checkId = window.setTimeout(() => {
      const el = imgRef.current;
      if (!el) return;
      if (el.complete && el.naturalWidth === 0) {
        setFailed(true);
        scheduleNextRetry(attempt);
      }
    }, 2500);
    return () => window.clearTimeout(checkId);
  }, [src, attempt, dataUrlFallback, scheduleNextRetry]);

  // Automatically re-check failed images when back online or window becomes visible
  useEffect(() => {
    if (!failed || !src || dataUrlFallback) return;
    const triggerNow = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      clearTimer();
      setAttempt(a => a + 1);
    };
    window.addEventListener('online', triggerNow);
    document.addEventListener('visibilitychange', triggerNow);
    return () => {
      window.removeEventListener('online', triggerNow);
      document.removeEventListener('visibilitychange', triggerNow);
    };
  }, [failed, src, dataUrlFallback, clearTimer]);

  const effectiveSrc = dataUrlFallback || (src ? withRetryParam(src, attempt) : undefined);

  return (
    <img
      {...rest}
      ref={imgRef}
      src={effectiveSrc}
      alt={alt}
      referrerPolicy={referrerPolicy}
      onLoad={e => {
        clearTimer();
        setFailed(false);
        onLoad?.(e);
      }}
      onError={e => {
        onError?.(e);
        if (!src || dataUrlFallback) return;
        setFailed(true);
        scheduleNextRetry(attempt);
      }}
    />
  );
};
