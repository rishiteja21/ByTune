import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTE_NAMES,
  camelotFor,
  estimateKey,
  keyFromChroma,
  keyName,
  keysCompatible,
} from "../.test-build/musical-key.mjs";

const chromaOf = (pcs) => {
  const c = new Array(12).fill(0);
  for (const p of pcs) c[p] = 1;
  return c;
};

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Stereo mix of sine tones at the given MIDI notes. */
function chord(sr, midis, seconds = 4) {
  const n = Math.round(sr * seconds);
  const left = new Float32Array(n);
  for (const m of midis) {
    const hz = midiHz(m);
    for (let i = 0; i < n; i++) left[i] += 0.15 * Math.sin((2 * Math.PI * hz * i) / sr);
  }
  return [left, left.slice()];
}

function noise(sr, seconds, seed = 7) {
  const n = Math.round(sr * seconds);
  const left = new Float32Array(n);
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) left[i] = (rnd() - 0.5) * 0.6;
  return [left, left.slice()];
}

test("NOTE_NAMES and keyName", () => {
  assert.deepEqual(NOTE_NAMES, ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]);
  assert.equal(keyName(0, "major"), "C major");
  assert.equal(keyName(9, "minor"), "A minor");
  assert.equal(keyName(13, "major"), "C# major", "tonics wrap");
  assert.equal(keyName(-3, "minor"), "A minor", "negative tonics wrap");
});

test("Camelot wheel table for all major and minor keys", () => {
  const major = {
    0: 8, 7: 9, 2: 10, 9: 11, 4: 12, 11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7,
  };
  const minor = {
    9: 8, 4: 9, 11: 10, 6: 11, 1: 12, 8: 1, 3: 2, 10: 3, 5: 4, 0: 5, 7: 6, 2: 7,
  };
  for (let t = 0; t < 12; t++) {
    assert.equal(camelotFor(t, "major"), `${major[t]}B`, `major tonic ${t}`);
    assert.equal(camelotFor(t, "minor"), `${minor[t]}A`, `minor tonic ${t}`);
  }
});

test("keysCompatible: same key, relative, wheel neighbours, not diagonals, wrap 12 to 1", () => {
  const C = { tonic: 0, mode: "major" }; // 8B
  const Am = { tonic: 9, mode: "minor" }; // 8A
  const G = { tonic: 7, mode: "major" }; // 9B
  const Em = { tonic: 4, mode: "minor" }; // 9A
  const F = { tonic: 5, mode: "major" }; // 7B
  const Dm = { tonic: 2, mode: "minor" }; // 7A
  const B = { tonic: 11, mode: "major" }; // 1B
  const Cm = { tonic: 0, mode: "minor" }; // 5A
  const Fs = { tonic: 6, mode: "major" }; // 2B
  assert.equal(keysCompatible(C, C), true, "same key");
  assert.equal(keysCompatible(C, Am), true, "relative major/minor share number 8");
  assert.equal(keysCompatible(C, G), true, "neighbour 8B -> 9B");
  assert.equal(keysCompatible(C, F), true, "neighbour 8B -> 7B");
  assert.equal(keysCompatible(C, Em), false, "diagonal 8B vs 9A is not compatible");
  assert.equal(keysCompatible(C, Dm), false, "diagonal 8B vs 7A is not compatible");
  assert.equal(keysCompatible(B, Fs), true, "1B wraps to 2B");
  assert.equal(keysCompatible(B, C), false, "1B is not adjacent to 8B");
  assert.equal(keysCompatible(Cm, Am), false, "5A vs 8A is not adjacent");
  assert.equal(keysCompatible(null, C), null, "unknown key");
  assert.equal(keysCompatible(C, undefined), null, "unknown key");
  assert.equal(keysCompatible({ tonic: 0, mode: "dorian" }, C), null, "invalid mode");
});

test("keyFromChroma picks the expected tonic and mode for triads", () => {
  const cases = [
    ["C major", [0, 4, 7], "C major", "8B"],
    ["A minor", [9, 0, 4], "A minor", "8A"],
    ["G major", [7, 11, 2], "G major", "9B"],
    ["D major", [2, 6, 9], "D major", "10B"],
    ["F# minor", [6, 9, 1], "F# minor", "11A"],
    ["E minor", [4, 7, 11], "E minor", "9A"],
    ["C# minor", [1, 4, 8], "C# minor", "12A"],
  ];
  for (const [label, pcs, name, camelot] of cases) {
    const k = keyFromChroma(chromaOf(pcs));
    assert.ok(k, `${label}: key found`);
    assert.equal(k.name, name, label);
    assert.equal(k.camelot, camelot, label);
    assert.ok(k.confidence > 0.55 && k.confidence <= 1, `${label}: confidence ${k.confidence}`);
  }
});

test("keyFromChroma refuses silence, single pitches and flat noise", () => {
  assert.equal(keyFromChroma(new Array(12).fill(0)), null, "silence");
  assert.equal(keyFromChroma(chromaOf([0])), null, "one pitch class is too sparse");
  assert.equal(keyFromChroma(new Array(12).fill(1)), null, "flat chroma has no key");
  assert.equal(keyFromChroma([1, 2, 3]), null, "short chroma");
  assert.equal(keyFromChroma(null), null, "missing chroma");
  const dirty = chromaOf([0, 4, 7]);
  dirty[3] = NaN;
  dirty[5] = -5;
  dirty[8] = Infinity;
  assert.equal(keyFromChroma(dirty)?.name, "C major", "non-finite and negative bins are ignored");
});

test("estimateKey reads tones at 22.05, 44.1 and 48 kHz, including low bass, and rejects silence and noise", () => {
  for (const sr of [22050, 44100, 48000]) {
    const c = estimateKey(chord(sr, [60, 64, 67]), sr);
    assert.equal(c?.name, "C major", `${sr} Hz C major`);
    assert.equal(c?.camelot, "8B");
    const am = estimateKey(chord(sr, [57, 60, 64]), sr);
    assert.equal(am?.name, "A minor", `${sr} Hz A minor`);
    assert.equal(am?.camelot, "8A");
    const g = estimateKey(chord(sr, [55, 59, 62]), sr);
    assert.equal(g?.name, "G major", `${sr} Hz G major`);
    const low = estimateKey(chord(sr, [48, 52, 55]), sr);
    assert.equal(low?.name, "C major", `${sr} Hz low C major`);
  }
  assert.equal(estimateKey(chord(11025, [50, 54, 57]), 11025)?.name, "D major", "long songs analyse at 11.025 kHz");
  const silent = new Float32Array(22050 * 4);
  assert.equal(estimateKey([silent, silent], 22050), null, "silence");
  assert.equal(estimateKey(noise(22050, 4), 22050), null, "white noise");
  assert.equal(estimateKey(chord(22050, [72]), 22050), null, "a single tone has no key");
  assert.equal(estimateKey([], 22050), null, "no channels");
  assert.equal(estimateKey([], 0), null, "no sample rate");
  assert.equal(estimateKey(chord(22050, [60, 64, 67], 0.1), 22050)?.name ?? null, null, "too little audio is not padded into a key");
});

test("estimateKey is deterministic and bounded in time", () => {
  const audio = chord(22050, [60, 64, 67], 60);
  const t0 = performance.now();
  const a = estimateKey(audio, 22050);
  const ms = performance.now() - t0;
  const b = estimateKey(audio, 22050);
  assert.deepStrictEqual(a, b, "same input, same key");
  assert.ok(ms < 2000, `key estimate took ${ms.toFixed(0)} ms for 60 s audio`);
});
