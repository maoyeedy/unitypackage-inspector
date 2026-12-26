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

/** One row of the contents list: a tree node, or the row that shows more of a long folder. */
export interface RowNode {
  id: string;
  name: string;
  /** Index of the node's entry; absent for a folder without one and for a "more" row. */
  index?: number;
  entry?: UnityPackageIndexEntry;
  /** Present, even empty, on a folder. */
  children?: RowNode[];
  /** Set on the row that stands for the children past the folder's limit. */
  more?: { folder: string; limit: number; remaining: number };
}

/** The limit of a folder's page before anything more was asked for. */
export const DIRECT_CHILD_PAGE_SIZE = 200;

/**
 * The list rows of a tree. A paged tree shows the first children of each
 * folder, up to its limit, and then one "more" row.
 */
export function listNodes(
  root: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: ReadonlyMap<UnityPackageIndexEntry, number>,
  paged: boolean,
  limits: ReadonlyMap<string, number>,
): RowNode[] {
  const walk = (node: TreeNode<UnityPackageIndexEntry>, id: string): RowNode[] => {
    const children = node.children ?? [];
    const keys = siblingKeys(children, entryIndexes);
    const limit = paged ? (limits.get(id) ?? DIRECT_CHILD_PAGE_SIZE) : children.length;
    const rows = children.slice(0, limit).map((child): RowNode => {
      const key = keys.get(child) ?? child.path;
      const row: RowNode = { id: key, name: child.name };
      const index = child.entry === undefined ? undefined : entryIndexes.get(child.entry);
      if (child.entry !== undefined && index !== undefined) {
        row.entry = child.entry;
        row.index = index;
      }
      if (child.type === "dir") {
        row.children = walk(child, key);
      }
      return row;
    });
    const remaining = children.length - rows.length;
    if (remaining > 0) {
      // A path never holds "//", so this id cannot collide with a node's.
      const name = `Show more (${remaining} remaining)`;
      rows.push({ id: `${id}//${limit}`, name, more: { folder: id, limit, remaining } });
    }
    return rows;
  };
  return walk(root, "");
}

/**
 * The folders that start closed. A paged tree opens only a single root
 * folder; any other tree opens everything.
 */
export function closedAtStart(rows: readonly RowNode[], paged: boolean): Set<string> {
  const closed = new Set<string>();
  const walk = (list: readonly RowNode[]): void => {
    for (const row of list) {
      if (row.children !== undefined) {
        closed.add(row.id);
        walk(row.children);
      }
    }
  };
  if (paged) {
    walk(rows);
    const only = rows.length === 1 ? rows[0] : undefined;
    if (only !== undefined) {
      closed.delete(only.id);
    }
  }
  return closed;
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
