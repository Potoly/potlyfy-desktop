import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Clock,
  Keyboard,
  Library,
  LogIn,
  LogOut,
  PlayCircle,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';
import type {
  AccountInfo,
  AppearanceSettings,
  DiagnosticLog,
  HistoryEntry,
  MiniPlayerPreset,
  PlayerSettings,
  Track
} from '../types';
import { DEFAULT_APPEARANCE } from './AppearanceModal';
import { getStrings } from '../i18n';

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  audioQuality: 'high',
  normalizeVolume: false,
  crossfadeSec: 0,
  playbackRate: 1,
  autoplay: true,
  queuePlayMode: 'all',
  queueAddMode: 'end',
  preventDuplicates: true,
  notifications: false,
  inlineLyrics: true,
  showPerfHud: false,
  language: 'en'
};

export type SettingsTabId =
  | 'appearance'
  | 'playback'
  | 'history'
  | 'library'
  | 'shortcuts'
  | 'diagnostics';

const MINI_PRESETS: { id: MiniPlayerPreset; label: string; patch: Partial<AppearanceSettings> }[] = [
  {
    id: 'default',
    label: 'Padrão',
    patch: { miniPreset: 'default', blur: 14, opacity: 0.76, miniHeight: 74, miniRadius: 24, miniMargin: 12, glassBorder: 12, glassGlow: 32 }
  },
  {
    id: 'crystal',
    label: 'Vidro Cristal',
    patch: { miniPreset: 'crystal', blur: 20, opacity: 0.36, miniHeight: 72, miniRadius: 28, miniMargin: 14, glassBorder: 30, glassGlow: 42 }
  },
  {
    id: 'dark-panel',
    label: 'Painel Escuro',
    patch: { miniPreset: 'dark-panel', blur: 6, opacity: 0.92, miniHeight: 70, miniRadius: 16, miniMargin: 8, glassBorder: 8, glassGlow: 10 }
  }
];

const SHORTCUTS = [
  { keys: 'Espaço', desc: 'Reproduzir / Pausar' },
  { keys: 'N', desc: 'Próxima faixa' },
  { keys: 'P', desc: 'Faixa anterior' },
  { keys: 'S', desc: 'Alternar modo aleatório' },
  { keys: 'R', desc: 'Alternar repetição' },
  { keys: 'M', desc: 'Ativar / desativar mudo' },
  { keys: 'Esc', desc: 'Recolher player / fechar diálogo' },
  { keys: 'Ctrl + K', desc: 'Focar na busca' },
  { keys: 'Ctrl + Shift + P', desc: 'Abrir Aparência do Potlyfy' }
];

