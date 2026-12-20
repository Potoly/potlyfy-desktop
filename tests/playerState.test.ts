import { describe, expect, it } from 'vitest';
import {
  clearQueue,
  computeNextIndex,
  computePrevIndex,
  createRequestTracker,
  formatTime,
  moveQueueItem,
  pctToGain,
  removeQueueItem
} from '../src/utils/playerState';

describe('RequestTracker', () => {
  it('tracks monotonic ids per channel and invalidates older ids', () => {
    const tracker = createRequestTracker();
    const id1 = tracker.next('collection');
    const id2 = tracker.next('collection');
    const searchId1 = tracker.next('search');

    expect(id2).toBeGreaterThan(id1);
    expect(tracker.isCurrent('collection', id1)).toBe(false);
    expect(tracker.isCurrent('collection', id2)).toBe(true);
    expect(tracker.isCurrent('search', searchId1)).toBe(true);
    expect(tracker.current('collection')).toBe(id2);

    tracker.reset('collection');
    expect(tracker.isCurrent('collection', id2)).toBe(false);
    expect(tracker.isCurrent('search', searchId1)).toBe(true);

    tracker.reset();
    expect(tracker.isCurrent('search', searchId1)).toBe(false);
  });
});

describe('Queue mutation helpers', () => {
  const items = ['A', 'B', 'C', 'D'];

  it.each([
    {
      name: 'removes item before current and decrements queueIndex',
      removeIdx: 0,
      curIdx: 2,
      expectedQueue: ['B', 'C', 'D'],
      expectedIndex: 1,
      removedCurrent: false
    },
    {
      name: 'removes current item in middle and keeps clamped index',
      removeIdx: 1,
      curIdx: 1,
      expectedQueue: ['A', 'C', 'D'],
      expectedIndex: 1,
      removedCurrent: true
    },
    {
      name: 'removes current item at tail and clamps index down',
      removeIdx: 3,
      curIdx: 3,
      expectedQueue: ['A', 'B', 'C'],
      expectedIndex: 2,
      removedCurrent: true
    },
    {
      name: 'removes item after current without shifting index',
      removeIdx: 3,
      curIdx: 1,
      expectedQueue: ['A', 'B', 'C'],
      expectedIndex: 1,
      removedCurrent: false
    },
    {
      name: 'ignores out-of-bounds removal',
      removeIdx: 9,
      curIdx: 1,
      expectedQueue: ['A', 'B', 'C', 'D'],
      expectedIndex: 1,
      removedCurrent: false
    }
  ])('removeQueueItem: $name', ({ removeIdx, curIdx, expectedQueue, expectedIndex, removedCurrent }) => {
    const res = removeQueueItem(items, curIdx, removeIdx);
    expect(res.queue).toEqual(expectedQueue);
    expect(res.queueIndex).toBe(expectedIndex);
    expect(res.removedCurrent).toBe(removedCurrent);
  });

  it('removeQueueItem returns empty state when removing last remaining item', () => {
    expect(removeQueueItem(['A'], 0, 0)).toEqual({
      queue: [],
      queueIndex: -1,
      removedCurrent: true
    });
  });

  it.each([
    {
      name: 'moves currently playing track forward',
      from: 1,
      to: 3,
      cur: 1,
      expectedQueue: ['A', 'C', 'D', 'B'],
      expectedIndex: 3
    },
    {
      name: 'moves track from before current to after current',
      from: 0,
      to: 2,
      cur: 1,
      expectedQueue: ['B', 'C', 'A', 'D'],
      expectedIndex: 0
    },
    {
      name: 'moves track from after current to before current',
      from: 3,
      to: 0,
      cur: 1,
      expectedQueue: ['D', 'A', 'B', 'C'],
      expectedIndex: 2
    },
    {
      name: 'ignores invalid move bounds',
      from: 0,
      to: 10,
      cur: 2,
      expectedQueue: ['A', 'B', 'C', 'D'],
      expectedIndex: 2
    }
  ])('moveQueueItem: $name', ({ from, to, cur, expectedQueue, expectedIndex }) => {
    const res = moveQueueItem(items, cur, from, to);
    expect(res.queue).toEqual(expectedQueue);
    expect(res.queueIndex).toBe(expectedIndex);
  });

  it('clearQueue preserves current track when keepCurrent=true or clears all', () => {
    expect(clearQueue(items, 2, true)).toEqual({ queue: ['C'], queueIndex: 0 });
    expect(clearQueue(items, 2, false)).toEqual({ queue: [], queueIndex: -1 });
    expect(clearQueue(items, -1, true)).toEqual({ queue: [], queueIndex: -1 });
  });
});

describe('Playback index navigation, volume & formatting', () => {
  it.each([
    { len: 0, cur: 0, shuffle: false, repeat: 'off' as const, auto: true, expected: -1 },
    { len: 3, cur: 1, shuffle: false, repeat: 'one' as const, auto: true, expected: 1 },
    { len: 3, cur: 1, shuffle: false, repeat: 'one' as const, auto: false, expected: 2 },
    { len: 3, cur: 2, shuffle: false, repeat: 'off' as const, auto: true, expected: -1 },
    { len: 3, cur: 2, shuffle: false, repeat: 'off' as const, auto: false, expected: 0 },
    { len: 3, cur: 2, shuffle: false, repeat: 'all' as const, auto: true, expected: 0 },
    { len: 1, cur: 0, shuffle: true, repeat: 'off' as const, auto: true, expected: -1 },
    { len: 1, cur: 0, shuffle: true, repeat: 'all' as const, auto: true, expected: 0 }
  ])('computeNextIndex($len, $cur, shuffle=$shuffle, repeat=$repeat, auto=$auto)', c => {
    expect(computeNextIndex(c.len, c.cur, c.shuffle, c.repeat, c.auto)).toBe(c.expected);
  });

  it('computeNextIndex in shuffle respects remainingIndices pool and avoids repeating current', () => {
    const next = computeNextIndex(4, 1, true, 'off', true, () => 0.99, [0, 3]);
    expect(next).toBe(3);
    const done = computeNextIndex(4, 1, true, 'off', true, () => 0.5, []);
    expect(done).toBe(-1);
    const noCurrent = computeNextIndex(2, 0, true, 'all', false, () => 0);
    expect(noCurrent).toBe(1);
  });

  it.each([
    { len: 0, cur: 0, repeat: 'off' as const, expected: -1 },
    { len: 3, cur: 2, repeat: 'off' as const, expected: 1 },
    { len: 3, cur: 0, repeat: 'off' as const, expected: 0 },
    { len: 3, cur: 0, repeat: 'all' as const, expected: 2 }
  ])('computePrevIndex($len, $cur, $repeat)', c => {
    expect(computePrevIndex(c.len, c.cur, c.repeat)).toBe(c.expected);
  });

  it('pctToGain is monotonic and clamped within [0, 1]', () => {
    expect(pctToGain(-10)).toBe(0);
    expect(pctToGain(0)).toBe(0);
    expect(pctToGain(50)).toBeGreaterThan(0);
    expect(pctToGain(50)).toBeLessThan(0.5);
    expect(pctToGain(100)).toBe(1);
    expect(pctToGain(150)).toBe(1);
  });

  it('formatTime formats seconds and hours reliably', () => {
    expect(formatTime(NaN)).toBe('0:00');
    expect(formatTime(-5)).toBe('0:00');
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3661)).toBe('1:01:01');
  });
});
