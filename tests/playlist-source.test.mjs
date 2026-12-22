/**
 * Where a playlist came from, drawn on its artwork (src/components/PlaylistSource): a playlist brought
 * in from Spotify or Apple Music wears that app's mark on its cover in the left panel's rows, so the
 * app it came from reads at a glance. A playlist made here has no app to name and gets no mark.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import React, { act } from "react";

const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.bytune = { readData: async () => null, writeData: async () => undefined };
window.bytune = globalThis.bytune;

const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  stdin: {
    contents: `export { Sidebar } from "./src/components/Sidebar";
      export { useLibrary } from "./src/stores/library";
      export { usePlayer } from "./src/stores/player";
      export { useUI } from "./src/stores/ui";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "tsx",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent",
  external: ["react", "react/jsx-runtime", "react-dom", "lucide-react"],
});
const module = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
const { Sidebar, useLibrary, usePlayer, useUI } = module.exports;

globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.requestAnimationFrame = window.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.DragEvent = dom.window.Event;

const song = (id) => ({ id, title: `Song ${id}`, artist: "Artist", duration: 180, thumb: `https://covers.example/${id}.jpg` });

function seed() {
  useLibrary.setState({
    folders: [],
    playlists: [
      { id: "p1", name: "From Spotify", tracks: [song("a")], createdAt: 1, from: { app: "spotify" } },
      { id: "p2", name: "From Apple", tracks: [song("b")], createdAt: 2, from: { app: "apple" } },
      { id: "p3", name: "Made here", tracks: [song("c")], createdAt: 3 },
    ],
    followedArtists: [],
    liked: [],
    downloads: {},
    libraryOrder: [],
    pinnedSingles: { liked: true, spotify: true, replay: true, downloads: true, local: true, v2: true },
  });
  usePlayer.setState({ queue: [], index: 0, playing: false, playingFrom: null });
  useUI.setState({ view: { name: "home" }, navPast: [], navFuture: [] });
}

const panel = () => document.getElementById("library-panel");
const rows = () => [...panel().querySelectorAll("[role=button]")];
const titleOf = (el) => el.querySelector(".fit-text")?.textContent ?? "";
const rowOf = (title) => rows().find((el) => titleOf(el) === title);

let root;
let host;
async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(React.createElement(Sidebar, { rail: false })));
  return {
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("a playlist from Spotify or Apple Music wears that app's mark on its cover in the panel", async () => {
  seed();
  const h = await mount();
  try {
    const badge = (title) => rowOf(title).querySelector(".playlist-source");
    assert.equal(badge("From Spotify").getAttribute("aria-label"), "From Spotify");
    assert.equal(badge("From Apple").getAttribute("aria-label"), "From Apple Music");
    assert.equal(badge("Made here"), null, "a playlist made here has no app to name");
    // The mark lives on the row's own cover, so it reads as part of the picture.
    assert.ok(badge("From Spotify").closest("span.relative").querySelector("img"), "drawn over the row's cover");
  } finally {
    await h.close();
  }
});
