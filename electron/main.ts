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
import type { DownloadFormat, Mp3Quality } from "../src/lib/download-format";
import { Agent, setGlobalDispatcher } from "undici";

// Every fetch in this process may take up to 64 KB of response headers. Node stops at 16 KB, and on
// 2026-12-02 YouTube's pages started sending about 17 KB, which broke search and playback for everyone.
setGlobalDispatcher(new Agent({ maxHeaderSize: 64 * 1024 }));

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const isMac = process.platform === "darwin";

// Covers extracted from local files are served to the renderer over this
// scheme; registered privileged so <img> can use it everywhere.
protocol.registerSchemesAsPrivileged([
  { scheme: "localart", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Library internals (BotGuard VM, parser JIT) can throw asynchronously;
// log and keep the app alive instead of dying.
process.on("uncaughtException", (err) => {
  console.error("[bytune] uncaught exception:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[bytune] unhandled rejection:", reason);
});

let mainWindow: BrowserWindow | null = null;
/**
 * Closing the main window hides it and keeps the app running: always on
 * macOS (still playing), and on Windows with "Close to tray" on (music
 * paused; close-to-tray.ts). The close button is not a quit. This flag marks
 * a REAL quit so the hide-on-close guard stands down.
 */
let quitting = false;
/** before-quit can fire twice (window close → quit); the drain must run once. */
let drainStarted = false;
/**
 * Set for the whole app:resetData span. The renderer keeps playing until its
 * reload lands, so listening events arriving in that window belong to the
 * pre-reset session — recording them would re-arm stats flushes that
 * re-create the buckets the reset just deleted (and quit would persist them).
 */
let dataResetActive = false;
/** A room invite link opened before the page took it (bytune://room/CODE). */
let pendingRoomInvite: string | null = null;

/**
 * Every way back to the main window (the tray, the Dock, a second launch, the
 * macOS menu, the miniplayer): the same window, its page still loaded, so the
 * launch intro doesn't play again. A new one only if it's gone, and never
 * while quitting or before the app is ready.
 */
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady() && !quitting) createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/**
 * Settings' "Close to tray" (Windows; on unless turned off). Read
 * from the store's file when a close needs it: the renderer writes settings
 * through at once, so the file is current.
 */
function closeToTrayOn(): boolean {
  const saved = persist.readData("settings") as { state?: { closeToTray?: unknown } } | null;
  return saved?.state?.closeToTray !== false;
}

/**
 * The part of quitting that can't wait, in this order (before-quit, below).
 * It's also all there's time for when Windows ends the session (sign-out,
 * restart, shutdown): before-quit never comes then, and ByTune is often still
 * running in the tray. Runs once.
 */
function startExit(): void {
  if (quitting) return;
  // Mark the real quit BEFORE the drain: the hide-on-close guard must
  // stand down for any close events that fire during shutdown.
  quitting = true;
  // Out of the tray at once: app.exit() would leave the icon there until hovered.
  tray?.destroy();
  tray = null;
  mediaControls.stop();
  stats.flushSync();
  pip.savePipRect();
  // A download cut off by the quit leaves no partial file behind; it restarts from the Downloads list.
  downloads.abandonDownloads();
  // Say "left" to a room while the drain below holds the quit; if it doesn't arrive, the next start does.
  void rooms.leaveRoom().catch(() => undefined);
  // Kick off a final push, then persist sync-meta synchronously: quit
  // cannot await the push, but the meta must record any un-synced local
  // edits (changedAt > syncedAt) so the next boot pushes them instead of
  // letting the pull comparison overwrite them with a stale cloud copy.
  void sync.flushPending();
  sync.flushMetaSync();
}

function iconPath(): string | undefined {
  // Windows: give the window the multi-size .ico so the shell can pick
  // exact-size bitmaps for the taskbar button and preview thumbnails instead
  // of scaling a single raster. macOS keeps the .png (Dock setIcon).
  // Next to the bundled main process (dist-electron/../build, packaged too: the
  // build files ship), as the thumbbar icons are, rather than under
  // app.getAppPath(), which a test launch through scripts/ moves.
  const name = process.platform === "win32" ? "icon.ico" : "icon.png";
  const p = path.join(__dirname, "..", "build", name);
  return fs.existsSync(p) ? p : undefined;
}

/* ------------------------- macOS application menu ------------------------- */

/** Last playback state the renderer pushed; drives the menu checkmarks. */
let menuState: MenuPlaybackState = { playing: false, shuffle: false, repeat: "off" };

function menuWiring(): MenuWiring {
  return {
    sendCommand: (command): void => {
      // The main window may be hidden (macOS close-to-hide) but its renderer
      // stays alive — hidden-window commands keep working, which is the point.
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("menu:command", command);
      }
    },
    backupExport: (): void => {
      void backupExport(mainWindow).catch((err) =>
        console.warn("[bytune] menu backup export failed:", err instanceof Error ? err.message : err)
      );
    },
    backupImport: (): void => {
      void backupImport(mainWindow).catch((err) =>
        console.warn("[bytune] menu backup import failed:", err instanceof Error ? err.message : err)
      );
    },
    showMainWindow,
    checkForUpdates: (): void => showUpdates(true),
  };
}

/** Settings › About in front, where an update shows (the Mac menu's Check for Updates, the update notification). */
function showUpdates(check: boolean): void {
  showMainWindow();
  menuWiring().sendCommand("updates");
  if (check) void updates.checkForUpdates(false);
}

/** (Re)build the macOS app menu from the current playback state. */
function applyMenu(): void {
  if (!isMac) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenu(menuState, menuWiring(), isDev)));
}

