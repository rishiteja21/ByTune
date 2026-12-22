/**
 * Your Library's playlist list in the left panel (src/components/Sidebar.tsx), Spotify-style: a
 * folder is one row with a chevron; opening it out shows the playlists filed in it indented under
 * its row. Sample data: one folder "Road trip" holding a Spotify playlist and an Apple Music one.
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
      export { useUI } from "./src/stores/ui";
      export { useLibraryTree } from "./src/stores/libraryTree";
      export { useSpotify } from "./src/lib/spotify";
      export { useAppleMusic } from "./src/lib/appleMusic";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "tsx",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent",
  external: ["react", "react/jsx-runtime", "react-dom", "lucide-react"],
});
const module = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
const { Sidebar, useLibrary, usePlayer, useUI, useLibraryTree, useSpotify, useAppleMusic } = module.exports;

globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.requestAnimationFrame = window.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.DragEvent = dom.window.Event;

const song = (id) => ({ id, title: `Song ${id}`, artist: "Artist", duration: 180, thumb: `https://covers.example/${id}.jpg` });

function seed() {
  useLibrary.setState({
    folders: [
      { id: "f1", name: "Road trip", createdAt: 1 },
      { id: "f2", name: "Empty", createdAt: 2 },
    ],
    playlists: [
      { id: "p1", name: "Morning", tracks: [song("a")], createdAt: 1, folderId: "f1", from: { app: "spotify" } },
      { id: "p2", name: "Night", tracks: [song("b")], createdAt: 2, folderId: "f1", from: { app: "apple" } },
      { id: "p3", name: "Alone", tracks: [song("c")], createdAt: 3 },
    ],
    followedArtists: [],
    liked: [],
    downloads: {},
    libraryOrder: [],
    pinnedSingles: { liked: true, spotify: true, replay: true, downloads: true, local: true, v2: true },
  });
  usePlayer.setState({ queue: [], index: 0, playing: false, playingFrom: null });
  useUI.setState({ view: { name: "home" }, navPast: [], navFuture: [] });
  useLibraryTree.setState({ expanded: [] });
  useSpotify.setState({ status: { connected: false }, playlists: [], connecting: false });
  useAppleMusic.setState({ status: { connected: false }, playlists: [], connecting: false });
}

const panel = () => document.getElementById("library-panel");
const rows = () => [...panel().querySelectorAll("[role=button]")];
/** A row's title: the first FitText, so a playlist naming its folder in a subtitle isn't matched. */
const titleOf = (el) => el.querySelector(".fit-text")?.textContent ?? "";
const rowOf = (title) => rows().find((el) => titleOf(el) === title);
const titles = () => rows().map(titleOf).filter(Boolean);

let root;
let host;
async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(React.createElement(Sidebar, { rail: false })));
  return {
    redraw: async () => {
      await act(async () => root.render(React.createElement(Sidebar, { rail: false })));
    },
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("a folder's chevron opens it out, its playlists indented under its row", async () => {
  seed();
  const h = await mount();
  try {
    // Closed: a folder is one row, and its playlists aren't listed on their own.
    assert.deepEqual(titles(), ["Liked Songs", "My Space", "Replay", "Downloads", "Local Music", "Alone", "Road trip", "Empty"]);

    await act(async () => {
      panel().querySelector('[aria-label="Show the playlists in Road trip"]').click();
    });
    assert.deepEqual(titles(), ["Liked Songs", "My Space", "Replay", "Downloads", "Local Music", "Alone", "Road trip", "Morning", "Night", "Open folder", "Empty"],
      "opened: the playlists it holds come right under its own row, with a way to its page");

    // A nested theme stays indented (the row carries its own class), while the sibling folder keeps its lead.
    assert.ok(rowOf("Morning").className.includes("pl-14"), "indented under its folder");
    assert.notEqual(rowOf("Road trip").className.includes("pl-14"), true);
  } finally {
    await h.close();
  }
});

test("clicking a folder row opens it out in place; its page is a double-click or its menu", async () => {
  seed();
  const h = await mount();
  try {
    await act(async () => rowOf("Road trip").click());
    assert.deepEqual(useLibraryTree.getState().expanded, ["f1"], "the row itself opens the folder out");
    assert.deepEqual(useUI.getState().view, { name: "home" }, "and the page never changes");
    assert.deepEqual(useUI.getState().navPast, [], "no history step, so Back still leaves for home");

    const folder = rowOf("Road trip");
    await act(async () => folder.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })));
    assert.deepEqual(useUI.getState().view, { name: "folder", param: "f1" }, "a double-click opens the folder's page");

    useUI.setState({ view: { name: "home" }, navPast: [], navFuture: [] });
    await h.redraw();
    await act(async () => rowOf("Road trip").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 })));
    assert.ok(useUI.getState().contextMenu.items.some((i) => i.label === "Open folder"), "and its menu carries it");
  } finally {
    await h.close();
  }
});

