/**
 * Importing a playlist from outside ByTune: a Spotify, Apple Music or YouTube Music link, a CSV export
 * (Exportify, TuneMyMusic and the like), or songs pasted one per line ("Artist - Title"). External
 * playlists match each song to YouTube Music (useSongMatches) before saving; YouTube Music links
 * already carry playable tracks and open directly (preserving mixes, uploads and AI-made tracks).
 */
import { requireBridge } from "./bridge";
import { youtubePlaylistLink } from "./playlistShare";
import { ipcMessage } from "./spotify";
import { useUI } from "../stores/ui";
import type { ImportedPlaylist, ImportSong, RemotePlaylistPage } from "../types";

const MAX_SONGS = 5000;

/** One CSV line's cells; quotes may wrap commas and doubled quotes. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      cells.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

/** CSV rows, keeping line breaks that sit inside quotes. */
function csvRows(text: string): string[][] {
  const rows: string[] = [];
  let row = "";
  for (const line of text.split(/\r?\n/)) {
    row = row ? `${row}\n${line}` : line;
    if ((row.match(/"/g)?.length ?? 0) % 2 === 0) {
      if (row.trim()) rows.push(row);
      row = "";
    }
  }
  return rows.map(csvCells);
}

const column = (header: string[], ...names: RegExp[]): number => header.findIndex((h) => names.some((n) => n.test(h)));

/**
 * A pasted list or a CSV file → songs. A CSV needs a header naming a title column (and ideally
 * artist, album and length); any other text is read a line at a time: "Artist - Title", or just a title.
 */
export function parseSongList(text: string): ImportSong[] {
  const body = text.replace(/^﻿/, "").trim();
  if (!body) return [];
  const first = body.split(/\r?\n/, 1)[0].toLowerCase();
  const rows = first.includes(",") ? csvRows(body) : [];
  const header = rows[0]?.map((h) => h.toLowerCase()) ?? [];
  const title = column(header, /^(track|song)( name)?$/, /^title$/, /^name$/);
  const songs: ImportSong[] = [];
  if (title >= 0) {
    const artist = column(header, /^artist( name)?(\(s\))?s?$/, /^artists?$/);
    const album = column(header, /^album( name)?$/);
    const ms = column(header, /^duration( \(ms\)|_ms)$/, /^track duration \(ms\)$/);
    const sec = column(header, /^duration$/, /^length$/);
    for (const r of rows.slice(1)) {
      const t = r[title]?.trim();
      if (!t) continue;
      const duration = ms >= 0 ? Number(r[ms]) / 1000 : sec >= 0 ? clock(r[sec]) : 0;
      songs.push({
        title: t.slice(0, 300),
        // Exportify writes several artists with ";", TuneMyMusic with ","
        artist: (artist >= 0 ? r[artist] ?? "" : "").replace(/\s*;\s*/g, ", ").slice(0, 300),
        ...(album >= 0 && r[album]?.trim() ? { album: r[album].trim().slice(0, 300) } : {}),
        duration: Number.isFinite(duration) && duration > 0 && duration < 86_400 ? Math.round(duration) : 0,
      });
    }
    return songs.slice(0, MAX_SONGS);
  }
  for (const raw of body.split(/\r?\n/)) {
    // "1. ", "12) " and bullet prefixes from copied lists
    const line = raw.replace(/^\s*(?:\d{1,4}[.)]\s+|[-*•]\s+)/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const dash = /\s[-–—]\s/.exec(line);
    songs.push(
      dash
        ? { artist: line.slice(0, dash.index).trim().slice(0, 300), title: line.slice(dash.index + dash[0].length).trim().slice(0, 300), duration: 0 }
        : { artist: "", title: line.slice(0, 300), duration: 0 }
    );
  }
  return songs.filter((s) => s.title).slice(0, MAX_SONGS);
}

/** "3:45" or "225" → seconds. */
function clock(v: string | undefined): number {
  const parts = (v ?? "").trim().split(":").map(Number);
  return parts.some((n) => !Number.isFinite(n)) ? 0 : parts.reduce((acc, n) => acc * 60 + n, 0);
}

const SPOTIFY_LINK = /^(?:https?:\/\/(?:open\.spotify\.com|spotify\.link)\/\S+|spotify:(?:user:\S+:)?playlist:\S+)$/i;
export const isSpotifyLink = (text: string): boolean => SPOTIFY_LINK.test(text.trim());
const APPLE_MUSIC_LINK = /^https?:\/\/(?:embed\.)?music\.apple\.com\/\S+$/i;
export const isAppleMusicLink = (text: string): boolean => APPLE_MUSIC_LINK.test(text.trim());

const YT_HOSTS = new Set(["music.youtube.com", "www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"]);
const YT_LIST_ID = /^[A-Za-z0-9_-]{10,120}$/;

/** Extracts a public/unlisted YouTube or YouTube Music playlist id from a URL, or null. */
export function youtubePlaylistId(text: string): string | null {
  try {
    const u = new URL(text.trim());
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !YT_HOSTS.has(u.hostname.toLowerCase())) return null;
    const list = u.searchParams.get("list")?.trim() ?? "";
    if (YT_LIST_ID.test(list)) return list.replace(/^VL/, "");
    const browse = /^\/browse\/VL([A-Za-z0-9_-]{10,120})\/?$/.exec(u.pathname);
    return browse ? browse[1] : null;
  } catch {
    return null;
  }
}

export const isYouTubePlaylistLink = (text: string): boolean => youtubePlaylistId(text) !== null;

/** Where an import's songs came from: a Spotify or Apple Music playlist, or a list (pasted, or a file). */
export type ImportSource = "spotify" | "apple" | "list";
/** An import on its way into the library; `link` is the playlist link it was read from, if any. */
export type PendingImport = ImportedPlaylist & { source: ImportSource; link?: string };
/** Each import opens its own page (route param = its id), kept for the session so Back returns to it. */
const imports = new Map<string, PendingImport>();
let lastImport = 0;
export const pendingImport = (id: string): PendingImport | null => imports.get(id) ?? null;

export interface PendingYoutubeImport {
  page: RemotePlaylistPage;
  link: string;
  askNonce: number;
}
const youtubePreviews = new Map<string, PendingYoutubeImport>();
let lastYoutubeAsk = 0;
export function peekYoutubePreview(id: string): PendingYoutubeImport | null {
  const key = id.replace(/^VL/, "");
  return youtubePreviews.get(key) ?? youtubePreviews.get(id) ?? null;
}

function open(playlist: ImportedPlaylist, source: ImportSource, link?: string): void {
  const id = String(++lastImport);
  imports.set(id, { ...playlist, source, ...(link ? { link } : {}) });
  // shortcut: the 10 newest imports stay reachable by Back; older pages say "Nothing to import".
  for (const old of [...imports.keys()].slice(0, -10)) imports.delete(old);
  useUI.getState().navigate({ name: "import", param: id });
}

function openYoutubePlaylist(id: string, page: RemotePlaylistPage, link: string): void {
  youtubePreviews.set(id, { page, link, askNonce: ++lastYoutubeAsk });
  for (const old of [...youtubePreviews.keys()].slice(0, -10)) youtubePreviews.delete(old);
  useUI.getState().navigate({ name: "ytplaylist", param: id });
}

/** What the import dialog was given: a Spotify, Apple Music or YouTube Music link, or a list of songs. */
export async function importFromText(text: string, name = "Imported playlist"): Promise<void> {
  const ui = useUI.getState();
  const input = text.trim();
  if (!input) return;
  const ytId = youtubePlaylistId(input);
  if (ytId) {
    ui.toast("Reading the YouTube Music playlist…");
    try {
      const page = (await requireBridge().getPlaylistPage(ytId)) as RemotePlaylistPage;
      if (!page?.tracks?.length) {
        ui.toast("That playlist is empty or private. Make sure it's public or unlisted.", "error");
        return;
      }
      openYoutubePlaylist(ytId, page, youtubePlaylistLink(ytId));
    } catch (err) {
      ui.toast(ipcMessage(err, "Couldn't read that playlist. Make sure it's public or unlisted."), "error");
    }
    return;
  }
  const link = isSpotifyLink(input) ? "spotify" : isAppleMusicLink(input) ? "apple" : null;
  if (link) {
    ui.toast(`Reading the ${link === "spotify" ? "Spotify" : "Apple Music"} playlist…`);
    try {
      const bridge = requireBridge();
      open(await (link === "spotify" ? bridge.spotifyPublicPlaylist(input) : bridge.applePublicPlaylist(input)), link, input);
    } catch (err) {
      ui.toast(ipcMessage(err, "Couldn't read that playlist."), "error");
    }
    return;
  }
  const songs = parseSongList(input);
  if (!songs.length) {
    ui.toast("No songs found. Paste a Spotify, Apple Music or YouTube Music playlist link, or one song per line (Artist - Title).", "error");
    return;
  }
  open({ name, songs, total: songs.length }, "list");
}

export const APP_NAME = { spotify: "Spotify", apple: "Apple Music", youtube: "YouTube Music" } as const;
/** "a Spotify …", "an Apple Music …", "a YouTube Music …" */
export const aApp = (app: "spotify" | "apple" | "youtube"): string => `${app === "apple" ? "an" : "a"} ${APP_NAME[app]}`;

/**
 * My Space's Add playlist: a playlist link, read like any link and kept under its app once added. On an
 * app's own page it takes that app's links; on My Space itself, any supported app's.
 */
export function askForPlaylistLink(app?: "spotify" | "apple" | "youtube"): void {
  const ui = useUI.getState();
  const what = app ? aApp(app) : "a Spotify, Apple Music or YouTube Music";
  ui.openDialog({
    title: app ? `Add ${aApp(app)} playlist` : "Add a playlist",
    body:
      app === "youtube"
        ? "Paste a public or unlisted YouTube Music playlist link. Its songs, mixes and uploads stay as-is, then ByTune asks to add it to your library."
        : `Paste ${what} playlist link. ByTune opens its songs in YouTube Music, then asks to add it to your library.`,
    initialValue: "",
    placeholder:
      app === "spotify"
        ? "https://open.spotify.com/playlist/…"
        : app === "apple"
          ? "https://music.apple.com/…/playlist/…"
          : app === "youtube"
            ? "https://music.youtube.com/playlist?list=…"
            : "https://open.spotify.com/playlist/… or https://music.youtube.com/playlist?list=…",
    confirmLabel: "Add",
    onConfirm: (value) => {
      const text = value.trim();
      const ok =
        app === "spotify"
          ? isSpotifyLink(text)
          : app === "apple"
            ? isAppleMusicLink(text)
            : app === "youtube"
              ? isYouTubePlaylistLink(text)
              : isSpotifyLink(text) || isAppleMusicLink(text) || isYouTubePlaylistLink(text);
      if (!ok) {
        if (text) ui.toast(`That isn't ${what} playlist link.`, "error");
        return;
      }
      void importFromText(text);
    },
  });
}