/* ------------------------ Windows taskbar thumbbar ------------------------ */

/**
 * Transport buttons on the taskbar preview (hover the taskbar icon):
 * previous · play/pause · next — the surface Spotify shows. Windows only
 * (setThumbarButtons wraps win32 ITaskbarList3; macOS has no taskbar). The
 * play/pause glyph follows the renderer's pushed playback state — the same
 * menu:push-state signal that drives the macOS menu checkmarks — so one
 * renderer push keeps both native surfaces truthful.
 */
const thumbarIcons = new Map<string, NativeImage>();

function thumbarIcon(name: "previous" | "play" | "pause" | "next"): NativeImage {
  let img = thumbarIcons.get(name);
  if (!img) {
    // 1x (16px) + 2x (32px) representations: high-DPI taskbars pick the
    // sharp copy instead of upscaling a blurry 16px bitmap.
    img = nativeImage.createEmpty();
    for (const [scale, file] of [
      [1, `${name}-16.png`],
      [2, `${name}-32.png`],
    ] as const) {
      const p = path.join(__dirname, "assets", "thumbar", file);
      if (fs.existsSync(p)) img.addRepresentation({ scaleFactor: scale, buffer: fs.readFileSync(p) });
    }
    thumbarIcons.set(name, img);
  }
  return img;
}

/** Returns true when the taskbar accepted the buttons (false = too early). */
function applyThumbar(): boolean {
  if (process.platform !== "win32") return true;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const command = (c: MenuCommand) => (): void => menuWiring().sendCommand(c);
  return mainWindow.setThumbarButtons([
    { icon: thumbarIcon("previous"), tooltip: "Previous", click: command("previous") },
    {
      icon: thumbarIcon(menuState.playing ? "pause" : "play"),
      tooltip: menuState.playing ? "Pause" : "Play",
      click: command("play-pause"),
    },
    { icon: thumbarIcon("next"), tooltip: "Next", click: command("next") },
  ]);
}

/* ------------------------------ Windows tray ------------------------------ */

/**
 * Windows: with "Close to tray" on, closing the main window hides it here
 * with the music paused, ByTune still running. A click brings back the same
 * window; the right-click menu (close-to-tray.ts) has the transport and Quit
 * ByTune, its Play or Pause following the same menu:push-state as the
 * thumbbar. Windows only: macOS has the Dock.
 */
let tray: Tray | null = null;

function trayMenu(): Menu {
  return Menu.buildFromTemplate(
    buildTrayMenu(menuState, { sendCommand: menuWiring().sendCommand, showMainWindow, quit: () => app.quit() })
  );
}

function createTray(): void {
  if (process.platform !== "win32" || tray) return;
  const icon = iconPath();
  if (!icon) return;
  try {
    tray = new Tray(icon);
  } catch (err) {
    // No icon, nothing to hide into: closing the window quits instead (closeAction).
    console.warn("[bytune] tray icon unavailable:", err instanceof Error ? err.message : err);
    return;
  }
  tray.setToolTip("ByTune");
  tray.setContextMenu(trayMenu());
  tray.on("click", showMainWindow);
  tray.on("double-click", showMainWindow);
}

function applyTray(): void {
  if (tray && !tray.isDestroyed()) tray.setContextMenu(trayMenu());
}

// The window's own ground: what the page paints, and what shows before it does.
const WINDOW_BG = "#0a0a0a";

// Windows 11 glass under the launch intro: the intro (index.html) opens over the blurred
// desktop, then darkens into the app. Only while it plays: once it has (window:introDone, as the app is
// drawn under it) the window is solid again, so the hand-over composites as an opaque window and the opaque
// app never shows the material at its edges while it resizes. A reload replays the intro, so it brings the
// glass back. Older Windows has no acrylic and opens dark.
function setGlass(on: boolean): void {
  if (process.platform !== "win32" || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (on) {
      mainWindow.setBackgroundColor("#00000000");
      mainWindow.setBackgroundMaterial("acrylic");
    } else {
      mainWindow.setBackgroundMaterial("none");
      mainWindow.setBackgroundColor(WINDOW_BG);
    }
  } catch (err) {
    console.warn("[bytune] window glass:", err);
  }
}

