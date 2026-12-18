/**
 * Download naming, playlist numbering and ETA queue tests: the real download
 * queue (electron/downloads.ts) with its stream resolver, artwork helper and
 * Electron app stubbed, a fake fetch for the media bytes, and real tag writers.
 * Covers default and custom file names, genre, playlist name and numbers,
 * Windows unsafe names, collisions, hostile IPC options and real ETA events.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { parseFile } from "music-metadata";

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = fs.readFileSync(path.join(ROOT, "tests/fixtures/m4a/dash.m4a"));
const DEFAULT_PATTERN = "{number} - {artist} - {title}";

async function loadDownloads() {
  const outfile = path.resolve(`.test-build/download-naming-queue-${process.pid}.cjs`);
  await build({
    entryPoints: [path.join(ROOT, "electron/downloads.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile,
    plugins: [
      {
        name: "download-test-stubs",
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
          b.onResolve({ filter: /^\.\/(music-service|artwork)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
            if (a.path === "electron") {
              return {
                contents:
                  "module.exports = { app: { get isPackaged() { return globalThis.__bytuneTest?.isPackaged === true; }, getAppPath: () => globalThis.__bytuneTest?.appPath ?? '', getPath: (name) => { const t = globalThis.__bytuneTest; if (!t) return ''; if (name === 'music') return t.musicDir ?? t.tmpDir ?? ''; if (name === 'downloads') return t.downloadsDir ?? t.tmpDir ?? ''; return t.tmpDir ?? ''; } } };",
                loader: "js",
              };
            }
            if (a.path.endsWith("artwork")) {
              return { contents: "export function upgradeThumb(u) { return u; }", loader: "js" };
            }
            return { contents: "export function resolveStream(...args) { return globalThis.__bytuneTest.resolveStream(...args); }", loader: "js" };
          });
        },
      },
    ],
  });
  delete require.cache[require.resolve(outfile)];
  return require(outfile);
}

function waitForTerminal(downloads, id, start, terminal = ["done", "fallback", "failed", "cancelled"]) {
  return new Promise((resolve, reject) => {
    const events = [];
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${terminal.join("/")} on ${id}; saw ${JSON.stringify(events.map((e) => e.type))}`));
    }, 15000);
    const off = downloads.addDownloadListener((e) => {
      if (e.id !== id) return;
      events.push(e);
      if (terminal.includes(e.type)) {
        clearTimeout(timer);
        off();
        resolve(events);
      }
    });
    try {
      start();
    } catch (err) {
      clearTimeout(timer);
      off();
      reject(err);
    }
  });
}

function installFetch(handler) {
  const prev = globalThis.fetch;
  globalThis.fetch =
    handler ??
    (async () =>
      new Response(FIXTURE, { status: 200, headers: { "content-length": String(FIXTURE.length), "content-type": "audio/mp4" } }));
  return () => {
    globalThis.fetch = prev;
  };
}

function fakeFailingEncoder(resourcesDir) {
  const dir = path.join(resourcesDir, "ffmpeg");
  mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
  if (process.platform === "win32") {
    copyFileSync(process.execPath, exe);
  } else {
    writeFileSync(exe, "#!/bin/sh\necho 'simulated encoder failure' >&2\nexit 3\n", { mode: 0o755 });
    chmodSync(exe, 0o755);
  }
  return exe;
}

function setResourcesPath(value) {
  const prev = Object.getOwnPropertyDescriptor(process, "resourcesPath");
  try {
    Object.defineProperty(process, "resourcesPath", { value, configurable: true, writable: true });
  } catch {
    process.resourcesPath = value;
  }
  return () => {
    if (prev) Object.defineProperty(process, "resourcesPath", prev);
    else delete process.resourcesPath;
  };
}

function testEnv(dir, extra = {}) {
  return {
    isPackaged: false,
    appPath: ROOT,
    tmpDir: dir,
    resolveStream: async () => ({ url: "https://gv.invalid/naming", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
    ...extra,
  };
}

async function runOne(downloads, track, dir, opts = {}) {
  const { format = "m4a", quality = "192", playlistFolder, nameOptions, exportCompat = false } = opts;
  return waitForTerminal(downloads, track.id, () =>
    downloads.enqueueDownload(track, dir, undefined, exportCompat, format, quality, playlistFolder, nameOptions)
  );
}

test("default naming keeps Artist - Title and custom part order is honored", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-basic-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const first = { id: "nmDefault", title: "Default Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, first, outDir);
    assert.equal(e1.at(-1).type, "done");
    assert.equal(e1.at(-1).path, path.join(outDir, "Test Artist - Default Song.m4a"));
    assert.equal(existsSync(e1.at(-1).path), true);

    const second = { id: "nmOrder", title: "Custom Order", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, second, outDir, {
      nameOptions: { parts: ["title", "artist"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN },
    });
    assert.equal(e2.at(-1).type, "done");
    assert.equal(e2.at(-1).path, path.join(outDir, "Custom Order - Test Artist.m4a"));
    assert.equal(downloads.queueSnapshot().length, 0);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("genre is accepted from IPC and used only when the track has one", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-genre-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const validated = downloads.validateDownloadTrack({
      id: "nmGenreValid",
      title: "Genre Song",
      artist: "Test Artist",
      genre: "  Electronic  ",
      duration: 1.5,
      thumb: "",
    });
    assert.equal(validated.genre, "Electronic");
    assert.throws(() => downloads.validateDownloadTrack({ id: "nmBad", title: "", artist: "Test Artist" }), /Invalid download track/);

    const options = { parts: ["genre", "artist", "title"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN };
    const withGenre = { id: "nmGenreOne", title: "Genre Song", artist: "Test Artist", genre: "Electronic", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, withGenre, outDir, { nameOptions: options });
    assert.equal(e1.at(-1).type, "done");
    assert.equal(e1.at(-1).path, path.join(outDir, "Electronic - Test Artist - Genre Song.m4a"));

    const noGenre = { id: "nmGenreTwo", title: "No Genre", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, noGenre, outDir, { nameOptions: options });
    assert.equal(e2.at(-1).type, "done");
    assert.equal(e2.at(-1).path, path.join(outDir, "Test Artist - No Genre.m4a"), "missing genre leaves no extra separator");
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("playlist name part and playlist numbers follow the playlist order and position modes", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-playlist-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const playlistName = "NCS Mix";

    const withPlaylist = { id: "nmPlName", title: "Playlist Part", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, withPlaylist, outDir, {
      nameOptions: {
        parts: ["artist", "title", "playlist"],
        playlistNumberMode: "off",
        playlistNumberPattern: DEFAULT_PATTERN,
        playlistName,
        playlistIndex: 1,
        playlistTotal: 4,
      },
    });
    assert.equal(e1.at(-1).path, path.join(outDir, "Test Artist - Playlist Part - NCS Mix.m4a"));

    const single = { id: "nmPlSingle", title: "Single Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, single, outDir, {
      nameOptions: {
        parts: ["artist", "title"],
        playlistNumberMode: "start",
        playlistNumberPattern: DEFAULT_PATTERN,
        playlistName,
      },
    });
    assert.equal(e2.at(-1).path, path.join(outDir, "Test Artist - Single Song.m4a"), "single track without playlist index gets no number");

    const start = { id: "nmPlStart", title: "Start Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e3 = await runOne(downloads, start, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "start", playlistNumberPattern: DEFAULT_PATTERN, playlistName, playlistIndex: 1, playlistTotal: 3 },
    });
    assert.equal(e3.at(-1).path, path.join(outDir, "01 - Test Artist - Start Song.m4a"));

    const middle = { id: "nmPlMiddle", title: "Middle Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e4 = await runOne(downloads, middle, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "middle", playlistNumberPattern: DEFAULT_PATTERN, playlistName, playlistIndex: 2, playlistTotal: 3 },
    });
    assert.equal(e4.at(-1).path, path.join(outDir, "Test Artist - 02 - Middle Song.m4a"));

    const end = { id: "nmPlEnd", title: "End Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e5 = await runOne(downloads, end, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "end", playlistNumberPattern: DEFAULT_PATTERN, playlistName, playlistIndex: 3, playlistTotal: 3 },
    });
    assert.equal(e5.at(-1).path, path.join(outDir, "Test Artist - End Song - 03.m4a"));

    const big = { id: "nmPlBig", title: "Big List", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e6 = await runOne(downloads, big, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "start", playlistNumberPattern: DEFAULT_PATTERN, playlistName, playlistIndex: 3, playlistTotal: 120 },
    });
    assert.equal(e6.at(-1).path, path.join(outDir, "003 - Test Artist - Big List.m4a"), "100 or more tracks use three digits");

    const custom = { id: "nmPlCustom", title: "Custom Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e7 = await runOne(downloads, custom, outDir, {
      nameOptions: {
        parts: ["artist", "title"],
        playlistNumberMode: "custom",
        playlistNumberPattern: "{playlist} {number} - {title}",
        playlistName,
        playlistIndex: 3,
        playlistTotal: 120,
      },
    });
    assert.equal(e7.at(-1).path, path.join(outDir, "NCS Mix 003 - Custom Song.m4a"));

    const customNoGenre = { id: "nmPlCustomGap", title: "Missing Genre", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e8 = await runOne(downloads, customNoGenre, outDir, {
      nameOptions: {
        parts: ["artist", "title"],
        playlistNumberMode: "custom",
        playlistNumberPattern: "{number} - {genre} - {title}",
        playlistName,
        playlistIndex: 1,
        playlistTotal: 2,
      },
    });
    assert.equal(e8.at(-1).path, path.join(outDir, "01 - Missing Genre.m4a"), "empty token leaves no stray separators");
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows unsafe names, reserved names, bidi controls and trailing dots are cleaned safely", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-windows-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const unsafe = { id: "nmUnsafe", title: "Dangerous?", artist: "AC/DC: Hits?", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, unsafe, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN },
    });
    const p1 = e1.at(-1).path;
    assert.equal(p1, path.join(outDir, "AC_DC_ Hits_ - Dangerous_.m4a"));
    assert.equal(path.dirname(p1), outDir, "no path separator in the name moves the file");
    assert.equal(path.basename(p1).includes("/") || path.basename(p1).includes("\\"), false);

    const reserved = { id: "nmReserved", title: "CON", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, reserved, outDir, {
      nameOptions: { parts: ["title"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN },
    });
    assert.equal(e2.at(-1).path, path.join(outDir, "_CON.m4a"), "reserved Windows device name gets a safe prefix");

    const bidi = { id: "nmBidi", title: "Song", artist: "Bad\u202Ename", duration: 1.5, thumb: "" };
    const e3 = await runOne(downloads, bidi, outDir, {
      nameOptions: { parts: ["artist", "title"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN },
    });
    const p3 = e3.at(-1).path;
    assert.equal(p3, path.join(outDir, "Bad_name - Song.m4a"));
    assert.equal(path.basename(p3).includes("\u202E"), false);

    const dots = { id: "nmDots", title: "Trailing...", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e4 = await runOne(downloads, dots, outDir, {
      nameOptions: { parts: ["title"], playlistNumberMode: "off", playlistNumberPattern: DEFAULT_PATTERN },
    });
    assert.equal(e4.at(-1).path, path.join(outDir, "Trailing.m4a"), "trailing dots are trimmed");
    for (const p of [p1, e2.at(-1).path, p3, e4.at(-1).path]) {
      assert.equal(path.dirname(p), outDir);
      assert.equal(existsSync(p), true);
    }
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("playlist redownload collides safely and leaves the existing file untouched", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-collide-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const nameOptions = {
      parts: ["artist", "title"],
      playlistNumberMode: "start",
      playlistNumberPattern: DEFAULT_PATTERN,
      playlistName: "NCS Mix",
      playlistIndex: 1,
      playlistTotal: 2,
    };
    const track = { id: "nmRedownload", title: "Same Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, track, outDir, { nameOptions, playlistFolder: "NCS Mix" });
    assert.equal(e1.at(-1).type, "done");
    const first = e1.at(-1).path;
    assert.equal(first, path.join(outDir, "NCS Mix", "01 - Test Artist - Same Song.m4a"));
    const originalBytes = readFileSync(first);

    const e2 = await runOne(downloads, track, outDir, { nameOptions, playlistFolder: "NCS Mix" });
    assert.equal(e2.at(-1).type, "done");
    const second = e2.at(-1).path;
    assert.equal(second, path.join(outDir, "NCS Mix", "01 - Test Artist - Same Song (1).m4a"));
    assert.deepEqual(readFileSync(first), originalBytes, "existing file stays untouched");
    assert.equal(existsSync(second), true);
    assert.deepEqual(readdirSync(path.join(outDir, "NCS Mix")).sort(), [
      "01 - Test Artist - Same Song (1).m4a",
      "01 - Test Artist - Same Song.m4a",
    ]);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid naming options from IPC never throw and fall back to safe names", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-hostile-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const cases = [
      {
        id: "nmBadOne",
        title: "Hostile One",
        artist: "Test Artist",
        nameOptions: "not an object",
        expected: "Test Artist - Hostile One.m4a",
      },
      {
        id: "nmBadTwo",
        title: "Hostile Two",
        artist: "Test Artist",
        nameOptions: ["artist", "title"],
        expected: "Test Artist - Hostile Two.m4a",
      },
      {
        id: "nmBadThree",
        title: "Hostile Three",
        artist: "Test Artist",
        nameOptions: {
          parts: Array(5000).fill("junk").concat(["artist", "title", "playlist"]),
          playlistNumberMode: "start",
          playlistNumberPattern: "x".repeat(5000),
          playlistName: "Bad\nName\u0000",
          playlistIndex: 2,
          playlistTotal: 3,
        },
        // A huge parts array is rejected as a whole: the loop is capped at 64
        // items, so the valid parts hidden after 5000 junk items are ignored
        // and the safe default parts are used.
        expected: "02 - Test Artist - Hostile Three.m4a",
      },
      {
        id: "nmBadFour",
        title: "Hostile Four",
        artist: "Test Artist",
        nameOptions: { parts: ["artist", "title"], playlistNumberMode: "bogus", playlistNumberPattern: "x".repeat(5000), playlistName: "Road Trip" },
        expected: "Test Artist - Hostile Four.m4a",
      },
      {
        id: "nmBadFive",
        title: "Hostile Five",
        artist: "Test Artist",
        nameOptions: {
          parts: ["artist", "title"],
          playlistNumberMode: "custom",
          playlistNumberPattern: "{number} - {title} - ".repeat(40),
          playlistName: "Road Trip",
          playlistIndex: 1,
          playlistTotal: 2,
        },
        expectedPrefix: "01 - Hostile Five",
      },
    ];
    for (const c of cases) {
      const track = { id: c.id, title: c.title, artist: c.artist, duration: 1.5, thumb: "" };
      const events = await runOne(downloads, track, outDir, { nameOptions: c.nameOptions });
      const end = events.at(-1);
      assert.equal(end.type, "done", `${c.id} finished: ${JSON.stringify(end)}`);
      assert.equal(path.dirname(end.path), outDir, `${c.id} stays in the chosen folder`);
      assert.equal(end.path, path.join(outDir, path.basename(end.path)));
      assert.equal(/[\u0000-\u001f\u007f]/.test(path.basename(end.path)), false, `${c.id} name has no control characters`);
      if (c.expected) assert.equal(end.path, path.join(outDir, c.expected), c.id);
      if (c.expectedPrefix) {
        const base = path.basename(end.path);
        assert.equal(base.startsWith(c.expectedPrefix), true, `${c.id} long pattern truncated safely: ${base}`);
        assert.equal(base.length <= 124, true, `${c.id} stem capped at 120 chars plus extension: ${base.length}`);
      }
      assert.equal(existsSync(end.path), true);
    }
    assert.equal(downloads.queueSnapshot().length, 0);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download progress carries etaSeconds and completed rows do not", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-eta-field-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "nmEtaField", title: "Eta Field", artist: "Test Artist", duration: 1.5, thumb: "" };
    const events = await runOne(downloads, track, outDir);
    assert.equal(events.at(-1).type, "done");
    const progress = events.filter((e) => e.type === "progress" && e.stage !== "converting");
    assert.ok(progress.length >= 1, `progress events exist: ${events.map((e) => e.type).join(",")}`);
    for (const p of progress) {
      assert.equal("etaSeconds" in p, true, "every download progress event has the etaSeconds field");
      assert.equal(p.etaSeconds === null || (typeof p.etaSeconds === "number" && Number.isFinite(p.etaSeconds) && p.etaSeconds >= 0), true);
    }
    assert.equal(events.at(-1).etaSeconds, undefined, "done event does not carry an ETA");
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a slow real transfer produces a positive finite ETA from real bytes and time", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-eta-slow-"));
  const chunkSize = 512;
  const delayMs = 65;
  let offset = 0;
  const body = new ReadableStream({
    async pull(controller) {
      if (offset >= FIXTURE.length) {
        controller.close();
        return;
      }
      await new Promise((r) => setTimeout(r, delayMs));
      const end = Math.min(offset + chunkSize, FIXTURE.length);
      controller.enqueue(new Uint8Array(FIXTURE.subarray(offset, end)));
      offset = end;
    },
  });
  const restoreFetch = installFetch(
    async () =>
      new Response(body, {
        status: 200,
        headers: { "content-length": String(FIXTURE.length), "content-type": "audio/mp4" },
      })
  );
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "nmEtaSlow", title: "Slow Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const events = await runOne(downloads, track, outDir);
    assert.equal(events.at(-1).type, "done");
    const progress = events.filter((e) => e.type === "progress" && e.stage !== "converting");
    assert.ok(progress.length >= 2, `several throttled progress events: ${progress.length}`);
    assert.equal(progress[0].etaSeconds, null, "first sample has no estimate yet");
    const numeric = progress.filter((p) => typeof p.etaSeconds === "number");
    assert.ok(numeric.length >= 1, `a later progress event has a numeric ETA: ${JSON.stringify(progress.map((p) => p.etaSeconds))}`);
    for (const p of numeric) {
      assert.equal(Number.isFinite(p.etaSeconds), true);
      assert.equal(p.etaSeconds >= 0, true);
    }
    assert.ok(
      numeric.some((p) => p.etaSeconds > 0),
      `at least one real ETA is positive: ${JSON.stringify(numeric.map((p) => p.etaSeconds))}`
    );
    assert.equal(events.at(-1).path, path.join(outDir, "Test Artist - Slow Song.m4a"));
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed MP3 conversion keeps the playlist number and chosen parts on the fallback M4A", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-fallback-"));
  const restoreFetch = installFetch();
  const resources = path.join(dir, "resources");
  fakeFailingEncoder(resources);
  const restoreResources = setResourcesPath(resources);
  globalThis.__bytuneTest = testEnv(dir, { isPackaged: true });
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "nmFallback", title: "Fallback Song", artist: "Test Artist", album: "NCS Mix", duration: 1.5, thumb: "" };
    const events = await runOne(downloads, track, outDir, {
      format: "mp3",
      quality: "192",
      playlistFolder: "NCS Mix",
      nameOptions: {
        parts: ["artist", "title"],
        playlistNumberMode: "end",
        playlistNumberPattern: DEFAULT_PATTERN,
        playlistName: "NCS Mix",
        playlistIndex: 1,
        playlistTotal: 2,
      },
    });
    const types = events.map((e) => e.type);
    assert.ok(types.includes("converting"), `conversion stage announced: ${types.join(",")}`);
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    assert.equal(end.path, path.join(outDir, "NCS Mix", "Test Artist - Fallback Song - 01.m4a"));
    assert.deepEqual(readdirSync(path.join(outDir, "NCS Mix")), ["Test Artist - Fallback Song - 01.m4a"]);
    const meta = await parseFile(end.path);
    assert.equal(meta.common.title, "Fallback Song");
    assert.equal(meta.common.artist, "Test Artist");
  } finally {
    restoreResources();
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

const liveEncoder = path.join(
  ROOT,
  "vendor",
  "ffmpeg",
  `${process.platform}-${process.arch}`,
  process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"
);

test(
  "a real MP3 conversion uses the custom parts, playlist number and folder",
  { skip: !existsSync(liveEncoder) && "run node scripts/fetch-encoder.mjs first" },
  async () => {
    const downloads = await loadDownloads();
    const dir = mkdtempSync(path.join(tmpdir(), "bytune-name-mp3-"));
    const restoreFetch = installFetch();
    globalThis.__bytuneTest = testEnv(dir);
    const outDir = path.join(dir, "downloads");
    mkdirSync(outDir);
    try {
      const track = { id: "nmMp3", title: "Converted Song", artist: "Test Artist", album: "NCS Mix", duration: 1.5, thumb: "" };
      const events = await runOne(downloads, track, outDir, {
        format: "mp3",
        quality: "192",
        playlistFolder: "NCS Mix",
        nameOptions: {
          parts: ["title", "artist"],
          playlistNumberMode: "start",
          playlistNumberPattern: DEFAULT_PATTERN,
          playlistName: "NCS Mix",
          playlistIndex: 2,
          playlistTotal: 4,
        },
      });
      const types = events.map((e) => e.type);
      assert.ok(types.includes("converting"), `converting event sent: ${types.join(",")}`);
      assert.equal(events.at(-1).type, "done", `unexpected end: ${JSON.stringify(events.at(-1))}`);
      assert.equal(events.at(-1).path, path.join(outDir, "NCS Mix", "02 - Converted Song - Test Artist.mp3"));
      const convertingProgress = events.filter((e) => e.type === "progress" && e.stage === "converting");
      for (const p of convertingProgress) assert.equal(p.etaSeconds, null, "converting progress carries no download ETA");
      assert.deepEqual(readdirSync(path.join(outDir, "NCS Mix")), ["02 - Converted Song - Test Artist.mp3"]);
      const meta = await parseFile(events.at(-1).path);
      assert.match(String(meta.format.codec), /MPEG|MP3/i);
      assert.equal(meta.common.title, "Converted Song");
      assert.equal(meta.common.artist, "Test Artist");
      assert.equal(meta.common.album, "NCS Mix");
      assert.equal(downloads.queueSnapshot().length, 0);
    } finally {
      delete globalThis.__bytuneTest;
      restoreFetch();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
