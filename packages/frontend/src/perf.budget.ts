import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { scanUnityPackage } from "@upi/core";
import type { FixtureEntry } from "@upi/core/testing";
import { buildUnityPackage, streamFromBytes } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import { compareIndexes } from "./compare.js";
import type { ExtractTarget } from "./extract.js";
import { extractPackageTo } from "./extract.js";
import { countMatches, filterTree } from "./find.js";
import { renderComponent } from "./svelte-ssr.js";

const scale = Number(process.env.UPI_BUDGET_SCALE ?? "1");

const FOLDERS = 50;
const FILES_PER_FOLDER = 100;
const BASE_ASSET_BYTES = 16;
const CHANGED_ASSET_BYTES = 32;
const CHANGED_COUNT = 10;
const REMOVED_COUNT = 10;
const ADDED_COUNT = 5;

interface Oracle {
  entries: number;
  files: number;
  directories: number;
  totalAssetBytes: number;
  metaFiles: number;
  folder42Matches: number;
  diffAdded: number;
  diffRemoved: number;
  diffChanged: number;
  diffUnchanged: number;
}

function buildSpec(variant: "base" | "other"): { entries: FixtureEntry[]; oracle: Oracle } {
  const basePayload = new Uint8Array(BASE_ASSET_BYTES).fill(1);
  const changedPayload = new Uint8Array(CHANGED_ASSET_BYTES).fill(2);
  const entries: FixtureEntry[] = [{ pathname: "Assets/", guid: "1".padStart(32, "0") }];
  let seq = 2;
  let files = 0;
  let directories = 1;
  let totalAssetBytes = 0;

  for (let f = 0; f < FOLDERS; f += 1) {
    const folderPath = `Assets/Folder_${String(f).padStart(2, "0")}/`;
    entries.push({ pathname: folderPath, guid: (seq++).toString(16).padStart(32, "0") });
    directories += 1;

    for (let i = 0; i < FILES_PER_FOLDER; i += 1) {
      if (variant === "other" && f === FOLDERS - 1 && i >= FILES_PER_FOLDER - REMOVED_COUNT) {
        seq += 1;
        continue;
      }
      const isChanged = variant === "other" && f === 0 && i < CHANGED_COUNT;
      const asset = isChanged ? changedPayload : basePayload;
      entries.push({
        pathname: `${folderPath}item_${String(i).padStart(2, "0")}.txt`,
        guid: (seq++).toString(16).padStart(32, "0"),
        asset,
      });
      files += 1;
      totalAssetBytes += asset.length;
    }

    if (variant === "other" && f === 0) {
      for (let a = 0; a < ADDED_COUNT; a += 1) {
        entries.push({
          pathname: `${folderPath}added_${a}.txt`,
          guid: (900000 + a).toString(16).padStart(32, "0"),
          asset: basePayload,
        });
        files += 1;
        totalAssetBytes += basePayload.length;
      }
    }
  }

  const totalEntries = files + directories;
  return {
    entries,
    oracle: {
      entries: totalEntries,
      files,
      directories,
      totalAssetBytes,
      metaFiles: totalEntries,
      folder42Matches: 1 + FILES_PER_FOLDER,
      diffAdded: ADDED_COUNT,
      diffRemoved: REMOVED_COUNT,
      diffChanged: CHANGED_COUNT,
      diffUnchanged:
        totalEntries - (variant === "base" ? REMOVED_COUNT : ADDED_COUNT) - CHANGED_COUNT,
    },
  };
}

function sourceOf(data: Uint8Array): ByteSource {
  return { size: data.length, open: () => streamFromBytes(data, 64 * 1024) };
}

function countingTarget(): ExtractTarget {
  return {
    async makeDir() {},
    async writeFile() {},
    async streamFile(_segments, content) {
      let bytes = 0;
      for await (const chunk of content) {
        bytes += chunk.length;
      }
      return bytes;
    },
  };
}