test("a folder with nothing filed in it has no chevron, and opens its page on a click", async () => {
  seed();
  const h = await mount();
  try {
    assert.equal(panel().querySelector('[aria-label="Show the playlists in Empty"]'), null);
    await act(async () => rowOf("Empty").click());
    assert.deepEqual(useUI.getState().view, { name: "folder", param: "f2" }, "nothing to open out, so the page is the only thing it can do");
  } finally {
    await h.close();
  }
});

test("an open folder has an Open folder row that opens its page in one click", async () => {
  seed();
  useLibraryTree.setState({ expanded: ["f1"] });
  const h = await mount();
  try {
    const open = rowOf("Open folder");
    assert.ok(open, "the page is no longer hidden behind a double-click");
    assert.ok(open.className.includes("pl-14"), "indented under its folder");
    await act(async () => open.click());
    assert.deepEqual(useUI.getState().view, { name: "folder", param: "f1" });
  } finally {
    await h.close();
  }
});

test("a playlist in a folder shows the app it came from on its cover", async () => {
  seed();
  useLibraryTree.setState({ expanded: ["f1"] });
  const h = await mount();
  try {
    assert.equal(rowOf("Morning").querySelector(".playlist-source")?.getAttribute("aria-label"), "From Spotify");
    assert.equal(rowOf("Night").querySelector(".playlist-source")?.getAttribute("aria-label"), "From Apple Music");
    assert.equal(rowOf("Alone").querySelector(".playlist-source"), null, "a playlist made here has no app to name");
  } finally {
    await h.close();
  }
});

test("a folder holding the open page stays lit", async () => {
  seed();
  useLibraryTree.setState({ expanded: ["f1"] });
  useUI.setState({ view: { name: "playlist", param: "p1" }, navPast: [], navFuture: [] });
  const h = await mount();
  try {
    assert.ok(rowOf("Road trip").className.includes("bg-ink-hi/[0.08]"), "the folder stays lit while a playlist inside it is open");
    assert.equal(rowOf("Road trip").getAttribute("aria-current"), null, "but the page is the playlist, not the folder");
    assert.equal(rowOf("Morning").getAttribute("aria-current"), "page");
    assert.equal(rowOf("Night").getAttribute("aria-current"), null);
  } finally {
    await h.close();
  }
});

