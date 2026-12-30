import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Heart,
  Loader2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from 'lucide-react';
import type { SyncedLyricLine, Track } from '../types';
import type { RepeatMode } from '../utils/playerState';
import { CoverImage } from './CoverImage';

export interface FullscreenPlayerProps {
  track: Track;
  text: string;
  synced?: SyncedLyricLine[];
  loadingLyrics: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  liked: boolean;
  volumePct: number;
  muted: boolean;
  getCurrentTime?: () => number;
  downloadStatus?: 'idle' | 'downloading' | 'done';
  downloadPct?: number;
  copied?: boolean;
  onDownload?: () => void;
  onCopyLink?: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onSeek: (timeSec: number) => void;
  onChangeVolume: (pct: number) => void;
  onToggleMute: () => void;
  onExit: () => void;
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

function formatTime(sec: number): string {
  const s = Number.isFinite(sec) && sec >= 0 ? Math.floor(sec) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const FullscreenPlayer: React.FC<FullscreenPlayerProps> = ({
  track,
  text,
  synced,
  loadingLyrics,
  playing,
  currentTime,
  duration,
  shuffle,
  repeat,
  liked,
  volumePct,
  muted,
  getCurrentTime,
  downloadStatus = 'idle',
  downloadPct = 0,
  copied = false,
  onDownload,
  onCopyLink,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onExit
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const manualPauseUntilRef = useRef(0);
  const [offsetSec, setOffsetSec] = useState(0);
  const [rafIdx, setRafIdx] = useState<number | null>(null);

  useEffect(() => {
    setOffsetSec(0);
    setRafIdx(null);
    manualPauseUntilRef.current = 0;
  }, [track.videoId]);

  const isSynced = Boolean(synced && synced.length > 0);

  useEffect(() => {
    if (!playing || !isSynced || !synced?.length || !getCurrentTime) {
      setRafIdx(null);
      return;
    }
    let rafId = 0;
    let disposed = false;
    const tick = () => {
      if (disposed) return;
      const idx = findSyncedLineIndex(synced, getCurrentTime(), offsetSec);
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
    if (text.startsWith('Letra indisponível') || text.startsWith('Não foi possível')) return [];
    return text
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));
  }, [isSynced, text]);

  const nonEmptyPlainIndices = useMemo(() => {
    const out: number[] = [];
    plainLines.forEach((l, i) => {
      if (l.length > 0) out.push(i);
    });
    return out;
  }, [plainLines]);

  const hasLyrics = isSynced ? synced!.length > 0 : nonEmptyPlainIndices.length > 0;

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
    const targetTop = el.offsetTop - container.clientHeight * 0.38 + el.clientHeight / 2;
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

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progressPct = safeDuration > 0 ? Math.max(0, Math.min(100, (currentTime / safeDuration) * 100)) : 0;
  const displayVol = muted ? 0 : volumePct;

  const displayArtists = useMemo(() => {
    if (track.artistLinks?.length) {
      return track.artistLinks.map(a => a.name).join(', ');
    }
    return (track.artists || '').split(/·|•/)[0]?.trim() || track.artists || '';
  }, [track.artistLinks, track.artists]);

  const getDistanceClass = (idx: number) => {
    if (activeLineIndex < 0) return idx === 0 ? 'near-1' : idx <= 2 ? 'near-2' : 'far';
    if (idx === activeLineIndex) return 'active';
    const dist = Math.abs(idx - activeLineIndex);
    const dir = idx < activeLineIndex ? 'past ' : '';
    if (dist === 1) return `${dir}near-1`;
    if (dist === 2) return `${dir}near-2`;
    return `${dir}far`;
  };

  return (
    <div className="fs-player" role="dialog" aria-modal="true" aria-label="Reprodutor em tela cheia">
      {/* Blurred full-bleed cover backdrop */}
      <div
        className="fs-bg-art"
        style={track.cover ? { backgroundImage: `url("${track.cover}")` } : undefined}
        aria-hidden="true"
      />
      <div className="fs-bg-vignette" aria-hidden="true" />

      <div className={`fs-player-grid${hasLyrics || loadingLyrics ? '' : ' no-lyrics'}`}>
        {/* Left Column: Art + Metadata + Controls + Seek + Utilities */}
        <div className="fs-left">
          <div className="fs-cover-wrap">
            {track.cover ? (
              <CoverImage
                className={`fs-cover${playing ? '' : ' paused'}`}
                src={track.cover}
                alt={track.title}
                onClick={onTogglePlay}
              />
            ) : (
              <div className="fs-cover fs-cover-empty" onClick={onTogglePlay} />
            )}
          </div>

          <div className="fs-meta">
            <h1 className="fs-title">{track.title}</h1>
            {displayArtists && <p className="fs-artist">{displayArtists}</p>}
          </div>

          <div className="fs-controls">
            <button
              type="button"
              className={`fs-icon-btn${shuffle ? ' active' : ''}`}
              onClick={onToggleShuffle}
              title="Modo Aleatório (S)"
              aria-label="Modo Aleatório"
              aria-pressed={shuffle}
            >
              <Shuffle size={18} />
            </button>
            <button
              type="button"
              className="fs-icon-btn"
              onClick={onPrev}
              title="Anterior (P)"
              aria-label="Faixa anterior"
            >
              <SkipBack size={21} fill="currentColor" />
            </button>
            <button
              type="button"
              className="fs-play-btn"
              onClick={onTogglePlay}
              title={playing ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'}
              aria-label={playing ? 'Pausar' : 'Reproduzir'}
            >
              {playing ? (
                <Pause size={21} fill="currentColor" color="currentColor" />
              ) : (
                <Play size={21} fill="currentColor" color="currentColor" style={{ marginLeft: 2 }} />
              )}
            </button>
            <button
              type="button"
              className="fs-icon-btn"
              onClick={onNext}
              title="Próxima (N)"
              aria-label="Próxima faixa"
            >
              <SkipForward size={21} fill="currentColor" />
            </button>
            <button
              type="button"
              className={`fs-icon-btn${repeat !== 'off' ? ' active' : ''}`}
              onClick={onCycleRepeat}
              title={
                repeat === 'one'
                  ? 'Repetir 1 faixa (R)'
                  : repeat === 'all'
                    ? 'Repetir tudo (R)'
                    : 'Repetição desativada (R)'
              }
              aria-label="Repetir"
              aria-pressed={repeat !== 'off'}
            >
              {repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
            </button>
          </div>

          <div className="fs-progress-row">
            <span className="fs-time">{formatTime(currentTime)}</span>
            <div className="fs-seek-wrap">
              <div className="fs-seek-bg">
                <div className="fs-seek-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <input
                type="range"
                className="fs-seek-input"
                min={0}
                max={safeDuration || 100}
                step={0.1}
                value={safeDuration > 0 ? Math.min(safeDuration, currentTime) : 0}
                disabled={safeDuration <= 0}
                aria-label="Progresso da faixa"
                onChange={e => onSeek(Number(e.target.value))}
              />
            </div>
            <span className="fs-time">{formatTime(safeDuration)}</span>
          </div>

          <div className="fs-utils">
            <button
              type="button"
              className={`fs-util-btn${liked ? ' liked' : ''}`}
              onClick={onToggleLike}
              title={liked ? 'Remover curtida' : 'Curtir música'}
              aria-label={liked ? 'Remover curtida' : 'Curtir música'}
              aria-pressed={liked}
            >
              <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
            </button>

            {onDownload && (
              <button
                type="button"
                className={`fs-util-btn${downloadStatus === 'done' ? ' downloaded' : ''}`}
                onClick={onDownload}
                disabled={downloadStatus === 'downloading'}
                title={
                  downloadStatus === 'downloading'
                    ? `Baixando... ${downloadPct}%`
                    : downloadStatus === 'done'
                      ? 'Música baixada (clique para abrir na pasta)'
                      : 'Baixar música no aparelho'
                }
                aria-label="Baixar música no aparelho"
              >
                {downloadStatus === 'downloading' ? (
                  <Loader2 size={16} className="spin" />
                ) : downloadStatus === 'done' ? (
                  <Check size={16} />
                ) : (
                  <Download size={16} />
                )}
              </button>
            )}

            {onCopyLink && (
              <button
                type="button"
                className={`fs-util-btn${copied ? ' copied' : ''}`}
                onClick={onCopyLink}
                title={copied ? 'Link copiado!' : 'Copiar link'}
                aria-label="Copiar link"
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
            )}

            <div className="fs-vol-group">
              <button
                type="button"
                className="fs-util-btn"
                onClick={onToggleMute}
                title={muted ? 'Ativar som (M)' : 'Silenciar (M)'}
                aria-label={muted ? 'Ativar som' : 'Silenciar'}
              >
                {muted || volumePct === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                className="fs-vol-slider"
                min={0}
                max={100}
                value={displayVol}
                aria-label="Volume"
                onChange={e => onChangeVolume(Number(e.target.value))}
              />
            </div>

            {isSynced && (
              <div className="fs-offset-group" title="Ajuste fino de sincronia da letra">
                <button
                  type="button"
                  className="fs-offset-btn"
                  onClick={() => setOffsetSec(o => Math.max(-5, Number((o - 0.25).toFixed(2))))}
                  aria-label="Atrasar letra"
                >
                  −
                </button>
                <button
                  type="button"
                  className="fs-offset-val"
                  onClick={() => setOffsetSec(0)}
                  title="Zerar ajuste de sincronia"
                >
                  {offsetSec === 0 ? '0s' : `${offsetSec > 0 ? '+' : ''}${offsetSec.toFixed(2)}s`}
                </button>
                <button
                  type="button"
                  className="fs-offset-btn"
                  onClick={() => setOffsetSec(o => Math.min(5, Number((o + 0.25).toFixed(2))))}
                  aria-label="Adiantar letra"
                >
                  +
                </button>
              </div>
            )}

            <button
              type="button"
              className="fs-util-btn"
              onClick={onExit}
              title="Sair da tela cheia (Esc)"
              aria-label="Sair da tela cheia"
            >
              <Minimize2 size={16} />
            </button>
          </div>
        </div>

        {/* Right Column: Borderless depth-of-field synced lyrics */}
        {(hasLyrics || loadingLyrics) && (
          <div
            ref={scrollRef}
            className="fs-lyrics-scroll"
            onWheel={() => {
              manualPauseUntilRef.current = Date.now() + 4000;
            }}
            onTouchMove={() => {
              manualPauseUntilRef.current = Date.now() + 4000;
            }}
          >
            {loadingLyrics && !hasLyrics ? (
              <div className="fs-lyrics-loading">Carregando letra...</div>
            ) : isSynced && synced ? (
              <div className="fs-lyrics-lines">
                {synced.map((line, i) => (
                  <button
                    key={`fs-${i}-${line.timeSec}`}
                    type="button"
                    ref={el => {
                      lineRefs.current[i] = el;
                    }}
                    className={`fs-lyric-line clickable ${getDistanceClass(i)}`}
                    onClick={() => onSeek(Math.max(0, line.timeSec - offsetSec))}
                  >
                    {line.text}
                  </button>
                ))}
              </div>
            ) : (
              <div className="fs-lyrics-lines">
                {plainLines.map((line, i) =>
                  line ? (
                    <p
                      key={`fsp-${i}`}
                      ref={el => {
                        lineRefs.current[i] = el;
                      }}
                      className={`fs-lyric-line ${getDistanceClass(i)}`}
                    >
                      {line}
                    </p>
                  ) : (
                    <div key={`fsg-${i}`} className="fs-lyrics-gap" aria-hidden="true" />
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
