# Download Grouping and Metadata Checks

Issue #54 adds optional download grouping by artist, genre, album or playlist, and makes sure
grouped downloads get the right artist, album and genre tags. Grouping is off by default, so
existing download folders and file names stay the same.

## What users get

The new row is in `Settings > Library > Downloads`, after `Playlist folders` and before
`Download file name`:

- `Group downloads by`: `Off`, `Artist`, `Genre`, `Album` or `Playlist`.

The choice is stored as `downloadGrouping` in the settings store. It is a synced setting, so it
is included in backups and cloud sync. Backup and cloud validation accepts only the five valid
values and strips anything else.

### Defaults

| Setting | Store key | Default | Result |
| --- | --- | --- | --- |
| Group downloads by | `downloadGrouping` | `"off"` | Existing flat or Playlist folders behavior |

With `Off`, every download behaves as it did before. Single track and album downloads stay in the
chosen download folder. Playlist downloads stay flat unless `Playlist folders` is on, in which
case they go into a folder named after the playlist.

## Folder layout

`src/lib/download-folders.ts` holds the grouping choices, labels, Unknown bucket names and the
shared folder cleaner. `electron/downloads.ts` builds the folder segments for each download.

### Artist, Genre and Album

- `Artist` uses `track.artist`.
- `Genre` uses `track.genre`.
- `Album` uses `track.album`.

A missing, empty or unusable value goes into a clear bucket:

- `Unknown artist`
- `Unknown genre`
- `Unknown album`

When `Playlist folders` is also on, the playlist folder stays the outer folder for artist, genre
and album grouping. For example, a playlist called `NCS Mix` with `Artist` grouping saves a track
to `<download folder>/NCS Mix/Sub Urban/Sub Urban - Cradles.mp3`. Without a playlist context, the
same track saves to `<download folder>/Sub Urban/Sub Urban - Cradles.mp3`.

### Playlist

`Playlist` uses the playlist name from the download context. A single track downloaded from a
playlist menu also carries that playlist name. A single track with no playlist context goes into
`Unknown playlist`. When `Playlist folders` is also on, playlist grouping uses one playlist folder
and does not double nest it.

### Export compatible downloads

When `Export compatible downloads` is on, the copy in `Music/ByTune` uses the same group folder
segments as the primary download. A failed export copy logs a warning and does not fail the
primary download.

### Folder safety and collisions

Group folder names use the same safe cleaner as playlist folders:

- Invalid Windows and macOS characters are removed.
- Whitespace is collapsed.
- Leading and trailing dots and spaces are trimmed.
- Names are bounded to 120 characters.
- Reserved Windows device names get a leading underscore.
- Empty results use the matching Unknown bucket.

An existing directory is reused. A file or symlink with the same name is left untouched, and a
numbered folder name is used instead. Symlinks are never followed. File name collisions inside a
group folder get numbered names such as `Artist - Title (1).mp3`.

### Retry and redownload behavior

A failed download row keeps the grouping it was first asked for when the user retries it. New
downloads and forced redownloads use the current `Group downloads by` setting. The renderer stores
the snapshot on the download row and sends it as the ninth `download:start` argument, after
`nameOptions`. The preload bridge forwards it, and the IPC handler and main queue reject invalid
values with `Invalid download grouping`.

## Metadata checks and tags

Artist, album and genre flow from the track into the download request and into the saved file:

- `Track` has an optional `genre` field.
- `validateDownloadTrack` in `electron/downloads.ts` cleans and bounds the text fields. Artist is
  required and non-empty, because app parsers use the `Unknown artist` fallback before download.
  Album is optional and bounded to 500 characters. Genre is optional and bounded to 200
  characters.
- M4A downloads write `©gen` through `writeM4aTags` in `electron/m4a-tags.ts` when the genre is
  non-empty. The writer owns `©nam`, `©ART`, `©alb`, `©gen` and `covr`, so an omitted genre drops
  an old genre tag instead of keeping stale data.
- MP3 downloads write `TCON` through `writeMp3Tags` in `electron/id3-tags.ts`. The frame is
  trimmed, Unicode safe and bounded. An omitted or blank genre writes no `TCON` frame.
- The genre is passed to all three tag calls: direct M4A, MP3 conversion and MP3 fallback M4A.
- `getAlbum` in `electron/music-service.ts` fills a missing track album from the release header
  title or the first real row album, and fills a missing or placeholder artist from the release
  artist or first real row artist. It never copies the placeholder `Unknown album` into a track
  tag. The album page header still has a readable `Unknown album` fallback for display.
