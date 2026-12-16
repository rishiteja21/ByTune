/**
 * Transition view (issue #22, parts 1 and 2): the live visual for a crossfade
 * or Auto DJ transition, in two sizes.
 *
 *   TransitionBar         compact strip in the PlayerBar centre column; shows
 *                         the planned or running transition with draggable
 *                         overlap handles for the next transition.
 *   NowPlayingTransition  full card under the artwork in fullscreen Now
 *                         Playing: outgoing and incoming volume curves in each
 *                         track's own artwork colour, overlap markers, a live
 *                         playhead, transition type and length, BPM and key
 *                         matching, and editable handles plus type buttons for
 *                         the next transition.
 *
 * Everything here reads the in-memory transition store (stores/transition):
 * the audio engine publishes `next` ahead of time and `active` while a
 * transition runs. The UI never touches the audio elements and never writes
 * progress into the store: the playhead is computed from the active clock in
 * a requestAnimationFrame loop (or a 500 ms interval when reduced motion is
 * on), drawing straight to the canvas with no React re-render per frame.
 * When nothing is planned or running, neither component renders.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { useTransition, type ActiveTransition, type TransitionViewPlan } from "../stores/transition";
import { useSettings } from "../stores/settings";
import { useUI } from "../stores/ui";
import { useArtworkPalette } from "../lib/palette";
import { shortTitle } from "../lib/format";
import {
  MAX_FADE_SEC,
  MIN_FADE_SEC,
  transitionKey,
  type TransitionPlan,
  type TransitionType,
} from "../lib/transition-plan";

export const TYPE_LABEL: Record<TransitionType, string> = { fade: "Fade", cut: "Cut", echo: "Echo out" };
const TYPE_ORDER: readonly TransitionType[] = ["fade", "cut", "echo"];

/* ================================================================ pure math */

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** Round to 0.1 s, the resolution of the length control. */
export function roundTenth(v: number): number {
  return Math.round(v * 10) / 10;
}

export function clampFadeSec(sec: number): number {
  const v = Number.isFinite(sec) ? sec : MIN_FADE_SEC;
  return Math.min(MAX_FADE_SEC, Math.max(MIN_FADE_SEC, v));
}

/**
 * Normalized gain (0..1) of one side at progress t (0..1) through the overlap.
 * Fade is the engine's equal-power law (cos out, sin in). Echo out decays in
 * `repeats` pulses while the incoming song rises. Cut is a step: outgoing
 * holds until the cut, incoming starts after it.
 */
export function curveAt(plan: Pick<TransitionPlan, "type" | "repeats">, role: "out" | "in", t: number): number {
  const p = clamp01(t);
  if (plan.type === "cut") return role === "out" ? (p < 1 ? 1 : 0) : p > 0 ? 1 : 0;
  if (plan.type === "echo") {
    if (role === "in") return Math.sin((p * Math.PI) / 2);
    const repeats = Math.max(1, Math.round(plan.repeats ?? 4));
    const u = p * repeats;
    const k = Math.min(repeats - 1, Math.floor(u));
    const within = Math.min(1, u - k);
    return clamp01(Math.pow(0.62, k) * (1 - 0.3 * within));
  }
  return role === "out" ? Math.cos((p * Math.PI) / 2) : Math.sin((p * Math.PI) / 2);
}

/** Fraction of the usable curve width the overlap band takes on the 12 s scale. */
export function widthFractionForLength(fadeSec: number): number {
  const sec = Number.isFinite(fadeSec) ? Math.max(0, fadeSec) : 0;
  if (sec <= 0) return 0;
  return Math.min(0.86, Math.max(0.04, sec / MAX_FADE_SEC));
}

/**
 * New transition length after dragging one overlap handle dx pixels (positive
 * = right). Dragging the end handle right or the start handle left lengthens
 * the overlap. Clamped to 0.5..12 s and rounded to 0.1 s.
 */
export function fadeSecFromDrag(startSec: number, dxPx: number, usablePx: number, handle: "start" | "end"): number {
  const base = Number.isFinite(startSec) ? startSec : MIN_FADE_SEC;
  if (!(usablePx > 0) || !Number.isFinite(dxPx)) return roundTenth(clampFadeSec(base));
  const perPx = MAX_FADE_SEC / usablePx;
  const grow = dxPx * perPx * (handle === "end" ? 1 : -1);
  return roundTenth(clampFadeSec(base + grow));
}

