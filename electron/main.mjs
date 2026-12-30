import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DiskRamCache } from './cache.mjs';
import { PotlyfyBackend } from './innertube.mjs';
import { SpotifyClient } from './spotify.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const CHUNK_BYTES = 524288; // 512 KB bounded upstream range chunks
const STREAM_TOKEN_TTL_MS = 30 * 60_000;
const MAX_STREAM_TOKENS = 200;
const MAX_LOG_LINES = 200;

const diagRing = [];
let diagLogFile = '';
let preferMuxedForSession = false;

function sanitizeLogText(raw) {
  return String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/SAPISID=[^;\s]+/gi, 'SAPISID=[redacted]')
    .replace(/__Secure-[^=;\s]+=[^;\s]+/gi, '[cookie-redacted]')
    .replace(/(sp_dc|sp_key|client-token|access_token|refresh_token|client_token)\s*[:=]\s*[^\s;,&"]+/gi, '$1=[redacted]')
    .replace(/Authorization:\s*[^\r\n]+/gi, 'Authorization: [redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [redacted]')
    .replace(/pot=[^&\s]+/gi, 'pot=[redacted]')
    .slice(0, 600);
}

function recordDiag(level, scope, message) {
  const line = `[${new Date().toISOString()}] [${String(level || 'info').toUpperCase()}] [${scope || 'main'}] ${sanitizeLogText(message)}`;
  diagRing.push(line);
  if (diagRing.length > MAX_LOG_LINES) diagRing.splice(0, diagRing.length - MAX_LOG_LINES);
  if (diagLogFile) {
    try {
      fs.appendFileSync(diagLogFile, line + '\n', 'utf8');
    } catch {}
  }
}

function buildDiagReportText() {
  const header = [
    `Potlyfy Native Diagnostic Report`,
    `Version: ${app.getVersion?.() || '2.0.0'}`,
    `Platform: ${process.platform} ${process.arch} (${os.release()})`,
    `Electron: ${process.versions.electron} | Node: ${process.versions.node} | Chrome: ${process.versions.chrome}`,
    `Time: ${new Date().toISOString()}`,
    `---`
  ].join('\n');
  let lines = diagRing.slice(-150);
  if (diagLogFile) {
    try {
      if (fs.existsSync(diagLogFile)) {
        const fileLines = fs.readFileSync(diagLogFile, 'utf8').split(/\r?\n/).filter(Boolean);
        if (fileLines.length > 0) {
          const seen = new Set(fileLines.slice(-150));
          const merged = [...fileLines.slice(-150)];
          for (const l of diagRing) {
            if (!seen.has(l)) {
              seen.add(l);
              merged.push(l);
            }
          }
          lines = merged.slice(-150);
        }
      }
    } catch {}
  }
  return `${header}\n${lines.join('\n') || '(no events recorded)'}`;
}

app.setAppUserModelId('com.potlyfy.native');

let mainWin = null;
let backend = null;
let cache = null;
let spotify = null;

const streamTokens = new Map(); // token -> { url, client, expiresAt, totalSize, contentType }
const urlToToken = new Map();
let streamProxyServer = null;
let streamProxyPort = 0;
let streamProxyPromise = null;
let streamPruneTimer = null;

function pruneStreamTokens() {
  const now = Date.now();
  for (const [token, entry] of streamTokens) {
    if (now >= entry.expiresAt) {
      streamTokens.delete(token);
      if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
    }
  }
  while (streamTokens.size > MAX_STREAM_TOKENS) {
    const oldest = streamTokens.entries().next().value;
    if (!oldest) break;
    const [token, entry] = oldest;
    streamTokens.delete(token);
    if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
  }
}

function clearStreamTokens() {
  streamTokens.clear();
  urlToToken.clear();
}

function detectStreamClient(rawUrl) {
  try {
    return new URL(rawUrl).searchParams.get('c') || '';
  } catch {
    return '';
  }
}

function getUpstreamHeaders(entry, start, end) {
  const ua = entry.client === 'IOS'
    ? 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X)'
    : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
  return {
    Range: `bytes=${start}-${end}`,
    'User-Agent': ua
  };
}

function parseContentRange(header) {
  if (!header) return null;
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? null : Number(m[3])
  };
}

function parseIncomingRange(rangeHeader, totalSize) {
  if (!rangeHeader) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!m) return { invalid: true };

  if (m[1] !== '') {
    const start = Number(m[1]);
    const reqEnd = m[2] !== '' ? Number(m[2]) : null;
    if (!Number.isFinite(start) || start < 0) return { invalid: true };
    if (reqEnd !== null && (!Number.isFinite(reqEnd) || reqEnd < start)) return { invalid: true };
    if (totalSize !== null && start >= totalSize) return { invalid: true };

    let chunkEnd = reqEnd !== null ? Math.min(reqEnd, start + CHUNK_BYTES - 1) : start + CHUNK_BYTES - 1;
    if (totalSize !== null) chunkEnd = Math.min(chunkEnd, totalSize - 1);
    return { start, chunkEnd };
  }

  if (m[2] !== '') {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    if (totalSize === null) return { needsSize: true };
    if (totalSize <= 0) return { invalid: true };
    const start = Math.max(0, totalSize - suffix);
    const chunkEnd = Math.min(totalSize - 1, start + CHUNK_BYTES - 1);
    return { start, chunkEnd };
  }

  return { invalid: true };
}

function waitForDrainOrClose(res, signal) {
  if (signal.aborted || res.destroyed || !res.writable) return Promise.resolve(false);
  return new Promise(resolve => {
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
      res.off('error', onClose);
      signal.removeEventListener('abort', onClose);
    };
    const onDrain = () => { cleanup(); resolve(true); };
    const onClose = () => { cleanup(); resolve(false); };
    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onClose);
    signal.addEventListener('abort', onClose, { once: true });
  });
}

