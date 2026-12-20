import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, Volume1 } from 'lucide-react';

export interface VerticalVolumeProps {
  volumePct: number;
  muted: boolean;
  onChangePct: (pct: number) => void;
  onToggleMute: () => void;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export const VerticalVolume: React.FC<VerticalVolumeProps> = ({
  volumePct,
  muted,
  onChangePct,
  onToggleMute
}) => {
  const [dragging, setDragging] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const dragRectRef = useRef<DOMRect | null>(null);

  const shown = clampPct(muted ? 0 : volumePct);

  const shownRef = useRef(shown);
  shownRef.current = shown;
  const onChangePctRef = useRef(onChangePct);
  onChangePctRef.current = onChangePct;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.shiftKey ? 1 : 2;
      const next = shownRef.current + (e.deltaY < 0 ? step : -step);
      setDismissed(false);
      onChangePctRef.current(clampPct(next));
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, []);

  const updateFromY = (clientY: number) => {
    const rect = dragRectRef.current || railRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    onChangePct(clampPct(ratio * 100));
  };

  const handleSliderKeyDown: React.KeyboardEventHandler<HTMLDivElement> = e => {
    const fineStep = e.shiftKey ? 1 : 5;
    let next: number | null = null;

    switch (e.key) {
      case 'ArrowUp':
        next = shown + fineStep;
        break;
      case 'ArrowDown':
        next = shown - fineStep;
        break;
      case 'PageUp':
        next = shown + 10;
        break;
      case 'PageDown':
        next = shown - 10;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
        return;
      default:
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    setDismissed(false);
    onChangePct(clampPct(next));
  };

  const handleWrapKeyDown: React.KeyboardEventHandler<HTMLDivElement> = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
      return;
    }
    if (dismissed && (e.key === 'Enter' || e.key === ' ')) {
      setDismissed(false);
    }
  };

  const handleWrapBlur: React.FocusEventHandler<HTMLDivElement> = e => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDismissed(false);
    }
  };

  const Icon = shown === 0 ? VolumeX : shown < 45 ? Volume1 : Volume2;

  return (
    <div
      ref={wrapRef}
      className={`vol-wrap${dragging ? ' dragging' : ''}${dismissed ? ' dismissed' : ''}`}
      onPointerEnter={() => setDismissed(false)}
      onBlur={handleWrapBlur}
      onKeyDown={handleWrapKeyDown}
    >
      <button
        type="button"
        className="icon-btn"
        onClick={onToggleMute}
        title={muted ? 'Ativar som' : 'Silenciar'}
        aria-label={muted ? 'Ativar som' : 'Silenciar'}
      >
        <Icon size={19} />
      </button>
      <div className="vol-pop" data-dismissed={dismissed ? 'true' : 'false'}>
        <div className="vol-card">
          <span className="vol-pct">{shown}%</span>
          <div
            className="vol-track"
            role="slider"
            tabIndex={0}
            aria-label="Volume"
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={shown}
            aria-valuetext={`${shown}%`}
            onFocus={() => setDismissed(false)}
            onKeyDown={handleSliderKeyDown}
            onPointerDown={e => {
              e.preventDefault();
              setDismissed(false);
              dragRectRef.current = railRef.current?.getBoundingClientRect() || null;
              setDragging(true);
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {}
              updateFromY(e.clientY);
            }}
            onPointerMove={e => {
              if (!dragging) return;
              updateFromY(e.clientY);
            }}
            onPointerUp={e => {
              setDragging(false);
              dragRectRef.current = null;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {}
            }}
            onPointerCancel={() => {
              setDragging(false);
              dragRectRef.current = null;
            }}
          >
            <div ref={railRef} className="vol-rail">
              <div className="vol-fill" style={{ height: `${shown}%` }} />
              <div className="vol-thumb" style={{ bottom: `${shown}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
