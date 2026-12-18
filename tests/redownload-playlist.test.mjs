/**
 * Playlist redownload flow in the renderer: force overrides the done check,
 * current Settings apply, downloadAll with again queues saved songs too, and
 * a fully downloaded playlist offers a Download anyway dialog.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));

test("renderer playlist redownload flow: force bypasses done, again queues saved tracks, dialog offers Download anyway", async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        export * from "./src/lib/downloads";
        export { useLibrary } from "./src/stores/library";
        export { useSettings } from "./src/stores/settings";
        export { useUI } from "./src/stores/ui";
      `,
      resolveDir: root,
      sourcefile: "redownload-flow-test.ts",
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const outfile = path.resolve(".test-build", `redownload-flow-${process.pid}.cjs`);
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
  const { startDownload, downloadAll, allTracksDownloaded, listenForDownloadProgress, useLibrary, useSettings, useUI } = mod;
  const song = (id, title) => ({ id, title, artist: "Artist", album: "Album", duration: 180, thumb: "" });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const toastText = () => useUI.getState().toasts.map((t) => t.message).join(" | ");
  const doneRow = (track, patch = {}) => ({
    track,
    path: `/dl/Artist - ${track.title}.m4a`,
    status: "done",
    progress: 1,
    downloaded: 0,
    total: 0,
    format: "m4a",
    mp3Quality: "192",
    ...patch,
  });

  useSettings.setState({
    downloadFormat: "m4a",
    mp3Quality: "192",
    downloadQuality: "high",
    exportDownloads: false,
    downloadDir: "C:\\chosen",
    downloadPlaylistFolders: true,
    downloadGrouping: "genre",
  });
  useLibrary.setState({ downloads: {} });
  useUI.setState({ toasts: [], dialog: null });
  const stop = listenForDownloadProgress();
  assert.ok(listener, "subscribed to download:event");
  await wait(0);

  const a = song("songA", "Alpha");
  useLibrary.setState({ downloads: { songA: doneRow(a) } });
  const beforeDone = calls.length;
  await startDownload(a);
  assert.equal(calls.length, beforeDone, "a done track is not downloaded again without force");
  assert.match(toastText(), /Already downloaded/);

  // Forced redownload uses the current Settings, not the old row's format and quality.
  useSettings.setState({ downloadFormat: "mp3", mp3Quality: "320" });
  useUI.setState({ toasts: [], dialog: null });
  await startDownload(a, undefined, { playlistFolder: "Road Trip", force: true });
  assert.equal(calls.length, beforeDone + 1, "force starts a new download for a done track");
  const forced = calls.at(-1);
  assert.equal(forced[0], a);
  assert.equal(forced[1], "C:\\chosen", "chosen download folder reaches the main process");
  assert.equal(forced[2], "high");
  assert.equal(forced[3], false);
  assert.equal(forced[4], "mp3", "forced redownload uses the current Settings format");
  assert.equal(forced[5], "320", "forced redownload uses the current Settings MP3 quality");
  assert.equal(forced[6], "Road Trip", "playlist folder reaches the main process");
  assert.equal(forced[7].playlistName, "Road Trip", "playlist name stays on name options");
  assert.equal(forced[8], "genre", "forced redownload uses the current grouping setting");
  const queuedA = useLibrary.getState().downloads.songA;
  assert.equal(queuedA.downloadGrouping, "genre");
  assert.equal(queuedA.status, "queued", "the row restarts as queued");
  assert.equal(queuedA.path, "/dl/Artist - Alpha.m4a", "the old file path stays until the new file lands");
  listener({ type: "done", id: a.id, path: "/dl/Road Trip/Artist - Alpha (1).mp3" });
  assert.equal(useLibrary.getState().downloads.songA.status, "done");

  // A forced single track with the playlist folder setting off stays flat.
  useSettings.setState({ downloadPlaylistFolders: false, downloadGrouping: "off" });
  await startDownload(a, undefined, { force: true });
  assert.equal(calls.at(-1)[6], undefined, "setting off keeps a forced download flat");
  assert.equal(calls.at(-1)[8], "off", "grouping off is passed for a forced download");
  listener({ type: "cancelled", id: a.id });

  // allTracksDownloaded ignores local songs and needs at least one streamed song.
  useLibrary.setState({ downloads: { songA: doneRow(a) } });
  const local = { ...song("local:1", "Local"), localPath: "/music/Local.mp3" };
  const b = song("songB", "Beta");
  assert.equal(allTracksDownloaded([a]), true);
  assert.equal(allTracksDownloaded([a, local]), true, "local songs are ignored");
  assert.equal(allTracksDownloaded([a, b]), false, "a missing song means the playlist is not fully downloaded");
  assert.equal(allTracksDownloaded([local]), false, "a local-only playlist is not a downloaded playlist");
  assert.equal(allTracksDownloaded([]), false);
  assert.equal(allTracksDownloaded([a, { ...b, status: undefined }]), false);

  // Normal downloadAll still skips saved songs and only queues the missing ones.
  useSettings.setState({ downloadPlaylistFolders: true, downloadFormat: "m4a", mp3Quality: "192" });
  useLibrary.setState({ downloads: { songA: doneRow(a) } });
  useUI.setState({ toasts: [], dialog: null });
  let before = calls.length;
  downloadAll([a, b], '"Road Trip"', "Road Trip");
  await wait(0);
  assert.equal(calls.length, before + 1, "normal Download all queues only the missing song");
  assert.equal(calls[before][0], b);
  assert.equal(calls[before][6], "Road Trip");
  assert.equal(useLibrary.getState().downloads.songA.status, "done", "the saved row was not touched");
  listener({ type: "cancelled", id: b.id });

  // Again queues saved and missing songs, skips local songs and busy rows, and forces the saved ones.
  useSettings.setState({ downloadFormat: "mp3", mp3Quality: "256", downloadPlaylistFolders: true, downloadGrouping: "artist" });
  const c = song("songC", "Gamma");
  const busy = song("songD", "Busy");
  useLibrary.setState({
    downloads: {
      songA: doneRow(a),
      songB: doneRow(b),
      songD: { track: busy, path: null, status: "downloading", progress: 0.4, downloaded: 4, total: 10, format: "mp3", mp3Quality: "256" },
    },
  });
  useUI.setState({ toasts: [], dialog: null });
  before = calls.length;
  downloadAll([a, b, c, busy, local], '"Road Trip"', "Road Trip", { again: true });
  await wait(0);
  assert.deepEqual(
    calls.slice(before).map((call) => call[0].id),
    ["songA", "songB", "songC"],
    "again includes saved and missing tracks and skips busy and local tracks"
  );
  for (const call of calls.slice(before)) {
    assert.equal(call[4], "mp3", "redownload uses the current Settings format");
    assert.equal(call[5], "256", "redownload uses the current Settings MP3 quality");
    assert.equal(call[6], "Road Trip", "playlist folder is passed on redownload");
    assert.equal(call[8], "artist", "current grouping is passed on redownload");
  }
  assert.match(toastText(), /Redownloading 3 songs/);
  assert.equal(useLibrary.getState().downloads.songA.status, "queued", "saved rows restart as queued");
  assert.equal(useLibrary.getState().downloads.songB.status, "queued");
  assert.equal(useLibrary.getState().downloads.songD.status, "downloading", "the busy row is untouched");
  listener({ type: "cancelled", id: a.id });
  listener({ type: "cancelled", id: b.id });
  listener({ type: "cancelled", id: c.id });

  // A fully downloaded playlist with normal Download all offers Download anyway in a dialog.
  useLibrary.setState({ downloads: { songA: doneRow(a), songB: doneRow(b) } });
  useUI.setState({ toasts: [], dialog: null });
  before = calls.length;
  downloadAll([a, b], '"Road Trip"', "Road Trip");
  await wait(0);
  assert.equal(calls.length, before, "no download starts before confirming");
  const dialog = useUI.getState().dialog;
  assert.ok(dialog, "the already downloaded playlist opens a dialog");
  assert.equal(dialog.confirmLabel, "Download anyway");
  assert.match(dialog.title, /Download "Road Trip" again\?/);
  assert.match(dialog.body, /Existing files stay on disk/);
  assert.match(dialog.body, /numbered names/);
  dialog.onConfirm();
  await wait(0);
  assert.deepEqual(calls.slice(before).map((call) => call[0].id), ["songA", "songB"], "Download anyway queues every song again");
  assert.equal(calls[before][6], "Road Trip");
  assert.match(toastText(), /Redownloading 2 songs/);
  assert.equal(useLibrary.getState().downloads.songA.status, "queued");

  // Albums (no playlist name) keep the old toast and do not open the redownload dialog.
  useLibrary.setState({ downloads: { songA: doneRow(a) } });
  useUI.setState({ toasts: [], dialog: null });
  before = calls.length;
  downloadAll([a], '"Album"');
  await wait(0);
  assert.equal(useUI.getState().dialog, null, "albums do not get the playlist redownload dialog");
  assert.equal(calls.length, before);
  assert.match(toastText(), /Everything in "Album" is already downloaded/);

  // The three playlist views show a Redownload item when the playlist is fully downloaded.
  for (const file of ["src/views/PlaylistView.tsx", "src/views/RemotePlaylistView.tsx", "src/views/MatchedPlaylistView.tsx"]) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(src, /label: "Redownload"/, `${file} has a Redownload menu item`);
    assert.match(src, /RotateCcw/, `${file} uses the RotateCcw icon`);
    assert.match(src, /allTracksDownloaded/, `${file} checks whether the playlist is downloaded`);
    assert.match(src, /\{ again: true \}/, `${file} passes again on Redownload`);
  }

  stop();
  delete globalThis.window;
  fs.rmSync(outfile, { force: true });
});
