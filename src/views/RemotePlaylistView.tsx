/**
 * A remote (YouTube) playlist page — the detail screen for a
 * playlist browse: full-bleed cover hero with the curator/views credit line
 * and the "PLAYLIST • N TRACKS" metadata line, shuffle + play controls, then
 * the playlist's own numbered track rows.
 */
import { useEffect, useState } from "react";
import { ExternalLink, MoreHorizontal, Play, Plus, Shuffle } from "lucide-react";
import { Artwork, EqBars, ErrorState, ExplicitBadge, HeroSkeleton, ListSkeleton } from "../components/primitives";
import { HERO_PILL, HERO_ROUND, PlaylistHero } from "../components/PlaylistHero";
import { trackMenuItems } from "../lib/trackActions";
import { downloadAll } from "../lib/downloads";
import { peekYoutubePreview } from "../lib/importSongs";
import { copyLink, youtubePlaylistLink } from "../lib/playlistShare";
import { useDrag } from "../lib/dnd";
import { fmtTime, plural, shortTitle } from "../lib/format";
import { FitText } from "../components/FitText";
import { pageColors, useArtworkPalette } from "../lib/palette";
import { useLibrary } from "../stores/library";
import { usePlayer, useTrackPlayback } from "../stores/player";
import { useUI } from "../stores/ui";
import type { RemotePlaylistPage, Track } from "../types";

function PlaylistTrackRow({
  song,
  index,
  numbered,
  queue,
}: {
  song: Track;
  index: number;
  numbered: boolean;
  queue: Track[];
}) {
  const playQueue = usePlayer((s) => s.playQueue);
  const openContextMenu = useUI((s) => s.openContextMenu);
  const currentId = usePlayer((s) => s.queue[s.index]?.id ?? null);
  const drag = useDrag({ track: song });
  const state = useTrackPlayback(song.id);
  const openMenu = (x: number, y: number): void => {
    openContextMenu(x, y, trackMenuItems(song));
  };
  return (
    <div
      {...drag.props}
      onClick={() => playQueue(queue, index)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY);
      }}
      className={`fit-host group flex items-center gap-3.5 h-[64px] px-3 rounded-lg cursor-pointer select-none ${
        currentId === song.id ? "bg-ink-hi/[0.14]" : "hover:bg-ink-hi/[0.05]"
      } ${drag.dragging ? "opacity-40" : ""}`}
    >
      {numbered ? (
        <div className="w-7 shrink-0 grid place-items-center text-[13px] text-ink-faint tabular-nums">
          {currentId === song.id ? (
            state === "playing" ? <EqBars /> : <span className="text-accent">▸</span>
          ) : (
            <span className="group-hover:hidden">{index + 1}</span>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              playQueue(queue, index);
            }}
            className="hidden group-hover:block text-ink-hi hover:text-ink-hi transition-colors"
            title={`Play ${song.title}`}
            aria-label={`Play ${song.title}`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
          </button>
        </div>
      ) : null}
      <Artwork src={song.thumb} className="w-[52px] h-[52px] rounded-lg shrink-0" iconClassName="w-4 h-4" alt="" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 text-[16px] font-semibold tracking-[-0.2px] text-ink-hi">
          {song.explicit && <ExplicitBadge />}
          <FitText text={shortTitle(song.title)} full={song.title} />
        </div>
        <FitText text={song.artist} className="text-[14px] text-ink-dim mt-0.5" />
      </div>
      <div className="shrink-0 text-[13px] text-ink-faint tabular-nums">
        {song.duration > 0 ? fmtTime(song.duration) : ""}
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          openMenu(e.clientX, e.clientY);
        }}
        title="More options"
        aria-label={`More options for ${song.title}`}
        className="p-1.5 rounded-md text-ink-faint hover:text-ink-hi hover:bg-ink-hi/[0.07] transition-colors"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
    </div>
  );
}

const askedToKeep = new Set<number>();

