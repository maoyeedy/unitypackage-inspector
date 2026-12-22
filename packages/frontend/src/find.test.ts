import type { ByteSource, TreeNode, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { scanUnityPackage } from "@upi/core";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import {
  countMatches,
  entryMatches,
  filterTree,
  normalizeQuery,
  type SearchablePackage,
  searchRows,
  sortRows,
} from "./find.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_D = "dddddddddddddddddddddddddddddddd";
const GUID_E = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const GUID_F = "ffffffffffffffffffffffffffffffff";

function sourceOf(data: Uint8Array): ByteSource {
  return {
    size: data.length,
    open: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(data);
          controller.close();
        },
      }),
  };
}

/** Five entries: two directories, three files, one of them without a meta. */
async function samplePackage(): Promise<UnityPackageIndex> {
  const data = buildUnityPackage([
    { pathname: "Assets/", guid: GUID_A },
    { pathname: "Assets/Scripts/", guid: GUID_B },
    {
      pathname: "Assets/Scripts/Runner.cs",
      guid: GUID_C,
      asset: new Uint8Array(48).fill(1),
      meta: `fileFormatVersion: 2\nguid: ${GUID_C}\nMonoImporter:\n  serializedVersion: 2\n`,
    },
    { pathname: "Assets/Plugins/native.dll", guid: GUID_D, asset: new Uint8Array(8192).fill(2) },
    {
      pathname: "Assets/package.json",
      guid: GUID_E,
      asset: new Uint8Array(17).fill(3),
      omitMeta: true,
    },
  ]);
  return scanUnityPackage(sourceOf(data));
}

async function secondPackage(): Promise<UnityPackageIndex> {
  const data = buildUnityPackage([
    { pathname: "Assets/Only/", guid: GUID_F },
    {
      pathname: "Assets/Only/readme.txt",
      guid: GUID_E,
      asset: new Uint8Array(21).fill(4),
    },
  ]);
  return scanUnityPackage(sourceOf(data));
}

async function loadedPackages(): Promise<SearchablePackage[]> {
  return [
    { id: 1, name: "sample.unitypackage", entries: (await samplePackage()).entries },
    { id: 2, name: "second.unitypackage", entries: (await secondPackage()).entries },
  ];
}

function treePaths(node: TreeNode<UnityPackageIndexEntry>): string[] {
  const paths: string[] = node.path.length > 0 ? [node.path] : [];
  for (const child of node.children ?? []) {
    paths.push(...treePaths(child));
  }
  return paths;
}

describe("normalizeQuery", () => {
  test("trims and lowercases; empty means browsing, not searching", () => {
    expect(normalizeQuery("  Runner.CS  ")).toBe("runner.cs");
    expect(normalizeQuery("   ")).toBe("");
  });
});

describe("entryMatches", () => {
  test("matches the pathname case-insensitively", async () => {
    const pkg = await samplePackage();
    const runner = pkg.entries.find((entry) => entry.pathname.endsWith("Runner.cs"));
    if (runner === undefined) {
      throw new Error("fixture entry missing");
    }
    expect(entryMatches(runner, "runner.cs")).toBe(true);
    expect(entryMatches(runner, "RUNNER")).toBe(true);
    expect(entryMatches(runner, "native.dll")).toBe(false);
  });

  test("matches meta text but never reads asset bytes", async () => {
    const pkg = await samplePackage();
    const runner = pkg.entries.find((entry) => entry.pathname.endsWith("Runner.cs"));
    if (runner === undefined) {
      throw new Error("fixture entry missing");
    }
    expect(entryMatches(runner, "monoimporter")).toBe(true);
    expect(entryMatches(runner, "")).toBe(true);
  });
});

