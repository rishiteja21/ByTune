# Playlist Download Fixes, Clear All and Redownload

Issue #50 fixes the folder used by playlist downloads and adds two downloads actions:
Clear all in the Downloads view and Redownload for a playlist that is already saved. It builds
on the playlist folders work from issue #48 and the native MP3 downloads from issue #25.

## What users get

### 1. Playlist folders use the chosen Download folder

- With `Playlist folders` on, a playlist download is saved in
  `<chosen Download folder>/<Playlist name>/`. The base folder is the folder shown in
  `Settings > Library > Downloads > Download folder`, including a custom folder picked by the
  user, or the default OS Downloads folder / ByTune when no custom folder is set.
- This applies to M4A, MP3, fallback M4A and retries. Single track and album downloads stay
  flat, as before.
- When `Export compatible downloads` is on, the primary file still goes into the chosen
  Download folder. ByTune also saves a copy into `Music/ByTune` (and into
  `Music/ByTune/<Playlist name>/` when `Playlist folders` is on), matching the Settings note.
  Existing files in either location are kept by collision numbering. If the chosen folder and
  the Music folder resolve to the same directory, no second copy is made.

Root cause: in `electron/downloads.ts`, `runDownload` used `exportDownloadDir()`
(`Music/ByTune`) as the base folder whenever `exportCompat` was true. That skipped the chosen
Download folder entirely and created the playlist folder under `Music/ByTune` instead. The
fix always resolves the primary base folder from the chosen Download folder first, then uses
the export folder only as an additional copy target.

### 2. Clear all downloads

- The Downloads view has a labelled `Clear all` button in its header controls when there is
  at least one download row.
- It opens a confirmation dialog titled `Clear all downloads?` with a danger styled
  `Clear all` action.
- Confirming clears every row from the Downloads list only. Downloaded files stay on disk;
  there is no delete-files-from-disk option in this change.
- Unfinished downloads are cancelled through the existing `download:cancel` IPC. The main
  download queue aborts active transfers and removes their temporary `.bytune-<id>.part`,
  `.tmp.mp3` and `.tagging` files.

### 3. Download a playlist again

- When every non-local track in a playlist is already downloaded, the playlist header menu
  (local playlist page, remote YouTube Music playlist page and imported or matched playlist
  page) shows `Redownload` with a rotate icon instead of `Download all`.
- From entry points that do not know the downloaded state before loading tracks, such as
  playlist cards in search or browse results, choosing `Download all` on a fully downloaded
  playlist opens a `Download anyway` confirmation dialog.
- Redownload and Download anyway queue every non-local, non-busy track in the playlist again,
  not only the missing ones.
- Existing files are never overwritten. The main process `claimName` helper keeps them and
  saves new copies with collision numbering, for example `Artist - Title (1).m4a` or
  `Artist - Title (1).mp3`.
- Redownload uses the current Settings format and MP3 bitrate, so changing format or quality
  and downloading the playlist again produces files in the new format. It keeps the playlist
  folder context while `Playlist folders` is on.
- This option applies to playlists only. Single track downloads keep the existing
  "Already downloaded" behavior, and album `Download all` keeps its existing behavior.

## Data flow

1. Renderer (`src/lib/downloads.ts`): `DownloadChoice.force` lets `startDownload` queue a
   track that is already marked `done` without resetting its options to the old row's format.
   `allTracksDownloaded` checks whether every non-local track in a playlist is done.
   `downloadAll(tracks, what, playlistName, { again: true })` includes done tracks and passes
   `force: true`. Without `again`, a fully downloaded playlist opens the `Download anyway`
   dialog instead of only showing a toast.
2. Playlist views (`src/views/PlaylistView.tsx`, `src/views/RemotePlaylistView.tsx`,
   `src/views/MatchedPlaylistView.tsx`) switch the menu label to `Redownload` when the helper
   reports that the playlist is downloaded.
