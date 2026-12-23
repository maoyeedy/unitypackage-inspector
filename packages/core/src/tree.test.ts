import { describe, expect, test } from "bun:test";
import { buildTree } from "./tree.js";
import type { UnityPackageEntry } from "./types.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function entry(pathname: string, isDirectory = false): UnityPackageEntry {
  return {
    guid: pathname.length.toString(16).padEnd(32, "0"),
    pathname,
    isDirectory,
    asset: new Uint8Array(0),
    size: 0,
  };
}

/** An entry with an explicit GUID, so duplicate pathnames stay distinguishable. */
function taggedEntry(pathname: string, guid: string, isDirectory = false): UnityPackageEntry {
  return { guid, pathname, isDirectory, asset: new Uint8Array(0), size: 0 };
}

describe("buildTree", () => {
  test("nests by path segments", () => {
    const root = buildTree([
      entry("Assets/Scripts/Foo.cs"),
      entry("Assets/Scripts/Bar.cs"),
      entry("Assets/README.md"),
      entry("ProjectSettings/ProjectSettings.asset"),
    ]);
    const assets = root.children?.find((child) => child.name === "Assets");
    const scripts = assets?.children?.find((child) => child.name === "Scripts");
    expect(assets?.type).toBe("dir");
    expect(assets?.path).toBe("Assets");
    expect(scripts?.children).toHaveLength(2);
    expect(scripts?.children?.[0]?.name).toBe("Bar.cs");
    expect(scripts?.children?.[0]?.path).toBe("Assets/Scripts/Bar.cs");
  });

  test("sorts directories before files, naturally", () => {
    const root = buildTree([
      entry("Assets/zeta.txt"),
      entry("Assets/file10.txt"),
      entry("Assets/file2.txt"),
      entry("Assets/folder/inner.txt"),
    ]);
    const names = root.children?.[0]?.children?.map((child) => child.name);
    expect(names).toEqual(["folder", "file2.txt", "file10.txt", "zeta.txt"]);
  });

  test("attaches explicit directory entries", () => {
    const root = buildTree([entry("Assets/Plugins/", true), entry("Assets/Plugins/native.dll")]);
    const plugins = root.children?.[0]?.children?.[0];
    expect(plugins?.type).toBe("dir");
    expect(plugins?.entry?.isDirectory).toBe(true);
    expect(plugins?.children?.[0]?.name).toBe("native.dll");
  });

  test("keeps duplicate file names as siblings", () => {
    const root = buildTree([entry("Assets/a.txt"), entry("Assets/a.txt")]);
    expect(root.children?.[0]?.children).toHaveLength(2);
  });

  test("keeps duplicate pathnames as separate rows with their own entries", () => {
    const cases: Array<{
      name: string;
      entries: UnityPackageEntry[];
      expect: Array<[string, string, string]>;
    }> = [
      {
        name: "two file entries share a pathname in one folder",
        entries: [taggedEntry("Assets/a.txt", GUID_A), taggedEntry("Assets/a.txt", GUID_B)],
        expect: [
          ["a.txt", "file", GUID_A],
          ["a.txt", "file", GUID_B],
        ],
      },
      {
        name: "two directory entries share a pathname",
        entries: [
          taggedEntry("Assets/Plugins", GUID_A, true),
          taggedEntry("Assets/Plugins", GUID_B, true),
        ],
        expect: [
          ["Plugins", "dir", GUID_A],
          ["Plugins", "dir", GUID_B],
        ],
      },
      {
        name: "a file and a directory entry share a pathname",
        entries: [taggedEntry("Assets/a.txt", GUID_A), taggedEntry("Assets/a.txt", GUID_B, true)],
        expect: [
          ["a.txt", "dir", GUID_B],
          ["a.txt", "file", GUID_A],
        ],
      },
      {
        name: "names differing only in capitalization",
        entries: [taggedEntry("Assets/Thing.cs", GUID_A), taggedEntry("Assets/thing.cs", GUID_B)],
        expect: [
          ["Thing.cs", "file", GUID_A],
          ["thing.cs", "file", GUID_B],
        ],
      },
    ];
    for (const testCase of cases) {
      const root = buildTree(testCase.entries);
      const assets = root.children?.find((child) => child.name === "Assets");
      const rows = assets?.children ?? [];
      expect(rows.map((row) => [row.name, row.type, row.entry?.guid])).toEqual(testCase.expect);
    }
  });

  test("skips entries with empty paths", () => {
    const root = buildTree([entry("")]);
    expect(root.children).toHaveLength(0);
  });
});
