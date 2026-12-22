import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { buildTree, scanUnityPackage } from "@upi/core";
import type { FixtureEntry } from "@upi/core/testing";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import type { DiffResult } from "./compare.js";
import type { ResultsSort, SearchRow } from "./find.js";
import { renderComponent } from "./svelte-ssr.js";
import type { TreeView } from "./TreePane.svelte";

/**
 * Component-level rendering tests. bun test cannot load .svelte natively, so
 * these server-render the real components through the svelte-ssr helper and
 * pin the DOM contracts the retired render.ts string builders used to pin.
 * Svelte escapes & and < in text (never > or quotes) -- still safe, and the
 * assertions below match that output. Effects do not run on the server, so
 * browser-only behavior (preview object URLs) is covered by the e2e suite.
 */

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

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

const noop = () => {};

function treeProps(view: TreeView, selectedIndex: number | null = null) {
  return {
    view,
    selectedIndex,
    onselect: noop,
    onsave: noop,
    onsort: noop,
    onresultselect: noop,
  };
}

function treeView(
  pkg: UnityPackageIndex,
  overrides: Partial<Extract<TreeView, { kind: "tree" }>> = {},
) {
  return {
    kind: "tree",
    root: pkg.tree,
    entryIndexes: entryIndexesOf(pkg),
    lazy: false,
    matched: null,
    total: 0,
    ...overrides,
  } as const;
}

describe("TreePane: idle and empty states", () => {
  test("idle view invites a drop", async () => {
    const html = await renderComponent("TreePane.svelte", treeProps({ kind: "idle" }));
    expect(html).toContain("Add or drop a .unitypackage to see its contents.");
  });

  test("no-match line carries and escapes the query", async () => {
    const html = await renderComponent(
      "TreePane.svelte",
      treeProps({ kind: "nomatches", query: "runner" }),
    );
    expect(html).toContain('No matches for "runner".');
    const evil = await renderComponent(
      "TreePane.svelte",
      treeProps({ kind: "nomatches", query: "<evil>" }),
    );
    expect(evil).toContain('No matches for "&lt;evil>".');
    expect(evil).not.toContain("<evil>");
  });

  test("empty package says so", async () => {
    const html = await renderComponent(
      "TreePane.svelte",
      treeProps({
        kind: "tree",
        root: buildTree([]),
        entryIndexes: new Map(),
        lazy: false,
        matched: null,
        total: 0,
      }),
    );
    expect(html).toContain("The package is empty.");
  });
});

describe("TreePane: tree view", () => {
  test("renders nested details with escaping and action buttons", async () => {
    const evilName = 'evil<script>"</script>.txt';
    const pkg = await scan([
      { pathname: "Assets/", guid: GUID_A },
      { pathname: `Assets/${evilName}`, guid: GUID_B, asset: new Uint8Array(2048).fill(1) },
    ]);
    const html = await renderComponent("TreePane.svelte", treeProps(treeView(pkg)));
    expect(html).toContain("<details open");
    expect(html).toContain("Assets/");
    expect(html).not.toContain("<script>");
    expect(html).toContain("evil&lt;script>");
    expect(html).toContain("data-select");
    expect(html).toContain("data-save");
    expect(html).toContain("2 KiB");
  });

  test("renders the save button only for entries with asset bytes", async () => {
    const renderOne = async (asset: Uint8Array): Promise<string> => {
      const pkg = await scan([{ pathname: "Assets/x.txt", guid: GUID_A, asset }]);
      return renderComponent("TreePane.svelte", treeProps(treeView(pkg)));
    };
    const emptyHtml = await renderOne(new Uint8Array(0));
    expect(emptyHtml).toContain("data-select");
    expect(emptyHtml).not.toContain("data-save");
    expect(await renderOne(new Uint8Array(16).fill(1))).toContain("data-save");
  });

  test("marks the selected entry's row for the blue fill", async () => {
    const pkg = await scan([
      { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array(16).fill(1) },
      { pathname: "Assets/b.txt", guid: GUID_B, asset: new Uint8Array(16).fill(1) },
    ]);
    const entryIndexes = entryIndexesOf(pkg);
    const bIndex = entryIndexes.get(pkg.entries[1] as UnityPackageIndexEntry) ?? 1;
    const html = await renderComponent("TreePane.svelte", treeProps(treeView(pkg), bIndex));
    expect(html).toContain(`data-entry-index="${bIndex}" data-entry-selected="true"`);
    const unselected = await renderComponent("TreePane.svelte", treeProps(treeView(pkg)));
    expect(unselected).not.toContain("data-entry-selected");
  });

  test("lazy mode collapses subfolders with data-lazy and bounds initial rows", async () => {
    const entries: FixtureEntry[] = [{ pathname: "Assets/", guid: "1".padStart(32, "0") }];
    let seq = 2;
    for (let f = 0; f < 5; f += 1) {
      const folder = `Assets/Folder_${f}/`;
      entries.push({ pathname: folder, guid: (seq++).toString(16).padStart(32, "0") });
      for (let i = 0; i < 4; i += 1) {
        entries.push({
          pathname: `${folder}file_${i}.txt`,
          guid: (seq++).toString(16).padStart(32, "0"),
          asset: new Uint8Array(4).fill(1),
        });
      }
    }
    const pkg = await scan(entries);
    const html = await renderComponent("TreePane.svelte", treeProps(treeView(pkg, { lazy: true })));
    expect(html).toContain('data-tree-path="Assets"');
    expect(html).toContain('data-tree-path="Assets/Folder_0"');
    expect(html).toContain('<ul data-lazy="true"></ul>');
    expect(html).not.toContain("file_0.txt");
    const liCount = html.match(/<li[\s>]/g)?.length ?? 0;
    expect(liCount).toBeLessThan(20);
  });

  test("long child lists page through a Show more row", async () => {
    const entries: FixtureEntry[] = [{ pathname: "Assets/", guid: "1".padStart(32, "0") }];
    for (let i = 0; i < 205; i += 1) {
      entries.push({
        pathname: `Assets/item_${String(i).padStart(3, "0")}.txt`,
        guid: (i + 2).toString(16).padStart(32, "0"),
        asset: new Uint8Array(4).fill(1),
      });
    }
    const pkg = await scan(entries);
    const html = await renderComponent("TreePane.svelte", treeProps(treeView(pkg, { lazy: true })));
    // First page: 200 of the 205 files, then the Show more row.
    expect(html).toContain("item_199.txt");
    expect(html).not.toContain("item_200.txt");
    expect(html).toContain('data-tree-more="Assets" data-offset="200"');
    expect(html).toContain("Show more (5 remaining)");
    const rowCount = html.match(/data-entry-index/g)?.length ?? 0;
    expect(rowCount).toBe(200);
  });

  test("filter status line carries the counts", async () => {
    const pkg = await scan([
      { pathname: "Assets/", guid: GUID_A },
      { pathname: "Assets/a.txt", guid: GUID_B, asset: new Uint8Array(16).fill(1) },
    ]);
    const html = await renderComponent(
      "TreePane.svelte",
      treeProps(treeView(pkg, { matched: 1, total: 2 })),
    );
    expect(html).toContain("1 of 2 entries match.");
  });
});

