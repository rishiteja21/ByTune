# MP3 Downloads and the Bundled Encoder

Issue #25 adds native MP3 transcoding for downloads. ByTune still saves M4A by default, and can
now save MP3 for one download or as the default format. Conversion runs inside ByTune, in the
Electron main process, next to the existing download queue. It never uses an external tool from
PATH, never asks the user for one, and never downloads anything at runtime.

## What users get

- **Download format setting** (`Settings > Library`): `M4A` (default) or `MP3`. The value is
  stored locally with the other settings as `downloadFormat`.
- **MP3 bitrate setting**: `128 kbps`, `192 kbps`, `256 kbps`, `320 kbps` (CBR), `VBR V0` and
  `VBR V2`, stored as `mp3Quality`. The default is `192 kbps` CBR.
- **Download gain (MP3 only)**: `MP3 download gain` in Settings > Library (`downloadGainDb`):
  whole decibels from `-12` to `+12`, default `0` (original level). The bundled encoder applies
  it with `-af volume=<gain>dB` while it writes the MP3, so only the saved file is quieter or
  louder. In-app playback and streaming volume do not change, and M4A downloads stay the same.
  The chosen value shows beside the slider, in the `Download as` menu when it is not 0 dB, and on
  the Downloads row (`Converting to MP3 (+6 dB)`, `Saved · +6 dB gain`). A boost can clip loud
  songs; `0 dB` leaves the level untouched.
- **Per-download choice**: the track right-click menu has a `Download as` submenu with M4A, the
  default MP3 choice, and each of the six MP3 bitrates. The original `Download` item still uses
  the saved settings. Local files still have no Download item.
- **Existing download quality keeps its meaning**: Standard caps the source stream at 128 kbps,
  High at 192 kbps, Lossless passes no cap. MP3 output is always lossy. Under Lossless the MP3
  bitrate is the only output control, and the Settings note says so.
- **Same file names as M4A**: `Artist - Title.mp3` with the existing `claimName` collision
  suffix, written through the same folder approval rules.
- **Two live stages**: `Downloading` while bytes arrive, then `Converting to MP3` while the
  encoder runs. The convert stage shows a percentage estimated from the encoder's progress
  output against the track length, or `MP3` when no length is known.
- **Failure keeps the song**: if conversion fails or the encoder is missing, ByTune keeps the
  downloaded original as a tagged M4A (or `.webm` when the resolver had no MP4 rendition),
  marks the row done with an amber `Saved as M4A: MP3 conversion failed` warning, and shows an
  error toast with the cleaned reason. The original file is never deleted on failure.
- **Retry keeps the choice**: retrying a failed download reuses its format, bitrate and gain.
- **M4A downloads are unchanged** when format is M4A.
- **Playlist folders**: when the `Playlist folders` setting is on in Settings > Library,
  `Download all` in a playlist saves M4A and MP3 files into a folder named after the playlist
  inside the chosen Download folder, including a custom folder picked by the user. When
  `Export compatible downloads` is on, a copy is also saved into `Music/ByTune` (with the same
  playlist folder when the setting is on). Single track and album downloads stay flat. See
  [PLAYLIST_FOLDERS.md](PLAYLIST_FOLDERS.md) and [PLAYLIST_FIXES.md](PLAYLIST_FIXES.md).

## Data flow

1. Renderer: `startDownload(track, dir, choice)` in `src/lib/downloads.ts` picks the format,
   bitrate and download gain (explicit choice, then failed row, then saved settings), creates
   or updates the `DownloadItem` with `format`, `mp3Quality`, `gainDb`, `playlistFolder` and
   `stage`, and calls the
   preload bridge. When the `Playlist folders` setting is on, the playlist name is sent as the
   optional `playlistFolder` argument (see [PLAYLIST_FOLDERS.md](PLAYLIST_FOLDERS.md)).
2. IPC: `download:start` in `electron/main.ts` validates the track and the two new arguments,
   rebuilds a clean `Track`, applies the existing approve-path checks, and queues the job with
   `electron/downloads.ts`. No new IPC channel was added.
