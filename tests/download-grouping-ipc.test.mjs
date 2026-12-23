/**
 * download:start grouping validation through the real main IPC wrapper.
 * A valid grouping is forwarded to downloads.enqueueDownload as the 9th
 * argument after nameOptions. Invalid types and values are rejected before
 * anything reaches the queue.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { srcModule } from "./helpers/src-module.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../electron/", import.meta.url));

async function harness() {
  const source = fs.readFileSync(path.join(root, "main.ts"), "utf8");
  const ipcSource = fs.readFileSync(path.join(root, "ipc.ts"), "utf8");
  const { code } = await transform(source + "\nexport { registerIpc };", { loader: "ts", format: "cjs" });
  const { code: ipcCode } = await transform(ipcSource, { loader: "ts", format: "cjs" });
  const handles = new Map();
  const listeners = new Map();
  const calls = [];
  const module = { exports: {} };
  const ipcModule = { exports: {} };
  const processStub = { env: {}, on() {} };
  let ipcLoaded = false;
  function loadIpcModule() {
    if (!ipcLoaded) {
      ipcLoaded = true;
      vm.runInNewContext(
        ipcCode,
        {
          module: ipcModule,
          exports: ipcModule.exports,
          console,
          URL,
          __dirname: root,
          process: processStub,
          require: sandboxRequire,
        },
        { filename: path.join(root, "ipc.ts") }
      );
    }
    return ipcModule.exports;
  }
  const sandboxRequire = (name) => {
    if (name === "./ipc") return loadIpcModule();
    if (name === "electron") {
      return {
        app: { requestSingleInstanceLock: () => false, quit() {}, getPath: () => path.join(root, "userdata") },
        protocol: { registerSchemesAsPrivileged() {} },
        ipcMain: {
          handle: (channel, fn) => {
            assert.ok(!handles.has(channel), `Duplicate IPC handler for ${channel}`);
            handles.set(channel, fn);
          },
          on: (channel, fn) => listeners.set(channel, fn),
        },
      };
    }
    if (name === "./canvas") return { artistArtworkFor: () => ({ still: "cover" }) };
    if (name === "./pip") return { registerPipIpc() {}, isTrustedSender: (e) => e?.trusted === true };
    if (name === "./downloads") {
      return {
        addDownloadListener() {},
        defaultDownloadDir: async () => path.join(root, "downloads"),
        exportDownloadDir: () => path.join(root, "exports"),
        enqueueDownload: (...args) => {
          calls.push(["enqueue", ...args]);
          return "queued";
        },
      };
    }
    if (name === "./sync") return { noteLocalWrite() {}, noteRead() {}, settleWrite: (_name, data) => data };
    if (name === "./stats") return { onStoreWrite() {}, HISTORY_STORE: "listening-history" };
    if (name === "./local-library") return { addLibraryFolders: async () => ({ added: [], lib: { folders: [] } }) };
    if (name === "./data-transition") {
      return {
        serializeData: (fn) => Promise.resolve().then(fn),
        readForDocument: () => null,
        writeForDocument: async () => true,
        isCurrentDocument: () => true,
      };
    }
    if (name === "./music-service") {
      return { localGainDb: () => null, retryStream() {}, getPodcasts: () => [], getMoodCovers: () => [], getMoodPage: () => ({ shelves: [] }) };
    }
    if (name === "./stream-proxy") {
      return {
        startStreamProxy: async () => 4321,
        proxyUrlFor: () => "",
        proxyUrlForLocalTrack: () => null,
        setDownloadedFileLookup() {},
      };
    }
    if (name === "./downloaded-files") return { noteLibrary() {}, noteDownloaded() {}, downloadedFilePath: () => null };
    if (name === "./spotify") return { LIKED_ID: "liked", spotifyPlaylist: () => ({ songs: [], total: 0 }), publicPlaylist: () => ({ songs: [], total: 0 }), matchSong: () => null };
    if (name === "./apple-music") return { publicPlaylist: () => ({ songs: [], total: 0 }), applePlaylist: () => ({ songs: [], total: 0 }) };
    if (name === "./rooms") {
      return {
        onRoomChange() {},
        forgetAccount() {},
        joinRoom: () => ({}),
        updateRoom: () => ({}),
        setHostOnly() {},
        makeHost() {},
        removeMember() {},
        stash() {},
      };
    }
    if (name.startsWith("../src/")) return srcModule(name);
    if (name.startsWith("./")) return {};
    return require(name);
  };
  vm.runInNewContext(
    code,
    {
      module,
      exports: module.exports,
      console,
      URL,
      __dirname: root,
      process: processStub,
      require: sandboxRequire,
    },
    { filename: path.join(root, "main.ts") }
  );
  module.exports.registerIpc();
  return {
    calls,
    call: (channel, ...args) => Promise.resolve().then(() => handles.get(channel)({ trusted: true }, ...args)),
  };
}

const TRACK = {
  id: "grpIpc",
  title: "IPC Song",
  artist: "Sub Urban",
  album: "NCS",
  genre: "Electronic",
  duration: 10,
  thumb: "",
};
const NAME_OPTIONS = {
  parts: ["artist", "title"],
  playlistNumberMode: "off",
  playlistNumberPattern: "{number} - {artist} - {title}",
};

test("download:start forwards a valid downloadGrouping after nameOptions", async () => {
  const h = await harness();
  await h.call("download:start", TRACK, undefined, "high", false, "m4a", "192", undefined, NAME_OPTIONS, "artist");
  assert.equal(h.calls.length, 1);
  const [label, track, dir, cap, exportCompat, format, quality, playlistFolder, nameOptions, grouping] = h.calls[0];
  assert.equal(label, "enqueue");
  assert.equal(track.album, "NCS");
  assert.equal(track.genre, "Electronic");
  assert.equal(dir, undefined);
  assert.equal(cap, 192);
  assert.equal(exportCompat, false);
  assert.equal(format, "m4a");
  assert.equal(quality, "192");
  assert.equal(playlistFolder, undefined);
  assert.equal(nameOptions.parts[0], "artist");
  assert.equal(grouping, "artist");
});

test("download:start accepts omitting grouping and rejects invalid grouping values", async () => {
  const h = await harness();
  await h.call("download:start", TRACK, undefined, "high", false, "m4a", "192", undefined, NAME_OPTIONS);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].at(-1), undefined, "omitted grouping arrives as undefined");
  for (const bad of ["nope", "", 42, {}, [], "../../escape", "ARTIST"]) {
    await assert.rejects(
      h.call("download:start", TRACK, undefined, "high", false, "m4a", "192", undefined, NAME_OPTIONS, bad),
      /Invalid download grouping/,
      `rejects ${JSON.stringify(bad)}`
    );
  }
  assert.equal(h.calls.length, 1, "rejected calls never reach enqueueDownload");
});

test("download:start validates the MP3 download gain and forwards it after grouping", async () => {
  const h = await harness();
  await h.call("download:start", TRACK, undefined, "high", false, "mp3", "192", undefined, NAME_OPTIONS, "off", -6);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].at(-1), -6, "the whole-decibel gain reaches enqueueDownload");
  await h.call("download:start", TRACK, undefined, "high", false, "mp3", "192", undefined, NAME_OPTIONS, "off", 12);
  assert.equal(h.calls.at(-1).at(-1), 12);
  await h.call("download:start", TRACK, undefined, "high", false, "mp3", "192", undefined, NAME_OPTIONS, "off", 0);
  assert.equal(h.calls.at(-1).at(-1), 0);
  await h.call("download:start", TRACK, undefined, "high", false, "mp3", "192", undefined, NAME_OPTIONS, "off");
  assert.equal(h.calls.at(-1).at(-1), undefined, "omitted gain arrives as undefined (0 dB default)");
  for (const bad of [-13, 13, 2.5, -0.5, "6", "loud", null, NaN, Infinity, {}, [], true]) {
    await assert.rejects(
      h.call("download:start", TRACK, undefined, "high", false, "mp3", "192", undefined, NAME_OPTIONS, "off", bad),
      /Invalid download gain/,
      `rejects ${String(bad)}`
    );
  }
  assert.equal(h.calls.length, 4, "rejected gains never reach enqueueDownload");
});
