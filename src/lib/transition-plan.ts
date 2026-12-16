/**
 * Transition planning for crossfades and Auto DJ (issue #22, parts 1 and 2).
 *
 * Pure logic only: no audio elements, no timers, no Electron. The audio engine
 * calls planTransition() to decide where a transition starts and ends, which
 * type it uses (fade, cut or echo out), and how tempo and key line up; the
 * transition view renders the same plan. Keeping it here makes every rule
 * deterministic and unit-testable.
 *
 * Mix points:
 *   - mix-out: the outgoing song's end of sound (duration - trailing silence),
 *     slid back by an outgoing beat when Auto Mix aligns beats.
 *   - mix-in: the incoming song's first sound (leading silence trimmed), and
 *     for a beat-aligned fade the incoming beat that lands nearest the middle.
 *
 * Tempo and key matching:
 *   - tempoMatch is true when the two BPMs are within 4% (the same tolerance
 *     planBlend uses to lock beat phase). Auto DJ never changes a song's
 *     playback rate, so a larger mismatch picks an echo out instead of a
 *     beat-clashing blend.
 *   - keyMatch uses Camelot wheel compatibility (same key, relative
 *     major/minor, or a neighbour with the same letter). A key clash shortens
 *     a fade so the two keys rub together for less time.
 */
import type { TrackAnalysis } from "./analysis";
import { keysCompatible, type MusicalKey } from "./musical-key";

export type TransitionType = "fade" | "cut" | "echo";

export interface TransitionOverride {
  type?: TransitionType;
  fadeSec?: number;
}

/** What the planner needs from a song's analysis. */
export type PlanAnalysis = Pick<TrackAnalysis, "head" | "tail" | "intro" | "outro" | "key">;

export const MIN_FADE_SEC = 0.5;
export const MAX_FADE_SEC = 12;
/** Tempos within this relative difference count as matched (planBlend's own tolerance). */
export const TEMPO_TOLERANCE = 0.04;
/** Echo out never runs longer than this, however long the requested blend is. */
export const MAX_ECHO_SEC = 4;

export interface PlanInput {
  fromId: string;
  toId: string;
  fromDuration: number;
  toDuration?: number;
  from: PlanAnalysis | null;
  to: PlanAnalysis | null;
  /** Requested blend length: crossfadeSeconds (or 6 under Auto Mix when it is 0). */
  fadeSec: number;
  /** Auto Mix (smartFade) is on: choose a fitting transition type automatically. */
  autoMix: boolean;
  /** Use the songs' real sound edges (smartFade || skipSilence). */
  edges: boolean;
  override?: TransitionOverride | null;
}

export interface TransitionPlan {
  fromId: string;
  toId: string;
  type: TransitionType;
  /** Overlap or effect length in seconds. Zero for a cut. */
  fadeSec: number;
  /** Outgoing media time where the transition starts. */
  outAt: number;
  /** Incoming media time where the incoming song joins. */
  inAt: number;
  fromDuration: number;
  toDuration: number;
  /** True when Auto Mix planning is active (as opposed to a plain crossfade). */
  auto: boolean;
  /** True when the user overrode the automatic type or length. */
  overridden: boolean;
  /** True when beat alignment moved outAt off the plain edge position. */
  beatsAligned: boolean;
  /** Short human explanation, ASCII only (no dashes beyond plain hyphens). */
  reason: string;
  bpmFrom: number | null;
  bpmTo: number | null;
  tempoMatch: boolean | null;
  keyFrom: MusicalKey | null;
  keyTo: MusicalKey | null;
  keyMatch: boolean | null;
  /** Echo out only: one repeat's length in seconds, else null. */
  sliceSec: number | null;
  /** Echo out only: number of decays/repeats, else null. */
  repeats: number | null;
}

/** Stable key for a pair's override in the transition store. */
export function transitionKey(fromId: string, toId: string): string {
  return `${fromId}>${toId}`;
}

export function isTransitionType(v: unknown): v is TransitionType {
  return v === "fade" || v === "cut" || v === "echo";
}

