/**
 * Fetch ByTune's bundled MP3 encoder (ffmpeg built with libmp3lame) into
 * vendor/ffmpeg/<platform>-<arch>/ for packaging. The app itself never
 * downloads or looks up an encoder; this is a build-time step only.
 *
 * Every source is pinned by URL and SHA-256. The downloaded archive is
 * verified before anything is extracted. Binaries are written next to
 * LICENSE.txt and CREDITS.txt and copied into the packaged app's resources by
 * scripts/after-pack.cjs.
 *
 * Usage:
 *   node scripts/fetch-encoder.mjs                 current platform/arch (macOS: both arches)
 *   node scripts/fetch-encoder.mjs darwin-arm64    one or more named targets
 *   node scripts/fetch-encoder.mjs --all           every supported target
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_ROOT = path.join(ROOT, "vendor", "ffmpeg");
const RELEASE = "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1";

/**
 * Pinned encoder builds. All are GPLv3 FFmpeg builds with libmp3lame, which is
 * compatible with ByTune's GPL-3.0 license. darwin-arm64 comes from
 * ffmpeg.martin-riedl.de because the eugeneware arm64 build is configured with
 * --enable-nonfree and must not be redistributed.
 */
const MANIFEST = {
  "win32-x64": {
    url: `${RELEASE}/ffmpeg-win32-x64.gz`,
    sha256: "8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77",
    kind: "gz",
    version: "6.1.1 essentials build (gyan.dev), GPLv3, libmp3lame",
    source: "https://gyan.dev/ffmpeg/builds/ (packaged by https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)",
    licenseUrl: `${RELEASE}/win32-x64.LICENSE`,
  },
  "linux-x64": {
    url: `${RELEASE}/ffmpeg-linux-x64.gz`,
    sha256: "bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa",
    kind: "gz",
    version: "7.0.2 static (johnvansickle.com), GPLv3, libmp3lame",
    source: "https://johnvansickle.com/ffmpeg/ (packaged by https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)",
    licenseUrl: `${RELEASE}/linux-x64.LICENSE`,
  },
  "linux-arm64": {
    url: `${RELEASE}/ffmpeg-linux-arm64.gz`,
    sha256: "754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0",
    kind: "gz",
    version: "7.0.2 static (johnvansickle.com), GPLv3, libmp3lame",
    source: "https://johnvansickle.com/ffmpeg/ (packaged by https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)",
    licenseUrl: `${RELEASE}/linux-arm64.LICENSE`,
  },
  "darwin-x64": {
    url: `${RELEASE}/ffmpeg-darwin-x64.gz`,
    sha256: "929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106",
    kind: "gz",
    version: "6.1.1 (tessus), GPLv3, libmp3lame",
    source: "https://evermeet.cx/ffmpeg/ (packaged by https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)",
    licenseUrl: `${RELEASE}/darwin-x64.LICENSE`,
  },
  "darwin-arm64": {
    url: "https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip",
    sha256: "1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1",
    kind: "zip",
    entry: "ffmpeg",
    version: "9.1 (martin-riedl.de), GPLv3, libmp3lame, configured with --enable-gpl --enable-version3 (no --enable-nonfree)",
    source: "https://ffmpeg.martin-riedl.de/ (build info: https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/versions.txt)",
    licenseUrl: null,
  },
};

function targetsFromArgs(args) {
  if (args.includes("--all")) return Object.keys(MANIFEST);
  const named = args.filter((a) => !a.startsWith("-"));
  if (named.length) {
    for (const t of named) if (!MANIFEST[t]) throw new Error(`Unknown encoder target "${t}". Known: ${Object.keys(MANIFEST).join(", ")}`);
    return named;
  }
  if (process.platform === "darwin") return ["darwin-arm64", "darwin-x64"];
  return [`${process.platform}-${process.arch}`];
}

function binaryName(target) {
  return target.startsWith("win32-") ? "ffmpeg.exe" : "ffmpeg";
}

function creditsFor(target, entry) {
  return [
    `ByTune MP3 encoder (${target})`,
    "",
    `Binary: ffmpeg (${entry.version})`,
    `Archive: ${entry.url}`,
    `Archive SHA-256: ${entry.sha256}`,
    `Source: ${entry.source}`,
    "License: GNU General Public License, version 3. See LICENSE.txt in this folder.",
    "FFmpeg: https://ffmpeg.org/ (source code available from the FFmpeg project).",
    "ByTune invokes this binary as a separate process for MP3 downloads only.",
    "",
  ].join("\n");
}

