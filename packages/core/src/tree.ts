import type { TreeNode } from "./types.js";

interface TreeEntry {
  pathname: string;
  isDirectory: boolean;
}

/**
 * Build a sorted tree from package entries. Directories sort before files;
 * names sort naturally (numeric-aware, case-insensitive).
 */
export function buildTree<E extends TreeEntry>(entries: E[]): TreeNode<E> {
  const root: TreeNode<E> = { name: "", path: "", type: "dir", children: [] };
  for (const entry of entries) {
    const segments = entry.pathname.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0) {
      continue;
    }
    let node = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const segment = segments[i];
      if (segment !== undefined) {
        node = childDir(node, segment);
      }
    }
    const leafName = segments[segments.length - 1] ?? entry.pathname;
    if (entry.isDirectory) {
      claimDirectory(node, leafName, entry);
    } else {
      const file: TreeNode<E> = {
        name: leafName,
        path: entry.pathname,
        type: "file",
        entry,
      };
      appendChild(node, file);
    }
  }
  sortTree(root);
  return root;
}

/**
 * Attach a directory entry to its row. The row is the existing directory
 * when it is still implicit, a fresh one otherwise. Two directory entries
 * can share a pathname (duplicate GUID content): the second entry gets its
 * own sibling row instead of overwriting the first entry.
 */
function claimDirectory<E extends TreeEntry>(parent: TreeNode<E>, name: string, entry: E): void {
  const existing = findDir(parent, name);
  if (existing !== undefined && existing.entry === undefined) {
    existing.entry = entry;
    return;
  }
  const dir = createDir(parent, name);
  dir.entry = entry;
  appendChild(parent, dir);
}

function findDir<E extends TreeEntry>(parent: TreeNode<E>, name: string): TreeNode<E> | undefined {
  return parent.children?.find((child) => child.type === "dir" && child.name === name);
}

function createDir<E extends TreeEntry>(parent: TreeNode<E>, name: string): TreeNode<E> {
  const path = parent.path.length === 0 ? name : `${parent.path}/${name}`;
  return { name, path, type: "dir", children: [] };
}

function childDir<E extends TreeEntry>(parent: TreeNode<E>, name: string): TreeNode<E> {
  const existing = findDir(parent, name);
  if (existing !== undefined) {
    return existing;
  }
  const dir = createDir(parent, name);
  appendChild(parent, dir);
  return dir;
}

function appendChild<E extends TreeEntry>(parent: TreeNode<E>, child: TreeNode<E>): void {
  if (parent.children === undefined) {
    parent.children = [];
  }
  parent.children.push(child);
}

function sortTree<E extends TreeEntry>(node: TreeNode<E>): void {
  const children = node.children;
  if (children === undefined) {
    return;
  }
  children.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "dir" ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
  for (const child of children) {
    sortTree(child);
  }
}