async function tryRefreshStreamEntry(entry, isMidStream = false) {
  // Never splice a different container (e.g. muxed mp4) mid-stream into an active adaptive demuxer —
  // let the renderer retry cleanly from byte 0 with preferMuxed=true instead.
  if (isMidStream || !entry?.videoId || entry.refreshed || !backend) return false;
  entry.refreshed = true;
  try {
    const fresh = await backend.getStream(entry.videoId, true, 'high', false);
    const nextUrl = entry.kind === 'video' ? (fresh?.videoUrl || fresh?.audioUrl) : fresh?.audioUrl;
    if (!nextUrl || nextUrl === entry.url) return false;
    if (urlToToken.get(entry.url) === entry.token) urlToToken.delete(entry.url);
    entry.url = nextUrl;
    entry.client = detectStreamClient(nextUrl);
    entry.totalSize = null;
    entry.contentType = '';
    entry.expiresAt = Date.now() + STREAM_TOKEN_TTL_MS;
    if (entry.token) urlToToken.set(nextUrl, entry.token);
    recordDiag('info', 'proxy', `Refreshed stream url client=${entry.client} videoId=${entry.videoId}`);
    return true;
  } catch {
    return false;
  }
}

async function fetchUpstreamChunk(entry, start, end, signal) {
  const doFetch = () =>
    fetch(entry.url, {
      method: 'GET',
      headers: getUpstreamHeaders(entry, start, end),
      signal
    });

  let upstream = await doFetch();
  if ((upstream.status === 403 || upstream.status === 410) && (await tryRefreshStreamEntry(entry, start > 0))) {
    upstream = await doFetch();
  }

  if (!upstream.ok) {
    return { ok: false, status: upstream.status };
  }

  const buf = Buffer.from(await upstream.arrayBuffer());
  const cr = parseContentRange(upstream.headers.get('content-range'));
  const contentType = upstream.headers.get('content-type') || entry.contentType || 'application/octet-stream';
  entry.contentType = contentType;

  if (cr) {
    if (cr.total !== null) entry.totalSize = cr.total;
    const actualStart = cr.start;
    const actualEnd = buf.byteLength > 0 ? actualStart + buf.byteLength - 1 : cr.end;
    const total = cr.total !== null ? cr.total : (entry.totalSize ?? actualEnd + 1);
    return { ok: true, status: 206, buf, actualStart, actualEnd, total, contentType };
  }

  const cl = Number(upstream.headers.get('content-length'));
  const total = Number.isFinite(cl) && cl > 0 ? cl : buf.byteLength;
  if (upstream.status === 200 && total > 0) entry.totalSize = total;
  if (start >= buf.byteLength) {
    return { ok: false, status: 416, total };
  }
  const actualEnd = Math.min(end, buf.byteLength - 1);
  const sliced = buf.subarray(start, actualEnd + 1);
  return { ok: true, status: 206, buf: sliced, actualStart: start, actualEnd, total, contentType };
}

