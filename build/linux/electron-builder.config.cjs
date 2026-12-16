/**
 * ByTune's Linux packages: an AppImage, a deb and an rpm, each for x64 and arm64.
 *
 * Built with the electron-builder pinned beside this file (package.json here), a newer one than the
 * Windows and Mac builds use, for two things only it has:
 *   - an AppImage runtime that needs no FUSE 2 library (toolset 1.0.3), whose launcher turns
 *     Chromium's sandbox off only where the system refuses unprivileged user namespaces;
 *   - an AppArmor profile installed with the deb and rpm, so Ubuntu 24.04 and newer let the
 *     sandbox run.
 * Name, files, link scheme and release feed come from package.json's "build", so the Linux app is the
 * same app as on Windows and macOS.
 *
 *   npm run dist:linux        on Linux (CI: .github/workflows/build-linux.yml)
 */
const { build } = require("../../package.json");

/** Files "Open with" offers ByTune for (the formats electron/audio-types.ts plays). */
const AUDIO_TYPES = [
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac",
  "audio/x-flac",
  "audio/ogg",
  "audio/x-vorbis+ogg",
  "audio/opus",
  "audio/x-opus+ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
];

/**
 * The desktop entry's MIME types: the audio files, and bytune:// links (x-scheme-handler/bytune).
 * The link scheme is listed here rather than given as `protocols`: electron-builder appends each
 * protocol to this same array for every package it writes, so the deb and rpm listed it twice or
 * three times.
 */
const MIME_TYPES = [...AUDIO_TYPES, ...build.protocols.flatMap((p) => p.schemes).map((scheme) => `x-scheme-handler/${scheme}`)];

module.exports = {
  // Copy the bundled MP3 encoder for the target architecture into resources/ffmpeg.
  afterPack: require("node:path").resolve(__dirname, "../../scripts/after-pack.cjs"),
  appId: build.appId,
  productName: build.productName,
  directories: build.directories,
  // The Windows icon has no use here; build/icon.png is the window icon (electron/main.ts iconPath).
  files: build.files.filter((pattern) => !pattern.endsWith(".ico")),
  publish: build.publish,
  toolsets: { appimage: "1.0.3" },
  linux: {
    target: ["AppImage", "deb", "rpm"].map((target) => ({ target, arch: ["x64", "arm64"] })),
    // The command, the binary in /opt/ByTune and the .desktop file: bytune. package.json's
    // desktopName (bytune.desktop) is what Electron reports as the window's app id, so they match.
    executableName: "bytune",
    syncDesktopName: true,
    icon: "build/icon.png",
    category: "AudioVideo;Audio;Player",
    synopsis: "Music player for YouTube Music, with synced lyrics",
    description:
      "ByTune plays YouTube Music in a desktop player of its own: synced lyrics, an equalizer, Replay listening stats, your own music folders, Rooms to listen together, and your library synced through your Google Drive.",
    // No email by choice: the packages point to the website.
    maintainer: "ByTune <https://bytune.space>",
    vendor: "ByTune",
    mimeTypes: MIME_TYPES,
    desktop: {
      entry: {
        GenericName: "Music Player",
        Keywords: "music;player;youtube;lyrics;playlist;audio;",
        StartupNotify: "true",
      },
    },
  },
  // No version in the file name: an in-app update replaces the AppImage where it is, keeping its name
  // (and any shortcut to it), as the Windows installer's ByTune-Setup.exe does.
  appImage: {
    artifactName: "ByTune-${arch}.${ext}",
  },
  deb: {
    packageName: "bytune",
    artifactName: "bytune_${version}_${arch}.${ext}",
    afterRemove: "build/linux/after-remove.tpl",
    priority: "optional",
    packageCategory: "sound",
    // electron-builder's list, plus the sound and graphics libraries Chromium loads.
    depends: [
      "libgtk-3-0",
      "libnotify4",
      "libnss3",
      "libxss1",
      "libxtst6",
      "xdg-utils",
      "libatspi2.0-0",
      "libuuid1",
      "libsecret-1-0",
      "libasound2",
      "libgbm1",
    ],
  },
  rpm: {
    packageName: "bytune",
    artifactName: "bytune-${version}.${arch}.${ext}",
    afterRemove: "build/linux/after-remove.tpl",
    packageCategory: "Applications/Multimedia",
  },
};
