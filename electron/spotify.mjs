import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';

const SPOTIFY_PARTITION = 'persist:spotify-potlyfy';
const SPOTIFY_LOGIN_URL =
  'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F';
const SPOTIFY_TOKEN_URL =
  'https://open.spotify.com/get_access_token?reason=transport&productType=web_player';

export class SpotifyClient {
  constructor(userDataDir) {
    this.storePath = path.join(userDataDir, 'spotify-session.json');
    this.data = this._load();
    this._refreshPromise = null;
    this._connectPromise = null;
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
    return '';
  }

  setClientId() {
    return { ok: true, clientId: '' };
  }

  isConnected() {
    return Boolean(this.data.connected && (this.data.accessToken || this.data.hasSpDc));
  }

  getStatus() {
    return {
      connected: this.isConnected(),
      clientId: '',
      redirectUri: '',
      profile: this.data.profile || null
    };
  }

  async disconnect() {
    this.data = {};
    this._save();
    try {
      const ses = this._getSession();
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {}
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
      if (!cookies.some(c => c.name === 'sp_dc' && c.value)) return null;
      const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

      const res = await fetch(SPOTIFY_TOKEN_URL, {
        headers: {
          Cookie: cookieHeader,
          Accept: 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }
      });
      if (!res.ok) return null;
      const json = await res.json();
      if (!json?.accessToken || json?.isAnonymous) return null;
      return {
        accessToken: String(json.accessToken),
        expiresAt: Number(json.accessTokenExpirationTimestampMs) || Date.now() + 3600_000
      };
    } catch {
      return null;
    }
  }

  async _refreshTokenIfNeeded(force = false) {
    if (!force && this.data.accessToken && this.data.expiresAt && Date.now() < this.data.expiresAt - 60_000) {
      return true;
    }
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = (async () => {
      try {
        const ses = this._getSession();
        const tok = await this._fetchWebToken(ses);
        if (!tok?.accessToken) return false;
        this.data.accessToken = tok.accessToken;
        this.data.expiresAt = tok.expiresAt;
        this.data.hasSpDc = true;
        this.data.connected = true;
        this._save();
        return true;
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
      headers: { Authorization: `Bearer ${this.data.accessToken}` }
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

    this._connectPromise = new Promise((resolve) => {
      let finished = false;
      let checking = false;
      let capturedBearer = '';
      let pollTimer = null;
      let loginWin = null;

      const cleanup = () => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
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
        resolve(result);
      };

      const tryFinalize = async () => {
        if (finished || checking) return;
        checking = true;
        try {
          const spDc = await this._getSpDcCookie(ses);
          if (!spDc) return;

          let accessToken = '';
          let expiresAt = Date.now() + 3600_000;

          const webTok = await this._fetchWebToken(ses);
          if (webTok?.accessToken) {
            accessToken = webTok.accessToken;
            expiresAt = webTok.expiresAt;
          } else if (capturedBearer) {
            accessToken = capturedBearer;
          } else {
            // Wait for open.spotify.com to finish loading and trigger an authenticated API call
            return;
          }

          this.data.accessToken = accessToken;
          this.data.expiresAt = expiresAt;
          this.data.hasSpDc = true;
          this.data.connected = true;

          try {
            const meRes = await fetch('https://api.spotify.com/v1/me', {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (meRes.ok) {
              const me = await meRes.json();
              this.data.profile = {
                id: me.id,
                name: me.display_name || me.id,
                avatar: me.images?.[0]?.url || ''
              };
            }
          } catch {}

          this._save();
          done({ ok: true, profile: this.data.profile || null });
        } finally {
          checking = false;
        }
      };

      try {
        ses.webRequest.onBeforeSendHeaders(
          { urls: ['https://api.spotify.com/*', 'https://api-partner.spotify.com/*'] },
          (details, callback) => {
            try {
              const headers = details.requestHeaders || {};
              const auth = headers.Authorization || headers.authorization || '';
              if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
                const tok = auth.slice(7).trim();
                if (tok && tok.length > 20) {
                  capturedBearer = tok;
                  tryFinalize();
                }
              }
            } catch {}
            callback({ requestHeaders: details.requestHeaders });
          }
        );
      } catch {}

      loginWin = new BrowserWindow({
        width: 500,
        height: 700,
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
      loginWin.webContents.on('did-finish-load', () => {
        tryFinalize();
      });
      loginWin.on('closed', () => {
        done({ ok: false, error: 'Login window closed.' });
      });

      pollTimer = setInterval(() => {
        tryFinalize();
      }, 1500);

      loginWin.loadURL(SPOTIFY_LOGIN_URL);
    });

    return this._connectPromise;
  }

  async getPlaylists() {
    const data = await this._api('/me/playlists?limit=50');
    return (data?.items || []).filter(Boolean).map(p => ({
      id: p.id,
      name: p.name,
      tracksTotal: p.tracks?.total || 0,
      cover: p.images?.[0]?.url || '',
      url: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`
    }));
  }

  async getPlaylistTracks(playlistId) {
    const data = await this._api(`/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`);
    return (data?.items || [])
      .map(it => it?.track)
      .filter(t => t && t.name)
      .map(t => ({
        title: t.name,
        artist: (t.artists || []).map(a => a.name).join(', ')
      }));
  }

  async getTopTracks() {
    const data = await this._api('/me/top/tracks?limit=20&time_range=short_term');
    return (data?.items || [])
      .filter(t => t && t.name)
      .map(t => ({
        title: t.name,
        artist: (t.artists || []).map(a => a.name).join(', ')
      }));
  }
}
