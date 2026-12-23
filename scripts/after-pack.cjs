/**
 * electron-builder afterPack hook: ad-hoc sign the macOS app bundle.
 *
 * Without a Developer ID certificate electron-builder skips signing and ships
 * Electron's bare per-binary signatures (arm64: linker-signed, x64: none) with
 * no bundle seal. macOS rejects a downloaded copy of that bundle as "ByTune is
 * damaged and can't be opened. You should move it to the Trash." — a dead end
 * with no Open Anyway button. A complete ad-hoc signature (identity "-") turns
 * it into an ordinary unnotarized app the user can allow once in
 * System Settings → Privacy & Security.
 *
 * Hardened runtime stays off: an ad-hoc signature has no Team ID, so library
 * validation would refuse to load Electron Framework and the app would crash
 * at launch. When a Developer ID is configured, electron-builder's own signing
 * pass runs after this hook and re-signs everything with --force.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

/** builder-util's Arch enum (or a string, in newer builders) to the target name used by the encoder manifest. */
function archName(arch) {
  if (typeof arch === "string") return arch;
  const names = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };
  return names[arch] ?? String(arch);
}

/**
 * Copy the pinned MP3 encoder for this target into the app's resources:
 *   macOS: <app>/Contents/Resources/ffmpeg
 *   Windows / Linux: <appOutDir>/resources/ffmpeg
 * A package without its encoder would silently fall back to M4A on every MP3
 * download, so a missing binary fails the build with the fetch command.
 */
function copyEncoder(context) {
  const platform = context.electronPlatformName;
  const arch = archName(context.arch);
  const target = `${platform}-${arch}`;
  const exe = platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const srcDir = path.join(__dirname, "..", "vendor", "ffmpeg", target);
  const src = path.join(srcDir, exe);
  if (!fs.existsSync(src) || fs.statSync(src).size === 0) {
    throw new Error(
      `MP3 encoder for ${target} is missing. Run "npm run encoder:fetch" (or node scripts/fetch-encoder.mjs ${target}) before packaging.`
    );
  }
  const resourcesDir =
    platform === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const outDir = path.join(resourcesDir, "ffmpeg");
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, exe);
  fs.copyFileSync(src, out);
  if (platform !== "win32") fs.chmodSync(out, 0o755);
  for (const file of ["LICENSE.txt", "CREDITS.txt"]) {
    const from = path.join(srcDir, file);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(outDir, file));
  }
  return out;
}

exports.default = async function afterPack(context) {
  const encoder = copyEncoder(context);
  if (context.electronPlatformName !== "darwin") return;
  // Sign the bundled encoder before sealing the app bundle: arm64 macOS refuses
  // to run an unsigned binary, and the deep strict verify checks nested code.
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", encoder], { stdio: "inherit" });
  // electron-builder's own signer; it signs inside-out and ends with
  // `codesign --verify --deep --strict`, throwing (failing the build) if the
  // seal is not valid.
  const { signApp } = require("@electron/osx-sign");
  await signApp({
    app: path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`),
    identity: "-",
    identityValidation: false,
    platform: "darwin",
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    optionsForFile: () => ({
      hardenedRuntime: false,
      timestamp: "none",
      entitlements: path.join(__dirname, "..", "build", "entitlements.mac.plist"),
    }),
  });
};
