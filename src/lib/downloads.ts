/** Download orchestration on the renderer side. */
import { useLibrary, type DownloadItem } from "../stores/library";
import { useSettings } from "../stores/settings";
import { useUI } from "../stores/ui";
import type { Track } from "../types";
import { requireBridge } from "./bridge";
import { staleDownloadIds } from "./download-reconcile";
import {
  normalizeDownloadFormat,
  normalizeDownloadGainDb,
  normalizeMp3Quality,
  type DownloadFormat,
  type Mp3Quality,
} from "./download-format";
import { normalizeDownloadGrouping } from "./download-folders";
import { normalizeDownloadNameOptions, type DownloadNameOptions } from "./download-filenames";

/** Per-download format and MP3 quality choice; omitted fields use the saved settings. */
export interface DownloadChoice {
  format?: DownloadFormat;
  mp3Quality?: Mp3Quality;
  /** MP3 download gain in dB (stored in the file only); omitted uses the saved setting. */
  gainDb?: number;
  /** Raw playlist name for the per-playlist folder (applied only while the setting is on). */
  playlistFolder?: string;
  /** 1-based position in the playlist and the downloadable track count, for playlist file naming. */
  playlistIndex?: number;
  playlistTotal?: number;
  /** Download again even when this track is already saved (used by playlist redownload). */
  force?: boolean;
}

/** What the main process sends over download:event (the preload type names the same fields). */
interface DownloadBridgeEvent {
  type: string;
  id: string;
  downloaded?: number;
  total?: number;
  path?: string;
  reason?: string;
  stage?: "downloading" | "converting";
  /** Real estimated seconds remaining from real bytes and speed; null when none. */
  etaSeconds?: number | null;
}

/** How a saved fallback file reads in a toast or warning. */
function savedKind(path: string): { label: string; ext: string } {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return { label: ext === "m4a" ? "M4A" : ext ? ext.toUpperCase() : "file", ext };
}

export function getDownload(id: string): DownloadItem | undefined {
  return useLibrary.getState().downloads[id];
}

export function isDownloaded(id: string): boolean {
  return useLibrary.getState().downloads[id]?.status === "done";
}

/** True when a playlist has at least one streamed song and every streamed song is saved. */
export function allTracksDownloaded(tracks: Track[]): boolean {
  const lib = useLibrary.getState();
  let found = false;
  for (const t of tracks) {
    if (t.localPath || t.id.startsWith("local:")) continue;
    found = true;
    if (lib.downloads[t.id]?.status !== "done") return false;
  }
  return found;
}

