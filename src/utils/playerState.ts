export type RepeatMode = 'off' | 'all' | 'one';

export type RequestChannel =
  | 'collection'
  | 'stream'
  | 'upNext'
  | 'search'
  | 'suggestions'
  | 'lyrics'
  | 'related'
  | 'explore'
  | 'library'
  | 'home';

export interface RequestTracker {
  next: (channel: RequestChannel | (string & {})) => number;
  isCurrent: (channel: RequestChannel | (string & {}), id: number) => boolean;
  current: (channel: RequestChannel | (string & {})) => number;
  reset: (channel?: RequestChannel | (string & {})) => void;
}

export function createRequestTracker(): RequestTracker {
  const counters = new Map<string, number>();

  return {
    next(channel: string): number {
      const nextId = (counters.get(channel) ?? 0) + 1;
      counters.set(channel, nextId);
      return nextId;
    },
    isCurrent(channel: string, id: number): boolean {
      return id > 0 && counters.get(channel) === id;
    },
    current(channel: string): number {
      return counters.get(channel) ?? 0;
    },
    reset(channel?: string): void {
      if (channel !== undefined) {
        counters.delete(channel);
      } else {
        counters.clear();
      }
    }
  };
}

export function removeQueueItem<T>(
  queue: readonly T[],
  queueIndex: number,
  removeIdx: number
): { queue: T[]; queueIndex: number; removedCurrent: boolean } {
  if (removeIdx < 0 || removeIdx >= queue.length) {
    return { queue: [...queue], queueIndex, removedCurrent: false };
  }

  const nextQueue = queue.filter((_, idx) => idx !== removeIdx);
  const removedCurrent = removeIdx === queueIndex;

  if (nextQueue.length === 0) {
    return { queue: [], queueIndex: -1, removedCurrent };
  }

  if (removeIdx < queueIndex) {
    return { queue: nextQueue, queueIndex: queueIndex - 1, removedCurrent: false };
  }

  if (removedCurrent) {
    return {
      queue: nextQueue,
      queueIndex: Math.min(queueIndex, nextQueue.length - 1),
      removedCurrent: true
    };
  }

  return { queue: nextQueue, queueIndex, removedCurrent: false };
}

export function moveQueueItem<T>(
  queue: readonly T[],
  queueIndex: number,
  fromIdx: number,
  toIdx: number
): { queue: T[]; queueIndex: number } {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    fromIdx >= queue.length ||
    toIdx < 0 ||
    toIdx >= queue.length
  ) {
    return { queue: [...queue], queueIndex };
  }

  const nextQueue = [...queue];
  const [moved] = nextQueue.splice(fromIdx, 1);
  nextQueue.splice(toIdx, 0, moved);

  let nextIndex = queueIndex;
  if (queueIndex === fromIdx) {
    nextIndex = toIdx;
  } else if (fromIdx < queueIndex && toIdx >= queueIndex) {
    nextIndex = queueIndex - 1;
  } else if (fromIdx > queueIndex && toIdx <= queueIndex) {
    nextIndex = queueIndex + 1;
  }

  return { queue: nextQueue, queueIndex: nextIndex };
}

export function clearQueue<T>(
  queue: readonly T[],
  queueIndex: number,
  keepCurrent = true
): { queue: T[]; queueIndex: number } {
  if (!keepCurrent || queueIndex < 0 || queueIndex >= queue.length) {
    return { queue: [], queueIndex: -1 };
  }
  return { queue: [queue[queueIndex]], queueIndex: 0 };
}

export function computeNextIndex(
  queueLength: number,
  queueIndex: number,
  shuffle: boolean,
  repeat: RepeatMode,
  isAutoEnd: boolean,
  randFn: () => number = Math.random,
  remainingIndices?: readonly number[]
): number {
  if (queueLength <= 0) return -1;

  if (isAutoEnd && repeat === 'one') {
    return queueIndex >= 0 && queueIndex < queueLength ? queueIndex : 0;
  }

  if (shuffle) {
    if (queueLength === 1) {
      return repeat === 'off' && isAutoEnd ? -1 : 0;
    }

    if (remainingIndices !== undefined) {
      const pool = remainingIndices.filter(
        i => i >= 0 && i < queueLength && i !== queueIndex
      );
      if (pool.length > 0) {
        const pick = Math.max(0, Math.min(pool.length - 1, Math.floor(randFn() * pool.length)));
        return pool[pick];
      }
      if (repeat === 'off' && isAutoEnd) {
        return -1;
      }
    }

    const candidates: number[] = [];
    for (let i = 0; i < queueLength; i++) {
      if (i !== queueIndex) candidates.push(i);
    }
    const pick = Math.max(
      0,
      Math.min(candidates.length - 1, Math.floor(randFn() * candidates.length))
    );
    return candidates[pick];
  }

  if (queueIndex < 0) return 0;
  if (queueIndex + 1 < queueLength) return queueIndex + 1;
  return repeat === 'all' ? 0 : isAutoEnd ? -1 : 0;
}

export function computePrevIndex(
  queueLength: number,
  queueIndex: number,
  repeat: RepeatMode
): number {
  if (queueLength <= 0) return -1;
  if (queueIndex <= 0) {
    return repeat === 'all' ? queueLength - 1 : 0;
  }
  return queueIndex - 1;
}

export function pctToGain(pct: number): number {
  const p = Math.max(0, Math.min(100, pct)) / 100;
  return p <= 0 ? 0 : Math.min(1, Math.pow(p, 2.5));
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}
