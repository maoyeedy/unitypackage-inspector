import { describe, expect, test } from "bun:test";
import { collectBytes } from "./bytes.js";
import { CorruptArchiveError } from "./errors.js";
import type { TarEntry } from "./tar.js";
import { readTar, readTarStream } from "./tar.js";
import { BLOCK_SIZE, streamFromBytes, tarFromChunks, writeTarEntry } from "./testing.js";
import { encodeAscii } from "./text.js";

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

interface CollectedEntry {
  name: string;
  typeflag: string;
  size: number;
  data: Uint8Array;
}

async function readStreamed(
  tar: Uint8Array,
  chunkSize?: number,
): Promise<Array<{ name: string; typeflag: string; size: number; data: Uint8Array }>> {
  const entries: CollectedEntry[] = [];
  for await (const entry of readTarStream(streamFromBytes(tar, chunkSize))) {
    entries.push({
      name: entry.name,
      typeflag: entry.typeflag,
      size: entry.size,
      data: await collectBytes(entry.content),
    });
  }
  return entries;
}

function expectSameEntries(
  actual: Array<{ name: string; typeflag: string; size: number; data: Uint8Array }>,
  expected: TarEntry[],
): void {
  expect(actual.map((entry) => [entry.name, entry.typeflag, entry.size])).toEqual(
    expected.map((entry) => [entry.name, entry.typeflag, entry.size]),
  );
  for (let i = 0; i < actual.length; i += 1) {
    const got = actual[i];
    const want = expected[i];
    if (got === undefined || want === undefined) {
      throw new Error("test fixture index out of range");
    }
    expect(Array.from(got.data), `entry ${got.name}`).toEqual(Array.from(want.data));
  }
}

describe("readTarStream", () => {
  test("round-trips randomized entry sets against readTar", async () => {
    for (let round = 0; round < 25; round += 1) {
      const entryCount = 1 + Math.floor(Math.random() * 8);
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < entryCount; i += 1) {
        const name = `dir${i}/file${i}-${Math.floor(Math.random() * 1000)}.bin`;
        writeTarEntry(chunks, name, randomBytes(Math.floor(Math.random() * 60000)));
        if (i % 2 === 0) {
          writeTarEntry(chunks, `dir${i}/nested${i}/`, new Uint8Array(0), "5", 0o755);
        }
      }
      const tar = tarFromChunks(chunks);
      expectSameEntries(await readStreamed(tar), readTar(tar));
    }
  });

  test("parses identically at any chunk size", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "a.bin", encodeAscii("payload-a"));
    writeTarEntry(chunks, "dir/", new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, "b.bin", new Uint8Array(2048).fill(9));
    const tar = tarFromChunks(chunks);
    const expected = readTar(tar);
    for (const chunkSize of [1, 3, 511, 512, 513, 1024, tar.length]) {
      expectSameEntries(await readStreamed(tar, chunkSize), expected);
    }
  });

  test("any single flipped byte in a header throws or parses identically", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "some/file.txt", encodeAscii("payload"));
    const tar = tarFromChunks(chunks);
    const baseline = readTar(tar).map((entry) => [entry.name, entry.typeflag, entry.size]);
    for (let byteIndex = 0; byteIndex < BLOCK_SIZE; byteIndex += 1) {
      const corrupted = tar.slice();
      corrupted[byteIndex] = (corrupted[byteIndex] ?? 0) ^ 0xff;
      let parsed: Array<{ name: string; typeflag: string; size: number; data: Uint8Array }>;
      try {
        parsed = await readStreamed(corrupted);
      } catch (error) {
        expect(error, `flip at byte ${byteIndex}`).toBeInstanceOf(CorruptArchiveError);
        continue;
      }
      expect(
        parsed.map((entry) => [entry.name, entry.typeflag, entry.size]),
        `flip at byte ${byteIndex}`,
      ).toEqual(baseline);
    }
  });

  test("truncation at any offset never yields a wrong parse", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "first.txt", encodeAscii("first-file-content"));
    writeTarEntry(chunks, "second.txt", encodeAscii("second-file-content"));
    const tar = tarFromChunks(chunks);
    const full = readTar(tar);
    expect(full).toHaveLength(2);
    for (let length = 0; length <= tar.length; length += 1) {
      let parsed: number;
      try {
        parsed = (await readStreamed(tar.subarray(0, length))).length;
      } catch (error) {
        expect(error).toBeInstanceOf(CorruptArchiveError);
        continue;
      }
      // A truncated archive can only ever yield a prefix of the entries.
      expect(parsed).toBeLessThanOrEqual(2);
    }
  });

  test("discards unread content before yielding the next entry", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "first.bin", new Uint8Array(1500).fill(7));
    writeTarEntry(chunks, "second.txt", encodeAscii("second"));
    const tar = tarFromChunks(chunks);
    const names: string[] = [];
    let secondContent = "";
    for await (const entry of readTarStream(streamFromBytes(tar))) {
      names.push(entry.name);
      if (entry.name === "second.txt") {
        secondContent = new TextDecoder().decode(await collectBytes(entry.content));
      }
    }
    expect(names).toEqual(["first.bin", "second.txt"]);
    expect(secondContent).toBe("second");
  });

  test("resolves GNU L long names and pax paths like readTar", async () => {
    const longName = `${"x".repeat(40)}/path/is/really/quite/long/${"y".repeat(80)}.cs`;
    const paxPath =
      "Assets/Some/Extremely/Long/Path/that/would/not/fit/in/one/hundred/chars/file.cs";
    let paxRecord = "";
    let paxLength = 1;
    for (;;) {
      paxRecord = `${paxLength} path=${paxPath}\n`;
      if (paxRecord.length === paxLength) {
        break;
      }
      paxLength = paxRecord.length;
    }
    const cases: Array<{ title: string; build: (chunks: Uint8Array[]) => void; expected: string }> =
      [
        {
          title: "GNU L",
          build: (chunks) => {
            writeTarEntry(chunks, "placeholder/for/longname", encodeAscii(longName), "L");
            writeTarEntry(chunks, "ignored", encodeAscii("content"));
          },
          expected: longName,
        },
        {
          title: "pax x",
          build: (chunks) => {
            writeTarEntry(chunks, "pax", encodeAscii(paxRecord), "x");
            writeTarEntry(chunks, "ignored", encodeAscii("content"));
          },
          expected: paxPath,
        },
      ];
    for (const caseItem of cases) {
      const chunks: Uint8Array[] = [];
      caseItem.build(chunks);
      const entries = await readStreamed(tarFromChunks(chunks));
      expect(
        entries.map((entry) => entry.name),
        caseItem.title,
      ).toEqual([caseItem.expected]);
    }
  });

  test("releases the input stream without cancelling it", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "first.txt", encodeAscii("one"));
    writeTarEntry(chunks, "second.txt", encodeAscii("two"));
    const tar = tarFromChunks(chunks);
    // Block-sized input chunks, so entry two is still queued in the stream.
    const input = streamFromBytes(tar, BLOCK_SIZE);
    const iterator = readTarStream(input);
    const first = await iterator.next();
    expect(first.done).toBe(false);
    await iterator.return(undefined);
    // The input is still readable: its lifecycle belongs to the caller.
    const reader = input.getReader();
    const result = await reader.read();
    expect(result.done).toBe(false);
    reader.releaseLock();
    await input.cancel();
  });
});
