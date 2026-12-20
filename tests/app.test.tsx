import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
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
      data: {
        shelves: [
          {
            title: 'Recomendados',
            items: [
              {
                id: 'PL_HOME_1',
                type: 'playlist',
                title: 'Playlist Home',
                subtitle: 'Mix',
                cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg',
                browseId: 'VLPL_HOME_1'
              }
            ]
          }
        ]
      },
      fromCache: false
    }),
    getExplore: vi.fn().mockResolvedValue({
      data: {
        shelves: [
          {
            title: 'Em alta',
            items: [
              {
                id: 'MPRE_EXP_1',
                type: 'album',
                title: 'Album Explorar',
                subtitle: 'Novo',
                cover: 'https://i.ytimg.com/vi/t2/hqdefault.jpg',
                browseId: 'MPRE_EXP_1'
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
          { id: 'LM', browseId: 'VLLM', title: 'Músicas que gostei', cover: '', isLiked: true }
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
        id: 'VLPL_HOME_1',
        type: 'playlist',
        title: 'Playlist Home',
        subtitle: 'Playlist',
        cover: 'https://i.ytimg.com/vi/t1/hqdefault.jpg',
        tracks: [makeTrack('vid1', 'Música Um'), makeTrack('vid2', 'Música Dois')]
      },
      fromCache: false
    }),
    search: vi.fn().mockResolvedValue({
      data: { songs: [makeTrack('s1', 'Resultado Um')], albums: [], playlists: [], artists: [] },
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
    getLyrics: vi.fn().mockResolvedValue({ data: { text: 'Letra teste', footer: '' }, fromCache: false }),
    fetchArtDataUrl: vi.fn().mockResolvedValue(null),
    clearCache: vi.fn().mockResolvedValue(true),
    ...overrides
  };
}

describe('App integration: errors, retry, race cancellation, empty states, scrollTop & Capa/Clipe sync', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('potlyfy.native.settings.v1', JSON.stringify({ language: 'pt' }));
  });

  afterEach(() => {
    delete (window as unknown as { potlyfy?: PotlyfyAPI }).potlyfy;
  });

  it('shows visible error banners with functional "Tentar novamente" for home, explore, library, collection, search, and stream (including audio onError)', async () => {
    const api = createApiMock({
      getHome: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha na home'))
        .mockResolvedValue({
          data: { shelves: [{ title: 'Home Recuperada', items: [] }] },
          fromCache: false
        }),
      getExplore: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha no explorar'))
        .mockResolvedValue({
          data: { shelves: [{ title: 'Explorar Recuperado', items: [] }] },
          fromCache: false
        }),
      getLibrary: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha na biblioteca'))
        .mockResolvedValue({
          data: {
            loggedIn: true,
            playlists: [{ id: 'LM', browseId: 'VLLM', title: 'Curtidas', cover: '', isLiked: true }],
            albums: [],
            artists: [],
            songs: []
          },
          fromCache: false
        }),
      getCollection: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha na coleção'))
        .mockResolvedValue({
          data: {
            id: 'VLLM',
            type: 'playlist',
            title: 'Curtidas',
            cover: '',
            tracks: [makeTrack('trk1', 'Faixa Teste')]
          },
          fromCache: false
        }),
      search: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha na busca'))
        .mockResolvedValue({
          data: { songs: [makeTrack('s1', 'Busca Recuperada')], albums: [], playlists: [], artists: [] },
          fromCache: false
        }),
      getStream: vi
        .fn()
        .mockRejectedValueOnce(new Error('Falha no stream'))
        .mockResolvedValue({
          videoId: 'trk1',
          audioUrl: 'https://audio.example/trk1.m4a',
          videoUrl: 'https://video.example/trk1.mp4'
        })
    });
    window.potlyfy = api;

    const { container } = render(<App />);

    // 1. Home error + retry
    expect(await screen.findByText('Falha na home')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(await screen.findByText('Home Recuperada')).toBeInTheDocument();

    // 2. Explore error + retry
    fireEvent.click(screen.getByRole('button', { name: /explorar/i }));
    expect(await screen.findByText('Falha no explorar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(await screen.findByText('Explorar Recuperado')).toBeInTheDocument();

    // 3. Library error + retry
    fireEvent.click(screen.getByRole('button', { name: /biblioteca/i }));
    expect(await screen.findByText('Falha na biblioteca')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(await screen.findByRole('heading', { name: 'Playlists' })).toBeInTheDocument();

    // 4. Collection error + retry
    fireEvent.click(screen.getAllByRole('button', { name: /curtidas/i })[0]);
    expect(await screen.findByText('Falha na coleção')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(await screen.findByText('Faixa Teste')).toBeInTheDocument();

    // 5. Search error + retry
    const searchInput = screen.getByLabelText(/buscar músicas/i);
    fireEvent.change(searchInput, { target: { value: 'daft' } });
    fireEvent.submit(searchInput.closest('form')!);
    expect(await screen.findByText('Falha na busca')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(await screen.findByText('Busca Recuperada')).toBeInTheDocument();

    // 6. Stream error + retry, then <audio> onError + force retry
    fireEvent.click(screen.getByRole('button', { name: /^busca recuperada$/i }));
    expect(await screen.findByText('Falha no stream')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));

    await waitFor(() => {
      const audioEl = container.querySelector('audio');
      expect(audioEl?.getAttribute('src')).toBe('https://audio.example/trk1.m4a');
    });

    // Trigger <audio> onError and verify retry calls getStream(id, true)
    const audioEl = container.querySelector('audio')!;
    // First error triggers automatic muxed itag=18 fallback retry; failing that shows the error banner
    api.getStream.mockRejectedValueOnce(new Error('muxed fallback failed'));
    fireEvent.error(audioEl);
    expect(await screen.findByText(/erro ao reproduzir a mídia/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    await waitFor(() => {
      expect(api.getStream).toHaveBeenLastCalledWith('s1', true);
    });
  });

  it('drops stale responses on rapid collection, search, lyrics, and playTrackFromList + queueEpoch', async () => {
    let resolveCol1!: (v: unknown) => void;
    let resolveCol2!: (v: unknown) => void;
    let resolveSearch1!: (v: unknown) => void;
    let resolveSearch2!: (v: unknown) => void;
    let resolveUpNext1!: (v: unknown) => void;
    let resolveLyrics1!: (v: unknown) => void;
    let resolveLyrics2!: (v: unknown) => void;

    const api = createApiMock({
      getLibraryPlaylists: vi.fn().mockResolvedValue({
        data: {
          loggedIn: true,
          playlists: [
            { id: 'P1', browseId: 'VLPL1', title: 'Lista Lenta', cover: '' },
            { id: 'P2', browseId: 'VLPL2', title: 'Lista Rápida', cover: '' }
          ]
        },
        fromCache: false
      }),
      getCollection: vi.fn((id: string) => {
        if (id === 'VLPL1') return new Promise(r => (resolveCol1 = r)) as never;
        return new Promise(r => (resolveCol2 = r)) as never;
      }),
      search: vi.fn((q: string) => {
        if (q === 'slow') return new Promise(r => (resolveSearch1 = r)) as never;
        return new Promise(r => (resolveSearch2 = r)) as never;
      }),
      getUpNext: vi.fn(() => new Promise(r => (resolveUpNext1 = r)) as never),
      getLyrics: vi.fn((videoId: string) => {
        if (videoId === 'tA') return new Promise(r => (resolveLyrics1 = r)) as never;
        return new Promise(r => (resolveLyrics2 = r)) as never;
      })
    });
    window.potlyfy = api;

    render(<App />);
    const [btnSlow] = await screen.findAllByRole('button', { name: /lista lenta/i });
    const [btnFast] = await screen.findAllByRole('button', { name: /lista rápida/i });

    // Rapid collection switches
    fireEvent.click(btnSlow);
    fireEvent.click(btnFast);
    await act(async () => {
      resolveCol2({
        data: {
          id: 'VLPL2',
          type: 'playlist',
          title: 'Coleção Rápida',
          cover: '',
          tracks: [makeTrack('tA', 'Faixa A'), makeTrack('tB', 'Faixa B')]
        },
        fromCache: false
      });
    });
    expect(await screen.findByRole('heading', { name: 'Coleção Rápida' })).toBeInTheDocument();

    await act(async () => {
      resolveCol1({
        data: { id: 'VLPL1', type: 'playlist', title: 'Coleção Lenta', cover: '', tracks: [] },
        fromCache: false
      });
    });
    expect(screen.queryByRole('heading', { name: 'Coleção Lenta' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Coleção Rápida' })).toBeInTheDocument();

    // Rapid search switches
    const input = screen.getByLabelText(/buscar músicas/i);
    fireEvent.change(input, { target: { value: 'slow' } });
    fireEvent.submit(input.closest('form')!);
    fireEvent.change(input, { target: { value: 'fast' } });
    fireEvent.submit(input.closest('form')!);

    await act(async () => {
      resolveSearch2({
        data: { songs: [makeTrack('tA', 'Canção Rápida')], albums: [], playlists: [], artists: [] },
        fromCache: false
      });
    });
    expect(await screen.findByText('Canção Rápida')).toBeInTheDocument();

    await act(async () => {
      resolveSearch1({
        data: { songs: [makeTrack('tOld', 'Canção Lenta')], albums: [], playlists: [], artists: [] },
        fromCache: false
      });
    });
    expect(screen.queryByText('Canção Lenta')).not.toBeInTheDocument();

    // Play single track -> triggers getUpNext, then immediately mutate queue (queueEpoch++) before getUpNext resolves
    fireEvent.click(screen.getByRole('button', { name: /^canção rápida$/i }));
    await waitFor(() => expect(api.getUpNext).toHaveBeenCalledWith('tA'));

    // Expand player and inspect queue & lyrics race
    const expandBtn = screen.getAllByRole('button', { name: /expandir player/i })[0];
    fireEvent.click(expandBtn);
    expect(screen.getByText('1 faixa na fila')).toBeInTheDocument();

    // Late upNext resolves AFTER user plays another track or clears/edits; first check clearing queue increments epoch and drops late upNext
    fireEvent.click(screen.getByRole('button', { name: /limpar fila/i }));
    await act(async () => {
      resolveUpNext1({ data: { tracks: [makeTrack('extra1', 'Extra Intruso')] }, fromCache: false });
    });
    expect(screen.queryByText('Extra Intruso')).not.toBeInTheDocument();

    // Play tA then quickly tB and verify stale lyrics for tA do not overwrite tB
    fireEvent.click(screen.getByRole('button', { name: /início/i }));
    fireEvent.click(btnFast);
    await act(async () => {
      resolveCol2({
        data: {
          id: 'VLPL2',
          type: 'playlist',
          title: 'Coleção Rápida',
          cover: '',
          tracks: [makeTrack('tA', 'Faixa A'), makeTrack('tB', 'Faixa B')]
        },
        fromCache: false
      });
    });
    const playButtons = await screen.findAllByRole('button', { name: /^faixa a$/i });
    fireEvent.click(playButtons[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /expandir player/i })[0]);
    await waitFor(() => expect(api.getLyrics).toHaveBeenCalledWith('tA'));

    // Switch to next track tB while tA lyrics are in-flight
    fireEvent.click(screen.getByRole('button', { name: /próxima faixa/i }));
    await waitFor(() => expect(api.getLyrics).toHaveBeenCalledWith('tB'));

    await act(async () => {
      resolveLyrics2({ data: { text: 'Letra B Correta', footer: '' }, fromCache: false });
    });
    expect(await screen.findByText(/letra b correta/i)).toBeInTheDocument();

    await act(async () => {
      resolveLyrics1({ data: { text: 'Letra A Atrasada', footer: '' }, fromCache: false });
    });
    expect(screen.queryByText(/letra a atrasada/i)).not.toBeInTheDocument();
  });

  it('distinguishes empty library from empty search ("Limpar busca"), preserves scrollTop, and keeps audio playing on Capa <-> Clipe switch', async () => {
    const api = createApiMock({
      getLibrary: vi.fn().mockResolvedValue({
        data: { loggedIn: true, playlists: [], albums: [], artists: [], songs: [] },
        fromCache: false
      }),
      search: vi.fn().mockResolvedValue({
        data: { songs: [], albums: [], playlists: [], artists: [] },
        fromCache: false
      })
    });
    window.potlyfy = api;

    const { container } = render(<App />);

    // Empty library state
    fireEvent.click(screen.getByRole('button', { name: /biblioteca/i }));
    expect(await screen.findByText('Sua biblioteca está vazia')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum resultado encontrado')).not.toBeInTheDocument();

    // Empty search state + "Limpar busca"
    const input = screen.getByLabelText(/buscar músicas/i);
    fireEvent.change(input, { target: { value: 'xyz123inexistente' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Nenhum resultado encontrado')).toBeInTheDocument();

    const clearBtn = screen.getAllByRole('button', { name: /limpar busca/i }).pop()!;
    fireEvent.click(clearBtn);
    expect((input as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(input);

    // ScrollTop preservation across collection navigation & back
    fireEvent.click(screen.getByRole('button', { name: /início/i }));
    await screen.findByText('Playlist Home');
    const main = container.querySelector('main.main-scroll') as HTMLElement;
    main.scrollTop = 420;

    fireEvent.click(screen.getByRole('button', { name: /playlist home/i }));
    expect(await screen.findByText('Música Um')).toBeInTheDocument();

    // Click back -> scrollTop restored to 420
    fireEvent.click(screen.getByRole('button', { name: /voltar/i }));
    await waitFor(() => {
      expect(main.scrollTop).toBe(420);
    });

    // Play track & verify Capa <-> Clipe switch keeps <audio> continuous (no pause/reset)
    fireEvent.click(screen.getByRole('button', { name: /playlist home/i }));
    await screen.findByText('Música Um');
    fireEvent.click(screen.getByRole('button', { name: /^música um$/i }));

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    await waitFor(() => {
      expect(audioEl.getAttribute('src')).toBe('https://audio.example/vid1.m4a');
    });
    const pauseSpy = vi.spyOn(audioEl, 'pause');
    pauseSpy.mockClear();

    // Expand player -> Capa active, Clipe enabled
    fireEvent.click(screen.getAllByRole('button', { name: /expandir player/i })[0]);
    const clipeTab = screen.getByRole('tab', { name: /clipe/i });
    const capaTab = screen.getByRole('tab', { name: /capa/i });
    expect(clipeTab).not.toBeDisabled();

    fireEvent.click(clipeTab);
    expect(container.querySelector('video.expanded-video')).toBeInTheDocument();
    expect(pauseSpy).not.toHaveBeenCalled();

    fireEvent.click(capaTab);
    expect(container.querySelector('video.expanded-video')).not.toBeInTheDocument();
    expect(pauseSpy).not.toHaveBeenCalled();

    // Collapse expanded -> main scrollTop remains intact
    fireEvent.click(screen.getAllByRole('button', { name: /recolher player/i })[0]);
    expect(main.hidden).toBe(false);
  });
});
