# ByTune on Linux

## What ships

Each release carries six Linux packages and two update feeds:

| File | For |
|---|---|
| `ByTune-x86_64.AppImage`, `ByTune-arm64.AppImage` | any distribution, no install |
| `bytune_<version>_amd64.deb`, `bytune_<version>_arm64.deb` | Debian, Ubuntu, Mint, Pop!_OS |
| `bytune-<version>.x86_64.rpm`, `bytune-<version>.aarch64.rpm` | Fedora, RHEL, openSUSE |
| `latest-linux.yml`, `latest-linux-arm64.yml` | in-app updates (x64, arm64) |

The deb and rpm install to `/opt/ByTune`, with the `bytune` command, `bytune.desktop` in the app menu
(Open with for audio files, `bytune://` links) and the icon in the hicolor theme. The AppImage's file
name has no version, so an in-app update replaces it where it is, the way `ByTune-Setup.exe` works on
Windows.

## How it's built

[`.github/workflows/build-linux.yml`](.github/workflows/build-linux.yml) builds on every `v*` tag (and
on demand, artifacts only, from the Actions tab). It attaches the files to the release with that tag,
as the macOS workflow does, but only after every package has started for real on a runner of its own
architecture:

- the deb is installed with apt, started with Chromium's sandbox on, checked (command link, desktop
  entry, icon, AppArmor profile) and removed again;
- the AppImage runs as downloaded;
- the rpm's files are unpacked and started, and its scripts checked.

[`build/linux/smoke-test.mjs`](build/linux/smoke-test.mjs) is the start-up check: the main process up,
the window's page loaded with the app's bridge on Linux, the first screen drawn, nothing crashed.

The packages come from [`build/linux/electron-builder.config.cjs`](build/linux/electron-builder.config.cjs)
with the electron-builder pinned in `build/linux/package.json`, which is newer than the one the Windows
and Mac builds use. Only the newer one has:

- the static AppImage runtime (toolset 1.0.3), which needs no FUSE 2 library and turns Chromium's
  sandbox off only where the system refuses unprivileged user namespaces;
- the AppArmor profile in the deb and rpm, without which Ubuntu 24.04 and newer stop Chromium's
  sandbox from starting.

The Windows and Mac builds stay on the electron-builder in the root `package.json`.
`build/linux/after-remove.tpl` replaces electron-builder's removal script, which on an rpm upgrade
would delete the `bytune` command and the AppArmor profile the new version had just installed.

To build on a Linux machine (it needs `rpm` for the rpm packages, e.g. `sudo apt install rpm`):

```bash
npm ci
npm run dist:linux   # into release/
```

## Updates

The app reads `latest-linux.yml` (`latest-linux-arm64.yml` on ARM). An AppImage downloads the new one
and replaces itself; a deb or rpm downloads the new package and installs it with dpkg or rpm behind
the system's password prompt (pkexec). How a copy updates comes from how it runs and which package
manager owns `/opt/ByTune/bytune` (`electron/updater.ts`). A copy that came from no package, or an
install that fails, opens the release page on GitHub instead.

## How it differs from Windows and macOS

- **Closing the window quits.** There's no tray icon to hide into: GNOME shows none without an
  extension, and a hidden window with no icon would be lost.
- **Media keys and media controls** come from Chromium's MPRIS support, fed by the same media-session
  code as everywhere else (Windows has its own helper instead).
- **Sign-in tokens** are sealed by the desktop's keyring (GNOME Keyring or KWallet) when one runs.
- **The window** draws its own title-bar buttons, as on Windows, under X11 and Wayland.
- **The mini player** stays on top under X11. Wayland leaves that to the desktop, and GNOME doesn't
  allow it, so there it's an ordinary small window.

## At a release

The tag push starts both CI builds. When the Linux workflow is green, its files are on the draft
release. Add their SHA-256 digests to the README's "Verify your download" table with the others.
