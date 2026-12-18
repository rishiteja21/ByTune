import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseBuffer, parseFile } from "music-metadata";
import { buildId3v23, stripId3v2, tagMp3, writeMp3Tags } from "../.test-build/id3-tags.mjs";

// Made once with ffmpeg from a 1.5 s 440 Hz tone, MP3 64 kbps mono, no tags.
const TONE = readFileSync(new URL("./fixtures/mp3/tone.mp3", import.meta.url));
const JPEG = { data: readFileSync(new URL("./fixtures/m4a/cover.jpg", import.meta.url)), mime: "image/jpeg" };
const PNG = { data: readFileSync(new URL("./fixtures/m4a/cover.png", import.meta.url)), mime: "image/png" };
const TAGS = { title: "Halo Drive", artist: "ByTune", album: "Fixtures", trackNumber: 3, trackTotal: 12, year: "2024" };

// Independent ID3v2.3 reader so the checks do not trust the writer under test.
function readFrames(buf) {
  assert.equal(buf.toString("latin1", 0, 3), "ID3");
  assert.equal(buf[3], 3, "ID3v2.3");
  assert.equal(buf[4], 0);
  assert.equal(buf[5] & 0x10, 0, "no footer flag");
  const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
  const end = 10 + size;
  assert.ok(end <= buf.length, "tag fits in the buffer");
  const frames = new Map();
  for (let p = 10; p < end; ) {
    const id = buf.toString("latin1", p, p + 4);
    const len = buf.readUInt32BE(p + 4);
    assert.equal(buf[p + 8], 0);
    assert.equal(buf[p + 9], 0);
    assert.ok(p + 10 + len <= end, "frame fits in the tag");
    assert.equal(frames.has(id), false, `duplicate frame ${id}`);
    frames.set(id, buf.subarray(p + 10, p + 10 + len));
    p += 10 + len;
  }
  return frames;
}

function textOf(payload) {
  assert.equal(payload[0], 1, "UTF-16 with BOM");
  assert.equal(payload[1], 0xff);
  assert.equal(payload[2], 0xfe);
  return payload.subarray(3).toString("utf16le");
}

function apicOf(payload) {
  assert.equal(payload[0], 0, "latin1 description encoding");
  const mimeEnd = payload.indexOf(0, 1);
  const mime = payload.toString("latin1", 1, mimeEnd);
  assert.equal(payload[mimeEnd + 1], 3, "front cover picture type");
  assert.equal(payload[mimeEnd + 2], 0, "empty description terminator");
  return { mime, data: payload.subarray(mimeEnd + 3) };
}

test("buildId3v23: title, artist, album, track number, year and cover", () => {
  const tag = buildId3v23({ ...TAGS, cover: JPEG });
  assert.equal(((tag[6] & 0x7f) << 21) | ((tag[7] & 0x7f) << 14) | ((tag[8] & 0x7f) << 7) | (tag[9] & 0x7f), tag.length - 10, "tag size covers exactly the frames");
  const frames = readFrames(tag);
  assert.equal(textOf(frames.get("TIT2")), "Halo Drive");
  assert.equal(textOf(frames.get("TPE1")), "ByTune");
  assert.equal(textOf(frames.get("TALB")), "Fixtures");
  assert.equal(frames.has("TCON"), false, "no genre unless given");
  assert.equal(textOf(frames.get("TRCK")), "3/12");
  assert.equal(textOf(frames.get("TYER")), "2024");
  const apic = apicOf(frames.get("APIC"));
  assert.equal(apic.mime, "image/jpeg");
  assert.deepEqual(Buffer.from(apic.data), JPEG.data);
});

