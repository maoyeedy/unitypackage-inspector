import { concatBytes } from "./bytes.js";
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

/**
 * One entry from the streaming tar reader. `content` is a single-pass
 * cursor: it yields `size` bytes in stream-order chunks and is valid only
 * while this entry is the reader's current entry. Anything left unread
 * when the iteration advances is discarded automatically.
 */
export interface TarStreamEntry {
  name: string;
  size: number;
  typeflag: string;
  content: AsyncIterable<Uint8Array>;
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

/** GNU "L" / pax "x"/"g" members are read fully by the reader itself; bound them. */
const METADATA_MEMBER_LIMIT = 1024 * 1024;

function paddingSize(size: number): number {
  return (BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE;
}

function paddedSize(size: number): number {
  return Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
}

function truncatedEntryError(name: string, size: number, obtained: number): CorruptArchiveError {
  return new CorruptArchiveError(
    `Tar entry "${name}" is truncated: header says ${size} bytes, only ${obtained} remain.`,
  );
}

/**
 * Pull-based byte cursor over a ReadableStream: takes what each chunk
 * offers, never reads ahead past what is asked for, and owns the stream's
 * reader until release().
 */
class SequentialByteReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private chunk: Uint8Array | undefined;
  private offset = 0;
  private ended = false;

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader();
  }

  release(): void {
    this.reader.releaseLock();
  }

  private async take(max: number): Promise<Uint8Array> {
    const exhausted = this.chunk === undefined || this.offset >= this.chunk.length;
    if (max > 0 && !this.ended && exhausted) {
      const result = await this.reader.read();
      if (result.done) {
        this.ended = true;
      } else {
        this.chunk = result.value;
        this.offset = 0;
      }
    }
    const chunk = this.chunk;
    if (chunk !== undefined && this.offset < chunk.length) {
      const count = Math.min(max, chunk.length - this.offset);
      const part = chunk.subarray(this.offset, this.offset + count);
      this.offset += count;
      return part;
    }
    return new Uint8Array(0);
  }

  /** Read one available chunk of at most `max` bytes; empty at end of stream. */
  async readChunk(max: number): Promise<Uint8Array> {
    return this.take(max);
  }

  /** Read up to `count` bytes; returns fewer only at end of stream. */
  async readAtMost(count: number): Promise<Uint8Array> {
    if (count <= 0) {
      return new Uint8Array(0);
    }
    const parts: Uint8Array[] = [];
    let total = 0;
    while (total < count) {
      const part = await this.take(count - total);
      if (part.length === 0) {
        break;
      }
      parts.push(part);
      total += part.length;
    }
    return parts.length === 1 ? (parts[0] ?? new Uint8Array(0)) : concatBytes(parts);
  }

  /** Discard up to `count` bytes; returns how many were actually discarded. */
  async skip(count: number): Promise<number> {
    let remaining = count;
    while (remaining > 0) {
      const part = await this.take(remaining);
      if (part.length === 0) {
        break;
      }
      remaining -= part.length;
    }
    return count - remaining;
  }
}

interface ContentCursor {
  remaining: number;
}

function entryContent(
  reader: SequentialByteReader,
  state: ContentCursor,
  name: string,
  size: number,
): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator]() {
      return {
        async next(): Promise<IteratorResult<Uint8Array>> {
          if (state.remaining === 0) {
            return { done: true, value: undefined };
          }
          const part = await reader.readChunk(state.remaining);
          if (part.length === 0) {
            throw truncatedEntryError(name, size, size - state.remaining);
          }
          state.remaining -= part.length;
          return { done: false, value: part };
        },
        async return(): Promise<IteratorResult<Uint8Array>> {
          return { done: true, value: undefined };
        },
      };
    },
  };
}

/** Discard whatever the consumer left unread of the current entry's content. */
async function skipRemainder(
  reader: SequentialByteReader,
  state: ContentCursor,
  name: string,
  size: number,
): Promise<void> {
  while (state.remaining > 0) {
    const discarded = await reader.skip(state.remaining);
    state.remaining -= discarded;
    if (discarded === 0) {
      throw truncatedEntryError(name, size, size - state.remaining);
    }
  }
}

/**
 * Read tar entries from a stream of (decompressed) tar bytes: classic
 * ustar, the ustar prefix field, GNU "L" long names and pax "x"/"g" path
 * records, with the same tolerance and error semantics as readTar. Ends
 * at the first all-zero block; a truncated tail block is tolerated. Never
 * cancels the input stream: its lifecycle belongs to the caller.
 */
export async function* readTarStream(
  input: ReadableStream<Uint8Array>,
): AsyncGenerator<TarStreamEntry> {
  const reader = new SequentialByteReader(input);
  let archiveOffset = 0;
  try {
    let pendingLongName: string | undefined;
    let pendingPaxPath: string | undefined;

    for (;;) {
      const header = await reader.readAtMost(BLOCK_SIZE);
      if (header.length < BLOCK_SIZE) {
        return;
      }
      if (isAllZero(header)) {
        return;
      }
      const storedChecksum = readNumberField(header, CHECKSUM_OFFSET, 8);
      if (storedChecksum !== headerChecksum(header)) {
        throw new CorruptArchiveError(
          `Tar header checksum mismatch at offset ${archiveOffset}: header says ${storedChecksum}.`,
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
      archiveOffset += BLOCK_SIZE;

      if (typeflag === "L" || typeflag === "x" || typeflag === "g") {
        if (size > METADATA_MEMBER_LIMIT) {
          throw new CorruptArchiveError(
            `Tar metadata entry "${name}" is too large to stream: ${size} bytes.`,
          );
        }
        const content = await reader.readAtMost(size);
        if (content.length < size) {
          throw truncatedEntryError(name, size, content.length);
        }
        if (typeflag === "L") {
          pendingLongName = decodeUtf8(content).replace(/\0+$/, "");
        } else {
          pendingPaxPath = parsePaxRecords(content).get("path") ?? pendingPaxPath;
        }
        await reader.skip(paddingSize(size));
        archiveOffset += paddedSize(size);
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

      const state: ContentCursor = { remaining: size };
      yield {
        name: normalizeName(name),
        size,
        typeflag,
        content: entryContent(reader, state, name, size),
      };
      await skipRemainder(reader, state, name, size);
      await reader.skip(paddingSize(size));
      archiveOffset += paddedSize(size);
    }
  } finally {
    reader.release();
  }
}
