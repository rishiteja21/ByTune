# Download File Names, Playlist Track Numbers and Time Remaining

Issue #53 adds three download improvements to ByTune:

1. Estimated time remaining for active downloads, shown in the Downloads view.
2. Download file name format settings: pick the parts and their order, with a live preview.
3. Playlist track numbers in file names: start, middle, end or a custom pattern.

All three work with M4A downloads, MP3 downloads, MP3 fallback M4A files, Playlist folders and
Export compatible downloads copies. No new dependency was added, no new network call was made and
no new IPC channel was added.

## What users get

The new controls are in `Settings > Library > Downloads`, as two new rows after `Playlist folders`
and before `Export compatible downloads`:

- `Download file name`: turn the name parts on or off and put them in order, with a live preview.
- `Playlist track numbers`: choose where the playlist position goes in the name, with a live
  preview for a sample playlist track.

### Defaults

| Setting | Store key | Default | Result |
| --- | --- | --- | --- |
| Download file name parts | `downloadNameParts` | `["artist", "title"]` | `Artist - Title` |
| Playlist track numbers | `playlistNumberMode` | `"off"` | No number in file names |
| Custom pattern | `playlistNumberPattern` | `{number} - {artist} - {title}` | Used when the mode is `custom` |

The default file name is `Artist - Title`, joined with ` - `. This is the same name format ByTune
used before this setting existed, so default downloads keep their current names. Playlist track
numbers are off by default, so playlist downloads also keep their current names until the user
picks a number position. Existing files on disk are never renamed. A settings change applies to
new downloads only.

## Download file name format

The `Download file name` row lists four parts:

- Artist
- Song title
- Genre
- Playlist name

Each part has a checkbox and up and down buttons:

- Turning a part on adds it at the end of the current order.
- Turning a part off removes it from the order. At least one part stays on; the last active part
  cannot be turned off.
- Up and down buttons move an active part by one place and change the order of the parts in the
  saved name.

Parts are joined with ` - `. A part with no value for a track is left out cleanly, with no extra
separator. For example, when the parts are Artist, Song title and Genre, and the track has no
genre, the name is `Artist - Title`, not `Artist - Title - `. If every chosen part is empty for a
track (for example only Genre is on and the track has no genre), the name falls back to
`Artist - Title` before the generic `track` fallback, so files do not all become `track.mp3`
and `track (1).mp3`.

`Playlist name` applies only to playlist downloads: `Download all` and `Redownload` from playlist
views and playlist menus. A single track download has no playlist context, so the Playlist name
part is skipped for it.

The row shows a live preview using example values (artist `Aurora Skies`, title `Horizon`, genre
`Electronic`), for example:

```
Preview: Aurora Skies - Horizon.mp3
```

The preview uses the current parts and order, with the playlist number turned off so it shows
only the part selection and order. When the Playlist name part is on, the preview uses the sample
playlist `Road Trip Mix`, for example `Preview: Aurora Skies - Horizon - Road Trip Mix.mp3`.

### Genre note

`Track` has an optional `genre` field, and the download request accepts a genre of up to 200
characters. YouTube Music does not list a genre for most songs, so the Genre part is skipped when
the downloaded track has no genre. The preview always uses a sample genre (`Electronic`) so the
layout is visible.

## Playlist track numbers

The `Playlist track numbers` row offers five choices:

| Choice | Mode value | Example with parts Artist, Song title |
| --- | --- | --- |
| Off | `off` | `Artist - Title` |
| Start | `start` | `03 - Artist - Title` |
| Middle | `middle` | `Artist - 03 - Title` |
| End | `end` | `Artist - Title - 03` |
| Custom | `custom` | From the pattern, for example `{number}. {artist} - {title}` |

Rules:

- The number applies only when the track is part of a playlist. Single track downloads and album
  downloads never get a number, even when a mode is on or a custom pattern is set.
- The number is the 1-based position in playlist order. Local tracks are removed and duplicate
  track ids are dropped before positions are assigned. On a later `Download all` or `Redownload`,
  each track keeps its playlist position, so gaps can appear when some tracks are already saved.
