import React, { useState } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, act } from '@testing-library/react';
import { VerticalVolume } from '../src/components/VerticalVolume';
import { LiquidWave } from '../src/components/LiquidWave';
import { AppearanceModal, DEFAULT_APPEARANCE } from '../src/components/AppearanceModal';

describe('VerticalVolume accessibility & interaction', () => {
  it('exposes slider ARIA attributes, handles keyboard arrows/Home/End/Escape, and keeps speaker click mute-only', () => {
    const onChangePct = vi.fn();
    const onToggleMute = vi.fn();

    const { container } = render(
      <VerticalVolume volumePct={40} muted={false} onChangePct={onChangePct} onToggleMute={onToggleMute} />
    );

    const muteBtn = screen.getByRole('button', { name: /silenciar/i });
    fireEvent.click(muteBtn);
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(onChangePct).not.toHaveBeenCalled();

    const slider = screen.getByRole('slider', { name: /volume/i });
    expect(slider).toHaveAttribute('tabindex', '0');
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '100');
    expect(slider).toHaveAttribute('aria-valuenow', '40');
    expect(slider).toHaveAttribute('aria-valuetext', '40%');

    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(onChangePct).toHaveBeenLastCalledWith(45);

    fireEvent.keyDown(slider, { key: 'ArrowUp', shiftKey: true });
    expect(onChangePct).toHaveBeenLastCalledWith(41);

    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(onChangePct).toHaveBeenLastCalledWith(35);

    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(onChangePct).toHaveBeenLastCalledWith(50);

    fireEvent.keyDown(slider, { key: 'PageDown' });
    expect(onChangePct).toHaveBeenLastCalledWith(30);

    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onChangePct).toHaveBeenLastCalledWith(0);

    fireEvent.keyDown(slider, { key: 'End' });
    expect(onChangePct).toHaveBeenLastCalledWith(100);

    // Escape sets dismissed state on .vol-wrap and .vol-pop
    fireEvent.keyDown(slider, { key: 'Escape' });
    const wrap = container.querySelector('.vol-wrap');
    const pop = container.querySelector('.vol-pop');
    expect(wrap).toHaveClass('dismissed');
    expect(pop).toHaveAttribute('data-dismissed', 'true');

    // PointerEnter clears dismissed
    fireEvent.pointerEnter(wrap!);
    expect(wrap).not.toHaveClass('dismissed');
    expect(pop).toHaveAttribute('data-dismissed', 'false');
  });

  it('registers wheel listener with { passive: false } and adjusts volume on wheel', () => {
    const onChangePct = vi.fn();
    const onToggleMute = vi.fn();
    const addSpy = vi.spyOn(HTMLDivElement.prototype, 'addEventListener');

    const { container } = render(
      <VerticalVolume volumePct={50} muted={false} onChangePct={onChangePct} onToggleMute={onToggleMute} />
    );

    const hasNonPassiveWheel = addSpy.mock.calls.some(
      ([type, , opts]) =>
        type === 'wheel' && typeof opts === 'object' && opts !== null && opts.passive === false
    );
    expect(hasNonPassiveWheel).toBe(true);

    const wrap = container.querySelector('.vol-wrap')!;
    fireEvent.wheel(wrap, { deltaY: -100 });
    expect(onChangePct).toHaveBeenLastCalledWith(52);
    addSpy.mockRestore();
  });
});

describe('LiquidWave accessibility, reduced motion & idle RAF stop', () => {
  let rafQueue: Array<FrameRequestCallback> = [];
  let origRaf: typeof requestAnimationFrame;
  let origCaf: typeof cancelAnimationFrame;

  beforeEach(() => {
    rafQueue = [];
    origRaf = globalThis.requestAnimationFrame;
    origCaf = globalThis.cancelAnimationFrame;
    let nextId = 1;
    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextId++;
    });
    globalThis.cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCaf;
  });

  it('exposes slider ARIA attributes and handles ArrowLeft/ArrowRight/Home/End seeking', () => {
    const onSeek = vi.fn();
    render(
      <LiquidWave
        currentTime={30}
        duration={180}
        playing={false}
        volumePct={60}
        accent={[215, 85, 55]}
        waveScale={100}
        fps={60}
        onSeek={onSeek}
      />
    );

    const slider = screen.getByRole('slider', { name: /progresso da faixa/i });
    expect(slider).toHaveAttribute('tabindex', '0');
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '180');
    expect(slider).toHaveAttribute('aria-valuenow', '30');
    expect(slider).toHaveAttribute('aria-valuetext', '0:30');

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenLastCalledWith(35);

    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(onSeek).toHaveBeenLastCalledWith(31);

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onSeek).toHaveBeenLastCalledWith(25);

    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onSeek).toHaveBeenLastCalledWith(0);

    fireEvent.keyDown(slider, { key: 'End' });
    expect(onSeek).toHaveBeenLastCalledWith(180);
  });

  it('stops scheduling requestAnimationFrame when settled idle or under prefers-reduced-motion', () => {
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

    const { container } = render(
      <LiquidWave
        currentTime={10}
        duration={100}
        playing={true}
        volumePct={80}
        accent={[215, 85, 55]}
        waveScale={100}
        fps={60}
        onSeek={vi.fn()}
      />
    );

    const canvas = container.querySelector('canvas')!;
    Object.defineProperty(canvas, 'clientWidth', { configurable: true, value: 400 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });

    // Under reduced motion, firing the scheduled frame paints once and does NOT schedule another RAF
    const initialQueued = rafQueue.splice(0, rafQueue.length);
    for (const cb of initialQueued) {
      act(() => {
        cb(performance.now() + 20);
      });
    }
    expect(rafQueue.length).toBe(0);
  });
});

describe('AppearanceModal dialog accessibility & focus trap', () => {
  function ModalHarness() {
    const [open, setOpen] = useState(false);
    const [app, setApp] = useState(DEFAULT_APPEARANCE);
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)}>
          Abrir Aparência
        </button>
        <AppearanceModal
          open={open}
          appearance={app}
          onChange={setApp}
          onReset={() => setApp(DEFAULT_APPEARANCE)}
          onClearCache={vi.fn()}
          onClose={() => setOpen(false)}
        />
      </div>
    );
  }

  it('sets dialog ARIA, moves initial focus inside, traps Tab/Shift+Tab, closes on Escape, and restores focus', () => {
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: /abrir aparência/i });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'appearance-modal-title');
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Focusable elements inside modal: checkbox, 5 sliders, 3 buttons
    const closeBtn = screen.getByRole('button', { name: /^fechar$/i });
    const checkbox = dialog.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(document.activeElement).toBe(checkbox);

    // Shift+Tab on first focusable wraps to last (Fechar)
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    // Tab on last focusable wraps to first (checkbox)
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(checkbox);

    // Escape closes and restores focus to trigger
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it('invokes onChange, onReset, onClearCache, and backdrop onClose', () => {
    const onChange = vi.fn();
    const onReset = vi.fn();
    const onClearCache = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <AppearanceModal
        open={true}
        appearance={DEFAULT_APPEARANCE}
        onChange={onChange}
        onReset={onReset}
        onClearCache={onClearCache}
        onClose={onClose}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /restaurar padrões/i }));
    expect(onReset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /limpar cache/i }));
    expect(onClearCache).toHaveBeenCalledTimes(1);

    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_APPEARANCE, dynamic: false });

    const backdrop = container.querySelector('.modal-backdrop')!;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
