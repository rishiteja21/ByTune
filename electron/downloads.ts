/**
 * Download manager — a real queue:
 *
 *   - enqueue(): one door into the queue; a track already saved, queued or
 *     running is left alone rather than duplicated
 *   - concurrency capped at 2 so the stream proxy and the network stay healthy
 *   - bytes land in a hidden ".part" file that takes the song's name only when
 *     complete; a stall, an HTTP error or an early end resumes from the bytes on
 *     disk on a fresh URL (same file), or starts over (another rendition)
 *   - cancel() aborts an in-flight transfer (partial file removed) or dequeues;
 *     quitting does the same, so no half-written file survives
 *   - an M4A file gets the song's title, artist, album and cover written into it
 *     before it takes its name (a file that won't take them is kept untagged)
 *   - an MP3 download runs the bundled ffmpeg encoder (libmp3lame) as a child
 *     process after the bytes land, applies the chosen download gain to that
 *     file only, writes ID3v2.3 tags and cover art itself, and keeps the
 *     original M4A if conversion fails (a "fallback" event)
 *   - progress + lifecycle events stream to the renderer over download:event
 */
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { upgradeThumb } from "./artwork";
import { writeM4aTags, type M4aTags } from "./m4a-tags";
import { writeMp3Tags } from "./id3-tags";
import { conversionReason, transcodeToMp3 } from "./mp3-encode";
import { ENCODER_MISSING_MESSAGE, findEncoder } from "./encoder";
import {
  DEFAULT_DOWNLOAD_FORMAT,
  DEFAULT_DOWNLOAD_GAIN_DB,
  DEFAULT_MP3_QUALITY,
  isDownloadFormat,
  isDownloadGainDb,
  isMp3Quality,
  type DownloadFormat,
  type Mp3Quality,
} from "../src/lib/download-format";
import {
  downloadGroupFolderName,
  isDownloadGrouping,
  normalizeDownloadGrouping,
  sanitizePlaylistFolderName,
  type DownloadGrouping,
} from "../src/lib/download-folders";
import {
  buildDownloadFilename,
  normalizeDownloadNameOptions,
  sanitizeDownloadFilename,
  type DownloadNameOptions,
} from "../src/lib/download-filenames";
import { DownloadEtaTracker } from "../src/lib/download-eta";
import { resolveStream } from "./music-service";
import type { Track } from "../src/types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_CONCURRENT = 2;
/** No bytes for this long means the transfer is dead: it resumes on a fresh URL. */
const STALL_MS = 20_000;
/** Tries per download (the first plus resumes), with a growing pause between them. */
const ATTEMPTS = 4;

type QueueState =
  | { phase: "queued" }
  | { phase: "running" | "converting"; downloaded: number; total: number }
  | { phase: "failed"; reason: string };

const queue: {
  track: Track;
  dir?: string;
  maxKbps?: number;
  exportCompat?: boolean;
  format: DownloadFormat;
  mp3Quality: Mp3Quality;
  /** Decibels added to the saved MP3 file only (0 keeps the original level). */
  gainDb: number;
  /** Sanitized playlist folder name inside the download folder, when enabled. */
  playlistFolder?: string;
  /** File name parts, order and playlist number choice for this download. */
  nameOptions: DownloadNameOptions;
  /** Folder grouping choice for this download: off, artist, genre, album or playlist. */
  downloadGrouping: DownloadGrouping;
}[] = [];
const state = new Map<string, QueueState>();
const controllers = new Map<string, AbortController>();
/** Partial files of the transfers running now, removed at once if the app quits mid-download. */
const partials = new Set<string>();
let active = 0;
const workers = new Set<Promise<void>>();
let resetTask: Promise<void> | null = null;

/** Stop the queue and await partial-file cleanup; completed audio is retained. */
export function resetDownloads(): Promise<void> {
  if (resetTask) return resetTask;
  resetTask = Promise.resolve().then(async () => {
    await Promise.allSettled([...workers]);
    state.clear();
  }).finally(() => { resetTask = null; });
  // Stop producers synchronously at invocation, before any awaited cleanup.
  const queued = queue.splice(0);
  for (const ctrl of controllers.values()) ctrl.abort();
  for (const item of queued) emit({ type: "cancelled", id: item.track.id });
  return resetTask;
}

