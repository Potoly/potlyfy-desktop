export interface ArtistLink {
  name: string;
  browseId?: string;
}

export interface Track {
  videoId: string;
  title: string;
  artists: string;
  artistLinks?: ArtistLink[];
  album?: string;
  albumBrowseId?: string;
  duration?: string;
  durationSec?: number;
  cover: string;
}

export type CardItemType = 'song' | 'video' | 'album' | 'playlist' | 'artist';

export interface CardItem {
  id: string;
  type: CardItemType;
  title: string;
  subtitle?: string;
  cover: string;
  authorAvatar?: string;
  videoId?: string;
  browseId?: string;
}

export interface Shelf {
  title: string;
  items: CardItem[];
  isCommunity?: boolean;
  moreBrowseId?: string;
}

export interface SidebarPlaylist {
  id: string;
  browseId: string;
  title: string;
  subtitle?: string;
  cover: string;
  isLiked?: boolean;
}

export interface CollectionSection {
  title: string;
  kind: 'tracks' | 'cards';
  tracks?: Track[];
  items?: CardItem[];
  moreBrowseId?: string;
}

export interface CollectionData {
  id: string;
  type: 'playlist' | 'album' | 'artist';
  title: string;
  subtitle?: string;
  description?: string;
  cover: string;
  tracks: Track[];
  sections?: CollectionSection[];
}

export type SearchFilter = 'all' | 'song' | 'video' | 'album' | 'playlist' | 'artist';

export interface SearchData {
  songs: Track[];
  albums: CardItem[];
  playlists: CardItem[];
  artists: CardItem[];
}

export interface SearchSuggestion {
  text: string;
}

export interface RelatedData {
  tracks: Track[];
  shelves: Shelf[];
  description?: string;
}

export interface LibraryData {
  loggedIn: boolean;
  playlists: SidebarPlaylist[];
  albums: CardItem[];
  artists: CardItem[];
  songs: Track[];
}

export interface StreamData {
  videoId: string;
  audioUrl: string;
  videoUrl?: string;
}

export type PotlyfyTheme = 'dark-frosted' | 'matte-black';
export type MiniPlayerPreset = 'default' | 'crystal' | 'dark-panel';

export interface AppearanceSettings {
  dynamic: boolean;
  light: number;
  blur: number;
  opacity: number;
  wave: number;
  fps: number;
  theme?: PotlyfyTheme;
  miniPreset?: MiniPlayerPreset;
  miniHeight?: number;
  miniRadius?: number;
  miniMargin?: number;
  glassBorder?: number;
  glassGlow?: number;
}

export type AudioQuality = 'auto' | 'high' | 'normal' | 'low';
export type QueuePlayMode = 'all' | 'single';
export type QueueAddMode = 'end' | 'next';

export interface PlayerSettings {
  audioQuality: AudioQuality;
  normalizeVolume: boolean;
  crossfadeSec: number;
  playbackRate: number;
  autoplay: boolean;
  queuePlayMode: QueuePlayMode;
  queueAddMode: QueueAddMode;
  preventDuplicates: boolean;
  notifications: boolean;
  inlineLyrics: boolean;
  showPerfHud?: boolean;
  language?: 'en' | 'pt';
}

export interface AccountInfo {
  loggedIn: boolean;
  name: string;
  handle?: string;
  email?: string;
  avatar: string;
}

export interface HistoryEntry {
  track: Track;
  playedAt: number;
}

