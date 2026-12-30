import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. Mock Electron & youtubei.js at module scope for main.mjs & innertube.mjs
// ---------------------------------------------------------------------------
const electronState = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (...args: any[]) => any>(),
  appEvents: new Map<string, Array<(...args: any[]) => any>>(),
  windowOptions: [] as any[],
  userDataDir: ''
}));

vi.mock('electron', () => {
  class BrowserWindowMock {
    loadURL = vi.fn();
    loadFile = vi.fn();
    close = vi.fn();
    isDestroyed = vi.fn(() => false);
    on = vi.fn();
    webContents = { on: vi.fn() };
    constructor(opts: any) {
      electronState.windowOptions.push(opts);
    }
  }

  return {
    app: {
      setAppUserModelId: vi.fn(),
      getPath: vi.fn((name: string) => {
        if (name === 'userData') return electronState.userDataDir;
        return os.tmpdir();
      }),
      whenReady: vi.fn(() => Promise.resolve()),
      on: vi.fn((evt: string, cb: (...args: any[]) => any) => {
        const list = electronState.appEvents.get(evt) ?? [];
        list.push(cb);
        electronState.appEvents.set(evt, list);
      }),
      quit: vi.fn()
    },
    BrowserWindow: BrowserWindowMock,
    dialog: {
      showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] }))
    },
    shell: {
      openExternal: vi.fn(),
      openPath: vi.fn(async () => ''),
      showItemInFolder: vi.fn()
    },
    ipcMain: {
      handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
        electronState.ipcHandlers.set(channel, handler);
      })
    },
    nativeImage: {
      createFromBuffer: vi.fn(() => ({
        resize: vi.fn(() => ({ toDataURL: vi.fn(() => 'data:image/png;base64,AA==') }))
      }))
    },
    net: {
      fetch: vi.fn()
    },
    session: {
      defaultSession: {
        cookies: { get: vi.fn(async () => []) },
        clearStorageData: vi.fn(async () => {})
      }
    }
  };
});

const ytMockState = vi.hoisted(() => ({
  create: vi.fn()
}));

vi.mock('youtubei.js', () => ({
  Innertube: {
    create: (...args: any[]) => ytMockState.create(...args)
  },
  UniversalCache: class UniversalCache {
    persistent: boolean;
    constructor(persistent: boolean) {
      this.persistent = persistent;
    }
  }
}));

import { App } from '../src/App';
import { LiquidWave } from '../src/components/LiquidWave';
import { VerticalVolume } from '../src/components/VerticalVolume';
import { AppearanceModal, DEFAULT_APPEARANCE } from '../src/components/AppearanceModal';
import { PotlyfyBackend } from '../electron/innertube.mjs';
import { DiskRamCache } from '../electron/cache.mjs';
import {
  clearQueue,
  computeNextIndex,
  computePrevIndex,
  moveQueueItem,
  removeQueueItem
} from '../src/utils/playerState';
import type { PotlyfyAPI, Track } from '../src/types';

function makeTrack(id: string, title = `Track ${id}`): Track {
  return {
    videoId: id,
    title,
    artists: `Artist ${id}`,
    duration: '3:00',
    durationSec: 180,
    cover: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
  };
}