let quitting = false;

/** Quitting: stop every transfer and delete its partial file now (the process won't wait for async
 *  cleanup). No "cancelled" events: the rows stay on the Downloads list, offered again at next launch. */
export function abandonDownloads(): void {
  quitting = true;
  queue.splice(0);
  for (const ctrl of controllers.values()) ctrl.abort();
  for (const file of partials) {
    try {
      fs.rmSync(file, { force: true });
      fs.rmSync(`${file}.tagging`, { force: true });
    } catch {
      /* best effort */
    }
  }
}

/** The song's cover for its file: a large JPEG or PNG, else none (a WebP, a failed fetch, an oversized answer). */
async function coverFor(track: Track, signal: AbortSignal): Promise<M4aTags["cover"]> {
  const url = upgradeThumb(track.thumb ?? "", 1000);
  if (!url.startsWith("https://")) return undefined;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    if (!res.ok) return undefined;
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.length > 5 * 1024 * 1024) return undefined;
    if (data[0] === 0xff && data[1] === 0xd8) return { data, mime: "image/jpeg" };
    if (data[0] === 0x89 && data[1] === 0x50) return { data, mime: "image/png" };
    return undefined;
  } catch {
    return undefined;
  }
}

// Stream resolution has no AbortSignal API. Stop waiting immediately on reset;
// its eventual resolution/rejection is consumed, with no download side effects.
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(new Error("cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

export interface DownloadEvent {
  type: "queued" | "start" | "progress" | "converting" | "done" | "fallback" | "failed" | "cancelled";
  id: string;
  downloaded?: number;
  total?: number;
  path?: string;
  reason?: string;
  /** Set on progress events while the encoder is converting (not on the download stage). */
  stage?: "downloading" | "converting";
  /** Estimated seconds left from real bytes and real speed; null when no safe estimate exists. */
  etaSeconds?: number | null;
}

type Listener = (e: DownloadEvent) => void;
const listeners = new Set<Listener>();

function emit(e: DownloadEvent): void {
  for (const l of listeners) {
    try {
      l(e);
    } catch {
      /* listener errors never break the queue */
    }
  }
}

export function isDownloading(id: string): boolean {
  return queue.some((q) => q.track.id === id) || state.has(id);
}

export function queueSnapshot(): { id: string; phase: string; downloaded?: number; total?: number; reason?: string }[] {
  const out: { id: string; phase: string; downloaded?: number; total?: number; reason?: string }[] = [];
  for (const q of queue) out.push({ id: q.track.id, phase: "queued" });
  for (const [id, st] of state) {
    if (st.phase === "failed") out.push({ id, phase: "failed", reason: st.reason });
    else if (st.phase === "queued") out.push({ id, phase: "queued" });
    else out.push({ id, phase: st.phase, downloaded: st.downloaded, total: st.total });
  }
  return out;
}

export async function defaultDownloadDir(): Promise<string> {
  return path.join(app.getPath("downloads"), "ByTune");
}

/**
 * Export-compatible location: the OS music library, so other players and
 * the user can reach the files — the desktop equivalent of mobile's shared
 * `Music` folder (vs the app download folder above).
 */
export function exportDownloadDir(): string {
  return path.join(app.getPath("music"), "ByTune");
}

/** Exported for security regression tests; the shared cleaner is the production path. */
export function sanitizeFilename(name: string): string {
  return sanitizeDownloadFilename(name);
}

/** Claim a free name for a finished file by creating it exclusively, so two downloads of
 *  same-named songs finishing together can never take (and overwrite) the same one. */
function claimName(dir: string, base: string): string {
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  for (let n = 0; ; n++) {
    const candidate = path.join(dir, n ? `${stem} (${n})${ext}` : base);
    try {
      fs.closeSync(fs.openSync(candidate, "wx"));
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/**
 * Resolve the folder a playlist download writes into. The folder is always one
 * direct child of `baseDir`, named after the sanitized playlist name. An existing
 * directory is reused; a non-directory with that name (a file or a symlink) is
 * left untouched and a numbered name is used instead. Symlinks are never followed.
 */
export async function ensurePlaylistFolder(baseDir: string, name: string): Promise<string> {
  const base = path.resolve(baseDir);
  await fs.promises.mkdir(base, { recursive: true });
  const safe = sanitizePlaylistFolderName(name);
  for (let n = 1; n < 1000; n++) {
    const folderName = n === 1 ? safe : `${safe} (${n})`;
    const candidate = path.resolve(base, folderName);
    if (path.dirname(candidate) !== base) throw new Error("Invalid playlist folder");
    let existing: fs.Stats | null = null;
    try {
      existing = await fs.promises.lstat(candidate);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (existing) {
      if (existing.isDirectory()) return candidate;
      continue;
    }
    try {
      await fs.promises.mkdir(candidate);
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        const raced = await fs.promises.lstat(candidate).catch(() => null);
        if (raced?.isDirectory()) return candidate;
        continue;
      }
      throw err;
    }
  }
  throw new Error("Couldn't create playlist folder");
}

/** One request for the bytes from `from` on, written into `part`. A stall aborts it. */
async function transfer(
  url: string,
  part: string,
  from: number,
  job: AbortSignal,
  onBytes: (size: number, total: number) => void
): Promise<{ size: number; total: number }> {
  const attempt = new AbortController();
  const cancel = (): void => attempt.abort(new Error("cancelled"));
  job.addEventListener("abort", cancel, { once: true });
  let stall = setTimeout(() => attempt.abort(new Error("download stalled")), STALL_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Range: `bytes=${from}-` }, signal: attempt.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    // A server that ignores the range sends the whole file again: the part starts over.
    const start = res.status === 206 ? from : 0;
    const length = Number(res.headers.get("content-length") ?? 0);
    const total = length > 0 ? start + length : 0;
    const out = fs.createWriteStream(part, { flags: start > 0 ? "a" : "w" });
    const src = Readable.fromWeb(res.body as import("stream/web").ReadableStream);
    let size = start;
    src.on("data", (chunk: Buffer) => {
      clearTimeout(stall);
      stall = setTimeout(() => attempt.abort(new Error("download stalled")), STALL_MS);
      size += chunk.length;
      onBytes(size, total);
    });
    await pipeline(src, out, { signal: attempt.signal });
    return { size, total };
  } finally {
    clearTimeout(stall);
    job.removeEventListener("abort", cancel);
  }
}

/** Register a listener for lifecycle events (the renderer bridge forwards). */
export function addDownloadListener(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const TRACK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TRACK_TEXT_MAX = 500;

function cleanTrackText(value: unknown, max = TRACK_TEXT_MAX): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * A download request arrives over IPC, so every field is checked and rebuilt
 * fresh: the id is the temp file's name (no separators allowed) and text
 * fields are bounded so a hostile track cannot smuggle paths or giant tags.
 */
export function validateDownloadTrack(raw: unknown): Track {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid download track");
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !TRACK_ID.test(o.id)) throw new Error("Invalid download track");
  const title = cleanTrackText(o.title);
  const artist = cleanTrackText(o.artist);
  if (!title || !artist) throw new Error("Invalid download track");
  const duration =
    typeof o.duration === "number" && Number.isFinite(o.duration) && o.duration >= 0 ? Math.min(o.duration, 24 * 3600) : 0;
  const thumb = typeof o.thumb === "string" && /^https?:\/\//i.test(o.thumb) ? o.thumb.slice(0, 2048) : "";
  const track: Track = { id: o.id, title, artist, duration, thumb };
  const album = cleanTrackText(o.album);
  if (album) track.album = album;
  const genre = cleanTrackText(o.genre, 200);
  if (genre) track.genre = genre;
  if (typeof o.trackNumber === "number" && Number.isInteger(o.trackNumber) && o.trackNumber >= 1 && o.trackNumber <= 999) {
    track.trackNumber = o.trackNumber;
  }
  const year = typeof o.year === "string" ? o.year.trim() : typeof o.year === "number" ? String(o.year) : "";
  if (/^\d{4}$/.test(year)) track.year = year;
  return track;
}

/**
 * Keep the downloaded original when MP3 conversion fails: tag it as M4A when
 * its container is mp4, give it its final name in `dir`, and return the path.
 * Exported for the fallback test; the fallback path in runDownload uses it.
 */
export async function saveOriginalDownload(
  dir: string,
  track: Track,
  part: string,
  ext: string,
  cover?: M4aTags["cover"],
  nameOptions?: Partial<DownloadNameOptions>
): Promise<string> {
  const safeExt = ext === ".webm" ? ".webm" : ".m4a";
  if (safeExt === ".m4a") {
    try {
      await writeM4aTags(part, {
        title: track.title,
        artist: track.artist,
        album: track.album || undefined,
        genre: track.genre || undefined,
        cover,
      });
    } catch (err) {
      console.warn(`[bytune] download ${track.id}: tags not written:`, err instanceof Error ? err.message : err);
    }
  }
  const fileBase = buildDownloadFilename(track, nameOptions);
  const dest = claimName(dir, `${fileBase}${safeExt}`);
  try {
    await fs.promises.rename(part, dest);
  } catch (err) {
    await fs.promises.rm(dest, { force: true }).catch(() => undefined);
    throw err;
  }
  return dest;
}

/**
 * Queue a track. Throws when it is already saved, queued or running — the
 * caller decides what that means for its own UI.
 */
export function enqueueDownload(
  track: Track,
  dirOverride?: string,
  maxKbps?: number,
  exportCompat?: boolean,
  format?: DownloadFormat,
  mp3Quality?: Mp3Quality,
  playlistFolder?: string,
  nameOptions?: unknown,
  downloadGrouping?: unknown,
  gainDb?: number
): "queued" {
  if (resetTask) throw new Error("Downloads reset in progress");
  if (format !== undefined && !isDownloadFormat(format)) throw new Error("Invalid download format");
  if (mp3Quality !== undefined && !isMp3Quality(mp3Quality)) throw new Error("Invalid MP3 quality");
  if (gainDb !== undefined && !isDownloadGainDb(gainDb)) throw new Error("Invalid download gain");
  if (playlistFolder !== undefined && typeof playlistFolder !== "string") throw new Error("Invalid playlist folder");
  if (downloadGrouping !== undefined && !isDownloadGrouping(downloadGrouping)) throw new Error("Invalid download grouping");
  const clean = validateDownloadTrack(track);
  if (isDownloading(clean.id)) throw new Error("Already downloading this track");
  const dir = typeof dirOverride === "string" ? dirOverride : undefined;
  const cap = typeof maxKbps === "number" && Number.isFinite(maxKbps) && maxKbps > 0 ? maxKbps : undefined;
  queue.push({
    track: clean,
    dir,
    maxKbps: cap,
    exportCompat: exportCompat === true,
    format: format ?? DEFAULT_DOWNLOAD_FORMAT,
    mp3Quality: mp3Quality ?? DEFAULT_MP3_QUALITY,
    gainDb: gainDb ?? DEFAULT_DOWNLOAD_GAIN_DB,
    playlistFolder: playlistFolder === undefined ? undefined : sanitizePlaylistFolderName(playlistFolder),
    nameOptions: normalizeDownloadNameOptions(nameOptions ?? {}),
    downloadGrouping: normalizeDownloadGrouping(downloadGrouping),
  });
  state.set(clean.id, { phase: "queued" });
  emit({ type: "queued", id: clean.id });
  void drain();
  return "queued";
}

export function cancelDownload(id: string): boolean {
  const qi = queue.findIndex((q) => q.track.id === id);
  if (qi >= 0) {
    queue.splice(qi, 1);
    state.delete(id);
    emit({ type: "cancelled", id });
    return true;
  }
  const ctrl = controllers.get(id);
  if (ctrl) {
    ctrl.abort(); // the transfer's catch handles cleanup + event
    return true;
  }
  return false;
}

async function drain(): Promise<void> {
  // Workers pull from the shared queue up to the concurrency cap.
  while (!resetTask && active < MAX_CONCURRENT) {
    const next = queue.shift();
    if (!next) break;
    active++;
    const worker = runDownload(next.track, next.dir, next.maxKbps, next.exportCompat, next.format, next.mp3Quality, next.gainDb, next.playlistFolder, next.nameOptions, next.downloadGrouping)
      .catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        if (reason !== "cancelled") {
          // The failure is terminal for this attempt: drop the queue's own
          // bookkeeping entry so isDownloading() goes false and the track can
          // be queued again immediately. (The renderer's download registry
          // keeps the failed state for the UI; leaving the entry here made
          // every retry throw "Already downloading this track" until restart.)
          state.delete(next.track.id);
          emit({ type: "failed", id: next.track.id, reason });
        }
      })
      .finally(() => {
        active--;
        workers.delete(worker);
        if (queue.length > 0) void drain();
      });
    workers.add(worker);
  }
}

/** Apply safe folder segments one at a time under `baseDir`. */
async function ensureDownloadFolder(baseDir: string, segments: string[]): Promise<string> {
  let dir = baseDir;
  for (const segment of segments) dir = await ensurePlaylistFolder(dir, segment);
  return dir;
}

/** Folder segments for one download, preserving the old behavior when grouping is off. */
function downloadFolderSegments(
  grouping: DownloadGrouping,
  track: Track,
  playlistFolder: string | undefined,
  nameOptions: DownloadNameOptions
): string[] {
  if (grouping === "off") return playlistFolder === undefined ? [] : [playlistFolder];
  if (grouping === "playlist") {
    const playlistName = nameOptions.playlistName?.trim() || playlistFolder;
    const group = downloadGroupFolderName(track, "playlist", playlistName);
    return group ? [group] : [];
  }
  const group = downloadGroupFolderName(track, grouping, nameOptions.playlistName);
  const segments: string[] = [];
  if (playlistFolder !== undefined) segments.push(playlistFolder);
  if (group) segments.push(group);
  return segments;
}

async function runDownload(
  track: Track,
  dirOverride: string | undefined,
  maxKbps: number | undefined,
  exportCompat: boolean | undefined,
  format: DownloadFormat,
  mp3Quality: Mp3Quality,
  gainDb: number,
  playlistFolder: string | undefined,
  nameOptions: DownloadNameOptions,
  downloadGrouping: DownloadGrouping
): Promise<void> {
  const ctrl = new AbortController();
  controllers.set(track.id, ctrl);
  let part = "";
  let tmpOut = "";
  let tmpExport = "";
  let stallTimer: NodeJS.Timeout | null = null;
  const checkCancelled = (): void => { if (ctrl.signal.aborted) throw new Error("cancelled"); };
  try {
    // The chosen download folder always holds the primary file (and the playlist folder).
    // Export compatible downloads only adds a copy in the Music library afterwards.
    const baseDir = dirOverride && dirOverride.trim() ? dirOverride : await defaultDownloadDir();
    checkCancelled();
    const segments = downloadFolderSegments(downloadGrouping, track, playlistFolder, nameOptions);
    const dir = await ensureDownloadFolder(baseDir, segments);
    checkCancelled();
    await fs.promises.mkdir(dir, { recursive: true });
    checkCancelled();

    const copyToExport = async (source: string): Promise<void> => {
      if (!exportCompat) return;
      checkCancelled();
      try {
        const exportBase = exportDownloadDir();
        const exportDir = await ensureDownloadFolder(exportBase, segments);
        await fs.promises.mkdir(exportDir, { recursive: true });
        checkCancelled();
        if (path.resolve(exportDir) === path.resolve(dir)) return;
        tmpExport = path.join(exportDir, `.bytune-export-${track.id}.part`);
        partials.add(tmpExport);
        await fs.promises.copyFile(source, tmpExport);
        checkCancelled();
        const exportDest = claimName(exportDir, path.basename(source));
        try {
          await fs.promises.rename(tmpExport, exportDest);
        } catch (err) {
          await fs.promises.rm(exportDest, { force: true }).catch(() => undefined);
          throw err;
        }
        partials.delete(tmpExport);
        tmpExport = "";
      } catch (err) {
        checkCancelled();
        // The primary file is already saved; a failed export copy must not fail the download.
        console.warn(`[bytune] download ${track.id}: Music/ByTune copy failed:`, err instanceof Error ? err.message : err);
        if (tmpExport) {
          const file = tmpExport;
          tmpExport = "";
          partials.delete(file);
          await fs.promises.rm(file, { force: true }).catch(() => undefined);
        }
      }
    };

    // Downloads ask for an mp4/AAC rendition (the most portable container);
    // the resolver still falls back to the best available if a track has none,
    // so the file is named from the mime it actually returned.
    // A fresh URL: an hours-old URL may be tied to an old address.
    let stream = await abortable(resolveStream(track.id, true, maxKbps, true), ctrl.signal);
    checkCancelled();
    // Named by the track id, the part is this song's own: one left by a download the app
    // was quit in the middle of is simply started over. The id was checked in enqueueDownload.
    part = path.join(dir, `.bytune-${track.id}.part`);
    partials.add(part);
    emit({ type: "start", id: track.id });
    state.set(track.id, { phase: "running", downloaded: 0, total: 0 });

    const fileBase = buildDownloadFilename(track, nameOptions);
    const eta = new DownloadEtaTracker();
    let lastEmit = 0;
    // A stalled transfer sends no chunks, so clear the shown time after a
    // short silence. No invented estimate: this event carries etaSeconds null.
    const clearStallTimer = (): void => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const progress = (downloaded: number, total: number): void => {
      if (ctrl.signal.aborted) return;
      const now = Date.now();
      const est = eta.add(now, downloaded, total);
      clearStallTimer();
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (ctrl.signal.aborted) return;
        const cur = state.get(track.id);
        if (!cur || cur.phase !== "running") return;
        emit({ type: "progress", id: track.id, downloaded: cur.downloaded, total: cur.total, etaSeconds: null });
      }, 4_000);
      stallTimer.unref?.();
      if (now - lastEmit > 250) {
        lastEmit = now;
        state.set(track.id, { phase: "running", downloaded, total });
        emit({ type: "progress", id: track.id, downloaded, total, etaSeconds: est.etaSeconds });
      }
    };
    for (let attempt = 1; ; attempt++) {
      try {
        // Resume from what actually reached the disk (a failed write may have dropped its last buffer).
        const from = attempt === 1 ? 0 : await fs.promises.stat(part).then((s) => s.size, () => 0);
        const got = await transfer(stream.url, part, from, ctrl.signal, progress);
        const expected = stream.clen || got.total;
        if (expected > 0 && got.size < expected) throw new Error("download ended early");
        break;
      } catch (err) {
        checkCancelled();
        if (attempt >= ATTEMPTS) throw err;
        console.warn(`[bytune] download ${track.id}: ${err instanceof Error ? err.message : err}; trying again`);
        await abortable(new Promise((r) => setTimeout(r, attempt * 1500)), ctrl.signal);
        // A fresh URL. The same file (rendition and length) resumes; another one starts over.
        const next = await abortable(resolveStream(track.id, true, maxKbps, true), ctrl.signal);
        if (next.itag !== stream.itag || next.clen !== stream.clen) await fs.promises.truncate(part, 0).catch(() => undefined);
        stream = next;
      }
    }
    checkCancelled();

    const ext = /webm|opus/i.test(stream.mime) ? ".webm" : ".m4a";

    if (format === "mp3") {
      // The bytes are on disk; the encoder now runs as a child process beside this queue.
      state.set(track.id, { phase: "converting", downloaded: 0, total: 0 });
      emit({ type: "converting", id: track.id });

      let cover: M4aTags["cover"];
      try {
        cover = await coverFor(track, ctrl.signal);
      } catch {
        cover = undefined;
      }
      checkCancelled();

      tmpOut = path.join(dir, `.bytune-${track.id}.tmp.mp3`);
      partials.add(tmpOut);
      let converted = false;
      let mp3Dest = "";
      let failure = "";
      try {
        const encoder = findEncoder({
          isPackaged: app.isPackaged === true,
          resourcesPath: typeof process.resourcesPath === "string" ? process.resourcesPath : "",
          appPath: typeof app.getAppPath === "function" ? app.getAppPath() : "",
          platform: process.platform ?? "",
          arch: process.arch ?? "",
        });
        if (!encoder) throw new Error(ENCODER_MISSING_MESSAGE);
        const durationMs = track.duration > 0 ? Math.round(track.duration * 1000) : 0;
        let lastConvEmit = 0;
        await transcodeToMp3({
          input: part,
          output: tmpOut,
          quality: mp3Quality,
          gainDb,
          encoderPath: encoder,
          durationSec: track.duration,
          signal: ctrl.signal,
          onProgress: (ratio) => {
            if (ctrl.signal.aborted) return;
            const now = Date.now();
            if (now - lastConvEmit < 250) return;
            lastConvEmit = now;
            const done = Math.round(ratio * durationMs);
            state.set(track.id, { phase: "converting", downloaded: done, total: durationMs });
            emit({ type: "progress", id: track.id, downloaded: done, total: durationMs, stage: "converting", etaSeconds: null });
          },
        });
        checkCancelled();
        // Tags are written by ByTune here, never passed to the encoder as command-line arguments.
        try {
          await writeMp3Tags(tmpOut, {
            title: track.title,
            artist: track.artist,
            album: track.album || undefined,
            genre: track.genre || undefined,
            trackNumber: track.trackNumber,
            year: track.year,
            cover,
          });
        } catch (err) {
          console.warn(`[bytune] download ${track.id}: MP3 tags not written:`, err instanceof Error ? err.message : err);
        }
        checkCancelled();
        const dest = claimName(dir, `${fileBase}.mp3`);
        try {
          await fs.promises.rename(tmpOut, dest);
        } catch (err) {
          await fs.promises.rm(dest, { force: true }).catch(() => undefined);
          throw err;
        }
        partials.delete(tmpOut);
        tmpOut = "";
        partials.delete(part);
        await fs.promises.rm(part, { force: true }).catch(() => undefined);
        part = "";
        mp3Dest = dest;
        converted = true;
      } catch (err) {
        checkCancelled();
        failure = conversionReason(err);
        await fs.promises.rm(tmpOut, { force: true }).catch(() => undefined);
        await fs.promises.rm(`${tmpOut}.tagging`, { force: true }).catch(() => undefined);
        partials.delete(tmpOut);
        tmpOut = "";
      }
      if (converted) {
        await copyToExport(mp3Dest);
        state.delete(track.id);
        emit({ type: "done", id: track.id, path: mp3Dest });
        return;
      }

      // Conversion failed: keep the downloaded original, tagged as M4A (or in its own
      // container when the resolver had no mp4 rendition), so the song is never lost.
      const fallbackDest = await saveOriginalDownload(dir, track, part, ext, cover, nameOptions);
      partials.delete(part);
      part = "";
      await copyToExport(fallbackDest);
      state.delete(track.id);
      emit({ type: "fallback", id: track.id, path: fallbackDest, reason: failure || "MP3 conversion failed" });
      return;
    }

    // The song's details go into the file itself, so other players and phones show them.
    if (ext === ".m4a") {
      try {
        const cover = await coverFor(track, ctrl.signal);
        await writeM4aTags(part, {
          title: track.title,
          artist: track.artist,
          album: track.album || undefined,
          genre: track.genre || undefined,
          cover,
        });
      } catch (err) {
        console.warn(`[bytune] download ${track.id}: tags not written:`, err instanceof Error ? err.message : err);
      }
      checkCancelled();
    }
    const dest = claimName(dir, `${fileBase}${ext}`);
    try {
      await fs.promises.rename(part, dest); // replaces the empty file that claimed the name
    } catch (err) {
      await fs.promises.rm(dest, { force: true }).catch(() => undefined);
      throw err;
    }
    partials.delete(part);
    part = "";
    await copyToExport(dest);
    // A completed audio file belongs to the user now.
    state.delete(track.id);
    emit({ type: "done", id: track.id, path: dest });
  } catch (err) {
    // Remove the partial file so no broken audio is left behind. Finished
    // files are never touched.
    for (const file of [part, tmpOut, tmpExport]) {
      if (!file) continue;
      partials.delete(file);
      await fs.promises.rm(file, { force: true }).catch(() => undefined);
      await fs.promises.rm(`${file}.tagging`, { force: true }).catch(() => undefined);
    }
    if (ctrl.signal.aborted) {
      state.delete(track.id);
      if (!quitting) emit({ type: "cancelled", id: track.id });
      throw new Error("cancelled");
    }
    throw err;
  } finally {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
    controllers.delete(track.id);
  }
}
