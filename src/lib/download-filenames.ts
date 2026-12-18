/**
 * Download file names, shared by the renderer, the main process and tests.
 *
 * A saved file name is built from the parts the user turned on (artist, song
 * title, genre, playlist name) in the chosen order, plus an optional playlist
 * track number. The default parts are artist then title, joined by " - ", so
 * existing downloads keep the same name as before. Every result is cleaned for
 * Windows and macOS, and can never contain a path separator.
 */

export type DownloadNamePart = "artist" | "title" | "genre" | "playlist";

export const DOWNLOAD_NAME_PARTS: readonly DownloadNamePart[] = ["artist", "title", "genre", "playlist"];

export const DOWNLOAD_NAME_PART_LABEL: Record<DownloadNamePart, string> = {
  artist: "Artist",
  title: "Song title",
  genre: "Genre",
  playlist: "Playlist name",
};

/** Default keeps the format used before this setting existed: `Artist - Title`. */
export const DEFAULT_DOWNLOAD_NAME_PARTS: readonly DownloadNamePart[] = ["artist", "title"];

export type PlaylistNumberMode = "off" | "start" | "middle" | "end" | "custom";

export const PLAYLIST_NUMBER_MODES: readonly PlaylistNumberMode[] = ["off", "start", "middle", "end", "custom"];

export const PLAYLIST_NUMBER_MODE_LABEL: Record<PlaylistNumberMode, string> = {
  off: "Off",
  start: "Start",
  middle: "Middle",
  end: "End",
  custom: "Custom",
};

/** Off by default, so playlist file names stay as they were until the user picks a place. */
export const DEFAULT_PLAYLIST_NUMBER_MODE: PlaylistNumberMode = "off";

/** Tokens: {number}, {artist}, {title}, {genre}, {playlist}. */
export const DEFAULT_PLAYLIST_NUMBER_PATTERN = "{number} - {artist} - {title}";
export const PLAYLIST_NUMBER_PATTERN_MAX = 300;

/** Longest file name stem in characters (the extension is added after this). */
export const FILENAME_MAX = 120;
export const FILENAME_FALLBACK = "track";

export interface DownloadNameOptions {
  parts: DownloadNamePart[];
  playlistNumberMode: PlaylistNumberMode;
  playlistNumberPattern: string;
  /** Raw playlist name, only when the download started from a playlist. */
  playlistName?: string;
  /** 1-based position in the playlist, only when part of a playlist. */
  playlistIndex?: number;
  /** Number of downloadable tracks in that playlist. */
  playlistTotal?: number;
}

export interface DownloadNameTrack {
  title: string;
  artist: string;
  genre?: string;
}

export const DEFAULT_DOWNLOAD_NAME_OPTIONS: DownloadNameOptions = {
  parts: [...DEFAULT_DOWNLOAD_NAME_PARTS],
  playlistNumberMode: DEFAULT_PLAYLIST_NUMBER_MODE,
  playlistNumberPattern: DEFAULT_PLAYLIST_NUMBER_PATTERN,
};

/** Example values for the live preview in Settings. */
export const DOWNLOAD_NAME_PREVIEW_TRACK: DownloadNameTrack = {
  artist: "Aurora Skies",
  title: "Horizon",
  genre: "Electronic",
};
export const DOWNLOAD_NAME_PREVIEW_PLAYLIST = "Road Trip Mix";
export const DOWNLOAD_NAME_PREVIEW_INDEX = 3;
export const DOWNLOAD_NAME_PREVIEW_TOTAL = 12;

/** Characters invalid in Windows or macOS file names, plus bidi and format controls. */
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Windows device names are reserved for files too, with any extension. */
const RESERVED_FILENAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const EDGE_DOTS_AND_SPACES = /^[. ]+|[. ]+$/g;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const PLAYLIST_NAME_MAX = 500;
const PLAYLIST_INDEX_MAX = 100_000;

export function isDownloadNamePart(v: unknown): v is DownloadNamePart {
  return typeof v === "string" && (DOWNLOAD_NAME_PARTS as readonly string[]).includes(v);
}

/** Valid unique parts in the given order; an empty or unusable list becomes the default. */
export function normalizeDownloadNameParts(v: unknown): DownloadNamePart[] {
  const out: DownloadNamePart[] = [];
  if (Array.isArray(v)) {
    // Bound the work on untrusted IPC input: at most four valid parts exist.
    const limit = Math.min(v.length, 64);
    for (let i = 0; i < limit && out.length < DOWNLOAD_NAME_PARTS.length; i++) {
      const item = v[i];
      if (isDownloadNamePart(item) && !out.includes(item)) out.push(item);
    }
  }
  return out.length ? out : [...DEFAULT_DOWNLOAD_NAME_PARTS];
}

export function isPlaylistNumberMode(v: unknown): v is PlaylistNumberMode {
  return typeof v === "string" && (PLAYLIST_NUMBER_MODES as readonly string[]).includes(v);
}

export function normalizePlaylistNumberMode(v: unknown): PlaylistNumberMode {
  return isPlaylistNumberMode(v) ? v : DEFAULT_PLAYLIST_NUMBER_MODE;
}

export function normalizePlaylistNumberPattern(v: unknown): string {
  if (typeof v !== "string") return DEFAULT_PLAYLIST_NUMBER_PATTERN;
  const input = v.slice(0, 4000);
  const cleaned = input.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  const bounded = Array.from(cleaned).slice(0, PLAYLIST_NUMBER_PATTERN_MAX).join("").trim();
  return bounded || DEFAULT_PLAYLIST_NUMBER_PATTERN;
}