export async function startDownload(track: Track, dirOverride?: string, choice?: DownloadChoice): Promise<void> {
  const lib = useLibrary.getState();
  const existing = lib.downloads[track.id];
  if (existing?.status === "downloading" || existing?.status === "queued") return;
  const force = choice?.force === true;
  if (existing?.status === "done" && !force) {
    useUI.getState().toast("Already downloaded — see the Downloads view", "info");
    return;
  }

  const s = useSettings.getState();
  // A retry of a failed row keeps the format and quality it was first asked for.
  const prior = existing?.status === "failed" && !force ? existing : undefined;
  const format = normalizeDownloadFormat(choice?.format ?? prior?.format ?? s.downloadFormat);
  const mp3Quality = normalizeMp3Quality(choice?.mp3Quality ?? prior?.mp3Quality ?? s.mp3Quality);
  // The gain is stored in the saved MP3 only. A retry keeps the row's gain; a new
  // download (or a forced redownload) snapshots the current setting.
  const gainDb = normalizeDownloadGainDb(choice?.gainDb ?? prior?.gainDb ?? s.downloadGainDb);
  // The playlist folder applies only while the setting is on. The playlist name stays on
  // the row so a retry can use it if the setting is on again.
  const playlistContext = (choice?.playlistFolder ?? prior?.playlistFolder)?.trim() || undefined;
  const playlistFolder = s.downloadPlaylistFolders ? playlistContext : undefined;
  const playlistIndex = choice?.playlistIndex ?? prior?.playlistIndex;
  const playlistTotal = choice?.playlistTotal ?? prior?.playlistTotal;
  // A failed row retry keeps its grouping snapshot; new downloads and forced redownloads use the setting.
  const downloadGrouping = normalizeDownloadGrouping(prior?.downloadGrouping ?? s.downloadGrouping);
  // A retry of a failed row keeps the naming it was asked for; a new download
  // snapshots the current settings and the playlist context.
  const nameOptions: DownloadNameOptions =
    prior?.nameOptions && !force
      ? normalizeDownloadNameOptions(prior.nameOptions)
      : normalizeDownloadNameOptions({
          parts: s.downloadNameParts,
          playlistNumberMode: s.playlistNumberMode,
          playlistNumberPattern: s.playlistNumberPattern,
          playlistName: playlistContext,
          playlistIndex: playlistContext ? playlistIndex : undefined,
          playlistTotal: playlistContext ? playlistTotal : undefined,
        });

  lib.setDownload(track.id, {
    track,
    path: existing?.path ?? null,
    status: "queued",
    progress: 0,
    downloaded: 0,
    total: 0,
    stage: undefined,
    format,
    mp3Quality,
    gainDb,
    playlistFolder: playlistContext,
    playlistIndex: playlistContext ? playlistIndex : undefined,
    playlistTotal: playlistContext ? playlistTotal : undefined,
    nameOptions,
    downloadGrouping,
    etaSeconds: null,
    warning: undefined,
  });

  try {
    const dir = dirOverride ?? s.downloadDir ?? undefined;
    // The main process queues it; lifecycle arrives over download:event.
    await requireBridge().startDownload(
      track,
      dir,
      s.downloadQuality,
      s.exportDownloads,
      format,
      mp3Quality,
      playlistFolder,
      nameOptions,
      downloadGrouping,
      gainDb
    );
  } catch (err) {
    useLibrary.getState().patchDownload(track.id, { status: "failed", progress: 0, stage: undefined, etaSeconds: null });
    useUI.getState().toast(
      `Download failed: ${err instanceof Error ? err.message : "unknown error"}`,
      "error"
    );
  }
}

/** Cancelling takes the song off the Downloads list (its partial file is deleted). */
export function cancelDownload(id: string): void {
  void window.bytune?.cancelDownload(id);
  useLibrary.getState().removeDownload(id);
}

/**
 * Per-id progress coalescer: keep the latest payload per id and apply it at
 * most once per tick. Main already throttles file progress to 250ms, but
 * every event used to patch the library store directly — re-rendering rows
 * and (before persist coalescing) rewriting the whole library at ~4Hz per
 * download. 500ms is still smooth for progress UI. Terminal events must
 * bypass the buffer (flush(id)) so state is never stale at completion.
 */
export function createProgressBuffer(
  apply: (id: string, downloaded: number, total: number, stage?: "downloading" | "converting", etaSeconds?: number | null) => void,
  tickMs: number
): {
  push: (id: string, downloaded: number, total: number, stage?: "downloading" | "converting", etaSeconds?: number | null) => void;
  flush: (id: string) => void;
} {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const args = new Map<string, { downloaded: number; total: number; stage?: "downloading" | "converting"; etaSeconds?: number | null }>();
  return {
    push(id, downloaded, total, stage, etaSeconds) {
      args.set(id, { downloaded, total, stage, etaSeconds });
      if (timers.has(id)) return;
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          const a = args.get(id);
          args.delete(id);
          if (a) apply(id, a.downloaded, a.total, a.stage, a.etaSeconds);
        }, tickMs)
      );
    },
    flush(id) {
      const t = timers.get(id);
      if (t !== undefined) {
        clearTimeout(t);
        timers.delete(id);
      }
      args.delete(id);
    },
  };
}

