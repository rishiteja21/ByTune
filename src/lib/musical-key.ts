/**
 * Musical key estimation for Auto Mix: a chroma vector from a handful of FFT
 * frames, matched against the Krumhansl-Schmuckler key profiles, plus Camelot
 * wheel helpers for harmonic compatibility. Pure DSP, no dependencies, so the
 * analysis worker slice and the tests run the exact same code.
 */

export type MusicalMode = "major" | "minor";

export interface MusicalKey {
  /** pitch class of the tonic, 0 = C .. 11 = B */
  tonic: number;
  mode: MusicalMode;
  /** e.g. "C major", "F# minor" */
  name: string;
  /** Camelot wheel code, e.g. "8B" (C major), "8A" (A minor) */
  camelot: string;
  /** 0..1, Pearson correlation of the best key profile (higher is clearer) */
  confidence: number;
}

export const NOTE_NAMES: readonly string[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Krumhansl-Kessler probe-tone profiles (1982), tonic first. */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Camelot number by tonic pitch class (C..B): major and minor wheels. */
const MAJOR_CAMELOT = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const MINOR_CAMELOT = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

/** Below this best-profile correlation a chroma is too muddy to call a key. */
const MIN_KEY_CONFIDENCE = 0.55;
/** At least this many pitch classes (above 20% of the strongest) must carry energy. */
const MIN_ACTIVE_CLASSES = 3;
const ACTIVE_FRACTION = 0.2;

const FFT_SIZE = 4096;
const KEY_FRAMES = 48;
const MIN_HZ = 65;
const MAX_HZ = 2000;
const SILENCE_RMS = 1e-4;

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function pitchClass(tonic: number): number {
  return ((Math.trunc(tonic) % 12) + 12) % 12;
}

export function keyName(tonic: number, mode: MusicalMode): string {
  return `${NOTE_NAMES[pitchClass(tonic)]} ${mode}`;
}

export function camelotFor(tonic: number, mode: MusicalMode): string {
  const t = pitchClass(tonic);
  return `${mode === "major" ? MAJOR_CAMELOT[t] : MINOR_CAMELOT[t]}${mode === "major" ? "B" : "A"}`;
}

type KeyRef = MusicalKey | { tonic: number; mode: MusicalMode };

function camelotOf(key: KeyRef | null | undefined): string | null {
  if (!key || typeof key !== "object") return null;
  if (key.mode !== "major" && key.mode !== "minor") return null;
  if (typeof key.tonic !== "number" || !Number.isFinite(key.tonic)) return null;
  return camelotFor(key.tonic, key.mode);
}

/**
 * Harmonic compatibility on the Camelot wheel: the same key, the relative
 * major/minor (same number), or a neighbour (+/-1 number, wrapping 12 to 1)
 * with the same letter. Null when either key is unknown.
 */
export function keysCompatible(a: KeyRef | null | undefined, b: KeyRef | null | undefined): boolean | null {
  const ca = camelotOf(a);
  const cb = camelotOf(b);
  if (!ca || !cb) return null;
  if (ca === cb) return true;
  const ma = /^(\d{1,2})([AB])$/.exec(ca);
  const mb = /^(\d{1,2})([AB])$/.exec(cb);
  if (!ma || !mb) return null;
  const na = Number(ma[1]);
  const nb = Number(mb[1]);
  if (na === nb) return true;
  if (ma[2] !== mb[2]) return false;
  const d = Math.abs(na - nb);
  return d === 1 || d === 11;
}

function pearsonWithProfile(chroma: number[], profile: number[], tonic: number): number {
  let sumX = 0;
  let sumY = 0;
  let sumX2 = 0;
  let sumY2 = 0;
  let sumXY = 0;
  for (let j = 0; j < 12; j++) {
    const x = chroma[(tonic + j) % 12];
    const y = profile[j];
    sumX += x;
    sumY += y;
    sumX2 += x * x;
    sumY2 += y * y;
    sumXY += x * y;
  }
  const cov = 12 * sumXY - sumX * sumY;
  const varX = 12 * sumX2 - sumX * sumX;
  const varY = 12 * sumY2 - sumY * sumY;
  if (!(varX > 0) || !(varY > 0)) return 0;
  return cov / Math.sqrt(varX * varY);
}

/**
 * Best key for a 12-bin chroma vector (index 0 = C). Silence, sparse
 * single-pitch energy and noisy chroma without a clear profile match return
 * null, so Auto Mix only trusts a key it can actually hear.
 */
export function keyFromChroma(input: ArrayLike<number>): MusicalKey | null {
  if (!input || input.length < 12) return null;
  const chroma = new Array<number>(12);
  let max = 0;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const raw = Number(input[i]);
    const v = Number.isFinite(raw) && raw > 0 ? raw : 0;
    chroma[i] = v;
    if (v > max) max = v;
    sum += v;
  }
  if (!(max > 0) || !(sum > 1e-12)) return null;
  let active = 0;
  for (let i = 0; i < 12; i++) if (chroma[i] >= max * ACTIVE_FRACTION) active++;
  if (active < MIN_ACTIVE_CLASSES) return null;

  let best = -2;
  let bestTonic = 0;
  let bestMode: MusicalMode = "major";
  for (const [mode, profile] of [
    ["major", MAJOR_PROFILE],
    ["minor", MINOR_PROFILE],
  ] as const) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const r = pearsonWithProfile(chroma, profile, tonic);
      if (r > best) {
        best = r;
        bestTonic = tonic;
        bestMode = mode;
      }
    }
  }
  if (!(best >= MIN_KEY_CONFIDENCE)) return null;
  return {
    tonic: bestTonic,
    mode: bestMode,
    name: keyName(bestTonic, bestMode),
    camelot: camelotFor(bestTonic, bestMode),
    confidence: clamp01(best),
  };
}