function finitePositive(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Tempo match when both BPMs are known; null when either is missing. */
export function tempoMatch(a: number | null | undefined, b: number | null | undefined): boolean | null {
  const x = finitePositive(a);
  const y = finitePositive(b);
  if (x === null || y === null) return null;
  return Math.abs(x - y) / x <= TEMPO_TOLERANCE;
}

/**
 * Where a blend starts on the outgoing song (`outAt`) and where the incoming
 * one joins (`inAt`), in each song's own media seconds. With `edges` the blend
 * ends where the outgoing song's sound ends and the incoming song enters at
 * its first sound. With `beats` (Automix) the start slides earlier by under
 * one beat so the incoming song's beat lands on an outgoing beat: the beat
 * nearest the blend's middle when the tempos are within 4%, else its first
 * sound.
 *
 * Kept byte-for-byte equivalent to the engine's original planner; audio.ts
 * re-exports it and existing tests compare its results directly.
 */
export function planBlend(
  out: PlanAnalysis | null,
  outDuration: number,
  inc: PlanAnalysis | null,
  blendSec: number,
  edges: boolean,
  beats: boolean
): { outAt: number; inAt: number } {
  const inAt = edges ? (inc?.head ?? 0) : 0;
  let outAt = outDuration - (edges ? (out?.tail ?? 0) : 0) - blendSec;
  const outro = beats ? out?.outro : null;
  const intro = beats ? inc?.intro : null;
  if (outro && outro.bpm > 0) {
    const beat = 60 / outro.bpm;
    let lands = inAt;
    if (intro && intro.bpm > 0 && Math.abs(intro.bpm - outro.bpm) / outro.bpm <= 0.04) {
      const ib = 60 / intro.bpm;
      lands = intro.at + Math.max(0, Math.round((inAt + blendSec / 2 - intro.at) / ib)) * ib;
    }
    // Where the outgoing song is when the incoming one reaches `lands`, off its beat grid by `slip`.
    const slip = (((outAt + lands - inAt - outro.at) % beat) + beat) % beat;
    outAt -= slip;
  }
  return { outAt: Math.max(0, outAt), inAt };
}

function normalizeOverride(override: TransitionOverride | null | undefined): TransitionOverride | null {
  if (!override || typeof override !== "object") return null;
  const out: TransitionOverride = {};
  if (isTransitionType(override.type)) out.type = override.type;
  if (typeof override.fadeSec === "number" && Number.isFinite(override.fadeSec)) {
    out.fadeSec = clamp(override.fadeSec, 0, MAX_FADE_SEC);
  }
  return out.type !== undefined || out.fadeSec !== undefined ? out : null;
}

function formatBpm(bpm: number): string {
  return Number.isInteger(bpm) ? String(bpm) : bpm.toFixed(1);
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(1)} s`;
}

/**
 * Plan one transition between two queued songs. Pure and deterministic.
 */
export function planTransition(input: PlanInput): TransitionPlan {
  const fromDuration = finitePositive(input.fromDuration) ?? 0;
  const toDuration = finitePositive(input.toDuration) ?? 0;
  const from = input.from ?? null;
  const to = input.to ?? null;
  const edges = !!input.edges;
  const autoMix = !!input.autoMix;
  const override = normalizeOverride(input.override);
  const overridden = override !== null;

  const requestedBase = typeof input.fadeSec === "number" && Number.isFinite(input.fadeSec) ? input.fadeSec : 0;
  const requested = clamp(override?.fadeSec ?? requestedBase, 0, MAX_FADE_SEC);

  const bpmFrom = finitePositive(from?.outro?.bpm) ?? finitePositive(from?.intro?.bpm) ?? null;
  const bpmTo = finitePositive(to?.intro?.bpm) ?? finitePositive(to?.outro?.bpm) ?? null;
  const tempo = tempoMatch(bpmFrom, bpmTo);
  const keyFrom = from?.key ?? null;
  const keyTo = to?.key ?? null;
  const keyMatch = keysCompatible(keyFrom, keyTo);

  // ---- choose type and length -------------------------------------------------
  let type: TransitionType;
  let fadeSec = 0;
  let reason = "";

  if (override?.type) {
    type = override.type;
    if (type === "cut") {
      fadeSec = 0;
      reason = "Manual cut";
    } else {
      const len = clamp(requested > 0 ? requested : 6, MIN_FADE_SEC, MAX_FADE_SEC);
      if (type === "fade") {
        fadeSec = len;
        reason = "Manual fade";
      } else {
        type = "echo";
        reason = "Manual echo out";
      }
    }
  } else if (autoMix) {
    if (tempo === false) {
      // Tempos do not line up: an echo out hands over without a clashing blend.
      type = "echo";
      const len = clamp(requested > 0 ? requested : 6, MIN_FADE_SEC, MAX_FADE_SEC);
      reason = `Tempo differs (${formatBpm(bpmFrom!)} to ${formatBpm(bpmTo!)} BPM): echo out`;
    } else if (keyMatch === false) {
      type = "fade";
      const len = clamp(requested > 0 ? requested : 6, MIN_FADE_SEC, MAX_FADE_SEC);
      fadeSec = Math.max(MIN_FADE_SEC, Math.min(len, 3.5));
      reason = `Keys differ (${keyFrom!.camelot} to ${keyTo!.camelot}): short fade`;
    } else {
      type = "fade";
      fadeSec = clamp(requested > 0 ? requested : 6, MIN_FADE_SEC, MAX_FADE_SEC);
      if (tempo === true && keyMatch === true) reason = "Beats and key match";
      else if (tempo === true) reason = "Beats match";
      else if (keyMatch === true) reason = "Keys match";
      else reason = "Auto Mix fade";
    }
  } else {
    // Plain crossfade: use the configured length, or a cut when there is none.
    if (requested <= 0) {
      type = "cut";
      fadeSec = 0;
      reason = "No crossfade length";
    } else {
      type = "fade";
      fadeSec = clamp(requested, MIN_FADE_SEC, MAX_FADE_SEC);
      reason = overridden ? "Manual fade" : "Crossfade";
    }
  }

  // ---- mix points -------------------------------------------------------------
  let outAt = 0;
  let inAt = 0;
  let beatsAligned = false;
  let sliceSec: number | null = null;
  let repeats: number | null = null;

  if (type === "cut") {
    fadeSec = 0;
    outAt = Math.max(0, fromDuration - (edges ? (from?.tail ?? 0) : 0));
    inAt = Math.max(0, edges ? (to?.head ?? 0) : 0);
  } else if (type === "fade") {
    const plain = planBlend(from, fromDuration, to, fadeSec, edges, false);
    const aligned = planBlend(from, fromDuration, to, fadeSec, edges, autoMix);
    outAt = Math.max(0, aligned.outAt);
    inAt = Math.max(0, aligned.inAt);
    beatsAligned = autoMix && Math.abs(aligned.outAt - plain.outAt) > 1e-9;
  } else {
    // Echo out: the outgoing song's last beat slice repeats with decay while the
    // incoming song fades in. Start the slice slightly before the sound ends so
    // the deck never reaches its natural end before the first rewind.
    const rawSlice = bpmFrom !== null ? 60 / bpmFrom : 0.35;
    sliceSec = clamp(rawSlice, 0.25, 0.6);
    const wanted = clamp(fadeSec > 0 ? fadeSec : requested > 0 ? requested : 6, MIN_FADE_SEC, MAX_FADE_SEC);
    const target = Math.min(wanted, MAX_ECHO_SEC);
    repeats = clamp(Math.round(target / sliceSec), 2, 10);
    fadeSec = Math.round(repeats * sliceSec * 1000) / 1000;
    inAt = Math.max(0, edges ? (to?.head ?? 0) : 0);
    outAt = Math.max(0, fromDuration - (edges ? (from?.tail ?? 0) : 0) - sliceSec - 0.1);
  }

  return {
    fromId: input.fromId,
    toId: input.toId,
    type,
    fadeSec,
    outAt,
    inAt,
    fromDuration,
    toDuration,
    auto: autoMix,
    overridden,
    beatsAligned,
    reason,
    bpmFrom,
    bpmTo,
    tempoMatch: tempo,
    keyFrom,
    keyTo,
    keyMatch,
    sliceSec,
    repeats,
  };
}

const TYPE_LABEL: Record<TransitionType, string> = { fade: "Fade", cut: "Cut", echo: "Echo out" };

/** One-line summary of a plan for the transition view and tests. */
export function describePlan(plan: TransitionPlan): string {
  const head = plan.type === "cut" ? TYPE_LABEL.cut : `${TYPE_LABEL[plan.type]} ${formatSeconds(plan.fadeSec)}`;
  const tail: string[] = [];
  if (plan.overridden) tail.push("manual");
  else if (plan.auto) tail.push("Auto Mix");
  if (plan.beatsAligned) tail.push("beats aligned");
  if (plan.tempoMatch === true) tail.push("tempo matched");
  else if (plan.tempoMatch === false && plan.bpmFrom !== null && plan.bpmTo !== null) {
    tail.push(`tempo differs (${formatBpm(plan.bpmFrom)} to ${formatBpm(plan.bpmTo)} BPM)`);
  }
  if (plan.keyMatch === true) tail.push("keys compatible");
  else if (plan.keyMatch === false) tail.push("keys differ");
  return tail.length ? `${head}, ${tail.join(", ")}` : head;
}
