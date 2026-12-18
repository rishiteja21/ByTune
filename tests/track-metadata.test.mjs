import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);

const MUSIC_STUBS = {
  electron: `module.exports = { app: { isPackaged: false, getLocaleCountryCode: () => "US", getLocale: () => "en-US", getPath: () => "/tmp" } };`,
  "youtubei.js": `module.exports = { Innertube: { create: async () => globalThis.__metaStub.yt } };`,
  "./po-token": `module.exports = { getPoToken: async () => undefined, invalidatePoToken: () => {} };`,
  "./market": `module.exports = { DEFAULT_MARKET: "US", resolveMarket: () => ({ country: "US", source: "test" }), rejectsMarket: () => false };`,
  "./artwork": `module.exports = { largestThumbUrl: () => "", upgradeThumb: (u) => u };`,
  "./local-library": `module.exports = { localTrackById: () => null };`,
  "./audio-format": `module.exports = { pickAudio: () => null, streamTtlMs: () => 1000 };`,
  "./lyrics": `module.exports = { embeddedLrc: () => null, fetchLyrics: async () => null };`,
  "./artist-release": `module.exports = { resolveRecentRelease: () => null, youtubeReleaseDate: () => null };`,
  "./ytm": `module.exports = {
    SEARCH_FILTER_PARAMS: {},
    callBrowse: async () => globalThis.__metaStub.albumPage,
    callBrowseContinuation: async () => null,
    callSearch: async () => null,
    callSearchContinuation: async () => null,
    callSearchSuggestions: async () => null,
    callTrackLyrics: async () => null,
    parseArtistPage: () => ({}),
    parseChartsShelves: () => [],
    pageCredit: () => ({}),
    parseMoodCovers: () => [],
    parseMoodPage: () => ({ title: "", shelves: [] }),
    parseMoods: () => [],
    parsePodcastEpisodes: () => ({ episodes: [], continuation: null }),
    parsePodcastPage: () => ({ episodes: [], continuation: null }),
    parsePodcastShelves: () => [],
    parsePlaylistContinuation: () => ({ songs: [], continuation: null }),
    parsePlaylistShelf: () => null,
    parseQueueCredits: () => ({}),
    parseRadioPage: () => ({ tracks: [], next: null, seed: null }),
    parseRemotePlaylistPage: () => ({ title: "", credit: "", meta: "", thumb: "", tracks: [] }),
    parseReleasePage: (page) => globalThis.__metaStub.parsedPage,
    parseSearchPage: () => ({ rows: [], continuation: null }),
    parseSearchSuggestions: () => [],
  };`,
};

async function loadMusicService() {
  fs.mkdirSync(".test-build", { recursive: true });
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../electron/music-service.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "stub-music-deps",
        setup(b) {
          b.onResolve({ filter: /^(electron|youtubei\.js|\.\/(po-token|market|artwork|local-library|audio-format|lyrics|artist-release|ytm))$/ }, (a) => ({
            path: a.path,
            namespace: "stub",
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({
            contents: MUSIC_STUBS[a.path],
            loader: "js",
          }));
        },
      },
    ],
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

async function loadLocalTrack() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/lib/localTrack.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

test("getAlbum fills the real release album and artist on tracks that lack them", async () => {
  globalThis.__metaStub = {
    yt: { session: { context: { client: { visitorData: "visitor", gl: "US", hl: "en" } } } },
    albumPage: { header: { title: "Real Album", subtitle: "Album • Album Artist • 2020" } },
    parsedPage: {
      kind: "album",
      header: { title: "Real Album", subtitle: "Album • Album Artist • 2020", thumb: "https://example.invalid/cover.jpg", artistId: "UCartist" },
      tracks: [
        { id: "aaaaaaaaaaa", title: "First", artist: "Unknown artist", duration: 180, thumb: "", isVideo: false },
        { id: "bbbbbbbbbbb", title: "Second", artist: "Row Artist", album: "Row Album", duration: 200, thumb: "", isVideo: false, trackNumber: 9, year: "1999" },
      ],
      continuation: null,
      description: "Album notes",
    },
  };
  const music = await loadMusicService();
  const { album, tracks } = await music.getAlbum("MPREb_real");
  assert.equal(album.title, "Real Album");
  assert.equal(album.artist, "Album Artist");
  assert.equal(album.year, "2020");
  assert.equal(album.releaseType, "Album");
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].album, "Real Album", "missing album comes from the release page");
  assert.equal(tracks[0].artist, "Album Artist", "the parser's Unknown artist fallback is replaced");
  assert.equal(tracks[0].trackNumber, 1);
  assert.equal(tracks[0].year, "2020");
  assert.equal(tracks[1].album, "Row Album", "an existing row album is kept");
  assert.equal(tracks[1].artist, "Row Artist", "an existing row artist is kept");
  assert.equal(tracks[1].trackNumber, 2, "album order sets track numbers");
  assert.equal(tracks[1].year, "2020", "the release year wins over an older row year");
  delete globalThis.__metaStub;
});

