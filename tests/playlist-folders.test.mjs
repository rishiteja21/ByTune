/**
 * Playlist download folders: the shared folder name cleaner, the settings store default,
 * and backup and cloud settings validation for downloadPlaylistFolders.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { sanitizePlaylistFolderName, PLAYLIST_FOLDER_FALLBACK, PLAYLIST_FOLDER_MAX } from "../.test-build/download-folders.mjs";
import { settingsToBackup, settingsFromBackup, SETTINGS_KEYS, DEVICE_LOCAL_SETTINGS } from "../.test-build/backup-transfer.mjs";
import { DEVICE_SETTINGS_FIELDS } from "../.test-build/sync-merge.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));

test("playlist folder names remove invalid characters, trim dots and spaces, and collapse whitespace", () => {
  assert.equal(sanitizePlaylistFolderName("Road Trip Mix"), "Road Trip Mix");
  assert.equal(sanitizePlaylistFolderName('  My: "Best" / Songs? *<2024>|  '), "My Best Songs 2024");
  assert.equal(sanitizePlaylistFolderName("AC/DC: Hits"), "AC DC Hits");
  assert.equal(sanitizePlaylistFolderName("Chill Vibes... "), "Chill Vibes", "trailing dots and spaces are trimmed");
  assert.equal(sanitizePlaylistFolderName("  ...Late Night"), "Late Night", "leading dots and spaces are trimmed");
  assert.equal(sanitizePlaylistFolderName("Tab\tHere\nNow"), "Tab Here Now");
  assert.equal(sanitizePlaylistFolderName("Song\u202Ename\u200B"), "Song name", "bidi and format controls are removed");
  assert.equal(sanitizePlaylistFolderName("Café Mix"), "Café Mix", "ordinary letters stay");
});

test("empty or unusable playlist names fall back to a safe folder name", () => {
  assert.equal(PLAYLIST_FOLDER_FALLBACK, "Playlist");
  for (const bad of ["", "   ", "...", " . . ", "/\\:*?\"<>|", "\u0000\u001f", null, undefined, 42, {}, ["x"]]) {
    assert.equal(sanitizePlaylistFolderName(bad), "Playlist", JSON.stringify(bad));
  }
});

test("reserved Windows device names are prefixed and long names are bounded", () => {
  for (const reserved of ["CON", "con", "Prn", "AUX", "nul", "COM1", "lpt9", "con.txt"]) {
    assert.equal(sanitizePlaylistFolderName(reserved), `_${reserved}`, reserved);
  }
  assert.equal(sanitizePlaylistFolderName("CONSOLE"), "CONSOLE", "only whole device names are reserved");
  const long = sanitizePlaylistFolderName("A".repeat(200));
  assert.equal(long.length, PLAYLIST_FOLDER_MAX);
  const emoji = sanitizePlaylistFolderName("🎵".repeat(200));
  assert.equal(Array.from(emoji).length, PLAYLIST_FOLDER_MAX, "bounding keeps whole code points");
});

test("hostile names cannot contain path separators or become dot segments", () => {
  for (const hostile of ["../../evil", "..\\..\\evil", "/etc/passwd", "C:\\Windows\\System32", "..", ".", "a/b/c", "a\\b\\c", "...."]) {
    const safe = sanitizePlaylistFolderName(hostile);
    assert.ok(safe.length > 0, hostile);
    assert.equal(/[\\/]/.test(safe), false, `${hostile} -> ${safe} has no separators`);
    assert.notEqual(safe, ".", hostile);
    assert.notEqual(safe, "..", hostile);
    assert.equal(safe, safe.trim(), `${hostile} has no edge spaces`);
    assert.equal(/[. ]$/.test(safe), false, `${hostile} has no trailing dot or space`);
  }
  assert.equal(sanitizePlaylistFolderName("../../evil"), "evil");
  assert.equal(sanitizePlaylistFolderName("/etc/passwd"), "etc passwd");
});

test("downloadPlaylistFolders is a synced boolean setting with backup validation", () => {
  assert.equal(SETTINGS_KEYS.has("downloadPlaylistFolders"), true);
  assert.equal(DEVICE_LOCAL_SETTINGS.has("downloadPlaylistFolders"), false, "not device-local");
  assert.equal(DEVICE_SETTINGS_FIELDS.includes("downloadPlaylistFolders"), false, "not stripped from sync");

  const out = settingsToBackup({ state: { downloadPlaylistFolders: true, downloadDir: "C:\\dl", downloadFormat: "mp3" } });
  assert.equal(out.downloadPlaylistFolders, true);
  assert.equal("downloadDir" in out, false, "device-local folder stays out of backups");
  assert.equal(settingsToBackup({ state: { downloadPlaylistFolders: false } }).downloadPlaylistFolders, false);

  const kept = settingsFromBackup(
    { downloadPlaylistFolders: true, downloadDir: "D:\\hostile" },
    { state: { downloadDir: "C:\\mine" } }
  );
  assert.equal(kept.downloadPlaylistFolders, true);
  assert.equal(kept.downloadDir, "C:\\mine", "this machine's folder survives");
  assert.equal(settingsFromBackup({ downloadPlaylistFolders: false }, {}).downloadPlaylistFolders, false);

  for (const bad of ["yes", "true", 1, 0, null, {}, []]) {
    const stripped = settingsFromBackup({ downloadPlaylistFolders: bad, downloadQuality: "high" }, {});
    assert.equal("downloadPlaylistFolders" in stripped, false, JSON.stringify(bad));
    assert.equal(stripped.downloadQuality, "high");
  }
});

test("cloud payload validation keeps a boolean downloadPlaylistFolders and strips anything else", async () => {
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
                      ? "export const eqGainsOk = () => false; export const eqPresetsOk = () => false; export const hiddenShortcutsOk = () => false; export const matchLanguageOk = () => false; export const profilePhotoOk = () => false; export const downloadNamePartsOk = () => false; export const playlistNumberModeOk = () => false; export const playlistNumberPatternOk = () => false; export const downloadGroupingOk = () => false; export const downloadGainOk = () => false;"
                      : "module.exports = {};";
            return { contents, loader: "js" };
          });
        },
      },
    ],
  });
  const outfile = path.resolve(".test-build", "playlist-folders-cloud.cjs");
  fs.writeFileSync(outfile, outputFiles[0].text);
  try {
    delete require.cache[require.resolve(outfile)];
    const { validateCloudPayload } = require(outfile);
    const payload = { version: 1, state: { downloadPlaylistFolders: true, downloadFormat: "m4a" } };
    validateCloudPayload("settings", payload);
    assert.equal(payload.state.downloadPlaylistFolders, true);
    assert.equal(payload.state.downloadFormat, "m4a");

    const hostile = { version: 1, state: { downloadPlaylistFolders: "yes", downloadQuality: "high", downloadDir: "C:\\hostile" } };
    validateCloudPayload("settings", hostile);
    assert.equal("downloadPlaylistFolders" in hostile.state, false);
    assert.equal("downloadDir" in hostile.state, false);
    assert.equal(hostile.state.downloadQuality, "high");

    for (const bad of [1, null, {}, []]) {
      const sample = { version: 1, state: { downloadPlaylistFolders: bad, downloadQuality: "high" } };
      validateCloudPayload("settings", sample);
      assert.equal("downloadPlaylistFolders" in sample.state, false, JSON.stringify(bad));
    }
  } finally {
    fs.rmSync(outfile, { force: true });
  }
});

test("settings store defaults playlist folders off and saves only a real boolean", async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/stores/settings.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const outfile = path.resolve(".test-build", `playlist-folders-settings-${process.pid}.cjs`);
  fs.writeFileSync(outfile, outputFiles[0].text);
  globalThis.window = {
    bytune: { readData: async () => null, writeData: async () => {} },
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    delete require.cache[require.resolve(outfile)];
    const { useSettings } = require(outfile);
    assert.equal(useSettings.getInitialState().downloadPlaylistFolders, false, "off by default");
    useSettings.getState().setDownloadPlaylistFolders(true);
    assert.equal(useSettings.getState().downloadPlaylistFolders, true);
    useSettings.getState().setDownloadPlaylistFolders(false);
    assert.equal(useSettings.getState().downloadPlaylistFolders, false);
    useSettings.getState().setDownloadPlaylistFolders("yes");
    assert.equal(useSettings.getState().downloadPlaylistFolders, false, "a string does not turn it on");
    useSettings.getState().setDownloadPlaylistFolders(1);
    assert.equal(useSettings.getState().downloadPlaylistFolders, false, "a number does not turn it on");
  } finally {
    fs.rmSync(outfile, { force: true });
    delete globalThis.window;
  }
});
