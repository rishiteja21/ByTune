/**
 * Connect Apple Music as the page sees it: connected or not, and the account's library playlists.
 * The sign-in itself never leaves main (electron/apple-music.ts).
 */
import { create } from "zustand";
import { hasBridge, requireBridge } from "./bridge";
import { ipcMessage } from "./spotify";
import { useUI } from "../stores/ui";
import type { ApplePlaylistInfo, AppleStatus } from "../types";

interface AppleMusicState {
  status: AppleStatus;
  playlists: ApplePlaylistInfo[];
  /** the sign-in window is open */
  connecting: boolean;
  refresh(): Promise<void>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
}

export const useAppleMusic = create<AppleMusicState>((set, get) => ({
  status: { connected: false },
  playlists: [],
  connecting: false,
  refresh: async () => {
    if (!hasBridge()) return;
    const bridge = requireBridge();
    const status = await bridge.appleStatus();
    set({ status, ...(status.connected ? {} : { playlists: [] }) });
    if (!status.connected) return;
    try {
      set({ playlists: await bridge.applePlaylists() });
    } catch {
      // the failure is in the status now ("sign-in has ended", "Apple Music changed something")
    }
    set({ status: await bridge.appleStatus() });
  },
  connect: async () => {
    if (get().connecting) return;
    set({ connecting: true });
    try {
      set({ status: await requireBridge().appleConnect() });
      await get().refresh();
    } finally {
      set({ connecting: false });
    }
  },
  disconnect: async () => {
    set({ status: await requireBridge().appleDisconnect(), playlists: [] });
  },
}));

/**
 * Keeps the connected Apple Music account's playlists current: read at start, again when ByTune
 * comes back to the front, and every few minutes — the sidebar lists them beside the library.
 */
export function watchAppleMusic(): () => void {
  let last = 0;
  const reread = (): void => {
    if (Date.now() - last < 15_000) return;
    last = Date.now();
    void useAppleMusic.getState().refresh().catch(() => undefined);
  };
  const whenConnected = (): void => {
    if (useAppleMusic.getState().status.connected) reread();
  };
  reread();
  window.addEventListener("focus", whenConnected);
  const timer = window.setInterval(whenConnected, 5 * 60_000);
  return () => {
    window.removeEventListener("focus", whenConnected);
    window.clearInterval(timer);
  };
}

/** Opens Apple Music's sign-in and says how it went. */
export async function connectAppleMusic(): Promise<boolean> {
  const ui = useUI.getState();
  try {
    await useAppleMusic.getState().connect();
  } catch (err) {
    ui.toast(ipcMessage(err, "Couldn't connect Apple Music."), "error");
    return false;
  }
  const { status } = useAppleMusic.getState();
  if (status.problem) ui.toast(status.problem, "error");
  else if (status.connected) ui.toast("Connected Apple Music", "success");
  return status.connected && !status.problem;
}

/** Disconnect, asking first (the Apple Music page's own menu). */
export function askToDisconnectAppleMusic(): void {
  const ui = useUI.getState();
  ui.openDialog({
    title: "Disconnect Apple Music?",
    body: "ByTune forgets your Apple Music sign-in and its playlists here. Playlists you added to your library stay.",
    confirmLabel: "Disconnect",
    danger: true,
    onConfirm: () => void useAppleMusic.getState().disconnect().then(() => ui.toast("Apple Music disconnected")),
  });
}

/** A library playlist on Apple Music's web player (it opens for the listener signed in there), or the player itself. */
export const appleMusicUrl = (id?: string): string =>
  id ? `https://music.apple.com/library/playlist/${encodeURIComponent(id)}` : "https://music.apple.com";