test("an album row with a blank artist falls back to the release artist", async () => {
  globalThis.__metaStub = {
    yt: { session: { context: { client: { visitorData: "visitor", gl: "US", hl: "en" } } } },
    albumPage: {},
    parsedPage: {
      kind: "album",
      header: { title: "Blank Artist Album", subtitle: "Album • Release Artist • 2022", thumb: "", artistId: undefined },
      tracks: [{ id: "ccccccccccc", title: "Track", artist: "", duration: 100, thumb: "", isVideo: false }],
      continuation: null,
      description: null,
    },
  };
  const music = await loadMusicService();
  const { album, tracks } = await music.getAlbum("MPREb_blank");
  assert.equal(album.artist, "Release Artist");
  assert.equal(tracks[0].artist, "Release Artist");
  assert.equal(tracks[0].album, "Blank Artist Album");
  delete globalThis.__metaStub;
});

test("getAlbum does not copy placeholder Unknown values into track tags when the header is empty", async () => {
  globalThis.__metaStub = {
    yt: { session: { context: { client: { visitorData: "visitor", gl: "US", hl: "en" } } } },
    albumPage: {},
    parsedPage: {
      kind: "album",
      header: { title: "", subtitle: "", thumb: "", artistId: undefined },
      tracks: [
        { id: "ddddddddddd", title: "No Tags", artist: "Unknown artist", duration: 100, thumb: "", isVideo: false },
        { id: "eeeeeeeeeee", title: "Row Album", artist: "Row Artist", album: "Real Row Album", duration: 120, thumb: "", isVideo: false },
      ],
      continuation: null,
      description: null,
    },
  };
  const music = await loadMusicService();
  const { album, tracks } = await music.getAlbum("MPREb_empty");
  assert.equal(album.title, "Real Row Album", "the album title falls back to the first real row album");
  assert.equal(album.artist, "Row Artist", "the album artist falls back to the first real row artist");
  assert.equal(tracks[0].album, "Real Row Album", "a placeholder row album falls back to the first real row album");
  assert.equal(tracks[0].artist, "Row Artist", "a placeholder row artist falls back to the first real row artist");
  assert.equal(tracks[1].album, "Real Row Album", "a real row album is kept");
  assert.equal(tracks[1].artist, "Row Artist");
  delete globalThis.__metaStub;
});

test("getAlbum ignores song counts and placeholders when reading release metadata", async () => {
  globalThis.__metaStub = {
    yt: { session: { context: { client: { visitorData: "visitor", gl: "US", hl: "en" } } } },
    albumPage: {},
    parsedPage: {
      kind: "album",
      header: { title: "Counted Album", subtitle: "Album • 2020 • 12 songs", thumb: "", artistId: undefined },
      tracks: [
        { id: "fffffffffff", title: "First", artist: "Unknown artist", album: "Unknown album", duration: 100, thumb: "", isVideo: false },
        { id: "ggggggggggg", title: "Second", artist: "Real Row Artist", album: "Real Row Album", duration: 120, thumb: "", isVideo: false },
      ],
      continuation: null,
      description: null,
    },
  };
  const music = await loadMusicService();
  const { album, tracks } = await music.getAlbum("MPREb_counted");
  assert.equal(album.artist, "Real Row Artist", "a song count is never read as the artist");
  assert.equal(album.title, "Counted Album");
  assert.equal(tracks[0].artist, "Real Row Artist", "a placeholder row artist falls back to the real row artist");
  assert.equal(tracks[0].album, "Counted Album", "a placeholder row album falls back to the real release title");
  assert.equal(tracks[1].album, "Real Row Album");
  delete globalThis.__metaStub;
});

test("getAlbum drops placeholder row albums when the release has no real album title", async () => {
  globalThis.__metaStub = {
    yt: { session: { context: { client: { visitorData: "visitor", gl: "US", hl: "en" } } } },
    albumPage: {},
    parsedPage: {
      kind: "album",
      header: { title: "", subtitle: "Album • 2020 • 12 songs", thumb: "", artistId: undefined },
      tracks: [
        { id: "hhhhhhhhhhh", title: "Placeholder Album", artist: "Unknown artist", album: "Unknown album", duration: 100, thumb: "", isVideo: false },
      ],
      continuation: null,
      description: null,
    },
  };
  const music = await loadMusicService();
  const { album, tracks } = await music.getAlbum("MPREb_placeholder");
  assert.equal(album.title, "Unknown album", "the page header still has a readable fallback");
  assert.equal(album.artist, "Unknown artist", "a song count is not used as the artist");
  assert.equal(tracks[0].album, undefined, "a placeholder row album is never written to a track tag");
  assert.equal(tracks[0].artist, "Unknown artist");
  delete globalThis.__metaStub;
});

test("localToTrack keeps the real genre read from the file tags", async () => {
  const { localToTrack } = await loadLocalTrack();
  const track = localToTrack({
    id: "local:abc",
    path: path.join("/music", "song.mp3"),
    title: "Song",
    artist: "Artist",
    album: "Album",
    genre: "Progressive House",
    duration: 215,
    size: 1234,
    mtime: 456,
    art: "localart://abc",
  });
  assert.equal(track.genre, "Progressive House");
  assert.equal(track.album, "Album");
  assert.equal(track.artist, "Artist");
  assert.equal(track.id, "local:abc");
  assert.equal(track.thumb, "localart://abc");
  const untagged = localToTrack({
    id: "local:def",
    path: "/music/other.mp3",
    title: "Other",
    artist: "Artist",
    album: "Album",
    duration: 10,
    size: 1,
    mtime: 2,
  });
  assert.equal(untagged.genre, undefined);
});
