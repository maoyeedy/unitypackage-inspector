import { gzipSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { collectBytes } from "./bytes.js";
import { CorruptArchiveError, NotGzipError } from "./errors.js";
import { gunzip, gunzipStream } from "./gunzip.js";
import { streamFromBytes } from "./testing.js";

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("Expected the promise to reject, but it resolved.");
    },
    (error: unknown) => error,
  );
}

describe("gunzip", () => {
  test("round-trips a gzip stream", async () => {
    const payload = new Uint8Array(10000);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = i & 0xff;
    }
    const compressed = gzipSync(payload);
    const result = await gunzip(compressed);
    expect(Array.from(result)).toEqual(Array.from(payload));
  });

  test("rejects non-gzip input", async () => {
    const plain = new TextEncoder().encode("just some text, definitely not a package");
    const error = await rejectionOf(gunzip(plain));
    expect(error).toBeInstanceOf(NotGzipError);
  });

  test("rejects empty input", async () => {
    const error = await rejectionOf(gunzip(new Uint8Array(0)));
    expect(error).toBeInstanceOf(NotGzipError);
  });

  test("rejects a corrupt gzip stream", async () => {
    const compressed = new Uint8Array(gzipSync(new TextEncoder().encode("hello")));
    compressed[12] = (compressed[12] ?? 0) ^ 0xff;
    compressed[15] = (compressed[15] ?? 0) ^ 0xff;
    const error = await rejectionOf(gunzip(compressed));
    expect(error).toBeInstanceOf(CorruptArchiveError);
  });
});

describe("gunzipStream", () => {
  test("round-trips a gzip stream at any input chunk size", async () => {
    const payload = new Uint8Array(10000);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = i & 0xff;
    }
    const compressed = new Uint8Array(gzipSync(payload));
    for (const chunkSize of [1, 3, compressed.length]) {
      const result = await collectBytes(gunzipStream(streamFromBytes(compressed, chunkSize)));
      expect(Array.from(result), `chunk size ${chunkSize}`).toEqual(Array.from(payload));
    }
  });

  test("rejects non-gzip input", async () => {
    const plain = new TextEncoder().encode("just some text, definitely not a package");
    const error = await rejectionOf(collectBytes(gunzipStream(streamFromBytes(plain))));
    expect(error).toBeInstanceOf(NotGzipError);
  });

  test("rejects empty input", async () => {
    const error = await rejectionOf(collectBytes(gunzipStream(streamFromBytes(new Uint8Array(0)))));
    expect(error).toBeInstanceOf(NotGzipError);
  });

  test("surfaces decompressor failures for corrupt input", async () => {
    const compressed = new Uint8Array(gzipSync(new TextEncoder().encode("hello")));
    compressed[12] = (compressed[12] ?? 0) ^ 0xff;
    compressed[15] = (compressed[15] ?? 0) ^ 0xff;
    // The raw stream error is the platform's; scanUnityPackage classifies it.
    const error = await rejectionOf(collectBytes(gunzipStream(streamFromBytes(compressed))));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotGzipError);
  });
});