3. Main: `runDownload` resolves the original stream with `mp4Only: true` and the existing
   quality cap, downloads it to `.bytune-<id>.part`, and emits `start` and `progress` events as
   before.
4. For `format === "mp3"`, the queue enters the `converting` phase and emits `{type:"converting"}`
   followed by `progress` events with `stage: "converting"`. It resolves the cover art, finds the
   bundled encoder with `findEncoder`, and calls `transcodeToMp3` with the job's gain.
5. Conversion reads directly from the downloaded original stream file (AAC in MP4, or WebM/Opus
   when that was the only rendition). It does not decode a tagged M4A, so there is one lossy
   generation and the original stays untouched for fallback.
6. The encoder is a child process of the Electron main process with `shell: false`, an argument
   array, `-vn -sn -dn`, `-map_metadata -1`, `-write_id3v1 0`, `-f mp3`, and `libmp3lame`.
   A non-zero gain adds `-af volume=<gain>dB` before the encoder options; at 0 dB no filter is
   added. Metadata is never placed on the command line.
7. ByTune writes the ID3v2.3 tag itself with `writeMp3Tags` (`electron/id3-tags.ts`), through a
   synced `.tagging` temp file and atomic rename. Frames: `TIT2` title, `TPE1` artist, `TALB`
   album, `TRCK` track number (when known), `TYER` four digit year (when known), and `APIC`
   front cover (JPEG or PNG). Text uses UTF-16 with a BOM so any script survives, and any ID3v2
   tag ffmpeg left is stripped before the fresh tag is prepended.
8. The finished file is renamed to `Artist - Title.mp3` using `claimName`, the `.part` file is
   deleted, and a `done` event carries the final path. If any step after the download fails, the
   temp MP3 is removed and `saveOriginalDownload` tags and names the original M4A (or WebM)
   instead, then emits `fallback` with the reason.
9. Cancellation kills the encoder process (with a hard kill fallback) and deletes both the
   partial download and the temp MP3. Quitting cleans both through the existing `partials` set.

Track numbers and years for tags come from the album listing: `getAlbum` in
`electron/music-service.ts` now adds `trackNumber` (1-based index) and `year` (album year, else
the track year) to each parsed track, and `Track` has optional `trackNumber` and `year` fields.
The IPC handler bounds them (`1..999` and a four digit year) before they can reach tag writing.

### Quality mapping

| Setting | ffmpeg arguments | Notes |
| --- | --- | --- |
| 128 | `-b:a 128k` | CBR |
| 192 | `-b:a 192k` | CBR, default |
| 256 | `-b:a 256k` | CBR |
| 320 | `-b:a 320k` | CBR |
| V0 | `-q:a 0` | Highest VBR quality |
| V2 | `-q:a 2` | Smaller VBR files |

The shared definitions, labels, validation and normalization live in `src/lib/download-format.ts`
and are used by the renderer, the main process, backup transfer validation
(`electron/backup-transfer.ts`) and cloud payload validation (`electron/cloud-payload.ts`).

### Gain mapping

`downloadGainDb` is a whole number from `-12` to `+12`. `0` (the default) adds no filter, so an
MP3 without a gain uses the same arguments as before. Any other value adds
`-af volume=<gain>dB` (for example `volume=-6dB` or `volume=6dB`) on the output side of the
conversion, after the input and before `-c:a libmp3lame`. The filter works in floating point;
LAME writes the result to MP3, and a boost that pushes peaks past full scale clips. The gain
never touches the source stream, playback, streaming or an M4A download.

## Encoder bundling and packaging

The encoder is a pinned FFmpeg build with libmp3lame for each target. Binaries are fetched at
build time by `scripts/fetch-encoder.mjs` into `vendor/ffmpeg/<platform>-<arch>/`, which is
gitignored. Nothing binary is committed, and the app never downloads an encoder at runtime.