function assertBudget(name: string, elapsedMs: number, budgetMs: number): void {
  const effectiveBudget = budgetMs * scale;
  console.log(
    `[bench] ${name}: ${elapsedMs.toFixed(1)} ms (budget ${effectiveBudget.toFixed(2)} ms)`,
  );
  expect(elapsedMs, `${name} exceeded budget`).toBeLessThanOrEqual(effectiveBudget);
}

describe("performance budgets with independent oracle", () => {
  test("scan, filter, lazy tree render, compare and extract meet budgets and oracle", async () => {
    const baseSpec = buildSpec("base");
    const otherSpec = buildSpec("other");
    const baseArchive = buildUnityPackage(baseSpec.entries);
    const otherArchive = buildUnityPackage(otherSpec.entries);

    const scanStart = performance.now();
    const basePkg: UnityPackageIndex = await scanUnityPackage(sourceOf(baseArchive));
    const scanMs = performance.now() - scanStart;
    expect(basePkg.stats.entries).toBe(baseSpec.oracle.entries);
    expect(basePkg.stats.files).toBe(baseSpec.oracle.files);
    expect(basePkg.stats.directories).toBe(baseSpec.oracle.directories);
    expect(basePkg.stats.totalAssetBytes).toBe(baseSpec.oracle.totalAssetBytes);
    assertBudget("scanUnityPackage(5051 entries)", scanMs, 4000);

    const otherPkg = await scanUnityPackage(sourceOf(otherArchive));

    const filterStart = performance.now();
    const matchCount = countMatches(basePkg.entries, "folder_42");
    const filtered = filterTree(basePkg.tree, "folder_42");
    const filterMs = performance.now() - filterStart;
    expect(matchCount).toBe(baseSpec.oracle.folder42Matches);
    expect(filtered.children?.[0]?.children?.[0]?.children?.length).toBe(FILES_PER_FOLDER);
    assertBudget("filter(5051 entries)", filterMs, 500);

    // The lazy tree render, measured on the real TreePane component
    // (server-rendered through the svelte-ssr helper) now that the string
    // builders are retired. The compile cache is warmed first so the budget
    // times rendering, not compilation.
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of basePkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    const paneProps = {
      view: {
        kind: "tree",
        root: basePkg.tree,
        entryIndexes,
        lazy: true,
        matched: null,
        total: 0,
      },
      selectedIndex: null,
      onselect: () => {},
      onsave: () => {},
      onsort: () => {},
      onresultselect: () => {},
    };
    await renderComponent("TreePane.svelte", paneProps);
    const renderStart = performance.now();
    const html = await renderComponent("TreePane.svelte", paneProps);
    const renderMs = performance.now() - renderStart;
    const liCount = html.match(/<li[\s>]/g)?.length ?? 0;
    expect(liCount).toBeLessThanOrEqual(250);
    expect(html).toContain("data-tree-path");
    assertBudget("TreePane(lazy, 5051 entries)", renderMs, 50);

    const compareStart = performance.now();
    const diff = compareIndexes(basePkg, otherPkg);
    const compareMs = performance.now() - compareStart;
    expect(diff.counts.added).toBe(baseSpec.oracle.diffAdded);
    expect(diff.counts.removed).toBe(baseSpec.oracle.diffRemoved);
    expect(diff.counts.changed).toBe(baseSpec.oracle.diffChanged);
    expect(diff.counts.unchanged).toBe(baseSpec.oracle.diffUnchanged);
    assertBudget("compareIndexes(5051 entries)", compareMs, 500);

    const extractStart = performance.now();
    const progress = await extractPackageTo(basePkg, sourceOf(baseArchive), countingTarget());
    const extractMs = performance.now() - extractStart;
    expect(progress.filesWritten).toBe(baseSpec.oracle.files);
    expect(progress.directoriesCreated).toBe(baseSpec.oracle.directories);
    expect(progress.metaFilesWritten).toBe(baseSpec.oracle.metaFiles);
    expect(progress.bytesWritten).toBe(baseSpec.oracle.totalAssetBytes);
    assertBudget("extractPackageTo(5051 entries)", extractMs, 4000);
  });
});
