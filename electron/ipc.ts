/** ByTune desktop — Electron main process. */
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, powerMonitor, protocol, screen, session, shell, Tray } from "electron";
import type { NativeImage } from "electron";
import { pathToFileURL } from "url";
import * as fs from "fs";
import * as path from "path";
import * as downloads from "./downloads";
import * as downloaded from "./downloaded-files";
import { audioFilesIn, isPlayableAudio } from "./audio-types";
import * as canvas from "./canvas";
import * as music from "./music-service";
import { backupExport, backupImport } from "./backup";
import * as locallib from "./local-library";
import { remoteArtBytes } from "./remote-art";
import * as mediaControls from "./media-controls";
import * as persist from "./persist";
import * as pip from "./pip";
import * as rooms from "./rooms";
import * as spotify from "./spotify";
import * as appleMusic from "./apple-music";
import { roomCodeIn } from "../src/lib/roomSync";
import { DISPLAY_NAME_MAX, displayNameProblem, normalizeDisplayName } from "../src/lib/account-validators";
import * as stats from "./stats";
import { naturalScrolling } from "./scroll-direction";
import { proxyUrlFor, proxyUrlForLocalTrack, setDownloadedFileLookup, startStreamProxy } from "./stream-proxy";
import * as auth from "./supabase";
import * as google from "./google-auth";
import * as drive from "./drive";
import { DriveCloud } from "./cloud-drive";
import * as roomsAuth from "./rooms-auth";
import { accountsOpen } from "../src/lib/config";
import * as sync from "./sync";
import * as updates from "./updater";
import * as transition from "./data-transition";
import { buildAppMenu, type MenuCommand, type MenuPlaybackState, type MenuWiring } from "./mac-menu";
import { buildTrayMenu, closeAction } from "./close-to-tray";
import { placeOnScreen, readWindowState } from "./window-state";
import { getWindowActivity, hideWindow, trackWindowActivity } from "./window-activity";
import type { Track } from "../src/types";
import { isDownloadGainDb, type DownloadFormat, type Mp3Quality } from "../src/lib/download-format";
import { isDownloadGrouping } from "../src/lib/download-folders";
import { Agent, setGlobalDispatcher } from "undici";

/* Filesystem allowlist and the main-window IPC boundary. */
/**
 * Filesystem allowlist: the renderer may only open/reveal/download inside
 * directories the user explicitly chose (native dialog or default downloads
 * location), plus the app's own data. A compromised renderer can't use these
 * IPC channels to launch arbitrary files.
 */
export const approvedDirs = new Set<string>();
function approvedFolderInputs(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("Invalid folder list");
  return value.map((dir) => {
    if (typeof dir !== "string" || !dir.trim() || !isApprovedPath(dir)) throw new Error("Folder not approved");
    return path.resolve(dir);
  });
}
export function approveDir(dir: string): void {
  const resolved = path.resolve(dir);
  if (approvedDirs.has(resolved)) return;
  approvedDirs.add(resolved);
  // Persist so a folder the user once picked survives restarts - otherwise a
  // custom download location would be silently rejected after a restart.
  const stored = (persist.readData("approved-dirs") as string[] | null) ?? [];
  if (!stored.includes(resolved)) void persist.writeData("approved-dirs", [...stored, resolved]);
}
export function isApprovedPath(p: string): boolean {
  const resolved = path.resolve(String(p ?? ""));
  // Separator guard: `...\\ByTune` must not approve a sibling such as
  // `...\\ByTuneX` that merely shares the prefix.
  const userData = app.getPath("userData");
  if (resolved === userData || resolved.startsWith(userData + path.sep)) return true;
  for (const dir of approvedDirs) {
    if (resolved === dir || resolved.startsWith(dir + path.sep)) return true;
  }
  return false;
}