export interface BandGeometry {
  pad: number;
  usable: number;
  bandWidth: number;
  startX: number;
  endX: number;
}

/** Pixel layout of the centred overlap band; shared by the canvas and the handles. */
export function bandGeometry(width: number, plan: Pick<TransitionPlan, "type" | "fadeSec">, compact = false): BandGeometry {
  const w = width > 0 ? width : 320;
  const pad = compact ? 6 : 12;
  const usable = Math.max(1, w - pad * 2);
  const frac = plan.type === "cut" ? 0 : widthFractionForLength(plan.fadeSec);
  const bandWidth = frac * usable;
  return { pad, usable, bandWidth, startX: w / 2 - bandWidth / 2, endX: w / 2 + bandWidth / 2 };
}

/** Progress 0..1 of the running transition at `now` (performance.now clock). */
export function planProgress(active: Pick<ActiveTransition, "startedAt" | "durMs" | "pausedAt">, now: number): number {
  if (!(active.durMs > 0)) return 1;
  const clock = active.pausedAt ?? now;
  const raw = (clock - active.startedAt) / active.durMs;
  return Number.isFinite(raw) ? clamp01(raw) : 0;
}

/** Short headline: "Fade 6.0 s", "Echo out 1.8 s", "Cut". */
export function planHeadline(plan: Pick<TransitionPlan, "type" | "fadeSec">): string {
  if (plan.type === "cut") return "Cut";
  return `${TYPE_LABEL[plan.type]} ${plan.fadeSec.toFixed(1)} s`;
}

