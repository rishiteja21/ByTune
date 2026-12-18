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
  MP3_QUALITIES,
  MP3_QUALITY_LABEL,
  mp3QualitySummary,
} from "../lib/download-format";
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


export type Glyph = React.ComponentType<{ className?: string }>;

/** The account card's tile and photo shadows (index.css .st-id-tile, .st-id-avatar), drawn without rings (components/SoftShadow). */
export const ID_TILE_SHADOW = [{ x: 0, y: 6, blur: 18, alpha: 0.4 }];
export const AVATAR_SHADOW = [{ x: 0, y: 10, blur: 26, alpha: 0.4 }];

/* ============================================================ categories */

export const CATEGORIES = [
  { id: "account", label: "Account", icon: UserRound, lede: "Your name, your backup and the services you've connected" },
  { id: "playback", label: "Playback", icon: CirclePlay, lede: "How songs start, end and follow each other" },
  { id: "sound", label: "Sound", icon: AudioLines, lede: "Quality, loudness, where it plays and how it's shaped" },
  { id: "lyrics", label: "Lyrics", icon: MicVocal, lede: "How lyrics follow the song" },
  { id: "display", label: "Display", icon: Palette, lede: "Layout, motion, glass and how covers show" },
  { id: "library", label: "Library", icon: Library, lede: "Your music folders and downloads" },
  { id: "data", label: "Your data", icon: Database, lede: "Your listening, your backups and a fresh start" },
  { id: "about", label: "About", icon: Info, lede: "The version you're running and where ByTune lives" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];

export const isCategory = (id: string | undefined): id is CategoryId => CATEGORIES.some((c) => c.id === id);
export const indexOf = (id: CategoryId): number => CATEGORIES.findIndex((c) => c.id === id);

/* ============================================================ the pieces */

/** A group of rows in a card: a short title over it, a note under it. The search reads data-setting-*. */
export function Group({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section data-setting-group className="st-group">
      {title && (
        <h3 data-setting-header className="st-group-title">
          {title}
        </h3>
      )}
      <div className="st-card">{children}</div>
      {note && <p className="st-note">{note}</p>}
    </section>
  );
}

/**
 * One setting: a glyph tile, its name and what it does, and its control on the right.
 * - `toggle`: a switch; the whole row flips it (the switch is what the keyboard reaches).
 * - `onClick`: the row itself is the control (a page, a picker, a folder dialog), reachable by Tab
 *   and pressed with Enter or Space.
 * - `children` sit under the text, in its column (a slider, a choice); `wide` spans the whole row.
 */
export function Row({
  icon: Icon,
  title,
  note,
  badge,
  toggle,
  onClick,
  onPointerDown,
  control,
  children,
  wide,
  disabled,
  danger,
}: {
  icon: Glyph;
  title: string;
  note?: ReactNode;
  badge?: string;
  toggle?: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean };
  onClick?: (row: HTMLElement) => void;
  /** pickers keep an open menu alive until the click, so the same row closes it again */
  onPointerDown?: (e: React.PointerEvent) => void;
  control?: ReactNode;
  children?: ReactNode;
  wide?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
}) {
  const off = disabled || toggle?.disabled;
  const press = onClick && !disabled ? onClick : undefined;
  const flip = toggle && !off ? () => toggle.onChange(!toggle.checked) : undefined;
  const stop = (e: React.MouseEvent): void => e.stopPropagation();
  return (
    <div
      data-setting-row
      role={press ? "button" : undefined}
      tabIndex={press ? 0 : undefined}
      aria-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onClick={press ? (e) => press(e.currentTarget) : flip}
      onKeyDown={
        press
          ? (e) => {
              if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
                e.preventDefault();
                press(e.currentTarget);
              }
            }
          : undefined
      }
      className={`st-row${press || flip ? " is-action" : ""}${off ? " is-off" : ""}${danger ? " is-danger" : ""}`}
    >
      <span className="st-row-icon" aria-hidden>
        <Icon className="w-[18px] h-[18px]" />
      </span>
      <div className="st-row-text">
        <div className="st-row-title">
          <span className="truncate">{title}</span>
          {badge && <span className="st-badge">{badge}</span>}
        </div>
        {note && <div className="st-row-note">{note}</div>}
      </div>
      {(control || toggle) && (
        <div className="st-row-control">
          {control}
          {toggle && <Switch checked={toggle.checked} onChange={toggle.onChange} disabled={off} label={title} />}
        </div>
      )}
      {children && (
        <div className="st-row-body" onClick={stop}>
          {children}
        </div>
      )}
      {wide && (
        <div className="st-row-wide" onClick={stop}>
          {wide}
        </div>
      )}
    </div>
  );
}

/** A small button: plain, the page's one white one, or a danger one. */
export function Button({
  kind = "plain",
  children,
  onClick,
  disabled,
}: {
  kind?: "plain" | "primary" | "danger";
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`st-btn${kind === "primary" ? " is-primary" : kind === "danger" ? " is-danger" : ""}`}
    >
      {children}
    </button>
  );
}