/**
 * Boot reconciliation: the main process queue is memory-only, so registry
 * rows persisted as "queued"/"downloading" describe work that died with the
 * previous session — no event will ever update them, and startDownload
 * refuses to retry while a row claims to be active. Fail the stale rows
 * (failed stays retryable); rows still present in the live queue snapshot
 * are left alone.
 */
async function reconcileStaleDownloads(): Promise<void> {
  const bridge = window.bytune;
  if (!bridge?.downloadQueue) return;
  try {
    const snapshot = (await bridge.downloadQueue()) as { id?: unknown }[];
    const live = (Array.isArray(snapshot) ? snapshot : [])
      .map((row) => (typeof row?.id === "string" ? row.id : ""))
      .filter(Boolean);
    const lib = useLibrary.getState();
    for (const id of staleDownloadIds(lib.downloads, live)) {
      lib.patchDownload(id, { status: "failed", progress: 0, stage: undefined, etaSeconds: null });
    }
  } catch {
    /* bridge unavailable — stale rows keep their status; cancel still works */
  }
}

/** Subscribe to queue lifecycle events from the main process. */
export function listenForDownloadProgress(): () => void {
  if (!window.bytune) return () => undefined;
  void reconcileStaleDownloads();
  const applyProgress = (
    id: string,
    downloaded: number,
    total: number,
    stage?: "downloading" | "converting",
    etaSeconds?: number | null
  ): void => {
    useLibrary.getState().patchDownload(id, {
      status: "downloading",
      stage: stage ?? "downloading",
      progress: total > 0 ? Math.min(1, downloaded / total) : 0,
      downloaded,
      total,
      etaSeconds: stage === "converting" ? null : (etaSeconds ?? null),
    });
  };
  const buffer = createProgressBuffer(applyProgress, 500);
  const savedItem = (e: DownloadBridgeEvent, path: string, warning?: string): void => {
    const item = useLibrary.getState().downloads[e.id];
    useLibrary.getState().setDownload(e.id, {
      ...(item ?? { track: { id: e.id, title: e.id, artist: "", duration: 0, thumb: "" } }),
      path,
      status: "done",
      progress: 1,
      downloaded: 0,
      total: 0,
      stage: undefined,
      etaSeconds: null,
      warning,
    });
  };
  const offEvent = window.bytune.onDownloadEvent?.((raw) => {
    const e = raw as DownloadBridgeEvent;
    const lib = useLibrary.getState();
    if (e.type === "start") {
      applyProgress(e.id, 0, 0, "downloading");
    } else if (e.type === "converting") {
      buffer.flush(e.id);
      lib.patchDownload(e.id, { status: "downloading", stage: "converting", progress: 0, downloaded: 0, total: 0, etaSeconds: null });
    } else if (e.type === "progress") {
      buffer.push(e.id, e.downloaded ?? 0, e.total ?? 0, e.stage === "converting" ? "converting" : "downloading", e.etaSeconds ?? null);
    } else if (e.type === "done" && e.path) {
      buffer.flush(e.id);
      savedItem(e, e.path);
      // One toast when the queue drains, not one per song of a "Download all".
      const busy = Object.values(useLibrary.getState().downloads).some(
        (d) => d.status === "queued" || d.status === "downloading"
      );
      if (!busy) useUI.getState().toast("Downloads finished", "success");
    } else if (e.type === "fallback" && e.path) {
      buffer.flush(e.id);
      const kind = savedKind(e.path);
      savedItem(e, e.path, `Saved as ${kind.label}: MP3 conversion failed`);
      useUI.getState().toast(
        `Couldn't convert to MP3: ${e.reason ?? "unknown error"}. Saved the original ${kind.label === "M4A" ? "M4A" : "file"} instead.`,
        "error"
      );
    } else if (e.type === "failed") {
      buffer.flush(e.id);
      lib.patchDownload(e.id, { status: "failed", progress: 0, downloaded: 0, total: 0, stage: undefined, etaSeconds: null });
      useUI.getState().toast(`Download failed: ${e.reason ?? "unknown error"}`, "error");
    } else if (e.type === "cancelled") {
      buffer.flush(e.id);
      lib.removeDownload(e.id);
    }
  });
  // Legacy channel (kept for older event payloads).
  const offProgress = window.bytune.onDownloadProgress(({ id, downloaded, total }) => {
    buffer.push(id, downloaded, total, "downloading", null);
  });
  return () => {
    offEvent?.();
    offProgress();
  };
}

