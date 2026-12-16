/**
 * Transition view (src/components/TransitionView.tsx): pure curve, handle,
 * clock and label helpers, plus jsdom render checks with the real stores and
 * React: the compact player-bar strip, the full Now Playing card, editable
 * handles and type overrides, the cut marker, the running plus next dual view
 * and reduced motion (no requestAnimationFrame loop).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Bundle only the pure helpers by stubbing every UI dependency. */
async function buildPure() {
  const stubs = {
    react: "export const useEffect=()=>{};export const useLayoutEffect=()=>{};export const useRef=()=>null;export const useState=()=>[0,()=>{}];",
    "react/jsx-runtime": "export const jsx=()=>null;export const jsxs=()=>null;export const Fragment=Symbol('f');",
    "lucide-react": "export const ArrowRight=()=>null;export const RotateCcw=()=>null;",
    "../stores/transition": "export const useTransition=()=>0;",
    "../stores/settings": "export const useSettings=()=>false;",
    "../stores/ui": "export const useUI=()=>({nowPlayingOpen:false});",
    "../lib/palette": "export const useArtworkPalette=()=>({accent:'255 255 255'});",
    "../lib/format": "export const shortTitle=(t)=>t;",
  };
  const names = Object.keys(stubs).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const { outputFiles } = await build({
    entryPoints: [path.join(root, "src/components/TransitionView.tsx")],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    jsx: "automatic",
    plugins: [
      {
        name: "stub-ui",
        setup(b) {
          b.onResolve({ filter: new RegExp(`^(${names})$`) }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: stubs[a.path] ?? "export default {};", loader: "js" }));
        },
      },
    ],
  });
  mkdirSync(path.join(root, ".test-build"), { recursive: true });
  const out = path.join(root, `.test-build/transition-view-pure-${process.pid}.mjs`);
  writeFileSync(out, outputFiles[0].text);
  return import(pathToFileURL(out).href);
}