- Padding is at least two digits. When the playlist has 100 or more downloadable tracks, the
  width grows to three digits: `03`, `12`, `003`. The width is the larger of 2 and the number of
  digits in the playlist total.
- `Middle` inserts the number at `Math.floor(parts.length / 2)` in the list of chosen
  parts. With two parts it goes between artist and title. With one part it goes before it. With
  three parts it goes after the first part.
- The number is added as its own part joined with ` - ` in the start, middle and end modes.

### Custom pattern

The custom pattern is the whole file name stem with tokens. Supported tokens are:

- `{number}`: the padded playlist position
- `{artist}`
- `{title}`
- `{genre}`
- `{playlist}`

Token names are replaced without regard to case. A token with no value becomes an empty string.
Unknown tokens stay as literal text. Empty values are cleaned up: empty bracket groups `()`,
`[]` and `{}` are removed, repeated ` - ` runs collapse to one ` - `, repeated spaces collapse,
and leading and trailing separators and spaces are trimmed. If nothing with a letter or digit
remains after replacement, the name falls back to the normal parts order.

The custom pattern is cleaned and bounded: control characters become spaces, whitespace is
collapsed, the text is trimmed, it is capped at 300 characters, and an empty pattern becomes the
default `{number} - {artist} - {title}`.

The Settings row shows a preview for the sample playlist `Road Trip Mix`, track 3 of 12, using
the current parts, number mode and pattern, for example:

```
Preview for playlist Road Trip Mix, track 3 of 12: 03 - Aurora Skies - Horizon.mp3
```

### Formats and folders

Playlist numbers and file name parts are file naming inside ByTune. They do not depend on FFmpeg.
The same name stem is used for M4A, MP3 and fallback M4A output (`.m4a`, `.mp3` or `.webm`). The
rules work together with `Playlist folders` (the folder name still comes from the playlist name)
and with `Export compatible downloads` (the export copy keeps the same base name).

## Estimated time remaining

The Downloads view shows the real estimated time left for each active download row, for example:

```
Downloading · 42% · 2 min left
```

How the estimate is made:

- Only real byte counts and real elapsed time are used. No fixed speed is used and no sample is
  invented.
- Samples are kept for a 10 second window. Older samples are dropped so the speed follows recent
  progress.
- Two real samples and at least 1 second of real elapsed time are needed before a speed exists.
  Speed is the byte delta divided by the elapsed time in seconds.
- Remaining seconds are `(total - downloaded) / bytesPerSec`.
- A progress sample is taken on every chunk in the main process queue. The existing 250 ms
  progress throttle includes `etaSeconds`, and the renderer progress coalescer carries it through.

When no safe estimate exists, no time is shown:

- Total size unknown (`total` is 0 or not a positive number).
- The first second, before at least 1 second of real samples exists.
- Zero or stalled speed: the last sample made no byte progress, or the byte delta is zero or
  negative.
- Progress went backwards (a new rendition or a truncated part file): the tracker resets and
  starts again from that sample.
- The row is queued (`Waiting to download`), failed (`Couldn't download`), done (`Saved` or a
  warning), cancelled or removed.
- The row is converting to MP3. The converting row keeps its own `Converting to MP3 · N%`
  text, and converting progress events send `etaSeconds: null`.
- Progress reached 1. The estimate returns 0 seconds and the view hides it.

Start, converting, done, fallback and failed events clear `etaSeconds` on the `DownloadItem`.
No stale estimate is kept after a row stops downloading.

Text format:

| Remaining seconds | Shown text | Example |
| --- | --- | --- |
| Under 60 | Rounded seconds, at least 1 | `45 sec left` |
| 60 to under 3600 | Rounded up minutes, capped at 59 | `61` gives `2 min left`; `3599` gives `59 min left` |
| 3600 or more | Hours and minutes from rounded total minutes | `3600` gives `1 hr 0 min left`; `3900` gives `1 hr 5 min left` |
| null, invalid, 0 or negative | No text | |

No new network calls and no new IPC channel are used.

## Windows safety and existing files

