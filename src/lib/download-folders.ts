/**
 * Download folder names and grouping choices, shared by the renderer, the main
 * process and tests.
 *
 * A folder name becomes one directory name inside the chosen download folder.
 * Invalid Windows and macOS characters are removed, whitespace is collapsed,
 * and leading or trailing dots and spaces are trimmed. Empty results and
 * reserved Windows device names get a safe name, so the result is always one
 * ordinary directory name with no path separators.
 */

export const PLAYLIST_FOLDER_FALLBACK = "Playlist";
export const PLAYLIST_FOLDER_MAX = 120;

export type DownloadGrouping = "off" | "artist" | "genre" | "album" | "playlist";

export const DOWNLOAD_GROUPINGS: readonly DownloadGrouping[] = ["off", "artist", "genre", "album", "playlist"];

export const DOWNLOAD_GROUPING_LABEL: Record<DownloadGrouping, string> = {
  off: "Off",
  artist: "Artist",
  genre: "Genre",
  album: "Album",
  playlist: "Playlist",
};

/** Grouping is off by default, so existing download folders stay the same. */
export const DEFAULT_DOWNLOAD_GROUPING: DownloadGrouping = "off";

/** Clear bucket names used when a track has no value for the chosen grouping. */
export const DOWNLOAD_GROUP_UNKNOWN = {
  artist: "Unknown artist",
  genre: "Unknown genre",
  album: "Unknown album",
  playlist: "Unknown playlist",
} as const;

/** Characters invalid in Windows or macOS names, plus bidi and format controls. */
const INVALID_FOLDER_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Windows device names are reserved for folders too, with any extension. */
const RESERVED_FOLDER_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const EDGE_DOTS_AND_SPACES = /^[. ]+|[. ]+$/g;

export function isDownloadGrouping(v: unknown): v is DownloadGrouping {
  return typeof v === "string" && (DOWNLOAD_GROUPINGS as readonly string[]).includes(v);
}

export function normalizeDownloadGrouping(v: unknown): DownloadGrouping {
  return isDownloadGrouping(v) ? v : DEFAULT_DOWNLOAD_GROUPING;
}

/**
 * Turn a name into a safe single folder name.
 * Returns `fallback` when nothing safe is left.
 */
export function sanitizeDownloadFolderName(name: unknown, fallback = PLAYLIST_FOLDER_FALLBACK): string {
  const raw = typeof name === "string" ? name : "";
  const cleaned = raw
    .replace(INVALID_FOLDER_CHARS, " ")
    .replace(/\s+/g, " ")
    .replace(EDGE_DOTS_AND_SPACES, "");
  const bounded = Array.from(cleaned).slice(0, PLAYLIST_FOLDER_MAX).join("").replace(EDGE_DOTS_AND_SPACES, "");
  if (!bounded) return fallback;
  return RESERVED_FOLDER_NAME.test(bounded) ? `_${bounded}` : bounded;
}

/**
 * Turn a playlist name into a safe single folder name.
 * Returns `Playlist` when nothing safe is left.
 */
export function sanitizePlaylistFolderName(name: unknown): string {
  return sanitizeDownloadFolderName(name, PLAYLIST_FOLDER_FALLBACK);
}

export interface DownloadGroupTrack {
  artist?: string;
  album?: string;
  genre?: string;
}

/**
 * Folder name for one grouping choice. `off` returns undefined so no group
 * folder is created. Missing or unusable values go to a clear Unknown bucket.
 */
export function downloadGroupFolderName(
  track: DownloadGroupTrack | null | undefined,
  grouping: DownloadGrouping,
  playlistName?: string
): string | undefined {
  switch (grouping) {
    case "off":
      return undefined;
    case "artist":
      return sanitizeDownloadFolderName(track?.artist, DOWNLOAD_GROUP_UNKNOWN.artist);
    case "genre":
      return sanitizeDownloadFolderName(track?.genre, DOWNLOAD_GROUP_UNKNOWN.genre);
    case "album":
      return sanitizeDownloadFolderName(track?.album, DOWNLOAD_GROUP_UNKNOWN.album);
    case "playlist":
      return sanitizeDownloadFolderName(playlistName, DOWNLOAD_GROUP_UNKNOWN.playlist);
  }
}
