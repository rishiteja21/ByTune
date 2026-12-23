/**
 * Download grouping: shared grouping helpers, folder names, settings defaults,
 * and backup and cloud settings validation for downloadGrouping.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  DEFAULT_DOWNLOAD_GROUPING,
  DOWNLOAD_GROUPINGS,
  DOWNLOAD_GROUPING_LABEL,
  DOWNLOAD_GROUP_UNKNOWN,
  downloadGroupFolderName,
  isDownloadGrouping,
  normalizeDownloadGrouping,
  sanitizeDownloadFolderName,
  sanitizePlaylistFolderName,
} from "../.test-build/download-folders.mjs";
import {
  downloadGroupingOk,
  settingsToBackup,
  settingsFromBackup,
  SETTINGS_KEYS,
  DEVICE_LOCAL_SETTINGS,
} from "../.test-build/backup-transfer.mjs";
import { DEVICE_SETTINGS_FIELDS } from "../.test-build/sync-merge.mjs";

const require = createRequire(import.meta.url);

test("download grouping choices and labels are fixed and off is the default", () => {
  assert.deepEqual([...DOWNLOAD_GROUPINGS], ["off", "artist", "genre", "album", "playlist"]);
  assert.deepEqual(DOWNLOAD_GROUPING_LABEL, {
    off: "Off",
    artist: "Artist",
    genre: "Genre",
    album: "Album",
    playlist: "Playlist",
  });
  assert.equal(DEFAULT_DOWNLOAD_GROUPING, "off");
  assert.deepEqual(DOWNLOAD_GROUP_UNKNOWN, {
    artist: "Unknown artist",
    genre: "Unknown genre",
    album: "Unknown album",
    playlist: "Unknown playlist",
  });
  for (const value of DOWNLOAD_GROUPINGS) {
    assert.equal(isDownloadGrouping(value), true, value);
    assert.equal(normalizeDownloadGrouping(value), value, value);
  }
  for (const bad of ["", "song", "ARTIST", 1, null, undefined, {}, [], true]) {
    assert.equal(isDownloadGrouping(bad), false, JSON.stringify(bad));
    assert.equal(normalizeDownloadGrouping(bad), "off", JSON.stringify(bad));
  }
});

test("folder sanitizer uses the caller's fallback and keeps playlist behavior", () => {
  assert.equal(sanitizeDownloadFolderName("Sub Urban"), "Sub Urban");
  assert.equal(sanitizeDownloadFolderName("AC/DC: Hits"), "AC DC Hits");
  assert.equal(sanitizeDownloadFolderName("...."), "Playlist");
  assert.equal(sanitizeDownloadFolderName("....", "Unknown genre"), "Unknown genre");
  assert.equal(sanitizeDownloadFolderName("/\\:*?\"<>|", "Unknown album"), "Unknown album");
  assert.equal(sanitizeDownloadFolderName("CON", "Unknown artist"), "_CON");
  assert.equal(sanitizeDownloadFolderName("Dance & EDM"), "Dance & EDM");
  assert.equal(sanitizeDownloadFolderName("Trap", "Unknown genre"), "Trap");
  assert.equal(sanitizeDownloadFolderName("Future Bass", "Unknown genre"), "Future Bass");
  assert.equal(sanitizeDownloadFolderName("Progressive House", "Unknown genre"), "Progressive House");
  assert.equal(sanitizeDownloadFolderName("Electronic", "Unknown genre"), "Electronic");
  assert.equal(sanitizePlaylistFolderName("Road Trip Mix"), "Road Trip Mix");
  assert.equal(sanitizePlaylistFolderName(""), "Playlist");
});

test("group folder names use unknown buckets for missing or unusable values and off makes no folder", () => {
  const full = { artist: "Sub Urban", album: "NCS", genre: "Electronic" };
  assert.equal(downloadGroupFolderName(full, "off", "NCS Mix"), undefined);
  assert.equal(downloadGroupFolderName(full, "artist", "NCS Mix"), "Sub Urban");
  assert.equal(downloadGroupFolderName(full, "genre", "NCS Mix"), "Electronic");
  assert.equal(downloadGroupFolderName(full, "album", "NCS Mix"), "NCS");
  assert.equal(downloadGroupFolderName(full, "playlist", "NCS Mix"), "NCS Mix");

  for (const missing of [{}, null, undefined, { artist: "  ", album: "", genre: "..." }]) {
    assert.equal(downloadGroupFolderName(missing, "artist"), "Unknown artist");
    assert.equal(downloadGroupFolderName(missing, "genre"), "Unknown genre");
    assert.equal(downloadGroupFolderName(missing, "album"), "Unknown album");
    assert.equal(downloadGroupFolderName(missing, "playlist", "   "), "Unknown playlist");
  }

  assert.equal(downloadGroupFolderName({ artist: "CON", genre: "Trap", album: "NCS/2026" }, "artist"), "_CON");
  assert.equal(downloadGroupFolderName({ genre: "AC/DC" }, "genre"), "AC DC");
  assert.equal(downloadGroupFolderName({ album: "a\\b" }, "album"), "a b");
  assert.equal(downloadGroupFolderName(full, "playlist", "Bad/Name"), "Bad Name");
  assert.equal(downloadGroupFolderName(full, "playlist", "../../evil"), "evil");
});

test("downloadGrouping is a synced setting with backup validation", () => {
  assert.equal(SETTINGS_KEYS.has("downloadGrouping"), true);
  assert.equal(DEVICE_LOCAL_SETTINGS.has("downloadGrouping"), false, "not device-local");
  assert.equal(DEVICE_SETTINGS_FIELDS.includes("downloadGrouping"), false, "not stripped from sync");
  for (const good of DOWNLOAD_GROUPINGS) assert.equal(downloadGroupingOk(good), true, good);
  for (const bad of ["", "ARTIST", "folder", 1, 0, true, null, {}, []]) {
    assert.equal(downloadGroupingOk(bad), false, JSON.stringify(bad));
  }

  const out = settingsToBackup({ state: { downloadGrouping: "genre", downloadDir: "C:\\dl", downloadFormat: "mp3" } });
  assert.equal(out.downloadGrouping, "genre");
  assert.equal("downloadDir" in out, false, "device-local folder stays out of backups");
  assert.equal(settingsToBackup({ state: { downloadGrouping: "off" } }).downloadGrouping, "off");

  const kept = settingsFromBackup(
    { downloadGrouping: "album", downloadDir: "D:\\hostile" },
    { state: { downloadDir: "C:\\mine" } }
  );
  assert.equal(kept.downloadGrouping, "album");
  assert.equal(kept.downloadDir, "C:\\mine", "this machine's folder survives");
  assert.equal(settingsFromBackup({ downloadGrouping: "playlist" }, {}).downloadGrouping, "playlist");

  for (const bad of ["yes", "Artist", 1, true, null, {}, []]) {
    const stripped = settingsFromBackup({ downloadGrouping: bad, downloadQuality: "high" }, {});
    assert.equal("downloadGrouping" in stripped, false, JSON.stringify(bad));
    assert.equal(stripped.downloadQuality, "high");
  }
});

test("cloud payload validation keeps a valid downloadGrouping and strips anything else", async () => {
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
                      ? "export const eqGainsOk = () => false; export const eqPresetsOk = () => false; export const hiddenShortcutsOk = () => false; export const matchLanguageOk = () => false; export const profilePhotoOk = () => false; export const downloadNamePartsOk = () => false; export const playlistNumberModeOk = () => false; export const playlistNumberPatternOk = () => false; export const downloadGroupingOk = (v) => ['off','artist','genre','album','playlist'].includes(v); export const downloadGainOk = (v) => typeof v === 'number' && Number.isInteger(v) && v >= -12 && v <= 12;"
                      : "module.exports = {};";
            return { contents, loader: "js" };
          });
        },
      },
    ],
  });
  const outfile = path.resolve(".test-build", `download-grouping-cloud-${process.pid}.cjs`);
  fs.writeFileSync(outfile, outputFiles[0].text);
  try {
    delete require.cache[require.resolve(outfile)];
    const { validateCloudPayload } = require(outfile);
    for (const good of DOWNLOAD_GROUPINGS) {
      const payload = { version: 1, state: { downloadGrouping: good, downloadFormat: "m4a" } };
      validateCloudPayload("settings", payload);
      assert.equal(payload.state.downloadGrouping, good, good);
      assert.equal(payload.state.downloadFormat, "m4a");
    }
    const hostile = { version: 1, state: { downloadGrouping: "genre", downloadDir: "C:\\hostile" } };
    validateCloudPayload("settings", hostile);
    assert.equal(hostile.state.downloadGrouping, "genre");
    assert.equal("downloadDir" in hostile.state, false);

    for (const bad of ["Artist", "yes", "", 1, null, {}, []]) {
      const sample = { version: 1, state: { downloadGrouping: bad, downloadQuality: "high" } };
      validateCloudPayload("settings", sample);
      assert.equal("downloadGrouping" in sample.state, false, JSON.stringify(bad));
      assert.equal(sample.state.downloadQuality, "high");
    }
  } finally {
    fs.rmSync(outfile, { force: true });
  }
});

test("settings store defaults downloadGrouping off and saves only a valid choice", async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/stores/settings.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const outfile = path.resolve(".test-build", `download-grouping-settings-${process.pid}.cjs`);
  fs.writeFileSync(outfile, outputFiles[0].text);
  globalThis.window = {
    bytune: { readData: async () => null, writeData: async () => {} },
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    delete require.cache[require.resolve(outfile)];
    const { useSettings } = require(outfile);
    assert.equal(useSettings.getInitialState().downloadGrouping, "off", "off by default");
    for (const good of DOWNLOAD_GROUPINGS) {
      useSettings.getState().setDownloadGrouping(good);
      assert.equal(useSettings.getState().downloadGrouping, good, good);
    }
    for (const bad of ["yes", "Artist", 1, true, null, {}, []]) {
      useSettings.getState().setDownloadGrouping("artist");
      useSettings.getState().setDownloadGrouping(bad);
      assert.equal(useSettings.getState().downloadGrouping, "off", JSON.stringify(bad));
    }
  } finally {
    fs.rmSync(outfile, { force: true });
    delete globalThis.window;
  }
});
