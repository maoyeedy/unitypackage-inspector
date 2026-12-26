import { clampSize } from "./kit/geometry.js";
import type { UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { compareIndexes } from "./compare.js";
import {
  countMatches,
  filterTree,
  normalizeQuery,
  searchRows,
  sortRows,
  type ResultsSort,
  type SearchablePackage,
} from "./find.js";
import { duplicatePathnames, type TreeView } from "./treeview.js";

/** Above this many entries the tree renders lazily: collapsed folders
 * hydrate on expand and long child lists page through Show more. */
export const LAZY_TREE_THRESHOLD = 500;

/** One loaded package as the contents view consumes it. */
export interface ContentPackage {
  id: number;
  fileName: string;
  pkg: UnityPackageIndex;
  entryIndexes: Map<UnityPackageIndexEntry, number>;
}

export interface ContentViewInput {
  /** The selected package, or null when nothing is selected. */
  current: ContentPackage | null;
  /** Raw search field value; normalized inside. */
  query: string;
  scope: "package" | "all";
  /** The compared pair while comparing, else null. */
  compare: { base: ContentPackage; other: ContentPackage } | null;
  /** Every loaded package, for the all-scope search. */
  packages: SearchablePackage[];
  sort: ResultsSort;
}

export interface ContentViewResult {
  /** The contents pane title strip text. */
  title: string;
  view: TreeView;
  /** Set when the view could not be built; the view is then idle. */
  error: string | null;
}

type ComputeView = (input: ContentViewInput) => { title: string; view: TreeView };

function computeContentView(input: ContentViewInput): { title: string; view: TreeView } {
  const current = input.current;
  // Compare does not depend on the selected package, which may still be loading.
  if (input.compare !== null) {
    const { base, other } = input.compare;
    return {
      title: "Compare",
      view: {
        kind: "compare",
        baseName: base.fileName,
        otherName: other.fileName,
        diff: compareIndexes(base.pkg, other.pkg),
        baseId: base.id,
        otherId: other.id,
      },
    };
  }
  if (current === null) {
    return { title: "Contents", view: { kind: "idle" } };
  }
  const query = normalizeQuery(input.query);
  if (query.length === 0) {
    return {
      title: current.fileName,
      view: {
        kind: "tree",
        root: current.pkg.tree,
        entryIndexes: current.entryIndexes,
        lazy: current.pkg.stats.entries > LAZY_TREE_THRESHOLD,
        matched: null,
        total: 0,
        duplicatePaths: duplicatePathnames(current.pkg.entries),
      },
    };
  }
  if (input.scope === "all") {
    const rows = searchRows(input.packages, query);
    if (rows.length === 0) {
      return { title: current.fileName, view: { kind: "nomatches", query: input.query.trim() } };
    }
    const sorted = sortRows(rows, input.sort.key, input.sort.direction);
    const packageCount = new Set(sorted.map((row) => row.packageId)).size;
    return {
      title: current.fileName,
      view: { kind: "results", rows: sorted, sort: input.sort, packageCount },
    };
  }
  const matches = countMatches(current.pkg.entries, query);
  if (matches === 0) {
    return { title: current.fileName, view: { kind: "nomatches", query: input.query.trim() } };
  }
  return {
    title: current.fileName,
    view: {
      kind: "tree",
      root: filterTree(current.pkg.tree, query),
      entryIndexes: current.entryIndexes,
      lazy: matches > LAZY_TREE_THRESHOLD,
      matched: matches,
      total: current.pkg.stats.entries,
      duplicatePaths: duplicatePathnames(current.pkg.entries),
    },
  };
}

/**
 * The contents pane view for the controller state. A view that cannot be
 * built clears the pane to idle and reports the error, so the previously
 * selected package's data never stays on screen. `compute` is the seam the
 * error path is tested through; production always uses the real computation.
 */
export function contentView(
  input: ContentViewInput,
  compute: ComputeView = computeContentView,
): ContentViewResult {
  try {
    const { title, view } = compute(input);
    return { title, view, error: null };
  } catch (error) {
    // A view that cannot be built clears the pane instead of leaving the
    // previously selected package's data on screen.
    return {
      title: "Contents",
      view: { kind: "idle" },
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * The inspector's width in a row of `available` pixels. The asked width is kept apart, so the pane
 * gets it back when the window grows.
 */
export function inspectorShownWidth(asked: number, available: number, narrow: boolean): number {
  // 320 is what the main pane keeps, 8 the splitter.
  return clampSize(asked, available, { min: narrow ? 320 : 340, max: Infinity, rest: 320, bar: 8 });
}

/** Only the user opens or closes the inspector; it is open until they close it. */
export function inspectorStartsOpen(stored: string | null): boolean {
  return stored !== "false";
}
