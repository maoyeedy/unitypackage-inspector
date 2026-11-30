import { gzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { CorruptArchiveError, NotGzipError } from "./errors.js";
import { gunzip } from "./gunzip.js";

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