/** Seconds as m:ss.s, e.g. 194 -> "3:14.0". */
export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, "0")}`;
}

/** BPM line: "120 to 124 BPM (matched)", "120 BPM", or "Tempo unknown". */
export function planTempoText(plan: Pick<TransitionPlan, "bpmFrom" | "bpmTo" | "tempoMatch">): string {
  const fmt = (b: number): string => (Number.isInteger(b) ? String(b) : b.toFixed(1));
  if (plan.bpmFrom != null && plan.bpmTo != null) {
    const tag = plan.tempoMatch === true ? "matched" : plan.tempoMatch === false ? "differ" : "";
    return `${fmt(plan.bpmFrom)} to ${fmt(plan.bpmTo)} BPM${tag ? ` (${tag})` : ""}`;
  }
  if (plan.bpmFrom != null) return `${fmt(plan.bpmFrom)} BPM`;
  if (plan.bpmTo != null) return `${fmt(plan.bpmTo)} BPM`;
  return "Tempo unknown";
}

/** Key line: "C major (8B) to G major (9B) (compatible)", a single key, or "Key unknown". */
export function planKeyText(plan: Pick<TransitionPlan, "keyFrom" | "keyTo" | "keyMatch">): string {
  const one = (k: { name: string; camelot: string }): string => `${k.name} (${k.camelot})`;
  if (plan.keyFrom && plan.keyTo) {
    const tag = plan.keyMatch === true ? "compatible" : plan.keyMatch === false ? "clash" : "";
    return `${one(plan.keyFrom)} to ${one(plan.keyTo)}${tag ? ` (${tag})` : ""}`;
  }
  if (plan.keyFrom) return one(plan.keyFrom);
  if (plan.keyTo) return one(plan.keyTo);
  return "Key unknown";
}

/* ================================================================ canvas draw */

function paletteColor(triplet: string | null | undefined, alpha = 1): string {
  const parts = String(triplet ?? "")
    .trim()
    .split(/\s+/)
    .map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return `rgba(255, 255, 255, ${alpha})`;
  return `rgba(${Math.round(parts[0])}, ${Math.round(parts[1])}, ${Math.round(parts[2])}, ${alpha})`;
}

function drawTransition(
  canvas: HTMLCanvasElement,
  opts: {
    plan: TransitionPlan;
    progress: number | null;
    outColor: string | null | undefined;
    inColor: string | null | undefined;
    compact: boolean;
    fallbackWidth: number;
  }
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const cssW = canvas.clientWidth || opts.fallbackWidth || 320;
  const cssH = canvas.clientHeight || (opts.compact ? 20 : 64);
  const dpr = Math.min(2, typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1);
  const pxW = Math.max(1, Math.round(cssW * dpr));
  const pxH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const { pad, usable, bandWidth, startX, endX } = bandGeometry(cssW, opts.plan, opts.compact);
  const top = opts.compact ? 2 : 4;
  const bottom = cssH - 2;
  const mid = cssW / 2;
  const yOf = (gain: number): number => bottom - clamp01(gain) * (bottom - top);
  const out = opts.outColor;
  const inc = opts.inColor;

  // Baseline.
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
  ctx.beginPath();
  ctx.moveTo(pad, bottom + 0.5);
  ctx.lineTo(cssW - pad, bottom + 0.5);
  ctx.stroke();

  const strokeCurve = (points: Array<[number, number]>, color: string | null | undefined, fill: boolean): void => {
    if (points.length < 2) return;
    if (fill) {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.lineTo(points[points.length - 1][0], bottom);
      ctx.lineTo(points[0][0], bottom);
      ctx.closePath();
      ctx.fillStyle = paletteColor(color, 0.14);
      ctx.fill();
    }
    ctx.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.strokeStyle = paletteColor(color, 0.95);
    ctx.lineWidth = opts.compact ? 1.5 : 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  };

  if (opts.plan.type === "cut") {
    // Cut: outgoing holds full level to the cut line, incoming starts at full level after it.
    strokeCurve(
      [
        [pad, yOf(1)],
        [mid, yOf(1)],
      ],
      out,
      false
    );
    strokeCurve(
      [
        [mid, yOf(1)],
        [cssW - pad, yOf(1)],
      ],
      inc,
      false
    );
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = opts.compact ? 1.5 : 2;
    ctx.beginPath();
    ctx.moveTo(mid, top);
    ctx.lineTo(mid, bottom);
    ctx.stroke();
  } else {
    // Overlap band tinted by both tracks' colours.
    const grad = ctx.createLinearGradient(startX, 0, endX, 0);
    grad.addColorStop(0, paletteColor(out, 0.14));
    grad.addColorStop(1, paletteColor(inc, 0.14));
    ctx.fillStyle = grad;
    ctx.fillRect(startX, top, bandWidth, bottom - top);

    const samples = opts.compact ? 32 : 64;
    const outPoints: Array<[number, number]> = [
      [pad, yOf(1)],
      [startX, yOf(1)],
    ];
    const inPoints: Array<[number, number]> = [[startX, yOf(0)]];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const x = startX + bandWidth * t;
      outPoints.push([x, yOf(curveAt(opts.plan, "out", t))]);
      inPoints.push([x, yOf(curveAt(opts.plan, "in", t))]);
    }
    inPoints.push([cssW - pad, yOf(1)]);
    strokeCurve(outPoints, out, true);
    strokeCurve(inPoints, inc, true);

    // Exact overlap start and end markers.
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (const x of [startX, endX]) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, top);
      ctx.lineTo(x + 0.5, bottom);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Live playhead, drawn only while a transition runs.
  if (opts.progress != null) {
    const x = opts.plan.type === "cut" ? mid : startX + bandWidth * clamp01(opts.progress);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, Math.max(0, top - 1));
    ctx.lineTo(x, Math.min(cssH, bottom + 1));
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, top, opts.compact ? 2 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ================================================================== hooks */

function useElementWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = (): void => {
      const next = Math.round(el.getBoundingClientRect().width || el.clientWidth || 0);
      setWidth((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    return undefined;
  }, [ref]);
  return width;
}

function osPrefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches === true
    );
  } catch {
    return false;
  }
}

/** The Reduce animation setting or the OS preference, either one turns motion off. */
function useReduceMotion(): boolean {
  const setting = useSettings((s) => s.reduceAnimation === true);
  const [os, setOs] = useState(osPrefersReducedMotion);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return undefined;
    }
    setOs(!!mq.matches);
    const onChange = (e: MediaQueryListEvent): void => setOs(!!e.matches);
    try {
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onChange);
        return () => mq.removeEventListener("change", onChange);
      }
      if (typeof mq.addListener === "function") {
        mq.addListener(onChange as never);
        return () => mq.removeListener(onChange as never);
      }
    } catch {
      /* listener-less matchMedia (jsdom) */
    }
    return undefined;
  }, []);
  return setting || os;
}

/**
 * How much transition UI there is to show: 0 none, 1 planned or running, 2
 * both (a transition is running and the next one is already planned). A
 * primitive so the store selector stays stable between renders.
 */
export function useTransitionLayout(): 0 | 1 | 2 {
  return useTransition((s) => (s.active && s.next ? 2 : s.active || s.next ? 1 : 0));
}

/* ================================================================== handle */

function DragHandle({
  side,
  x,
  color,
  plan,
  usablePx,
  compact,
  onLength,
}: {
  side: "start" | "end";
  x: number;
  color: string | null | undefined;
  plan: TransitionPlan;
  usablePx: number;
  compact: boolean;
  onLength: (sec: number) => void;
}) {
  const drag = useRef<{ id: number; x: number; sec: number; last: number } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const size = compact ? 14 : 20;

  const send = (sec: number): void => {
    onLength(roundTenth(clampFadeSec(sec)));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* jsdom and older engines */
    }
    drag.current = { id: e.pointerId, x: e.clientX, sec: plan.fadeSec, last: roundTenth(plan.fadeSec) };
    setGrabbing(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const next = fadeSecFromDrag(d.sec, e.clientX - d.x, usablePx, side);
    if (next !== d.last) {
      d.last = next;
      send(next);
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    drag.current = null;
    setGrabbing(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    let next: number | null = null;
    const step = e.shiftKey ? 1 : 0.5;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = plan.fadeSec + step;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = plan.fadeSec - step;
    else if (e.key === "Home") next = MIN_FADE_SEC;
    else if (e.key === "End") next = MAX_FADE_SEC;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const value = roundTenth(clampFadeSec(next));
    if (value !== roundTenth(plan.fadeSec)) send(value);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={`${side === "start" ? "Overlap start" : "Overlap end"} handle: change the length of the next transition`}
      aria-valuemin={MIN_FADE_SEC}
      aria-valuemax={MAX_FADE_SEC}
      aria-valuenow={roundTenth(plan.fadeSec)}
      aria-valuetext={`${plan.fadeSec.toFixed(1)} seconds`}
      title="Drag to change the length of this transition"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      className={`absolute z-10 flex items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
        grabbing ? "cursor-grabbing" : "cursor-ew-resize"
      }`}
      style={{ left: x, top: 0, height: "100%", width: size, transform: "translateX(-50%)", touchAction: "none" }}
    >
      <span
        className={`block rounded-full border border-white/90 shadow ${compact ? "h-2 w-2" : "h-2.5 w-2.5"}`}
        style={{ background: paletteColor(color, 1) }}
      />
    </div>
  );
}

/* ================================================================== canvas */

function CurveCanvas({
  view,
  active,
  editable,
  compact,
  curveHeight,
  onLength,
}: {
  view: TransitionViewPlan;
  active?: ActiveTransition;
  editable: boolean;
  compact: boolean;
  curveHeight: number;
  onLength?: (sec: number) => void;
}) {
  const { plan, from, to } = view;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const width = useElementWidth(wrapRef);
  const reduceMotion = useReduceMotion();
  const outPalette = useArtworkPalette(from.thumb || null);
  const inPalette = useArtworkPalette(to.thumb || null);
  const outColor = outPalette.accent;
  const inColor = inPalette.accent;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const draw = (): void => {
      drawTransition(canvas, {
        plan,
        progress: active ? planProgress(active, performance.now()) : null,
        outColor,
        inColor,
        compact,
        fallbackWidth: width,
      });
    };
    draw();
    // Only a running, unpaused transition animates. Paused or planned views
    // draw once and stop; reduced motion steps at 2 Hz with no frame loop.
    if (!active || active.pausedAt != null) return undefined;
    if (reduceMotion) {
      const id = window.setInterval(draw, 500);
      return () => window.clearInterval(id);
    }
    let raf = 0;
    const loop = (): void => {
      if (typeof document === "undefined" || !document.hidden) draw();
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [plan, active, active?.startedAt, active?.durMs, active?.pausedAt, outColor, inColor, compact, reduceMotion, width]);

  const geo = bandGeometry(width, plan, compact);
  const showHandles = editable && plan.type !== "cut" && width > 0 && !!onLength;
  const label = `${planHeadline(plan)} transition from ${from.artist}, ${shortTitle(from.title)}, to ${to.artist}, ${shortTitle(to.title)}`;

  return (
    <div ref={wrapRef} className="relative w-full select-none" style={{ height: curveHeight }}>
      <canvas ref={canvasRef} role="img" aria-label={label} className="block h-full w-full" />
      {showHandles && (
        <>
          <DragHandle side="start" x={geo.startX} color={outColor} plan={plan} usablePx={geo.usable} compact={compact} onLength={onLength!} />
          <DragHandle side="end" x={geo.endX} color={inColor} plan={plan} usablePx={geo.usable} compact={compact} onLength={onLength!} />
        </>
      )}
    </div>
  );
}

/* ================================================================== card */

function PlanCard({
  view,
  active,
  editable,
  heading,
  dense = false,
}: {
  view: TransitionViewPlan;
  active?: ActiveTransition;
  editable: boolean;
  heading: string;
  dense?: boolean;
}) {
  const { plan, from, to } = view;
  const setOverride = useTransition((s) => s.setOverride);
  const clearOverride = useTransition((s) => s.clearOverride);
  const overrides = useTransition((s) => s.overrides);
  const live = !!active;
  const pairKey = transitionKey(from.id, to.id);
  const hasOverride = !!overrides[pairKey];
  const overridden = plan.overridden || hasOverride;
  const paused = live && active?.pausedAt != null;
  const outPalette = useArtworkPalette(from.thumb || null);
  const inPalette = useArtworkPalette(to.thumb || null);
  const outColor = outPalette.accent;
  const inColor = inPalette.accent;
  const overlapEnd = plan.type === "cut" ? plan.outAt : plan.outAt + plan.fadeSec;
  const badge = overridden ? "Manual" : plan.auto ? "Auto Mix" : "Crossfade";
  const curveHeight = dense ? (live ? 42 : 30) : 64;

  const typeButtons = (
    <div className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.06] p-0.5" role="group" aria-label="Transition type">
      {TYPE_ORDER.map((t) => (
        <button
          key={t}
          type="button"
          aria-pressed={plan.type === t}
          onClick={() => setOverride(from.id, to.id, { type: t })}
          className={`h-6 rounded-full px-2.5 text-[11px] font-semibold transition-colors ${
            plan.type === t ? "bg-white/[0.16] text-white" : "text-white/55 hover:text-white/90"
          }`}
        >
          {TYPE_LABEL[t]}
        </button>
      ))}
    </div>
  );

  const resetButton = hasOverride ? (
    <button
      type="button"
      onClick={() => clearOverride(from.id, to.id)}
      title="Reset to the automatic transition"
      className="inline-flex h-6 items-center gap-1 rounded-full bg-white/[0.06] px-2 text-[11px] font-medium text-white/70 transition-colors hover:bg-white/[0.12] hover:text-white"
    >
      <RotateCcw className="h-3 w-3" /> Reset
    </button>
  ) : null;

  const labels = (
    <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-white/50">
      {plan.type === "cut" ? (
        <>
          <span>Cut at {formatClock(plan.outAt)}</span>
          <span>Joins at {formatClock(plan.inAt)}</span>
        </>
      ) : (
        <>
          <span>Overlap start {formatClock(plan.outAt)}</span>
          <span>Overlap end {formatClock(overlapEnd)}</span>
        </>
      )}
    </div>
  );

  const details = (
    <div className={`text-[11px] leading-[15px] text-white/55 ${dense ? "flex flex-wrap gap-x-2" : "mt-1 flex flex-wrap gap-x-2 gap-y-0.5"}`}>
      <span>{planTempoText(plan)}</span>
      <span className="text-white/25">·</span>
      <span>{planKeyText(plan)}</span>
      {plan.reason && (
        <>
          <span className="text-white/25">·</span>
          <span className="text-white/70">{plan.reason}</span>
        </>
      )}
    </div>
  );

  return (
    <div className="min-w-0" data-transition-card={live ? "active" : "next"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/45">{heading}</span>
          {live && (
            <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-[1px] text-[10px] font-semibold text-white/80">
              {paused ? "Paused" : "Live"}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] font-semibold tabular-nums text-white/85">{planHeadline(plan)}</span>
          <span
            className={`rounded-full px-1.5 py-[1px] text-[10px] font-semibold ${
              overridden ? "bg-amber-400/15 text-amber-200" : "bg-white/[0.07] text-white/55"
            }`}
          >
            {badge}
          </span>
        </div>
      </div>

      <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px]">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: paletteColor(outColor, 1) }} aria-hidden />
        <span className="truncate font-medium text-white/85">{shortTitle(from.title)}</span>
        <ArrowRight className="h-3 w-3 shrink-0 text-white/35" aria-hidden />
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: paletteColor(inColor, 1) }} aria-hidden />
        <span className="truncate font-medium text-white/85">{shortTitle(to.title)}</span>
      </div>

      <div
        className={`${dense ? "mt-1.5" : "mt-2"} rounded-xl px-1.5 pt-1.5 pb-1`}
        style={{ background: `linear-gradient(90deg, ${paletteColor(outColor, 0.1)}, ${paletteColor(inColor, 0.1)})` }}
      >
        <CurveCanvas
          view={view}
          active={active}
          editable={editable && !live}
          compact={false}
          curveHeight={curveHeight}
          onLength={editable && !live ? (sec) => setOverride(from.id, to.id, { fadeSec: sec }) : undefined}
        />
      </div>

      {dense ? (
        <>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            {labels}
            {editable && !live && (
              <div className="flex items-center gap-1.5">
                {typeButtons}
                {resetButton}
              </div>
            )}
          </div>
          <div className="mt-1">{details}</div>
        </>
      ) : (
        <>
          <div className="mt-1.5">{labels}</div>
          {details}
          {editable && !live && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              {typeButtons}
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] text-white/40">
                  {plan.type === "cut" ? "No overlap" : "Drag handles to change length"}
                </span>
                {resetButton}
              </div>
            </div>
          )}
          {live && <div className="mt-1.5 text-[10.5px] text-white/40">Length is locked while this transition runs.</div>}
        </>
      )}
    </div>
  );
}

/* ================================================================== public */

/** Full transition card for the fullscreen Now Playing view. */
export function NowPlayingTransition() {
  const active = useTransition((s) => s.active);
  const next = useTransition((s) => s.next);
  if (!active && !next) return null;
  const dual = !!active && !!next;
  return (
    <section
      aria-label="Transition"
      data-transition-panel
      className={`mt-3 w-full max-w-[520px] rounded-2xl border border-white/10 bg-black/35 px-4 backdrop-blur-sm ${
        dual ? "py-2.5" : "py-3"
      }`}
    >
      {active && (
        <PlanCard
          view={active}
          active={active}
          editable={false}
          dense={dual}
          heading={active.pausedAt != null ? "Transition paused" : "Now transitioning"}
        />
      )}
      {dual && <div className="my-2 h-px bg-white/10" />}
      {next && (
        <PlanCard
          view={next}
          editable
          dense={dual}
          heading={active ? "Next transition (editable)" : "Next transition"}
        />
      )}
    </section>
  );
}

function BarStrip({ active, next }: { active: ActiveTransition | null; next: TransitionViewPlan | null }) {
  const setOverride = useTransition((s) => s.setOverride);
  const nowPlayingOpen = useUI((s) => s.nowPlayingOpen);
  const preview = active ?? next;
  if (!preview) return null;
  const editable = !active && !!next && next.plan.type !== "cut";
  const openNowPlaying = (): void => {
    if (!useUI.getState().nowPlayingOpen) useUI.getState().toggleNowPlaying();
  };
  return (
    <div className="flex h-[20px] w-full min-w-0 items-center gap-2" data-transition-bar>
      <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] font-semibold tabular-nums text-white/75">
        <span className="h-1.5 w-1.5 rounded-full bg-white/70" aria-hidden />
        {active ? "Now" : "Next"} · {planHeadline(preview.plan)}
      </span>
      <div className="h-[20px] min-w-0 flex-1">
        <CurveCanvas
          view={preview}
          active={active ?? undefined}
          editable={editable}
          compact
          curveHeight={20}
          onLength={
            editable && next
              ? (sec) => {
                  setOverride(next.from.id, next.to.id, { fadeSec: sec });
                }
              : undefined
          }
        />
      </div>
      {active && next && (
        <span
          className="hidden max-w-[120px] shrink-0 truncate text-[10px] text-white/40 xl:inline"
          title={`Next: ${planHeadline(next.plan)}`}
        >
          Next: {planHeadline(next.plan)}
        </span>
      )}
      {!nowPlayingOpen && (
        <button
          type="button"
          onClick={openNowPlaying}
          title="Open Now Playing to edit the transition"
          className="h-4 shrink-0 rounded-full px-2 text-[10px] font-semibold text-white/55 transition-colors hover:bg-white/10 hover:text-white"
        >
          Edit
        </button>
      )}
    </div>
  );
}

/** Compact transition strip for the PlayerBar centre column. */
export function TransitionBar() {
  const active = useTransition((s) => s.active);
  const next = useTransition((s) => s.next);
  if (!active && !next) return null;
  return <BarStrip active={active} next={next} />;
}
