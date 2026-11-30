import type { ByteSource, UnityPackageIndexEntry } from "@upi/core";
import { buildTree, scanUnityPackage } from "@upi/core";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "vitest";
import type { DiffResult } from "./compare.js";
import type { SearchRow } from "./find.js";
import type { PackageListItem } from "./render.js";
import {
  escapeHtml,
  formatBytes,
  renderCompareSelects,
  renderCompareSummary,
  renderDiffTable,
  renderEntryDetails,
  renderFilterStatus,
  renderNoDifferences,
  renderNoMatches,
  renderPackageList,
  renderPackageSummary,
  renderSearchMatches,
  renderSearchResults,
  renderTree,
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
    expect(html).toContain("[selected]");
    expect(html).toContain("&lt;evil&gt;");
    expect(html).not.toContain("<evil>");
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

  test("renders an empty-state message", () => {
    expect(renderPackageList([], null)).toContain("No packages loaded yet.");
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

  test("renders an empty-package message", () => {
    const html = renderTree(buildTree([]), new Map());
    expect(html).toContain("The package is empty.");
  });
});

describe("renderPackageSummary", () => {
  test("renders the stats table", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/x.txt", guid: GUID_A, asset: new Uint8Array(0) },
    ]);
    const pkg = await scanUnityPackage(sourceOf(data));
    const html = renderPackageSummary("sample.unitypackage", pkg);
    expect(html).toContain("sample.unitypackage");
    expect(html).toContain("1 files, 0 directories");
    expect(html).not.toContain("Duplicate pathnames");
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
  });
});

describe("find rendering", () => {
  test("filter status and no-match lines carry the counts", () => {
    expect(renderFilterStatus(1, 5)).toBe("<p>1 of 5 entries match.</p>");
    expect(renderSearchMatches(3, 2)).toBe("<p>3 match(es) across 2 package(s).</p>");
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

  test("result details buttons carry package id and entry index", () => {
    const row = searchRow({ packageId: 2, entryIndex: 3 });
    const html = renderSearchResults([row], { key: "path", direction: "asc" });
    expect(html).toContain('data-result-select="2:3"');
    expect(html).toContain(">details</button>");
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

  test("the selects list every package and mark the chosen pair", () => {
    const packages = [
      { id: 1, name: "sample.unitypackage" },
      { id: 2, name: "second.unitypackage" },
    ];
    const html = renderCompareSelects(packages, 2, 1);
    expect(html).toContain('<select id="compare-base"');
    expect(html).toContain('<select id="compare-other"');
    expect(html).toContain('<option value="2" selected>second.unitypackage</option>');
    expect(html).toContain('<option value="1" selected>sample.unitypackage</option>');
  });

  test("the summary names both sides with every count", () => {
    const html = renderCompareSummary("sample.unitypackage", "second.unitypackage", {
      added: 1,
      removed: 0,
      changed: 2,
      unchanged: 3,
    });
    expect(html).toBe(
      "<p>sample.unitypackage vs second.unitypackage: 1 added, 0 removed, 2 changed, 3 unchanged.</p>",
    );
  });

  test("the diff table shows status, sizes and per-side details buttons", () => {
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
      ],
      counts: { added: 1, removed: 1, changed: 1, unchanged: 0 },
    };
    const html = renderDiffTable(result, 1, 2);
    expect(html).toContain("<caption>Differences</caption>");
    expect(html).toContain("Assets/ev&lt;i&gt;&quot;l.txt");
    expect(html).toContain("<td>added</td>");
    expect(html).toContain("<td>-</td>");
    expect(html).toContain("2 KiB");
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