function createApiMock(overrides: Partial<PotlyfyAPI> = {}): PotlyfyAPI {
  return {
    isLoggedIn: vi.fn().mockResolvedValue(true),
    openLogin: vi.fn().mockResolvedValue(true),
    logout: vi.fn().mockResolvedValue(true),
    getHome: vi.fn().mockResolvedValue({
      data: { shelves: [] },
      fromCache: false
    }),
    getExplore: vi.fn().mockResolvedValue({
      data: { shelves: [] },
      fromCache: false
    }),
    getLibraryPlaylists: vi.fn().mockResolvedValue({
      data: { loggedIn: true, playlists: [] },
      fromCache: false
    }),
    getLibrary: vi.fn().mockResolvedValue({
      data: { loggedIn: true, playlists: [], albums: [], artists: [], songs: [] },
      fromCache: false
    }),
    getCollection: vi.fn().mockResolvedValue({
      data: {
        id: 'PL1',
        type: 'playlist',
        title: 'Playlist 1',
        cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg',
        tracks: [makeTrack('t1', 'Faixa 1'), makeTrack('t2', 'Faixa 2')]
      },
      fromCache: false
    }),
    search: vi.fn().mockResolvedValue({
      data: { songs: [], albums: [], playlists: [], artists: [] },
      fromCache: false
    }),
    getSearchSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }),
    getStream: vi.fn().mockImplementation(async (videoId: string) => ({
      videoId,
      audioUrl: `https://audio.example/${videoId}.m4a`,
      videoUrl: `https://video.example/${videoId}.mp4`
    })),
    prefetchStream: vi.fn().mockResolvedValue(true),
    getUpNext: vi.fn().mockResolvedValue({ data: { tracks: [] }, fromCache: false }),
    getRelated: vi.fn().mockResolvedValue({ data: { tracks: [], shelves: [] }, fromCache: false }),
    getLyrics: vi.fn().mockResolvedValue({ data: { text: '', footer: '' }, fromCache: false }),
    fetchArtDataUrl: vi.fn().mockResolvedValue(null),
    clearCache: vi.fn().mockResolvedValue(true),
    ...overrides
  };
}

