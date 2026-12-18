/**
 * MP3 tag writer: ID3v2.3 with title, artist, album, track number, year and
 * cover art, written by ByTune itself after the encoder produces the audio.
 *
 * ID3v2.3 is the version car stereos, Windows Explorer and older players read
 * most reliably, and UTF-16 text frames carry any script. The tag is prepended
 * to the audio bytes (any ID3v2 tag ffmpeg left is stripped first), so the MP3
 * frames are never touched.
 */
import * as fs from "fs";

export interface Mp3Tags {
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  trackNumber?: number;
  trackTotal?: number;
  year?: string;
  cover?: { data: Uint8Array; mime: "image/jpeg" | "image/png" };
}

const MAX_TEXT = 255;
const MAX_COVER = 8 * 1024 * 1024;
const MAX_TAG = 16 * 1024 * 1024;

/** Printable single line text, trimmed and bounded; control characters and NULs become spaces. */
function cleanText(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== "string") return "";
  const flat = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(flat).slice(0, max).join("");
}

/** A 28-bit synchsafe integer: seven bits per byte, high bit clear. */
function synchsafe(n: number): Buffer {
  return Buffer.from([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}

/** One ID3v2.3 frame: 4-byte id, 32-bit big-endian size, 2 flag bytes, payload. */
function frame(id: string, payload: Buffer): Buffer {
  const out = Buffer.alloc(10 + payload.length);
  out.write(id, 0, 4, "latin1");
  out.writeUInt32BE(payload.length, 4);
  out[8] = 0;
  out[9] = 0;
  payload.copy(out, 10);
  return out;
}

/** A text frame value: encoding byte 1 (UTF-16 with BOM), little-endian BOM, UTF-16LE text. */
function utf16Payload(text: string): Buffer {
  const body = Buffer.from(text, "utf16le");
  const out = Buffer.alloc(3 + body.length);
  out[0] = 0x01;
  out[1] = 0xff;
  out[2] = 0xfe;
  body.copy(out, 3);
  return out;
}

function textFrame(id: string, value: unknown): Buffer | null {
  const text = cleanText(value);
  return text ? frame(id, utf16Payload(text)) : null;
}

function isJpeg(data: Uint8Array): boolean {
  return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

function isPng(data: Uint8Array): boolean {
  return (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  );
}

/** APIC frame: front cover (type 3), latin1 mime and empty description, then the raw image. */
function coverFrame(cover: Mp3Tags["cover"]): Buffer | null {
  if (!cover || !(cover.data instanceof Uint8Array)) return null;
  if (cover.data.length === 0 || cover.data.length > MAX_COVER) return null;
  if (cover.mime !== "image/jpeg" && cover.mime !== "image/png") return null;
  if (cover.mime === "image/jpeg" && !isJpeg(cover.data)) return null;
  if (cover.mime === "image/png" && !isPng(cover.data)) return null;
  const mime = Buffer.from(cover.mime, "latin1");
  const head = Buffer.from([0x00, ...mime, 0x00, 0x03, 0x00]);
  return frame("APIC", Buffer.concat([head, Buffer.from(cover.data)]));
}

/** The complete ID3v2.3 tag for these values, or an empty buffer when there are no frames. */
export function buildId3v23(tags: Mp3Tags): Buffer {
  const frames: Buffer[] = [];
  const add = (f: Buffer | null): void => {
    if (f) frames.push(f);
  };
  add(textFrame("TIT2", tags.title));
  add(textFrame("TPE1", tags.artist));
  add(textFrame("TALB", tags.album));
  add(textFrame("TCON", tags.genre));

  const track =
    typeof tags.trackNumber === "number" && Number.isInteger(tags.trackNumber) && tags.trackNumber >= 1 && tags.trackNumber <= 999
      ? tags.trackNumber
      : null;
  if (track !== null) {
    const total =
      typeof tags.trackTotal === "number" && Number.isInteger(tags.trackTotal) && tags.trackTotal >= track && tags.trackTotal <= 999
        ? tags.trackTotal
        : null;
    add(textFrame("TRCK", total ? `${track}/${total}` : String(track)));
  }

  const year = typeof tags.year === "string" || typeof tags.year === "number" ? String(tags.year).trim() : "";
  if (/^\d{4}$/.test(year)) add(textFrame("TYER", year));

  add(coverFrame(tags.cover));

  if (!frames.length) return Buffer.alloc(0);
  const body = Buffer.concat(frames);
  if (body.length > MAX_TAG) throw new Error("MP3 tags are too large");
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]), synchsafe(body.length), body]);
}

/**
 * The audio without any leading ID3v2 tag (one or more stacked tags are
 * removed). A truncated or impossible tag length leaves no audio to keep, so
 * the empty buffer is returned rather than mislabelled bytes.
 */
export function stripId3v2(file: Uint8Array): Buffer {
  const buf = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  let at = 0;
  while (buf.length - at >= 10 && buf.toString("latin1", at, at + 3) === "ID3") {
    const major = buf[at + 3];
    const flags = buf[at + 5];
    if (major === 0xff || (buf[at + 6] & 0x80) || (buf[at + 7] & 0x80) || (buf[at + 8] & 0x80) || (buf[at + 9] & 0x80)) break;
    const size = ((buf[at + 6] & 0x7f) << 21) | ((buf[at + 7] & 0x7f) << 14) | ((buf[at + 8] & 0x7f) << 7) | (buf[at + 9] & 0x7f);
    const total = 10 + size + (flags & 0x10 ? 10 : 0);
    if (at + total > buf.length) return Buffer.alloc(0);
    at += total;
  }
  return buf.subarray(at);
}

/** The file with its old ID3v2 tag replaced by a fresh v2.3 tag built from `tags`. */
export function tagMp3(file: Uint8Array, tags: Mp3Tags): Buffer {
  if (!(file instanceof Uint8Array) || file.length === 0) throw new Error("Empty MP3 file");
  return Buffer.concat([buildId3v23(tags), stripId3v2(file)]);
}

/** Tag the file in place through a synced temp file, so a crash leaves the encoded file whole. */
export async function writeMp3Tags(path: string, tags: Mp3Tags): Promise<void> {
  const tagged = tagMp3(await fs.promises.readFile(path), tags);
  const tmp = `${path}.tagging`;
  try {
    const fh = await fs.promises.open(tmp, "w");
    try {
      await fh.writeFile(tagged);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.promises.rename(tmp, path);
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}
