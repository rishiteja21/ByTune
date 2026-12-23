/**
 * Download format and MP3 quality settings: the shared format module, the backup and cloud
 * whitelists, and the renderer download flow (chosen format sent to the main process, converting
 * stage, fallback warning and retry keeping the original choice).
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  DOWNLOAD_FORMATS,
  DOWNLOAD_FORMAT_LABEL,
  MP3_QUALITIES,
  MP3_QUALITY_LABEL,
  DEFAULT_DOWNLOAD_FORMAT,
  DEFAULT_MP3_QUALITY,
  isDownloadFormat,
  isMp3Quality,
  normalizeDownloadFormat,
  normalizeMp3Quality,
  mp3QualityMode,
  mp3QualitySummary,
  DOWNLOAD_GAIN_MIN_DB,
  DOWNLOAD_GAIN_MAX_DB,
  DEFAULT_DOWNLOAD_GAIN_DB,
  isDownloadGainDb,
  normalizeDownloadGainDb,
  formatDownloadGainDb,
  downloadGainSummary,
} from "../.test-build/download-format.mjs";
import { settingsToBackup, settingsFromBackup } from "../.test-build/backup-transfer.mjs";
import { DEVICE_SETTINGS_FIELDS } from "../.test-build/sync-merge.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));

test("format and MP3 quality lists, labels and defaults", () => {
  assert.deepEqual([...DOWNLOAD_FORMATS], ["m4a", "mp3"]);
  assert.deepEqual([...MP3_QUALITIES], ["128", "192", "256", "320", "v0", "v2"]);
  assert.deepEqual(DOWNLOAD_FORMAT_LABEL, { m4a: "M4A", mp3: "MP3" });
  assert.deepEqual(MP3_QUALITY_LABEL, {
    "128": "128 kbps",
    "192": "192 kbps",
    "256": "256 kbps",
    "320": "320 kbps",
    v0: "VBR V0",
    v2: "VBR V2",
  });
  assert.equal(DEFAULT_DOWNLOAD_FORMAT, "m4a");
  assert.equal(DEFAULT_MP3_QUALITY, "192");
  assert.equal(DOWNLOAD_FORMAT_LABEL.mp3, "MP3");
});

test("validation rejects anything outside the fixed lists; normalization falls back to defaults", () => {
  for (const good of ["m4a", "mp3"]) assert.equal(isDownloadFormat(good), true);
  for (const bad of ["ogg", "MP3", "", null, undefined, 3, {}, ["mp3"]]) {
    assert.equal(isDownloadFormat(bad), false, `format ${String(bad)}`);
    assert.equal(normalizeDownloadFormat(bad), "m4a");
  }
  for (const good of ["128", "192", "256", "320", "v0", "v2"]) assert.equal(isMp3Quality(good), true);
  for (const bad of ["64", 320, "V0", "", null, undefined, {}, ["192"]]) {
    assert.equal(isMp3Quality(bad), false, `quality ${String(bad)}`);
    assert.equal(normalizeMp3Quality(bad), "192");
  }
  assert.equal(normalizeDownloadFormat("mp3"), "mp3");
  assert.equal(normalizeMp3Quality("v0"), "v0");
});

test("each MP3 quality maps to the right encoder mode: CBR kbps or VBR level", () => {
  assert.deepEqual(mp3QualityMode("128"), { mode: "cbr", kbps: 128 });
  assert.deepEqual(mp3QualityMode("192"), { mode: "cbr", kbps: 192 });
  assert.deepEqual(mp3QualityMode("256"), { mode: "cbr", kbps: 256 });
  assert.deepEqual(mp3QualityMode("320"), { mode: "cbr", kbps: 320 });
  assert.deepEqual(mp3QualityMode("v0"), { mode: "vbr", v: 0 });
  assert.deepEqual(mp3QualityMode("v2"), { mode: "vbr", v: 2 });
  assert.match(mp3QualitySummary("192"), /192 kbps constant bitrate/);
  assert.match(mp3QualitySummary("v0"), /V0/);
  assert.match(mp3QualitySummary("v2"), /V2/);
  for (const q of MP3_QUALITIES) assert.equal(typeof mp3QualitySummary(q), "string");
});

test("download gain: range -12..+12 dB, whole decibels, default 0, labels", () => {
  assert.equal(DOWNLOAD_GAIN_MIN_DB, -12);
  assert.equal(DOWNLOAD_GAIN_MAX_DB, 12);
  assert.equal(DEFAULT_DOWNLOAD_GAIN_DB, 0);
  for (const good of [-12, -6, -1, 0, 1, 6, 12]) assert.equal(isDownloadGainDb(good), true, `gain ${good}`);
  for (const bad of [-13, 13, 2.5, -0.5, "6", "0", "", null, undefined, NaN, Infinity, -Infinity, {}, [], true]) {
    assert.equal(isDownloadGainDb(bad), false, `gain ${String(bad)}`);
  }
  assert.equal(normalizeDownloadGainDb(-99), -12, "clamped low");
  assert.equal(normalizeDownloadGainDb(99), 12, "clamped high");
  assert.equal(normalizeDownloadGainDb(4.6), 5, "rounded to a whole decibel");
  assert.equal(normalizeDownloadGainDb(-4.6), -5);
  assert.equal(normalizeDownloadGainDb("6"), 0, "junk becomes no change");
  assert.equal(normalizeDownloadGainDb(undefined), 0);
  assert.equal(normalizeDownloadGainDb(NaN), 0);
  assert.equal(formatDownloadGainDb(6), "+6 dB");
  assert.equal(formatDownloadGainDb(-6), "-6 dB");
  assert.equal(formatDownloadGainDb(0), "0 dB");
  assert.equal(downloadGainSummary(0), "0 dB (original level)");
  assert.match(downloadGainSummary(3), /^\+3 dB \(louder\)$/);
  assert.match(downloadGainSummary(-3), /^-3 dB \(quieter\)$/);
});

test("backup round trip carries the new download settings and rejects invalid values", () => {
  const out = settingsToBackup({ state: { downloadFormat: "mp3", mp3Quality: "v0", downloadGainDb: -6, downloadDir: "C:\\dl", downloadQuality: "high" } });
  assert.equal(out.downloadFormat, "mp3");
  assert.equal(out.mp3Quality, "v0");
  assert.equal(out.downloadGainDb, -6);
  assert.equal(out.downloadQuality, "high");
  assert.equal("downloadDir" in out, false, "device-local folder stays out of backups");

  const kept = settingsFromBackup(
    { downloadFormat: "mp3", mp3Quality: "320", downloadGainDb: 6, downloadDir: "D:\\hostile", streamingQuality: "high" },
    { state: { downloadDir: "C:\\mine" } }
  );
  assert.equal(kept.downloadFormat, "mp3");
  assert.equal(kept.mp3Quality, "320");
  assert.equal(kept.downloadGainDb, 6);
  assert.equal(kept.downloadDir, "C:\\mine", "this machine's folder survives");
  assert.equal(kept.streamingQuality, "high");

  const bad = settingsFromBackup({ downloadFormat: "ogg", mp3Quality: "999", downloadGainDb: 25, downloadQuality: "high" }, {});
  assert.equal("downloadFormat" in bad, false);
  assert.equal("mp3Quality" in bad, false);
  assert.equal("downloadGainDb" in bad, false);
  assert.equal(bad.downloadQuality, "high");
  for (const badGain of [-13, 13, 1.5, "6", null, {}, []]) {
    assert.equal("downloadGainDb" in settingsFromBackup({ downloadGainDb: badGain }, {}), false, `rejects ${JSON.stringify(badGain)}`);
  }
});

test("cloud payload validation keeps valid new settings and strips bad values and device fields", async () => {
  fs.mkdirSync(".test-build", { recursive: true });
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../electron/cloud-payload.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "cloud-stub",
        setup(b) {
          b.onResolve({ filter: /^\.\// }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onResolve({ filter: /^\.\.\// }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
            const name = a.path.replace(/^.*\//, "").replace(/\.ts$/, "");
            const contents =
              name === "config"
                ? "export const SYNCED_STORES = ['library','settings','player','recent-searches'];"
                : name === "sync-merge"
                  ? `export const DEVICE_SETTINGS_FIELDS = ${JSON.stringify(DEVICE_SETTINGS_FIELDS)};`
                  : name === "artwork"
                    ? "export function artworkUrlOk() { return true; }"
                    : name === "backup-transfer"
                      ? "export const eqGainsOk = () => false; export const eqPresetsOk = () => false; export const hiddenShortcutsOk = () => false; export const matchLanguageOk = () => false; export const profilePhotoOk = () => false; export const downloadNamePartsOk = () => false; export const playlistNumberModeOk = () => false; export const playlistNumberPatternOk = () => false; export const downloadGroupingOk = () => false; export const downloadGainOk = (v) => typeof v === 'number' && Number.isInteger(v) && v >= -12 && v <= 12;"
                      : "module.exports = {};";
            return { contents, loader: "js" };
          });
        },
      },
    ],
  });
  const outfile = path.resolve(".test-build", "download-format-cloud.cjs");
  fs.writeFileSync(outfile, outputFiles[0].text);
  const { validateCloudPayload } = require(outfile);

  const payload = { version: 1, state: { downloadFormat: "mp3", mp3Quality: "v2", downloadGainDb: -6, downloadQuality: "high" } };
  validateCloudPayload("settings", payload);
  assert.equal(payload.state.downloadFormat, "mp3");
  assert.equal(payload.state.mp3Quality, "v2");
  assert.equal(payload.state.downloadGainDb, -6);
  assert.equal(payload.state.downloadQuality, "high");

  const hostile = { version: 1, state: { downloadFormat: "exe", mp3Quality: "0", downloadGainDb: 25, downloadQuality: "high", downloadDir: "C:\\hostile" } };
  validateCloudPayload("settings", hostile);
  assert.equal("downloadFormat" in hostile.state, false);
  assert.equal("mp3Quality" in hostile.state, false);
  assert.equal("downloadGainDb" in hostile.state, false);
  assert.equal("downloadDir" in hostile.state, false);
  assert.equal(hostile.state.downloadQuality, "high");
  for (const badGain of [-13, 13, 2.5, "6", null, true]) {
    const sample = { version: 1, state: { downloadGainDb: badGain, downloadQuality: "high" } };
    validateCloudPayload("settings", sample);
    assert.equal("downloadGainDb" in sample.state, false, `strips ${JSON.stringify(badGain)}`);
    assert.equal(sample.state.downloadQuality, "high");
  }
});

test("renderer download flow: chosen format reaches the main process, stages show, fallback keeps the M4A, retry keeps choice", async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        export * from "./src/lib/downloads";
        export { useLibrary } from "./src/stores/library";
        export { useSettings } from "./src/stores/settings";
        export { useUI } from "./src/stores/ui";
      `,
      resolveDir: root,
      sourcefile: "download-flow-test.ts",
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const outfile = path.resolve(".test-build", `download-flow-${process.pid}.cjs`);
  fs.writeFileSync(outfile, outputFiles[0].text);
  const calls = [];
  let listener = null;
  globalThis.window = {
    bytune: {
      startDownload: async (...args) => {
        calls.push(args);
        return "queued";
      },
      cancelDownload: async () => true,
      downloadQueue: async () => [],
      onDownloadEvent: (cb) => {
        listener = cb;
        return () => {};
      },
      onDownloadProgress: () => () => {},
      readData: async () => null,
      writeData: async () => {},
    },
    addEventListener() {},
    removeEventListener() {},
  };
  delete require.cache[require.resolve(outfile)];
  const mod = require(outfile);
  const { startDownload, downloadAll, listenForDownloadProgress, useLibrary, useSettings, useUI } = mod;
  const song = (id, title) => ({ id, title, artist: "Artist", album: "Album", duration: 180, thumb: "" });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  useSettings.setState({ downloadFormat: "mp3", mp3Quality: "256", downloadGainDb: 6, downloadQuality: "lossless", exportDownloads: false, downloadDir: null, downloadPlaylistFolders: false, downloadGrouping: "off" });
  assert.equal(useSettings.getState().downloadGainDb, 6, "saved gain is read");
  useLibrary.setState({ downloads: {} });
  useUI.setState({ toasts: [] });
  const stop = listenForDownloadProgress();
  assert.ok(listener, "subscribed to download:event");
  await wait(0);

  const a = song("songA", "Alpha");
  await startDownload(a);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], a);
  assert.equal(calls[0][2], "lossless");
  assert.equal(calls[0][4], "mp3", "format passed to main");
  assert.equal(calls[0][5], "256", "MP3 quality passed to main");
  assert.equal(calls[0][6], undefined, "no playlist folder while the setting is off");
  assert.equal(calls[0][8], "off", "grouping off reaches main by default");
  assert.equal(calls[0][9], 6, "saved download gain reaches main");
  assert.equal(useLibrary.getState().downloads.songA.format, "mp3");
  assert.equal(useLibrary.getState().downloads.songA.mp3Quality, "256");
  assert.equal(useLibrary.getState().downloads.songA.gainDb, 6);
  assert.equal(useLibrary.getState().downloads.songA.playlistFolder, undefined);

  listener({ type: "start", id: "songA" });
  assert.equal(useLibrary.getState().downloads.songA.stage, "downloading");
  listener({ type: "converting", id: "songA" });
  assert.equal(useLibrary.getState().downloads.songA.status, "downloading");
  assert.equal(useLibrary.getState().downloads.songA.stage, "converting");
  listener({ type: "progress", id: "songA", downloaded: 50, total: 100, stage: "converting" });
  await wait(560);
  assert.equal(useLibrary.getState().downloads.songA.stage, "converting");
  assert.equal(useLibrary.getState().downloads.songA.progress, 0.5);
  listener({ type: "done", id: "songA", path: "/dl/Artist - Alpha.mp3" });
  const doneA = useLibrary.getState().downloads.songA;
  assert.equal(doneA.status, "done");
  assert.equal(doneA.path, "/dl/Artist - Alpha.mp3");
  assert.equal(doneA.format, "mp3", "format kept after completion");
  assert.equal(doneA.warning, undefined);

  const b = song("songB", "Beta");
  await startDownload(b, undefined, { format: "mp3", mp3Quality: "128", gainDb: -6 });
  assert.equal(calls[1][4], "mp3");
  assert.equal(calls[1][5], "128");
  assert.equal(calls[1][9], -6, "per-download gain reaches main");
  assert.equal(useLibrary.getState().downloads.songB.gainDb, -6);
  listener({ type: "converting", id: "songB" });
  listener({ type: "fallback", id: "songB", path: "C:\\dl\\Artist - Beta.m4a", reason: "MP3 encoder is not bundled" });
  const doneB = useLibrary.getState().downloads.songB;
  assert.equal(doneB.status, "done", "the download is kept");
  assert.equal(doneB.path, "C:\\dl\\Artist - Beta.m4a");
  assert.equal(doneB.warning, "Saved as M4A: MP3 conversion failed");
  const toastText = useUI.getState().toasts.map((t) => t.message).join(" | ");
  assert.match(toastText, /Couldn't convert to MP3: MP3 encoder is not bundled/);
  assert.match(toastText, /Saved the original M4A instead/);

  // Retry keeps the failed row's format, MP3 quality and gain even when the saved settings changed.
  useSettings.setState({ downloadFormat: "m4a", mp3Quality: "192", downloadGainDb: 3 });
  const c = song("songC", "Gamma");
  await startDownload(c, undefined, { format: "mp3", mp3Quality: "128", gainDb: -6 });
  listener({ type: "failed", id: "songC", reason: "HTTP 500" });
  assert.equal(useLibrary.getState().downloads.songC.status, "failed");
  await startDownload(c);
  assert.equal(calls.at(-1)[4], "mp3", "retry uses the row's format");
  assert.equal(calls.at(-1)[5], "128", "retry uses the row's MP3 quality");
  assert.equal(calls.at(-1)[9], -6, "retry uses the row's download gain");

  // A forced redownload snapshots the current gain setting; the store clamps junk values.
  useSettings.getState().setDownloadGainDb(99);
  assert.equal(useSettings.getState().downloadGainDb, 12, "gain clamps to +12 dB");
  useSettings.getState().setDownloadGainDb(-0.4);
  assert.equal(useSettings.getState().downloadGainDb, 0, "gain rounds to a whole decibel");
  useSettings.setState({ downloadGainDb: 4 });
  const forcedGain = song("songGainForced", "Forced Gain");
  await startDownload(forcedGain, undefined, { format: "mp3", force: true });
  assert.equal(calls.at(-1)[9], 4, "forced download uses the current gain setting");
  listener({ type: "cancelled", id: "songGainForced" });
  const explicitGain = song("songGainExplicit", "Explicit Gain");
  await startDownload(explicitGain, undefined, { format: "mp3", gainDb: -12 });
  assert.equal(calls.at(-1)[9], -12, "an explicit per-download gain is kept");
  listener({ type: "cancelled", id: "songGainExplicit" });
  useSettings.setState({ downloadGainDb: 0 });

  listener({ type: "cancelled", id: "songC" });
  assert.equal(useLibrary.getState().downloads.songC, undefined);

  // Grouping: a new download snapshots the setting, a retry keeps its snapshot, force uses the current setting.
  useSettings.setState({ downloadGrouping: "artist" });
  const grouped = song("songGrouped", "Grouped");
  await startDownload(grouped);
  assert.equal(calls.at(-1)[8], "artist", "chosen grouping reaches main");
  assert.equal(useLibrary.getState().downloads.songGrouped.downloadGrouping, "artist");
  listener({ type: "failed", id: "songGrouped", reason: "HTTP 500" });
  useSettings.setState({ downloadGrouping: "genre" });
  await startDownload(grouped);
  assert.equal(calls.at(-1)[8], "artist", "retry keeps the row's grouping snapshot");
  listener({ type: "cancelled", id: "songGrouped" });
  useSettings.setState({ downloadGrouping: "album" });
  const forcedGrouped = song("songForced", "Forced");
  await startDownload(forcedGrouped, undefined, { force: true });
  assert.equal(calls.at(-1)[8], "album", "forced download uses the current grouping setting");
  listener({ type: "cancelled", id: "songForced" });
  useSettings.setState({ downloadGrouping: "off" });

  // Playlist folders: the playlist name reaches the main process only while the setting is on.
  useSettings.setState({ downloadPlaylistFolders: true, downloadFormat: "m4a", mp3Quality: "192" });
  const p1 = song("plSong1", "Playlist Song");
  await startDownload(p1, undefined, { playlistFolder: "Road Trip: 2026." });
  assert.equal(calls.at(-1)[6], "Road Trip: 2026.", "playlist name passed to main when the setting is on");
  assert.equal(useLibrary.getState().downloads.plSong1.playlistFolder, "Road Trip: 2026.");
  listener({ type: "failed", id: "plSong1", reason: "HTTP 500" });
  await startDownload(p1);
  assert.equal(calls.at(-1)[6], "Road Trip: 2026.", "retry keeps the playlist folder");
  listener({ type: "failed", id: "plSong1", reason: "HTTP 500" });
  useSettings.setState({ downloadPlaylistFolders: false });
  await startDownload(p1);
  assert.equal(calls.at(-1)[6], undefined, "setting off keeps downloads flat");
  listener({ type: "cancelled", id: "plSong1" });
  assert.equal(useLibrary.getState().downloads.plSong1, undefined);

  // downloadAll from a playlist passes the playlist name to each queued track.
  useSettings.setState({ downloadPlaylistFolders: true });
  useLibrary.setState({ downloads: {} });
  const p2 = song("plSong2", "Second Song");
  const before = calls.length;
  downloadAll([p1, p2], '"Road Trip"', "Road Trip");
  await wait(0);
  assert.equal(calls.length, before + 2);
  assert.equal(calls[before][6], "Road Trip");
  assert.equal(calls[before + 1][6], "Road Trip");
  assert.equal(calls[before][7].playlistName, "Road Trip", "playlist name stays on name options for playlist grouping");
  assert.equal(calls[before][8], "off", "grouping stays off while unset");
  assert.equal(useLibrary.getState().downloads.plSong1.playlistFolder, "Road Trip");
  listener({ type: "cancelled", id: "plSong1" });
  listener({ type: "cancelled", id: "plSong2" });
  useSettings.setState({ downloadPlaylistFolders: false });

  stop();
  delete globalThis.window;
  fs.rmSync(outfile, { force: true });
});
