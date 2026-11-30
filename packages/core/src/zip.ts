import { concatBytes } from "./bytes.js";
import { UnityPackageError } from "./errors.js";
import { encodeUtf8 } from "./text.js";

/**
 * Minimal zip writer using the STORE (uncompressed) method: local file
 * headers, central directory, end-of-central-directory. Zero dependencies;
 * good enough to hand a Unity package's contents to any unzip tool.
 */

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    const index = (crc ^ byte) & 0xff;
    crc = (CRC_TABLE[index] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIR_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIR_SIGNATURE = 0x06054b50;
const FLAGS_UTF8 = 0x0800;
const STORE_METHOD = 0;
// Fixed DOS timestamp: 1980-01-01 00:00, deterministic output.
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const VERSION_NEEDED = 20;
const MAX_UINT32 = 0xffffffff;

function writeUint32(bytes: Uint8Array, value: number, offset: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function writeUint16(bytes: Uint8Array, value: number, offset: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}

/**
 * Build a zip archive containing the given entries, uncompressed. Names are
 * always written with the UTF-8 flag set. Throws ZipError (well,
 * UnityPackageError) when the result would exceed the 32-bit zip limits.
 */
export function createZip(entries: ZipEntryInput[]): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    if (nameBytes.length > MAX_UINT32 || entry.data.length > MAX_UINT32) {
      throw new UnityPackageError(`Zip entry "${entry.name}" is too large for this zip writer.`);
    }
    const checksum = crc32(entry.data);

    const local = new Uint8Array(30 + nameBytes.length + entry.data.length);
    writeUint32(local, LOCAL_FILE_HEADER_SIGNATURE, 0);
    writeUint16(local, VERSION_NEEDED, 4);
    writeUint16(local, FLAGS_UTF8, 6);
    writeUint16(local, STORE_METHOD, 8);
    writeUint16(local, DOS_TIME, 10);
    writeUint16(local, DOS_DATE, 12);
    writeUint32(local, checksum, 14);
    writeUint32(local, entry.data.length, 18);
    writeUint32(local, entry.data.length, 22);
    writeUint16(local, nameBytes.length, 26);
    writeUint16(local, 0, 28);
    local.set(nameBytes, 30);
    local.set(entry.data, 30 + nameBytes.length);
    localChunks.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    writeUint32(central, CENTRAL_DIR_HEADER_SIGNATURE, 0);
    writeUint16(central, VERSION_NEEDED, 4);
    writeUint16(central, VERSION_NEEDED, 6);
    writeUint16(central, FLAGS_UTF8, 8);
    writeUint16(central, STORE_METHOD, 10);
    writeUint16(central, DOS_TIME, 12);
    writeUint16(central, DOS_DATE, 14);
    writeUint32(central, checksum, 16);
    writeUint32(central, entry.data.length, 20);
    writeUint32(central, entry.data.length, 24);
    writeUint16(central, nameBytes.length, 28);
    writeUint16(central, 0, 30);
    writeUint16(central, 0, 32);
    writeUint16(central, 0, 34);
    writeUint16(central, 0, 36);
    writeUint32(central, 0, 38);
    writeUint32(central, offset, 42);
    central.set(nameBytes, 46);
    centralChunks.push(central);

    offset += local.length;
    if (offset > MAX_UINT32) {
      throw new UnityPackageError("The zip archive would exceed the 32-bit offset limit.");
    }
  }

  const centralDirectory = concatBytes(centralChunks);
  if (offset + centralDirectory.length > MAX_UINT32) {
    throw new UnityPackageError("The zip archive would exceed the 32-bit offset limit.");
  }

  const end = new Uint8Array(22);
  writeUint32(end, END_OF_CENTRAL_DIR_SIGNATURE, 0);
  writeUint16(end, 0, 4);
  writeUint16(end, 0, 6);
  writeUint16(end, entries.length, 8);
  writeUint16(end, entries.length, 10);
  writeUint32(end, centralDirectory.length, 12);
  writeUint32(end, offset, 16);
  writeUint16(end, 0, 20);

  return concatBytes([...localChunks, centralDirectory, end]);
}
