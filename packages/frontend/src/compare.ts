import type { UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";

/**
 * Pure comparison of two streamed indexes: which pathnames were added,
 * removed or changed between a base package and the package compared
 * against it. Runs on the index only -- pathname, size, content hash, guid and
 * meta text -- so no archive pass is involved.
 */

export type DiffStatus = "added" | "removed" | "changed";

export interface DiffRow {
  status: DiffStatus;
  /** Pathname; the diff key. */
  pathname: string;
  /** Entry from the base package; absent for "added". */
  base?: UnityPackageIndexEntry;
  /** Index of the base entry inside its package; absent for "added". */
  baseIndex?: number;
  /** Entry from the other package; absent for "removed". */
  other?: UnityPackageIndexEntry;
  /** Index of the other entry inside its package; absent for "removed". */
  otherIndex?: number;
}

export interface DiffCounts {
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
}

export interface DiffResult {
  rows: DiffRow[];
  counts: DiffCounts;
}

interface IndexedEntry {
  entry: UnityPackageIndexEntry;
  index: number;
}

/** Index entries by pathname; when a package repeats a pathname, the last
 * entry wins, matching how the tree renders the duplicate. */
function entriesByPath(entries: UnityPackageIndexEntry[]): Map<string, IndexedEntry> {
  const map = new Map<string, IndexedEntry>();
  for (const [index, entry] of entries.entries()) {
    map.set(entry.pathname, { entry, index });
  }
  return map;
}

/** Same pathname, different size, content, guid or meta. */
function entryDiffers(base: UnityPackageIndexEntry, other: UnityPackageIndexEntry): boolean {
  if (
    base.size !== other.size ||
    base.guid !== other.guid ||
    base.contentHash !== other.contentHash
  ) {
    return true;
  }
  return (
    (base.metaText ?? "") !== (other.metaText ?? "") ||
    base.droppedMetaHash !== other.droppedMetaHash
  );
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** The counts line. */
export function compareSummary(baseName: string, otherName: string, counts: DiffCounts): string {
  return `${baseName} vs ${otherName}: ${counts.added} added, ${counts.removed} removed, ${counts.changed} changed, ${counts.unchanged} unchanged.`;
}

const STATUS_ORDER: Record<DiffStatus, number> = { added: 0, removed: 1, changed: 2 };

/**
 * Diff two package indexes. "Added" means present only in `other`,
 * "removed" only in `base`, "changed" present in both with differing
 * size, content, guid or meta text. Rows group by status (added, removed,
 * changed), each group path-sorted.
 */
export function compareIndexes(base: UnityPackageIndex, other: UnityPackageIndex): DiffResult {
  const baseByPath = entriesByPath(base.entries);
  const otherByPath = entriesByPath(other.entries);
  const rows: DiffRow[] = [];
  const counts: DiffCounts = { added: 0, removed: 0, changed: 0, unchanged: 0 };

  for (const [pathname, base] of baseByPath) {
    const other = otherByPath.get(pathname);
    if (other === undefined) {
      rows.push({ status: "removed", pathname, base: base.entry, baseIndex: base.index });
      counts.removed += 1;
    } else if (entryDiffers(base.entry, other.entry)) {
      rows.push({
        status: "changed",
        pathname,
        base: base.entry,
        baseIndex: base.index,
        other: other.entry,
        otherIndex: other.index,
      });
      counts.changed += 1;
    } else {
      counts.unchanged += 1;
    }
  }

  for (const [pathname, other] of otherByPath) {
    if (!baseByPath.has(pathname)) {
      rows.push({ status: "added", pathname, other: other.entry, otherIndex: other.index });
      counts.added += 1;
    }
  }

  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || compareText(a.pathname, b.pathname),
  );
  return { rows, counts };
}
