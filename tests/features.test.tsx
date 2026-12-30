import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { CoverImage } from '../src/components/CoverImage';
import { computeCrossfadeEnvelope } from '../src/utils/audioEngine';
import type { PotlyfyAPI, Track } from '../src/types';

function makeTrack(id: string, title = `Track ${id}`): Track {
  return {
    videoId: id,
    title,
    artists: `Artist ${id}`,
    duration: '3:00',
    durationSec: 180,
    cover: `https://yt3.googleusercontent.com/cover-${id}=w544-h544`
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
      data: {
        shelves: [
          {
            title: 'Da comunidade',
            isCommunity: true,
            items: [
              {
                id: 'VLPL_COMM_1',
                type: 'playlist',
                title: 'R&B br',
                subtitle: 'zama · 40 mil visualizações',
                cover: 'https://yt3.googleusercontent.com/comm1=w544-h544',
                authorAvatar: 'https://yt3.googleusercontent.com/avatar1=w120-h120',
                browseId: 'VLPL_COMM_1'
              },
              {
                id: 'VLPL_COMM_2',
                type: 'playlist',
                title: 'drive',
                subtitle: 'DHs oficial · 4,1 mil visualizações',
                cover: 'https://yt3.googleusercontent.com/comm2=w544-h544',
                browseId: 'VLPL_COMM_2'
              }
            ]
          },
          {
            title: 'Em alta',
            items: [
              {
                id: 'MPRE_1',
                type: 'album',
                title: 'Álbum Em Alta',
                subtitle: 'Novo',
                cover: 'https://i.ytimg.com/vi/a1/hqdefault.jpg',
                browseId: 'MPRE_1'
              }
            ]
          }
        ]
      },
      fromCache: false
    }),
    getLibraryPlaylists: vi.fn().mockResolvedValue({
      data: {
        loggedIn: true,
        playlists: [
          {
            id: 'PL1',
            browseId: 'VLPL1',
            title: 'Minha Playlist',
            cover: 'https://yt3.googleusercontent.com/pl1=w544-h544'
          }
        ]
      },
      fromCache: false
    }),
    getLibrary: vi.fn().mockResolvedValue({
      data: { loggedIn: true, playlists: [], albums: [], artists: [], songs: [] },
      fromCache: false
    }),
    getCollection: vi.fn().mockResolvedValue({
      data: {
        id: 'VLPL1',
        type: 'playlist',
        title: 'Minha Playlist',
        subtitle: 'Playlist',
        cover: 'https://yt3.googleusercontent.com/pl1=w544-h544',
        tracks: [makeTrack('vid1', 'Música Um'), makeTrack('vid2', 'Música Dois'), makeTrack('vid3', 'Música Três')]
      },
      fromCache: false
    }),
    search: vi.fn().mockResolvedValue({
      data: { songs: [makeTrack('s1', 'Faixa Busca')], albums: [], playlists: [], artists: [] },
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
    getSyncedLyrics: vi.fn().mockResolvedValue({ synced: [], plain: '', footer: '' }),
    downloadTrack: vi.fn().mockResolvedValue({
      ok: true,
      filePath: 'C:\\Users\\test\\Music\\Potlyfy\\Artist - Track.m4a',
      fileName: 'Artist - Track.m4a',
      dir: 'C:\\Users\\test\\Music\\Potlyfy'
    }),
    onDownloadProgress: vi.fn(() => () => {}),
    openDownloadFile: vi.fn().mockResolvedValue(true),
    openDownloadsFolder: vi.fn().mockResolvedValue(true),
    getDownloadDir: vi.fn().mockResolvedValue({ dir: 'C:\\Users\\test\\Music\\Potlyfy' }),
    fetchArtDataUrl: vi.fn().mockResolvedValue(null),
    clearCache: vi.fn().mockResolvedValue(true),
    ...overrides
  };
}