Every file name stem is cleaned by `sanitizeDownloadFilename` in `src/lib/download-filenames.ts`.
The main process uses the same cleaner: `sanitizeFilename` in `electron/downloads.ts` delegates
to it.

- Characters invalid in Windows or macOS names (`\ / : * ? " < > |`) become `_`.
- Control characters (`U+0000` to `U+001F`, `U+007F`) and bidi or format controls (`U+200B` to
  `U+200F`, `U+202A` to `U+202E`, `U+2060` to `U+206F`, `U+FEFF`) become `_`.
- Whitespace is collapsed.
- Leading and trailing dots and spaces are trimmed.
- The stem is capped at 120 characters. The extension is added after the cap, so a very long
  name cannot push the extension out of view.
- An empty result becomes `track`.
- Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`,
  with or without an extension) get a leading `_`, for example `CON` becomes `_CON` and the file
  is `_CON.mp3`.
- A result can never contain a path separator or a path component. The playlist folder remains
  the separate direct child folder described in [PLAYLIST_FOLDERS.md](PLAYLIST_FOLDERS.md).

Existing files are safe:

- The final name is claimed with `claimName`, which creates the file exclusively. If the name is
  taken, the next free name is used: `Artist - Title (1).mp3`, `Artist - Title (2).mp3` and so on.
- An existing file is never overwritten and never renamed.
- Changing file name settings or playlist number settings only affects new downloads. Existing
  files keep their names on disk. `Redownload` uses the current settings, and its new copies get
  collision numbers when a name already exists. Retrying a failed row keeps the naming snapshot
  it was first asked for.

## Data flow

1. Settings: `src/stores/settings.ts` holds `downloadNameParts` (default `["artist", "title"]`),
   `playlistNumberMode` (default `"off"`) and `playlistNumberPattern` (default
   `{number} - {artist} - {title}`), with `setDownloadNameParts`, `setPlaylistNumberMode` and
   `setPlaylistNumberPattern` normalizing through `src/lib/download-filenames.ts`. They persist
   in `settings.json` and are not device-local.
2. Renderer orchestration: `src/lib/downloads.ts` `startDownload` builds `DownloadNameOptions`
   from the current settings and the playlist context. A failed row retry reuses its
   `prior.nameOptions` unless it is a forced download. `playlistName` is set only when the
   download has playlist context; `playlistIndex` and `playlistTotal` are set only for playlist
   downloads. The options are stored on the `DownloadItem` as `nameOptions`, `playlistIndex` and
   `playlistTotal` for retry, and passed as the 8th `download:start` argument after
   `playlistFolder`.
3. Playlist order: `downloadAll` in `src/lib/downloads.ts` builds the playlist-order list of
   unique non-local tracks, maps each track id to its 1-based position, and passes `playlistIndex`,
   `playlistTotal` and `playlistFolder` in the download choice for playlist downloads. The retry
   button in `src/views/DownloadsView.tsx` passes `playlistIndex` and `playlistTotal` back.
4. IPC: `electron/preload.ts` `startDownload` takes the optional 8th `nameOptions` argument and
   forwards it to `download:start`. `electron/main.ts` rebuilds the track (including an optional
   `genre` bounded to 200 characters), applies the existing folder approval checks, and passes
   `nameOptions` to `downloads.enqueueDownload`.
5. Validation: `electron/downloads.ts` calls `normalizeDownloadNameOptions` on the untrusted
   object. It keeps only valid unique parts in order (falling back to the default parts), a valid
   mode (falling back to `off`), a cleaned pattern of at most 300 characters, a cleaned
   `playlistName` of at most 500 characters, and integer `playlistIndex` and `playlistTotal`
   values in 1 to 100000 where total is at least the index. It never throws.
6. Naming: the queue stores the normalized options. `runDownload` computes
   `fileBase = buildDownloadFilename(track, nameOptions)` and uses it for the M4A or WebM name,
   the MP3 name and the fallback name (`saveOriginalDownload` takes the options as an optional
   final argument). `claimName` applies collision numbering at the final rename.
7. ETA: `runDownload` creates one `DownloadEtaTracker` per download. Download stage `progress`
   events carry `etaSeconds`; converting progress events carry `etaSeconds: null`. The preload
   event type includes the field. The renderer progress buffer carries `etaSeconds` into
   `DownloadItem.etaSeconds`. `src/views/DownloadsView.tsx` shows `formatEta(item.etaSeconds)`
   only when the row is downloading, not converting, has a positive total and has progress under
   1.

## Backup and cloud validation

The three new settings are included in backup export and import and in cloud sync validation:

- `electron/backup-transfer.ts` adds `downloadNameParts`, `playlistNumberMode` and
  `playlistNumberPattern` to `SETTINGS_KEYS`. Import checks use `downloadNamePartsOk` (an array
  of 1 to 4 valid part names with no duplicates), `playlistNumberModeOk` (one of the five fixed
  values) and `playlistNumberPatternOk` (a string of 1 to 300 characters with no control
  characters). Invalid values are dropped.
- `electron/cloud-payload.ts` has explicit branches for the same three keys in the settings
  sanitizer and deletes values that fail the same checks.

## Testing and manual checks

Automated test files for this work:

- `tests/download-eta.test.mjs`: the tracker and formatter: steady speed, first moments under 1
  second, zero byte delta or stall, unknown total, reset on backward progress, completion, window
  expiry, invalid input and the text boundaries (1 sec, 59, 60, 61, 3599, 3600, 3601, 7200).
- `tests/download-filenames.test.mjs`: defaults and labels, default `Artist - Title`, custom order,
  empty parts, Windows unsafe characters, trailing dots and spaces, reserved names, 120 character
  cap, start, middle and end numbers, two and three digit padding, single tracks without a number,
  custom patterns with tokens and normalization of bad input.
- `tests/download-naming-queue.test.mjs`: the real download queue for default and custom names,
  genre, playlist name and numbers, Windows unsafe names, collisions, hostile IPC options and
  real ETA progress events.
- `tests/download-eta-view.test.mjs`: the real Downloads view in jsdom shows the time left only
  when the total size and the estimate are known. Unknown totals, queued rows, failed rows, done
  rows and converting rows show no time.
- `tests/settings-view.test.mjs` (extended): the new Settings rows, part toggles, reorder
  buttons, number mode choices, custom pattern input and the live previews.

Commands: `npm test`, `npm run typecheck` and `npm run build`. Existing download tests
(`tests/playlist-folders-queue.test.mjs`, `tests/download-format.test.mjs`,
`tests/settings-view.test.mjs` and others) continue to apply.

Manual checks (Windows is the main target):

1. Open Settings > Library > Downloads with default settings. Confirm the file name note says
   `Default: Artist - Title`, the preview shows `Aurora Skies - Horizon.mp3`, and Playlist track
   numbers is Off.
2. Turn on `Song title` and `Genre`, move Song title up, and confirm the preview updates. Download
   a single song. Confirm it has no playlist number and that empty parts leave no stray separator.
3. Set Playlist track numbers to Start, Middle, End and Custom in turn. Run `Download all` on a
   playlist and confirm the numbers follow playlist order and have two digits (three digits on a
   playlist with 100 or more songs).
4. Repeat the playlist download in MP3, including a forced MP3 fallback. Confirm the same name
   stem is used with `.mp3` or the fallback extension.
5. Turn on Playlist folders and Export compatible downloads. Confirm the folder and the export
   copy both work, and the export copy keeps the same name.
6. Use Redownload on an already downloaded playlist. Confirm old files stay untouched and new
   copies get `(1)`, `(2)` and so on. Change the naming settings and confirm only new downloads
   change.
7. Download tracks whose titles contain `<>:"/\|?*` or a reserved name like `CON`. Confirm the
   saved name is clean and the file saves normally.
