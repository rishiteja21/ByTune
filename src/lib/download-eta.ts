/**
 * Estimated time remaining for downloads, shared by the main process and tests.
 *
 * The estimate uses only real byte counts and real elapsed time. When there is
 * not enough real data, the total size is unknown, the speed is zero, or the
 * progress went backwards, the estimate is null. No fixed speed is ever used.
 */

export interface EtaSample {
  at: number;
  downloaded: number;
}

export interface EtaEstimate {
  etaSeconds: number | null;
  bytesPerSec: number | null;
}

/** Samples older than this window are ignored so the speed follows recent progress. */
export const ETA_WINDOW_MS = 10_000;
/** At least this much real elapsed time is needed before a speed is shown. */
export const ETA_MIN_ELAPSED_MS = 1_000;

const EMPTY: EtaEstimate = { etaSeconds: null, bytesPerSec: null };

function finiteNonNegative(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function positiveFinite(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function sameEstimate(a: EtaEstimate, b: EtaEstimate): boolean {
  return a.etaSeconds === b.etaSeconds && a.bytesPerSec === b.bytesPerSec;
}

/** Pure estimate from real samples. Returns null fields when the numbers are not safe. */
export function estimateDownloadEta(
  samples: readonly EtaSample[],
  nowMs: number,
  downloaded: number,
  total: number
): EtaEstimate {
  if (!finiteNonNegative(nowMs) || !finiteNonNegative(downloaded) || !positiveFinite(total)) return EMPTY;
  if (!Array.isArray(samples) || samples.length < 2) return EMPTY;
  const usable = samples.filter((s) => s && finiteNonNegative(s.at) && finiteNonNegative(s.downloaded));
  if (usable.length < 2) return EMPTY;
  const latest = usable[usable.length - 1];
  const cutoff = Math.max(nowMs, latest.at) - ETA_WINDOW_MS;
  const inWindow = usable.filter((s) => s.at >= cutoff);
  const points = inWindow.length >= 2 ? inWindow : usable.slice(-2);
  const first = points[0];
  const last = points[points.length - 1];
  // No new bytes since the previous real sample: the transfer is stalled or paused.
  const previous = points[points.length - 2];
  if (!previous || last.downloaded - previous.downloaded <= 0) return EMPTY;
  const elapsedMs = last.at - first.at;
  if (!Number.isFinite(elapsedMs) || elapsedMs < ETA_MIN_ELAPSED_MS) return EMPTY;
  const deltaBytes = last.downloaded - first.downloaded;
  if (!(deltaBytes > 0)) return EMPTY;
  const bytesPerSec = deltaBytes / (elapsedMs / 1000);
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return EMPTY;
  if (downloaded >= total) return { etaSeconds: 0, bytesPerSec };
  const remaining = total - downloaded;
  const etaSeconds = remaining / bytesPerSec;
  if (!Number.isFinite(etaSeconds) || etaSeconds < 0) return { etaSeconds: null, bytesPerSec };
  return { etaSeconds, bytesPerSec };
}

/** Keeps a short window of real progress samples for one running download. */
export class DownloadEtaTracker {
  private samples: EtaSample[] = [];

  reset(): void {
    this.samples = [];
  }

  add(nowMs: number, downloaded: number, total: number): EtaEstimate {
    if (!finiteNonNegative(nowMs) || !finiteNonNegative(downloaded)) return EMPTY;
    const last = this.samples[this.samples.length - 1];
    if (last && downloaded < last.downloaded) {
      // A new rendition or a truncated part file starts over. Old samples are not valid anymore.
      this.reset();
    }
    this.samples.push({ at: nowMs, downloaded });
    const cutoff = nowMs - ETA_WINDOW_MS;
    while (this.samples.length > 1 && this.samples[0].at < cutoff) this.samples.shift();
    return estimateDownloadEta(this.samples, nowMs, downloaded, total);
  }
}

/** Short text for the Downloads view. Returns null when there is no real time to show. */
export function formatEta(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) {
    const n = Math.max(1, Math.round(seconds));
    if (n < 60) return `${n} sec left`;
  }
  if (seconds < 3600) {
    const n = Math.min(59, Math.max(1, Math.ceil(seconds / 60)));
    return `${n} min left`;
  }
  const totalMinutes = Math.max(60, Math.round(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours} hr ${minutes} min left`;
}

/** Compare two estimates for tests and diagnostics. */
export function sameEtaEstimate(a: EtaEstimate, b: EtaEstimate): boolean {
  return sameEstimate(a, b);
}