describe('CoverImage automatic retry & Electron art fallback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { potlyfy?: PotlyfyAPI }).potlyfy;
  });

  it('automatically retries broken playlist cover URLs with backoff and falls back to fetchArtDataUrl immediately', async () => {
    const fetchArtDataUrl = vi.fn().mockResolvedValue('data:image/png;base64,RECOVERED');
    window.potlyfy = createApiMock({ fetchArtDataUrl });

    const { container } = render(
      <CoverImage src="https://yt3.googleusercontent.com/playlist-cover=w544-h544" alt="Capa" />
    );
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://yt3.googleusercontent.com/playlist-cover=w544-h544');

    // First error -> immediately invokes Electron fetchArtDataUrl fallback and recovers automatically
    fireEvent.error(img);
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchArtDataUrl).toHaveBeenCalledWith(
      'https://yt3.googleusercontent.com/playlist-cover=w544-h544',
      0
    );
    expect(img.getAttribute('src')).toBe('data:image/png;base64,RECOVERED');
  });

  it('calls onArtFail when fetchArtDataUrl returns null so parent can auto-refresh stale cover metadata', async () => {
    const fetchArtDataUrl = vi.fn().mockResolvedValue(null);
    const onArtFail = vi.fn();
    window.potlyfy = createApiMock({ fetchArtDataUrl });

    const { container } = render(
      <CoverImage
        src="https://yt3.googleusercontent.com/stale-cover=w544-h544"
        alt="Capa"
        onArtFail={onArtFail}
      />
    );
    const img = container.querySelector('img') as HTMLImageElement;

    fireEvent.error(img);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onArtFail).toHaveBeenCalledWith('https://yt3.googleusercontent.com/stale-cover=w544-h544');

    await act(async () => {
      vi.advanceTimersByTime(1600);
    });
    expect(img.getAttribute('src')).toContain('_pt_retry=1');
  });
});

describe('Crossfade audio envelope', () => {
  it('applies fade-in at start, fade-out near end, and signals early advance before track finishes', () => {
    expect(computeCrossfadeEnvelope(50, 180, 0, null)).toEqual({
      gainMultiplier: 1,
      shouldAdvanceEarly: false
    });

    const fadeIn = computeCrossfadeEnvelope(0.2, 180, 6, 0.2);
    expect(fadeIn.gainMultiplier).toBeGreaterThan(0.04);
    expect(fadeIn.gainMultiplier).toBeLessThan(0.5);
    expect(fadeIn.shouldAdvanceEarly).toBe(false);

    const midFadeOut = computeCrossfadeEnvelope(177, 180, 6, null);
    expect(midFadeOut.gainMultiplier).toBeGreaterThan(0.5);
    expect(midFadeOut.gainMultiplier).toBeLessThan(0.9);
    expect(midFadeOut.shouldAdvanceEarly).toBe(false);

    const nearEnd = computeCrossfadeEnvelope(179.8, 180, 6, null);
    expect(nearEnd.shouldAdvanceEarly).toBe(true);
    expect(nearEnd.gainMultiplier).toBeLessThan(0.15);
  });
});

