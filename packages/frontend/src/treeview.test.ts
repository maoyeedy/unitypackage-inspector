import type { ByteSource, TreeNode, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { scanUnityPackage } from "@upi/core";
import { buildUnityPackage, type FixtureEntry } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import {
  closedAtStart,
  duplicatePathnames,
  listNodes,
  type RowNode,
  siblingKeys,
} from "./treeview.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";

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

async function scan(entries: FixtureEntry[]): Promise<UnityPackageIndex> {
  return scanUnityPackage(sourceOf(buildUnityPackage(entries)));
}

function entryIndexesOf(pkg: UnityPackageIndex): Map<UnityPackageIndexEntry, number> {
  const map = new Map<UnityPackageIndexEntry, number>();
  for (const [index, entry] of pkg.entries.entries()) {
    map.set(entry, index);
  }
  return map;
}

function findFolder(
  root: TreeNode<UnityPackageIndexEntry>,
  path: string,
): TreeNode<UnityPackageIndexEntry> | undefined {
  let node = root;
  for (const segment of path.split("/")) {
    const next = node.children?.find((child) => child.type === "dir" && child.name === segment);
    if (next === undefined) {
      return undefined;
    }
    node = next;
  }
  return node;
}

describe("duplicatePathnames", () => {
  test("flags repeated pathnames, case-insensitively (Windows-style)", () => {
    const cases = [
      {
        name: "no duplicates",
        pathnames: ["Assets/a.txt", "Assets/b.txt"],
        expect: [] as string[],
      },
      {
        name: "one repeated pathname in one folder",
        pathnames: ["Assets/a.txt", "Assets/a.txt", "Assets/b.txt"],
        expect: ["assets/a.txt"],
      },
      {
        name: "names differing only in capitalization",
        pathnames: ["Assets/Thing.cs", "Assets/thing.cs"],
        expect: ["assets/thing.cs"],
      },
      {
        name: "three entries sharing a pathname",
        pathnames: ["Assets/a.txt", "Assets/a.txt", "Assets/a.txt"],
        expect: ["assets/a.txt"],
      },
      {
        name: "two distinct repeated pathnames",
        pathnames: ["Assets/a.txt", "Assets/a.txt", "Assets/b.txt", "Assets/b.txt"],
        expect: ["assets/a.txt", "assets/b.txt"],
      },
    ];
    for (const testCase of cases) {
      const result = duplicatePathnames(testCase.pathnames.map((pathname) => ({ pathname })));
      expect([...result].sort()).toEqual([...testCase.expect].sort());
    }
  });
});

describe("siblingKeys", () => {
  test("are unique per sibling list and keep path keys without clashes", async () => {
    const cases: Array<{
      name: string;
      entries: FixtureEntry[];
      /** The sibling list to inspect, addressed from the tree root. */
      folder: string;
      /** Whether the raw paths collide (the each_key_duplicate precondition). */
      collides: boolean;
      expectDuplicatePaths: string[];
    }> = [
      {
        name: "duplicates within one folder",
        entries: [
          { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array([1]) },
          { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array([2]) },
        ],
        folder: "Assets",
        collides: true,
        expectDuplicatePaths: ["assets/a.txt"],
      },
      {
        name: "duplicates within a nested folder",
        entries: [
          { pathname: "Assets/Plugins/x.dll", guid: GUID_A, asset: new Uint8Array([1]) },
          { pathname: "Assets/Plugins/x.dll", guid: GUID_B, asset: new Uint8Array([2]) },
        ],
        folder: "Assets/Plugins",
        collides: true,
        expectDuplicatePaths: ["assets/plugins/x.dll"],
      },
      {
        name: "duplicate directory entries",
        entries: [
          { pathname: "Assets/Plugins/", guid: GUID_A },
          { pathname: "Assets/Plugins/", guid: GUID_B },
        ],
        folder: "Assets",
        collides: true,
        expectDuplicatePaths: ["assets/plugins"],
      },
      {
        name: "names differing only in capitalization",
        entries: [
          { pathname: "Assets/Thing.cs", guid: GUID_A, asset: new Uint8Array([1]) },
          { pathname: "Assets/thing.cs", guid: GUID_B, asset: new Uint8Array([2]) },
        ],
        folder: "Assets",
        collides: false,
        expectDuplicatePaths: ["assets/thing.cs"],
      },
      {
        name: "a normal package",
        entries: [
          { pathname: "Assets/", guid: GUID_A },
          { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array([1]) },
          { pathname: "Assets/b.txt", guid: GUID_C, asset: new Uint8Array([2]) },
        ],
        folder: "Assets",
        collides: false,
        expectDuplicatePaths: [],
      },
    ];
    for (const testCase of cases) {
      const pkg = await scan(testCase.entries);
      const entryIndexes = entryIndexesOf(pkg);
      const folder = findFolder(pkg.tree, testCase.folder);
      const rows = folder?.children ?? [];
      expect(rows.length).toBeGreaterThan(0);

      const keys = siblingKeys(rows, entryIndexes);
      const keyList = rows.map((row) => keys.get(row));
      // No duplicate keys: the keyed each blocks cannot crash.
      expect(new Set(keyList).size).toBe(rows.length);

      const paths = rows.map((row) => row.path);
      if (testCase.collides) {
        // Repro: the raw paths the old keying used are not unique.
        expect(new Set(paths).size).toBeLessThan(paths.length);
      } else {
        // Without a clash the path stays the key, so normal packages are unchanged.
        expect(new Set(paths).size).toBe(paths.length);
        for (const row of rows) {
          expect(keys.get(row)).toBe(row.path);
        }
      }

      // Every row maps to its own entry index, so each duplicate is selectable.
      const indexes = rows.map((row) =>
        row.entry === undefined ? -1 : entryIndexes.get(row.entry),
      );
      expect(new Set(indexes).size).toBe(rows.length);

      expect([...duplicatePathnames(pkg.entries)].sort()).toEqual(
        [...testCase.expectDuplicatePaths].sort(),
      );
    }
  });
});

function file(name: string): TreeNode<UnityPackageIndexEntry> {
  return { name, path: `Assets/${name}`, type: "file" };
}

function folder(children: TreeNode<UnityPackageIndexEntry>[]): TreeNode<UnityPackageIndexEntry> {
  const assets: TreeNode<UnityPackageIndexEntry> = {
    name: "Assets",
    path: "Assets",
    type: "dir",
    children,
  };
  return { name: "", path: "", type: "dir", children: [assets] };
}

describe("a long folder is paged in a paged tree only", () => {
  const long = folder(Array.from({ length: 450 }, (_, i) => file(String(i))));
  const rowsOfAssets = (paged: boolean, limit?: number): RowNode[] => {
    const limits = new Map(limit === undefined ? [] : [["Assets", limit]]);
    return listNodes(long, new Map(), paged, limits)[0]?.children ?? [];
  };

  test.each([
    { paged: true, limit: undefined, rows: 201, last: "Show more (250 remaining)" },
    { paged: true, limit: 400, rows: 401, last: "Show more (50 remaining)" },
    { paged: true, limit: 600, rows: 450, last: "449" },
    { paged: false, limit: undefined, rows: 450, last: "449" },
  ])("paged $paged, limit $limit: $rows rows", ({ paged, limit, rows, last }) => {
    const found = rowsOfAssets(paged, limit);
    expect(found.length).toBe(rows);
    expect(found.at(-1)?.name).toBe(last);
  });
});

describe("a paged tree opens only a single root folder", () => {
  const one = folder([{ name: "A", path: "Assets/A", type: "dir", children: [] }]);
  const two = { ...one, children: [...(one.children ?? []), { ...file("B"), children: [] }] };

  const cases: { tree: TreeNode<UnityPackageIndexEntry>; paged: boolean; closed: string[] }[] = [
    { tree: one, paged: true, closed: ["Assets/A"] },
    { tree: two, paged: true, closed: ["Assets", "Assets/A"] },
    { tree: two, paged: false, closed: [] },
  ];
  test.each(cases)("closed: $closed", ({ tree, paged, closed }) => {
    const rows = listNodes(tree, new Map(), paged, new Map());
    expect([...closedAtStart(rows, paged)]).toEqual(closed);
  });
});