- `localToTrack` in `src/lib/localTrack.ts` keeps the real genre read from local file tags.

### Genre availability

The current YouTube Music and Piped row parsers do not expose a real genre field. No speculative
genre parsing was added. A streaming track without genre data goes into the `Unknown genre`
folder when genre grouping is on, and no genre tag is invented in the saved file. A track gets a
real genre when its track data has one, for example from local file tags or loaded library
metadata. The real-app verification below uses official SoundCloud genre metadata loaded in the
NCS test profile.

## Real-app verification

The built Electron app was run on a Linux VM with four real NoCopyrightSounds tracks in a playlist
called `NCS Mix`. The grouping was selected through the real Settings UI, then `Download all` was
used with MP3 320 kbps and Playlist folders off.

The tracks and their official SoundCloud genres:

| Track | Artist | Album | Genre |
| --- | --- | --- | --- |
| Cradles | Sub Urban | NCS | Electronic |
| Fearless Pt. II (feat. Chris Linton) | Lost Sky | NCS | Dance & EDM |
| Heroes Tonight (feat. Johnning) | Janji | NCS | Progressive House |
| Mortals (ft. Laura Brehm) | Warriyo | NCS | Trap |

### Artist grouping

The four files were saved into four artist folders:

- `Janji/Janji - Heroes Tonight (feat. Johnning).mp3`
- `Lost Sky/Lost Sky - Fearless Pt. II (feat. Chris Linton).mp3`
- `Sub Urban/Sub Urban - Cradles.mp3`
- `Warriyo/Warriyo - Mortals (ft. Laura Brehm).mp3`

### Genre grouping

The same four tracks were saved into four genre folders:

- `Dance & EDM/Lost Sky - Fearless Pt. II (feat. Chris Linton).mp3`
- `Electronic/Sub Urban - Cradles.mp3`
- `Progressive House/Janji - Heroes Tonight (feat. Johnning).mp3`
- `Trap/Warriyo - Mortals (ft. Laura Brehm).mp3`

### Tag readback

Every file was read back with `music-metadata`. All four files in both runs had the title, artist,
album `NCS`, real genre, track number and one cover image. The metadata report passed for both
folders with 4 files, all required tags present and no unexpected files.

### Screenshots

Real 1600 x 1000 PNG screenshots from the built app and the desktop terminal are in
`docs/screenshots/download-grouping/`:

<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/01-settings-group-artist.png" alt="Settings > Library with Group downloads by set to Artist" width="320"></picture><br>
        <sub>Settings &gt; Library with Group downloads by set to Artist</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/02-downloads-finished-artist.png" alt="Downloads view after the artist-grouped run" width="320"></picture><br>
        <sub>Downloads view after the artist-grouped run</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/03-folder-metadata-artist.png" alt="Artist folders and tag report" width="320"></picture><br>
        <sub>Artist folders and tag report</sub>
      </td>
    </tr>
    <tr>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/04-settings-group-genre.png" alt="Settings > Library with Group downloads by set to Genre" width="320"></picture><br>
        <sub>Settings &gt; Library with Group downloads by set to Genre</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/05-downloads-finished-genre.png" alt="Downloads view after the genre-grouped run" width="320"></picture><br>
        <sub>Downloads view after the genre-grouped run</sub>
      </td>
      <td align="center" valign="top" width="33%">
        <picture><img src="screenshots/download-grouping/06-folder-metadata-genre.png" alt="Genre folders and tag report" width="320"></picture><br>
        <sub>Genre folders and tag report</sub>
      </td>
    </tr>
  </tbody>
</table>

The Windows runtime was not run on this Linux VM.

## Tests

The full test suite passes: 1144 tests, 0 failures, 0 skipped. Typecheck and the production build
also pass.

Grouping and metadata coverage is in:

- `tests/download-grouping.test.mjs`: choices, labels, defaults, folder cleaning, Unknown buckets,
  synced setting, backup and cloud validation.
- `tests/download-grouping-queue.test.mjs`: real queue with M4A, MP3, MP3 fallback, export copies,
  playlist folder nesting, collisions, file and symlink safety, and tag readback.
- `tests/download-grouping-ipc.test.mjs`: `download:start` forwarding and invalid value rejection.
- `tests/track-metadata.test.mjs`: album release metadata, placeholder protection and local genre.
- `tests/m4a-tags.test.mjs` and `tests/id3-tags.test.mjs`: genre tag writing and removal.
- `tests/playlist-folders.test.mjs`, `tests/settings-view.test.mjs`,
  `tests/download-format.test.mjs` and `tests/redownload-playlist.test.mjs`: existing behavior and
  UI integration.
