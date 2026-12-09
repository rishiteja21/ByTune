/**
 * Updates. The installed app asks GitHub for ByTune's newest release at launch, every six hours and
 * on "Check for updates", and says so when there's one: a button in the top bar, Settings › About,
 * and, once per version, a system notification.
 *
 * Windows installs it from there with electron-updater, which reads the release's latest.yml: Update
 * downloads it, Restart to update installs it and opens ByTune again. Nothing installs without that
 * click (an install on quit can be cut off half way by a shutdown).
 *
 * Linux installs in place too (latest-linux.yml): an AppImage replaces its own file; a deb or rpm
 * package installs through dpkg or rpm behind the system's password prompt. Which one this copy is
 * comes from how it runs (an AppImage says so) and which package manager owns its binary, not from
 * the package-type file electron-builder writes, which the formats built together can mix up.
 *
 * A Mac can't install in place: macOS refuses an update to an app that isn't signed with an Apple
 * Developer ID, and ByTune's Mac builds are signed ad hoc. There, on a Linux copy that came from no
 * package, and whenever an install fails, Download opens the download page instead.
 *
 * The release check reads where github.com/…/releases/latest redirects to: no API, so no rate limit.
 * A dev run checks only with BYTUNE_UPDATE_TEST_VERSION set, and pretends to be that version.
 */
import { app, BrowserWindow, Notification, shell } from "electron";
import type { AppUpdater } from "electron-updater";
import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as persist from "./persist";

const RELEASES = "https://github.com/rishiteja21/ByTune/releases";
export const DOWNLOAD_PAGE = "https://bytune.space";
const FIRST_CHECK_MS = 20_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type UpdateStatus = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
export interface UpdateState {
  status: UpdateStatus;
  /** the version running now */
  current: string;
  /** the newer version, once one is found */
  version?: string;
  /** download progress, 0–100 */
  percent?: number;
  /** what went wrong, in words */
  error?: string;
  /** this app installs updates itself (Windows, and Linux AppImages and packages); elsewhere Download opens `page` */
  installs: boolean;
  /** where a newer version is downloaded by hand */
  page: string;
}

/* ---------------- versions (pure; exported for tests) ---------------- */

const parts = (v: string): number[] | null => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
};

/** `tag` as a version when it's ahead of `current` ("v1.2.0" over "1.1.9" → "1.2.0"), else null. */
export function newerVersion(tag: string, current: string): string | null {
  const a = parts(tag);
  const b = parts(current);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? a.join(".") : null;
  return null;
}

