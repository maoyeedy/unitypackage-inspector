import { concatBytes } from "./bytes.js";
import { CorruptArchiveError, NotGzipError, UnityPackageError } from "./errors.js";
import type { ByteSource } from "./types.js";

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

/**
 * Hold back bytes until the gzip magic can be verified, then forward
 * everything. Errors the stream with NotGzipError otherwise - including for
 * an empty stream, where the transform never sees a chunk.
 */
function createMagicCheck(): TransformStream<Uint8Array, Uint8Array> {
  let pending: Uint8Array | null = new Uint8Array(0);
  return new TransformStream({
    transform(chunk, controller) {
      if (pending === null) {
        controller.enqueue(chunk);
        return;
      }
      pending = concatBytes([pending, chunk]);
      if (pending.length < 2) {
        return;
      }
      if (pending[0] !== GZIP_FIRST_BYTE || pending[1] !== GZIP_SECOND_BYTE) {
        throw new NotGzipError(
          "Not a gzip stream: the 1f 8b magic header is missing. A .unitypackage is a gzipped tar archive.",
        );
      }
      controller.enqueue(pending);
      pending = null;
    },
    flush() {
      if (pending !== null) {
        throw new NotGzipError(
          "Not a gzip stream: the 1f 8b magic header is missing. A .unitypackage is a gzipped tar archive.",
        );
      }
    },
  });
}

/**
 * Decompress a gzip stream chunk by chunk; the caller decides how much of
 * the output is ever held in memory. Invalid input fails the returned
 * stream when read: NotGzipError for a missing magic header, anything the
 * decompressor reports becomes a stream error like the buffered path's.
 */
export function gunzipStream(input: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const DecompressionStreamCtor = globalThis.DecompressionStream;
  if (typeof DecompressionStreamCtor !== "function") {
    throw new UnityPackageError(
      "This environment has no native DecompressionStream (needs a modern browser or Node 18+).",
    );
  }
  // The DOM lib types the decompressor as BufferSource streams; runtime-wise
  // it is a plain byte transform, so cast it to our byte-stream shape.
  const transform = new DecompressionStreamCtor("gzip") as unknown as TransformStream<
    Uint8Array,
    Uint8Array
  >;
  return input.pipeThrough(createMagicCheck()).pipeThrough(transform);
}

/**
 * Classify a failure surfaced while consuming a package stream: parser
 * errors pass through, platform decompression failures become
 * CorruptArchiveError with the original as cause - the streaming
 * counterpart of the buffered path's catch.
 */
export function classifyStreamError(error: unknown): UnityPackageError {
  if (error instanceof UnityPackageError) {
    return error;
  }
  return new CorruptArchiveError("The gzip stream is corrupt or truncated.", { cause: error });
}

/** The first `length` bytes of a source. */
function prefixOf(source: ByteSource, length: number): ByteSource {
  return {
    size: source.size,
    open: () => {
      let remaining = length;
      return source.open().pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            const part = chunk.subarray(0, remaining);
            remaining -= part.length;
            if (part.length > 0) {
              controller.enqueue(part);
            }
          },
        }),
      );
    },
  };
}

async function decompresses(source: ByteSource): Promise<boolean> {
  try {
    await gunzipStream(source.open()).pipeTo(new WritableStream());
    return true;
  } catch {
    return false;
  }
}

/**
 * The source without the zero bytes that follow its gzip data, or undefined
 * when that padding is not what keeps it from decompressing. Some tools pad
 * files, and DecompressionStream refuses any byte after the gzip trailer. The
 * trailer itself can end in up to 8 zeros, so each length is tried; a tar
 * stream usually ends its trailer with 1 or 2.
 */
export async function withoutZeroPadding(source: ByteSource): Promise<ByteSource | undefined> {
  let total = 0;
  let end = 0;
  const reader = source.open().getReader();
  for (let result = await reader.read(); !result.done; result = await reader.read()) {
    const chunk = result.value;
    for (let i = chunk.length - 1; i >= 0; i -= 1) {
      if (chunk[i] !== 0) {
        end = total + i + 1;
        break;
      }
    }
    total += chunk.length;
  }
  for (const kept of [1, 0, 2, 3, 4, 5, 6, 7, 8]) {
    if (end + kept < total) {
      const candidate = prefixOf(source, end + kept);
      if (await decompresses(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}
