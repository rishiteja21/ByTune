import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { parseFile } from "music-metadata";
import { buildTranscodeArgs, conversionReason, transcodeToMp3 } from "../.test-build/mp3-encode.mjs";
import { writeMp3Tags } from "../.test-build/id3-tags.mjs";

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const JPEG = readFileSyncFixture("tests/fixtures/m4a/cover.jpg");

function readFileSyncFixture(rel) {
  return fs.readFileSync(path.join(ROOT, rel));
}

async function loadModule(entry, outName, setup) {
  const outfile = path.resolve(`.test-build/${outName}-${process.pid}.cjs`);
  await build({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile,
    plugins: setup ? [{ name: "test-stubs", setup }] : [],
  });
  return require(outfile);
}

function posixScript(dir, name, body) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}

test("buildTranscodeArgs: CBR and VBR quality flags, no metadata on the command line", () => {
  const cbr = { 128: "128k", 192: "192k", 256: "256k", 320: "320k" };
  for (const [q, flag] of Object.entries(cbr)) {
    const args = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", q);
    const bi = args.indexOf("-b:a");
    assert.ok(bi >= 0, `CBR ${q}`);
    assert.equal(args[bi + 1], flag);
    assert.equal(args.includes("-q:a"), false, "no VBR flag on a CBR setting");
    assert.equal(args[args.indexOf("-c:a") + 1], "libmp3lame");
    assert.equal(args[args.indexOf("-f") + 1], "mp3");
    assert.equal(args.at(-1), "/tmp/out.mp3");
    assert.ok(args.indexOf("-i") < args.indexOf("-c:a"), "input comes before output codec options");
  }
  assert.equal(buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "v0")[buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "v0").indexOf("-q:a") + 1], "0");
  assert.equal(buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "v2")[buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "v2").indexOf("-q:a") + 1], "2");
  for (const q of ["v0", "v2"]) {
    const args = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", q);
    assert.equal(args.includes("-b:a"), false, "no CBR flag on a VBR setting");
  }
  const args = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192");
  assert.deepEqual(args.slice(args.indexOf("-map_metadata"), args.indexOf("-map_metadata") + 2), ["-map_metadata", "-1"]);
  assert.ok(args.includes("-vn") && args.includes("-sn") && args.includes("-dn"), "audio only");

  // A file name with spaces, quotes and shell syntax stays one literal argument.
  const hostileIn = "/tmp/in put '$(touch pwned)'.m4a";
  const hostileOut = "/tmp/out put '$(touch pwned)'.mp3";
  const hargs = buildTranscodeArgs(hostileIn, hostileOut, "192");
  assert.equal(hargs[hargs.indexOf("-i") + 1], hostileIn);
  assert.equal(hargs.at(-1), hostileOut);
  assert.equal(hargs.filter((a) => a === hostileIn).length, 1);
  assert.equal(JSON.stringify(hargs).includes("Halo"), false);
});

