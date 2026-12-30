import vm from 'node:vm';
import * as YouTubeJS from 'youtubei.js';

const { Innertube, UniversalCache } = YouTubeJS;

try {
  if (YouTubeJS.Platform?.shim) {
    YouTubeJS.Platform.shim.eval = async (data, env) => {
      const props = [];
      if (env.n) props.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
      if (env.sig) props.push(`sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`);
      return vm.runInNewContext(`(function(){ ${data.output}\nreturn { ${props.join(', ')} }; })()`);
    };
  }
} catch {}

function isArtistBrowseId(id) {
  return Boolean(id && (id.startsWith('UC') || id.startsWith('FEmusic_library_privately_owned_artist')));
}

function isAlbumBrowseId(id) {
  return Boolean(id && (id.startsWith('MPRE') || id.startsWith('FEmusic_library_privately_owned_release')));
}

function isPlaylistBrowseId(id) {
  return Boolean(id && (
    id.startsWith('VL') ||
    id.startsWith('PL') ||
    id.startsWith('OLAK') ||
    id.startsWith('RDCLAK') ||
    id === 'LM' ||
    id === 'VLLM'
  ));
}

function isExpectedEmptyNodeError(err, videoId) {
  const msg = String(err?.message || '');
  if (msg.includes('Could not find target tab')) return true;
  if (err?.name === 'InnertubeError' && videoId && err?.info === videoId) return true;
  return false;
}

function pickBestThumb(thumbs) {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  const sorted = [...thumbs].filter(t => t?.url).sort((a, b) => (b.width || 0) - (a.width || 0));
  let url = sorted[0]?.url || '';
  if (url.startsWith('//')) url = 'https:' + url;
  if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
    url = url.replace(/=w\d+-h\d+[^&]*/i, '=w544-h544-l90-rj');
  }
  return url;
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.toString === 'function' && node.text) return String(node.text);
  if (Array.isArray(node.runs)) return node.runs.map(r => r.text || '').join('');
  if (typeof node.text === 'string') return node.text;
  return '';
}

