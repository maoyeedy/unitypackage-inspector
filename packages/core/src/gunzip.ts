import { CorruptArchiveError, NotGzipError, UnityPackageError } from "./errors.js";

const GZIP_FIRST_BYTE = 0x1f;
const GZIP_SECOND_BYTE = 0x8b;

/**
 * Get an ArrayBuffer covering exactly these bytes. Zero-copy when the view
 * spans its whole buffer; copies otherwise. Needed for Blob construction
 * under the strict Uint8Array generics.
 */
export function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
    return data.buffer as ArrayBuffer;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

/**
 * Decompress a gzip stream using the platform-native DecompressionStream.
 * Works in every modern browser and in Node 18+.
 */
export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  if (data.length < 2 || data[0] !== GZIP_FIRST_BYTE || data[1] !== GZIP_SECOND_BYTE) {
    throw new NotGzipError(
      "Not a gzip stream: the 1f 8b magic header is missing. A .unitypackage is a gzipped tar archive.",
    );
  }
  const DecompressionStreamCtor = globalThis.DecompressionStream;
  if (typeof DecompressionStreamCtor !== "function") {
    throw new UnityPackageError(
      "This environment has no native DecompressionStream (needs a modern browser or Node 18+).",
    );
  }
  try {
    const stream = new Blob([toArrayBuffer(data)])
      .stream()
      .pipeThrough(new DecompressionStreamCtor("gzip"));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch (cause) {
    throw new CorruptArchiveError("The gzip stream is corrupt or truncated.", { cause });
  }
}
