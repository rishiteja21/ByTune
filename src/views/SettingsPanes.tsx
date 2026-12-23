/**
 * Settings: how ByTune plays, sounds and keeps your library.
 *
 * Composition: a rail of categories on the left, where the sidebar's open-row light marks the one
 * you're in and slides as you move; one category at a time on the right, its title and one line,
 * then groups of rows in quiet cards. A row is a glyph tile, the setting and what it does, and its
 * control: a switch, a picker, buttons, or under the text a slider or a choice whose thumb slides.
 * Searching shows every category's matches at once. The colour comes from the music, as everywhere
 * in ByTune: the page sits over the playing song's glow, the account card is made of your own
 * covers, and the equalizer draws its curve live. Styles: index.css, "settings".
 *
 * The category lives in the view's param, swapped in place (useUI.replaceView): Back and the profile
 * button leave Settings in one step, coming back from a page opened here lands on the category you
 * left, and a fresh open lands on Account.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Activity,
  AppWindow,
  ArrowDown,
  ArrowUp,
  AudioLines,
  BarChart3,
  Check,
  ChevronRight,
  Camera,
  ChevronsUpDown,
  CirclePlay,
  Clapperboard,
  Columns3,
  CloudDownload,
  CloudUpload,
  Database,
  Download,
  Droplets,
  ExternalLink,
  FileDown,
  FileMusic,
  FileUp,
  Filter,
  FolderDown,
  FolderLock,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Gauge,
  Globe,
  HardDrive,
  Image,
  Infinity as InfinityIcon,
  Info,
  Languages,
  Library,
  ListMusic,
  LogOut,
  Maximize2,
  MicVocal,
  Palette,
  PanelBottom,
  RefreshCw,
  Repeat2,
  Search,
  SlidersHorizontal,
  SlidersVertical,
  Orbit,
  Sparkles,
  Speaker,
  Timer,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from "lucide-react";
import { DOWNLOAD_QUALITY_LABEL, LOUDNESS_LABEL, STREAM_QUALITY_LABEL, useSettings } from "../stores/settings";
import {
  DOWNLOAD_FORMAT_LABEL,
  DOWNLOAD_FORMATS,
  DOWNLOAD_GAIN_MAX_DB,
  DOWNLOAD_GAIN_MIN_DB,
  downloadGainSummary,
  formatDownloadGainDb,
  MP3_QUALITIES,
  MP3_QUALITY_LABEL,
  mp3QualitySummary,
} from "../lib/download-format";
import { DOWNLOAD_GROUPING_LABEL, DOWNLOAD_GROUPINGS } from "../lib/download-folders";
import {
  buildDownloadFilename,
  DEFAULT_PLAYLIST_NUMBER_PATTERN,
  DOWNLOAD_NAME_PART_LABEL,
  DOWNLOAD_NAME_PARTS,
  DOWNLOAD_NAME_PREVIEW_INDEX,
  DOWNLOAD_NAME_PREVIEW_PLAYLIST,
  DOWNLOAD_NAME_PREVIEW_TOTAL,
  DOWNLOAD_NAME_PREVIEW_TRACK,
  PLAYLIST_NUMBER_MODES,
  PLAYLIST_NUMBER_MODE_LABEL,
  type DownloadNamePart,
} from "../lib/download-filenames";
import { usePanelLayout } from "../stores/panelLayout";
import { isWindows } from "../lib/platform";
import { pickSquareImage } from "../lib/imagePick";
import { useLibrary } from "../stores/library";
import { avatarSeed, dayText, shownName, useSession } from "../lib/session";
import { openMoveCard } from "../components/MoveToDrive";
import { displayNameProblem, normalizeDisplayName } from "../lib/account-validators";
import { askToDisconnectSpotify, connectSpotify, ipcMessage, useSpotify } from "../lib/spotify";
import { useUpdates } from "../lib/updates";
import { SpotifyIcon } from "../components/SpotifyIcon";
import { MATCH_LANGUAGES, type MatchLanguage } from "../../electron/track-match";
import { folderCollections } from "../../electron/local-paths";
import type { LocalFolderEntry, LocalTrack } from "../../electron/local-library";
import { LYRICS_NUDGE_STEP, describeLyricsShift } from "../lib/lyricsOffset";
import { setOnboardingIntent } from "../lib/onboardingIntent";
import { GuestDeleteModal } from "../components/AccountModals";
import { SoftShadow } from "../components/SoftShadow";
import { Switch } from "../components/primitives";
import { useUI, type MenuItem } from "../stores/ui";
import { EQ_BANDS, listOutputDevices } from "../lib/audio";
import type { OutputDeviceChoice } from "../lib/audio-output";
import { avatarFor } from "../lib/avatar";
import { wallCovers } from "../lib/collection";
import { upgradeArtwork } from "../lib/artwork";
import { EQ_RANGE, eqY } from "../lib/eqScale";
import brandLogo from "../assets/brand/bytune-logo.svg";
import brandText from "../assets/brand/bytune-Text.svg";

import { Group, Row, Button, Pick, Choice, Range, Reading } from "./SettingsKit";

const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  Treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Vocal: [-2, -2, -1, 0, 2, 4, 4, 2, 0, -1],
  Loudness: [5, 4, 2, 0, -1, -1, 0, 2, 4, 5],
};

const bandLabel = (hz: number): string => (hz >= 1000 ? `${hz / 1000}k` : String(hz));
const dB = (g: number): string => `${g > 0 ? "+" : ""}${g} dB`;

/** A band's gain as it reads over the band: +3, 0, −2 (a real minus). */
const gainText = (g: number): string => (g > 0 ? `+${g}` : g < 0 ? `−${-g}` : "0");

