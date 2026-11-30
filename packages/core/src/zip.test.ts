import { crc32 as nodeCrc32 } from "node:zlib";
import { describe, expect, test } from "vitest";
import type { ZipEntryInput } from "./zip.js";
import { crc32, createZip } from "./zip.js";

function readUint32(data: Uint8Array, offset: number): number {
  return (
    (data[offset] ?? 0) |
    ((data[offset + 1] ?? 0) << 8) |
    ((data[offset + 2] ?? 0) << 16) |
    ((data[offset + 3] ?? 0) << 24)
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