/** The tag GitHub's /releases/latest redirects to (".../releases/tag/v1.2.0"), or null. */
export function tagFromLocation(location: string | null): string | null {
  const m = /\/releases\/tag\/([^/?#]+)\/?$/.exec(location ?? "");
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * Where to download by hand: bytune.space, except on Linux, whose downloads are the release's own
 * files (the AppImage, deb and rpm on GitHub).
 */
export function downloadPage(platform: string): string {
  return platform === "linux" ? `${RELEASES}/latest` : DOWNLOAD_PAGE;
}

/** How a Linux copy updates itself, or null when it can't (run from no package). */
export type LinuxInstall = "appimage" | "deb" | "rpm" | null;

/** Which package format this copy came from: the AppImage runtime sets APPIMAGE; otherwise the package manager that owns the binary. */
export function linuxInstallFrom(appImage: string | undefined, ownedByDpkg: boolean, ownedByRpm: boolean): LinuxInstall {
  if (appImage) return "appimage";
  if (ownedByDpkg) return "deb";
  if (ownedByRpm) return "rpm";
  return null;
}

/* ---------------- state ---------------- */

const testVersion = (): string | undefined => (app.isPackaged ? undefined : process.env.BYTUNE_UPDATE_TEST_VERSION);
const enabled = (): boolean => app.isPackaged || !!testVersion();

let state: UpdateState = { status: "idle", current: "", installs: false, page: DOWNLOAD_PAGE };
let publish: (s: UpdateState) => void = () => undefined;
let openAbout: () => void = () => undefined;

function set(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch };
  publish(state);
}

export function updateState(): UpdateState {
  return state;
}

/** The download page's host, for "Download it from … instead". */
const pageHost = (): string => new URL(state.page).host;

/** Once per version, ever: a system notification, so an update shows while ByTune sits in the tray. */
function notifyOnce(version: string): void {
  const saved = persist.readData("updates") as { notified?: unknown } | null;
  if (saved?.notified === version || !Notification.isSupported()) return;
  void persist.writeData("updates", { notified: version }).catch(() => undefined);
  const note = new Notification({
    title: `ByTune ${version} is available`,
    body: state.installs ? "Click to update." : "Click to download it.",
  });
  note.on("click", () => openAbout());
  note.show();
}

let checking: Promise<void> | null = null;

/** Ask GitHub. An automatic check stays quiet: no "checking", no error, a notification when it finds one. */
export function checkForUpdates(auto = false): Promise<void> {
  if (!enabled()) {
    if (!auto) set({ status: "error", error: "Updates are checked in the installed app." });
    return Promise.resolve();
  }
  // One found and downloading or downloaded: nothing to ask until it's installed.
  if (state.status === "downloading" || state.status === "ready") return Promise.resolve();
  checking ??= (async () => {
    const before = state;
    if (!auto) set({ status: "checking", error: undefined });
    try {
      const res = await fetch(`${RELEASES}/latest`, {
        redirect: "manual",
        headers: { "User-Agent": `ByTune/${state.current}` },
        signal: AbortSignal.timeout(15_000),
      });
      const tag = tagFromLocation(res.headers.get("location"));
      if (!tag) throw new Error(`GitHub answered ${res.status}`);
      const version = newerVersion(tag, state.current);
      if (!version) {
        set({ status: "current", version: undefined, percent: undefined, error: undefined });
        return;
      }
      set({ status: "available", version, percent: undefined, error: undefined });
      if (auto) notifyOnce(version);
    } catch (err) {
      if (auto) set({ status: before.status === "checking" ? "idle" : before.status });
      else set({ status: "error", error: `Couldn't reach GitHub (${err instanceof Error ? err.message : String(err)}).` });
    }
  })().finally(() => (checking = null));
  return checking;
}

/* ---------------- installing (Windows, Linux) ---------------- */

let updater: AppUpdater | null = null;
/** A deb or rpm install, which asks for the system password before the restart. */
let packageInstall = false;
/** The windows put out of sight for that prompt, shown again if the install fails. */
let hidden: BrowserWindow[] = [];

/** Whether the package manager `cmd` answers `args` (dpkg -S / rpm -qf: which package owns this file). */
const answers = (cmd: string, args: string[]): Promise<boolean> =>
  new Promise((resolve) => execFile(cmd, args, { timeout: 10_000 }, (err) => resolve(!err)));

/** This copy's updater on Linux: the AppImage replaces its own file; a deb or rpm goes through its package manager. */
async function linuxUpdater(eu: typeof import("electron-updater")): Promise<AppUpdater> {
  const exe = process.execPath;
  const appImage = process.env.APPIMAGE;
  const deb = !appImage && (await answers("dpkg", ["-S", exe]));
  const rpm = !appImage && !deb && (await answers("rpm", ["-qf", exe]));
  const kind = linuxInstallFrom(appImage, deb, rpm);
  packageInstall = kind === "deb" || kind === "rpm";
  if (kind === "appimage") return new eu.AppImageUpdater();
  if (kind === "deb") return new eu.DebUpdater();
  if (kind === "rpm") return new eu.RpmUpdater();
  throw new Error("this copy of ByTune didn't come from an AppImage, deb or rpm package");
}

async function installer(): Promise<AppUpdater> {
  if (updater) return updater;
  const eu = await import("electron-updater");
  const u = process.platform === "linux" ? await linuxUpdater(eu) : eu.autoUpdater;
  u.autoDownload = false;
  u.autoInstallOnAppQuit = false;
  u.on("download-progress", (p: { percent: number }) => {
    if (state.status === "downloading") set({ percent: Math.min(99, Math.floor(p.percent)) });
  });
  // An install that fails after Restart to update (a password prompt cancelled, a package manager
  // that refused): ByTune stays open, comes back into view and offers the download instead.
  u.on("error", (err: Error) => {
    if (state.status !== "ready") return;
    console.warn("[bytune] update install:", err?.message ?? err);
    set({ status: "error", error: `The update couldn't install. Download it from ${pageHost()} instead.` });
    for (const win of hidden.splice(0)) if (!win.isDestroyed()) win.show();
    openAbout();
  });
  updater = u;
  return u;
}

/** Update: download and get it ready (Windows, Linux), or open the download page (a Mac, or an install that failed). */
export async function installUpdate(): Promise<void> {
  if (state.status === "ready") return restartToUpdate();
  if (state.status === "downloading" || !state.version) return;
  if (!state.installs || state.status === "error") {
    void shell.openExternal(state.page);
    return;
  }
  set({ status: "downloading", percent: 0, error: undefined });
  try {
    const u = await installer();
    const found = await u.checkForUpdates();
    if (!found?.isUpdateAvailable) throw new Error("the release has no update for this app yet");
    await u.downloadUpdate();
    set({ status: "ready", percent: 100 });
  } catch (err) {
    console.warn("[bytune] update:", err instanceof Error ? err.message : err);
    set({ status: "error", percent: undefined, error: `The update couldn't download. Download it from ${pageHost()} instead.` });
  }
}

/** Restart to update: the new version installs (silently on Windows), then ByTune opens again. */
export function restartToUpdate(): void {
  if (state.status !== "ready" || !updater) return;
  const u = updater;
  if (!packageInstall) {
    u.quitAndInstall(true, true);
    return;
  }
  // A deb or rpm install waits on the system's password prompt with ByTune's main process blocked:
  // its windows go out of sight first (given a moment to actually go), so the desktop never calls
  // them unresponsive meanwhile.
  hidden = BrowserWindow.getAllWindows().filter((win) => win.isVisible());
  for (const win of hidden) win.hide();
  setTimeout(() => u.quitAndInstall(true, true), 300);
}

/** This copy installs updates itself: installed on Windows; on Linux an AppImage, or a deb or rpm package (they carry app-update.yml). */
function installsItself(): boolean {
  if (!app.isPackaged) return false;
  if (process.platform === "win32") return true;
  if (process.platform !== "linux") return false;
  return !!process.env.APPIMAGE || fs.existsSync(path.join(process.resourcesPath, "app-update.yml"));
}

/**
 * Start checking: soon after launch, then every six hours. `send` carries each change to the window;
 * `about` brings the window up on Settings › About (a click on the notification).
 */
export function startUpdates(send: (s: UpdateState) => void, about: () => void): void {
  state = {
    status: "idle",
    current: testVersion() ?? app.getVersion(),
    installs: installsItself(),
    page: downloadPage(process.platform),
  };
  publish = send;
  openAbout = about;
  if (!enabled()) return;
  setTimeout(() => void checkForUpdates(true), FIRST_CHECK_MS).unref();
  setInterval(() => void checkForUpdates(true), CHECK_EVERY_MS).unref();
}