function cleanPlaylistName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const input = v.slice(0, 4000);
  const cleaned = input.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  const bounded = Array.from(cleaned).slice(0, PLAYLIST_NAME_MAX).join("").trim();
  return bounded || undefined;
}

function validIndex(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= PLAYLIST_INDEX_MAX ? v : undefined;
}

/** Validate untrusted options from IPC or settings. Never throws; bad fields fall back. */
export function normalizeDownloadNameOptions(raw: unknown): DownloadNameOptions {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const parts = normalizeDownloadNameParts(o.parts);
  const playlistNumberMode = normalizePlaylistNumberMode(o.playlistNumberMode);
  const playlistNumberPattern = normalizePlaylistNumberPattern(o.playlistNumberPattern);
  const out: DownloadNameOptions = { parts, playlistNumberMode, playlistNumberPattern };
  const playlistName = cleanPlaylistName(o.playlistName);
  if (playlistName !== undefined) out.playlistName = playlistName;
  const playlistIndex = validIndex(o.playlistIndex);
  if (playlistIndex !== undefined) {
    out.playlistIndex = playlistIndex;
    const total = validIndex(o.playlistTotal);
    if (total !== undefined && total >= playlistIndex) out.playlistTotal = total;
  }
  return out;
}

/** Zero padded position in the playlist: 03 for track 3 of 12, 003 for track 3 of 120. */
export function formatPlaylistNumber(index: number, total?: number): string {
  if (!Number.isFinite(index) || index < 1) return "";
  const n = Math.floor(index);
  const width =
    typeof total === "number" && Number.isFinite(total) && total >= 1 ? Math.max(2, String(Math.floor(total)).length) : 2;
  return String(n).padStart(width, "0");
}

/** Clean one file name stem for Windows and macOS. Never returns an empty or reserved name. */
export function sanitizeDownloadFilename(name: string): string {
  const raw = typeof name === "string" ? name : "";
  const cleaned = raw.replace(INVALID_FILENAME_CHARS, "_").replace(/\s+/g, " ").replace(EDGE_DOTS_AND_SPACES, "");
  const sliced = Array.from(cleaned).slice(0, FILENAME_MAX).join("").replace(EDGE_DOTS_AND_SPACES, "");
  const bounded = sliced || FILENAME_FALLBACK;
  return RESERVED_FILENAME.test(bounded) ? `_${bounded}` : bounded;
}

function hasLetterOrDigit(s: string): boolean {
  return /[\p{L}\p{N}]/u.test(s);
}

function cleanCustomPatternName(text: string): string {
  let out = text.replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, "");
  out = out.replace(/\s+/g, " ").trim();
  out = out.replace(/(?:\s*-\s*){2,}/g, " - ");
  out = out.replace(/^(?:\s*-\s*)+|(?:\s*-\s*)+$/g, "").trim();
  return hasLetterOrDigit(out) ? out : "";
}

/**
 * Build the safe file name stem (no extension) for one download.
 *
 * The playlist number is added only when `playlistIndex` is valid, so single
 * tracks and albums never get one. Mode `custom` uses the full pattern with
 * tokens; the other modes join the chosen parts with " - ".
 */
export function buildDownloadFilename(track: DownloadNameTrack, options?: Partial<DownloadNameOptions>): string {
  const opts = normalizeDownloadNameOptions(options ?? {});
  const artist = typeof track?.artist === "string" ? track.artist.trim() : "";
  const title = typeof track?.title === "string" ? track.title.trim() : "";
  const genre = typeof track?.genre === "string" ? track.genre.trim() : "";
  const playlist = typeof opts.playlistName === "string" ? opts.playlistName.trim() : "";

  const valueOf = (part: DownloadNamePart): string => {
    switch (part) {
      case "artist":
        return artist;
      case "title":
        return title;
      case "genre":
        return genre;
      case "playlist":
        return playlist;
    }
  };

  const textParts: string[] = [];
  for (const part of opts.parts) {
    const v = valueOf(part);
    if (v) textParts.push(v);
  }
  if (textParts.length === 0) {
    // A chosen part can be empty for a track (for example Genre). Fall back to
    // Artist - Title before using the generic fallback, so files do not all
    // become track.mp3, track (1).mp3 and so on.
    const basic = [artist, title].filter((s) => s.length > 0);
    textParts.push(...(basic.length > 0 ? basic : [FILENAME_FALLBACK]));
  }

  const index = validIndex(opts.playlistIndex);
  if (index === undefined || opts.playlistNumberMode === "off") {
    return sanitizeDownloadFilename(textParts.join(" - "));
  }

  const number = formatPlaylistNumber(index, opts.playlistTotal);

  if (opts.playlistNumberMode === "custom") {
    const tokens: Record<string, string> = {
      number,
      artist,
      title,
      genre,
      playlist,
    };
    const replaced = opts.playlistNumberPattern.replace(/\{(number|artist|title|genre|playlist)\}/gi, (_m, key: string) => {
      const value = tokens[key.toLowerCase()];
      return value ?? "";
    });
    const cleaned = cleanCustomPatternName(replaced);
    return sanitizeDownloadFilename(cleaned || textParts.join(" - "));
  }

  const parts = [...textParts];
  if (opts.playlistNumberMode === "start") {
    parts.unshift(number);
  } else if (opts.playlistNumberMode === "end") {
    parts.push(number);
  } else {
    parts.splice(Math.floor(parts.length / 2), 0, number);
  }
  return sanitizeDownloadFilename(parts.join(" - "));
}