function extractArtistLinks(item) {
  const links = [];
  const seen = new Set();
  const pushLink = (name, browseId) => {
    const clean = (name || '').trim();
    if (!clean) return;
    const key = `${clean}:${browseId || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push(browseId ? { name: clean, browseId } : { name: clean });
  };

  if (Array.isArray(item?.artists) && item.artists.length) {
    for (const a of item.artists) {
      const name = a?.name || textOf(a);
      const browseId = a?.channel_id || a?.endpoint?.payload?.browseId || '';
      pushLink(name, isArtistBrowseId(browseId) ? browseId : undefined);
    }
  } else if (Array.isArray(item?.authors) && item.authors.length) {
    for (const a of item.authors) {
      const name = a?.name || textOf(a);
      const browseId = a?.channel_id || a?.endpoint?.payload?.browseId || '';
      pushLink(name, isArtistBrowseId(browseId) ? browseId : undefined);
    }
  } else if (item?.author?.name) {
    const browseId = item.author.channel_id || item.author.endpoint?.payload?.browseId || '';
    pushLink(item.author.name, isArtistBrowseId(browseId) ? browseId : undefined);
  }

  if (!links.length && Array.isArray(item?.flex_columns) && item.flex_columns[1]?.title?.runs) {
    for (const run of item.flex_columns[1].title.runs) {
      const browseId = run?.endpoint?.payload?.browseId || '';
      if (isArtistBrowseId(browseId)) {
        pushLink(run.text, browseId);
      }
    }
  }

  if (!links.length && Array.isArray(item?.subtitle?.runs)) {
    for (const run of item.subtitle.runs) {
      const browseId = run?.endpoint?.payload?.browseId || '';
      if (isArtistBrowseId(browseId)) {
        pushLink(run.text, browseId);
      }
    }
  }

  return links;
}

function extractAlbumInfo(item, fallbackAlbum = '') {
  let album = item?.album?.name || textOf(item?.album) || '';
  let albumBrowseId = item?.album?.id || item?.album?.endpoint?.payload?.browseId || '';

  if ((!album || !albumBrowseId) && Array.isArray(item?.flex_columns)) {
    for (const col of item.flex_columns.slice(1)) {
      for (const run of (col?.title?.runs || [])) {
        const bId = run?.endpoint?.payload?.browseId || '';
        if (isAlbumBrowseId(bId)) {
          if (!album) album = run.text || '';
          if (!albumBrowseId) albumBrowseId = bId;
          break;
        }
      }
      if (albumBrowseId) break;
    }
  }

  return {
    album: album || fallbackAlbum || '',
    albumBrowseId: isAlbumBrowseId(albumBrowseId) ? albumBrowseId : ''
  };
}

function normalizeTrack(item, fallbackCover = '', fallbackAlbum = '', fallbackAlbumBrowseId = '', fallbackArtist = '') {
  if (!item || item.type === 'Message') return null;

  const endpointBrowseId = item?.endpoint?.payload?.browseId || '';
  const rawId = item?.id || '';
  const idLooksLikeCollection = isArtistBrowseId(rawId) || isAlbumBrowseId(rawId) || isPlaylistBrowseId(rawId);

  const videoId =
    item?.video_id ||
    item?.overlay?.content?.endpoint?.payload?.videoId ||
    item?.endpoint?.payload?.videoId ||
    item?.on_tap?.payload?.videoId ||
    (!idLooksLikeCollection && !endpointBrowseId && rawId ? rawId : '') ||
    ((item?.item_type === 'song' || item?.item_type === 'video' || item?.item_type === 'non_music_track') && !idLooksLikeCollection ? rawId : '') ||
    '';

  if (!videoId) return null;

  const title = textOf(item?.title) || item?.name || 'Sem título';
  const artistLinks = extractArtistLinks(item);
  let artists = artistLinks.map(a => a.name).join(', ');
  const rawFlexSub = Array.isArray(item?.flex_columns) && item.flex_columns[1] ? textOf(item.flex_columns[1]?.title) : '';
  const rawSub = item?.subtitle ? textOf(item.subtitle) : '';
  const metaCandidate = rawFlexSub || rawSub || '';

  if (!artists && metaCandidate) {
    const cleanedParts = metaCandidate
      .split(/•|·/)
      .map(s => s.trim())
      .filter(s => s && !/^(m[úu]sica|music|song|v[íi]deo|video|clipe|epis[óo]dio|episode|single|ep|[áa]lbum|album|playlist)$/i.test(s) && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(s));
    artists = cleanedParts.join(' · ');
  }

  const { album, albumBrowseId } = extractAlbumInfo(item, fallbackAlbum);
  const resolvedAlbumBrowseId = albumBrowseId || (isAlbumBrowseId(fallbackAlbumBrowseId) ? fallbackAlbumBrowseId : '');
  let duration = item?.duration?.text || (typeof item?.duration === 'string' ? item.duration : '') || '';
  if (!duration && Array.isArray(item?.fixed_columns) && item.fixed_columns[0]) {
    const fcText = textOf(item.fixed_columns[0]?.title).trim();
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(fcText)) duration = fcText;
  }
  if (!duration && metaCandidate) {
    const dm = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(metaCandidate);
    if (dm) duration = dm[1];
  }
  let durationSec = Number(item?.duration?.seconds || 0);
  if (!durationSec && duration) {
    const parts = duration.split(':').map(Number);
    if (parts.every(n => Number.isFinite(n))) {
      durationSec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    }
  }
  const thumbs = item?.thumbnail?.contents || item?.thumbnails || item?.thumbnail || [];
  const cover = pickBestThumb(thumbs) || fallbackCover || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  const track = {
    videoId,
    title,
    artists: artists || fallbackArtist || 'Artista desconhecido',
    album,
    duration,
    durationSec,
    cover
  };
  if (artistLinks.length) track.artistLinks = artistLinks;
  if (resolvedAlbumBrowseId) track.albumBrowseId = resolvedAlbumBrowseId;
  return track;
}

function classifyCardType(item, browseId, videoId) {
  const pageType =
    item?.endpoint?.payload?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ||
    item?.on_tap?.payload?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ||
    '';

  if (
    item?.item_type === 'artist' ||
    item?.item_type === 'library_artist' ||
    isArtistBrowseId(browseId) ||
    pageType === 'MUSIC_PAGE_TYPE_ARTIST' ||
    pageType === 'MUSIC_PAGE_TYPE_LIBRARY_ARTIST' ||
    pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL'
  ) {
    return 'artist';
  }
  if (
    item?.item_type === 'playlist' ||
    isPlaylistBrowseId(browseId) ||
    pageType === 'MUSIC_PAGE_TYPE_PLAYLIST'
  ) {
    return 'playlist';
  }
  if (
    item?.item_type === 'album' ||
    isAlbumBrowseId(browseId) ||
    pageType === 'MUSIC_PAGE_TYPE_ALBUM'
  ) {
    return 'album';
  }
  if (item?.item_type === 'video') return 'video';
  if (item?.item_type === 'song' || (videoId && !browseId)) return 'song';
  return 'playlist';
}

function extractAvatarThumb(item) {
  const candidates = [
    item?.author?.thumbnails,
    item?.author?.thumbnail?.contents,
    item?.author_thumbnail?.contents,
    item?.author_thumbnail,
    item?.avatar?.thumbnails,
    item?.avatar?.contents,
    item?.channel_thumbnail?.contents,
    item?.channel_thumbnail?.thumbnails
  ];
  for (const c of candidates) {
    const u = pickBestThumb(Array.isArray(c) ? c : c?.thumbnails);
    if (u) return u;
  }
  return '';
}

function normalizeCard(item) {
  if (!item || item.type === 'Message') return null;
  const title = textOf(item?.title) || item?.name || '';
  if (!title) return null;

  const subtitle =
    textOf(item?.subtitle) ||
    (Array.isArray(item?.artists) ? item.artists.map(a => a.name).filter(Boolean).join(', ') : '') ||
    (Array.isArray(item?.flex_columns) && item.flex_columns[1] ? textOf(item.flex_columns[1]?.title) : '');

  const thumbs = item?.thumbnail?.contents || item?.thumbnails || item?.thumbnail || [];
  const cover = pickBestThumb(thumbs);
  const authorAvatar = extractAvatarThumb(item);

  const endpointBrowseId = item?.endpoint?.payload?.browseId || item?.on_tap?.payload?.browseId || '';
  const rawId = item?.id || '';
  const isTrackItem = item?.item_type === 'song' || item?.item_type === 'video';

  const videoId =
    item?.video_id ||
    item?.overlay?.content?.endpoint?.payload?.videoId ||
    item?.endpoint?.payload?.videoId ||
    item?.on_tap?.payload?.videoId ||
    (isTrackItem && !isArtistBrowseId(rawId) && !isAlbumBrowseId(rawId) && !isPlaylistBrowseId(rawId) ? rawId : '') ||
    '';

  const browseId =
    endpointBrowseId ||
    (!isTrackItem && rawId && rawId !== videoId ? rawId : '') ||
    '';

  if (!videoId && !browseId) return null;

  const type = classifyCardType(item, browseId, videoId);
  return {
    id: videoId || browseId,
    type,
    title,
    subtitle,
    cover: cover || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
    ...(authorAvatar ? { authorAvatar } : {}),
    videoId,
    browseId
  };
}

function normalizeRawTwoRowItem(r) {
  if (!r) return null;
  const browseId = r?.navigationEndpoint?.browseEndpoint?.browseId || '';
  const videoId = r?.navigationEndpoint?.watchEndpoint?.videoId || '';
  if (!browseId && !videoId) return null;
  const title = textOf(r.title);
  if (!title) return null;
  const pageType =
    r?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
  const cover = pickBestThumb(r?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  const type = isArtistBrowseId(browseId) || pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_LIBRARY_ARTIST'
    ? 'artist'
    : isAlbumBrowseId(browseId) || pageType === 'MUSIC_PAGE_TYPE_ALBUM'
      ? 'album'
      : videoId && !browseId
        ? 'song'
        : 'playlist';

  return {
    id: videoId || browseId,
    type,
    title,
    subtitle: textOf(r.subtitle) || '',
    cover: cover || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
    videoId,
    browseId
  };
}

function extractRawBrowseItems(resp) {
  const items = [];
  const tabs = resp?.data?.contents?.singleColumnBrowseResultsRenderer?.tabs || [];
  const tabContent = tabs.find(t => t?.tabRenderer?.selected)?.tabRenderer?.content || tabs[0]?.tabRenderer?.content;
  const sections = tabContent?.sectionListRenderer?.contents || [];
  for (const sec of sections) {
    if (sec?.gridRenderer?.items) {
      for (const g of sec.gridRenderer.items) {
        if (g?.musicTwoRowItemRenderer) {
          const card = normalizeRawTwoRowItem(g.musicTwoRowItemRenderer);
          if (card) items.push(card);
        }
      }
    }
    if (sec?.musicShelfRenderer?.contents) {
      for (const c of sec.musicShelfRenderer.contents) {
        if (c?.musicResponsiveListItemRenderer) {
          const r = c.musicResponsiveListItemRenderer;
          const cols = r.flexColumns || [];
          const title = textOf(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
          const subtitle = textOf(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text);
          const browseId = r?.navigationEndpoint?.browseEndpoint?.browseId || '';
          const videoId = r?.playlistItemData?.videoId || r?.navigationEndpoint?.watchEndpoint?.videoId || '';
          const cover = pickBestThumb(r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
          if (title && (browseId || videoId)) {
            items.push({
              id: videoId || browseId,
              type: isArtistBrowseId(browseId) ? 'artist' : isAlbumBrowseId(browseId) ? 'album' : videoId && !browseId ? 'song' : 'playlist',
              title,
              subtitle,
              cover: cover || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
              videoId,
              browseId
            });
          }
        }
      }
    }
  }
  return items;
}

function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const out = [];
  let offsetSec = 0;
  const offsetRe = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
  const tagRe = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/;

  for (const raw of lrcText.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    const offMatch = offsetRe.exec(line);
    if (offMatch) {
      offsetSec = Number(offMatch[1]) / 1000;
      continue;
    }
    const timestamps = [];
    let m;
    while ((m = tagRe.exec(line))) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] || '0';
      const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
      const timeSec = min * 60 + sec + frac;
      if (Number.isFinite(timeSec)) timestamps.push(timeSec);
      line = line.slice(m[0].length);
    }
    if (!timestamps.length) continue;
    const text = line.trim();
    if (!text) continue;
    for (const ts of timestamps) {
      out.push({ timeSec: Math.max(0, ts - offsetSec), text });
    }
  }
  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTrackMeta(title, artists) {
  const cleanTitle = String(title || '')
    .replace(/\s*[\(\[][^)\]]*(feat\.?|ft\.?|part\.?|official|clipe|video|vídeo|audio|áudio|lyric|visualizer|prod\.?|ao vivo|live|remix|sped up|slowed|explicit)[^)\]]*[\)\]]/gi, '')
    .replace(/\s+(feat\.?|ft\.?|part\.?|prod\.?)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const rawArtist = String(artists || '')
    .split(/•|·/)[0]
    .replace(/\s*-\s*Topic$/i, '')
    .trim();
  const primaryArtist = rawArtist
    .split(/,|&|\/|\bx\b|\be\b|\bfeat\.?\b|\bft\.?\b|\bpart\.?\b/i)[0]
    .trim();
  return { cleanTitle: cleanTitle || String(title || '').trim(), primaryArtist };
}

async function fetchLrclibSynced(meta) {
  if (!meta?.title) return null;
  const { cleanTitle, primaryArtist } = cleanTrackMeta(meta.title, meta.artists);
  if (!cleanTitle) return null;

  const tryFetchJson = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'PotlyfyNative/1.0 (https://github.com/Potoly)' },
        signal: controller.signal
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  if (primaryArtist) {
    const params = new URLSearchParams({
      track_name: cleanTitle,
      artist_name: primaryArtist
    });
    if (Number.isFinite(meta.durationSec) && meta.durationSec > 0) {
      params.set('duration', String(Math.round(meta.durationSec)));
    }
    const exact = await tryFetchJson(`https://lrclib.net/api/get?${params.toString()}`);
    if (exact?.syncedLyrics) {
      const synced = parseLrc(exact.syncedLyrics);
      if (synced.length > 0) {
        return {
          synced,
          plain: exact.plainLyrics || synced.map(l => l.text).join('\n'),
          footer: 'Letra sincronizada · LRCLIB'
        };
      }
    }
  }

  const q = new URLSearchParams({
    q: primaryArtist ? `${cleanTitle} ${primaryArtist}` : cleanTitle
  });
  const list = await tryFetchJson(`https://lrclib.net/api/search?${q.toString()}`);
  if (Array.isArray(list) && list.length > 0) {
    const targetDur = Number.isFinite(meta.durationSec) ? meta.durationSec : 0;
    const withSynced = list.filter(it => it?.syncedLyrics);
    if (withSynced.length > 0) {
      withSynced.sort((a, b) => {
        if (!targetDur) return 0;
        const da = Math.abs((a.duration || 0) - targetDur);
        const db = Math.abs((b.duration || 0) - targetDur);
        return da - db;
      });
      const best = withSynced[0];
      const synced = parseLrc(best.syncedLyrics);
      if (synced.length > 0) {
        return {
          synced,
          plain: best.plainLyrics || synced.map(l => l.text).join('\n'),
          footer: 'Letra sincronizada · LRCLIB'
        };
      }
    }
  }
  return null;
}

export class PotlyfyBackend {
  constructor(cache, getCookieString) {
    this.cache = cache;
    this.getCookieString = getCookieString;
    this.yt = null;
    this.ytCookieHash = '';
    this.inflightClient = null;
    this.inflightClientKey = '';
    this.streamCache = new Map(); // videoId -> { ts, audioUrl, videoUrl, expiresAt }
    this.inflightStreams = new Map();
    this._poTokenCache = null;
    this._poTokenPromise = null;
  }

  async resetClient() {
    this.yt = null;
    this.ytCookieHash = '';
    this.inflightClient = null;
    this.inflightClientKey = '';
    this.streamCache.clear();
    this.inflightStreams.clear();
    this._poTokenCache = null;
    this._poTokenPromise = null;
  }

