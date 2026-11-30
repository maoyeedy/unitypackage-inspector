import type { UnityPackageEntry } from "@upi/core";
import { buildTree, parseUnityPackage } from "@upi/core";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "vitest";
import {
  escapeHtml,
  formatBytes,
  renderEntryDetails,
  renderSummary,
  renderTree,
} from "./render.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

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

describe("renderTree", () => {
  test("renders nested details with escaping and action buttons", async () => {
    const evilName = 'evil<script>"</script>.txt';
    const data = buildUnityPackage([
      { pathname: "Assets/", guid: GUID_A },
      { pathname: `Assets/${evilName}`, guid: GUID_B, asset: new Uint8Array(2048).fill(1) },
    ]);
    const pkg = await parseUnityPackage(data);
    const entryIndexes = new Map<UnityPackageEntry, number>();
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

  test("renders an empty-package message", () => {
    const html = renderTree(buildTree([]), new Map());
    expect(html).toContain("The package is empty.");
  });
});

describe("renderSummary", () => {
  test("renders the stats table", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/x.txt", guid: GUID_A, asset: new Uint8Array(0) },
    ]);
    const pkg = await parseUnityPackage(data);
    const html = renderSummary("sample.unitypackage", pkg);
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
    const pkg = await parseUnityPackage(data);
    const entry = pkg.entries[0];
    if (entry === undefined) {
      throw new Error("fixture entry missing");
    }
    const html = renderEntryDetails(entry);
    expect(html).toContain("Assets/x.cs");
    expect(html).toContain(GUID_A);
    expect(html).toContain("MonoImporter");
    expect(html).toContain("&lt;b&gt;");
  });
});
