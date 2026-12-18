/**
 * Download grouping queue tests: the real download queue (electron/downloads.ts)
 * with its stream resolver, artwork helper and Electron app stubbed, a fake
 * fetch for the media bytes, and real tag writers. Covers off by default,
 * artist, genre, album and playlist folders, Unknown buckets, nesting with
 * playlist folders, export copies, collisions, safe folder creation and
 * metadata tags read back from real M4A and MP3 files.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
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

async function loadDownloads() {
  const outfile = path.resolve(`.test-build/download-grouping-queue-${process.pid}.cjs`);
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

function installFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(FIXTURE, { status: 200, headers: { "content-length": String(FIXTURE.length), "content-type": "audio/mp4" } });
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
    resolveStream: async () => ({ url: "https://gv.invalid/grouping", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
    ...extra,
  };
}

async function runOne(downloads, track, dir, opts = {}) {
  const {
    format = "m4a",
    quality = "192",
    playlistFolder,
    nameOptions,
    exportCompat = false,
    downloadGrouping,
  } = opts;
  return waitForTerminal(downloads, track.id, () =>
    downloads.enqueueDownload(
      track,
      dir,
      undefined,
      exportCompat,
      format,
      quality,
      playlistFolder,
      nameOptions,
      downloadGrouping
    )
  );
}

test("grouping off keeps flat and playlist folder behavior, and bad grouping values are rejected", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-off-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const flat = { id: "grpOffFlat", title: "Flat Song", artist: "Test Artist", genre: "Trap", album: "Trip", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, flat, outDir);
    assert.equal(e1.at(-1).type, "done");
    assert.equal(e1.at(-1).path, path.join(outDir, "Test Artist - Flat Song.m4a"));

    const playlist = { ...flat, id: "grpOffPlaylist", title: "Playlist Song" };
    const e2 = await runOne(downloads, playlist, outDir, { playlistFolder: "Road Trip Mix" });
    assert.equal(e2.at(-1).path, path.join(outDir, "Road Trip Mix", "Test Artist - Playlist Song.m4a"));

    assert.throws(
      () => downloads.enqueueDownload(flat, outDir, undefined, false, "m4a", "192", undefined, undefined, "folder"),
      /Invalid download grouping/
    );
    assert.throws(
      () => downloads.enqueueDownload(flat, outDir, undefined, false, "m4a", "192", undefined, undefined, 42),
      /Invalid download grouping/
    );
    assert.throws(
      () => downloads.enqueueDownload(flat, outDir, undefined, false, "m4a", "192", undefined, undefined, "../../escape"),
      /Invalid download grouping/
    );
    assert.equal(downloads.queueSnapshot().length, 0);
    assert.deepEqual(downloads.queueSnapshot(), [], "rejected calls queue nothing");
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artist, genre, album and playlist grouping use safe folders and clear Unknown buckets", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-modes-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const artistTrack = { id: "grpArtist", title: "Cradles", artist: "Sub: Urban?", genre: "Electronic", album: "NCS", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, artistTrack, outDir, { downloadGrouping: "artist" });
    assert.equal(e1.at(-1).path, path.join(outDir, "Sub Urban", "Sub_ Urban_ - Cradles.m4a"), "artist folder and file name are cleaned");

    const noArtist = { id: "grpNoArtist", title: "No Artist", artist: "", duration: 1.5, thumb: "" };
    assert.throws(() => downloads.validateDownloadTrack(noArtist), /Invalid download track/, "artist is required for IPC tracks");

    const genreTrack = { id: "grpGenre", title: "Heroes Tonight", artist: "Janji", genre: "Progressive House", album: "NCS", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, genreTrack, outDir, { downloadGrouping: "genre" });
    assert.equal(e2.at(-1).path, path.join(outDir, "Progressive House", "Janji - Heroes Tonight.m4a"));

    const noGenre = { id: "grpNoGenre", title: "No Genre", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e3 = await runOne(downloads, noGenre, outDir, { downloadGrouping: "genre" });
    assert.equal(e3.at(-1).path, path.join(outDir, "Unknown genre", "Test Artist - No Genre.m4a"));

    const albumTrack = { id: "grpAlbum", title: "Mortals", artist: "Warriyo", genre: "Trap", album: "NCS: Release?", duration: 1.5, thumb: "" };
    const e4 = await runOne(downloads, albumTrack, outDir, { downloadGrouping: "album" });
    assert.equal(e4.at(-1).path, path.join(outDir, "NCS Release", "Warriyo - Mortals.m4a"), "album folder is cleaned");

    const noAlbum = { id: "grpNoAlbum", title: "No Album", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e5 = await runOne(downloads, noAlbum, outDir, { downloadGrouping: "album" });
    assert.equal(e5.at(-1).path, path.join(outDir, "Unknown album", "Test Artist - No Album.m4a"));

    const playlistTrack = { id: "grpPlaylist", title: "Fearless", artist: "Lost Sky", album: "NCS", genre: "Dance & EDM", duration: 1.5, thumb: "" };
    const e6 = await runOne(downloads, playlistTrack, outDir, {
      downloadGrouping: "playlist",
      nameOptions: { playlistName: "NCS: Mix?" },
    });
    assert.equal(e6.at(-1).path, path.join(outDir, "NCS Mix", "Lost Sky - Fearless.m4a"), "playlist folder is cleaned");

    const noPlaylist = { id: "grpNoPlaylist", title: "Single", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e7 = await runOne(downloads, noPlaylist, outDir, { downloadGrouping: "playlist" });
    assert.equal(e7.at(-1).path, path.join(outDir, "Unknown playlist", "Test Artist - Single.m4a"));
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("playlist folders nest outside artist grouping while playlist grouping creates one folder", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-nest-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "grpNestArtist", title: "Nested", artist: "Sub Urban", genre: "Electronic", album: "NCS", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, track, outDir, {
      playlistFolder: "NCS Mix",
      downloadGrouping: "artist",
      nameOptions: { playlistName: "NCS Mix" },
    });
    assert.equal(e1.at(-1).path, path.join(outDir, "NCS Mix", "Sub Urban", "Sub Urban - Nested.m4a"));
    assert.deepEqual(readdirSync(outDir), ["NCS Mix"]);
    assert.deepEqual(readdirSync(path.join(outDir, "NCS Mix")), ["Sub Urban"]);

    const playlistTrack = { ...track, id: "grpNestPlaylist", title: "One Folder" };
    const e2 = await runOne(downloads, playlistTrack, outDir, {
      playlistFolder: "NCS Mix",
      downloadGrouping: "playlist",
      nameOptions: { playlistName: "NCS Mix" },
    });
    assert.equal(e2.at(-1).path, path.join(outDir, "NCS Mix", "Sub Urban - One Folder.m4a"), "playlist grouping does not double nest");
    assert.deepEqual(readdirSync(path.join(outDir, "NCS Mix")).sort(), ["Sub Urban", "Sub Urban - One Folder.m4a"]);

    const legacyPlaylist = { ...track, id: "grpNestLegacy", title: "Legacy Folder" };
    const e3 = await runOne(downloads, legacyPlaylist, outDir, {
      playlistFolder: "Legacy Playlist",
      downloadGrouping: "playlist",
    });
    assert.equal(
      e3.at(-1).path,
      path.join(outDir, "Legacy Playlist", "Sub Urban - Legacy Folder.m4a"),
      "playlist grouping falls back to the sanitized playlist folder argument"
    );
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grouping applies to export copies, collisions, folder reuse and file or symlink safety", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-safe-"));
  const restoreFetch = installFetch();
  const musicDir = path.join(dir, "music-root");
  const chosen = path.join(dir, "chosen-downloads");
  mkdirSync(chosen, { recursive: true });
  globalThis.__bytuneTest = testEnv(dir, { musicDir });
  const exportBase = path.join(musicDir, "ByTune");
  try {
    const first = { id: "grpExportOne", title: "Exported", artist: "Reuse Artist", genre: "Trap", album: "Trip", duration: 1.5, thumb: "" };
    mkdirSync(path.join(chosen, "Reuse Artist"));
    const e1 = await runOne(downloads, first, chosen, { downloadGrouping: "artist", exportCompat: true });
    assert.equal(e1.at(-1).type, "done");
    assert.equal(e1.at(-1).path, path.join(chosen, "Reuse Artist", "Reuse Artist - Exported.m4a"), "existing folder is reused");
    assert.deepEqual(readdirSync(chosen), ["Reuse Artist"], "no numbered folder when an ordinary folder exists");
    assert.equal(existsSync(path.join(exportBase, "Reuse Artist", "Reuse Artist - Exported.m4a")), true, "export copy uses the same group folder");
    const exportMeta = await parseFile(path.join(exportBase, "Reuse Artist", "Reuse Artist - Exported.m4a"));
    assert.equal(exportMeta.common.album, "Trip");
    assert.equal(exportMeta.common.genre?.includes("Trap"), true);

    const second = { ...first, id: "grpExportTwo", title: "Exported" };
    const e2 = await runOne(downloads, second, chosen, { downloadGrouping: "artist", exportCompat: true });
    assert.equal(e2.at(-1).path, path.join(chosen, "Reuse Artist", "Reuse Artist - Exported (1).m4a"), "collision numbers inside the group folder");
    assert.equal(existsSync(path.join(exportBase, "Reuse Artist", "Reuse Artist - Exported (1).m4a")), true);

    writeFileSync(path.join(chosen, "Blocked Artist"), "keep me");
    const blocked = { id: "grpBlocked", title: "Blocked Folder", artist: "Blocked Artist", genre: "Electronic", album: "Trip", duration: 1.5, thumb: "" };
    const e3 = await runOne(downloads, blocked, chosen, { downloadGrouping: "artist" });
    assert.equal(e3.at(-1).path, path.join(chosen, "Blocked Artist (2)", "Blocked Artist - Blocked Folder.m4a"));
    assert.equal(readFileSync(path.join(chosen, "Blocked Artist"), "utf8"), "keep me", "file occupying the folder name is untouched");

    const outside = path.join(dir, "outside");
    mkdirSync(outside);
    try {
      symlinkSync(outside, path.join(chosen, "Linked Artist"), "dir");
    } catch {
      // Symlinks may need extra rights on some systems; the rest of the test still stands.
    }
    if (lstatSync(path.join(chosen, "Linked Artist"), { throwIfNoEntry: false })?.isSymbolicLink()) {
      const linked = { ...blocked, id: "grpLinked", title: "Linked Folder", artist: "Linked Artist" };
      const e4 = await runOne(downloads, linked, chosen, { downloadGrouping: "artist" });
      assert.equal(e4.at(-1).path, path.join(chosen, "Linked Artist (2)", "Linked Artist - Linked Folder.m4a"));
      assert.deepEqual(readdirSync(outside), [], "nothing is written through the symlink");
    }
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grouped M4A files carry artist, album and genre tags, and missing genre stays empty", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-tags-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = testEnv(dir);
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const tagged = { id: "grpTagsFull", title: "Tagged Song", artist: "Sub Urban", album: "NCS", genre: "Electronic", trackNumber: 2, year: "2024", duration: 1.5, thumb: "" };
    const e1 = await runOne(downloads, tagged, outDir, { downloadGrouping: "genre" });
    assert.equal(e1.at(-1).type, "done");
    const meta1 = await parseFile(e1.at(-1).path);
    assert.equal(meta1.common.title, "Tagged Song");
    assert.equal(meta1.common.artist, "Sub Urban");
    assert.equal(meta1.common.album, "NCS");
    assert.equal(meta1.common.genre?.includes("Electronic"), true);

    const missing = { id: "grpTagsMissing", title: "No Genre Song", artist: "Test Artist", album: "Trip", duration: 1.5, thumb: "" };
    const e2 = await runOne(downloads, missing, outDir, { downloadGrouping: "album" });
    const meta2 = await parseFile(e2.at(-1).path);
    assert.equal(meta2.common.artist, "Test Artist");
    assert.equal(meta2.common.album, "Trip");
    assert.equal(meta2.common.genre, undefined, "no invented genre tag when the track has none");
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 fallback keeps grouped folders and genre tags", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-fallback-"));
  const restoreFetch = installFetch();
  const resources = path.join(dir, "resources");
  fakeFailingEncoder(resources);
  const restoreResources = setResourcesPath(resources);
  globalThis.__bytuneTest = testEnv(dir, { isPackaged: true });
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "grpFallback", title: "Fallback Song", artist: "Janji", album: "NCS", genre: "Progressive House", duration: 1.5, thumb: "" };
    const events = await runOne(downloads, track, outDir, { format: "mp3", quality: "192", downloadGrouping: "artist" });
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    assert.equal(end.path, path.join(outDir, "Janji", "Janji - Fallback Song.m4a"));
    assert.deepEqual(readdirSync(path.join(outDir, "Janji")), ["Janji - Fallback Song.m4a"]);
    const meta = await parseFile(end.path);
    assert.equal(meta.common.artist, "Janji");
    assert.equal(meta.common.album, "NCS");
    assert.equal(meta.common.genre?.includes("Progressive House"), true);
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
  "real MP3 conversion keeps grouped folders and genre tags",
  { skip: !existsSync(liveEncoder) && "run node scripts/fetch-encoder.mjs first" },
  async () => {
    const downloads = await loadDownloads();
    const dir = mkdtempSync(path.join(tmpdir(), "bytune-group-mp3-"));
    const restoreFetch = installFetch();
    globalThis.__bytuneTest = testEnv(dir, {
      resolveStream: async () => ({ url: "https://gv.invalid/group-mp3", mime: "audio/mp4", lufs: null, itag: 141, clen: FIXTURE.length }),
    });
    const outDir = path.join(dir, "downloads");
    mkdirSync(outDir);
    try {
      const track = { id: "grpMp3", title: "MP3 Song", artist: "Warriyo", album: "NCS", genre: "Trap", trackNumber: 4, year: "2024", duration: 1.5, thumb: "" };
      const events = await runOne(downloads, track, outDir, { format: "mp3", quality: "192", downloadGrouping: "genre" });
      const end = events.at(-1);
      assert.equal(end.type, "done", `unexpected end: ${JSON.stringify(end)}`);
      assert.equal(end.path, path.join(outDir, "Trap", "Warriyo - MP3 Song.mp3"));
      assert.deepEqual(readdirSync(path.join(outDir, "Trap")), ["Warriyo - MP3 Song.mp3"]);
      const meta = await parseFile(end.path);
      assert.equal(meta.common.title, "MP3 Song");
      assert.equal(meta.common.artist, "Warriyo");
      assert.equal(meta.common.album, "NCS");
      assert.equal(meta.common.genre?.includes("Trap"), true);
      assert.equal(meta.common.track.no, 4);
    } finally {
      delete globalThis.__bytuneTest;
      restoreFetch();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