/*
 * The main window reopens the way it was closed (#11, electron/window-state.ts): saved 400 ms after a move,
 * resize or (un)maximize, and at once on close, a hide to the tray or the Dock included.
 */
let windowStateTimer: ReturnType<typeof setTimeout> | null = null;

function saveWindowState(): void {
  if (windowStateTimer) {
    clearTimeout(windowStateTimer);
    windowStateTimer = null;
  }
  const win = mainWindow;
  // Minimized or fullscreen isn't how it should reopen, and Windows reports a minimized window as not
  // maximized: keep the state saved before.
  if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  try {
    persist.writeDataSync("window-state", { ...win.getNormalBounds(), maximized: win.isMaximized() });
  } catch (err) {
    console.warn("[bytune] window-state save failed:", err);
  }
}

function saveWindowStateSoon(): void {
  if (windowStateTimer) clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(saveWindowState, 400);
}

function createWindow(): void {
  const saved = readWindowState(persist.readData("window-state"));
  const place = saved && placeOnScreen(saved, screen.getAllDisplays().map((d) => d.workArea));
  mainWindow = new BrowserWindow({
    ...(place ?? { width: 1280, height: 820 }),
    minWidth: 1000,
    minHeight: 640,
    ...(process.platform === "win32"
      ? { backgroundColor: "#00000000", backgroundMaterial: "acrylic" as const }
      : { backgroundColor: WINDOW_BG }),
    title: "ByTune",
    show: false,
    autoHideMenuBar: true,
    // Frameless look, native behaviour. Windows: the renderer's top bar is a
    // drag surface (move + double-click-maximize) while Windows draws its own
    // caption buttons top-right — so the snap-layout flyout still works.
    // macOS: hiddenInset keeps the native traffic lights (top-left, inset
    // below the app menu bar) and the renderer leaves room for them instead
    // of drawing its own buttons.
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac ? { trafficLightPosition: { x: 20, y: 28 }, zoomToPageWidth: true } : {}),
    // Linux: frameless outright, as on Windows the renderer draws the caption buttons; no desktop's
    // own title bar ever stacks on top of them.
    ...(process.platform === "linux" ? { frame: false } : {}),
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // Closed, the window is hidden (always on macOS, in the tray on
      // Windows) and can stay hidden for hours while music plays: on macOS
      // it plays on, and from the Windows tray the menu, the media keys or
      // the miniplayer can start it. Chromium throttles hidden-window timers
      // (fade curves, stats accumulation, lyric sync all run on JS timers),
      // so the main window must keep full timer resolution.
      backgroundThrottling: false,
    },
  });

  const activityWindow = mainWindow;
  trackWindowActivity(activityWindow, (event) => pip.isTrustedSender(event, activityWindow));

  mainWindow.once("ready-to-show", () => {
    // The first launch opens maximized on Windows and at a normal size on
    // macOS (Spotify's convention); after that, the way it was closed.
    if ((saved ? saved.maximized : !isMac) && !mainWindow?.isMaximized()) mainWindow?.maximize();
    mainWindow?.show();
  });
  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) setGlass(true);
  });

  // Windows taskbar thumbbar: the toolbar can only attach once the window
  // owns a taskbar button, i.e. once it's shown, and again each time it comes
  // back from the tray (hidden, it has no button, and its play/pause may have
  // gone stale meanwhile). If Windows still refuses (shell timing), retry
  // once — every later play/pause re-applies the bar anyway via
  // menu:push-state. Back from the tray it's also repainted twice
  // too: a window made with acrylic can come back blank.
  if (process.platform === "win32") {
    const win = mainWindow;
    let shownBefore = false;
    win.on("show", () => {
      const ok = applyThumbar();
      if (isDev) console.log("[bytune] taskbar thumbbar:", ok ? "attached" : "deferred");
      if (!ok) setTimeout(applyThumbar, 1500);
      if (shownBefore) {
        for (const delay of [0, 32]) {
          setTimeout(() => {
            if (!win.isDestroyed()) win.webContents.invalidate();
          }, delay);
        }
      }
      shownBefore = true;
    });
  }

  // Keep the renderer's maximize/restore button icon in sync.
  const sendMaximized = (): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("window:maximized", mainWindow.isMaximized());
    }
  };
  mainWindow.on("maximize", sendMaximized);
  mainWindow.on("unmaximize", sendMaximized);
  mainWindow.on("resize", saveWindowStateSoon);
  mainWindow.on("move", saveWindowStateSoon);
  mainWindow.on("maximize", saveWindowStateSoon);
  mainWindow.on("unmaximize", saveWindowStateSoon);

  // Keyboard shortcuts live in the renderer (a window keydown listener). A
  // focused WINDOW alone isn't enough: after alt-tabbing back the webContents
  // itself can hold no keyboard focus — the last click inside may have been on
  // the drag-region title bar — and shortcuts then do nothing until a click
  // refocuses the page. Re-focus the page whenever the window becomes active:
  // Space works immediately (Spotify-style), and never fires for another app
  // because the renderer only receives keys while this window is focused.
  // In-page focus (search field, inputs) is unaffected by webContents.focus().
  mainWindow.on("focus", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.focus();
    // Back to ByTune: another device's changes show up right away (Drive accounts).
    sync.checkSoon();
  });
  mainWindow.on("restore", () => sync.checkSoon());

  // Mirror native fullscreen to the renderer: F11 is handled here, while the
  // cinematic view (NowPlaying) drives it over IPC — the renderer tracks the
  // state either way (Escape leaves it; NowPlaying closes if it goes away).
  // NB: the value comes from the event itself, never from isFullScreen():
  // on Windows the flag is still stale while these fire, so reading it here
  // reports the state being left, not the one being entered.
  const sendFullScreen = (fs: boolean): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("window:fullscreen", fs);
    }
  };
  mainWindow.on("enter-full-screen", () => sendFullScreen(true));
  mainWindow.on("leave-full-screen", () => sendFullScreen(false));

  pip.restrictNavigation(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Keep explicit web links in the system browser, never in a privileged window.
    try {
      const target = new URL(url);
      if (target.protocol === "http:" || target.protocol === "https:") {
        void shell.openExternal(target.href).catch((err) => console.warn("[bytune] external browser unavailable:", err.message));
      }
    } catch { /* malformed URL */ }
    return { action: "deny" };
  });
  void mainWindow.loadURL(pip.rendererUrl()).catch((err) => {
    console.warn("[bytune] main window load failed:", err instanceof Error ? err.message : err);
  });

  // A crashed renderer left a blank window with the music stopped. Reload it,
  // but give up after a few crashes in a row (a crash on load would loop).
  let crashes = 0;
  let crashReset: NodeJS.Timeout | null = null;
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.warn(`[bytune] renderer gone (${details.reason}, exit ${details.exitCode})`);
    if (details.reason === "clean-exit" || !mainWindow || mainWindow.isDestroyed()) return;
    crashes += 1;
    if (crashReset) clearTimeout(crashReset);
    crashReset = setTimeout(() => (crashes = 0), 60_000);
    if (crashes > 3) return;
    void mainWindow.loadURL(pip.rendererUrl()).catch(() => undefined);
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    // DevTools are a development convenience, not a shipping feature.
    if (isDev && input.type === "keyDown" && input.key === "F12") {
      mainWindow?.webContents.toggleDevTools();
    }
    // Chrome-style F11: toggle plain OS fullscreen (window covers the screen,
    // taskbar hidden). Swallowed before it reaches the page — it must work
    // with a text field focused, and the renderer follows via the
    // enter/leave-full-screen events above, not the key itself.
    if (input.type === "keyDown" && input.key === "F11") {
      event.preventDefault();
      mainWindow?.setFullScreen(!mainWindow.isFullScreen());
    }
  });

  // Closing hides the window instead (close-to-tray.ts). macOS: the red close
  // button and Cmd+W, and the music plays on (Apple Music / Spotify
  // behaviour); the Dock brings it back via the activate handler. Windows,
  // with "Close to tray" on: the close button, Alt+F4 and the taskbar's Close
  // window put it in the tray with the music paused; the tray icon brings it
  // back. Only a real quit (Cmd+Q, Dock → Quit, the tray's Quit ByTune)
  // destroys it.
  mainWindow.on("close", (event) => {
    const win = mainWindow;
    if (!win) return;
    saveWindowState();
    const action = closeAction({
      platform: process.platform,
      quitting,
      fullScreen: win.isFullScreen(),
      closeToTray: process.platform === "win32" && closeToTrayOn(),
      trayShown: !!tray && !tray.isDestroyed(),
    });
    if (action === "close") return;
    event.preventDefault();
    if (action === "leave-fullscreen") {
      win.setFullScreen(false);
      return;
    }
    // The same pause as the player's own button (an absolute pause: never starts anything).
    if (action === "tray") menuWiring().sendCommand("pause");
    hideWindow(win);
  });

  // Windows sign-out, restart or shutdown: before-quit never comes, so save
  // what can be saved at once (startExit).
  mainWindow.on("session-end", startExit);

  mainWindow.on("closed", () => {
    mainWindow = null;
    // The miniplayer floats above other apps but is not a stand-alone app:
    // closing the main window for real (not hiding it) takes the native PiP
    // with it (and quits).
    pip.closePip();
  });
}

