import React, { useEffect, useRef } from 'react';
import { formatTime } from '../utils/playerState';

export interface LiquidWaveProps {
  currentTime: number;
  duration: number;
  playing: boolean;
  volumePct: number;
  accent: [number, number, number];
  waveScale: number;
  fps: number;
  onSeek: (timeSec: number) => void;
}

const WAVE_H = 26;
const BASE_Y = 19;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export const LiquidWave: React.FC<LiquidWaveProps> = ({
  currentTime,
  duration,
  playing,
  volumePct,
  accent,
  waveScale,
  fps,
  onSeek
}) => {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeCurrentTime = Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scheduleRef = useRef<() => void>(() => {});
  const stateRef = useRef({
    currentTime: safeCurrentTime,
    duration: safeDuration,
    playing,
    volumePct,
    accent,
    waveScale,
    fps,
    scrub: null as number | null,
    displayProg: safeDuration > 0 ? Math.max(0, Math.min(1, safeCurrentTime / safeDuration)) : 0,
    amp: 0,
    thumb: 5.4,
    phase: 0
  });

  stateRef.current.currentTime = safeCurrentTime;
  stateRef.current.duration = safeDuration;
  stateRef.current.playing = playing;
  stateRef.current.volumePct = volumePct;
  stateRef.current.accent = accent;
  stateRef.current.waveScale = waveScale;
  stateRef.current.fps = fps;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cssW = 0;
    let raf = 0;
    let lastMs = 0;
    let disposed = false;

    const drawLayer = (
      padX: number,
      playX: number,
      usableW: number,
      ampScale: number,
      speedMult: number,
      phaseOffset: number,
      maxAmpPx: number,
      freq: number,
      fillStyle: CanvasGradient
    ) => {
      const span = playX - padX;
      if (span <= 3 || ampScale <= 0.01) return;
      const steps = 36;
      ctx.beginPath();
      ctx.moveTo(padX, BASE_Y);
      let prevX = padX;
      let prevY = BASE_Y;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = padX + t * span;
        const uGlobal = (x - padX) / usableW;
        const env = Math.sin(t * Math.PI);
        const wA = Math.sin(
          uGlobal * Math.PI * freq + stateRef.current.phase * speedMult + phaseOffset
        );
        const wB = Math.sin(
          uGlobal * Math.PI * (freq * 0.56) -
            stateRef.current.phase * (speedMult * 0.68) +
            phaseOffset * 1.35
        );
        const hNorm = Math.max(0, 0.56 + 0.34 * wA + 0.24 * wB);
        const y = BASE_Y - hNorm * env * maxAmpPx * ampScale;
        ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
        prevX = x;
        prevY = y;
      }
      ctx.lineTo(playX, BASE_Y);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
    };

    const paintFrame = () => {
      if (cssW <= 0) return;
      const s = stateRef.current;
      const [r, g, b] = s.accent;
      const padX = 10;
      const usableW = Math.max(1, cssW - padX * 2);
      const playX = padX + Math.max(0, Math.min(1, s.displayProg)) * usableW;

      ctx.clearRect(0, 0, cssW, WAVE_H);
      ctx.lineCap = 'round';

      // Fundo
      ctx.beginPath();
      ctx.moveTo(padX, BASE_Y);
      ctx.lineTo(padX + usableW, BASE_Y);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.stroke();

      // Ondas duplas estilo OneUiWaveBarView.kt
      if (s.amp > 0.02 && playX - padX > 4) {
        const gBack = ctx.createLinearGradient(0, 2, 0, BASE_Y);
        gBack.addColorStop(0, `rgba(${r},${g},${b},0.34)`);
        gBack.addColorStop(1, `rgba(${r},${g},${b},0.05)`);
        drawLayer(padX, playX, usableW, s.amp * 0.85, 0.78, 1.9, 13.5, 4.4, gBack);

        const gFront = ctx.createLinearGradient(0, 4, 0, BASE_Y);
        gFront.addColorStop(0, `rgba(${r},${g},${b},0.78)`);
        gFront.addColorStop(1, `rgba(${r},${g},${b},0.14)`);
        drawLayer(padX, playX, usableW, s.amp, 1.15, 0, 11.5, 6.2, gFront);
      }

      // Linha reproduzida
      if (playX > padX) {
        ctx.beginPath();
        ctx.moveTo(padX, BASE_Y);
        ctx.lineTo(playX, BASE_Y);
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.stroke();
      }

      // Bolinha (thumb)
      ctx.beginPath();
      ctx.arc(playX, BASE_Y, s.thumb, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.stroke();
    };

    const tick = (now: number) => {
      raf = 0;
      if (disposed || document.hidden || cssW <= 0) return;

      const s = stateRef.current;
      const reduced = prefersReducedMotion();
      const targetProg =
        s.scrub !== null
          ? s.scrub
          : s.duration > 0
            ? Math.max(0, Math.min(1, s.currentTime / s.duration))
            : 0;

      if (reduced && s.scrub === null) {
        s.amp = 0;
        s.thumb = 5.4;
        s.displayProg = targetProg;
        lastMs = now;
        paintFrame();
        return;
      }

      const minGap = 1000 / Math.max(15, s.fps) - 1;
      if (lastMs && now - lastMs < minGap) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const dt = lastMs ? Math.min(0.06, Math.max(0.001, (now - lastMs) / 1000)) : 0.016;
      lastMs = now;

      const vol = Math.max(0, Math.min(1, s.volumePct / 100));
      const targetAmp =
        s.playing && !reduced
          ? (vol <= 0.001 ? 0.22 : 0.52 + 0.62 * Math.pow(vol, 0.42)) * (s.waveScale / 100)
          : 0;
      s.amp += (targetAmp - s.amp) * Math.min(1, dt * 10);

      const targetThumb = s.scrub !== null ? 7.4 : 5.4;
      s.thumb += (targetThumb - s.thumb) * Math.min(1, dt * 16);

      if (s.playing && !reduced && s.amp > 0.01) {
        s.phase = (s.phase + dt * 2.75) % (Math.PI * 40);
      }

      const diff = targetProg - s.displayProg;
      if (Math.abs(diff) > 0.0006) {
        s.displayProg += diff * (1 - Math.exp(-dt * (s.scrub !== null ? 32 : 14)));
      } else {
        s.displayProg = targetProg;
      }

      const settled =
        !s.playing &&
        s.scrub === null &&
        Math.abs(targetAmp - s.amp) < 0.002 &&
        Math.abs(targetThumb - s.thumb) < 0.02 &&
        Math.abs(targetProg - s.displayProg) < 0.0006;

      if (settled) {
        s.amp = targetAmp;
        s.thumb = targetThumb;
        s.displayProg = targetProg;
        paintFrame();
        return;
      }

      paintFrame();
      raf = requestAnimationFrame(tick);
    };

    const scheduleDraw = () => {
      if (disposed || document.hidden || cssW <= 0) return;
      if (!raf) {
        raf = requestAnimationFrame(tick);
      }
    };

    scheduleRef.current = scheduleDraw;

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      cssW = canvas.clientWidth || 0;
      if (cssW <= 0) return;
      canvas.width = Math.round(cssW * ratio);
      canvas.height = Math.round(WAVE_H * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      scheduleDraw();
    };
    resize();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const onVisibility = () => {
      if (!document.hidden) {
        lastMs = 0;
        scheduleDraw();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const onMotionChange = () => scheduleDraw();
    mq?.addEventListener?.('change', onMotionChange);

    scheduleDraw();

    return () => {
      disposed = true;
      scheduleRef.current = () => {};
      cancelAnimationFrame(raf);
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      mq?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  useEffect(() => {
    scheduleRef.current();
  }, [currentTime, duration, playing, volumePct, accent, waveScale, fps]);

  const calcRatio = (clientX: number) => {
    const el = canvasRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const padX = 10;
    const usableW = Math.max(1, rect.width - padX * 2);
    return Math.max(0, Math.min(1, (clientX - rect.left - padX) / usableW));
  };

  const maxSec = Math.max(0, Math.round(safeDuration));
  const nowSec = Math.max(0, Math.min(maxSec, Math.round(safeCurrentTime)));

  const handleKeyDown: React.KeyboardEventHandler<HTMLCanvasElement> = e => {
    const dur = safeDuration;
    const cur = Math.min(dur, safeCurrentTime);
    const step = e.shiftKey ? 1 : 5;
    let nextTime: number | null = null;

    switch (e.key) {
      case 'ArrowLeft':
        nextTime = Math.max(0, cur - step);
        break;
      case 'ArrowRight':
        nextTime = Math.min(dur, cur + step);
        break;
      case 'Home':
        nextTime = 0;
        break;
      case 'End':
        nextTime = dur;
        break;
      default:
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    if (dur > 0 && Number.isFinite(nextTime)) {
      onSeek(nextTime);
      scheduleRef.current();
    }
  };

  return (
    <canvas
      ref={canvasRef}
      className="potly-wave"
      tabIndex={0}
      role="slider"
      aria-label="Progresso da faixa"
      aria-valuemin={0}
      aria-valuemax={maxSec}
      aria-valuenow={nowSec}
      aria-valuetext={formatTime(safeCurrentTime)}
      onKeyDown={handleKeyDown}
      onPointerDown={e => {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
        const ratio = calcRatio(e.clientX);
        stateRef.current.scrub = ratio;
        scheduleRef.current();
      }}
      onPointerMove={e => {
        if (stateRef.current.scrub === null) return;
        stateRef.current.scrub = calcRatio(e.clientX);
        scheduleRef.current();
      }}
      onPointerUp={e => {
        if (stateRef.current.scrub === null) return;
        const ratio = calcRatio(e.clientX);
        stateRef.current.scrub = null;
        if (stateRef.current.duration > 0 && Number.isFinite(stateRef.current.duration)) {
          onSeek(ratio * stateRef.current.duration);
        }
        scheduleRef.current();
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
      }}
      onPointerCancel={() => {
        stateRef.current.scrub = null;
        scheduleRef.current();
      }}
    />
  );
};
