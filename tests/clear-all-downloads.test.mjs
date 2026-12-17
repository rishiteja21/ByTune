/**
 * Clear all downloads: the Downloads view button, its confirmation dialog, and
 * the clear flow that cancels unfinished rows through the bridge and clears the
 * library store without touching saved files on disk.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import React, { act } from "react";

const environment = new JSDOM("<div></div>", { url: "http://localhost" });
globalThis.window = environment.window;
globalThis.document = environment.window.document;
globalThis.bytune = { readData: async () => null, writeData: async () => undefined };
const { createRoot } = await import("react-dom/client");

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { outputFiles } = await build({
  stdin: {
    contents: [
      `export { DownloadsView } from "./src/views/DownloadsView";`,
      `export { useLibrary } from "./src/stores/library";`,
      `export { useUI } from "./src/stores/ui";`,
    ].join("\n"),
    resolveDir: ROOT,
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
  logLevel: "silent",
  loader: { ".svg": "dataurl" },
  external: ["react", "react/jsx-runtime", "react-dom", "lucide-react"],
});
const module = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
const { DownloadsView, useLibrary, useUI } = module.exports;

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const track = (id, title) => ({ id, title, artist: "Artist", duration: 180, thumb: "" });
const done = (id, title, filePath) => ({
  track: track(id, title),
  path: filePath,
  status: "done",
  progress: 1,
  downloaded: 0,
  total: 0,
});

async function mount(element, bridge = {}) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.bytune = {
    ...globalThis.bytune,
    openPath: async () => "",
    defaultDownloadDir: async () => "/tmp/bytune-downloads",
    revealPath: () => {},
    ...bridge,
  };
  const root = createRoot(document.getElementById("root"));
  await act(async () => root.render(element));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return {
    text: () => document.body.textContent,
    close: async () => {
      await act(async () => root.unmount());
      dom.window.close();
    },
  };
}

test("clearDownloads empties the list and keeps the rest of the library", () => {
  useLibrary.setState({
    liked: [track("liked1", "Liked")],
    playlists: [{ id: "pl1", name: "Mix", tracks: [], createdAt: 1 }],
    downloads: {
      a: done("a", "Alpha", "/tmp/a.mp3"),
      b: { ...done("b", "Beta", null), status: "failed", path: null },
    },
  });
  useLibrary.getState().clearDownloads();
  const state = useLibrary.getState();
  assert.deepEqual(state.downloads, {});
  assert.deepEqual(state.liked.map((t) => t.id), ["liked1"]);
  assert.deepEqual(state.playlists.map((p) => p.id), ["pl1"]);
});

test("Clear all is hidden when there are no downloads and shown with rows", async () => {
  useUI.setState({ dialog: null, contextMenu: null });
  useLibrary.setState({ downloads: {} });
  let h = await mount(React.createElement(DownloadsView));
  try {
    assert.equal(document.querySelector('[aria-label="Clear all downloads"]'), null);
  } finally {
    await h.close();
  }
  useLibrary.setState({ downloads: { a: done("a", "Alpha", "/tmp/a.mp3") } });
  h = await mount(React.createElement(DownloadsView));
  try {
    const button = document.querySelector('[aria-label="Clear all downloads"]');
    assert.ok(button);
    assert.match(button.textContent, /Clear all/);
  } finally {
    await h.close();
  }
});

test("Clear all asks first, then cancels unfinished rows and removes every row without deleting files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bytune-clear-all-"));
  const savedFile = path.join(dir, "Artist - Alpha.mp3");
  fs.writeFileSync(savedFile, "audio");
  const cancelled = [];
  useUI.setState({ dialog: null, contextMenu: null });
  useLibrary.setState({
    liked: [track("liked1", "Liked")],
    playlists: [{ id: "pl1", name: "Mix", tracks: [], createdAt: 1 }],
    downloads: {
      done: done("done", "Alpha", savedFile),
      failed: { ...done("failed", "Beta", null), status: "failed", path: null },
      running: { ...done("running", "Gamma", null), status: "downloading", path: null, progress: 0.4 },
      queued: { ...done("queued", "Delta", null), status: "queued", path: null, progress: 0 },
    },
  });
  const h = await mount(React.createElement(DownloadsView), {
    cancelDownload: async (id) => {
      cancelled.push(id);
      return true;
    },
  });
  try {
    await act(async () => document.querySelector('[aria-label="Clear all downloads"]').click());
    const dialog = useUI.getState().dialog;
    assert.ok(dialog, "clicking Clear all opens a confirmation dialog");
    assert.equal(dialog.title, "Clear all downloads?");
    assert.equal(dialog.confirmLabel, "Clear all");
    assert.equal(dialog.danger, true);
    assert.match(dialog.body, /list of downloads/i);
    assert.match(dialog.body, /saved on your computer stay on disk/i);
    assert.match(dialog.body, /Unfinished downloads stop/i);
    assert.match(dialog.body, /temporary files/i);
    assert.equal(Object.keys(useLibrary.getState().downloads).length, 4, "opening the dialog does not clear rows yet");

    await act(async () => {
      dialog.onConfirm("");
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.deepEqual(useLibrary.getState().downloads, {}, "every row is removed");
    for (const id of ["done", "failed", "running", "queued"]) {
      assert.ok(cancelled.includes(id), `${id} is cancelled through the bridge`);
    }
    assert.deepEqual(useLibrary.getState().liked.map((t) => t.id), ["liked1"]);
    assert.deepEqual(useLibrary.getState().playlists.map((p) => p.id), ["pl1"]);
    assert.equal(fs.existsSync(savedFile), true, "downloaded files stay on disk");
    assert.equal(fs.readFileSync(savedFile, "utf8"), "audio");
  } finally {
    await h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
