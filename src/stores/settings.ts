/** User settings (persisted). Dark theme only — no theme switching. */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { storage } from "../lib/persist";
import type { MatchLanguage } from "../../electron/track-match";
import {
  DEFAULT_DOWNLOAD_FORMAT,
  DEFAULT_DOWNLOAD_GAIN_DB,
  DEFAULT_MP3_QUALITY,
  normalizeDownloadFormat,
  normalizeDownloadGainDb,
  normalizeMp3Quality,
  type DownloadFormat,
  type Mp3Quality,
} from "../lib/download-format";

export type { DownloadFormat, Mp3Quality } from "../lib/download-format";
import {
  DEFAULT_DOWNLOAD_NAME_PARTS,
  DEFAULT_PLAYLIST_NUMBER_MODE,
  DEFAULT_PLAYLIST_NUMBER_PATTERN,
  normalizeDownloadNameParts,
  normalizePlaylistNumberMode,
  normalizePlaylistNumberPattern,
  type DownloadNamePart,
  type PlaylistNumberMode,
} from "../lib/download-filenames";

export type { DownloadNamePart, PlaylistNumberMode } from "../lib/download-filenames";
import {
  DEFAULT_DOWNLOAD_GROUPING,
  normalizeDownloadGrouping,
  type DownloadGrouping,
} from "../lib/download-folders";

export type { DownloadGrouping } from "../lib/download-folders";
export type StreamQuality = "low" | "medium" | "high" | "lossless";
export type DownloadQuality = "standard" | "high" | "lossless";

/** Volume leveling: the loudness every stream is brought to, or off. */
export type LoudnessLevel = "off" | "quiet" | "normal" | "loud";
export const LOUDNESS_LABEL: Record<LoudnessLevel, string> = {
  off: "Off",
  quiet: "Quiet",
  normal: "Normal",
  loud: "Loud",
};

/** A saved equalizer curve: one dB value per band (EQ_BANDS in lib/audio). */
export interface EqPreset {
  name: string;
  gains: number[];
}
/** Saved presets kept; the oldest goes first. */
export const EQ_PRESET_LIMIT = 20;

export const STREAM_QUALITY_LABEL: Record<StreamQuality, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  lossless: "Lossless",
};

export const DOWNLOAD_QUALITY_LABEL: Record<DownloadQuality, string> = {
  standard: "Standard",
  high: "High",
  lossless: "Lossless",
};

interface SettingsState {
  /* Downloads */
  downloadDir: string | null;
  downloadQuality: DownloadQuality;
  /** File type for new downloads: M4A (the default) or MP3 transcoded inside ByTune. */
  downloadFormat: DownloadFormat;
  /** Output quality for MP3 downloads. */
  mp3Quality: Mp3Quality;
  /** Volume change in dB applied to saved MP3 files only (-12..+12, 0 = original level). Playback is not affected. */
  downloadGainDb: number;
  /** Save playlist downloads in a folder named after the playlist inside the download folder. */
  downloadPlaylistFolders: boolean;
  /** Group downloads in folders by artist, genre, album or playlist. Off by default. */
  downloadGrouping: DownloadGrouping;
  /** Which parts go in a saved file name, in order. The default keeps `Artist - Title`. */
  downloadNameParts: DownloadNamePart[];
  /** Where a playlist track number goes in a playlist file name. Off by default. */
  playlistNumberMode: PlaylistNumberMode;
  /** Custom pattern for playlist track numbers: tokens {number}, {artist}, {title}, {genre}, {playlist}. */
  playlistNumberPattern: string;
  exportDownloads: boolean;

  /* Playback */
  streamingQuality: StreamQuality;
  crossfadeSeconds: number;
  smartFade: boolean;
  skipSilence: boolean;
  autoplay: boolean;
  /** 0.5..2 — persisted playback speed (pitch-preserving) */
  playbackSpeed: number;
  /** Audio output device (setSinkId). "" follows the system default. */
  audioSinkId: string;
  /** 10-band graphic EQ; gains in dB (−12..+12), one per EQ_BANDS entry */
  eqEnabled: boolean;
  eqGains: number[];
  /** the listener's own EQ presets (synced; validated in cloud-payload/backup-transfer) */
  eqPresets: EqPreset[];
  /** lower the level only when EQ boosts would clip at the current volume */
  eqAutoHeadroom: boolean;
  /** volume leveling target (lib/audio LOUDNESS_TARGETS) */
  loudnessLevel: LoudnessLevel;

  /* Importing */
  /** which language's version of a song an import or Spotify playlist prefers ("" = any) */
  matchLanguage: MatchLanguage | "";

  /* Appearance */
  reduceAnimation: boolean;
  reduceDynamicBlur: boolean;
  liquidGlass: boolean;
  fullBleedArtwork: boolean;
  legacyMeshGradient: boolean;
  animatedCanvas: boolean;
  syncedLyrics: boolean;
  blurUnfocusedLyrics: boolean;
  /** show a Latin-letters reading under lyrics in other scripts */
  romanizeLyrics: boolean;
  /** seconds this device shows lyrics later (+) or earlier (−) — headphone
      delay is per device, so it never syncs (DEVICE_SETTINGS_FIELDS) */
  lyricsOffset: number;