async function handleStreamProxyRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }

  let pathname = '';
  try {
    pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }

  const match = /^\/stream\/([a-zA-Z0-9-]+)$/.exec(pathname);
  if (!match) {
    res.writeHead(404);
    res.end();
    return;
  }

  const token = match[1];
  const entry = streamTokens.get(token);
  if (!entry || Date.now() >= entry.expiresAt) {
    if (entry) {
      streamTokens.delete(token);
      if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
    }
    res.writeHead(404);
    res.end();
    return;
  }

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';

  try {
    if (rangeHeader) {
      let parsed = parseIncomingRange(rangeHeader, entry.totalSize);
      if (parsed?.needsSize) {
        const probe = await fetchUpstreamChunk(entry, 0, 0, ac.signal);
        if (!probe.ok) {
          if (probe.status === 403 || probe.status === 410) {
            streamTokens.delete(token);
            if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
          }
          const headers = probe.status === 416 && probe.total != null ? { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${probe.total}` } : undefined;
          res.writeHead(probe.status === 403 || probe.status === 416 ? probe.status : 502, headers);
          res.end();
          return;
        }
        if (entry.totalSize === null && probe.total != null) entry.totalSize = probe.total;
        parsed = parseIncomingRange(rangeHeader, entry.totalSize);
      }
      if (!parsed || parsed.invalid || parsed.needsSize) {
        const headers = { 'Accept-Ranges': 'bytes' };
        if (entry.totalSize !== null) headers['Content-Range'] = `bytes */${entry.totalSize}`;
        res.writeHead(416, headers);
        res.end();
        return;
      }

      const chunk = await fetchUpstreamChunk(entry, parsed.start, parsed.chunkEnd, ac.signal);
      if (!chunk.ok) {
        recordDiag('warn', 'proxy', `Upstream failed status=${chunk.status} client=${entry.client} videoId=${entry.videoId} range=${parsed.start}-${parsed.chunkEnd}`);
        if (chunk.status === 403 && parsed.start >= 524288) {
          preferMuxedForSession = true;
          recordDiag('info', 'proxy', `Enabled session-wide muxed itag=18 mode after mid-stream 403 on videoId=${entry.videoId}`);
        }
        if (chunk.status === 403 || chunk.status === 410) {
          streamTokens.delete(token);
          if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
        }
        const headers = chunk.status === 416 && (chunk.total ?? entry.totalSize) != null
          ? { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${chunk.total ?? entry.totalSize}` }
          : undefined;
        res.writeHead(chunk.status === 403 || chunk.status === 416 ? chunk.status : 502, headers);
        res.end();
        return;
      }

      res.writeHead(206, {
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${chunk.actualStart}-${chunk.actualEnd}/${chunk.total}`,
        'Content-Length': String(chunk.buf.byteLength),
        'Content-Type': chunk.contentType,
        'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(chunk.buf);
      }
      return;
    }

    // No Range header
    if (req.method === 'HEAD') {
      if (entry.totalSize === null) {
        const probe = await fetchUpstreamChunk(entry, 0, 0, ac.signal);
        if (!probe.ok) {
          res.writeHead(probe.status === 403 ? 403 : 502);
          res.end();
          return;
        }
      }
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(entry.totalSize || 0),
        'Content-Type': entry.contentType || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end();
      return;
    }

    let cursor = 0;
    const first = await fetchUpstreamChunk(entry, 0, CHUNK_BYTES - 1, ac.signal);
    if (!first.ok) {
      if (first.status === 403 || first.status === 410) {
        streamTokens.delete(token);
        if (urlToToken.get(entry.url) === token) urlToToken.delete(entry.url);
      }
      res.writeHead(first.status === 403 ? 403 : 502);
      res.end();
      return;
    }

    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(first.total),
      'Content-Type': first.contentType,
      'Cache-Control': 'no-store'
    });
    res.write(first.buf);
    cursor = first.actualEnd + 1;

    while (cursor < first.total && !ac.signal.aborted && !res.destroyed && res.writable) {
      const nextEnd = Math.min(first.total - 1, cursor + CHUNK_BYTES - 1);
      const next = await fetchUpstreamChunk(entry, cursor, nextEnd, ac.signal);
      if (!next.ok || next.buf.byteLength === 0) break;
      if (ac.signal.aborted || res.destroyed || !res.writable) break;
      if (!res.write(next.buf)) {
        const canContinue = await waitForDrainOrClose(res, ac.signal);
        if (!canContinue) break;
      }
      cursor = next.actualEnd + 1;
    }
    if (!res.writableEnded && !res.destroyed) res.end();
  } catch (err) {
    if (err?.name === 'AbortError' || ac.signal.aborted) return;
    if (!res.headersSent) {
      res.writeHead(502);
      res.end();
    } else if (!res.writableEnded) {
      res.destroy();
    }
  }
}

async function ensureStreamProxy() {
  if (streamProxyPort) return streamProxyPort;
  if (streamProxyPromise) return streamProxyPromise;

  streamProxyPromise = new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      handleStreamProxyRequest(req, res).catch(() => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end();
        }
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      streamProxyServer = server;
      streamProxyPort = typeof addr === 'object' && addr ? addr.port : 0;
      if (!streamPruneTimer) {
        streamPruneTimer = setInterval(pruneStreamTokens, 5 * 60_000);
        streamPruneTimer.unref?.();
      }
      resolve(streamProxyPort);
    });
  }).finally(() => {
    streamProxyPromise = null;
  });

  return streamProxyPromise;
}

function registerProxyUrl(rawUrl, force = false, videoId = '', kind = 'audio') {
  if (!rawUrl || !streamProxyPort) return rawUrl;
  const now = Date.now();
  if (!force) {
    const existingToken = urlToToken.get(rawUrl);
    if (existingToken) {
      const existing = streamTokens.get(existingToken);
      if (existing && existing.expiresAt - now > 60_000) {
        existing.expiresAt = now + STREAM_TOKEN_TTL_MS;
        if (videoId && !existing.videoId) existing.videoId = videoId;
        return `http://127.0.0.1:${streamProxyPort}/stream/${existingToken}`;
      }
    }
  }

  pruneStreamTokens();
  const token = crypto.randomUUID();
  streamTokens.set(token, {
    token,
    videoId,
    kind,
    refreshed: false,
    url: rawUrl,
    client: detectStreamClient(rawUrl),
    expiresAt: now + STREAM_TOKEN_TTL_MS,
    totalSize: null,
    contentType: ''
  });
  urlToToken.set(rawUrl, token);
  return `http://127.0.0.1:${streamProxyPort}/stream/${token}`;
}

function closeStreamProxy() {
  clearStreamTokens();
  if (streamPruneTimer) {
    clearInterval(streamPruneTimer);
    streamPruneTimer = null;
  }
  if (streamProxyServer) {
    try { streamProxyServer.closeIdleConnections?.(); } catch {}
    try { streamProxyServer.closeAllConnections?.(); } catch {}
    try { streamProxyServer.close(); } catch {}
    streamProxyServer = null;
    streamProxyPort = 0;
  }
}

async function getMusicCookieString() {
  const cookies = await session.defaultSession.cookies.get({ url: 'https://music.youtube.com' });
  if (!cookies.length) return '';
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 880,
    minHeight: 600,
    backgroundColor: '#0b0b0e',
    icon: path.join(ROOT, 'assets', 'Potlyfy-Red.ico'),
    title: 'Potlyfy',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0b0b0e',
      symbolColor: '#f5f6f8',
      height: 36
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWin.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWin.loadFile(path.join(ROOT, 'dist', 'index.html'));
  }
}