3. Downloads view (`src/views/DownloadsView.tsx`) asks for confirmation, cancels each current
   download id through the existing `cancelDownload` helper, and clears the rows with the new
   library store action `clearDownloads` (`src/stores/library.ts`). No new IPC channel was
   added.
4. Main (`electron/downloads.ts`): `runDownload` resolves the primary base folder from the
   chosen Download folder first and creates the playlist folder inside it. After a file is
   finalized (MP3 conversion, M4A tags or MP3 fallback), an enabled export mode copies the
   file into the Music export folder with collision numbering. Export copy failures are
   logged and do not discard a successful primary download.

## Security and validation

- No new IPC channels, network calls or dependencies were added.
- `download:start` still rebuilds and validates every track field, validates `playlistFolder`
  as a bounded string and checks the chosen download folder against the approved folders.
- Playlist folder names still pass through `sanitizePlaylistFolderName` and
  `ensurePlaylistFolder`, so they cannot contain separators or escape the base folder.
- Clear all uses the existing per-download cancel IPC. A cancel can only stop the queue entry
  or abort a transfer that the main process already started.
- Existing downloaded files are never removed by Clear all or Redownload. New copies from
  Redownload use exclusive collision numbering in both the primary folder and the optional
  Music export folder.

## Open questions from issue #50

- **Should Clear all also delete downloaded files from disk?** No. Clear all clears the list
  only. Files stay on disk, and a separate clearly worded delete-files choice is out of scope
  for this change.
- **When downloading a playlist again, should existing files be replaced or saved with a new
  number?** Existing files are kept. New copies use collision numbering, so no separate
  replace confirmation is needed and nothing is lost.
- **Should Download anyway apply to single tracks too, or only playlists?** Only playlists.
  Single tracks keep the existing already downloaded toast. Albums keep their existing
  behavior as well.

## Testing

Automated tests for this change:

- `tests/playlist-folders-queue.test.mjs`: real download queue tests for the chosen Download
  folder with `Export compatible downloads` on and off, M4A and MP3 playlists, MP3 fallback,
  collision numbering in both the primary and export folders, single tracks, default download
  folder and live MP3 conversion. Retry context stays covered by `tests/download-format.test.mjs`.
- `tests/clear-all-downloads.test.mjs`: library store `clearDownloads`, confirmation wording
  and cancelling unfinished downloads through the existing bridge.
- `tests/redownload-playlist.test.mjs`: `startDownload` force behavior, `allTracksDownloaded`,
  `downloadAll` with `again`, the `Download anyway` dialog, and playlist menu label changes.
- Existing `tests/playlist-folders.test.mjs`, `tests/download-format.test.mjs` and
  `tests/settings-view.test.mjs` cover folder name safety, renderer settings and existing
  download behavior.

Local verification for the screenshots and folder path ran on Linux x64 with a local
Piped-compatible mirror and a real Electron window. Windows runtime behavior and the Windows
installer still need hand checks on Windows.

Manual checks for a reviewer (Windows is the main target):

1. Pick a custom Download folder in Settings > Library, turn on `Playlist folders`, and
   download a playlist with M4A. Confirm the files land in `<chosen folder>/<Playlist name>/`.
2. Turn on `Export compatible downloads` and repeat. Confirm the primary files stay in the
   chosen folder and a copy also appears in `Music/ByTune/<Playlist name>/`.
3. Repeat with MP3, including a forced MP3 fallback, and retry a failed row. Confirm all of
   them use the chosen Download folder.
4. With the playlist still downloaded, open the playlist menu and choose `Redownload`.
   Confirm every track downloads again, the old files remain, and new copies get numbered
   names such as `Artist - Title (1).mp3`. Confirm a changed Download format applies.
5. With downloads present, choose `Clear all`, cancel once and confirm the list stays.
   Then choose `Clear all` again and confirm the list is empty, the saved files are still on
   disk, and no `.part`, `.tmp.mp3` or `.tagging` temp files remain after an unfinished
   download is cancelled.
6. Download a single track and an album. Confirm their existing behavior is unchanged.

Screenshots for these states are in `docs/screenshots/playlist-folders-fixes/`.