8. Start a download of a large track on a slow link. Confirm the Downloads row shows
   `Downloading · N% · ... left` once enough real bytes arrive, and hides the time when the row
   is queued, failed, done or converting, or when the total size is unknown.

## Real NoCopyrightSounds verification

A real Electron 44.3.0 run on Linux x64 under Xvfb at 1600x1000 used real NoCopyrightSounds
tracks: Sub Urban - Cradles, Lost Sky - Fearless Pt. II (feat. Chris Linton), Janji - Heroes
Tonight (feat. Johnning) and Warriyo - Mortals (ft. Laura Brehm). Direct YouTube extraction from
this VM was blocked by bot checks, as in the earlier PR #51 run. The tracks were served through
the app's Piped fallback path from a local mirror with real NCS SoundCloud audio (AAC 192k M4A
fixtures transcoded from the official NCS SoundCloud releases) and real NCS artwork, throttled
to a real slow speed so the app could show a real time remaining estimate.

Verified in the real app:

- Settings > Library > Downloads shows the new rows. The default preview is
  `Aurora Skies - Horizon.mp3`, and Playlist track numbers is Off. Choosing Start changes the
  preview to `03 - Aurora Skies - Horizon.mp3` and the setting survives an app restart.
- A real playlist download (NCS Mix, 4 tracks, MP3 320 kbps, Playlist folders on, numbers Start)
  saved `01 - Sub Urban - Cradles.mp3`, `02 - Lost Sky - Fearless Pt. II (feat. Chris Linton).mp3`,
  `03 - Janji - Heroes Tonight (feat. Johnning).mp3` and `04 - Warriyo - Mortals (ft. Laura Brehm).mp3`
  in the chosen folder. Order matches playlist order. Tags and embedded covers read back with
  `music-metadata`.
