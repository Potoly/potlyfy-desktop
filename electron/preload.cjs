const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('potlyfy', {
  isLoggedIn: () => ipcRenderer.invoke('potlyfy:auth-status'),
  getAccountInfo: (force = false) => ipcRenderer.invoke('potlyfy:account-info', force),
  openLogin: () => ipcRenderer.invoke('potlyfy:open-login'),
  logout: () => ipcRenderer.invoke('potlyfy:logout'),
  getHome: (force = false) => ipcRenderer.invoke('potlyfy:home', force),
  getExplore: (force = false) => ipcRenderer.invoke('potlyfy:explore', force),
  getLibraryPlaylists: (force = false) => ipcRenderer.invoke('potlyfy:playlists', force),
  getLibrary: (force = false) => ipcRenderer.invoke('potlyfy:library', force),
  getCollection: (browseId, force = false) => ipcRenderer.invoke('potlyfy:collection', browseId, force),
  search: (query, filter = 'all') => ipcRenderer.invoke('potlyfy:search', query, filter),
  getSearchSuggestions: (query) => ipcRenderer.invoke('potlyfy:search-suggestions', query),
  getStream: (videoId, force = false, quality = 'high', preferMuxed = false) => ipcRenderer.invoke('potlyfy:stream', videoId, force, quality, preferMuxed),
  prefetchStream: (videoId, quality = 'high') => ipcRenderer.invoke('potlyfy:prefetch-stream', videoId, quality),
  getUpNext: (videoId) => ipcRenderer.invoke('potlyfy:upnext', videoId),
  getRelated: (videoId) => ipcRenderer.invoke('potlyfy:related', videoId),
  getLyrics: (videoId) => ipcRenderer.invoke('potlyfy:lyrics', videoId),
  getSyncedLyrics: (meta) => ipcRenderer.invoke('potlyfy:synced-lyrics', meta),
  rateSong: (videoId, like = true) => ipcRenderer.invoke('potlyfy:rate-song', videoId, like),
  getNotifications: (force = false) => ipcRenderer.invoke('potlyfy:notifications', force),
  editPlaylist: (playlistId, patch) => ipcRenderer.invoke('potlyfy:edit-playlist', playlistId, patch),
  getHistory: (force = false) => ipcRenderer.invoke('potlyfy:history', force),
  checkUpdates: () => ipcRenderer.invoke('potlyfy:check-updates'),
  installUpdate: (installerUrl) => ipcRenderer.invoke('potlyfy:install-update', installerUrl),
  onUpdateProgress: (cb) => {
    const fn = (_, payload) => cb(payload);
    ipcRenderer.on('potlyfy:update-progress', fn);
    return () => ipcRenderer.removeListener('potlyfy:update-progress', fn);
  },
  openExternal: (url) => ipcRenderer.invoke('potlyfy:open-external', url),
  logEvent: (level, scope, message) => ipcRenderer.invoke('potlyfy:log-event', level, scope, message),
  getDiagReport: () => ipcRenderer.invoke('potlyfy:get-diag-report'),
  openLogFolder: () => ipcRenderer.invoke('potlyfy:open-log-folder'),
  reportIssue: (summary) => ipcRenderer.invoke('potlyfy:report-issue', summary),
  importSpotifyPlaylist: (url) => ipcRenderer.invoke('potlyfy:import-spotify', url),
  createPlaylist: (title, videoIds = [], desc = '') => ipcRenderer.invoke('potlyfy:create-playlist', title, videoIds, desc),
  spotifyStatus: () => ipcRenderer.invoke('potlyfy:spotify-status'),
  spotifySetClientId: (id) => ipcRenderer.invoke('potlyfy:spotify-set-client-id', id),
  spotifyConnect: () => ipcRenderer.invoke('potlyfy:spotify-connect'),
  spotifyConnectPkce: () => ipcRenderer.invoke('potlyfy:spotify-connect-pkce'),
  spotifyDisconnect: () => ipcRenderer.invoke('potlyfy:spotify-disconnect'),
  spotifyPlaylists: () => ipcRenderer.invoke('potlyfy:spotify-playlists'),
  spotifyImportById: (id, name) => ipcRenderer.invoke('potlyfy:spotify-import-by-id', id, name),
  spotifyTopSeeds: () => ipcRenderer.invoke('potlyfy:spotify-top-seeds'),
  downloadTrack: (track, quality = 'high') => ipcRenderer.invoke('potlyfy:download-track', track, quality),
  onDownloadProgress: (cb) => {
    const fn = (_, payload) => cb(payload);
    ipcRenderer.on('potlyfy:download-progress', fn);
    return () => ipcRenderer.removeListener('potlyfy:download-progress', fn);
  },
  getDownloadDir: () => ipcRenderer.invoke('potlyfy:get-download-dir'),
  chooseDownloadDir: () => ipcRenderer.invoke('potlyfy:choose-download-dir'),
  openDownloadsFolder: () => ipcRenderer.invoke('potlyfy:open-downloads-folder'),
  openDownloadFile: (filePath) => ipcRenderer.invoke('potlyfy:open-download-file', filePath),
  fetchArtDataUrl: (url, size = 64) => ipcRenderer.invoke('potlyfy:fetch-art', url, size),
  clearCache: () => ipcRenderer.invoke('potlyfy:clear-cache')
});