test("the connected accounts' playlists sit flat in the sidebar, no group rows, and open in one click", async () => {
  seed();
  useSpotify.setState({
    status: { connected: true, name: "Akshith" },
    playlists: [
      { id: "sp1", name: "Running mix", owner: "Akshith", thumb: "https://covers.example/sp1.jpg" },
      { id: "liked", name: "Liked Songs", owner: "Akshith" },
      { id: "sp2", name: "By a friend", owner: "Sam", thumb: "https://covers.example/sp2.jpg" },
    ],
  });
  useAppleMusic.setState({
    status: { connected: true },
    playlists: [{ id: "ap1", name: "Rainy reading", thumb: "https://covers.example/ap1.jpg" }],
  });
  const h = await mount();
  try {
    // No group rows, and no walk through My Space: each account playlist is its own row beside
    // the user's playlists, marked by the badge on its cover.
    const list = titles();
    assert.equal(rowOf("Spotify"), undefined, "no Spotify group row");
    assert.equal(rowOf("Apple Music"), undefined, "no Apple Music group row");
    assert.ok(list.indexOf("Running mix") > -1, "its account playlists are listed directly");
    assert.ok(list.indexOf("Rainy reading") > -1);
    assert.ok(list.indexOf("Spotify Liked Songs") > -1, "renamed, so it doesn't collide with ByTune's Liked Songs");
    assert.ok(list.indexOf("Spotify Liked Songs") < list.indexOf("Running mix"), "Liked Songs first, the way Spotify lists it");
    assert.ok(list.indexOf("Liked Songs") < list.indexOf("Spotify Liked Songs"), "ByTune's own Liked Songs stays");

    const running = rowOf("Running mix");
    assert.notEqual(running.className.includes("pl-14"), true, "not nested under a group");
    assert.equal(running.querySelector(".playlist-source")?.getAttribute("aria-label"), "From Spotify");
    assert.equal(rowOf("Rainy reading").querySelector(".playlist-source")?.getAttribute("aria-label"), "From Apple Music");

    await act(async () => running.click());
    assert.deepEqual(useUI.getState().view, { name: "spotify", param: "sp1" }, "one click opens the account playlist");
    assert.deepEqual(useUI.getState().navPast.at(-1)?.view, { name: "home" }, "and one Back returns");
    assert.equal(rowOf("Running mix").getAttribute("aria-current"), "page");

    await act(async () => rowOf("Rainy reading").click());
    assert.deepEqual(useUI.getState().view, { name: "apple", param: "ap1" }, "an Apple Music playlist is also one click, with no trip back to My Space");
  } finally {
    await h.close();
  }
});

test("a long account list stops at eight rows and offers one Show all row", async () => {
  seed();
  useSpotify.setState({
    status: { connected: true, name: "Akshith" },
    playlists: [
      { id: "liked", name: "Liked Songs", owner: "Akshith" },
      ...Array.from({ length: 9 }, (_, i) => ({ id: `sp${i}`, name: `Mix ${i}`, owner: "Akshith", thumb: `https://covers.example/sp${i}.jpg` })),
    ],
  });
  const h = await mount();
  try {
    assert.ok(rowOf("Spotify Liked Songs"), "Liked Songs comes first and stays");
    assert.ok(rowOf("Mix 6"), "the first eight account rows show (Liked + Mix 0..6)");
    assert.equal(rowOf("Mix 7"), undefined, "the rest stay out of the sidebar");
    const more = rowOf("Show all 10 Spotify playlists");
    assert.ok(more, "and one row leads to the full list");
    await act(async () => more.click());
    assert.deepEqual(useUI.getState().view, { name: "spotify" }, "which opens the app page in My Space");
  } finally {
    await h.close();
  }
});

test("an account with a session problem keeps cached playlists and shows a reconnect row", async () => {
  seed();
  useSpotify.setState({
    status: { connected: true, name: "Akshith", problem: "session has ended" },
    playlists: [{ id: "sp1", name: "Running mix", owner: "Akshith", thumb: "https://covers.example/sp1.jpg" }],
  });
  const h = await mount();
  try {
    assert.ok(rowOf("Running mix"), "cached playlists stay in the panel instead of vanishing");
    const reconnect = rowOf("Reconnect Spotify");
    assert.ok(reconnect, "with a row that says the session needs reconnecting");
    assert.match(reconnect.textContent ?? "", /session has ended/);
    await act(async () => reconnect.click());
    assert.deepEqual(useUI.getState().view, { name: "spotify" }, "opening the app page to reconnect");

    await act(async () => useSpotify.setState({ playlists: [] }));
    useUI.setState({ view: { name: "home" }, navPast: [], navFuture: [] });
    await h.redraw();
    assert.ok(rowOf("Reconnect Spotify"), "still there when there are no cached playlists to show");
  } finally {
    await h.close();
  }
});

test("no account playlists appear while nothing is connected", async () => {
  seed();
  const h = await mount();
  try {
    assert.equal(rowOf("Spotify"), undefined);
    assert.equal(rowOf("Apple Music"), undefined);
    assert.equal(panel().querySelector('[aria-label="From Spotify"]'), null);
  } finally {
    await h.close();
  }
});