app.whenReady().then(async () => {
  diagLogFile = path.join(app.getPath('userData'), 'potlyfy-errors.log');
  try {
    if (fs.existsSync(diagLogFile) && fs.statSync(diagLogFile).size > 512 * 1024) {
      fs.writeFileSync(diagLogFile, '', 'utf8');
    }
  } catch {}
  recordDiag('info', 'app', `Started Potlyfy Native v${app.getVersion?.() || '2.0.0'} on ${process.platform} ${process.arch}`);
  try {
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['*://*.googleusercontent.com/*', '*://*.ggpht.com/*'] },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'referer') delete headers[k];
        }
        callback({ requestHeaders: headers });
      }
    );
  } catch {}
  cache = new DiskRamCache(path.join(app.getPath('userData'), 'cache'));
  backend = new PotlyfyBackend(cache, getMusicCookieString);
  spotify = new SpotifyClient(app.getPath('userData'), (level, scope, msg) => recordDiag(level, scope, msg));
  await ensureStreamProxy().catch(() => {});

  ipcMain.handle('potlyfy:auth-status', () => backend.isLoggedIn());
  ipcMain.handle('potlyfy:account-info', (_, force) => backend.getAccountInfo(Boolean(force)));
  ipcMain.handle('potlyfy:home', (_, force) => backend.getHome(Boolean(force)));
  ipcMain.handle('potlyfy:explore', (_, force) => backend.getExplore(Boolean(force)));
  ipcMain.handle('potlyfy:playlists', (_, force) => backend.getLibraryPlaylists(Boolean(force)));
  ipcMain.handle('potlyfy:library', (_, force) => backend.getLibrary(Boolean(force)));
  ipcMain.handle('potlyfy:collection', (_, browseId, force) => backend.getCollection(String(browseId || ''), Boolean(force)));
  ipcMain.handle('potlyfy:search', async (_, query, filter) => {
    try {
      return await backend.search(String(query || ''), filter);
    } catch (err) {
      recordDiag('error', 'search', `Search failed filter=${String(filter || 'all')}: ${err?.message || err}`);
      throw err;
    }
  });
  ipcMain.handle('potlyfy:search-suggestions', (_, query) => backend.getSearchSuggestions(String(query || '')));
  ipcMain.handle('potlyfy:stream', async (_, videoId, force, quality, preferMuxed) => {
    await ensureStreamProxy();
    const isForce = Boolean(force);
    const vid = String(videoId || '');
    const useMuxed = Boolean(preferMuxed) || preferMuxedForSession;
    const stream = await backend.getStream(vid, isForce, quality || 'high', useMuxed);
    const auClient = detectStreamClient(stream.audioUrl);
    let auItag = '';
    try { auItag = new URL(stream.audioUrl).searchParams.get('itag') || ''; } catch {}
    recordDiag('info', 'stream', `Selected videoId=${vid} client=${auClient} itag=${auItag} muxed=${useMuxed}`);
    const audioUrl = registerProxyUrl(stream.audioUrl, isForce, vid, 'audio');
    const videoUrl = !stream.videoUrl
      ? ''
      : stream.videoUrl === stream.audioUrl
        ? audioUrl
        : registerProxyUrl(stream.videoUrl, isForce, vid, 'video');
    return {
      ...stream,
      audioUrl,
      videoUrl
    };
  });
  ipcMain.handle('potlyfy:prefetch-stream', (_, videoId, quality) => {
    if (videoId) backend.getStream(String(videoId), false, quality || 'high').catch(() => {});
    return true;
  });
  ipcMain.handle('potlyfy:upnext', (_, videoId) => backend.getUpNext(String(videoId || '')));
  ipcMain.handle('potlyfy:related', (_, videoId) => backend.getRelated(String(videoId || '')));
  ipcMain.handle('potlyfy:lyrics', (_, videoId) => backend.getLyrics(String(videoId || '')));
  ipcMain.handle('potlyfy:synced-lyrics', (_, meta) => backend.getSyncedLyrics(meta || null));
  ipcMain.handle('potlyfy:rate-song', (_, videoId, like) => backend.rateSong(String(videoId || ''), Boolean(like)));
  ipcMain.handle('potlyfy:notifications', (_, force) => backend.getNotifications(Boolean(force)));
  ipcMain.handle('potlyfy:edit-playlist', (_, playlistId, patch) => backend.editPlaylist(String(playlistId || ''), patch || {}));
  ipcMain.handle('potlyfy:history', (_, force) => backend.getHistory(Boolean(force)));
  ipcMain.handle('potlyfy:check-updates', async () => {
    const currentVersion = app.getVersion?.() || '2.0.0';
    try {
      const res = await fetch('https://api.github.com/repos/Potoly/potlyfy-desktop/releases/latest', {
        headers: { 'User-Agent': 'PotlyfyNative/' + currentVersion }
      });
      if (!res.ok) return { ok: false, currentVersion, latestVersion: currentVersion, hasUpdate: false, url: '' };
      const json = await res.json();
      const latestTag = String(json?.tag_name || '').replace(/^v/i, '');
      const parseVer = (v) =>
        String(v || '0.0.0')
          .replace(/^v/i, '')
          .split('-')[0]
          .split('.')
          .map(n => Number(n) || 0);
      const cur = parseVer(currentVersion);
      const lat = parseVer(latestTag);
      const hasUpdate =
        lat[0] > cur[0] ||
        (lat[0] === cur[0] && lat[1] > cur[1]) ||
        (lat[0] === cur[0] && lat[1] === cur[1] && lat[2] > cur[2]);
      const assets = Array.isArray(json?.assets) ? json.assets : [];
      const exeAsset =
        assets.find(
          a =>
            typeof a?.name === 'string' &&
            /setup.*\.exe$/i.test(a.name) &&
            typeof a?.browser_download_url === 'string'
        ) ||
        assets.find(
          a =>
            typeof a?.name === 'string' &&
            /\.exe$/i.test(a.name) &&
            typeof a?.browser_download_url === 'string'
        );
      return {
        ok: true,
        currentVersion,
        latestVersion: latestTag || currentVersion,
        hasUpdate,
        url: String(json?.html_url || 'https://github.com/Potoly/potlyfy-desktop/releases/latest'),
        installerUrl: exeAsset ? String(exeAsset.browser_download_url) : '',
        sizeBytes: Number(exeAsset?.size) || 0
      };
    } catch {
      return { ok: false, currentVersion, latestVersion: currentVersion, hasUpdate: false, url: '', installerUrl: '', sizeBytes: 0 };
    }
  });
  let updateInFlight = false;
  ipcMain.handle('potlyfy:install-update', async (_, rawInstallerUrl) => {
    if (updateInFlight) return { ok: false, error: 'Update already in progress.' };
    updateInFlight = true;
    const urlStr = String(rawInstallerUrl || '');
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      updateInFlight = false;
      return { ok: false, error: 'Invalid update URL.' };
    }
    const allowedHost =
      parsed.protocol === 'https:' &&
      ((parsed.hostname === 'github.com' &&
        parsed.pathname.startsWith('/Potoly/potlyfy-desktop/releases/download/')) ||
        parsed.hostname === 'objects.githubusercontent.com');
    if (!allowedHost || !/\.exe$/i.test(parsed.pathname)) {
      updateInFlight = false;
      return { ok: false, error: 'Update URL is not a trusted Potlyfy installer.' };
    }

    const emitProgress = (payload) => {
      try {
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('potlyfy:update-progress', payload);
        }
      } catch {}
    };

    const tmpDir = os.tmpdir();
    const stamp = Date.now();
    const partPath = path.join(tmpDir, `Potlyfy-Setup-Update-${stamp}.exe.part`);
    const destPath = path.join(tmpDir, `Potlyfy-Setup-Update-${stamp}.exe`);
    let outStream = null;
    try {
      // Best-effort cleanup of old temp updater files
      try {
        for (const f of fs.readdirSync(tmpDir)) {
          if (/^(Potlyfy-Setup-Update.*\.(exe|part)|potlyfy-apply-update-.*\.ps1)$/i.test(f)) {
            try { fs.unlinkSync(path.join(tmpDir, f)); } catch {}
          }
        }
      } catch {}

      recordDiag('info', 'updater', `Downloading update from ${parsed.hostname}${parsed.pathname}`);
      const res = await fetch(parsed.href, {
        headers: { 'User-Agent': 'PotlyfyNative/' + (app.getVersion?.() || '2.0.0') },
        redirect: 'follow'
      });
      if (!res.ok || !res.body) {
        return { ok: false, error: `Download failed (HTTP ${res.status}).` };
      }
      const total = Number(res.headers.get('content-length')) || 0;
      let received = 0;
      outStream = fs.createWriteStream(partPath);
      let streamErr = null;
      outStream.on('error', (e) => { streamErr = e; });
      const reader = res.body.getReader();
      let lastEmit = 0;
      while (true) {
        if (streamErr) throw streamErr;
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          const okWrite = outStream.write(Buffer.from(value));
          if (!okWrite) {
            await new Promise((resolve, reject) => {
              if (streamErr) return reject(streamErr);
              outStream.once('drain', resolve);
              outStream.once('error', reject);
            });
          }
          const now = Date.now();
          if (now - lastEmit >= 120 || (total > 0 && received >= total)) {
            lastEmit = now;
            const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
            emitProgress({ stage: 'downloading', received, total, pct });
          }
        }
      }
      await new Promise((resolve, reject) => {
        if (streamErr) return reject(streamErr);
        outStream.end(() => resolve());
        outStream.once('error', reject);
      });
      outStream = null;

      const stat = fs.statSync(partPath);
      if (stat.size < 1_000_000 || (total > 0 && stat.size !== total)) {
        try { fs.unlinkSync(partPath); } catch {}
        return { ok: false, error: 'Downloaded installer is incomplete.' };
      }
      fs.renameSync(partPath, destPath);

      emitProgress({ stage: 'installing', received: stat.size, total: stat.size, pct: 100 });
      recordDiag('info', 'updater', `Launching detached updater helper (${stat.size} bytes)`);

      if (process.platform === 'win32') {
        const scriptPath = path.join(tmpDir, `potlyfy-apply-update-${stamp}.ps1`);
        const appExe = app.getPath('exe');
        const psScript = [
          'param([int]$PidToWait, [string]$Installer, [string]$AppExe)',
          '$deadline = (Get-Date).AddSeconds(8)',
          'while ((Get-Date) -lt $deadline) {',
          '  if (-not (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue)) { break }',
          '  Start-Sleep -Milliseconds 300',
          '}',
          'if (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue) {',
          '  Stop-Process -Id $PidToWait -Force -ErrorAction SilentlyContinue',
          '  Start-Sleep -Milliseconds 600',
          '}',
          '$proc = Start-Process -FilePath $Installer -ArgumentList "/S","--updated","--force-run" -Wait -PassThru',
          'if (-not $proc -or $proc.ExitCode -ne 0) {',
          '  Start-Process -FilePath $Installer -ArgumentList "--updated","--force-run"',
          '} else {',
          '  Start-Sleep -Seconds 2',
          '  $running = Get-Process -Name "Potlyfy Native" -ErrorAction SilentlyContinue',
          '  if (-not $running -and (Test-Path $AppExe)) {',
          '    Start-Process -FilePath $AppExe',
          '  }',
          '}',
          'Start-Sleep -Seconds 2',
          'Remove-Item -LiteralPath $Installer -Force -ErrorAction SilentlyContinue',
          'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue'
        ].join('\r\n');
        fs.writeFileSync(scriptPath, psScript, 'utf8');
        const child = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            scriptPath,
            '-PidToWait',
            String(process.pid),
            '-Installer',
            destPath,
            '-AppExe',
            appExe
          ],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        child.on('error', (e) => {
          recordDiag('error', 'updater', `Updater helper spawn error: ${e?.message || e}`);
        });
        child.unref();
      } else {
        const child = spawn(destPath, ['/S', '--updated', '--force-run'], {
          detached: true,
          stdio: 'ignore'
        });
        child.on('error', (e) => {
          recordDiag('error', 'updater', `Updater spawn error: ${e?.message || e}`);
        });
        child.unref();
      }

      setTimeout(() => {
        closeStreamProxy();
        app.quit();
        setTimeout(() => app.exit(0), 2500).unref();
      }, 250);
      return { ok: true };
    } catch (err) {
      if (outStream) {
        try { outStream.destroy(); } catch {}
      }
      try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
      recordDiag('error', 'updater', `Update failed: ${err?.message || err}`);
      return { ok: false, error: err?.message || 'Failed to install update.' };
    } finally {
      updateInFlight = false;
    }
  });
  ipcMain.handle('potlyfy:open-external', (_, rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ''));
      if (u.protocol === 'https:' && u.hostname === 'github.com') {
        shell.openExternal(u.href);
        return true;
      }
    } catch {}
    return false;
  });
  ipcMain.handle('potlyfy:log-event', (_, level, scope, message) => {
    recordDiag(String(level || 'info'), String(scope || 'renderer'), String(message || ''));
    return true;
  });
  ipcMain.handle('potlyfy:get-diag-report', () => buildDiagReportText());
  ipcMain.handle('potlyfy:open-log-folder', () => {
    if (diagLogFile) {
      try {
        if (!fs.existsSync(diagLogFile)) fs.writeFileSync(diagLogFile, buildDiagReportText() + '\n', 'utf8');
        shell.showItemInFolder(diagLogFile);
        return true;
      } catch {}
    }
    return false;
  });
  ipcMain.handle('potlyfy:report-issue', (_, summary) => {
    const title = encodeURIComponent(`[Bug] ${String(summary || 'Playback / app error').slice(0, 80)}`);
    const full = buildDiagReportText();
    const parts = full.split('\n---\n');
    const header = parts[0] || '';
    const logBody = (parts[1] || '').slice(-2200);
    const bodyText = `Describe what happened:\n\n\`\`\`\n${header}\n---\n${logBody}\n\`\`\``;
    const url = `https://github.com/Potoly/potlyfy-desktop/issues/new?title=${title}&body=${encodeURIComponent(bodyText)}`;
    shell.openExternal(url);
    return true;
  });
  ipcMain.handle('potlyfy:import-spotify', (_, rawUrl) => backend.importSpotifyPlaylist(String(rawUrl || '')));
  ipcMain.handle('potlyfy:create-playlist', (_, title, videoIds, desc) =>
    backend.createPlaylist(String(title || ''), Array.isArray(videoIds) ? videoIds : [], String(desc || ''))
  );
  ipcMain.handle('potlyfy:spotify-status', () => spotify.getStatus());
  ipcMain.handle('potlyfy:spotify-set-client-id', (_, id) => spotify.setClientId(String(id || '')));
  ipcMain.handle('potlyfy:spotify-connect', () => spotify.connect(mainWin));
  ipcMain.handle('potlyfy:spotify-connect-pkce', () => spotify.connectWithPkce(mainWin));
  ipcMain.handle('potlyfy:spotify-disconnect', () => spotify.disconnect());
  ipcMain.handle('potlyfy:spotify-playlists', async () => {
    try { return { ok: true, playlists: await spotify.getPlaylists() }; }
    catch (e) { return { ok: false, error: e?.message || 'Error loading Spotify playlists.' }; }
  });
  ipcMain.handle('potlyfy:spotify-import-by-id', async (_, playlistId, name) => {
    try {
      const tracksRaw = await spotify.getPlaylistTracks(String(playlistId || ''));
      const slice = tracksRaw.slice(0, 60);
      const matched = [];
      const seen = new Set();
      const CONCURRENCY = 4;
      for (let i = 0; i < slice.length; i += CONCURRENCY) {
        const batch = slice.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(item => backend.search(`${item.title} ${item.artist}`.trim(), 'song'))
        );
        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          const first = r.value?.data?.songs?.[0];
          if (first && first.videoId && !seen.has(first.videoId)) {
            seen.add(first.videoId);
            matched.push(first);
          }
        }
      }
      return { ok: true, title: String(name || 'Spotify Playlist'), totalSpotify: tracksRaw.length, tracks: matched };
    } catch (e) {
      return { ok: false, error: e?.message || 'Error importing Spotify playlist.' };
    }
  });
  ipcMain.handle('potlyfy:spotify-top-seeds', async () => {
    try {
      const top = await spotify.getTopTracks();
      const matched = [];
      const seen = new Set();
      for (const item of top.slice(0, 6)) {
        try {
          const sr = await backend.search(`${item.title} ${item.artist}`.trim(), 'song');
          const first = sr?.data?.songs?.[0];
          if (first && first.videoId && !seen.has(first.videoId)) {
            seen.add(first.videoId);
            matched.push(first);
          }
        } catch {}
      }
      return { ok: true, tracks: matched };
    } catch (e) {
      return { ok: false, tracks: [] };
    }
  });
  ipcMain.handle('potlyfy:clear-cache', async () => {
    clearStreamTokens();
    await cache.clear();
    await backend.resetClient();
    return true;
  });

  ipcMain.handle('potlyfy:open-login', async () => {
    return new Promise(resolve => {
      const loginWin = new BrowserWindow({
        width: 520,
        height: 680,
        parent: mainWin || undefined,
        modal: false,
        title: 'Entrar no YouTube Music — Potlyfy',
        icon: path.join(ROOT, 'assets', 'Potlyfy-Red.ico'),
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false
        }
      });

      const checkDone = async () => {
        const logged = await backend.isLoggedIn();
        if (logged) {
          clearStreamTokens();
          await backend.resetClient();
          await cache.clear();
          if (!loginWin.isDestroyed()) loginWin.close();
          resolve(true);
        }
      };

      loginWin.webContents.on('did-navigate', (_, url) => {
        if (url.startsWith('https://music.youtube.com')) checkDone();
      });
      loginWin.on('closed', async () => {
        const logged = await backend.isLoggedIn();
        if (logged) {
          clearStreamTokens();
          await backend.resetClient();
        }
        resolve(logged);
      });

      loginWin.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F');
    });
  });

  ipcMain.handle('potlyfy:logout', async () => {
    clearStreamTokens();
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
    await cache.clear();
    await backend.resetClient();
    return true;
  });

  const downloadConfigPath = path.join(app.getPath('userData'), 'download-config.json');
  const activeDownloads = new Set();

  function getDownloadDir() {
    try {
      if (fs.existsSync(downloadConfigPath)) {
        const parsed = JSON.parse(fs.readFileSync(downloadConfigPath, 'utf8'));
        if (parsed?.dir && typeof parsed.dir === 'string' && parsed.dir.trim()) {
          return parsed.dir.trim();
        }
      }
    } catch {}
    let base = '';
    try { base = app.getPath('music'); } catch {}
    if (!base) {
      try { base = app.getPath('downloads'); } catch {}
    }
    return path.join(base || os.homedir(), 'Potlyfy');
  }

  function setDownloadDir(dir) {
    try {
      fs.writeFileSync(downloadConfigPath, JSON.stringify({ dir }), 'utf8');
    } catch {}
  }

  function sanitizeFilename(raw) {
    return String(raw || 'track')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 120) || 'track';
  }

  function extFromContentType(ct, rawUrl) {
    const lower = String(ct || '').toLowerCase();
    if (lower.includes('audio/mp4') || lower.includes('mp4a')) return 'm4a';
    if (lower.includes('audio/webm') || lower.includes('opus')) return 'webm';
    if (lower.includes('audio/mpeg') || lower.includes('mp3')) return 'mp3';
    if (lower.includes('audio/ogg')) return 'ogg';
    if (lower.includes('video/mp4')) return 'mp4';
    try {
      const mime = new URL(rawUrl).searchParams.get('mime') || '';
      if (mime.includes('audio/mp4')) return 'm4a';
      if (mime.includes('audio/webm')) return 'webm';
      if (mime.includes('video/mp4')) return 'mp4';
    } catch {}
    return 'm4a';
  }

  const emitDownloadProgress = (payload) => {
    try {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('potlyfy:download-progress', payload);
      }
    } catch {}
  };

  ipcMain.handle('potlyfy:get-download-dir', () => ({ dir: getDownloadDir() }));

  ipcMain.handle('potlyfy:choose-download-dir', async () => {
    const res = await dialog.showOpenDialog(mainWin || undefined, {
      title: 'Escolher pasta de downloads do Potlyfy',
      defaultPath: getDownloadDir(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths?.[0]) {
      return { ok: false, canceled: true, dir: getDownloadDir() };
    }
    const chosen = res.filePaths[0];
    setDownloadDir(chosen);
    return { ok: true, dir: chosen };
  });

  ipcMain.handle('potlyfy:open-downloads-folder', async () => {
    try {
      const dir = getDownloadDir();
      fs.mkdirSync(dir, { recursive: true });
      await shell.openPath(dir);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('potlyfy:open-download-file', async (_, rawFilePath) => {
    try {
      const dir = path.resolve(getDownloadDir());
      const resolved = path.resolve(String(rawFilePath || ''));
      const inDir = resolved.toLowerCase().startsWith(dir.toLowerCase() + path.sep) || resolved.toLowerCase() === dir.toLowerCase();
      if (!inDir || !fs.existsSync(resolved)) return false;
      shell.showItemInFolder(resolved);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('potlyfy:download-track', async (_, rawTrack, quality = 'high') => {
    const track = rawTrack && typeof rawTrack === 'object' ? rawTrack : {};
    const videoId = String(track.videoId || '').trim();
    if (!videoId) return { ok: false, error: 'Faixa inválida para download.' };
    if (activeDownloads.has(videoId)) return { ok: false, error: 'Download já em andamento.' };

    activeDownloads.add(videoId);
    const targetDir = getDownloadDir();
    let partPath = '';
    let outStream = null;

    const cleanupPart = () => {
      if (outStream) {
        try { outStream.destroy(); } catch {}
        outStream = null;
      }
      if (partPath) {
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
      }
    };

    try {
      fs.mkdirSync(targetDir, { recursive: true });
      emitDownloadProgress({ videoId, pct: 0, received: 0, total: 0, status: 'downloading' });

      const downloadStream = async (useMuxed) => {
        const stream = await backend.getStream(videoId, useMuxed, quality || 'high', useMuxed);
        const rawUrl = stream?.audioUrl || stream?.videoUrl;
        if (!rawUrl) throw new Error('Stream indisponível para download.');

        const entry = {
          url: rawUrl,
          client: detectStreamClient(rawUrl),
          videoId,
          kind: 'audio',
          refreshed: true,
          totalSize: null,
          contentType: ''
        };

        const ac = new AbortController();
        const first = await fetchUpstreamChunk(entry, 0, CHUNK_BYTES - 1, ac.signal);
        if (!first.ok) {
          const err = new Error(`Falha ao baixar stream (HTTP ${first.status}).`);
          err.httpStatus = first.status;
          throw err;
        }

        const ext = extFromContentType(first.contentType, rawUrl);
        const cleanArtists = String(track.artists || '').split(/·|•/)[0].trim();
        const baseName = sanitizeFilename(cleanArtists ? `${cleanArtists} - ${track.title || videoId}` : (track.title || videoId));
        let destPath = path.join(targetDir, `${baseName}.${ext}`);
        // If already downloaded cleanly with same size, skip re-downloading
        if (fs.existsSync(destPath)) {
          try {
            const st = fs.statSync(destPath);
            if (st.size > 16_384 && (!first.total || Math.abs(st.size - first.total) < 4096)) {
              return { filePath: destPath, fileName: path.basename(destPath), alreadyExists: true };
            }
          } catch {}
        }

        partPath = `${destPath}.${Date.now()}.part`;
        outStream = fs.createWriteStream(partPath);
        let streamErr = null;
        outStream.on('error', (e) => { streamErr = e; });

        const writeBuf = async (buf) => {
          if (streamErr) throw streamErr;
          if (!outStream.write(buf)) {
            await new Promise((resolve, reject) => {
              if (streamErr) return reject(streamErr);
              outStream.once('drain', resolve);
              outStream.once('error', reject);
            });
          }
        };

        const total = first.total || 0;
        let received = first.buf.byteLength;
        await writeBuf(first.buf);
        let cursor = first.actualEnd + 1;
        let lastEmit = 0;

        const maybeEmit = (force = false) => {
          const now = Date.now();
          if (force || now - lastEmit >= 120) {
            lastEmit = now;
            const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
            emitDownloadProgress({ videoId, pct, received, total, status: 'downloading' });
          }
        };
        maybeEmit(true);

        while (total > 0 && cursor < total) {
          const nextEnd = Math.min(total - 1, cursor + CHUNK_BYTES - 1);
          const next = await fetchUpstreamChunk(entry, cursor, nextEnd, ac.signal);
          if (!next.ok) {
            const err = new Error(`Download interrompido (HTTP ${next.status}).`);
            err.httpStatus = next.status;
            throw err;
          }
          if (next.buf.byteLength === 0) break;
          await writeBuf(next.buf);
          received += next.buf.byteLength;
          cursor = next.actualEnd + 1;
          maybeEmit(false);
        }

        await new Promise((resolve, reject) => {
          if (streamErr) return reject(streamErr);
          outStream.end(() => resolve());
          outStream.once('error', reject);
        });
        outStream = null;

        fs.renameSync(partPath, destPath);
        partPath = '';
        return { filePath: destPath, fileName: path.basename(destPath), alreadyExists: false };
      };

      let result;
      try {
        result = await downloadStream(preferMuxedForSession);
      } catch (firstErr) {
        cleanupPart();
        if (!preferMuxedForSession && (firstErr?.httpStatus === 403 || firstErr?.httpStatus === 410)) {
          recordDiag('info', 'download', `Retrying download with muxed fallback videoId=${videoId}`);
          result = await downloadStream(true);
        } else {
          throw firstErr;
        }
      }

      recordDiag('info', 'download', `Saved track videoId=${videoId} -> ${result.fileName}`);
      emitDownloadProgress({
        videoId,
        pct: 100,
        received: 1,
        total: 1,
        status: 'done',
        filePath: result.filePath
      });
      return { ok: true, dir: targetDir, ...result };
    } catch (err) {
      cleanupPart();
      const message = err?.message || 'Não foi possível baixar esta música.';
      recordDiag('error', 'download', `Failed videoId=${videoId}: ${message}`);
      emitDownloadProgress({ videoId, pct: 0, received: 0, total: 0, status: 'error', error: message });
      return { ok: false, error: message };
    } finally {
      activeDownloads.delete(videoId);
    }
  });

  const artCacheDir = path.join(app.getPath('userData'), 'art-cache');
  const inflightArt = new Map(); // normalizedUrl -> Promise<{ buf, mime } | null>
  const artFileIndex = new Map(); // hash -> { filePath, mime }
  const ART_EXT_BY_MIME = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };
  const ART_MIME_BY_EXT = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif'
  };

  try {
    fs.mkdirSync(artCacheDir, { recursive: true });
    for (const name of fs.readdirSync(artCacheDir)) {
      const ext = path.extname(name).toLowerCase();
      const mime = ART_MIME_BY_EXT[ext];
      if (!mime) continue;
      const hash = name.slice(0, -ext.length);
      if (/^[a-f0-9]{32,64}$/.test(hash)) {
        artFileIndex.set(hash, { filePath: path.join(artCacheDir, name), mime });
      }
    }
  } catch {}

  function hashArtUrl(urlStr) {
    return crypto.createHash('sha256').update(urlStr).digest('hex').slice(0, 40);
  }

  function readCachedArtFromDisk(hash) {
    const indexed = artFileIndex.get(hash);
    if (indexed) {
      try {
        if (fs.existsSync(indexed.filePath)) {
          const buf = fs.readFileSync(indexed.filePath);
          if (buf.length > 64) return { buf, mime: indexed.mime };
        }
      } catch {}
      artFileIndex.delete(hash);
    }
    return null;
  }

  function saveArtToDisk(hash, buf, rawContentType) {
    try {
      fs.mkdirSync(artCacheDir, { recursive: true });
      const cleanCt = String(rawContentType || '').split(';')[0].trim().toLowerCase();
      let ext = ART_EXT_BY_MIME[cleanCt] || '';
      if (!ext) {
        if (buf[0] === 0x89 && buf[1] === 0x50) ext = '.png';
        else if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) ext = '.webp';
        else if (buf[0] === 0x47 && buf[1] === 0x49) ext = '.gif';
        else ext = '.jpg';
      }
      const mime = ART_MIME_BY_EXT[ext] || 'image/jpeg';
      const destPath = path.join(artCacheDir, `${hash}${ext}`);
      const partPath = `${destPath}.${process.pid}.${Date.now()}.part`;
      fs.writeFileSync(partPath, buf);
      fs.renameSync(partPath, destPath);
      artFileIndex.set(hash, { filePath: destPath, mime });
      return { buf, mime };
    } catch {
      return { buf, mime: 'image/jpeg' };
    }
  }

  ipcMain.handle('potlyfy:fetch-art', async (_, rawUrl, rawSize = 64) => {
    try {
      const u = new URL(String(rawUrl || ''));
      const allowedHost =
        u.protocol === 'https:' &&
        /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|youtube\.com|scdn\.co|spotifycdn\.com)$/.test(u.hostname);
      if (!allowedHost) return null;

      // Normalize away transient retry query params so disk cache hits across retries
      const cacheUrl = new URL(u.href);
      cacheUrl.searchParams.delete('_pt_retry');
      const key = cacheUrl.href;
      const hash = hashArtUrl(key);

      let entry = readCachedArtFromDisk(hash);
      if (!entry) {
        let inflight = inflightArt.get(key);
        if (!inflight) {
          inflight = (async () => {
            try {
              const res = await net.fetch(key, {
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
                }
              });
              if (!res.ok) return null;
              const ct = String(res.headers.get('content-type') || '');
              if (ct && !ct.toLowerCase().startsWith('image/')) return null;
              const buf = Buffer.from(await res.arrayBuffer());
              if (buf.length < 100) return null;
              return saveArtToDisk(hash, buf, ct);
            } catch {
              return null;
            }
          })().finally(() => {
            inflightArt.delete(key);
          });
          inflightArt.set(key, inflight);
        }
        entry = await inflight;
      }

      if (!entry?.buf?.length) return null;

      const sizeNum = Number(rawSize);
      // rawSize === 0 means return original cached bytes directly (crisp + zero re-encode cost)
      if (!Number.isFinite(sizeNum) || sizeNum <= 0 || sizeNum >= 512) {
        return `data:${entry.mime};base64,${entry.buf.toString('base64')}`;
      }
      const targetSize = Math.max(32, Math.min(544, Math.round(sizeNum)));
      const img = nativeImage.createFromBuffer(entry.buf);
      if (img.isEmpty()) return null;
      return img.resize({ width: targetSize, height: targetSize }).toDataURL();
    } catch {
      return null;
    }
  });

  createWindow();
});

app.on('before-quit', closeStreamProxy);
app.on('will-quit', closeStreamProxy);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