describe("DetailsPane", () => {
  test("idle pane invites the action that fills it", async () => {
    const html = await renderComponent("DetailsPane.svelte", { entry: null });
    expect(html).toContain('<p class="pane-empty">Select an entry to see its details.</p>');
  });

  test("renders metadata rows and escapes meta text", async () => {
    const metaText = `fileFormatVersion: 2\nguid: ${GUID_A}\nMonoImporter:\n  userData: '<b>'\n`;
    const pkg = await scan([
      { pathname: "Assets/x.cs", guid: GUID_A, asset: new Uint8Array(128), meta: metaText },
    ]);
    const entry = pkg.entries[0];
    if (entry === undefined) {
      throw new Error("fixture entry missing");
    }
    const html = await renderComponent("DetailsPane.svelte", { entry });
    expect(html).toContain("Assets/x.cs");
    expect(html).toContain(GUID_A);
    expect(html).toContain('class="guid"');
    expect(html).toContain("MonoImporter");
    expect(html).toContain("&lt;b>");
    expect(html).toContain('<table aria-label="Entry details">');
    expect(html).not.toContain("<caption>");
  });
});

function searchRow(overrides: Partial<SearchRow> = {}): SearchRow {
  return {
    packageId: 1,
    packageName: "sample.unitypackage",
    packageIndex: 0,
    entryIndex: 0,
    entry: {
      guid: GUID_A,
      pathname: "Assets/Scripts/Runner.cs",
      isDirectory: false,
      size: 48,
      metaInfo: { importer: "MonoImporter" },
      readAsset: () => Promise.resolve(new Uint8Array(0)),
    },
    ...overrides,
  };
}

