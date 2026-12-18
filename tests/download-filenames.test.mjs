/**
 * Download file name settings: shared naming module used by the renderer, the main process and
 * tests. Covers the default `Artist - Title` format, part order and empty parts, Windows and
 * macOS cleaning, reserved names, length cap, playlist track numbers (start, middle, end,
 * custom pattern) and untrusted option normalization.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const outfile = path.join(ROOT, ".test-build/download-filenames.mjs");
await build({
  entryPoints: [path.join(ROOT, "src/lib/download-filenames.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const m = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
const {
  DOWNLOAD_NAME_PARTS,
  DOWNLOAD_NAME_PART_LABEL,
  DEFAULT_DOWNLOAD_NAME_PARTS,
  PLAYLIST_NUMBER_MODES,
  PLAYLIST_NUMBER_MODE_LABEL,
  DEFAULT_PLAYLIST_NUMBER_MODE,
  DEFAULT_PLAYLIST_NUMBER_PATTERN,
  PLAYLIST_NUMBER_PATTERN_MAX,
  FILENAME_MAX,
  FILENAME_FALLBACK,
  DEFAULT_DOWNLOAD_NAME_OPTIONS,
  DOWNLOAD_NAME_PREVIEW_TRACK,
  DOWNLOAD_NAME_PREVIEW_PLAYLIST,
  DOWNLOAD_NAME_PREVIEW_INDEX,
  DOWNLOAD_NAME_PREVIEW_TOTAL,
  isDownloadNamePart,
  normalizeDownloadNameParts,
  isPlaylistNumberMode,
  normalizePlaylistNumberMode,
  normalizePlaylistNumberPattern,
  normalizeDownloadNameOptions,
  formatPlaylistNumber,
  sanitizeDownloadFilename,
  buildDownloadFilename,
} = m;

const TRACK = { artist: "Kevin MacLeod", title: "Carefree" };

test("defaults and labels", () => {
  assert.deepEqual([...DOWNLOAD_NAME_PARTS], ["artist", "title", "genre", "playlist"]);
  assert.deepEqual(DOWNLOAD_NAME_PART_LABEL, {
    artist: "Artist",
    title: "Song title",
    genre: "Genre",
    playlist: "Playlist name",
  });
  assert.deepEqual([...DEFAULT_DOWNLOAD_NAME_PARTS], ["artist", "title"]);
  assert.deepEqual([...PLAYLIST_NUMBER_MODES], ["off", "start", "middle", "end", "custom"]);
  assert.deepEqual(PLAYLIST_NUMBER_MODE_LABEL, {
    off: "Off",
    start: "Start",
    middle: "Middle",
    end: "End",
    custom: "Custom",
  });
  assert.equal(DEFAULT_PLAYLIST_NUMBER_MODE, "off");
  assert.equal(DEFAULT_PLAYLIST_NUMBER_PATTERN, "{number} - {artist} - {title}");
  assert.equal(PLAYLIST_NUMBER_PATTERN_MAX, 300);
  assert.equal(FILENAME_MAX, 120);
  assert.equal(FILENAME_FALLBACK, "track");
  assert.deepEqual(DEFAULT_DOWNLOAD_NAME_OPTIONS, {
    parts: ["artist", "title"],
    playlistNumberMode: "off",
    playlistNumberPattern: "{number} - {artist} - {title}",
  });
  assert.equal(DOWNLOAD_NAME_PREVIEW_TRACK.genre, "Electronic");
  assert.equal(typeof DOWNLOAD_NAME_PREVIEW_PLAYLIST, "string");
  assert.equal(DOWNLOAD_NAME_PREVIEW_INDEX, 3);
  assert.equal(DOWNLOAD_NAME_PREVIEW_TOTAL, 12);
});

test("default name stays Artist - Title", () => {
  assert.equal(buildDownloadFilename(TRACK), "Kevin MacLeod - Carefree");
  assert.equal(buildDownloadFilename(TRACK, {}), "Kevin MacLeod - Carefree");
  assert.equal(
    buildDownloadFilename(TRACK, { parts: ["artist", "title"] }),
    "Kevin MacLeod - Carefree"
  );
});

test("part order and switched off parts", () => {
  assert.equal(buildDownloadFilename(TRACK, { parts: ["title", "artist"] }), "Carefree - Kevin MacLeod");
  assert.equal(
    buildDownloadFilename({ ...TRACK, genre: "Electronic" }, { parts: ["genre", "artist"] }),
    "Electronic - Kevin MacLeod"
  );
  assert.equal(buildDownloadFilename(TRACK, { parts: ["artist"] }), "Kevin MacLeod");
  assert.equal(buildDownloadFilename(TRACK, { parts: ["title"] }), "Carefree");
  assert.equal(
    buildDownloadFilename(TRACK, {
      parts: ["playlist", "artist", "title"],
      playlistName: "NCS Mix",
    }),
    "NCS Mix - Kevin MacLeod - Carefree"
  );
});

test("empty parts are left out cleanly without extra separators", () => {
  assert.equal(
    buildDownloadFilename(TRACK, { parts: ["artist", "genre", "title"] }),
    "Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename({ ...TRACK, genre: "   " }, { parts: ["artist", "genre", "title"] }),
    "Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { parts: ["playlist", "artist", "title"] }),
    "Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { parts: ["playlist", "artist"], playlistName: "  " }),
    "Kevin MacLeod"
  );
});

test("Windows and macOS cleaning keeps ordinary names unchanged", () => {
  assert.equal(buildDownloadFilename({ artist: "AC/DC", title: "Back: In Black?" }), "AC_DC - Back_ In Black_");
  assert.equal(buildDownloadFilename({ artist: "a", title: 'x<>:"/\\|?*y' }), "a - x_________y");
  assert.equal(buildDownloadFilename({ artist: "a", title: "line\nbreak\there" }), "a - line_break_here");
  assert.equal(buildDownloadFilename({ artist: "a\u0000b", title: "c\u007fd" }), "a_b - c_d");
  assert.equal(buildDownloadFilename({ artist: "a", title: "Song\u202eObfuscated" }), "a - Song_Obfuscated");
  assert.equal(buildDownloadFilename({ artist: "a", title: "Song\u200bZero" }), "a - Song_Zero");
  assert.equal(buildDownloadFilename({ artist: "a", title: "Song... " }), "a - Song");
  assert.equal(buildDownloadFilename({ artist: "Artist. ", title: "Song" }, { parts: ["artist"] }), "Artist");
  assert.equal(buildDownloadFilename({ artist: "Artist. ", title: "Song" }), "Artist. - Song");
  assert.equal(buildDownloadFilename({ artist: "a", title: "  spaced   out  " }), "a - spaced out");
});

test("reserved device names get a safe prefix", () => {
  for (const name of ["CON", "con", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "LPT9"]) {
    assert.equal(buildDownloadFilename({ artist: name, title: "" }, { parts: ["artist"] }), `_${name}`);
  }
  assert.equal(sanitizeDownloadFilename("CON.txt"), "_CON.txt");
  assert.equal(sanitizeDownloadFilename("prn.mp3"), "_prn.mp3");
  assert.equal(sanitizeDownloadFilename("CONSOLE"), "CONSOLE");
  assert.equal(sanitizeDownloadFilename("COM10"), "COM10");
});

test("length cap and fallback", () => {
  const long = buildDownloadFilename({ artist: "A".repeat(200), title: "T" });
  assert.equal(long.length, FILENAME_MAX);
  assert.ok(long.startsWith("AAAA"));
  assert.equal(buildDownloadFilename({ artist: "", title: "" }), "track");
  assert.equal(buildDownloadFilename({ artist: "  ", title: "..." }, { parts: ["title"] }), "track");
  assert.equal(sanitizeDownloadFilename("..."), "track");
  assert.equal(sanitizeDownloadFilename(""), "track");
  assert.equal(sanitizeDownloadFilename("a".repeat(300)), "a".repeat(120));
  assert.equal(sanitizeDownloadFilename("name. . "), "name");
  assert.ok(!buildDownloadFilename({ artist: "x", title: "..\\..\\evil" }).includes("/"));
  assert.ok(!buildDownloadFilename({ artist: "x", title: "..\\..\\evil" }).includes("\\"));
});

test("playlist track number at the start, in the middle and at the end", () => {
  const base = { parts: ["artist", "title"], playlistName: "NCS Mix", playlistTotal: 12 };
  assert.equal(
    buildDownloadFilename(TRACK, { ...base, playlistNumberMode: "start", playlistIndex: 3 }),
    "03 - Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { ...base, playlistNumberMode: "end", playlistIndex: 3 }),
    "Kevin MacLeod - Carefree - 03"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { ...base, playlistNumberMode: "middle", playlistIndex: 3 }),
    "Kevin MacLeod - 03 - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { parts: ["title"], playlistNumberMode: "middle", playlistIndex: 3, playlistTotal: 12 }),
    "03 - Carefree"
  );
  assert.equal(
    buildDownloadFilename(
      { ...TRACK, genre: "Electronic" },
      { parts: ["artist", "title", "genre"], playlistNumberMode: "middle", playlistIndex: 3, playlistTotal: 12 }
    ),
    "Kevin MacLeod - 03 - Carefree - Electronic"
  );
});

test("padding: 2 digits by default, 3 digits for 100 or more tracks", () => {
  assert.equal(formatPlaylistNumber(3, 12), "03");
  assert.equal(formatPlaylistNumber(12, 12), "12");
  assert.equal(formatPlaylistNumber(3, 120), "003");
  assert.equal(formatPlaylistNumber(120, 120), "120");
  assert.equal(formatPlaylistNumber(1), "01");
  assert.equal(formatPlaylistNumber(3, 0), "03");
  assert.equal(formatPlaylistNumber(0), "");
  assert.equal(formatPlaylistNumber(-1), "");
  assert.equal(formatPlaylistNumber(Number.NaN), "");
  assert.equal(
    buildDownloadFilename(TRACK, { playlistNumberMode: "start", playlistIndex: 3, playlistTotal: 120 }),
    "003 - Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, { playlistNumberMode: "end", playlistIndex: 3 }),
    "Kevin MacLeod - Carefree - 03"
  );
});

test("single tracks and albums never get a playlist number", () => {
  for (const mode of ["start", "middle", "end", "custom"]) {
    assert.equal(
      buildDownloadFilename(TRACK, {
        parts: ["artist", "title"],
        playlistNumberMode: mode,
        playlistNumberPattern: "{number}. {artist} - {title}",
      }),
      "Kevin MacLeod - Carefree",
      mode
    );
  }
  assert.equal(
    buildDownloadFilename(TRACK, { playlistNumberMode: "start", playlistTotal: 12 }),
    "Kevin MacLeod - Carefree"
  );
});

test("custom pattern replaces tokens and cleans empty separators", () => {
  const opts = {
    playlistNumberMode: "custom",
    playlistNumberPattern: "{number}. {artist} - {title} [{genre}] ({playlist})",
    playlistName: "NCS Mix",
    playlistIndex: 3,
    playlistTotal: 12,
  };
  assert.equal(
    buildDownloadFilename({ ...TRACK, genre: "Electronic" }, opts),
    "03. Kevin MacLeod - Carefree [Electronic] (NCS Mix)"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{number} - {artist} - {genre} - {title}",
      playlistIndex: 3,
    }),
    "03 - Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{number} - {playlist} - {artist}",
      playlistIndex: 3,
    }),
    "03 - Kevin MacLeod"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{artist} - {genre} - {title}",
      playlistIndex: 3,
      playlistTotal: 12,
    }),
    "Kevin MacLeod - Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{NUMBER} {Title}",
      playlistIndex: 3,
      playlistTotal: 12,
    }),
    "03 Carefree"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{number} {foo}",
      playlistIndex: 3,
      playlistTotal: 12,
    }),
    "03 {foo}"
  );
  assert.equal(
    buildDownloadFilename({ artist: "", title: "" }, {
      parts: ["artist", "title"],
      playlistNumberMode: "custom",
      playlistNumberPattern: "{genre} - {playlist}",
      playlistIndex: 3,
    }),
    "track"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "  {number}\n-\t{artist}  ",
      playlistIndex: 3,
    }),
    "03 - Kevin MacLeod"
  );
  assert.equal(
    buildDownloadFilename(TRACK, {
      playlistNumberMode: "custom",
      playlistNumberPattern: "{number} - {artist} - {title}",
      playlistIndex: 3,
    }),
    "03 - Kevin MacLeod - Carefree"
  );
});

test("part validation and normalization", () => {
  for (const good of ["artist", "title", "genre", "playlist"]) assert.equal(isDownloadNamePart(good), true);
  for (const bad of ["album", "Artist", "", null, undefined, 2, {}]) assert.equal(isDownloadNamePart(bad), false);

  assert.deepEqual(normalizeDownloadNameParts(["title", "artist", "title", "genre"]), ["title", "artist", "genre"]);
  assert.deepEqual(normalizeDownloadNameParts(["bad", "title"]), ["title"]);
  for (const bad of [[], ["bad"], "artist", null, undefined, {}, 3]) {
    assert.deepEqual(normalizeDownloadNameParts(bad), ["artist", "title"], String(bad));
  }
  const once = normalizeDownloadNameParts(["title"]);
  once.push("genre");
  assert.deepEqual(normalizeDownloadNameParts(undefined), ["artist", "title"]);

  for (const good of ["off", "start", "middle", "end", "custom"]) assert.equal(isPlaylistNumberMode(good), true);
  for (const bad of ["begin", "START", "", null, undefined, 1]) {
    assert.equal(isPlaylistNumberMode(bad), false);
    assert.equal(normalizePlaylistNumberMode(bad), "off");
  }

  assert.equal(normalizePlaylistNumberPattern(undefined), DEFAULT_PLAYLIST_NUMBER_PATTERN);
  assert.equal(normalizePlaylistNumberPattern("   "), DEFAULT_PLAYLIST_NUMBER_PATTERN);
  assert.equal(normalizePlaylistNumberPattern(42), DEFAULT_PLAYLIST_NUMBER_PATTERN);
  assert.equal(normalizePlaylistNumberPattern(" {number}\t-\n{artist} "), "{number} - {artist}");
  assert.equal(normalizePlaylistNumberPattern("x".repeat(400)).length, 300);
});

test("untrusted name options never throw and keep only safe fields", () => {
  for (const bad of [null, undefined, "x", 3, [], true]) {
    assert.deepEqual(normalizeDownloadNameOptions(bad), {
      parts: ["artist", "title"],
      playlistNumberMode: "off",
      playlistNumberPattern: DEFAULT_PLAYLIST_NUMBER_PATTERN,
    });
  }
  const defaults = normalizeDownloadNameOptions({});
  assert.equal("playlistName" in defaults, false);
  assert.equal("playlistIndex" in defaults, false);
  assert.equal("playlistTotal" in defaults, false);

  const partial = normalizeDownloadNameOptions({ parts: ["title", "genre"] });
  assert.deepEqual(partial.parts, ["title", "genre"]);
  assert.equal(partial.playlistNumberMode, "off");
  assert.equal(partial.playlistNumberPattern, DEFAULT_PLAYLIST_NUMBER_PATTERN);

  const full = normalizeDownloadNameOptions({
    parts: ["playlist", "artist", "bad", "artist", "title"],
    playlistNumberMode: "start",
    playlistNumberPattern: " {number} - {title} ",
    playlistName: "  NCS\nMix  ",
    playlistIndex: 3,
    playlistTotal: 12,
  });
  assert.deepEqual(full, {
    parts: ["playlist", "artist", "title"],
    playlistNumberMode: "start",
    playlistNumberPattern: "{number} - {title}",
    playlistName: "NCS Mix",
    playlistIndex: 3,
    playlistTotal: 12,
  });

  const noTotal = normalizeDownloadNameOptions({ playlistIndex: 5, playlistTotal: 3 });
  assert.equal(noTotal.playlistIndex, 5);
  assert.equal("playlistTotal" in noTotal, false);

  for (const badIndex of [0, -1, 1.5, 100_001, "3", null]) {
    const o = normalizeDownloadNameOptions({ playlistIndex: badIndex, playlistTotal: 10 });
    assert.equal("playlistIndex" in o, false, String(badIndex));
    assert.equal("playlistTotal" in o, false, String(badIndex));
  }
  const huge = normalizeDownloadNameOptions({
    playlistName: "P".repeat(900),
    playlistNumberPattern: "Z".repeat(900),
  });
  assert.equal(huge.playlistName.length, 500);
  assert.equal(huge.playlistNumberPattern.length, 300);
});

test("preview values build a concrete example name", () => {
  assert.equal(
    buildDownloadFilename(DOWNLOAD_NAME_PREVIEW_TRACK, {
      parts: ["artist", "title"],
      playlistNumberMode: "start",
      playlistNumberPattern: DEFAULT_PLAYLIST_NUMBER_PATTERN,
      playlistName: DOWNLOAD_NAME_PREVIEW_PLAYLIST,
      playlistIndex: DOWNLOAD_NAME_PREVIEW_INDEX,
      playlistTotal: DOWNLOAD_NAME_PREVIEW_TOTAL,
    }),
    "03 - Aurora Skies - Horizon"
  );
});

test("all chosen parts empty falls back to Artist - Title before track", () => {
  assert.equal(buildDownloadFilename({ artist: "Artist", title: "Title" }, { parts: ["genre"] }), "Artist - Title");
  assert.equal(buildDownloadFilename({ artist: "Artist", title: "Title" }, { parts: ["playlist"] }), "Artist - Title");
  assert.equal(buildDownloadFilename({ artist: "", title: "" }, { parts: ["genre"] }), "track");
});

test("custom pattern removes empty bracket groups left by missing parts", () => {
  assert.equal(
    buildDownloadFilename(
      { artist: "Artist", title: "Title" },
      { playlistNumberMode: "custom", playlistNumberPattern: "{number}. {artist} ({genre}) - {title}", playlistIndex: 3, playlistTotal: 12 }
    ),
    "03. Artist - Title"
  );
  assert.equal(
    buildDownloadFilename(
      { artist: "Artist", title: "Title" },
      { playlistNumberMode: "custom", playlistNumberPattern: "{number} [{genre}] {title}", playlistIndex: 3, playlistTotal: 12 }
    ),
    "03 Title"
  );
});

test("hostile option payloads stay bounded and safe", () => {
  const many = normalizeDownloadNameOptions({ parts: Array.from({ length: 50_000 }, () => "artist") });
  assert.deepEqual(many.parts, ["artist"]);
  const junk = normalizeDownloadNameOptions({
    parts: new Array(100_000).fill("junk"),
    playlistNumberPattern: "x".repeat(2_000_000),
    playlistName: "y".repeat(2_000_000),
  });
  assert.deepEqual(junk.parts, ["artist", "title"]);
  assert.equal(junk.playlistNumberPattern.length, 300);
  assert.equal(junk.playlistName.length, 500);
});