/** Extract one file from a zip archive using only Node's zlib (stored or deflate entries). */
function readZipEntry(zip, wanted) {
  let eocd = -1;
  const min = Math.max(0, zip.length - 65557);
  for (let i = zip.length - 22; i >= min; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: end of central directory not found");
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw new Error("zip: bad central directory entry");
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const localOffset = zip.readUInt32LE(p + 42);
    const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
    const base = name.split("/").pop();
    if (name === wanted || base === wanted) {
      if (localOffset + 30 > zip.length || zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("zip: bad local header");
      const lNameLen = zip.readUInt16LE(localOffset + 26);
      const lExtraLen = zip.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + lNameLen + lExtraLen;
      const comp = zip.subarray(start, start + compSize);
      if (method === 0) return Buffer.from(comp);
      if (method === 8) return zlib.inflateRawSync(comp);
      throw new Error(`zip: unsupported compression method ${method}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`zip: entry "${wanted}" not found`);
}

async function fetchBuffer(url, what) {
  const res = await fetch(url, { redirect: "follow", headers: { "User-Agent": "ByTune-encoder-fetch" } });
  if (!res.ok) throw new Error(`Could not download ${what} (${res.status} ${res.statusText}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function fetchTarget(target) {
  const entry = MANIFEST[target];
  const exe = binaryName(target);
  const dir = path.join(OUT_ROOT, target);
  const binPath = path.join(dir, exe);
  const credits = creditsFor(target, entry);
  const creditsPath = path.join(dir, "CREDITS.txt");
  const licensePath = path.join(dir, "LICENSE.txt");

  let stamp = "";
  try {
    stamp = fs.readFileSync(creditsPath, "utf8");
  } catch {
    /* not fetched yet */
  }
  if (stamp === credits && fs.existsSync(binPath) && fs.statSync(binPath).size > 0 && fs.existsSync(licensePath)) {
    console.log(`[encoder] ${target}: up to date (${mb(fs.statSync(binPath).size)})`);
    return fs.statSync(binPath).size;
  }

  console.log(`[encoder] ${target}: downloading ${entry.url}`);
  const archive = await fetchBuffer(entry.url, `encoder archive for ${target}`);
  const actual = sha256(archive);
  if (actual !== entry.sha256) {
    throw new Error(`SHA-256 mismatch for ${target}: expected ${entry.sha256}, got ${actual}. Nothing was written.`);
  }

  let binary;
  if (entry.kind === "gz") {
    binary = zlib.gunzipSync(archive);
  } else if (entry.kind === "zip") {
    binary = readZipEntry(archive, entry.entry);
  } else {
    throw new Error(`Unknown archive kind ${entry.kind}`);
  }
  if (!binary || binary.length < 1024) throw new Error(`Extracted encoder for ${target} is empty`);

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(binPath, binary, { mode: 0o755 });
  if (process.platform !== "win32") fs.chmodSync(binPath, 0o755);

  let licenseText = "";
  if (entry.licenseUrl) {
    try {
      licenseText = (await fetchBuffer(entry.licenseUrl, `license for ${target}`)).toString("utf8");
    } catch (err) {
      console.warn(`[encoder] ${target}: license download failed (${err instanceof Error ? err.message : err}); using the repository LICENSE`);
    }
  }
  if (!licenseText || licenseText.length < 100) {
    licenseText = fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8");
  }
  fs.writeFileSync(licensePath, licenseText);
  fs.writeFileSync(creditsPath, credits);
  console.log(`[encoder] ${target}: wrote ${exe} (${mb(binary.length)}), archive ${mb(archive.length)}`);
  return binary.length;
}

async function main() {
  const targets = targetsFromArgs(process.argv.slice(2));
  let total = 0;
  for (const target of targets) {
    if (!MANIFEST[target]) {
      throw new Error(`No pinned encoder build for "${target}". Supported: ${Object.keys(MANIFEST).join(", ")}`);
    }
    total += await fetchTarget(target);
  }
  console.log(
    `[encoder] done. ${targets.length} target(s), ${mb(total)} of encoder binaries. ` +
      "Installers grow by roughly the compressed size of one binary per platform (about 25 to 30 MB per installer, 45 to 80 MB installed)."
  );
}

main().catch((err) => {
  console.error(`[encoder] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
