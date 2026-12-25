import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { scanUnityPackage } from "@upi/core";
import { buildUnityPackage, type FixtureEntry } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import {
  contentView,
  inspectorChoiceOnSelect,
  inspectorOpens,
  resolveSelection,
  type ContentPackage,
  type ContentViewInput,
} from "./controller.js";
import type { TreeView } from "./treeview.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_D = "dddddddddddddddddddddddddddddddd";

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

function contentOf(pkg: UnityPackageIndex, id = 1, fileName = "pkg.unitypackage"): ContentPackage {
  return { id, fileName, pkg, entryIndexes: entryIndexesOf(pkg) };
}

function baseInput(current: ContentPackage | null): ContentViewInput {
  return {
    current,
    query: "",
    scope: "package",
    compare: null,
    packages: [],
    sort: { key: "path", direction: "asc" },
  };
}

const NORMAL_ENTRIES: FixtureEntry[] = [
  { pathname: "Assets/", guid: GUID_A },
  { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array([1]) },
  { pathname: "Assets/b.txt", guid: GUID_C, asset: new Uint8Array([2]) },
];

const DUPLICATE_ENTRIES: FixtureEntry[] = [
  { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array([1]) },
  { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array([2]) },
  { pathname: "Assets/Thing.cs", guid: GUID_C, asset: new Uint8Array([3]) },
  { pathname: "Assets/thing.cs", guid: GUID_D, asset: new Uint8Array([4]) },
];

const OTHER_ENTRIES: FixtureEntry[] = [
  { pathname: "Assets/", guid: GUID_A },
  { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array([9]) },
  { pathname: "Assets/c.txt", guid: GUID_C, asset: new Uint8Array([5]) },
];

describe("contentView", () => {
  test("maps the controller state to the pane view", async () => {
    const normal = await scan(NORMAL_ENTRIES);
    const duplicate = await scan(DUPLICATE_ENTRIES);
    const other = await scan(OTHER_ENTRIES);
    const current = contentOf(normal);
    const cases: Array<{
      name: string;
      input: ContentViewInput;
      expectTitle: string;
      expectKind: TreeView["kind"];
      expectError: string | null;
      expectMatched?: number | null;
      expectDuplicatePaths?: string[];
    }> = [
      {
        name: "no selection clears the pane",
        input: baseInput(null),
        expectTitle: "Contents",
        expectKind: "idle",
        expectError: null,
      },
      {
        name: "browsing shows the package tree",
        input: baseInput(current),
        expectTitle: "pkg.unitypackage",
        expectKind: "tree",
        expectError: null,
        expectMatched: null,
        expectDuplicatePaths: [],
      },
      {
        name: "a query without matches shows the nomatches line",
        input: { ...baseInput(current), query: "zzz" },
        expectTitle: "pkg.unitypackage",
        expectKind: "nomatches",
        expectError: null,
      },
      {
        name: "a matching query filters the tree",
        input: { ...baseInput(current), query: "a.txt" },
        expectTitle: "pkg.unitypackage",
        expectKind: "tree",
        expectError: null,
        expectMatched: 1,
      },
      {
        name: "all-scope search shows the results table",
        input: {
          ...baseInput(current),
          query: "a.txt",
          scope: "all",
          packages: [{ id: 1, name: "pkg.unitypackage", entries: normal.entries }],
        },
        expectTitle: "pkg.unitypackage",
        expectKind: "results",
        expectError: null,
      },
      {
        name: "compare shows the diff",
        input: {
          ...baseInput(current),
          compare: { base: current, other: contentOf(other, 2, "other.unitypackage") },
        },
        expectTitle: "Compare",
        expectKind: "compare",
        expectError: null,
      },
      {
        name: "duplicate pathnames ride on the tree view",
        input: baseInput(contentOf(duplicate)),
        expectTitle: "pkg.unitypackage",
        expectKind: "tree",
        expectError: null,
        expectDuplicatePaths: ["assets/a.txt", "assets/thing.cs"],
      },
    ];
    for (const testCase of cases) {
      const result = contentView(testCase.input);
      expect(result.title).toBe(testCase.expectTitle);
      expect(result.view.kind).toBe(testCase.expectKind);
      expect(result.error).toBe(testCase.expectError);
      if (testCase.expectMatched !== undefined && result.view.kind === "tree") {
        expect(result.view.matched).toBe(testCase.expectMatched);
      }
      if (testCase.expectDuplicatePaths !== undefined && result.view.kind === "tree") {
        expect([...result.view.duplicatePaths].sort()).toEqual(
          [...testCase.expectDuplicatePaths].sort(),
        );
      }
    }
  });

  test("clears to idle with an error when the view cannot be built", async () => {
    const normal = await scan(NORMAL_ENTRIES);
    const result = contentView(baseInput(contentOf(normal)), () => {
      throw new Error("view exploded");
    });
    expect(result).toEqual({ title: "Contents", view: { kind: "idle" }, error: "view exploded" });
  });
});

describe("resolveSelection", () => {
  test("selects loaded packages and clears on failed ones", () => {
    const loaded = [{ id: 1 }, { id: 2 }];
    const broken = { id: 3, fileName: "broken.unitypackage", message: "not a package" };
    const failures = [broken];
    const cases: Array<{
      name: string;
      id: number;
      expect: ReturnType<typeof resolveSelection>;
    }> = [
      {
        name: "a loaded package is selected",
        id: 2,
        expect: { kind: "selected", id: 2 },
      },
      {
        name: "switching from a good package to a broken one clears the selection",
        id: 3,
        expect: { kind: "cleared", failure: broken },
      },
      {
        name: "an unknown id is ignored",
        id: 99,
        expect: { kind: "ignored" },
      },
    ];
    for (const testCase of cases) {
      expect(resolveSelection(loaded, failures, testCase.id)).toEqual(testCase.expect);
    }
  });
});

describe("selecting a file shows it in a narrow window, also after the inspector was hidden", () => {
  const cases: { user: boolean | null; narrow: boolean; open: boolean }[] = [
    { user: false, narrow: true, open: true },
    { user: true, narrow: true, open: true },
    { user: null, narrow: true, open: true },
    { user: false, narrow: false, open: false },
    { user: null, narrow: false, open: true },
  ];
  test.each(cases)("user $user, narrow $narrow: open $open", ({ user, narrow, open }) => {
    expect(inspectorOpens(inspectorChoiceOnSelect(user, narrow), narrow, true)).toBe(open);
  });
});
