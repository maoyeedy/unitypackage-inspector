import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 as nodeCrc32 } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { concatBytes } from "./bytes.js";
import type { ZipEntryInput, ZipStreamEntry } from "./zip.js";
import { crc32, createZip, createZipStream } from "./zip.js";

function readUint32(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] ?? 0) |
      ((data[offset + 1] ?? 0) << 8) |
      ((data[offset + 2] ?? 0) << 16) |
      ((data[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readUint16(data: Uint8Array, offset: number): number {
  return (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8);
}

describe("crc32", () => {
  test("matches node zlib.crc32", () => {
    const inputs = [
      new Uint8Array(0),
      new TextEncoder().encode("hello"),
      new TextEncoder().encode("The quick brown fox jumps over the lazy dog"),
      (() => {
        const ramp = new Uint8Array(5000);
        for (let i = 0; i < ramp.length; i += 1) {
          ramp[i] = (i * 31) & 0xff;
        }
        return ramp;
      })(),
    ];
    for (const input of inputs) {
      expect(crc32(input)).toBe(nodeCrc32(Buffer.from(input)));
    }
  });
});

describe("createZip", () => {
  const entries: ZipEntryInput[] = [
    {
      name: "Assets/Scripts/Runner.cs",
      data: new TextEncoder().encode("public class Runner {}\n"),
    },
    {
      name: "Assets/Scripts/Runner.cs.meta",
      data: new TextEncoder().encode("fileFormatVersion: 2\n"),
    },
    { name: "Assets/Plugins/native.dll", data: new Uint8Array(4096).fill(7) },
    { name: "Assets/日本語/földer.txt", data: new TextEncoder().encode("unicode names") },
  ];

  test("produces a structurally valid archive with round-tripped contents", () => {
    const zip = createZip(entries);
    // End of central directory is the last 22 bytes.
    expect(readUint32(zip, zip.length - 22)).toBe(0x06054b50);
    const entryCount = readUint16(zip, zip.length - 22 + 10);
    const centralOffset = readUint32(zip, zip.length - 22 + 16);
    expect(entryCount).toBe(entries.length);

    // Walk the central directory, then read each local entry.
    let offset = centralOffset;
    for (const expected of entries) {
      expect(readUint32(zip, offset)).toBe(0x02014b50);
      const nameLength = readUint16(zip, offset + 28);
      const localOffset = readUint32(zip, offset + 42);
      const name = new TextDecoder().decode(zip.subarray(offset + 46, offset + 46 + nameLength));
      expect(name).toBe(expected.name);
      expect(readUint32(zip, localOffset)).toBe(0x04034b50);
      const localNameLength = readUint16(zip, localOffset + 26);
      const dataStart = localOffset + 30 + localNameLength;
      const size = readUint32(zip, offset + 24);
      expect(size).toBe(expected.data.length);
      const data = zip.subarray(dataStart, dataStart + size);
      expect(Array.from(data)).toEqual(Array.from(expected.data));
      offset += 46 + nameLength;
    }
    expect(offset).toBe(zip.length - 22);
  });

  test("stored method and deterministic timestamp", () => {
    const zip = createZip(entries);
    const centralOffset = readUint32(zip, zip.length - 22 + 16);
    const firstLocalOffset = readUint32(zip, centralOffset + 42);
    expect(readUint16(zip, firstLocalOffset + 8)).toBe(0); // STORE
    expect(readUint16(zip, firstLocalOffset + 10)).toBe(0); // time
    expect(readUint16(zip, firstLocalOffset + 12)).toBe(0x21); // 1980-01-01
  });

  test("empty archive is just the EOCD record", () => {
    const zip = createZip([]);
    expect(zip.length).toBe(22);
    expect(readUint32(zip, 0)).toBe(0x06054b50);
  });

  test("deterministic output", () => {
    expect(Array.from(createZip(entries))).toEqual(Array.from(createZip(entries)));
  });
});

describe("createZipStream", () => {
  async function* bytesOnce(data: Uint8Array): AsyncGenerator<Uint8Array> {
    yield data;
  }

  async function* bytesChunked(data: Uint8Array, sizes: number[]): AsyncGenerator<Uint8Array> {
    let offset = 0;
    for (const size of sizes) {
      yield data.subarray(offset, offset + size);
      offset += size;
    }
    if (offset !== data.length) {
      throw new Error(`chunk sizes must sum to ${data.length}`);
    }
  }

  async function* entriesOf(entries: ZipStreamEntry[]): AsyncGenerator<ZipStreamEntry> {
    for (const entry of entries) {
      yield entry;
    }
  }

  async function collectStream(entries: AsyncIterable<ZipStreamEntry>): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    for await (const chunk of createZipStream(entries)) {
      chunks.push(chunk);
    }
    return concatBytes(chunks);
  }

  const runnerCs = new TextEncoder().encode("public class Runner {}\n");
  const meta = new TextEncoder().encode("fileFormatVersion: 2\n");
  const nativeDll = new Uint8Array(1024).fill(9);

  function streamEntries(): AsyncGenerator<ZipStreamEntry> {
    return entriesOf([
      { name: "Assets/Runner.cs", size: runnerCs.length, data: bytesOnce(runnerCs) },
      { name: "Assets/Runner.cs.meta", size: meta.length, data: bytesOnce(meta) },
      { name: "Assets/native.dll", size: nativeDll.length, data: bytesOnce(nativeDll) },
    ]);
  }

  test("writes descriptors and round-trips contents", async () => {
    const zip = await collectStream(streamEntries());
    // End of central directory is the last 22 bytes.
    expect(readUint32(zip, zip.length - 22)).toBe(0x06054b50);
    expect(readUint16(zip, zip.length - 22 + 10)).toBe(3);
    const centralOffset = readUint32(zip, zip.length - 22 + 16);

    const payloads = new Map<string, Uint8Array>([
      ["Assets/Runner.cs", runnerCs],
      ["Assets/Runner.cs.meta", meta],
      ["Assets/native.dll", nativeDll],
    ]);

    let offset = centralOffset;
    for (const [expectedName, payload] of payloads) {
      expect(readUint32(zip, offset)).toBe(0x02014b50);
      // Flags: UTF-8 plus data descriptor.
      expect(readUint16(zip, offset + 8)).toBe(0x0808);
      const nameLength = readUint16(zip, offset + 28);
      const checksum = readUint32(zip, offset + 16);
      const size = readUint32(zip, offset + 24);
      const name = new TextDecoder().decode(zip.subarray(offset + 46, offset + 46 + nameLength));
      expect(name).toBe(expectedName);
      expect(checksum).toBe(crc32(payload));
      expect(size).toBe(payload.length);

      const localOffset = readUint32(zip, offset + 42);
      expect(readUint32(zip, localOffset)).toBe(0x04034b50);
      expect(readUint16(zip, localOffset + 6)).toBe(0x0808);
      // Local header carries zeros; the descriptor after the data has truth.
      expect(readUint32(zip, localOffset + 14)).toBe(0);
      expect(readUint32(zip, localOffset + 18)).toBe(0);
      expect(readUint32(zip, localOffset + 22)).toBe(0);
      const dataStart = localOffset + 30 + nameLength;
      expect(Array.from(zip.subarray(dataStart, dataStart + size))).toEqual(Array.from(payload));
      expect(readUint32(zip, dataStart + size)).toBe(0x08074b50);
      expect(readUint32(zip, dataStart + size + 4)).toBe(checksum);
      expect(readUint32(zip, dataStart + size + 8)).toBe(size);
      expect(readUint32(zip, dataStart + size + 12)).toBe(size);
      offset += 46 + nameLength;
    }
    expect(offset).toBe(zip.length - 22);
  });

  test("chunk boundaries do not change the output", async () => {
    const whole = await collectStream(
      entriesOf([
        { name: "Assets/native.dll", size: nativeDll.length, data: bytesOnce(nativeDll) },
      ]),
    );
    const chunked = await collectStream(
      entriesOf([
        {
          name: "Assets/native.dll",
          size: nativeDll.length,
          data: bytesChunked(nativeDll, [1, 500, 1, 522]),
        },
      ]),
    );
    expect(Array.from(chunked)).toEqual(Array.from(whole));
  });

  test("yields more bytes than declared", async () => {
    const data = new Uint8Array(5).fill(1);
    await expect(
      collectStream(entriesOf([{ name: "x.bin", size: 2, data: bytesOnce(data) }])),
    ).rejects.toThrow("more bytes than declared");
  });

  test("yielding fewer bytes than declared", async () => {
    const data = new Uint8Array(2).fill(1);
    await expect(
      collectStream(entriesOf([{ name: "x.bin", size: 5, data: bytesOnce(data) }])),
    ).rejects.toThrow("declared 5");
  });

  test("an empty entry set is just the EOCD record", async () => {
    const zip = await collectStream(entriesOf([]));
    expect(zip.length).toBe(22);
    expect(readUint32(zip, 0)).toBe(0x06054b50);
  });

  test("refuses archives beyond the 16-bit entry count", async () => {
    async function* tooMany(): AsyncGenerator<ZipStreamEntry> {
      for (let i = 0; i < 0x10000; i += 1) {
        yield { name: `f${i}`, size: 0, data: bytesOnce(new Uint8Array(0)) };
      }
    }
    await expect(collectStream(tooMany())).rejects.toThrow("16-bit entry count limit");
  });

  // System bsdtar (C:/Windows/System32/tar.exe) reads zip archives; GNU tar
  // does not. The check runs only where the tool exists.
  const BSDTAR = "C:/Windows/System32/tar.exe";

  test.skipIf(!existsSync(BSDTAR))("the streamed archive extracts with system tar", async () => {
    const dir = mkdtempSync(join(tmpdir(), "unpackage-zip-"));
    try {
      const zip = await collectStream(
        entriesOf([
          { name: "Assets/Scripts/Runner.cs", size: runnerCs.length, data: bytesOnce(runnerCs) },
          { name: "Assets/Scripts/Runner.cs.meta", size: meta.length, data: bytesOnce(meta) },
        ]),
      );
      const zipPath = join(dir, "streamed.zip");
      writeFileSync(zipPath, zip);
      const out = join(dir, "out");
      mkdirSync(out);
      const result = spawnSync(BSDTAR, ["-xf", zipPath, "-C", out]);
      expect(result.status, `tar stderr: ${result.stderr.toString()}`).toBe(0);
      expect(result.stderr.toString()).toBe("");
      expect(readFileSync(join(out, "Assets", "Scripts", "Runner.cs"), "utf8")).toBe(
        "public class Runner {}\n",
      );
      expect(readFileSync(join(out, "Assets", "Scripts", "Runner.cs.meta"), "utf8")).toBe(
        "fileFormatVersion: 2\n",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
