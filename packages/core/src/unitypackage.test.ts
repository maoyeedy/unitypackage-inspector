import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { NotAUnityPackageError } from "./errors.js";
import { readTar } from "./tar.js";
import { buildUnityPackage, tarFromChunks, writeTarEntry } from "./testing.js";
import { decodeUtf8, encodeAscii } from "./text.js";
import type { UnityPackage } from "./types.js";
import { parseUnityPackage, parseUnityPackageFromTar } from "./unitypackage.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";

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