  /* Local music */
  localMusicFolder: string | null;
  filterNonMusicAudio: boolean;

  /* Miscellaneous */
  dontRepeatSuggestions: boolean;
  hideVolumeBar: boolean;
  /** Windows: closing the window hides ByTune in the tray, music paused (electron/close-to-tray.ts). This device's own. */
  closeToTray: boolean;
  /** Your own profile picture: a small square JPEG data URL (lib/imagePick), "" for the coloured letter.
      Settings switch with the account and sync with it, so the photo does too. */
  profilePhoto: string;
  /** Sidebar shortcuts you've hidden: "spotify", "replay", "downloads", "local". Liked Songs always shows. */
  hiddenShortcuts: string[];

  setDownloadDir(dir: string | null): void;
  setDownloadQuality(q: DownloadQuality): void;
  setDownloadFormat(format: DownloadFormat): void;
  setMp3Quality(quality: Mp3Quality): void;
  setDownloadGainDb(gainDb: number): void;
  setDownloadPlaylistFolders(v: boolean): void;
  setDownloadGrouping(v: DownloadGrouping): void;
  setDownloadNameParts(parts: DownloadNamePart[]): void;
  setPlaylistNumberMode(mode: PlaylistNumberMode): void;
  setPlaylistNumberPattern(pattern: string): void;
  setExportDownloads(v: boolean): void;
  setStreamingQuality(q: StreamQuality): void;
  setCrossfadeSeconds(v: number): void;
  setSmartFade(v: boolean): void;
  setSkipSilence(v: boolean): void;
  setAutoplay(v: boolean): void;
  setPlaybackSpeed(v: number): void;
  setAudioSinkId(sinkId: string): void;
  setEqEnabled(v: boolean): void;
  setEqGains(gains: number[]): void;
  saveEqPreset(name: string, gains: number[]): void;
  renameEqPreset(from: string, to: string): void;
  deleteEqPreset(name: string): void;
  setEqAutoHeadroom(v: boolean): void;
  setLoudnessLevel(level: LoudnessLevel): void;
  setMatchLanguage(language: MatchLanguage | ""): void;
  setReduceAnimation(v: boolean): void;
  setReduceDynamicBlur(v: boolean): void;
  setLiquidGlass(v: boolean): void;
  setFullBleedArtwork(v: boolean): void;
  setLegacyMeshGradient(v: boolean): void;
  setAnimatedCanvas(v: boolean): void;
  setSyncedLyrics(v: boolean): void;
  setBlurUnfocusedLyrics(v: boolean): void;
  setRomanizeLyrics(v: boolean): void;
  setLyricsOffset(seconds: number): void;
  setLocalMusicFolder(v: string | null): void;
  setFilterNonMusicAudio(v: boolean): void;
  setDontRepeatSuggestions(v: boolean): void;
  setHideVolumeBar(v: boolean): void;
  setProfilePhoto(photo: string): void;
  setShortcutHidden(key: string, hidden: boolean): void;
  setCloseToTray(v: boolean): void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      downloadDir: null,
      downloadQuality: "lossless",
      downloadFormat: DEFAULT_DOWNLOAD_FORMAT,
      mp3Quality: DEFAULT_MP3_QUALITY,
      downloadGainDb: DEFAULT_DOWNLOAD_GAIN_DB,
      downloadPlaylistFolders: false,
      downloadGrouping: DEFAULT_DOWNLOAD_GROUPING,
      downloadNameParts: [...DEFAULT_DOWNLOAD_NAME_PARTS],
      playlistNumberMode: DEFAULT_PLAYLIST_NUMBER_MODE,
      playlistNumberPattern: DEFAULT_PLAYLIST_NUMBER_PATTERN,
      exportDownloads: false,

      streamingQuality: "high",
      crossfadeSeconds: 0,
      smartFade: false,
      skipSilence: false,
      // On for new installs. Existing installs keep their stored value and
      // get a one-time offer when their queue first runs out (lib/autoplay).
      autoplay: true,
      playbackSpeed: 1,
      audioSinkId: "",
      eqEnabled: false,
      eqGains: Array(10).fill(0),
      eqPresets: [],
      eqAutoHeadroom: true,
      loudnessLevel: "loud",
      matchLanguage: "",

      reduceAnimation: false,
      reduceDynamicBlur: false,
      liquidGlass: true,
      fullBleedArtwork: true,
      legacyMeshGradient: false,
      animatedCanvas: false,
      syncedLyrics: true,
      blurUnfocusedLyrics: true,
      romanizeLyrics: false,
      lyricsOffset: 0,

      localMusicFolder: null,
      filterNonMusicAudio: true,

