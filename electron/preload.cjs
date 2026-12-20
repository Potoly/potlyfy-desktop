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
  getStream: (videoId, force = false, quality = 'high') => ipcRenderer.invoke('potlyfy:stream', videoId, force, quality),
  prefetchStream: (videoId, quality = 'high') => ipcRenderer.invoke('potlyfy:prefetch-stream', videoId, quality),
  getUpNext: (videoId) => ipcRenderer.invoke('potlyfy:upnext', videoId),
  getRelated: (videoId) => ipcRenderer.invoke('potlyfy:related', videoId),
  getLyrics: (videoId) => ipcRenderer.invoke('potlyfy:lyrics', videoId),
  getSyncedLyrics: (meta) => ipcRenderer.invoke('potlyfy:synced-lyrics', meta),
  rateSong: (videoId, like = true) => ipcRenderer.invoke('potlyfy:rate-song', videoId, like),
  getNotifications: (force = false) => ipcRenderer.invoke('potlyfy:notifications', force),
  editPlaylist: (playlistId, patch) => ipcRenderer.invoke('potlyfy:edit-playlist', playlistId, patch),
  getHistory: (force = false) => ipcRenderer.invoke('potlyfy:history', force),
  fetchArtDataUrl: (url) => ipcRenderer.invoke('potlyfy:fetch-art', url),
  clearCache: () => ipcRenderer.invoke('potlyfy:clear-cache')
});
