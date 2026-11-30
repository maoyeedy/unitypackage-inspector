import { CorruptArchiveError } from "./errors.js";
import { decodeUtf8 } from "./text.js";

export const BLOCK_SIZE = 512;

export interface TarEntry {
  /** Entry name, with "./" prefixes stripped. */
  name: string;
  /** Content byte length. */
  size: number;
  /** Tar typeflag: "0" for files, "5" for directories, others as found. */
  typeflag: string;
  /** Content bytes (a subarray of the input; not a copy). */
  data: Uint8Array;
}

const CHECKSUM_OFFSET = 148;
const NAME_LENGTH = 100;

function isAllZero(block: Uint8Array): boolean {
  for (const byte of block) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

function byteAt(data: Uint8Array, index: number): number {
  const byte = data[index];
  if (byte === undefined) {
    throw new CorruptArchiveError(`Unexpected end of archive at byte ${index}.`);
  }
  return byte;
}

function readAscii(data: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = start + length;
  while (end < limit && data[end] !== 0) {
    end += 1;
  }
  let text = "";
  for (let i = start; i < end; i += 1) {
    text += String.fromCharCode(byteAt(data, i));
  }
  return text;
}

/**
 * Read a tar numeric field: classic zero-padded octal, or GNU base-256 for
 * values too large for the octal encoding.
 */
function readNumberField(data: Uint8Array, start: number, length: number): number {
  const first = byteAt(data, start);
  if ((first & 0x80) !== 0) {
    let value = first & 0x7f;
    for (let i = start + 1; i < start + length; i += 1) {
      value = value * 256 + byteAt(data, i);
    }
    return value;
  }
  const text = readAscii(data, start, length).trim();
  if (text.length === 0) {
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) {
    throw new CorruptArchiveError(`Invalid tar numeric field: "${text}".`);
  }
  return Number.parseInt(text, 8);
}

function headerChecksum(header: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    sum += i >= CHECKSUM_OFFSET && i < CHECKSUM_OFFSET + 8 ? 32 : byteAt(header, i);
  }
  return sum;
}

function hasUstarMagic(header: Uint8Array): boolean {
  return readAscii(header, 257, 6) === "ustar";
}

function normalizeName(name: string): string {
  let normalized = name;
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

function parsePaxRecords(data: Uint8Array): Map<string, string> {
  const text = decodeUtf8(data);
  const records = new Map<string, string>();
  let position = 0;
  while (position < text.length) {
    const spaceIndex = text.indexOf(" ", position);
    if (spaceIndex === -1) {
      break;
    }
    const length = Number.parseInt(text.slice(position, spaceIndex), 10);
    if (!Number.isFinite(length) || length <= 0 || position + length > text.length) {
      break;
    }
    const record = text.slice(spaceIndex + 1, position + length);
    const equals = record.indexOf("=");
    if (equals !== -1) {
      records.set(record.slice(0, equals), record.slice(equals + 1).replace(/\n$/, ""));
    }
    position += length;
  }
  return records;
}

/**
 * Read every entry from a (decompressed) tar archive. Supports classic ustar,
 * the ustar prefix field, GNU "L" long names, and pax "x"/"g" path records.
 * Ends at the first all-zero block; a truncated tail is tolerated.
 */
export function readTar(data: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingLongName: string | undefined;
  let pendingPaxPath: string | undefined;

  while (offset + BLOCK_SIZE <= data.length) {
    const header = data.subarray(offset, offset + BLOCK_SIZE);
    if (isAllZero(header)) {
      break;
    }
    const storedChecksum = readNumberField(header, CHECKSUM_OFFSET, 8);
    if (storedChecksum !== headerChecksum(header)) {
      throw new CorruptArchiveError(
        `Tar header checksum mismatch at offset ${offset}: header says ${storedChecksum}.`,
      );
    }
    let name = readAscii(header, 0, NAME_LENGTH);
    const size = readNumberField(header, 124, 12);
    const rawTypeflag = byteAt(header, 156);
    const typeflag = rawTypeflag === 0 ? "0" : String.fromCharCode(rawTypeflag);
    if (hasUstarMagic(header)) {
      const prefix = readAscii(header, 345, 155);
      if (prefix.length > 0) {
        name = `${prefix}/${name}`;
      }
    }
    offset += BLOCK_SIZE;
    if (offset + size > data.length) {
      throw new CorruptArchiveError(
        `Tar entry "${name}" is truncated: header says ${size} bytes, only ${data.length - offset} remain.`,
      );
    }
    const content = data.subarray(offset, offset + size);
    offset += Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;

    if (typeflag === "L") {
      pendingLongName = decodeUtf8(content).replace(/\0+$/, "");
      continue;
    }
    if (typeflag === "x" || typeflag === "g") {
      pendingPaxPath = parsePaxRecords(content).get("path") ?? pendingPaxPath;
      continue;
    }
    if (pendingLongName !== undefined) {
      name = pendingLongName;
      pendingLongName = undefined;
    }
    if (pendingPaxPath !== undefined) {
      name = pendingPaxPath;
      pendingPaxPath = undefined;
    }
    entries.push({ name: normalizeName(name), size, typeflag, data: content });
  }
  return entries;
}