| Target | Source | Version | Archive | Binary |
| --- | --- | --- | --- | --- |
| win32-x64 | eugeneware/ffmpeg-static b6.1.1 (gyan.dev essentials build) | 6.1.1 | 28.2 MiB | 79.0 MiB |
| linux-x64 | eugeneware/ffmpeg-static b6.1.1 (johnvansickle.com static build) | 7.0.2 | 28.0 MiB | 76.1 MiB |
| linux-arm64 | eugeneware/ffmpeg-static b6.1.1 (johnvansickle.com static build) | 7.0.2 | 24.4 MiB | 48.8 MiB |
| darwin-x64 | eugeneware/ffmpeg-static b6.1.1 (tessus/evermeet.cx build) | 6.1.1 | 24.1 MiB | 75.2 MiB |
| darwin-arm64 | ffmpeg.martin-riedl.de | 9.1 | 27.3 MiB | 63.8 MiB |

Every entry is pinned by URL and SHA-256 in `scripts/fetch-encoder.mjs`. The script verifies the
archive hash before extracting (gzip with Node zlib, or one zip entry with a small central
directory reader), checks the extracted binary is non-empty, then writes the binary along with
`LICENSE.txt` and `CREDITS.txt`. License text is fetched from the pinned release asset when one
exists (it does for all four eugeneware targets) and falls back to the repository GPL-3.0 text
otherwise.

The darwin-arm64 build intentionally does not come from eugeneware/ffmpeg-static b6.1.1: that
archive is configured with `--enable-nonfree` and cannot be redistributed. The martin-riedl.de
9.1 build is GPLv3 (`--enable-gpl --enable-version3`, no `--enable-nonfree`) with libmp3lame.

### Runtime location

`electron/encoder.ts` is the only way the app finds the encoder:

- Packaged builds: `process.resourcesPath/ffmpeg/ffmpeg` (or `ffmpeg.exe` on Windows).
- Development checkouts: `<appPath>/vendor/ffmpeg/<platform>-<arch>/ffmpeg` (or `ffmpeg.exe`).
- PATH and any user-supplied path are never consulted, even if an `ffmpeg` is on PATH.

`findEncoder` returns null when the file is missing, empty, not a regular file, or not executable
on non-Windows platforms. A null result takes the normal M4A fallback path with the clear reason
"MP3 encoder is not bundled in this build. Download as M4A, or use a full build with the encoder."

### Packaging wiring

- `scripts/after-pack.cjs` (already the `afterPack` hook in `package.json`) copies the matching
  `vendor/ffmpeg/<target>` binary plus `LICENSE.txt` and `CREDITS.txt` into the app resources
  under `ffmpeg/`. A missing encoder fails the build with the fetch command instead of shipping a
  package that silently falls back to M4A. On macOS the hook ad-hoc signs the copied ffmpeg
  binary with `/usr/bin/codesign --force --sign -` before the existing `signApp` pass seals the
  bundle, because arm64 macOS refuses unsigned nested binaries and deep strict verification
  checks nested code.
- `build/linux/electron-builder.config.cjs` now sets `afterPack` to the same hook.
- `.github/workflows/build-mac.yml` fetches `darwin-arm64 darwin-x64` before packaging, so both
  the Apple Silicon and Intel apps get their own binary.
- `.github/workflows/build-linux.yml` fetches `linux-x64 linux-arm64`.
- `package.json` has `encoder:fetch` and `predist` scripts. npm runs `predist:win`,
  `predist:mac`, `predist:arm64`, `predist:x64` or `predist:linux` automatically before the
  matching `dist:*` script, so `npm run dist:win` fetches win32-x64 and the macOS dist scripts
  fetch both macOS architectures. There is no Windows workflow file in this repository; the
  Windows installer is built from those scripts.
- For local development and live tests, run `node scripts/fetch-encoder.mjs` (current platform
  and arch, both architectures on macOS) or `npm run encoder:fetch`. Without it the app still
  runs and MP3 downloads fall back to M4A; live encoder tests skip with a message.

### Installer size impact

One encoder binary is included per installer architecture. Compressed installers grow by roughly
the archive size, about 24 to 28 MiB per installer. Installed apps grow by the uncompressed binary
size, about 49 to 79 MiB depending on platform and architecture. macOS ships separate arm64 and
x64 apps, each with one binary; Windows x64 uses the 79 MiB binary; Linux x64 and arm64 use their
own binaries.

## Security

Existing protections are kept and the new input paths are tightened:

