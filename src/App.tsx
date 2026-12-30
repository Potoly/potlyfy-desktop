import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Copy,
  Disc3,
  Download,
  GripVertical,
  Heart,
  Home,
  Library,
  ListEnd,
  ListPlus,
  ListStart,
  Loader2,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  MoreVertical,
  Music2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  User,
  X
} from 'lucide-react';
import type {
  AccountInfo,
  AppearanceSettings,
  CardItem,
  CollectionData,
  DiagnosticLog,
  HistoryEntry,
  LibraryData,
  NotificationItem,
  PlayerSettings,
  RelatedData,
  SearchData,
  SearchFilter,
  SearchSuggestion,
  Shelf,
  SidebarPlaylist,
  Track
} from './types';
import { applyCoverColors } from './utils/colors';
import {
  clearQueue,
  computeNextIndex,
  computePrevIndex,
  createRequestTracker,
  moveQueueItem,
  pctToGain,
  removeQueueItem,
  type RepeatMode
} from './utils/playerState';
import { LiquidWave } from './components/LiquidWave';
import { VerticalVolume } from './components/VerticalVolume';
import { DEFAULT_APPEARANCE } from './components/AppearanceModal';
import { getStrings } from './i18n';
import { SpotifyLyrics } from './components/SpotifyLyrics';
import { FullscreenPlayer } from './components/FullscreenPlayer';
import { CoverImage } from './components/CoverImage';
import { audioNormalizer, computeCrossfadeEnvelope } from './utils/audioEngine';
import {
  DEFAULT_PLAYER_SETTINGS,
  SettingsModal,
  type SettingsTabId
} from './components/SettingsModal';

const APPEARANCE_KEY = 'potlyfy.native.appearance.v1';
const SETTINGS_KEY = 'potlyfy.native.settings.v1';
const LIKED_KEY = 'potlyfy.native.liked.v1';
const VOL_KEY = 'potlyfy.native.vol.v1';
const GUIDE_KEY = 'potlyfy.native.guideW.v1';

type MainView = 'home' | 'explore' | 'library' | 'collection' | 'search';
type ErrorRegion = 'home' | 'explore' | 'library' | 'collection' | 'search' | 'stream';

interface NavEntry {
  view: MainView;
  browseId: string;
}

const SEARCH_FILTER_OPTIONS: { id: SearchFilter; label: string }[] = [
  { id: 'all', label: 'Tudo' },
  { id: 'song', label: 'Músicas' },
  { id: 'album', label: 'Álbuns' },
  { id: 'playlist', label: 'Playlists' },
  { id: 'artist', label: 'Artistas' }
];

function getScrollKey(view: MainView, browseId: string): string {
  return view === 'collection' ? `collection:${browseId}` : view;
}

