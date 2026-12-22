/**
 * Spotify in My Space (SpaceAppView): the connected account's playlists as stacks of their covers (Liked
 * Songs first, on a sleeve of ByTune's own), each opening matched to YouTube Music (MatchedPlaylistView),
 * and the playlists brought into the library from Spotify. Not connected, it offers to connect; a
 * playlist link works either way.
 */
import { SPOTIFY_GREEN, SpotifyIcon } from "../components/SpotifyIcon";
import { SPOTIFY_LIKED_COVER } from "../lib/libraryCovers";
import { askToDisconnectSpotify, connectSpotify, spotifyUrl, useSpotify } from "../lib/spotify";
import { useUI } from "../stores/ui";
import { SpaceAppView } from "./SpaceAppView";

const LIKED = "liked";

export function SpotifyView() {
  const status = useSpotify((s) => s.status);
  const playlists = useSpotify((s) => s.playlists);
  const connecting = useSpotify((s) => s.connecting);
  const ordered = [...playlists.filter((p) => p.id === LIKED), ...playlists.filter((p) => p.id !== LIKED)];
  return (
    <SpaceAppView
      app={{
        app: "spotify",
        name: "Spotify",
        mark: <SpotifyIcon className="w-6 h-6 shrink-0" />,
        light: SPOTIFY_GREEN,
        status,
        playlists: ordered,
        connecting,
        refresh: () => useSpotify.getState().refresh(),
        connect: () => void connectSpotify(),
        askToDisconnect: askToDisconnectSpotify,
        openPlaylist: (id) => useUI.getState().navigate({ name: "spotify", param: id }),
        webUrl: (id) => (id ? spotifyUrl(id) : "https://open.spotify.com"),
        pitch:
          "Sign in to Spotify in a window of its own, and your playlists and Liked Songs show up here, played from YouTube Music. Or add any public Spotify playlist with its link.",
        sleeveOf: (p) => (p.id === LIKED ? SPOTIFY_LIKED_COVER : undefined),
        subtitleOf: (p) => (p.id === LIKED ? "Liked on Spotify" : !p.owner ? "Playlist" : p.owner === status.name ? "By you" : `By ${p.owner}`),
        openSettings: () => useUI.getState().openSettings("account"),
      }}
    />
  );
}