- During a throttled download the Downloads view showed real estimated times, for example
  `Downloading · 7% · 21 sec left` and `Downloading · 7% · 20 sec left`, while queued rows showed
  `Waiting to download` with no time.
- Redownload with the same settings created `(1)` copies for all four files. The original four
  files kept their SHA-256 hashes.
- With parts Song title, Artist and Genre, and numbers End, the preview showed
  `Horizon - Aurora Skies - Electronic - 03.mp3`. Real files omitted the empty Genre part cleanly:
  `Cradles - Sub Urban - 01.mp3`, `Fearless Pt. II (feat. Chris Linton) - Lost Sky - 02.mp3`,
  `Heroes Tonight (feat. Johnning) - Janji - 03.mp3` and `Mortals (ft. Laura Brehm) - Warriyo - 04.mp3`.
- Custom pattern `{number}. {title} - {artist} [{playlist}]` previewed as
  `03. Horizon - Aurora Skies [Road Trip Mix].mp3` and saved `01. Cradles - Sub Urban [NCS Mix].mp3`,
  `02. Fearless Pt. II (feat. Chris Linton) - Lost Sky [NCS Mix].mp3`,
  `03. Heroes Tonight (feat. Johnning) - Janji [NCS Mix].mp3` and
  `04. Mortals (ft. Laura Brehm) - Warriyo [NCS Mix].mp3`.

1600 x 1000 PNG screenshots captured from the real app during this run are in
`docs/screenshots/download-naming-eta/`:

<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/01-settings-library-default.png" alt="Settings > Library default state" width="320"></picture><br>
        <sub>Settings &gt; Library default state</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/02-settings-number-at-start.png" alt="Start selected, numbered preview" width="320"></picture><br>
        <sub>Start selected, numbered preview</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/03-downloads-active-eta.png" alt="Downloads view with real ETA text and queued rows" width="320"></picture><br>
        <sub>Downloads view with real ETA text and queued rows</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/04-downloads-finished-start.png" alt="Four NCS rows saved with Start numbers" width="320"></picture><br>
        <sub>Four NCS rows saved with Start numbers</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/05-folder-files-start.png" alt="Real file list with sizes and SHA-256" width="320"></picture><br>
        <sub>Real file list with sizes and SHA-256</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/06-folder-files-collision.png" alt="Old files plus (1) copies" width="320"></picture><br>
        <sub>Old files plus (1) copies</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/07-settings-title-first-genre-end.png" alt="Title first, Genre on, End selected, preview" width="320"></picture><br>
        <sub>Title first, Genre on, End selected, preview</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/08-folder-files-title-first-end.png" alt="Title-first files with end numbers" width="320"></picture><br>
        <sub>Title-first files with end numbers</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/09-settings-custom-pattern.png" alt="Custom pattern input and preview" width="320"></picture><br>
        <sub>Custom pattern input and preview</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/10-downloads-finished.png" alt="Saved Downloads view after restart" width="320"></picture><br>
        <sub>Saved Downloads view after restart</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-naming-eta/11-folder-files-custom-pattern.png" alt="Custom pattern files and hashes" width="320"></picture><br>
        <sub>Custom pattern files and hashes</sub>
      </td>
    </tr>
  </tbody>