const SLEEP_OPTIONS = [
  { min: 0, label: 'Desligado' },
  { min: 15, label: '15 min' },
  { min: 30, label: '30 min' },
  { min: 45, label: '45 min' },
  { min: 60, label: '60 min' },
  { min: 90, label: '90 min' }
];

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  appearance: AppearanceSettings;
  settings: PlayerSettings;
  account: AccountInfo;
  history: HistoryEntry[];
  queue: Track[];
  lastLoadMs: number | null;
  logs: DiagnosticLog[];
  sleepRemainingSec: number;
  onChangeAppearance: (next: AppearanceSettings) => void;
  onChangeSettings: (next: PlayerSettings) => void;
  onSetSleepTimer: (minutes: number) => void;
  onReplayHistory: (track: Track) => void;
  onRemoveHistoryItem: (playedAt: number, videoId?: string) => void;
  onClearHistory: () => void;
  onSyncHistory?: () => void;
  historyLoading?: boolean;
  onRemoveQueueDuplicates: () => number;
  onRefreshLibrary: () => void;
  onLogin: () => void;
  onLogout: () => void;
  onResetAll: () => void;
  onClearCache: () => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function formatSleepCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'library',
  appearance,
  settings,
  account,
  history,
  queue,
  lastLoadMs,
  logs,
  sleepRemainingSec,
  onChangeAppearance,
  onChangeSettings,
  onSetSleepTimer,
  onReplayHistory,
  onRemoveHistoryItem,
  onClearHistory,
  onSyncHistory,
  historyLoading = false,
  onRemoveQueueDuplicates,
  onRefreshLibrary,
  onLogin,
  onLogout,
  onResetAll,
  onClearCache,
  onClose
}) => {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [dupMessage, setDupMessage] = useState<string>('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [spotifyImporting, setSpotifyImporting] = useState(false);
  const [spotifyMsg, setSpotifyMsg] = useState('');
  const [spConnected, setSpConnected] = useState(false);
  const [spProfile, setSpProfile] = useState<{ name: string; avatar: string } | null>(null);
  const [spPlaylists, setSpPlaylists] = useState<{ id: string; name: string; tracksTotal: number; cover: string }[]>([]);
  const [spLoading, setSpLoading] = useState(false);
  const [spConnecting, setSpConnecting] = useState(false);
  const [spClientId, setSpClientId] = useState('');
  const [spRedirectUri, setSpRedirectUri] = useState('http://127.0.0.1:43821/spotify/callback');
  const [downloadDir, setDownloadDir] = useState('');
  const [updateStatus, setUpdateStatus] = useState<string>('');
  const [updateUrl, setUpdateUrl] = useState<string>('');
  const [updateInstallerUrl, setUpdateInstallerUrl] = useState<string>('');
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTab(initialTab);
      setDupMessage('');
      setSpotifyMsg('');
      if (!installingUpdate) {
        setUpdateStatus('');
      }
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || tab !== 'library') return;
    let cancelled = false;
    window.potlyfy.getDownloadDir?.().then(res => {
      if (!cancelled && res?.dir) setDownloadDir(res.dir);
    }).catch(() => {});
    window.potlyfy.spotifyStatus?.().then(st => {
      if (cancelled || !st) return;
      setSpConnected(Boolean(st.connected));
      setSpProfile(st.profile ? { name: st.profile.name, avatar: st.profile.avatar } : null);
      if (typeof st.clientId === 'string') setSpClientId(st.clientId);
      if (st.redirectUri) setSpRedirectUri(st.redirectUri);
      if (st.connected) {
        setSpLoading(true);
        window.potlyfy.spotifyPlaylists?.().then(res => {
          if (cancelled) return;
          if (res?.ok && res.playlists) setSpPlaylists(res.playlists);
          else {
            setSpPlaylists([]);
            if (res?.error) setSpotifyMsg(res.error);
          }
        }).catch(err => {
          if (!cancelled) {
            setSpPlaylists([]);
            setSpotifyMsg(String((err as Error)?.message || err));
          }
        }).finally(() => {
          if (!cancelled) setSpLoading(false);
        });
      } else {
        setSpPlaylists([]);
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  useEffect(() => {
    if (!installingUpdate && (!open || tab !== 'diagnostics')) return;
    const unsub = window.potlyfy.onUpdateProgress?.(p => {
      if (p.stage === 'installing') {
        setUpdateStatus(
          settings.language === 'pt'
            ? 'Instalando atualização e reiniciando...'
            : 'Installing update & restarting...'
        );
      } else {
        setUpdateStatus(
          settings.language === 'pt'
            ? `Baixando atualização... ${p.pct}%`
            : `Downloading update... ${p.pct}%`
        );
      }
    });
    return () => {
      unsub?.();
    };
  }, [open, tab, installingUpdate, settings.language]);

  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        triggerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      wasOpenRef.current = true;
      const dialog = dialogRef.current;
      if (dialog) {
        const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length > 0) focusables[0].focus();
        else dialog.focus();
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
        trigger.focus();
      }
    }
  }, [open]);

  const queueDuplicateCount = useMemo(() => {
    const seen = new Set<string>();
    let dups = 0;
    for (const t of queue) {
      if (seen.has(t.videoId)) dups++;
      else seen.add(t.videoId);
    }
    return dups;
  }, [queue]);

  if (!open) return null;

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Tab') {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        el => el.tabIndex !== -1
      );
      if (!focusables.length) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialog.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const s = getStrings(settings.language);
  const isPt = settings.language === 'pt';

  const mergeSpotifySeeds = (videoIds: string[]) => {
    const existing = (() => {
      try {
        return JSON.parse(localStorage.getItem('potlyfy.native.spotifySeeds.v1') || '[]');
      } catch {
        return [];
      }
    })();
    const merged = Array.from(
      new Set([...videoIds, ...(Array.isArray(existing) ? existing : [])])
    ).slice(0, 30);
    try {
      localStorage.setItem('potlyfy.native.spotifySeeds.v1', JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent('potlyfy:spotify-seeds-updated'));
    } catch {}
  };

  const finishSpotifyConnect = async (profile?: { name: string; avatar: string } | null) => {
    setSpConnected(true);
    setSpProfile(profile ? { name: profile.name, avatar: profile.avatar } : null);
    setSpLoading(true);
    try {
      const pls = await window.potlyfy.spotifyPlaylists?.();
      if (pls?.ok && pls.playlists) setSpPlaylists(pls.playlists);
      else if (pls?.error) setSpotifyMsg(pls.error);
      const top = await window.potlyfy.spotifyTopSeeds?.();
      if (top?.ok && top.tracks?.length) {
        mergeSpotifySeeds(top.tracks.map(t => t.videoId));
      }
      if (pls?.ok !== false) {
        setSpotifyMsg(
          isPt
            ? 'Spotify conectado e recomendações atualizadas!'
            : 'Spotify connected & recommendations updated!'
        );
      }
      try {
        window.dispatchEvent(new CustomEvent('potlyfy:spotify-auth-changed'));
      } catch {}
    } finally {
      setSpLoading(false);
    }
  };

  const tabs: { id: SettingsTabId; label: string; icon: React.ReactNode }[] = [
    { id: 'library', label: s.tabLibrary, icon: <Library size={15} /> },
    { id: 'appearance', label: s.tabAppearance, icon: <SlidersHorizontal size={15} /> },
    { id: 'playback', label: s.tabPlayback, icon: <PlayCircle size={15} /> },
    { id: 'history', label: `${s.tabHistory} (${history.length})`, icon: <Clock size={15} /> },
    { id: 'shortcuts', label: s.tabShortcuts, icon: <Keyboard size={15} /> },
    { id: 'diagnostics', label: s.tabDiagnostics, icon: <Activity size={15} /> }
  ];

  const miniHeight = appearance.miniHeight ?? 74;
  const miniRadius = appearance.miniRadius ?? 24;
  const miniMargin = appearance.miniMargin ?? 12;
  const glassBorder = appearance.glassBorder ?? 12;
  const glassGlow = appearance.glassGlow ?? 32;
  const theme = appearance.theme === 'matte-black' ? 'matte-black' : 'dark-frosted';

  return (
    <div className="modal-backdrop" onClick={onClose} onKeyDown={handleKeyDown}>
      <div
        ref={dialogRef}
        className="modal-card settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <div className="settings-header">
          <div>
            <h2 id="settings-modal-title">{s.settingsTitle}</h2>
            <p className="settings-subtitle">{s.settingsSubtitle}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar configurações"
            title="Fechar (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        <div className="settings-shell">
          <nav className="settings-nav" aria-label="Seções de configurações">
            {tabs.map(item => (
              <button
                key={item.id}
                type="button"
                className={`settings-nav-item${tab === item.id ? ' active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-content">
            {tab === 'appearance' && (
              <div className="settings-section">
                <h3>{s.appearanceHeading}</h3>

                <div className="settings-row">
                  <span>{s.language}</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={(settings.language ?? 'en') === 'en' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, language: 'en' })}
                    >
                      English
                    </button>
                    <button
                      type="button"
                      className={settings.language === 'pt' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, language: 'pt' })}
                    >
                      Português
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <span>{s.theme}</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={theme === 'dark-frosted' ? 'active' : ''}
                      onClick={() => onChangeAppearance({ ...appearance, theme: 'dark-frosted' })}
                    >
                      {s.themeDarkFrosted}
                    </button>
                    <button
                      type="button"
                      className={theme === 'matte-black' ? 'active' : ''}
                      onClick={() => onChangeAppearance({ ...appearance, theme: 'matte-black' })}
                    >
                      {s.themeMatteBlack}
                    </button>
                  </div>
                </div>

                <label className="modal-row">
                  <span>{s.dynamicColors}</span>
                  <input
                    type="checkbox"
                    checked={appearance.dynamic}
                    onChange={e => onChangeAppearance({ ...appearance, dynamic: e.target.checked })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.inlineLyrics}</span>
                  <input
                    type="checkbox"
                    checked={settings.inlineLyrics}
                    onChange={e => onChangeSettings({ ...settings, inlineLyrics: e.target.checked })}
                  />
                </label>

                <div className="settings-group-label">{s.miniPlayerStyle}</div>
                <div className="preset-grid">
                  {MINI_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={`pill-btn${(appearance.miniPreset ?? 'default') === p.id ? ' primary' : ''}`}
                      onClick={() => onChangeAppearance({ ...appearance, ...p.patch })}
                    >
                      {p.id === 'default'
                        ? s.presetDefault
                        : p.id === 'crystal'
                          ? s.presetCrystal
                          : s.presetDarkPanel}
                    </button>
                  ))}
                </div>

                <label className="modal-row">
                  <span>{s.ambientLight}</span>
                  <span>{appearance.light}</span>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.5}
                    value={appearance.light}
                    onChange={e => onChangeAppearance({ ...appearance, light: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.glassBlur}</span>
                  <span>{appearance.blur}px</span>
                  <input
                    type="range"
                    min={0}
                    max={28}
                    step={1}
                    value={appearance.blur}
                    onChange={e => onChangeAppearance({ ...appearance, blur: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.playerOpacity}</span>
                  <span>{Math.round(appearance.opacity * 100)}%</span>
                  <input
                    type="range"
                    min={0.25}
                    max={0.95}
                    step={0.01}
                    value={appearance.opacity}
                    onChange={e => onChangeAppearance({ ...appearance, opacity: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.miniHeight}</span>
                  <span>{miniHeight}px</span>
                  <input
                    type="range"
                    min={64}
                    max={92}
                    step={2}
                    value={miniHeight}
                    onChange={e => onChangeAppearance({ ...appearance, miniHeight: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.miniRadius}</span>
                  <span>{miniRadius}px</span>
                  <input
                    type="range"
                    min={10}
                    max={40}
                    step={2}
                    value={miniRadius}
                    onChange={e => onChangeAppearance({ ...appearance, miniRadius: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.miniMargin}</span>
                  <span>{miniMargin}px</span>
                  <input
                    type="range"
                    min={4}
                    max={28}
                    step={2}
                    value={miniMargin}
                    onChange={e => onChangeAppearance({ ...appearance, miniMargin: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.glassBorderGlow}</span>
                  <span>{glassBorder}% / {glassGlow}%</span>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    step={2}
                    value={glassBorder}
                    onChange={e =>
                      onChangeAppearance({
                        ...appearance,
                        glassBorder: Number(e.target.value),
                        glassGlow: Math.min(80, Number(e.target.value) * 2)
                      })
                    }
                  />
                </label>

                <label className="modal-row">
                  <span>{s.waveHeight}</span>
                  <span>{appearance.wave}%</span>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    value={appearance.wave}
                    onChange={e => onChangeAppearance({ ...appearance, wave: Number(e.target.value) })}
                  />
                </label>

                <label className="modal-row">
                  <span>{s.waveFps}</span>
                  <span>{appearance.fps} fps</span>
                  <input
                    type="range"
                    min={15}
                    max={60}
                    step={5}
                    value={appearance.fps}
                    onChange={e => onChangeAppearance({ ...appearance, fps: Number(e.target.value) })}
                  />
                </label>

                <div className="settings-inline-actions">
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => onChangeAppearance(DEFAULT_APPEARANCE)}
                  >
                    <RotateCcw size={14} />
                    <span>{s.resetAppearance}</span>
                  </button>
                </div>
              </div>
            )}

            {tab === 'playback' && (
              <div className="settings-section">
                <h3>{s.playbackHeading}</h3>

                <label className="settings-row">
                  <span>{s.audioQuality}</span>
                  <select
                    className="settings-select"
                    value={settings.audioQuality}
                    onChange={e =>
                      onChangeSettings({
                        ...settings,
                        audioQuality: e.target.value as PlayerSettings['audioQuality']
                      })
                    }
                  >
                    <option value="auto">{s.qualityAuto}</option>
                    <option value="high">{s.qualityHigh}</option>
                    <option value="normal">{s.qualityNormal}</option>
                    <option value="low">{s.qualityLow}</option>
                  </select>
                </label>

                <label className="modal-row">
                  <span>{s.normalizeVolume}</span>
                  <input
                    type="checkbox"
                    checked={settings.normalizeVolume}
                    onChange={e =>
                      onChangeSettings({ ...settings, normalizeVolume: e.target.checked })
                    }
                  />
                </label>

                <label className="modal-row">
                  <span>{s.crossfade}</span>
                  <span>{settings.crossfadeSec === 0 ? s.off : `${settings.crossfadeSec}s`}</span>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={settings.crossfadeSec}
                    onChange={e =>
                      onChangeSettings({ ...settings, crossfadeSec: Number(e.target.value) })
                    }
                  />
                </label>

                <label className="modal-row">
                  <span>{s.playbackSpeed}</span>
                  <span>{settings.playbackRate.toFixed(2).replace(/\.00$/, '')}x</span>
                  <input
                    type="range"
                    min={0.75}
                    max={2}
                    step={0.05}
                    value={settings.playbackRate}
                    onChange={e =>
                      onChangeSettings({ ...settings, playbackRate: Number(e.target.value) })
                    }
                  />
                </label>

                <label className="modal-row">
                  <span>{s.autoplay}</span>
                  <input
                    type="checkbox"
                    checked={settings.autoplay}
                    onChange={e => onChangeSettings({ ...settings, autoplay: e.target.checked })}
                  />
                </label>

                <div className="settings-group-label">
                  {s.sleepTimer}
                  {sleepRemainingSec > 0 && (
                    <span className="settings-badge">{formatSleepCountdown(sleepRemainingSec)}</span>
                  )}
                </div>
                <div className="preset-grid">
                  {SLEEP_OPTIONS.map(opt => (
                    <button
                      key={opt.min}
                      type="button"
                      className={`pill-btn compact${opt.min === 0 && sleepRemainingSec === 0 ? ' primary' : ''}`}
                      onClick={() => onSetSleepTimer(opt.min)}
                    >
                      {opt.min === 0 ? s.off : opt.label}
                    </button>
                  ))}
                </div>

                <h3>{s.queueHeading}</h3>
                <div className="settings-row">
                  <span>{s.onTrackClick}</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={settings.queuePlayMode === 'all' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, queuePlayMode: 'all' })}
                    >
                      {s.playAllQueue}
                    </button>
                    <button
                      type="button"
                      className={settings.queuePlayMode === 'single' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, queuePlayMode: 'single' })}
                    >
                      {s.playSingle}
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <span>{s.queueInsert}</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={settings.queueAddMode === 'end' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, queueAddMode: 'end' })}
                    >
                      {s.insertEnd}
                    </button>
                    <button
                      type="button"
                      className={settings.queueAddMode === 'next' ? 'active' : ''}
                      onClick={() => onChangeSettings({ ...settings, queueAddMode: 'next' })}
                    >
                      {s.insertNext}
                    </button>
                  </div>
                </div>

                <label className="modal-row">
                  <span>{s.preventDuplicates}</span>
                  <input
                    type="checkbox"
                    checked={settings.preventDuplicates}
                    onChange={e =>
                      onChangeSettings({ ...settings, preventDuplicates: e.target.checked })
                    }
                  />
                </label>
              </div>
            )}

            {tab === 'history' && (
              <div className="settings-section">
                <div className="settings-row-between">
                  <h3>{s.historyHeading}</h3>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {account.loggedIn && onSyncHistory && (
                      <button
                        type="button"
                        className="pill-btn compact"
                        onClick={onSyncHistory}
                        disabled={historyLoading}
                      >
                        {historyLoading ? s.syncing : s.syncYouTube}
                      </button>
                    )}
                    {history.length > 0 && (
                      <button type="button" className="pill-btn compact" onClick={onClearHistory}>
                        <Trash2 size={13} />
                        <span>{s.clearHistory}</span>
                      </button>
                    )}
                  </div>
                </div>

                {historyLoading && history.length === 0 ? (
                  <p className="settings-muted">{s.historyLoading}</p>
                ) : history.length === 0 ? (
                  <p className="settings-muted">
                    {account.loggedIn ? s.historyEmptyAuth : s.historyEmptyAnon}
                  </p>
                ) : (
                  <div className="settings-history-list">
                    {history.map((item, idx) => (
                      <div key={`${item.track.videoId}-${item.playedAt}-${idx}`} className="settings-history-row">
                        <img src={item.track.cover || undefined} alt="" className="settings-history-cover" />
                        <div className="settings-history-meta">
                          <strong>{item.track.title}</strong>
                          <span>
                            {item.track.artists} ·{' '}
                            {item.playedAt > 0
                              ? new Date(item.playedAt).toLocaleTimeString('pt-BR', {
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })
                              : 'YouTube Music'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="pill-btn compact"
                          onClick={() => onReplayHistory(item.track)}
                        >
                          Tocar
                        </button>
                        <button
                          type="button"
                          className="icon-btn tiny"
                          onClick={() => onRemoveHistoryItem(item.playedAt, item.track.videoId)}
                          aria-label={`Remover ${item.track.title} do histórico`}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'library' && (
              <div className="settings-section">
                <h3>{s.accountHeading}</h3>
                <div className="account-card">
                  {account.loggedIn && account.avatar ? (
                    <img src={account.avatar} alt={account.name} className="account-card-avatar" />
                  ) : (
                    <div className="account-card-avatar placeholder">
                      {(account.name || 'G').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="account-card-info">
                    <strong>{account.loggedIn ? account.name || 'Google Account' : s.notConnected}</strong>
                    <span>
                      {account.loggedIn
                        ? account.email || account.handle || s.connectedToYtm
                        : s.connectDesc}
                    </span>
                  </div>
                  {account.loggedIn ? (
                    <button type="button" className="pill-btn" onClick={onLogout}>
                      <LogOut size={14} />
                      <span>{s.signOut}</span>
                    </button>
                  ) : (
                    <button type="button" className="pill-btn primary" onClick={onLogin}>
                      <LogIn size={14} />
                      <span>{s.signIn}</span>
                    </button>
                  )}
                </div>

                <h3>{s.libraryHeading}</h3>
                <p className="settings-muted">
                  {s.cacheOnlyNote}
                </p>

                <div className="settings-inline-actions">
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => {
                      const removed = onRemoveQueueDuplicates();
                      setDupMessage(
                        removed > 0
                          ? (settings.language === 'pt'
                              ? `${removed} ${removed === 1 ? 'duplicata removida' : 'duplicatas removidas'} da fila.`
                              : `${removed} ${removed === 1 ? 'duplicate removed' : 'duplicates removed'} from queue.`)
                          : (settings.language === 'pt'
                              ? 'Nenhuma duplicata encontrada na fila atual.'
                              : 'No duplicates found in current queue.')
                      );
                    }}
                  >
                    {s.checkDuplicates(queueDuplicateCount)}
                  </button>
                  <button type="button" className="pill-btn" onClick={onRefreshLibrary}>
                    {s.resyncLibrary}
                  </button>
                </div>
                {dupMessage && <p className="settings-feedback">{dupMessage}</p>}

                <h3>{s.downloadsHeading}</h3>
                <div className="account-card download-dir-card">
                  <div className="account-card-info">
                    <strong>{s.downloadFolderLabel}</strong>
                    <span className="download-dir-path" title={downloadDir || 'Music\\Potlyfy'}>
                      {downloadDir || 'Music\\Potlyfy'}
                    </span>
                  </div>
                  <div className="settings-inline-actions" style={{ gap: 6, marginTop: 0 }}>
                    <button
                      type="button"
                      className="pill-btn compact"
                      onClick={() => window.potlyfy.openDownloadsFolder?.()}
                    >
                      {s.openFolder}
                    </button>
                    <button
                      type="button"
                      className="pill-btn compact"
                      onClick={async () => {
                        const res = await window.potlyfy.chooseDownloadDir?.();
                        if (res?.ok && res.dir) setDownloadDir(res.dir);
                      }}
                    >
                      {s.chooseFolder}
                    </button>
                  </div>
                </div>

                <h3>{isPt ? 'Conectar conta do Spotify' : 'Connect Spotify Account'}</h3>
                <div className="account-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                  {spConnected ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      {spProfile?.avatar ? (
                        <img src={spProfile.avatar} alt={spProfile.name} className="account-card-avatar" />
                      ) : (
                        <div className="account-card-avatar placeholder" style={{ background: '#1db954', color: '#0b0b0e' }}>S</div>
                      )}
                      <div className="account-card-info">
                        <strong>{spProfile?.name || 'Spotify'}</strong>
                        <span>{isPt ? 'Conta Spotify conectada' : 'Spotify account connected'}</span>
                      </div>
                      <button
                        type="button"
                        className="pill-btn"
                        onClick={async () => {
                          try {
                            await window.potlyfy.spotifyDisconnect?.();
                            setSpConnected(false);
                            setSpProfile(null);
                            setSpPlaylists([]);
                            setSpotifyMsg('');
                            try {
                              window.dispatchEvent(new CustomEvent('potlyfy:spotify-auth-changed'));
                            } catch {}
                          } catch (err) {
                            setSpotifyMsg(String((err as Error)?.message || err));
                          }
                        }}
                      >
                        {isPt ? 'Desconectar' : 'Disconnect'}
                      </button>
                    </div>
                  ) : (
                    <>
                      <p className="settings-muted" style={{ margin: 0 }}>
                        {isPt
                          ? 'Entre na sua conta do Spotify para importar suas playlists (públicas e privadas) e alimentar suas recomendações.'
                          : 'Sign in with your Spotify account to import your playlists (public & private) and feed your recommendations.'}
                      </p>
                      <div className="settings-inline-actions" style={{ gap: 8 }}>
                        <button
                          type="button"
                          className="pill-btn primary"
                          style={{ background: '#1db954', color: '#0b0b0e', borderColor: '#1db954' }}
                          disabled={spConnecting}
                          onClick={async () => {
                            setSpotifyMsg('');
                            setSpConnecting(true);
                            try {
                              const res = await window.potlyfy.spotifyConnect?.();
                              if (!res?.ok) {
                                setSpotifyMsg(
                                  res?.error ||
                                    (isPt
                                      ? 'Não foi possível conectar ao Spotify.'
                                      : 'Could not connect Spotify.')
                                );
                                return;
                              }
                              await finishSpotifyConnect(res.profile);
                            } catch (err) {
                              setSpotifyMsg(
                                String(
                                  (err as Error)?.message ||
                                    err ||
                                    (isPt
                                      ? 'Não foi possível conectar ao Spotify.'
                                      : 'Could not connect Spotify.')
                                )
                              );
                            } finally {
                              setSpConnecting(false);
                            }
                          }}
                        >
                          {spConnecting
                            ? (isPt ? 'Conectando...' : 'Connecting...')
                            : (isPt ? 'Conectar Spotify' : 'Connect Spotify')}
                        </button>
                      </div>
                      <details className="spotify-advanced-details">
                        <summary className="spotify-advanced-summary">
                          {isPt
                            ? 'Avançado: conectar com Client ID próprio (OAuth PKCE)'
                            : 'Advanced: connect with custom Client ID (OAuth PKCE)'}
                        </summary>
                        <div className="spotify-advanced-body">
                          <p className="settings-muted" style={{ margin: 0, fontSize: 11.5 }}>
                            {isPt
                              ? 'Opcional — usuários comuns só precisam do botão verde acima. Para usar um app próprio no Spotify Developer Dashboard, cadastre este Redirect URI:'
                              : 'Optional — regular users only need the green button above. To use your own Spotify Developer Dashboard app, add this Redirect URI:'}
                          </p>
                          <code className="spotify-redirect-code">
                            {spRedirectUri || 'http://127.0.0.1:43821/spotify/callback'}
                          </code>
                          <div className="settings-inline-actions" style={{ gap: 8 }}>
                            <input
                              type="text"
                              className="settings-select"
                              style={{ flex: 1, minWidth: 180 }}
                              aria-label="Spotify Client ID"
                              placeholder="Spotify Client ID"
                              value={spClientId}
                              onChange={e => setSpClientId(e.target.value)}
                            />
                            <button
                              type="button"
                              className="pill-btn compact"
                              disabled={!spClientId.trim() || spConnecting}
                              onClick={async () => {
                                setSpotifyMsg('');
                                setSpConnecting(true);
                                try {
                                  const trimmedId = spClientId.trim();
                                  await window.potlyfy.spotifySetClientId?.(trimmedId);
                                  const res = await window.potlyfy.spotifyConnectPkce?.();
                                  if (!res?.ok) {
                                    setSpotifyMsg(
                                      res?.error ||
                                        (isPt
                                          ? 'Não foi possível conectar via PKCE.'
                                          : 'Could not connect via PKCE.')
                                    );
                                    return;
                                  }
                                  await finishSpotifyConnect(res.profile);
                                } catch (err) {
                                  setSpotifyMsg(
                                    String(
                                      (err as Error)?.message ||
                                        err ||
                                        (isPt
                                          ? 'Não foi possível conectar via PKCE.'
                                          : 'Could not connect via PKCE.')
                                    )
                                  );
                                } finally {
                                  setSpConnecting(false);
                                }
                              }}
                            >
                              {spConnecting
                                ? (isPt ? 'Conectando...' : 'Connecting...')
                                : (isPt ? 'Conectar via PKCE' : 'Connect via PKCE')}
                            </button>
                          </div>
                        </div>
                      </details>
                    </>
                  )}
                </div>

                {spConnected && (
                  <div className="settings-history-list" style={{ maxHeight: 210, overflowY: 'auto' }}>
                    {spLoading ? (
                      <p className="settings-muted">{isPt ? 'Carregando playlists do Spotify...' : 'Loading Spotify playlists...'}</p>
                    ) : spPlaylists.map(pl => (
                      <div key={`sp-${pl.id}`} className="settings-history-row">
                        {pl.cover ? (
                          <img src={pl.cover} alt="" className="settings-history-cover" />
                        ) : (
                          <div className="settings-history-cover" style={{ background: 'rgba(29,185,84,0.2)' }} />
                        )}
                        <div className="settings-history-meta">
                          <strong>{pl.name}</strong>
                          <span>{pl.tracksTotal} {isPt ? 'faixas' : 'tracks'}</span>
                        </div>
                        <button
                          type="button"
                          className="pill-btn compact primary"
                          disabled={spotifyImporting}
                          onClick={async () => {
                            setSpotifyImporting(true);
                            setSpotifyMsg(isPt ? `Importando "${pl.name}"...` : `Importing "${pl.name}"...`);
                            try {
                              const res = await window.potlyfy.spotifyImportById?.(pl.id, pl.name);
                              if (!res?.ok || !res.tracks?.length) {
                                setSpotifyMsg(
                                  res?.error ||
                                    (isPt ? 'Nenhuma faixa correspondente encontrada.' : 'No matching tracks found.')
                                );
                                return;
                              }
                              mergeSpotifySeeds(res.tracks.map(t => t.videoId));
                              let savedOk = false;
                              if (account.loggedIn) {
                                const created = await window.potlyfy.createPlaylist?.(
                                  res.title || pl.name,
                                  res.tracks.map(t => t.videoId),
                                  'Imported from Spotify via Potlyfy'
                                );
                                if (created?.ok === true) {
                                  savedOk = true;
                                  onRefreshLibrary();
                                } else {
                                  setSpotifyMsg(
                                    created?.error ||
                                      (isPt
                                        ? 'Falha ao salvar playlist no YouTube Music.'
                                        : 'Failed to save playlist to YouTube Music.')
                                  );
                                  return;
                                }
                              }
                              setSpotifyMsg(
                                isPt
                                  ? `"${pl.name}": ${res.tracks.length}/${res.totalSpotify} faixas importadas${savedOk ? ' e salvas no YouTube Music!' : '!'}`
                                  : `"${pl.name}": ${res.tracks.length}/${res.totalSpotify} tracks imported${savedOk ? ' & saved to YouTube Music!' : '!'}`
                              );
                            } catch (err) {
                              setSpotifyMsg(String((err as Error)?.message || err));
                            } finally {
                              setSpotifyImporting(false);
                            }
                          }}
                        >
                          {isPt ? 'Importar' : 'Import'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <h3>{isPt ? 'Importar por link público do Spotify' : 'Import Public Spotify Playlist URL'}</h3>
                <p className="settings-muted">
                  {isPt
                    ? 'Cole o link de uma playlist pública do Spotify para tocar aqui e alimentar suas recomendações.'
                    : 'Paste a public Spotify playlist link to play it here and feed your recommendations.'}
                </p>
                <div className="settings-inline-actions" style={{ gap: 8 }}>
                  <input
                    type="text"
                    className="settings-select"
                    style={{ flex: 1, minWidth: 200 }}
                    placeholder="https://open.spotify.com/playlist/..."
                    value={spotifyUrl}
                    onChange={e => setSpotifyUrl(e.target.value)}
                  />
                  <button
                    type="button"
                    className="pill-btn primary"
                    disabled={spotifyImporting || !spotifyUrl.trim()}
                    onClick={async () => {
                      setSpotifyImporting(true);
                      setSpotifyMsg('');
                      try {
                        const res = await window.potlyfy.importSpotifyPlaylist?.(spotifyUrl.trim());
                        if (!res?.ok || !res.tracks?.length) {
                          setSpotifyMsg(res?.error || (isPt ? 'Nenhuma faixa encontrada.' : 'No tracks found.'));
                        } else {
                          mergeSpotifySeeds(res.tracks.map(t => t.videoId));
                          let savedOk = false;
                          if (account.loggedIn) {
                            const created = await window.potlyfy.createPlaylist?.(
                              res.title || 'Spotify Playlist',
                              res.tracks.map(t => t.videoId),
                              'Imported from Spotify via Potlyfy'
                            );
                            if (created?.ok === true) {
                              savedOk = true;
                              onRefreshLibrary();
                            }
                          }
                          setSpotifyMsg(
                            isPt
                              ? `Importada "${res.title}": ${res.tracks.length}/${res.totalSpotify} faixas ${savedOk ? 'salvas no YouTube Music ' : ''}e adicionadas às recomendações!`
                              : `Imported "${res.title}": ${res.tracks.length}/${res.totalSpotify} tracks ${savedOk ? 'saved to YouTube Music ' : ''}& added to recommendations!`
                          );
                          setSpotifyUrl('');
                          onReplayHistory(res.tracks[0]);
                        }
                      } catch (err) {
                        setSpotifyMsg(String((err as Error)?.message || err));
                      } finally {
                        setSpotifyImporting(false);
                      }
                    }}
                  >
                    {spotifyImporting
                      ? (isPt ? 'Importando...' : 'Importing...')
                      : (isPt ? 'Importar' : 'Import')}
                  </button>
                </div>
                {spotifyMsg && <p className="settings-feedback">{spotifyMsg}</p>}
              </div>
            )}

            {tab === 'shortcuts' && (
              <div className="settings-section">
                <h3>
                  <Bell size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  {s.notificationsHeading}
                </h3>
                <label className="modal-row">
                  <span>{s.notifyOnTrackChange}</span>
                  <input
                    type="checkbox"
                    checked={settings.notifications}
                    onChange={e =>
                      onChangeSettings({ ...settings, notifications: e.target.checked })
                    }
                  />
                </label>

                <h3>{s.shortcutsHeading}</h3>
                <div className="shortcuts-list">
                  {SHORTCUTS.map(s => (
                    <div key={s.keys} className="shortcut-row">
                      <span>{s.desc}</span>
                      <kbd>{s.keys}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'diagnostics' && (
              <div className="settings-section">
                <h3>{s.diagnosticsHeading}</h3>
                <label className="modal-row">
                  <span>{s.showPerfHud}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.showPerfHud)}
                    onChange={e =>
                      onChangeSettings({ ...settings, showPerfHud: e.target.checked })
                    }
                  />
                </label>
                <div className="diag-grid">
                  <div className="diag-card">
                    <span>{s.version}</span>
                    <strong>Potlyfy Native 2.1.2</strong>
                  </div>
                  <div className="diag-card">
                    <span>{s.lastResponse}</span>
                    <strong>{lastLoadMs !== null ? `${lastLoadMs} ms` : '—'}</strong>
                  </div>
                  <div className="diag-card">
                    <span>{s.tracksInQueueStat}</span>
                    <strong>{queue.length}</strong>
                  </div>
                  <div className="diag-card">
                    <span>{s.historyStat}</span>
                    <strong>{history.length}</strong>
                  </div>
                </div>

                <h3>{s.recentLogs}</h3>
                <div className="diag-logs">
                  {logs.length === 0 ? (
                    <div className="settings-muted">{s.noLogs}</div>
                  ) : (
                    logs.slice(-20).reverse().map((l, idx) => (
                      <div key={`${l.ts}-${idx}`} className={`diag-log-line ${l.level}`}>
                        <span>
                          {new Date(l.ts).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit'
                          })}
                        </span>
                        <span>{l.message}</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="settings-inline-actions">
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={checkingUpdate || installingUpdate}
                    onClick={async () => {
                      setCheckingUpdate(true);
                      setUpdateStatus('');
                      setUpdateUrl('');
                      setUpdateInstallerUrl('');
                      try {
                        const res = await window.potlyfy.checkUpdates?.();
                        if (!res?.ok) {
                          setUpdateStatus(
                            settings.language === 'pt'
                              ? 'Não foi possível verificar atualizações agora.'
                              : 'Could not check for updates right now.'
                          );
                        } else if (res.hasUpdate) {
                          setUpdateStatus(
                            settings.language === 'pt'
                              ? `Nova versão disponível: v${res.latestVersion} (atual: v${res.currentVersion})`
                              : `New version available: v${res.latestVersion} (current: v${res.currentVersion})`
                          );
                          setUpdateUrl(res.url);
                          setUpdateInstallerUrl(res.installerUrl || '');
                        } else {
                          setUpdateStatus(
                            settings.language === 'pt'
                              ? `Você já está na versão mais recente (v${res.currentVersion}).`
                              : `You are on the latest version (v${res.currentVersion}).`
                          );
                        }
                      } catch {
                        setUpdateStatus(
                          settings.language === 'pt'
                            ? 'Não foi possível verificar atualizações agora.'
                            : 'Could not check for updates right now.'
                        );
                      } finally {
                        setCheckingUpdate(false);
                      }
                    }}
                  >
                    {checkingUpdate
                      ? (settings.language === 'pt' ? 'Verificando...' : 'Checking...')
                      : (settings.language === 'pt' ? 'Verificar atualizações' : 'Check for updates')}
                  </button>
                  {updateInstallerUrl && (
                    <button
                      type="button"
                      className="pill-btn primary"
                      disabled={installingUpdate}
                      onClick={async () => {
                        setInstallingUpdate(true);
                        setUpdateStatus(
                          settings.language === 'pt'
                            ? 'Iniciando download da atualização...'
                            : 'Starting update download...'
                        );
                        try {
                          const res = await window.potlyfy.installUpdate?.(updateInstallerUrl);
                          if (!res?.ok) {
                            setInstallingUpdate(false);
                            setUpdateStatus(
                              res?.error ||
                                (settings.language === 'pt'
                                  ? 'Falha ao atualizar automaticamente.'
                                  : 'Automatic update failed.')
                            );
                          }
                        } catch (err) {
                          setInstallingUpdate(false);
                          setUpdateStatus(String((err as Error)?.message || err));
                        }
                      }}
                    >
                      {installingUpdate
                        ? (settings.language === 'pt' ? 'Atualizando...' : 'Updating...')
                        : (settings.language === 'pt' ? 'Atualizar agora (1 clique)' : 'Update now (1 click)')}
                    </button>
                  )}
                  {updateUrl && !updateInstallerUrl && (
                    <button
                      type="button"
                      className="pill-btn primary"
                      onClick={() => window.potlyfy.openExternal?.(updateUrl)}
                    >
                      {settings.language === 'pt' ? 'Baixar atualização' : 'Download update'}
                    </button>
                  )}
                  <button type="button" className="pill-btn" onClick={onClearCache}>
                    {s.clearCache}
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={async () => {
                      try {
                        const report = await window.potlyfy.getDiagReport?.();
                        if (!report || !navigator.clipboard?.writeText) {
                          throw new Error('Clipboard unavailable');
                        }
                        await navigator.clipboard.writeText(report);
                        setUpdateStatus(
                          settings.language === 'pt'
                            ? 'Log copiado para a área de transferência!'
                            : 'Diagnostic log copied to clipboard!'
                        );
                      } catch {
                        setUpdateStatus(
                          settings.language === 'pt'
                            ? 'Não foi possível copiar o log.'
                            : 'Could not copy diagnostic log.'
                        );
                      }
                    }}
                  >
                    {settings.language === 'pt' ? 'Copiar log' : 'Copy log'}
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => window.potlyfy.openLogFolder?.()}
                  >
                    {settings.language === 'pt' ? 'Abrir pasta do log' : 'Open log folder'}
                  </button>
                  <button
                    type="button"
                    className="pill-btn primary"
                    onClick={() => window.potlyfy.reportIssue?.('Playback or app error')}
                  >
                    {settings.language === 'pt' ? 'Enviar erro (GitHub)' : 'Report error (GitHub)'}
                  </button>
                </div>
                {updateStatus && <p className="settings-feedback">{updateStatus}</p>}
              </div>
            )}
          </div>
        </div>

        <div className="settings-footer">
          <button type="button" className="pill-btn" onClick={onResetAll}>
            {s.restoreDefaults}
          </button>
          <button type="button" className="pill-btn primary" onClick={onClose}>
            {s.close}
          </button>
        </div>
      </div>
    </div>
  );
};
