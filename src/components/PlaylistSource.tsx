/**
 * Where a playlist came from, drawn on its artwork: Apple Music's or Spotify's own icon in a small
 * chip on the top sleeve's corner, so a playlist brought in by link (or saved from a connected
 * account) says which app it came from wherever it shows — Your Library, a folder's page, My Space,
 * the left panel's rows and the playlist's own page.
 *
 * Only a playlist that `from` names (stores/library's PlaylistFrom) gets one: a playlist made here,
 * or an artist's, has no app to name.
 */
import { AppleMusicIcon } from "./AppleMusicIcon";
import { SpotifyIcon } from "./SpotifyIcon";

export type SourceApp = "spotify" | "apple";

/** The app's name, as it reads in a sentence or a menu. */
export const sourceName = (app: SourceApp): string => (app === "spotify" ? "Spotify" : "Apple Music");

/**
 * The app's icon in a chip: a dark scrim behind it so it reads on any cover, the icon itself drawn
 * as the app draws it. `size`: "sm" on a 48px panel row, "md" on a card's sleeve.
 */
export function PlaylistSourceBadge({
  app,
  size = "md",
  className = "",
}: {
  app: SourceApp;
  size?: "sm" | "md";
  className?: string;
}) {
  const sm = size === "sm";
  const label = `From ${sourceName(app)}`;
  return (
    <span
      className={`playlist-source ${sm ? "is-sm" : ""} ${className}`}
      role="img"
      aria-label={label}
      title={label}
    >
      {app === "spotify" ? <SpotifyIcon className={sm ? "w-[11px] h-[11px]" : "w-[16px] h-[16px]"} /> : <AppleMusicIcon className={sm ? "w-[12px] h-[12px]" : "w-[17px] h-[17px]"} />}
    </span>
  );
}
