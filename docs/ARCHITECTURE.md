# ByTune Architecture

A high-level map of how ByTune works, for contributors. This document intentionally goes deeper than the README.

## Layers

```
UI  (React 18 + Tailwind)
  views/        home, search, album, artist, playlist, library,
                local music, downloads, replay, settings
  components/   design-system primitives, sidebar, player bar,
                queue, lyrics, context menus, toasts
  pip/          mini player (picture-in-picture) window app
        │
Application state  (Zustand stores)
  stores/       player · library · settings · ui · recents · listening
        │
Audio engine  (src/lib/audio.ts)
  <audio> element ⇄ store, error recovery with stream-source rotation,
  MediaSession (media keys + now-playing overlays), play-event logging
  transition planner (src/lib/transition-plan.ts) and in-memory view store
  (src/stores/transition.ts) drive fades, cuts, echo out and the transition view
        │  IPC (contextBridge preload, electron/preload.ts)
Main process  (Electron, electron/)
  main.ts           app lifecycle, window, IPC routing
  music-service.ts  YouTube Music: search / albums / playlists / home /
                    lyrics + stream URL resolution
  po-token.ts       BotGuard PO-token minting (sandboxed JSDOM + bgutils-js)
  stream-proxy.ts   local 127.0.0.1 range-aware streaming proxy
  media-controls.ts Windows media flyout + media keys via ByTuneMedia.exe
                    (media-helper.cs): full-size cover instead of Chromium's
                    150px copy
  downloads.ts      track downloader with progress events, MP3 queue stage and fallback
  encoder.ts        bundled encoder path (resources/ffmpeg or vendor/ffmpeg), never PATH
  mp3-encode.ts     ffmpeg child process arguments, progress, cancel and cleanup
  id3-tags.ts       ID3v2.3 tag and cover writer for MP3 downloads
  persist.ts        JSON persistence for renderer stores (+ legacy migration)
  sync-merge.ts     library merge for account sync
        │
Providers & storage
  YouTube Music (InnerTube) · LRCLIB (lyrics fallback) · local files
  (music-metadata) · optional Supabase account (auth + library backup)
```

## How streaming works (no login required)

YouTube gates stream URLs behind BotGuard "PO tokens" for anonymous sessions. ByTune handles this end-to-end locally:

1. A BotGuard challenge is taken from the YouTube homepage (with an `/att/get` fallback) and the interpreter runs inside a sandboxed JSDOM environment presented as youtube.com — the same approach as the [bgutil](https://github.com/Brainicism/bgutil-ytdlp-pot-provider) provider.
2. The resulting WebPO token is bound to the session's visitor data and attached to InnerTube requests.
3. Stream URLs are resolved by rotating InnerTube clients (VISIONOS / IOS / ANDROID_VR / WEB / MUSIC / ANDROID / TV), each validated with a real open-range request to dodge SABR-gated URLs.
4. All googlevideo traffic flows through a small local proxy (`127.0.0.1`) in the main process — the media element plays from localhost, which sidesteps the renderer being rejected by googlevideo entirely.

If every InnerTube route fails, public Piped mirrors are tried as a last resort.

Note that YouTube actively changes this plumbing; if playback ever breaks, updating `youtubei.js` (`npm i youtubei.js@latest`) usually fixes it.

## Persistence

- Library, settings, recents and listening history are persisted as JSON in the app's user-data directory and restored on launch (`persist.ts`).
- Downloads are written to the user-configured downloads folder as `.m4a` (default) or `.mp3` files and tracked in a download registry that is reconciled at boot. M4A downloads use the built-in M4A tag writer. MP3 downloads run the bundled FFmpeg encoder (libmp3lame) as a child process of the main process, write ID3v2.3 tags and cover art themselves, and keep the original M4A when conversion fails. The encoder binaries are fetched at build time (pinned URLs and SHA-256) into gitignored `vendor/ffmpeg/` folders and copied into app resources by `scripts/after-pack.cjs`. Details: [MP3_DOWNLOADS.md](MP3_DOWNLOADS.md).
- With an account (optional), the library is backed up to Supabase and merged across devices (`sync-merge.ts`); guest data stays on the device only.

## Automix and transitions

`src/lib/analysis.ts` decodes each song once at a reduced sample rate and finds its silent edges, its first musical onset, its integrated loudness (BS.1770), beat grids at the intro and outro, and a musical key. Key detection (`src/lib/musical-key.ts`) correlates an FFT chroma vector with the Krumhansl-Kessler profiles and maps the result to the Camelot wheel; unclear audio keeps a null key.

The transition planner (`src/lib/transition-plan.ts`) chooses a transition type from the settings and the analysis: plain Crossfade uses the configured fade length or a cut at 0, Auto Mix (Automix) uses a fade with beat alignment when tempos are within 4%, shortens the fade to at most 3.5 s on a key clash, and picks an echo out when tempos differ by more than 4%. Mix-out and mix-in points come from the sound edges and beat grids. Users can override the type and length for the next pair; overrides live in memory only (`src/stores/transition.ts`). The audio engine (`src/lib/audio.ts`) re-exports `planBlend`, runs equal-power fades and decaying echo-outs on two plain audio elements, pauses and resumes the transition clock with playback, and publishes event-level state (active transition and planned next transition) for the transition view in the player bar and Now Playing without per-tick store writes. Skip silence trims the same edges, and Rooms keep transitions off. Auto DJ chooses its transition type and matches tempo and key without changing playback rate. AI DJ (issue #22 part 3) is not built. Details: [TRANSITIONS.md](TRANSITIONS.md).

## Local music

Folders are imported through an approved-directories list, scanned with tag + artwork extraction via `music-metadata`, and indexed into songs/albums/artists. A non-music filter hides short recordings, clips and voice notes (re-applied on rescan).