test("buildId3v23: optional fields are omitted, not faked", () => {
  const minimal = readFrames(buildId3v23({ title: "Only Title", artist: "Only Artist" }));
  assert.deepEqual([...minimal.keys()].sort(), ["TIT2", "TPE1"]);
  for (const genre of ["", "   ", undefined]) {
    const f = readFrames(buildId3v23({ title: "T", artist: "A", genre }));
    assert.equal(f.has("TCON"), false, JSON.stringify(genre));
  }

  const trackOnly = readFrames(buildId3v23({ title: "T", artist: "A", trackNumber: 7 }));
  assert.equal(textOf(trackOnly.get("TRCK")), "7");
  assert.equal(trackOnly.has("TYER"), false);
  assert.equal(trackOnly.has("TALB"), false);
  assert.equal(trackOnly.has("APIC"), false);

  // Total below the track number is inconsistent: write just the number.
  const inconsistent = readFrames(buildId3v23({ title: "T", artist: "A", trackNumber: 9, trackTotal: 4 }));
  assert.equal(textOf(inconsistent.get("TRCK")), "9");

  for (const bad of [{ trackNumber: 0 }, { trackNumber: 1000 }, { trackNumber: 2.5 }, { trackNumber: NaN }]) {
    const f = readFrames(buildId3v23({ title: "T", artist: "A", ...bad }));
    assert.equal(f.has("TRCK"), false, JSON.stringify(bad));
  }
  for (const year of ["24", "20245", "20x4", "  ", ""]) {
    const f = readFrames(buildId3v23({ title: "T", artist: "A", year }));
    assert.equal(f.has("TYER"), false, `year ${JSON.stringify(year)}`);
  }
});

test("buildId3v23: genre frame is cleaned, Unicode safe and bounded", () => {
  const frames = readFrames(buildId3v23({ title: "T", artist: "A", genre: "  Electronic\u0000\n " }));
  assert.equal(textOf(frames.get("TCON")), "Electronic");
  const unicode = readFrames(buildId3v23({ title: "T", artist: "A", genre: "इलेक्ट्रॉनिक" }));
  assert.equal(textOf(unicode.get("TCON")), "इलेक्ट्रॉनिक");
  const long = readFrames(buildId3v23({ title: "T", artist: "A", genre: "\u{1F3B5}".repeat(400) }));
  const value = textOf(long.get("TCON"));
  assert.equal(Array.from(value).length, 255, "counted in code points, not UTF-16 units");
  assert.equal(value.includes("\uFFFD"), false, "no surrogate pair was split");
});

test("buildId3v23: text is cleaned, Unicode safe and bounded", () => {
  const long = "Ab\u0000\u0007\n " + "\u{1F3B5}".repeat(400);
  const frames = readFrames(buildId3v23({ title: long, artist: "  A\tB  ", album: "  " }));
  assert.equal(frames.has("TALB"), false, "blank album is omitted");
  assert.equal(textOf(frames.get("TPE1")), "A B");
  const title = textOf(frames.get("TIT2"));
  assert.equal(Array.from(title).length, 255, "counted in code points, not UTF-16 units");
  assert.equal(title.includes("\uFFFD"), false, "no surrogate pair was split");
  assert.equal(title.includes("\u0000"), false);
  assert.equal(buildId3v23({ title: "", artist: "" }).length, 0, "no frames, no tag");
});

test("buildId3v23: invalid covers are left out rather than embedded", () => {
  const valid = readFrames(buildId3v23({ ...TAGS, cover: PNG }));
  const apic = apicOf(valid.get("APIC"));
  assert.equal(apic.mime, "image/png");
  assert.deepEqual(Buffer.from(apic.data), PNG.data);

  const rejected = [
    { data: PNG.data, mime: "image/jpeg" },
    { data: JPEG.data, mime: "image/png" },
    { data: Uint8Array.from([1, 2, 3, 4]), mime: "image/jpeg" },
    { data: JPEG.data, mime: "image/webp" },
    { data: new Uint8Array(8 * 1024 * 1024 + 1), mime: "image/jpeg" },
    { data: new Uint8Array(0), mime: "image/jpeg" },
  ];
  for (const cover of rejected) {
    const f = readFrames(buildId3v23({ ...TAGS, cover }));
    assert.equal(f.has("APIC"), false, `${cover.mime}, ${cover.data.length} bytes`);
  }
});