// Context supplied by main.ts: live getters and setters over its module state, plus its local helpers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerIpc(deps: any): void {
  // This read-only channel is scoped to either registered window's own main frame.
  ipcMain.handle("window:activity:get", getWindowActivity);
  // Every main-window channel goes through this boundary, including fire-and-forget events.
  const ipc = {
    handle(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
      ipcMain.handle(channel, (event, ...args) => {
        if (!pip.isTrustedSender(event, deps.mainWindow)) throw new Error("Untrusted IPC sender");
        return listener(event, ...args);
      });
    },
    on(channel: string, listener: (event: Electron.IpcMainEvent, ...args: any[]) => void): void {
      ipcMain.on(channel, (event, ...args) => {
        if (pip.isTrustedSender(event, deps.mainWindow)) listener(event, ...args);
      });
    },
  };
  pip.registerPipIpc();
  ipc.handle("music:search", (_e, query: string, light?: boolean) => music.searchAll(query, light === true));
  ipc.handle("music:searchPage", (_e, query: string, filter: music.SearchFilter) =>
    music.searchPage(String(query ?? ""), filter as music.SearchFilter)
  );
  ipc.handle("music:searchMore", (_e, token: string, filter: music.SearchFilter) =>
    music.searchMore(String(token ?? ""), filter as music.SearchFilter)
  );
  // The search field holds at most 200 characters; anything longer didn't come from it.
  ipc.handle("music:suggestions", (_e, query: unknown) =>
    typeof query === "string" && query.length <= 200 ? music.getSuggestions(query) : { items: [] }
  );
  ipc.handle("music:artist", (_e, id: string, expandSongs?: boolean) => music.getArtistPage(id, expandSongs === true));
  ipc.handle("music:album", (_e, id: string) => music.getAlbum(id));
  ipc.handle("music:playlist", (_e, id: string) => music.getPlaylist(id));
  ipc.handle("music:playlistPage", (_e, id: string) => music.getPlaylistPage(String(id ?? "")));
  ipc.handle("music:home", () => music.getHome());
  ipc.handle("music:radio", (_e, id: unknown, token?: unknown) => {
    // Only a bare YouTube video id has a radio; local:/other ids are refused.
    const videoId = typeof id === "string" ? id : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error("No radio for this track");
    const next = typeof token === "string" && token.length > 0 && token.length <= 4096 ? token : undefined;
    return music.getRadio(videoId, next);
  });
  ipc.handle("music:charts", () => music.getCharts());
  ipc.handle("music:moods", () => music.getMoods());
  // Explore's categories (a card's covers, its page): only a moods page's own category browse.
  const moodArgs = (browseId: unknown, params: unknown): [string, string] => {
    if (browseId !== "FEmusic_moods_and_genres_category" || typeof params !== "string" || !/^[A-Za-z0-9_%=-]{1,300}$/.test(params)) {
      throw new Error("Not a mood page");
    }
    return [browseId, params];
  };
  ipc.handle("music:moodCovers", (_e, browseId: unknown, params: unknown) => music.getMoodCovers(...moodArgs(browseId, params)));
  ipc.handle("music:moodPage", (_e, browseId: unknown, params: unknown) => music.getMoodPage(...moodArgs(browseId, params)));
  ipc.handle("market:current", () => music.currentMarket());
  ipc.handle("music:lyrics", (_e, meta: music.LyricsMeta) => music.getLyrics(meta));
  ipc.handle("music:podcast", (_e, id: unknown) => {
    if (typeof id !== "string" || !/^MPSP[A-Za-z0-9_-]{8,80}$/.test(id)) throw new Error("Not a podcast");
    return music.getPodcast(id);
  });
  ipc.handle("music:podcasts", () => music.getPodcasts());
  // Read-only: a local file's ReplayGain from its tags (volume leveling).
  ipc.handle("local:gainDb", (_e, id: unknown) =>
    typeof id === "string" && id.startsWith("local:") && id.length <= 200 ? music.localGainDb(id) : null
  );
  ipc.handle("music:enrich", (_e, ids: string[]) => music.enrichDurations(Array.isArray(ids) ? ids : []));
  ipc.handle("music:stream", async (_e, id: unknown, retry?: boolean, quality?: string) => {
    // Hand the renderer a localhost proxy URL — the main process does the
    // actual upstream traffic (see stream-proxy.ts). YouTube Music is the
    // only catalogue: every id here is a bare YouTube video id.
    //
    // Quality mapping mirrors mobile's YouTube path (StreamResolver.rankByQuality):
    // only LOW carries a real bitrate ceiling (64 kbps); medium/high/lossless
    // differ on mobile by which *sources* may answer, which is meaningless
    // with a single source — they all resolve the best available rendition.
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("Invalid track id");
    await startStreamProxy();
    const maxKbps = quality === "low" ? 64 : undefined;
    // A retry after a playback error: a fresh resolution, from the next client.
    if (retry === true) music.retryStream(id);
    return proxyUrlFor(id, retry === true, maxKbps);
  });

  ipc.handle("library:get", () => locallib.readLocalLibrary());
  // Files dropped on the window. The preload reads their real paths (webUtils) itself, out of
  // the page's reach — a file the page makes up has no path — and only it calls this.
  ipc.handle("files:dropped", (_e, paths: unknown) => {
    if (!Array.isArray(paths)) return;
    deps.queueOpen(paths.filter((p): p is string => typeof p === "string" && p.length < 4096 && path.isAbsolute(p)).slice(0, 100));
  });
  ipc.handle("files:take", () => deps.openedBatches.splice(0));
  ipc.handle("library:opened", () => locallib.openedFiles());
  ipc.handle("library:forgetOpened", (_e, id: unknown) =>
    typeof id === "string" && id.startsWith("local:") ? locallib.forgetOpenedFile(id) : locallib.openedFiles()
  );
  ipc.handle("library:scan", async (_e, filterNonMusic?: boolean) => locallib.scanLibrary(filterNonMusic !== false));
  ipc.handle("library:setFolders", async (_e, folders: string[]) => {
    const clean = approvedFolderInputs(folders, 8);
    return locallib.setLibraryFolders(clean);
  });
  ipc.handle("library:addFolders", async (_e, paths: string[]) => {
    // Same gate as setFolders: only directories already approved through the
    // native picker (app:pickFolder approves before returning) may enter the
    // local library. The renderer must not be able to mint approvals itself.
    const clean = approvedFolderInputs(Array.isArray(paths) ? paths.slice(0, 8) : [], 8);
    const res = await locallib.addLibraryFolders(clean);
    for (const f of res.added) approveDir(f.path);
    return res;
  });
  ipc.handle("library:renameFolder", (_e, folderPath: string, displayName: string) =>
    locallib.renameLibraryFolder(String(folderPath ?? ""), displayName)
  );
  ipc.handle("library:removeFolder", (_e, folderPath: string) =>
    locallib.removeLibraryFolder(String(folderPath ?? ""))
  );
  ipc.handle("library:folderStatuses", () => locallib.folderStatuses());
  ipc.handle("library:trackurl", (_e, id: string) => {
    const p = locallib.localStreamPath(String(id ?? ""));
    if (!p) return null;
    // Serve over the stream proxy — Chromium blocks file:// media when the
    // renderer runs on an http origin (dev server / packaged build).
    return proxyUrlForLocalTrack(String(id)) ?? pathToFileURL(p).toString();
  });
  ipc.handle("library:artbytes", (_e, thumb: string) => {
    // Raw cover bytes for the palette extractors: Chromium blocks CORS-mode
    // loads (and fetch) to the custom localart:// scheme at the scheme level,
    // so canvas pixel reads can never go through the URL. The renderer turns
    // these bytes into a same-origin blob URL instead — no CORS involved.
    const art = locallib.readLocalArtThumb(String(thumb ?? ""));
    return art ? art.data : null;
  });
  // The same for YouTube's thumbnail host (playlist covers, video thumbnails), which sends no CORS
  // header: shown fine, but their colours can't be read. That host only (electron/remote-art).
  ipc.handle("art:remoteBytes", (_e, url: unknown) => remoteArtBytes(typeof url === "string" ? url : ""));

  // Spotify (electron/spotify.ts): the session stays in main; the page only gets playlists and songs.
  // Rooms (electron/rooms.ts): Supabase stays here; the page gets the room's state.
  rooms.onRoomChange((view) => {
    try {
      deps.mainWindow?.webContents.send("room:state", view);
    } catch {
      /* window gone */
    }
  });
  const uuid = (v: unknown): string => {
    if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new Error("Not a member");
    return v;
  };
  ipc.handle("room:current", () => rooms.roomView());
  ipc.handle("room:create", () => rooms.createRoom());
  ipc.handle("room:join", (_e, code: unknown) => {
    const c = typeof code === "string" && code.length <= 100 ? roomCodeIn(code) : null;
    if (!c) throw new Error("That isn't a room code.");
    return rooms.joinRoom(c);
  });
  ipc.handle("room:leave", () => rooms.leaveRoom());
  ipc.handle("room:update", (_e, change: unknown) => {
    const c = change as Record<string, unknown> | null;
    const ok =
      !!c && typeof c === "object" &&
      typeof c.baseSeq === "number" && Number.isSafeInteger(c.baseSeq) && c.baseSeq >= 0 &&
      (c.track === null || (typeof c.track === "object" && !Array.isArray(c.track))) &&
      typeof c.positionMs === "number" && Number.isFinite(c.positionMs) && c.positionMs >= 0 && c.positionMs <= 86_400_000 &&
      typeof c.playing === "boolean" && typeof c.lead === "boolean" &&
      Array.isArray(c.queue) && c.queue.length <= 200 &&
      typeof c.note === "string" && c.note.length <= 200;
    if (!ok) throw new Error("Not a room change");
    return rooms.updateRoom(c as unknown as Parameters<typeof rooms.updateRoom>[0]);
  });
  ipc.handle("room:hostOnly", (_e, on: unknown) => {
    if (typeof on !== "boolean") throw new Error("Not a setting");
    return rooms.setHostOnly(on);
  });
  ipc.handle("room:makeHost", (_e, userId: unknown) => rooms.makeHost(uuid(userId)));
  ipc.handle("room:remove", (_e, userId: unknown) => rooms.removeMember(uuid(userId)));
  // The listener's own queue, set aside while in a room: theirs, up to YouTube's playlist size.
  ipc.handle("room:stash", (_e, snapshot: unknown) => {
    const s = snapshot as { queue?: unknown } | null;
    if (!s || typeof s !== "object" || !Array.isArray(s.queue) || s.queue.length > 5000 || JSON.stringify(s).length > 5_000_000) {
      throw new Error("Not a queue");
    }
    return rooms.stash(s);
  });
  ipc.handle("room:unstash", () => rooms.unstash());
  ipc.handle("room:takeInvite", () => {
    const code = deps.pendingRoomInvite;
    deps.pendingRoomInvite = null;
    return code;
  });

  ipc.handle("spotify:status", () => spotify.spotifyStatus());
  ipc.handle("spotify:connect", () => spotify.connectSpotify(deps.mainWindow));
  ipc.handle("spotify:disconnect", async () => {
    await spotify.disconnectSpotify();
    return spotify.spotifyStatus();
  });
  ipc.handle("spotify:playlists", () => spotify.spotifyPlaylists());
  ipc.handle("spotify:playlist", (_e, id: unknown) => {
    if (typeof id !== "string" || (id !== spotify.LIKED_ID && !/^[A-Za-z0-9]{22}$/.test(id))) throw new Error("Not a Spotify playlist");
    return spotify.spotifyPlaylist(id);
  });
  ipc.handle("spotify:publicPlaylist", (_e, link: unknown) => {
    if (typeof link !== "string" || link.length > 500) throw new Error("That isn't a link to a Spotify playlist.");
    return spotify.publicPlaylist(link);
  });
  ipc.handle("apple:publicPlaylist", (_e, link: unknown) => {
    if (typeof link !== "string" || link.length > 500) throw new Error("That isn't a link to an Apple Music playlist.");
    return appleMusic.publicPlaylist(link);
  });
  ipc.handle("apple:status", () => appleMusic.appleStatus());
  ipc.handle("apple:connect", () => appleMusic.connectAppleMusic(deps.mainWindow));
  ipc.handle("apple:disconnect", async () => {
    await appleMusic.disconnectAppleMusic();
    return appleMusic.appleStatus();
  });
  ipc.handle("apple:playlists", () => appleMusic.applePlaylists());
  ipc.handle("apple:playlist", (_e, id: unknown) => {
    if (typeof id !== "string" || !/^p\.[A-Za-z0-9]{1,64}$/.test(id)) throw new Error("Not an Apple Music playlist");
    return appleMusic.applePlaylist(id);
  });
  ipc.handle("match:song", (_e, song: unknown, prefer: unknown) => {
    const s = song as Record<string, unknown> | null;
    const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    if (!s || typeof s !== "object" || !text(s.title, 300) || !s.title.trim() || !text(s.artist, 300)) throw new Error("Not a song");
    const duration = typeof s.duration === "number" && Number.isFinite(s.duration) && s.duration > 0 && s.duration < 86_400 ? Math.round(s.duration) : 0;
    return spotify.matchSong(
      {
        title: s.title,
        artist: s.artist,
        duration,
        ...(text(s.album, 300) ? { album: s.album } : {}),
        ...(typeof s.spotifyId === "string" && /^[A-Za-z0-9]{22}$/.test(s.spotifyId) ? { spotifyId: s.spotifyId } : {}),
      },
      typeof prefer === "string" ? prefer : ""
    );
  });

  ipc.handle("canvas:get", (_e, q: { title?: string; artist?: string; album?: string }) =>
    canvas.canvasFor(String(q?.title ?? ""), String(q?.artist ?? ""), q?.album ? String(q.album) : undefined)
  );
  ipc.handle("canvas:artistArtwork", (_e, name: unknown, animate: unknown) =>
    typeof name === "string" && name.trim() && name.length <= 200 && name !== "Unknown artist"
      ? canvas.artistArtworkFor(name.trim(), animate === true)
      : null
  );

  ipc.handle("updates:state", () => updates.updateState());
  ipc.handle("updates:check", () => updates.checkForUpdates(false));
  ipc.handle("updates:install", () => updates.installUpdate());
  ipc.handle("updates:restart", () => updates.restartToUpdate());

  // Listening telemetry: one fire-and-forget channel feeding stats.
  ipc.on(
    "playback:event",
    (_e, ev: { type: string; track?: Track; positionSec?: number; playedSec?: number; deltaMs?: number }) => {
      if (deps.dataResetActive) return;
      // A new listen re-arms the one-play rule (replays count, loops don't).
      if (ev.type === "start" && ev.track?.id) stats.noteTrackStart(ev.track.id);
      // Podcast episodes never count in Replay.
      if ((ev.type === "progress" || ev.type === "stop" || ev.type === "pause") && ev.track && !ev.track.episode && (ev.deltaMs ?? 0) > 0) {
        stats.recordListening(ev.track, ev.deltaMs as number);
      }
    }
  );
  ipc.handle("stats:summary", (_e, period: string) => {
    const p = (["month", "lastMonth", "year", "all"] as const).find((x) => x === period) ?? "month";
    return stats.summary(p);
  });

  // Window controls — the renderer draws the frameless window's chrome.
  ipc.on("window:minimize", () => deps.mainWindow?.minimize());
  ipc.on("window:maximizeToggle", () => {
    if (!deps.mainWindow) return;
    if (deps.mainWindow.isMaximized()) deps.mainWindow.unmaximize();
    else deps.mainWindow.maximize();
  });
  ipc.on("window:close", () => deps.mainWindow?.close());
  ipc.on("window:introDone", (e) => {
    if (e.sender === deps.mainWindow?.webContents) deps.setGlass(false);
  });
  ipc.handle("window:isMaximized", () => !!deps.mainWindow?.isMaximized());
  // Which way the trackpad scrolls, so the onboarding's drum keeps a two-finger roll under the fingers.
  ipc.handle("input:naturalScrolling", () => naturalScrolling());
  // Windows-only: hide/restore the native caption-button strip while the
  // immersive Now Playing view is open (Spotify hides its chrome there too).
  // There is no supported visibility toggle, so we try to wash the overlay out
  // (transparent colours, zero height); if the OS clamps that, the renderer
  // falls back to real OS fullscreen, where Windows drops the buttons itself.
  ipc.handle("window:setOverlayChrome", (_e, visible: boolean) => {
    if (!deps.mainWindow || process.platform !== "win32") return "unsupported";
    try {
      deps.mainWindow.setTitleBarOverlay(
        visible
          ? { color: "#000000", symbolColor: "#ffffff", height: 56 }
          : { color: "#00000000", symbolColor: "#00000000", height: 0 }
      );
      return "ok";
    } catch (err) {
      console.warn("[bytune] setTitleBarOverlay failed:", err);
      return "failed";
    }
  });
  ipc.handle("window:setFullScreen", (_e, fs: boolean) => {
    deps.mainWindow?.setFullScreen(fs === true);
    return true;
  });

  ipc.handle("data:scope", () => transition.serializeData(async () => transition.documentScope()));
  ipc.handle("data:read", (_e, name: string, scope: string) => {
    deps.assertRendererStore(name);
    return transition.serializeData(async () => {
      const value = transition.readForDocument(name, scope);
      // The page now holds what sync last wrote to this store.
      if (transition.isCurrentDocument(scope)) sync.noteRead(name);
      return value;
    });
  });
  ipc.handle("data:write", (_e, name: string, data: unknown, scope: string) => transition.serializeData(async () => {
    deps.assertRendererStore(name);
    // A write made before the page read back a copy sync just pulled is merged with it, not written over it.
    const settled = transition.isCurrentDocument(scope) ? sync.settleWrite(name, data) : data;
    if (await transition.writeForDocument(name, settled, scope)) {
      sync.noteLocalWrite(String(name ?? ""));
      if (name === "library") downloaded.noteLibrary(settled);
    }
  }));
  ipc.handle("app:resetData", () => transition.serializeData(async () => {
    deps.dataResetActive = true;
    try {
      await rooms.leaveRoom().catch(() => undefined);
      transition.invalidateResetDocuments();
      sync.resetSyncState();
      await roomsAuth.signOut();
      await google.signOut();
      deps.driveCloud = null;
      rooms.forgetAccount();
      await auth.signOut();
      stats.resetStats();
      await Promise.all([downloads.resetDownloads(), locallib.resetLocalLibrary(), spotify.forgetSpotify(), appleMusic.forgetAppleMusic()]);
      await persist.resetAppData();
      downloaded.noteLibrary(null);
      // Approvals live in memory too — drop them and re-approve the default
      // download location, or post-reset downloads would be rejected.
      approvedDirs.clear();
      try {
        approveDir(await downloads.defaultDownloadDir());
      } catch {
        /* approved lazily on next download */
      }
    } finally {
      deps.dataResetActive = false;
    }
  }));

  ipc.handle("app:defaultDownloadDir", () => downloads.defaultDownloadDir());
  ipc.handle("app:pickFolder", async () => {
    if (!deps.mainWindow) return null;
    const res = await dialog.showOpenDialog(deps.mainWindow, {
      title: "Choose download folder",
      properties: ["openDirectory", "createDirectory"],
    });
    const dir = res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
    if (dir) approveDir(dir);
    return dir;
  });
  ipc.handle("app:revealPath", (_e, p: string) => {
    if (p && isApprovedPath(p)) shell.showItemInFolder(p);
  });
  ipc.handle("app:openPath", (_e, p: string) => {
    if (p && isApprovedPath(p)) return shell.openPath(p);
    return "Not allowed";
  });

  ipc.handle(
    "download:start",
    async (
      _e,
      rawTrack: unknown,
      dir?: unknown,
      quality?: unknown,
      exportCompat?: unknown,
      format?: unknown,
      mp3Quality?: unknown,
      playlistFolder?: unknown,
      nameOptions?: unknown,
      downloadGrouping?: unknown,
      gainDb?: unknown
    ) => {
      // IPC input is rebuilt from checked fields: the id names the temp file and the text
      // fields become tags and the file name, so nothing hostile or unbounded may pass.
      if (!rawTrack || typeof rawTrack !== "object" || Array.isArray(rawTrack)) throw new Error("Invalid download track");
      const t = rawTrack as Record<string, unknown>;
      if (typeof t.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(t.id)) throw new Error("Invalid download track");
      const text = (v: unknown, max: number): string =>
        typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
      const title = text(t.title, 500);
      const artist = text(t.artist, 500);
      if (!title || !artist) throw new Error("Invalid download track");
      const clean: Track = {
        id: t.id,
        title,
        artist,
        duration: typeof t.duration === "number" && Number.isFinite(t.duration) && t.duration >= 0 ? Math.min(t.duration, 24 * 3600) : 0,
        thumb: typeof t.thumb === "string" && /^https?:\/\//i.test(t.thumb) ? t.thumb.slice(0, 2048) : "",
      };
      const album = text(t.album, 500);
      if (album) clean.album = album;
      const genre = text(t.genre, 200);
      if (genre) clean.genre = genre;
      if (typeof t.trackNumber === "number" && Number.isInteger(t.trackNumber) && t.trackNumber >= 1 && t.trackNumber <= 999) {
        clean.trackNumber = t.trackNumber;
      }
      const year = typeof t.year === "string" ? t.year.trim() : typeof t.year === "number" ? String(t.year) : "";
      if (/^\d{4}$/.test(year)) clean.year = year;
      if (dir !== undefined && typeof dir !== "string") throw new Error("Download folder not approved");
      if (dir && !isApprovedPath(dir)) throw new Error("Download folder not approved");
      if (format !== undefined && (typeof format !== "string" || (format !== "m4a" && format !== "mp3"))) {
        throw new Error("Invalid download format");
      }
      if (
        mp3Quality !== undefined &&
        (typeof mp3Quality !== "string" || !["128", "192", "256", "320", "v0", "v2"].includes(mp3Quality))
      ) {
        throw new Error("Invalid MP3 quality");
      }
      if (playlistFolder !== undefined && typeof playlistFolder !== "string") {
        throw new Error("Invalid playlist folder");
      }
      if (downloadGrouping !== undefined && !isDownloadGrouping(downloadGrouping)) {
        throw new Error("Invalid download grouping");
      }
      if (gainDb !== undefined && !isDownloadGainDb(gainDb)) {
        throw new Error("Invalid download gain");
      }
      // The main process cleans and bounds the name again; the folder stays one
      // direct child of the download folder and is never a renderer-supplied path.
      const cleanPlaylistFolder =
        typeof playlistFolder === "string"
          ? playlistFolder.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500)
          : undefined;
      if (exportCompat === true) approveDir(downloads.exportDownloadDir());
      const caps: Record<string, number | undefined> = { standard: 128, high: 192, lossless: undefined };
      const cap = typeof quality === "string" ? caps[quality] : undefined;
      return downloads.enqueueDownload(
        clean,
        dir as string | undefined,
        cap,
        exportCompat === true,
        format as DownloadFormat | undefined,
        mp3Quality as Mp3Quality | undefined,
        cleanPlaylistFolder,
        nameOptions,
        downloadGrouping,
        gainDb as number | undefined
      );
    }
  );
  ipc.handle("download:cancel", (_e, id: string) => downloads.cancelDownload(String(id ?? "")));
  ipc.handle("download:queue", () => downloads.queueSnapshot());
  downloads.addDownloadListener((e) => {
    if ((e.type === "done" || e.type === "fallback") && e.path) downloaded.noteDownloaded(e.id, e.path);
    try {
      deps.mainWindow?.webContents.send("download:event", e);
    } catch {
      /* window gone */
    }
  });
  // Downloaded songs play from their files — only from approved folders, and only formats that play.
  setDownloadedFileLookup((id) => {
    const file = downloaded.downloadedFilePath(id);
    return file && isApprovedPath(file) && isPlayableAudio(file) ? file : null;
  });

  ipc.handle("backup:export", () => backupExport(deps.mainWindow));
  // Playlist files: export writes whichever format the picked name asks for;
  // import reads one small text file. Both only through the native dialogs.
  const PLAYLIST_FILE_MAX = 5 * 1024 * 1024;
  ipc.handle("playlist:export", async (_e, name: unknown, m3u8: unknown, json: unknown) => {
    if (typeof name !== "string" || typeof m3u8 !== "string" || typeof json !== "string") {
      throw new Error("Invalid playlist export");
    }
    if (m3u8.length > PLAYLIST_FILE_MAX || json.length > PLAYLIST_FILE_MAX) throw new Error("Playlist too large to export");
    const safeName = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 100) || "playlist";
    const opts = {
      title: "Export playlist",
      defaultPath: `${safeName}.m3u8`,
      filters: [
        { name: "Playlist (M3U8)", extensions: ["m3u8"] },
        { name: "ByTune playlist (JSON)", extensions: ["json"] },
      ],
    };
    const res = deps.mainWindow ? await dialog.showSaveDialog(deps.mainWindow, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { cancelled: true };
    await fs.promises.writeFile(res.filePath, res.filePath.toLowerCase().endsWith(".json") ? json : m3u8, "utf-8");
    return { path: res.filePath };
  });
  ipc.handle("playlist:import", async () => {
    const opts = {
      title: "Import playlist",
      properties: ["openFile" as const],
      filters: [{ name: "Playlists and song lists", extensions: ["m3u8", "m3u", "json", "csv", "txt"] }],
    };
    const res = deps.mainWindow ? await dialog.showOpenDialog(deps.mainWindow, opts) : await dialog.showOpenDialog(opts);
    const file = res.canceled ? undefined : res.filePaths[0];
    if (!file) return null;
    if ((await fs.promises.stat(file)).size > PLAYLIST_FILE_MAX) throw new Error("That file is too large for a playlist");
    return {
      name: path.basename(file).replace(/\.(m3u8?|json|csv|txt)$/i, ""),
      ext: path.extname(file).slice(1).toLowerCase(),
      text: await fs.promises.readFile(file, "utf-8"),
    };
  });
  ipc.handle("backup:import", () => backupImport(deps.mainWindow));

  // Replay's share card: a PNG the renderer drew, saved through the native
  // dialog or copied to the clipboard as an image. Only real PNG bytes pass.
  const REPLAY_IMAGE_MAX = 20 * 1024 * 1024;
  const replayPng = (bytes: unknown): Buffer => {
    if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > REPLAY_IMAGE_MAX) throw new Error("Invalid image");
    const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(4) !== 0x0d0a1a0a) throw new Error("Not a PNG image");
    return png;
  };
  ipc.handle("replay:saveImage", async (_e, bytes: unknown, name: unknown) => {
    const png = replayPng(bytes);
    const safeName = (typeof name === "string" ? name : "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 100) || "ByTune Replay";
    const opts = { title: "Save your Replay", defaultPath: `${safeName}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] };
    const res = deps.mainWindow ? await dialog.showSaveDialog(deps.mainWindow, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { cancelled: true };
    const file = /\.png$/i.test(res.filePath) ? res.filePath : `${res.filePath}.png`;
    await fs.promises.writeFile(file, png);
    return { path: file };
  });
  ipc.handle("replay:copyImage", async (_e, bytes: unknown) => {
    const png = replayPng(bytes);
    if (nativeImage.createFromBuffer(png).isEmpty()) throw new Error("Not a PNG image");
    // A plain copy: a Buffer may sit on a shared pool, which Blob won't take.
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })]);
    return true;
  });

  // ---- Accounts (Google Drive, and ByTune's server until accounts close) + cloud backup ----
  const emitAuthChanged = deps.sendAuthChanged;
  ipc.handle("auth:getSession", () => deps.sessionView());
  /**
   * Sign in / sign up / Google sign-in share this path. Guest data migrates
   * ONLY into an account being created here (`isNewAccount`) — signing into an
   * account that already exists must bring that account's own cloud copy
   * forward, never mix the previous guest session's listens, likes and feed
   * into it. `changeOwner` archives whatever the guest did under the guest
   * slot, so a later "continue as guest" finds it again.
   */
  const signIn = (authenticate: () => Promise<auth.SessionInfo>) => transition.serializeData(async () => {
    await persist.drainWrites();
    // A room belongs to the account in it: leave while that account can still say so.
    await rooms.leaveRoom().catch(() => undefined);
    const previous = transition.currentOwner();
    const info = await authenticate();
    const migrateGuest = previous === "guest" && info.isNewAccount === true;
    await transition.changeOwner(info.userId ?? "guest", migrateGuest);
    rooms.forgetAccount();
    if (previous !== info.userId) {
      sync.resetSyncState(info.userId ?? undefined);
      stats.reloadStore();
    }
    // Spotify is kept per owner (electron/spotify.ts); a guest's goes along with their library.
    if (migrateGuest && info.userId) {
      await spotify.moveGuestSpotify(info.userId);
      await appleMusic.moveAppleMusic("guest", info.userId);
    }
    // The account's display name comes from the server (or one saved here while it couldn't take it goes up).
    await auth.syncDisplayName();
    await sync.syncNowExclusive().catch((err) => {
      console.error("[bytune] login sync failed (account data not pulled):", err instanceof Error ? err.message : err);
      sync.noteSyncFailure(err);
    });
    deps.mainWindow?.webContents.reload();
    return info;
  });
  const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
  ipc.handle("auth:signUp", (_e, username: string, password: string, displayName: unknown) =>
    signIn(() => auth.signUp(username, password, text(displayName) ?? "")));
  ipc.handle("auth:signIn", (_e, username: string, password: string) => signIn(() => auth.signIn(username, password)));
  // The old ByTune account that signs in with Google, brought back to move it (OldAccountContent).
  // ByTune accounts are closing, so one that doesn't exist yet isn't made: new people use Drive.
  ipc.handle("auth:signInGoogle", () => signIn(async () => {
    const info = await auth.signInGoogle();
    if (info.isNewAccount) {
      await auth.signOut();
      throw new Error("No ByTune account uses that Google account. Go back and choose Continue with Google.");
    }
    return info;
  }));

  /**
   * "Continue with Google": a Drive account, new or returning. Its library is whatever its Drive
   * holds, and ByTune's server isn't involved (only Rooms ever signs in there). A guest's data
   * merges in only for a brand-new account. Someone signed out of a ByTune account brings theirs
   * through the old sign-in first, then moves it (auth:moveToDrive).
   */
  ipc.handle("auth:signInDrive", () => transition.serializeData(async () => {
    await persist.drainWrites();
    await rooms.leaveRoom().catch(() => undefined);
    const previous = transition.currentOwner();
    const { identity } = await google.signIn();
    const userId = `google:${identity.sub}`;
    const cloud = deps.cloudFor(userId);
    const inDrive = await cloud.hasData();
    const migrateGuest = previous === "guest" && !inDrive;
    const name =
      (inDrive ? await cloud.name().catch(() => null) : null) ??
      (migrateGuest ? auth.carriedGuestName() : null) ??
      deps.googleDisplayName(identity.name);
    await auth.setDriveProfile({ userId, email: identity.email, displayName: name ?? undefined });
    await transition.changeOwner(userId, migrateGuest);
    rooms.forgetAccount();
    if (previous !== userId) {
      sync.resetSyncState(userId);
      stats.reloadStore();
    }
    if (migrateGuest) {
      await spotify.moveGuestSpotify(userId);
      await appleMusic.moveAppleMusic("guest", userId);
    }
    await sync.syncNowExclusive().catch((err) => {
      console.error("[bytune] first Drive sync failed:", err instanceof Error ? err.message : err);
      sync.noteSyncFailure(err);
    });
    if (name && !inDrive) await cloud.setName(name).catch(() => undefined);
    // A Google account that also had a ByTune account: that library comes in from ByTune's server too.
    if (accountsOpen()) {
      await auth.setOldAccount({ lookForOld: true });
      await deps.bringOldGoogleLibrary().catch((err: unknown) => console.warn("[bytune] old library on ByTune's server:", err instanceof Error ? err.message : err));
    }
    deps.mainWindow?.webContents.reload();
    return deps.sessionView();
  }));

  /**
   * The one-time move of a signed-in ByTune account to the person's Google Drive: the newest copy from
   * ByTune's server comes down first, the Google sign-in happens in the browser, and this computer's
   * library becomes the Drive account's as it is (nothing archived, Spotify and all). It goes up to
   * Drive, merged with what another computer may have moved already, and only then is the copy on
   * ByTune's server deleted. Cancelling the Google sign-in changes nothing.
   */
  ipc.handle("auth:moveToDrive", () => transition.serializeData(async () => {
    const before = auth.sessionInfo();
    if (before.mode !== "account" || before.kind !== "supabase") throw new Error("There's no ByTune account to move.");
    await persist.drainWrites();
    await rooms.leaveRoom().catch(() => undefined);
    await sync.syncNowExclusive().catch((err) => console.warn("[bytune] last sync before the move:", err instanceof Error ? err.message : err));
    const server = auth.legacyAccount();
    const hint = auth.legacyEmail();
    const { identity } = await google.signIn(hint ? { loginHint: hint } : {});
    const userId = `google:${identity.sub}`;
    const cloud = deps.cloudFor(userId);
    const remoteName = await cloud.name().catch(() => null);
    const name = before.displayName ?? remoteName ?? deps.googleDisplayName(identity.name);
    const previousOwner = transition.currentOwner();
    await auth.setDriveProfile({ userId, email: identity.email, displayName: name ?? undefined, legacyUserId: server?.userId });
    await transition.adoptOwner(userId);
    rooms.forgetAccount();
    await spotify.moveSpotify(previousOwner, userId);
    await appleMusic.moveAppleMusic(previousOwner, userId);
    // Everything here counts as new to Drive: merged with whatever another computer moved already.
    sync.resetSyncState(userId);
    stats.reloadStore();
    let upInDrive = false;
    await sync.syncNowExclusive().then(
      () => (upInDrive = true),
      (err) => {
        console.error("[bytune] first Drive sync failed:", err instanceof Error ? err.message : err);
        sync.noteSyncFailure(err);
      }
    );
    if (name && name !== remoteName) await cloud.setName(name).catch(() => undefined);
    if (upInDrive && server) {
      await sync.importLegacyExclusive(server.client, server.userId)
        .then(async (brought) => {
          // What that changed goes up first: the server copy only goes once Drive has it.
          if (brought.length > 0) await sync.syncNowExclusive();
          await sync.dropLegacyCopy(server.client, server.userId);
        })
        .catch((err) => console.warn("[bytune] copy on ByTune's server kept for now:", err instanceof Error ? err.message : err));
    }
    deps.mainWindow?.webContents.reload();
    return deps.sessionView();
  }));

  /** The page's Cancel while Google sign-in waits for the browser. */
  ipc.handle("auth:cancelGoogle", () => google.cancelSignIn());

  ipc.handle("auth:continueGuest", (_e, displayName: unknown) => transition.serializeData(async () => {
    // Checked before anything switches: a name that can't be kept stops the whole step.
    const name = normalizeDisplayName(text(displayName) ?? "");
    const problem = name ? displayNameProblem(name) : null;
    if (problem) throw new Error(problem);
    await transition.changeOwner("guest", false);
    sync.resetSyncState();
    stats.reloadStore();
    const info = await auth.continueAsGuest(name || undefined);
    deps.mainWindow?.webContents.reload();
    return info;
  }));
  ipc.handle("auth:clearGuestProfile", () => auth.clearGuestProfile());
  ipc.handle("auth:usernameAvailable", async (_e, username: string) => {
    const problem = auth.validateUsername(String(username ?? ""));
    if (problem) return { available: false, reason: problem };
    try {
      // Rename-aware: a signed-in user's own current name counts as free.
      return { available: await auth.usernameAvailableToUser(String(username), auth.sessionInfo().userId) };
    } catch (err) {
      // Lookup failure is NOT "taken" — offline must not brick the form.
      // `available: null` reads as "unknown" in the renderer: no Taken label,
      // still submittable; the database UNIQUE constraint stays the authority
      // and signUp surfaces a taken name as a normal, retryable error.
      return { available: null, reason: err instanceof Error ? err.message : "Network error" };
    }
  });
  ipc.handle("auth:setUsername", (_e, username: string, displayName: unknown) => auth.setUsername(username, text(displayName)));
  ipc.handle("auth:skipUsername", (_e, displayName: unknown) => auth.skipUsernameClaim(text(displayName)));
  ipc.handle("auth:setDisplayName", async (_e, name: unknown) => {
    const info = await auth.setDisplayName(text(name) ?? "");
    // A Drive account's name is kept with its library in Drive, and in Rooms when it has been there.
    if (info.kind === "drive" && info.userId && info.displayName) {
      await deps.currentDrive()?.setName(info.displayName).catch((err: unknown) => console.warn("[bytune] name to Drive:", err instanceof Error ? err.message : err));
      const room = await roomsAuth.currentRoomsAccount(info.userId).catch(() => null);
      if (room) await deps.shareNameWithRooms(room, info.displayName);
    }
    return deps.sessionView();
  });
  ipc.handle("auth:signOut", () => transition.serializeData(async () => {
    await persist.drainWrites();
    await sync.syncNowExclusive().catch((err) => {
      console.error("[bytune] logout backup failed:", err instanceof Error ? err.message : err);
      sync.noteSyncFailure(err);
    });
    await rooms.leaveRoom().catch(() => undefined);
    if (auth.readProfile()?.kind === "drive") {
      await roomsAuth.signOut();
      await google.signOut();
      deps.driveCloud = null;
    }
    rooms.forgetAccount();
    const info = await auth.signOut();
    await transition.changeOwner("guest", false);
    sync.resetSyncState();
    stats.reloadStore();
    deps.mainWindow?.webContents.reload();
    return info;
  }));
  ipc.handle("sync:status", () => sync.syncStatus());
  // Replay is a main-process store: its writes never pass through the
  // renderer's data:write handler above, so the sync engine must be told
  // here or Replay would upload once on sign-in and never again.
  stats.onStoreWrite(() => sync.noteLocalWrite(stats.HISTORY_STORE));
  ipc.handle("sync:now", () => sync.syncNow());
  ipc.handle("sync:backupNow", () => sync.backupNow());
  ipc.handle("sync:restoreNow", () => sync.restoreNow());

  // macOS menu checkmarks + the Windows taskbar thumbbar glyph and media
  // session: the renderer pushes playback state; the menu is rebuilt so
  // Shuffle/Repeat/Play-Pause always show the truth, and the thumbbar swaps
  // its play/pause icon.
  ipc.on("menu:push-state", (_e, s: unknown) => {
    if (!s || typeof s !== "object") return;
    const r = (s as { repeat?: unknown }).repeat;
    deps.menuState = {
      playing: (s as { playing?: unknown }).playing === true,
      shuffle: (s as { shuffle?: unknown }).shuffle === true,
      repeat: r === "all" || r === "one" ? r : "off",
    };
    deps.applyMenu();
    deps.applyThumbar();
    deps.applyTray();
    mediaControls.setPlaying(deps.menuState.playing);
  });

  // Windows media flyout (media-controls.ts): what's playing and where.
  ipc.on("media:metadata", (_e, track: unknown) => mediaControls.setTrack(track));
  ipc.on("media:position", (_e, position: unknown, duration: unknown) => mediaControls.setPosition(position, duration));
}
