import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';

const SPOTIFY_PARTITION = 'persist:spotify-potlyfy';
const SPOTIFY_LOGIN_URL =
  'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F';
const SPOTIFY_TOKEN_URL =
  'https://open.spotify.com/get_access_token?reason=transport&productType=web_player';
const SPOTIFY_ACCOUNTS_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_ACCOUNTS_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const REDIRECT_PORT = 43821;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/spotify/callback`;
const PKCE_SCOPES =
  'playlist-read-private playlist-read-collaborative user-library-read user-top-read user-read-recently-played';
const CONNECT_TOTAL_TIMEOUT_MS = 120_000;
const SPDC_TOKEN_TIMEOUT_MS = 25_000;
const PKCE_TIMEOUT_MS = 180_000;
const POLL_INTERVAL_MS = 1200;
const WEB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function isUsableToken(tok) {
  if (typeof tok !== 'string') return false;
  const trimmed = tok.trim();
  if (trimmed.length <= 20) return false;
  const lower = trimmed.toLowerCase();
  if (lower === 'anonymous' || lower === 'null' || lower === 'undefined') return false;
  return true;
}

export class SpotifyClient {
  constructor(userDataDir, logger = null) {
    this.storePath = path.join(userDataDir, 'spotify-session.json');
    this.logger = typeof logger === 'function' ? logger : null;
    this.data = this._load();
    this._refreshPromise = null;
    this._connectPromise = null;
    this._sessionEpoch = 0;
  }

  _log(level, message) {
    if (!this.logger) return;
    try {
      this.logger(level, 'spotify', String(message || ''));
    } catch {}
  }

  _load() {
    try {
      if (fs.existsSync(this.storePath)) {
        return JSON.parse(fs.readFileSync(this.storePath, 'utf8')) || {};
      }
    } catch {}
    return {};
  }

  _save() {
    try {
      fs.writeFileSync(this.storePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {}
  }

  _getSession() {
    return session.fromPartition(SPOTIFY_PARTITION);
  }

  getClientId() {
    return typeof this.data.clientId === 'string' ? this.data.clientId.trim() : '';
  }

  setClientId(id) {
    const clean = String(id || '').trim();
    this.data.clientId = clean;
    this._save();
    return { ok: true, clientId: clean };
  }

  isConnected() {
    return Boolean(
      this.data.connected && (this.data.accessToken || this.data.refreshToken || this.data.hasSpDc)
    );
  }

  getStatus() {
    const authMode = this.data.authMode || (this.data.refreshToken ? 'pkce' : this.data.hasSpDc ? 'web' : '');
    return {
      connected: this.isConnected(),
      clientId: this.getClientId(),
      redirectUri: REDIRECT_URI,
      authMode,
      profile: this.data.profile || null
    };
  }

  async disconnect() {
    this._sessionEpoch += 1;
    const savedClientId = this.getClientId();
    this.data = savedClientId ? { clientId: savedClientId } : {};
    this._save();
    try {
      const ses = this._getSession();
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {}
    this._log('info', 'Disconnected Spotify session and cleared partition storage.');
    return { ok: true };
  }

  async _getSpDcCookie(ses) {
    try {
      const cookies = await ses.cookies.get({ name: 'sp_dc' });
      const match = cookies.find(c => c.value && String(c.domain || '').includes('spotify.com'));
      return match ? match.value : '';
    } catch {
      return '';
    }
  }

  async _fetchWebToken(ses) {
    try {
      const cookies = await ses.cookies.get({ url: 'https://open.spotify.com' });
      if (!cookies.some(c => c.name === 'sp_dc' && c.value)) {
        return { token: null, status: 'no_sp_dc' };
      }
      const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

      const res = await fetch(SPOTIFY_TOKEN_URL, {
        headers: {
          Cookie: cookieHeader,
          Accept: 'application/json',
          'User-Agent': WEB_USER_AGENT
        },
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) {
        return { token: null, status: String(res.status) };
      }
      const json = await res.json();
      if (!json?.accessToken || json?.isAnonymous === true) {
        return { token: null, status: `${res.status}:anon_or_empty` };
      }
      const accessToken = String(json.accessToken).trim();
      if (!isUsableToken(accessToken)) {
        return { token: null, status: `${res.status}:invalid` };
      }
      return {
        token: {
          accessToken,
          expiresAt: Number(json.accessTokenExpirationTimestampMs) || Date.now() + 3600_000
        },
        status: String(res.status)
      };
    } catch {
      return { token: null, status: 'err' };
    }
  }

  async _extractPageToken(win) {
    if (!win || win.isDestroyed()) return null;
    try {
      const url = win.webContents.getURL() || '';
      if (!url.includes('open.spotify.com')) return null;
      const result = await win.webContents.executeJavaScript(
        `(() => {
          try {
            const isValid = (tok) => typeof tok === 'string' && tok.trim().length > 20;
            const sessionEl = document.getElementById('session');
            if (sessionEl && sessionEl.textContent) {
              const parsed = JSON.parse(sessionEl.textContent);
              if (parsed && parsed.isAnonymous !== true && isValid(parsed.accessToken)) {
                return {
                  accessToken: parsed.accessToken.trim(),
                  expiresAt: Number(parsed.accessTokenExpirationTimestampMs) || 0,
                  source: 'script#session'
                };
              }
            }
            const initState = window.__INITIAL_STATE__;
            if (initState && typeof initState === 'object') {
              const sess = initState.session;
              if (sess && sess.isAnonymous !== true && isValid(sess.accessToken)) {
                return {
                  accessToken: sess.accessToken.trim(),
                  expiresAt: Number(sess.accessTokenExpirationTimestampMs) || 0,
                  source: '__INITIAL_STATE__.session'
                };
              }
            }
            if (window.localStorage) {
              for (let i = 0; i < window.localStorage.length; i++) {
                const key = window.localStorage.key(i) || '';
                if (!/token|session|auth/i.test(key)) continue;
                const raw = window.localStorage.getItem(key);
                if (!raw || raw.length > 65536) continue;
                try {
                  const obj = JSON.parse(raw);
                  if (obj && obj.isAnonymous !== true && isValid(obj.accessToken)) {
                    return {
                      accessToken: obj.accessToken.trim(),
                      expiresAt: Number(obj.accessTokenExpirationTimestampMs || obj.expiresAt) || 0,
                      source: 'localStorage'
                    };
                  }
                } catch {}
              }
            }
          } catch {}
          return null;
        })()`,
        true
      );
      if (result && isUsableToken(result.accessToken)) {
        return {
          accessToken: String(result.accessToken).trim(),
          expiresAt: Number(result.expiresAt) || Date.now() + 3600_000,
          source: result.source || 'page'
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  _buildApiHeaders(accessToken, clientToken = '') {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    };
    const ct = String(clientToken || this.data.clientToken || '').trim();
    if (ct && this.data.authMode !== 'pkce') {
      headers['client-token'] = ct;
      headers['app-platform'] = 'WebPlayer';
    }
    return headers;
  }

  async _extractPageProfileAndPlaylists(win) {
    if (!win || win.isDestroyed()) return { profile: null, playlists: [] };
    try {
      const url = win.webContents.getURL() || '';
      if (!url.includes('open.spotify.com')) return { profile: null, playlists: [] };
      const res = await win.webContents.executeJavaScript(
        `(() => {
          try {
            let profile = null;
            const userBtn = document.querySelector('[data-testid="user-widget-link"], [data-testid="user-widget-avatar"]');
            if (userBtn) {
              const name = (userBtn.getAttribute('aria-label') || userBtn.getAttribute('title') || userBtn.textContent || '').trim();
              const img = userBtn.querySelector('img') || (userBtn.tagName === 'IMG' ? userBtn : null);
              if (name || img) {
                profile = { id: 'spotify-web', name: name || 'Spotify', avatar: img ? (img.getAttribute('src') || '') : '' };
              }
            }
            const seen = new Set();
            const playlists = [];
            const links = Array.from(document.querySelectorAll('a[href*="/playlist/"]'));
            for (const a of links) {
              const href = a.getAttribute('href') || '';
              const m = href.match(/\\/playlist\\/([A-Za-z0-9]{10,})/);
              if (!m || seen.has(m[1])) continue;
              const id = m[1];
              const row = a.closest('[role="listitem"], [data-testid="rootlist-item"], li, div') || a;
              const textEl = a.querySelector('[data-testid="entityTitle"], p, span') || a;
              const rawName = (textEl.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim();
              if (!rawName || rawName.length > 140) continue;
              const img = row.querySelector('img');
              seen.add(id);
              playlists.push({
                id,
                name: rawName,
                tracksTotal: 0,
                cover: img ? (img.getAttribute('src') || '') : '',
                url: 'https://open.spotify.com/playlist/' + id
              });
              if (playlists.length >= 40) break;
            }
            return { profile, playlists };
          } catch {
            return { profile: null, playlists: [] };
          }
        })()`,
        true
      );
      return {
        profile: res?.profile || null,
        playlists: Array.isArray(res?.playlists) ? res.playlists : []
      };
    } catch {
      return { profile: null, playlists: [] };
    }
  }

  async _validateProfile(accessToken, clientToken = '') {
    try {
      const meRes = await fetch('https://api.spotify.com/v1/me', {
        headers: this._buildApiHeaders(accessToken, clientToken),
        signal: AbortSignal.timeout(15_000)
      });
      if (!meRes.ok) {
        return { ok: false, status: String(meRes.status), profile: null };
      }
      const me = await meRes.json();
      return {
        ok: true,
        status: String(meRes.status),
        profile: {
          id: me.id,
          name: me.display_name || me.id,
          avatar: me.images?.[0]?.url || ''
        }
      };
    } catch {
      return { ok: false, status: 'err', profile: null };
    }
  }

  async _refreshPkceToken() {
    const clientId = this.getClientId();
    const refreshToken = this.data.refreshToken;
    if (!clientId || !refreshToken) return false;
    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId
      });
      const res = await fetch(SPOTIFY_ACCOUNTS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000)
      });
      this._log(res.ok ? 'info' : 'warn', `PKCE refresh HTTP ${res.status}`);
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          this.data.connected = false;
          delete this.data.accessToken;
          delete this.data.refreshToken;
          this._save();
        }
        return false;
      }
      const json = await res.json();
      if (!isUsableToken(json?.access_token)) return false;
      this.data.authMode = 'pkce';
      this.data.accessToken = String(json.access_token).trim();
      if (json.refresh_token) this.data.refreshToken = String(json.refresh_token);
      this.data.expiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
      this.data.connected = true;
      this._save();
      return true;
    } catch {
      this._log('warn', 'PKCE refresh HTTP err');
      return false;
    }
  }

  async _refreshWebViaHiddenWindow() {
    if (this._connectPromise) return false;
    const epoch = this._sessionEpoch;
    const ses = this._getSession();
    const spDc = await this._getSpDcCookie(ses);
    if (!spDc || this._sessionEpoch !== epoch) return false;
    return new Promise((resolve) => {
      let finished = false;
      let loadedHandled = false;
      let capturedBearer = '';
      let capturedClientToken = '';
      let win = null;
      let timer = null;

      const done = (ok) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        if (!this._connectPromise) {
          try { ses.webRequest.onBeforeSendHeaders(null); } catch {}
        }
        if (win && !win.isDestroyed()) {
          try { win.destroy(); } catch {}
        }
        resolve(ok);
      };

      const saveCaptured = () => {
        if (this._sessionEpoch !== epoch) return false;
        this.data.authMode = 'web';
        this.data.accessToken = capturedBearer;
        if (capturedClientToken) this.data.clientToken = capturedClientToken;
        this.data.expiresAt = Date.now() + 50 * 60_000;
        this.data.hasSpDc = true;
        this.data.connected = true;
        this._save();
        return true;
      };

      try {
        ses.webRequest.onBeforeSendHeaders({ urls: ['*://*.spotify.com/*'] }, (details, cb) => {
          try {
            const h = details.requestHeaders || {};
            const auth = h.Authorization || h.authorization || '';
            const ct = h['client-token'] || h['Client-Token'] || '';
            if (typeof ct === 'string' && ct.trim().length > 10) capturedClientToken = ct.trim();
            if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
              const tok = auth.slice(7).trim();
              if (isUsableToken(tok)) capturedBearer = tok;
            }
            if (capturedBearer && capturedClientToken) {
              done(saveCaptured());
            }
          } catch {}
          cb({ requestHeaders: details.requestHeaders });
        });
      } catch {}

      try {
        win = new BrowserWindow({
          width: 900,
          height: 600,
          show: false,
          webPreferences: {
            partition: SPOTIFY_PARTITION,
            contextIsolation: true,
            nodeIntegration: false
          }
        });
      } catch {
        done(false);
        return;
      }
      win.webContents.on('did-finish-load', async () => {
        if (finished || loadedHandled) return;
        const url = win && !win.isDestroyed() ? win.webContents.getURL() || '' : '';
        if (!url.includes('open.spotify.com')) return;
        loadedHandled = true;
        try {
          await new Promise(r => setTimeout(r, 2500));
          if (finished || this._sessionEpoch !== epoch) return;
          const dom = await this._extractPageProfileAndPlaylists(win);
          if (dom.playlists.length && this._sessionEpoch === epoch) {
            this.data.cachedPlaylists = dom.playlists;
            this._save();
          }
          if (capturedBearer) {
            done(saveCaptured());
          }
        } catch {}
      });
      timer = setTimeout(() => {
        if (capturedBearer) {
          done(saveCaptured());
        } else {
          done(false);
        }
      }, 12_000);
      win.loadURL('https://open.spotify.com/').catch(() => done(false));
    });
  }

  async _refreshTokenIfNeeded(force = false) {
    if (!force && this.data.accessToken && this.data.expiresAt && Date.now() < this.data.expiresAt - 60_000) {
      return true;
    }
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = (async () => {
      try {
        if (this.data.authMode === 'pkce' && this.data.refreshToken && this.getClientId()) {
          return await this._refreshPkceToken();
        }
        const ses = this._getSession();
        const { token, status } = await this._fetchWebToken(ses);
        this._log(token ? 'info' : 'warn', `web refresh get_access_token HTTP ${status}`);
        if (token?.accessToken) {
          this.data.authMode = 'web';
          this.data.accessToken = token.accessToken;
          this.data.expiresAt = token.expiresAt;
          this.data.hasSpDc = true;
          this.data.connected = true;
          this._save();
          return true;
        }
        return await this._refreshWebViaHiddenWindow();
      } catch {
        return false;
      } finally {
        this._refreshPromise = null;
      }
    })();
    return this._refreshPromise;
  }

  async _api(endpoint, retried = false) {
    const ok = await this._refreshTokenIfNeeded(false);
    if (!ok && (!this.data.accessToken || (this.data.expiresAt && Date.now() >= this.data.expiresAt))) {
      throw new Error('Spotify not connected.');
    }
    const res = await fetch(`https://api.spotify.com/v1${endpoint}`, {
      headers: this._buildApiHeaders(this.data.accessToken, this.data.clientToken),
      signal: AbortSignal.timeout(15_000)
    });
    if (res.status === 401 && !retried) {
      const refreshed = await this._refreshTokenIfNeeded(true);
      if (refreshed) return this._api(endpoint, true);
    }
    if (!res.ok) throw new Error(`Spotify API HTTP ${res.status}`);
    return res.json();
  }

  async connect(parentWin) {
    if (this._connectPromise) return this._connectPromise;

    const ses = this._getSession();

    this._log('info', 'Opening Spotify embedded login window.');
    this._connectPromise = new Promise((resolve) => {
      let finished = false;
      let checking = false;
      let capturedBearer = '';
      let capturedClientToken = '';
      let pollTimer = null;
      let totalTimer = null;
      let spDcTimer = null;
      let spDcSeen = false;
      let spDcSeenAt = 0;
      let loginWin = null;
      const rejectedTokens = new Set();

      const diag = {
        spDc: 'absent',
        tokenHttp: 'none',
        pageExtract: 'miss',
        bearerCaptured: 'no',
        clientTokenCaptured: 'no',
        meHttp: 'none'
      };

      const formatDiag = () =>
        `sp_dc=${diag.spDc}, get_access_token HTTP ${diag.tokenHttp}, page_extract=${diag.pageExtract}, bearer_captured=${diag.bearerCaptured}, client_token=${diag.clientTokenCaptured}, /me HTTP ${diag.meHttp}`;

      const cleanup = () => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (totalTimer) {
          clearTimeout(totalTimer);
          totalTimer = null;
        }
        if (spDcTimer) {
          clearTimeout(spDcTimer);
          spDcTimer = null;
        }
        try {
          ses.webRequest.onBeforeSendHeaders(null);
        } catch {}
      };

      const done = (result) => {
        if (finished) return;
        finished = true;
        cleanup();
        if (loginWin && !loginWin.isDestroyed()) {
          try { loginWin.close(); } catch {}
        }
        this._connectPromise = null;
        this._log(result?.ok ? 'info' : 'warn', `connect finished ok=${Boolean(result?.ok)} (${formatDiag()})`);
        resolve(result);
      };

      const tryFinalize = async () => {
        if (finished || checking) return;
        checking = true;
        try {
          const spDc = await this._getSpDcCookie(ses);
          if (!spDc) {
            diag.spDc = 'absent';
            return;
          }
          diag.spDc = 'present';
          if (!spDcSeen) {
            spDcSeen = true;
            spDcSeenAt = Date.now();
            this._log('info', 'sp_dc cookie detected; attempting token extraction.');
            spDcTimer = setTimeout(() => {
              done({
                ok: false,
                error: 'Signed in to Spotify, but could not obtain an API token. You can retry or use Advanced PKCE login in Settings.'
              });
            }, SPDC_TOKEN_TIMEOUT_MS);
          }

          const hasCt = Boolean(capturedClientToken);
          const rejectKey = (tok) => `${tok}:${hasCt}`;
          const candidates = [];

          const webRes = await this._fetchWebToken(ses);
          diag.tokenHttp = webRes.status;
          if (webRes.token?.accessToken && !rejectedTokens.has(rejectKey(webRes.token.accessToken))) {
            candidates.push({
              accessToken: webRes.token.accessToken,
              expiresAt: webRes.token.expiresAt,
              source: 'web_token'
            });
          }

          const pageTok = await this._extractPageToken(loginWin);
          if (pageTok?.accessToken) {
            diag.pageExtract = 'ok';
            if (!rejectedTokens.has(rejectKey(pageTok.accessToken))) {
              candidates.push({
                accessToken: pageTok.accessToken,
                expiresAt: pageTok.expiresAt,
                source: 'page_extract'
              });
            }
          } else if (diag.pageExtract !== 'ok') {
            diag.pageExtract = 'miss';
          }

          if (capturedBearer && !rejectedTokens.has(rejectKey(capturedBearer))) {
            candidates.push({
              accessToken: capturedBearer,
              expiresAt: Date.now() + 50 * 60_000,
              source: 'bearer_header'
            });
          }

          const domData = await this._extractPageProfileAndPlaylists(loginWin);

          for (const candidate of candidates) {
            if (finished) return;
            const me = await this._validateProfile(candidate.accessToken, capturedClientToken);
            diag.meHttp = me.status;
            if (me.ok) {
              this.data.authMode = 'web';
              this.data.accessToken = candidate.accessToken;
              if (capturedClientToken) this.data.clientToken = capturedClientToken;
              this.data.expiresAt = candidate.expiresAt;
              this.data.hasSpDc = true;
              this.data.connected = true;
              this.data.profile = me.profile;
              this.data.cachedPlaylists = domData.playlists.length ? domData.playlists : [];
              this._save();
              done({ ok: true, profile: me.profile });
              return;
            }
            if (me.status === '401' || me.status === '403') {
              rejectedTokens.add(rejectKey(candidate.accessToken));
              this._log('warn', `Rejected candidate token from ${candidate.source}: /me HTTP ${me.status}`);
            }
          }

          // Fallback: if open.spotify.com is loaded with sp_dc and we captured playlists/profile or Bearer+client-token,
          // accept the authenticated Web Player session instead of timing out on /v1/me restrictions.
          const currentUrl = loginWin && !loginWin.isDestroyed() ? loginWin.webContents.getURL() || '' : '';
          const waitedMs = Date.now() - spDcSeenAt;
          if (
            currentUrl.includes('open.spotify.com') &&
            (domData.playlists.length > 0 || (waitedMs >= 4500 && (capturedBearer || domData.profile)))
          ) {
            this.data.authMode = 'web';
            if (capturedBearer) {
              this.data.accessToken = capturedBearer;
              this.data.expiresAt = Date.now() + 50 * 60_000;
            } else {
              delete this.data.accessToken;
              delete this.data.expiresAt;
            }
            if (capturedClientToken) this.data.clientToken = capturedClientToken;
            this.data.hasSpDc = true;
            this.data.connected = true;
            this.data.profile = domData.profile || { id: 'spotify-web', name: 'Spotify', avatar: '' };
            this.data.cachedPlaylists = domData.playlists.length ? domData.playlists : [];
            this._save();
            this._log('info', `Connected via open.spotify.com web session (playlists=${domData.playlists.length}).`);
            done({ ok: true, profile: this.data.profile });
            return;
          }
        } finally {
          checking = false;
        }
      };

      try {
        ses.webRequest.onBeforeSendHeaders(
          { urls: ['*://*.spotify.com/*'] },
          (details, callback) => {
            try {
              const headers = details.requestHeaders || {};
              const ct = headers['client-token'] || headers['Client-Token'] || '';
              if (typeof ct === 'string' && ct.trim().length > 10 && ct.trim() !== capturedClientToken) {
                capturedClientToken = ct.trim();
                diag.clientTokenCaptured = 'yes';
              }
              const auth = headers.Authorization || headers.authorization || '';
              if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
                const tok = auth.slice(7).trim();
                if (isUsableToken(tok) && !rejectedTokens.has(tok) && tok !== capturedBearer) {
                  capturedBearer = tok;
                  diag.bearerCaptured = 'yes';
                  tryFinalize();
                }
              }
            } catch {}
            callback({ requestHeaders: details.requestHeaders });
          }
        );
      } catch {}

      loginWin = new BrowserWindow({
        width: 520,
        height: 720,
        show: true,
        center: true,
        autoHideMenuBar: true,
        parent: parentWin || undefined,
        title: 'Connect Spotify — Potlyfy',
        webPreferences: {
          partition: SPOTIFY_PARTITION,
          contextIsolation: true,
          nodeIntegration: false
        }
      });

      loginWin.webContents.on('did-navigate', () => {
        tryFinalize();
      });
      loginWin.webContents.on('did-redirect-navigation', () => {
        tryFinalize();
      });
      loginWin.webContents.on('did-finish-load', () => {
        tryFinalize();
      });
      loginWin.on('closed', () => {
        done({ ok: false, error: 'Login window closed.' });
      });

      totalTimer = setTimeout(() => {
        done({ ok: false, error: 'Spotify login timed out.' });
      }, CONNECT_TOTAL_TIMEOUT_MS);

      pollTimer = setInterval(() => {
        tryFinalize();
      }, POLL_INTERVAL_MS);

      this._log('info', 'Opening embedded Spotify login window.');
      loginWin.loadURL(SPOTIFY_LOGIN_URL).catch(() => {
        done({ ok: false, error: 'Failed to load Spotify login page.' });
      });
      try { loginWin.focus(); } catch {}
    });

    return this._connectPromise;
  }

  async connectWithPkce(parentWin) {
    if (this._connectPromise) return this._connectPromise;

    const clientId = this.getClientId();
    if (!clientId) {
      return { ok: false, error: 'Spotify Client ID is required for PKCE login.' };
    }

    const codeVerifier = base64Url(crypto.randomBytes(64));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const state = base64Url(crypto.randomBytes(16));

    const authUrl = new URL(SPOTIFY_ACCOUNTS_AUTH_URL);
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('scope', PKCE_SCOPES);

    this._connectPromise = new Promise((resolve) => {
      let finished = false;
      let server = null;
      let loginWin = null;
      let timer = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (server) {
          try { server.closeAllConnections?.(); } catch {}
          try { server.close(); } catch {}
          server = null;
        }
      };

      const done = (result) => {
        if (finished) return;
        finished = true;
        cleanup();
        if (loginWin && !loginWin.isDestroyed()) {
          try { loginWin.close(); } catch {}
        }
        this._connectPromise = null;
        this._log(result?.ok ? 'info' : 'warn', `PKCE connect finished ok=${Boolean(result?.ok)}`);
        resolve(result);
      };

      const exchangeCode = async (code) => {
        try {
          const body = new URLSearchParams({
            client_id: clientId,
            grant_type: 'authorization_code',
            code,
            redirect_uri: REDIRECT_URI,
            code_verifier: codeVerifier
          });
          const res = await fetch(SPOTIFY_ACCOUNTS_TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
          });
          this._log(res.ok ? 'info' : 'warn', `PKCE token exchange HTTP ${res.status}`);
          if (!res.ok) {
            done({ ok: false, error: `Spotify token exchange failed (HTTP ${res.status}).` });
            return;
          }
          const json = await res.json();
          if (!isUsableToken(json?.access_token)) {
            done({ ok: false, error: 'Spotify returned an empty access token.' });
            return;
          }
          const accessToken = String(json.access_token).trim();
          const me = await this._validateProfile(accessToken);
          this._log(me.ok ? 'info' : 'warn', `PKCE /me HTTP ${me.status}`);
          if (!me.ok) {
            done({ ok: false, error: `Failed to verify Spotify profile (HTTP ${me.status}).` });
            return;
          }

          this.data.authMode = 'pkce';
          this.data.clientId = clientId;
          this.data.accessToken = accessToken;
          this.data.refreshToken = json.refresh_token ? String(json.refresh_token) : '';
          this.data.expiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
          this.data.connected = true;
          this.data.profile = me.profile;
          this._save();
          done({ ok: true, profile: me.profile });
        } catch {
          done({ ok: false, error: 'Spotify PKCE token exchange failed.' });
        }
      };

      server = http.createServer((req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${REDIRECT_PORT}`);
          if (reqUrl.pathname !== '/spotify/callback') {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const errParam = reqUrl.searchParams.get('error');
          const code = reqUrl.searchParams.get('code');
          const retState = reqUrl.searchParams.get('state');

          if (errParam) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body><h3>Spotify login cancelled.</h3><p>You can close this window.</p></body></html>');
            done({ ok: false, error: `Spotify auth error: ${errParam}` });
            return;
          }
          if (!code || retState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body><h3>Invalid Spotify callback.</h3><p>You can close this window.</p></body></html>');
            done({ ok: false, error: 'Invalid Spotify OAuth callback state.' });
            return;
          }

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><h3>Spotify connected.</h3><p>You can close this window.</p></body></html>');
          exchangeCode(code);
        } catch {
          res.writeHead(500);
          res.end('Error');
          done({ ok: false, error: 'Callback handler error.' });
        }
      });

      server.on('error', (err) => {
        done({ ok: false, error: `Could not start callback server on port ${REDIRECT_PORT}: ${err?.message || err}` });
      });

      server.listen(REDIRECT_PORT, '127.0.0.1', () => {
        if (finished) return;
        loginWin = new BrowserWindow({
          width: 520,
          height: 720,
          show: true,
          center: true,
          autoHideMenuBar: true,
          parent: parentWin || undefined,
          title: 'Connect Spotify (PKCE) — Potlyfy',
          webPreferences: {
            partition: SPOTIFY_PARTITION,
            contextIsolation: true,
            nodeIntegration: false
          }
        });
        loginWin.on('closed', () => {
          done({ ok: false, error: 'Login window closed.' });
        });
        this._log('info', 'Opening Spotify PKCE OAuth window.');
        loginWin.loadURL(authUrl.toString()).catch(() => {
          done({ ok: false, error: 'Failed to load Spotify authorization page.' });
        });
        try { loginWin.focus(); } catch {}
      });

      timer = setTimeout(() => {
        done({ ok: false, error: 'Spotify PKCE login timed out.' });
      }, PKCE_TIMEOUT_MS);
    });

    return this._connectPromise;
  }

  async _fetchEmbedPlaylistTracks(playlistId) {
    try {
      const res = await fetch(`https://open.spotify.com/embed/playlist/${encodeURIComponent(playlistId)}`, {
        headers: { 'User-Agent': WEB_USER_AGENT }
      });
      if (!res.ok) return [];
      const html = await res.text();
      const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!m) return [];
      const nextData = JSON.parse(m[1]);
      const entity = nextData?.props?.pageProps?.state?.data?.entity;
      const trackList = Array.isArray(entity?.trackList) ? entity.trackList : [];
      return trackList
        .filter(t => t && t.title)
        .map(t => ({ title: String(t.title), artist: String(t.subtitle || '') }));
    } catch {
      return [];
    }
  }

  async _scrapePlaylistTracksInHiddenWindow(playlistId) {
    const ses = this._getSession();
    const spDc = await this._getSpDcCookie(ses);
    if (!spDc) return [];
    return new Promise((resolve) => {
      let finished = false;
      let win = null;
      let timer = null;
      const done = (tracks) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        if (win && !win.isDestroyed()) {
          try { win.destroy(); } catch {}
        }
        resolve(tracks);
      };
      win = new BrowserWindow({
        width: 1000,
        height: 800,
        show: false,
        webPreferences: {
          partition: SPOTIFY_PARTITION,
          contextIsolation: true,
          nodeIntegration: false
        }
      });
      win.webContents.on('did-finish-load', async () => {
        try {
          for (let attempt = 0; attempt < 6; attempt++) {
            await new Promise(r => setTimeout(r, 1200));
            if (finished || win.isDestroyed()) return;
            const rows = await win.webContents.executeJavaScript(
              `(() => {
                const out = [];
                const seen = new Set();
                const items = document.querySelectorAll('[data-testid="tracklist-row"]');
                for (const row of items) {
                  const titleEl = row.querySelector('a[href*="/track/"] div, [data-testid="internal-track-link"] div, a[href*="/track/"]');
                  const title = (titleEl?.textContent || '').trim();
                  if (!title) continue;
                  const artistEls = Array.from(row.querySelectorAll('a[href*="/artist/"]'));
                  const artist = artistEls.map(a => (a.textContent || '').trim()).filter(Boolean).join(', ');
                  const key = title + '|' + artist;
                  if (seen.has(key)) continue;
                  seen.add(key);
                  out.push({ title, artist });
                }
                return out;
              })()`,
              true
            );
            if (Array.isArray(rows) && rows.length > 0) {
              done(rows);
              return;
            }
          }
          done([]);
        } catch {
          done([]);
        }
      });
      timer = setTimeout(() => done([]), 12_000);
      win.loadURL(`https://open.spotify.com/playlist/${encodeURIComponent(playlistId)}`).catch(() => done([]));
    });
  }

  async getPlaylists() {
    try {
      const data = await this._api('/me/playlists?limit=50');
      const list = (data?.items || []).filter(Boolean).map(p => ({
        id: p.id,
        name: p.name,
        tracksTotal: p.tracks?.total || 0,
        cover: p.images?.[0]?.url || '',
        url: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`
      }));
      if (list.length) {
        this.data.cachedPlaylists = list;
        this._save();
      }
      return list;
    } catch (err) {
      if (Array.isArray(this.data.cachedPlaylists) && this.data.cachedPlaylists.length > 0) {
        return this.data.cachedPlaylists;
      }
      if (this.data.hasSpDc) {
        await this._refreshWebViaHiddenWindow();
        if (Array.isArray(this.data.cachedPlaylists) && this.data.cachedPlaylists.length > 0) {
          return this.data.cachedPlaylists;
        }
      }
      throw err;
    }
  }

  async getPlaylistTracks(playlistId) {
    try {
      const data = await this._api(`/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`);
      const tracks = (data?.items || [])
        .map(it => it?.track)
        .filter(t => t && t.name)
        .map(t => ({
          title: t.name,
          artist: (t.artists || []).map(a => a.name).join(', ')
        }));
      if (tracks.length > 0) return tracks;
    } catch {}

    const embedTracks = await this._fetchEmbedPlaylistTracks(playlistId);
    if (embedTracks.length > 0) return embedTracks;

    const scraped = await this._scrapePlaylistTracksInHiddenWindow(playlistId);
    if (scraped.length > 0) return scraped;

    throw new Error('Could not load tracks from this Spotify playlist.');
  }

  async getTopTracks() {
    try {
      const data = await this._api('/me/top/tracks?limit=20&time_range=short_term');
      const list = (data?.items || [])
        .filter(t => t && t.name)
        .map(t => ({
          title: t.name,
          artist: (t.artists || []).map(a => a.name).join(', ')
        }));
      if (list.length > 0) return list;
    } catch {}

    try {
      const recent = await this._api('/me/player/recently-played?limit=20');
      const list = (recent?.items || [])
        .map(it => it?.track)
        .filter(t => t && t.name)
        .map(t => ({
          title: t.name,
          artist: (t.artists || []).map(a => a.name).join(', ')
        }));
      if (list.length > 0) return list;
    } catch {}

    const cached = Array.isArray(this.data.cachedPlaylists) ? this.data.cachedPlaylists : [];
    if (cached.length > 0) {
      try {
        const plTracks = await this.getPlaylistTracks(cached[0].id);
        if (plTracks.length > 0) return plTracks.slice(0, 12);
      } catch {}
    }
    return [];
  }
}
