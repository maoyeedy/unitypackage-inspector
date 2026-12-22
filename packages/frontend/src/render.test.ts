import type { ByteSource, UnityPackageIndexEntry } from "@upi/core";
import { buildTree, scanUnityPackage } from "@upi/core";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import type { DiffResult } from "./compare.js";
import type { SearchRow } from "./find.js";
import type { PackageListItem } from "./render.js";
import {
  escapeHtml,
  formatBytes,
  plural,
  renderCompareOptions,
  renderCompareSummary,
  renderDetailsIdle,
  renderDiffTable,
  renderEntryDetails,
  renderFilterStatus,
  renderNoDifferences,
  renderNoMatches,
  renderPackageList,
  renderPackageSummary,
  renderSearchMatches,
  renderSearchResults,
  renderSummaryIdle,
  renderTree,
  renderTreeChildren,
} from "./render.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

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

describe("escapeHtml", () => {
  test("escapes markup-relevant characters", () => {
    expect(escapeHtml(`<img src="x" onerror='evil'>`)).toBe(
      "&lt;img src=&quot;x&quot; onerror=&#39;evil&#39;&gt;",
    );
  });
});

describe("formatBytes", () => {
  test("formats human-readable sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(4096)).toBe("4 KiB");
    expect(formatBytes(1500000)).toBe("1.4 MiB");
  });
});

describe("plural", () => {
  test("never renders the (s) parenthetical", () => {
    expect(plural(1, "package")).toBe("1 package");
    expect(plural(2, "package")).toBe("2 packages");
    expect(plural(0, "file")).toBe("0 files");
  });
});

describe("renderPackageList", () => {
  const items: PackageListItem[] = [
    {
      id: 1,
      name: "sample.unitypackage",
      status: "ready",
      entries: 5,
      files: 3,
      directories: 2,
      size: "1.1 KiB",
    },
    {
      id: 2,
      name: "broken.unitypackage",
      status: "error",
      errorMessage: "Not a gzip stream: <evil>",
    },
  ];

  test("renders select and remove buttons with escaping", () => {
    const html = renderPackageList(items, 1);
    expect(html).toContain('data-select-package="1"');
    expect(html).toContain('data-remove-package="2"');
    expect(html).toContain("sample.unitypackage");
    expect(html).toContain('<span class="marker">[selected] </span>');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("&lt;evil&gt;");
    expect(html).not.toContain("<evil>");
  });

  test("the marker span exists unselected too, inside the full-width detail line", () => {
    const html = renderPackageList(items, null);
    expect(html).toContain('<span class="marker"></span>');
    expect(html).not.toContain("[selected]");
    // No marker column between name and Remove: the Remove button follows
    // the select button directly, so its right edge cannot drift.
    expect(html).toContain(
      '</button><button type="button" data-remove-package="1">Remove</button>',
    );
  });

  test("carries selection and failure state as row hooks for the theme", () => {
    const html = renderPackageList(items, 1);
    expect(html).toContain('<li data-package-id="1" data-status="ready" data-selected="true">');
    expect(html).toContain('<li data-package-id="2" data-status="error">');
    const secondSelected = renderPackageList(items, 2);
    expect(secondSelected).toContain(
      '<li data-package-id="2" data-status="error" data-selected="true">',
    );
    expect(secondSelected).toContain('<li data-package-id="1" data-status="ready">');
    expect(renderPackageList(items, null)).not.toContain("data-selected");
  });

  test("renders an empty state that invites the primary action", () => {
    const html = renderPackageList([], null);
    expect(html).toContain("No packages loaded yet.");
    expect(html).toContain("data-add-packages");
    expect(html).toContain("Add Packages...");
  });
});

