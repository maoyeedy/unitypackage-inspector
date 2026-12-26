import { gzipSync } from "node:zlib";
import { concatBytes } from "./bytes.js";
import { encodeAscii, encodeUtf8 } from "./text.js";

/**
 * Node-only helpers to build .unitypackage fixtures and hand-crafted tar
 * archives in memory. Never imported by the browser build.
 */

export { concatBytes } from "./bytes.js";
export { encodeAscii, encodeUtf8 } from "./text.js";

export const BLOCK_SIZE = 512;

export interface FixtureEntry {
  /** In-package path; a trailing "/" marks a directory entry. */
  pathname: string;
  asset?: Uint8Array;
  /** Exact meta text; a reasonable default is generated when omitted. */
  meta?: string;
  /** Suppress the generated meta entirely. */
  omitMeta?: boolean;
  preview?: Uint8Array;
  /** Fixed GUID; a random one is generated when omitted. */
  guid?: string;
}

function randomGuid(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function octalField(value: number, length: number): Uint8Array {
  const text = `${value.toString(8).padStart(length - 1, "0")}\0`;
  return encodeAscii(text);
}

function pad(data: Uint8Array): Uint8Array {
  const remainder = data.length % BLOCK_SIZE;
  if (remainder === 0) {
    return data;
  }
  const padded = new Uint8Array(data.length + (BLOCK_SIZE - remainder));
  padded.set(data, 0);
  return padded;
}

/**
 * Append one tar header block (and data blocks) to `chunks`. Low level on
 * purpose: tests use it to craft archives the fixture builder cannot express.
 */
export function writeTarEntry(
  chunks: Uint8Array[],
  name: string,
  data: Uint8Array,
  typeflag = "0",
  mode = 0o644,
): void {
  const header = new Uint8Array(BLOCK_SIZE);
  const nameBytes = encodeAscii(name);
  if (nameBytes.length > 100) {
    throw new RangeError(`Fixture tar writer supports names up to 100 chars: "${name}"`);
  }
  header.set(nameBytes, 0);
  header.set(octalField(mode, 8), 100);
  header.set(octalField(0, 8), 108);
  header.set(octalField(0, 8), 116);
  header.set(octalField(data.length, 12), 124);
  header.set(octalField(0, 12), 136);
  header.set(encodeAscii(" ".repeat(8)), 148);
  header.set(encodeAscii(typeflag), 156);
  header.set(encodeAscii("ustar\0"), 257);
  header.set(encodeAscii("00"), 263);
  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    checksum += header[i] ?? 0;
  }
  header.set(encodeAscii(`${checksum.toString(8).padStart(6, "0")}\0 `), 148);
  chunks.push(header, pad(data));
}

/** Append the end-of-archive marker and concatenate. */
export function tarFromChunks(chunks: Uint8Array[]): Uint8Array {
  const all = [...chunks, new Uint8Array(BLOCK_SIZE), new Uint8Array(BLOCK_SIZE)];
  return concatBytes(all);
}

export function gzip(data: Uint8Array): Uint8Array {
  return gzipSync(data);
}

/**
 * Wrap bytes in a ReadableStream that hands out `chunkSize` slices at a
 * time (default: the whole payload as one chunk). Chunk-size independence
 * is the streaming readers' contract; tests use this to exercise it.
 */
export function streamFromBytes(
  data: Uint8Array,
  chunkSize = data.length,
): ReadableStream<Uint8Array> {
  const step = Math.max(1, chunkSize);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < data.length; offset += step) {
        const end = Math.min(offset + step, data.length);
        controller.enqueue(data.subarray(offset, end));
      }
      controller.close();
    },
  });
}

function defaultMetaText(guid: string, isDirectory: boolean): string {
  if (isDirectory) {
    return `fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\nDefaultImporter:\n  userData: \n  assetBundleName: \n`;
  }
  return `fileFormatVersion: 2\nguid: ${guid}\nNativeFormatImporter:\n  userData: \n  assetBundleName: \n`;
}

export function fixtureMetaText(guid: string, isDirectory: boolean): string {
  return defaultMetaText(guid, isDirectory);
}

/**
 * Build a gzipped .unitypackage from fixture entries, including GUID
 * container directories, pathname files, asset.meta files and optional
 * previews, exactly the way Unity lays the archive out.
 */
export function buildUnityPackage(entries: FixtureEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const entry of entries) {
    const guid = entry.guid ?? randomGuid();
    const isDirectory = entry.pathname.endsWith("/");
    writeTarEntry(chunks, `${guid}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${guid}/pathname`, encodeUtf8(entry.pathname));
    if (entry.asset !== undefined) {
      writeTarEntry(chunks, `${guid}/asset`, entry.asset);
    }
    if (!entry.omitMeta) {
      const meta = entry.meta ?? defaultMetaText(guid, isDirectory);
      writeTarEntry(chunks, `${guid}/asset.meta`, encodeAscii(meta));
    }
    if (entry.preview !== undefined) {
      writeTarEntry(chunks, `${guid}/preview.png`, entry.preview);
    }
  }
  return gzip(tarFromChunks(chunks));
}
