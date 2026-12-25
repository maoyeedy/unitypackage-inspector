import type { TreeNode, UnityPackageIndexEntry } from "@upi/core";
import { pathKey } from "@upi/core";
import type { DiffResult } from "./compare.js";
import type { ResultsSort, SearchRow } from "./find.js";

/**
 * What the contents pane shows: the tree while browsing, the filtered tree
 * or the cross-package results while searching, the diff while comparing.
 */
export type TreeView =
  | { kind: "idle" }
  | { kind: "nomatches"; query: string }
  | { kind: "results"; rows: SearchRow[]; sort: ResultsSort; packageCount: number }
  | {
      kind: "compare";
      baseName: string;
      otherName: string;
      diff: DiffResult;
      baseId: number;
      otherId: number;
    }
  | {
      kind: "tree";
      root: TreeNode<UnityPackageIndexEntry>;
      entryIndexes: Map<UnityPackageIndexEntry, number>;
      lazy: boolean;
      matched: number | null;
      total: number;
      /** Path keys of pathnames carried by more than one entry; tree rows badge them. */
      duplicatePaths: ReadonlySet<string>;
    };

/**
 * Path keys of the pathnames carried by more than one entry. Duplicates are
 * Windows-style: names differing only in capitalization collide on
 * case-insensitive filesystems and count as duplicates too.
 */
export function duplicatePathnames(entries: readonly { pathname: string }[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const entry of entries) {
    const key = pathKey(entry.pathname);
    if (seen.has(key)) {
      duplicates.add(key);
    }
    seen.add(key);
  }
  return duplicates;
}

/**
 * Unique render keys for one sibling list, for the keyed each blocks. A
 * plain pathname collides when two entries share it (duplicate pathnames),
 * which crashed the tree with each_key_duplicate; a clashing row gets a
 * suffix from its entry index. Siblings without a clash keep their path.
 */
export function siblingKeys<E>(
  children: readonly TreeNode<E>[],
  entryIndexes: ReadonlyMap<E, number>,
): Map<TreeNode<E>, string> {
  const keys = new Map<TreeNode<E>, string>();
  const used = new Set<string>();
  for (const child of children) {
    let key = child.path;
    if (used.has(key)) {
      const index = child.entry === undefined ? undefined : entryIndexes.get(child.entry);
      const base = index === undefined ? child.path : `${child.path}#${index}`;
      key = base;
      let attempt = 1;
      while (used.has(key)) {
        key = `${base}~${attempt}`;
        attempt += 1;
      }
    }
    used.add(key);
    keys.set(child, key);
  }
  return keys;
}
