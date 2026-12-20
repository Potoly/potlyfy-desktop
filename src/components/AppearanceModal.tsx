import React, { useEffect, useRef } from 'react';
import type { AppearanceSettings } from '../types';

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  dynamic: true,
  light: 4,
  blur: 14,
  opacity: 0.76,
  wave: 100,
  fps: 60
};

export interface AppearanceModalProps {
  open: boolean;
  appearance: AppearanceSettings;
  onChange: (next: AppearanceSettings) => void;
  onReset: () => void;
  onClearCache: () => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  open,
  appearance,
  onChange,
  onReset,
  onClearCache,
  onClose
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        triggerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      wasOpenRef.current = true;

      const dialog = dialogRef.current;
      if (dialog) {
        const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          dialog.focus();
        }
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
        trigger.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const trigger = triggerRef.current;
        triggerRef.current = null;
        if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
          trigger.focus();
        }
      }
    };
  }, []);

  if (!open) return null;

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    if (e.key === 'Tab') {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter(el => el.tabIndex !== -1);

      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (active === last || !dialog.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} onKeyDown={handleKeyDown}>
      <div
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="appearance-modal-title"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <h2 id="appearance-modal-title">Aparência do Potlyfy</h2>

        <label className="modal-row">
          <span>Cores dinâmicas da capa</span>
          <input
            type="checkbox"
            checked={appearance.dynamic}
            onChange={e => onChange({ ...appearance, dynamic: e.target.checked })}
          />
        </label>

        <label className="modal-row">
          <span>Iluminação ambiente</span>
          <span>{appearance.light}</span>
          <input
            type="range"
            min={0}
            max={5}
            step={0.5}
            value={appearance.light}
            onChange={e => onChange({ ...appearance, light: Number(e.target.value) })}
          />
        </label>

        <label className="modal-row">
          <span>Desfoque Liquid Glass</span>
          <span>{appearance.blur}px</span>
          <input
            type="range"
            min={0}
            max={28}
            step={1}
            value={appearance.blur}
            onChange={e => onChange({ ...appearance, blur: Number(e.target.value) })}
          />
        </label>

        <label className="modal-row">
          <span>Opacidade do player</span>
          <span>{Math.round(appearance.opacity * 100)}%</span>
          <input
            type="range"
            min={0.25}
            max={0.95}
            step={0.01}
            value={appearance.opacity}
            onChange={e => onChange({ ...appearance, opacity: Number(e.target.value) })}
          />
        </label>

        <label className="modal-row">
          <span>Altura do Liquid Wave</span>
          <span>{appearance.wave}%</span>
          <input
            type="range"
            min={0}
            max={150}
            step={5}
            value={appearance.wave}
            onChange={e => onChange({ ...appearance, wave: Number(e.target.value) })}
          />
        </label>

        <label className="modal-row">
          <span>Taxa de quadros da onda</span>
          <span>{appearance.fps} fps</span>
          <input
            type="range"
            min={15}
            max={60}
            step={5}
            value={appearance.fps}
            onChange={e => onChange({ ...appearance, fps: Number(e.target.value) })}
          />
        </label>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 8 }}>
          <button type="button" className="pill-btn" onClick={onReset}>
            Restaurar padrões
          </button>
          <button type="button" className="pill-btn" onClick={onClearCache}>
            Limpar Cache
          </button>
          <button type="button" className="pill-btn primary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