function httpRequest(
  urlStr: string,
  options: { method?: string; headers?: Record<string, string> } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = http.request(
      {
        hostname: u.hostname,
        port: Number(u.port),
        path: u.pathname + u.search,
        method: options.method ?? 'GET',
        headers: options.headers ?? {}
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', c => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Suite A: Electron Loopback Range Proxy & Security Probes (electron/main.mjs)
// ---------------------------------------------------------------------------
describe('Challenger: Electron loopback range proxy & security', () => {
  let tmpDir = '';
  let ytStreamMock: any;
  let origFetch: typeof globalThis.fetch;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-challenger-main-'));
    electronState.userDataDir = tmpDir;
    origFetch = globalThis.fetch;

    ytStreamMock = {
      session: { player: {} },
      getBasicInfo: vi.fn(),
      actions: { execute: vi.fn() },
      music: {
        getHomeFeed: vi.fn(async () => ({ sections: [] })),
        getExplore: vi.fn(async () => ({ sections: [] })),
        getLibrary: vi.fn(async () => ({ contents: [] })),
        getPlaylist: vi.fn(async () => ({ items: [] })),
        getAlbum: vi.fn(async () => ({ contents: [] })),
        getArtist: vi.fn(async () => ({ sections: [] })),
        search: vi.fn(async () => ({ contents: [] })),
        getSearchSuggestions: vi.fn(async () => []),
        getUpNext: vi.fn(async () => ({ contents: [] })),
        getRelated: vi.fn(async () => ({ contents: [] })),
        getLyrics: vi.fn(async () => ({ description: { text: '' } }))
      }
    };
    ytMockState.create.mockResolvedValue(ytStreamMock);

    await import('../electron/main.mjs');
    // Wait a tick for app.whenReady().then(...) to register IPC handlers & start proxy
    await vi.waitFor(() => {
      expect(electronState.ipcHandlers.has('potlyfy:stream')).toBe(true);
    });
  });

  afterAll(async () => {
    globalThis.fetch = origFetch;
    for (const cb of electronState.appEvents.get('will-quit') ?? []) {
      try {
        cb();
      } catch {}
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  beforeEach(() => {
    ytMockState.create.mockResolvedValue(ytStreamMock);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('enforces BrowserWindow security invariants (contextIsolation, nodeIntegration=false, webSecurity)', () => {
    expect(electronState.windowOptions.length).toBeGreaterThan(0);
    const mainPrefs = electronState.windowOptions[0].webPreferences;
    expect(mainPrefs.contextIsolation).toBe(true);
    expect(mainPrefs.nodeIntegration).toBe(false);
    expect(mainPrefs.webSecurity).toBe(true);
  });

  it('handles bytes=0-0, bytes=524288-, out-of-bounds 416, HEAD with Range, and 403 token eviction', async () => {
    const payload = Buffer.alloc(600_000);
    for (let i = 0; i < payload.length; i++) payload[i] = i % 251;

    ytStreamMock.getBasicInfo.mockResolvedValue({
      streaming_data: {
        adaptive_formats: [
          { has_audio: true, has_video: false, bitrate: 128000, url: 'https://cdn.example/range-test?c=IOS' }
        ],
        formats: []
      }
    });

    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string>)?.Range || '';
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!m) return new Response(null, { status: 400 });
      const s = Number(m[1]);
      const e = Math.min(payload.length - 1, Number(m[2]));
      if (s >= payload.length) {
        return new Response(null, {
          status: 416,
          headers: { 'content-range': `bytes */${payload.length}` }
        });
      }
      const slice = payload.subarray(s, e + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'content-type': 'audio/mp4',
          'content-range': `bytes ${s}-${e}/${payload.length}`,
          'content-length': String(slice.byteLength)
        }
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const streamHandler = electronState.ipcHandlers.get('potlyfy:stream')!;
    const resStream = await streamHandler({}, 'vid-range-1', true);
    expect(resStream.audioUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/stream\/[a-f0-9-]+$/);

    // 1. Range: bytes=0-0
    const r0 = await httpRequest(resStream.audioUrl, { headers: { Range: 'bytes=0-0' } });
    expect(r0.status).toBe(206);
    expect(r0.headers['content-range']).toBe(`bytes 0-0/${payload.length}`);
    expect(r0.body).toEqual(payload.subarray(0, 1));

    // 2. Open-ended Range: bytes=524288-
    const rOpen = await httpRequest(resStream.audioUrl, { headers: { Range: 'bytes=524288-' } });
    expect(rOpen.status).toBe(206);
    expect(rOpen.headers['content-range']).toBe(`bytes 524288-${payload.length - 1}/${payload.length}`);
    expect(rOpen.body).toEqual(payload.subarray(524288));

    // 3. Out-of-bounds Range -> 416
    const rOob = await httpRequest(resStream.audioUrl, { headers: { Range: 'bytes=700000-700010' } });
    expect(rOob.status).toBe(416);
    expect(rOob.headers['content-range']).toBe(`bytes */${payload.length}`);

    // 4. HEAD with Range
    const rHead = await httpRequest(resStream.audioUrl, {
      method: 'HEAD',
      headers: { Range: 'bytes=0-9' }
    });
    expect(rHead.status).toBe(206);
    expect(rHead.headers['content-length']).toBe('10');
    expect(rHead.body.byteLength).toBe(0);

    // 5. Upstream 403 evicts token so next call gets 404
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const r403 = await httpRequest(resStream.audioUrl, { headers: { Range: 'bytes=0-1' } });
    expect(r403.status).toBe(403);
    const rAfterEvict = await httpRequest(resStream.audioUrl, { headers: { Range: 'bytes=0-1' } });
    expect(rAfterEvict.status).toBe(404);
  });

  it('aborts upstream fetch cleanly on premature client socket close and bounds token map to MAX_STREAM_TOKENS (200)', async () => {
    let capturedSignal: AbortSignal | undefined;
    ytStreamMock.getBasicInfo.mockImplementation(async (id: string) => ({
      streaming_data: {
        adaptive_formats: [
          { has_audio: true, has_video: false, bitrate: 128000, url: `https://cdn.example/abort-${id}?c=IOS` }
        ],
        formats: []
      }
    }));

    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const streamHandler = electronState.ipcHandlers.get('potlyfy:stream')!;
    const { audioUrl } = await streamHandler({}, 'vid-abort', true);

    await new Promise<void>(resolve => {
      const u = new URL(audioUrl);
      const req = http.request({
        hostname: u.hostname,
        port: Number(u.port),
        path: u.pathname,
        method: 'GET',
        headers: { Range: 'bytes=0-100' }
      });
      req.on('error', () => resolve());
      req.end();
      setTimeout(() => {
        req.destroy();
        setTimeout(resolve, 40);
      }, 20);
    });
    expect(capturedSignal?.aborted).toBe(true);

    // Register > 200 distinct stream URLs and confirm oldest token is evicted (returns 404)
    const firstRes = await streamHandler({}, 'vid-bound-0', true);
    for (let i = 1; i <= 205; i++) {
      await streamHandler({}, `vid-bound-${i}`, true);
    }
    globalThis.fetch = vi.fn(async () => new Response(Buffer.from('ok'), { status: 206, headers: { 'content-range': 'bytes 0-1/2' } })) as unknown as typeof fetch;
    const evictedCheck = await httpRequest(firstRes.audioUrl, { headers: { Range: 'bytes=0-1' } });
    expect(evictedCheck.status).toBe(404);
  });

  // REGRESSION BUG #3: force=true in potlyfy:stream breaks audioUrl === videoUrl for muxed fallback streams
  it('BUG REGRESSION: potlyfy:stream with force=true preserves audioUrl === videoUrl when backend returns a muxed fallback stream', async () => {
    ytStreamMock.getBasicInfo.mockImplementation(async (_id: string, opts: { client: string }) => {
      if (opts.client === 'TV_SIMPLY') {
        return {
          streaming_data: {
            adaptive_formats: [],
            formats: [{ has_audio: true, has_video: true, height: 720, url: 'https://cdn.example/muxed-only.mp4?c=TV_SIMPLY' }]
          }
        };
      }
      return {};
    });

    const streamHandler = electronState.ipcHandlers.get('potlyfy:stream')!;
    const res = await streamHandler({}, 'vid-muxed-force', true);
    expect(res.audioUrl).toBeTruthy();
    expect(res.videoUrl).toBe(res.audioUrl);
  });

  // REGRESSION BUG #4: Suffix range bytes=-512 before totalSize is known must return tail bytes, not byte 0
  it('BUG REGRESSION: suffix Range bytes=-16 on fresh token returns last 16 bytes instead of byte 0', async () => {
    const payload = Buffer.from('HEAD_BYTES_00000________________TAIL_BYTES_12345');
    ytStreamMock.getBasicInfo.mockResolvedValue({
      streaming_data: {
        adaptive_formats: [
          { has_audio: true, has_video: false, bitrate: 128000, url: 'https://cdn.example/suffix-fresh?c=IOS' }
        ],
        formats: []
      }
    });

    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string>)?.Range || '';
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!m) return new Response(null, { status: 400 });
      const s = Number(m[1]);
      const e = Math.min(payload.length - 1, Number(m[2]));
      const slice = payload.subarray(s, e + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'content-type': 'audio/mp4',
          'content-range': `bytes ${s}-${e}/${payload.length}`,
          'content-length': String(slice.byteLength)
        }
      });
    }) as unknown as typeof fetch;

    const streamHandler = electronState.ipcHandlers.get('potlyfy:stream')!;
    const { audioUrl } = await streamHandler({}, 'vid-suffix-fresh', true);

    const res = await httpRequest(audioUrl, { headers: { Range: 'bytes=-16' } });
    expect(res.status).toBe(206);
    expect(res.body.toString('utf8')).toBe('TAIL_BYTES_12345');
  });

  // REGRESSION BUG #5: Upstream 200 OK (no Content-Range) when start > 0 must slice at start, not offset 0
  it('BUG REGRESSION: upstream 200 OK without Content-Range on Range start>0 slices from start offset', async () => {
    const payload = Buffer.from('0123456789ABCDEF');
    ytStreamMock.getBasicInfo.mockResolvedValue({
      streaming_data: {
        adaptive_formats: [
          { has_audio: true, has_video: false, bitrate: 128000, url: 'https://cdn.example/upstream-200?c=IOS' }
        ],
        formats: []
      }
    });

    globalThis.fetch = vi.fn(async () => {
      return new Response(payload, {
        status: 200,
        headers: {
          'content-type': 'audio/mp4',
          'content-length': String(payload.length)
        }
      });
    }) as unknown as typeof fetch;

    const streamHandler = electronState.ipcHandlers.get('potlyfy:stream')!;
    const { audioUrl } = await streamHandler({}, 'vid-up-200', true);

    const res = await httpRequest(audioUrl, { headers: { Range: 'bytes=10-15' } });
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 10-15/16');
    expect(res.body.toString('utf8')).toBe('ABCDEF');
  });
});