/** googlevideo rejects media requests that carry a foreign Referer/Origin. */
function stripMediaReferer(): void {
  const cleanUA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["*://*.googlevideo.com/*", "*://*/*videoplayback*"] },
    (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      delete requestHeaders["Referer"];
      delete requestHeaders["Origin"];
      // A clean browser UA — Electron's own UA can get flagged.
      requestHeaders["User-Agent"] = cleanUA;
      callback({ requestHeaders });
    }
  );
  session.defaultSession.webRequest.onCompleted(
    { urls: ["*://*.googlevideo.com/*", "*://*/*videoplayback*"] },
    (details) => {
      if (details.statusCode >= 400) {
        console.warn(
          `[bytune] media request failed: HTTP ${details.statusCode} ${details.error ?? ""} ${details.url.slice(0, 110)}`
        );
      }
    }
  );
}

// Exact names used by renderer persistence; internal stores are main-only.
const RENDERER_STORES = new Set([
  "settings",
  "panel-layout",
  "library",
  "player",
  "recent-searches",
  "listening-signals",
  "artist-meta-cache",
  "artist-bundle-cache",
  "artist-about-cache",
  "home-market-cache",
  "lyrics-nudges",
  "recent-items",
  "explore-covers",
  "listen-journal",
  "home-engagement",
]);
function assertRendererStore(name: unknown): asserts name is string {
  if (typeof name !== "string" || !RENDERER_STORES.has(name)) throw new Error("Store not allowed");
}

