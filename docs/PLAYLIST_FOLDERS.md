# Playlist Download Folders

Issue #48 adds an option to save each playlist download into its own folder, named after the
playlist. The option is off by default, so current downloads stay in the same flat folder as
before. It works together with M4A downloads and the native MP3 downloads from issue #25.

## What users get

- **Playlist folders setting** (`Settings > Library > Downloads`): a toggle titled
  `Playlist folders`. The value is stored locally with the other settings as
  `downloadPlaylistFolders` (boolean, default `false`).
- **One folder per playlist**: when the setting is on, `Download all` from a playlist saves its
  files into `<chosen Download folder>/<Playlist name>/`. The chosen folder is the one shown
  in `Settings > Library > Downloads > Download folder`: a custom folder picked by the user,
  or the default OS Downloads folder / ByTune when no custom folder is set. When
  `Export compatible downloads` is on, the primary files still go into the chosen Download
  folder and a copy is also saved into `Music/ByTune` (inside the same playlist folder when
  the setting is on). See [PLAYLIST_FIXES.md](PLAYLIST_FIXES.md) for the issue #50 path fix.
- **Playlist contexts**: local playlists, remote YouTube Music playlist pages, imported or
  matched playlist pages, and the playlist card right-click menu pass the playlist name.
- **Both formats**: M4A and MP3 downloads follow the setting. An MP3 download that falls back
  to M4A keeps the same playlist folder.
- **Same file names**: `Artist - Title.ext` with the existing collision suffix, so a second
  copy inside the folder becomes `Artist - Title (1).ext` (or the matching MP3 name).
  Redownloading a playlist also keeps existing files and adds numbered copies.
- **Flat by default**: single track downloads and album downloads stay in the base download
  folder. With the setting off, every download behaves as it did before.
- **Retries keep the context**: retrying a failed row keeps the playlist folder context when
  the setting is on, and keeps its format and MP3 bitrate.
- **Backup and cloud sync**: `downloadPlaylistFolders` is part of the settings whitelist and
  accepts only boolean values in backup and cloud payload validation.

## Folder naming rules

Folder names come from `sanitizePlaylistFolderName` in `src/lib/download-folders.ts`, shared by
the renderer, the main process and tests:

1. Characters invalid on Windows or macOS (`< > : " / \ | ? *`), control characters, and bidi
   or format controls are replaced with spaces.
2. Whitespace is collapsed to single spaces.
3. Leading and trailing dots and spaces are trimmed.
4. The name is capped at 120 characters, then trailing dots and spaces are trimmed again.
5. Reserved Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to
   `LPT9`, with or without an extension) get a `_` prefix.
6. If nothing is left, the folder name is `Playlist`.

Examples:

| Playlist name | Folder name |
| --- | --- |
| `Road Trip Mix` | `Road Trip Mix` |
| `AC/DC: Hits?` | `AC DC Hits` |
| `  Chill...  ` | `Chill` |
| `../../` or `...` | `Playlist` |
| `con` | `_con` |
| `con.live` | `_con.live` |

## Data flow

1. Renderer: playlist `Download all` callers pass the playlist name to
   `downloadAll(tracks, what, playlistName)` in `src/lib/downloads.ts`. `startDownload` stores
   the raw playlist name on `DownloadItem.playlistFolder` and sends it to the main process only
   while the `downloadPlaylistFolders` setting is on.
2. IPC: the existing `download:start` channel takes one more optional argument,
   `playlistFolder`. `electron/main.ts` requires a string when the argument is present, strips
   control characters, bounds it to 500 characters, and passes it to `enqueueDownload`. No new
   IPC channel was added.
3. Main: `enqueueDownload` in `electron/downloads.ts` checks the type and cleans the name with
   `sanitizePlaylistFolderName`. `runDownload` resolves the base folder from the chosen
   Download folder and, when a playlist folder is present, calls
   `ensurePlaylistFolder(baseDir, name)` to get the target directory. With
   `Export compatible downloads` on, the finished file is also copied into the Music export
   folder, using the same playlist folder name there.
4. Everything after that uses the playlist folder: `.bytune-<id>.part` and `.tmp.mp3` temp
   files, `claimName` collision naming, M4A tags, MP3 encoding and ID3 tags, the M4A fallback,
   and cleanup on cancel or quit.
