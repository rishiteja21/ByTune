/**
 * Download ETA tests: the shared estimate module. All numbers come from real
 * samples passed in by the test. Covers steady progress, first moments, stalls,
 * unknown totals, restarted transfers, invalid input and text formatting.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const outfile = path.resolve(".test-build/download-eta.mjs");
await build({
  entryPoints: [path.join(ROOT, "src/lib/download-eta.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
});
const mod = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
const { DownloadEtaTracker, estimateDownloadEta, formatEta, ETA_WINDOW_MS, ETA_MIN_ELAPSED_MS } = mod;

test("constants are the documented values", () => {
  assert.equal(ETA_WINDOW_MS, 10_000);
  assert.equal(ETA_MIN_ELAPSED_MS, 1_000);
});

test("steady real progress gives a real estimate", () => {
  const tracker = new DownloadEtaTracker();
  assert.deepEqual(tracker.add(0, 0, 10_000), { etaSeconds: null, bytesPerSec: null });
  // Under one second: no speed yet.
  assert.deepEqual(tracker.add(500, 500, 10_000), { etaSeconds: null, bytesPerSec: null });
  // 2000 bytes in 2 seconds = 1000 bytes per second. 8000 bytes left = 8 seconds.
  const est = tracker.add(2000, 2000, 10_000);
  assert.equal(est.bytesPerSec, 1000);
  assert.equal(est.etaSeconds, 8);
});

test("very first moments before enough samples give no number", () => {
  const tracker = new DownloadEtaTracker();
  assert.deepEqual(tracker.add(1000, 100, 1000), { etaSeconds: null, bytesPerSec: null });
  assert.deepEqual(tracker.add(1300, 200, 1000), { etaSeconds: null, bytesPerSec: null });
  // Exactly one second of real data is enough.
  const est = tracker.add(2000, 300, 1000);
  // 1000 ms to 2000 ms: 200 bytes in 1 second = 200 bytes per second. 700 bytes left = 3.5 seconds.
  assert.equal(est.bytesPerSec, 200);
  assert.equal(est.etaSeconds, 3.5);
});

test("stalled or paused speed returns null, not a stale number", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 0, 10_000);
  assert.equal(tracker.add(2000, 2000, 10_000).etaSeconds, 8);
  // No new bytes for 3 more seconds: the window still has the old samples.
  const stalled = tracker.add(5000, 2000, 10_000);
  assert.equal(stalled.etaSeconds, null);
  assert.equal(stalled.bytesPerSec, null);
  // After a long pause the old samples leave the window: still null until new real bytes arrive.
  assert.deepEqual(tracker.add(20_000, 2000, 10_000), { etaSeconds: null, bytesPerSec: null });
  tracker.add(21_000, 3000, 10_000);
  const resumed = tracker.add(22_000, 4000, 10_000);
  assert.equal(resumed.bytesPerSec, 1000);
  assert.equal(resumed.etaSeconds, 6);
});

test("unknown total size never gives a time", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 0, 0);
  const est = tracker.add(2000, 2000, 0);
  assert.equal(est.etaSeconds, null);
  assert.equal(est.bytesPerSec, null);
  assert.deepEqual(estimateDownloadEta([{ at: 0, downloaded: 0 }, { at: 2000, downloaded: 2000 }], 2000, 2000, -5), {
    etaSeconds: null,
    bytesPerSec: null,
  });
});

test("downloaded going backwards resets the tracker", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 1000, 10_000);
  assert.equal(tracker.add(2000, 3000, 10_000).bytesPerSec, 1000);
  // A new rendition starts over at zero: the old speed is thrown away.
  const reset = tracker.add(3000, 0, 10_000);
  assert.deepEqual(reset, { etaSeconds: null, bytesPerSec: null });
  // Fresh samples after the reset give a new real speed.
  tracker.add(4000, 500, 10_000);
  const est = tracker.add(5000, 1000, 10_000);
  assert.equal(est.bytesPerSec, 500);
  assert.equal(est.etaSeconds, 18);
});

test("completion reports zero seconds with the real speed", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 0, 1000);
  const est = tracker.add(2000, 1000, 1000);
  assert.equal(est.etaSeconds, 0);
  assert.equal(est.bytesPerSec, 500);
});

test("samples older than the window are dropped", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 0, 100_000);
  tracker.add(500, 500, 100_000);
  // At 12 seconds the early samples are outside the 10 second window.
  tracker.add(11_000, 11_500, 100_000);
  const est = tracker.add(12_000, 12_500, 100_000);
  // Window has 11s and 12s samples only: 1000 bytes in 1 second.
  assert.equal(est.bytesPerSec, 1000);
  assert.equal(est.etaSeconds, 87.5);
});

test("non-finite and negative inputs are ignored safely", () => {
  assert.deepEqual(estimateDownloadEta([], 0, 0, 100), { etaSeconds: null, bytesPerSec: null });
  const samples = [
    { at: 0, downloaded: 0 },
    { at: Number.NaN, downloaded: 500 },
    { at: 2000, downloaded: 2000 },
  ];
  const est = estimateDownloadEta(samples, 2000, 2000, 10_000);
  assert.equal(est.bytesPerSec, 1000);
  assert.equal(est.etaSeconds, 8);
  const tracker = new DownloadEtaTracker();
  assert.deepEqual(tracker.add(Number.NaN, 10, 100), { etaSeconds: null, bytesPerSec: null });
  assert.deepEqual(tracker.add(1000, -10, 100), { etaSeconds: null, bytesPerSec: null });
  const weird = estimateDownloadEta([{ at: 0, downloaded: 0 }, { at: 1000, downloaded: Infinity }], 1000, 10, 100);
  assert.deepEqual(weird, { etaSeconds: null, bytesPerSec: null });
});

test("a huge but real speed gives a finite short time", () => {
  const tracker = new DownloadEtaTracker();
  tracker.add(0, 0, 10_000_000);
  const est = tracker.add(1000, 9_000_000, 10_000_000);
  assert.equal(est.bytesPerSec, 9_000_000);
  assert.equal(est.etaSeconds, 1 / 9);
  assert.equal(formatEta(est.etaSeconds), "1 sec left");
});

test("formatEta covers all boundaries and invalid inputs", () => {
  assert.equal(formatEta(null), null);
  assert.equal(formatEta(undefined), null);
  assert.equal(formatEta(0), null);
  assert.equal(formatEta(-5), null);
  assert.equal(formatEta(Number.NaN), null);
  assert.equal(formatEta(Number.POSITIVE_INFINITY), null);
  assert.equal(formatEta(0.2), "1 sec left");
  assert.equal(formatEta(1), "1 sec left");
  assert.equal(formatEta(45), "45 sec left");
  assert.equal(formatEta(59.4), "59 sec left");
  assert.equal(formatEta(59.6), "1 min left");
  assert.equal(formatEta(60), "1 min left");
  assert.equal(formatEta(61), "2 min left");
  assert.equal(formatEta(119), "2 min left");
  assert.equal(formatEta(120), "2 min left");
  assert.equal(formatEta(3599), "59 min left");
  assert.equal(formatEta(3600), "1 hr 0 min left");
  assert.equal(formatEta(3601), "1 hr 0 min left");
  assert.equal(formatEta(3900), "1 hr 5 min left");
  assert.equal(formatEta(7200), "2 hr 0 min left");
  assert.equal(formatEta(59 * 60 + 30), "59 min left");
});