/* ------------------------------------------------------------------ */
/* Google Drive accounts                                               */
/* ------------------------------------------------------------------ */

let driveCloud: DriveCloud | null = null;

/** The session as the page sees it: a Drive account also says whether Google wants a fresh sign-in. */
function sessionView(): auth.SessionInfo & { googleSignInNeeded?: boolean } {
  const info = auth.sessionInfo();
  return info.kind === "drive" ? { ...info, googleSignInNeeded: google.needsSignIn() || !google.identity() } : info;
}

function sendAuthChanged(): void {
  try {
    mainWindow?.webContents.send("auth:changed", sessionView());
  } catch {
    /* window gone */
  }
}

/** The Drive cloud for this Drive account (a name another device saved comes back through it). */
function cloudFor(userId: string): DriveCloud {
  if (!driveCloud || driveCloud.owner !== userId) {
    driveCloud = new DriveCloud(userId, (name) => {
      void auth.adoptDriveName(name).then((changed) => changed && sendAuthChanged(), () => undefined);
    });
  }
  return driveCloud;
}

/** The signed-in Drive account's cloud, or null (no Drive account, or Google wants a fresh sign-in). */
function currentDrive(): DriveCloud | null {
  const s = auth.sessionInfo();
  if (s.mode !== "account" || s.kind !== "drive" || !s.userId || google.needsSignIn() || !google.identity()) return null;
  return cloudFor(s.userId);
}

/** A Google profile name as a display name: tidied and cut to the length a display name can be. */
function googleDisplayName(name: string): string | null {
  const clean = normalizeDisplayName([...normalizeDisplayName(name)].slice(0, DISPLAY_NAME_MAX).join(""));
  return clean && !displayNameProblem(clean) ? clean : null;
}

type ServerAccount = { client: NonNullable<ReturnType<typeof auth.getClient>>; userId: string };

/** Rooms show this person's name: the Rooms server keeps a copy for their account there. */
async function shareNameWithRooms(account: ServerAccount, name: string | null | undefined): Promise<void> {
  if (!name) return;
  const { error } = await account.client.from("display_names").upsert({ user_id: account.userId, name });
  if (error) console.warn("[bytune] rooms name:", error.message);
}

/**
 * Who is in Rooms: a ByTune account with its own session, a Drive account through its Google sign-in
 * (rooms-auth.ts), signed in on the Rooms server the first time it's needed.
 */
async function roomsAccountNow(): Promise<rooms.RoomsAccount> {
  const s = auth.sessionInfo();
  if (s.mode !== "account" || !s.userId) throw new Error("Rooms need an account: sign in first.");
  if (s.kind === "drive") {
    const account = await roomsAuth.roomsAccount(s.userId);
    await shareNameWithRooms(account, s.displayName);
    return account;
  }
  const c = auth.getClient();
  if (!c) throw new Error("Rooms need an account: sign in first.");
  return { client: c, userId: s.userId };
}

/**
 * A Drive account that moved from ByTune's server, until accounts close: uploads another computer
 * still on an older ByTune made there since are brought in, sent up to Drive, then deleted there.
 * After accounts close the old session is simply forgotten.
 */
async function catchUpWithServer(): Promise<void> {
  const profile = auth.readProfile();
  if (profile?.mode !== "account" || profile.kind !== "drive") return;
  if (!accountsOpen()) {
    if (profile.legacyUserId) await auth.dropLegacySession();
    return;
  }
  // A Google sign-in that couldn't finish looking for its old ByTune account (the server was out of reach).
  if (profile.lookForOld) await transition.serializeData(() => bringOldGoogleLibrary());
  const legacyUserId = auth.readProfile()?.legacyUserId;
  if (!legacyUserId) return;
  // The old account's own session (a move), or the Google sign-in's on the server (a Google account's old one).
  let legacy = auth.legacyAccount();
  if (legacy?.userId !== legacyUserId) {
    const viaGoogle = profile.userId ? await roomsAuth.currentRoomsAccount(profile.userId) : null;
    legacy = viaGoogle?.userId === legacyUserId ? viaGoogle : null;
  }
  if (!legacy) return;
  const server = legacy;
  await transition.serializeData(async () => {
    const brought = await sync.importLegacyExclusive(server.client, server.userId);
    if (brought.length > 0) await sync.syncNowExclusive();
    await sync.dropLegacyCopy(server.client, server.userId);
  });
}