test("encoder path resolution: packaged resources, dev vendor folder, never PATH", async () => {
  const enc = await loadModule("electron/encoder.ts", "encoder-loc", null);
  assert.equal(enc.encoderTarget("darwin", "arm64"), "darwin-arm64");
  assert.equal(enc.encoderTarget("win32", "x64"), "win32-x64");
  assert.equal(enc.encoderFileName("win32"), "ffmpeg.exe");
  assert.equal(enc.encoderFileName("darwin"), "ffmpeg");
  assert.equal(enc.encoderFileName("linux"), "ffmpeg");

  const packaged = enc.resolveEncoderPath({ isPackaged: true, resourcesPath: "/opt/ByTune/resources", appPath: "/unused", platform: "linux", arch: "x64" });
  assert.equal(packaged, path.join("/opt/ByTune/resources", "ffmpeg", "ffmpeg"));
  const winPackaged = enc.resolveEncoderPath({ isPackaged: true, resourcesPath: "C:\\Program Files\\ByTune\\resources", appPath: "C:\\unused", platform: "win32", arch: "x64" });
  assert.equal(winPackaged, path.join("C:\\Program Files\\ByTune\\resources", "ffmpeg", "ffmpeg.exe"));
  const dev = enc.resolveEncoderPath({ isPackaged: false, resourcesPath: "/unused", appPath: "/repo", platform: "linux", arch: "x64" });
  assert.equal(dev, path.join("/repo", "vendor", "ffmpeg", "linux-x64", "ffmpeg"));
  const devMac = enc.resolveEncoderPath({ isPackaged: false, resourcesPath: "/unused", appPath: "/repo", platform: "darwin", arch: "arm64" });
  assert.equal(devMac, path.join("/repo", "vendor", "ffmpeg", "darwin-arm64", "ffmpeg"));

  const dir = mkdtempSync(path.join(tmpdir(), "bytune-encoder-path-"));
  const oldPath = process.env.PATH;
  try {
    const missing = { isPackaged: false, resourcesPath: "", appPath: dir, platform: process.platform, arch: process.arch };
    assert.equal(enc.findEncoder(missing), null, "missing binary is null");

    // An ffmpeg planted on PATH must not be found: only vendor/ffmpeg/<target> counts.
    const binDir = path.join(dir, "bin");
    fs.mkdirSync(binDir);
    const onPath = path.join(binDir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    writeFileSync(onPath, "not ours");
    if (process.platform !== "win32") fs.chmodSync(onPath, 0o755);
    process.env.PATH = binDir;
    assert.equal(enc.findEncoder(missing), null, "PATH is ignored");

    const targetDir = path.join(dir, "vendor", "ffmpeg", `${process.platform}-${process.arch}`);
    fs.mkdirSync(targetDir, { recursive: true });
    const ours = path.join(targetDir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    writeFileSync(ours, "");
    if (process.platform !== "win32") fs.chmodSync(ours, 0o755);
    assert.equal(enc.findEncoder(missing), null, "an empty file is not an encoder");
    writeFileSync(ours, "fake encoder bytes");
    if (process.platform !== "win32") {
      fs.chmodSync(ours, 0o644);
      assert.equal(enc.findEncoder(missing), null, "non-executable file is refused");
      fs.chmodSync(ours, 0o755);
    }
    assert.equal(enc.findEncoder(missing), ours);

    // Packaged app only reads resources/ffmpeg.
    const res = path.join(dir, "res");
    fs.mkdirSync(path.join(res, "ffmpeg"), { recursive: true });
    const resBin = path.join(res, "ffmpeg", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    writeFileSync(resBin, "packaged encoder");
    if (process.platform !== "win32") fs.chmodSync(resBin, 0o755);
    assert.equal(enc.findEncoder({ isPackaged: true, resourcesPath: res, appPath: dir, platform: process.platform, arch: process.arch }), resBin);

    // Unknown platform/arch yields nothing rather than a bogus path.
    assert.equal(enc.findEncoder({ isPackaged: false, resourcesPath: "", appPath: dir, platform: "", arch: "" }), null);
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("transcodeToMp3 failures are clear, clean up output, and honor cancellation", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-encode-fail-"));
  try {
    const out = path.join(dir, "out.mp3");

    // Missing binary.
    await assert.rejects(
      transcodeToMp3({ input: path.join(ROOT, "tests/fixtures/m4a/dash.m4a"), output: out, quality: "192", encoderPath: path.join(dir, "missing-ffmpeg") }),
      (err) => err instanceof Error && /^MP3 conversion failed: /.test(err.message)
    );
    assert.equal(existsSync(out), false, "no output after a failed spawn");
    assert.equal(conversionReason(new Error("MP3 conversion failed: bad data")), "bad data");
    assert.equal(conversionReason(new Error("MP3 conversion failed: " + "x".repeat(500))).length <= 300, true);

    // Pre-aborted signal never starts the encoder.
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(transcodeToMp3({ input: "in", output: out, quality: "192", encoderPath: process.execPath, signal: ac.signal }), /cancelled/);
    assert.equal(existsSync(out), false);

    // A real executable that rejects the ffmpeg arguments (node itself) exits nonzero.
    await assert.rejects(
      transcodeToMp3({ input: "in", output: out, quality: "192", encoderPath: process.execPath }),
      (err) => err instanceof Error && /^MP3 conversion failed: /.test(err.message)
    );
    assert.equal(existsSync(out), false);

    if (process.platform !== "win32") {
      // Fake encoder: writes partial output, prints a line on stderr, exits 2.
      const failing = posixScript(dir, "ffmpeg-fail", `for last do :; done; printf 'partial' > "$last"; echo 'bad data found' >&2; exit 2`);
      await assert.rejects(
        transcodeToMp3({ input: "in.m4a", output: out, quality: "192", encoderPath: failing }),
        (err) => err instanceof Error && /^MP3 conversion failed: bad data found$/.test(err.message)
      );
      assert.equal(existsSync(out), false, "partial output removed after a nonzero exit");

      // Fake encoder that prints progress and writes a small output.
      const progress = [];
      const script = posixScript(
        dir,
        "ffmpeg-progress",
        `echo 'out_time_us=500000'; sleep 0.15; echo 'out_time_us=1000000'; for last do :; done; printf 'ID3fakeaudiodata' > "$last"; exit 0`
      );
      const spacedOut = path.join(dir, "out with spaces.mp3");
      await transcodeToMp3({ input: "in.m4a", output: spacedOut, quality: "192", encoderPath: script, durationSec: 1, onProgress: (r) => progress.push(r) });
      assert.equal(existsSync(spacedOut), true);
      assert.ok(progress.includes(0.5), `progress includes 0.5, got ${JSON.stringify(progress)}`);
      assert.ok(progress.at(-1) === 1, `progress ends at 1, got ${JSON.stringify(progress)}`);

      // Cancelling a running encoder kills it and removes its output.
      const slow = posixScript(dir, "ffmpeg-slow", `sleep 5; for last do :; done; printf 'late' > "$last"`);
      const cancel = new AbortController();
      const started = Date.now();
      const pending = transcodeToMp3({ input: "in.m4a", output: out, quality: "192", encoderPath: slow, signal: cancel.signal });
      setTimeout(() => cancel.abort(), 100);
      await assert.rejects(pending, /cancelled/);
      assert.ok(Date.now() - started < 2500, "cancel rejects promptly");
      assert.equal(existsSync(out), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildTranscodeArgs: download gain adds a volume filter only when it is not 0 dB", () => {
  const plain = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192");
  assert.equal(plain.includes("-af"), false, "0 dB leaves the arguments unchanged");
  assert.equal(buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192", 0).includes("-af"), false);

  const louder = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192", 6);
  const fi = louder.indexOf("-af");
  assert.ok(fi >= 0, "gain adds the audio filter");
  assert.equal(louder[fi + 1], "volume=6dB");
  assert.ok(louder.indexOf("-i") < fi && fi < louder.indexOf("-c:a"), "volume filter sits between input and codec");
  assert.equal(louder.at(-1), "/tmp/out.mp3");
  assert.equal(louder.filter((a) => a === "-af").length, 1);

  const quieter = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "v0", -6);
  assert.equal(quieter[quieter.indexOf("-af") + 1], "volume=-6dB");
  assert.equal(quieter[quieter.indexOf("-q:a") + 1], "0", "VBR flag still present");

  // The gain is a number, rounded and clamped; a non-number never reaches ffmpeg.
  const gainArg = (gain) => {
    const args = buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192", gain);
    const at = args.indexOf("-af");
    return at >= 0 ? args[at + 1] : undefined;
  };
  assert.equal(gainArg(99), "volume=12dB");
  assert.equal(gainArg(-99), "volume=-12dB");
  assert.equal(gainArg(2.6), "volume=3dB");
  assert.equal(gainArg(-0.4), undefined, "a value rounding to 0 dB adds no filter");
  assert.equal(buildTranscodeArgs("/tmp/in.m4a", "/tmp/out.mp3", "192", "6; touch pwned").includes("-af"), false, "hostile non-number stays out");
});

const liveEncoder = (() => {
  const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const file = path.join(ROOT, "vendor", "ffmpeg", `${process.platform}-${process.arch}`, exe);
  return existsSync(file) ? file : null;
})();

/** Mean sample level of a file in dBFS, read by the same bundled ffmpeg that encoded it. */
function meanVolumeDb(file) {
  const { spawnSync } = require("node:child_process");
  const res = spawnSync(liveEncoder, ["-hide_banner", "-nostats", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(res.stderr ?? "");
  assert.ok(m, `mean_volume read from ffmpeg: ${String(res.stderr ?? "").slice(-300)}`);
  return Number(m[1]);
}

test("live encoder: every quality setting produces the requested MP3 bitrate", { skip: !liveEncoder && "run node scripts/fetch-encoder.mjs first" }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-encode-live-"));
  try {
    const input = path.join(ROOT, "tests/fixtures/m4a/dash.m4a");
    const sizes = {};
    const bitrates = {};
    for (const q of ["128", "192", "256", "320", "v0", "v2"]) {
      const out = path.join(dir, `out-${q}.mp3`);
      let lastRatio = 0;
      await transcodeToMp3({
        input,
        output: out,
        quality: q,
        encoderPath: liveEncoder,
        durationSec: 1.5,
        onProgress: (r) => (lastRatio = r),
      });
      assert.ok(existsSync(out), `${q}: output exists`);
      const meta = await parseFile(out);
      assert.match(String(meta.format.codec), /MPEG|MP3/i, `${q}: MP3 codec`);
      assert.ok(meta.format.duration > 1.3 && meta.format.duration < 1.8, `${q}: duration ${meta.format.duration}`);
      sizes[q] = fs.statSync(out).size;
      bitrates[q] = meta.format.bitrate;
      if (["128", "192", "256", "320"].includes(q)) {
        const expected = Number(q) * 1000;
        assert.ok(Math.abs(bitrates[q] - expected) / expected < 0.03, `${q}: bitrate ${bitrates[q]} close to ${expected}`);
      }
      assert.ok(lastRatio > 0.9, `${q}: progress reached ${lastRatio}`);
    }
    assert.ok(bitrates.v0 > bitrates.v2 && bitrates.v2 > 0, `VBR V0 ${bitrates.v0} > V2 ${bitrates.v2}`);
    assert.ok(sizes["320"] > sizes["192"] && sizes["192"] > sizes["128"], "CBR file sizes follow the bitrate");

    // Tagging after encoding keeps the audio readable and adds the full metadata set.
    // (The download gain is checked in its own live test below.)
    const tagged = path.join(dir, "tagged.mp3");
    await transcodeToMp3({ input, output: tagged, quality: "192", encoderPath: liveEncoder, durationSec: 1.5 });
    await writeMp3Tags(tagged, {
      title: "Tagged Song",
      artist: "Test Artist",
      album: "Test Album",
      trackNumber: 4,
      year: "2023",
      cover: { data: JPEG, mime: "image/jpeg" },
    });
    const meta = await parseFile(tagged);
    assert.equal(meta.common.title, "Tagged Song");
    assert.equal(meta.common.artist, "Test Artist");
    assert.equal(meta.common.album, "Test Album");
    assert.equal(meta.common.track.no, 4);
    assert.equal(meta.common.year, 2023);
    assert.equal(meta.common.picture?.[0]?.format, "image/jpeg");
    assert.equal(meta.format.bitrate, 192000);

    // File names with shell metacharacters are passed literally: no shell runs.
    const work = mkdtempSync(path.join(tmpdir(), "bytune-encode-names-"));
    try {
      const weirdIn = path.join(work, "in put $(touch pwned).m4a");
      const weirdOut = path.join(work, "out put $(touch pwned).mp3");
      copyFileSync(input, weirdIn);
      const cwdBefore = readdirSync(process.cwd());
      await transcodeToMp3({ input: weirdIn, output: weirdOut, quality: "128", encoderPath: liveEncoder, durationSec: 1.5 });
      assert.ok(existsSync(weirdOut), "literal output name exists");
      assert.equal(existsSync(path.join(work, "pwned")), false, "no command substitution ran in the temp dir");
      assert.deepEqual(readdirSync(process.cwd()), cwdBefore, "no command substitution ran in the cwd");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("live encoder: download gain changes the saved MP3 level by the chosen decibels", { skip: !liveEncoder && "run node scripts/fetch-encoder.mjs first" }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bytune-encode-gain-"));
  try {
    const input = path.join(ROOT, "tests/fixtures/m4a/dash.m4a");
    const levels = {};
    for (const db of [-6, 0, 6]) {
      const out = path.join(dir, `gain-${db}.mp3`);
      await transcodeToMp3({ input, output: out, quality: "192", gainDb: db, encoderPath: liveEncoder, durationSec: 1.5 });
      const meta = await parseFile(out);
      assert.equal(meta.format.bitrate, 192000, `${db} dB keeps the chosen bitrate`);
      assert.ok(meta.format.duration > 1.3 && meta.format.duration < 1.8, `${db} dB keeps the duration`);
      levels[db] = meanVolumeDb(out);
    }
    assert.ok(Math.abs(levels[6] - levels[0] - 6) < 0.3, `+6 dB should raise the level by about 6 dB: ${JSON.stringify(levels)}`);
    assert.ok(Math.abs(levels[0] - levels[-6] - 6) < 0.3, `-6 dB should lower the level by about 6 dB: ${JSON.stringify(levels)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