      dontRepeatSuggestions: false,
      hideVolumeBar: false,
      // On by default: the main process reads it from this store's file when the window closes.
      closeToTray: true,
      profilePhoto: "",
      hiddenShortcuts: [],

      setDownloadDir: (downloadDir) => set({ downloadDir }),
      setDownloadQuality: (downloadQuality) => set({ downloadQuality }),
      setDownloadFormat: (downloadFormat) => set({ downloadFormat: normalizeDownloadFormat(downloadFormat) }),
      setMp3Quality: (mp3Quality) => set({ mp3Quality: normalizeMp3Quality(mp3Quality) }),
      setDownloadGainDb: (downloadGainDb) => set({ downloadGainDb: normalizeDownloadGainDb(downloadGainDb) }),
      setDownloadPlaylistFolders: (downloadPlaylistFolders) => set({ downloadPlaylistFolders: downloadPlaylistFolders === true }),
      setDownloadGrouping: (downloadGrouping) => set({ downloadGrouping: normalizeDownloadGrouping(downloadGrouping) }),
      setDownloadNameParts: (downloadNameParts) => set({ downloadNameParts: normalizeDownloadNameParts(downloadNameParts) }),
      setPlaylistNumberMode: (playlistNumberMode) => set({ playlistNumberMode: normalizePlaylistNumberMode(playlistNumberMode) }),
      setPlaylistNumberPattern: (playlistNumberPattern) => set({ playlistNumberPattern: normalizePlaylistNumberPattern(playlistNumberPattern) }),
      setExportDownloads: (exportDownloads) => set({ exportDownloads }),
      setStreamingQuality: (streamingQuality) => set({ streamingQuality }),
      setCrossfadeSeconds: (crossfadeSeconds) => set({ crossfadeSeconds }),
      setSmartFade: (smartFade) => set({ smartFade }),
      setSkipSilence: (skipSilence) => set({ skipSilence }),
      setAutoplay: (autoplay) => set({ autoplay }),
      setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed: Math.min(2, Math.max(0.5, playbackSpeed)) }),
      setAudioSinkId: (audioSinkId) => set({ audioSinkId }),
      setEqEnabled: (eqEnabled) => set({ eqEnabled }),
      setEqGains: (eqGains) => set({ eqGains: eqGains.map((g) => Math.min(12, Math.max(-12, g))) }),
      saveEqPreset: (name, gains) =>
        set((s) => ({
          eqPresets: [...s.eqPresets.filter((p) => p.name !== name), { name, gains: [...gains] }].slice(-EQ_PRESET_LIMIT),
        })),
      renameEqPreset: (from, to) =>
        set((s) => ({
          eqPresets: s.eqPresets.filter((p) => p.name !== to || p.name === from).map((p) => (p.name === from ? { ...p, name: to } : p)),
        })),
      deleteEqPreset: (name) => set((s) => ({ eqPresets: s.eqPresets.filter((p) => p.name !== name) })),
      setEqAutoHeadroom: (eqAutoHeadroom) => set({ eqAutoHeadroom }),
      setLoudnessLevel: (loudnessLevel) => set({ loudnessLevel }),
      setMatchLanguage: (matchLanguage) => set({ matchLanguage }),
      setReduceAnimation: (reduceAnimation) => set({ reduceAnimation }),
      setReduceDynamicBlur: (reduceDynamicBlur) => set({ reduceDynamicBlur }),
      setLiquidGlass: (liquidGlass) => set({ liquidGlass }),
      setFullBleedArtwork: (fullBleedArtwork) => set({ fullBleedArtwork }),
      setLegacyMeshGradient: (legacyMeshGradient) => set({ legacyMeshGradient }),
      setAnimatedCanvas: (animatedCanvas) => set({ animatedCanvas }),
      setSyncedLyrics: (syncedLyrics) => set({ syncedLyrics }),
      setBlurUnfocusedLyrics: (blurUnfocusedLyrics) => set({ blurUnfocusedLyrics }),
      setRomanizeLyrics: (romanizeLyrics) => set({ romanizeLyrics }),
      setLyricsOffset: (seconds) => set({ lyricsOffset: Math.round(Math.min(3, Math.max(-3, seconds)) * 20) / 20 }),
      setLocalMusicFolder: (localMusicFolder) => set({ localMusicFolder }),
      setFilterNonMusicAudio: (filterNonMusicAudio) => set({ filterNonMusicAudio }),
      setDontRepeatSuggestions: (dontRepeatSuggestions) => set({ dontRepeatSuggestions }),
      setHideVolumeBar: (hideVolumeBar) => set({ hideVolumeBar }),
      setProfilePhoto: (profilePhoto) => set({ profilePhoto }),
      setShortcutHidden: (key, hidden) =>
        set((s) => ({ hiddenShortcuts: hidden ? [...new Set([...s.hiddenShortcuts, key])] : s.hiddenShortcuts.filter((k) => k !== key) })),
      setCloseToTray: (closeToTray) => set({ closeToTray }),
    }),
    {
      name: "settings",
      storage: createJSONStorage(() => storage),
    }
  )
);