export function App() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [view, setView] = useState<MainView>('home');
  const [expanded, setExpanded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [miniPipDismissed, setMiniPipDismissed] = useState(false);
  const [miniPipAspect, setMiniPipAspect] = useState<number | null>(null);
  const [miniPipIsStaticCover, setMiniPipIsStaticCover] = useState(false);
  const [mediaView, setMediaView] = useState<'cover' | 'clip'>('cover');
  const [sideTab, setSideTab] = useState<'queue' | 'lyrics' | 'related'>('queue');

  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [exploreShelves, setExploreShelves] = useState<Shelf[]>([]);
  const [playlists, setPlaylists] = useState<SidebarPlaylist[]>([]);
  const [libraryData, setLibraryData] = useState<LibraryData | null>(null);
  const [homeArtists, setHomeArtists] = useState<CardItem[]>([]);
  const [forYouTracks, setForYouTracks] = useState<Track[]>([]);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<
    { id: string; name: string; tracksTotal: number; cover: string; url: string }[]
  >([]);
  const [spotifyTopTracks, setSpotifyTopTracks] = useState<Track[]>([]);
  const [spotifySeedsVersion, setSpotifySeedsVersion] = useState(0);
  const [playlistSuggestions, setPlaylistSuggestions] = useState<Track[]>([]);
  const [loadingPlSuggestions, setLoadingPlSuggestions] = useState(false);
  const [editPlOpen, setEditPlOpen] = useState(false);
  const [editPlTitle, setEditPlTitle] = useState('');
  const [editPlDesc, setEditPlDesc] = useState('');
  const [editPlSaving, setEditPlSaving] = useState(false);
  const [editPlError, setEditPlError] = useState<string | null>(null);
  const [activeBrowseId, setActiveBrowseId] = useState<string>('');
  const [collection, setCollection] = useState<CollectionData | null>(null);
  const [artistShowAll, setArtistShowAll] = useState(false);
  const [navHistory, setNavHistory] = useState<NavEntry[]>([]);
  const [loadingPage, setLoadingPage] = useState(false);
  const [lastLoadMs, setLastLoadMs] = useState<number | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [submittedSearchQuery, setSubmittedSearchQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<SearchFilter>('all');
  const [searchData, setSearchData] = useState<SearchData | null>(null);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [playing, setPlaying] = useState(false);
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [streamUrls, setStreamUrls] = useState<{ audioUrl: string; videoUrl?: string } | null>(null);
  const [lyrics, setLyrics] = useState<{
    videoId?: string;
    text: string;
    footer: string;
    synced?: { timeSec: number; text: string }[];
  }>({ text: '', footer: '', synced: [] });
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [relatedData, setRelatedData] = useState<RelatedData | null>(null);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const [relatedError, setRelatedError] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<ErrorRegion, string | null>>({
    home: null,
    explore: null,
    library: null,
    collection: null,
    search: null,
    stream: null
  });

  const [volumePct, setVolumePct] = useState<number>(() => {
    const saved = Number(localStorage.getItem(VOL_KEY));
    return Number.isFinite(saved) ? Math.max(0, Math.min(100, Math.round(saved))) : 35;
  });
  const [muted, setMuted] = useState(false);

  const [guideWidth, setGuideWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem(GUIDE_KEY));
    return Number.isFinite(saved) ? Math.max(220, Math.min(420, saved)) : 272;
  });

  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('library');
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => {
    try {
      return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}') };
    } catch {
      return DEFAULT_APPEARANCE;
    }
  });
  const [playerSettings, setPlayerSettings] = useState<PlayerSettings>(() => {
    try {
      return {
        ...DEFAULT_PLAYER_SETTINGS,
        ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
      };
    } catch {
      return DEFAULT_PLAYER_SETTINGS;
    }
  });
  const tr = useMemo(() => getStrings(playerSettings.language), [playerSettings.language]);
  const [account, setAccount] = useState<AccountInfo>({
    loggedIn: false,
    name: '',
    handle: '',
    email: '',
    avatar: ''
  });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [addPlMenuOpen, setAddPlMenuOpen] = useState(false);
  const addPlMenuRef = useRef<HTMLDivElement | null>(null);
  const [addPlFeedback, setAddPlFeedback] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifItems, setNotifItems] = useState<NotificationItem[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifSeenIds, setNotifSeenIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('potlyfy.native.notifSeen.v1') || '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });
  const notifMenuRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    undoLabel?: string;
    onUndo?: () => void;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [trackMenuKey, setTrackMenuKey] = useState<string | null>(null);
  const [trackMenuPlOpen, setTrackMenuPlOpen] = useState(false);
  const trackMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedTracks, setSelectedTracks] = useState<Record<string, Track>>({});
  const [selPlOpen, setSelPlOpen] = useState(false);
  const lastSelectedRef = useRef<{ listKey: string; index: number } | null>(null);
  const [downloads, setDownloads] = useState<
    Record<string, { status: 'downloading' | 'done' | 'error'; pct: number; filePath?: string }>
  >({});
  const [communityExpanded, setCommunityExpanded] = useState(false);
  const communityCarouselRef = useRef<HTMLDivElement | null>(null);
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const autoArtRefreshAtRef = useRef<Record<string, number>>({});
  const autoArtRefreshTimerRef = useRef<number | null>(null);
  const selectedList = useMemo(() => Object.values(selectedTracks), [selectedTracks]);

  const toggleSelectTrack = useCallback(
    (track: Track, idx?: number, list?: Track[], listKey?: string, shiftKey = false) => {
      if (
        shiftKey &&
        typeof idx === 'number' &&
        list &&
        listKey &&
        lastSelectedRef.current?.listKey === listKey
      ) {
        const start = Math.min(lastSelectedRef.current.index, idx);
        const end = Math.max(lastSelectedRef.current.index, idx);
        setSelectedTracks(prev => {
          const next = { ...prev };
          for (let k = start; k <= end; k++) {
            const item = list[k];
            if (item?.videoId) next[item.videoId] = item;
          }
          return next;
        });
        lastSelectedRef.current = { listKey, index: idx };
        return;
      }
      setSelectedTracks(prev => {
        const next = { ...prev };
        if (next[track.videoId]) delete next[track.videoId];
        else next[track.videoId] = track;
        return next;
      });
      if (typeof idx === 'number' && listKey) {
        lastSelectedRef.current = { listKey, index: idx };
      }
    },
    []
  );

  const clearSelection = useCallback(() => {
    setSelectedTracks({});
    setSelPlOpen(false);
    lastSelectedRef.current = null;
  }, []);

  const showToast = useCallback(
    (message: string, opts?: { undoLabel?: string; onUndo?: () => void; durationMs?: number }) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ message, undoLabel: opts?.undoLabel, onUndo: opts?.onUndo });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, opts?.durationMs ?? 5000);
    },
    []
  );
  const [likedIds, setLikedIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LIKED_KEY) || '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });
  const [logs, setLogs] = useState<DiagnosticLog[]>([]);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [dragQueueIdx, setDragQueueIdx] = useState<number | null>(null);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);
  const [accentRgb, setAccentRgb] = useState<[number, number, number]>([215, 85, 55]);
  const [fallbackRect, setFallbackRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);

  const pushLog = useCallback((level: DiagnosticLog['level'], message: string) => {
    setLogs(prev => [...prev.slice(-79), { ts: Date.now(), level, message }]);
    window.potlyfy.logEvent?.(level, 'renderer', message).catch?.(() => {});
  }, []);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const miniPipVideoRef = useRef<HTMLVideoElement | null>(null);
  const miniPipClickTimerRef = useRef<number | null>(null);
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const fallbackSlotRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLFormElement | null>(null);

  const trackerRef = useRef(createRequestTracker());
  const muxedRetryVideoIdRef = useRef<string | null>(null);
  const pendingSeekCleanupRef = useRef<(() => void) | null>(null);
  const queueEpochRef = useRef(0);
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const unplayedShuffleRef = useRef<number[]>([]);
  const crossfadeFiredRef = useRef<string | null>(null);
  const fadeInStartedAtRef = useRef<number | null>(null);
  const crossfadeMultRef = useRef<number>(1);

  const currentTrack = queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;

  const isFallbackMuxedMode = Boolean(
    streamUrls?.videoUrl && streamUrls.audioUrl === streamUrls.videoUrl
  );
  const isPrimaryDualMode = Boolean(
    streamUrls?.audioUrl && (!streamUrls.videoUrl || streamUrls.audioUrl !== streamUrls.videoUrl)
  );
  const hasVideo = Boolean(streamUrls?.videoUrl);
  const showFallbackVideo = Boolean(expanded && currentTrack && mediaView === 'clip' && isFallbackMuxedMode);
  const showPrimaryClipVideo = Boolean(expanded && currentTrack && mediaView === 'clip' && !isFallbackMuxedMode && hasVideo);
  const showMiniPipVideo = Boolean(
    !expanded &&
      currentTrack &&
      !isFallbackMuxedMode &&
      !miniPipDismissed &&
      !miniPipIsStaticCover &&
      streamUrls?.videoUrl &&
      streamUrls.videoUrl !== streamUrls.audioUrl
  );

  // Reset static-cover detection per track, but keep miniPipDismissed sticky across Next/Prev/auto-advance
  useEffect(() => {
    setMiniPipAspect(null);
    setMiniPipIsStaticCover(false);
  }, [currentTrack?.videoId]);

  useEffect(() => {
    const v = miniPipVideoRef.current;
    const a = audioRef.current;
    if (!v || !a || !showMiniPipVideo) return;
    v.muted = true;
    if (Math.abs(v.currentTime - a.currentTime) > 0.4 && a.readyState >= 1) {
      try {
        v.currentTime = a.currentTime;
      } catch {}
    }
    if (playing) {
      if (v.paused) v.play().catch(() => {});
    } else if (!v.paused) {
      v.pause();
    }
  }, [playing, showMiniPipVideo, streamUrls]);

  // Refs for stable callbacks inside DOM/MediaSession/event listeners
  const currentTrackVideoIdRef = useRef<string | null>(null);
  currentTrackVideoIdRef.current = currentTrack?.videoId ?? null;
  const streamUrlsRef = useRef(streamUrls);
  streamUrlsRef.current = streamUrls;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const mediaViewRef = useRef(mediaView);
  mediaViewRef.current = mediaView;
  const isFallbackRef = useRef(isFallbackMuxedMode);
  isFallbackRef.current = isFallbackMuxedMode;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const durationRef = useRef(duration);
  durationRef.current = duration;

  const setRegionError = useCallback((region: ErrorRegion, message: string | null) => {
    setErrors(prev => (prev[region] === message ? prev : { ...prev, [region]: message }));
  }, []);

  const saveCurrentScroll = useCallback(() => {
    if (!mainRef.current) return;
    if (expandedRef.current) return;
    scrollPositionsRef.current[getScrollKey(view, activeBrowseId)] = mainRef.current.scrollTop;
  }, [view, activeBrowseId]);

  const getMasterMediaEl = useCallback((): HTMLMediaElement | null => {
    return isFallbackRef.current ? fallbackVideoRef.current : audioRef.current;
  }, []);

  const getLiveCurrentTime = useCallback((): number => {
    const el = getMasterMediaEl();
    if (el && Number.isFinite(el.currentTime)) return el.currentTime;
    return currentTimeRef.current;
  }, [getMasterMediaEl]);

  // Listen to real-time local track download progress from Electron main process
  useEffect(() => {
    const unsub = window.potlyfy.onDownloadProgress?.(payload => {
      if (!payload?.videoId) return;
      setDownloads(prev => ({
        ...prev,
        [payload.videoId]: {
          status: payload.status,
          pct: payload.pct,
          filePath: payload.filePath ?? prev[payload.videoId]?.filePath
        }
      }));
    });
    return () => {
      unsub?.();
    };
  }, []);

  const handleDownloadTrack = useCallback(
    async (track: Track) => {
      if (!track?.videoId) return;
      const existing = downloads[track.videoId];
      if (existing?.status === 'downloading') return;
      if (existing?.status === 'done' && existing.filePath) {
        window.potlyfy.openDownloadFile?.(existing.filePath).catch?.(() => {});
        return;
      }
      if (typeof window.potlyfy.downloadTrack !== 'function') {
        showToast(
          playerSettings.language === 'pt'
            ? 'Download local indisponível neste ambiente.'
            : 'Local download unavailable in this environment.'
        );
        return;
      }
      setDownloads(prev => ({
        ...prev,
        [track.videoId]: { status: 'downloading', pct: 0 }
      }));
      pushLog('info', `Baixando: ${track.title}`);
      try {
        const res = await window.potlyfy.downloadTrack(
          {
            videoId: track.videoId,
            title: track.title,
            artists: track.artists,
            cover: track.cover
          },
          playerSettings.audioQuality || 'high'
        );
        if (res?.ok) {
          setDownloads(prev => ({
            ...prev,
            [track.videoId]: { status: 'done', pct: 100, filePath: res.filePath }
          }));
          showToast(
            playerSettings.language === 'pt'
              ? `${res.alreadyExists ? 'Já baixada' : 'Baixada'}: ${track.title}`
              : `${res.alreadyExists ? 'Already saved' : 'Downloaded'}: ${track.title}`,
            {
              undoLabel: tr.openFolder,
              onUndo: () => {
                if (res.filePath) {
                  window.potlyfy.openDownloadFile?.(res.filePath).catch?.(() => {});
                } else {
                  window.potlyfy.openDownloadsFolder?.().catch?.(() => {});
                }
              }
            }
          );
        } else {
          setDownloads(prev => ({
            ...prev,
            [track.videoId]: { status: 'error', pct: 0 }
          }));
          showToast(
            res?.error ||
              (playerSettings.language === 'pt'
                ? 'Não foi possível baixar esta música.'
                : 'Could not download this track.')
          );
        }
      } catch (err) {
        setDownloads(prev => ({
          ...prev,
          [track.videoId]: { status: 'error', pct: 0 }
        }));
        showToast(
          err instanceof Error
            ? err.message
            : playerSettings.language === 'pt'
              ? 'Erro ao baixar música.'
              : 'Error downloading track.'
        );
      }
    },
    [downloads, playerSettings.audioQuality, playerSettings.language, pushLog, showToast, tr.openFolder]
  );

  const handleBatchDownload = useCallback(
    async (tracks: Track[]) => {
      if (!tracks.length) return;
      if (typeof window.potlyfy.downloadTrack !== 'function') return;
      showToast(
        playerSettings.language === 'pt'
          ? `Baixando ${tracks.length} faixa(s)...`
          : `Downloading ${tracks.length} track(s)...`
      );
      let okCount = 0;
      for (const track of tracks) {
        setDownloads(prev => ({
          ...prev,
          [track.videoId]: { status: 'downloading', pct: 0 }
        }));
        try {
          const res = await window.potlyfy.downloadTrack(
            {
              videoId: track.videoId,
              title: track.title,
              artists: track.artists,
              cover: track.cover
            },
            playerSettings.audioQuality || 'high'
          );
          if (res?.ok) {
            okCount++;
            setDownloads(prev => ({
              ...prev,
              [track.videoId]: { status: 'done', pct: 100, filePath: res.filePath }
            }));
          } else {
            setDownloads(prev => ({
              ...prev,
              [track.videoId]: { status: 'error', pct: 0 }
            }));
          }
        } catch {
          setDownloads(prev => ({
            ...prev,
            [track.videoId]: { status: 'error', pct: 0 }
          }));
        }
      }
      showToast(
        playerSettings.language === 'pt'
          ? `${okCount}/${tracks.length} faixa(s) salva(s) no aparelho.`
          : `${okCount}/${tracks.length} track(s) saved to device.`,
        okCount > 0
          ? {
              undoLabel: tr.openFolder,
              onUndo: () => {
                window.potlyfy.openDownloadsFolder?.().catch?.(() => {});
              }
            }
          : undefined
      );
    },
    [playerSettings.audioQuality, playerSettings.language, showToast, tr.openFolder]
  );

  // Apply appearance CSS vars & theme
  useEffect(() => {
    const r = document.documentElement;
    r.style.setProperty('--potly-light', String(appearance.light));
    r.style.setProperty('--potly-blur', `${appearance.blur}px`);
    r.style.setProperty('--potly-opacity', String(appearance.opacity));
    r.style.setProperty('--potly-mini-height', `${appearance.miniHeight ?? 74}px`);
    r.style.setProperty('--potly-mini-radius', `${appearance.miniRadius ?? 24}px`);
    r.style.setProperty('--potly-mini-margin', `${appearance.miniMargin ?? 12}px`);
    r.style.setProperty('--potly-glass-border', `${(appearance.glassBorder ?? 12) / 100}`);
    r.style.setProperty('--potly-glass-glow', `${(appearance.glassGlow ?? 32) / 100}`);
    r.dataset.theme = appearance.theme === 'matte-black' ? 'matte-black' : 'dark-frosted';
    try {
      localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance));
    } catch {}
  }, [appearance]);

  // Persist player settings
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(playerSettings));
    } catch {}
  }, [playerSettings]);

  // Sync playback rate
  useEffect(() => {
    const rate = Math.max(0.5, Math.min(2, playerSettings.playbackRate || 1));
    if (audioRef.current) audioRef.current.playbackRate = rate;
    if (fallbackVideoRef.current) fallbackVideoRef.current.playbackRate = rate;
  }, [playerSettings.playbackRate, streamUrls]);

  // Load Google account info when logged in
  useEffect(() => {
    if (!loggedIn) {
      setAccount({ loggedIn: false, name: '', handle: '', email: '', avatar: '' });
      return;
    }
    let cancelled = false;
    window.potlyfy
      .getAccountInfo?.(false)
      .then(info => {
        if (!cancelled && info) setAccount({ ...info, loggedIn: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [loggedIn]);

  // Close account, notifications, add-to-playlist & track row menus on outside click
  useEffect(() => {
    if (!accountMenuOpen && !notifOpen && !addPlMenuOpen && !trackMenuKey) return;
    const onDown = (e: MouseEvent) => {
      if (accountMenuOpen && !accountMenuRef.current?.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
      if (notifOpen && !notifMenuRef.current?.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (addPlMenuOpen && !addPlMenuRef.current?.contains(e.target as Node)) {
        setAddPlMenuOpen(false);
      }
      if (trackMenuKey && !trackMenuRef.current?.contains(e.target as Node)) {
        setTrackMenuKey(null);
        setTrackMenuPlOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [accountMenuOpen, notifOpen, addPlMenuOpen, trackMenuKey]);

  const fetchNotifications = useCallback(
    async (force = false) => {
      if (!loggedIn) {
        setNotifItems([]);
        return;
      }
      setNotifLoading(true);
      try {
        const res = await window.potlyfy.getNotifications?.(force);
        if (res?.items) setNotifItems(res.items);
      } catch {
        // Silent fail — keeps previous list
      } finally {
        setNotifLoading(false);
      }
    },
    [loggedIn]
  );

  const syncYouTubeHistory = useCallback(
    async (force = false) => {
      if (!loggedIn) return;
      setHistoryLoading(true);
      try {
        const res = await window.potlyfy.getHistory?.(force);
        const ytTracks = res?.tracks || [];
        if (ytTracks.length) {
          setHistory(prev => {
            const seen = new Set(prev.map(h => h.track.videoId));
            const merged = [...prev];
            for (const t of ytTracks) {
              if (!seen.has(t.videoId)) {
                seen.add(t.videoId);
                merged.push({ track: t, playedAt: 0 });
              }
            }
            return merged.slice(0, 100);
          });
          pushLog('info', `Histórico sincronizado: ${ytTracks.length} música(s) do YouTube Music.`);
        }
      } catch {
        // Keep existing local history
      } finally {
        setHistoryLoading(false);
      }
    },
    [loggedIn, pushLog]
  );

  useEffect(() => {
    if (loggedIn) {
      fetchNotifications(false);
      syncYouTubeHistory(false);
    } else {
      setNotifItems([]);
      setHomeArtists([]);
    }
  }, [loggedIn, fetchNotifications, syncYouTubeHistory]);

  // Keep Home "Seus cantores" hydrated from libraryData or home shelves without triggering extra getLibrary on boot
  useEffect(() => {
    if (libraryData?.artists?.length) {
      setHomeArtists(libraryData.artists.slice(0, 12));
      return;
    }
    const fromHome: CardItem[] = [];
    const seen = new Set<string>();
    for (const s of shelves) {
      for (const it of s.items) {
        if (it.type === 'artist' && !seen.has(it.id)) {
          seen.add(it.id);
          fromHome.push(it);
        }
      }
    }
    if (fromHome.length) setHomeArtists(fromHome.slice(0, 12));
  }, [libraryData, shelves]);

  // Listen for Spotify seed & auth updates from SettingsModal
  useEffect(() => {
    const onSeedsUpdated = () => setSpotifySeedsVersion(v => v + 1);
    window.addEventListener('potlyfy:spotify-seeds-updated', onSeedsUpdated);
    return () => window.removeEventListener('potlyfy:spotify-seeds-updated', onSeedsUpdated);
  }, []);

  // Load connected Spotify playlists & top tracks directly into Potlyfy
  useEffect(() => {
    let mounted = true;
    const loadSpotify = async () => {
      const reqId = trackerRef.current.next('spotify');
      try {
        const st = await window.potlyfy.spotifyStatus?.();
        if (!mounted || !trackerRef.current.isCurrent('spotify', reqId)) return;
        if (!st?.connected) {
          setSpotifyPlaylists([]);
          setSpotifyTopTracks([]);
          try {
            localStorage.removeItem('potlyfy.native.spotifySeeds.v1');
            setSpotifySeedsVersion(v => v + 1);
          } catch {}
          return;
        }
        const [plsRes, topRes] = await Promise.all([
          window.potlyfy.spotifyPlaylists?.().catch(() => null),
          window.potlyfy.spotifyTopSeeds?.().catch(() => null)
        ]);
        if (!mounted || !trackerRef.current.isCurrent('spotify', reqId)) return;
        if (plsRes?.ok && Array.isArray(plsRes.playlists)) {
          setSpotifyPlaylists(plsRes.playlists);
        } else if (plsRes?.ok === false) {
          setSpotifyPlaylists([]);
        }
        if (topRes?.ok && Array.isArray(topRes.tracks) && topRes.tracks.length > 0) {
          setSpotifyTopTracks(topRes.tracks);
          try {
            const ex = JSON.parse(localStorage.getItem('potlyfy.native.spotifySeeds.v1') || '[]');
            const merged = Array.from(
              new Set([...topRes.tracks.map(t => t.videoId), ...(Array.isArray(ex) ? ex : [])])
            ).slice(0, 30);
            localStorage.setItem('potlyfy.native.spotifySeeds.v1', JSON.stringify(merged));
            setSpotifySeedsVersion(v => v + 1);
          } catch {}
        }
      } catch {}
    };
    loadSpotify();
    const onAuthChanged = () => loadSpotify();
    window.addEventListener('potlyfy:spotify-auth-changed', onAuthChanged);
    return () => {
      mounted = false;
      window.removeEventListener('potlyfy:spotify-auth-changed', onAuthChanged);
    };
  }, []);

  // Build personalized "Recommended for you" shelf from Spotify seeds, history, and likes
  useEffect(() => {
    let spotifySeeds: string[] = [];
    try {
      const raw = JSON.parse(localStorage.getItem('potlyfy.native.spotifySeeds.v1') || '[]');
      if (Array.isArray(raw)) spotifySeeds = raw.filter(id => typeof id === 'string' && id.length > 0);
    } catch {}
    const historySeeds = history.slice(0, 6).map(h => h.track?.videoId).filter(Boolean) as string[];
    const likedSeeds = Array.from(likedIds).slice(0, 4);
    const seedCandidates = Array.from(new Set([...spotifySeeds.slice(0, 4), ...historySeeds, ...likedSeeds]));
    const pickedSeeds = seedCandidates.slice(0, 2);
    if (!pickedSeeds.length) {
      setForYouTracks([]);
      return;
    }
    const seedSet = new Set(seedCandidates);
    let cancelled = false;
    Promise.allSettled(pickedSeeds.map(id => window.potlyfy.getRelated(id)))
      .then(results => {
        if (cancelled) return;
        const seen = new Set<string>();
        const merged: Track[] = [];
        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          const tracks = r.value?.data?.tracks || [];
          for (const track of tracks) {
            if (!track?.videoId || seen.has(track.videoId) || seedSet.has(track.videoId)) continue;
            seen.add(track.videoId);
            merged.push(track);
            if (merged.length >= 16) break;
          }
          if (merged.length >= 16) break;
        }
        setForYouTracks(merged);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [spotifySeedsVersion, history.length, history[0]?.track?.videoId, likedIds.size]);

  // Fetch suggested songs at the bottom of a playlist
  useEffect(() => {
    if (
      view !== 'collection' ||
      !collection ||
      collection.type !== 'playlist' ||
      collection.id.startsWith('spotify:pl:') ||
      !collection.tracks.length
    ) {
      setPlaylistSuggestions([]);
      return;
    }
    const existingIds = new Set(collection.tracks.map(t => t.videoId));
    const seed = collection.tracks[collection.tracks.length - 1];
    let cancelled = false;
    setLoadingPlSuggestions(true);
    window.potlyfy
      .getRelated(seed.videoId)
      .then(res => {
        if (cancelled) return;
        const recs = (res?.data?.tracks || []).filter(t => !existingIds.has(t.videoId)).slice(0, 10);
        setPlaylistSuggestions(recs);
      })
      .catch(() => {
        if (!cancelled) setPlaylistSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPlSuggestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, collection?.id, collection?.type, collection?.tracks?.length]);

  const handleAddTrackToCurrentPlaylist = useCallback(
    async (track: Track) => {
      if (!collection || collection.type !== 'playlist' || collection.id.startsWith('spotify:pl:')) return;
      try {
        const res = await window.potlyfy.editPlaylist?.(collection.id, {
          addVideoIds: [track.videoId]
        });
        if (res?.ok) {
          setCollection(prev =>
            prev && prev.id === collection.id
              ? { ...prev, tracks: [...prev.tracks, track] }
              : prev
          );
          setPlaylistSuggestions(prev => prev.filter(t => t.videoId !== track.videoId));
          pushLog('info', `Adicionada à playlist: ${track.title}`);
        } else {
          showToast(
            res?.error ||
              (playerSettings.language === 'pt'
                ? 'Não foi possível adicionar a faixa à playlist.'
                : 'Could not add track to playlist.')
          );
        }
      } catch {
        showToast(
          playerSettings.language === 'pt'
            ? 'Erro ao adicionar faixa à playlist.'
            : 'Error adding track to playlist.'
        );
      }
    },
    [collection, pushLog, showToast, playerSettings.language]
  );

  const handleSavePlaylistEdit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!collection || collection.type !== 'playlist') return;
      const nextTitle = editPlTitle.trim();
      if (!nextTitle) {
        setEditPlError('O nome da playlist não pode ficar vazio.');
        return;
      }
      setEditPlSaving(true);
      setEditPlError(null);
      const res = await window.potlyfy.editPlaylist?.(collection.id, {
        title: nextTitle,
        description: editPlDesc
      });
      setEditPlSaving(false);
      if (res?.ok) {
        setCollection(prev =>
          prev && prev.id === collection.id
            ? { ...prev, title: nextTitle, description: editPlDesc.trim() }
            : prev
        );
        setPlaylists(prev =>
          prev.map(p =>
            p.id === collection.id || p.browseId === activeBrowseId
              ? { ...p, title: nextTitle }
              : p
          )
        );
        setEditPlOpen(false);
        pushLog('info', `Playlist atualizada: ${nextTitle}`);
      } else {
        setEditPlError(res?.error || 'Não foi possível salvar as alterações.');
      }
    },
    [collection, editPlTitle, editPlDesc, activeBrowseId, pushLog]
  );

  const unreadNotifCount = notifItems.filter(n => n.isUnread && !notifSeenIds.has(n.id)).length;

  const markAllNotificationsRead = useCallback(() => {
    const next = new Set(notifSeenIds);
    notifItems.forEach(n => next.add(n.id));
    setNotifSeenIds(next);
    try {
      localStorage.setItem('potlyfy.native.notifSeen.v1', JSON.stringify(Array.from(next).slice(-120)));
    } catch {}
  }, [notifItems, notifSeenIds]);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepRemainingSec <= 0) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec(prev => {
        if (prev <= 1) {
          if (audioRef.current) audioRef.current.pause();
          if (fallbackVideoRef.current) fallbackVideoRef.current.pause();
          setPlaying(false);
          pushLog('info', 'Timer para pausar encerrado — reprodução pausada.');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepRemainingSec > 0, pushLog]);

  // Restore scrollTop whenever returning from collection or collapsing expanded view
  useLayoutEffect(() => {
    if ((expanded && currentTrackVideoIdRef.current) || loadingPage) return;
    const el = mainRef.current;
    if (!el) return;
    const saved = scrollPositionsRef.current[getScrollKey(view, activeBrowseId)] ?? 0;
    el.scrollTop = saved;
    const raf = requestAnimationFrame(() => {
      if (mainRef.current) {
        mainRef.current.scrollTop = saved;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [view, activeBrowseId, expanded, loadingPage]);

  // Sync volume perceptually to active media elements (respecting crossfade multiplier)
  useEffect(() => {
    const baseGain = muted ? 0 : pctToGain(volumePct);
    const effectiveGain = Math.max(0, Math.min(1, baseGain * crossfadeMultRef.current));
    const isMuted = muted || volumePct === 0;
    if (audioRef.current) {
      audioRef.current.muted = isMuted;
      audioRef.current.volume = effectiveGain;
    }
    if (fallbackVideoRef.current) {
      fallbackVideoRef.current.muted = isMuted;
      fallbackVideoRef.current.volume = effectiveGain;
    }
    if (videoRef.current) {
      videoRef.current.muted = true;
    }
    try {
      localStorage.setItem(VOL_KEY, String(volumePct));
    } catch {}
  }, [volumePct, muted, streamUrls, expanded, mediaView]);

  // P6: Web Audio API volume normalization (DynamicsCompressorNode)
  useEffect(() => {
    audioNormalizer.sync(audioRef.current, Boolean(playerSettings.normalizeVolume));
    audioNormalizer.sync(fallbackVideoRef.current, Boolean(playerSettings.normalizeVolume));
  }, [playerSettings.normalizeVolume, streamUrls, isFallbackMuxedMode]);

  useEffect(() => {
    if (playing && playerSettings.normalizeVolume) {
      audioNormalizer.resume(getMasterMediaEl());
    }
  }, [playing, playerSettings.normalizeVolume, getMasterMediaEl]);

  const handleCopyLink = useCallback(
    (url: string, key: string, toastMsg?: string) => {
      if (!url) return;
      navigator.clipboard?.writeText(url).catch(() => {});
      setCopiedLinkKey(key);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedLinkKey(prev => (prev === key ? null : prev));
        copiedTimerRef.current = null;
      }, 1800);
      showToast(toastMsg || tr.linkCopied);
    },
    [showToast, tr.linkCopied]
  );

  const getCollectionShareUrl = useCallback((col: CollectionData | null): string => {
    if (!col?.id) return '';
    if (col.id.startsWith('spotify:pl:')) {
      return `https://open.spotify.com/playlist/${col.id.slice('spotify:pl:'.length)}`;
    }
    if (col.type === 'artist') return `https://music.youtube.com/channel/${col.id}`;
    if (col.type === 'album') return `https://music.youtube.com/browse/${col.id}`;
    const listId = col.id.replace(/^VL/, '');
    return `https://music.youtube.com/playlist?list=${listId}`;
  }, []);

  // Silent background metadata refresh so stale/expired cover URLs update automatically without clicking Refresh
  const silentRefreshCovers = useCallback(
    (scope: 'home' | 'explore' | 'library' | 'collection' | 'playlists') => {
      const now = Date.now();
      const cooldownKey = scope === 'collection' ? `collection:${activeBrowseId}` : scope;
      const last = autoArtRefreshAtRef.current[cooldownKey] || 0;
      if (now - last < 30_000) return;
      autoArtRefreshAtRef.current[cooldownKey] = now;

      if (scope === 'playlists' || scope === 'home') {
        const homeReqId = trackerRef.current.next('home');
        const libReqId = trackerRef.current.next('library');
        Promise.allSettled([
          window.potlyfy.getHome(true),
          window.potlyfy.getLibraryPlaylists(true)
        ]).then(([homeRes, plRes]) => {
          if (trackerRef.current.isCurrent('home', homeReqId) && homeRes.status === 'fulfilled') {
            const freshShelves = homeRes.value?.data?.shelves;
            if (freshShelves?.length) setShelves(freshShelves);
          }
          if (trackerRef.current.isCurrent('library', libReqId) && plRes.status === 'fulfilled') {
            const freshPls = plRes.value?.data?.playlists;
            if (freshPls?.length) setPlaylists(freshPls);
          }
        });
      } else if (scope === 'explore') {
        const reqId = trackerRef.current.next('explore');
        window.potlyfy
          .getExplore(true)
          .then(res => {
            if (!trackerRef.current.isCurrent('explore', reqId)) return;
            if (res?.data?.shelves?.length) setExploreShelves(res.data.shelves);
          })
          .catch(() => {});
      } else if (scope === 'library') {
        const reqId = trackerRef.current.next('library');
        window.potlyfy
          .getLibrary(true)
          .then(res => {
            if (!trackerRef.current.isCurrent('library', reqId)) return;
            const data = res?.data;
            if (data) {
              setLibraryData(data);
              if (data.playlists?.length) setPlaylists(data.playlists);
            }
          })
          .catch(() => {});
      } else if (scope === 'collection' && activeBrowseId && !activeBrowseId.startsWith('spotify:pl:')) {
        const reqId = trackerRef.current.next('collection');
        window.potlyfy
          .getCollection(activeBrowseId, true)
          .then(res => {
            if (!trackerRef.current.isCurrent('collection', reqId)) return;
            if (res?.data) setCollection(res.data);
          })
          .catch(() => {});
      }
    },
    [activeBrowseId]
  );

  const scheduleAutoArtRefresh = useCallback(
    (scope: 'home' | 'explore' | 'library' | 'collection' | 'playlists') => {
      if (autoArtRefreshTimerRef.current) return;
      autoArtRefreshTimerRef.current = window.setTimeout(() => {
        autoArtRefreshTimerRef.current = null;
        silentRefreshCovers(scope);
      }, 900);
    },
    [silentRefreshCovers]
  );

  useEffect(() => {
    return () => {
      if (autoArtRefreshTimerRef.current) {
        window.clearTimeout(autoArtRefreshTimerRef.current);
      }
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  // Initial load: auth + home + library playlists
  const refreshAll = useCallback(
    async (force = false) => {
      const homeReqId = trackerRef.current.next('home');
      const libReqId = trackerRef.current.next('library');
      setRegionError('home', null);

      let auth = false;
      try {
        auth = await window.potlyfy.isLoggedIn();
      } catch {
        auth = false;
      }
      if (!trackerRef.current.isCurrent('home', homeReqId)) return;
      setLoggedIn(auth);

      const t0 = performance.now();
      const [homeRes, plRes] = await Promise.allSettled([
        window.potlyfy.getHome(force),
        window.potlyfy.getLibraryPlaylists(force)
      ]);

      if (trackerRef.current.isCurrent('home', homeReqId)) {
        setLastLoadMs(Math.round(performance.now() - t0));
        if (homeRes.status === 'fulfilled') {
          setShelves(homeRes.value?.data?.shelves || []);
          setRegionError('home', null);
        } else {
          const msg =
            homeRes.reason instanceof Error
              ? homeRes.reason.message
              : 'Não foi possível carregar a página inicial.';
          setRegionError('home', msg);
        }
      }

      if (trackerRef.current.isCurrent('library', libReqId)) {
        if (plRes.status === 'fulfilled') {
          const nextPls = plRes.value?.data?.playlists || [];
          setPlaylists(nextPls);
          if (typeof plRes.value?.data?.loggedIn === 'boolean') {
            setLoggedIn(plRes.value.data.loggedIn);
          }
          setRegionError('library', null);
          // If cached data returned stale/empty playlist covers, silently revalidate in background
          const hasMissingCover = nextPls.some(p => !p.isLiked && !p.cover);
          const cameFromCache =
            Boolean(plRes.value?.fromCache) ||
            (homeRes.status === 'fulfilled' && Boolean(homeRes.value?.fromCache));
          if (!force && (hasMissingCover || cameFromCache)) {
            scheduleAutoArtRefresh('playlists');
          }
        } else if (auth) {
          const msg =
            plRes.reason instanceof Error
              ? plRes.reason.message
              : 'Não foi possível carregar suas playlists.';
          setRegionError('library', msg);
        }
      }
    },
    [setRegionError, getMasterMediaEl, pushLog, playerSettings.audioQuality, scheduleAutoArtRefresh]
  );

  useEffect(() => {
    refreshAll(false);
  }, [refreshAll]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(prev => {
      const next = !prev;
      if (next) {
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => {});
        }
      } else if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      return next;
    });
  }, []);

  const formatTime = (sec: number) => {
    const s = Number.isFinite(sec) && sec >= 0 ? Math.floor(sec) : 0;
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  // Dynamic colors when track changes
  useEffect(() => {
    applyCoverColors(currentTrack?.cover || '', appearance.dynamic, setAccentRgb);
  }, [currentTrack?.cover, appearance.dynamic]);

  const hasAvailableLyrics = Boolean(
    lyrics.videoId === currentTrack?.videoId &&
      ((lyrics.synced && lyrics.synced.length > 0) ||
        (lyrics.text &&
          !lyrics.text.startsWith('Letra indisponível') &&
          !lyrics.text.startsWith('Não foi possível')))
  );
  const showInlineLyrics = Boolean(
    playerSettings.inlineLyrics && sideTab !== 'lyrics' && hasAvailableLyrics
  );

  // If the current track has no lyrics after loading finishes, leave the side lyrics tab automatically
  useEffect(() => {
    if (!expanded || !currentTrack || loadingLyrics) return;
    if (sideTab === 'lyrics' && !hasAvailableLyrics) {
      setSideTab('queue');
    }
  }, [expanded, currentTrack?.videoId, loadingLyrics, sideTab, hasAvailableLyrics]);
  // P7: Unified lyrics loading gate (Promise.allSettled) so synced/plain never flash unavailable early
  useEffect(() => {
    if ((!expanded && !isFullscreen) || !currentTrack) return;
    if (!isFullscreen && sideTab !== 'lyrics' && !playerSettings.inlineLyrics) return;
    if (lyrics.videoId === currentTrack.videoId && (lyrics.text || lyrics.synced?.length)) return;
    const reqId = trackerRef.current.next('lyrics');
    const targetVideoId = currentTrack.videoId;
    setLoadingLyrics(true);
    setLyrics({ videoId: targetVideoId, text: '', footer: '', synced: [] });

    const ytPromise = window.potlyfy.getLyrics(targetVideoId);
    const syncedPromise =
      window.potlyfy.getSyncedLyrics?.({
        title: currentTrack.title,
        artists: currentTrack.artists,
        durationSec: durationRef.current || currentTrack.durationSec
      }) ?? Promise.resolve(null);

    let ytText = '';
    let ytFooter = '';
    let ytErrored = false;
    let syncedLines: { timeSec: number; text: string }[] = [];
    let syncedPlain = '';
    let syncedFooter = '';

    const publishState = (finalized: boolean) => {
      if (!trackerRef.current.isCurrent('lyrics', reqId)) return;
      const mergedText =
        ytText ||
        syncedPlain ||
        (syncedLines.length ? syncedLines.map(l => l.text).join('\n') : '') ||
        (finalized
          ? ytErrored
            ? 'Não foi possível carregar a letra desta faixa.'
            : 'Letra indisponível para esta faixa.'
          : '');
      const mergedFooter =
        ytFooter && syncedFooter && !ytFooter.includes(syncedFooter)
          ? `${ytFooter} · ${syncedFooter}`
          : ytFooter || syncedFooter || '';
      setLyrics({
        videoId: targetVideoId,
        text: mergedText,
        footer: mergedFooter,
        synced: syncedLines
      });
    };

    const p1 = ytPromise
      .then(res => {
        ytText = res?.data?.text?.trim() || '';
        ytFooter = res?.data?.footer || '';
        if (ytText) publishState(false);
      })
      .catch(() => {
        ytErrored = true;
      });

    const p2 = syncedPromise
      .then(res => {
        if (res?.synced && res.synced.length > 0) {
          syncedLines = res.synced;
          syncedPlain = res.plain || '';
          syncedFooter = res.footer || '';
          publishState(false);
        }
      })
      .catch(() => {});

    Promise.allSettled([p1, p2]).finally(() => {
      if (!trackerRef.current.isCurrent('lyrics', reqId)) return;
      publishState(true);
      setLoadingLyrics(false);
    });
  }, [expanded, isFullscreen, sideTab, playerSettings.inlineLyrics, currentTrack?.videoId]);

  // Load related when expanded & related tab open
  const fetchRelatedForTrack = useCallback((videoId: string) => {
    const reqId = trackerRef.current.next('related');
    setLoadingRelated(true);
    setRelatedError(null);
    window.potlyfy
      .getRelated(videoId)
      .then(res => {
        if (!trackerRef.current.isCurrent('related', reqId)) return;
        setRelatedData(res?.data || { tracks: [], shelves: [] });
      })
      .catch(err => {
        if (!trackerRef.current.isCurrent('related', reqId)) return;
        setRelatedError(
          err instanceof Error ? err.message : 'Não foi possível carregar faixas relacionadas.'
        );
      })
      .finally(() => {
        if (trackerRef.current.isCurrent('related', reqId)) {
          setLoadingRelated(false);
        }
      });
  }, []);

  useEffect(() => {
    if (!expanded || sideTab !== 'related' || !currentTrack) return;
    setRelatedData(null);
    fetchRelatedForTrack(currentTrack.videoId);
  }, [expanded, sideTab, currentTrack?.videoId, fetchRelatedForTrack]);

  // Search suggestions debounce
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      trackerRef.current.next('suggestions');
      setSuggestions([]);
      setActiveSuggestionIdx(-1);
      return;
    }

    const reqId = trackerRef.current.next('suggestions');
    const timer = window.setTimeout(() => {
      window.potlyfy
        .getSearchSuggestions(trimmed)
        .then(res => {
          if (!trackerRef.current.isCurrent('suggestions', reqId)) return;
          setSuggestions(res?.suggestions || []);
          setActiveSuggestionIdx(-1);
        })
        .catch(() => {
          if (!trackerRef.current.isCurrent('suggestions', reqId)) return;
          setSuggestions([]);
        });
    }, 220);

    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Close suggestions when clicking outside search form
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSuggestionsOpen(false);
        setActiveSuggestionIdx(-1);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const navigateHome = useCallback(() => {
    saveCurrentScroll();
    trackerRef.current.next('pageNav');
    setLoadingPage(false);
    setExpanded(false);
    setView('home');
    setActiveBrowseId('');
  }, [saveCurrentScroll]);

  const openExplore = useCallback(
    async (force = false) => {
      saveCurrentScroll();
      const reqId = trackerRef.current.next('explore');
      const navReqId = trackerRef.current.next('pageNav');
      setExpanded(false);
      setView('explore');
      setActiveBrowseId('');
      setRegionError('explore', null);
      setLoadingPage(true);
      const t0 = performance.now();
      try {
        const res = await window.potlyfy.getExplore(force);
        if (
          !trackerRef.current.isCurrent('explore', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setExploreShelves(res?.data?.shelves || []);
        setLastLoadMs(Math.round(performance.now() - t0));
      } catch (err) {
        if (
          !trackerRef.current.isCurrent('explore', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setRegionError(
          'explore',
          err instanceof Error ? err.message : 'Não foi possível carregar Explorar.'
        );
      } finally {
        if (trackerRef.current.isCurrent('pageNav', navReqId)) {
          setLoadingPage(false);
        }
      }
    },
    [saveCurrentScroll, setRegionError]
  );

  const openLibrary = useCallback(
    async (force = false) => {
      saveCurrentScroll();
      const reqId = trackerRef.current.next('library');
      const navReqId = trackerRef.current.next('pageNav');
      setExpanded(false);
      setView('library');
      setActiveBrowseId('');
      setRegionError('library', null);
      setLoadingPage(true);
      const t0 = performance.now();
      try {
        const res = await window.potlyfy.getLibrary(force);
        if (
          !trackerRef.current.isCurrent('library', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        const data = res?.data || { loggedIn: false, playlists: [], albums: [], artists: [], songs: [] };
        setLibraryData(data);
        setLoggedIn(data.loggedIn);
        if (data.playlists?.length) {
          setPlaylists(data.playlists);
        }
        setLastLoadMs(Math.round(performance.now() - t0));
      } catch (err) {
        if (
          !trackerRef.current.isCurrent('library', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setRegionError(
          'library',
          err instanceof Error ? err.message : 'Não foi possível carregar sua biblioteca.'
        );
      } finally {
        if (trackerRef.current.isCurrent('pageNav', navReqId)) {
          setLoadingPage(false);
        }
      }
    },
    [saveCurrentScroll, setRegionError]
  );

  const openCollection = useCallback(
    async (browseId: string, force = false, pushHistory = true) => {
      if (!browseId) return;
      saveCurrentScroll();
      const reqId = trackerRef.current.next('collection');
      const navReqId = trackerRef.current.next('pageNav');

      if (pushHistory && (view !== 'collection' || activeBrowseId !== browseId)) {
        setNavHistory(prev => [...prev.slice(-19), { view, browseId: activeBrowseId }]);
      }
      if (browseId !== activeBrowseId) {
        setCollection(null);
      }

      setExpanded(false);
      setView('collection');
      setActiveBrowseId(browseId);
      setRegionError('collection', null);
      setLoadingPage(true);
      const t0 = performance.now();
      try {
        if (browseId.startsWith('spotify:pl:')) {
          const spId = browseId.slice('spotify:pl:'.length);
          const meta = spotifyPlaylists.find(p => p.id === spId);
          const res = await window.potlyfy.spotifyImportById?.(spId, meta?.name || 'Spotify Playlist');
          if (
            !trackerRef.current.isCurrent('collection', reqId) ||
            !trackerRef.current.isCurrent('pageNav', navReqId)
          ) {
            return;
          }
          if (!res?.ok || !res.tracks?.length) {
            setCollection(null);
            setRegionError(
              'collection',
              res?.error ||
                (playerSettings.language === 'pt'
                  ? 'Não foi possível carregar as faixas desta playlist do Spotify.'
                  : 'Could not load tracks from this Spotify playlist.')
            );
            return;
          }
          setCollection({
            id: browseId,
            type: 'playlist',
            title: res.title || meta?.name || 'Spotify Playlist',
            subtitle: `Spotify · ${res.tracks.length} ${playerSettings.language === 'pt' ? 'faixas' : 'tracks'}`,
            cover: meta?.cover || res.tracks[0]?.cover || '',
            tracks: res.tracks
          });
          setLastLoadMs(Math.round(performance.now() - t0));
          return;
        }
        const res = await window.potlyfy.getCollection(browseId, force);
        if (
          !trackerRef.current.isCurrent('collection', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setCollection(res.data);
        setLastLoadMs(Math.round(performance.now() - t0));
      } catch (err) {
        if (
          !trackerRef.current.isCurrent('collection', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setRegionError(
          'collection',
          err instanceof Error ? err.message : 'Não foi possível carregar esta coleção.'
        );
      } finally {
        if (trackerRef.current.isCurrent('pageNav', navReqId)) {
          setLoadingPage(false);
        }
      }
    },
    [saveCurrentScroll, view, activeBrowseId, setRegionError, spotifyPlaylists, playerSettings.language]
  );

  const handleBackFromCollection = useCallback(() => {
    saveCurrentScroll();
    const prev = navHistory[navHistory.length - 1];
    if (!prev) {
      navigateHome();
      return;
    }
    setNavHistory(h => h.slice(0, -1));
    if (prev.view === 'collection' && prev.browseId) {
      openCollection(prev.browseId, false, false);
    } else if (prev.view === 'explore') {
      if (!exploreShelves.length) {
        openExplore(false);
      } else {
        trackerRef.current.next('pageNav');
        setLoadingPage(false);
        setExpanded(false);
        setView('explore');
        setActiveBrowseId('');
      }
    } else if (prev.view === 'library') {
      if (!libraryData) {
        openLibrary(false);
      } else {
        trackerRef.current.next('pageNav');
        setLoadingPage(false);
        setExpanded(false);
        setView('library');
        setActiveBrowseId('');
      }
    } else if (prev.view === 'search') {
      trackerRef.current.next('pageNav');
      setLoadingPage(false);
      setExpanded(false);
      setView('search');
      setActiveBrowseId('');
    } else {
      trackerRef.current.next('pageNav');
      setLoadingPage(false);
      setExpanded(false);
      setView('home');
      setActiveBrowseId('');
    }
  }, [
    saveCurrentScroll,
    navHistory,
    navigateHome,
    openCollection,
    exploreShelves.length,
    openExplore,
    libraryData,
    openLibrary
  ]);

  const stopAndClearMedia = useCallback(() => {
    if (pendingSeekCleanupRef.current) {
      pendingSeekCleanupRef.current();
      pendingSeekCleanupRef.current = null;
    }
    streamUrlsRef.current = null;
    currentTimeRef.current = 0;
    if (audioRef.current) {
      audioRef.current.pause();
      try { audioRef.current.currentTime = 0; } catch {}
      audioRef.current.removeAttribute('src');
    }
    if (videoRef.current) {
      videoRef.current.pause();
      try { videoRef.current.currentTime = 0; } catch {}
      videoRef.current.removeAttribute('src');
    }
    if (fallbackVideoRef.current) {
      fallbackVideoRef.current.pause();
      try { fallbackVideoRef.current.currentTime = 0; } catch {}
      fallbackVideoRef.current.removeAttribute('src');
    }
    setCurrentTime(0);
    setStreamUrls(null);
    setPlaying(false);
  }, []);

  const resetShufflePool = useCallback((len: number, currentIdx: number) => {
    const pool: number[] = [];
    for (let i = 0; i < len; i++) {
      if (i !== currentIdx) pool.push(i);
    }
    unplayedShuffleRef.current = pool;
  }, []);

  const playTrackFromList = useCallback(
    async (tracks: Track[], index: number, options?: { force?: boolean; preserveQueue?: boolean; autoAdvance?: boolean }) => {
      if (!tracks.length || index < 0 || index >= tracks.length) return;
      if (!options?.autoAdvance) {
        setMiniPipDismissed(false);
        fadeInStartedAtRef.current = null;
        crossfadeMultRef.current = 1;
      }
      crossfadeFiredRef.current = null;
      const target = tracks[index];
      const nextTracks =
        !options?.preserveQueue && playerSettings.queuePlayMode === 'single'
          ? [target]
          : tracks;
      const nextIndex =
        !options?.preserveQueue && playerSettings.queuePlayMode === 'single'
          ? 0
          : index;

      const streamReqId = trackerRef.current.next('stream');
      const capturedEpoch = ++queueEpochRef.current;

      // Isolate stale media before loading new track
      stopAndClearMedia();
      setRegionError('stream', null);
      setQueue(nextTracks);
      setQueueIndex(nextIndex);
      currentTrackVideoIdRef.current = target.videoId;
      if (!options?.preserveQueue) {
        resetShufflePool(nextTracks.length, nextIndex);
      } else {
        unplayedShuffleRef.current = unplayedShuffleRef.current.filter(i => i !== nextIndex);
      }
      setCurrentTime(0);
      setDuration(target.durationSec || 0);
      setLoadingTrack(true);
      setHistory(prev => {
        if (prev[0]?.track.videoId === target.videoId) return prev;
        return [{ track: target, playedAt: Date.now() }, ...prev].slice(0, 100);
      });
      pushLog('info', `Carregando: ${target.title}`);
      if (
        playerSettings.notifications &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(target.title, {
            body: target.artists || 'Potlyfy Native',
            icon: target.cover || undefined,
            silent: true
          });
        } catch {}
      }

      try {
        const stream =
          playerSettings.audioQuality && playerSettings.audioQuality !== 'high'
            ? await window.potlyfy.getStream(target.videoId, Boolean(options?.force), playerSettings.audioQuality)
            : await window.potlyfy.getStream(target.videoId, Boolean(options?.force));
        if (
          !trackerRef.current.isCurrent('stream', streamReqId) ||
          queueEpochRef.current !== capturedEpoch
        ) {
          return;
        }

        setStreamUrls({ audioUrl: stream.audioUrl, videoUrl: stream.videoUrl });
        setPlaying(true);

        const nextIdx = index + 1 < tracks.length ? index + 1 : -1;
        if (nextIdx >= 0) {
          window.potlyfy.prefetchStream(tracks[nextIdx].videoId, playerSettings.audioQuality).catch(() => {});
        }

        if (tracks.length === 1 && !options?.preserveQueue) {
          const upNextReqId = trackerRef.current.next('upNext');
          window.potlyfy
            .getUpNext(target.videoId)
            .then(up => {
              if (
                !trackerRef.current.isCurrent('stream', streamReqId) ||
                !trackerRef.current.isCurrent('upNext', upNextReqId) ||
                queueEpochRef.current !== capturedEpoch ||
                currentTrackVideoIdRef.current !== target.videoId
              ) {
                return;
              }
              const extra = (up?.data?.tracks || []).filter(t => t.videoId !== target.videoId);
              if (extra.length) {
                const nextQueue = [target, ...extra];
                setQueue(nextQueue);
                resetShufflePool(nextQueue.length, 0);
                window.potlyfy.prefetchStream(extra[0].videoId, playerSettings.audioQuality).catch(() => {});
              }
            })
            .catch(() => {});
        }
      } catch (err) {
        if (
          !trackerRef.current.isCurrent('stream', streamReqId) ||
          queueEpochRef.current !== capturedEpoch
        ) {
          return;
        }
        setPlaying(false);
        setStreamUrls(null);
        setRegionError(
          'stream',
          err instanceof Error ? err.message : 'Não foi possível reproduzir esta faixa.'
        );
      } finally {
        if (trackerRef.current.isCurrent('stream', streamReqId)) {
          setLoadingTrack(false);
        }
      }
    },
    [
      stopAndClearMedia,
      setRegionError,
      resetShufflePool,
      playerSettings.queuePlayMode,
      playerSettings.notifications,
      playerSettings.audioQuality,
      pushLog
    ]
  );

  const retryStream = useCallback(() => {
    if (!currentTrack) return;
    playTrackFromList(queue, queueIndex, { force: true, preserveQueue: true });
  }, [currentTrack, queue, queueIndex, playTrackFromList]);

  // Master media clock synchronization (Primary dual mode vs Fallback muxed mode)
  useEffect(() => {
    const audioEl = audioRef.current;
    const fbEl = fallbackVideoRef.current;

    if (!streamUrls) {
      if (audioEl) audioEl.pause();
      if (fbEl) fbEl.pause();
      return;
    }

    const gain = muted ? 0 : Math.max(0, Math.min(1, pctToGain(volumePct) * crossfadeMultRef.current));
    const isMuted = muted || volumePct === 0;

    if (isFallbackMuxedMode) {
      if (audioEl) {
        audioEl.pause();
        audioEl.removeAttribute('src');
      }
      if (fbEl) {
        const nextSrc = streamUrls.videoUrl || streamUrls.audioUrl;
        if (fbEl.getAttribute('src') !== nextSrc && fbEl.src !== nextSrc) {
          fbEl.src = nextSrc;
        }
        fbEl.muted = isMuted;
        fbEl.volume = gain;
        if (playing) {
          fbEl.play().catch(() => {});
        } else {
          fbEl.pause();
        }
      }
      return;
    }

    // Primary mode: <audio> is continuous master clock
    if (fbEl) {
      fbEl.pause();
      fbEl.removeAttribute('src');
    }
    if (audioEl) {
      const nextSrc = streamUrls.audioUrl;
      if (audioEl.getAttribute('src') !== nextSrc && audioEl.src !== nextSrc) {
        audioEl.src = nextSrc;
      }
      audioEl.muted = isMuted;
      audioEl.volume = gain;
      if (playing) {
        audioEl.play().catch(() => {});
      } else {
        audioEl.pause();
      }
    }
  }, [streamUrls, isFallbackMuxedMode, playing, muted, volumePct]);

  // Keep primary clip <video> synced with <audio> play/pause state & drift
  const syncPrimaryVideoToAudio = useCallback(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a || !showPrimaryClipVideo) return;
    v.muted = true;
    if (Math.abs(v.currentTime - a.currentTime) > 0.35 && a.readyState >= 1) {
      try {
        v.currentTime = a.currentTime;
      } catch {}
    }
    if (playingRef.current) {
      if (v.paused) v.play().catch(() => {});
    } else if (!v.paused) {
      v.pause();
    }
  }, [showPrimaryClipVideo]);

  useEffect(() => {
    syncPrimaryVideoToAudio();
  }, [playing, showPrimaryClipVideo, streamUrls, syncPrimaryVideoToAudio]);

  // Position persistent fallback <video> inside .expanded-video-slot without unmounting
  useLayoutEffect(() => {
    if (!showFallbackVideo) {
      setFallbackRect(null);
      return;
    }
    const updateRect = () => {
      const slot = fallbackSlotRef.current;
      if (!slot) {
        setFallbackRect(null);
        return;
      }
      const r = slot.getBoundingClientRect();
      setFallbackRect({
        top: Math.round(r.top),
        left: Math.round(r.left),
        width: Math.round(r.width),
        height: Math.round(r.height)
      });
    };
    updateRect();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateRect) : null;
    if (fallbackSlotRef.current) ro?.observe(fallbackSlotRef.current);
    window.addEventListener('resize', updateRect);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateRect);
    };
  }, [showFallbackVideo, guideWidth, expanded]);

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    if (errors.stream && !streamUrls) {
      retryStream();
      return;
    }
    setPlaying(p => !p);
  }, [currentTrack, errors.stream, streamUrls, retryStream]);

  const advanceTrack = useCallback(
    (isAutoEnd: boolean) => {
      if (!queue.length) {
        setPlaying(false);
        return;
      }

      if (shuffle && unplayedShuffleRef.current.length === 0 && repeat === 'all') {
        resetShufflePool(queue.length, queueIndex);
      }

      const nextIdx = computeNextIndex(
        queue.length,
        queueIndex,
        shuffle,
        repeat,
        isAutoEnd,
        Math.random,
        shuffle ? unplayedShuffleRef.current : undefined
      );

      if (nextIdx === -1) {
        setPlaying(false);
        return;
      }

      if (shuffle) {
        unplayedShuffleRef.current = unplayedShuffleRef.current.filter(i => i !== nextIdx);
      }

      if (nextIdx === queueIndex) {
        const master = getMasterMediaEl();
        if (!streamUrlsRef.current || !master) {
          playTrackFromList(queue, nextIdx, { preserveQueue: true, autoAdvance: true });
          return;
        }
        master.currentTime = 0;
        setCurrentTime(0);
        setPlaying(true);
        master.play().catch(() => {});
        return;
      }

      playTrackFromList(queue, nextIdx, { preserveQueue: true, autoAdvance: isAutoEnd });
    },
    [queue, queueIndex, shuffle, repeat, resetShufflePool, getMasterMediaEl, playTrackFromList]
  );

  // P6: Smooth crossfade envelope (fade-out before track end + fade-in on auto-advanced track)
  useEffect(() => {
    const cfSec = playerSettings.crossfadeSec || 0;
    if (cfSec <= 0 || !playing || !streamUrls) {
      if (crossfadeMultRef.current !== 1) {
        crossfadeMultRef.current = 1;
        const baseGain = muted ? 0 : pctToGain(volumePct);
        const master = getMasterMediaEl();
        if (master) master.volume = baseGain;
      }
      return;
    }

    const tickCrossfade = () => {
      const master = getMasterMediaEl();
      if (!master || master.paused) return;
      const cur = master.currentTime || 0;
      const dur = Number.isFinite(master.duration) && master.duration > 0 ? master.duration : durationRef.current;
      const fadeInElapsed =
        fadeInStartedAtRef.current !== null ? (performance.now() - fadeInStartedAtRef.current) / 1000 : null;
      const env = computeCrossfadeEnvelope(cur, dur, cfSec, fadeInElapsed);
      if (fadeInElapsed !== null && fadeInElapsed >= Math.min(cfSec * 0.65, 3)) {
        fadeInStartedAtRef.current = null;
      }
      crossfadeMultRef.current = env.gainMultiplier;
      const baseGain = muted ? 0 : pctToGain(volumePct);
      master.volume = Math.max(0, Math.min(1, baseGain * env.gainMultiplier));

      const trackKey = `${currentTrackVideoIdRef.current || ''}:${queueEpochRef.current}`;
      if (env.shouldAdvanceEarly && repeat !== 'one' && crossfadeFiredRef.current !== trackKey) {
        crossfadeFiredRef.current = trackKey;
        fadeInStartedAtRef.current = performance.now();
        advanceTrack(true);
      }
    };

    const id = window.setInterval(tickCrossfade, 100);
    return () => window.clearInterval(id);
  }, [playerSettings.crossfadeSec, playing, streamUrls, muted, volumePct, repeat, getMasterMediaEl, advanceTrack]);

  const skipNext = useCallback(() => {
    advanceTrack(false);
  }, [advanceTrack]);

  const skipPrev = useCallback(() => {
    if (!queue.length) return;
    const master = getMasterMediaEl();
    if ((master?.currentTime ?? currentTimeRef.current) > 3) {
      if (master) master.currentTime = 0;
      if (videoRef.current && showPrimaryClipVideo) videoRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const prevIdx = computePrevIndex(queue.length, queueIndex, repeat);
    if (prevIdx < 0) return;
    if (prevIdx === queueIndex) {
      if (!streamUrlsRef.current || !master) {
        playTrackFromList(queue, prevIdx, { preserveQueue: true, autoAdvance: true });
        return;
      }
      master.currentTime = 0;
      setCurrentTime(0);
      setPlaying(true);
      master.play().catch(() => {});
      return;
    }
    playTrackFromList(queue, prevIdx, { preserveQueue: true });
  }, [queue, queueIndex, repeat, getMasterMediaEl, showPrimaryClipVideo, playTrackFromList]);

  const handleSeek = useCallback(
    (sec: number) => {
      const safeSec = Number.isFinite(sec) && sec >= 0 ? sec : 0;
      const safeDur =
        Number.isFinite(durationRef.current) && durationRef.current > 0
          ? durationRef.current
          : 0;
      const clamped = safeDur > 0 ? Math.max(0, Math.min(safeDur, safeSec)) : safeSec;
      const master = getMasterMediaEl();
      fadeInStartedAtRef.current = null;
      crossfadeMultRef.current = 1;
      crossfadeFiredRef.current = null;
      if (master) {
        master.currentTime = clamped;
        master.volume = muted ? 0 : pctToGain(volumePct);
      }
      if (videoRef.current && showPrimaryClipVideo) {
        videoRef.current.currentTime = clamped;
      }
      setCurrentTime(clamped);
    },
    [getMasterMediaEl, showPrimaryClipVideo, muted, volumePct]
  );

  const handleMediaError = useCallback(
    (source: 'audio' | 'video' | 'fallback') => {
      if (!streamUrlsRef.current) return;
      if (source === 'audio' && isFallbackRef.current) return;
      if (source === 'fallback' && !isFallbackRef.current) return;
      if (source === 'video' && isFallbackRef.current) return;

      const master = getMasterMediaEl();
      const errCode = master?.error?.code ?? 'none';
      const errMsg = master?.error?.message || '';
      const vid = currentTrackVideoIdRef.current || '';
      pushLog('error', `Media error source=${source} code=${errCode} videoId=${vid} ${errMsg}`.trim());

      // Auto-retry once with muxed itag=18 (fixes 403 at >= 1 MB on PCs where YouTube blocks adaptive audio)
      if (vid && source === 'audio' && muxedRetryVideoIdRef.current !== vid) {
        muxedRetryVideoIdRef.current = vid;
        const resumeTime = currentTimeRef.current > 1 ? currentTimeRef.current : 0;
        pushLog('info', `Retrying with muxed fallback videoId=${vid}`);
        window.potlyfy
          .getStream(vid, true, playerSettings.audioQuality || 'high', true)
          .then(fresh => {
            if (currentTrackVideoIdRef.current !== vid || !fresh?.audioUrl) return;
            setRegionError('stream', null);
            setStreamUrls({ audioUrl: fresh.audioUrl, videoUrl: fresh.videoUrl });
            setPlaying(true);
            const isMuxed = Boolean(fresh.videoUrl && fresh.audioUrl === fresh.videoUrl);
            const targetEl = isMuxed ? fallbackVideoRef.current : audioRef.current;
            if (resumeTime > 0 && targetEl) {
              if (pendingSeekCleanupRef.current) {
                pendingSeekCleanupRef.current();
                pendingSeekCleanupRef.current = null;
              }
              const seekOnce = () => {
                pendingSeekCleanupRef.current = null;
                if (currentTrackVideoIdRef.current !== vid) return;
                try { targetEl.currentTime = resumeTime; } catch {}
              };
              targetEl.addEventListener('loadedmetadata', seekOnce, { once: true });
              pendingSeekCleanupRef.current = () => {
                targetEl.removeEventListener('loadedmetadata', seekOnce);
              };
            }
          })
          .catch(() => {
            setPlaying(false);
            setRegionError(
              'stream',
              'Erro ao reproduzir a mídia desta faixa. Verifique a conexão e tente novamente.'
            );
          });
        return;
      }

      if (audioRef.current) audioRef.current.pause();
      if (videoRef.current) videoRef.current.pause();
      if (fallbackVideoRef.current) fallbackVideoRef.current.pause();
      setPlaying(false);
      setRegionError(
        'stream',
        'Erro ao reproduzir a mídia desta faixa. Verifique a conexão e tente novamente.'
      );
    },
    [setRegionError, getMasterMediaEl, pushLog, playerSettings.audioQuality]
  );

  const cycleRepeat = useCallback(() => {
    setRepeat(r => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'));
  }, []);

  const enqueueTrack = useCallback(
    (track: Track, mode: 'next' | 'end' = playerSettings.queueAddMode) => {
      if (playerSettings.preventDuplicates && queue.some(t => t.videoId === track.videoId)) {
        showToast(`"${track.title}" já está na fila.`);
        return;
      }
      queueEpochRef.current += 1;
      setQueue(prev => {
        if (!prev.length) {
          setQueueIndex(0);
          return [track];
        }
        if (mode === 'next' && queueIndex >= 0) {
          const next = [...prev];
          next.splice(queueIndex + 1, 0, track);
          return next;
        }
        return [...prev, track];
      });
      if (!queue.length) {
        playTrackFromList([track], 0);
      } else {
        showToast(mode === 'next' ? `Tocará a seguir: ${track.title}` : `Adicionada à fila: ${track.title}`);
      }
    },
    [playerSettings.queueAddMode, playerSettings.preventDuplicates, queue, queueIndex, playTrackFromList, showToast]
  );

  // Queue editing handlers
  const handleRemoveQueueItem = useCallback(
    (removeIdx: number) => {
      const prevQueue = queue;
      const prevIdx = queueIndex;
      const removedTrack = prevQueue[removeIdx];
      queueEpochRef.current += 1;
      const res = removeQueueItem(queue, queueIndex, removeIdx);
      setQueue(res.queue);
      setQueueIndex(res.queueIndex);
      resetShufflePool(res.queue.length, res.queueIndex);

      if (removedTrack) {
        showToast(`Removida da fila: ${removedTrack.title}`, {
          undoLabel: 'Desfazer',
          onUndo: () => {
            queueEpochRef.current += 1;
            setQueue(prevQueue);
            setQueueIndex(prevIdx);
            resetShufflePool(prevQueue.length, prevIdx);
          }
        });
      }

      if (res.queue.length === 0) {
        trackerRef.current.next('stream');
        trackerRef.current.next('upNext');
        setLoadingTrack(false);
        stopAndClearMedia();
        setExpanded(false);
        setCurrentTime(0);
        setDuration(0);
        setRegionError('stream', null);
      } else if (res.removedCurrent && res.queueIndex >= 0) {
        playTrackFromList(res.queue, res.queueIndex, { preserveQueue: true });
      }
    },
    [queue, queueIndex, resetShufflePool, stopAndClearMedia, setRegionError, playTrackFromList]
  );

  const handleMoveQueueItem = useCallback(
    (fromIdx: number, toIdx: number) => {
      queueEpochRef.current += 1;
      const res = moveQueueItem(queue, queueIndex, fromIdx, toIdx);
      setQueue(res.queue);
      setQueueIndex(res.queueIndex);
      resetShufflePool(res.queue.length, res.queueIndex);
    },
    [queue, queueIndex, resetShufflePool]
  );

  const handleRemoveQueueDuplicates = useCallback(() => {
    const seen = new Set<string>();
    const kept: Track[] = [];
    let removed = 0;
    let nextIdx = -1;
    queue.forEach((t, i) => {
      if (seen.has(t.videoId)) {
        removed++;
        return;
      }
      seen.add(t.videoId);
      if (i === queueIndex) nextIdx = kept.length;
      kept.push(t);
    });
    if (removed > 0) {
      queueEpochRef.current += 1;
      setQueue(kept);
      setQueueIndex(nextIdx >= 0 ? nextIdx : Math.min(queueIndex, kept.length - 1));
      resetShufflePool(kept.length, nextIdx >= 0 ? nextIdx : 0);
      pushLog('info', `${removed} duplicata(s) removida(s) da fila.`);
    }
    return removed;
  }, [queue, queueIndex, resetShufflePool, pushLog]);

  // P4: Hydrate likedIds from YouTube Music "Músicas que gostei" (LM) when loaded
  useEffect(() => {
    const lmTracks: Track[] = [];
    if (libraryData?.songs?.length) lmTracks.push(...libraryData.songs);
    if (collection?.id === 'LM' && collection.tracks?.length) lmTracks.push(...collection.tracks);
    if (!lmTracks.length) return;
    setLikedIds(prev => {
      let changed = false;
      const next = new Set(prev);
      for (const t of lmTracks) {
        if (t.videoId && !next.has(t.videoId)) {
          next.add(t.videoId);
          changed = true;
        }
      }
      if (!changed) return prev;
      try {
        localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });
  }, [libraryData?.songs, collection?.id, collection?.tracks]);

  // P5: Clear multi-selection & artist show-all toggle when switching main view or collection
  useEffect(() => {
    setSelectedTracks({});
    setSelPlOpen(false);
    setArtistShowAll(false);
  }, [view, activeBrowseId]);

  const toggleLikeCurrent = useCallback(() => {
    if (!currentTrack) return;
    const vid = currentTrack.videoId;
    const title = currentTrack.title;
    const prevSnapshot = new Set(likedIds);
    const willLike = !prevSnapshot.has(vid);

    const applySet = (s: Set<string>) => {
      setLikedIds(s);
      try {
        localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(s)));
      } catch {}
    };

    const next = new Set(prevSnapshot);
    if (willLike) next.add(vid);
    else next.delete(vid);
    applySet(next);

    window.potlyfy
      .rateSong?.(vid, willLike)
      .then(res => {
        if (res?.synced) {
          pushLog('info', willLike ? `Curtida salva no YouTube Music: ${title}` : `Curtida removida: ${title}`);
          showToast(willLike ? 'Salva em Músicas que gostei' : 'Removida das curtidas');
        } else if (loggedIn && res && !res.ok) {
          applySet(prevSnapshot);
          showToast('Não foi possível atualizar a curtida no YouTube Music.');
        }
      })
      .catch(() => {
        if (loggedIn) {
          applySet(prevSnapshot);
          showToast('Falha de conexão ao atualizar curtida.');
        }
      });
  }, [currentTrack, likedIds, loggedIn, pushLog, showToast]);

  const isCurrentLiked = Boolean(currentTrack && likedIds.has(currentTrack.videoId));

  const handleClearQueue = useCallback(() => {
    const prevQueue = queue;
    const prevIdx = queueIndex;
    queueEpochRef.current += 1;
    trackerRef.current.next('upNext');
    if (queue.length > 0) {
      showToast(`Fila limpa (${queue.length} ${queue.length === 1 ? 'faixa' : 'faixas'})`, {
        undoLabel: 'Desfazer',
        onUndo: () => {
          queueEpochRef.current += 1;
          setQueue(prevQueue);
          setQueueIndex(prevIdx);
          resetShufflePool(prevQueue.length, prevIdx);
        }
      });
    }
    if (queue.length <= 1) {
      trackerRef.current.next('stream');
      setLoadingTrack(false);
      setQueue([]);
      setQueueIndex(-1);
      unplayedShuffleRef.current = [];
      stopAndClearMedia();
      setExpanded(false);
      setCurrentTime(0);
      setDuration(0);
      setRegionError('stream', null);
      return;
    }
    const res = clearQueue(queue, queueIndex, true);
    setQueue(res.queue);
    setQueueIndex(res.queueIndex);
    resetShufflePool(res.queue.length, res.queueIndex);
  }, [queue, queueIndex, stopAndClearMedia, setRegionError, resetShufflePool]);

  // Search execution
  const runSearch = useCallback(
    async (rawQuery: string, filter: SearchFilter) => {
      const q = rawQuery.trim();
      if (!q) return;
      saveCurrentScroll();
      const reqId = trackerRef.current.next('search');
      const navReqId = trackerRef.current.next('pageNav');
      setSuggestionsOpen(false);
      setActiveSuggestionIdx(-1);
      setExpanded(false);
      setView('search');
      setSubmittedSearchQuery(q);
      setRegionError('search', null);
      setLoadingPage(true);
      const t0 = performance.now();
      try {
        const res = await window.potlyfy.search(q, filter);
        if (
          !trackerRef.current.isCurrent('search', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setSearchData(res.data);
        setLastLoadMs(Math.round(performance.now() - t0));
      } catch (err) {
        if (
          !trackerRef.current.isCurrent('search', reqId) ||
          !trackerRef.current.isCurrent('pageNav', navReqId)
        ) {
          return;
        }
        setRegionError(
          'search',
          err instanceof Error ? err.message : 'Não foi possível completar a busca.'
        );
      } finally {
        if (trackerRef.current.isCurrent('pageNav', navReqId)) {
          setLoadingPage(false);
        }
      }
    },
    [saveCurrentScroll, setRegionError]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (suggestionsOpen && activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]) {
      const picked = suggestions[activeSuggestionIdx].text;
      setSearchQuery(picked);
      runSearch(picked, searchFilter);
      return;
    }
    runSearch(searchQuery, searchFilter);
  };

  const handleClearSearch = useCallback(() => {
    trackerRef.current.next('search');
    trackerRef.current.next('suggestions');
    setSearchQuery('');
    setSubmittedSearchQuery('');
    setSearchFilter('all');
    setSearchData(null);
    setSuggestions([]);
    setSuggestionsOpen(false);
    setRegionError('search', null);
    searchInputRef.current?.focus();
  }, [setRegionError]);

  const handleCardClick = useCallback(
    (item: CardItem) => {
      if (item.browseId) {
        openCollection(item.browseId);
      } else if (item.videoId) {
        playTrackFromList(
          [
            {
              videoId: item.videoId,
              title: item.title,
              artists: item.subtitle || '',
              cover: item.cover
            }
          ],
          0
        );
      }
    },
    [openCollection, playTrackFromList]
  );

  const handleLogin = async () => {
    const ok = await window.potlyfy.openLogin();
    if (ok) {
      refreshAll(true);
      if (view === 'library') openLibrary(true);
    }
  };

  const handleLogout = async () => {
    await window.potlyfy.logout();
    setLoggedIn(false);
    setPlaylists([]);
    setLibraryData(null);
    setNotifItems([]);
    setHomeArtists([]);
    setHistory(prev => prev.filter(h => h.playedAt > 0));
    setLikedIds(new Set());
    try {
      localStorage.removeItem(LIKED_KEY);
    } catch {}
    refreshAll(true);
  };

  const startResizeSidebar = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = guideWidth;
    let latestW = startW;
    const onMove = (ev: PointerEvent) => {
      latestW = Math.max(220, Math.min(420, startW + (ev.clientX - startX)));
      setGuideWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try {
        localStorage.setItem(GUIDE_KEY, String(latestW));
      } catch {}
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Forward uncaught renderer errors into persistent diagnostic log
  useEffect(() => {
    const onErr = (ev: ErrorEvent) => {
      window.potlyfy.logEvent?.('error', 'window', `${ev.message} (${ev.filename}:${ev.lineno})`).catch?.(() => {});
    };
    const onRej = (ev: PromiseRejectionEvent) => {
      const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'unhandledrejection');
      window.potlyfy.logEvent?.('error', 'promise', msg).catch?.(() => {});
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    };
  }, []);

  // Mouse Back button (button 3) support
  useEffect(() => {
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3) return;
      e.preventDefault();
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else if (editPlOpen) {
        setEditPlOpen(false);
      } else if (appearanceOpen) {
        setAppearanceOpen(false);
      } else if (expandedRef.current) {
        setExpanded(false);
      } else if (view === 'collection') {
        handleBackFromCollection();
      } else if (view !== 'home') {
        navigateHome();
      }
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [editPlOpen, appearanceOpen, view, handleBackFromCollection, navigateHome]);

  // Windows MediaSession integration
  const mediaHandlersRef = useRef({
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    next: () => skipNext(),
    prev: () => skipPrev(),
    seek: (sec: number) => handleSeek(sec),
    stop: () => {
      setPlaying(false);
      handleSeek(0);
    }
  });
  mediaHandlersRef.current = {
    play: () => currentTrack && setPlaying(true),
    pause: () => setPlaying(false),
    next: skipNext,
    prev: skipPrev,
    seek: handleSeek,
    stop: () => {
      setPlaying(false);
      handleSeek(0);
    }
  };

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!currentTrack) {
      ms.metadata = null;
      ms.playbackState = 'none';
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artists,
        album: currentTrack.album || 'Potlyfy',
        artwork: currentTrack.cover
          ? [{ src: currentTrack.cover, sizes: '512x512', type: 'image/jpeg' }]
          : []
      });
    }
  }, [currentTrack?.videoId, currentTrack?.title, currentTrack?.artists, currentTrack?.album, currentTrack?.cover]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.playbackState = currentTrack ? (playing ? 'playing' : 'paused') : 'none';
  }, [playing, currentTrack]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState === 'function' && duration > 0 && Number.isFinite(duration)) {
      const clampedPos = Math.max(0, Math.min(duration, Number.isFinite(currentTime) ? currentTime : 0));
      try {
        ms.setPositionState({
          duration,
          playbackRate: 1,
          position: clampedPos
        });
      } catch {}
    }
  }, [currentTime, duration]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const bindings: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => mediaHandlersRef.current.play()],
      ['pause', () => mediaHandlersRef.current.pause()],
      ['previoustrack', () => mediaHandlersRef.current.prev()],
      ['nexttrack', () => mediaHandlersRef.current.next()],
      [
        'seekto',
        details => {
          if (typeof details.seekTime === 'number') {
            mediaHandlersRef.current.seek(details.seekTime);
          }
        }
      ],
      [
        'seekbackward',
        details => {
          const offset = details.seekOffset ?? 10;
          mediaHandlersRef.current.seek(currentTimeRef.current - offset);
        }
      ],
      [
        'seekforward',
        details => {
          const offset = details.seekOffset ?? 10;
          mediaHandlersRef.current.seek(currentTimeRef.current + offset);
        }
      ],
      ['stop', () => mediaHandlersRef.current.stop()]
    ];

    for (const [action, handler] of bindings) {
      try {
        ms.setActionHandler(action, handler);
      } catch {}
    }
    return () => {
      for (const [action] of bindings) {
        try {
          ms.setActionHandler(action, null);
        } catch {}
      }
    };
  }, []);

  // Global keyboard shortcuts with conflict guards
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSettingsTab('appearance');
        setAppearanceOpen(v => !v);
        return;
      }

      if (appearanceOpen) return;
      if (e.defaultPrevented) return;

      const activeEl = document.activeElement as HTMLElement | null;
      const isTextField = Boolean(
        activeEl &&
          (activeEl.tagName === 'TEXTAREA' ||
            activeEl.tagName === 'SELECT' ||
            activeEl.isContentEditable ||
            (activeEl.tagName === 'INPUT' &&
              (activeEl as HTMLInputElement).type !== 'range' &&
              (activeEl as HTMLInputElement).type !== 'checkbox' &&
              (activeEl as HTMLInputElement).type !== 'button'))
      );

      if (isTextField) {
        if (e.key === 'Escape') {
          if (editPlOpen) {
            e.preventDefault();
            setEditPlOpen(false);
            return;
          }
          setSuggestionsOpen(false);
          activeEl?.blur();
        }
        return;
      }

      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      const isInteractiveControl = Boolean(
        activeEl?.closest('button, a, [role="button"], [role="slider"], input[type="range"]')
      );

      if ((e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') && isInteractiveControl) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          if (currentTrack) {
            e.preventDefault();
            togglePlay();
          }
          break;
        case 'ArrowLeft':
          if (currentTrack) {
            e.preventDefault();
            handleSeek(currentTimeRef.current - 5);
          }
          break;
        case 'ArrowRight':
          if (currentTrack) {
            e.preventDefault();
            handleSeek(currentTimeRef.current + 5);
          }
          break;
        case 'j':
        case 'J':
          if (currentTrack) {
            e.preventDefault();
            handleSeek(currentTimeRef.current - 10);
          }
          break;
        case 'l':
        case 'L':
          if (currentTrack) {
            e.preventDefault();
            handleSeek(currentTimeRef.current + 10);
          }
          break;
        case 'n':
        case 'N':
          if (queue.length) {
            e.preventDefault();
            skipNext();
          }
          break;
        case 'p':
        case 'P':
          if (queue.length) {
            e.preventDefault();
            skipPrev();
          }
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          setMuted(m => !m);
          break;
        case 's':
        case 'S':
          e.preventDefault();
          setShuffle(s => !s);
          break;
        case 'r':
        case 'R':
          e.preventDefault();
          cycleRepeat();
          break;
        case 'Escape':
          if (editPlOpen) {
            e.preventDefault();
            setEditPlOpen(false);
          } else if (trackMenuKey) {
            e.preventDefault();
            setTrackMenuKey(null);
            setTrackMenuPlOpen(false);
          } else if (addPlMenuOpen) {
            e.preventDefault();
            setAddPlMenuOpen(false);
          } else if (notifOpen) {
          e.preventDefault();
          setNotifOpen(false);
        } else if (accountMenuOpen) {
          e.preventDefault();
          setAccountMenuOpen(false);
        } else if (suggestionsOpen) {
            setSuggestionsOpen(false);
          } else if (isFullscreen) {
            e.preventDefault();
            setIsFullscreen(false);
            if (document.fullscreenElement) {
              document.exitFullscreen?.().catch(() => {});
            }
          } else if (expandedRef.current) {
            e.preventDefault();
            setExpanded(false);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    appearanceOpen,
    currentTrack,
    queue.length,
    editPlOpen,
    trackMenuKey,
    addPlMenuOpen,
    notifOpen,
    accountMenuOpen,
    suggestionsOpen,
    isFullscreen,
    togglePlay,
    handleSeek,
    skipNext,
    skipPrev,
    cycleRepeat
  ]);

  const toggleExpanded = useCallback(() => {
    if (!currentTrack && !loadingTrack) return;
    setExpanded(prev => {
      if (!prev) saveCurrentScroll();
      return !prev;
    });
  }, [currentTrack, loadingTrack, saveCurrentScroll]);

  const openArtistFromTrack = useCallback(
    (name: string, browseId?: string) => {
      const cleanName = (name || '').trim();
      if (expandedRef.current) setExpanded(false);
      if (browseId) {
        openCollection(browseId);
        return;
      }
      if (cleanName) {
        setSearchQuery(cleanName);
        runSearch(cleanName, 'artist');
      }
    },
    [openCollection, runSearch]
  );

  const renderTrackArtists = (track: Track, className = 'inline-link-btn') => {
    if (track.artistLinks && track.artistLinks.length > 0) {
      return track.artistLinks.map((link, idx) => (
        <React.Fragment key={`${link.name}-${idx}`}>
          {idx > 0 && ', '}
          <button
            type="button"
            className={className}
            onClick={e => {
              e.stopPropagation();
              openArtistFromTrack(link.name, link.browseId);
            }}
            title={`Abrir página de ${link.name}`}
          >
            {link.name}
          </button>
        </React.Fragment>
      ));
    }

    const isMetaSegment = (seg: string) =>
      /(\bvisualiza|\bview|\btocou|\bplay|\breproduç|\bcurtid|\blike|\bm[úu]sica|\bv[íi]deo|\bclipe|\b[áa]lbum|\bplaylist|\bsingle|\bep\b|^\d{4}$|^\d+:\d{2}$|^\d[\d.,\s]*(mil|mi|bi|k|m|b)?$)/i.test(
        seg.trim()
      );

    const segments = (track.artists || '')
      .split(/·|•/)
      .map(s => s.trim())
      .filter(Boolean);

    if (!segments.length) return track.artists;

    const artistSeg = segments.find(s => !isMetaSegment(s));
    if (!artistSeg) {
      // Pure metadata subtitle like "161 mil visualizações" — never treat as a clickable artist
      return <span>{segments.join(' · ')}</span>;
    }

    const parts = artistSeg
      .split(',')
      .map(s => s.trim())
      .filter(s => s && !isMetaSegment(s));

    if (!parts.length) return <span>{track.artists}</span>;

    return parts.map((name, idx) => (
      <React.Fragment key={`${name}-${idx}`}>
        {idx > 0 && ', '}
        <button
          type="button"
          className={className}
          onClick={e => {
            e.stopPropagation();
            openArtistFromTrack(name);
          }}
          title={`Abrir página de ${name}`}
        >
          {name}
        </button>
      </React.Fragment>
    ));
  };

  const renderTrackRow = (
    t: Track,
    i: number,
    list: Track[],
    options?: {
      isPlayingRow?: boolean;
      isQueueRow?: boolean;
      queueIdx?: number;
      keyPrefix?: string;
    }
  ) => {
    const isPlayingRow = options?.isPlayingRow ?? currentTrack?.videoId === t.videoId;
    const key = `${options?.keyPrefix || ''}${t.videoId}-${i}`;
    const playThis = () => playTrackFromList(list, i, options?.isQueueRow ? { preserveQueue: true } : undefined);

    const isQueueRow = Boolean(options?.isQueueRow && typeof options.queueIdx === 'number');
    const qIdx = isQueueRow ? options!.queueIdx! : -1;
    const isDragging = isQueueRow && dragQueueIdx === qIdx;
    const isDragOver = isQueueRow && dragOverQueueIdx === qIdx && dragQueueIdx !== qIdx;
    const isSelected = !isQueueRow && Boolean(selectedTracks[t.videoId]);
    const hasSelection = selectedList.length > 0;

    return (
      <div
        key={key}
        className={`track-row${isPlayingRow ? ' playing' : ''}${isSelected ? ' selected' : ''}${trackMenuKey === key ? ' menu-open' : ''}${!isQueueRow ? ' selectable-row' : ''}${isQueueRow ? ' queue-draggable' : ''}${isDragging ? ' dragging' : ''}${isDragOver ? ' drag-over' : ''}`}
        draggable={isQueueRow}
        onContextMenu={
          isQueueRow
            ? undefined
            : e => {
                e.preventDefault();
                e.stopPropagation();
                setTrackMenuPlOpen(false);
                setTrackMenuKey(key);
              }
        }
        onDragStart={
          isQueueRow
            ? e => {
                setDragQueueIdx(qIdx);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(qIdx));
              }
            : undefined
        }
        onDragOver={
          isQueueRow
            ? e => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverQueueIdx !== qIdx) setDragOverQueueIdx(qIdx);
              }
            : undefined
        }
        onDragLeave={
          isQueueRow
            ? e => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                if (dragOverQueueIdx === qIdx) setDragOverQueueIdx(null);
              }
            : undefined
        }
        onDrop={
          isQueueRow
            ? e => {
                e.preventDefault();
                const fromRaw = e.dataTransfer.getData('text/plain');
                const fromIdx = dragQueueIdx !== null ? dragQueueIdx : Number(fromRaw);
                setDragQueueIdx(null);
                setDragOverQueueIdx(null);
                if (Number.isInteger(fromIdx) && fromIdx >= 0 && fromIdx !== qIdx) {
                  handleMoveQueueItem(fromIdx, qIdx);
                }
              }
            : undefined
        }
        onDragEnd={
          isQueueRow
            ? () => {
                setDragQueueIdx(null);
                setDragOverQueueIdx(null);
              }
            : undefined
        }
      >
        {isQueueRow && (
          <span className="queue-drag-handle" aria-hidden="true" title="Arraste para reordenar">
            <GripVertical size={14} />
          </span>
        )}
        <button
          type="button"
          className="track-thumb-btn"
          onClick={e => {
            if (!isQueueRow && (e.shiftKey || e.ctrlKey || e.metaKey || hasSelection)) {
              e.stopPropagation();
              toggleSelectTrack(t, i, list, options?.keyPrefix || 'list', e.shiftKey);
              return;
            }
            playThis();
          }}
          aria-label={isSelected ? `Desmarcar ${t.title}` : `Reproduzir ${t.title}`}
        >
          <CoverImage className="track-thumb" src={t.cover || undefined} alt="" loading="lazy" />
        </button>

        <div className="track-meta">
          <button type="button" className="track-title-btn" onClick={playThis}>
            <span className="track-title">{t.title}</span>
          </button>
          <div className="track-sub-line">
            {t.artistLinks && t.artistLinks.length > 0 ? (
              <span className="track-artist">
                {t.artistLinks.map((link, idx) => (
                  <React.Fragment key={`${link.name}-${idx}`}>
                    {idx > 0 && ', '}
                    {link.browseId ? (
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => openCollection(link.browseId!)}
                      >
                        {link.name}
                      </button>
                    ) : (
                      <span>{link.name}</span>
                    )}
                  </React.Fragment>
                ))}
              </span>
            ) : (
              <span className="track-artist">{t.artists}</span>
            )}
            {t.album && t.albumBrowseId && !options?.isQueueRow && (
              <>
                <span className="track-sep">·</span>
                <button
                  type="button"
                  className="inline-link-btn muted-link"
                  onClick={() => openCollection(t.albumBrowseId!)}
                >
                  {t.album}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="track-actions">
          {options?.isQueueRow && typeof options.queueIdx === 'number' && (
            <div className="queue-row-btns">
              <button
                type="button"
                className="icon-btn tiny"
                disabled={options.queueIdx === 0}
                onClick={() => handleMoveQueueItem(options.queueIdx!, options.queueIdx! - 1)}
                title="Mover para cima"
                aria-label={`Mover ${t.title} para cima`}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="icon-btn tiny"
                disabled={options.queueIdx >= list.length - 1}
                onClick={() => handleMoveQueueItem(options.queueIdx!, options.queueIdx! + 1)}
                title="Mover para baixo"
                aria-label={`Mover ${t.title} para baixo`}
              >
                <ArrowDown size={14} />
              </button>
              <button
                type="button"
                className="icon-btn tiny"
                onClick={() => handleRemoveQueueItem(options.queueIdx!)}
                title="Remover da fila"
                aria-label={`Remover ${t.title} da fila`}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {t.duration && <span className="track-dur">{t.duration}</span>}
          {!isQueueRow && (
            <button
              type="button"
              className={`track-select-check${isSelected ? ' checked' : ''}${hasSelection ? ' visible' : ''}`}
              aria-label={isSelected ? `Desmarcar ${t.title}` : `Selecionar ${t.title}`}
              aria-pressed={isSelected}
              title={isSelected ? 'Desmarcar' : 'Selecionar em massa (Shift+Clique para intervalo)'}
              onClick={e => {
                e.stopPropagation();
                toggleSelectTrack(t, i, list, options?.keyPrefix || 'list', e.shiftKey);
              }}
            >
              <span className="track-select-circle" aria-hidden="true">
                {isSelected ? '✓' : ''}
              </span>
            </button>
          )}
          {!isQueueRow && (
            <div className="track-more-wrap" ref={trackMenuKey === key ? trackMenuRef : undefined}>
              <button
                type="button"
                className={`icon-btn tiny track-more-btn${trackMenuKey === key ? ' active' : ''}`}
                onClick={e => {
                  e.stopPropagation();
                  setTrackMenuPlOpen(false);
                  setTrackMenuKey(prev => (prev === key ? null : key));
                }}
                title="Mais opções"
                aria-label={`Mais opções para ${t.title}`}
                aria-expanded={trackMenuKey === key}
              >
                <MoreVertical size={15} />
              </button>

              {trackMenuKey === key && (
                <div className="track-more-menu" role="menu" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    onClick={() => {
                      enqueueTrack(t, 'next');
                      setTrackMenuKey(null);
                    }}
                  >
                    <ListStart size={14} />
                    <span>{tr.playNext}</span>
                  </button>
                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    onClick={() => {
                      enqueueTrack(t, 'end');
                      setTrackMenuKey(null);
                    }}
                  >
                    <ListEnd size={14} />
                    <span>{tr.addToQueue}</span>
                  </button>

                  <div className="track-more-divider" />

                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    aria-expanded={trackMenuPlOpen}
                    onClick={() => setTrackMenuPlOpen(v => !v)}
                  >
                    <ListPlus size={14} />
                    <span>{tr.addToPlaylist}</span>
                  </button>
                  {trackMenuPlOpen && (
                    <div className="track-more-pl-sub">
                      {!loggedIn ? (
                        <div className="track-more-sub-empty">Entre na conta Google.</div>
                      ) : playlists.filter(p => !p.isLiked && p.id !== 'LM').length === 0 ? (
                        <div className="track-more-sub-empty">Nenhuma playlist encontrada.</div>
                      ) : (
                        playlists
                          .filter(p => !p.isLiked && p.id !== 'LM')
                          .map(pl => (
                            <button
                              key={`tm-pl-${pl.id}`}
                              type="button"
                              className="track-more-sub-item"
                              onClick={async () => {
                                const res = await window.potlyfy.editPlaylist?.(pl.id, {
                                  addVideoIds: [t.videoId]
                                });
                                setTrackMenuKey(null);
                                setTrackMenuPlOpen(false);
                                if (res?.ok) {
                                  if (collection?.type === 'playlist' && collection.id === pl.id) {
                                    setCollection(prev =>
                                      prev && prev.id === pl.id && !prev.tracks.some(x => x.videoId === t.videoId)
                                        ? { ...prev, tracks: [...prev.tracks, t] }
                                        : prev
                                    );
                                  }
                                  showToast(`Adicionada em "${pl.title}"`);
                                  pushLog('info', `Adicionada "${t.title}" em "${pl.title}"`);
                                } else {
                                  showToast(res?.error || 'Não foi possível adicionar.');
                                }
                              }}
                            >
                              {pl.title}
                            </button>
                          ))
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    onClick={() => {
                      const vid = t.videoId;
                      const prevSnap = new Set(likedIds);
                      const willLike = !prevSnap.has(vid);
                      const apply = (s: Set<string>) => {
                        setLikedIds(s);
                        try {
                          localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(s)));
                        } catch {}
                      };
                      const next = new Set(prevSnap);
                      if (willLike) next.add(vid);
                      else next.delete(vid);
                      apply(next);
                      setTrackMenuKey(null);
                      window.potlyfy
                        .rateSong?.(vid, willLike)
                        .then(res => {
                          if (res?.synced) {
                            showToast(willLike ? 'Salva em Músicas que gostei' : 'Removida das curtidas');
                            pushLog('info', willLike ? `Curtida salva: ${t.title}` : `Curtida removida: ${t.title}`);
                          } else if (loggedIn && res && !res.ok) {
                            apply(prevSnap);
                            showToast('Não foi possível atualizar a curtida.');
                          } else {
                            showToast(willLike ? 'Curtida salva localmente' : 'Curtida removida');
                          }
                        })
                        .catch(() => {
                          if (loggedIn) {
                            apply(prevSnap);
                            showToast('Falha de conexão ao atualizar curtida.');
                          }
                        });
                    }}
                  >
                    <Heart
                      size={14}
                      fill={likedIds.has(t.videoId) ? 'currentColor' : 'none'}
                      color={likedIds.has(t.videoId) ? '#ff4f7a' : 'currentColor'}
                    />
                    <span>{likedIds.has(t.videoId) ? 'Remover curtida' : 'Curtir música'}</span>
                  </button>

                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    disabled={downloads[t.videoId]?.status === 'downloading'}
                    onClick={() => {
                      setTrackMenuKey(null);
                      handleDownloadTrack(t);
                    }}
                  >
                    {downloads[t.videoId]?.status === 'downloading' ? (
                      <Loader2 size={14} className="spin" />
                    ) : downloads[t.videoId]?.status === 'done' ? (
                      <Check size={14} color="#34d399" />
                    ) : (
                      <Download size={14} />
                    )}
                    <span>
                      {downloads[t.videoId]?.status === 'downloading'
                        ? `${tr.downloadingTrack} ${downloads[t.videoId]?.pct ?? 0}%`
                        : downloads[t.videoId]?.status === 'done'
                          ? tr.downloadedTrack
                          : tr.downloadTrack}
                    </span>
                  </button>

                  <div className="track-more-divider" />

                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    onClick={() => {
                      const first = t.artistLinks?.[0];
                      setTrackMenuKey(null);
                      openArtistFromTrack(first?.name || t.artists, first?.browseId);
                    }}
                  >
                    <User size={14} />
                    <span>{tr.goToArtist}</span>
                  </button>
                  {t.albumBrowseId && (
                    <button
                      type="button"
                      className="track-more-item"
                      role="menuitem"
                      onClick={() => {
                        setTrackMenuKey(null);
                        openCollection(t.albumBrowseId!);
                      }}
                    >
                      <Disc3 size={14} />
                      <span>{tr.goToAlbum}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="track-more-item"
                    role="menuitem"
                    onClick={() => {
                      const url = `https://music.youtube.com/watch?v=${t.videoId}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      showToast('Link do YouTube Music copiado!');
                      setTrackMenuKey(null);
                    }}
                  >
                    <Copy size={14} />
                    <span>{tr.copyLink}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderCard = (item: CardItem, keyPrefix = '', opts?: { isCommunityCard?: boolean }) => {
    const isArtist = item.type === 'artist';
    const isLikedPl = !item.cover && (item.id === 'LM' || item.browseId === 'VLLM');
    const isCommunity = Boolean(opts?.isCommunityCard);
    return (
      <button
        key={`${keyPrefix}${item.id}-${item.title}`}
        type="button"
        className={`media-card${isArtist ? ' artist-card' : ''}${isCommunity ? ' community-card' : ''}`}
        onClick={() => handleCardClick(item)}
      >
        {isLikedPl ? (
          <div className="media-card-liked">
            <Heart size={42} fill="currentColor" color="currentColor" />
          </div>
        ) : (
          <div className="media-card-thumb-wrap">
            <CoverImage
              src={item.cover || undefined}
              alt=""
              loading="lazy"
              onArtFail={() => {
                const scope =
                  view === 'explore'
                    ? 'explore'
                    : view === 'library'
                      ? 'library'
                      : view === 'collection'
                        ? 'collection'
                        : 'home';
                scheduleAutoArtRefresh(scope);
              }}
            />
            {isCommunity && item.authorAvatar && (
              <CoverImage
                className="community-avatar-badge"
                src={item.authorAvatar}
                alt=""
                loading="lazy"
                fallbackArtSize={64}
              />
            )}
          </div>
        )}
        <span className="media-card-title">{item.title}</span>
        {!isArtist && item.subtitle && <span className="media-card-sub">{item.subtitle}</span>}
      </button>
    );
  };

  const renderErrorBanner = (message: string | null, onRetry: () => void, label = 'Tentar novamente') => {
    if (!message) return null;
    return (
      <div className="error-banner" role="alert">
        <div className="error-banner-text">
          <AlertCircle size={18} />
          <span>{message}</span>
        </div>
        <button type="button" className="pill-btn primary" onClick={onRetry}>
          <RefreshCw size={14} />
          <span>{label}</span>
        </button>
      </div>
    );
  };

  const searchIsEmpty = useMemo(() => {
    if (!searchData) return false;
    return (
      searchData.songs.length === 0 &&
      searchData.artists.length === 0 &&
      searchData.albums.length === 0 &&
      searchData.playlists.length === 0
    );
  }, [searchData]);

  const libraryIsEmpty = useMemo(() => {
    if (!libraryData || !libraryData.loggedIn) return false;
    return (
      libraryData.playlists.length === 0 &&
      libraryData.albums.length === 0 &&
      libraryData.artists.length === 0 &&
      libraryData.songs.length === 0
    );
  }, [libraryData]);

  const fallbackVideoStyle: React.CSSProperties | undefined =
    showFallbackVideo && fallbackRect
      ? {
          position: 'fixed',
          top: fallbackRect.top,
          left: fallbackRect.left,
          width: fallbackRect.width,
          height: fallbackRect.height,
          zIndex: 25
        }
      : undefined;

  return (
    <div className="app-shell">
      {/* Master <audio> element (continuous master clock in dual mode) */}
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        onTimeUpdate={e => {
          if (isFallbackRef.current) return;
          const t = e.currentTarget.currentTime;
          setCurrentTime(t);
          const v = videoRef.current;
          if (
            v &&
            expandedRef.current &&
            mediaViewRef.current === 'clip' &&
            v.readyState >= 1
          ) {
            if (Math.abs(v.currentTime - t) > 0.35) {
              try {
                v.currentTime = t;
              } catch {}
            }
            if (playingRef.current && v.paused) {
              v.play().catch(() => {});
            }
          }
        }}
        onDurationChange={e => {
          if (isFallbackRef.current) return;
          const d = e.currentTarget.duration;
          setDuration(Number.isFinite(d) && d >= 0 ? d : 0);
        }}
        onEnded={() => {
          if (isFallbackRef.current) return;
          advanceTrack(true);
        }}
        onError={() => handleMediaError('audio')}
      />

      {/* Persistent fallback muxed <video> mounted at .app-shell level (never unmounted on expand/collapse) */}
      <video
        ref={fallbackVideoRef}
        crossOrigin="anonymous"
        playsInline
        className={showFallbackVideo ? 'expanded-video fallback-video-active' : 'fallback-video-hidden'}
        style={fallbackVideoStyle}
        aria-hidden={!showFallbackVideo}
        onClick={showFallbackVideo ? togglePlay : undefined}
        onTimeUpdate={e => {
          if (!isFallbackRef.current) return;
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onDurationChange={e => {
          if (!isFallbackRef.current) return;
          const d = e.currentTarget.duration;
          setDuration(Number.isFinite(d) && d >= 0 ? d : 0);
        }}
        onEnded={() => {
          if (!isFallbackRef.current) return;
          advanceTrack(true);
        }}
        onError={() => handleMediaError('fallback')}
      />

      {/* Top Bar */}
      <header className="topbar">
        <button type="button" className="brand" onClick={navigateHome}>
          <div className="brand-dot">
            <Music2 size={15} color="currentColor" />
          </div>
          <span>Potlyfy</span>
          {playerSettings.showPerfHud && lastLoadMs !== null && (
            <span className="status-chip">{lastLoadMs} ms</span>
          )}
        </button>

        <form
          ref={searchBoxRef}
          className="search-form"
          onSubmit={handleSearchSubmit}
          onBlur={e => {
            if (!searchBoxRef.current?.contains(e.relatedTarget as Node | null)) {
              setSuggestionsOpen(false);
              setActiveSuggestionIdx(-1);
            }
          }}
        >
          <Search size={16} color="rgba(245,246,248,0.6)" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onFocus={() => setSuggestionsOpen(true)}
            onChange={e => {
              setSearchQuery(e.target.value);
              setSuggestionsOpen(true);
            }}
            onKeyDown={e => {
              if (!suggestions.length) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSuggestionsOpen(true);
                setActiveSuggestionIdx(idx => (idx + 1) % suggestions.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveSuggestionIdx(idx => (idx <= 0 ? suggestions.length - 1 : idx - 1));
              } else if (e.key === 'Escape') {
                setSuggestionsOpen(false);
                setActiveSuggestionIdx(-1);
              }
            }}
            placeholder={tr.searchPlaceholder}
            aria-label={tr.searchLabel}
            aria-expanded={suggestionsOpen && suggestions.length > 0}
            aria-autocomplete="list"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={handleClearSearch}
              title="Limpar busca"
              aria-label="Limpar busca"
            >
              <X size={14} />
            </button>
          )}

          {suggestionsOpen && suggestions.length > 0 && (
            <div className="search-suggestions" role="listbox" aria-label="Sugestões de busca">
              {suggestions.map((sug, idx) => (
                <button
                  key={`${sug.text}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activeSuggestionIdx}
                  className={`suggestion-item${idx === activeSuggestionIdx ? ' active' : ''}`}
                  onMouseDown={ev => {
                    ev.preventDefault();
                    setSearchQuery(sug.text);
                    runSearch(sug.text, searchFilter);
                  }}
                >
                  <Search size={14} />
                  <span>{sug.text}</span>
                </button>
              ))}
            </div>
          )}
        </form>

        <div className="topbar-actions">
          <button
            type="button"
            className="pill-btn"
            onClick={() => {
              if (view === 'explore') openExplore(true);
              else if (view === 'library') openLibrary(true);
              else if (view === 'collection' && activeBrowseId) openCollection(activeBrowseId, true, false);
              else refreshAll(true);
            }}
            title="Atualizar página atual"
            aria-label="Atualizar"
          >
            <RefreshCw size={14} />
          </button>
          <div className="notif-menu-wrap" ref={notifMenuRef}>
            <button
              type="button"
              className="icon-btn topbar-notif-btn"
              onClick={() => {
                const next = !notifOpen;
                setNotifOpen(next);
                setAccountMenuOpen(false);
                if (next && loggedIn) fetchNotifications(false);
              }}
              title="Lançamentos e notificações"
              aria-label={unreadNotifCount > 0 ? `Notificações (${unreadNotifCount} não lidas)` : 'Notificações'}
              aria-expanded={notifOpen}
            >
              <Bell size={17} />
              {unreadNotifCount > 0 && (
                <span className="notif-badge" aria-label={`${unreadNotifCount} não lidas`}>
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="notif-dropdown" role="region" aria-label="Notificações de lançamentos">
                <div className="notif-dropdown-header">
                  <strong>{tr.releases}</strong>
                  <div className="notif-header-actions">
                    {loggedIn && notifItems.length > 0 && (
                      <button
                        type="button"
                        className="notif-text-btn"
                        onClick={markAllNotificationsRead}
                      >
                        {tr.markRead}
                      </button>
                    )}
                    {loggedIn && (
                      <button
                        type="button"
                        className="icon-btn tiny"
                        onClick={() => fetchNotifications(true)}
                        title="Atualizar notificações"
                        aria-label="Atualizar notificações"
                      >
                        <RefreshCw size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="notif-list">
                  {!loggedIn ? (
                    <div className="notif-empty">
                      Entre com sua conta Google para ver lançamentos dos cantores que você acompanha.
                    </div>
                  ) : notifLoading && notifItems.length === 0 ? (
                    <div className="notif-empty">Buscando novidades...</div>
                  ) : notifItems.length === 0 ? (
                    <div className="notif-empty">Nenhuma novidade por enquanto.</div>
                  ) : (
                    notifItems.map(item => {
                      const isUnread = item.isUnread && !notifSeenIds.has(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`notif-item${isUnread ? ' unread' : ''}`}
                          onClick={() => {
                            const next = new Set(notifSeenIds);
                            next.add(item.id);
                            setNotifSeenIds(next);
                            try {
                              localStorage.setItem(
                                'potlyfy.native.notifSeen.v1',
                                JSON.stringify(Array.from(next).slice(-120))
                              );
                            } catch {}
                            setNotifOpen(false);
                            if (item.browseId) {
                              openCollection(item.browseId);
                            } else if (item.videoId) {
                              playTrackFromList(
                                [
                                  {
                                    videoId: item.videoId,
                                    title: item.title,
                                    artists: '',
                                    cover: item.cover
                                  }
                                ],
                                0
                              );
                            }
                          }}
                        >
                          {item.cover ? (
                            <img src={item.cover} alt="" className="notif-thumb" />
                          ) : (
                            <div className="notif-thumb placeholder">
                              <Music2 size={14} />
                            </div>
                          )}
                          <div className="notif-meta">
                            <span className="notif-title">{item.title}</span>
                            {item.time && <span className="notif-time">{item.time}</span>}
                          </div>
                          {isUnread && <span className="notif-dot" aria-hidden="true" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="icon-btn topbar-gear-btn"
            onClick={() => {
              setSettingsTab('library');
              setAppearanceOpen(true);
            }}
            title="Configurações (Ctrl+Shift+P para Aparência)"
            aria-label="Configurações"
          >
            <Settings size={18} />
          </button>
          {loggedIn ? (
            <div className="account-menu-wrap" ref={accountMenuRef}>
              <button
                type="button"
                className="account-avatar-btn"
                onClick={() => {
                  setAccountMenuOpen(v => !v);
                  setNotifOpen(false);
                }}
                title={account.name ? `${account.name} — Conta Google` : 'Conta Google'}
                aria-label="Conta Google"
                aria-expanded={accountMenuOpen}
              >
                {account.avatar ? (
                  <img src={account.avatar} alt={account.name || 'Conta Google'} />
                ) : (
                  <span>{(account.name || 'G').slice(0, 1).toUpperCase()}</span>
                )}
              </button>
              {accountMenuOpen && (
                <div className="account-dropdown" role="menu">
                  <div className="account-dropdown-header">
                    <strong>{account.name || 'Conta Google'}</strong>
                    <span>{account.email || account.handle || 'Conectado ao YouTube Music'}</span>
                  </div>
                  <button
                    type="button"
                    className="account-dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setSettingsTab('library');
                      setAppearanceOpen(true);
                    }}
                  >
                    <Settings size={14} />
                    <span>{tr.accountSettings}</span>
                  </button>
                  <button
                    type="button"
                    className="account-dropdown-item danger"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      handleLogout();
                    }}
                  >
                    <LogOut size={14} />
                    <span>{tr.signOut}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="pill-btn primary"
              onClick={handleLogin}
              title="Entrar com sua conta Google"
              aria-label="Entrar"
            >
              <LogIn size={14} />
              <span>{tr.signIn}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="workspace">
        {/* Sidebar */}
        <aside className="sidebar" style={{ width: guideWidth }}>
          <nav className="sidebar-nav" aria-label="Navegação principal">
            <button
              type="button"
              className={`nav-item${!expanded && view === 'home' ? ' active' : ''}`}
              onClick={navigateHome}
            >
              <Home size={18} />
              <span className="nav-title">{tr.home}</span>
            </button>
            <button
              type="button"
              className={`nav-item${!expanded && view === 'explore' ? ' active' : ''}`}
              onClick={() => openExplore(false)}
            >
              <Compass size={18} />
              <span className="nav-title">{tr.explore}</span>
            </button>
            <button
              type="button"
              className={`nav-item${!expanded && view === 'library' ? ' active' : ''}`}
              onClick={() => openLibrary(false)}
            >
              <Library size={18} />
              <span className="nav-title">{tr.library}</span>
            </button>
          </nav>

          <div className="sidebar-playlists">
            {!loggedIn && (
              <div className="sidebar-hint">
                {tr.signInHint}
              </div>
            )}
            {loggedIn && errors.library && playlists.length === 0 && (
              <div className="sidebar-error" role="alert">
                <span>{errors.library}</span>
                <button type="button" className="pill-btn" onClick={() => refreshAll(true)}>
                  Tentar novamente
                </button>
              </div>
            )}
            {playlists.map(pl => (
              <button
                key={pl.browseId}
                type="button"
                className={`nav-item${!expanded && view === 'collection' && activeBrowseId === pl.browseId ? ' active' : ''}`}
                onClick={() => openCollection(pl.browseId)}
              >
                {pl.isLiked ? (
                  <div className="nav-cover-liked">
                    <Heart size={18} fill="currentColor" color="currentColor" />
                  </div>
                ) : (
                  <CoverImage
                    className="nav-cover"
                    src={pl.cover || undefined}
                    alt=""
                    loading="lazy"
                    fallbackArtSize={128}
                    onArtFail={() => scheduleAutoArtRefresh('playlists')}
                  />
                )}
                <div className="nav-text">
                  <span className="nav-title">{pl.isLiked ? tr.likedSongs : pl.title}</span>
                  {pl.subtitle && <span className="nav-sub">{pl.isLiked ? tr.autoPlaylist : pl.subtitle}</span>}
                </div>
              </button>
            ))}
          </div>

          <div
            className="sidebar-grip"
            onPointerDown={startResizeSidebar}
            onDoubleClick={() => {
              setGuideWidth(272);
              try {
                localStorage.setItem(GUIDE_KEY, '272');
              } catch {}
            }}
            title="Arraste para redimensionar"
          />
        </aside>

        {/* Expanded Now Playing Overlay */}
        {expanded && currentTrack && (
          <section className="expanded-view" aria-label="Player expandido">
            <div className={`expanded-left${showInlineLyrics ? ' with-lyrics' : ''}`}>
              <div className="expanded-top-bar">
                <div className="view-pill" role="tablist" aria-label="Modo de exibição">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mediaView === 'cover' || !hasVideo}
                    className={mediaView === 'cover' || !hasVideo ? 'active' : ''}
                    onClick={() => setMediaView('cover')}
                  >
                    {tr.cover}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mediaView === 'clip' && hasVideo}
                    className={mediaView === 'clip' && hasVideo ? 'active' : ''}
                    disabled={!hasVideo}
                    onClick={() => setMediaView('clip')}
                  >
                    {tr.clip}
                  </button>
                </div>
                {(loadingLyrics || hasAvailableLyrics) && (
                  <button
                    type="button"
                    className={`pill-btn compact inline-lyrics-toggle${showInlineLyrics ? ' active' : ''}`}
                    onClick={() => {
                      if (sideTab === 'lyrics') {
                        setSideTab('queue');
                        setPlayerSettings(s => ({ ...s, inlineLyrics: true }));
                      } else {
                        setPlayerSettings(s => ({ ...s, inlineLyrics: !s.inlineLyrics }));
                      }
                    }}
                    aria-pressed={showInlineLyrics}
                    title={showInlineLyrics ? 'Ocultar letra ao lado da capa' : 'Mostrar letra ao lado da capa'}
                  >
                    <AlignLeft size={14} />
                    <span>{tr.lyrics}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn tiny expanded-fs-btn"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'Sair da tela cheia (F11)' : 'Tela cheia'}
                  aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                >
                  {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              </div>

              {errors.stream && (
                <div className="expanded-error-wrap">
                  {renderErrorBanner(errors.stream, retryStream)}
                </div>
              )}

              <div className={`expanded-stage${showInlineLyrics ? ' with-lyrics' : ''}`}>
                <div className="expanded-media-col">
                  {showPrimaryClipVideo ? (
                    <video
                      ref={videoRef}
                      className="expanded-video"
                      src={streamUrls?.videoUrl}
                      muted
                      playsInline
                      onClick={togglePlay}
                      onLoadedMetadata={syncPrimaryVideoToAudio}
                      onCanPlay={syncPrimaryVideoToAudio}
                      onError={() => handleMediaError('video')}
                    />
                  ) : showFallbackVideo ? (
                    <div ref={fallbackSlotRef} className="expanded-video-slot" aria-label="Player de vídeo" />
                  ) : (
                    <CoverImage
                      className={`expanded-art${playing ? '' : ' paused'}`}
                      src={currentTrack.cover || undefined}
                      alt={currentTrack.title}
                      onClick={togglePlay}
                      fallbackArtSize={512}
                    />
                  )}

                  <div className="expanded-track-caption">
                    <h2>{currentTrack.title}</h2>
                    <p className="caption-artists">{renderTrackArtists(currentTrack, 'inline-link-btn caption-artist-link')}</p>
                    <div className="caption-meta-row">
                      {(() => {
                        const viewSeg = (currentTrack.artists || '')
                          .split(/·|•/)
                          .map(s => s.trim())
                          .find(s => /visualiza|view|tocou|reproduç|play/i.test(s));
                        return viewSeg ? <span className="caption-views">{viewSeg}</span> : null;
                      })()}
                      <span className="caption-time">
                        <strong>{formatTime(currentTime)}</strong>
                        {duration > 0 ? ` / ${formatTime(duration)}` : ''}
                      </span>
                      <button
                        type="button"
                        className={`icon-btn tiny mini-like-btn${isCurrentLiked ? ' liked' : ''}`}
                        onClick={toggleLikeCurrent}
                        title={isCurrentLiked ? 'Remover curtida' : 'Curtir música'}
                        aria-label={isCurrentLiked ? 'Remover curtida' : 'Curtir música'}
                        aria-pressed={isCurrentLiked}
                      >
                        <Heart size={15} fill={isCurrentLiked ? 'currentColor' : 'none'} color="currentColor" />
                      </button>
                      <button
                        type="button"
                        className={`icon-btn tiny mini-copy-btn${copiedLinkKey === `exp:${currentTrack.videoId}` ? ' copied' : ''}`}
                        onClick={() =>
                          handleCopyLink(
                            `https://music.youtube.com/watch?v=${currentTrack.videoId}`,
                            `exp:${currentTrack.videoId}`
                          )
                        }
                        title={tr.copyLink}
                        aria-label={tr.copyLink}
                      >
                        {copiedLinkKey === `exp:${currentTrack.videoId}` ? (
                          <Check size={14} />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {showInlineLyrics && (
                  <SpotifyLyrics
                    trackId={currentTrack.videoId}
                    text={lyrics.text}
                    synced={lyrics.synced}
                    footer={lyrics.footer}
                    loading={loadingLyrics}
                    currentTime={currentTime}
                    duration={duration}
                    playing={playing}
                    getCurrentTime={getLiveCurrentTime}
                    onSeek={handleSeek}
                    onClose={() => setPlayerSettings(s => ({ ...s, inlineLyrics: false }))}
                  />
                )}
              </div>
            </div>

            <div className="side-panel">
              <div className="side-tabs" role="tablist" aria-label="Painel lateral do player">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'queue'}
                  className={sideTab === 'queue' ? 'active' : ''}
                  onClick={() => setSideTab('queue')}
                >
                  {tr.upNext} ({queue.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'related'}
                  className={sideTab === 'related' ? 'active' : ''}
                  onClick={() => setSideTab('related')}
                >
                  {tr.related}
                </button>
              </div>

              <div className="side-body">
                {sideTab === 'queue' && (
                  <>
                    {queue.length > 0 && (
                      <div className="queue-header-bar">
                        <span className="queue-count-label">
                          {tr.tracksInQueue(queue.length)}
                        </span>
                        <button type="button" className="pill-btn compact" onClick={handleClearQueue}>
                          <Trash2 size={13} />
                          <span>{tr.clearQueue}</span>
                        </button>
                      </div>
                    )}
                    {queue.length === 0 ? (
                      <div className="empty-state compact">
                        <p>{tr.queueEmpty}</p>
                      </div>
                    ) : (
                      queue.map((t, i) =>
                        renderTrackRow(t, i, queue, {
                          isPlayingRow: i === queueIndex,
                          isQueueRow: true,
                          queueIdx: i,
                          keyPrefix: 'q-'
                        })
                      )
                    )}
                  </>
                )}

                {sideTab === 'lyrics' && (
                  <div className="lyrics-box">
                    {loadingLyrics ? 'Carregando letra...' : lyrics.text || 'Letra indisponível para esta faixa.'}
                    {!loadingLyrics && lyrics.footer && (
                      <div className="lyrics-footer">{lyrics.footer}</div>
                    )}
                  </div>
                )}

                {sideTab === 'related' && (
                  <div className="related-box">
                    {loadingRelated && <div className="shelf-status">Carregando relacionados...</div>}
                    {relatedError &&
                      renderErrorBanner(relatedError, () => fetchRelatedForTrack(currentTrack.videoId))}
                    {!loadingRelated && !relatedError && relatedData && (
                      <>
                        {relatedData.description && (
                          <p className="related-desc">{relatedData.description}</p>
                        )}
                        {relatedData.tracks.length > 0 && (
                          <div className="related-section">
                            <h3>Faixas recomendadas</h3>
                            {relatedData.tracks.map((t, i) =>
                              renderTrackRow(t, i, relatedData.tracks, { keyPrefix: 'rel-' })
                            )}
                          </div>
                        )}
                        {relatedData.shelves.map((shelf, sIdx) => (
                          <div className="related-section" key={`${shelf.title}-${sIdx}`}>
                            <h3>{shelf.title}</h3>
                            <div className="card-row compact-cards">
                              {shelf.items.map(item => renderCard(item, `rel-${sIdx}-`))}
                            </div>
                          </div>
                        ))}
                        {!relatedData.description &&
                          relatedData.tracks.length === 0 &&
                          relatedData.shelves.length === 0 && (
                            <div className="empty-state compact">
                              <p>Nenhuma recomendação disponível para esta faixa.</p>
                            </div>
                          )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Persistent <main> so scrollTop is preserved across expand/collapse */}
        <main
          ref={mainRef}
          className="main-scroll"
          hidden={Boolean(expanded && currentTrack)}
          onScroll={e => {
            if (e.currentTarget.hidden || expandedRef.current || loadingPage) return;
            scrollPositionsRef.current[getScrollKey(view, activeBrowseId)] = e.currentTarget.scrollTop;
          }}
        >
          {loadingPage && <div className="shelf">Carregando...</div>}

          {!loadingPage && view === 'home' && (
            <>
              {renderErrorBanner(errors.home, () => refreshAll(true))}

              {playlists.length > 0 && (
                <section className="shelf home-playlists-shelf">
                  <h2>{tr.yourPlaylists}</h2>
                  <div className="card-row">
                    {playlists.slice(0, 10).map(pl =>
                      renderCard(
                        {
                          id: pl.id,
                          type: 'playlist',
                          title: pl.isLiked ? tr.likedSongs : pl.title,
                          subtitle: pl.isLiked ? tr.autoPlaylist : (pl.subtitle || 'Playlist'),
                          cover: pl.cover,
                          browseId: pl.browseId
                        },
                        'mypl-'
                      )
                    )}
                  </div>
                </section>
              )}

              {spotifyPlaylists.length > 0 && (
                <section className="shelf spotify-playlists-shelf">
                  <h2>{tr.spotifyPlaylists}</h2>
                  <div className="card-row">
                    {spotifyPlaylists.slice(0, 14).map(pl =>
                      renderCard(
                        {
                          id: `spotify:pl:${pl.id}`,
                          type: 'playlist',
                          title: pl.name,
                          subtitle: pl.tracksTotal > 0 ? `Spotify · ${pl.tracksTotal}` : 'Spotify',
                          cover: pl.cover,
                          browseId: `spotify:pl:${pl.id}`
                        },
                        'sppl-home-'
                      )
                    )}
                  </div>
                </section>
              )}

              {spotifyTopTracks.length > 0 && (
                <section className="shelf spotify-top-shelf">
                  <h2>{tr.fromYourSpotify}</h2>
                  <div className="card-row">
                    {spotifyTopTracks.map(track =>
                      renderCard(
                        {
                          id: track.videoId,
                          type: 'song',
                          title: track.title,
                          subtitle: track.artists,
                          cover: track.cover,
                          videoId: track.videoId
                        },
                        'sptop-home-'
                      )
                    )}
                  </div>
                </section>
              )}

              {homeArtists.length > 0 && (
                <section className="shelf home-artists-shelf">
                  <h2>{tr.yourArtists}</h2>
                  <div className="card-row">
                    {homeArtists.map(artist => renderCard({ ...artist, type: 'artist' }, 'myart-'))}
                  </div>
                </section>
              )}

              {forYouTracks.length > 0 && (
                <section className="shelf for-you-shelf">
                  <h2>{tr.recommendedForYou}</h2>
                  <div className="card-row">
                    {forYouTracks.map(track =>
                      renderCard(
                        {
                          id: track.videoId,
                          type: 'song',
                          title: track.title,
                          subtitle: track.artists,
                          cover: track.cover,
                          videoId: track.videoId
                        },
                        'foryou-home-'
                      )
                    )}
                  </div>
                </section>
              )}

              {shelves.map((shelf, idx) => (
                <section className="shelf" key={`${shelf.title}-${idx}`}>
                  <h2>{shelf.title}</h2>
                  <div className="card-row">
                    {shelf.items.map(item => renderCard(item, `home-${idx}-`))}
                  </div>
                </section>
              ))}
            </>
          )}

          {!loadingPage && view === 'explore' && (() => {
            const communityShelf = exploreShelves.find(
              s => s.isCommunity || /da comunidade|from the community|playlists da comunidade/i.test(s.title || '')
            );
            const otherExploreShelves = communityShelf
              ? exploreShelves.filter(s => s !== communityShelf)
              : exploreShelves;
            const scrollCommunity = (dir: -1 | 1) => {
              const el = communityCarouselRef.current;
              if (!el) return;
              const delta = Math.max(320, Math.round(el.clientWidth * 0.78)) * dir;
              if (typeof el.scrollBy === 'function') {
                el.scrollBy({ left: delta, behavior: 'smooth' });
              } else {
                el.scrollLeft += delta;
              }
            };
            return (
              <>
                {renderErrorBanner(errors.explore, () => openExplore(true))}
                {communityShelf && communityShelf.items.length > 0 && (
                  <section className="shelf community-shelf" aria-label={tr.fromCommunity}>
                    <div className="shelf-header-row community-shelf-header">
                      <h2>{communityShelf.title || tr.fromCommunity}</h2>
                      <div className="community-shelf-actions">
                        <button
                          type="button"
                          className="pill-btn compact community-more-btn"
                          onClick={() => {
                            if (communityShelf.moreBrowseId && !communityExpanded) {
                              openCollection(communityShelf.moreBrowseId);
                            } else {
                              setCommunityExpanded(v => !v);
                            }
                          }}
                        >
                          {communityExpanded ? tr.less : tr.more}
                        </button>
                        {!communityExpanded && (
                          <div className="carousel-nav-btns">
                            <button
                              type="button"
                              className="carousel-arrow-btn"
                              onClick={() => scrollCommunity(-1)}
                              aria-label={tr.prev}
                              title={tr.prev}
                            >
                              <ChevronLeft size={16} />
                            </button>
                            <button
                              type="button"
                              className="carousel-arrow-btn"
                              onClick={() => scrollCommunity(1)}
                              aria-label={tr.next}
                              title={tr.next}
                            >
                              <ChevronRight size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <div
                      ref={communityCarouselRef}
                      className={communityExpanded ? 'card-row' : 'community-carousel'}
                    >
                      {communityShelf.items.map(item =>
                        renderCard(item, 'exp-comm-', { isCommunityCard: true })
                      )}
                    </div>
                  </section>
                )}
                {forYouTracks.length > 0 && (
                  <section className="shelf for-you-shelf">
                    <h2>{tr.recommendedForYou}</h2>
                    <div className="card-row">
                      {forYouTracks.map(track =>
                        renderCard(
                          {
                            id: track.videoId,
                            type: 'song',
                            title: track.title,
                            subtitle: track.artists,
                            cover: track.cover,
                            videoId: track.videoId
                          },
                          'foryou-exp-'
                        )
                      )}
                    </div>
                  </section>
                )}
                {spotifyTopTracks.length > 0 && (
                  <section className="shelf spotify-top-shelf">
                    <h2>{tr.fromYourSpotify}</h2>
                    <div className="card-row">
                      {spotifyTopTracks.map(track =>
                        renderCard(
                          {
                            id: track.videoId,
                            type: 'song',
                            title: track.title,
                            subtitle: track.artists,
                            cover: track.cover,
                            videoId: track.videoId
                          },
                          'sptop-exp-'
                        )
                      )}
                    </div>
                  </section>
                )}
                {otherExploreShelves.map((shelf, idx) => (
                  <section className="shelf" key={`${shelf.title}-${idx}`}>
                    <h2>{shelf.title}</h2>
                    <div className="card-row">
                      {shelf.items.map(item => renderCard(item, `exp-${idx}-`))}
                    </div>
                  </section>
                ))}
              </>
            );
          })()}

          {!loadingPage && view === 'library' && (
            <>
              {renderErrorBanner(errors.library, () => openLibrary(true))}
              {spotifyPlaylists.length > 0 && (
                <section className="shelf spotify-playlists-shelf">
                  <h2>{tr.spotifyPlaylists}</h2>
                  <div className="card-row">
                    {spotifyPlaylists.map(pl =>
                      renderCard(
                        {
                          id: `spotify:pl:${pl.id}`,
                          type: 'playlist',
                          title: pl.name,
                          subtitle: pl.tracksTotal > 0 ? `Spotify · ${pl.tracksTotal}` : 'Spotify',
                          cover: pl.cover,
                          browseId: `spotify:pl:${pl.id}`
                        },
                        'sppl-lib-'
                      )
                    )}
                  </div>
                </section>
              )}
              {!loggedIn ? (
                <section className="shelf empty-state">
                  <h2>Entre para acessar sua Biblioteca</h2>
                  <p>
                    Conecte sua conta Google para visualizar playlists pessoais, álbuns salvos, artistas seguidos e músicas que você gostou.
                  </p>
                  <button type="button" className="pill-btn primary" onClick={handleLogin}>
                    <LogIn size={15} />
                    <span>Entrar com Google</span>
                  </button>
                </section>
              ) : libraryData && libraryIsEmpty && !errors.library ? (
                <section className="shelf empty-state">
                  <h2>Sua biblioteca está vazia</h2>
                  <p>
                    Salve músicas, álbuns, playlists ou artistas no YouTube Music para vê-los organizados aqui.
                  </p>
                  <button type="button" className="pill-btn" onClick={() => openLibrary(true)}>
                    <RefreshCw size={14} />
                    <span>Atualizar biblioteca</span>
                  </button>
                </section>
              ) : (
                libraryData && (
                  <>
                    {libraryData.playlists.length > 0 && (
                      <section className="shelf">
                        <h2>Playlists</h2>
                        <div className="card-row">
                          {libraryData.playlists.map(pl =>
                            renderCard(
                              {
                                id: pl.id,
                                type: 'playlist',
                                title: pl.title,
                                subtitle: pl.subtitle,
                                cover: pl.cover,
                                browseId: pl.browseId
                              },
                              'lib-pl-'
                            )
                          )}
                        </div>
                      </section>
                    )}

                    {libraryData.albums.length > 0 && (
                      <section className="shelf">
                        <h2>Álbuns salvos</h2>
                        <div className="card-row">
                          {libraryData.albums.map(item => renderCard(item, 'lib-alb-'))}
                        </div>
                      </section>
                    )}

                    {libraryData.artists.length > 0 && (
                      <section className="shelf">
                        <h2>Artistas</h2>
                        <div className="card-row">
                          {libraryData.artists.map(item => renderCard(item, 'lib-art-'))}
                        </div>
                      </section>
                    )}

                    {libraryData.songs.length > 0 && (
                      <section className="shelf">
                        <h2>Músicas que gostei</h2>
                        <div className="track-list flat">
                          {libraryData.songs.map((t, i) =>
                            renderTrackRow(t, i, libraryData.songs, { keyPrefix: 'lib-song-' })
                          )}
                        </div>
                      </section>
                    )}
                  </>
                )
              )}
            </>
          )}

          {!loadingPage && view === 'collection' && (
            <>
              <div className="collection-nav-row">
                <button type="button" className="pill-btn" onClick={handleBackFromCollection}>
                  <ArrowLeft size={15} />
                  <span>{tr.back}</span>
                </button>
              </div>
              {renderErrorBanner(errors.collection, () => openCollection(activeBrowseId, true, false))}
              {collection && (
                <div className="collection-layout">
                  <div className="collection-header">
                    {collection.cover && <CoverImage className="collection-cover" src={collection.cover} alt="" fallbackArtSize={400} />}
                    <h1>{collection.title}</h1>
                    {collection.subtitle && <div className="collection-sub">{collection.subtitle}</div>}
                    {collection.description && <p className="collection-desc">{collection.description}</p>}
                    {collection.tracks.length > 0 && (
                      <div className="collection-sub">{tr.tracksCount(collection.tracks.length)}</div>
                    )}
                    <div className="collection-btns">
                      {collection.tracks.length > 0 && (
                        <>
                          <button
                            type="button"
                            className="pill-btn primary"
                            onClick={() => {
                              setShuffle(false);
                              playTrackFromList(collection.tracks, 0);
                            }}
                          >
                            <Play size={15} fill="currentColor" color="currentColor" /> {tr.playAll}
                          </button>
                          <button
                            type="button"
                            className="pill-btn"
                            onClick={() => {
                              setShuffle(true);
                              const rnd = Math.floor(Math.random() * collection.tracks.length);
                              playTrackFromList(collection.tracks, rnd);
                            }}
                          >
                            <Shuffle size={15} /> {tr.shuffleShort}
                          </button>
                        </>
                      )}
                      {collection.type === 'playlist' && loggedIn && collection.id !== 'LM' && !collection.id.startsWith('spotify:pl:') && (
                        <button
                          type="button"
                          className="icon-btn edit-playlist-btn"
                          title="Editar playlist"
                          aria-label="Editar playlist"
                          onClick={() => {
                            setEditPlTitle(collection.title);
                            setEditPlDesc(collection.description || '');
                            setEditPlError(null);
                            setEditPlOpen(true);
                          }}
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                      {collection.id && collection.id !== 'LM' && (
                        <button
                          type="button"
                          className={`icon-btn edit-playlist-btn${copiedLinkKey === `col:${collection.id}` ? ' copied' : ''}`}
                          title={tr.copyLink}
                          aria-label={tr.copyLink}
                          onClick={() =>
                            handleCopyLink(
                              getCollectionShareUrl(collection),
                              `col:${collection.id}`
                            )
                          }
                        >
                          {copiedLinkKey === `col:${collection.id}` ? (
                            <Check size={16} />
                          ) : (
                            <Copy size={16} />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="collection-content">
                    {collection.sections && collection.sections.length > 0 ? (
                      collection.sections.map((sec, sIdx) => (
                        <section className="shelf" key={`${sec.title}-${sIdx}`}>
                          <div className="shelf-header-row">
                            <h2>{sec.title}</h2>
                            {sec.kind === 'tracks' && collection.type === 'artist' && collection.tracks.length > (sec.tracks?.length || 0) ? (
                              <button
                                type="button"
                                className="pill-btn compact"
                                onClick={() => setArtistShowAll(v => !v)}
                              >
                                {artistShowAll
                                  ? (playerSettings.language === 'pt' ? 'Mostrar menos' : 'Show less')
                                  : `${tr.showAll} (${collection.tracks.length})`}
                              </button>
                            ) : sec.moreBrowseId ? (
                              <button
                                type="button"
                                className="pill-btn compact"
                                onClick={() => openCollection(sec.moreBrowseId!)}
                              >
                                {tr.showAll}
                              </button>
                            ) : null}
                          </div>
                          {sec.kind === 'tracks' && sec.tracks && sec.tracks.length > 0 ? (
                            <div className="track-list flat">
                              {(collection.type === 'artist' && artistShowAll && sIdx === 0
                                ? collection.tracks
                                : sec.tracks
                              ).map((t, i, arr) =>
                                renderTrackRow(t, i, arr, { keyPrefix: `sec-${sIdx}-` })
                              )}
                            </div>
                          ) : sec.items && sec.items.length > 0 ? (
                            <div className="card-row">
                              {sec.items.map(item => renderCard(item, `sec-${sIdx}-`))}
                            </div>
                          ) : null}
                        </section>
                      ))
                    ) : collection.tracks.length > 0 ? (
                      <div className="track-list">
                        {collection.tracks.map((t, i) =>
                          renderTrackRow(t, i, collection.tracks, { keyPrefix: 'col-' })
                        )}
                      </div>
                    ) : (
                      <div className="shelf empty-state">
                        <h2>Nenhuma faixa disponível</h2>
                        <p>Esta coleção não retornou faixas reproduzíveis.</p>
                      </div>
                    )}

                    {collection.type === 'playlist' &&
                      (loadingPlSuggestions || playlistSuggestions.length > 0) && (
                        <section className="shelf playlist-suggestions">
                          <h2>{tr.suggestionsForPlaylist}</h2>
                          {loadingPlSuggestions && playlistSuggestions.length === 0 ? (
                            <p className="settings-muted">Buscando recomendações...</p>
                          ) : (
                            <div className="track-list flat">
                              {playlistSuggestions.map((t, i) => (
                                <div key={`pl-sug-${t.videoId}-${i}`} className="track-row suggestion-row">
                                  <button
                                    type="button"
                                    className="track-thumb-btn"
                                    onClick={() => playTrackFromList(playlistSuggestions, i)}
                                  >
                                    <CoverImage className="track-thumb" src={t.cover || undefined} alt="" loading="lazy" />
                                  </button>
                                  <div className="track-meta">
                                    <button
                                      type="button"
                                      className="track-title-btn"
                                      onClick={() => playTrackFromList(playlistSuggestions, i)}
                                    >
                                      <span className="track-title">{t.title}</span>
                                    </button>
                                    <span className="track-artist">{t.artists}</span>
                                  </div>
                                  <div className="track-actions">
                                    <button
                                      type="button"
                                      className="icon-btn tiny"
                                      disabled={downloads[t.videoId]?.status === 'downloading'}
                                      onClick={() => handleDownloadTrack(t)}
                                      title={tr.downloadTrack}
                                      aria-label={`${tr.downloadTrack}: ${t.title}`}
                                    >
                                      {downloads[t.videoId]?.status === 'downloading' ? (
                                        <Loader2 size={14} className="spin" />
                                      ) : downloads[t.videoId]?.status === 'done' ? (
                                        <Check size={14} color="#34d399" />
                                      ) : (
                                        <Download size={14} />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      className="pill-btn compact"
                                      onClick={() => handleAddTrackToCurrentPlaylist(t)}
                                    >
                                      {tr.addBtn}
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                  </div>
                </div>
              )}
            </>
          )}

          {!loadingPage && view === 'search' && (
            <>
              <div className="search-filters" role="tablist" aria-label="Filtrar resultados da busca">
                {SEARCH_FILTER_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={searchFilter === opt.id}
                    className={`pill-btn${searchFilter === opt.id ? ' primary' : ''}`}
                    onClick={() => {
                      setSearchFilter(opt.id);
                      const q = (submittedSearchQuery || searchQuery).trim();
                      if (q) runSearch(q, opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {renderErrorBanner(errors.search, () =>
                runSearch(submittedSearchQuery || searchQuery, searchFilter)
              )}

              {!errors.search && searchData && searchIsEmpty && (
                <section className="shelf empty-state">
                  <h2>Nenhum resultado encontrado</h2>
                  <p>
                    Não encontramos resultados para <strong>“{submittedSearchQuery || searchQuery}”</strong>. Tente outro termo ou limpe a busca.
                  </p>
                  <button type="button" className="pill-btn primary" onClick={handleClearSearch}>
                    <X size={14} />
                    <span>Limpar busca</span>
                  </button>
                </section>
              )}

              {searchData && !searchIsEmpty && (
                <>
                  {searchData.artists.length > 0 && (
                    <section className="shelf">
                      <h2>{playerSettings.language === 'pt' ? 'Artistas' : 'Artists'}</h2>
                      <div className="card-row">
                        {searchData.artists.map(item => renderCard(item, 's-art-'))}
                      </div>
                    </section>
                  )}

                  {searchData.songs.length > 0 && (
                    <section className="shelf">
                      <h2>{playerSettings.language === 'pt' ? 'Músicas' : 'Songs'}</h2>
                      <div className="track-list flat">
                        {searchData.songs.map((t, i) =>
                          renderTrackRow(t, i, searchData.songs, { keyPrefix: `s-song-${i}-` })
                        )}
                      </div>
                    </section>
                  )}

                  {searchData.albums.length > 0 && (
                    <section className="shelf">
                      <h2>Álbuns</h2>
                      <div className="card-row">
                        {searchData.albums.map(item => renderCard(item, 's-alb-'))}
                      </div>
                    </section>
                  )}

                  {searchData.playlists.length > 0 && (
                    <section className="shelf">
                      <h2>Playlists</h2>
                      <div className="card-row">
                        {searchData.playlists.map(item => renderCard(item, 's-pl-'))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>

      {/* Collapsed stream error banner docked above miniplayer */}
      {!expanded && errors.stream && (
        <div className="stream-error-dock">
          {renderErrorBanner(errors.stream, retryStream)}
        </div>
      )}

      {/* Floating Liquid Glass Miniplayer Pill */}
      <footer className="miniplayer">
        {currentTrack?.cover ? (
          <button
            type="button"
            className="mini-cover-btn"
            onClick={toggleExpanded}
            aria-label={expanded ? 'Recolher player' : 'Expandir player'}
          >
            <CoverImage className="mini-cover" src={currentTrack.cover} alt="" fallbackArtSize={128} />
          </button>
        ) : (
          <div className="mini-cover placeholder">
            <Music2 size={22} color="rgba(255,255,255,0.4)" />
          </div>
        )}

        <div className="mini-info">
          <button
            type="button"
            className="mini-title-btn"
            onClick={toggleExpanded}
            disabled={!currentTrack}
            aria-label={currentTrack ? `${currentTrack.title} — ${currentTrack.artists}` : 'Nenhuma faixa selecionada'}
          >
            <span className="mini-title">
              {loadingTrack ? tr.loadingTrack : currentTrack?.title || tr.chooseSong}
            </span>
          </button>
          <span className="mini-artist">
            {currentTrack
              ? renderTrackArtists(currentTrack, 'inline-link-btn mini-artist-link')
              : 'Potlyfy Native — Sem Polymer'}
          </span>
        </div>

        <div className="mini-controls">
          <div className="mini-addpl-wrap" ref={addPlMenuRef}>
            <button
              type="button"
              className="icon-btn mini-addpl-btn"
              onClick={() => {
                setAddPlFeedback(null);
                setAddPlMenuOpen(v => !v);
              }}
              disabled={!currentTrack}
              title="Adicionar música atual a uma playlist"
              aria-label="Adicionar à playlist"
              aria-expanded={addPlMenuOpen}
            >
              <ListPlus size={17} />
            </button>
            {addPlMenuOpen && currentTrack && (
              <div className="addpl-popover" role="region" aria-label="Adicionar música a uma playlist">
                <div className="addpl-header">{tr.addToPlaylist}</div>
                {!loggedIn ? (
                  <div className="addpl-empty">Entre com sua conta Google para salvar em playlists.</div>
                ) : playlists.filter(p => !p.isLiked && p.id !== 'LM').length === 0 ? (
                  <div className="addpl-empty">Nenhuma playlist encontrada.</div>
                ) : (
                  <div className="addpl-list">
                    {playlists
                      .filter(p => !p.isLiked && p.id !== 'LM')
                      .map(pl => (
                        <button
                          key={`addpl-${pl.id}`}
                          type="button"
                          className="addpl-item"
                          onClick={async () => {
                            const res = await window.potlyfy.editPlaylist?.(pl.id, {
                              addVideoIds: [currentTrack.videoId]
                            });
                            if (res?.ok) {
                              setAddPlFeedback(`Adicionada em "${pl.title}"`);
                              pushLog('info', `Adicionada "${currentTrack.title}" em "${pl.title}"`);
                              setTimeout(() => {
                                setAddPlMenuOpen(false);
                                setAddPlFeedback(null);
                              }, 900);
                            } else {
                              setAddPlFeedback(res?.error || 'Falha ao adicionar.');
                            }
                          }}
                        >
                          <CoverImage
                            src={pl.cover || undefined}
                            alt=""
                            className="addpl-thumb"
                            fallbackArtSize={64}
                          />
                          <span className="addpl-title">{pl.title}</span>
                        </button>
                      ))}
                  </div>
                )}
                {addPlFeedback && <div className="addpl-feedback">{addPlFeedback}</div>}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`icon-btn mini-download-btn${currentTrack && downloads[currentTrack.videoId]?.status === 'done' ? ' downloaded' : ''}`}
            onClick={() => currentTrack && handleDownloadTrack(currentTrack)}
            disabled={!currentTrack || Boolean(currentTrack && downloads[currentTrack.videoId]?.status === 'downloading')}
            title={
              currentTrack && downloads[currentTrack.videoId]?.status === 'downloading'
                ? `${tr.downloadingTrack} ${downloads[currentTrack.videoId]?.pct ?? 0}%`
                : currentTrack && downloads[currentTrack.videoId]?.status === 'done'
                  ? `${tr.downloadedTrack} (${tr.openFolder})`
                  : tr.downloadTrack
            }
            aria-label={tr.downloadTrack}
          >
            {currentTrack && downloads[currentTrack.videoId]?.status === 'downloading' ? (
              <Loader2 size={17} className="spin" />
            ) : currentTrack && downloads[currentTrack.videoId]?.status === 'done' ? (
              <Check size={17} />
            ) : (
              <Download size={17} />
            )}
          </button>
          <button
            type="button"
            className={`icon-btn mini-copy-btn${currentTrack && copiedLinkKey === `mini:${currentTrack.videoId}` ? ' copied' : ''}`}
            onClick={() =>
              currentTrack &&
              handleCopyLink(
                `https://music.youtube.com/watch?v=${currentTrack.videoId}`,
                `mini:${currentTrack.videoId}`
              )
            }
            disabled={!currentTrack}
            title={tr.copyLink}
            aria-label={tr.copyLink}
          >
            {currentTrack && copiedLinkKey === `mini:${currentTrack.videoId}` ? (
              <Check size={16} />
            ) : (
              <Copy size={16} />
            )}
          </button>
          <button
            type="button"
            className={`icon-btn mini-like-btn${isCurrentLiked ? ' liked' : ''}`}
            onClick={toggleLikeCurrent}
            disabled={!currentTrack}
            title={isCurrentLiked ? 'Remover curtida' : 'Curtir música'}
            aria-label={isCurrentLiked ? 'Remover curtida' : 'Curtir música'}
            aria-pressed={isCurrentLiked}
          >
            <Heart
              size={17}
              fill={isCurrentLiked ? 'currentColor' : 'none'}
              color="currentColor"
            />
          </button>
          <button
            type="button"
            className={`icon-btn${shuffle ? ' active' : ''}`}
            onClick={() => setShuffle(s => !s)}
            title="Modo Aleatório (S)"
            aria-label="Modo Aleatório"
            aria-pressed={shuffle}
          >
            <Shuffle size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={skipPrev}
            title="Anterior (P)"
            aria-label="Faixa anterior"
          >
            <SkipBack size={19} />
          </button>
          <button
            type="button"
            className="play-btn"
            onClick={togglePlay}
            title={playing ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'}
            aria-label={playing ? 'Pausar' : 'Reproduzir'}
          >
            {playing ? (
              <Pause size={20} fill="currentColor" color="currentColor" />
            ) : (
              <Play size={20} fill="currentColor" color="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={skipNext}
            title="Próxima (N)"
            aria-label="Próxima faixa"
          >
            <SkipForward size={19} />
          </button>
          <button
            type="button"
            className={`icon-btn${repeat !== 'off' ? ' active' : ''}`}
            onClick={cycleRepeat}
            title={
              repeat === 'one'
                ? 'Repetir 1 faixa (R)'
                : repeat === 'all'
                  ? 'Repetir tudo (R)'
                  : 'Repetição desativada (R)'
            }
            aria-label={
              repeat === 'one'
                ? 'Repetir uma faixa'
                : repeat === 'all'
                  ? 'Repetir toda a fila'
                  : 'Ativar repetição'
            }
            aria-pressed={repeat !== 'off'}
          >
            {repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
          <VerticalVolume
            volumePct={volumePct}
            muted={muted}
            onChangePct={p => {
              setMuted(false);
              setVolumePct(p);
            }}
            onToggleMute={() => setMuted(m => !m)}
          />
          {currentTrack && (
            <span className="mini-time-readout" aria-label="Tempo da faixa">
              {formatTime(currentTime)}{duration > 0 ? ` / ${formatTime(duration)}` : ''}
            </span>
          )}
        </div>

        <button
          type="button"
          className="icon-btn mini-expand"
          onClick={toggleExpanded}
          disabled={!currentTrack && !loadingTrack}
          title={expanded ? 'Recolher player (Esc)' : 'Expandir player'}
          aria-label={expanded ? 'Recolher player' : 'Expandir player'}
        >
          {expanded ? <ChevronDown size={22} /> : <ChevronUp size={22} />}
        </button>

        <LiquidWave
          currentTime={currentTime}
          duration={duration}
          playing={playing}
          volumePct={muted ? 0 : volumePct}
          accent={accentRgb}
          waveScale={appearance.wave}
          fps={appearance.fps}
          onSeek={handleSeek}
        />
      </footer>

      {/* Edit Playlist Modal */}
      {editPlOpen && (
        <div className="modal-backdrop" onClick={() => setEditPlOpen(false)}>
          <form
            className="modal-card edit-playlist-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Editar playlist"
            onClick={e => e.stopPropagation()}
            onSubmit={handleSavePlaylistEdit}
          >
            <h2>{tr.editPlaylist}</h2>
            <label className="edit-pl-field">
              <span>{tr.playlistName}</span>
              <input
                type="text"
                value={editPlTitle}
                onChange={e => setEditPlTitle(e.target.value)}
                autoFocus
                placeholder={tr.playlistName}
              />
            </label>
            <label className="edit-pl-field">
              <span>{tr.playlistDesc}</span>
              <textarea
                rows={3}
                value={editPlDesc}
                onChange={e => setEditPlDesc(e.target.value)}
                placeholder={tr.playlistDescPlaceholder}
              />
            </label>
            {editPlError && <p className="edit-pl-error">{editPlError}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button type="button" className="pill-btn" onClick={() => setEditPlOpen(false)}>
                {tr.cancel}
              </button>
              <button type="submit" className="pill-btn primary" disabled={editPlSaving}>
                {editPlSaving ? tr.saving : tr.save}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Immersive Fullscreen Player (blurred cover + big depth-of-field synced lyrics) */}
      {isFullscreen && currentTrack && (
        <FullscreenPlayer
          track={currentTrack}
          text={lyrics.videoId === currentTrack.videoId ? lyrics.text : ''}
          synced={lyrics.videoId === currentTrack.videoId ? lyrics.synced : []}
          loadingLyrics={loadingLyrics}
          playing={playing}
          currentTime={currentTime}
          duration={duration}
          shuffle={shuffle}
          repeat={repeat}
          liked={isCurrentLiked}
          volumePct={volumePct}
          muted={muted}
          getCurrentTime={getLiveCurrentTime}
          downloadStatus={
            downloads[currentTrack.videoId]?.status === 'downloading'
              ? 'downloading'
              : downloads[currentTrack.videoId]?.status === 'done'
                ? 'done'
                : 'idle'
          }
          downloadPct={downloads[currentTrack.videoId]?.pct ?? 0}
          copied={copiedLinkKey === `fs:${currentTrack.videoId}`}
          onDownload={() => handleDownloadTrack(currentTrack)}
          onCopyLink={() =>
            handleCopyLink(
              `https://music.youtube.com/watch?v=${currentTrack.videoId}`,
              `fs:${currentTrack.videoId}`
            )
          }
          onTogglePlay={togglePlay}
          onNext={skipNext}
          onPrev={skipPrev}
          onToggleShuffle={() => setShuffle(s => !s)}
          onCycleRepeat={cycleRepeat}
          onToggleLike={toggleLikeCurrent}
          onSeek={handleSeek}
          onChangeVolume={p => {
            setMuted(false);
            setVolumePct(p);
          }}
          onToggleMute={() => setMuted(m => !m)}
          onExit={() => {
            setIsFullscreen(false);
            if (document.fullscreenElement) {
              document.exitFullscreen?.().catch(() => {});
            }
          }}
        />
      )}

      {/* Accessible Settings & Appearance Modal */}
      <SettingsModal
        open={appearanceOpen}
        initialTab={settingsTab}
        appearance={appearance}
        settings={playerSettings}
        account={account}
        history={history}
        queue={queue}
        lastLoadMs={lastLoadMs}
        logs={logs}
        sleepRemainingSec={sleepRemainingSec}
        onChangeAppearance={setAppearance}
        onChangeSettings={next => {
          if (next.notifications && typeof Notification !== 'undefined' && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {});
          }
          setPlayerSettings(next);
        }}
        onSetSleepTimer={min => {
          setSleepRemainingSec(min > 0 ? min * 60 : 0);
          pushLog('info', min > 0 ? `Timer para pausar definido para ${min} min.` : 'Timer para pausar desligado.');
        }}
        onReplayHistory={track => {
          playTrackFromList([track], 0);
          setAppearanceOpen(false);
        }}
        onRemoveHistoryItem={(playedAt, videoId) =>
          setHistory(prev =>
            prev.filter(h =>
              playedAt > 0
                ? h.playedAt !== playedAt
                : !(h.playedAt === 0 && h.track.videoId === videoId)
            )
          )
        }
        onClearHistory={() => setHistory([])}
        onSyncHistory={() => syncYouTubeHistory(true)}
        historyLoading={historyLoading}
        onRemoveQueueDuplicates={handleRemoveQueueDuplicates}
        onRefreshLibrary={() => refreshAll(true)}
        onLogin={handleLogin}
        onLogout={handleLogout}
        onResetAll={() => {
          setAppearance(DEFAULT_APPEARANCE);
          setPlayerSettings(DEFAULT_PLAYER_SETTINGS);
          setSleepRemainingSec(0);
          pushLog('info', 'Configurações restauradas para o padrão.');
        }}
        onClearCache={() => {
          pushLog('info', 'Cache temporário limpo.');
          window.potlyfy.clearCache().then(() => refreshAll(true));
        }}
        onClose={() => setAppearanceOpen(false)}
      />

      {/* Floating Batch Selection Bar (P5) */}
      {selectedList.length > 0 && !expanded && (
        <div className="selection-bar" role="region" aria-label="Ações em lote para faixas selecionadas">
          <span className="selection-count">
            {tr.selectedCount(selectedList.length)}
          </span>
          <button
            type="button"
            className="pill-btn compact"
            onClick={() => {
              [...selectedList].reverse().forEach(t => enqueueTrack(t, 'next'));
              showToast(`${selectedList.length} ${playerSettings.language === 'pt' ? 'faixa(s) adicionada(s) a seguir.' : 'track(s) added next.'}`);
              clearSelection();
            }}
          >
            <ListStart size={13} /> {tr.playNext}
          </button>
          <button
            type="button"
            className="pill-btn compact"
            onClick={() => {
              selectedList.forEach(t => enqueueTrack(t, 'end'));
              showToast(`${selectedList.length} ${playerSettings.language === 'pt' ? 'faixa(s) adicionada(s) à fila.' : 'track(s) added to queue.'}`);
              clearSelection();
            }}
          >
            <ListEnd size={13} /> {tr.addToQueue}
          </button>
          <button
            type="button"
            className="pill-btn compact"
            onClick={() => {
              const batch = [...selectedList];
              clearSelection();
              handleBatchDownload(batch);
            }}
          >
            <Download size={13} /> {tr.downloadTrack}
          </button>
          {loggedIn && (
            <div className="selection-pl-wrap">
              <button
                type="button"
                className="pill-btn compact primary"
                onClick={() => setSelPlOpen(v => !v)}
              >
                <ListPlus size={13} /> {tr.addToPlaylist}
              </button>
              {selPlOpen && (
                <div className="addpl-popover selection-pl-popover" role="region" aria-label="Escolher playlist">
                  <div className="addpl-list">
                    {playlists
                      .filter(p => !p.isLiked && p.id !== 'LM')
                      .map(pl => (
                        <button
                          key={`selpl-${pl.id}`}
                          type="button"
                          className="addpl-item"
                          onClick={async () => {
                            const ids = selectedList.map(t => t.videoId);
                            const res = await window.potlyfy.editPlaylist?.(pl.id, {
                              addVideoIds: ids
                            });
                            if (res?.ok) {
                              showToast(`${ids.length} faixa(s) adicionada(s) em "${pl.title}"`);
                              pushLog('info', `Lote de ${ids.length} faixas adicionado em "${pl.title}".`);
                            } else {
                              showToast(res?.error || 'Falha ao adicionar lote.');
                            }
                            clearSelection();
                          }}
                        >
                          <CoverImage src={pl.cover || undefined} alt="" className="addpl-thumb" fallbackArtSize={64} />
                          <span className="addpl-title">{pl.title}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className="icon-btn tiny"
            onClick={clearSelection}
            title="Limpar seleção"
            aria-label="Limpar seleção"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Floating Corner Mini-Video PiP when minimized */}
      {showMiniPipVideo && streamUrls?.videoUrl && (
        <div
          className={`mini-pip-video${miniPipAspect === null ? ' probing' : ''}`}
          style={miniPipAspect ? { aspectRatio: `${miniPipAspect}` } : undefined}
          title="1 clique: pausar/reproduzir · 2 cliques: abrir em tela cheia"
          onClick={() => {
            if (miniPipClickTimerRef.current) {
              window.clearTimeout(miniPipClickTimerRef.current);
              miniPipClickTimerRef.current = null;
              return;
            }
            miniPipClickTimerRef.current = window.setTimeout(() => {
              miniPipClickTimerRef.current = null;
              togglePlay();
            }, 220);
          }}
          onDoubleClick={() => {
            if (miniPipClickTimerRef.current) {
              window.clearTimeout(miniPipClickTimerRef.current);
              miniPipClickTimerRef.current = null;
            }
            setMediaView('clip');
            setExpanded(true);
            if (!document.fullscreenElement) {
              document.documentElement.requestFullscreen().catch(() => {});
            }
          }}
        >
          <video
            ref={miniPipVideoRef}
            src={streamUrls.videoUrl}
            muted
            playsInline
            onLoadedMetadata={() => {
              const v = miniPipVideoRef.current;
              const a = audioRef.current;
              if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                const ratio = v.videoWidth / v.videoHeight;
                // Static YouTube Music Art Tracks are square (1:1) — hide PiP if not a real widescreen clip
                if (ratio <= 1.15) {
                  setMiniPipIsStaticCover(true);
                  return;
                }
                setMiniPipAspect(ratio);
              }
              if (v && a && a.readyState >= 1) {
                try { v.currentTime = a.currentTime; } catch {}
              }
              if (v && playing) v.play().catch(() => {});
            }}
          />
          <button
            type="button"
            className="mini-pip-close"
            onClick={e => {
              e.stopPropagation();
              if (miniPipClickTimerRef.current) {
                window.clearTimeout(miniPipClickTimerRef.current);
                miniPipClickTimerRef.current = null;
              }
              setMiniPipDismissed(true);
            }}
            title="Fechar prévia do clipe"
            aria-label="Fechar prévia do clipe"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Floating Undo & Feedback Toast */}
      {toast && (
        <div className={`potly-toast${selectedList.length > 0 && !expanded ? ' above-selection' : ''}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.onUndo && (
            <button
              type="button"
              className="potly-toast-undo"
              onClick={() => {
                const fn = toast.onUndo;
                setToast(null);
                fn?.();
              }}
            >
              {toast.undoLabel || 'Desfazer'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