describe("renderTree", () => {
  test("renders nested details with escaping and action buttons", async () => {
    const evilName = 'evil<script>"</script>.txt';
    const data = buildUnityPackage([
      { pathname: "Assets/", guid: GUID_A },
      { pathname: `Assets/${evilName}`, guid: GUID_B, asset: new Uint8Array(2048).fill(1) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }

    const html = renderTree(pkg.tree, entryIndexes);
    expect(html).toContain("<details open>");
    expect(html).toContain("Assets/");
    expect(html).not.toContain("<script>");
    expect(html).toContain("evil&lt;script&gt;");
    expect(html).toContain("data-select");
    expect(html).toContain("data-save");
    expect(html).toContain("2 KiB");
  });

  test("renders the save button only for entries with asset bytes", async () => {
    const renderOne = async (asset: Uint8Array): Promise<string> => {
      const data = buildUnityPackage([{ pathname: "Assets/x.txt", guid: GUID_A, asset }]);
      const pkg = await scanUnityPackage(sourceOf(data));
      const entryIndexes = new Map<UnityPackageIndexEntry, number>();
      for (const [index, entry] of pkg.entries.entries()) {
        entryIndexes.set(entry, index);
      }
      return renderTree(pkg.tree, entryIndexes);
    };

    const emptyHtml = await renderOne(new Uint8Array(0));
    expect(emptyHtml).toContain("data-select");
    expect(emptyHtml).not.toContain("data-save");
    expect(await renderOne(new Uint8Array(16).fill(1))).toContain("data-save");
  });

  test("marks the selected entry's row for the blue fill", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array(16).fill(1) },
      { pathname: "Assets/b.txt", guid: GUID_B, asset: new Uint8Array(16).fill(1) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    const bIndex = entryIndexes.get(pkg.entries[1] as UnityPackageIndexEntry) ?? 1;

    const html = renderTree(pkg.tree, entryIndexes, bIndex);
    expect(html).toContain(`<li data-entry-index="${bIndex}" data-entry-selected="true">`);
    expect(html).toContain('<li data-entry-index="0">');
    expect(renderTree(pkg.tree, entryIndexes)).not.toContain("data-entry-selected");
  });

  test("renders an empty-package message", () => {
    const html = renderTree(buildTree([]), new Map());
    expect(html).toContain("The package is empty.");
  });

  test("lazy mode collapses subfolders with data-lazy and bounds initial rows", async () => {
    const entries: Array<{ pathname: string; guid: string; asset?: Uint8Array }> = [
      { pathname: "Assets/", guid: "1".padStart(32, "0") },
    ];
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
    const pkg = await scanUnityPackage(sourceOf(buildUnityPackage(entries)));
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }

    const html = renderTree(pkg.tree, entryIndexes, null, { lazy: true, pageSize: 3 });
    expect(html).toContain('<details open data-tree-path="Assets">');
    expect(html).toContain('<details data-tree-path="Assets/Folder_0"><summary>');
    expect(html).toContain('<ul data-lazy="true"></ul>');
    expect(html).toContain('data-tree-more="Assets" data-offset="3"');
    expect(html).toContain("Show more (2 remaining)");
    expect(html).not.toContain("file_0.txt");
  });

  test("renderTreeChildren paginates large flat folders cleanly", async () => {
    const entries: Array<{ pathname: string; guid: string; asset?: Uint8Array }> = [
      { pathname: "Assets/", guid: "1".padStart(32, "0") },
    ];
    for (let i = 0; i < 5; i += 1) {
      entries.push({
        pathname: `Assets/item_${i}.txt`,
        guid: (i + 2).toString(16).padStart(32, "0"),
        asset: new Uint8Array(4).fill(1),
      });
    }
    const pkg = await scanUnityPackage(sourceOf(buildUnityPackage(entries)));
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    const assetsNode = pkg.tree.children?.[0];
    expect(assetsNode).toBeDefined();
    if (assetsNode === undefined) {
      return;
    }

    const page1 = renderTreeChildren(assetsNode, entryIndexes, null, {
      lazy: true,
      offset: 0,
      limit: 2,
    });
    expect(page1).toContain("item_0.txt");
    expect(page1).toContain("item_1.txt");
    expect(page1).not.toContain("item_2.txt");
    expect(page1).toContain('data-offset="2"');
    expect(page1).toContain("Show more (3 remaining)");

    const page2 = renderTreeChildren(assetsNode, entryIndexes, null, {
      lazy: true,
      offset: 2,
      limit: 2,
    });
    expect(page2).toContain("item_2.txt");
    expect(page2).toContain("item_3.txt");
    expect(page2).toContain('data-offset="4"');
    expect(page2).toContain("Show more (1 remaining)");

    const page3 = renderTreeChildren(assetsNode, entryIndexes, null, {
      lazy: true,
      offset: 4,
      limit: 2,
    });
    expect(page3).toContain("item_4.txt");
    expect(page3).not.toContain("data-tree-more");
  });
});

describe("renderPackageSummary", () => {
  test("renders one single-line row per stat", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/x.txt", guid: GUID_A, asset: new Uint8Array(0) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const html = renderPackageSummary("sample.unitypackage", pkg);
    expect(html).toContain("sample.unitypackage");
    expect(html).toContain('<th scope="row">Entries</th><td>1</td>');
    expect(html).toContain('<th scope="row">Files</th><td>1</td>');
    expect(html).toContain('<th scope="row">Directories</th><td>0</td>');
    expect(html).toContain('<td class="file-name">sample.unitypackage</td>');
    expect(html).not.toContain("Duplicate pathnames");
  });

  test("names the table with aria-label, not a second caption strip", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/x.txt", guid: GUID_A, asset: new Uint8Array(0) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const html = renderPackageSummary("sample.unitypackage", pkg);
    expect(html).toContain('<table aria-label="Package summary">');
    expect(html).not.toContain("<caption>");
  });
});