test("stripId3v2 and tagMp3: audio bytes are preserved and old tags replaced", () => {
  const first = tagMp3(TONE, { ...TAGS, genre: "Electronic", cover: JPEG });
  assert.equal(Buffer.compare(stripId3v2(first), TONE), 0, "untagging returns the original audio byte for byte");
  const parsedFirst = readFrames(first);
  assert.equal(textOf(parsedFirst.get("TIT2")), "Halo Drive");
  assert.equal(textOf(parsedFirst.get("TCON")), "Electronic");

  const second = tagMp3(first, { title: "Second Title", artist: "Someone Else" });
  const frames = readFrames(second);
  assert.equal(textOf(frames.get("TIT2")), "Second Title", "the new title replaces the old one");
  assert.equal(frames.has("TALB"), false, "an omitted album is gone");
  assert.equal(frames.has("TCON"), false, "an omitted genre is gone");
  assert.equal(frames.has("APIC"), false, "an omitted cover is gone");
  assert.equal(frames.has("TRCK"), false);
  assert.equal(Buffer.compare(stripId3v2(second), TONE), 0, "only one tag remains");

  // Stacked tags are all removed before the fresh one goes on.
  const stacked = Buffer.concat([buildId3v23({ title: "Old", artist: "X" }), second]);
  assert.equal(Buffer.compare(stripId3v2(stacked), TONE), 0);
  const fresh = readFrames(tagMp3(stacked, { title: "New", artist: "Y" }));
  assert.deepEqual([...fresh.keys()].sort(), ["TIT2", "TPE1"]);
  assert.equal(textOf(fresh.get("TIT2")), "New");
  assert.equal(Buffer.compare(stripId3v2(tagMp3(stacked, { title: "New", artist: "Y" })), TONE), 0);

  // Malformed input.
  assert.throws(() => tagMp3(new Uint8Array(0), TAGS), /empty mp3/i);
  assert.equal(stripId3v2(Buffer.from("ID3\u0003\u0000\u0000\u0000\u0000\u0000\u007fabc", "latin1")).length, 0, "truncated tag leaves no audio");
  const plain = Buffer.from("plain audio bytes");
  assert.equal(Buffer.compare(stripId3v2(plain), plain), 0);
});

test("writeMp3Tags writes an atomic tagged file music-metadata reads back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bytune-mp3-tags-"));
  try {
    const song = join(dir, "song.mp3");
    writeFileSync(song, TONE);
    await writeMp3Tags(song, { ...TAGS, genre: "Progressive House", cover: JPEG });
    assert.deepEqual(readdirSync(dir), ["song.mp3"], "no temp file left behind");

    const { common, format } = await parseFile(song);
    assert.equal(common.title, "Halo Drive");
    assert.equal(common.artist, "ByTune");
    assert.equal(common.album, "Fixtures");
    assert.deepEqual(common.genre, ["Progressive House"]);
    assert.deepEqual(common.track, { no: 3, of: 12 });
    assert.equal(common.year, 2024);
    assert.equal(common.picture?.[0]?.format, "image/jpeg");
    assert.deepEqual(Buffer.from(common.picture[0].data), JPEG.data);
    assert.match(String(format.codec), /MPEG|MP3/i);

    // Re-tagging drops fields that are absent from the new call.
    await writeMp3Tags(song, { title: "Renamed", artist: "ByTune", cover: PNG });
    const after = await parseFile(song);
    assert.equal(after.common.title, "Renamed");
    assert.ok(after.common.album == null, "album dropped");
    assert.ok(after.common.genre == null || after.common.genre.length === 0, "genre dropped");
    assert.ok(after.common.track.no == null, "track number dropped");
    assert.ok(after.common.year == null, "year dropped");
    assert.equal(after.common.picture?.[0]?.format, "image/png");

    // parseBuffer reads an in-memory tagged file the same way.
    const mem = await parseBuffer(tagMp3(TONE, { ...TAGS, genre: "Trap", cover: JPEG }), { mimeType: "audio/mpeg" });
    assert.equal(mem.common.title, "Halo Drive");
    assert.equal(mem.common.year, 2024);
    assert.deepEqual(mem.common.genre, ["Trap"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
