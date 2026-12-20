# Potlyfy Desktop

**English** · [Português (BR)](README.pt-BR.md)

[![Release](https://img.shields.io/github/v/release/Potoly/potlyfy-desktop?style=flat-square&label=release&color=18181b)](https://github.com/Potoly/potlyfy-desktop/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-18181b?style=flat-square)](#compatibility)
[![License](https://img.shields.io/github/license/Potoly/potlyfy-desktop?style=flat-square&color=18181b)](LICENSE)

Customized YouTube Music desktop client for Windows featuring a One UI + Liquid Glass interface, dynamic album-art theming, Liquid Wave visualization, linear 1% volume control, and a self-contained installer.

<p>
  <a href="https://github.com/Potoly/potlyfy-desktop/releases/latest/download/Potlyfy-Setup.exe">
    <img src="https://img.shields.io/badge/Download-Potlyfy--Setup.exe-0f172a?style=for-the-badge&logo=windows&logoColor=white" alt="Download Potlyfy-Setup.exe" />
  </a>
</p>

> Looking for the portable archive? Download [`Potlyfy-Desktop-v1.0.0-portable.zip`](https://github.com/Potoly/potlyfy-desktop/releases/latest) from the latest release.

---

## Features

- **Dynamic color engine (`Potlyfy.user.js`)**: Samples album artwork directly via canvas (zero CORS) and transitions accent colors smoothly over 1.1s.
- **One UI + Liquid Glass theme (`Potlyfy-2.css`)**: Frosted translucent surfaces, rounded geometry, and clean typographic hierarchy across the player, navigation bar, and queues.
- **Liquid Wave & Cover / Video switcher (`Potlyfy-Player.js`)**: Enhanced player bar with animated wave styling and quick toggle between album artwork and music video.
- **Resizable sidebar (`Potlyfy-Guia.js`)**: Persistent real album covers and adjustable sidebar width.
- **Linear 1% volume control**: Disables `exponential-volume` and configures `precise-volume` with 1% linear steps and arrow-key shortcuts.
- **Appearance panel**: Open anytime with `Ctrl+Shift+P`.
- **Self-contained setup**: `Potlyfy-Setup.exe` bundles Electron, runtime binaries, theme files, and scripts with no external downloads required.

## Download

| Package | Type | Recommended For |
| :--- | :--- | :--- |
| **`Potlyfy-Setup.exe`** | Windows Installer (x64) | Most users — includes all dependencies, shortcuts, and uninstaller |
| **`Potlyfy-Desktop-v1.0.0-portable.zip`** | Portable ZIP (x64) | Running without installation |

All downloads are published on the [Releases](https://github.com/Potoly/potlyfy-desktop/releases/latest) page.

## Installation

### Installer (recommended)

1. Download **`Potlyfy-Setup.exe`** from the [latest release](https://github.com/Potoly/potlyfy-desktop/releases/latest).
2. Run `Potlyfy-Setup.exe` (no administrator privileges required).
3. Follow the setup wizard to install to `%LOCALAPPDATA%\Potlyfy-Desktop` and create Start Menu / Desktop shortcuts.
4. Launch **Potlyfy** and sign in to YouTube Music.

### Portable ZIP

1. Download and extract **`Potlyfy-Desktop-v1.0.0-portable.zip`** to any folder.
2. Run `YouTube Music.exe`.
3. To enable the Potlyfy stylesheet in portable mode, point `options.themes` in `%APPDATA%\YouTube Music\config.json` to the extracted `Potlyfy-2.css` path (or run `installer\configure-potlyfy.ps1 -InstallDir "<extracted-folder>"`).

### Alternative: PowerShell 1-command install

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/Potoly/potlyfy-desktop/main/install.ps1 | iex"
```

## Updating

1. Download the newest **`Potlyfy-Setup.exe`** from [Releases](https://github.com/Potoly/potlyfy-desktop/releases/latest).
2. Run it directly over the existing installation.
3. Running instances are closed automatically, application files are replaced in place, and existing user data is preserved:
   - `%APPDATA%\YouTube Music` (login, session cookies, cache, and custom settings) is **never deleted**.
   - `%APPDATA%\YouTube Music\config.json` is backed up to `config.json.potlyfy.bak` before updating Potlyfy-specific flags and stylesheet paths.
   - Your selected language, proxy, tray preferences, and extra custom themes are preserved.

## Uninstallation

1. Open **Windows Settings → Apps → Installed apps**.
2. Select **Potlyfy Desktop** and click **Uninstall**.

This removes `%LOCALAPPDATA%\Potlyfy-Desktop` and the created shortcuts. User data in `%APPDATA%\YouTube Music` is kept intact so you do not lose your session; delete that folder manually if you want a full clean removal.

## Repository Structure

```text
potlyfy-desktop/
├── installer/
│   ├── Potlyfy-Setup.iss       # Inno Setup 6 installer script
│   └── configure-potlyfy.ps1   # Config merge & backup helper (preserves user settings)
├── Potlyfy-2.css               # One UI + Liquid Glass stylesheet
├── Potlyfy-Guia.js             # Sidebar & persistent covers script
├── Potlyfy-Player.js           # Player enhancements & Liquid Wave script
├── Potlyfy.user.js             # Dynamic cover-art color engine
├── Potlyfy.ico                 # Application icon
├── install.ps1                 # Optional 1-command PowerShell installer
└── LICENSE                     # MIT license and upstream attribution
```

## Technologies

- **Runtime**: Electron (packaged via [`th-ch/youtube-music`](https://github.com/th-ch/youtube-music) v3.11.0)
- **UI & Scripting**: CSS3, Vanilla JavaScript
- **Installer**: Inno Setup 6, PowerShell

## Compatibility

- **OS**: Windows 10 / Windows 11 (64-bit / x64)
- **Privileges**: Standard user (per-user install in `%LOCALAPPDATA%`)
- **Account**: YouTube Music account (optional; works logged in or signed out)

## Credits & License

Potlyfy Desktop is built on top of [`th-ch/youtube-music`](https://github.com/th-ch/youtube-music) (v3.11.0), licensed under the MIT License (bundled in `resources/app/license`).

Potlyfy themes, scripts, and installer files are released under the [MIT License](LICENSE) © 2026 Potoly.
