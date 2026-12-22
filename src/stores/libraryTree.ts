/**
 * Your Library's open folders, in the left panel: a folder row opens out to show the playlists filed
 * in it, indented under it, the way Spotify's panel does — and stays open across restarts.
 *
 * Kept on this computer only (like the panel widths): a folder open here says nothing about another
 * machine's panel, so it isn't part of the synced account settings.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { coalescedStorage } from "../lib/persist";

interface LibraryTreeState {
  /** ids of the folders open in the panel */
  expanded: string[];
  toggle(folderId: string): void;
  expand(folderId: string): void;
  collapse(folderId: string): void;
}

export const useLibraryTree = create<LibraryTreeState>()(
  persist(
    (set, get) => ({
      expanded: [],
      toggle(folderId) {
        const open = get().expanded.includes(folderId);
        set({ expanded: open ? get().expanded.filter((id) => id !== folderId) : [...get().expanded, folderId] });
      },
      expand(folderId) {
        if (!get().expanded.includes(folderId)) set({ expanded: [...get().expanded, folderId] });
      },
      collapse(folderId) {
        if (get().expanded.includes(folderId)) set({ expanded: get().expanded.filter((id) => id !== folderId) });
      },
    }),
    {
      name: "library-tree",
      storage: coalescedStorage,
      // A folder deleted since it was opened out drops out of the saved list on the next read.
      partialize: ({ expanded }) => ({ expanded }),
      merge: (saved, current) => {
        const value = saved as { expanded?: unknown } | null;
        const expanded = Array.isArray(value?.expanded)
          ? value.expanded.filter((id): id is string => typeof id === "string")
          : [];
        return { ...current, expanded };
      },
    }
  )
);
