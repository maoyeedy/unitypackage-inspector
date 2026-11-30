import { concatBytes } from "./bytes.js";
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