/** Above this many songs, "Download all" asks first (it can be gigabytes). */
const DOWNLOAD_ALL_CONFIRM = 25;

/**
 * "Download all" for a playlist or album: queue every song that isn't already
 * downloaded or on its way. Local files are skipped because they're already here.
 * With opts.again, saved songs are queued again too; main keeps existing files
 * and numbers the new copies. The main process still downloads two at a time.
 */
export function downloadAll(tracks: Track[], what: string, playlistName?: string, opts?: { again?: boolean }): void {
  const lib = useLibrary.getState();
  const again = opts?.again === true;
  const seen = new Set<string>();
  const unique = tracks.filter((t) => {
    if (seen.has(t.id) || t.localPath || t.id.startsWith("local:")) return false;
    seen.add(t.id);
    return true;
  });
  const indexById = new Map(unique.map((t, i) => [t.id, i + 1]));
  const available = (t: Track): boolean => {
    const status = lib.downloads[t.id]?.status;
    return status !== "downloading" && status !== "queued";
  };
  const fresh = unique.filter((t) => {
    if (!available(t)) return false;
    return again || lib.downloads[t.id]?.status !== "done";
  });
  const ui = useUI.getState();
  const playlistFolder = playlistName?.trim() || undefined;
  const startAll = (list: Track[], redownload: boolean): void => {
    ui.toast(
      `${redownload ? "Redownloading" : "Downloading"} ${list.length} ${list.length === 1 ? "song" : "songs"} from ${what}`,
      "info"
    );
    for (const t of list) {
      const choice: DownloadChoice | undefined =
        playlistFolder || redownload
          ? {
              ...(playlistFolder
                ? { playlistFolder, playlistIndex: indexById.get(t.id), playlistTotal: unique.length }
                : {}),
              ...(redownload ? { force: true } : {}),
            }
          : undefined;
      void startDownload(t, undefined, choice);
    }
  };
  const confirmAndStart = (list: Track[], redownload: boolean): void => {
    if (list.length <= DOWNLOAD_ALL_CONFIRM) return startAll(list, redownload);
    ui.openDialog({
      title: redownload ? `Redownload ${list.length} songs?` : `Download ${list.length} songs?`,
      body: `That's roughly ${Math.max(0.1, Math.round(list.length * 0.04 * 10) / 10)} GB.${redownload ? " Existing files stay on disk; new copies get numbered names." : ""} They download two at a time; you can cancel any of them in Downloads.`,
      confirmLabel: redownload ? "Download anyway" : "Download all",
      onConfirm: () => startAll(list, redownload),
    });
  };
  if (!fresh.length) {
    if (!again && playlistFolder && unique.some((t) => lib.downloads[t.id]?.status === "done")) {
      const redo = unique.filter(available);
      if (!redo.length) {
        ui.toast(`Everything in ${what} is already downloading`, "info");
        return;
      }
      ui.openDialog({
        title: `Download "${playlistFolder}" again?`,
        body: "All songs in this playlist are already downloaded. Download every song again? Existing files stay on disk; new copies get numbered names.",
        confirmLabel: "Download anyway",
        onConfirm: () => startAll(redo, true),
      });
      return;
    }
    ui.toast(again ? `Everything in ${what} is already downloading` : `Everything in ${what} is already downloaded`, "info");
    return;
  }
  confirmAndStart(fresh, again);
}
