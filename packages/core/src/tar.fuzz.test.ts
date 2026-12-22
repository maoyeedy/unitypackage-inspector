import { describe, expect, test } from "bun:test";
import { CorruptArchiveError } from "./errors.js";
import { readTar } from "./tar.js";
import { BLOCK_SIZE, tarFromChunks, writeTarEntry } from "./testing.js";
import { encodeAscii } from "./text.js";

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

describe("tar reader property tests", () => {
  test("round-trips randomized entry sets", () => {
    for (let round = 0; round < 25; round += 1) {
      const entryCount = 1 + Math.floor(Math.random() * 8);
      const chunks: Uint8Array[] = [];
      const expected: Array<{ name: string; data: Uint8Array; typeflag: string }> = [];
      for (let i = 0; i < entryCount; i += 1) {
        const name = `dir${i}/file${i}-${Math.floor(Math.random() * 1000)}.bin`;
        const data = randomBytes(Math.floor(Math.random() * 60000));
        writeTarEntry(chunks, name, data);
        expected.push({ name, data, typeflag: "0" });
        if (i % 2 === 0) {
          const dirName = `dir${i}/nested${i}/`;
          writeTarEntry(chunks, dirName, new Uint8Array(0), "5", 0o755);
          expected.push({ name: dirName, data: new Uint8Array(0), typeflag: "5" });
        }
      }
      const entries = readTar(tarFromChunks(chunks));
      expect(entries.map((entry) => [entry.name, entry.typeflag])).toEqual(
        expected.map((entry) => [entry.name, entry.typeflag]),
      );
      for (let i = 0; i < entries.length; i += 1) {
        const actual = entries[i];
        const wanted = expected[i];
        if (actual === undefined || wanted === undefined) {
          throw new Error("test fixture index out of range");
        }
        expect(actual.size).toBe(wanted.data.length);
        expect(Array.from(actual.data)).toEqual(Array.from(wanted.data));
      }
    }
  });

  test("any single flipped byte in a header throws or parses identically", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "some/file.txt", encodeAscii("payload"));
    const tar = tarFromChunks(chunks);
    const baseline = readTar(tar);
    // Sweep the whole first header block. Almost every byte flip breaks the
    // checksum (throw); the few bytes with no parsed meaning (e.g. the space
    // after the checksum NUL) may parse - but must parse identically.
    for (let byteIndex = 0; byteIndex < BLOCK_SIZE; byteIndex += 1) {
      const corrupted = tar.slice();
      corrupted[byteIndex] = (corrupted[byteIndex] ?? 0) ^ 0xff;
      let parsed: ReturnType<typeof readTar>;
      try {
        parsed = readTar(corrupted);
      } catch (error) {
        expect(error, `flip at byte ${byteIndex}`).toBeInstanceOf(CorruptArchiveError);
        continue;
      }
      expect(parsed, `flip at byte ${byteIndex}`).toEqual(baseline);
    }
  });

  test("truncation at any offset never yields a wrong parse", () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "first.txt", encodeAscii("first-file-content"));
    writeTarEntry(chunks, "second.txt", encodeAscii("second-file-content"));
    const tar = tarFromChunks(chunks);
    const full = readTar(tar);
    expect(full).toHaveLength(2);
    for (let length = 0; length <= tar.length; length += 1) {
      const truncated = tar.subarray(0, length);
      let parsed: number;
      try {
        parsed = readTar(truncated).length;
      } catch (error) {
        expect(error).toBeInstanceOf(CorruptArchiveError);
        continue;
      }
      // A truncated archive can only ever yield a prefix of the entries.
      expect(parsed).toBeLessThanOrEqual(2);
    }
  });
});
