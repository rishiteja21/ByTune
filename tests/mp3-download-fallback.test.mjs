/**
 * MP3 download pipeline tests: the real download queue (electron/downloads.ts)
 * with its stream resolver, artwork helper and Electron app stubbed, a fake
 * fetch for googlevideo, and real tag writers. A fake failing encoder exercises
 * the keep-the-original-M4A fallback end to end; when a bundled encoder is
 * present (node scripts/fetch-encoder.mjs), a full MP3 download is verified
 * with music-metadata too.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
  const outfile = path.resolve(`.test-build/downloads-pipeline-${process.pid}.cjs`);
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
                  "module.exports = { app: { get isPackaged() { return globalThis.__bytuneTest?.isPackaged === true; }, getAppPath: () => globalThis.__bytuneTest?.appPath ?? '', getPath: () => globalThis.__bytuneTest?.tmpDir ?? '' } };",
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
    // node.exe rejects the ffmpeg arguments as a missing script and exits nonzero.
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

test("validateDownloadTrack and enqueueDownload reject hostile or unknown values", async () => {
  const downloads = await loadDownloads();
  for (const bad of [null, undefined, 42, "text", [], {}, { id: "../evil", title: "T", artist: "A" }, { id: "a/b", title: "T", artist: "A" }, { id: "ok", title: "", artist: "A" }, { id: "ok", title: "T", artist: 5 }]) {
    assert.throws(() => downloads.validateDownloadTrack(bad), /Invalid download track/, JSON.stringify(bad));
  }
  const clean = downloads.validateDownloadTrack({
    id: "dQw4w9WgXcQ",
    title: "T".repeat(900),
    artist: "Artist",
    album: "  ",
    trackNumber: 1000,
    year: "20x4",
    duration: -5,
    thumb: "javascript:alert(1)",
    extra: "ignored",
  });
  assert.deepEqual(Object.keys(clean).sort(), ["artist", "duration", "id", "thumb", "title"]);
  assert.equal(clean.title.length, 500);
  assert.equal(clean.artist, "Artist");
  assert.equal(clean.album, undefined);
  assert.equal(clean.trackNumber, undefined);
  assert.equal(clean.year, undefined);
  assert.equal(clean.duration, 0);
  assert.equal(clean.thumb, "");

  const tagged = downloads.validateDownloadTrack({
    id: "dQw4w9WgXcQ",
    title: "Song",
    artist: "Artist",
    album: "Album",
    trackNumber: 4,
    year: "2021",
    duration: 200,
    thumb: "https://i.ytimg.com/vi/x/hqdefault.jpg",
  });
  assert.equal(tagged.album, "Album");
  assert.equal(tagged.trackNumber, 4);
  assert.equal(tagged.year, "2021");
  assert.equal(tagged.duration, 200);
  assert.match(tagged.thumb, /^https:/);

  const dir = mkdtempSync(path.join(tmpdir(), "bytune-dl-invalid-"));
  try {
    const track = { id: "dQw4w9WgXcQ", title: "Song", artist: "Artist", duration: 10, thumb: "" };
    assert.throws(() => downloads.enqueueDownload(track, dir, undefined, false, "wav", "192"), /Invalid download format/);
    assert.throws(() => downloads.enqueueDownload(track, dir, undefined, false, "m4a", "v9"), /Invalid MP3 quality/);
    for (const badGain of [-13, 13, 1.5, "6", null, NaN]) {
      assert.throws(
        () => downloads.enqueueDownload(track, dir, undefined, false, "mp3", "192", undefined, undefined, undefined, badGain),
        /Invalid download gain/,
        `rejects gain ${String(badGain)}`
      );
    }
    assert.throws(() => downloads.enqueueDownload({ ...track, id: "../x" }, dir), /Invalid download track/);
    assert.deepEqual(downloads.queueSnapshot(), [], "nothing was queued by the rejected calls");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveOriginalDownload keeps the original M4A tagged, with collision-safe names", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-dl-fallback-unit-"));
  try {
    const track = { id: "dQw4w9WgXcQ", title: "Fallback Song", artist: "Test Artist", album: "Test Album", duration: 1.5, thumb: "" };
    const firstPart = path.join(dir, ".bytune-one.part");
    copyFileSync(path.join(ROOT, "tests/fixtures/m4a/dash.m4a"), firstPart);
    const first = await downloads.saveOriginalDownload(dir, track, firstPart, ".m4a");
    assert.equal(path.basename(first), "Test Artist - Fallback Song.m4a");
    assert.equal(existsSync(firstPart), false, "the part file became the final file");
    const meta = await parseFile(first);
    assert.equal(meta.common.title, "Fallback Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Test Album");
    assert.match(String(meta.format.codec), /AAC|MP4/i);

    const secondPart = path.join(dir, ".bytune-two.part");
    copyFileSync(path.join(ROOT, "tests/fixtures/m4a/dash.m4a"), secondPart);
    const second = await downloads.saveOriginalDownload(dir, track, secondPart, ".m4a");
    assert.equal(path.basename(second), "Test Artist - Fallback Song (1).m4a", "same name never overwrites");

    const webmPart = path.join(dir, ".bytune-three.part");
    writeFileSync(webmPart, "original webm container");
    const webm = await downloads.saveOriginalDownload(dir, { ...track, title: "Webm Song" }, webmPart, ".webm");
    assert.equal(path.basename(webm), "Test Artist - Webm Song.webm");
    assert.equal(fs.readFileSync(webm, "utf8"), "original webm container");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 conversion failure keeps the original M4A and reports a fallback event", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-dl-fallback-"));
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
    const track = { id: "dQw4w9WgXcQ", title: "Fallback Song", artist: "Test Artist", album: "Test Album", duration: 1.5, thumb: "" };
    const events = await waitForTerminal(downloads, track.id, () =>
      downloads.enqueueDownload(track, outDir, undefined, false, "mp3", "192")
    );
    const types = events.map((e) => e.type);
    assert.ok(types.includes("converting"), `conversion stage announced: ${types.join(",")}`);
    assert.ok(types.indexOf("converting") > types.indexOf("start"));
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    assert.equal(path.basename(end.path), "Test Artist - Fallback Song.m4a");
    assert.match(end.reason, /simulated encoder failure/);
    assert.deepEqual(readdirSync(outDir), ["Test Artist - Fallback Song.m4a"], "no temp part or mp3 left behind");
    assert.equal(downloads.queueSnapshot().length, 0);
    const meta = await parseFile(end.path);
    assert.equal(meta.common.title, "Fallback Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Test Album");
    assert.match(String(meta.format.codec), /AAC|MP4/i);
  } finally {
    restoreResources();
    restoreFetch();
    delete globalThis.__bytuneTest;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 conversion failure when the encoder is missing keeps the M4A with a clear reason", async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-dl-noenc-"));
  const restoreFetch = installFetch();
  const resources = path.join(dir, "empty-resources");
  mkdirSync(resources, { recursive: true });
  const restoreResources = setResourcesPath(resources);
  globalThis.__bytuneTest = {
    isPackaged: true,
    appPath: ROOT,
    tmpDir: dir,
    resolveStream: async () => ({ url: "https://gv.invalid/noenc", mime: "audio/mp4", lufs: null, itag: 140, clen: FIXTURE.length }),
  };
  const outDir = path.join(dir, "downloads");
  mkdirSync(outDir);
  try {
    const track = { id: "kJQP7kiw5Fk", title: "No Encoder", artist: "Test Artist", duration: 1.5, thumb: "" };
    const events = await waitForTerminal(downloads, track.id, () =>
      downloads.enqueueDownload(track, outDir, undefined, false, "mp3", "128")
    );
    const end = events.at(-1);
    assert.equal(end.type, "fallback");
    assert.match(end.reason, /MP3 encoder is not bundled/);
    assert.equal(path.basename(end.path), "Test Artist - No Encoder.m4a");
    assert.deepEqual(readdirSync(outDir), ["Test Artist - No Encoder.m4a"]);
  } finally {
    restoreResources();
    restoreFetch();
    delete globalThis.__bytuneTest;
    rmSync(dir, { recursive: true, force: true });
  }
});

const liveTarget = `${process.platform}-${process.arch}`;
const liveEncoder = path.join(ROOT, "vendor", "ffmpeg", liveTarget, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

test("a full MP3 download with the bundled encoder writes tags and a real MP3", { skip: !existsSync(liveEncoder) && "run node scripts/fetch-encoder.mjs first" }, async () => {
  const downloads = await loadDownloads();
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-dl-mp3-"));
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
      id: "dQw4w9WgXcQ",
      title: "MP3 Song",
      artist: "Test Artist",
      album: "Test Album",
      trackNumber: 2,
      year: "2024",
      duration: 1.5,
      thumb: "",
    };
    const events = await waitForTerminal(downloads, track.id, () =>
      downloads.enqueueDownload(track, outDir, undefined, false, "mp3", "192")
    );
    const types = events.map((e) => e.type);
    assert.ok(types.includes("converting"), `converting event sent: ${types.join(",")}`);
    assert.equal(events.at(-1).type, "done", `unexpected end: ${JSON.stringify(events.at(-1))}`);
    const dest = events.at(-1).path;
    assert.equal(path.basename(dest), "Test Artist - MP3 Song.mp3");
    assert.deepEqual(readdirSync(outDir), ["Test Artist - MP3 Song.mp3"], "source part and temp mp3 are cleaned up");
    const meta = await parseFile(dest);
    assert.match(String(meta.format.codec), /MPEG|MP3/i);
    assert.equal(meta.format.bitrate, 192000);
    assert.equal(meta.common.title, "MP3 Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Test Album");
    assert.equal(meta.common.track.no, 2);
    assert.equal(meta.common.year, 2024);
    assert.equal(downloads.queueSnapshot().length, 0);

    // The same queue with a +6 dB download gain writes a louder MP3 through the real encoder.
    const gainTrack = { ...track, id: "gainTrack1", title: "MP3 Gain Song" };
    const gainEvents = await waitForTerminal(downloads, gainTrack.id, () =>
      downloads.enqueueDownload(gainTrack, outDir, undefined, false, "mp3", "192", undefined, undefined, undefined, 6)
    );
    assert.equal(gainEvents.at(-1).type, "done", `unexpected end: ${JSON.stringify(gainEvents.at(-1))}`);
    const gainDest = gainEvents.at(-1).path;
    assert.equal(path.basename(gainDest), "Test Artist - MP3 Gain Song.mp3");
    const { spawnSync } = require("node:child_process");
    const meanDb = (file) => {
      const res = spawnSync(liveEncoder, ["-hide_banner", "-nostats", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
      const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(res.stderr ?? "");
      assert.ok(m, `mean_volume read: ${String(res.stderr ?? "").slice(-300)}`);
      return Number(m[1]);
    };
    const plainDb = meanDb(dest);
    const louderDb = meanDb(gainDest);
    assert.ok(Math.abs(louderDb - plainDb - 6) < 0.3, `+6 dB gain raises the downloaded file level by 6 dB (${plainDb} -> ${louderDb})`);
    const gainMeta = await parseFile(gainDest);
    assert.equal(gainMeta.format.bitrate, 192000, "gain does not change the chosen bitrate");
    assert.equal(gainMeta.common.title, "MP3 Gain Song");
    assert.equal(downloads.queueSnapshot().length, 0);
  } finally {
    delete globalThis.__bytuneTest;
    restoreFetch();
    rmSync(dir, { recursive: true, force: true });
  }
});