</table>

Setbacks:

- Direct YouTube extraction from the VM failed with bot checks. The local Piped mirror with real
  NCS SoundCloud audio was used, as in PR #51.
- The first launch through `scripts/gui-launcher.cjs` resolved the app path to `scripts/`, so the
  bundled encoder was not found and the four tracks fell back to M4A. Relaunching with
  `electron .` and a scratch config directory found the encoder and produced real 320 kbps MP3s.
- The first screenshots showed the five number mode chips truncated at 1600 px
  (`At the ...`, `Custo...`). The labels were shortened to Off, Start, Middle, End and Custom
after that run. The four Settings screenshots (01, 02, 07, 09) were then recaptured from the
  real app with the shortened labels, so all five choices read in full.
- Failed-row and unknown-total ETA display in the real app were not captured; those cases are
  covered by the automated tests. Windows runtime was not tested in this VM.

## Windows installer build

A new Windows x64 NSIS installer was built in the workspace from the feature tree. A later
behaviour-identical main process wrapper and test harness cleanup was not packaged, so the
installer matches the same app behaviour:

- Path: `release/ByTune-Setup.exe` (not committed to git).
- Size: 140,124,623 bytes.
- SHA-256: `3395042e3bfacddf670ddc54dca6863661752db1fe422801dbd5a5077bb8ff03`.
- `release/latest.yml` and `release/ByTune-Setup.exe.blockmap` match the new file.
- The packaged `release/win-unpacked/resources/app.asar` contains the new naming and ETA code
  strings, and `release/win-unpacked/resources/ffmpeg/ffmpeg.exe` is the bundled encoder.
- `release/win-unpacked/ByTune.exe` is a 64-bit GUI executable with the ByTune version
  resources and icon written by `rcedit`.

The installer is unsigned, as before. It was inspected statically and was not run on Windows.
This VM had no Wine or 32-bit Wine runtime. For the build only, Wine 9.0 x64 and missing
packages were unpacked into `/tmp` (nothing added to the repo or build scripts): the x64
`rcedit` replaced the 32-bit resource edit call, and electron-builder's own
`UninstallerReader` extracted the uninstaller from the first-pass installer instead of running
it. The result is a standard two-pass electron-builder NSIS installer.

The installer was not attached to the draft release. The GitHub connector in this workspace
cannot upload a binary asset from a local path without a sign-in or device code, so the file
needs a manual upload or a fresh sign-in by Sarang.

## Limitations

- Genre: YouTube Music does not list a genre for most songs. The Genre part works only when the
  track source gives a genre. Otherwise the part is skipped.
- Hour boundary: below 1 hour the text uses minutes capped at 59, so 3599 seconds shows
  `59 min left`. From 1 hour it shows hours and minutes.
- The download queue has no pause feature. A row that is not active (queued, failed, done or
  cancelled) shows no time.
- MP3 conversion shows percent only, with no time remaining.
- The first second after a download starts or resumes shows percent only, because no real speed
  sample exists yet.
- Playlist name and playlist numbers apply to playlist downloads (`Download all` and `Redownload`).
  Single track menu downloads have no playlist context, and albums never get numbers.
- In a custom pattern, unknown tokens stay as literal text. Long names and patterns are cut to
  the 120 character stem cap by the cleaner.
- Existing files are never renamed or overwritten. Settings changes apply to new downloads, and
  a failed row retry keeps the naming snapshot it was first asked for.