describe("filterTree", () => {
  test("keeps ancestors of matching files and drops the rest", async () => {
    const pkg = await samplePackage();
    const filtered = filterTree(pkg.tree, normalizeQuery("runner"));
    expect(treePaths(filtered)).toEqual(["Assets", "Assets/Scripts", "Assets/Scripts/Runner.cs"]);
    expect(countMatches(pkg.entries, normalizeQuery("runner"))).toBe(1);
  });

  test("a matching directory keeps its whole subtree", async () => {
    const pkg = await samplePackage();
    const filtered = filterTree(pkg.tree, normalizeQuery("scripts"));
    expect(treePaths(filtered)).toEqual(["Assets", "Assets/Scripts", "Assets/Scripts/Runner.cs"]);
  });

  test("a meta-only match keeps the file without its siblings", async () => {
    const pkg = await samplePackage();
    const filtered = filterTree(pkg.tree, normalizeQuery("monoimporter"));
    expect(treePaths(filtered)).toEqual(["Assets", "Assets/Scripts", "Assets/Scripts/Runner.cs"]);
  });

  test("no match leaves an empty tree", async () => {
    const pkg = await samplePackage();
    const filtered = filterTree(pkg.tree, normalizeQuery("zzz"));
    expect(filtered.children).toEqual([]);
    expect(countMatches(pkg.entries, normalizeQuery("zzz"))).toBe(0);
  });
});

describe("searchRows", () => {
  test("collects matches across packages in load order then entry order", async () => {
    const packages = await loadedPackages();
    const rows = searchRows(packages, normalizeQuery("assets"));
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({
      packageId: 1,
      packageName: "sample.unitypackage",
      packageIndex: 0,
      entryIndex: 0,
    });
    expect(rows[5]).toMatchObject({ packageId: 2, packageIndex: 1, entryIndex: 0 });
    const readme = searchRows(packages, normalizeQuery("readme"));
    expect(readme).toHaveLength(1);
    expect(readme[0]).toMatchObject({
      packageId: 2,
      packageName: "second.unitypackage",
      entryIndex: 1,
    });
  });
});

describe("sortRows", () => {
  test("size sorts numerically and reverses on desc", async () => {
    const rows = searchRows(await loadedPackages(), normalizeQuery("assets"));
    const asc = sortRows(rows, "size", "asc");
    expect(asc.map((row) => row.entry.size)).toEqual([0, 0, 0, 17, 21, 48, 8192]);
    const desc = sortRows(rows, "size", "desc");
    expect(desc.map((row) => row.entry.size)).toEqual([8192, 48, 21, 17, 0, 0, 0]);
  });

  test("type sorts directories before files, files first on desc", async () => {
    const rows = searchRows(await loadedPackages(), normalizeQuery("assets"));
    const asc = sortRows(rows, "type", "asc");
    expect(asc.slice(0, 3).every((row) => row.entry.isDirectory)).toBe(true);
    expect(asc.slice(3).every((row) => !row.entry.isDirectory)).toBe(true);
    const desc = sortRows(rows, "type", "desc");
    expect(desc.slice(0, 4).every((row) => !row.entry.isDirectory)).toBe(true);
  });

  test("path sorts naturally, numeric-aware", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/f2.txt", guid: GUID_A, asset: new Uint8Array(1) },
      { pathname: "Assets/f10.txt", guid: GUID_B, asset: new Uint8Array(1) },
      { pathname: "Assets/f1.txt", guid: GUID_C, asset: new Uint8Array(1) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const rows = searchRows([{ id: 1, name: "n.unitypackage", entries: pkg.entries }], "");
    const paths = sortRows(rows, "path", "asc").map((row) => row.entry.pathname);
    expect(paths).toEqual(["Assets/f1.txt", "Assets/f2.txt", "Assets/f10.txt"]);
  });

  test("importer sorts empty importers first, then alphabetically", async () => {
    const rows = searchRows(await loadedPackages(), normalizeQuery("assets"));
    const asc = sortRows(rows, "importer", "asc");
    expect(asc[0]?.entry.pathname).toBe("Assets/package.json");
    expect(asc.map((row) => row.entry.metaInfo?.importer ?? "")).toEqual([
      "",
      "DefaultImporter",
      "DefaultImporter",
      "DefaultImporter",
      "MonoImporter",
      "NativeFormatImporter",
      "NativeFormatImporter",
    ]);
  });

  test("package sorts by name; equal keys keep load order", async () => {
    const rows = searchRows(await loadedPackages(), normalizeQuery("assets"));
    const asc = sortRows(rows, "package", "asc");
    expect(asc.slice(0, 5).every((row) => row.packageName === "sample.unitypackage")).toBe(true);
    expect(asc.slice(5).every((row) => row.packageName === "second.unitypackage")).toBe(true);
    const bySize = sortRows(rows, "size", "asc");
    const zeroSize = bySize.slice(0, 3).map((row) => row.packageIndex);
    expect(zeroSize).toEqual([0, 0, 1]);
  });
});
