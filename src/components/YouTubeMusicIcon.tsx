/**
 * YouTube Music's icon as its app shows it: a white play triangle inside a white ring on YouTube
 * Music's red circle. It marks playlists brought in from YouTube Music in My Space.
 */
export const YOUTUBE_MUSIC_RED = "#FF0000";

export function YouTubeMusicIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="11" fill={YOUTUBE_MUSIC_RED} />
      <circle cx="12" cy="12" r="6.7" fill="none" stroke="#fff" strokeWidth="1.25" />
      <path fill="#fff" d="M10.1 8.85 15.65 12 10.1 15.15Z" />
    </svg>
  );
}
