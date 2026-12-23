/**
 * Where the bundled MP3 encoder lives.
 *
 * ByTune ships its own ffmpeg binary (built with libmp3lame) and never looks
 * on PATH or at any user-supplied location: a packaged app reads it from
 * resources/ffmpeg, a development checkout reads it from
 * vendor/ffmpeg/<platform>-<arch> (filled by scripts/fetch-encoder.mjs).
 *
 * Kept free of Electron imports so the path rules are unit-testable.
 */
import * as fs from "fs";
import * as path from "path";

export interface EncoderLocation {
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
  platform: string;
  arch: string;
}

export const ENCODER_MISSING_MESSAGE =
  "MP3 encoder is not bundled in this build. Download as M4A, or use a full build with the encoder.";

/** The archive directory name for a platform and architecture, e.g. "win32-x64" or "darwin-arm64". */
export function encoderTarget(platform: string, arch: string): string {
  const p = String(platform ?? "").replace(/[^a-z0-9]/gi, "");
  const a = String(arch ?? "").replace(/[^a-z0-9]/gi, "");
  return `${p}-${a}`;
}

/** The executable name inside resources/ffmpeg or vendor/ffmpeg/<target>. */
export function encoderFileName(platform: string): string {
  return platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
}

/** The one path ByTune will ever launch as the encoder. */
export function resolveEncoderPath(loc: EncoderLocation): string {
  const name = encoderFileName(loc.platform);
  if (loc.isPackaged) return path.join(loc.resourcesPath, "ffmpeg", name);
  return path.join(loc.appPath, "vendor", "ffmpeg", encoderTarget(loc.platform, loc.arch), name);
}

/** The encoder's absolute path when it is present and runnable, else null. Never consults PATH. */
export function findEncoder(loc: EncoderLocation): string | null {
  if (!loc.platform || !loc.arch) return null;
  if (loc.isPackaged && !loc.resourcesPath) return null;
  if (!loc.isPackaged && !loc.appPath) return null;
  const file = resolveEncoderPath(loc);
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size === 0) return null;
    if (loc.platform !== "win32") fs.accessSync(file, fs.constants.X_OK);
    return file;
  } catch {
    return null;
  }
}