export function RemotePlaylistView({ playlistId }: { playlistId: string }) {
  const [page, setPage] = useState<RemotePlaylistPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [pendingAsk, setPendingAsk] = useState<{ link: string; nonce: number } | null>(null);
  const playQueue = usePlayer((s) => s.playQueue);
  const toast = useUI((s) => s.toast);

  const pagePalette = useArtworkPalette(page?.thumb ?? null);
  const canonicalLink = youtubePlaylistLink(playlistId);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    if (nonce === 0) {
      const preview = peekYoutubePreview(playlistId);
      if (preview) {
        setPage(preview.page);
        setPendingAsk({ link: preview.link, nonce: preview.askNonce });
        return;
      }
    }
    setPage(null);
    setPendingAsk(null);
    window.bytune
      ?.getPlaylistPage(playlistId)
      .then((res) => {
        if (!cancelled) setPage(res as RemotePlaylistPage);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, nonce]);

  const save = (savedName?: string, link = pendingAsk?.link ?? canonicalLink): void => {
    if (!page?.tracks.length) return;
    const p = useLibrary.getState().importPlaylist(savedName || page.title, page.tracks, undefined, undefined, {
      app: "youtube",
      link,
    });
    toast(`Saved “${p.name}” to your library`, "success");
    useUI.getState().navigate({ name: "playlist", param: p.id });
  };

  useEffect(() => {
    if (!pendingAsk || !page?.tracks.length || askedToKeep.has(pendingAsk.nonce)) return;
    askedToKeep.add(pendingAsk.nonce);
    const link = pendingAsk.link;
    useUI.getState().openDialog({
      title: "Add this playlist to your library?",
      body: `${plural(page.tracks.length, "song", "songs")} ready from YouTube Music.`,
      initialValue: page.title,
      confirmLabel: "Add to library",
      cancelLabel: "Not now",
      onConfirm: (name) => save(name.trim() || page.title, link),
    });
  }, [pendingAsk, page]);

  if (error) {
    return (
      <ErrorState
        title="Couldn't load this playlist"
        body="This is usually a connection hiccup. Give it another try."
        onRetry={() => setNonce((n) => n + 1)}
        className="pt-10"
      />
    );
  }
  if (!page) {
    return (
      <div className="px-8 pt-6">
        <HeroSkeleton />
        <ListSkeleton rows={7} />
      </div>
    );
  }

  const tracks = page.tracks;
  const play = (shuffle: boolean): void => {
    if (!tracks.length) return;
    if (shuffle) {
      usePlayer.setState({ shuffle: true });
      playQueue(tracks, Math.floor(Math.random() * tracks.length));
    } else {
      playQueue(tracks, 0);
    }
  };

  return (
    <div className="page-tint -mt-5" style={pageColors(pagePalette)}>
      <PlaylistHero thumb={page.thumb} shade={pagePalette.background} title={page.title} credit={page.credit} meta={page.meta}>
        <button onClick={() => play(true)} disabled={!tracks.length} title="Shuffle" aria-label="Shuffle" className={HERO_ROUND}>
          <Shuffle className="w-[18px] h-[18px]" />
        </button>
        <button onClick={() => play(false)} disabled={!tracks.length} className={HERO_PILL}>
          <Play className="w-[18px] h-[18px] fill-current" />
          Play
        </button>
        <button onClick={() => save()} disabled={!tracks.length} className={HERO_PILL} title="Save this playlist to your library">
          <Plus className="w-[18px] h-[18px]" />
          Save to library
        </button>
        <button
          onClick={(e) =>
            useUI.getState().openContextMenu(e.clientX, e.clientY, [
              {
                label: "Add all to queue",
                action: () => {
                  usePlayer.getState().addToQueue(tracks);
                  toast("Playlist added to queue");
                },
              },
              { label: "Download all", action: () => downloadAll(tracks, "this playlist") },
              { label: "Copy link", action: () => copyLink(canonicalLink) },
              {
                label: "Open in YouTube Music",
                icon: ExternalLink,
                separatorBefore: true,
                action: () => void window.open(canonicalLink, "_blank", "noopener"),
              },
            ])
          }
          title="More options"
          aria-label="More options"
          className={HERO_ROUND}
        >
          <MoreHorizontal className="w-[18px] h-[18px]" />
        </button>
      </PlaylistHero>

      <div className="px-8 pb-12 pt-2">
        {tracks.length ? (
          <div>
            {tracks.map((song, i) => (
              <div key={`${song.id}-${i}`}>
                <PlaylistTrackRow song={song} index={i} numbered queue={tracks} />
                {i < tracks.length - 1 && <div className="h-px bg-ink-hi/[0.05] ml-[112px] mr-3" />}
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[13px] text-ink-dim py-10 text-center">This playlist is empty.</div>
        )}
      </div>
    </div>
  );
}
