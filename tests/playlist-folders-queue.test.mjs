/**
 * Playlist download folder queue tests: the real download queue
 * (electron/downloads.ts) with its stream resolver, artwork helper and
 * Electron app stubbed, a fake fetch for googlevideo, and real tag writers.
 * Covers folder name safety, folder reuse, folder collisions, M4A and MP3
 * downloads inside the playlist folder, fallback inside it, and flat single
 * track downloads.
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
  realpathSync,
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
  const outfile = path.resolve(`.test-build/playlist-folders-queue-${process.pid}.cjs`);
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

test("ensurePlaylistFolder cleans names, reuses folders and never escapes the download folder", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-folders-"));
  try {
    const base = path.join(dir, "downloads");
    assert.equal(await downloads.ensurePlaylistFolder(base, "Road Trip: 2026."), path.join(base, "Road Trip 2026"));
    assert.equal(lstatSync(path.join(base, "Road Trip 2026")).isDirectory(), true);
    assert.equal(
      await downloads.ensurePlaylistFolder(base, "Road Trip 2026"),
      path.join(base, "Road Trip 2026"),
      "same playlist reuses its folder"
    );
    assert.deepEqual(readdirSync(base), ["Road Trip 2026"], "no second folder for the same playlist");

    assert.equal(await downloads.ensurePlaylistFolder(base, "Chill/Evening"), path.join(base, "Chill Evening"));
    assert.equal(await downloads.ensurePlaylistFolder(base, "Chill\\Evening"), path.join(base, "Chill Evening"));
    assert.equal(await downloads.ensurePlaylistFolder(base, "   "), path.join(base, "Playlist"), "empty names get the fallback");
    assert.equal(await downloads.ensurePlaylistFolder(base, ".."), path.join(base, "Playlist"));
    assert.equal(await downloads.ensurePlaylistFolder(base, "CON"), path.join(base, "_CON"), "reserved Windows names are padded");

    for (const hostile of ["../../evil", "..\\..\\evil", "a/b:c*?", "Trailing.  "]) {
      const out = await downloads.ensurePlaylistFolder(base, hostile);
      assert.equal(path.dirname(out), path.resolve(base), `${hostile} stays one level inside the base`);
      assert.equal(path.resolve(out).startsWith(path.resolve(base) + path.sep), true);
      assert.equal(realpathSync(path.dirname(out)), realpathSync(base));
    }
    assert.equal(readdirSync(base).includes("evil"), true);

    // A file occupying the folder name is left untouched and a suffixed folder is used.
    writeFileSync(path.join(base, "Taken"), "keep me");
    assert.equal(await downloads.ensurePlaylistFolder(base, "Taken"), path.join(base, "Taken (2)"));
    assert.equal(fs.readFileSync(path.join(base, "Taken"), "utf8"), "keep me");
    assert.equal(await downloads.ensurePlaylistFolder(base, "Taken"), path.join(base, "Taken (2)"), "reuses the suffixed folder");

    // Concurrent calls for one playlist converge on one folder.
    const raced = await Promise.all([1, 2, 3].map(() => downloads.ensurePlaylistFolder(base, "Racing")));
    assert.deepEqual(new Set(raced), new Set([path.join(base, "Racing")]));
    assert.equal(readdirSync(base).filter((n) => n.startsWith("Racing")).length, 1);

    // A symlink with the folder name is never followed.
    const outside = path.join(dir, "outside");
    mkdirSync(outside);
    try {
      symlinkSync(outside, path.join(base, "Link"), "dir");
    } catch {
      // Symlinks may need extra rights on some systems; the rest of the test still stands.
    }
    if (lstatSync(path.join(base, "Link"), { throwIfNoEntry: false })?.isSymbolicLink()) {
      const chosen = await downloads.ensurePlaylistFolder(base, "Link");
      assert.equal(chosen, path.join(base, "Link (2)"));
      assert.deepEqual(readdirSync(outside), [], "nothing is written through the symlink");
    }

    const track = { id: "pfInvalid", title: "Song", artist: "Artist", duration: 10, thumb: "" };
    assert.throws(
      () => downloads.enqueueDownload(track, base, undefined, false, "m4a", "192", 42),
      /Invalid playlist folder/
    );
    assert.deepEqual(downloads.queueSnapshot(), [], "nothing was queued by the rejected call");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M4A playlist downloads write into the playlist folder with collision numbering inside it", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-m4a-"));
  const restoreFetch = installFetch();
  globalThis.__bytuneTest = {
    isPackaged: false,
    appPath: ROOT,
    tmpDir: dir,
    resolveStream: async () => ({ url: "https://gv.invalid/m4a", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
  };
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const first = { id: "pfM4aOne", title: "Same Song", artist: "Test Artist", album: "Trip", duration: 1.5, thumb: "" };
    const events1 = await waitForTerminal(downloads, first.id, () =>
      downloads.enqueueDownload(first, outDir, undefined, false, "m4a", "192", "Road Trip: 2026.")
    );
    assert.equal(events1.at(-1).type, "done");
    const folder = path.join(outDir, "Road Trip 2026");
    assert.equal(events1.at(-1).path, path.join(folder, "Test Artist - Same Song.m4a"));
    assert.equal(existsSync(events1.at(-1).path), true);
    assert.deepEqual(readdirSync(outDir), ["Road Trip 2026"]);
    const meta = await parseFile(events1.at(-1).path);
    assert.equal(meta.common.title, "Same Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Trip");

    const second = { ...first, id: "pfM4aTwo" };
    const events2 = await waitForTerminal(downloads, second.id, () =>
      downloads.enqueueDownload(second, outDir, undefined, false, "m4a", "192", "Road Trip: 2026")
    );
    assert.equal(
      events2.at(-1).path,
      path.join(folder, "Test Artist - Same Song (1).m4a"),
      "collision numbering works inside the playlist folder"
    );
    assert.deepEqual(readdirSync(folder).sort(), ["Test Artist - Same Song (1).m4a", "Test Artist - Same Song.m4a"]);

    const single = { id: "pfM4aFlat", title: "Flat Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const events3 = await waitForTerminal(downloads, single.id, () =>
      downloads.enqueueDownload(single, outDir, undefined, false, "m4a", "192")
    );
    assert.equal(events3.at(-1).path, path.join(outDir, "Test Artist - Flat Song.m4a"), "single track downloads stay flat");

    const other = { id: "pfM4aOther", title: "Other Song", artist: "Test Artist", duration: 1.5, thumb: "" };
    const events4 = await waitForTerminal(downloads, other.id, () =>
      downloads.enqueueDownload(other, outDir, undefined, false, "m4a", "192", "Chill Mix")
    );
    assert.equal(events4.at(-1).path, path.join(outDir, "Chill Mix", "Test Artist - Other Song.m4a"));
    assert.equal(readdirSync(outDir).includes("Chill Mix"), true);
    assert.equal(downloads.queueSnapshot().length, 0);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 conversion failure keeps the tagged M4A inside the playlist folder", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-fallback-"));
  const restoreFetch = installFetch();
  const resources = path.join(dir, "resources");
  fakeFailingEncoder(resources);
  const restoreResources = setResourcesPath(resources);
  globalThis.__bytuneTest = {
    isPackaged: true,
    appPath: ROOT,
    tmpDir: dir,
    resolveStream: async () => ({ url: "https://gv.invalid/fallback", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
  };
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "pfFallback", title: "Fallback Song", artist: "Test Artist", album: "Trip", duration: 1.5, thumb: "" };
    const events = await waitForTerminal(downloads, track.id, () =>
      downloads.enqueueDownload(track, outDir, undefined, false, "mp3", "192", "Road Trip: 2026.")
    );
    const types = events.map((e) => e.type);
    assert.ok(types.includes("converting"), `conversion stage announced: ${types.join(",")}`);
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    const folder = path.join(outDir, "Road Trip 2026");
    assert.equal(end.path, path.join(folder, "Test Artist - Fallback Song.m4a"));
    assert.deepEqual(readdirSync(outDir), ["Road Trip 2026"], "no temp files left in the download folder");
    assert.deepEqual(readdirSync(folder), ["Test Artist - Fallback Song.m4a"], "no temp part or mp3 left in the playlist folder");
    const meta = await parseFile(end.path);
    assert.equal(meta.common.title, "Fallback Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Trip");
  } finally {
    restoreResources();
    restoreFetch();
    delete globalThis.__bytuneTest;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("export compatible downloads keep the chosen download folder and add a Music/ByTune copy", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-export-"));
  const restoreFetch = installFetch();
  const musicDir = path.join(dir, "music-root");
  const downloadsDir = path.join(dir, "downloads-root");
  const chosen = path.join(dir, "chosen-downloads");
  mkdirSync(chosen, { recursive: true });
  globalThis.__bytuneTest = {
    isPackaged: false,
    appPath: ROOT,
    tmpDir: dir,
    musicDir,
    downloadsDir,
    resolveStream: async () => ({ url: "https://gv.invalid/export", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
  };
  const exportBase = path.join(musicDir, "ByTune");
  try {
    const m4a = { id: "pfExportM4a", title: "Export M4A", artist: "Test Artist", album: "Trip", duration: 1.5, thumb: "" };
    const e1 = await waitForTerminal(downloads, m4a.id, () =>
      downloads.enqueueDownload(m4a, chosen, undefined, true, "m4a", "192", "Road Trip: 2026.")
    );
    assert.equal(e1.at(-1).type, "done");
    const primaryFolder = path.join(chosen, "Road Trip 2026");
    const exportFolder = path.join(exportBase, "Road Trip 2026");
    assert.equal(e1.at(-1).path, path.join(primaryFolder, "Test Artist - Export M4A.m4a"), "primary stays in the chosen playlist folder");
    assert.deepEqual(readdirSync(chosen), ["Road Trip 2026"], "playlist folder is created in the chosen folder");
    const primaryMeta = await parseFile(e1.at(-1).path);
    assert.equal(primaryMeta.common.title, "Export M4A");
    assert.equal(existsSync(path.join(exportFolder, "Test Artist - Export M4A.m4a")), true, "copy saved in the Music/ByTune playlist folder");
    assert.deepEqual(readdirSync(exportFolder), ["Test Artist - Export M4A.m4a"], "no temp files left in the export folder");
    const exportMeta = await parseFile(path.join(exportFolder, "Test Artist - Export M4A.m4a"));
    assert.equal(exportMeta.common.album, "Trip");

    const again = { ...m4a, id: "pfExportM4aTwo" };
    const e2 = await waitForTerminal(downloads, again.id, () =>
      downloads.enqueueDownload(again, chosen, undefined, true, "m4a", "192", "Road Trip: 2026.")
    );
    assert.equal(e2.at(-1).path, path.join(primaryFolder, "Test Artist - Export M4A (1).m4a"));
    assert.deepEqual(readdirSync(primaryFolder).sort(), ["Test Artist - Export M4A (1).m4a", "Test Artist - Export M4A.m4a"]);
    assert.deepEqual(readdirSync(exportFolder).sort(), ["Test Artist - Export M4A (1).m4a", "Test Artist - Export M4A.m4a"]);

    const single = { id: "pfExportFlat", title: "Flat Export", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e3 = await waitForTerminal(downloads, single.id, () =>
      downloads.enqueueDownload(single, chosen, undefined, true, "m4a", "192")
    );
    assert.equal(e3.at(-1).path, path.join(chosen, "Test Artist - Flat Export.m4a"));
    assert.equal(existsSync(path.join(chosen, "Test Artist - Flat Export.m4a")), true);
    assert.equal(existsSync(path.join(exportBase, "Test Artist - Flat Export.m4a")), true, "single export copy is flat");

    const off = { id: "pfExportOff", title: "No Export", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e4 = await waitForTerminal(downloads, off.id, () =>
      downloads.enqueueDownload(off, chosen, undefined, false, "m4a", "192", "No Copy")
    );
    assert.equal(e4.at(-1).path, path.join(chosen, "No Copy", "Test Artist - No Export.m4a"));
    assert.equal(existsSync(path.join(exportBase, "No Copy", "Test Artist - No Export.m4a")), false);

    const dflt = { id: "pfExportDefault", title: "Default Folder", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e5 = await waitForTerminal(downloads, dflt.id, () =>
      downloads.enqueueDownload(dflt, undefined, undefined, true, "m4a", "192", "Default Mix")
    );
    assert.equal(
      e5.at(-1).path,
      path.join(downloadsDir, "ByTune", "Default Mix", "Test Artist - Default Folder.m4a"),
      "without a custom folder the primary file uses the default downloads folder"
    );
    assert.equal(existsSync(path.join(exportBase, "Default Mix", "Test Artist - Default Folder.m4a")), true);

    const same = { id: "pfExportSame", title: "Same Folder", artist: "Test Artist", duration: 1.5, thumb: "" };
    const e6 = await waitForTerminal(downloads, same.id, () =>
      downloads.enqueueDownload(same, exportBase, undefined, true, "m4a", "192", "Same Mix")
    );
    assert.equal(e6.at(-1).path, path.join(exportBase, "Same Mix", "Test Artist - Same Folder.m4a"));
    assert.deepEqual(readdirSync(path.join(exportBase, "Same Mix")), ["Test Artist - Same Folder.m4a"], "no duplicate copy when chosen folder is the export folder");
    assert.equal(downloads.queueSnapshot().length, 0);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 fallback with export compatible downloads keeps the playlist folder in both folders", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-export-fallback-"));
  const restoreFetch = installFetch();
  const resources = path.join(dir, "resources");
  fakeFailingEncoder(resources);
  const restoreResources = setResourcesPath(resources);
  const musicDir = path.join(dir, "music-root");
  const chosen = path.join(dir, "chosen-downloads");
  mkdirSync(chosen, { recursive: true });
  globalThis.__bytuneTest = {
    isPackaged: true,
    appPath: ROOT,
    tmpDir: dir,
    musicDir,
    resolveStream: async () => ({ url: "https://gv.invalid/export-fallback", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
  };
  try {
    const track = { id: "pfExportFallback", title: "Fallback Export", artist: "Test Artist", album: "Trip", duration: 1.5, thumb: "" };
    const events = await waitForTerminal(downloads, track.id, () =>
      downloads.enqueueDownload(track, chosen, undefined, true, "mp3", "192", "Road Trip: 2026.")
    );
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    const primaryFolder = path.join(chosen, "Road Trip 2026");
    const exportFolder = path.join(musicDir, "ByTune", "Road Trip 2026");
    assert.equal(end.path, path.join(primaryFolder, "Test Artist - Fallback Export.m4a"));
    assert.deepEqual(readdirSync(chosen), ["Road Trip 2026"]);
    assert.deepEqual(readdirSync(primaryFolder), ["Test Artist - Fallback Export.m4a"], "no temp files left in the chosen playlist folder");
    assert.deepEqual(readdirSync(exportFolder), ["Test Artist - Fallback Export.m4a"], "the fallback M4A is copied into the export playlist folder");
    const primaryMeta = await parseFile(end.path);
    assert.equal(primaryMeta.common.title, "Fallback Export");
    const exportMeta = await parseFile(path.join(exportFolder, "Test Artist - Fallback Export.m4a"));
    assert.equal(exportMeta.common.album, "Trip");
  } finally {
    restoreResources();
    restoreFetch();
    delete globalThis.__bytuneTest;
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
  "a real MP3 conversion writes a tagged MP3 inside the playlist folder",
  { skip: !existsSync(liveEncoder) && "run node scripts/fetch-encoder.mjs first" },
  async () => {
    const downloads = await loadDownloads();
    const dir = mkdtempSync(path.join(tmpdir(), "bytune-pf-mp3-"));
    const restoreFetch = installFetch();
    globalThis.__bytuneTest = {
      isPackaged: false,
      appPath: ROOT,
      tmpDir: dir,
      resolveStream: async () => ({ url: "https://gv.invalid/mp3", mime: "audio/mp4", lufs: null, itag: 141, clen: FIXTURE.length }),
    };
    const outDir = path.join(dir, "downloads");
    mkdirSync(outDir);
    try {
      const track = {
        id: "pfMp3Live",
        title: "MP3 In Folder",
        artist: "Test Artist",
        album: "Trip",
        trackNumber: 2,
        year: "2024",
        duration: 1.5,
        thumb: "",
      };
      const events = await waitForTerminal(downloads, track.id, () =>
        downloads.enqueueDownload(track, outDir, undefined, true, "mp3", "192", "Road Trip: 2026.")
      );
      const types = events.map((e) => e.type);
      assert.ok(types.includes("converting"), `converting event sent: ${types.join(",")}`);
      assert.equal(events.at(-1).type, "done", `unexpected end: ${JSON.stringify(events.at(-1))}`);
      const folder = path.join(outDir, "Road Trip 2026");
      const dest = events.at(-1).path;
      assert.equal(dest, path.join(folder, "Test Artist - MP3 In Folder.mp3"));
      assert.deepEqual(readdirSync(outDir), ["Road Trip 2026"]);
      assert.deepEqual(readdirSync(folder), ["Test Artist - MP3 In Folder.mp3"], "source part and temp mp3 are cleaned up");
      const exportFolder = path.join(dir, "ByTune", "Road Trip 2026");
      const exportDest = path.join(exportFolder, "Test Artist - MP3 In Folder.mp3");
      assert.equal(existsSync(exportDest), true, "the MP3 is also copied into Music/ByTune");
      assert.deepEqual(readdirSync(exportFolder), ["Test Artist - MP3 In Folder.mp3"], "no temp files left in the export folder");
      const meta = await parseFile(dest);
      assert.match(String(meta.format.codec), /MPEG|MP3/i);
      assert.equal(meta.format.bitrate, 192000);
      assert.equal(meta.common.title, "MP3 In Folder");
      assert.equal(meta.common.artist, "Test Artist");
      assert.equal(meta.common.album, "Trip");
      assert.equal(meta.common.track.no, 2);
      assert.equal(meta.common.year, 2024);
      assert.equal(downloads.queueSnapshot().length, 0);
    } finally {
      delete globalThis.__bytuneTest;
      restoreFetch();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