/**
 * A Google account that also had a ByTune account (the old "Continue with Google" made one on
 * ByTune's server), until accounts close: signing in with Google brings that library in, as a move
 * does. The server is asked first, without signing in, whether there's one (migration 0007): someone
 * new never touches it. On a yes, the Rooms sign-in lands in that old account; what's there is merged
 * in, goes up to Drive, and only then goes from the server. Runs with data access held; until it has
 * run once, each launch tries again.
 */
async function bringOldGoogleLibrary(): Promise<void> {
  const profile = auth.readProfile();
  if (profile?.mode !== "account" || profile.kind !== "drive" || !profile.userId || !accountsOpen()) return;
  if (await auth.googleAccountHasLibrary(profile.userId.replace(/^google:/, ""))) {
    const server = await roomsAuth.roomsAccount(profile.userId);
    await auth.setOldAccount({ legacyUserId: server.userId });
    const brought = await sync.importLegacyExclusive(server.client, server.userId);
    if (brought.length > 0) await sync.syncNowExclusive();
    await sync.dropLegacyCopy(server.client, server.userId);
  }
  await auth.setOldAccount({ lookForOld: undefined });
}

/** Dev builds only: a stand-in Google (sign-in and Drive) on this computer, for trying the flows without an account. */
function useDevGoogle(): void {
  const base = app.isPackaged ? "" : (process.env.BYTUNE_DEV_GOOGLE ?? "");
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) return;
  // No real browser opens: after a moment the stand-in answers as the person would (tests/fixtures/fake-google.mjs).
  const approve = async (url: string): Promise<void> => {
    await new Promise((r) => setTimeout(r, 2500));
    const asked = new URL(url).searchParams;
    const page = new URL("/approve", base);
    for (const key of ["redirect_uri", "state", "code_challenge", "scope"]) page.searchParams.set(key, asked.get(key) ?? "");
    const hop = await fetch(page, { redirect: "manual" });
    const back = hop.headers.get("location");
    if (back) await fetch(back);
  };
  google.configureForTest({ endpoints: { auth: `${base}/o/oauth2/v2/auth`, token: `${base}/token` }, clientId: "bytune-dev.apps.googleusercontent.com", clientSecret: "dev", open: approve });
  drive.configureForTest({ api: `${base}/drive/v3`, upload: `${base}/upload/drive/v3` });
  console.log("[bytune] dev: Google sign-in and Drive go to", base);
}

import { approvedDirs, approveDir, registerIpc as registerIpcImpl } from "./ipc";

/* --------------------- audio files opened with ByTune --------------------- */

/** Paths from the OS (Open with, a double-click, a second launch, macOS open-file) or dropped on the
 *  window, gathered for a moment so ten files opened together in Explorer play as one batch, in order. */
const openPaths: string[] = [];
let openTimer: ReturnType<typeof setTimeout> | null = null;
/** Read batches waiting for the renderer, which takes them at startup or when pinged. */
const openedBatches: { tracks: locallib.LocalTrack[]; unplayable: string[] }[] = [];

function queueOpen(paths: string[]): void {
  if (!paths.length) return;
  openPaths.push(...paths);
  openTimer ??= setTimeout(() => {
    openTimer = null;
    const batch = openPaths.splice(0);
    void app
      .whenReady()
      .then(() => locallib.openFiles(batch))
      .then((opened) => {
        if (!opened.tracks.length && !opened.unplayable.length) return;
        openedBatches.push(opened);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("files:opened");
      })
      .catch((err) => console.warn("[bytune] opening files failed:", err instanceof Error ? err.message : err));
  }, 300);
}

/** Audio files among launch arguments: Windows and Linux hand "Open with" files over this way. */
const audioArgs = (argv: string[]): string[] => audioFilesIn(argv.slice(1));

/** Wire the IPC handlers to this module's window, download and account state. */
function registerIpc(): void {
  registerIpcImpl({
    get mainWindow() { return mainWindow; },
    get menuState() { return menuState; },
    set menuState(v) { menuState = v; },
    get dataResetActive() { return dataResetActive; },
    set dataResetActive(v) { dataResetActive = v; },
    get driveCloud() { return driveCloud; },
    set driveCloud(v) { driveCloud = v; },
    get pendingRoomInvite() { return pendingRoomInvite; },
    set pendingRoomInvite(v) { pendingRoomInvite = v; },
    applyMenu,
    applyThumbar,
    applyTray,
    assertRendererStore,
    bringOldGoogleLibrary,
    cloudFor,
    currentDrive,
    googleDisplayName,
    queueOpen,
    sendAuthChanged,
    sessionView,
    setGlass,
    shareNameWithRooms,
    openedBatches,
  });
}

