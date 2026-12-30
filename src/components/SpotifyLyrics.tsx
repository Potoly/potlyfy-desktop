import React, { useEffect, useMemo, useRef } from 'react';
import { AlignLeft, X } from 'lucide-react';
import type { SyncedLyricLine } from '../types';

export interface SpotifyLyricsProps {
  trackId?: string;
  text: string;
  synced?: SyncedLyricLine[];
  footer?: string;
  loading: boolean;
  currentTime: number;
  duration: number;
  playing: boolean;
  getCurrentTime?: () => number;
  onSeek?: (timeSec: number) => void;
  onClose?: () => void;
}

function findSyncedLineIndex(synced: SyncedLyricLine[], timeSec: number, offsetSec: number): number {
  const t = timeSec + 0.16 + offsetSec;
  if (synced.length > 0 && t < synced[0].timeSec) return -1;
  let idx = -1;
  for (let i = 0; i < synced.length; i++) {
    if (synced[i].timeSec <= t) idx = i;
    else break;
  }
  return idx;
}

export const SpotifyLyrics: React.FC<SpotifyLyricsProps> = ({
  trackId,
  text,
  synced,
  footer,
  loading,
  currentTime,
  duration,
  playing,
  getCurrentTime,
  onSeek,
  onClose
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const manualPauseUntilRef = useRef(0);
  const [offsetSec, setOffsetSec] = React.useState(0);
  const [rafIdx, setRafIdx] = React.useState<number | null>(null);

  useEffect(() => {
    setOffsetSec(0);
    setRafIdx(null);
    manualPauseUntilRef.current = 0;
  }, [trackId]);

  const isSynced = Boolean(synced && synced.length > 0);

  // P7: High-precision rAF clock while playing so synced lyrics never lag at 1.5x–2x speed
  useEffect(() => {
    if (!playing || !isSynced || !synced?.length || !getCurrentTime) {
      setRafIdx(null);
      return;
    }
    let rafId = 0;
    let disposed = false;
    const tick = () => {
      if (disposed) return;
      const nowTime = getCurrentTime();
      const idx = findSyncedLineIndex(synced, nowTime, offsetSec);
      setRafIdx(prev => (prev === idx ? prev : idx));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [playing, isSynced, synced, offsetSec, getCurrentTime]);

  const plainLines = useMemo(() => {
    if (isSynced || !text) return [];
    return text
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));
  }, [isSynced, text]);

  const nonEmptyPlainIndices = useMemo(() => {
    const indices: number[] = [];
    plainLines.forEach((l, i) => {
      if (l.length > 0) indices.push(i);
    });
    return indices;
  }, [plainLines]);

  const activeLineIndex = useMemo(() => {
    if (isSynced && synced) {
      if (rafIdx !== null && playing) return rafIdx;
      return findSyncedLineIndex(synced, currentTime, offsetSec);
    }
    if (!nonEmptyPlainIndices.length) return -1;
    if (!Number.isFinite(duration) || duration <= 0) return nonEmptyPlainIndices[0];
    const progress = Math.max(0, Math.min(0.9999, currentTime / duration));
    const slot = Math.floor(progress * nonEmptyPlainIndices.length);
    return nonEmptyPlainIndices[Math.min(nonEmptyPlainIndices.length - 1, slot)];
  }, [isSynced, synced, rafIdx, playing, currentTime, offsetSec, duration, nonEmptyPlainIndices]);

  useEffect(() => {
    lineRefs.current.length = isSynced ? (synced?.length || 0) : plainLines.length;
  }, [isSynced, synced?.length, plainLines.length]);

  useEffect(() => {
    if (activeLineIndex < 0) return;
    if (Date.now() < manualPauseUntilRef.current) return;
    const el = lineRefs.current[activeLineIndex];
    const container = scrollRef.current;
    if (!el || !container) return;
    const targetTop = el.offsetTop - container.clientHeight * 0.36 + el.clientHeight / 2;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: prefersReduced ? 'auto' : 'smooth'
      });
    } else {
      container.scrollTop = Math.max(0, targetTop);
    }
  }, [activeLineIndex]);

  const hasContent = isSynced ? synced!.length > 0 : plainLines.length > 0;

  return (
    <aside
      className={`spotify-lyrics-panel${playing ? ' is-playing' : ''}`}
      aria-label="Letra sincronizada"
    >
      <div className="spotify-lyrics-header">
        <span className="spotify-lyrics-title">
          <AlignLeft size={15} />
          <span>Letra</span>
          {!loading && hasContent && (
            <span className={`spotify-sync-badge${isSynced ? ' synced' : ''}`}>
              {isSynced ? 'Sincronizada' : 'Texto'}
            </span>
          )}
        </span>
        <div className="spotify-lyrics-controls">
          {isSynced && (
            <div className="lyrics-offset-group" title="Ajuste fino de sincronia">
              <button
                type="button"
                className="lyrics-offset-btn"
                onClick={() => setOffsetSec(o => Math.max(-5, Number((o - 0.25).toFixed(2))))}
                aria-label="Atrasar letra 0,25s"
              >
                −
              </button>
              <button
                type="button"
                className="lyrics-offset-readout"
                onClick={() => setOffsetSec(0)}
                title="Zerar ajuste de sincronia"
              >
                {offsetSec === 0 ? '0s' : `${offsetSec > 0 ? '+' : ''}${offsetSec.toFixed(2)}s`}
              </button>
              <button
                type="button"
                className="lyrics-offset-btn"
                onClick={() => setOffsetSec(o => Math.min(5, Number((o + 0.25).toFixed(2))))}
                aria-label="Adiantar letra 0,25s"
              >
                +
              </button>
            </div>
          )}
          {onClose && (
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onClose}
              title="Ocultar letra ao lado da capa"
              aria-label="Ocultar letra"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="spotify-lyrics-scroll"
        onWheel={() => {
          manualPauseUntilRef.current = Date.now() + 4000;
        }}
        onTouchMove={() => {
          manualPauseUntilRef.current = Date.now() + 4000;
        }}
      >
        {loading && !hasContent ? (
          <div className="spotify-lyrics-empty">Carregando letra...</div>
        ) : !hasContent ? (
          <div className="spotify-lyrics-empty">
            Letra indisponível para esta faixa.
          </div>
        ) : isSynced && synced ? (
          <div className="spotify-lyrics-lines">
            {synced.map((line, i) => {
              const isActive = i === activeLineIndex;
              const isPast = activeLineIndex >= 0 && i < activeLineIndex;
              const dist = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : 0;
              const stateClass = isActive
                ? 'active'
                : isPast
                  ? 'past'
                  : dist <= 2
                    ? 'near'
                    : 'future';
              return (
                <button
                  key={`sync-${i}-${line.timeSec}`}
                  type="button"
                  ref={el => {
                    lineRefs.current[i] = el;
                  }}
                  className={`spotify-lyric-line clickable ${stateClass}`}
                  onClick={() => onSeek?.(Math.max(0, line.timeSec - offsetSec))}
                  title="Clique para ir para este trecho"
                >
                  {line.text}
                </button>
              );
            })}
            {footer && <div className="spotify-lyrics-footer">{footer}</div>}
          </div>
        ) : (
          <div className="spotify-lyrics-lines">
            {plainLines.map((line, i) => {
              if (!line) {
                return <div key={`gap-${i}`} className="spotify-lyrics-gap" aria-hidden="true" />;
              }
              const isActive = i === activeLineIndex;
              const isPast = activeLineIndex >= 0 && i < activeLineIndex;
              const dist = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : 0;
              const stateClass = isActive
                ? 'active'
                : isPast
                  ? 'past'
                  : dist <= 2
                    ? 'near'
                    : 'future';
              return (
                <p
                  key={`ln-${i}`}
                  ref={el => {
                    lineRefs.current[i] = el;
                  }}
                  className={`spotify-lyric-line ${stateClass}`}
                >
                  {line}
                </p>
              );
            })}
            {footer && <div className="spotify-lyrics-footer">{footer}</div>}
          </div>
        )}
      </div>
    </aside>
  );
};