  async _ensurePoToken(yt) {
    const visitorData = yt?.session?.context?.client?.visitorData;
    if (!visitorData) return '';

    const now = Date.now();
    if (
      this._poTokenCache &&
      this._poTokenCache.visitorData === visitorData &&
      now < this._poTokenCache.expiresAt &&
      this._poTokenCache.poToken
    ) {
      yt.session.po_token = this._poTokenCache.poToken;
      if (yt.session.player) yt.session.player.po_token = this._poTokenCache.poToken;
      return this._poTokenCache.poToken;
    }

    if (this._poTokenPromise) return this._poTokenPromise;

    const promise = (async () => {
      const requestKey = 'O43z0dpjhgX20SCx4KAo';
      let dom = null;
      let bg = null;
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document');
      const hadLocation = Object.prototype.hasOwnProperty.call(globalThis, 'location');
      const prevWindowDesc = hadWindow ? Object.getOwnPropertyDescriptor(globalThis, 'window') : null;
      const prevDocumentDesc = hadDocument ? Object.getOwnPropertyDescriptor(globalThis, 'document') : null;
      const prevLocationDesc = hadLocation ? Object.getOwnPropertyDescriptor(globalThis, 'location') : null;

      try {
        const [{ getChallenge, BotGuardClient }, { WebPoMinter }, { buildURL, getHeaders }, { JSDOM }] = await Promise.all([
          import('bgutils-js/botguard'),
          import('bgutils-js/webpo'),
          import('bgutils-js/utils'),
          import('jsdom')
        ]);

        dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
          url: 'https://www.youtube.com/',
          pretendToBeVisual: true,
          runScripts: 'outside-only'
        });

        Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'location', { value: dom.window.location, configurable: true, writable: true });

        const challenge = await getChallenge({
          requestKey,
          fetchFunction: fetch,
          useYouTubeAPI: true
        });
        const interpreterJs =
          challenge?.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue ||
          (challenge?.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue
            ? await (await fetch(`https:${challenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue}`)).text()
            : '');
        if (!interpreterJs || !challenge?.globalName || !challenge?.program) {
          return '';
        }

        new Function(interpreterJs)();
        bg = await BotGuardClient.create({
          globalName: challenge.globalName,
          globalObject: globalThis,
          program: challenge.program
        });

        const webPoSignalOutput = [];
        const bgResponse = await bg.snapshot({ webPoSignalOutput });
        const itResp = await fetch(buildURL('GenerateIT', true), {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify([requestKey, bgResponse])
        });
        if (!itResp.ok) return '';
        const itJson = await itResp.json();
        const minter = await WebPoMinter.create({
          integrityToken: itJson[0],
          estimatedTtlSecs: itJson[1],
          mintRefreshThreshold: itJson[2],
          websafeFallbackToken: itJson[3]
        }, webPoSignalOutput);

        const poToken = await minter.mintAsWebsafeString(visitorData);
        if (!poToken) return '';

        this._poTokenCache = {
          visitorData,
          poToken,
          expiresAt: Date.now() + 30 * 60_000
        };
        yt.session.po_token = poToken;
        if (yt.session.player) yt.session.player.po_token = poToken;
        return poToken;
      } catch {
        return '';
      } finally {
        if (bg) {
          try { await bg.shutdown(); } catch {}
        }
        if (dom) {
          try { dom.window.close(); } catch {}
        }
        if (hadWindow && prevWindowDesc) Object.defineProperty(globalThis, 'window', prevWindowDesc);
        else delete globalThis.window;
        if (hadDocument && prevDocumentDesc) Object.defineProperty(globalThis, 'document', prevDocumentDesc);
        else delete globalThis.document;
        if (hadLocation && prevLocationDesc) Object.defineProperty(globalThis, 'location', prevLocationDesc);
        else delete globalThis.location;
      }
    })().finally(() => {
      if (this._poTokenPromise === promise) {
        this._poTokenPromise = null;
      }
    });

    this._poTokenPromise = promise;
    return promise;
  }

  async getClient() {
    const cookie = await this.getCookieString();
    const key = cookie ? String(cookie.length) + ':' + cookie.slice(0, 32) : 'anon';
    if (this.yt && this.ytCookieHash === key) return this.yt;
    if (this.inflightClient && this.inflightClientKey === key) return this.inflightClient;

    const promise = Innertube.create({
      cookie: cookie || undefined,
      lang: 'pt',
      location: 'BR',
      retrieve_player: true,
      cache: new UniversalCache(false)
    }).then((yt) => {
      if (this.inflightClient === promise) {
        this.yt = yt;
        this.ytCookieHash = key;
      }
      return yt;
    }).finally(() => {
      if (this.inflightClient === promise) {
        this.inflightClient = null;
        this.inflightClientKey = '';
      }
    });

    this.inflightClient = promise;
    this.inflightClientKey = key;
    return promise;
  }

  async isLoggedIn() {
    const cookie = await this.getCookieString();
    return Boolean(cookie && (cookie.includes('SAPISID=') || cookie.includes('__Secure-3PAPISID=')));
  }

  async getAccountInfo(force = false) {
    const logged = await this.isLoggedIn();
    if (!logged) {
      return { loggedIn: false, name: '', handle: '', email: '', avatar: '' };
    }
    const key = 'account:info';
    const fetcher = async () => {
      try {
        const yt = await this.getClient();
        const resp = await yt.actions.execute('/account/account_menu', { client: 'YTMUSIC' });
        const raw = resp?.data || resp;
        const header =
          raw?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.header?.activeAccountHeaderRenderer ||
          raw?.header?.activeAccountHeaderRenderer ||
          null;
        const name = textOf(header?.accountName) || 'Conta Google';
        const handle = textOf(header?.channelHandle) || '';
        const email = textOf(header?.email) || '';
        const avatar = pickBestThumb(header?.accountPhoto?.thumbnails || header?.thumbnail?.thumbnails || []);
        return { loggedIn: true, name, handle, email, avatar };
      } catch {
        return { loggedIn: true, name: 'Conta Google', handle: '', email: '', avatar: '' };
      }
    };
    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return data;
    }
    const res = await this._cached(key, 10 * 60_000, fetcher);
    return { ...res.data, loggedIn: true };
  }

  async _cached(cacheKey, ttlMs, fetcher) {
    const hit = await this.cache.get(cacheKey, ttlMs);
    if (hit && !hit.stale) return { data: hit.data, fromCache: true };
    if (hit && hit.stale) {
      fetcher().then(fresh => {
        if (fresh) this.cache.set(cacheKey, fresh);
      }).catch(() => {});
      return { data: hit.data, fromCache: true };
    }
    const fresh = await fetcher();
    if (fresh) this.cache.set(cacheKey, fresh);
    return { data: fresh, fromCache: false };
  }

  async getHome(force = false) {
    const logged = await this.isLoggedIn();
    const key = `home:${logged ? 'auth' : 'anon'}`;
    const fetcher = async () => {
      const yt = await this.getClient();
      const feed = await yt.music.getHomeFeed();
      const shelves = [];
      for (const sec of (feed?.sections || [])) {
        const title = textOf(sec?.header?.title) || textOf(sec?.title) || '';
        const rawItems = sec?.contents || sec?.items || [];
        const items = rawItems.map(normalizeCard).filter(Boolean).slice(0, 18);
        if (items.length) shelves.push({ title: title || 'Para você', items });
      }
      return { shelves };
    };
    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return { data, fromCache: false };
    }
    return this._cached(key, 5 * 60_000, fetcher);
  }

  async _fetchCommunityPlaylists(yt, existingExploreShelves = []) {
    const isCommunityTitle = (t) => /da comunidade|from the community|community playlists|playlists da comunidade/i.test(String(t || ''));
    const communityItems = [];
    const seen = new Set();
    let moreBrowseId = '';
    let resolvedTitle = '';

    const pushCommunityCard = (card, preferCommunityOnly = false) => {
      if (!card || !card.browseId) return;
      if (card.type !== 'playlist' && !isPlaylistBrowseId(card.browseId)) return;
      const bId = card.browseId;
      if (bId === 'LM' || bId === 'VLLM') return;
      if (preferCommunityOnly && (bId.startsWith('RDCLAK') || bId.startsWith('OLAK'))) return;
      if (seen.has(bId)) return;
      seen.add(bId);
      communityItems.push({ ...card, type: 'playlist' });
    };

    // 1. Check if Explore already returned a community shelf
    for (const s of existingExploreShelves) {
      if (isCommunityTitle(s.title)) {
        if (!resolvedTitle) resolvedTitle = s.title;
        if (!moreBrowseId && s.moreBrowseId) moreBrowseId = s.moreBrowseId;
        for (const it of (s.items || [])) pushCommunityCard(it, false);
      }
    }

    // 2. Check Home feed (+ up to 2 continuations) where YouTube Music places "Da comunidade"
    if (communityItems.length < 8 && typeof yt?.music?.getHomeFeed === 'function') {
      try {
        let feed = await yt.music.getHomeFeed();
        const scanSections = (sections) => {
          for (const sec of (sections || [])) {
            const title = textOf(sec?.header?.title) || textOf(sec?.title) || '';
            if (!isCommunityTitle(title)) continue;
            if (!resolvedTitle) resolvedTitle = title;
            const more =
              sec?.header?.more_content_button?.endpoint?.payload?.browseId ||
              sec?.more_content?.endpoint?.payload?.browseId ||
              '';
            if (more && !moreBrowseId) moreBrowseId = more;
            const rawItems = sec?.contents || sec?.items || [];
            for (const raw of rawItems) {
              const card = normalizeCard(raw);
              if (card) pushCommunityCard(card, false);
            }
          }
        };
        scanSections(feed?.sections);
        let contPages = 0;
        while (communityItems.length < 6 && feed?.has_continuation && typeof feed.getContinuation === 'function' && contPages < 2) {
          contPages += 1;
          try {
            feed = await feed.getContinuation();
            scanSections(feed?.sections);
          } catch {
            break;
          }
        }
      } catch {}
    }

    // 3. Fallback: search YouTube Music Community Playlists directly (filter param EgeKAQQoAEABagoQAxAEEAkQBRAK)
    if (communityItems.length < 10 && typeof yt?.actions?.execute === 'function') {
      const COMMUNITY_FILTER = 'EgeKAQQoAEABagoQAxAEEAkQBRAK';
      const queries = ['R&B br', 'rap nacional', 'vibe drive'];
      const rawTextOf = (node) => {
        if (!node) return '';
        if (typeof node === 'string') return node;
        if (typeof node.simpleText === 'string') return node.simpleText;
        if (Array.isArray(node.runs)) return node.runs.map(r => r?.text || '').join('');
        return typeof node.text === 'string' ? node.text : '';
      };

      const results = await Promise.allSettled(
        queries.map(q =>
          yt.actions.execute('/search', {
            client: 'YTMUSIC',
            query: q,
            params: COMMUNITY_FILTER
          })
        )
      );

      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        const root = r.value?.data || r.value || {};
        const tabs = root?.contents?.tabbedSearchResultsRenderer?.tabs || [];
        const sectionLists = [];
        for (const tab of tabs) {
          const sl = tab?.tabRenderer?.content?.sectionListRenderer?.contents;
          if (Array.isArray(sl)) sectionLists.push(...sl);
        }
        for (const sec of sectionLists) {
          const rows =
            sec?.musicShelfRenderer?.contents ||
            sec?.musicCarouselShelfRenderer?.contents ||
            [];
          for (const row of rows) {
            const resp = row?.musicResponsiveListItemRenderer;
            if (resp) {
              const cols = Array.isArray(resp.flexColumns) ? resp.flexColumns : [];
              const title = rawTextOf(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
              const subtitle = rawTextOf(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text)
                .replace(/^playlist\s*[·•]\s*/i, '')
                .trim();
              const browseId =
                resp?.navigationEndpoint?.browseEndpoint?.browseId ||
                cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
                '';
              const thumbs = resp?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
              const cover = pickBestThumb(Array.isArray(thumbs) ? thumbs.filter(Boolean) : []);
              if (title && browseId) {
                pushCommunityCard(
                  {
                    id: browseId,
                    type: 'playlist',
                    title,
                    subtitle,
                    cover,
                    browseId
                  },
                  true
                );
              }
              continue;
            }
            const twoRow = row?.musicTwoRowItemRenderer;
            if (twoRow) {
              const card = normalizeRawTwoRowItem(twoRow);
              if (card) pushCommunityCard(card, true);
            }
          }
        }
        if (communityItems.length >= 18) break;
      }
    }

    if (!communityItems.length) return null;
    return {
      title: resolvedTitle || 'Da comunidade',
      items: communityItems.slice(0, 18),
      isCommunity: true,
      ...(moreBrowseId ? { moreBrowseId } : {})
    };
  }

  async getExplore(force = false) {
    const key = 'explore:v2:main';
    const fetcher = async () => {
      const yt = await this.getClient();
      const ex = await yt.music.getExplore();
      const shelves = [];
      for (const sec of (ex?.sections || [])) {
        const title = textOf(sec?.header?.title) || textOf(sec?.title) || '';
        const moreBrowseId =
          sec?.header?.more_content_button?.endpoint?.payload?.browseId ||
          sec?.more_content?.endpoint?.payload?.browseId ||
          '';
        const rawItems = sec?.contents || sec?.items || [];
        const items = rawItems.map(normalizeCard).filter(Boolean).slice(0, 18);
        if (items.length) {
          shelves.push({
            title: title || 'Explorar',
            items,
            ...(moreBrowseId ? { moreBrowseId } : {})
          });
        }
      }

      try {
        const communityShelf = await this._fetchCommunityPlaylists(yt, shelves);
        if (communityShelf && communityShelf.items.length > 0) {
          const filtered = shelves.filter(
            s => !/da comunidade|from the community|community playlists|playlists da comunidade/i.test(s.title || '')
          );
          return { shelves: [communityShelf, ...filtered] };
        }
      } catch {}

      return { shelves };
    };
    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return { data, fromCache: false };
    }
    return this._cached(key, 10 * 60_000, fetcher);
  }

  async _fetchLibrarySectionCards(yt, browseId) {
    const resp = await yt.actions.execute('/browse', { browseId, client: 'YTMUSIC' });
    return extractRawBrowseItems(resp);
  }

  async getLibraryPlaylists(force = false) {
    const logged = await this.isLoggedIn();
    if (!logged) return { data: { loggedIn: false, playlists: [] }, fromCache: false };
    const key = 'library:playlists';
    const fetcher = async () => {
      const yt = await this.getClient();
      const playlists = [
        { id: 'LM', browseId: 'VLLM', title: 'Músicas que gostei', subtitle: 'Playlist automática', cover: '', isLiked: true }
      ];
      const seen = new Set(['LM', 'VLLM']);
      let hadSuccess = false;
      let lastError = null;

      try {
        const cards = await this._fetchLibrarySectionCards(yt, 'FEmusic_liked_playlists');
        hadSuccess = true;
        for (const c of cards) {
          if (!c.browseId || seen.has(c.browseId)) continue;
          seen.add(c.browseId);
          playlists.push({
            id: c.browseId.replace(/^VL/, ''),
            browseId: c.browseId,
            title: c.title,
            subtitle: c.subtitle || 'Playlist',
            cover: c.cover,
            isLiked: c.browseId === 'VLLM'
          });
        }
      } catch (err) {
        lastError = err;
      }

      if (playlists.length <= 1) {
        try {
          const lib = await yt.music.getLibrary();
          hadSuccess = true;
          const items = lib?.contents?.flatMap(s => s?.contents || s?.items || []) || [];
          for (const it of items) {
            const card = normalizeCard(it);
            if (!card || !card.browseId) continue;
            if (!card.browseId.startsWith('VL') && !card.browseId.startsWith('PL') && !card.browseId.startsWith('MPRE')) continue;
            if (seen.has(card.browseId)) continue;
            seen.add(card.browseId);
            playlists.push({
              id: card.browseId.replace(/^VL/, ''),
              browseId: card.browseId,
              title: card.title,
              subtitle: card.subtitle || 'Playlist',
              cover: card.cover,
              isLiked: false
            });
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (!hadSuccess) {
        throw lastError || new Error('Não foi possível carregar as playlists da biblioteca.');
      }

      return { loggedIn: true, playlists };
    };
    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return { data, fromCache: false };
    }
    return this._cached(key, 3 * 60_000, fetcher);
  }

  async getLibrary(force = false) {
    const logged = await this.isLoggedIn();
    if (!logged) {
      return {
        data: { loggedIn: false, playlists: [], albums: [], artists: [], songs: [] },
        fromCache: false
      };
    }

    const key = 'library:full';
    const fetcher = async () => {
      const yt = await this.getClient();
      const playlists = [
        { id: 'LM', browseId: 'VLLM', title: 'Músicas que gostei', subtitle: 'Playlist automática', cover: '', isLiked: true }
      ];
      const seenPlaylists = new Set(['LM', 'VLLM']);
      const albums = [];
      const seenAlbums = new Set();
      const artists = [];
      const seenArtists = new Set();
      const songs = [];
      const seenSongs = new Set();

      let successCount = 0;
      let lastError = null;

      const results = await Promise.allSettled([
        this._fetchLibrarySectionCards(yt, 'FEmusic_liked_playlists'),
        this._fetchLibrarySectionCards(yt, 'FEmusic_liked_albums'),
        this._fetchLibrarySectionCards(yt, 'FEmusic_library_corpus_track_artists'),
        yt.music.getPlaylist('LM'),
        yt.music.getLibrary()
      ]);

      // 0: playlists
      if (results[0].status === 'fulfilled') {
        successCount++;
        for (const c of results[0].value) {
          if (!c.browseId || seenPlaylists.has(c.browseId)) continue;
          seenPlaylists.add(c.browseId);
          playlists.push({
            id: c.browseId.replace(/^VL/, ''),
            browseId: c.browseId,
            title: c.title,
            subtitle: c.subtitle || 'Playlist',
            cover: c.cover,
            isLiked: c.browseId === 'VLLM'
          });
        }
      } else {
        lastError = results[0].reason;
      }

      // 1: albums
      if (results[1].status === 'fulfilled') {
        successCount++;
        for (const c of results[1].value) {
          if (!c.id || seenAlbums.has(c.id)) continue;
          seenAlbums.add(c.id);
          albums.push({ ...c, type: 'album' });
        }
      } else {
        lastError = results[1].reason;
      }

      // 2: artists
      if (results[2].status === 'fulfilled') {
        successCount++;
        for (const c of results[2].value) {
          if (!c.id || seenArtists.has(c.id)) continue;
          seenArtists.add(c.id);
          artists.push({ ...c, type: 'artist' });
        }
      } else {
        lastError = results[2].reason;
      }

      // 3: liked songs (LM / VLLM)
      if (results[3].status === 'fulfilled') {
        successCount++;
        const pl = results[3].value;
        const cover = pickBestThumb(pl?.header?.thumbnails || pl?.header?.thumbnail?.contents);
        for (const it of (pl?.items || pl?.contents || [])) {
          const t = normalizeTrack(it, cover);
          if (!t || seenSongs.has(t.videoId)) continue;
          seenSongs.add(t.videoId);
          songs.push(t);
        }
      } else {
        lastError = results[3].reason;
      }

      // 4: landing getLibrary() + dynamic ChipCloudChip fallback
      if (results[4].status === 'fulfilled') {
        successCount++;
        const lib = results[4].value;
        const landingItems = lib?.contents?.flatMap(s => s?.contents || s?.items || []) || [];
        for (const it of landingItems) {
          const card = normalizeCard(it);
          if (!card) continue;
          if (card.type === 'artist' && !seenArtists.has(card.id)) {
            seenArtists.add(card.id);
            artists.push(card);
          } else if (card.type === 'album' && !seenAlbums.has(card.id)) {
            seenAlbums.add(card.id);
            albums.push(card);
          } else if (card.type === 'playlist' && card.browseId && !seenPlaylists.has(card.browseId)) {
            seenPlaylists.add(card.browseId);
            playlists.push({
              id: card.browseId.replace(/^VL/, ''),
              browseId: card.browseId,
              title: card.title,
              subtitle: card.subtitle || 'Playlist',
              cover: card.cover,
              isLiked: false
            });
          } else if ((card.type === 'song' || card.type === 'video') && card.videoId && !seenSongs.has(card.videoId)) {
            const t = normalizeTrack(it);
            if (t) {
              seenSongs.add(t.videoId);
              songs.push(t);
            }
          }
        }

        // Dynamic chip endpoints if any canonical browse returned empty
        if (!albums.length || !artists.length) {
          const chipCloud = lib?.page?.contents_memo?.get('ChipCloud')?.[0];
          const chips = chipCloud?.chips || [];
          for (const chip of chips) {
            const cmdBrowseId = chip?.endpoint?.payload?.commands?.[0]?.browseEndpoint?.browseId || '';
            if (!cmdBrowseId) continue;
            const wantsAlbums = cmdBrowseId === 'FEmusic_liked_albums' && !albums.length;
            const wantsArtists = cmdBrowseId === 'FEmusic_library_corpus_track_artists' && !artists.length;
            if (!wantsAlbums && !wantsArtists) continue;
            try {
              const filteredLib = await lib.applyFilter(chip);
              const fItems = filteredLib?.contents?.flatMap(s => s?.contents || s?.items || []) || [];
              for (const it of fItems) {
                const c = normalizeCard(it);
                if (!c) continue;
                if (wantsAlbums && !seenAlbums.has(c.id)) {
                  seenAlbums.add(c.id);
                  albums.push({ ...c, type: 'album' });
                } else if (wantsArtists && !seenArtists.has(c.id)) {
                  seenArtists.add(c.id);
                  artists.push({ ...c, type: 'artist' });
                }
              }
            } catch {}
          }
        }
      } else {
        lastError = results[4].reason;
      }

      // Fallback for liked videos/songs if LM failed
      if (!songs.length && results[3].status === 'rejected') {
        try {
          const likedCards = await this._fetchLibrarySectionCards(yt, 'FEmusic_liked_videos');
          successCount++;
          for (const c of likedCards) {
            if (c.videoId && !seenSongs.has(c.videoId)) {
              seenSongs.add(c.videoId);
              songs.push({
                videoId: c.videoId,
                title: c.title,
                artists: c.subtitle || 'Artista desconhecido',
                cover: c.cover
              });
            }
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (successCount === 0) {
        throw lastError || new Error('Não foi possível carregar sua biblioteca.');
      }

      return {
        loggedIn: true,
        playlists,
        albums: albums.slice(0, 48),
        artists: artists.slice(0, 48),
        songs: songs.slice(0, 100)
      };
    };

    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return { data, fromCache: false };
    }
    return this._cached(key, 3 * 60_000, fetcher);
  }

  async getCollection(browseId, force = false) {
    const key = `col:v6:${browseId}`;
    const fetcher = async () => {
      const yt = await this.getClient();
      const isArtist = isArtistBrowseId(browseId);
      const isAlbum = isAlbumBrowseId(browseId);

      if (isArtist) {
        const artist = await yt.music.getArtist(browseId);
        const cover = pickBestThumb(artist?.header?.thumbnail?.contents || artist?.header?.thumbnails);
        const title = textOf(artist?.header?.title) || 'Artista';
        const subCount =
          textOf(artist?.header?.subscription_button?.subscribe_button_renderer?.long_subscriber_count_text) ||
          textOf(artist?.header?.subtitle) ||
          '';
        const monthlyListeners =
          textOf(artist?.header?.monthly_listener_count) ||
          textOf(artist?.header?.monthly_listeners) ||
          '';
        const subtitleParts = [];
        if (monthlyListeners) subtitleParts.push(monthlyListeners);
        if (subCount && subCount !== monthlyListeners) subtitleParts.push(subCount);
        const subtitle = subtitleParts.join(' · ') || 'Artista';
        const descNode = artist?.page?.contents_memo?.get?.('MusicDescriptionShelf')?.[0];
        const description = textOf(descNode?.description) || textOf(artist?.header?.description) || '';

        const tracks = [];
        const sections = [];
        let allSongsBrowseId = '';
        for (const sec of (artist?.sections || [])) {
          const secTitle = textOf(sec?.header?.title) || textOf(sec?.title) || 'Seção';
          const rawItems = sec?.contents || [];
          if (!rawItems.length) continue;

          if (sec?.type === 'MusicShelf') {
            const secTracks = rawItems.map(it => normalizeTrack(it, cover)).filter(Boolean);
            const moreBrowseId =
              sec?.more_content?.endpoint?.payload?.browseId ||
              sec?.bottom_endpoint?.payload?.browseId ||
              sec?.endpoint?.payload?.browseId ||
              sec?.header?.more_content_button?.endpoint?.payload?.browseId ||
              '';
            if (moreBrowseId && !allSongsBrowseId) allSongsBrowseId = moreBrowseId;
            if (secTracks.length) {
              tracks.push(...secTracks);
              sections.push({
                title: secTitle,
                kind: 'tracks',
                tracks: secTracks,
                ...(moreBrowseId ? { moreBrowseId } : {})
              });
            }
          } else {
            const cards = rawItems.map(normalizeCard).filter(Boolean);
            if (cards.length) {
              sections.push({ title: secTitle, kind: 'cards', items: cards });
            }
          }
        }

        // Load full artist catalog into collection.tracks so Play/Shuffle & track count reflect ALL songs (not just Top 5)
        let fullTracks = tracks;
        if (allSongsBrowseId) {
          try {
            let pl = await yt.music.getPlaylist(allSongsBrowseId.replace(/^VL/, ''));
            const collected = [];
            const seen = new Set();
            const pushPl = (rawItems) => {
              for (const it of (rawItems || [])) {
                const t = normalizeTrack(it, cover);
                if (!t || seen.has(t.videoId)) continue;
                seen.add(t.videoId);
                collected.push(t);
              }
            };
            pushPl(pl?.items || pl?.contents || []);
            let pages = 0;
            const deadline = Date.now() + 15_000;
            while (
              pl?.has_continuation &&
              typeof pl.getContinuation === 'function' &&
              pages < 40 &&
              collected.length < 2500 &&
              Date.now() < deadline
            ) {
              pages += 1;
              try {
                const next = await pl.getContinuation();
                const before = collected.length;
                pushPl(next?.items || next?.contents || []);
                pl = next;
                if (collected.length === before) break;
              } catch {
                break;
              }
            }
            if (collected.length > tracks.length) fullTracks = collected;
          } catch {}
        }

        return {
          id: browseId,
          type: 'artist',
          title,
          subtitle,
          ...(description ? { description } : {}),
          cover,
          tracks: fullTracks,
          sections
        };
      }

      if (isAlbum) {
        const album = await yt.music.getAlbum(browseId);
        const cover = pickBestThumb(album?.header?.thumbnails || album?.header?.thumbnail?.contents);
        const title = textOf(album?.header?.title) || 'Álbum';
        const subtitle = textOf(album?.header?.subtitle) || 'Álbum';
        const strapline = textOf(album?.header?.strapline_text_one) || '';
        const fallbackArtist =
          strapline ||
          subtitle
            .split(/•|·/)
            .map(s => s.trim())
            .find(s => s && !/^(single|ep|[áa]lbum|album|m[úu]sica|song|\d{4})$/i.test(s)) ||
          '';
        const tracks = (album?.contents || []).map(it => normalizeTrack(it, cover, title, browseId, fallbackArtist)).filter(Boolean);
        return { id: browseId, type: 'album', title, subtitle, cover, tracks };
      }

      const listId = browseId.replace(/^VL/, '');
      let pl = await yt.music.getPlaylist(listId);
      const cover = pickBestThumb(pl?.header?.thumbnails || pl?.header?.thumbnail?.contents);
      const title = textOf(pl?.header?.title) || 'Playlist';
      const subtitle = textOf(pl?.header?.subtitle) || textOf(pl?.header?.second_subtitle) || 'Playlist';

      const tracks = [];
      const seenTrackIds = new Set();
      const pushItems = (rawItems) => {
        for (const it of (rawItems || [])) {
          const t = normalizeTrack(it, cover);
          if (!t || seenTrackIds.has(t.videoId)) continue;
          seenTrackIds.add(t.videoId);
          tracks.push(t);
        }
      };

      pushItems(pl?.items || pl?.contents || []);

      // Paginate through all playlist continuations (fixes ~99 track truncation bug)
      let pages = 0;
      while (pl?.has_continuation && typeof pl.getContinuation === 'function' && pages < 15 && tracks.length < 1500) {
        pages += 1;
        try {
          const next = await pl.getContinuation();
          const before = tracks.length;
          pushItems(next?.items || next?.contents || []);
          pl = next;
          if (tracks.length === before) break;
        } catch {
          break;
        }
      }

      return { id: browseId, type: 'playlist', title, subtitle, cover: cover || tracks[0]?.cover || '', tracks };
    };
    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return { data, fromCache: false };
    }
    return this._cached(key, 10 * 60_000, fetcher);
  }

  async search(query, filter = 'all') {
    const q = (query || '').trim();
    const validFilters = new Set(['all', 'song', 'video', 'album', 'playlist', 'artist']);
    const normalizedFilter = validFilters.has(filter) ? filter : 'all';
    if (!q) return { data: { songs: [], albums: [], playlists: [], artists: [] }, fromCache: false };

    const key = `search:v2:${normalizedFilter}:${q.toLowerCase()}`;
    return this._cached(key, 5 * 60_000, async () => {
      const yt = await this.getClient();
      const songs = [];
      const albums = [];
      const playlists = [];
      const artists = [];
      const seenSongs = new Set();
      const seenCards = new Set();

      const pushSong = (t) => {
        if (!t || !t.videoId || seenSongs.has(t.videoId)) return;
        seenSongs.add(t.videoId);
        songs.push(t);
      };

      const pushCard = (c) => {
        if (!c || !c.id) return;
        const cardKey = `${c.type}:${c.id}`;
        if (seenCards.has(cardKey)) return;
        seenCards.add(cardKey);
        if (c.type === 'artist' || isArtistBrowseId(c.browseId)) artists.push({ ...c, type: 'artist' });
        else if (c.type === 'album' || isAlbumBrowseId(c.browseId)) albums.push({ ...c, type: 'album' });
        else playlists.push({ ...c, type: 'playlist' });
      };

      const handleItem = (item) => {
        try {
          if (!item || item.type === 'Message') return;
          if (
            item?.item_type === 'song' ||
            item?.item_type === 'video' ||
            normalizedFilter === 'song' ||
            normalizedFilter === 'video'
          ) {
            const t = normalizeTrack(item);
            if (t) {
              pushSong(t);
              return;
            }
          }
          const c = normalizeCard(item);
          if (!c) return;
          if ((c.type === 'song' || c.type === 'video') && c.videoId) {
            const t = normalizeTrack(item);
            if (t) pushSong(t);
          } else {
            pushCard(c);
          }
        } catch {}
      };

      const consumeParsedSearch = (res) => {
        for (const shelf of (res?.contents || [])) {
          try {
            if (shelf?.type === 'MusicCardShelf') {
              const tapPayload = shelf?.on_tap?.payload || {};
              const topCard = normalizeCard({
                title: shelf?.title,
                subtitle: shelf?.subtitle,
                thumbnail: shelf?.thumbnail,
                endpoint: shelf?.on_tap,
                id: tapPayload?.videoId || tapPayload?.browseId || '',
                video_id: tapPayload?.videoId || ''
              });
              if (topCard) {
                if (topCard.videoId && !topCard.browseId) {
                  const t = normalizeTrack({
                    title: shelf?.title,
                    subtitle: shelf?.subtitle,
                    thumbnail: shelf?.thumbnail,
                    endpoint: shelf?.on_tap,
                    video_id: topCard.videoId
                  });
                  if (t) pushSong(t);
                } else {
                  pushCard(topCard);
                }
              }
              for (const subItem of (shelf?.contents || [])) {
                handleItem(subItem);
              }
              continue;
            }

            for (const item of (shelf?.contents || [])) {
              handleItem(item);
            }
          } catch {}
        }
      };

      const rawTextOf = (node) => {
        if (!node) return '';
        if (typeof node === 'string') return node;
        if (typeof node.simpleText === 'string') return node.simpleText;
        if (Array.isArray(node.runs)) return node.runs.map(r => r?.text || '').join('');
        return typeof node.text === 'string' ? node.text : '';
      };

      const parseRawRenderer = (renderer) => {
        try {
          if (!renderer || typeof renderer !== 'object') return;
          const card = renderer.musicCardShelfRenderer;
          if (card) {
            const title = rawTextOf(card?.title);
            const subtitle = rawTextOf(card?.subtitle);
            const thumbs = card?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
            const cover = pickBestThumb(Array.isArray(thumbs) ? thumbs.filter(Boolean) : []);
            const nav = card?.title?.runs?.[0]?.navigationEndpoint || card?.onTap || {};
            const videoId = nav?.watchEndpoint?.videoId || '';
            const browseId = nav?.browseEndpoint?.browseId || '';
            const pageType = nav?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
            if (videoId) {
              const t = normalizeTrack({ title, subtitle, thumbnails: cover ? [{ url: cover }] : [], video_id: videoId });
              if (t) pushSong(t);
            } else if (browseId) {
              const type = pageType.includes('ARTIST') || isArtistBrowseId(browseId)
                ? 'artist'
                : pageType.includes('ALBUM') || isAlbumBrowseId(browseId)
                  ? 'album'
                  : 'playlist';
              const c = normalizeCard({ id: browseId, type, title, subtitle, browseId, thumbnails: cover ? [{ url: cover }] : [] });
              if (c) pushCard(c);
            }
            for (const sub of (card?.contents || [])) {
              parseRawRenderer(sub);
            }
            return;
          }

          const resp = renderer.musicResponsiveListItemRenderer;
          if (resp) {
            const cols = Array.isArray(resp?.flexColumns) ? resp.flexColumns : [];
            const col0 = cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text;
            const col1 = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text;
            const title = rawTextOf(col0);
            const subtitle = rawTextOf(col1);
            const thumbs = resp?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
            const cover = pickBestThumb(Array.isArray(thumbs) ? thumbs.filter(Boolean) : []);
            const watchVideoId =
              resp?.playlistItemData?.videoId ||
              col0?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
              resp?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
              '';
            const browseEndpoint =
              resp?.navigationEndpoint?.browseEndpoint ||
              col0?.runs?.[0]?.navigationEndpoint?.browseEndpoint ||
              null;
            const browseId = browseEndpoint?.browseId || '';
            const pageType = browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';

            if (watchVideoId && (normalizedFilter === 'song' || normalizedFilter === 'video' || !browseId || normalizedFilter === 'all')) {
              const t = normalizeTrack({
                title,
                subtitle,
                video_id: watchVideoId,
                thumbnails: cover ? [{ url: cover }] : []
              });
              if (t) {
                pushSong(t);
                return;
              }
            }
            if (browseId) {
              const type = pageType.includes('ARTIST') || isArtistBrowseId(browseId)
                ? 'artist'
                : pageType.includes('ALBUM') || isAlbumBrowseId(browseId)
                  ? 'album'
                  : 'playlist';
              const c = normalizeCard({ id: browseId, type, title, subtitle, browseId, thumbnails: cover ? [{ url: cover }] : [] });
              if (c) pushCard(c);
            }
            return;
          }

          const twoRow = renderer.musicTwoRowItemRenderer;
          if (twoRow) {
            const title = rawTextOf(twoRow?.title);
            const subtitle = rawTextOf(twoRow?.subtitle);
            const thumbs = twoRow?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
            const cover = pickBestThumb(Array.isArray(thumbs) ? thumbs.filter(Boolean) : []);
            const nav = twoRow?.navigationEndpoint || {};
            const videoId = nav?.watchEndpoint?.videoId || '';
            const browseId = nav?.browseEndpoint?.browseId || '';
            const pageType = nav?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
            if (videoId) {
              const t = normalizeTrack({ title, subtitle, video_id: videoId, thumbnails: cover ? [{ url: cover }] : [] });
              if (t) pushSong(t);
            } else if (browseId) {
              const type = pageType.includes('ARTIST') || isArtistBrowseId(browseId)
                ? 'artist'
                : pageType.includes('ALBUM') || isAlbumBrowseId(browseId)
                  ? 'album'
                  : 'playlist';
              const c = normalizeCard({ id: browseId, type, title, subtitle, browseId, thumbnails: cover ? [{ url: cover }] : [] });
              if (c) pushCard(c);
            }
          }
        } catch {}
      };

      const rawFallbackSearch = async () => {
        const FILTER_PARAMS = {
          song: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
          video: 'EgWKAQIQAWoKEAkQBRAKEAMQBA%3D%3D',
          album: 'EgWKAQIYAWoKEAkQBRAKEAMQBA%3D%3D',
          playlist: 'EgWKAQIoAWoKEAkQBRAKEAMQBA%3D%3D',
          artist: 'EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D'
        };
        const params = normalizedFilter !== 'all' ? FILTER_PARAMS[normalizedFilter] : undefined;
        const payload = { client: 'YTMUSIC', query: q, ...(params ? { params } : {}) };
        const rawResp = await yt.actions.execute('/search', payload);
        const root = rawResp?.data || rawResp || {};
        const tabs = root?.contents?.tabbedSearchResultsRenderer?.tabs || [];
        const sectionLists = [];
        for (const tab of tabs) {
          const sl = tab?.tabRenderer?.content?.sectionListRenderer?.contents;
          if (Array.isArray(sl)) sectionLists.push(...sl);
        }
        if (Array.isArray(root?.contents?.sectionListRenderer?.contents)) {
          sectionLists.push(...root.contents.sectionListRenderer.contents);
        }
        for (const sec of sectionLists) {
          try {
            if (sec?.musicCardShelfRenderer) {
              parseRawRenderer(sec);
              continue;
            }
            const items =
              sec?.musicShelfRenderer?.contents ||
              sec?.musicCarouselShelfRenderer?.contents ||
              sec?.gridRenderer?.items ||
              [];
            for (const item of items) {
              parseRawRenderer(item);
            }
          } catch {}
        }
      };

      let primaryFailed = false;
      try {
        const res = await yt.music.search(q, normalizedFilter !== 'all' ? { type: normalizedFilter } : undefined);
        consumeParsedSearch(res);
      } catch {
        primaryFailed = true;
      }

      if (primaryFailed) {
        if (normalizedFilter === 'all') {
          for (const subFilter of ['song', 'album', 'playlist', 'artist']) {
            try {
              const subRes = await yt.music.search(q, { type: subFilter });
              consumeParsedSearch(subRes);
            } catch {}
          }
        }
        const totalFound = songs.length + albums.length + playlists.length + artists.length;
        if (totalFound === 0) {
          await rawFallbackSearch();
        }
      }

      if (normalizedFilter === 'all' && artists.length === 0) {
        try {
          const artRes = await yt.music.search(q, { type: 'artist' });
          for (const shelf of (artRes?.contents || [])) {
            for (const item of (shelf?.contents || [])) {
              const c = normalizeCard(item);
              if (c && (c.type === 'artist' || isArtistBrowseId(c.browseId))) {
                pushCard({ ...c, type: 'artist' });
              }
            }
          }
        } catch {}
      }

      return {
        songs: songs.slice(0, 25),
        albums: albums.slice(0, 12),
        playlists: playlists.slice(0, 12),
        artists: artists.slice(0, 8)
      };
    });
  }

  async getSearchSuggestions(query) {
    const q = (query || '').trim();
    if (!q) return { suggestions: [] };
    const yt = await this.getClient();
    const sections = await yt.music.getSearchSuggestions(q);
    const suggestions = [];
    const seen = new Set();

    for (const sec of (sections || [])) {
      for (const item of (sec?.contents || [])) {
        const text = (
          textOf(item?.suggestion) ||
          textOf(item?.title) ||
          item?.name ||
          ''
        ).trim();
        if (!text) continue;
        const norm = text.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        suggestions.push({ text });
        if (suggestions.length >= 10) break;
      }
      if (suggestions.length >= 10) break;
    }

    return { suggestions };
  }

  async getUpNext(videoId) {
    const key = `upnext:${videoId}`;
    return this._cached(key, 15 * 60_000, async () => {
      const yt = await this.getClient();
      const up = await yt.music.getUpNext(videoId);
      const tracks = (up?.contents || []).map(it => normalizeTrack(it)).filter(Boolean);
      return { tracks };
    });
  }

  async getRelated(videoId) {
    const key = `related:${videoId}`;
    return this._cached(key, 15 * 60_000, async () => {
      const yt = await this.getClient();
      let rel;
      try {
        rel = await yt.music.getRelated(videoId);
      } catch (err) {
        if (isExpectedEmptyNodeError(err, videoId)) {
          return { tracks: [], shelves: [] };
        }
        throw err;
      }

      if (!rel || rel.type === 'Message') {
        return { tracks: [], shelves: [] };
      }

      const tracks = [];
      const seenTracks = new Set();
      const shelves = [];
      let description = '';

      const rawSections = rel?.sections || rel?.contents || [];
      for (const sec of rawSections) {
        if (sec?.type === 'MusicDescriptionShelf') {
          if (!description) description = textOf(sec?.description) || '';
          continue;
        }
        const title = textOf(sec?.header?.title) || textOf(sec?.title) || '';
        const rawItems = sec?.contents || sec?.items || [];
        const cards = rawItems.map(normalizeCard).filter(Boolean).slice(0, 18);
        if (cards.length) {
          shelves.push({ title: title || 'Relacionados', items: cards });
        }
        for (const it of rawItems) {
          const t = normalizeTrack(it);
          if (t && !seenTracks.has(t.videoId)) {
            seenTracks.add(t.videoId);
            tracks.push(t);
          }
        }
      }

      const out = { tracks: tracks.slice(0, 25), shelves };
      if (description) out.description = description;
      return out;
    });
  }

  async getSyncedLyrics(meta = null) {
    if (!meta?.title) return { synced: [], plain: '', footer: '' };
    const durKey = Number.isFinite(meta.durationSec) && meta.durationSec > 0 ? Math.round(meta.durationSec) : 0;
    const cleanKey = `synced:${normStr(meta.title)}:${normStr(meta.artists)}:${durKey}`;
    const hit = await this.cache.get(cleanKey, 6 * 60 * 60_000);
    if (hit && !hit.stale && hit.data?.synced?.length) return hit.data;
    const lrc = await fetchLrclibSynced(meta);
    if (lrc?.synced?.length) {
      this.cache.set(cleanKey, lrc);
      return lrc;
    }
    return { synced: [], plain: '', footer: '' };
  }

  async getLyrics(videoId) {
    const key = `lyrics:${videoId}`;
    return this._cached(key, 60 * 60_000, async () => {
      const yt = await this.getClient();
      try {
        const lyr = await yt.music.getLyrics(videoId);
        return { text: lyr?.description?.text || textOf(lyr?.description) || '', footer: textOf(lyr?.footer) || '' };
      } catch (err) {
        if (isExpectedEmptyNodeError(err, videoId)) {
          return { text: '', footer: '' };
        }
        throw err;
      }
    });
  }

  async rateSong(videoId, like = true) {
    const logged = await this.isLoggedIn();
    if (!logged || !videoId) return { ok: false, liked: Boolean(like), synced: false };
    try {
      const yt = await this.getClient();
      const endpoint = like ? '/like/like' : '/like/removelike';
      await yt.actions.execute(endpoint, {
        client: 'YTMUSIC',
        target: { videoId }
      });
      return { ok: true, liked: Boolean(like), synced: true };
    } catch {
      return { ok: false, liked: Boolean(like), synced: false };
    }
  }

  async getNotifications(force = false) {
    const logged = await this.isLoggedIn();
    if (!logged) return { loggedIn: false, items: [] };
    const key = 'notifications:inbox';
    const fetcher = async () => {
      try {
        const yt = await this.getClient();
        const resp = await yt.actions.execute('/notification/get_notification_menu', {
          client: 'YTMUSIC',
          notificationsMenuRequestType: 'NOTIFICATIONS_MENU_REQUEST_TYPE_INBOX'
        });
        const raw = resp?.data || resp;
        const sections =
          raw?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.sections ||
          raw?.sections ||
          [];
        const items = [];
        for (const sec of sections) {
          const list = sec?.multiPageMenuNotificationSectionRenderer?.items || [];
          for (const it of list) {
            const n = it?.notificationRenderer;
            if (!n) continue;
            const title = textOf(n.shortMessage) || '';
            if (!title) continue;
            const time = textOf(n.sentTimeText) || '';
            const cover = pickBestThumb(
              n?.videoThumbnail?.thumbnails || n?.thumbnail?.thumbnails || []
            );
            const ep = n?.navigationEndpoint || {};
            const videoId = ep?.watchEndpoint?.videoId || '';
            const browseId = ep?.browseEndpoint?.browseId || '';
            const id = n.notificationId || videoId || browseId || title;
            const isUnread = Boolean(n?.read === false);
            items.push({ id, title, time, cover, videoId, browseId, isUnread });
          }
        }
        // Fallback: if YouTube Music notification inbox is empty, surface recent releases from Explore so the bell always shows live launches
        if (!items.length) {
          try {
            const ex = await this.getExplore(false);
            const relShelf = (ex?.data?.shelves || []).find(s =>
              /lançamento|release|novo|novidade/i.test(s.title || '')
            ) || ex?.data?.shelves?.[0];
            for (const c of (relShelf?.items || []).slice(0, 12)) {
              items.push({
                id: `rel:${c.browseId || c.videoId || c.id}`,
                title: `${c.title}${c.subtitle ? ` — ${c.subtitle}` : ''}`,
                time: relShelf?.title || 'Lançamento recente',
                cover: c.cover || '',
                videoId: c.videoId || '',
                browseId: c.browseId || '',
                isUnread: false
              });
            }
          } catch {}
        }
        return { loggedIn: true, items: items.slice(0, 30) };
      } catch {
        return { loggedIn: true, items: [], _failed: true };
      }
    };
    if (force) {
      const data = await fetcher();
      if (!data._failed) this.cache.set(key, data);
      return { loggedIn: true, items: data.items };
    }
    const hit = await this.cache.get(key, 5 * 60_000);
    if (hit && !hit.stale && hit.data) return { ...hit.data, loggedIn: true };
    const fresh = await fetcher();
    if (!fresh._failed) this.cache.set(key, { loggedIn: true, items: fresh.items });
    return { loggedIn: true, items: fresh.items };
  }

  async createPlaylist(title, videoIds = [], description = '') {
    const logged = await this.isLoggedIn();
    if (!logged) return { ok: false, error: 'Sign in with Google to create YouTube Music playlists.' };
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return { ok: false, error: 'Playlist name cannot be empty.' };
    try {
      const yt = await this.getClient();
      const ids = Array.isArray(videoIds) ? videoIds.filter(Boolean).map(String) : [];
      const resp = await yt.actions.execute('/playlist/create', {
        client: 'YTMUSIC',
        title: cleanTitle,
        description: String(description || ''),
        privacyStatus: 'PRIVATE',
        videoIds: ids.slice(0, 100)
      });
      const raw = resp?.data || resp;
      const playlistId = raw?.playlistId || '';
      if (!playlistId) {
        return { ok: false, error: 'YouTube Music did not return a playlist ID.' };
      }
      await this.cache.delete?.('library:playlists');
      await this.cache.delete?.('library:full');
      return { ok: true, playlistId, browseId: `VL${playlistId}` };
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not create playlist.' };
    }
  }

  async editPlaylist(rawPlaylistId, patch = {}) {
    const logged = await this.isLoggedIn();
    if (!logged || !rawPlaylistId) return { ok: false, error: 'Entre com sua conta Google para editar playlists.' };
    const playlistId = String(rawPlaylistId).replace(/^VL/, '');
    const actions = [];
    if (typeof patch.title === 'string' && patch.title.trim()) {
      actions.push({ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: patch.title.trim() });
    }
    if (typeof patch.description === 'string') {
      actions.push({ action: 'ACTION_SET_PLAYLIST_DESCRIPTION', playlistDescription: patch.description.trim() });
    }
    if (Array.isArray(patch.addVideoIds)) {
      for (const vid of patch.addVideoIds) {
        if (vid) actions.push({ action: 'ACTION_ADD_VIDEO', addedVideoId: String(vid) });
      }
    }
    if (!actions.length) return { ok: false, error: 'Nenhuma alteração informada.' };
    try {
      const yt = await this.getClient();
      await yt.actions.execute('/browse/edit_playlist', {
        client: 'YTMUSIC',
        playlistId,
        actions
      });
      await this.cache.delete?.(`col:v3:VL${playlistId}`);
      await this.cache.delete?.(`col:v3:${playlistId}`);
      await this.cache.delete?.(`col:v2:VL${playlistId}`);
      await this.cache.delete?.(`col:v2:${playlistId}`);
      await this.cache.delete?.(`collection:VL${playlistId}`);
      await this.cache.delete?.(`collection:${playlistId}`);
      await this.cache.delete?.('library:playlists');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Não foi possível editar a playlist.' };
    }
  }

  async getHistory(force = false) {
    const logged = await this.isLoggedIn();
    if (!logged) return { loggedIn: false, tracks: [] };
    const key = 'history:music';
    const fetcher = async () => {
      const yt = await this.getClient();
      const tracks = [];
      const seen = new Set();
      const push = (raw) => {
        const t = normalizeTrack(raw);
        if (!t || seen.has(t.videoId)) return;
        seen.add(t.videoId);
        tracks.push(t);
      };

      try {
        const hist = await yt.music.getHistory();
        for (const sec of (hist?.sections || [])) {
          for (const it of (sec?.contents || sec?.items || [])) {
            push(it);
          }
        }
        for (const it of (hist?.contents || [])) {
          push(it);
        }
      } catch {}

      if (!tracks.length) {
        try {
          const resp = await yt.actions.execute('/browse', {
            browseId: 'FEmusic_history',
            client: 'YTMUSIC'
          });
          for (const it of extractRawBrowseItems(resp)) {
            push(it);
          }
        } catch {}
      }

      return { loggedIn: true, tracks: tracks.slice(0, 60) };
    };

    if (force) {
      const data = await fetcher();
      this.cache.set(key, data);
      return data;
    }
    const res = await this._cached(key, 3 * 60_000, fetcher);
    return { ...res.data, loggedIn: true };
  }

  async importSpotifyPlaylist(rawUrl) {
    const m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/([a-zA-Z0-9]+)/i.exec(String(rawUrl || ''));
    if (!m) return { ok: false, error: 'Paste a valid public Spotify playlist link.' };
    const playlistId = m[1];
    try {
      const embedRes = await fetch(`https://open.spotify.com/embed/playlist/${playlistId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36' }
      });
      if (!embedRes.ok) {
        return { ok: false, error: `Spotify returned HTTP ${embedRes.status}. Make sure the playlist is public.` };
      }
      const html = await embedRes.text();
      const nextDataMatch = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
      if (!nextDataMatch) {
        return { ok: false, error: 'Could not read tracks from this Spotify playlist.' };
      }
      const parsed = JSON.parse(nextDataMatch[1]);
      const entity = parsed?.props?.pageProps?.state?.data?.entity || {};
      const title = String(entity?.name || 'Spotify Playlist').trim();
      const trackList = Array.isArray(entity?.trackList) ? entity.trackList : [];
      if (!trackList.length) {
        return { ok: false, error: 'The Spotify playlist is empty or private.' };
      }

      const matched = [];
      const seen = new Set();
      for (const item of trackList.slice(0, 40)) {
        const tTitle = String(item?.title || '').trim();
        const tArtist = String(item?.subtitle || '').replace(/\u00a0/g, ' ').trim();
        if (!tTitle) continue;
        try {
          const sr = await this.search(`${tTitle} ${tArtist}`.trim(), 'song');
          const first = sr?.data?.songs?.[0];
          if (first && first.videoId && !seen.has(first.videoId)) {
            seen.add(first.videoId);
            matched.push(first);
          }
        } catch {}
      }
      return {
        ok: true,
        title,
        totalSpotify: trackList.length,
        tracks: matched
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'Error importing Spotify playlist.' };
    }
  }

  async _isPlayableStreamUrl(url) {
    if (!url || typeof url !== 'string') return false;
    // Pula probe em URLs sintéticas de testes unitários
    if (!url.includes('googlevideo.com')) return true;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, {
        headers: { Range: 'bytes=0-63' },
        signal: controller.signal
      });
      if (res.status !== 200 && res.status !== 206) {
        clearTimeout(timer);
        return false;
      }
      // Algumas faixas (ex.: XDIYuchBaBw, -sMHJojNg2A) aceitam bytes 0-63 em adaptive mas retornam 403 a partir de 1 MB.
      const cr = res.headers.get('content-range') || '';
      const totalMatch = /\/(\d+)$/.exec(cr.trim());
      let clenParam = 0;
      try { clenParam = Number(new URL(url).searchParams.get('clen') || 0); } catch {}
      const total = totalMatch ? Number(totalMatch[1]) : clenParam;
      if (total > 1_050_000 || total === 0) {
        const resMid = await fetch(url, {
          headers: { Range: 'bytes=1048576-1048639' },
          signal: controller.signal
        });
        clearTimeout(timer);
        if (resMid.status === 401 || resMid.status === 403 || resMid.status === 410) {
          return false;
        }
        return true;
      }
      clearTimeout(timer);
      return true;
    } catch {
      return false;
    }
  }

  async getStream(videoId, force = false, quality = 'high', preferMuxed = false) {
    const qMode = quality === 'low' || quality === 'normal' ? quality : 'high';
    const cacheKey = preferMuxed ? `${videoId}:muxed` : (qMode === 'high' ? videoId : `${videoId}:${qMode}`);
    if (force) {
      this.streamCache.delete(cacheKey);
    } else {
      const cached = this.streamCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) return cached;
      if (this.inflightStreams.has(cacheKey)) return this.inflightStreams.get(cacheKey);
    }

    const p = (async () => {
      const yt = await this.getClient();
      await this._ensurePoToken(yt);
      let audioUrl = '';
      let videoUrl = '';
      let fallbackAdaptiveVideoUrl = '';

      const clientOrder = preferMuxed
        ? ['TV_SIMPLY', 'TV', 'IOS', 'YTMUSIC', 'MWEB', 'WEB_EMBEDDED']
        : ['IOS', 'TV_SIMPLY', 'YTMUSIC', 'TV', 'MWEB', 'WEB_EMBEDDED'];

      for (const client of clientOrder) {
        try {
          const info = await yt.getBasicInfo(videoId, { client });
          const sd = info?.streaming_data;
          if (!sd) continue;
          const allFormats = [...(sd.adaptive_formats || []), ...(sd.formats || [])];

          if (preferMuxed && !audioUrl) {
            const muxed = (sd.formats || [])
              .filter(f => f.has_video && f.has_audio && (f.url || f.signature_cipher))
              .sort((a, b) => (b.height || 0) - (a.height || 0));
            for (const v of muxed) {
              try {
                const u = v.url || (await v.decipher(yt.session.player));
                if (u && (await this._isPlayableStreamUrl(u))) {
                  audioUrl = u;
                  videoUrl = u;
                  break;
                }
              } catch {}
            }
          }

          if (!audioUrl) {
            const targetBitrate = qMode === 'low' ? 64000 : qMode === 'normal' ? 128000 : 0;
            const audios = allFormats
              .filter(f => f.has_audio && !f.has_video && (f.url || f.signature_cipher))
              .sort((a, b) => {
                if (targetBitrate > 0) {
                  return Math.abs((a.bitrate || 0) - targetBitrate) - Math.abs((b.bitrate || 0) - targetBitrate);
                }
                return (b.bitrate || 0) - (a.bitrate || 0);
              });
            for (const a of audios) {
              try {
                const u = a.url || (await a.decipher(yt.session.player));
                if (u && (await this._isPlayableStreamUrl(u))) {
                  audioUrl = u;
                  break;
                }
              } catch {}
            }
          }

          if (!videoUrl) {
            const muxed = (sd.formats || [])
              .filter(f => f.has_video && f.has_audio && (f.url || f.signature_cipher))
              .sort((a, b) => (b.height || 0) - (a.height || 0));
            for (const v of muxed) {
              try {
                const u = v.url || (await v.decipher(yt.session.player));
                if (u && (await this._isPlayableStreamUrl(u))) {
                  videoUrl = u;
                  break;
                }
              } catch {}
            }
          }

          if (!videoUrl && !fallbackAdaptiveVideoUrl) {
            const adaptiveVideos = (sd.adaptive_formats || [])
              .filter(f => f.has_video && !f.has_audio && (f.url || f.signature_cipher))
              .sort((a, b) => {
                const aMp4 = (a.mime_type || '').includes('video/mp4') ? 1 : 0;
                const bMp4 = (b.mime_type || '').includes('video/mp4') ? 1 : 0;
                const aAvc = (a.mime_type || '').includes('avc1') ? 1 : 0;
                const bAvc = (b.mime_type || '').includes('avc1') ? 1 : 0;
                if (bAvc !== aAvc) return bAvc - aAvc;
                if (bMp4 !== aMp4) return bMp4 - aMp4;
                const aCap = (a.height || 0) <= 720 ? (a.height || 0) : 0;
                const bCap = (b.height || 0) <= 720 ? (b.height || 0) : 0;
                if (bCap !== aCap) return bCap - aCap;
                return (b.height || 0) - (a.height || 0);
              });
            for (const v of adaptiveVideos) {
              try {
                const u = v.url || (await v.decipher(yt.session.player));
                if (u && (await this._isPlayableStreamUrl(u))) {
                  fallbackAdaptiveVideoUrl = u;
                  break;
                }
              } catch {}
            }
          }

          if (audioUrl && videoUrl) break;
          if (audioUrl && fallbackAdaptiveVideoUrl) break;
        } catch {}
      }

      if (!videoUrl && fallbackAdaptiveVideoUrl) videoUrl = fallbackAdaptiveVideoUrl;
      if (!audioUrl && videoUrl) audioUrl = videoUrl;
      if (!audioUrl) throw new Error('Stream indisponível para esta faixa.');

      const result = {
        videoId,
        audioUrl,
        videoUrl,
        ts: Date.now(),
        expiresAt: Date.now() + 25 * 60_000
      };
      this.streamCache.set(cacheKey, result);
      return result;
    })().finally(() => {
      if (this.inflightStreams.get(cacheKey) === p) {
        this.inflightStreams.delete(cacheKey);
      }
    });

    this.inflightStreams.set(cacheKey, p);
    return p;
  }
}