/** The bands' sliders and the thumb they travel with, px (index.css .st-eq-band input), and the
    board's rules, dB. */
const EQ_H = 160;
const EQ_THUMB = 16;
const EQ_RULES = [12, 6, 0, -6, -12];

/**
 * 10-band graphic EQ, a line per band: each a real vertical slider (±12 dB, double-click for 0) with
 * its gain over it and its frequency under it, on a board ruled every 6 dB, so the keyboard and screen
 * readers get real sliders. Presets above it (built in, and your own: right-click to rename, update or
 * delete), "Prevent clipping" under it. Off, it stays on view, dimmed. Nothing in it changes size while
 * a band moves, so a drag never shifts it under the pointer: Save as preset is always there (off while
 * the curve is a preset), and the note doesn't name the preset.
 */
export function Equalizer() {
  const enabled = useSettings((st) => st.eqEnabled);
  const gains = useSettings((st) => st.eqGains);
  const saved = useSettings((st) => st.eqPresets);
  const autoHeadroom = useSettings((st) => st.eqAutoHeadroom);
  const { setEqEnabled, setEqGains, saveEqPreset, renameEqPreset, deleteEqPreset, setEqAutoHeadroom } = useSettings.getState();
  const eqRef = useRef<HTMLDivElement>(null);
  const same = (curve: number[]): boolean => curve.every((g, i) => g === gains[i]);
  const builtIn = Object.keys(EQ_PRESETS).find((k) => same(EQ_PRESETS[k]));
  const mine = saved.find((p) => same(p.gains))?.name;
  const preset = builtIn ?? mine;
  const zero = eqY(0, EQ_H, EQ_THUMB);
  const setBand = (i: number, g: number): void => setEqGains(gains.map((v, j) => (j === i ? g : v)));

  // While a band is dragged, its knob and fill follow the pointer without easing; a preset eases.
  const hold = (): void => {
    const eq = eqRef.current;
    if (!eq) return;
    eq.classList.add("is-dragging");
    const done = (): void => {
      eq.classList.remove("is-dragging");
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  const askName = (title: string, initialValue: string, confirmLabel: string, done: (name: string) => void, except = ""): void =>
    useUI.getState().openDialog({
      title,
      initialValue,
      placeholder: "Preset name",
      confirmLabel,
      onConfirm: (value) => {
        const name = value.trim().slice(0, 40);
        if (!name) return;
        if (EQ_PRESETS[name]) {
          useUI.getState().toast(`"${name}" is a built-in preset. Pick another name`, "error");
          return;
        }
        if (name !== except && saved.some((p) => p.name === name)) {
          useUI.getState().toast(`You already have a preset called "${name}"`, "error");
          return;
        }
        done(name);
      },
    });

  return (
    <Row
      icon={SlidersVertical}
      title="Equalizer"
      note="Shape the sound with 10 bands"
      toggle={{ checked: enabled, onChange: setEqEnabled }}
      wide={
        <div ref={eqRef} className={`st-eq${enabled ? "" : " is-off"}`}>
          <div className="st-eq-presets">
            {Object.keys(EQ_PRESETS).map((name) => (
              <button
                key={name}
                type="button"
                disabled={!enabled}
                aria-pressed={name === preset}
                onClick={() => setEqGains(EQ_PRESETS[name])}
                className="st-chip"
              >
                {name}
              </button>
            ))}
            {saved.map((p) => (
              <button
                key={`mine-${p.name}`}
                type="button"
                disabled={!enabled}
                aria-pressed={p.name === preset}
                onClick={() => setEqGains(p.gains)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  useUI.getState().openContextMenu(e.clientX, e.clientY, [
                    { label: "Rename", action: () => askName("Rename preset", p.name, "Rename", (to) => renameEqPreset(p.name, to), p.name) },
                    { label: "Update to current curve", disabled: same(p.gains), action: () => saveEqPreset(p.name, gains) },
                    { label: "Delete", danger: true, separatorBefore: true, action: () => deleteEqPreset(p.name) },
                  ]);
                }}
                title="Right-click to rename, update or delete"
                className="st-chip"
              >
                {p.name}
              </button>
            ))}
            <button
              type="button"
              disabled={!enabled || preset !== undefined}
              onClick={() => askName("Save preset", "My preset", "Save", (name) => saveEqPreset(name, gains))}
              className="st-chip is-new"
            >
              Save as preset
            </button>
          </div>
          <div className="st-eq-board" onPointerDown={hold}>
            <div className="st-eq-bands">
              <div aria-hidden className="st-eq-rules" style={{ height: EQ_H }}>
                {EQ_RULES.map((g) => (
                  <span key={g} className={g === 0 ? "is-zero" : undefined} style={{ top: eqY(g, EQ_H, EQ_THUMB) }}>
                    <b>{gainText(g)}</b>
                  </span>
                ))}
              </div>
              {EQ_BANDS.map((hz, i) => {
                const g = gains[i] ?? 0;
                const y = eqY(g, EQ_H, EQ_THUMB);
                const place = { height: EQ_H, "--y": `${y}px`, "--top": `${Math.min(y, zero)}px`, "--len": `${Math.abs(y - zero)}px` };
                return (
                  <label key={hz} className={`st-eq-band${g ? " is-set" : ""}`} onDoubleClick={() => enabled && setBand(i, 0)}>
                    <span aria-hidden className="st-eq-gain">
                      {gainText(g)}
                    </span>
                    <span className="st-eq-rail" style={place as CSSProperties}>
                      <input
                        type="range"
                        min={-EQ_RANGE}
                        max={EQ_RANGE}
                        step={1}
                        value={g}
                        disabled={!enabled}
                        aria-label={`${bandLabel(hz)} Hz`}
                        aria-valuetext={dB(g)}
                        // In px, not 100%: a vertical slider's percentage height resolves against the
                        // window, which would stretch its travel far past the rail and the knob.
                        style={{ height: EQ_H }}
                        onChange={(e) => setBand(i, Number(e.target.value))}
                      />
                      <span aria-hidden className="st-eq-fill" />
                      <span aria-hidden className="st-eq-knob" />
                    </span>
                    <span aria-hidden className="st-eq-hz">
                      {bandLabel(hz)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="st-eq-clip">
            <span className="st-eq-clip-text">
              <span className="st-eq-clip-title">Prevent clipping</span>
              <span className="st-eq-clip-note">Lowers the level only when your boosts would distort at the current volume</span>
            </span>
            <Switch checked={autoHeadroom} onChange={setEqAutoHeadroom} disabled={!enabled} label="Prevent clipping" />
          </div>
        </div>
      }
    />
  );
}

/* ============================================================ lyrics */

/** The options under Synced lyrics stay on view while it's off, dimmed: the page keeps its shape and
    the search still finds them. */
export function LyricsPane() {
  const s = useSettings();
  const off = !s.syncedLyrics;
  const shift = describeLyricsShift(s.lyricsOffset);
  return (
    <Group note={off ? "Blur, romanized lyrics and timing work while synced lyrics are on." : undefined}>
      <Row icon={ListMusic} title="Synced lyrics" note="Highlight the current line and auto-scroll" toggle={{ checked: s.syncedLyrics, onChange: s.setSyncedLyrics }} />
      <Row
        icon={Droplets}
        title="Blur unfocused lyrics"
        note="Keep the spotlight on the current line"
        toggle={{ checked: s.blurUnfocusedLyrics, onChange: s.setBlurUnfocusedLyrics, disabled: off }}
      />
      <Row
        icon={Languages}
        title="Romanized lyrics"
        note="Show a Latin-letters reading under lyrics in other scripts, like Hindi, Telugu or Korean"
        toggle={{ checked: s.romanizeLyrics, onChange: s.setRomanizeLyrics, disabled: off }}
      />
      <Row
        icon={Timer}
        title="Lyrics timing"
        note="On this device, for headphones that lag. [ and ] adjust one song while lyrics are open"
        control={<Reading text={shift} widest={["2.75 s earlier"]} />}
        disabled={off}
      >
        <Range
          label="Lyrics timing"
          valueText={shift}
          min={-3}
          max={3}
          step={LYRICS_NUDGE_STEP}
          value={s.lyricsOffset}
          onChange={s.setLyricsOffset}
          ends={["3 s earlier", "3 s later"]}
          disabled={off}
          origin={0}
          major={1}
        />
      </Row>
    </Group>
  );
}

/* ============================================================ display */

export function DisplayPane() {
  const s = useSettings();
  const resetWidths = usePanelLayout((st) => st.resetWidths);
  const [hydrated, setHydrated] = useState(usePanelLayout.persist.hasHydrated());

  useEffect(() => {
    const off = usePanelLayout.persist.onFinishHydration(() => setHydrated(true));
    setHydrated(usePanelLayout.persist.hasHydrated());
    return off;
  }, []);

  return (
    <>
      <Group title="Layout">
        <Row
          icon={Columns3}
          title="Panel widths"
          note="Drag the edges beside Your Library and Now Playing to resize them, or drag Your Library all the way in to fold it to its covers. Sizes stay on this device; double-click an edge to reset it."
          control={<Button disabled={!hydrated} onClick={() => { resetWidths(); useUI.getState().toast("Panel widths reset"); }}>Reset widths</Button>}
        />
      </Group>
      <Group title="Motion and glass">
        <Row
          icon={AppWindow}
          title="Reduce animation"
          note="Cut crossfades and motion through the app"
          toggle={{ checked: s.reduceAnimation, onChange: s.setReduceAnimation }}
        />
        <Row
          icon={Droplets}
          title="Reduce dynamic blur"
          note="Fill glass surfaces solid instead of blurring"
          toggle={{ checked: s.reduceDynamicBlur, onChange: s.setReduceDynamicBlur }}
        />
        <Row
          icon={Sparkles}
          title="Liquid glass"
          note={s.reduceDynamicBlur ? "Off while dynamic blur is reduced" : "Refractive glass on the floating chrome"}
          toggle={{ checked: s.liquidGlass, onChange: s.setLiquidGlass, disabled: s.reduceDynamicBlur }}
        />
      </Group>
      <Group title="Now playing">
        <Row
          icon={Maximize2}
          title="Full-screen cover art"
          note="Let the artwork bleed behind the status area"
          toggle={{ checked: s.fullBleedArtwork, onChange: s.setFullBleedArtwork }}
        />
        <Row
          icon={Clapperboard}
          title="Animated cover art"
          note="Play canvas clips in place of the still cover"
          toggle={{ checked: s.animatedCanvas, onChange: s.setAnimatedCanvas }}
        />
        <Row
          icon={Image}
          title="Legacy mesh gradient"
          note="Use the older drifting-blob player backdrop"
          toggle={{ checked: s.legacyMeshGradient, onChange: s.setLegacyMeshGradient }}
        />
      </Group>
      <Group title="Player bar">
        <Row
          icon={SlidersHorizontal}
          title="Hide volume bar"
          note="Keep the player bar free of the volume slider"
          toggle={{ checked: s.hideVolumeBar, onChange: s.setHideVolumeBar }}
        />
      </Group>
    </>
  );
}

/* ============================================================ library */

/** Download file name parts: pick the parts, put them in order, and see a live preview. */
function DownloadNameRow() {
  const s = useSettings();
  const active = s.downloadNameParts;
  const ordered: DownloadNamePart[] = [...active, ...DOWNLOAD_NAME_PARTS.filter((p) => !active.includes(p))];
  const toggle = (part: DownloadNamePart): void => {
    if (active.includes(part)) {
      if (active.length <= 1) return;
      s.setDownloadNameParts(active.filter((p) => p !== part));
    } else {
      s.setDownloadNameParts([...active, part]);
    }
  };
  const move = (part: DownloadNamePart, step: -1 | 1): void => {
    const i = active.indexOf(part);
    const j = i + step;
    if (i < 0 || j < 0 || j >= active.length) return;
    const next = [...active];
    const [item] = next.splice(i, 1);
    next.splice(j, 0, item);
    s.setDownloadNameParts(next);
  };
  const preview = `${buildDownloadFilename(DOWNLOAD_NAME_PREVIEW_TRACK, {
    parts: active,
    playlistNumberMode: "off",
    playlistNumberPattern: s.playlistNumberPattern,
    playlistName: DOWNLOAD_NAME_PREVIEW_PLAYLIST,
  })}.mp3`;
  return (
    <Row
      icon={ListMusic}
      title="Download file name"
      note="Choose which parts appear in saved file names and in their order. Default: Artist - Title"
      wide={
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1 max-w-[420px]">
            {ordered.map((part) => {
              const on = active.includes(part);
              const pos = active.indexOf(part);
              const label = DOWNLOAD_NAME_PART_LABEL[part];
              return (
                <div
                  key={part}
                  className={`flex items-center gap-2 h-8 px-2 rounded-lg bg-ink-hi/[0.04] ${on ? "" : "opacity-60"}`}
                >
                  <button
                    type="button"
                    aria-label={`Include ${label}`}
                    aria-pressed={on}
                    disabled={on && active.length <= 1}
                    title={on && active.length <= 1 ? "Keep at least one part" : undefined}
                    onClick={() => toggle(part)}
                    className={`w-[18px] h-[18px] shrink-0 rounded-[5px] grid place-items-center border transition-colors ${
                      on ? "bg-ink-hi text-black border-transparent" : "border-ink-hi/25 text-transparent"
                    }`}
                  >
                    <Check className="w-3 h-3" strokeWidth={3} />
                  </button>
                  <span className="flex-1 text-[13px] font-medium text-ink-hi/85">{label}</span>
                  <button
                    type="button"
                    aria-label={`Move ${label} up`}
                    disabled={!on || pos <= 0}
                    onClick={() => move(part, -1)}
                    className="w-7 h-7 grid place-items-center rounded-md text-ink-dim hover:text-ink-hi hover:bg-ink-hi/10 disabled:opacity-25 disabled:hover:bg-transparent"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${label} down`}
                    disabled={!on || pos >= active.length - 1}
                    onClick={() => move(part, 1)}
                    className="w-7 h-7 grid place-items-center rounded-md text-ink-dim hover:text-ink-hi hover:bg-ink-hi/10 disabled:opacity-25 disabled:hover:bg-transparent"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
          <div data-testid="download-name-preview" aria-label="Download file name preview" className="text-[12.5px] text-ink-dim">
            Preview: <span className="text-ink-hi font-medium">{preview}</span>
          </div>
          <div className="text-[12px] text-ink-faint">
            Empty parts are left out. Existing files on disk are never renamed.
          </div>
        </div>
      }
    />
  );
}

/** Playlist track numbers: where the number goes, with a live preview for a sample playlist track. */
function PlaylistNumberRow() {
  const s = useSettings();
  const [patternDraft, setPatternDraft] = useState(s.playlistNumberPattern);
  const patternFocused = useRef(false);
  useEffect(() => {
    if (!patternFocused.current) setPatternDraft(s.playlistNumberPattern);
  }, [s.playlistNumberPattern]);
  const preview = `${buildDownloadFilename(DOWNLOAD_NAME_PREVIEW_TRACK, {
    parts: s.downloadNameParts,
    playlistNumberMode: s.playlistNumberMode,
    playlistNumberPattern: s.playlistNumberPattern,
    playlistName: DOWNLOAD_NAME_PREVIEW_PLAYLIST,
    playlistIndex: DOWNLOAD_NAME_PREVIEW_INDEX,
    playlistTotal: DOWNLOAD_NAME_PREVIEW_TOTAL,
  })}.mp3`;
  return (
    <Row
      icon={ListMusic}
      title="Playlist track numbers"
      note="Add the playlist position to file names from playlist downloads. Playlist order is used. Default: Off"
    >
      <div className="flex flex-col gap-2.5">
        <Choice
          label="Playlist track numbers"
          value={s.playlistNumberMode}
          options={PLAYLIST_NUMBER_MODES}
          labels={PLAYLIST_NUMBER_MODE_LABEL}
          onChange={s.setPlaylistNumberMode}
        />
        {s.playlistNumberMode === "custom" && (
          <div className="flex flex-col gap-1.5 max-w-[420px]">
            <input
              type="text"
              aria-label="Custom playlist number pattern"
              placeholder={DEFAULT_PLAYLIST_NUMBER_PATTERN}
              value={patternDraft}
              onChange={(e) => {
                setPatternDraft(e.target.value);
                s.setPlaylistNumberPattern(e.target.value);
              }}
              onFocus={() => {
                patternFocused.current = true;
              }}
              onBlur={() => {
                patternFocused.current = false;
                setPatternDraft(s.playlistNumberPattern);
              }}
              spellCheck={false}
              className="w-full h-9 px-3 rounded-xl bg-ink-hi/[0.06] border border-ink-hi/10 text-[13px] text-ink-hi placeholder:text-ink-faint outline-none focus:border-accent/60 transition-colors"
            />
            <span className="text-[12px] text-ink-faint">
              Tokens: {"{number}, {artist}, {title}, {genre}, {playlist}"}
            </span>
          </div>
        )}
        <div data-testid="playlist-number-preview" aria-label="Playlist track number preview" className="text-[12.5px] text-ink-dim">
          Preview for playlist <span className="text-ink-hi">Road Trip Mix</span>, track 3 of 12:{" "}
          <span className="text-ink-hi font-medium">{preview}</span>
        </div>
        <div className="text-[12px] text-ink-faint">
          Start puts the number first. Middle puts it between parts. End puts it last.
        </div>
        <div className="text-[12px] text-ink-faint">
          The number is added only for playlist downloads. Single songs and albums keep their names,
          with no number.
        </div>
      </div>
    </Row>
  );
}

export function LibraryPane() {
  const s = useSettings();
  const toast = useUI((st) => st.toast);
  const [folderSummary, setFolderSummary] = useState<string | null>(null);

  // Counted as Local Music shows them: a picked parent that only contains its subfolders isn't one.
  const summarize = (lib: { folders?: LocalFolderEntry[]; tracks?: LocalTrack[] } | null | undefined): void => {
    const n = folderCollections(lib?.folders ?? [], lib?.tracks ?? []).length;
    setFolderSummary(n === 0 ? "No folders imported yet" : `${n} folder${n === 1 ? "" : "s"} imported`);
  };
  const refreshFolderSummary = async (): Promise<void> => summarize(await window.bytune?.localLibrary());

  useEffect(() => {
    void refreshFolderSummary();
  }, []);

  const browse = async (): Promise<void> => {
    if (!window.bytune) return;
    try {
      const dir = await window.bytune.pickFolder();
      if (dir) {
        s.setDownloadDir(dir);
        toast("Download folder updated", "success");
      }
    } catch {
      toast("Couldn't open the folder picker", "error");
    }
  };

  const chooseMusicFolder = async (): Promise<void> => {
    if (!window.bytune) return;
    try {
      const dir = await window.bytune.pickFolder();
      if (!dir) return;
      toast("Importing folder…", "info");
      const res = await window.bytune.addLibraryFolders([dir]);
      if (res.added.length === 0) {
        summarize(res.lib);
        toast("That folder is already in your library", "info");
        return;
      }
      s.setLocalMusicFolder(dir);
      summarize(await window.bytune.scanLibrary(s.filterNonMusicAudio));
      toast("Local library scanned", "success");
    } catch {
      toast("Couldn't import that folder", "error");
    }
  };

  const rescanMusic = async (): Promise<void> => {
    if (!window.bytune) return;
    const lib = await window.bytune.localLibrary();
    if (!lib?.folders?.length) {
      toast("Import a local folder first", "info");
      return;
    }
    toast("Rescanning local library…", "info");
    try {
      await window.bytune.scanLibrary(s.filterNonMusicAudio);
      toast("Local library updated", "success");
    } catch {
      toast("Rescan failed", "error");
    }
  };

  // The sidebar's shortcuts, each on or off; Liked Songs always stays.
  const shortcut = (key: string) => ({
    checked: !s.hiddenShortcuts.includes(key),
    onChange: (on: boolean) => s.setShortcutHidden(key, !on),
  });

  return (
    <>
      <Group title="Sidebar">
        <Row icon={Orbit} title="My Space" note="Playlists from Spotify and Apple Music, and your Spotify account" toggle={shortcut("spotify")} />
        <Row icon={BarChart3} title="Replay" note="Your listening stats; also under Your data" toggle={shortcut("replay")} />
        <Row icon={Download} title="Downloads" note="Songs saved for listening offline" toggle={shortcut("downloads")} />
        <Row icon={HardDrive} title="Local Music" note="Music from folders on this computer" toggle={shortcut("local")} />
      </Group>
      <Group title="Local music">
        <Row
          icon={FolderOpen}
          title="Local music folders"
          note={folderSummary ?? "Your imported collections"}
          control={<ChevronRight className="st-go" />}
          onClick={() => useUI.getState().navigate({ name: "local" })}
        />
        <Row
          icon={FolderPlus}
          title="Add a folder"
          note="Import music folders. A parent folder brings its music subfolders along"
          control={<ChevronRight className="st-go" />}
          onClick={() => void chooseMusicFolder()}
        />
        <Row
          icon={RefreshCw}
          title="Rescan library"
          note="Re-read tags and artwork from every imported folder"
          control={<ChevronRight className="st-go" />}
          onClick={() => void rescanMusic()}
        />
        <Row
          icon={Filter}
          title="Filter non-music audio"
          note="Hide clips, recordings and voice notes (applies on rescan)"
          toggle={{
            checked: s.filterNonMusicAudio,
            onChange: (v) => {
              s.setFilterNonMusicAudio(v);
              void rescanMusic();
            },
          }}
        />
      </Group>
      <Group title="Downloads">
        <Row
          icon={FolderDown}
          title="Download folder"
          note={s.downloadDir ?? "Default: your system Downloads folder / ByTune"}
          control={<ChevronRight className="st-go" />}
          onClick={() => void browse()}
        />
        <Row
          icon={Download}
          title="Download quality"
          note={
            s.downloadFormat === "mp3"
              ? s.downloadQuality === "lossless"
                ? "MP3 is always lossy: Lossless caps nothing, the MP3 bitrate below sets the output"
                : "Caps the source stream before MP3 conversion; the MP3 bitrate below sets the output"
              : "What a saved track costs on disk"
          }
        >
          <Choice
            label="Download quality"
            value={s.downloadQuality}
            options={["standard", "high", "lossless"] as const}
            labels={DOWNLOAD_QUALITY_LABEL}
            onChange={s.setDownloadQuality}
          />
        </Row>
        <Row
          icon={FileDown}
          title="Download format"
          note="File type for new downloads. M4A is the default; MP3 converts inside ByTune"
        >
          <Choice
            label="Download format"
            value={s.downloadFormat}
            options={DOWNLOAD_FORMATS}
            labels={DOWNLOAD_FORMAT_LABEL}
            onChange={s.setDownloadFormat}
          />
        </Row>
        <Row
          icon={FileMusic}
          title="MP3 bitrate"
          note={`Used when Download format is MP3: ${mp3QualitySummary(s.mp3Quality)}`}
        >
          <Choice
            label="MP3 bitrate"
            value={s.mp3Quality}
            options={MP3_QUALITIES}
            labels={MP3_QUALITY_LABEL}
            onChange={s.setMp3Quality}
          />
        </Row>
        <Row
          icon={Volume2}
          title="MP3 download gain"
          note="Changes how loud the saved MP3 file is, in decibels (dB). It does not change playback volume. Boost can clip loud songs; M4A downloads stay the same"
          control={<Reading text={formatDownloadGainDb(s.downloadGainDb)} widest={["+12 dB", "-12 dB"]} />}
        >
          <Range
            label="MP3 download gain"
            valueText={downloadGainSummary(s.downloadGainDb)}
            min={DOWNLOAD_GAIN_MIN_DB}
            max={DOWNLOAD_GAIN_MAX_DB}
            step={1}
            value={s.downloadGainDb}
            onChange={s.setDownloadGainDb}
            ends={["-12 dB (quieter)", "+12 dB (louder)"]}
            origin={0}
            major={6}
          />
        </Row>
        <Row
          icon={FolderTree}
          title="Playlist folders"
          note="Save playlist downloads in their own folder inside the download folder, named after the playlist. Single song downloads stay flat"
          toggle={{ checked: s.downloadPlaylistFolders, onChange: s.setDownloadPlaylistFolders }}
        />
        <Row
          icon={FolderTree}
          title="Group downloads by"
          note="Save downloads in folders by artist, genre, album or playlist. Missing values use Unknown buckets. Playlist folders stay the outer folder for artist, genre and album grouping"
        >
          <Choice
            label="Group downloads by"
            value={s.downloadGrouping}
            options={DOWNLOAD_GROUPINGS}
            labels={DOWNLOAD_GROUPING_LABEL}
            onChange={s.setDownloadGrouping}
          />
        </Row>
        <DownloadNameRow />
        <PlaylistNumberRow />
        <Row
          icon={FileMusic}
          title="Export compatible downloads"
          note="Also save them into your Music library (Music/ByTune), so other players can use the files. Otherwise downloads stay in the folder above"
          badge={s.exportDownloads ? "Music/ByTune" : undefined}
          toggle={{ checked: s.exportDownloads, onChange: s.setExportDownloads }}
        />
      </Group>
    </>
  );
}

/* ============================================================ your data */

export function DataPane() {
  const toast = useUI((st) => st.toast);
  const openDialog = useUI((st) => st.openDialog);
  const session = useSession();
  const [guestDeleteOpen, setGuestDeleteOpen] = useState(false);

  const exportData = async (): Promise<void> => {
    if (!window.bytune) return;
    try {
      const res = await window.bytune.backupExport();
      if (res?.path) toast("Backup saved", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Export failed", "error");
    }
  };

  const importData = async (): Promise<void> => {
    if (!window.bytune) return;
    try {
      const res = await window.bytune.backupImport();
      if (res?.restored) {
        toast(`Backup restored${typeof res.months === "number" && res.months > 0 ? ` (${res.months} months of history)` : ""}. Reloading…`, "success");
        window.setTimeout(() => window.location.reload(), 900);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Import failed", "error");
    }
  };

  const resetAppData = async (): Promise<void> => {
    if (!window.bytune) return;
    try {
      // Main-process wipe: every store, history buckets and derived caches. Downloaded audio files are
      // the user's files and stay on disk.
      await window.bytune.resetData();
      window.location.reload();
    } catch {
      toast("Couldn't reset app data", "error");
    }
  };

  const reset = (): void => {
    // Guests have no cloud backup: deletion is unrecoverable, so route through the dedicated
    // protection modal instead.
    if (session.mode === "guest") {
      setGuestDeleteOpen(true);
      return;
    }
    openDialog({
      title: "Reset local data?",
      body: "Your local ByTune data will be removed from this device. Your account and cloud backup won't be deleted. Sign in again and everything restores. Downloaded audio files are not touched.",
      confirmLabel: "Reset local data",
      danger: true,
      onConfirm: () => void resetAppData(),
    });
  };

  const toOnboarding = async (): Promise<void> => {
    setGuestDeleteOpen(false);
    try {
      await window.bytune?.authClearGuestProfile();
    } catch {
      useUI.getState().toast("Couldn't open onboarding. Try again.", "error");
      return;
    }
    setOnboardingIntent("choose");
    void useSession.getState().refresh();
  };

  return (
    <>
      <Group title="Listening">
        <Row
          icon={BarChart3}
          title="Replay"
          note="Your listening wrapped over time"
          control={<ChevronRight className="st-go" />}
          onClick={() => useUI.getState().navigate({ name: "replay" })}
        />
      </Group>
      <Group title="Backups">
        <Row
          icon={FileUp}
          title="Export data"
          note="Write a backup of your library and history"
          control={<ChevronRight className="st-go" />}
          onClick={() => void exportData()}
        />
        <Row
          icon={FileDown}
          title="Import data"
          note="Restore a backup, replacing what's here"
          control={<ChevronRight className="st-go" />}
          onClick={() =>
            openDialog({
              title: "Import a backup?",
              body: "Your current library, playlists and history will be replaced by the backup's.",
              confirmLabel: "Choose file",
              danger: true,
              onConfirm: () => void importData(),
            })
          }
        />
      </Group>
      <Group title="Start over">
        <Row
          danger
          icon={Trash2}
          title="Reset app data"
          note="Erase library, playlists, history and settings on this device"
          control={
            <Button kind="danger" onClick={reset}>
              Reset
            </Button>
          }
        />
      </Group>
      {guestDeleteOpen && (
        <GuestDeleteModal
          onClose={() => setGuestDeleteOpen(false)}
          onBackUp={() => void toOnboarding()}
          onDeleteAnyway={() => {
            setGuestDeleteOpen(false);
            void resetAppData();
          }}
        />
      )}
    </>
  );
}

/* ============================================================ about */

/** Where updates stand (electron/updater.ts), and the one thing to do about it. */
function UpdatesGroup() {
  const u = useUpdates();
  if (!u) return null;
  const { status, current, version, percent } = u;
  // Where a newer version is downloaded by hand: bytune.space, or on Linux the release on GitHub.
  const page = u.page ?? "https://bytune.space";
  const check = <Button onClick={() => void window.bytune?.checkForUpdates()}>Check for updates</Button>;
  const view: { title: string; note: string; control?: ReactNode } =
    status === "checking"
      ? { title: "Checking for updates…", note: `You have version ${current}`, control: <Button disabled onClick={() => undefined}>Check for updates</Button> }
      : status === "current"
        ? { title: "ByTune is up to date", note: `Version ${current} is the newest`, control: check }
        : status === "available"
          ? {
              title: `Version ${version} is available`,
              note: u.installs ? `You have version ${current}. It installs right here.` : `You have version ${current}. Get it from ${new URL(page).host}.`,
              control: <Button kind="primary" onClick={() => void window.bytune?.installUpdate()}>{u.installs ? "Update" : "Download"}</Button>,
            }
          : status === "downloading"
            ? { title: `Downloading version ${version}…`, note: `${percent ?? 0}%` }
            : status === "ready"
              ? {
                  title: `Version ${version} is ready`,
                  note: "Restart ByTune to finish updating",
                  control: <Button kind="primary" onClick={() => void window.bytune?.restartToUpdate()}>Restart to update</Button>,
                }
              : status === "error"
                ? {
                    title: version ? "Couldn't update" : "Couldn't check for updates",
                    note: u.error ?? "Try again in a moment",
                    control: version
                      ? <Button onClick={() => window.open(page, "_blank", "noopener")}>Download</Button>
                      : check,
                  }
                : { title: "Updates", note: `You have version ${current}`, control: check };
  return (
    <Group title="Updates">
      <Row icon={RefreshCw} title={view.title} note={view.note} control={view.control} />
    </Group>
  );
}

export function AboutPane() {
  const versions = window.bytune?.versions;
  return (
    <>
      <section data-setting-group className="st-group">
        {/* The brand's stacked lockup, then the version and the licence, centred. */}
        <div data-setting-row className="st-about">
          <img src={brandLogo} alt="" aria-hidden className="st-about-mark" />
          <img src={brandText} alt="ByTune" className="st-about-word" />
          <p className="st-about-version">Version {versions?.app ?? "1.0.0"}</p>
          <p className="st-about-meta">Free and open source under GPL-3.0</p>
        </div>
      </section>
      <UpdatesGroup />
      <Group title="Links">
        <Row
          icon={Globe}
          title="ByTune website"
          note="bytune.space: downloads, news and help"
          control={<ExternalLink className="st-go" />}
          onClick={() => window.open("https://bytune.space", "_blank", "noopener")}
        />
      </Group>
    </>
  );
}
