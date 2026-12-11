/**
 * YouTube Music in My Space (SpaceAppView): playlists brought into the library from YouTube Music
 * by link. Unlike Spotify and Apple Music, tracks already live on YouTube Music and stay as-is
 * (preserving mixes, uploads and AI-made songs without text re-matching).
 */
import { YOUTUBE_MUSIC_RED, YouTubeMusicIcon } from "../components/YouTubeMusicIcon";
import { youtubePlaylistLink } from "../lib/playlistShare";
import { useUI } from "../stores/ui";
import { SpaceAppView } from "./SpaceAppView";

const NO_STATUS = { connected: false } as const;
const NO_PLAYLISTS: never[] = [];
const noopAsync = async (): Promise<void> => undefined;
const noop = (): void => undefined;

export function YouTubeMusicView() {
  return (
    <SpaceAppView
      app={{
        app: "youtube",
        name: "YouTube Music",
        mark: <YouTubeMusicIcon className="w-6 h-6 shrink-0" />,
        light: YOUTUBE_MUSIC_RED,
        status: NO_STATUS,
        playlists: NO_PLAYLISTS,
        connecting: false,
        refresh: noopAsync,
        askToDisconnect: noop,
        openPlaylist: (id) => useUI.getState().navigate({ name: "ytplaylist", param: id }),
        webUrl: (id) => (id ? youtubePlaylistLink(id) : "https://music.youtube.com"),
        pitch:
          "Add any public or unlisted YouTube Music playlist with its link. Its songs, mixes and uploads come straight in without needing an account.",
      }}
    />
  );
}