const gotLock =
  process.env.BYTUNE_ALLOW_MULTI === "1" || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Windows shows an app's notifications (a new version) under its Start menu shortcut's ID, which the
  // installer sets to the appId; the media helper (media-helper.cs) speaks for the same one.
  if (process.platform === "win32") app.setAppUserModelId("com.bytune.music");
  // Windows: ByTune's own media session replaces Chromium's (full-size cover
  // in the media flyout); the switch it sets only works before app ready.
  mediaControls.init();
  let oauthReady = false;
  let pendingOAuthUrl: string | undefined;
  const oauthFromUrl = (url: string): void => {
    // A room invite (bytune://room/CODE) goes to the page, which asks before joining.
    if (/^bytune:\/\/room\//i.test(url)) {
      const code = roomCodeIn(url);
      if (!code) return;
      pendingRoomInvite = code;
      try {
        mainWindow?.webContents.send("room:invite");
      } catch {
        /* the page takes it when it starts (room:takeInvite) */
      }
      return;
    }
    if (!oauthReady) {
      pendingOAuthUrl = url;
      return;
    }
    void auth.handleOAuthCallback(url).catch((err) => console.warn("[bytune] oauth callback:", err.message));
  };
  const bootUrl = process.argv.find((a) => a.startsWith("bytune://"));
  if (bootUrl) oauthFromUrl(bootUrl);
  queueOpen(audioArgs(process.argv));
  app.on("open-url", (event, url) => {
    event.preventDefault();
    oauthFromUrl(url);
  });
  // macOS: Finder's Open With / a double-click on a file ByTune is set up to open.
  app.on("open-file", (event, file) => {
    event.preventDefault();
    queueOpen([file]);
  });
  app.on("second-instance", (_event, argv) => {
    // Opening ByTune again (Start, a shortcut, an audio file, a link) brings
    // back the running window, from the tray too.
    showMainWindow();
    const url = argv.find((a) => a.startsWith("bytune://"));
    if (url) oauthFromUrl(url);
    queueOpen(audioArgs(argv));
  });

  void app.whenReady().then(() => {
    if (isMac) {
      applyMenu();
      app.setAboutPanelOptions({
        applicationName: "ByTune",
        applicationVersion: app.getVersion(),
        copyright: "Licensed under GPL-3.0",
      });
      if (isDev) {
        // The packaged bundle gets its Dock icon from the .icns in the app
        // bundle; dev runs would otherwise show the stock Electron icon.
        const icon = iconPath();
        if (icon) {
          try {
            app.dock?.setIcon(icon);
          } catch {
            /* cosmetic only */
          }
        }
      }
    } else {
      Menu.setApplicationMenu(null);
    }
    persist.migrateLegacyData();
    transition.initializeOwner();
    pip.bindMainWindowGetter(() => mainWindow, showMainWindow);
    auth.registerProtocol();
    auth.initInstallMarker();
    useDevGoogle();
    sync.bindClient(auth.getClient);
    sync.bindDriveCloud(currentDrive);
    rooms.bindRoomsAccount(roomsAccountNow);
    sync.bindRestoredNotifier((stores, seq) => {
      try {
        mainWindow?.webContents.send("sync:restored", { stores, seq });
      } catch {
        /* window gone */
      }
    });
    void auth.initAuth().then(() => {
      // Signed-in session restored from the sealed token — back up now and
      // pull anything newer (covers offline edits made while signed out of
      // the network, not the guest flow, which never syncs).
      if (auth.sessionInfo().mode === "account") void sync.syncNow().catch(() => undefined);
      // The account's display name: another device may have changed it, or one saved here goes up now.
      void auth.syncDisplayName().then((changed) => {
        try {
          if (changed) mainWindow?.webContents.send("auth:changed", auth.sessionInfo());
        } catch {
          /* window gone */
        }
      });
      // A room ByTune quit or crashed in is left; the page puts the listener's queue back.
      void rooms.recover().catch(() => undefined);
      // A Drive account that moved: uploads an older ByTune made on ByTune's server since come in.
      void catchUpWithServer().catch((err) => console.warn("[bytune] uploads from an older ByTune:", err instanceof Error ? err.message : err));
      // Local Music covers cached the old way (a full-size copy per song) go to one small file per cover, once.
      setTimeout(() => void locallib.upgradeArtCache().catch((err) => console.warn("[bytune] local covers:", err instanceof Error ? err.message : err)), 8000);
    });
    // Drive accounts notice another device's changes on their own (sync.ts): every few seconds while
    // ByTune is the active window, less often behind other windows; becoming active looks right away.
    sync.startWatching(() => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());
    // Back from sleep in a room: measure the clock again and catch up. Drive looks for changes too.
    powerMonitor.on("resume", () => {
      rooms.resync();
      sync.checkSoon();
    });
    // Going to sleep (a closed lid too), or another macOS user taking the screen (#36): stop here, so
    // nothing plays or streams for nobody. Locking the screen and the screen saver keep the music.
    const pauseAway = (): void => menuWiring().sendCommand("pause-away");
    powerMonitor.on("suspend", pauseAway);
    powerMonitor.on("user-did-resign-active", pauseAway);
    void downloads.defaultDownloadDir().then(approveDir);
    try {
      approveDir(downloads.exportDownloadDir());
    } catch {
      /* music library path may be unavailable; approved lazily on download */
    }
    const lib = locallib.readLocalLibrary();
    for (const f of lib.folders) approveDir(f.path);
    for (const d of (persist.readData("approved-dirs") as string[] | null) ?? []) {
      if (typeof d === "string") approvedDirs.add(path.resolve(d));
    }

    protocol.handle("localart", (req) => {
      // For localart://<hash>.<ext> the filename lands in `hostname` and
      // `pathname` is "/" — stitch them and trim the dangling separator or
      // the art-name regex below rejects every request. A malformed percent
      // sequence must 404, not throw out of the handler.
      let name: string;
      try {
        const u = new URL(req.url);
        name = decodeURIComponent(u.hostname + u.pathname).replace(/^\/+|\/+$/g, "");
      } catch {
        return new Response("not found", { status: 404 });
      }
      const art = locallib.readArtFile(name);
      if (!art) return new Response("not found", { status: 404 });
      return new Response(new Uint8Array(art.data), { headers: { "Content-Type": art.mime } });
    });
    app.on("before-quit", (event) => {
      // A draining quit ends with app.exit(), which skips this event. Any other
      // quit meanwhile (window-all-closed sends one when the drain closes the
      // window) waits for it instead of cutting the drain short.
      if (drainStarted) {
        event.preventDefault();
        return;
      }
      // The real-quit flag first, then what has to be saved at once.
      startExit();
      // Close-time durability: the renderer's last coalesced writes and any
      // queued ownership work may still be in flight when the window dies.
      // Hold quit for a bounded drain — the final player write lands unless
      // something is genuinely stuck, in which case we quit anyway.
      drainStarted = true;
      event.preventDefault();
      const timeout = setTimeout(() => {
        console.warn("[bytune] shutdown drain timed out; quitting");
        app.exit(0);
      }, 3000).unref();
      // Close the window first: its pagehide sends the renderer's pending
      // writes. app.exit() alone destroys it without unload events, so a quit
      // through app.quit() (Cmd+Q, Dock → Quit, the Quit menu item) lost them.
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      const closed = win
        ? new Promise<void>((resolve) => {
            win.once("closed", () => resolve());
            win.close();
          })
        : Promise.resolve();
      closed
        .then(() => transition.drainData())
        .then(() => persist.drainWrites())
        .catch((err) => console.warn("[bytune] shutdown drain failed:", err))
        .finally(() => {
          clearTimeout(timeout);
          app.exit(0);
        });
    });
    oauthReady = true;
    if (pendingOAuthUrl) oauthFromUrl(pendingOAuthUrl);
    pendingOAuthUrl = undefined;
    stripMediaReferer();
    // Output-device picker: Chromium hides device labels/ids behind a capture
    // permission, and the renderer's one-time getUserMedia unlock is only
    // deterministic if the session approves it — Electron's implicit default
    // made that depend on build flags. Keep Electron's approve-all behavior
    // but pinned explicitly, so the picker works the same everywhere.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(true);
    });
    session.defaultSession.setPermissionCheckHandler(() => true);
    registerIpc();
    // Replay lives behind registerIpc's write hook: initStats runs the
    // one-time legacy recovery, and any months it recovers must be announced
    // to the sync engine — which is only possible once that hook is wired.
    stats.initStats();
    void startStreamProxy().catch((err) => console.warn("[bytune] stream proxy failed:", err));
    createWindow();
    createTray();
    updates.startUpdates(
      (s) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("updates:changed", s);
      },
      () => showUpdates(false)
    );
    mediaControls.start({
      onAction: (action) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("media:action", action);
      },
      readLocalArt: (thumb) => locallib.readLocalArtThumb(thumb)?.data ?? null,
    });
    // macOS Dock re-open: bring the hidden main window back, recreate it
    // only if it was actually destroyed (real quit never reaches here).
    app.on("activate", showMainWindow);
  });

  app.on("window-all-closed", () => {
    // macOS: the app keeps running when its windows close (close-to-hide
    // above means the main window is hidden, not destroyed) — quit comes
    // from Cmd+Q / Dock → Quit, which goes through before-quit. Windows hides
    // into the tray the same way, so this only comes when the window really
    // closes there: "Close to tray" off, or no tray icon.
    if (!isMac) app.quit();
  });
}
