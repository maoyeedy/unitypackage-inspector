import type { TreeNode, UnityPackageIndexEntry } from "@upi/core";

/**
 * Pure find logic for the explorer: query normalization, tree filtering,
 * cross-package search rows and their sort. Everything runs over the
 * streamed index -- pathname and meta text only -- so searching never
 * triggers an archive pass.
 */

export type SortKey = "package" | "path" | "type" | "size" | "importer";
export type SortDirection = "asc" | "desc";

/** The results table sort state: which column, which direction. */
export interface ResultsSort {
  key: SortKey;
  direction: SortDirection;
}

/** One matching entry, with the package it lives in. */
export interface SearchRow {
  packageId: number;
  packageName: string;
  /** Load order of the package; the stable tiebreaker for sorting. */
  packageIndex: number;
  /** Index of the entry inside its package's entries array. */
  entryIndex: number;
  entry: UnityPackageIndexEntry;
}

/** A package as searchRows() consumes it. */
export interface SearchablePackage {
  id: number;
  name: string;
  entries: UnityPackageIndexEntry[];
}

const SORT_KEYS: readonly SortKey[] = ["package", "path", "type", "size", "importer"];

export function isSortKey(value: string): value is SortKey {
  return (SORT_KEYS as readonly string[]).includes(value);
}

/** Lowercased and trimmed; an empty query means "browse, do not search". */
export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

/** Case-insensitive substring match on the pathname or the meta text. */
export function entryMatches(entry: UnityPackageIndexEntry, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }
  if (entry.pathname.toLowerCase().includes(normalized)) {
    return true;
  }
  return entry.metaText?.toLowerCase().includes(normalized) ?? false;
}

/** How many of a package's entries match the query. */
export function countMatches(entries: UnityPackageIndexEntry[], query: string): number {
  let count = 0;
  for (const entry of entries) {
    if (entryMatches(entry, query)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Prune a tree to the nodes that match or lead to a match. A matching file
 * keeps its ancestor directories; a directory whose own path matches keeps
 * its whole subtree, because every path below it contains its path. The
 * input tree is never mutated; pruned directories are copied, leaves are
 * reused.
 */
export function filterTree(
  root: TreeNode<UnityPackageIndexEntry>,
  query: string,
): TreeNode<UnityPackageIndexEntry> {
  const filtered = filterNode(root, normalizeQuery(query));
  if (filtered === undefined) {
    return { name: root.name, path: root.path, type: "dir", children: [] };
  }
  return filtered;
}

function filterNode(
  node: TreeNode<UnityPackageIndexEntry>,
  query: string,
): TreeNode<UnityPackageIndexEntry> | undefined {
  if (node.path.toLowerCase().includes(query)) {
    return node;
  }
  const metaMatches = node.entry?.metaText?.toLowerCase().includes(query) ?? false;
  if (node.type === "file") {
    return metaMatches ? node : undefined;
  }
  const kept: TreeNode<UnityPackageIndexEntry>[] = [];
  for (const child of node.children ?? []) {
    const keptChild = filterNode(child, query);
    if (keptChild !== undefined) {
      kept.push(keptChild);
    }
  }
  if (metaMatches || kept.length > 0) {
    return { ...node, children: kept };
  }
  return undefined;
}

/** Matching rows across every package, in load order then entry order. */
export function searchRows(packages: SearchablePackage[], query: string): SearchRow[] {
  const rows: SearchRow[] = [];
  for (const [packageIndex, pkg] of packages.entries()) {
    for (const [entryIndex, entry] of pkg.entries.entries()) {
      if (entryMatches(entry, query)) {
        rows.push({
          packageId: pkg.id,
          packageName: pkg.name,
          packageIndex,
          entryIndex,
          entry,
        });
      }
    }
  }
  return rows;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

const COMPARATORS: Record<SortKey, (a: SearchRow, b: SearchRow) => number> = {
  package: (a, b) => compareText(a.packageName, b.packageName),
  path: (a, b) => compareText(a.entry.pathname, b.entry.pathname),
  type: (a, b) =>
    compareText(
      a.entry.isDirectory ? "directory" : "file",
      b.entry.isDirectory ? "directory" : "file",
    ),
  size: (a, b) => a.entry.size - b.entry.size,
  importer: (a, b) =>
    compareText(a.entry.metaInfo?.importer ?? "", b.entry.metaInfo?.importer ?? ""),
};

/** Sort a copy of the rows; equal keys keep their original order. */
export function sortRows(rows: SearchRow[], key: SortKey, direction: SortDirection): SearchRow[] {
  const compare = COMPARATORS[key];
  return [...rows].sort((a, b) => {
    const result = compare(a, b);
    if (result !== 0) {
      return direction === "asc" ? result : -result;
    }
    return a.packageIndex - b.packageIndex || a.entryIndex - b.entryIndex;
  });
}
