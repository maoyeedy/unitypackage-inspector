import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { collectBytes } from "./bytes.js";
import {
  CorruptArchiveError,
  NotAUnityPackageError,
  NotGzipError,
  PackageTooLargeError,
  UnityPackageError,
} from "./errors.js";
import { gunzip } from "./gunzip.js";
import { readTar } from "./tar.js";
import {
  buildUnityPackage,
  concatBytes,
  streamFromBytes,
  tarFromChunks,
  writeTarEntry,
} from "./testing.js";
import { decodeUtf8, encodeAscii } from "./text.js";
import type { ByteSource, TreeNode, UnityPackage } from "./types.js";
import {
  parseUnityPackage,
  parseUnityPackageFromTar,
  SMALL_MEMBER_LIMIT,
  scanUnityPackage,
  streamAssets,
} from "./unitypackage.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_D = "dddddddddddddddddddddddddddddddd";
const GUID_E = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const GUID_F = "ffffffffffffffffffffffffffffffff";

const BINARY_PAYLOAD = new Uint8Array(60000);
for (let i = 0; i < BINARY_PAYLOAD.length; i += 1) {
  BINARY_PAYLOAD[i] = i & 0xff;
}

/**
 * Capture a rejection for a synchronous assertion. More stable across
 * Vitest module-transform states than expect(...).rejects.toBeInstanceOf.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("Expected the promise to reject, but it resolved.");
    },
    (error: unknown) => error,
  );
}

async function parse(data: Uint8Array): Promise<UnityPackage> {
  const pkg = await parseUnityPackage(data);
  return pkg;
}

describe("parseUnityPackage", () => {
  test("parses a multi-entry fixture with binaries, dirs and previews", async () => {
    const data = buildUnityPackage([
      {
        pathname: "Assets/",
        guid: GUID_A,
        meta: `fileFormatVersion: 2\nguid: ${GUID_A}\nfolderAsset: yes\nDefaultImporter:\n  userData: \n`,
      },
      {
        pathname: "Assets/Scripts/Runner.cs",
        guid: GUID_B,
        asset: encodeAscii("public class Runner {}\n"),
        meta: `fileFormatVersion: 2\nguid: ${GUID_B}\nMonoImporter:\n  serializedVersion: 2\n`,
      },
      {
        pathname: "Assets/Plugins/native.dll",
        guid: GUID_C,
        asset: BINARY_PAYLOAD,
        preview: encodeAscii("pretend this is a png"),
      },
    ]);
    const pkg = await parse(data);

    expect(pkg.entries).toHaveLength(3);
    expect(pkg.entries[0]?.pathname).toBe("Assets");
    expect(pkg.entries[0]?.isDirectory).toBe(true);
    expect(pkg.entries[0]?.metaInfo?.folderAsset).toBe(true);
    expect(pkg.entries[1]?.pathname).toBe("Assets/Scripts/Runner.cs");
    expect(pkg.entries[1]?.metaInfo?.importer).toBe("MonoImporter");
    expect(pkg.entries[1]?.size).toBe(23);
    expect(pkg.entries[2]?.preview).toBeDefined();

    // Binary payload must survive the round-trip exactly.
    expect(Array.from(pkg.entries[2]?.asset ?? new Uint8Array(0))).toEqual(
      Array.from(BINARY_PAYLOAD),
    );

    // Tree structure.
    const assets = pkg.tree.children?.find((child) => child.name === "Assets");
    expect(assets?.children?.map((child) => child.name)).toEqual(["Plugins", "Scripts"]);

    // Stats.
    expect(pkg.stats.entries).toBe(3);
    expect(pkg.stats.files).toBe(2);
    expect(pkg.stats.directories).toBe(1);
    expect(pkg.stats.totalAssetBytes).toBe(23 + BINARY_PAYLOAD.length);
    expect(pkg.stats.inputBytes).toBe(data.length);
    expect(pkg.stats.duplicatePathnames).toBe(0);
  });

  test("captures the root .icon.png when present", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/thing.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("thing"));
    writeTarEntry(chunks, ".icon.png", encodeAscii("icon-bytes"));
    const tarBytes = tarFromChunks(chunks);
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarBytes)));
    expect(new TextDecoder().decode(pkg.icon ?? new Uint8Array(0))).toBe("icon-bytes");
    expect(pkg.stats.skippedTarEntries).toBe(0);
  });

  test("counts duplicates and non-standard GUIDs without failing", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/a.txt", guid: GUID_A, asset: encodeAscii("a") },
      { pathname: "Assets/a.txt", guid: GUID_B, asset: encodeAscii("b") },
      { pathname: "Assets/weird.txt", guid: "not-a-guid", asset: encodeAscii("w") },
    ]);
    const pkg = await parse(data);
    expect(pkg.stats.duplicatePathnames).toBe(1);
    expect(pkg.stats.nonStandardGuids).toBeGreaterThanOrEqual(1);
  });

  test("flags container groups without a pathname", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("no pathname here"));
    const tarBytes = tarFromChunks(chunks);
    const error = await rejectionOf(parseUnityPackage(new Uint8Array(gzipSync(tarBytes))));
    expect(error).toBeInstanceOf(NotAUnityPackageError);
  });

  test("rejects a tar.gz that is not a unitypackage", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "some/random/file.txt", encodeAscii("hello"));
    const tarBytes = tarFromChunks(chunks);
    const error = await rejectionOf(parseUnityPackage(new Uint8Array(gzipSync(tarBytes))));
    expect(error).toBeInstanceOf(NotAUnityPackageError);
  });

  test("accepts trailing-newline pathnames and backslashes", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets\\Odd\\Path.txt\n"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("x"));
    const tarBytes = tarFromChunks(chunks);
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarBytes)));
    expect(pkg.entries[0]?.pathname).toBe("Assets/Odd/Path.txt");
  });

  test("keeps archive order across interleaved containers", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/z.txt", guid: GUID_A },
      { pathname: "Assets/a.txt", guid: GUID_B },
      { pathname: "Assets/m.txt", guid: GUID_C },
    ]);
    const pkg = await parse(data);
    expect(pkg.entries.map((entry) => entry.pathname)).toEqual([
      "Assets/z.txt",
      "Assets/a.txt",
      "Assets/m.txt",
    ]);
    expect(pkg.tree.children?.[0]?.children?.map((child) => child.name)).toEqual([
      "a.txt",
      "m.txt",
      "z.txt",
    ]);
  });

  test("parseUnityPackageFromTar mirrors the async path", () => {
    const data = buildUnityPackage([
      { pathname: "Assets/x.txt", guid: GUID_A, asset: encodeAscii("x") },
    ]);
    const tarBytes = new Uint8Array(gunzipSync(data));
    const pkg = parseUnityPackageFromTar(readTar(tarBytes), data.length, tarBytes.length);
    expect(pkg.entries).toHaveLength(1);
    expect(pkg.stats.decompressedBytes).toBe(tarBytes.length);
  });

  test("detects Unity-style folders by the missing asset file", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/Folder"));
    writeTarEntry(
      chunks,
      `${GUID_A}/asset.meta`,
      encodeAscii(
        `fileFormatVersion: 2\nguid: ${GUID_A}\nfolderAsset: yes\nDefaultImporter:\n  userData: \n`,
      ),
    );
    writeTarEntry(chunks, `${GUID_B}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_B}/pathname`, encodeAscii("Assets/empty.txt"));
    writeTarEntry(chunks, `${GUID_B}/asset`, new Uint8Array(0));
    writeTarEntry(
      chunks,
      `${GUID_B}/asset.meta`,
      encodeAscii(`fileFormatVersion: 2\nguid: ${GUID_B}\n`),
    );
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarFromChunks(chunks))));
    expect(pkg.entries.map((entry) => [entry.pathname, entry.isDirectory])).toEqual([
      ["Assets/Folder", true],
      ["Assets/empty.txt", false],
    ]);
    expect(pkg.stats.directories).toBe(1);
    expect(pkg.stats.files).toBe(1);
  });

  test("strips NUL and newline trailers from pathnames", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/x.txt\n\0"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("x"));
    writeTarEntry(
      chunks,
      `${GUID_A}/asset.meta`,
      encodeAscii(`fileFormatVersion: 2\nguid: ${GUID_A}\n`),
    );
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarFromChunks(chunks))));
    expect(pkg.entries[0]?.pathname).toBe("Assets/x.txt");
  });

  test("captures packagemanagermanifest without creating an entry", async () => {
    const manifestJson = '{"dependencies":{"com.unity.timeline":"1.7.6"}}';
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "packagemanagermanifest/", new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, "packagemanagermanifest/asset", encodeAscii(manifestJson));
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/a.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("a"));
    writeTarEntry(
      chunks,
      `${GUID_A}/asset.meta`,
      encodeAscii(`fileFormatVersion: 2\nguid: ${GUID_A}\n`),
    );
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarFromChunks(chunks))));
    expect(pkg.entries).toHaveLength(1);
    expect(decodeUtf8(pkg.packageManagerManifest ?? new Uint8Array(0))).toBe(manifestJson);
  });

  test("accepts uppercase GUIDs as standard and lowercases them", async () => {
    const data = buildUnityPackage([
      {
        pathname: "Assets/up.txt",
        guid: "ABCDEF0123456789ABCDEF0123456789",
        asset: encodeAscii("x"),
      },
    ]);
    const pkg = await parse(data);
    expect(pkg.stats.nonStandardGuids).toBe(0);
    expect(pkg.entries[0]?.guid).toBe("abcdef0123456789abcdef0123456789");
  });

  test("groups correctly when the asset precedes the pathname", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("content"));
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/late-pathname.txt"));
    writeTarEntry(
      chunks,
      `${GUID_A}/asset.meta`,
      encodeAscii(`fileFormatVersion: 2\nguid: ${GUID_A}\n`),
    );
    const pkg = await parseUnityPackage(new Uint8Array(gzipSync(tarFromChunks(chunks))));
    expect(pkg.entries[0]?.pathname).toBe("Assets/late-pathname.txt");
    expect(new TextDecoder().decode(pkg.entries[0]?.asset ?? new Uint8Array(0))).toBe("content");
  });
});

function byteSource(data: Uint8Array, chunkSize?: number): ByteSource {
  return { size: data.length, open: () => streamFromBytes(data, chunkSize) };
}

function treeShape<E>(node: TreeNode<E>): unknown {
  return {
    name: node.name,
    path: node.path,
    type: node.type,
    children: node.children?.map((child) => treeShape(child)),
  };
}

const SCAN_FIXTURE = (): Uint8Array =>
  buildUnityPackage([
    {
      pathname: "Assets/",
      guid: GUID_A,
      meta: `fileFormatVersion: 2\nguid: ${GUID_A}\nfolderAsset: yes\nDefaultImporter:\n  userData: \n`,
    },
    {
      pathname: "Assets/Scripts/Runner.cs",
      guid: GUID_B,
      asset: encodeAscii("public class Runner {}\n"),
      meta: `fileFormatVersion: 2\nguid: ${GUID_B}\nMonoImporter:\n  serializedVersion: 2\n`,
    },
    {
      pathname: "Assets/Plugins/native.dll",
      guid: GUID_C,
      asset: BINARY_PAYLOAD,
      preview: encodeAscii("pretend this is a png"),
    },
  ]);

describe("scanUnityPackage", () => {
  test("keeps duplicate pathnames as separate entries and tree rows", async () => {
    // Repro for the frontend each_key_duplicate crash: two entries share a
    // pathname in one folder, two directory entries share one, and two names
    // differ only in capitalization (a Windows-style duplicate).
    const data = buildUnityPackage([
      { pathname: "Assets/a.txt", guid: GUID_A, asset: encodeAscii("a") },
      { pathname: "Assets/a.txt", guid: GUID_B, asset: encodeAscii("bb") },
      { pathname: "Assets/Plugins/", guid: GUID_C },
      { pathname: "Assets/Plugins/", guid: GUID_D },
      { pathname: "Assets/Thing.cs", guid: GUID_E, asset: encodeAscii("x") },
      { pathname: "Assets/thing.cs", guid: GUID_F, asset: encodeAscii("y") },
    ]);
    const index = await scanUnityPackage(byteSource(data));
    expect(index.entries.map((entry) => [entry.pathname, entry.guid])).toEqual([
      ["Assets/a.txt", GUID_A],
      ["Assets/a.txt", GUID_B],
      ["Assets/Plugins", GUID_C],
      ["Assets/Plugins", GUID_D],
      ["Assets/Thing.cs", GUID_E],
      ["Assets/thing.cs", GUID_F],
    ]);
    expect(index.stats.duplicatePathnames).toBe(3);
    const assets = index.tree.children?.find((child) => child.name === "Assets");
    const rows = assets?.children ?? [];
    expect(rows.map((row) => [row.name, row.type, row.entry?.guid])).toEqual([
      ["Plugins", "dir", GUID_C],
      ["Plugins", "dir", GUID_D],
      ["a.txt", "file", GUID_A],
      ["a.txt", "file", GUID_B],
      ["Thing.cs", "file", GUID_E],
      ["thing.cs", "file", GUID_F],
    ]);
  });

  test("mirrors parseUnityPackage without keeping assets in memory", async () => {
    const data = SCAN_FIXTURE();
    const pkg = await parseUnityPackage(data);
    const index = await scanUnityPackage(byteSource(data));

    expect(
      index.entries.map((entry) => [entry.guid, entry.pathname, entry.isDirectory, entry.size]),
    ).toEqual(
      pkg.entries.map((entry) => [entry.guid, entry.pathname, entry.isDirectory, entry.size]),
    );
    expect(index.entries.map((entry) => [entry.metaText, entry.metaInfo])).toEqual(
      pkg.entries.map((entry) => [entry.metaText, entry.metaInfo]),
    );
    expect(index.entries.map((entry) => entry.preview)).toEqual(
      pkg.entries.map((entry) => entry.preview),
    );
    expect(treeShape(index.tree)).toEqual(treeShape(pkg.tree));
    expect(index.stats).toEqual(pkg.stats);
  });

  test("readAsset returns the exact bytes and re-opens the source", async () => {
    let opens = 0;
    const data = SCAN_FIXTURE();
    const source: ByteSource = {
      size: data.length,
      open: () => {
        opens += 1;
        return streamFromBytes(data);
      },
    };
    const index = await scanUnityPackage(source);
    expect(opens).toBe(1);

    const asset = await index.entries[2]?.readAsset?.();
    expect(opens).toBe(2);
    expect(Array.from(asset ?? new Uint8Array(0))).toEqual(Array.from(BINARY_PAYLOAD));

    // Directories carry no asset member; readAsset resolves empty.
    const dirAsset = await index.entries[0]?.readAsset?.();
    expect(dirAsset).toHaveLength(0);
  });

  test("scans identically at any chunk size", async () => {
    const data = SCAN_FIXTURE();
    const atFullSize = await scanUnityPackage(byteSource(data));
    const oneByteAtATime = await scanUnityPackage(byteSource(data, 1));
    expect(oneByteAtATime.entries.map((entry) => entry.pathname)).toEqual(
      atFullSize.entries.map((entry) => entry.pathname),
    );
    expect(oneByteAtATime.stats).toEqual(atFullSize.stats);
  });

  test("collects the root icon and the package manager manifest", async () => {
    const manifestJson = '{"dependencies":{"com.unity.timeline":"1.7.6"}}';
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "packagemanagermanifest/", new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, "packagemanagermanifest/asset", encodeAscii(manifestJson));
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/a.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("a"));
    writeTarEntry(chunks, ".icon.png", encodeAscii("icon-bytes"));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const index = await scanUnityPackage(byteSource(data));
    expect(decodeUtf8(index.icon ?? new Uint8Array(0))).toBe("icon-bytes");
    expect(decodeUtf8(index.packageManagerManifest ?? new Uint8Array(0))).toBe(manifestJson);
    expect(index.entries).toHaveLength(1);
  });

  test("groups correctly when the asset precedes the pathname", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("content"));
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/late-pathname.txt"));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const index = await scanUnityPackage(byteSource(data));
    expect(index.entries[0]?.pathname).toBe("Assets/late-pathname.txt");
    expect(index.entries[0]?.isDirectory).toBe(false);
    expect(
      new TextDecoder().decode((await index.entries[0]?.readAsset?.()) ?? new Uint8Array(0)),
    ).toBe("content");
  });

  test("lets a duplicate container's last asset win", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/dup.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("first"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("second"));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const index = await scanUnityPackage(byteSource(data));
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0]?.size).toBe(6);
    expect(
      new TextDecoder().decode((await index.entries[0]?.readAsset?.()) ?? new Uint8Array(0)),
    ).toBe("second");
  });

  test("drops small members over the cap and counts them skipped", async () => {
    const overCap = new Uint8Array(SMALL_MEMBER_LIMIT + 1).fill(65);
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/capped.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("kept"));
    writeTarEntry(chunks, `${GUID_A}/asset.meta`, overCap);
    writeTarEntry(chunks, `${GUID_A}/preview.png`, overCap);
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const index = await scanUnityPackage(byteSource(data), { metaBytes: SMALL_MEMBER_LIMIT });
    const entry = index.entries[0];
    expect(entry?.meta).toBeUndefined();
    expect(entry?.metaText).toBeUndefined();
    expect(entry?.preview).toBeUndefined();
    expect(entry?.size).toBe(4);
    expect(index.stats.skippedTarEntries).toBe(2);
    expect(new TextDecoder().decode((await entry?.readAsset?.()) ?? new Uint8Array(0))).toBe(
      "kept",
    );
  });

  test("rejects a pathname over the cap as a package without entries", async () => {
    const overCap = new Uint8Array(SMALL_MEMBER_LIMIT + 1).fill(65);
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, overCap);
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("x"));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const error = await rejectionOf(scanUnityPackage(byteSource(data)));
    expect(error).toBeInstanceOf(NotAUnityPackageError);
  });

  test("counts decompressed bytes through trailing garbage after the end marker", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/x.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("x"));
    const withTail = concatBytes([tarFromChunks(chunks), new Uint8Array(4096).fill(66)]);
    const data = new Uint8Array(gzipSync(withTail));

    const index = await scanUnityPackage(byteSource(data));
    expect(index.entries).toHaveLength(1);
    expect(index.stats.decompressedBytes).toBe((await gunzip(data)).length);
  });

  test("omits inputBytes when the source size is unknown", async () => {
    const data = SCAN_FIXTURE();
    const source: ByteSource = { open: () => streamFromBytes(data) };
    const index = await scanUnityPackage(source);
    expect(index.stats.inputBytes).toBeUndefined();
    expect(index.stats.decompressedBytes).toBeGreaterThan(0);
  });

  test("classifies input and archive errors like the buffered path", async () => {
    const plain = new TextEncoder().encode("not a package at all");
    const notGzip = await rejectionOf(scanUnityPackage(byteSource(plain)));
    expect(notGzip).toBeInstanceOf(NotGzipError);

    const empty = await rejectionOf(scanUnityPackage(byteSource(new Uint8Array(0))));
    expect(empty).toBeInstanceOf(NotGzipError);

    const corruptGzip = new Uint8Array(gzipSync(encodeAscii("hello")));
    corruptGzip[12] = (corruptGzip[12] ?? 0) ^ 0xff;
    corruptGzip[15] = (corruptGzip[15] ?? 0) ^ 0xff;
    const corrupt = await rejectionOf(scanUnityPackage(byteSource(corruptGzip)));
    expect(corrupt).toBeInstanceOf(CorruptArchiveError);

    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/broken.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("x"));
    const tarBytes = tarFromChunks(chunks);
    tarBytes[0] = (tarBytes[0] ?? 0) ^ 0xff;
    const brokenHeader = await rejectionOf(
      scanUnityPackage(byteSource(new Uint8Array(gzipSync(tarBytes)))),
    );
    expect(brokenHeader).toBeInstanceOf(CorruptArchiveError);

    const unrelated: Uint8Array[] = [];
    writeTarEntry(unrelated, "some/random/file.txt", encodeAscii("hello"));
    const notUnity = await rejectionOf(
      scanUnityPackage(byteSource(new Uint8Array(gzipSync(tarFromChunks(unrelated))))),
    );
    expect(notUnity).toBeInstanceOf(NotAUnityPackageError);
  });
});

describe("streamAssets", () => {
  test("streams every asset member in archive order, one at a time", async () => {
    const data = SCAN_FIXTURE();
    const seen: Array<[string, number, Uint8Array]> = [];
    for await (const asset of streamAssets(byteSource(data))) {
      seen.push([asset.guid, asset.size, await collectBytes(asset.content)]);
    }
    expect(seen.map(([guid, size]) => [guid, size])).toEqual([
      [GUID_B, 23],
      [GUID_C, BINARY_PAYLOAD.length],
    ]);
    expect(new TextDecoder().decode(seen[0]?.[2] ?? new Uint8Array(0))).toBe(
      "public class Runner {}\n",
    );
    expect(Array.from(seen[1]?.[2] ?? new Uint8Array(0))).toEqual(Array.from(BINARY_PAYLOAD));
  });

  test("skips the package manager manifest asset", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, "packagemanagermanifest/", new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, "packagemanagermanifest/asset", encodeAscii('{"a":1}'));
    writeTarEntry(chunks, `${GUID_A}/`, new Uint8Array(0), "5", 0o755);
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/a.txt"));
    writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("a"));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

    const guids: string[] = [];
    for await (const asset of streamAssets(byteSource(data))) {
      guids.push(asset.guid);
      await collectBytes(asset.content);
    }
    expect(guids).toEqual([GUID_A]);
  });
});

describe("members that belong to the layout", () => {
  test.each([
    ["a store package's GUID folder header without a slash", GUID_A, "5", 0],
    ["a signed package's signature", "package/.attestation.p7m", "0", 0],
    ["the manifest folder header without a slash", "packagemanagermanifest", "5", 0],
    ["a folder that is not named like a GUID", "notes", "5", 1],
    ["a file named like a GUID folder", GUID_B, "0", 1],
  ])(
    "%s is counted as skipped only when it is outside the layout",
    async (_, name, typeflag, skipped) => {
      const chunks: Uint8Array[] = [];
      writeTarEntry(chunks, name, new Uint8Array(0), typeflag);
      writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/a.txt"));
      writeTarEntry(chunks, `${GUID_A}/asset`, encodeAscii("a"));
      const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));

      const source: ByteSource = { open: () => streamFromBytes(data) };
      for (const { stats } of [await scanUnityPackage(source), await parseUnityPackage(data)]) {
        expect([stats.entries, stats.skippedTarEntries, stats.nonStandardGuids]).toEqual([
          1,
          skipped,
          0,
        ]);
      }
    },
  );
});

describe("scan limits and package quirks", () => {
  const source = (data: Uint8Array): ByteSource => ({
    size: data.length,
    open: () => streamFromBytes(data, 1024),
  });
  const filler = new Uint8Array(600).fill(65);

  function packageOf(count: number): Uint8Array {
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < count; i += 1) {
      const guid = i.toString(16).padStart(32, "0");
      writeTarEntry(chunks, `${guid}/pathname`, encodeAscii(`Assets/${i}.txt`));
      writeTarEntry(chunks, `${guid}/asset.meta`, filler);
      writeTarEntry(chunks, `${guid}/preview.png`, filler);
    }
    return new Uint8Array(gzipSync(tarFromChunks(chunks)));
  }

  test("a package that needs more memory than the budget is refused", async () => {
    const data = packageOf(20);
    const error = await rejectionOf(scanUnityPackage(source(data), { totalBytes: 10_000 }));
    expect(error).toBeInstanceOf(UnityPackageError);
    expect((error as Error).message).toContain("memory");
    expect((await scanUnityPackage(source(data), { totalBytes: 100_000 })).entries).toHaveLength(
      20,
    );
  });

  test("a path is charged for every folder, so deep paths cannot outgrow the budget", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii(`Assets${"/a".repeat(1500)}.txt`));
    const data = new Uint8Array(gzipSync(tarFromChunks(chunks)));
    const error = await rejectionOf(scanUnityPackage(source(data), { totalBytes: 500_000 }));
    expect(error).toBeInstanceOf(PackageTooLargeError);
    expect((await scanUnityPackage(source(data))).entries).toHaveLength(1);
  });

  test("without crypto.subtle the error names the secure context, not the package", async () => {
    const subtle = Object.getOwnPropertyDescriptor(crypto, "subtle");
    Object.defineProperty(crypto, "subtle", { value: undefined, configurable: true });
    try {
      const error = await rejectionOf(scanUnityPackage(source(SCAN_FIXTURE())));
      expect(error).not.toBeInstanceOf(CorruptArchiveError);
      expect((error as Error).message).toContain("HTTPS");
    } finally {
      if (subtle === undefined) {
        Reflect.deleteProperty(crypto, "subtle");
      } else {
        Object.defineProperty(crypto, "subtle", subtle);
      }
    }
  });

  test("a .meta over its cap is not kept, and the entry says so", async () => {
    const index = await scanUnityPackage(source(packageOf(1)), { metaBytes: 100 });
    expect(index.entries[0]?.meta).toBeUndefined();
    expect(index.entries[0]?.droppedMetaSize).toBe(600);
  });

  test.each([1, 4, 512, 10_240])(
    "%p zero bytes after the gzip data do not reject the package",
    async (padding) => {
      const padded = source(concatBytes([SCAN_FIXTURE(), new Uint8Array(padding)]));
      const index = await scanUnityPackage(padded);
      expect(index.entries).toHaveLength(
        (await scanUnityPackage(source(SCAN_FIXTURE()))).entries.length,
      );
      const sizes: number[] = [];
      for await (const asset of streamAssets(padded)) {
        sizes.push((await collectBytes(asset.content)).length);
      }
      expect(sizes).toEqual([23, BINARY_PAYLOAD.length]);
    },
  );

  test("assets stream in full from a zero-padded package", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/big.bin"));
    writeTarEntry(chunks, `${GUID_A}/asset`, BINARY_PAYLOAD);
    const padded = source(
      concatBytes([new Uint8Array(gzipSync(tarFromChunks(chunks))), new Uint8Array(512)]),
    );
    const index = await scanUnityPackage(padded);
    expect(await index.entries[0]?.readAsset()).toEqual(BINARY_PAYLOAD);
  });

  test.each([
    ["truncated", (data: Uint8Array) => data.subarray(0, data.length - 20)],
    [
      "truncated and zero-filled",
      (data: Uint8Array) => concatBytes([data.subarray(0, data.length - 20), new Uint8Array(512)]),
    ],
    ["followed by junk", (data: Uint8Array) => concatBytes([data, encodeAscii("junk")])],
  ])("a package that is %s is still rejected", async (_name, damage) => {
    const error = await rejectionOf(scanUnityPackage(source(damage(packageOf(3)))));
    expect(error).toBeInstanceOf(CorruptArchiveError);
  });
});
