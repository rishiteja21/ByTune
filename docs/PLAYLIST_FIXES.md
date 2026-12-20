# Playlist Download Fixes, Clear All and Redownload

Issue #50 fixes the folder used by playlist downloads and adds two downloads actions:
Clear all in the Downloads view and Redownload for a playlist that is already saved. It builds
on the playlist folders work from issue #48 and the native MP3 downloads from issue #25.

Download file name format settings, playlist track numbers and the estimated time remaining
build on these fixes. See [DOWNLOAD_NAMING_AND_ETA.md](DOWNLOAD_NAMING_AND_ETA.md).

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
Piped-compatible mirror and a real Electron window. The screenshots are real desktop captures
from the Linux x64 X display: the ByTune Electron window, the Xfe file manager, xterm and
Google Chrome. Windows runtime behavior and the Windows installer still need hand checks on
Windows.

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

## NCS verification run

The earlier real Electron run used Creative Commons Kevin MacLeod test tracks from the local
Piped-compatible mirror. A second run with real NoCopyrightSounds tracks was added:

- Sub Urban - Cradles, from https://soundcloud.com/nocopyrightsounds/sub-urban-cradles-ncs-release
- Lost Sky - Fearless Pt. II (feat. Chris Linton), from https://soundcloud.com/nocopyrightsounds/tule-fearless-pt-ii-feat-chris-linton-1
- Janji - Heroes Tonight (feat. Johnning), from https://soundcloud.com/nocopyrightsounds/janji-heroes-tonight-feat-johnningncs-release
- Warriyo - Mortals (ft. Laura Brehm), from https://soundcloud.com/nocopyrightsounds/warriyo-mortals-ft-laura-brehm-ncs-release

