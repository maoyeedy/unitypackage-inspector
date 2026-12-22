import { describe, expect, test } from "bun:test";
import { CorruptArchiveError } from "./errors.js";
import { readTar } from "./tar.js";
import { BLOCK_SIZE, concatBytes, tarFromChunks, writeTarEntry } from "./testing.js";
import { encodeAscii } from "./text.js";

function recomputeChecksum(header: Uint8Array): void {
  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    checksum += i >= 148 && i < 156 ? 32 : (header[i] ?? 0);
  }
  header.set(encodeAscii(`${checksum.toString(8).padStart(6, "0")}\0 `), 148);
}

describe("readTar", () => {
  test("reads plain ustar entries", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "a/b.txt", encodeAscii("hello"));
    writeTarEntry(chunks, "a/c.bin", new Uint8Array(700).fill(3));
    const entries = readTar(tarFromChunks(chunks));
    expect(entries).toHaveLength(2);
    expect(entries[0]?.name).toBe("a/b.txt");
    expect(entries[0]?.size).toBe(5);
    expect(new TextDecoder().decode(entries[0]?.data ?? new Uint8Array(0))).toBe("hello");
    expect(entries[1]?.size).toBe(700);
    expect(entries[1]?.data[699]).toBe(3);
  });

  test("strips leading ./ prefixes", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "./guid/pathname", encodeAscii("Assets/x.cs"));
    const entries = readTar(tarFromChunks(chunks));
    expect(entries[0]?.name).toBe("guid/pathname");
  });

  test("reads the ustar prefix field", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "file.txt", encodeAscii("x"));
    const header = chunks[0];
    if (header === undefined) {
      throw new Error("fixture header missing");
    }
    header.fill(0, 0, 100);
    header.set(encodeAscii("short"), 0);
    header.fill(0, 345, 500);
    header.set(encodeAscii("a/very/long/prefix/that/does/not/fit"), 345);
    recomputeChecksum(header);
    const entries = readTar(tarFromChunks(chunks));
    expect(entries[0]?.name).toBe("a/very/long/prefix/that/does/not/fit/short");
  });

  test("reads GNU L long names", () => {
    const chunks: Uint8Array[] = [];
    const longName = `${"x".repeat(40)}/path/is/really/quite/long/${"y".repeat(80)}.cs`;
    writeTarEntry(chunks, "placeholder/for/longname", encodeAscii(longName), "L");
    writeTarEntry(chunks, "ignored", encodeAscii("content"));
    const entries = readTar(tarFromChunks(chunks));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe(longName);
    expect(entries[0]?.typeflag).toBe("0");
  });

  test("reads pax x path records", () => {
    const chunks: Uint8Array[] = [];
    const paxPath =
      "Assets/Some/Extremely/Long/Path/that/would/not/fit/in/one/hundred/chars/file.cs";
    let record: string;
    let length = 1;
    for (;;) {
      record = `${length} path=${paxPath}\n`;
      if (record.length === length) {
        break;
      }
      length = record.length;
    }
    writeTarEntry(chunks, "pax", encodeAscii(record), "x");
    writeTarEntry(chunks, "ignored", encodeAscii("content"));
    const entries = readTar(tarFromChunks(chunks));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe(paxPath);
  });

  test("reads GNU base-256 sizes", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "big.bin", encodeAscii("12345678"));
    const header = chunks[0];
    if (header === undefined) {
      throw new Error("fixture header missing");
    }
    header.fill(0, 124, 136);
    header[124] = 0x80;
    header[135] = 8;
    recomputeChecksum(header);
    const entries = readTar(tarFromChunks(chunks));
    expect(entries[0]?.size).toBe(8);
  });

  test("rejects a checksum mismatch", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "bad.txt", encodeAscii("x"));
    const header = chunks[0];
    if (header === undefined) {
      throw new Error("fixture header missing");
    }
    header[0] = 0x5a;
    expect(() => readTar(tarFromChunks(chunks))).toThrow(CorruptArchiveError);
  });

  test("rejects a truncated entry body", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "big.bin", new Uint8Array(1000).fill(1));
    const full = tarFromChunks(chunks);
    const truncated = full.subarray(0, BLOCK_SIZE + 200);
    expect(() => readTar(truncated)).toThrow(CorruptArchiveError);
  });

  test("stops at the end-of-archive marker", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "one.txt", encodeAscii("1"));
    const entries = readTar(tarFromChunks(chunks));
    expect(entries).toHaveLength(1);
  });

  test("returns an empty list for an empty archive", () => {
    expect(readTar(new Uint8Array(BLOCK_SIZE * 2))).toEqual([]);
    expect(readTar(concatBytes([]))).toEqual([]);
  });
});