- `download:start` accepts unknown values and rebuilds a clean track: id must match
  `^[A-Za-z0-9_-]{1,64}$` (it is the temp file name), title and artist are required and trimmed
  to 500 printable single line characters, duration is bounded, thumb must be http(s), album is
  bounded, trackNumber and year are bounded, format must be `m4a` or `mp3`, mp3Quality must be
  one of the six known values, and download gain must be a whole number from `-12` to `+12`.
  Folder approval still runs before queueing.
- Encoder execution uses `child_process.spawn` with `shell: false` and an argument array. Only
  the validated quality flag, the rounded and clamped gain value, the temp input path and the
  temp output path ever reach ffmpeg. File names and tags with spaces, quotes or shell syntax
  stay literal arguments, and metadata is never passed on the command line.
- Tag writing enforces limits (8 MiB cover, 16 MiB total tag, 255 characters per text field),
  validates JPEG/PNG magic bytes, strips control characters and writes atomically.
- Encoder errors are cleaned of control characters and capped at 300 characters before they
  reach a toast.
- There are no new network calls, no new IPC channels, no new dependencies, and no change to the
  sandbox, CSP or external-link handling. Settings stay local like the existing settings, and
  backup/cloud validation only accepts the known values, including format, MP3 quality and
  download gain.

## Licensing and credits

All five pinned builds are FFmpeg GPLv3 builds configured with libmp3lame and without
`--enable-nonfree`. That is compatible with ByTune's GPL-3.0 license. LAME itself is LGPL-2.0,
which is compatible with GPLv3; the combined FFmpeg binary is distributed under GPLv3. Because
the binaries are separate executables invoked as child processes, ByTune's own source remains
GPL-3.0 and the corresponding FFmpeg source is available from the upstream projects listed in
the manifest and in `NOTICE`.

- `NOTICE` has a "Bundled third-party binaries" section with versions, sources and licenses.
- Each packaged app ships `resources/ffmpeg/LICENSE.txt` (GPLv3 text) and
  `resources/ffmpeg/CREDITS.txt` (target, exact archive URL, SHA-256, source, version and license
  note) next to the binary.
- The fetched license files come from the pinned release assets; the manifest lists upstream
  source URLs. Redistributors must keep these files with the app and follow GPL-3.0.

This is an engineering compliance check, not legal advice.

## Open questions from issue #25

1. **Which encoder and how big is the installer?** Bundled FFmpeg with libmp3lame, one pinned
   static binary per platform and architecture, fetched at build time. Installers grow by roughly
   24 to 28 MiB compressed; installed apps grow by 49 to 79 MiB depending on target. The
   repository itself does not grow because binaries are gitignored.
2. **Licensing:** GPLv3 builds only, checked for libmp3lame and against `--enable-nonfree`, with
   a specific note on the darwin-arm64 source switch. Credit is added to `NOTICE`, and license
   and credits files ship in the app resources. Compatible with GPL-3.0.
3. **Convert from the original stream directly or from M4A?** Directly from the downloaded
   original stream file (AAC in MP4, or WebM/Opus when no MP4 exists). That is one lossy
   generation, keeps the original intact for fallback, and avoids decoding a file that was just
   tagged. ID3 tags are written by ByTune after encoding.
4. **Should "convert existing downloads" come later?** Not built now. It needs a safe batch
   flow: scan existing M4A files, confirm with the user, handle name collisions and atomic
   replacement, decide whether originals are kept, and re-tag files that already carry M4A tags.
   The encoder and tag modules can be reused for that later, but it is a separate product
   decision and is out of scope for this change.

## Testing

Automated tests added in this change:

- `tests/download-format.test.mjs`: format and quality lists, validation, mode mapping, backup
  and cloud validation, renderer flow for converting stage and fallback with retry.
- `tests/id3-tags.test.mjs`: ID3v2.3 frame layout, UTF-16 text, track and year bounds, cover
  detection, stripping old tags, atomic writing.