export interface DiagnosticLog {
  ts: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsMeta {
  title?: string;
  artists?: string;
  durationSec?: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  time: string;
  cover: string;
  videoId?: string;
  browseId?: string;
  isUnread?: boolean;
}

export interface PotlyfyAPI {
  isLoggedIn: () => Promise<boolean>;
  getAccountInfo?: (force?: boolean) => Promise<AccountInfo>;
  openLogin: () => Promise<boolean>;
  logout: () => Promise<boolean>;
  getHome: (force?: boolean) => Promise<{ data: { shelves: Shelf[] }; fromCache: boolean }>;
  getExplore: (force?: boolean) => Promise<{ data: { shelves: Shelf[] }; fromCache: boolean }>;
  getLibraryPlaylists: (force?: boolean) => Promise<{ data: { loggedIn: boolean; playlists: SidebarPlaylist[] }; fromCache: boolean }>;
  getLibrary: (force?: boolean) => Promise<{ data: LibraryData; fromCache: boolean }>;
  getCollection: (browseId: string, force?: boolean) => Promise<{ data: CollectionData; fromCache: boolean }>;
  search: (query: string, filter?: SearchFilter) => Promise<{ data: SearchData; fromCache: boolean }>;
  getSearchSuggestions: (query: string) => Promise<{ suggestions: SearchSuggestion[] }>;
  getStream: (videoId: string, force?: boolean, quality?: AudioQuality, preferMuxed?: boolean) => Promise<StreamData>;
  prefetchStream: (videoId: string, quality?: AudioQuality) => Promise<boolean>;
  getUpNext: (videoId: string) => Promise<{ data: { tracks: Track[] }; fromCache: boolean }>;
  getRelated: (videoId: string) => Promise<{ data: RelatedData; fromCache: boolean }>;
  getLyrics: (videoId: string) => Promise<{ data: { text: string; footer: string }; fromCache: boolean }>;
  getSyncedLyrics?: (
    meta: LyricsMeta
  ) => Promise<{ synced: SyncedLyricLine[]; plain: string; footer: string }>;
  rateSong?: (videoId: string, like?: boolean) => Promise<{ ok: boolean; liked: boolean; synced: boolean }>;
  getNotifications?: (force?: boolean) => Promise<{ loggedIn: boolean; items: NotificationItem[] }>;
  editPlaylist?: (
    playlistId: string,
    patch: { title?: string; description?: string; addVideoIds?: string[] }
  ) => Promise<{ ok: boolean; error?: string }>;
  getHistory?: (force?: boolean) => Promise<{ loggedIn: boolean; tracks: Track[] }>;
  checkUpdates?: () => Promise<{
    ok: boolean;
    currentVersion: string;
    latestVersion: string;
    hasUpdate: boolean;
    url: string;
    installerUrl?: string;
    sizeBytes?: number;
  }>;
  installUpdate?: (installerUrl: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateProgress?: (cb: (payload: { stage: 'downloading' | 'installing'; received: number; total: number; pct: number }) => void) => () => void;
  openExternal?: (url: string) => Promise<boolean>;
  logEvent?: (level: 'info' | 'warn' | 'error', scope: string, message: string) => Promise<boolean>;
  getDiagReport?: () => Promise<string>;
  openLogFolder?: () => Promise<boolean>;
  reportIssue?: (summary?: string) => Promise<boolean>;
  importSpotifyPlaylist?: (url: string) => Promise<{
    ok: boolean;
    title?: string;
    totalSpotify?: number;
    tracks?: Track[];
    error?: string;
  }>;
  createPlaylist?: (title: string, videoIds?: string[], desc?: string) => Promise<{ ok: boolean; playlistId?: string; browseId?: string; error?: string }>;
  spotifyStatus?: () => Promise<{ connected: boolean; clientId: string; redirectUri: string; authMode?: string; profile: { id: string; name: string; avatar: string } | null }>;
  spotifySetClientId?: (id: string) => Promise<{ ok: boolean; clientId: string }>;
  spotifyConnect?: () => Promise<{ ok: boolean; profile?: { id: string; name: string; avatar: string } | null; error?: string }>;
  spotifyConnectPkce?: () => Promise<{ ok: boolean; profile?: { id: string; name: string; avatar: string } | null; error?: string }>;
  spotifyDisconnect?: () => Promise<{ ok: boolean }>;
  spotifyPlaylists?: () => Promise<{ ok: boolean; playlists?: { id: string; name: string; tracksTotal: number; cover: string; url: string }[]; error?: string }>;
  spotifyImportById?: (id: string, name: string) => Promise<{ ok: boolean; title?: string; totalSpotify?: number; tracks?: Track[]; error?: string }>;
  spotifyTopSeeds?: () => Promise<{ ok: boolean; tracks: Track[] }>;
  downloadTrack?: (
    track: Pick<Track, 'videoId' | 'title' | 'artists' | 'cover'>,
    quality?: AudioQuality
  ) => Promise<{
    ok: boolean;
    filePath?: string;
    fileName?: string;
    dir?: string;
    alreadyExists?: boolean;
    error?: string;
  }>;
  onDownloadProgress?: (
    cb: (payload: {
      videoId: string;
      pct: number;
      received: number;
      total: number;
      status: 'downloading' | 'done' | 'error';
      filePath?: string;
      error?: string;
    }) => void
  ) => () => void;
  getDownloadDir?: () => Promise<{ dir: string }>;
  chooseDownloadDir?: () => Promise<{ ok: boolean; canceled?: boolean; dir: string }>;
  openDownloadsFolder?: () => Promise<boolean>;
  openDownloadFile?: (filePath: string) => Promise<boolean>;
  fetchArtDataUrl: (url: string, size?: number) => Promise<string | null>;
  clearCache: () => Promise<boolean>;
}

declare global {
  interface Window {
    potlyfy: PotlyfyAPI;
  }
}