// ---------------------------------------------------------------------------
// Suite B: Innertube Backend Concurrency & Edge Cases (electron/innertube.mjs)
// ---------------------------------------------------------------------------
describe('Challenger: PotlyfyBackend edge cases & concurrency', () => {
  it('BUG REGRESSION: resetClient() during inflight getClient() prevents stale pre-reset client from populating this.yt', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-challenger-yt-'));
    try {
      const cache = new DiskRamCache(cacheDir, 20);
      let resolveOld!: (v: any) => void;
      const oldClient = { tag: 'stale-pre-reset' };
      const freshClient = { tag: 'fresh-post-reset' };

      ytMockState.create.mockReset();
      ytMockState.create
        .mockImplementationOnce(() => new Promise(res => { resolveOld = res; }))
        .mockResolvedValueOnce(freshClient);

      const backend = new PotlyfyBackend(cache, async () => '');
      const pOld = backend.getClient();
      await new Promise(r => setTimeout(r, 0));

      // clearCache() / login triggers resetClient() while old Innertube.create is still in-flight
      await backend.resetClient();

      const cFresh = await backend.getClient();
      expect(cFresh).toBe(freshClient);

      // Old Innertube.create finishes late -> must NOT overwrite backend.yt with stale client
      resolveOld(oldClient);
      await pOld;

      const currentAfter = await backend.getClient();
      expect(currentAfter).toBe(freshClient);
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true });
    }
  });

  it('normalizes search MusicCardShelf Top Result song and artist without misclassifying artists as albums', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-challenger-search-'));
    try {
      const cache = new DiskRamCache(cacheDir, 20);
      const yt = {
        music: {
          search: vi.fn().mockResolvedValue({
            contents: [
              {
                type: 'MusicCardShelf',
                title: { text: 'Top Song Result' },
                subtitle: {
                  runs: [
                    { text: 'Música' },
                    { text: ' • ' },
                    { text: 'Artist Link', endpoint: { payload: { browseId: 'UCartist123' } } }
                  ]
                },
                on_tap: { payload: { videoId: 'topVid1' } },
                contents: []
              },
              {
                type: 'MusicShelf',
                contents: [
                  {
                    title: { text: 'Private Artist' },
                    endpoint: { payload: { browseId: 'FEmusic_library_privately_owned_artist_1' } }
                  }
                ]
              }
            ]
          })
        }
      };
      ytMockState.create.mockResolvedValue(yt);

      const backend = new PotlyfyBackend(cache, async () => '');
      const res = await backend.search('top song', 'all');
      expect(res.data.songs).toHaveLength(1);
      expect(res.data.songs[0].videoId).toBe('topVid1');
      expect(res.data.songs[0].artistLinks?.[0]).toEqual({ name: 'Artist Link', browseId: 'UCartist123' });
      expect(res.data.artists).toHaveLength(1);
      expect(res.data.artists[0].type).toBe('artist');
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Suite C: Queue, Shuffle/Repeat, MediaSession & Capa<->Clipe Sync
// ---------------------------------------------------------------------------
describe('Challenger: Player state, fallback muxed sync, MediaSession & keyboard', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('potlyfy.native.settings.v1', JSON.stringify({ language: 'pt' }));
  });

  afterEach(() => {
    delete (window as unknown as { potlyfy?: PotlyfyAPI }).potlyfy;
  });

  it('cycles shuffle + repeat (off -> all -> one -> off), handles skipPrev >3s vs <=3s, removeQueueItem & moveQueueItem', () => {
    // 1. Shuffle cycle with repeat='off' stops after all items visited
    const pool = [1, 2];
    const firstPick = computeNextIndex(3, 0, true, 'off', true, () => 0, pool);
    expect(firstPick).toBe(1);
    const secondPick = computeNextIndex(3, 1, true, 'off', true, () => 0, [2]);
    expect(secondPick).toBe(2);
    const endPick = computeNextIndex(3, 2, true, 'off', true, () => 0, []);
    expect(endPick).toBe(-1);

    // 2. repeat='one' on autoEnd stays on current index, manual skip advances
    expect(computeNextIndex(3, 1, true, 'one', true)).toBe(1);
    expect(computeNextIndex(3, 1, false, 'one', false)).toBe(2);

    // 3. computePrevIndex with repeat='all' wraps 0 -> last, else clamps at 0
    expect(computePrevIndex(3, 0, 'all')).toBe(2);
    expect(computePrevIndex(3, 0, 'off')).toBe(0);

    // 4. moveQueueItem boundaries & removeQueueItem emptying
    expect(moveQueueItem(['a', 'b'], 0, 0, -1)).toEqual({ queue: ['a', 'b'], queueIndex: 0 });
    expect(moveQueueItem(['a', 'b'], 0, 0, 2)).toEqual({ queue: ['a', 'b'], queueIndex: 0 });
    expect(removeQueueItem(['a'], 0, 0)).toEqual({ queue: [], queueIndex: -1, removedCurrent: true });
    expect(clearQueue(['a', 'b', 'c'], 1, true)).toEqual({ queue: ['b'], queueIndex: 0 });
  });

  // REGRESSION BUG #1: Clicking 2nd+ song in search results fails silently
  it('BUG REGRESSION: clicking the 2nd or 3rd song in search results plays that track', async () => {
    const api = createApiMock({
      search: vi.fn().mockResolvedValue({
        data: {
          songs: [
            makeTrack('s1', 'Primeira Música'),
            makeTrack('s2', 'Segunda Música'),
            makeTrack('s3', 'Terceira Música')
          ],
          albums: [],
          playlists: [],
          artists: []
        },
        fromCache: false
      })
    });
    window.potlyfy = api;

    render(<App />);
    const searchInput = screen.getByLabelText(/buscar músicas/i);
    fireEvent.change(searchInput, { target: { value: 'música' } });
    fireEvent.submit(searchInput.closest('form')!);

    expect(await screen.findByText('Segunda Música')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^segunda música$/i }));
    await waitFor(() => {
      expect(api.getStream).toHaveBeenCalledWith('s2', false);
    });
  });

  // REGRESSION BUG #2: Clearing queue while getStream is in-flight must NOT start playing orphan audio
  it('BUG REGRESSION: clearing queue while getStream is in-flight cancels pending stream playback', async () => {
    let resolveStream!: (v: any) => void;
    const api = createApiMock({
      getCollection: vi.fn().mockResolvedValue({
        data: {
          id: 'PL1',
          type: 'playlist',
          title: 'Lista',
          cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg',
          tracks: [makeTrack('t1', 'Faixa Lenta')]
        },
        fromCache: false
      }),
      getLibraryPlaylists: vi.fn().mockResolvedValue({
        data: {
          loggedIn: true,
          playlists: [{ id: 'PL1', browseId: 'PL1', title: 'Lista', cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg' }]
        },
        fromCache: false
      }),
      getStream: vi.fn(() => new Promise(res => { resolveStream = res; }))
    });
    window.potlyfy = api;

    const { container } = render(<App />);
    fireEvent.click((await screen.findAllByRole('button', { name: /lista/i }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^faixa lenta$/i }));
    await waitFor(() => expect(api.getStream).toHaveBeenCalledWith('t1', false));

    // Expand while stream is still loading and click "Limpar fila"
    fireEvent.click(screen.getAllByRole('button', { name: /expandir player/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /limpar fila/i }));

    // Now the stale getStream resolves -> must NOT attach src, stay stuck loading, or start playing
    await act(async () => {
      resolveStream({
        videoId: 't1',
        audioUrl: 'https://audio.example/t1.m4a',
        videoUrl: 'https://video.example/t1.mp4'
      });
    });

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    expect(audioEl.getAttribute('src')).toBeNull();
    expect(screen.getByText('Escolha uma música')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^reproduzir$/i })).toBeInTheDocument();
  });

  it('keeps fallback muxed <video> mounted across Capa <-> Clipe and collapse without resetting src or time', async () => {
    const muxedUrl = 'http://127.0.0.1:45678/stream/muxed-token';
    const api = createApiMock({
      getLibraryPlaylists: vi.fn().mockResolvedValue({
        data: {
          loggedIn: true,
          playlists: [{ id: 'PL1', browseId: 'PL1', title: 'Mix', cover: 'https://i.ytimg.com/vi/m1/hqdefault.jpg' }]
        },
        fromCache: false
      }),
      getCollection: vi.fn().mockResolvedValue({
        data: {
          id: 'PL1',
          type: 'playlist',
          title: 'Mix',
          cover: 'https://i.ytimg.com/vi/m1/hqdefault.jpg',
          tracks: [makeTrack('m1', 'Muxed Track')]
        },
        fromCache: false
      }),
      getStream: vi.fn().mockResolvedValue({
        videoId: 'm1',
        audioUrl: muxedUrl,
        videoUrl: muxedUrl
      })
    });
    window.potlyfy = api;

    const { container } = render(<App />);
    fireEvent.click((await screen.findAllByRole('button', { name: /mix/i }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^muxed track$/i }));

    const fbVideo = container.querySelector('video[playsinline]') as HTMLVideoElement;
    await waitFor(() => {
      expect(fbVideo.getAttribute('src')).toBe(muxedUrl);
    });

    const pauseSpy = vi.spyOn(fbVideo, 'pause');
    pauseSpy.mockClear();

    fireEvent.click(screen.getAllByRole('button', { name: /expandir player/i })[0]);
    fireEvent.click(screen.getByRole('tab', { name: /clipe/i }));
    expect(container.querySelector('.expanded-video-slot')).toBeInTheDocument();
    expect(fbVideo).toHaveClass('fallback-video-active');
    expect(pauseSpy).not.toHaveBeenCalled();

    // Collapse while in clip mode -> same <video> element stays mounted with same src, no pause
    fireEvent.click(screen.getAllByRole('button', { name: /recolher player/i })[0]);
    expect(container.querySelector('video[playsinline]')).toBe(fbVideo);
    expect(fbVideo.getAttribute('src')).toBe(muxedUrl);
    expect(fbVideo).toHaveClass('fallback-video-hidden');
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('guards MediaSession setPositionState against duration=0/NaN/currentTime>duration and respects Space/Escape priorities', async () => {
    const setPositionState = vi.fn();
    const setActionHandler = vi.fn();
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: {
        metadata: null,
        playbackState: 'none',
        setPositionState,
        setActionHandler
      }
    });
    (globalThis as any).MediaMetadata = class MediaMetadata {
      constructor(public init: any) {}
    };

    const api = createApiMock({
      getLibraryPlaylists: vi.fn().mockResolvedValue({
        data: {
          loggedIn: true,
          playlists: [{ id: 'PL1', browseId: 'PL1', title: 'MS Mix', cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg' }]
        },
        fromCache: false
      })
    });
    window.potlyfy = api;

    const { container } = render(<App />);
    fireEvent.click((await screen.findAllByRole('button', { name: /ms mix/i }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^faixa 1$/i }));

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    await waitFor(() => expect(audioEl.getAttribute('src')).toBe('https://audio.example/t1.m4a'));

    // duration = 0 or NaN must NOT throw or pass invalid state
    setPositionState.mockClear();
    Object.defineProperty(audioEl, 'duration', { configurable: true, value: NaN });
    fireEvent.durationChange(audioEl);
    expect(setPositionState).not.toHaveBeenCalled();

    // duration = 120, currentTime = 150 -> position clamped to 120
    Object.defineProperty(audioEl, 'duration', { configurable: true, value: 120 });
    fireEvent.durationChange(audioEl);
    Object.defineProperty(audioEl, 'currentTime', { configurable: true, value: 150 });
    fireEvent.timeUpdate(audioEl);
    expect(setPositionState).toHaveBeenLastCalledWith({
      duration: 120,
      playbackRate: 1,
      position: 120
    });

    // Space on a focused button should NOT toggle playback
    const playPauseBtn = screen.getByRole('button', { name: /pausar/i });
    const shuffleBtn = screen.getByRole('button', { name: /modo aleatório/i });
    shuffleBtn.focus();
    fireEvent.keyDown(shuffleBtn, { key: ' ', bubbles: true });
    expect(screen.getByRole('button', { name: /pausar/i })).toBe(playPauseBtn);

    // Escape priority: when expanded AND AppearanceModal is open, Escape closes modal first without collapsing player
    fireEvent.click(screen.getAllByRole('button', { name: /expandir player/i })[0]);
    expect(screen.getByRole('region', { name: /player expandido/i })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape', bubbles: true });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: /player expandido/i })).toBeInTheDocument();

    // Next Escape collapses expanded player
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: /player expandido/i })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Suite D: Accessibility & Boundary Probes (VerticalVolume, LiquidWave, AppearanceModal)
// ---------------------------------------------------------------------------
describe('Challenger: Component accessibility & edge probes', () => {
  // REGRESSION BUG #8: VerticalVolume Tab after Escape leaves focus on invisible slider
  it('BUG REGRESSION: VerticalVolume clears dismissed state when slider receives keyboard focus via Tab after Escape', () => {
    const { container } = render(
      <VerticalVolume volumePct={50} muted={false} onChangePct={vi.fn()} onToggleMute={vi.fn()} />
    );

    const muteBtn = screen.getByRole('button', { name: /silenciar/i });
    const slider = screen.getByRole('slider', { name: /volume/i });
    const pop = container.querySelector('.vol-pop')!;

    muteBtn.focus();
    fireEvent.keyDown(muteBtn, { key: 'Escape', bubbles: true });
    expect(pop).toHaveAttribute('data-dismissed', 'true');

    // User presses Tab and focuses the slider -> popover must become visible again, not remain dismissed
    fireEvent.focus(slider);
    expect(pop).toHaveAttribute('data-dismissed', 'false');
  });

  // REGRESSION BUG #9: LiquidWave non-finite duration (Infinity) produces aria-valuemax="Infinity" and seeks to Infinity
  it('BUG REGRESSION: LiquidWave sanitizes non-finite duration=Infinity so aria-valuemax is 0 and End does not seek Infinity', () => {
    const onSeek = vi.fn();
    render(
      <LiquidWave
        currentTime={10}
        duration={Infinity}
        playing={true}
        volumePct={50}
        accent={[215, 85, 55]}
        waveScale={100}
        fps={60}
        onSeek={onSeek}
      />
    );

    const slider = screen.getByRole('slider', { name: /progresso da faixa/i });
    expect(slider.getAttribute('aria-valuemax')).toBe('0');
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onSeek).not.toHaveBeenCalledWith(Infinity);
  });

  it('AppearanceModal closes cleanly on Escape even if trigger button was removed from DOM', () => {
    const onClose = vi.fn();
    render(
      <AppearanceModal
        open={true}
        appearance={DEFAULT_APPEARANCE}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onClearCache={vi.fn()}
        onClose={onClose}
      />
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