/** In-place iterative radix-2 Cooley-Tukey FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const vRe = re[b] * curRe - im[b] * curIm;
        const vIm = re[b] * curIm + im[b] * curRe;
        re[b] = re[a] - vRe;
        im[b] = im[a] - vIm;
        re[a] += vRe;
        im[a] += vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/**
 * Estimate a track's key from decoded channels: up to 48 frames spread across
 * the audio, a 4096-point Hann-windowed FFT each, pitch-class energy summed
 * over 65..2000 Hz. Bounded work (a few milliseconds) and deterministic.
 */
export function estimateKey(channels: Float32Array[], sampleRate: number): MusicalKey | null {
  if (!channels || !channels.length || !(sampleRate > 0)) return null;
  const left = channels[0];
  const right = channels.length > 1 ? channels[1] : null;
  const n = left?.length ?? 0;
  if (n <= 0) return null;
  // Under a quarter second there are too few cycles to call a key honestly.
  if (n < Math.floor(sampleRate * 0.25)) return null;

  const hann = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));

  const binHz = sampleRate / FFT_SIZE;
  const lowBin = Math.max(2, Math.ceil(MIN_HZ / binHz));
  const highBin = Math.min(FFT_SIZE / 2 - 2, Math.floor(Math.min(MAX_HZ, sampleRate / 2 - 1) / binHz));
  if (highBin <= lowBin) return null;

  const chroma = new Array<number>(12).fill(0);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const mags = new Float64Array(highBin + 2);
  const frames = n <= FFT_SIZE ? 1 : KEY_FRAMES;
  const span = Math.max(0, n - FFT_SIZE);
  let loudFrames = 0;

  for (let f = 0; f < frames; f++) {
    const start = frames === 1 ? 0 : Math.round((f * span) / (frames - 1));
    const count = Math.min(FFT_SIZE, n - start);
    let energy = 0;
    for (let i = 0; i < count; i++) {
      const s = right ? (left[start + i] + (right[start + i] ?? 0)) * 0.5 : left[start + i];
      energy += s * s;
    }
    if (!(energy > 0) || Math.sqrt(energy / count) < SILENCE_RMS) continue;
    loudFrames++;
    for (let i = 0; i < count; i++) {
      const s = right ? (left[start + i] + (right[start + i] ?? 0)) * 0.5 : left[start + i];
      re[i] = s * hann[i];
      im[i] = 0;
    }
    for (let i = count; i < FFT_SIZE; i++) {
      re[i] = 0;
      im[i] = 0;
    }
    fft(re, im);
    let frameMax = 0;
    for (let k = lowBin - 1; k <= highBin + 1; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      mags[k] = mag;
      if (k >= lowBin && k <= highBin && mag > frameMax) frameMax = mag;
    }
    if (!(frameMax > 0)) continue;
    // Spectral peaks with parabolic frequency refinement: coarse FFT bins alone
    // put low bass notes up to a semitone off at 48 kHz.
    const floor = frameMax * 0.03;
    for (let k = lowBin; k <= highBin; k++) {
      const a = mags[k - 1];
      const b = mags[k];
      const c = mags[k + 1];
      if (!(b > a) || !(b >= c) || b < floor) continue;
      const denom = a - 2 * b + c;
      const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
      const freq = (k + delta) * binHz;
      if (freq < MIN_HZ || freq > MAX_HZ) continue;
      const midi = 69 + 12 * Math.log2(freq / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += b;
    }
  }
  if (loudFrames === 0) return null;
  return keyFromChroma(chroma);
}