- `tests/mp3-encode.test.mjs`: argument construction for all six qualities and the gain filter,
  hostile file names stay literal arguments, no metadata on the command line, encoder path
  resolution and PATH refusal, failure cleanup, cancellation, progress parsing, error
  sanitation, and live encode checks with the real Linux x64 binary (bitrate, tags, cover read
  back with music-metadata, and mean level at `-6`, `0` and `+6` dB that moves by 6 dB each
  way). Live tests skip cleanly when the encoder has not been fetched.
- `tests/mp3-download-fallback.test.mjs`: full MP3 download through the real queue with the
  bundled encoder (including a `+6 dB` gain download compared with a `0 dB` download), failure
  fallback keeping the tagged M4A, missing encoder fallback, migration of old download rows.
- `tests/download-grouping-ipc.test.mjs`: `download:start` rejects invalid gain values and
  forwards a valid gain to `enqueueDownload`. `tests/download-format.test.mjs` covers the gain
  range, labels, backup and cloud validation, and retry keeping the row's gain.

Verified on this Linux x64 VM with the fetched Linux x64 binary: CBR outputs measure 128, 192,
256 and 320 kbps, V0 produces a larger file than V2, tags and cover read back with
`music-metadata`, and a forced encoder failure keeps the M4A and emits `fallback`. `npm test`
passed 1151 tests with the encoder present.

The download gain was checked with a real song: Scott Buckley - Hiraeth (5:46, CC-BY, archive.org
item `soundcloud-838919956`), downloaded through the real queue and bundled encoder at
192 kbps over a local HTTP source at `0 dB`, `-6 dB` and `+6 dB`. Measured with FFmpeg EBU R128:
`0 dB` gave -14.7 LUFS and -1.5 dBFS true peak, `-6 dB` gave -20.7 LUFS and -7.6 dBFS, and
`+6 dB` gave -8.7 LUFS and a sample peak at 0 dBFS (+4.5 dBFS true peak after MP3 decode). The
quiet and loud files moved the integrated loudness by -6.0 and +6.0 LUFS from the default; the
`+6 dB` run clipped the loudest peaks because the source already peaks near full scale. File
names (`Scott Buckley - Hiraeth.mp3`), 192 kbps bitrate, 5:46 duration and the title, artist
and album tags were the same in all three files. This run used a stubbed stream URL; the
Electron UI and the YouTube resolver were not part of it.

Not tested here:

- Executing the Windows or macOS binaries (only Linux x64 was run; the other binaries were
  downloaded, hash checked and inspected).
- Real Windows and macOS installer builds, `after-pack` on macOS, codesign verification or
  notarization, and running MP3 conversion inside a packaged app.
- The GitHub Actions workflows were not run in this environment.

Manual checks for the PR author or reviewer:

1. On each OS, run `npm run encoder:fetch` before `npm run dev` or `npm start`; confirm
   `vendor/ffmpeg/<platform>-<arch>/ffmpeg(.exe)` exists.
2. Download a track with format M4A and confirm nothing changed.
3. Set Download format to MP3, choose a bitrate, download a track, and watch Downloading then
   Converting to MP3. Check the `Artist - Title.mp3` file, its bitrate, tags (title, artist,
   album, track, year) and cover in another player.
4. Use the right-click `Download as` submenu for M4A, default MP3 and a specific bitrate; confirm
   it overrides the setting for that download.
5. Rename a file to force a collision; confirm the numbering suffix still works.
6. Cancel during conversion; confirm no `.part`, `.tmp.mp3` or `.tagging` file remains.
7. Set `MP3 download gain` to `-6 dB`, download a track as MP3 and confirm the saved file is
   quieter than a `0 dB` download; try `+6 dB` and confirm it is louder. Confirm in-app playback
   volume did not change. Reset the slider to `0 dB` when done.
8. Temporarily rename `vendor/ffmpeg/<target>` and try an MP3 download; confirm the app saves
   the original M4A, shows the amber warning and shows the error toast with a clear reason.
9. Package each target (Windows NSIS, macOS arm64 zip/dmg, macOS x64 zip/dmg, Linux AppImage/deb)
   and confirm `resources/ffmpeg/ffmpeg(.exe)`, `LICENSE.txt` and `CREDITS.txt` are present and
   that MP3 conversion works in the installed app. On macOS, confirm `codesign --verify --deep
   --strict` passes.
