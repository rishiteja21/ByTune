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

import { CATEGORIES, ID_TILE_SHADOW, AVATAR_SHADOW, Group, Row, Button, Pick, Choice, Range, Reading, choiceMenu, menuAnchor, toggleMenuAt, keepMenu, isCategory, indexOf, type CategoryId } from "./SettingsKit";
import { Equalizer, LyricsPane, DisplayPane, LibraryPane, DataPane, AboutPane } from "./SettingsPanes";

/* ============================================================ account */

type SyncState = "idle" | "syncing" | "pending" | "error";

/**
 * ByTune account: the cloud layer above the YouTube cookie. Guests keep everything local; signed-in
 * users get automatic cloud backup of library, playlists, history and settings. Backups always run on
 * top of the local copy: restoring never deletes anything without writing a local backup first
 * (userData/data/backups).
 */
function AccountPane() {
  const toast = useUI((st) => st.toast);
  const openDialog = useUI((st) => st.openDialog);
  const session = useSession();
  const [status, setStatus] = useState<{ lastSyncAt: number | null; state: SyncState; lastError: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  // Keep the sync line honest: poll while mounted (cheap local IPC), and after every mode change.
  useEffect(() => {
    let cancelled = false;
    const poll = (): void => {
      void window.bytune
        ?.syncStatus()
        .then((st) => {
          if (cancelled) return;
          const s = st as { lastSyncAt: number | null; state?: string; lastError?: string | null } | undefined;
          setStatus({
            lastSyncAt: s?.lastSyncAt ?? null,
            state: (s?.state as SyncState) ?? "idle",
            lastError: s?.lastError ?? null,
          });
        })
        .catch(() => undefined);
    };
    poll();
    const t = setInterval(poll, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [session.mode]);

  const run = async (fn: () => Promise<unknown>, done: string): Promise<void> => {
    setBusy(true);
    try {
      await fn();
      toast(done, "success");
    } catch (err) {
      toast(ipcMessage(err, "Sync failed"), "error");
    } finally {
      setBusy(false);
    }
  };

  const onDrive = session.kind === "drive";
  const signOutWithConfirm = (): void => {
    openDialog({
      title: "Sign out of ByTune?",
      body: onDrive
        ? "Your library stays in your Google Drive. Sign in with the same Google account any time to get it back."
        : "Your account data is safely backed up to the cloud. You can sign in again any time to restore it.",
      confirmLabel: "Sign out",
      cancelLabel: "Cancel",
      onConfirm: () => void run(async () => { await window.bytune?.authSignOut(); }, "Signed out"),
    });
  };

  // Google wants a fresh sign-in (it expired or was removed): the same "Continue with Google", once more.
  const signInToGoogleAgain = (): void =>
    void run(async () => {
      await window.bytune?.authSignInDrive();
      await useSession.getState().refresh();
    }, "Signed in. Syncing again");

  const changeDisplayName = (): void => {
    openDialog({
      title: session.displayName ? "Change display name" : "Add a display name",
      body:
        session.mode === "account"
          ? "What people see in rooms and around ByTune. Up to 30 characters."
          : "Shown around ByTune on this PC. Up to 30 characters.",
      initialValue: session.displayName ?? "",
      placeholder: "Display name",
      confirmLabel: "Save",
      onConfirm: (value) => {
        if (normalizeDisplayName(value) === session.displayName) return;
        const problem = displayNameProblem(value);
        if (problem) {
          toast(problem, "error");
          return;
        }
        void run(async () => {
          await window.bytune?.authSetDisplayName(value);
          await useSession.getState().refresh();
        }, "Display name saved");
      },
    });
  };

  // Guests upgrade by re-running onboarding; their local data stays and merges into the account on
  // the first sync.
  const join = async (): Promise<void> => {
    if (session.mode === "guest") {
      try {
        await window.bytune?.authClearGuestProfile();
      } catch {
        toast("Couldn't open onboarding. Try again.", "error");
        return;
      }
    }
    void useSession.getState().refresh();
  };

  const signedIn = session.mode === "account";
  const sync: { text: string; tone: "good" | "busy" | "bad" | "local" } = !session.loaded
    ? { text: "…", tone: "local" }
    : signedIn && session.googleSignInNeeded
      ? { text: "Paused: sign in to Google again", tone: "bad" }
    : signedIn
      ? status?.state === "syncing"
        ? { text: "Syncing…", tone: "busy" }
        : status?.state === "error"
          ? { text: "Sync error, will retry", tone: "bad" }
          : status?.state === "pending"
            ? { text: "Pending changes", tone: "busy" }
            : status?.lastSyncAt
              ? { text: `Synced ${new Date(status.lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, tone: "good" }
              : { text: "Signed in, backing up automatically", tone: "good" }
      : session.mode === "guest"
        ? { text: "Your data is stored only on this device", tone: "local" }
        : { text: "Not signed in", tone: "local" };

  return (
    <>
      <IdentityCard sync={sync} onEditName={changeDisplayName} />
      {signedIn && onDrive ? (
        <Group title="Sync">
          {session.googleSignInNeeded ? (
            <Row
              icon={RefreshCw}
              title="Sign in to Google again"
              note="Google asked for a fresh sign-in, so syncing is paused. Your library is safe on this device"
              control={
                <Button kind="primary" disabled={busy} onClick={signInToGoogleAgain}>
                  Sign in
                </Button>
              }
            />
          ) : (
            <Row
              icon={CloudUpload}
              title="Google Drive sync"
              note="On. Changes reach your other devices within seconds"
              control={
                <Button disabled={busy} onClick={() => void run(async () => { await window.bytune?.syncNow(); }, "Synced")}>
                  Sync now
                </Button>
              }
            />
          )}
          <Row
            icon={CloudDownload}
            title="Restore from Google Drive"
            note="Replaces this device's copy with the one in your Drive. A local backup is kept first"
            control={
              <Button disabled={busy || session.googleSignInNeeded} onClick={() => void run(async () => { await window.bytune?.syncRestoreNow(); }, "Restored from Google Drive")}>
                Restore
              </Button>
            }
          />
        </Group>
      ) : signedIn ? (
        <Group title="Backup">
          {session.moveBy && (
            <Row
              icon={FolderLock}
              title="Move to Google Drive"
              note={`ByTune accounts close on ${dayText(session.moveBy)}. Your library will sync through your own Google Drive`}
              control={
                <Button kind="primary" onClick={openMoveCard}>
                  Move
                </Button>
              }
            />
          )}
          <Row
            icon={CloudUpload}
            title="Cloud backup"
            note="On. Changes upload within seconds"
            control={
              <Button disabled={busy} onClick={() => void run(async () => { await window.bytune?.syncBackupNow(); }, "Backup complete")}>
                Back up now
              </Button>
            }
          />
          <Row
            icon={CloudDownload}
            title="Restore from the cloud"
            note="Replaces this device's copy with the cloud's. A local backup is kept first"
            control={
              <Button disabled={busy} onClick={() => void run(async () => { await window.bytune?.syncRestoreNow(); }, "Restored from cloud")}>
                Restore
              </Button>
            }
          />
        </Group>
      ) : (
        <Group title="Backup">
          <Row
            icon={CloudUpload}
            title="Back up your library"
            note="Sign in with Google and it's kept in your own Google Drive, in sync on every device"
            control={
              <Button kind="primary" onClick={() => void join()}>
                Continue with Google
              </Button>
            }
          />
        </Group>
      )}
      <ConnectedServices />
      {signedIn && (
        <Group title="Session">
          <Row
            icon={LogOut}
            title="Sign out"
            note="Your library stays backed up, ready for when you sign in again"
            control={
              <Button kind="danger" disabled={busy} onClick={signOutWithConfirm}>
                Sign out
              </Button>
            }
          />
        </Group>
      )}
    </>
  );
}

/**
 * Who you are, at the top of Settings: the avatar from the top bar's profile button, your name and
 * how your backup stands, over a slow wall of your own covers (the collection pages' wall, small).
 */
function IdentityCard({
  sync,
  onEditName,
}: {
  sync: { text: string; tone: "good" | "busy" | "bad" | "local" };
  onEditName: () => void;
}) {
  const session = useSession();
  const liked = useLibrary((s) => s.liked);
  const history = useLibrary((s) => s.history);
  const covers = useMemo(() => wallCovers([...liked, ...history].map((t) => upgradeArtwork(t.thumb)), 36), [liked, history]);
  const signedIn = session.mode === "account";
  const shown = shownName(session);
  const name = shown ?? (signedIn ? "Account" : session.mode === "guest" ? "Guest" : "No account");
  const { color, letter } = avatarFor(session.mode, avatarSeed(session), shown);
  const photo = useSettings((s) => s.profilePhoto);
  // Your own picture: the system picker, then its middle square, small (it syncs with your settings).
  const choosePhoto = async (): Promise<void> => {
    try {
      const picked = await pickSquareImage(256, { title: "Frame your photo", confirmLabel: "Use photo", round: true });
      if (!picked) return;
      useSettings.getState().setProfilePhoto(picked);
      useUI.getState().toast("Photo changed", "success");
    } catch (err) {
      useUI.getState().toast(err instanceof Error ? err.message : "ByTune couldn't use that image.", "error");
    }
  };
  return (
    <section data-setting-group className="st-group">
      <div data-setting-row className="st-id">
        {covers.length > 0 && (
          <div aria-hidden className="st-id-wall">
            {[0, 1, 2].map((r) => {
              const row = covers.slice(r * 12, r * 12 + 12);
              return (
                <div
                  key={r}
                  className="st-id-wall-row"
                  style={{ animationDuration: `${110 + r * 30}s`, animationDirection: r % 2 ? "reverse" : "normal" }}
                >
                  {[...row, ...row].map((src, i) => (
                    <span key={i} className="st-id-tile" style={{ backgroundImage: `url(${JSON.stringify(src)})` }}>
                      <SoftShadow shadows={ID_TILE_SHADOW} radius={8} />
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        )}
        {/* The avatar clips its photo, so its shadow sits on a shell around it. */}
        <span className="st-id-avatar-shell">
        <button
          type="button"
          className={`st-id-avatar${photo ? " has-photo" : ""}`}
          style={photo ? undefined : { backgroundColor: color }}
          onClick={() => void choosePhoto()}
          title={photo ? "Change photo" : "Add a photo"}
          aria-label={photo ? "Change photo" : "Add a photo"}
        >
          {photo ? <img src={photo} alt="" draggable={false} /> : letter}
          <span aria-hidden className="st-id-avatar-edit">
            <Camera />
          </span>
        </button>
        <SoftShadow shadows={AVATAR_SHADOW} radius="circle" />
        </span>
        <div className="st-id-text">
          <div className="st-id-name">
            <span className="truncate">{name}</span>
            {/* A guest with a name of their own says they're a guest; one without is already called "Guest". */}
            {session.mode === "guest" && shown && <span className="st-badge">Guest</span>}
          </div>
          {/* Who signs in shows here only (the Google address, or an old account's username): everywhere else it's the display name. */}
          {signedIn && (
            <div className="st-id-user">{session.kind === "drive" ? (session.email ?? "") : `@${session.username ?? ""}`}</div>
          )}
          <div className={`st-id-sync is-${sync.tone}`}>{sync.text}</div>
        </div>
        <div className="st-id-actions">
          {session.mode && <Button onClick={onEditName}>{session.displayName ? "Edit name" : "Add name"}</Button>}
          {photo ? (
            <Button onClick={() => useSettings.getState().setProfilePhoto("")}>Remove photo</Button>
          ) : (
            <Button onClick={() => void choosePhoto()}>Add photo</Button>
          )}
        </div>
      </div>
    </section>
  );
}

const MATCH_LANGUAGE_LABEL: Record<MatchLanguage | "", string> = {
  "": "Any",
  telugu: "Telugu",
  tamil: "Tamil",
  hindi: "Hindi",
  kannada: "Kannada",
  malayalam: "Malayalam",
  english: "English",
};

/**
 * Connect Spotify: the listener's own Spotify playlists and Liked Songs in the sidebar, matched to
 * YouTube Music. The session stays in main (electron/spotify.ts), sealed, never uploaded. The language
 * row applies to every import too.
 */
function ConnectedServices() {
  const status = useSpotify((s) => s.status);
  const connecting = useSpotify((s) => s.connecting);
  const language = useSettings((s) => s.matchLanguage);
  const connect = (): void => void connectSpotify();
  return (
    <Group
      title="Connected services"
      note="Connecting signs in to Spotify in a window of its own. ByTune keeps that session on this computer for this ByTune account, encrypted, and never uploads it. It reads your playlists the way Spotify's web player does, which isn't an official Spotify feature: it may stop working, and it isn't allowed by Spotify's terms. Songs are found on YouTube Music to play."
    >
      <Row
        icon={SpotifyIcon}
        title="Spotify"
        note={
          status.connected
            ? status.problem ?? (status.name ? `Connected as ${status.name}` : "Connected")
            : connecting
              ? "Finish signing in in the Spotify window"
              : "Your playlists and Liked Songs, in your library"
        }
        control={
          status.connected ? (
            <>
              {status.problem && <Button onClick={connect}>Reconnect</Button>}
              <Button onClick={askToDisconnectSpotify}>Disconnect</Button>
            </>
          ) : (
            <Button kind="primary" onClick={connect} disabled={connecting}>
              {connecting ? "Connecting…" : "Connect"}
            </Button>
          )
        }
      />
      <Row
        icon={Languages}
        title="Song versions"
        note="When a song has versions in several languages, imports and Spotify playlists pick this one"
        control={<Pick>{MATCH_LANGUAGE_LABEL[language]}</Pick>}
        onPointerDown={keepMenu}
        onClick={(row) =>
          toggleMenuAt(
            row,
            choiceMenu(["", ...MATCH_LANGUAGES] as (MatchLanguage | "")[], MATCH_LANGUAGE_LABEL, language, (l) =>
              useSettings.getState().setMatchLanguage(l)
            )
          )
        }
      />
    </Group>
  );
}

/* ============================================================ playback */

function PlaybackPane() {
  const s = useSettings();
  // At 0 the crossfade is also the Automix blend length, so it stays visible: Automix picks 6s then.
  const fade = s.crossfadeSeconds === 0 ? (s.smartFade ? "Auto" : "Off") : `${s.crossfadeSeconds}s`;
  const speed = `${s.playbackSpeed.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")}x`;
  return (
    <>
      <Group title="Transitions">
        <Row icon={Activity} title="Crossfade" note="Blend the end of one track into the next" control={<Reading text={fade} widest={["Auto", "12s"]} />}>
          <Range
            label="Crossfade"
            valueText={fade}
            min={0}
            max={12}
            step={1}
            value={s.crossfadeSeconds}
            onChange={s.setCrossfadeSeconds}
            ends={[s.smartFade ? "Auto" : "Off", "12s"]}
            major={3}
          />
        </Row>
        <Row
          icon={Sparkles}
          title="Automix"
          note={s.smartFade ? "Blends where the music really ends and lines up beats when tempos match" : "Off: blends use the crossfade length above"}
          toggle={{ checked: s.smartFade, onChange: s.setSmartFade }}
        />
        <Row
          icon={VolumeX}
          title="Skip silence"
          note="Skip the silence at the start and end of songs"
          toggle={{ checked: s.skipSilence, onChange: s.setSkipSilence }}
        />
      </Group>
      <Group title="Suggestions">
        <Row
          icon={InfinityIcon}
          title="Autoplay"
          note="When your songs run out, keep playing music like them"
          toggle={{ checked: s.autoplay, onChange: s.setAutoplay }}
        />
        <Row
          icon={Repeat2}
          title="Don't repeat suggestions"
          note="Keep recently played tracks out of the home feed"
          toggle={{ checked: s.dontRepeatSuggestions, onChange: s.setDontRepeatSuggestions }}
        />
      </Group>
      <Group title="Speed">
        <Row icon={Gauge} title="Playback speed" note="Pitch-preserving tempo for everything you play" control={<Reading text={speed} widest={["1.75x"]} />}>
          <Range
            label="Playback speed"
            valueText={speed}
            min={0.5}
            max={2}
            step={0.05}
            value={s.playbackSpeed}
            onChange={s.setPlaybackSpeed}
            ends={["0.5x", "2x"]}
            origin={1}
            major={0.25}
          />
        </Row>
      </Group>
      {/* Windows only: macOS always keeps ByTune running (and playing) with the window closed, and the Dock brings it back. */}
      {isWindows && (
        <Group title="Background">
          <Row
            icon={PanelBottom}
            title="Close to tray"
            note="Closing the window pauses the music; quit from the tray icon"
            toggle={{ checked: s.closeToTray, onChange: s.setCloseToTray }}
          />
        </Group>
      )}
    </>
  );
}

/* ============================================================ sound */

function SoundPane() {
  const s = useSettings();
  return (
    <>
      <Group title="Streaming">
        <Row icon={Wifi} title="Streaming quality" note="The highest quality ByTune streams">
          <Choice
            label="Streaming quality"
            value={s.streamingQuality}
            options={["low", "medium", "high", "lossless"] as const}
            labels={STREAM_QUALITY_LABEL}
            onChange={s.setStreamingQuality}
          />
        </Row>
      </Group>
      <Group title="Loudness">
        <Row icon={Volume2} title="Volume leveling" note="Bring every song to a similar loudness">
          <Choice
            label="Volume leveling"
            value={s.loudnessLevel}
            options={["off", "quiet", "normal", "loud"] as const}
            labels={LOUDNESS_LABEL}
            onChange={s.setLoudnessLevel}
          />
        </Row>
      </Group>
      <OutputDevice />
      <Group title="Equalizer">
        <Equalizer />
      </Group>
    </>
  );
}

/**
 * Output device: routes playback to a specific speaker or headset via setSinkId. Chromium hides device
 * labels until the page has held capture permission once, so the first menu open asks for it on
 * explicit intent; failure degrades to generic "Speaker N" names.
 */
function OutputDevice() {
  const sinkId = useSettings((st) => st.audioSinkId);
  const [devices, setDevices] = useState<OutputDeviceChoice[] | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = (): void => {
      void listOutputDevices().then((list) => {
        if (alive) setDevices(list);
      });
    };
    refresh();
    // Plugging or unplugging a device must update the row and the menu live.
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    md?.addEventListener?.("devicechange", refresh);
    return () => {
      alive = false;
      md?.removeEventListener?.("devicechange", refresh);
    };
  }, []);
  const current = devices?.find((d) => d.deviceId === sinkId);
  // Where sound is going right now: the pinned device, or, when following the system default,
  // whichever physical endpoint the OS currently routes "default" to. Resolving this is what makes
  // the row move when Windows hands the default to a newly connected headset.
  const active = devices?.find((d) => d.deviceId !== "" && d.activeDefault);
  const value = sinkId ? (current?.label ?? "System default") : active ? active.label : "System default";
  const itemsFor = (list: OutputDeviceChoice[]): MenuItem[] =>
    list.map((d) => ({
      // The default names the device it's following on a line of its own, so neither is cut short.
      label: d.deviceId === "" ? "System default" : d.label,
      note: d.deviceId === "" && active ? active.label : undefined,
      checked: d.deviceId === sinkId,
      action: () => useSettings.getState().setAudioSinkId(d.deviceId),
    }));
  return (
    <Group title="Output" note="If the device disappears (a headset unplugged, Bluetooth dropped), playback pauses and goes back to the system default.">
      <Row
        icon={Speaker}
        title="Output device"
        note={sinkId ? "Pinned to this device" : "Following the system default"}
        control={<Pick>{devices ? value : "System default"}</Pick>}
        onPointerDown={keepMenu}
        onClick={(row) => {
          // Same toggle contract as the other pickers: a click on the row closes the open menu;
          // otherwise the list resolves (async) and the menu opens anchored to the row. The anchor is
          // measured now: the row may re-render before the list arrives.
          const rect = menuAnchor(row);
          const ui = useUI.getState();
          if (ui.contextMenu) {
            ui.closeContextMenu();
            return;
          }
          void listOutputDevices().then((list) => {
            setDevices(list);
            ui.openContextMenu(rect.right, rect.bottom + 6, itemsFor(list), { alignRight: true });
          });
        }}
      />
    </Group>
  );
}

/* ============================================================ view */


const PANES: Record<CategoryId, () => ReactNode> = {
  account: () => <AccountPane />,
  playback: () => <PlaybackPane />,
  sound: () => <SoundPane />,
  lyrics: () => <LyricsPane />,
  display: () => <DisplayPane />,
  library: () => <LibraryPane />,
  data: () => <DataPane />,
  about: () => <AboutPane />,
};

/* ============================================================ view */

export function SettingsView() {
  const param = useUI((s) => s.view.param);
  const active: CategoryId = isCategory(param) ? param : "account";
  const [filter, setFilter] = useState("");
  const q = filter.trim();
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // Which way the step went, for the pane's entrance: down the list rises, up the list drops.
  const last = useRef(active);
  const up = indexOf(active) < indexOf(last.current);
  useEffect(() => {
    last.current = active;
  }, [active]);
  const category = CATEGORIES[indexOf(active)];

  const pick = (id: CategoryId): void => {
    setFilter("");
    useUI.getState().replaceView({ name: "settings", param: id });
  };

  // The light under the category you're in: placed from the button's own box, so it slides between
  // categories in the rail and along the strip on a narrow page alike. It arrives without sliding the
  // first time.
  const [light, setLight] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [lightMoves, setLightMoves] = useState(false);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const place = (): void => {
      const el = nav.querySelector<HTMLElement>(`[data-cat="${active}"]`);
      if (!el) return;
      const next = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      setLight((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next));
      // On a narrow page the categories scroll sideways: keep the current one in view.
      if (nav.scrollWidth > nav.clientWidth) {
        const left = el.offsetLeft - 8;
        const right = el.offsetLeft + el.offsetWidth + 8;
        if (left < nav.scrollLeft) nav.scrollLeft = left;
        else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth;
      }
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [active]);
  useEffect(() => {
    if (!light || lightMoves) return;
    const id = window.requestAnimationFrame(() => setLightMoves(true));
    return () => window.cancelAnimationFrame(id);
  }, [light, lightMoves]);

  // Search: every category's rows are on the page; show the rows whose words match (a category's or a
  // group's title shows all of it), after every render so conditional rows follow. Inline display,
  // not [hidden]: utility display classes outrank [hidden].
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !q) return;
    const ql = q.toLowerCase();
    const hits = (el: Element | null): boolean => !!el && (el.textContent ?? "").toLowerCase().includes(ql);
    const show = (el: HTMLElement, on: boolean): void => {
      el.style.display = on ? "" : "none";
    };
    let any = false;
    root.querySelectorAll<HTMLElement>("[data-setting-category]").forEach((cat) => {
      const whole = hits(cat.querySelector("[data-setting-category-title]"));
      let anyGroup = false;
      cat.querySelectorAll<HTMLElement>("[data-setting-group]").forEach((group) => {
        const rows = [...group.querySelectorAll<HTMLElement>("[data-setting-row]")];
        const all = whole || hits(group.querySelector("[data-setting-header]"));
        let anyRow = false;
        for (const row of rows) {
          const on = all || hits(row);
          show(row, on);
          anyRow ||= on;
        }
        const on = rows.length ? anyRow : all || hits(group);
        show(group, on);
        anyGroup ||= on;
      });
      show(cat, anyGroup);
      any ||= anyGroup;
    });
    const empty = root.querySelector<HTMLElement>("[data-settings-empty]");
    if (empty) show(empty, !any);
  });

  const onNavKey = (e: React.KeyboardEvent): void => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-cat]")?.dataset.cat;
    if (!isCategory(from)) return;
    e.preventDefault();
    const next = CATEGORIES[(indexOf(from) + step + CATEGORIES.length) % CATEGORIES.length].id;
    pick(next);
    navRef.current?.querySelector<HTMLElement>(`[data-cat="${next}"]`)?.focus();
  };

  return (
    <div ref={rootRef} className={`st-wrap${q ? " st-searching" : ""}`}>
      <div className="st-layout">
        <aside className="st-rail">
          <h1 className="st-title">Settings</h1>
          <div className="st-search">
            <Search aria-hidden className="w-4 h-4" />
            <input
              id="settings-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filter) {
                  e.stopPropagation();
                  setFilter("");
                }
              }}
              placeholder="Search settings"
              aria-label="Search settings"
              autoComplete="off"
              spellCheck={false}
            />
            {filter && (
              <button type="button" aria-label="Clear search" onClick={() => setFilter("")} className="st-search-clear">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <nav ref={navRef} aria-label="Settings categories" className="st-nav" onKeyDown={onNavKey}>
            <span
              aria-hidden
              className={`st-nav-light${lightMoves ? " is-moving" : ""}${q || !light ? " is-hidden" : ""}`}
              style={
                light
                  ? ({ "--x": `${light.x}px`, "--y": `${light.y}px`, "--w": `${light.w}px`, "--h": `${light.h}px` } as CSSProperties)
                  : undefined
              }
            />
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                data-cat={c.id}
                aria-current={!q && c.id === active ? "page" : undefined}
                onClick={() => pick(c.id)}
                className="st-nav-item"
              >
                <c.icon aria-hidden className="w-[18px] h-[18px]" />
                <span>{c.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <div className="st-main">
          {q ? (
            <div className="st-results">
              {CATEGORIES.map((c) => (
                <section key={c.id} data-setting-category className="st-result">
                  <h2 data-setting-category-title className="st-result-title">
                    {c.label}
                  </h2>
                  {PANES[c.id]()}
                </section>
              ))}
              <p data-settings-empty style={{ display: "none" }} className="st-empty">
                No settings match “{q}”
              </p>
            </div>
          ) : (
            <div key={active} className={`st-pane${up ? " is-up" : ""}`}>
              <header className="st-pane-head">
                <h2 className="st-pane-title">{category.label}</h2>
                <p className="st-pane-lede">{category.lede}</p>
              </header>
              {PANES[active]()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

