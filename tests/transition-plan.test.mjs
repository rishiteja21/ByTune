/**
 * Transition planner and override store (issue #22, parts 1 and 2).
 *
 * Pure tests for Auto DJ mix points, transition type choice, tempo and key
 * matching, user overrides, and the in-memory override store. The audio engine
 * tests (tests/automix-dj.test.mjs) exercise the same planner through the
 * shipped engine.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FADE_SEC,
  MIN_FADE_SEC,
  describePlan,
  planBlend,
  planTransition,
  tempoMatch,
  transitionKey,
} from "../.test-build/transition-plan.mjs";
import { useTransition, MAX_OVERRIDES } from "../.test-build/transition.mjs";

const key = (tonic, mode) => {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const major = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
  const minor = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
  return {
    tonic,
    mode,
    name: `${names[tonic]} ${mode}`,
    camelot: `${mode === "major" ? major[tonic] : minor[tonic]}${mode === "major" ? "B" : "A"}`,
    confidence: 0.9,
  };
};

const an = (p = {}) => ({ head: 0, tail: 0, intro: null, outro: null, key: null, ...p });

const base = (over = {}) => ({
  fromId: "A",
  toId: "B",
  fromDuration: 200,
  toDuration: 180,
  from: null,
  to: null,
  fadeSec: 6,
  autoMix: false,
  edges: false,
  override: null,
  ...over,
});

test("planBlend keeps the engine's original mix point rules", () => {
  assert.deepEqual(planBlend(null, 200, null, 6, false, false), { outAt: 194, inAt: 0 }, "plain crossfade");
  assert.deepEqual(planBlend(an({ tail: 3 }), 200, an({ head: 1 }), 6, true, false), { outAt: 191, inAt: 1 }, "sound edges");
  assert.deepEqual(planBlend(an({ tail: 3 }), 200, an({ head: 1 }), 6, false, false), { outAt: 194, inAt: 0 }, "edges off");
  const out = an({ outro: { bpm: 120, at: 2.25 } });
  const inc = an({ head: 0.2, intro: { bpm: 120, at: 0.45 } });
  const matched = planBlend(out, 3.0, inc, 0.6, true, true);
  assert.ok(Math.abs(matched.outAt - 2.0) < 1e-9 && matched.inAt === 0.2, `beats align: ${JSON.stringify(matched)}`);
  const slow = an({ head: 0.2, intro: { bpm: 100, at: 0.45 } });
  assert.ok(Math.abs(planBlend(out, 3.0, slow, 0.6, true, true).outAt - 2.25) < 1e-9, "different tempo: first sound lands on a beat");
});

test("plain crossfade plans a fade at the configured length and uses sound edges only when asked", () => {
  const plan = planTransition(base());
  assert.equal(plan.type, "fade");
  assert.equal(plan.fadeSec, 6);
  assert.equal(plan.outAt, 194);
  assert.equal(plan.inAt, 0);
  assert.equal(plan.auto, false);
  assert.equal(plan.overridden, false);
  assert.equal(plan.tempoMatch, null);
  assert.equal(plan.keyMatch, null);
  assert.equal(plan.reason, "Crossfade");

  const edged = planTransition(base({ fadeSec: 4, edges: true, from: an({ tail: 2.5 }), to: an({ head: 1.2 }) }));
  assert.equal(edged.fadeSec, 4);
  assert.ok(Math.abs(edged.outAt - (200 - 2.5 - 4)) < 1e-9);
  assert.equal(edged.inAt, 1.2);
  assert.equal(edged.beatsAligned, false, "plain crossfade never aligns beats");

  const cut = planTransition(base({ fadeSec: 0, edges: true, from: an({ tail: 2.5 }), to: an({ head: 1.2 }) }));
  assert.equal(cut.type, "cut");
  assert.equal(cut.fadeSec, 0);
  assert.ok(Math.abs(cut.outAt - (200 - 2.5)) < 1e-9);
  assert.equal(cut.inAt, 1.2);
  assert.equal(cut.sliceSec, null);
  assert.equal(cut.repeats, null);
});

test("Auto Mix picks a beat-aligned fade when tempo and key agree", () => {
  const from = an({ outro: { bpm: 120, at: 195.05 }, key: key(0, "major") });
  const to = an({ head: 0.2, intro: { bpm: 120, at: 0.45 }, key: key(7, "major") });
  const plan = planTransition(base({ autoMix: true, edges: true, from, to }));
  assert.equal(plan.type, "fade");
  assert.equal(plan.fadeSec, 6);
  assert.equal(plan.inAt, 0.2);
  assert.equal(plan.tempoMatch, true);
  assert.equal(plan.keyMatch, true);
  assert.equal(plan.beatsAligned, true);
  assert.equal(plan.bpmFrom, 120);
  assert.equal(plan.bpmTo, 120);
  assert.equal(plan.keyFrom.camelot, "8B");
  assert.equal(plan.keyTo.camelot, "9B");
  assert.equal(plan.reason, "Beats and key match");
  // The blend ends where A's sound ends (tail 0) and starts one fade length earlier, slid by 0.2 s to a beat.
  assert.ok(Math.abs(plan.outAt - 193.8) < 1e-9, `beat-aligned outAt ${plan.outAt}`);
  assert.ok(describePlan(plan).startsWith("Fade 6.0 s"), describePlan(plan));
  assert.ok(describePlan(plan).includes("beats aligned"));
});

test("Auto Mix uses echo out when the tempos differ clearly", () => {
  const from = an({ outro: { bpm: 100, at: 190 } });
  const to = an({ intro: { bpm: 140, at: 0.3 } });
  const plan = planTransition(base({ autoMix: true, edges: true, fadeSec: 6, from, to }));
  assert.equal(plan.type, "echo");
  assert.equal(plan.tempoMatch, false);
  assert.equal(plan.sliceSec, 0.6, "one beat at 100 BPM");
  assert.equal(plan.repeats, 7, "min(6 s, 4 s echo cap) / 0.6 s, rounded, clamped");
  assert.ok(Math.abs(plan.fadeSec - 4.2) < 1e-9);
  assert.ok(Math.abs(plan.outAt - (200 - 0.6 - 0.1)) < 1e-9);
  assert.equal(plan.inAt, 0);
  assert.equal(plan.beatsAligned, false);
  assert.match(plan.reason, /Tempo differs \(100 to 140 BPM\): echo out/);
  assert.ok(describePlan(plan).startsWith("Echo out 4.2 s"));
  assert.ok(describePlan(plan).includes("tempo differs"));

  // Short requested blends keep their requested echo length, quantised to slices.
  const short = planTransition(base({ autoMix: true, edges: true, fadeSec: 1.5, from, to }));
  assert.equal(short.type, "echo");
  assert.equal(short.repeats, 3);
  assert.ok(Math.abs(short.fadeSec - 1.8) < 1e-9);
});

test("Auto Mix shortens a fade when the keys clash, and falls back gracefully when data is missing", () => {
  const from = an({ outro: { bpm: 120, at: 195 }, key: key(0, "major") });
  const to = an({ intro: { bpm: 121, at: 0.4 }, key: key(6, "major") }); // C major (8B) vs F# major (2B)
  const clash = planTransition(base({ autoMix: true, edges: true, fadeSec: 6, from, to }));
  assert.equal(clash.type, "fade");
  assert.equal(clash.fadeSec, 3.5);
  assert.equal(clash.tempoMatch, true);
  assert.equal(clash.keyMatch, false);
  assert.match(clash.reason, /Keys differ \(8B to 2B\): short fade/);

  const relative = planTransition(base({ autoMix: true, edges: true, fadeSec: 6, from: an({ outro: { bpm: 120, at: 195 }, key: key(0, "major") }), to: an({ intro: { bpm: 120, at: 0.4 }, key: key(9, "minor") }) }));
  assert.equal(relative.keyMatch, true, "C major (8B) and A minor (8A) are relative keys");
  assert.equal(relative.fadeSec, 6);

  const unknown = planTransition(base({ autoMix: true, edges: true, fadeSec: 0, from: null, to: null }));
  assert.equal(unknown.type, "fade");
  assert.equal(unknown.fadeSec, 6, "Auto Mix with no crossfade length uses its 6 s default");
  assert.equal(unknown.tempoMatch, null);
  assert.equal(unknown.keyMatch, null);
  assert.equal(unknown.reason, "Auto Mix fade");
});

test("overrides replace the automatic type or length, with bounds", () => {
  const from = an({ outro: { bpm: 100, at: 190 }, key: key(0, "major") });
  const to = an({ intro: { bpm: 140, at: 0.3 }, key: key(6, "major") });
  const echoAuto = base({ autoMix: true, edges: true, fadeSec: 6, from, to });

  const cut = planTransition({ ...echoAuto, override: { type: "cut" } });
  assert.equal(cut.type, "cut");
  assert.equal(cut.fadeSec, 0);
  assert.equal(cut.overridden, true);
  assert.ok(Math.abs(cut.outAt - 200) < 1e-9);

  const fade = planTransition({ ...echoAuto, override: { type: "fade" } });
  assert.equal(fade.type, "fade");
  assert.equal(fade.fadeSec, 6);
  assert.equal(fade.overridden, true);

  const shortFade = planTransition({ ...echoAuto, override: { type: "fade", fadeSec: 2.5 } });
  assert.equal(shortFade.type, "fade");
  assert.equal(shortFade.fadeSec, 2.5);

  const echo = planTransition({ ...base({ from, to }), override: { type: "echo", fadeSec: 2 } });
  assert.equal(echo.type, "echo");
  assert.equal(echo.repeats, 3, "round(2 / 0.6) = 3");
  assert.ok(Math.abs(echo.fadeSec - 1.8) < 1e-9);

  // Only a length override keeps Auto DJ's type choice but uses the new length.
  const lengthOnly = planTransition({ ...echoAuto, override: { fadeSec: 1.2 } });
  assert.equal(lengthOnly.type, "echo");
  assert.equal(lengthOnly.repeats, 2);
  assert.ok(Math.abs(lengthOnly.fadeSec - 1.2) < 1e-9);
  assert.equal(lengthOnly.overridden, true);

  const clamped = planTransition({ ...base(), override: { fadeSec: 99 } });
  assert.equal(clamped.fadeSec, MAX_FADE_SEC);
  const tiny = planTransition({ ...base(), override: { fadeSec: 0.1 } });
  assert.equal(tiny.fadeSec, MIN_FADE_SEC);
  const plainCut = planTransition({ ...base(), override: { type: "cut" } });
  assert.equal(plainCut.type, "cut");
  assert.equal(plainCut.overridden, true);
});

test("tempoMatch uses the 4 percent tolerance and transitionKey is stable", () => {
  assert.equal(tempoMatch(null, 120), null);
  assert.equal(tempoMatch(120, 0), null);
  assert.equal(tempoMatch(120, 120), true);
  assert.equal(tempoMatch(120, 124.8), true);
  assert.equal(tempoMatch(120, 125), false);
  assert.equal(tempoMatch(100, 103), true);
  assert.equal(tempoMatch(100, 105), false);
  assert.equal(transitionKey("abc", "def"), "abc>def");
});

test("override store validates, clamps, clears and bounds per-pair choices", () => {
  const s = useTransition.getState();
  s.clearOverride("A", "B");
  s.setOverride("A", "B", { type: "fade", fadeSec: 3.14159 });
  assert.deepEqual(useTransition.getState().overrides["A>B"], { type: "fade", fadeSec: 3.1 });
  s.setOverride("A", "B", { type: "echo" });
  assert.deepEqual(useTransition.getState().overrides["A>B"], { type: "echo", fadeSec: 3.1 }, "merges with the stored length");
  s.setOverride("A", "B", { fadeSec: 50 });
  assert.equal(useTransition.getState().overrides["A>B"].fadeSec, MAX_FADE_SEC);
  s.setOverride("A", "B", { type: "bogus" });
  s.setOverride("A", "B", { fadeSec: Number.NaN });
  assert.deepEqual(useTransition.getState().overrides["A>B"], { type: "echo", fadeSec: MAX_FADE_SEC }, "invalid fields are ignored");
  s.setOverride("", "B", { type: "cut" });
  s.setOverride("A", "", { type: "cut" });
  assert.equal(Object.keys(useTransition.getState().overrides).length, 1);
  s.clearOverride("A", "B");
  assert.equal(useTransition.getState().overrides["A>B"], undefined);

  for (let i = 0; i < MAX_OVERRIDES + 5; i++) s.setOverride(`from${i}`, `to${i}`, { fadeSec: 2 });
  const keys = Object.keys(useTransition.getState().overrides);
  assert.equal(keys.length, MAX_OVERRIDES, "the oldest overrides are dropped");
  assert.ok(!keys.includes("from0>to0"));
  assert.ok(keys.includes(`from${MAX_OVERRIDES + 4}>to${MAX_OVERRIDES + 4}`));
  for (const k of keys) {
    const [from, to] = k.split(">");
    s.clearOverride(from, to);
  }
  assert.deepEqual(useTransition.getState().overrides, {});
});