5. Settings: `downloadPlaylistFolders` lives in the settings store
   (`src/stores/settings.ts`). `electron/backup-transfer.ts` includes it in `SETTINGS_KEYS` and
   accepts only booleans on import. `electron/cloud-payload.ts` validates it as a boolean. It
   is not a device-local setting.

## Folder safety and reuse

`ensurePlaylistFolder` in `electron/downloads.ts` controls where playlist files can land:

- Resolves the candidate as a direct child of the base folder and rejects any path whose
  directory is not the base folder. This is a second check after name cleaning.
- Reuses an existing directory for the same playlist. Later downloads from that playlist go
  into the same folder; an existing folder is never overwritten or given a numbered twin.
- Does not follow symlinks. A symlink with the candidate name is treated as an occupied name,
  not as a folder.
- If a regular file already has the candidate name, `Name (2)`, `Name (3)` and so on are tried,
  and the file is left untouched.
- The playlist folder is a child of an approved base download folder, so the existing folder
  approval rules for save, open and reveal paths cover the files inside it.

## Security and validation

- `download:start` accepts unknown input and rebuilds clean values. The playlist folder
  argument must be a string when present; control characters are stripped and the value is
  bounded to 500 characters in `electron/main.ts`.
- The folder name is cleaned again in the main process. It cannot contain path separators, be
  `.` or `..`, or escape the base folder, and it is capped at 120 characters.
- No new network calls, dependencies, or IPC channels. The sandbox, CSP, external link
  handling and folder approvals are unchanged.
- Backup and cloud payload validation only accept a boolean for `downloadPlaylistFolders`.

## Scope and open questions from issue #48

- **Do album downloads also get their own folders?** Not now. Album downloads stay flat. The
  same helper can add album folders later if wanted.
- **Does the option apply when downloading only a few tracks from a playlist?** No. Single
  track downloads from track menus stay flat. Only `Download all` in a playlist context
  creates the playlist folder.
- **Can the user turn this off for one specific playlist download from the right-click
  menu?** Not now. The setting applies to all playlist downloads. A per-playlist override can
  be added later.

## Testing

Automated tests for this change:

- `tests/playlist-folders.test.mjs`: folder name cleaning (invalid characters, leading and
  trailing dots and spaces, reserved device names, empty fallback, length cap, traversal
  input), settings store default and setter, backup round trip and rejection of non-booleans,
  and cloud payload validation that keeps a boolean and strips other values.
- `tests/settings-view.test.mjs`: the `Playlist folders` row shows in Settings > Library, its
  toggle changes `downloadPlaylistFolders`, and settings search finds it.
- `tests/playlist-folders-queue.test.mjs`: the real download queue (`electron/downloads.ts`
  with a stubbed Electron app and stream resolver) writes M4A into the playlist folder, reuses
  an existing folder for the same playlist, creates separate folders for different playlists,
  keeps collision numbering inside the folder, leaves single track downloads flat, handles
  hostile names and traversal attempts, keeps a regular file that occupies the folder name,
  and covers MP3 fallback and a live MP3 download with the bundled encoder into a playlist
  folder.
- `tests/download-format.test.mjs`: renderer flow sends the playlist folder to the main
  process only when the setting is on, stores the context on the download row, retries keep
  the context, and `downloadAll` passes the playlist name to each song.

Manual checks for a reviewer:

1. Open Settings > Library, turn on `Playlist folders`, restart the app, and confirm the
   toggle is still on.
2. With the setting on, open a playlist and use `Download all`. Confirm the files land in
   `<Download folder>/<playlist name>/`.
3. Turn the setting off and download a playlist again. Confirm the files go straight into the
   base download folder as before.
4. Repeat with M4A and MP3, and with a file name collision inside the playlist folder.
5. Rename a playlist to a name with `/`, `:`, `?`, or trailing dots and spaces. Confirm the
   folder uses the cleaned name.
6. Use a playlist named `...` or `..`. Confirm the folder is `Playlist` inside the base
   download folder, never outside it.
7. Fail a download, then retry it. Confirm it still goes into the playlist folder while the
   setting is on and keeps its format and bitrate.
8. Download a single track and an album. Confirm both stay flat.

For the chosen folder fix, Clear all and Redownload from issue #50, see
[PLAYLIST_FIXES.md](PLAYLIST_FIXES.md).