describe("SearchResults", () => {
  function props(rows: SearchRow[], sort: ResultsSort, packageCount: number) {
    return { rows, sort, packageCount, onsort: noop, onselect: noop };
  }

  test("count line carries matches and packages, singular included", async () => {
    const rows = [searchRow(), searchRow({ entryIndex: 1 }), searchRow({ entryIndex: 2 })];
    const many = await renderComponent(
      "SearchResults.svelte",
      props(rows, { key: "path", direction: "asc" }, 2),
    );
    expect(many).toContain("3 matches across 2 packages.");
    const one = await renderComponent(
      "SearchResults.svelte",
      props([searchRow()], { key: "path", direction: "asc" }, 1),
    );
    expect(one).toContain("1 match across 1 package.");
  });

  test("column headers are sort buttons with direction markers", async () => {
    const html = await renderComponent(
      "SearchResults.svelte",
      props([searchRow()], { key: "path", direction: "asc" }, 1),
    );
    expect(html).toContain("<caption>Search results</caption>");
    expect(html).toContain('data-sort="package"');
    expect(html).toContain('data-sort="importer"');
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain("Path ^");
    expect(html).not.toContain("Size ^");
    const desc = await renderComponent(
      "SearchResults.svelte",
      props([searchRow()], { key: "size", direction: "desc" }, 1),
    );
    expect(desc).toContain('aria-sort="descending"');
    expect(desc).toContain("Size v");
  });

  test("rows escape package names, paths and importers", async () => {
    const row = searchRow({
      packageName: "ev<i>.unitypackage",
      entry: {
        guid: GUID_B,
        pathname: 'Assets/evil"path.txt',
        isDirectory: false,
        size: 2048,
        metaInfo: { importer: "Native&Importer" },
        readAsset: () => Promise.resolve(new Uint8Array(0)),
      },
    });
    const html = await renderComponent(
      "SearchResults.svelte",
      props([row], { key: "path", direction: "asc" }, 1),
    );
    expect(html).toContain("ev&lt;i>.unitypackage");
    expect(html).toContain('Assets/evil"path.txt');
    expect(html).toContain("Native&amp;Importer");
    expect(html).toContain("2 KiB");
    expect(html).not.toContain("<i>");
  });

  test("directories render a dash in the size column, not 0 B", async () => {
    const row = searchRow({
      entry: {
        guid: GUID_B,
        pathname: "Assets/Only/",
        isDirectory: true,
        size: 0,
        metaInfo: { importer: "" },
        readAsset: () => Promise.resolve(new Uint8Array(0)),
      },
    });
    const html = await renderComponent(
      "SearchResults.svelte",
      props([row], { key: "path", direction: "asc" }, 1),
    );
    expect(html).toContain("<td>directory</td>");
    expect(html).toContain("<td>-</td>");
    expect(html).not.toContain("<td>0 B</td>");
  });

  test("result details buttons carry package id and entry index", async () => {
    const html = await renderComponent(
      "SearchResults.svelte",
      props([searchRow({ packageId: 2, entryIndex: 3 })], { key: "path", direction: "asc" }, 1),
    );
    expect(html).toContain('data-result-select="2:3"');
    expect(html).toContain(">Details</button>");
  });
});

describe("CompareView", () => {
  const diffEntry = (guid: string, size: number, isDirectory = false) => ({
    guid,
    pathname: "Assets/x.txt",
    isDirectory,
    size,
    readAsset: () => Promise.resolve(new Uint8Array(0)),
  });

  function props(diff: DiffResult) {
    return {
      baseName: "sample.unitypackage",
      otherName: "second.unitypackage",
      diff,
      baseId: 1,
      otherId: 2,
      onselect: noop,
    };
  }

  test("the summary names both sides with every count", async () => {
    const html = await renderComponent(
      "CompareView.svelte",
      props({ rows: [], counts: { added: 1, removed: 0, changed: 2, unchanged: 3 } }),
    );
    expect(html).toContain(
      "sample.unitypackage vs second.unitypackage: 1 added, 0 removed, 2 changed, 3 unchanged.",
    );
  });

  test("the diff table shows status, sizes and per-side details buttons", async () => {
    const result: DiffResult = {
      rows: [
        {
          status: "added",
          pathname: 'Assets/ev<i>"l.txt',
          other: diffEntry(GUID_A, 2048),
          otherIndex: 0,
        },
        {
          status: "removed",
          pathname: "Assets/gone.txt",
          base: diffEntry(GUID_B, 4096),
          baseIndex: 1,
        },
        {
          status: "changed",
          pathname: "Assets/moved.txt",
          base: diffEntry(GUID_A, 10),
          baseIndex: 2,
          other: diffEntry(GUID_A, 20),
          otherIndex: 3,
        },
        {
          status: "changed",
          pathname: "Assets/NewDir/",
          base: diffEntry(GUID_A, 0, true),
          baseIndex: 4,
          other: diffEntry(GUID_A, 0, true),
          otherIndex: 5,
        },
      ],
      counts: { added: 1, removed: 1, changed: 2, unchanged: 0 },
    };
    const html = await renderComponent("CompareView.svelte", props(result));
    expect(html).toContain("<caption>Differences</caption>");
    expect(html).toContain('Assets/ev&lt;i>"l.txt');
    expect(html).toContain("<td>+ added</td>");
    expect(html).toContain("<td>- removed</td>");
    expect(html).toContain("<td>~ changed</td>");
    expect(html).toContain("<td>-</td>");
    expect(html).toContain("2 KiB");
    expect(html).not.toContain("<td>0 B</td>");
    expect(html).toContain('data-result-select="2:0"');
    expect(html).toContain('data-result-select="1:1"');
    expect(html).toContain('data-result-select="1:2"');
  });

  test("identical packages render the no-differences line", async () => {
    const html = await renderComponent(
      "CompareView.svelte",
      props({ rows: [], counts: { added: 0, removed: 0, changed: 0, unchanged: 4 } }),
    );
    expect(html).toContain("No differences.");
    expect(html).not.toContain("<caption>");
  });
});
