/**
 * Transition view state (issue #22, parts 1 and 2). In-memory only: never
 * persisted, never synced, never backed up.
 *
 *   overrides  per-pair user choices (type and/or length) for the next
 *              transition, keyed by transitionKey(fromId, toId)
 *   active     the transition running right now, with its clock anchors so
 *              the view can draw a live playhead without per-tick store writes
 *   next       the planned transition ahead of time: the upcoming pair while
 *              idle, or the pair after the running one while active
 *
 * The audio engine owns active and next; UI components read them and write
 * overrides through setOverride/clearOverride.
 */
import { create } from "zustand";
import type { Track } from "../types";
import {
  isTransitionType,
  MAX_FADE_SEC,
  transitionKey,
  type TransitionOverride,
  type TransitionPlan,
} from "../lib/transition-plan";

export interface TransitionViewPlan {
  plan: TransitionPlan;
  from: Track;
  to: Track;
}

export interface ActiveTransition extends TransitionViewPlan {
  /** performance.now() when the overlap started (shifted forward on resume). */
  startedAt: number;
  /** Overlap or echo length in milliseconds. */
  durMs: number;
  /** performance.now() when paused mid-transition, or null while running. */
  pausedAt: number | null;
}

interface TransitionState {
  overrides: Record<string, TransitionOverride>;
  active: ActiveTransition | null;
  next: TransitionViewPlan | null;
  setOverride(fromId: string, toId: string, patch: TransitionOverride): void;
  clearOverride(fromId: string, toId: string): void;
  _setActive(active: ActiveTransition | null): void;
  _setNext(next: TransitionViewPlan | null): void;
}

/** Stored pair overrides kept; the oldest is dropped first. */
export const MAX_OVERRIDES = 32;

function cleanPatch(patch: TransitionOverride): TransitionOverride {
  const out: TransitionOverride = {};
  if (patch && isTransitionType(patch.type)) out.type = patch.type;
  if (patch && typeof patch.fadeSec === "number" && Number.isFinite(patch.fadeSec)) {
    out.fadeSec = Math.round(Math.min(MAX_FADE_SEC, Math.max(0, patch.fadeSec)) * 10) / 10;
  }
  return out;
}

function sameOverride(a: TransitionOverride | undefined, b: TransitionOverride): boolean {
  return !!a && a.type === b.type && a.fadeSec === b.fadeSec;
}

export const useTransition = create<TransitionState>()((set, get) => ({
  overrides: {},
  active: null,
  next: null,

  setOverride(fromId, toId, patch) {
    if (typeof fromId !== "string" || !fromId || typeof toId !== "string" || !toId) return;
    const key = transitionKey(fromId, toId);
    const current = get().overrides;
    const add = cleanPatch(patch);
    if (add.type === undefined && add.fadeSec === undefined) return;
    const merged: TransitionOverride = { ...(current[key] ?? {}), ...add };
    if (sameOverride(current[key], merged)) return;
    const next: Record<string, TransitionOverride> = {};
    for (const [k, v] of Object.entries(current)) if (k !== key) next[k] = v;
    next[key] = merged;
    // Bound the map: drop the oldest pair choices first.
    const keys = Object.keys(next);
    for (let i = 0; i < keys.length - MAX_OVERRIDES; i++) delete next[keys[i]];
    set({ overrides: next });
  },

  clearOverride(fromId, toId) {
    if (typeof fromId !== "string" || !fromId || typeof toId !== "string" || !toId) return;
    const key = transitionKey(fromId, toId);
    const current = get().overrides;
    if (!(key in current)) return;
    const next = { ...current };
    delete next[key];
    set({ overrides: next });
  },

  _setActive(active) {
    if (get().active === active) return;
    set({ active });
  },

  _setNext(next) {
    if (get().next === next) return;
    set({ next });
  },
}));
