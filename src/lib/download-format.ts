/**
 * Download format and MP3 quality definitions, shared by the renderer, the main process and tests.
 *
 * M4A is the existing download (AAC audio in an .m4a file). MP3 is transcoded inside ByTune from
 * the downloaded source stream by the bundled encoder. MP3 is always lossy: the download quality
 * setting caps the source stream used before conversion, never the MP3 output itself.
 */

export type DownloadFormat = "m4a" | "mp3";
export type Mp3Quality = "128" | "192" | "256" | "320" | "v0" | "v2";

export const DOWNLOAD_FORMATS: readonly DownloadFormat[] = ["m4a", "mp3"];
export const MP3_QUALITIES: readonly Mp3Quality[] = ["128", "192", "256", "320", "v0", "v2"];

export const DOWNLOAD_FORMAT_LABEL: Record<DownloadFormat, string> = {
  m4a: "M4A",
  mp3: "MP3",
};

export const MP3_QUALITY_LABEL: Record<Mp3Quality, string> = {
  "128": "128 kbps",
  "192": "192 kbps",
  "256": "256 kbps",
  "320": "320 kbps",
  v0: "VBR V0",
  v2: "VBR V2",
};

export const DEFAULT_DOWNLOAD_FORMAT: DownloadFormat = "m4a";
export const DEFAULT_MP3_QUALITY: Mp3Quality = "192";

/**
 * Download gain: a volume change in decibels applied when the MP3 file is written. It only
 * changes the saved file; in-app playback and streaming keep their own volume.
 */
export const DOWNLOAD_GAIN_MIN_DB = -12;
export const DOWNLOAD_GAIN_MAX_DB = 12;
export const DEFAULT_DOWNLOAD_GAIN_DB = 0;

export function isDownloadFormat(v: unknown): v is DownloadFormat {
  return v === "m4a" || v === "mp3";
}

export function isMp3Quality(v: unknown): v is Mp3Quality {
  return typeof v === "string" && (MP3_QUALITIES as readonly string[]).includes(v);
}

export function normalizeDownloadFormat(v: unknown): DownloadFormat {
  return isDownloadFormat(v) ? v : DEFAULT_DOWNLOAD_FORMAT;
}

export function normalizeMp3Quality(v: unknown): Mp3Quality {
  return isMp3Quality(v) ? v : DEFAULT_MP3_QUALITY;
}

/** What a quality choice asks libmp3lame for: a constant bitrate in kbps, or a VBR quality level. */
export function mp3QualityMode(q: Mp3Quality): { mode: "cbr"; kbps: number } | { mode: "vbr"; v: number } {
  switch (normalizeMp3Quality(q)) {
    case "128":
      return { mode: "cbr", kbps: 128 };
    case "192":
      return { mode: "cbr", kbps: 192 };
    case "256":
      return { mode: "cbr", kbps: 256 };
    case "320":
      return { mode: "cbr", kbps: 320 };
    case "v0":
      return { mode: "vbr", v: 0 };
    case "v2":
      return { mode: "vbr", v: 2 };
  }
}

/** One line describing an MP3 quality choice for settings and menus. */
export function mp3QualitySummary(q: Mp3Quality): string {
  const mode = mp3QualityMode(q);
  if (mode.mode === "cbr") return `${mode.kbps} kbps constant bitrate (CBR)`;
  return mode.v === 0 ? "Variable bitrate V0 (highest VBR quality)" : "Variable bitrate V2 (smaller files)";
}

/** True for a whole-decibel download gain inside the allowed range. */
export function isDownloadGainDb(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= DOWNLOAD_GAIN_MIN_DB &&
    v <= DOWNLOAD_GAIN_MAX_DB
  );
}

/** Round and clamp any input to a whole decibel in range; junk becomes 0 dB (no change). */
export function normalizeDownloadGainDb(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEFAULT_DOWNLOAD_GAIN_DB;
  const db = Math.min(DOWNLOAD_GAIN_MAX_DB, Math.max(DOWNLOAD_GAIN_MIN_DB, Math.round(v)));
  return db === 0 ? 0 : db; // never return -0
}

/** Short gain label: "+6 dB", "-6 dB" or "0 dB". */
export function formatDownloadGainDb(v: number): string {
  const db = normalizeDownloadGainDb(v);
  return db > 0 ? `+${db} dB` : `${db} dB`;
}

/** One line describing a download gain for settings and accessibility text. */
export function downloadGainSummary(v: number): string {
  const db = normalizeDownloadGainDb(v);
  if (db === 0) return "0 dB (original level)";
  return db > 0 ? `+${db} dB (louder)` : `${db} dB (quieter)`;
}