/** A picker's current value, with the up-down chevrons that say it opens a list. */
export function Pick({ children }: { children: ReactNode }) {
  return (
    <span className="st-pick">
      <span className="truncate">{children}</span>
      <ChevronsUpDown className="w-4 h-4 shrink-0" />
    </span>
  );
}

/** A few options side by side; the thumb slides to the one picked. Arrow keys move along it. */
export function Choice<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (v: T) => void;
}) {
  const at = Math.max(0, options.indexOf(value));
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const go = (k: number): void => {
    const to = (k + options.length) % options.length;
    onChange(options[to]);
    refs.current[to]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="st-choice" style={{ ["--n" as string]: options.length, ["--i" as string]: at } as CSSProperties}>
      <span aria-hidden className="st-choice-thumb" />
      {options.map((o, k) => (
        <button
          key={o}
          ref={(el) => {
            refs.current[k] = el;
          }}
          type="button"
          role="radio"
          aria-checked={k === at}
          tabIndex={k === at ? 0 : -1}
          onClick={() => onChange(o)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              go(k + 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              go(k - 1);
            }
          }}
          className="st-choice-option"
        >
          {labels[o]}
        </button>
      ))}
    </div>
  );
}

/** Thumb width of the .slider CSS: the fill ends exactly at the thumb's centre (the native input
    insets the thumb by half its width at both ends of the range). */
const SLIDER_THUMB_PX = 13;

/** A slider under a row's text: the stops it rests on ruled under the bar (one every `step`, taller
    every `major`, tallest at `origin`, the one it's on lit), then what its two ends mean. The bar fills
    from `origin` to the thumb: the low end, or the middle of a two-sided slider. */
export function Range({
  label,
  valueText,
  min,
  max,
  step,
  value,
  onChange,
  ends,
  disabled,
  origin = min,
  major,
}: {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  ends: [string, string];
  disabled?: boolean;
  origin?: number;
  major: number;
}) {
  // A value's place on the bar: where the native thumb's centre is, half a thumb in from either end.
  const at = (v: number): string => {
    const f = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0;
    return `calc((100% - ${SLIDER_THUMB_PX}px) * ${f} + ${SLIDER_THUMB_PX / 2}px)`;
  };
  const lo = Math.min(origin, value);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < step / 2;
  const stops = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, k) => Math.round((min + k * step) * 1000) / 1000);
  const kind = (v: number): string =>
    near(v, origin) ? "is-origin" : Math.abs(v / major - Math.round(v / major)) < 1e-6 ? "is-major" : "";
  return (
    <div className="st-range">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.target.value))}
        className="slider slider-dot"
        style={{ "--from": lo <= min ? "0%" : at(lo), "--fill": at(Math.max(origin, value)) } as CSSProperties}
      />
      <div className="st-range-marks" aria-hidden>
        {stops.map((v) => (
          <i key={v} className={`${kind(v)}${near(v, value) ? " is-on" : ""}`.trim() || undefined} style={{ left: at(v) }} />
        ))}
      </div>
      <div className="st-range-ends" aria-hidden>
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </div>
    </div>
  );
}

/** A slider's reading beside its row's title, always as wide as its widest values (`widest`), so the
    text next to it never re-wraps, and the row never changes height, while the slider moves. */
export function Reading({ text, widest }: { text: string; widest: string[] }) {
  return (
    <span className="st-reading">
      {widest.map((w) => (
        <span key={w} aria-hidden className="st-value st-reading-size">
          {w}
        </span>
      ))}
      <span className="st-value">{text}</span>
    </span>
  );
}

/** The list for a picker: one choice per option, the current one checked; picking one commits it. */
export function choiceMenu<T extends string>(order: readonly T[], labels: Record<T, string>, current: T, onPick: (q: T) => void): MenuItem[] {
  return order.map((q) => ({
    label: labels[q],
    checked: q === current,
    action: () => onPick(q),
  }));
}

/** Where a picker's list opens: right-aligned under its value. */
export function menuAnchor(row: HTMLElement): DOMRect {
  return (row.querySelector<HTMLElement>(".st-pick") ?? row).getBoundingClientRect();
}

/** Opens a picker's list, or closes it when one is already open. Same contract as the playbar "+":
    the row's pointerdown keeps an open menu alive until this click, so the click itself can close it. */
export function toggleMenuAt(row: HTMLElement, items: MenuItem[]): void {
  const ui = useUI.getState();
  if (ui.contextMenu) {
    ui.closeContextMenu();
    return;
  }
  const rect = menuAnchor(row);
  ui.openContextMenu(rect.right, rect.bottom + 6, items, { alignRight: true });
}
export const keepMenu = (e: React.PointerEvent): void => e.stopPropagation();

