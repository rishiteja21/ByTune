/**
 * Auto DJ and transition view state, exercised through the shipped engine
 * (src/lib/audio.ts) on the virtual clock and fake media elements from
 * tests/automix-harness.mjs.
 *
 * Covers: the planned transition ahead of time, the live active view and its
 * clock across pause/resume, per-pair overrides (length and cut), echo out
 * transitions chosen automatically on a tempo mismatch, and no planning when
 * transitions are off.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  boot,
  decksOf,
  endedAt,
  firstSoundAt,
  flushMicrotasks,
  play,
  read,
  restartedFrom,
  setAnalysis,
  sounding,
  startsOf,
  track,
} from "./automix-harness.mjs";

const KEY = (tonic, mode) => {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const major = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
  const minor = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
  return { tonic, mode, name: `${names[tonic]} ${mode}`, camelot: `${mode === "major" ? major[tonic] : minor[tonic]}${mode === "major" ? "B" : "A"}`, confidence: 0.9 };
};

const view = (h) => h.engine.useTransition.getState();

test("the next transition is planned ahead of time, runs live, and previews the pair after it", async (t) => {
  const h = await boot({ fadeSeconds: 1.5, smartFade: true });
  t.after(() => h.restore());
  h.setDuration("A", 8.0);
  h.setDuration("B", 8.0);
  h.setDuration("C", 8.0);
  setAnalysis("A", { outro: { bpm: 120, at: 6.9 }, key: KEY(0, "major") });
  setAnalysis("B", { head: 0, intro: { bpm: 120, at: 0.5 }, key: KEY(7, "major") });
  await play(h, [track("A", 8.0), track("B", 8.0), track("C", 8.0)]);
  await h.advance(200);

  const planned = view(h).next;
  assert.ok(planned, "the upcoming transition is published before the arm window");
  assert.equal(planned.from.id, "A");
  assert.equal(planned.to.id, "B");
  assert.equal(planned.plan.type, "fade");
  assert.equal(planned.plan.fadeSec, 1.5);
  assert.equal(planned.plan.tempoMatch, true);
  assert.equal(planned.plan.keyMatch, true);
  assert.equal(planned.plan.beatsAligned, true);
  assert.ok(Math.abs(planned.plan.outAt - 6.4) < 1e-9, `beat-aligned outAt ${planned.plan.outAt}`);
  assert.equal(view(h).active, null, "nothing is running yet");

  await h.advance(2300); // 2.5 s: 3.9 s before outAt (6.4 s), inside the 4 s arm window
  assert.equal(view(h).active, null, "armed, not started yet");
  assert.equal(view(h).next.from.id, "A");

  await h.advance(4000); // 6.5 s: 0.1 s into the blend
  const active = view(h).active;
  assert.ok(active, "the running transition is published");
  assert.equal(active.from.id, "A");
  assert.equal(active.to.id, "B");
  assert.equal(active.plan.type, "fade");
  assert.equal(active.durMs, 1500);
  assert.ok(Math.abs(active.startedAt - 6400) <= 25, `startedAt ${active.startedAt}`);
  assert.equal(active.pausedAt, null);
  const after = view(h).next;
  assert.ok(after, "while A blends into B, B to C is previewed as the next transition");
  assert.equal(after.from.id, "B");
  assert.equal(after.to.id, "C");

  await h.advance(1500); // past 7.9 s, the blend completes
  assert.equal(read(h).id, "B");
  assert.equal(view(h).active, null, "active clears on completion");
  assert.equal(view(h).next.from.id, "B");
  assert.equal(view(h).next.to.id, "C");
  assert.equal(restartedFrom(h, "B"), false);
});

test("the live transition clock freezes while paused and shifts on resume", async (t) => {
  const h = await boot({ fadeSeconds: 2.0, smartFade: false });
  t.after(() => h.restore());
  const { usePlayer } = h.engine;
  h.setDuration("A", 5.0);
  h.setDuration("B", 6.0);
  await play(h, [track("A", 5.0), track("B", 6.0)]);

  await h.advance(3200); // outAt = 3.0 s, 0.2 s into the fade
  const before = view(h).active;
  assert.ok(before, "fade is running");
  assert.equal(before.plan.type, "fade");
  assert.equal(before.pausedAt, null);
  assert.equal(view(h).next, null, "no third track to plan after B");

  usePlayer.getState().setPlaying(false);
  await flushMicrotasks();
  const paused = view(h).active;
  assert.ok(paused && paused.pausedAt != null, "pausedAt is recorded on the active view");
  const startedAt = paused.startedAt;
  const pausedAt = paused.pausedAt;
  await h.advance(1200);
  const frozen = view(h).active;
  assert.equal(frozen.pausedAt, pausedAt, "the clock stays frozen while paused");
  assert.equal(frozen.startedAt, startedAt);
  assert.equal(read(h).id, "A", "a paused transition does not complete");

  usePlayer.getState().setPlaying(true);
  await flushMicrotasks();
  const resumed = view(h).active;
  assert.equal(resumed.pausedAt, null);
  assert.ok(Math.abs(resumed.startedAt - (startedAt + (resumed.startedAt - startedAt))) < 1e-9);
  assert.ok(resumed.startedAt >= startedAt + 1150, `startedAt shifted by the pause span: ${startedAt} -> ${resumed.startedAt}`);
  await h.advance(2200);
  assert.equal(read(h).id, "B");
  assert.equal(view(h).active, null);
});

test("a per-pair length override changes when the next transition starts and how long it lasts", async (t) => {
  const h = await boot({ fadeSeconds: 6, smartFade: true });
  t.after(() => h.restore());
  h.setDuration("A", 12.0);
  h.setDuration("B", 12.0);
  await play(h, [track("A", 12.0), track("B", 12.0)]);
  await h.advance(100);
  assert.equal(view(h).next.plan.fadeSec, 6, "Auto Mix default before the override");
  assert.equal(view(h).next.plan.outAt, 6);

  view(h).setOverride("A", "B", { fadeSec: 2 });
  await flushMicrotasks();
  assert.equal(view(h).next.plan.fadeSec, 2);
  assert.equal(view(h).next.plan.outAt, 10);
  assert.equal(view(h).next.plan.overridden, true);

  await h.advance(6400); // 6.5 s: the un-overridden blend would be half over
  assert.equal(read(h).id, "A");
  assert.equal(view(h).active, null, "the 2 s override has not started at 6.5 s");
  assert.equal(sounding(h).filter((d) => d.src === "fake:B").length, 0, "B is not audible yet");

  await h.advance(3700); // 10.2 s: 0.2 s into the 2 s blend
  const active = view(h).active;
  assert.ok(active, "the override fade started at 10 s");
  assert.equal(active.durMs, 2000);
  assert.ok(Math.abs(active.startedAt - 10000) <= 25, `startedAt ${active.startedAt}`);
  await h.advance(2000);
  assert.equal(read(h).id, "B");
  assert.equal(restartedFrom(h, "B"), false);
});

test("a cut override skips the blend and hands over at the end of the outgoing track", async (t) => {
  const h = await boot({ fadeSeconds: 6, smartFade: true });
  t.after(() => h.restore());
  const { useTransition } = h.engine;
  h.setDuration("A", 3.0);
  h.setDuration("B", 4.0);
  useTransition.getState().setOverride("A", "B", { type: "cut" });
  await play(h, [track("A", 3.0), track("B", 4.0)]);
  await h.advance(200);
  assert.equal(view(h).next.plan.type, "cut");
  assert.equal(view(h).next.plan.fadeSec, 0);
  await h.advance(3500);
  assert.equal(read(h).id, "B");
  assert.ok(firstSoundAt(h, "B") >= endedAt(h, "A"), "B starts only after A ends (no blend)");
  assert.equal(view(h).active, null, "a cut has no running overlap");
  assert.equal(startsOf(h, "B").length, 1);
  assert.equal(restartedFrom(h, "B"), false);
});

test("Auto DJ chooses echo out on a tempo mismatch: the outgoing deck repeats and decays, then B takes over", async (t) => {
  const h = await boot({ fadeSeconds: 1.5, smartFade: true });
  t.after(() => h.restore());
  h.setDuration("A", 4.0);
  h.setDuration("B", 4.0);
  setAnalysis("A", { outro: { bpm: 100, at: 3.0 } });
  setAnalysis("B", { intro: { bpm: 140, at: 0.2 } });
  await play(h, [track("A", 4.0), track("B", 4.0)]);
  await h.advance(100);

  const planned = view(h).next.plan;
  assert.equal(planned.type, "echo");
  assert.equal(planned.tempoMatch, false);
  assert.equal(planned.sliceSec, 0.6);
  assert.equal(planned.repeats, 3);
  assert.ok(Math.abs(planned.fadeSec - 1.8) < 1e-9);
  assert.ok(Math.abs(planned.outAt - 3.3) < 1e-9, `echo starts at ${planned.outAt}`);

  await h.advance(3350); // 3.45 s: 0.15 s into the echo out
  const active = view(h).active;
  assert.ok(active, "echo transition is live");
  assert.equal(active.plan.type, "echo");
  assert.equal(active.durMs, 1800);
  assert.ok(Math.abs(active.startedAt - 3300) <= 25, `startedAt ${active.startedAt}`);
  assert.ok(firstSoundAt(h, "B") < endedAt(h, "A"), "B enters under the echo tail");
  assert.equal(sounding(h).length, 2, "both decks sound during the echo out");
  const aVolEarly = decksOf(h, "A")[0].volume;
  const bVolEarly = decksOf(h, "B")[0].volume;

  await h.advance(600); // 4.05 s: second repeat, outgoing gain has dropped
  const aVolSecond = decksOf(h, "A")[0].volume;
  const bVolSecond = decksOf(h, "B")[0].volume;
  assert.ok(bVolSecond > bVolEarly, `incoming fades in (${bVolEarly} -> ${bVolSecond})`);
  assert.ok(aVolSecond < aVolEarly, `outgoing repeats quieter (${aVolEarly} -> ${aVolSecond})`);

  // The outgoing deck was rewound to the start of its last slice for the repeat.
  const aTrace = h.trace.filter((s) => s.src === "fake:A");
  const beforeRewind = aTrace.filter((s) => s.t >= 3300 && s.t < 3900).reduce((m, s) => Math.max(m, s.currentTime), 0);
  const afterRewind = aTrace.filter((s) => s.t >= 3900 && s.t < 4300 && s.currentTime < 3.5);
  assert.ok(beforeRewind > 3.85, `A played its last slice before rewinding (peak ${beforeRewind})`);
  assert.ok(afterRewind.length > 0, "A rewound to the slice start for the echo repeat");
  assert.ok(endedAt(h, "A") === Infinity, "the outgoing deck never fires ended mid-echo");

  await h.advance(1100); // 5.15 s: echo finished at 5.1 s
  const s = read(h);
  assert.equal(s.id, "B");
  assert.equal(view(h).active, null);
  assert.ok(s.position > 1.5, `B continues from its blended position, got ${s.position}`);
  assert.equal(restartedFrom(h, "B"), false);
  assert.equal(startsOf(h, "B").length, 1);
  assert.equal(sounding(h).length, 1);
  assert.equal(sounding(h)[0].src, "fake:B");
});

test("no transition is planned or shown when crossfade is off and Auto Mix is off", async (t) => {
  const h = await boot({ fadeSeconds: 0, smartFade: false });
  t.after(() => h.restore());
  h.setDuration("A", 3.0);
  h.setDuration("B", 4.0);
  await play(h, [track("A", 3.0), track("B", 4.0)]);
  await h.advance(500);
  assert.equal(view(h).next, null);
  assert.equal(view(h).active, null);
  await h.advance(3200);
  assert.equal(read(h).id, "B");
  assert.equal(view(h).active, null);
});
