interface AudioChain {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  compressor: DynamicsCompressorNode;
  makeup: GainNode;
}

class AudioNormalizerManager {
  private chains = new WeakMap<HTMLMediaElement, AudioChain>();

  sync(el: HTMLMediaElement | null, enabled: boolean): void {
    if (!el || typeof window === 'undefined') return;
    let chain = this.chains.get(el);

    if (!chain) {
      if (!enabled) return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(el);
        const compressor = ctx.createDynamicsCompressor();
        const makeup = ctx.createGain();
        source.connect(compressor);
        compressor.connect(makeup);
        makeup.connect(ctx.destination);
        chain = { ctx, source, compressor, makeup };
        this.chains.set(el, chain);
      } catch {
        return;
      }
    }

    const now = chain.ctx.currentTime;
    try {
      if (enabled) {
        chain.compressor.threshold.setTargetAtTime(-20, now, 0.03);
        chain.compressor.knee.setTargetAtTime(24, now, 0.03);
        chain.compressor.ratio.setTargetAtTime(6, now, 0.03);
        chain.compressor.attack.setTargetAtTime(0.005, now, 0.03);
        chain.compressor.release.setTargetAtTime(0.2, now, 0.03);
        chain.makeup.gain.setTargetAtTime(1.35, now, 0.04);
        if (chain.ctx.state === 'suspended') {
          chain.ctx.resume().catch(() => {});
        }
      } else {
        chain.compressor.threshold.setTargetAtTime(0, now, 0.03);
        chain.compressor.knee.setTargetAtTime(0, now, 0.03);
        chain.compressor.ratio.setTargetAtTime(1, now, 0.03);
        chain.makeup.gain.setTargetAtTime(1, now, 0.04);
      }
    } catch {}
  }

  resume(el: HTMLMediaElement | null): void {
    if (!el) return;
    const chain = this.chains.get(el);
    if (chain && chain.ctx.state === 'suspended') {
      chain.ctx.resume().catch(() => {});
    }
  }
}

export const audioNormalizer = new AudioNormalizerManager();

export interface CrossfadeEnvelope {
  gainMultiplier: number;
  shouldAdvanceEarly: boolean;
}

export function computeCrossfadeEnvelope(
  currentTime: number,
  duration: number,
  crossfadeSec: number,
  fadeInElapsedSec: number | null
): CrossfadeEnvelope {
  if (!Number.isFinite(crossfadeSec) || crossfadeSec <= 0) {
    return { gainMultiplier: 1, shouldAdvanceEarly: false };
  }

  let gain = 1;
  const fadeInDur = Math.min(crossfadeSec * 0.65, 3);
  if (fadeInElapsedSec !== null && fadeInElapsedSec >= 0 && fadeInElapsedSec < fadeInDur && fadeInDur > 0) {
    const ratio = Math.max(0, Math.min(1, fadeInElapsedSec / fadeInDur));
    gain = Math.min(gain, Math.max(0.05, Math.sin(ratio * (Math.PI / 2))));
  }

  let shouldAdvanceEarly = false;
  if (Number.isFinite(duration) && duration > crossfadeSec + 3 && Number.isFinite(currentTime) && currentTime >= 0) {
    const remaining = duration - currentTime;
    if (remaining <= crossfadeSec && remaining >= 0) {
      const progress = Math.max(0, Math.min(1, (crossfadeSec - remaining) / crossfadeSec));
      const outGain = Math.max(0.02, Math.cos(progress * (Math.PI / 2)));
      gain = Math.min(gain, outGain);
      if (remaining <= 0.35) {
        shouldAdvanceEarly = true;
      }
    }
  }

  return { gainMultiplier: gain, shouldAdvanceEarly };
}
