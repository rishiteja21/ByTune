# ByTune: free, open-source Spotify alternative for Windows, macOS & Linux

![ByTune YouTube Music desktop app for Windows, macOS and Linux — home feed with Jump back in, library sidebar, now-playing panel and player bar](docs/screenshots/home.jpg)

**ByTune is a free, open-source music player for Windows, macOS and Linux: the YouTube Music catalog and your own files in one app, with no ads, no subscription and word-synced lyrics.** Bring your Spotify playlists over, listen together with friends in Rooms, and get a real desktop player: a mini player, a fullscreen view, media keys and Replay listening stats.

**[Download](#installation)** · **[Website](https://bytune.space/)** · **[Changelog](https://bytune.space/changelog)** · **[Releases](https://github.com/rishiteja21/ByTune/releases)** · **[Contributing](CONTRIBUTING.md)** · **[License](#license)**

[![Latest release](https://img.shields.io/github/v/release/rishiteja21/ByTune?label=release&color=a8324a)](https://github.com/rishiteja21/ByTune/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/rishiteja21/ByTune/total?label=downloads&color=a8324a)](https://github.com/rishiteja21/ByTune/releases)
[![Stars](https://img.shields.io/github/stars/rishiteja21/ByTune?color=a8324a)](https://github.com/rishiteja21/ByTune/stargazers)
[![License](https://img.shields.io/github/license/rishiteja21/ByTune?color=a8324a)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20·%20macOS%2013%2B%20·%20Linux-1f6f5c)](#installation)

---

## What is ByTune?

ByTune is a desktop music player for Windows, macOS and Linux, built with Electron, React and TypeScript. It streams YouTube Music's public catalog without a Google sign-in, plays your own files (MP3, M4A/AAC, FLAC, WAV, OGG and Opus) in the same library, and wraps both in a proper desktop player: one queue, word-synced lyrics, playlists, a mini player, listening stats and keyboard shortcuts.

The website compares ByTune with the other ways to get [YouTube Music on the desktop](https://bytune.space/youtube-music-desktop-app) and with the [free, open-source Spotify alternatives](https://bytune.space/spotify-alternative).

It ships natively on Windows, macOS and Linux from one codebase.

**Highlights**

- **YouTube Music on the desktop** — a home feed that learns from the songs you finish and skip, Explore with moods, genres and podcasts, and search across songs / videos / albums / artists / playlists, all without an account
- **Word-synced lyrics** — the current line (and word) highlighted in time with the music, auto-scrolling, click any line to jump; 13 lyric sources, including [LRCLIB](https://lrclib.net) and Musixmatch, with timing you can nudge per song ([how it works](https://bytune.space/lyrics))
- **Rooms** — listen together with up to 10 people, you included, everyone hearing the same song at the same moment on their own computer ([how Rooms work](https://bytune.space/listen-together))
- **Spotify and Apple Music playlists** — paste a public Spotify or Apple Music playlist link, or a list of songs, and ByTune finds each one on YouTube Music; no sign-in to either needed
- **Endless AutoPlay** — when the queue runs out, songs that fit keep the music going
- **Fullscreen Now Playing** — big artwork, queue and lyrics in one view, with optional moving covers
- **Mini player (picture-in-picture)** — a compact always-on-top window that stays out of the way, and folds into a slim bar
- **Local music library** — import folders, get albums/artists/sorting, with non-music audio (voice notes, clips) filtered out
- **Downloads** — save songs to play offline, with live progress and your choice of folder and quality
- **Replay** — your listening counted by week, month, year or all time: top artists and songs, minutes, your streak and the hour you listen most
- **Sound** — a 10-band equalizer, volume leveling, crossfade up to 12 seconds with beat-aware Automix, skip silence, pitch-preserving playback speed, a sleep timer and an output device picker
- **Updates in the app** — ByTune tells you when a new version is out; on Windows and Linux it installs from inside the app
- **Windows integration** — media keys and the SMTC media overlay, close to the tray (the music pauses), custom title bar with snap-layout-aware caption buttons, right-click context menus
- **macOS integration** — native traffic lights, a real app menu with playback controls, close-to-hide playback, Keychain-backed secrets
- **Linux integration** — media keys and your desktop's media controls (MPRIS), Open with for audio files, an AppImage plus deb and rpm packages for x64 and ARM64, with Chromium's sandbox kept on under Ubuntu 24.04's restrictions

## A free Spotify alternative

ByTune is for people who want a full desktop music player without ads or a subscription. Everything in it is free: streaming from the YouTube Music catalog, your own files, word-synced lyrics, playlists, Replay and Rooms. There is no paid tier.

- **Bring your playlists.** Paste a public Spotify playlist link, or a list of songs one per line as `Artist - Title`, and ByTune finds each song on YouTube Music. CSV exports from Exportify or TuneMyMusic work too, and any song it can't find is listed as *Not on YouTube Music*.
- **Not a Spotify player.** ByTune doesn't play Spotify's catalog, and importing a public link needs no Spotify sign-in. The import reads Spotify's public pages rather than an official API, so a change on Spotify's side can break it.

How ByTune compares with Spotify, YouTube Music and the other open-source players, with prices and sources: [bytune.space/spotify-alternative](https://bytune.space/spotify-alternative).

## Listen together in Rooms

A Room lets up to 10 people, host included, hear the same song at the same moment, each on their own Windows PC, Mac or Linux computer. One person starts a Room and shares its six-character code or an invite link; the others join from ByTune. Anyone can play, pause, skip or change the shared queue of up to 100 songs, unless the host turns on **Only the host controls the music**. Each computer checks its place every few seconds and corrects itself when it drifts more than about a second.

Everyone needs ByTune 1.1.0 or later and a free sign-in with Google. Songs from your own music folders can't play in a Room, and there's no chat, so talk over a call while you listen. More on how Rooms work: [bytune.space/listen-together](https://bytune.space/listen-together).

## Screenshots

Captured on the Windows edition — the macOS edition shares this same interface behind native Mac chrome (traffic lights, app menu bar), and the Linux edition looks like the Windows one.

### The player

![ByTune artist page with top songs, play controls and the persistent player bar](docs/screenshots/artist.jpg)

Album pages, artist pages and the persistent player bar: every view keeps playback, the queue and lyrics one click away.

### Fullscreen

![ByTune fullscreen now-playing view with album artwork, audio visualizer and word-synced lyrics](docs/screenshots/fullscreen.jpg)

Click the artwork in the player bar (or press <kbd>N</kbd>) for a cinematic view: large artwork, a live visualizer, the queue and word-synced lyrics — all tinted by the colors of the current track.

### Mini player

![ByTune mini player picture-in-picture window floating over the desktop, playing Self Aware by Temper City](docs/screenshots/miniplayer.jpg)

The mini player is a real picture-in-picture window: always on top, resizable, with playback controls on hover. A button at the top folds it into a slim bar with the cover, the song, like, previous, play and next. Work in something else and keep the music one glance away.

### Lyrics

![ByTune synchronized lyrics interface with the current word highlighted](docs/screenshots/lyrics.jpg)

Lyrics open in the main view or the fullscreen player, highlight the current word, auto-scroll, and let you click any line to seek there. ByTune asks 13 lyric sources, including LRCLIB and Musixmatch, and takes the highest-ranked one that has timing: word by word when that source has it, line by line otherwise. You can nudge the timing per song, and the app always shows which source it used.

### Search

![ByTune music search interface with songs, artists and albums results](docs/screenshots/search.jpg)

Search songs, videos, albums, artists and playlists from YouTube Music, with live suggestions as you type. Press <kbd>/</kbd> to jump to the search bar from anywhere.

### Queue & playlists

![ByTune queue panel showing now playing and next up tracks](docs/screenshots/queue.jpg)

A proper queue: see what's playing and what's next, reorder by drag, add with "Play next" or "Add to queue" from any track's right-click menu, and keep the music going with endless AutoPlay when the queue ends. Shuffle, repeat (off / all / one) and crossfade are one click away.

### Your library

![ByTune Liked Songs page under a wall of its covers, with play and shuffle](docs/screenshots/library.jpg)

Your library persists on disk and restores on launch: liked songs, your own playlists, downloads and listening history — and if you sign in with Google, it syncs between your computers through a hidden ByTune folder in your own Google Drive, safe even if this computer's app data is wiped. ByTune sees nothing else in your Drive.

### Local music

![ByTune Local Music page with imported folders under a wall of their covers](docs/screenshots/local-music.jpg)

Import folders from your PC and they sit beside your streaming library — full track lists, album and artist browsing, embedded artwork, and a filter that hides short recordings and voice notes.

### Downloads

![ByTune Downloads page with saved songs under a wall of their covers](docs/screenshots/downloads.jpg)

Save songs for offline listening, with live progress, an "Open folder" shortcut, a configurable download location and a choice of quality. Downloaded songs play from the file, with their title, artist and cover.

### Replay

![ByTune Replay page for this month: minutes listened, plays, top artist and the hour you listen most](docs/screenshots/replay.jpg)

<p align="center"><img src="docs/screenshots/replay-card.jpg" alt="ByTune Replay story card with minutes listened, top songs and top artists" width="300"></p>

Replay counts your listening, and follows you through your Google Drive if you sign in: minutes, plays, your top songs, artists and albums, your streak and the hour you listen most, by week, month, year or all time. **Share** turns it into a 1080 × 1920 card sized for a story.

### Settings

![ByTune settings, Sound section with streaming quality, volume leveling, output device and equalizer](docs/screenshots/settings.jpg)

Streaming and download quality, a 10-band equalizer, volume leveling and the output device, crossfade and Automix, skip silence, AutoPlay, pitch-preserving playback speed, lyric behavior, appearance (liquid glass, reduced motion) and local-music management — all in one settings page.

## Feature overview

| Feature | ByTune |
|---|---|
| Free: no ads, no subscription, no paid tier | ✅ |
| Open source (GPL-3.0) | ✅ |
| Streaming from YouTube Music (no Google sign-in) | ✅ |
| Search (songs / videos / albums / artists / playlists) | ✅ |
| Word- or line-synced lyrics from 13 sources, with click-to-seek | ✅ |
| Rooms: listen together with up to 10 people, you included | ✅ (free Google sign-in) |
| Spotify playlist import (public link or a list of songs) | ✅ |
| Fullscreen Now Playing view | ✅ |
| Mini player (picture-in-picture) with a compact bar | ✅ |
| Queue with reorder, play next and endless AutoPlay | ✅ |
| Playlists, liked songs, listening history | ✅ |
| Playlist export and import (.m3u8, JSON) | ✅ |
| Local music library (MP3, M4A/AAC, FLAC, WAV, OGG, Opus) | ✅ |
| Downloads for offline listening | ✅ |
| Listening statistics (Replay) | ✅ |
| 10-band equalizer, volume leveling, output device picker | ✅ |
| Crossfade, Automix, skip silence, playback speed, sleep timer | ✅ |
| Update notices in the app | ✅ |
| Optional library sync between computers, through your own Google Drive | ✅ |
| Windows media keys + SMTC overlay, close to tray (music pauses) | ✅ Windows |
| Native traffic lights & hidden-inset title bar | ✅ macOS |
| macOS menu bar with playback controls | ✅ macOS |
| Close-to-hide: music keeps playing, Dock restores | ✅ macOS |
| Keychain-backed secret storage | ✅ macOS |
| Apple Silicon + Intel builds | ✅ macOS |
| Media keys + desktop media controls (MPRIS) | ✅ Linux |
| AppImage, deb and rpm packages, x64 + ARM64 | ✅ Linux |
| Keyboard shortcuts | ✅ |
| Artwork-driven ambient theming (dark) | ✅ |
| Lossless streaming | ❌ (streams play at the best quality YouTube Music offers ByTune; your own FLAC and WAV files play lossless) |
| Last.fm scrobbling | ❌ |
| Android or iOS app | ❌ (desktop only) |
| Light theme | ❌ (dark only, by design) |

## Why ByTune?

- **No ads, no subscription.** Everything is free, including sync — no paid tier, no locked features, no dark patterns.
- **Desktop-first.** A real window, media keys, keyboard shortcuts, a taskbar- and Dock-friendly mini player — not a website in a wrapper.
- **Two libraries, one player.** Streaming from YouTube Music and your own files, side by side, with the same queue, lyrics and downloads.
- **Listen together.** Rooms keep friends on the same song at the same moment, each on their own computer.
- **No login required.** Guest mode keeps your data on this computer; signing in is optional, and only Rooms need it.
- **Open source.** GPL-3.0; every line is inspectable and contributions are welcome. The app has no telemetry or analytics: your listening stats stay on your computer, or in your own Google Drive if you sign in.

ByTune is not affiliated with or endorsed by YouTube, Google or Spotify, and it is unrelated to ByTune Electronics Co., Ltd.

If ByTune has earned a spot on your taskbar, consider starring the repo (the ★ button, top right) — it's how other people find the project.

## The macOS experience

On a Mac, ByTune behaves like a Mac app:

- **Native traffic lights.** The window uses the real macOS close/minimize/fullscreen buttons in their standard place; the UI leaves room for them instead of drawing fake ones.
- **A real menu bar.** ByTune · File · Edit · View · Playback · Window — with live playback checkmarks (Play↔Pause, Shuffle, Repeat), Settings… **⌘,**, backup import/export **⌘O**/**⌘S**, and Find **⌘F**.
- **Closing the window keeps the music playing.** Like Apple Music or Spotify: the red button (or **⌘W**) hides the window and playback continues; click the Dock icon to bring it back. **⌘Q** is the real quit.
- **Media keys and Now Playing.** Play/pause, next and previous respond to the keyboard's media keys, and the current track is published to the system Now Playing info.
- **Keychain-backed secrets.** Sign-in tokens are sealed with the macOS Keychain via Electron's safeStorage, not written as plain text.
- **Retina and Apple Silicon.** The UI is HiDPI-sharp, and native arm64 and Intel builds ship together.

## Keyboard shortcuts

| Action | Windows & Linux | macOS |
|---|---|---|
| Play / pause | <kbd>Space</kbd> · media keys | <kbd>Space</kbd> · media keys |
| Seek ±5 s | <kbd>←</kbd> / <kbd>→</kbd> | <kbd>←</kbd> / <kbd>→</kbd> |
| Previous / next track | <kbd>Shift</kbd>+<kbd>←</kbd> / <kbd>Shift</kbd>+<kbd>→</kbd> | <kbd>Shift</kbd>+<kbd>←</kbd> / <kbd>Shift</kbd>+<kbd>→</kbd> |
| Volume · mute | <kbd>↑</kbd> / <kbd>↓</kbd> · <kbd>M</kbd> | <kbd>↑</kbd> / <kbd>↓</kbd> · <kbd>M</kbd> |
| Shuffle · Repeat | <kbd>S</kbd> · <kbd>R</kbd> | <kbd>S</kbd> · <kbd>R</kbd> |
| Queue · Lyrics · Now Playing | <kbd>Q</kbd> · <kbd>L</kbd> · <kbd>N</kbd> | <kbd>Q</kbd> · <kbd>L</kbd> · <kbd>N</kbd> |
| Focus search | <kbd>Ctrl</kbd>+<kbd>F</kbd> or <kbd>/</kbd> | <kbd>⌘</kbd>+<kbd>F</kbd> or <kbd>/</kbd> |
| Fullscreen Now Playing | <kbd>N</kbd> | <kbd>Ctrl</kbd>+<kbd>⌘</kbd>+<kbd>F</kbd> |
| Settings… | — | <kbd>⌘</kbd>+<kbd>,</kbd> |
| Import / export backup | — | <kbd>⌘</kbd>+<kbd>O</kbd> / <kbd>⌘</kbd>+<kbd>S</kbd> |
| Close window (keeps playing) | — | <kbd>⌘</kbd>+<kbd>W</kbd> |
| Quit | — | <kbd>⌘</kbd>+<kbd>Q</kbd> |

Shortcuts never hijack typing — they only fire when a text field isn't focused. On macOS, menu accelerators are deliberately transport-free so they can't steal keystrokes from the app.

## FAQ

**Is ByTune free?**

Yes. It's open source under GPL-3.0, with no ads, no subscription and nothing behind a paywall. Signing in is free too, and only Rooms need it.

**Is ByTune a good Spotify alternative?**

If you want a free desktop music player without ads, that's what it's built for: the YouTube Music catalog and your own files in one library, word-synced lyrics, playlists and Rooms for listening together, on Windows, macOS and Linux. It doesn't play Spotify's own catalog; your Spotify playlists come over from a link or a list of songs, and ByTune finds each song on YouTube Music. A comparison with Spotify, YouTube Music and other open-source players: [bytune.space/spotify-alternative](https://bytune.space/spotify-alternative).

**Is ByTune safe?**

Its code is public, so anyone can check what it does, and the app has no telemetry or analytics: your listening stats stay on your computer, or in your own Google Drive if you sign in. Every release file has a SHA-256 checksum on GitHub, and the current ones are listed [below](#verify-your-download), so you can confirm your download is the one this project built. The installers aren't code-signed yet, which is why Windows SmartScreen or macOS asks once before the first launch. Get ByTune only from [bytune.space](https://bytune.space/download) or this repository's [Releases page](https://github.com/rishiteja21/ByTune/releases).

**Does it need a YouTube Music Premium or Google account?**

No. ByTune streams YouTube Music's public catalog without a Google sign-in. Signing in with Google is optional: it syncs your library, settings and Replay history between computers through a hidden ByTune folder in your own Google Drive, and Rooms need it. ByTune accounts made with a username before 1.3.0 keep syncing until 8 February 2027 and move to Google Drive with one sign-in.

**Is this the official YouTube Music app?**

No. ByTune is an independent, open-source desktop player that uses YouTube Music as a streaming source. It is not affiliated with or endorsed by YouTube or Google.

**Which platforms does it run on?**

Windows 10 and 11 (64-bit), macOS 13 Ventura or later on Apple Silicon and Intel, and 64-bit Linux (x86-64 and ARM64) as an AppImage, a deb or an rpm. There is no Android or iPhone app. The Windows edition is the most mature; the macOS and Linux builds are newer.

**Can I listen to music together with friends?**

Yes, in a Room: up to 10 people, you included, hear the same song at the same moment, each on their own computer. Share the six-character code or an invite link, and play from a shared queue of up to 100 songs. Everyone needs a free sign-in with Google, and songs from your own files stay out of Rooms. [How Rooms work](https://bytune.space/listen-together).

**Can I import my Spotify playlists?**

Yes. Paste a public Spotify or Apple Music playlist link, or a list of songs one per line as `Artist - Title`, and ByTune finds each song on YouTube Music. No sign-in to either is needed, and any song it can't find is listed as *Not on YouTube Music*.

**Can I play my own music files?**

Yes. Import up to 200 folders and ByTune plays MP3, M4A/AAC, FLAC, WAV, OGG and Opus files with their tags and cover art, in the same library as streaming. A non-music filter, on by default, keeps voice notes and recordings out.

**Can I save songs for offline listening?**

Yes. Downloaded songs play offline from the file, with your choice of folder and quality.

**Where do I download ByTune?**

From [bytune.space/download](https://bytune.space/download) or this repository's [Releases page](https://github.com/rishiteja21/ByTune/releases). Those are the only official sources; the steps are under [Installation](#installation).

## Built with

**Application** — Electron · React 18 · TypeScript · Tailwind CSS · Zustand

**Streaming & audio** — youtubei.js (YouTube Music / InnerTube) · bgutils-js (BotGuard PO tokens) · music-metadata (local files)

**Sync and Rooms (optional sign-in)** — Google sign-in with the Drive API's hidden app folder (library sync), Supabase (Rooms, and ByTune accounts until they close)

**Build & tooling** — Vite · esbuild · electron-builder (NSIS installer on Windows · DMG/ZIP for Apple Silicon and Intel on macOS · AppImage, deb and rpm for x64 and ARM64 on Linux) · Node's built-in test runner

## Installation

### Download the app

**Windows 10/11 (64-bit)** — grab the installer from the latest release:

**[Download ByTune-Setup.exe](https://github.com/rishiteja21/ByTune/releases/latest/download/ByTune-Setup.exe)** ← always points at the newest build

Also available on the [download page](https://bytune.space/download) and the [releases page](https://github.com/rishiteja21/ByTune/releases). The installer is about 113 MB and by default installs for your user account, without admin rights. If SmartScreen warns on the first run, choose **More info**, then **Run anyway**.

**macOS 13 Ventura or later (Apple Silicon & Intel)** — download the DMG for your Mac from the [releases page](https://github.com/rishiteja21/ByTune/releases) or the [download page](https://bytune.space/download): `-arm64` for Apple Silicon (M1 and newer), `-x64` for Intel. Not sure which you have? Apple menu → **About This Mac**: "Chip: Apple M…" is Apple Silicon, "Processor: …Intel…" is Intel. Open the DMG and drag **ByTune** into **Applications**.

The app isn't notarized by Apple yet, so macOS blocks the first launch once:

- **macOS 15 Sequoia and later:** open ByTune, click **Done** on the warning, then go to **System Settings → Privacy & Security**, scroll down to "ByTune was blocked…" and click **Open Anyway**.
- **macOS 13–14:** right-click (Control-click) ByTune in Applications, choose **Open**, then **Open** again.

If macOS instead says **"ByTune is damaged and can't be opened"** (builds up to v1.0.1), the download is fine — those builds weren't signed. Run this once in Terminal, then open ByTune normally:

```bash
xattr -cr /Applications/ByTune.app
```

To build it yourself, `npm run dist:mac` produces `ByTune-<version>-arm64.dmg` / `ByTune-<version>-x64.dmg` in `release/`. Signing and notarization steps live in [MAC_BUILD_AND_SIGNING.md](MAC_BUILD_AND_SIGNING.md), the distribution checklist in [DISTRIBUTION.md](DISTRIBUTION.md), and current caveats in [MAC_KNOWN_LIMITATIONS.md](MAC_KNOWN_LIMITATIONS.md).

**Linux (64-bit: x86-64 and ARM64)** — download from the [releases page](https://github.com/rishiteja21/ByTune/releases) the package for your system (`amd64` / `x86_64` for most PCs, `arm64` / `aarch64` for ARM):

- **Debian, Ubuntu, Linux Mint, Pop!_OS:** the `.deb`, then `sudo apt install ./bytune_<version>_amd64.deb`
- **Fedora, RHEL, openSUSE:** the `.rpm`, then `sudo dnf install ./bytune-<version>.x86_64.rpm` (openSUSE: `sudo zypper install …`)
- **Any distribution:** the AppImage, which needs no install: `chmod +x ByTune-x86_64.AppImage`, then run it

The deb and rpm put ByTune in your app menu with a `bytune` command, and on Ubuntu 24.04 and newer they add an AppArmor profile so Chromium's sandbox can run there. Updates install from inside the app: a package asks for your password, as any system package does, and an AppImage replaces itself where it is.
Run the installer, launch ByTune, and pick **Continue as guest** (data stays on this computer) or **Continue with Google** to sync your library through your own Google Drive.

### Verify your download

Every release asset has a published SHA-256 checksum. Check yours against the list below (current as of **v1.3.0**):

| Asset | SHA-256 |
|---|---|
| `ByTune-Setup.exe` | `754a86e4c6d888ed76f04461284fd54829c0336aa805ed913e4e716fae8d55d5` |
| `ByTune-1.3.0-arm64.dmg` | `edd4973c406fb85d5a9409327ad7ffc632f4dac644a8f94dc686eb08ffbc35d7` |
| `ByTune-1.3.0-arm64.zip` | `4c9eb057a3465962fd0278d14744cb98ecf46e1ca0af1a83d0548588de4c4aa9` |
| `ByTune-1.3.0-x64.dmg` | `f6a7440550109d2266785805c7c67a3d279914739129fce2a5136fbfacd45235` |
| `ByTune-1.3.0-x64.zip` | `f77b7d46838aff700d74fdc1a77376a733bd0f47e3e113cf58b36cdc734afb49` |
| `ByTune-x86_64.AppImage` | `ced587a3079952210ed4c3cfe4fc156ac2eac210393455dbf4fa6c23e7eed65d` |
| `ByTune-arm64.AppImage` | `8fb028be47b0e20a00f5ab6807b59b545d93cbfdd42cba127ebabc7a4fecd53b` |
| `bytune_1.3.0_amd64.deb` | `7bb927c6dcf33f8ca2d2208f3115b16a8768ca7e2e335bf90e8b7e2de8f29552` |
| `bytune_1.3.0_arm64.deb` | `5f41548b8b864972ce058194f66dc3dd98e59a34026e2c90188c1b99748c7cca` |
| `bytune-1.3.0.x86_64.rpm` | `a3263266a5e41e3b548a44d2660693fd8a4a08cea9c0283fb907e809e0bebde4` |
| `bytune-1.3.0.aarch64.rpm` | `f4d5d6da3a6fb941f6d6475f98c6ec28eb223a5f29227a24cea74e6e0a8f45de` |

```powershell
# Windows (PowerShell)
Get-FileHash .\ByTune-Setup.exe -Algorithm SHA256
```

```bash
# macOS
shasum -a 256 ByTune-1.3.0-arm64.dmg
# Linux
sha256sum ByTune-x86_64.AppImage
```

The installers aren't signed with a code-signing certificate yet, so Windows SmartScreen and macOS Gatekeeper ask for confirmation on first run (steps above) — the checksum table above is the way to confirm the file you downloaded is the one this project built.

### Development

```bash
git clone https://github.com/rishiteja21/ByTune.git
cd ByTune
npm install
npm run dev        # vite + electron with hot reload
```

Useful commands:

```bash
npm test           # unit tests (node --test)
npm run typecheck  # tsc --noEmit
npm run dist       # build + package for the current platform
npm run dist:win   # NSIS installer into release/ (Windows)
npm run dist:mac   # DMG + ZIP, arm64 + x64, into release/ (needs macOS)
npm run dist:linux # AppImage, deb + rpm, x64 + arm64, into release/ (needs Linux)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup details, tests and pull-request guidelines. Bug reports and feature ideas go to the [issue tracker](https://github.com/rishiteja21/ByTune/issues).

## Architecture

```
UI (React views + components)
        │
Application state (Zustand stores: player · library · settings · ui)
        │
Audio engine & player bar (playback, MediaSession, shortcuts)
        │  IPC (contextBridge preload)
Electron main process
  ├─ music-service   YouTube Music search / albums / playlists / lyrics / streams
  ├─ stream-proxy    local range-aware media proxy
  ├─ downloads       track downloader with progress events
  ├─ pip             mini player window (always-on-top, state-synced)
  ├─ mac-menu        native menu bar template + command bridge (macOS)
  ├─ google-auth     Google sign-in (PKCE, in your browser)
  ├─ drive           library sync in Drive's hidden app folder
  ├─ supabase        Rooms sign-in + ByTune accounts until they close
  └─ persist         JSON persistence for your library & settings
        │
Providers & storage (YouTube Music · LRCLIB · local files · Google Drive sync · Supabase for Rooms)
```

A deeper dive — including how anonymous YouTube Music streaming works (BotGuard PO tokens, InnerTube client rotation, the local stream proxy) and how persistence, Automix analysis and local-music scanning are implemented — lives in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Contributors

ByTune is made by [@rishiteja21](https://github.com/rishiteja21), with code from:

- [@Akshith17323](https://github.com/Akshith17323): resizable Library and Now Playing panels (1.2.0, #19)
- [@ChaitanyaSai-Meka](https://github.com/ChaitanyaSai-Meka): far lower GPU use while ByTune isn't in front (1.2.0, #15)
- [@Rakshith-Reddy-G](https://github.com/Rakshith-Reddy-G): AirPods controls and the mini player on every desktop on macOS, and the sidebar shortcut switches (1.2.0, #21)
- [@bevinkatti](https://github.com/bevinkatti): the compact mini player (1.1.1, #10)
- [@voidfant](https://github.com/voidfant): the 10-band equalizer and loading the next song early (#3, #2)

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, tests and pull-request guidelines.

## License

Copyright © 2026 Rishiteja Thabeti. ByTune is licensed under the **GNU GPL v3** (see [LICENSE](LICENSE)). Third-party code it includes, and its licenses, are listed in [NOTICE](NOTICE).

The GPL covers ByTune's code, not its name or logo: forks and ports must use their own name and logo and say they're unofficial. Official downloads are only on [bytune.space](https://bytune.space) and this repository's [Releases](https://github.com/rishiteja21/ByTune/releases).

Please use ByTune responsibly and in accordance with the terms of the services it accesses.

## Links

- Website: <https://bytune.space/>
- Download and install guide: <https://bytune.space/download>
- Changelog: <https://bytune.space/changelog> (RSS: <https://bytune.space/changelog/feed.xml>)
- YouTube Music desktop apps, compared: <https://bytune.space/youtube-music-desktop-app>
- Free Spotify alternatives, compared: <https://bytune.space/spotify-alternative>
- Listen together in Rooms: <https://bytune.space/listen-together>
- How synced lyrics work: <https://bytune.space/lyrics>
- About ByTune (fact sheet, press kit): <https://bytune.space/about>
- Releases: <https://github.com/rishiteja21/ByTune/releases>
- Latest Windows installer: <https://github.com/rishiteja21/ByTune/releases/latest/download/ByTune-Setup.exe>
- Latest Linux AppImage: <https://github.com/rishiteja21/ByTune/releases/latest/download/ByTune-x86_64.AppImage>
- macOS build & signing: [MAC_BUILD_AND_SIGNING.md](MAC_BUILD_AND_SIGNING.md)
- Linux packages and how they're built: [LINUX_BUILD.md](LINUX_BUILD.md)
- Architecture deep dive: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Issue tracker: <https://github.com/rishiteja21/ByTune/issues>
