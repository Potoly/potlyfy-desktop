# Potlyfy Native

Standalone lightweight desktop client for YouTube Music built with **Electron + React 19 + TypeScript + `youtubei.js`** — no Pear Desktop required.

## Quick Setup (Windows)

Run in PowerShell:

```powershell
irm https://raw.githubusercontent.com/Potoly/potlyfy-desktop/main/install.ps1 | iex
```

Or manually:

```powershell
git clone https://github.com/Potoly/potlyfy-desktop.git "$env:LOCALAPPDATA\PotlyfyNative"
cd "$env:LOCALAPPDATA\PotlyfyNative"
npm install
npm run build
npx electron .
```

## Features

- Full standalone YouTube Music client (Home, Explore, Library, Search, Playlists, Albums, Artists)
- Full playlist pagination (loads playlists with 100+ tracks)
- Synced lyrics (LRCLIB + YouTube Music fallback) with fine offset (`±0.25s`) & immersive Fullscreen Player
- Mini-player with floating video PiP preview when minimized, heart like, and 1-click add-to-playlist
- Contextual 3-dots menu (`Play next`, `Add to queue`, `Add to playlist`, `Like`, `Go to artist/album`, `Copy link`)
- Multi-select batch actions & drag-and-drop queue reordering with Undo toast
- Real YouTube Music listening history sync & release notifications bell
- Themes: **Dark Frosted** and **Matte Black**
- Languages: **English** (default) and **Portuguese** (switchable in Settings → Appearance)