All four tracks come from the official NoCopyrightSounds SoundCloud account (`uploader: NCS`,
https://soundcloud.com/nocopyrightsounds). Direct YouTube extraction from this VM failed with
`Sign in to confirm you're not a bot` for every tested client, and public Piped APIs returned
HTTP 521, 410 and 500 errors. The official NCS SoundCloud releases were served by a local
Piped-compatible mirror on port 8790. Fixture audio was transcoded from the real NCS source
to AAC 192k M4A and the fixture covers are byte-identical SoundCloud artwork JPEGs. SoundCloud
had no album field for these tracks, so the album tag is `NCS` as the label name.

The real Electron Linux x64 run used a custom Download folder
`/tmp/bytune-ncs-downloads/Custom`, Playlist folders on, Export compatible downloads on and
MP3 320 kbps. All 4 tracks finished as done. Four MP3 files (35,060,546 bytes total, no temp
or extra files) were saved in `Custom/NCS Mix/`, with identical copies in
`Music/ByTune/NCS Mix/` and matching SHA-256 hashes. The default Downloads folder stayed empty
and `library.json` pointed every download at the chosen folder with `playlistFolder: NCS Mix`.

Independent checks passed for every track in both folders: title, artist, album `NCS`, track
number and year tags; MPEG 1 Layer 3 CBR 320 kbps; durations 209.92, 194.27, 208.22 and 228.44
seconds matching the manifest; and one embedded JPEG cover per file with bytes byte-identical
to the real NCS artwork. Folder, path and hash checks also passed independently.

NCS screenshots (`docs/screenshots/playlist-folders-fixes/ncs/`):

<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/ncs/ncs-settings-custom-download-folder.png" alt="NCS settings with custom Download folder and export copy on" width="320"></picture><br>
        <sub>NCS Settings: custom Download folder, Playlist folders on and Export compatible downloads on with its Music/ByTune badge</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/ncs/ncs-chosen-folder-files.png" alt="NCS files in the chosen custom Download folder" width="320"></picture><br>
        <sub>Xfe: /tmp/bytune-ncs-downloads/Custom/NCS Mix with the four NCS MP3 files</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/ncs/ncs-music-export-copy.png" alt="NCS export copies inside Music/ByTune" width="320"></picture><br>
        <sub>Xfe: /tmp/bytune-ncs-home/Music/ByTune/NCS Mix with the four export copies</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/ncs/ncs-downloads-view.png" alt="NCS downloads view with Clear all button" width="320"></picture><br>
        <sub>Downloads view with the four saved NCS tracks and the labelled Clear all button</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/ncs/ncs-playlist-redownload-menu.png" alt="Redownload in the NCS Mix playlist menu" width="320"></picture><br>
        <sub>NCS Mix playlist More options menu showing Redownload when all four tracks are saved</sub>
      </td>
    </tr>
  </tbody>
</table>

Notes from the capture:

- Settings: Settings > Library > Downloads in the real ByTune Electron window on the Linux x64 desktop during the NCS run.
- Chosen folder: real Xfe file manager window with `/tmp/bytune-ncs-downloads/Custom/NCS Mix` in the location bar. Xfe properties shows file name, size, location and timestamps, not tags or cover art. Tags and embedded covers were read back with music-metadata.
- Export copies: real Xfe window showing `/tmp/bytune-ncs-home/Music/ByTune/NCS Mix` with the four export copies of the same NCS files.
- Downloads view: real ByTune Electron window after the NCS run, showing the four saved NCS tracks and the labelled Clear all button.
- Playlist menu: NCS Mix playlist More options menu in the real ByTune Electron window showing Redownload when all four tracks are saved.

All screenshots are real desktop captures from the Linux x64 X display. No HTML stand-in was
used.

## Problems and setbacks

- Wrong folder before the fix: the old commit `6a2a818` reproduced the issue #50 bug with the
  existing CC test tracks, which is track source independent. With a custom Download folder
  and Export compatible downloads on, all four files landed in `Music/ByTune/Road Trip Mix`
  and the chosen custom folder stayed empty. The three evidence captures show the old build
  settings, the files in `/tmp/bytune-old-home/Music/ByTune/Road Trip Mix`, and the empty
  `/tmp/bytune-old-downloads/Custom` folder.
- Timing flake: the first full `npm test` run had 1069 pass and 1 fail in
  `tests/phase7-backend.test.mjs:606` (`Replay keeps uploading as listening accumulates, not
  just once`, assertion `1 !== 2`). Rerunning that file passed 36/36. A real xterm loop running
  `node scripts/with-test-temp.mjs node --test tests/phase7-backend.test.mjs` reproduced the
  same failure at `tests/phase7-backend.test.mjs:606` with `1 !== 2` (pass 35, fail 1).
- Failed Actions runs: the earlier accidental tag push `v1.3.1-playlist-folders` triggered
  `Build macOS installers` and `Build Linux packages`, and both failed. No tag was pushed and
  no GitHub Actions were run for issue #50 or this follow-up. GitHub gates the raw step logs
  behind sign in on the public page, so the two Actions captures show the public failure
  status, failed job and annotation.

Evidence screenshots (`docs/screenshots/playlist-folders-fixes/problems/`):

<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/old-settings-custom-folder.png" alt="Old build settings showing custom Download folder and export copy on" width="320"></picture><br>
        <sub>Old build 6a2a818 Settings &gt; Library &gt; Downloads with the chosen custom folder and Export compatible downloads on</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/wrong-folder-before-fix.png" alt="Old build files in the wrong Music/ByTune folder" width="320"></picture><br>
        <sub>Xfe: /tmp/bytune-old-home/Music/ByTune/Road Trip Mix with the four files saved by the old build</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/custom-folder-empty-before-fix.png" alt="Old build chosen custom folder empty" width="320"></picture><br>
        <sub>Xfe: /tmp/bytune-old-downloads/Custom empty after the old build finished</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/phase7-timing-flake.png" alt="Real xterm showing the timing flake" width="320"></picture><br>
        <sub>Real xterm: phase7 test loop showing the same assertion failure as the first full npm test run</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/actions-failed-runs.png" alt="Failed Linux and macOS Actions runs" width="320"></picture><br>
        <sub>Chrome: public GitHub Actions list with the failed Linux and macOS runs for commit 6a2a818 on the old tag</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/playlist-folders-fixes/problems/actions-linux-failed-run.png" alt="Failed Build Linux packages run detail" width="320"></picture><br>
        <sub>Chrome: Build Linux packages run 50056160271, Failure, 54s, failed build job and exit code 1 annotation</sub>
      </td>
    </tr>
  </tbody>
</table>

- Release upload stayed blocked: there is no GitHub token or `gh` CLI here, and the connector
  release upload needs an S3 file key or returned Apollo 403. The Windows installer was not
  rebuilt because no source changed; `release/ByTune-Setup.exe` (140,119,947 bytes, SHA-256
  `aca0654a83fa753a47bebdcfe5b16e1d48e841e1d381709ff58dada82d604f97`) is still valid and was
  not attached to a release.
- Windows runtime was not tested. All live runs and screenshots are from Linux x64, and the
  Windows installer was only built and inspected statically.
- NCS setup hiccups: one fixture re-transcode overlapped early verification polling and left
  a stale sourcing hash for Cradles; the current fixture, manifest and downloaded files agree
  and the independent checks were rerun and passed. Seed thumbnails initially used local HTTP
  URLs, but the app only embeds HTTPS covers, so the profile was corrected to the real
  SoundCloud artwork URLs before launch.
- Environment limits: Xvfb needed a patched `xkbcomp` path and cleanup of a stale `.X99-lock`
  and X11 socket. PCManFM/GTK icon loading failed in this sysroot, so the file manager
  screenshots use Xfe. The timing flake screenshot is a real xterm window running the test file
  in a loop; no HTML stand-in was used. Xfe properties shows file name, size,
  location and timestamps; tags and embedded covers were read back with music-metadata and are
  not shown in the Xfe properties dialog.