describe("renderEntryDetails", () => {
  test("renders metadata and escapes meta text", async () => {
    const metaText = `fileFormatVersion: 2\nguid: ${GUID_A}\nMonoImporter:\n  userData: '<b>'\n`;
    const data = buildUnityPackage([
      { pathname: "Assets/x.cs", guid: GUID_A, asset: new Uint8Array(128), meta: metaText },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const entry = pkg.entries[0];
    if (entry === undefined) {
      throw new Error("fixture entry missing");
    }
    const html = renderEntryDetails(entry);
    expect(html).toContain("Assets/x.cs");
    expect(html).toContain(GUID_A);
    expect(html).toContain('<td class="guid">');
    expect(html).toContain("MonoImporter");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain('<table aria-label="Entry details">');
    expect(html).not.toContain("<caption>");
  });
});

describe("idle panes", () => {
  test("always-present panes invite the action that fills them", () => {
    expect(renderSummaryIdle()).toBe('<p class="pane-empty">No package selected.</p>');
    expect(renderDetailsIdle()).toBe(
      '<p class="pane-empty">Select an entry to see its details.</p>',
    );
  });
});

describe("find rendering", () => {
  test("filter status and no-match lines carry the counts", () => {
    expect(renderFilterStatus(1, 5)).toBe('<p class="pane-line">1 of 5 entries match.</p>');
    expect(renderSearchMatches(3, 2)).toBe('<p class="pane-line">3 matches across 2 packages.</p>');
    expect(renderSearchMatches(1, 1)).toBe('<p class="pane-line">1 match across 1 package.</p>');
    expect(renderNoMatches("runner")).toBe('<p>No matches for "runner".</p>');
    expect(renderNoMatches(`<evil>`)).toBe('<p>No matches for "&lt;evil&gt;".</p>');
  });

  test("results table headers are sort buttons with direction markers", () => {
    const html = renderSearchResults([searchRow()], { key: "path", direction: "asc" });
    expect(html).toContain("<caption>Search results</caption>");
    expect(html).toContain('data-sort="package"');
    expect(html).toContain('data-sort="importer"');
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain("Path ^");
    expect(html).not.toContain("Size ^");
    const desc = renderSearchResults([searchRow()], { key: "size", direction: "desc" });
    expect(desc).toContain('aria-sort="descending"');
    expect(desc).toContain("Size v");
  });

  test("results rows escape package names, paths and importers", () => {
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
    const html = renderSearchResults([row], { key: "path", direction: "asc" });
    expect(html).toContain("ev&lt;i&gt;.unitypackage");
    expect(html).toContain("Assets/evil&quot;path.txt");
    expect(html).toContain("Native&amp;Importer");
    expect(html).toContain("2 KiB");
    expect(html).not.toContain("<i>");
  });

  test("directories render a dash in the size column, not 0 B", () => {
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
    const html = renderSearchResults([row], { key: "path", direction: "asc" });
    expect(html).toContain("<td>directory</td>");
    expect(html).toContain("<td>-</td>");
    expect(html).not.toContain("<td>0 B</td>");
  });

  test("result details buttons carry package id and entry index", () => {
    const row = searchRow({ packageId: 2, entryIndex: 3 });
    const html = renderSearchResults([row], { key: "path", direction: "asc" });
    expect(html).toContain('data-result-select="2:3"');
    expect(html).toContain(">Details</button>");
  });
});

describe("compare rendering", () => {
  const diffEntry = (guid: string, size: number) => ({
    guid,
    pathname: "Assets/x.txt",
    isDirectory: false,
    size,
    readAsset: () => Promise.resolve(new Uint8Array(0)),
  });

  test("the option list marks the chosen package", () => {
    const packages = [
      { id: 1, name: "sample.unitypackage" },
      { id: 2, name: "second.unitypackage" },
    ];
    const html = renderCompareOptions(packages, 2);
    expect(html).toContain('<option value="2" selected>second.unitypackage</option>');
    expect(html).toContain('<option value="1">sample.unitypackage</option>');
    expect(html).not.toContain("<select");
  });

  test("the summary names both sides with every count", () => {
    const html = renderCompareSummary("sample.unitypackage", "second.unitypackage", {
      added: 1,
      removed: 0,
      changed: 2,
      unchanged: 3,
    });
    expect(html).toBe(
      '<p class="pane-line">sample.unitypackage vs second.unitypackage: 1 added, 0 removed, 2 changed, 3 unchanged.</p>',
    );
  });

  test("the diff table shows status, sizes and per-side details buttons", () => {
    const dirEntry = (guid: string, size: number) => ({
      guid,
      pathname: "Assets/x.txt",
      isDirectory: true,
      size,
      readAsset: () => Promise.resolve(new Uint8Array(0)),
    });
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
          base: dirEntry(GUID_A, 0),
          baseIndex: 4,
          other: dirEntry(GUID_A, 0),
          otherIndex: 5,
        },
      ],
      counts: { added: 1, removed: 1, changed: 2, unchanged: 0 },
    };
    const html = renderDiffTable(result, 1, 2);
    expect(html).toContain("<caption>Differences</caption>");
    expect(html).toContain("Assets/ev&lt;i&gt;&quot;l.txt");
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

  test("identical packages render the no-differences line", () => {
    expect(renderNoDifferences()).toBe("<p>No differences.</p>");
    const html = renderDiffTable(
      { rows: [], counts: { added: 0, removed: 0, changed: 0, unchanged: 4 } },
      1,
      2,
    );
    expect(html).toBe("<p>No differences.</p>");
  });
});
