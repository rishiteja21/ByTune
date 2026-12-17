/**
 * Playlist download folder names, shared by the renderer, the main process and tests.
 *
 * A playlist name becomes one directory name inside the chosen download folder. Invalid
 * Windows and macOS characters are removed, whitespace is collapsed, and leading or trailing
 * dots and spaces are trimmed. Empty results and reserved Windows device names get a safe
 * name, so the result is always one ordinary directory name with no path separators.
 */

export const PLAYLIST_FOLDER_FALLBACK = "Playlist";
export const PLAYLIST_FOLDER_MAX = 120;

/** Characters invalid in Windows or macOS names, plus bidi and format controls. */
const INVALID_FOLDER_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Windows device names are reserved for folders too, with any extension. */
const RESERVED_FOLDER_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const EDGE_DOTS_AND_SPACES = /^[. ]+|[. ]+$/g;

/**
 * Turn a playlist name into a safe single folder name.
 * Returns `Playlist` when nothing safe is left.
 */
export function sanitizePlaylistFolderName(name: unknown): string {
  const raw = typeof name === "string" ? name : "";
  const cleaned = raw
    .replace(INVALID_FOLDER_CHARS, " ")
    .replace(/\s+/g, " ")
    .replace(EDGE_DOTS_AND_SPACES, "");
  const bounded = Array.from(cleaned).slice(0, PLAYLIST_FOLDER_MAX).join("").replace(EDGE_DOTS_AND_SPACES, "");
  if (!bounded) return PLAYLIST_FOLDER_FALLBACK;
  return RESERVED_FOLDER_NAME.test(bounded) ? `_${bounded}` : bounded;
}