/** Bundle the real components, stores and React into one browser-ready script. */
async function buildDom() {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import { act } from "react";
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import { TransitionBar, NowPlayingTransition } from "./src/components/TransitionView";
        import { useTransition } from "./src/stores/transition";
        import { useSettings } from "./src/stores/settings";
        import { useUI } from "./src/stores/ui";
        import { planTransition } from "./src/lib/transition-plan";
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const roots = new Map();
        function renderView(which) {
          const container = document.getElementById("root");
          let root = roots.get("root");
          if (!root) { root = createRoot(container); roots.set("root", root); }
          flushSync(() => root.render(which === "bar" ? <TransitionBar /> : <NowPlayingTransition />));
        }
        const run = async (fn) => { await act(async () => { fn(); }); };
        globalThis.TV = {
          planTransition, useTransition, useSettings, useUI,
          async reset() {
            await run(() => {
              useTransition.setState({ overrides: {}, active: null, next: null });
              useSettings.setState({ reduceAnimation: false });
              useUI.setState({ nowPlayingOpen: false });
            });
          },
          async renderBar() { await run(() => renderView("bar")); },
          async renderPanel() { await run(() => renderView("panel")); },
          async setNext(plan, from, to) { await run(() => useTransition.setState({ active: null, next: { plan, from, to } })); },
          async setActive(plan, from, to, next = null, paused = false) {
            await run(() =>
              useTransition.setState({
                active: {
                  plan, from, to,
                  startedAt: performance.now() - 1000,
                  durMs: Math.max(1, plan.fadeSec * 1000),
                  pausedAt: paused ? performance.now() : null,
                },
                next,
              })
            );
          },
          async setReduceMotion(v) { await run(() => useSettings.setState({ reduceAnimation: v })); },
          async clickText(text) {
            await run(() => {
              const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
              if (!btn) throw new Error("button not found: " + text);
              btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            });
          },
          async key(selector, key) {
            await run(() => {
              const el = document.querySelector(selector);
              if (!el) throw new Error("element not found: " + selector);
              el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
            });
          },
          async unmount() {
            await run(() => {
              for (const r of roots.values()) r.unmount();
              roots.clear();
            });
          },
        };
      `,
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    format: "iife",
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    logLevel: "silent",
  });
  return outputFiles[0].text;
}

const helpers = await buildPure();
const domCode = await buildDom();

const fadePlan = {
  fromId: "a",
  toId: "b",
  type: "fade",
  fadeSec: 6,
  outAt: 192,
  inAt: 1,
  fromDuration: 200,
  toDuration: 180,
  auto: true,
  overridden: false,
  beatsAligned: false,
  reason: "Beats and key match",
  bpmFrom: 120,
  bpmTo: 120,
  tempoMatch: true,
  keyFrom: { tonic: 0, mode: "major", name: "C major", camelot: "8B", confidence: 0.9 },
  keyTo: { tonic: 7, mode: "major", name: "G major", camelot: "9B", confidence: 0.9 },
  keyMatch: true,
  sliceSec: null,
  repeats: null,
};

/* ================================================================ pure math */

test("fade curve is equal power and matches the engine law", () => {
  const plan = { type: "fade", repeats: null };
  assert.equal(helpers.curveAt(plan, "out", 0), 1);
  assert.equal(helpers.curveAt(plan, "in", 0), 0);
  assert.ok(Math.abs(helpers.curveAt(plan, "out", 0.5) - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(helpers.curveAt(plan, "in", 0.5) - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(helpers.curveAt(plan, "out", 1)) < 1e-12);
  assert.equal(helpers.curveAt(plan, "in", 1), 1);
  for (const t of [0.1, 0.25, 0.6, 0.9]) {
    const out = helpers.curveAt(plan, "out", t);
    const inc = helpers.curveAt(plan, "in", t);
    assert.ok(Math.abs(out * out + inc * inc - 1) < 1e-12, `constant power at ${t}`);
  }
  assert.equal(helpers.curveAt(plan, "out", -1), 1, "clamped low");
  assert.equal(helpers.curveAt(plan, "in", 5), 1, "clamped high");
});

test("echo out decays in pulses while the incoming song rises; cut is a step", () => {
  const echo = { type: "echo", repeats: 4 };
  assert.ok(Math.abs(helpers.curveAt(echo, "out", 0) - 1) < 1e-12);
  assert.ok(Math.abs(helpers.curveAt(echo, "out", 0.25) - 0.62) < 1e-12, "second pulse starts at 0.62");
  assert.ok(Math.abs(helpers.curveAt(echo, "out", 0.5) - 0.62 * 0.62) < 1e-12, "third pulse decays again");
  assert.ok(helpers.curveAt(echo, "out", 0.24) > helpers.curveAt(echo, "out", 0.25), "pulse drops at the boundary");
  assert.ok(helpers.curveAt(echo, "out", 0.9) < helpers.curveAt(echo, "out", 0.3), "later pulses are quieter");
  assert.ok(Math.abs(helpers.curveAt(echo, "in", 0.5) - Math.SQRT1_2) < 1e-12);
  assert.equal(helpers.curveAt(echo, "in", 1), 1);

  const cut = { type: "cut", repeats: null };
  assert.equal(helpers.curveAt(cut, "out", 0.99), 1);
  assert.equal(helpers.curveAt(cut, "out", 1), 0);
  assert.equal(helpers.curveAt(cut, "in", 0), 0);
  assert.equal(helpers.curveAt(cut, "in", 0.01), 1);
});

test("overlap width maps to the 12 s scale and clamps", () => {
  assert.equal(helpers.widthFractionForLength(0), 0);
  assert.equal(helpers.widthFractionForLength(-4), 0);
  assert.equal(helpers.widthFractionForLength(6), 0.5);
  assert.ok(Math.abs(helpers.widthFractionForLength(0.5) - 0.5 / 12) < 1e-12);
  assert.equal(helpers.widthFractionForLength(50), 0.86);
  assert.equal(helpers.widthFractionForLength(Number.NaN), 0);

  const g = helpers.bandGeometry(400, { type: "fade", fadeSec: 6 });
  assert.equal(g.pad, 12);
  assert.equal(g.usable, 376);
  assert.equal(g.bandWidth, 188);
  assert.equal(g.startX, 106);
  assert.equal(g.endX, 294);
  assert.equal(g.startX + g.endX, 400, "the band is centred");
  const cut = helpers.bandGeometry(400, { type: "cut", fadeSec: 0 });
  assert.equal(cut.bandWidth, 0);
  assert.equal(cut.startX, 200);
  assert.equal(cut.endX, 200);
  const compact = helpers.bandGeometry(400, { type: "fade", fadeSec: 6 }, true);
  assert.equal(compact.pad, 6);
  assert.equal(compact.usable, 388);
});

test("dragging overlap handles changes the length, both sides grow outward, clamped and rounded", () => {
  // 240 px usable: 12 s / 240 px = 0.05 s per pixel.
  assert.equal(helpers.fadeSecFromDrag(6, 24, 240, "end"), 7.2, "end handle right lengthens");
  assert.equal(helpers.fadeSecFromDrag(6, -24, 240, "end"), 4.8, "end handle left shortens");
  assert.equal(helpers.fadeSecFromDrag(6, -24, 240, "start"), 7.2, "start handle left lengthens");
  assert.equal(helpers.fadeSecFromDrag(6, 24, 240, "start"), 4.8, "start handle right shortens");
  assert.equal(helpers.fadeSecFromDrag(6, 2, 240, "end"), 6.1, "0.1 s steps");
  assert.equal(helpers.fadeSecFromDrag(11.8, 1000, 240, "end"), 12, "upper clamp");
  assert.equal(helpers.fadeSecFromDrag(0.6, 1000, 240, "end"), 12);
  assert.equal(helpers.fadeSecFromDrag(0.6, -1000, 240, "end"), 0.5, "lower clamp");
  assert.equal(helpers.fadeSecFromDrag(7.25, 10, 0, "end"), 7.3, "no width: start value rounded");
});

test("playhead progress follows the active clock and freezes when paused", () => {
  const a = { startedAt: 1000, durMs: 4000, pausedAt: null };
  assert.equal(helpers.planProgress(a, 1000), 0);
  assert.equal(helpers.planProgress(a, 2000), 0.25);
  assert.equal(helpers.planProgress(a, 9000), 1, "clamped at the end");
  assert.equal(helpers.planProgress(a, 500), 0, "clamped before the start");
  assert.equal(helpers.planProgress({ startedAt: 1000, durMs: 4000, pausedAt: 2500 }, 999999), 0.375, "paused clock holds");
  assert.equal(helpers.planProgress({ startedAt: 1000, durMs: 0, pausedAt: null }, 1000), 1);
});

test("headline, clock and tempo/key lines read cleanly", () => {
  assert.equal(helpers.planHeadline({ type: "fade", fadeSec: 6 }), "Fade 6.0 s");
  assert.equal(helpers.planHeadline({ type: "echo", fadeSec: 1.75 }), "Echo out 1.8 s");
  assert.equal(helpers.planHeadline({ type: "cut", fadeSec: 0 }), "Cut");
  assert.equal(helpers.formatClock(0), "0:00.0");
  assert.equal(helpers.formatClock(125.4), "2:05.4");
  assert.equal(helpers.formatClock(198), "3:18.0");
  assert.equal(helpers.formatClock(-3), "0:00.0");

  assert.equal(helpers.planTempoText({ bpmFrom: 120, bpmTo: 124, tempoMatch: true }), "120 to 124 BPM (matched)");
  assert.equal(helpers.planTempoText({ bpmFrom: 120, bpmTo: 140, tempoMatch: false }), "120 to 140 BPM (differ)");
  assert.equal(helpers.planTempoText({ bpmFrom: 120, bpmTo: 120, tempoMatch: null }), "120 to 120 BPM");
  assert.equal(helpers.planTempoText({ bpmFrom: 120, bpmTo: null, tempoMatch: null }), "120 BPM");
  assert.equal(helpers.planTempoText({ bpmFrom: null, bpmTo: null, tempoMatch: null }), "Tempo unknown");

  const c = fadePlan.keyFrom;
  const g = fadePlan.keyTo;
  assert.equal(helpers.planKeyText({ keyFrom: c, keyTo: g, keyMatch: true }), "C major (8B) to G major (9B) (compatible)");
  assert.equal(helpers.planKeyText({ keyFrom: c, keyTo: g, keyMatch: false }), "C major (8B) to G major (9B) (clash)");
  assert.equal(helpers.planKeyText({ keyFrom: c, keyTo: g, keyMatch: null }), "C major (8B) to G major (9B)");
  assert.equal(helpers.planKeyText({ keyFrom: c, keyTo: null, keyMatch: null }), "C major (8B)");
  assert.equal(helpers.planKeyText({ keyFrom: null, keyTo: null, keyMatch: null }), "Key unknown");
});

/* ==================================================================== DOM */

const from = { id: "a", title: "First Song", artist: "Artist A", duration: 200, thumb: "" };
const to = { id: "b", title: "Second Song", artist: "Artist B", duration: 180, thumb: "" };
const to2 = { id: "c", title: "Third Song", artist: "Artist C", duration: 190, thumb: "" };
const KEY_C = { tonic: 0, mode: "major", name: "C major", camelot: "8B", confidence: 0.9 };
const KEY_G = { tonic: 7, mode: "major", name: "G major", camelot: "9B", confidence: 0.9 };
const analysis = (over = {}) => ({
  head: 1,
  tail: 2,
  intro: { bpm: 120, at: 1.5 },
  outro: { bpm: 120, at: 195 },
  key: KEY_C,
  ...over,
});

async function page(t, { trackRaf = false } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost",
    pretendToBeVisual: true,
    runScripts: "outside-only",
  });
  const w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => null;
  // React's async act() flushes through a MessageChannel, which jsdom does not
  // supply. A timeout-backed pair keeps the process free to exit; Node's real
  // MessagePorts stay referenced after the test and would hold it open.
  w.MessageChannel = class {
    constructor() {
      const port1 = { onmessage: null };
      const port2 = { onmessage: null };
      port1.postMessage = (data) => w.setTimeout(() => port2.onmessage?.({ data }), 0);
      port2.postMessage = (data) => w.setTimeout(() => port1.onmessage?.({ data }), 0);
      this.port1 = port1;
      this.port2 = port2;
    }
  };
  w.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const raf = { calls: 0 };
  w.requestAnimationFrame = (cb) => {
    raf.calls++;
    return w.setTimeout(() => cb(16), 16);
  };
  w.cancelAnimationFrame = (id) => w.clearTimeout(id);
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: 64, width: 360, height: 64, toJSON() {} };
  };
  w.eval(domCode);
  const TV = w.TV;
  await TV.reset();
  t.after(async () => {
    try {
      await TV.unmount();
    } catch {
      /* already closed */
    }
    dom.window.close();
  });
  return { w, TV, root: w.document.getElementById("root"), raf };
}

function makePlan(TV, opts = {}) {
  return TV.planTransition({
    fromId: "a",
    toId: "b",
    fromDuration: 200,
    toDuration: 180,
    from: analysis(),
    to: analysis({ key: KEY_G }),
    fadeSec: 6,
    autoMix: true,
    edges: true,
    ...opts,
  });
}

test("bar and panel render nothing when no transition is planned or running", async (t) => {
  const { TV, root } = await page(t);
  await TV.renderBar();
  assert.equal(root.innerHTML, "");
  await TV.renderPanel();
  assert.equal(root.innerHTML, "");
});

test("player bar strip shows the planned transition, drag handles and Edit", async (t) => {
  const { TV, root } = await page(t);
  const plan = makePlan(TV);
  await TV.setNext(plan, from, to);
  await TV.renderBar();
  const bar = root.querySelector("[data-transition-bar]");
  assert.ok(bar, "compact transition bar is shown");
  assert.match(bar.textContent, /Next · Fade 6\.0 s/);
  const sliders = bar.querySelectorAll('[role="slider"]');
  assert.equal(sliders.length, 2, "start and end overlap handles");
  assert.equal(sliders[0].getAttribute("aria-valuemin"), "0.5");
  assert.equal(sliders[0].getAttribute("aria-valuemax"), "12");
  assert.equal(sliders[0].getAttribute("aria-valuenow"), "6");
  await TV.key('[role="slider"]', "ArrowRight");
  assert.equal(TV.useTransition.getState().overrides["a>b"].fadeSec, 6.5, "keyboard changes the next transition length");
  await TV.clickText("Edit");
  assert.equal(TV.useUI.getState().nowPlayingOpen, true, "Edit opens the full Now Playing view");
});

test("full panel shows the plan facts and applies type overrides with Reset", async (t) => {
  const { TV, root } = await page(t);
  const plan = makePlan(TV);
  await TV.setNext(plan, from, to);
  await TV.renderPanel();
  const panel = root.querySelector("[data-transition-panel]");
  assert.ok(panel, "full transition panel is shown");
  const text = panel.textContent;
  assert.match(text, /Next transition/);
  assert.match(text, /Fade 6\.0 s/);
  assert.match(text, /Auto Mix/);
  assert.match(text, /First Song/);
  assert.match(text, /Second Song/);
  assert.match(text, /Overlap start \d+:\d\d\.\d/);
  assert.match(text, /Overlap end \d+:\d\d\.\d/);
  assert.match(text, /120 to 120 BPM \(matched\)/);
  assert.match(text, /C major \(8B\) to G major \(9B\) \(compatible\)/);
  assert.match(text, /Beats and key match/);
  assert.match(text, /Drag handles to change length/);
  assert.equal(panel.querySelectorAll('[role="slider"]').length, 2);

  await TV.clickText("Echo out");
  assert.equal(TV.useTransition.getState().overrides["a>b"].type, "echo");
  await TV.clickText("Cut");
  assert.equal(TV.useTransition.getState().overrides["a>b"].type, "cut");
  const reset = [...panel.querySelectorAll("button")].find((b) => b.textContent.includes("Reset"));
  assert.ok(reset, "Reset appears once an override is set");
  await TV.clickText("Reset");
  assert.equal(TV.useTransition.getState().overrides["a>b"], undefined, "Reset returns to the automatic choice");
});

test("a cut plan shows the cut marker and no overlap handles", async (t) => {
  const { TV, root } = await page(t);
  const plan = makePlan(TV, { override: { type: "cut" } });
  assert.equal(plan.type, "cut");
  await TV.setNext(plan, from, to);
  await TV.renderPanel();
  const panel = root.querySelector("[data-transition-panel]");
  const text = panel.textContent;
  assert.match(text, /Cut/);
  assert.match(text, /Manual cut/);
  assert.match(text, /Cut at 3:18\.0/);
  assert.match(text, /Joins at 0:01\.0/);
  assert.equal(panel.querySelectorAll('[role="slider"]').length, 0, "a cut has no overlap to drag");
  const cutButton = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cut");
  assert.equal(cutButton.getAttribute("aria-pressed"), "true");
});

test("a running transition is live and locked; the next one is editable beside it", async (t) => {
  const { TV, root } = await page(t);
  const activePlan = makePlan(TV, { fromId: "a", toId: "b" });
  const nextPlan = makePlan(TV, { fromId: "b", toId: "c", fromDuration: 180, toDuration: 190 });
  await TV.setActive(activePlan, from, to, { plan: nextPlan, from: to, to: to2 });
  await TV.renderPanel();
  const panel = root.querySelector("[data-transition-panel]");
  const text = panel.textContent;
  assert.match(text, /Now transitioning/);
  assert.match(text, /Live/);
  assert.match(text, /Next transition \(editable\)/);
  const active = panel.querySelector('[data-transition-card="active"]');
  const next = panel.querySelector('[data-transition-card="next"]');
  assert.ok(active && next);
  assert.equal(active.querySelectorAll('[role="slider"]').length, 0, "running overlap handles are locked");
  assert.equal(active.querySelectorAll("button").length, 0, "running transition type cannot be changed");
  assert.equal(next.querySelectorAll('[role="slider"]').length, 2, "next transition handles are editable");
  const nextButtons = [...next.querySelectorAll("button")].map((b) => b.textContent.trim());
  for (const label of ["Fade", "Cut", "Echo out"]) assert.ok(nextButtons.includes(label), `next has ${label}`);
  await TV.clickText("Cut");
  assert.equal(TV.useTransition.getState().overrides["b>c"].type, "cut", "override applies to the next pair");

  await TV.renderBar();
  const bar = root.querySelector("[data-transition-bar]");
  assert.match(bar.textContent, /Now · Fade 6\.0 s/);
  assert.equal(bar.querySelectorAll('[role="slider"]').length, 0, "the bar shows the running transition locked");
});

test("a paused running transition reads paused and keeps the next transition editable", async (t) => {
  const { TV, root } = await page(t);
  const activePlan = makePlan(TV, { fromId: "a", toId: "b" });
  const nextPlan = makePlan(TV, { fromId: "b", toId: "c", fromDuration: 180, toDuration: 190 });
  await TV.setActive(activePlan, from, to, { plan: nextPlan, from: to, to: to2 }, true);
  await TV.renderPanel();
  const text = root.querySelector("[data-transition-panel]").textContent;
  assert.match(text, /Transition paused/);
  assert.match(text, /Paused/);
  assert.match(text, /Next transition \(editable\)/);
});

test("reduced motion renders the live transition without starting a frame loop", async (t) => {
  const still = await page(t);
  await still.TV.setReduceMotion(true);
  const plan = makePlan(still.TV);
  await still.TV.setActive(plan, from, to);
  await still.TV.renderPanel();
  assert.match(still.root.querySelector("[data-transition-panel]").textContent, /Now transitioning/);
  assert.equal(still.raf.calls, 0, "reduced motion uses the 500 ms interval, not requestAnimationFrame");

  const motion = await page(t);
  await motion.TV.setActive(plan, from, to);
  await motion.TV.renderPanel();
  assert.ok(motion.raf.calls > 0, "normal motion runs the playhead frame loop");
});
