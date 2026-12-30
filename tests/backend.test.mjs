import { describe, expect, it, vi, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const mockCreate = vi.fn();

vi.mock('youtubei.js', () => ({
  Innertube: {
    create: (...args) => mockCreate(...args)
  },
  UniversalCache: class UniversalCache {
    constructor(persistent) {
      this.persistent = persistent;
    }
  }
}));

import { DiskRamCache } from '../electron/cache.mjs';
import { PotlyfyBackend } from '../electron/innertube.mjs';

describe('DiskRamCache stale-while-revalidate', () => {
  it('serves RAM hits, detects staleness, falls back to disk, and clears both', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-cache-test-'));
    try {
      const cache = new DiskRamCache(dir, 2);
      cache.set('k1', { value: 1 });
      await new Promise(r => setTimeout(r, 40));

      const fresh = await cache.get('k1', 10_000);
      expect(fresh).toEqual({ data: { value: 1 }, stale: false });

      const stale = await cache.get('k1', 1);
      expect(stale).toEqual({ data: { value: 1 }, stale: true });

      // Evict k1 from RAM by filling maxRam=2 with k2, k3
      cache.set('k2', { value: 2 });
      cache.set('k3', { value: 3 });
      await new Promise(r => setTimeout(r, 40));

      const diskHit = await cache.get('k1', 10_000);
      expect(diskHit).toEqual({ data: { value: 1 }, stale: false });

      await cache.clear();
      expect(await cache.get('k1', 10_000)).toBeNull();
      const remaining = await fs.readdir(dir);
      expect(remaining).toHaveLength(0);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('PotlyfyBackend', () => {
  let cacheDir;
  let cache;
  let ytMock;
  let cookieStr;

  beforeEach(async () => {
    mockCreate.mockReset();
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-backend-test-'));
    cache = new DiskRamCache(cacheDir, 50);
    cookieStr = '';

    ytMock = {
      session: { player: {} },
      getBasicInfo: vi.fn(),
      actions: {
        execute: vi.fn()
      },
      music: {
        getHomeFeed: vi.fn(),
        getExplore: vi.fn(),
        getLibrary: vi.fn(),
        getPlaylist: vi.fn(),
        getAlbum: vi.fn(),
        getArtist: vi.fn(),
        search: vi.fn(),
        getSearchSuggestions: vi.fn(),
        getUpNext: vi.fn(),
        getRelated: vi.fn(),
        getLyrics: vi.fn()
      }
    };
    mockCreate.mockResolvedValue(ytMock);
  });

  it('deduplicates concurrent getClient() calls via inflightClient lock', async () => {
    let resolveYt;
    mockCreate.mockImplementation(
      () =>
        new Promise(res => {
          resolveYt = res;
        })
    );
    const backend = new PotlyfyBackend(cache, async () => cookieStr);

    const p1 = backend.getClient();
    const p2 = backend.getClient();
    await new Promise(r => setTimeout(r, 0));
    expect(mockCreate).toHaveBeenCalledTimes(1);

    resolveYt(ytMock);
    const [c1, c2] = await Promise.all([p1, p2]);
    expect(c1).toBe(ytMock);
    expect(c2).toBe(ytMock);

    await backend.resetClient();
    mockCreate.mockResolvedValue(ytMock);
    await backend.getClient();
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('getStream probes IOS then TV_SIMPLY to discover muxed videoUrl, passes { client } object, and honors force=true', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    ytMock.getBasicInfo.mockImplementation(async (videoId, opts) => {
      expect(typeof opts).toBe('object');
      expect(opts).toHaveProperty('client');
      if (opts.client === 'IOS') {
        return {
          streaming_data: {
            adaptive_formats: [{ has_audio: true, has_video: false, bitrate: 128000, url: 'https://audio.ios/1' }],
            formats: []
          }
        };
      }
      if (opts.client === 'TV_SIMPLY') {
        return {
          streaming_data: {
            adaptive_formats: [],
            formats: [{ has_audio: true, has_video: true, height: 720, url: 'https://video.tv/720' }]
          }
        };
      }
      return {};
    });

    const first = await backend.getStream('FGBhQbmPwH8');
    expect(first.audioUrl).toBe('https://audio.ios/1');
    expect(first.videoUrl).toBe('https://video.tv/720');
    expect(ytMock.getBasicInfo).toHaveBeenCalledWith('FGBhQbmPwH8', { client: 'IOS' });
    expect(ytMock.getBasicInfo).toHaveBeenCalledWith('FGBhQbmPwH8', { client: 'TV_SIMPLY' });

    // Cached hit avoids re-probing
    ytMock.getBasicInfo.mockClear();
    const cached = await backend.getStream('FGBhQbmPwH8');
    expect(cached.audioUrl).toBe('https://audio.ios/1');
    expect(ytMock.getBasicInfo).not.toHaveBeenCalled();

    // force=true bypasses streamCache
    const forced = await backend.getStream('FGBhQbmPwH8', true);
    expect(forced.videoUrl).toBe('https://video.tv/720');
    expect(ytMock.getBasicInfo).toHaveBeenCalled();
  });

  it('routes OLAK/RDCLAK to getPlaylist, MPRE to getAlbum, and UC to getArtist with separated sections', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);

    ytMock.music.getPlaylist.mockResolvedValue({
      header: { title: { text: 'Album Playlist' } },
      items: [{ video_id: 'v1', title: { text: 'Track 1' }, artists: [{ name: 'Artist 1' }] }]
    });
    const olak = await backend.getCollection('OLAK5uy_test123');
    expect(ytMock.music.getPlaylist).toHaveBeenCalledWith('OLAK5uy_test123');
    expect(ytMock.music.getAlbum).not.toHaveBeenCalled();
    expect(olak.data.tracks).toHaveLength(1);

    const rdclak = await backend.getCollection('RDCLAK5uy_mix');
    expect(ytMock.music.getPlaylist).toHaveBeenCalledWith('RDCLAK5uy_mix');
    expect(rdclak.data.type).toBe('playlist');

    ytMock.music.getAlbum.mockResolvedValue({
      header: { title: { text: 'Real Album' } },
      contents: [{ id: 'v2', item_type: 'song', title: { text: 'Track 2' } }]
    });
    const mpre = await backend.getCollection('MPREb_123');
    expect(ytMock.music.getAlbum).toHaveBeenCalledWith('MPREb_123');
    expect(mpre.data.type).toBe('album');

    ytMock.music.getArtist.mockResolvedValue({
      header: { title: { text: 'Daft Punk' }, subtitle: { text: '10M inscritos' } },
      sections: [
        {
          type: 'MusicShelf',
          header: { title: { text: 'Top músicas' } },
          contents: [{ video_id: 'v3', title: { text: 'One More Time' } }]
        },
        {
          type: 'MusicCarouselShelf',
          header: { title: { text: 'Álbuns' } },
          contents: [
            {
              title: { text: 'Discovery' },
              item_type: 'album',
              endpoint: { payload: { browseId: 'MPREb_discovery' } }
            },
            {
              title: { text: 'Justice' },
              endpoint: { payload: { browseId: 'UCjustice123' } }
            }
          ]
        }
      ]
    });
    const artist = await backend.getCollection('UCdaftpunk');
    expect(ytMock.music.getArtist).toHaveBeenCalledWith('UCdaftpunk');
    expect(artist.data.type).toBe('artist');
    expect(artist.data.tracks).toHaveLength(1);
    expect(artist.data.sections).toHaveLength(2);
    expect(artist.data.sections[0].kind).toBe('tracks');
    expect(artist.data.sections[1].kind).toBe('cards');
    expect(artist.data.sections[1].items[0].type).toBe('album');
    expect(artist.data.sections[1].items[1].type).toBe('artist');
  });

  it('search parses MusicCardShelf Top Result + artist classification + filter cache keys', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    ytMock.music.search.mockResolvedValue({
      contents: [
        {
          type: 'MusicCardShelf',
          title: { text: 'Daft Punk' },
          subtitle: { text: 'Artista' },
          on_tap: {
            payload: {
              browseId: 'UCdaftpunk',
              browseEndpointContextSupportedConfigs: {
                browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' }
              }
            }
          },
          contents: [{ video_id: 'song1', item_type: 'song', title: { text: 'Get Lucky' } }]
        },
        {
          type: 'MusicShelf',
          contents: [
            {
              title: { text: 'Random Access Memories' },
              item_type: 'album',
              endpoint: { payload: { browseId: 'MPREb_ram' } }
            }
          ]
        }
      ]
    });

    const allRes = await backend.search('daft punk', 'all');
    expect(allRes.data.artists).toHaveLength(1);
    expect(allRes.data.artists[0].browseId).toBe('UCdaftpunk');
    expect(allRes.data.songs).toHaveLength(1);
    expect(allRes.data.albums).toHaveLength(1);

    await backend.search('daft punk', 'artist');
    expect(ytMock.music.search).toHaveBeenLastCalledWith('daft punk', { type: 'artist' });
  });

  it('search falls back safely when yt.music.search throws undefined reading url', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    ytMock.music.search.mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'url')"));
    ytMock.actions.execute.mockResolvedValue({
      data: {
        contents: {
          tabbedSearchResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    sectionListRenderer: {
                      contents: [
                        {
                          musicCardShelfRenderer: {
                            title: { runs: [{ text: 'Djavan', navigationEndpoint: { browseEndpoint: { browseId: 'UCdjavan123', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } }] },
                            subtitle: { runs: [{ text: 'Artista' }] },
                            thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [undefined, { url: 'https://img/djavan.jpg', width: 544 }] } } },
                            contents: []
                          }
                        },
                        {
                          musicShelfRenderer: {
                            contents: [
                              {
                                musicResponsiveListItemRenderer: {
                                  playlistItemData: { videoId: 'mpb_song_1' },
                                  flexColumns: [
                                    { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Samurai' }] } } },
                                    { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Djavan • 4:48' }] } } }
                                  ],
                                  thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [undefined, { url: 'https://img/samurai.jpg', width: 120 }] } } }
                                }
                              },
                              {
                                musicTwoRowItemRenderer: {
                                  title: { runs: [{ text: 'Luz' }] },
                                  subtitle: { runs: [{ text: 'Álbum • Djavan' }] },
                                  thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [undefined] } } },
                                  navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_luz', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } } } }
                                }
                              }
                            ]
                          }
                        }
                      ]
                    }
                  }
                }
              }
            ]
          }
        }
      }
    });

    const fallbackRes = await backend.search('mpb', 'all');
    expect(ytMock.actions.execute).toHaveBeenCalledWith('/search', { client: 'YTMUSIC', query: 'mpb' });
    expect(fallbackRes.data.artists).toHaveLength(1);
    expect(fallbackRes.data.artists[0].title).toBe('Djavan');
    expect(fallbackRes.data.songs).toHaveLength(1);
    expect(fallbackRes.data.songs[0].videoId).toBe('mpb_song_1');
    expect(fallbackRes.data.albums).toHaveLength(1);
    expect(fallbackRes.data.albums[0].browseId).toBe('MPREb_luz');
  });

  it('getSearchSuggestions handles blank and deduplicates suggestions', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    expect(await backend.getSearchSuggestions('   ')).toEqual({ suggestions: [] });

    ytMock.music.getSearchSuggestions.mockResolvedValue([
      {
        contents: [
          { suggestion: { text: 'Daft Punk' } },
          { suggestion: { text: 'daft punk' } },
          { title: { text: 'Daft Punk One More Time' } }
        ]
      }
    ]);
    const res = await backend.getSearchSuggestions('daft');
    expect(res.suggestions).toEqual([{ text: 'Daft Punk' }, { text: 'Daft Punk One More Time' }]);
  });

  it('getRelated and getLyrics return empty on expected missing tab but rethrow transient errors without caching', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);

    ytMock.music.getRelated.mockRejectedValueOnce(new Error('Could not find target tab.'));
    const emptyRel = await backend.getRelated('vid1');
    expect(emptyRel.data).toEqual({ tracks: [], shelves: [] });

    ytMock.music.getRelated.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    await expect(backend.getRelated('vid_err')).rejects.toThrow('ETIMEDOUT');
    expect(await cache.get('related:vid_err', 60_000)).toBeNull();

    ytMock.music.getLyrics.mockRejectedValueOnce(new Error('Could not find target tab.'));
    const emptyLyr = await backend.getLyrics('vid1');
    expect(emptyLyr.data).toEqual({ text: '', footer: '' });

    ytMock.music.getLyrics.mockRejectedValueOnce(new Error('Network down'));
    await expect(backend.getLyrics('vid_err')).rejects.toThrow('Network down');
    expect(await cache.get('lyrics:vid_err', 60_000)).toBeNull();
  });

  it('getLibrary uses canonical browse IDs / dynamic chip objects (never English string) and throws if all fail', async () => {
    cookieStr = 'SAPISID=abc123;';
    const backend = new PotlyfyBackend(cache, async () => cookieStr);

    const mockAlbumChip = {
      endpoint: { payload: { commands: [{ browseEndpoint: { browseId: 'FEmusic_liked_albums' } }] } }
    };
    const applyFilter = vi.fn().mockResolvedValue({
      contents: [
        {
          contents: [
            { title: { text: 'Chip Album' }, item_type: 'album', endpoint: { payload: { browseId: 'MPREb_chip' } } }
          ]
        }
      ]
    });

    ytMock.actions.execute.mockResolvedValue({ data: {} });
    ytMock.music.getPlaylist.mockResolvedValue({ items: [] });
    ytMock.music.getLibrary.mockResolvedValue({
      contents: [],
      page: { contents_memo: new Map([['ChipCloud', [{ chips: [mockAlbumChip] }]]]) },
      applyFilter
    });

    const libRes = await backend.getLibrary(true);
    expect(libRes.data.loggedIn).toBe(true);
    expect(libRes.data.albums.map(a => a.title)).toContain('Chip Album');
    expect(applyFilter).toHaveBeenCalledWith(mockAlbumChip);
    expect(applyFilter).not.toHaveBeenCalledWith('Albums');

    // Now simulate total failure when logged in -> must throw, not return silent empty
    ytMock.actions.execute.mockRejectedValue(new Error('503 Unavailable'));
    ytMock.music.getPlaylist.mockRejectedValue(new Error('503 Unavailable'));
    ytMock.music.getLibrary.mockRejectedValue(new Error('503 Unavailable'));
    await expect(backend.getLibrary(true)).rejects.toThrow('503 Unavailable');
  });

  it('paginates artist full catalog beyond 150 songs (no 5-page truncation)', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    const makeBatch = (pageIdx, count) =>
      Array.from({ length: count }, (_, i) => ({
        video_id: `art_p${pageIdx}_${i}`,
        title: { text: `Song ${pageIdx}-${i}` },
        artists: [{ name: 'Prolific Artist' }]
      }));

    ytMock.music.getArtist.mockResolvedValue({
      header: { title: { text: 'Prolific Artist' } },
      sections: [
        {
          type: 'MusicShelf',
          header: { title: { text: 'Músicas' } },
          more_content: { endpoint: { payload: { browseId: 'VLOLAK_ALL_SONGS' } } },
          contents: makeBatch(0, 5)
        }
      ]
    });

    const makePage = (pageIdx) => ({
      items: makeBatch(pageIdx, 30),
      has_continuation: pageIdx < 7,
      getContinuation: async () => makePage(pageIdx + 1)
    });
    ytMock.music.getPlaylist.mockResolvedValue(makePage(0));

    const res = await backend.getCollection('UCprolific123', true);
    expect(res.data.type).toBe('artist');
    expect(res.data.tracks).toHaveLength(240);
  });

  it('getExplore places "Da comunidade" community playlists shelf at index 0', async () => {
    const backend = new PotlyfyBackend(cache, async () => cookieStr);
    ytMock.music.getExplore.mockResolvedValue({
      sections: [
        {
          header: { title: { text: 'Novos álbuns' } },
          contents: [
            {
              title: { text: 'Album Novo' },
              item_type: 'album',
              endpoint: { payload: { browseId: 'MPRE_NEW_1' } }
            }
          ]
        }
      ]
    });
    ytMock.music.getHomeFeed.mockResolvedValue({
      sections: [
        {
          header: { title: { text: 'Da comunidade' } },
          contents: [
            {
              title: { text: 'R&B br' },
              subtitle: { text: 'zama · 40 mil visualizações' },
              item_type: 'playlist',
              endpoint: { payload: { browseId: 'VLPL_COMM_1' } }
            },
            {
              title: { text: 'drive' },
              subtitle: { text: 'DHs · 4,1 mil visualizações' },
              item_type: 'playlist',
              endpoint: { payload: { browseId: 'VLPL_COMM_2' } }
            }
          ]
        }
      ]
    });
    ytMock.actions.execute.mockResolvedValue({ data: {} });

    const ex = await backend.getExplore(true);
    expect(ex.data.shelves[0].title).toBe('Da comunidade');
    expect(ex.data.shelves[0].isCommunity).toBe(true);
    expect(ex.data.shelves[0].items.map(i => i.title)).toEqual(['R&B br', 'drive']);
    expect(ex.data.shelves[1].title).toBe('Novos álbuns');
  });
});