describe('Potlyfy Desktop new features integration', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('potlyfy.native.settings.v1', JSON.stringify({ language: 'pt' }));
  });

  afterEach(() => {
    delete (window as unknown as { potlyfy?: PotlyfyAPI }).potlyfy;
  });

  it('allows expanding the player immediately from the miniplayer arrow while track stream is still loading', async () => {
    let resolveStream!: (v: unknown) => void;
    const api = createApiMock({
      getStream: vi.fn(() => new Promise(r => (resolveStream = r)) as never)
    });
    window.potlyfy = api;

    const { container } = render(<App />);
    const plBtn = await screen.findAllByRole('button', { name: /minha playlist/i });
    fireEvent.click(plBtn[0]);
    const trackBtn = await screen.findByRole('button', { name: /^música um$/i });
    fireEvent.click(trackBtn);

    // Track is still loading (getStream unresolved), yet miniplayer expand arrow MUST work immediately
    const expandArrow = container.querySelector('button.mini-expand') as HTMLButtonElement;
    expect(expandArrow).not.toBeDisabled();
    fireEvent.click(expandArrow);

    expect(screen.getByLabelText('Player expandido')).toBeInTheDocument();

    // Stream resolving afterwards keeps expanded view open
    await act(async () => {
      resolveStream({
        videoId: 'vid1',
        audioUrl: 'https://audio.example/vid1.m4a',
        videoUrl: ''
      });
    });
    expect(screen.getByLabelText('Player expandido')).toBeInTheDocument();
  });

  it('renders download button next to add-to-playlist in miniplayer and inside 3-dots track menus', async () => {
    const api = createApiMock();
    window.potlyfy = api;

    const { container } = render(<App />);
    const plBtn = await screen.findAllByRole('button', { name: /minha playlist/i });
    fireEvent.click(plBtn[0]);
    const trackBtn = await screen.findByRole('button', { name: /^música um$/i });
    fireEvent.click(trackBtn);

    // 1. Miniplayer download button right next to add-to-playlist
    const miniDlBtn = container.querySelector('button.mini-download-btn') as HTMLButtonElement;
    expect(miniDlBtn).toBeInTheDocument();
    expect(miniDlBtn).not.toBeDisabled();
    fireEvent.click(miniDlBtn);

    await waitFor(() => {
      expect(api.downloadTrack).toHaveBeenCalledWith(
        expect.objectContaining({ videoId: 'vid1', title: 'Música Um' }),
        'high'
      );
    });
    expect(await screen.findByText(/baixada: música um/i)).toBeInTheDocument();

    // 2. Track 3-dots menu download option
    const moreBtns = screen.getAllByRole('button', { name: /mais opções para música dois/i });
    fireEvent.click(moreBtns[0]);
    const menuDlItem = await screen.findByRole('menuitem', { name: /baixar no aparelho/i });
    fireEvent.click(menuDlItem);

    await waitFor(() => {
      expect(api.downloadTrack).toHaveBeenCalledWith(
        expect.objectContaining({ videoId: 'vid2', title: 'Música Dois' }),
        'high'
      );
    });
  });

  it('shows "Da comunidade" carousel at the top of Explore with Mais toggle, arrows, and avatar badge', async () => {
    const api = createApiMock();
    window.potlyfy = api;

    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /explorar/i }));

    expect(await screen.findByRole('heading', { name: 'Da comunidade' })).toBeInTheDocument();
    expect(screen.getByText('R&B br')).toBeInTheDocument();
    expect(container.querySelector('.community-avatar-badge')).toBeInTheDocument();
    expect(container.querySelector('.community-carousel')).toBeInTheDocument();

    // Clicking "Mais" switches carousel to full grid and toggles label to "Menos"
    const moreBtn = screen.getByRole('button', { name: /^mais$/i });
    fireEvent.click(moreBtn);
    expect(screen.getByRole('button', { name: /^menos$/i })).toBeInTheDocument();
    expect(container.querySelector('.community-carousel')).not.toBeInTheDocument();
  });

  it('waits for both getLyrics and getSyncedLyrics via Promise.allSettled before concluding lyrics are unavailable', async () => {
    let resolveSynced!: (v: unknown) => void;
    const api = createApiMock({
      getLyrics: vi.fn().mockResolvedValue({ data: { text: '', footer: '' }, fromCache: false }),
      getSyncedLyrics: vi.fn(() => new Promise(r => (resolveSynced = r)) as never)
    });
    window.potlyfy = api;

    const { container } = render(<App />);
    const plBtn = await screen.findAllByRole('button', { name: /minha playlist/i });
    fireEvent.click(plBtn[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^música um$/i }));
    fireEvent.click(container.querySelector('button.mini-expand')!);

    // YT Music lyrics already resolved empty, but synced lyrics are still pending -> should NOT flash unavailable
    await waitFor(() => expect(api.getLyrics).toHaveBeenCalledWith('vid1'));
    expect(screen.queryByText(/letra indisponível/i)).not.toBeInTheDocument();

    // Now LRCLIB synced lyrics resolve -> displayed cleanly!
    await act(async () => {
      resolveSynced({
        synced: [
          { timeSec: 0, text: 'Primeiro verso sincronizado' },
          { timeSec: 5, text: 'Segundo verso sincronizado' }
        ],
        plain: 'Primeiro verso sincronizado\nSegundo verso sincronizado',
        footer: 'Letra sincronizada · LRCLIB'
      });
    });
    expect(await screen.findByText('Primeiro verso sincronizado')).toBeInTheDocument();
  });

  it('renders visible Copy Link buttons in miniplayer and collection header', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });
    const api = createApiMock();
    window.potlyfy = api;

    const { container } = render(<App />);
    const plBtn = await screen.findAllByRole('button', { name: /minha playlist/i });
    fireEvent.click(plBtn[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^música um$/i }));

    // Miniplayer Copy Link button
    const miniCopyBtn = container.querySelector('button.mini-copy-btn') as HTMLButtonElement;
    expect(miniCopyBtn).toBeInTheDocument();
    fireEvent.click(miniCopyBtn);
    expect(writeText).toHaveBeenLastCalledWith('https://music.youtube.com/watch?v=vid1');

    // Collection header Copy Link button
    const colCopyBtn = container.querySelector('.collection-btns button[aria-label="Copiar link"]') as HTMLButtonElement;
    expect(colCopyBtn).toBeInTheDocument();
    fireEvent.click(colCopyBtn);
    expect(writeText).toHaveBeenLastCalledWith('https://music.youtube.com/playlist?list=PL1');
  });
});
