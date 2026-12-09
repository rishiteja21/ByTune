Apple Music pages for tests/apple-music-web.test.mjs.

- `playlist-page.html`: captured 2026-12-05 from a public playlist (Apple's "10 Years of Apple
  Music: Top Songs", which is long enough to need a second page) without signing in, trimmed to
  three songs in the page's own shape: the header, the song list and `nextIntent`.
- `catalog-tracks.json`: the next page the web player reads for that playlist the same day
  (`amp-api.music.apple.com/v1/catalog/us/playlists/…/tracks?offset=300`), trimmed to three songs.
  The token in the web player's script isn't stored here; the test makes its own stand-ins.
