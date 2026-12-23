/**
 * Downloads view time remaining: the real DownloadsView in jsdom with the real
 * library store. An active download shows its real estimate only when the total
 * size and the estimate are known. Unknown totals, queued rows, failed rows,
 * done rows and converting rows never show a time left.
 */
import test from "node:test";
import assert from "node:assert/strict";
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
      `export { formatEta } from "./src/lib/download-eta";`,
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
const { DownloadsView, useLibrary, useUI, formatEta } = module.exports;

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const track = (id, title) => ({ id, title, artist: "Artist", duration: 180, thumb: "" });
const item = (id, title, fields) => ({
  track: track(id, title),
  path: null,
  status: "downloading",
  progress: 0,
  downloaded: 0,
  total: 0,
  ...fields,
});

async function mount(downloads) {
  useLibrary.setState({ downloads });
  useUI.setState({ dialog: null, contextMenu: null, toasts: [] });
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
  };
  const root = createRoot(document.getElementById("root"));
  await act(async () => root.render(React.createElement(DownloadsView)));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  const rows = () => [...document.querySelectorAll(".tl-row")];
  return {
    rows,
    rowText: (title) => {
      const row = rows().find((r) => r.textContent.includes(title));
      assert.ok(row, `row for ${title} is shown`);
      return row.textContent.replace(/\s+/g, " ").trim();
    },
    close: async () => {
      await act(async () => root.unmount());
      dom.window.close();
    },
  };
}

test("an active download shows the percent and the real time left", async () => {
  const h = await mount({
    a: item("a", "Alpha", { progress: 0.42, downloaded: 420, total: 1000, etaSeconds: 120 }),
  });
  try {
    assert.match(h.rowText("Alpha"), /Downloading · 42% · 2 min left/);
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("an unknown total size shows no time left", async () => {
  const h = await mount({
    a: item("a", "Alpha", { progress: 0.42, downloaded: 420, total: 0, etaSeconds: 120 }),
  });
  try {
    const text = h.rowText("Alpha");
    assert.match(text, /Downloading · 42%/);
    assert.ok(!/left/.test(text), `no time left with an unknown total: ${text}`);
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("a missing or stalled estimate shows no time left", async () => {
  const h = await mount({
    a: item("a", "Alpha", { progress: 0.5, downloaded: 500, total: 1000, etaSeconds: null }),
    b: item("b", "Beta", { progress: 0.5, downloaded: 500, total: 1000 }),
  });
  try {
    const alpha = h.rowText("Alpha");
    const beta = h.rowText("Beta");
    assert.match(alpha, /Downloading · 50%/);
    assert.ok(!/left/.test(alpha), `null estimate shows no time: ${alpha}`);
    assert.match(beta, /Downloading · 50%/);
    assert.ok(!/left/.test(beta), `missing estimate shows no time: ${beta}`);
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("a converting row keeps its own text and never shows a time left", async () => {
  const h = await mount({
    a: item("a", "Alpha", {
      stage: "converting",
      progress: 0.36,
      downloaded: 360,
      total: 1000,
      etaSeconds: 30,
    }),
    b: item("b", "Beta", { stage: "converting", progress: 0, downloaded: 0, total: 0, etaSeconds: 45 }),
  });
  try {
    const alpha = h.rowText("Alpha");
    const beta = h.rowText("Beta");
    assert.match(alpha, /Converting to MP3 · 36%/);
    assert.ok(!/left/.test(alpha), `converting has no time left: ${alpha}`);
    assert.match(beta, /Converting to MP3\.\.\./);
    assert.ok(!/left/.test(beta), `converting with no length has no time left: ${beta}`);
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("MP3 rows show the download gain and M4A or 0 dB rows stay plain", async () => {
  const h = await mount({
    a: item("a", "Alpha", { status: "done", format: "mp3", gainDb: 6, path: "/dl/Alpha.mp3", progress: 1 }),
    b: item("b", "Beta", { stage: "converting", format: "mp3", gainDb: -6, progress: 0.36, downloaded: 360, total: 1000 }),
    c: item("c", "Gamma", { status: "done", format: "m4a", gainDb: 6, path: "/dl/Gamma.m4a", progress: 1 }),
    d: item("d", "Delta", { status: "done", format: "mp3", gainDb: 0, path: "/dl/Delta.mp3", progress: 1 }),
  });
  try {
    assert.match(h.rowText("Alpha"), /Saved · \+6 dB gain/, "a saved MP3 with gain shows it");
    assert.match(h.rowText("Beta"), /Converting to MP3 \(-6 dB\) · 36%/, "a converting MP3 shows the gain being applied");
    assert.match(h.rowText("Gamma"), /Saved/);
    assert.ok(!/gain/.test(h.rowText("Gamma")), "an M4A row never shows the MP3 gain");
    assert.match(h.rowText("Delta"), /Saved/);
    assert.ok(!/gain/.test(h.rowText("Delta")), "a 0 dB MP3 row adds no gain text");
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("queued, failed and done rows show no time left", async () => {
  const h = await mount({
    a: item("a", "Alpha", { status: "queued", etaSeconds: 60 }),
    b: item("b", "Beta", { status: "failed", etaSeconds: 60 }),
    c: item("c", "Gamma", { status: "done", path: "/tmp/bytune-downloads/Gamma.mp3", progress: 1, etaSeconds: 60 }),
  });
  try {
    const alpha = h.rowText("Alpha");
    const beta = h.rowText("Beta");
    const gamma = h.rowText("Gamma");
    assert.match(alpha, /Waiting to download/);
    assert.ok(!/left/.test(alpha), `queued shows no time: ${alpha}`);
    assert.match(beta, /Couldn't download/);
    assert.ok(!/left/.test(beta), `failed shows no time: ${beta}`);
    assert.match(gamma, /Saved/);
    assert.ok(!/left/.test(gamma), `done shows no time: ${gamma}`);
  } finally {
    useLibrary.setState({ downloads: {} });
    await h.close();
  }
});

test("formatEta returns short real strings and null for unsafe input", () => {
  assert.equal(formatEta(45), "45 sec left");
  assert.equal(formatEta(1), "1 sec left");
  assert.equal(formatEta(59), "59 sec left");
  assert.equal(formatEta(60), "1 min left");
  assert.equal(formatEta(120), "2 min left");
  assert.equal(formatEta(125), "3 min left");
  assert.equal(formatEta(3599), "59 min left");
  assert.equal(formatEta(3600), "1 hr 0 min left");
  assert.equal(formatEta(3900), "1 hr 5 min left");
  for (const bad of [null, undefined, 0, -5, NaN, Infinity]) {
    assert.equal(formatEta(bad), null, `formatEta(${String(bad)}) is null`);
  }
});
