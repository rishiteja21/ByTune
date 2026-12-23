/**
 * Native MP3 transcoding: ByTune's bundled ffmpeg (libmp3lame) runs as a
 * separate child process beside the download manager, so encoding never
 * blocks the main process loop or the UI.
 *
 * Arguments are passed as an array to spawn with shell disabled, and only the
 * validated quality code, the validated gain in dB, the temp input path and
 * the temp output path ever reach it. Track metadata is never put on the
 * command line: the ID3 tag is written afterwards by id3-tags.ts.
 */
import { spawn } from "child_process";
import * as fs from "fs";
import { mp3QualityMode, normalizeDownloadGainDb, type Mp3Quality } from "../src/lib/download-format";

/**
 * The ffmpeg argument list for one MP3 conversion. `gainDb` is the download gain:
 * a volume filter on the output, so it changes only the saved file. At 0 dB the
 * filter is left out and the arguments stay the same as before.
 */
export function buildTranscodeArgs(input: string, output: string, quality: Mp3Quality, gainDb = 0): string[] {
  const mode = mp3QualityMode(quality);
  const qualityArgs = mode.mode === "cbr" ? ["-b:a", `${mode.kbps}k`] : ["-q:a", String(mode.v)];
  const gain = normalizeDownloadGainDb(gainDb);
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-loglevel",
    "error",
    "-nostats",
    "-progress",
    "pipe:1",
    "-i",
    input,
    "-vn",
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    ...(gain !== 0 ? ["-af", `volume=${gain}dB`] : []),
    "-c:a",
    "libmp3lame",
    ...qualityArgs,
    "-write_id3v1",
    "0",
    "-f",
    "mp3",
    output,
  ];
}

export interface TranscodeOptions {
  input: string;
  output: string;
  quality: Mp3Quality;
  /** Volume change in dB applied to the saved MP3 only (default 0). */
  gainDb?: number;
  encoderPath: string;
  durationSec?: number;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
}

/** One readable line from encoder stderr: no control characters, capped so a hostile file cannot flood a toast. */
function errorLine(stderr: string, fallback: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  // ffmpeg's last line is usually the concrete error ("Invalid data found..."); its first
  // lines can be the banner. Prefer the last line that is not a progress counter.
  const useful = [...lines].reverse().find((l) => !/^(frame|size|time|bitrate|speed|progress|out_time)/.test(l)) ?? lines.at(-1);
  return (useful ?? fallback).slice(0, 300);
}

/**
 * Convert `input` (normally the downloaded M4A stream) to MP3 at `output`.
 * Rejects with Error("cancelled") when the signal aborts, and with a short
 * "MP3 conversion failed: ..." message on any encoder failure. Never leaves a
 * partial output file behind on failure or cancellation.
 */
export function transcodeToMp3(opts: TranscodeOptions): Promise<void> {
  const { input, output, quality, gainDb = 0, encoderPath, durationSec = 0, signal, onProgress } = opts;
  if (!encoderPath || !input || !output) {
    return Promise.reject(new Error("MP3 conversion failed: missing encoder or file path"));
  }
  if (signal?.aborted) return Promise.reject(new Error("cancelled"));

  const args = buildTranscodeArgs(input, output, quality, gainDb);
  const cleanup = async (): Promise<void> => {
    await fs.promises.rm(output, { force: true }).catch(() => undefined);
    await fs.promises.rm(`${output}.tagging`, { force: true }).catch(() => undefined);
  };
  const fail = async (message: string): Promise<never> => {
    await cleanup();
    throw new Error(message);
  };

  return new Promise<void>((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(encoderPath, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      void fail(`MP3 conversion failed: ${err instanceof Error && err.message ? err.message.slice(0, 200) : "could not start encoder"}`).catch(reject);
      return;
    }

    let settled = false;
    let aborted = false;
    let stdout = "";
    let stderr = "";
    let lastRatio = -1;
    let lastProgressAt = 0;

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      fn();
    };

    const onAbort = (): void => {
      if (settled) return;
      aborted = true;
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      // Do not wait forever if a stuck process ignores the signal: kill hard shortly after.
      const hard = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }, 1500);
      hard.unref?.();
      finish(() => {
        void cleanup().finally(() => reject(new Error("cancelled")));
      });
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() ?? "";
      if (!onProgress || !(durationSec > 0)) return;
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(-?\d+)/.exec(line.trim());
        if (!m) continue;
        // ffmpeg writes microseconds for both out_time_us and out_time_ms.
        const sec = Number(m[1]) / 1_000_000;
        if (!Number.isFinite(sec) || sec < 0) continue;
        const ratio = Math.min(1, Math.max(0, sec / durationSec));
        const now = Date.now();
        if (ratio !== lastRatio && now - lastProgressAt >= 100) {
          lastRatio = ratio;
          lastProgressAt = now;
          try {
            onProgress(ratio);
          } catch {
            /* progress listeners never break encoding */
          }
        }
      }
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-8192);
    });

    child.on("error", (err: Error) => {
      if (aborted) return;
      const detail = err.message ? err.message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200) : "could not start encoder";
      finish(() => {
        void fail(`MP3 conversion failed: ${detail}`).catch(reject);
      });
    });

    child.on("close", (code: number | null, sig: NodeJS.Signals | null) => {
      if (aborted) return;
      if (code === 0) {
        fs.promises
          .stat(output)
          .then((st) => {
            if (!st.isFile() || st.size <= 0) {
              return fail("MP3 conversion failed: encoder produced no output");
            }
            finish(() => resolve());
          })
          .catch(() => {
            finish(() => {
              void fail("MP3 conversion failed: encoder produced no output").catch(reject);
            });
          });
        return;
      }
      const fallback = sig ? `encoder stopped (${sig})` : `encoder exited with code ${code ?? "unknown"}`;
      const message = `MP3 conversion failed: ${errorLine(stderr, fallback)}`;
      finish(() => {
        void fail(message).catch(reject);
      });
    });

    if (signal?.aborted) onAbort();
  });
}

/** Strip the fixed prefix for a user-facing fallback reason. */
export function conversionReason(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const clean = raw.replace(/^MP3 conversion failed:\s*/i, "").replace(/\s+/g, " ").trim();
  return (clean || "MP3 encoder failed").slice(0, 300);
}
