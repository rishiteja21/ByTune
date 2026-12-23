# ByTune: free, open-source Spotify alternative for Windows, macOS & Linux

## What is different in this fork

This is the [sarang-cmd/ByTune](https://github.com/sarang-cmd/ByTune) fork of [rishiteja21/ByTune](https://github.com/rishiteja21/ByTune). On top of upstream `main`, the `feature/playlist-downloads-mega` branch (PR #52) adds:

- **Native MP3 downloads.** Save M4A (default) or MP3 (CBR 128, 192, 256 or 320 kbps, or VBR V0 or V2) with a bundled FFmpeg encoder, from Settings or a track's Download as menu. An MP3 download gain (-12 dB to +12 dB, default 0) changes the loudness of the saved file only, not playback. ByTune writes ID3 tags and cover art, shows Downloading and Converting stages, and keeps the original download if conversion fails. See [docs/MP3_DOWNLOADS.md](docs/MP3_DOWNLOADS.md).
- **Playlist folders.** An optional setting saves each playlist's Download all in its own folder named after the playlist. See [docs/PLAYLIST_FOLDERS.md](docs/PLAYLIST_FOLDERS.md).
- **Playlist download fixes.** Playlist folders use the chosen Download folder. Clear all empties the download list and keeps saved files on disk. Redownload saves a playlist again without replacing existing files. See [docs/PLAYLIST_FIXES.md](docs/PLAYLIST_FIXES.md).
- **File names and ETA.** Pick the parts and order of saved file names with a live preview, add playlist track numbers, and see a real time remaining estimate in the Downloads view. See [docs/DOWNLOAD_NAMING_AND_ETA.md](docs/DOWNLOAD_NAMING_AND_ETA.md).
- **Download grouping and tags.** Group downloads by artist, genre, album or playlist, with Unknown buckets for missing values and correct artist, album and genre tags in M4A and MP3 files. See [docs/DOWNLOAD_GROUPING_AND_METADATA.md](docs/DOWNLOAD_GROUPING_AND_METADATA.md).
- **Docs, screenshots and tests.** Five new feature docs, real-app screenshots in compact grids, and new tests for downloads, file names, ETA, grouping, tags and playlist folders.
- **Cleanup.** Removed 16 stale or duplicate screenshots and the old `README_REDESIGN_REPORT.md`.

A separate branch, `feature/mp3-downloads-and-autodj`, keeps the postponed Auto DJ work from PR #46 (closed, not merged). It adds a transition visualizer in the player bar and Now Playing with live volume curves, a playhead, overlap markers and editable handles, plus rule-based transition planning with tempo and key matching, fade, cut and echo out. It is not part of PR #52, and the AI DJ part is not built. See [docs/TRANSITIONS.md](https://github.com/sarang-cmd/ByTune/blob/feature/mp3-downloads-and-autodj/docs/TRANSITIONS.md).

---

![ByTune YouTube Music desktop app for Windows, macOS and Linux — home feed with Jump back in, library sidebar, now-playing panel and player bar](docs/screenshots/home.jpg)

**ByTune is a free, open-source music player for Windows, macOS and Linux: the YouTube Music catalog and your own files in one app, with no ads, no subscription and word-synced lyrics.** Bring your Spotify playlists over, listen together with friends in Rooms, and get a real desktop player: a mini player, a fullscreen view, media keys and Replay listening stats.

**[Download](#installation)** · **[Website](https://bytune.space/)** · **[Changelog](https://bytune.space/changelog)** · **[Releases](https://github.com/rishiteja21/ByTune/releases)** · **[Contributing](CONTRIBUTING.md)** · **[License](#license)**

[![Latest release](https://img.shields.io/github/v/release/rishiteja21/ByTune?label=release&color=a8324a)](https://github.com/rishiteja21/ByTune/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/rishiteja21/ByTune/total?label=downloads&color=a8324a)](https://github.com/rishiteja21/ByTune/releases)
[![Stars](https://img.shields.io/github/stars/rishiteja21/ByTune?color=a8324a)](https://github.com/rishiteja21/ByTune/stargazers)
[![License](https://img.shields.io/github/license/rishiteja21/ByTune?color=a8324a)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20·%20macOS%2013%2B%20·%20Linux-1f6f5c)](#installation)

## What's new in v1.3.1

- Artist pages show up to 20 top songs in a horizontal list. Open a recent album or single from its release card, and find the artist bio at the bottom.
- Search, Recent searches, and the artist card use standalone artist photos. Artist pages can show animated artwork and wordmarks where available.
- **Clear recent searches** now sits at the end of the history list.
- Lyrics prefer word timing, then line timing, then plain text. YouTube Music can also supply line timings where available.

[Release notes](https://github.com/rishiteja21/ByTune/releases/tag/v1.3.1) · [Download v1.3.1](#download-the-app)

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

Lyrics open in the main view or the fullscreen player, highlight the current word, auto-scroll, and let you click any line to seek there. ByTune asks 13 lyric sources, including LRCLIB and Musixmatch, and prefers word timing, then line timing, then plain text. You can nudge the timing per song, and the app always shows which source it used.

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

Save songs for offline listening, with live progress, an "Open folder" shortcut, a configurable download location and a choice of quality. Save as M4A (default) or MP3, with CBR 128, 192, 256 or 320 kbps or VBR V0 and V2, chosen in Settings or from the track right-click "Download as" menu. MP3 conversion runs inside ByTune with a bundled GPLv3 FFmpeg (libmp3lame) encoder and shows separate Downloading and Converting stages. Tags for title, artist, album, track number, year and cover art are written into M4A and MP3 files. If MP3 conversion fails, ByTune keeps the original M4A and says why. Turn on Playlist folders in Settings > Library to save each playlist's Download all into its own folder named after the playlist inside your chosen Download folder ([docs/PLAYLIST_FOLDERS.md](docs/PLAYLIST_FOLDERS.md)). Clear all in the Downloads view clears the list after a confirmation and keeps saved files on disk, and playlist menus offer Redownload to download every song again without replacing existing files ([docs/PLAYLIST_FIXES.md](docs/PLAYLIST_FIXES.md)). In Settings > Library you can also pick which parts go in saved file names (artist, song title, genre, playlist name) and their order with a live preview, add the playlist position at the start, middle or end of playlist file names or use a custom pattern, and the Downloads view shows a real time remaining estimate for active downloads ([docs/DOWNLOAD_NAMING_AND_ETA.md](docs/DOWNLOAD_NAMING_AND_ETA.md)). Choose Group downloads by in Settings > Library to save downloads in Artist, Genre, Album or Playlist folders, with clear Unknown buckets when a value is missing and correct artist, album and genre tags in saved files ([docs/DOWNLOAD_GROUPING_AND_METADATA.md](docs/DOWNLOAD_GROUPING_AND_METADATA.md)). See [docs/MP3_DOWNLOADS.md](docs/MP3_DOWNLOADS.md) for encoder details, packaging and licensing.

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
| Artist pages with top songs, recent releases and artist artwork | ✅ |
| Word- or line-synced lyrics from 13 sources, with click-to-seek | ✅ |
| Rooms: listen together with up to 10 people, you included | ✅ (free Google sign-in) |
| Spotify playlist import (public link or a list of songs) | ✅ |
| Fullscreen Now Playing view | ✅ |
| Mini player (picture-in-picture) with a compact bar | ✅ |
| Queue with reorder, play next and endless AutoPlay | ✅ |
| Playlists, liked songs, listening history | ✅ |
| Playlist export and import (.m3u8, JSON) | ✅ |
| Local music library (MP3, M4A/AAC, FLAC, WAV, OGG, Opus) | ✅ |
| Downloads for offline listening (M4A or MP3, tagged with cover art) | ✅ |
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

Yes. Save songs as M4A (default) or MP3, with your choice of folder, download quality and MP3 bitrate. ByTune writes the title, artist, album, track number, year and cover art into the file, and plays downloaded songs offline from the file. MP3 is converted inside ByTune by a bundled encoder; if conversion fails, the original M4A is kept and the app shows a clear error.

**Where do I download ByTune?**

From [bytune.space/download](https://bytune.space/download) or this repository's [Releases page](https://github.com/rishiteja21/ByTune/releases). Those are the only official sources; the steps are under [Installation](#installation).

## Built with

**Application** — Electron · React 18 · TypeScript · Tailwind CSS · Zustand

**Streaming & audio**: youtubei.js (YouTube Music / InnerTube) · bgutils-js (BotGuard PO tokens) · music-metadata (local files) · FFmpeg with libmp3lame (bundled MP3 encoder)

**Sync and Rooms (optional sign-in)** — Google sign-in with the Drive API's hidden app folder (library sync), Supabase (Rooms, and ByTune accounts until they close)

**Build & tooling** — Vite · esbuild · electron-builder (NSIS installer on Windows · DMG/ZIP for Apple Silicon and Intel on macOS · AppImage, deb and rpm for x64 and ARM64 on Linux) · Node's built-in test runner

## Installation

### Download the app

Choose a package from [ByTune v1.3.1](https://github.com/rishiteja21/ByTune/releases/tag/v1.3.1).

| Platform | Download |
|---|---|
| Windows 10/11, x64 | [Installer](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-Setup.exe) |
| macOS 13+, Apple Silicon | [DMG](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-1.3.1-arm64.dmg) · [ZIP](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-1.3.1-arm64.zip) |
| macOS 13+, Intel | [DMG](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-1.3.1-x64.dmg) · [ZIP](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-1.3.1-x64.zip) |
| Linux, x64 | [AppImage](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-x86_64.AppImage) · [DEB](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/bytune_1.3.1_amd64.deb) · [RPM](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/bytune-1.3.1.x86_64.rpm) |
| Linux, ARM64 | [AppImage](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/ByTune-arm64.AppImage) · [DEB](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/bytune_1.3.1_arm64.deb) · [RPM](https://github.com/rishiteja21/ByTune/releases/download/v1.3.1/bytune-1.3.1.aarch64.rpm) |

On **Windows**, the installer is about 113 MB and installs for your user account by default, without admin rights. If SmartScreen warns on the first run, choose **More info**, then **Run anyway**.

On **macOS**, check **Apple menu → About This Mac**. An Apple **Chip** means you need the Apple Silicon build. An Intel **Processor** means you need the Intel build. Open the DMG or extract the ZIP, then drag **ByTune** into **Applications**.

The app isn't notarized by Apple yet, so macOS blocks the first launch once:

- **macOS 15 Sequoia and later:** open ByTune, click **Done** on the warning, then go to **System Settings → Privacy & Security**, scroll down to "ByTune was blocked…" and click **Open Anyway**.
- **macOS 13–14:** right-click (Control-click) ByTune in Applications, choose **Open**, then **Open** again.

If macOS instead says **"ByTune is damaged and can't be opened"** (builds up to v1.0.1), the download is fine — those builds weren't signed. Run this once in Terminal, then open ByTune normally:

```bash
xattr -cr /Applications/ByTune.app
```

To build it yourself, `npm run dist:mac` produces `ByTune-<version>-arm64.dmg` / `ByTune-<version>-x64.dmg` in `release/`. Signing and notarization steps live in [MAC_BUILD_AND_SIGNING.md](MAC_BUILD_AND_SIGNING.md), the distribution checklist in [DISTRIBUTION.md](DISTRIBUTION.md), and current caveats in [MAC_KNOWN_LIMITATIONS.md](MAC_KNOWN_LIMITATIONS.md).

On **Linux**, pick the format for your distribution. Use `amd64` or `x86_64` on x64 computers, and `arm64` or `aarch64` on ARM computers.

- **Debian, Ubuntu, Linux Mint, Pop!_OS:** the `.deb`, then `sudo apt install ./bytune_<version>_amd64.deb`
- **Fedora, RHEL, openSUSE:** the `.rpm`, then `sudo dnf install ./bytune-<version>.x86_64.rpm` (openSUSE: `sudo zypper install …`)
- **Any distribution:** the AppImage, which needs no install: `chmod +x ByTune-x86_64.AppImage`, then run it

The deb and rpm put ByTune in your app menu with a `bytune` command, and on Ubuntu 24.04 and newer they add an AppArmor profile so Chromium's sandbox can run there. Updates install from inside the app: a package asks for your password, as any system package does, and an AppImage replaces itself where it is.
Run the installer, launch ByTune, and pick **Continue as guest** (data stays on this computer) or **Continue with Google** to sync your library through your own Google Drive.

### Verify your download

Compare your file against the SHA-256 checksum for [ByTune v1.3.1](https://github.com/rishiteja21/ByTune/releases/tag/v1.3.1).

| Asset | SHA-256 |
|---|---|
| `ByTune-Setup.exe` | `6b677a468a1c1659128280b56225bb04c9adf96982e6f54f5f648976db5be0b0` |
| `ByTune-1.3.1-arm64.dmg` | `e6b50f8869854864fc926bd518cf7149fde3630604b04d00db25d2148689387f` |
| `ByTune-1.3.1-arm64.zip` | `bd217775e78ac1bc6ec287cba829c57245ffec6180247d506a17693095d7d5b0` |
| `ByTune-1.3.1-x64.dmg` | `778f63547a091269c888244da2af16ca214bc46c05700f7de909427d4d8ef02d` |
| `ByTune-1.3.1-x64.zip` | `2c5368c907775927a5b2b02a5f728bef04c02b1386cae8af3d5597f78e819756` |
| `ByTune-x86_64.AppImage` | `6a8faee820d3e89c285a5f1f10f4449735bc0037726e868c6e4adb1b14ce6d9e` |
| `bytune_1.3.1_amd64.deb` | `7faffa17132cb45f98c800af4b6e4b7f9c2708c824780492eb72103571e0ad39` |
| `bytune-1.3.1.x86_64.rpm` | `fb987a5a28c21730762b369439577b93f7b6d4cdbfbb282ad5552142fc323c5f` |
| `ByTune-arm64.AppImage` | `37588fdbcf297a0cf2b53d49c836cc45409dff441eb57703cdfbd8588cda4b44` |
| `bytune_1.3.1_arm64.deb` | `395270adf3979abe66f5efdf7709ac1e054f5e28cdceb248d28c93c1806764bc` |
| `bytune-1.3.1.aarch64.rpm` | `261a69adcc7c77f8a8c1b4f246a0ac5c1f0cf9a73430626f53a86a0d52484127` |

```powershell
# Windows (PowerShell)
Get-FileHash .\ByTune-Setup.exe -Algorithm SHA256
```

```bash
# macOS
shasum -a 256 ByTune-1.3.1-arm64.dmg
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

- [@Ashishsai614](https://github.com/Ashishsai614) contributed artist pages, search artwork and lyric selection in v1.3.1.
- [@Akshith17323](https://github.com/Akshith17323): resizable Library and Now Playing panels (1.2.0, #19)
- [@ChaitanyaSai-Meka](https://github.com/ChaitanyaSai-Meka): far lower GPU use while ByTune isn't in front (1.2.0, #15)
- [@Rakshith-Reddy-G](https://github.com/Rakshith-Reddy-G): AirPods controls and the mini player on every desktop on macOS, and the sidebar shortcut switches (1.2.0, #21)
- [@bevinkatti](https://github.com/bevinkatti): the compact mini player (1.1.1, #10)
- [@voidfant](https://github.com/voidfant): the 10-band equalizer and loading the next song early (#3, #2)

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, tests and pull-request guidelines.

## License

Copyright © 2026 Rishiteja Thabeti. ByTune is licensed under the **GNU GPL v3** (see [LICENSE](LICENSE)). Third-party code and bundled binaries it includes, and their licenses, are listed in [NOTICE](NOTICE). Release packages bundle FFmpeg (built with libmp3lame) under GPLv3 for MP3 downloads; each binary ships with its license and credits files, and the exact versions, sources and SHA-256 checksums are documented in [docs/MP3_DOWNLOADS.md](docs/MP3_DOWNLOADS.md).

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
