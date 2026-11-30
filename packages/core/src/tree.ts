import type { TreeNode, UnityPackageEntry } from "./types.js";

/**
 * Build a sorted tree from package entries. Directories sort before files;
 * names sort naturally (numeric-aware, case-insensitive).
 */
export function buildTree(entries: UnityPackageEntry[]): TreeNode {
  const root: TreeNode = { name: "", path: "", type: "dir", children: [] };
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
      childDir(node, leafName).entry = entry;
    } else {
      const file: TreeNode = {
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

function childDir(parent: TreeNode, name: string): TreeNode {
  const existing = parent.children?.find((child) => child.type === "dir" && child.name === name);
  if (existing) {
    return existing;
  }
  const path = parent.path.length === 0 ? name : `${parent.path}/${name}`;
  const dir: TreeNode = { name, path, type: "dir", children: [] };
  appendChild(parent, dir);
  return dir;
}

function appendChild(parent: TreeNode, child: TreeNode): void {
  if (parent.children === undefined) {
    parent.children = [];
  }
  parent.children.push(child);
}

function sortTree(node: TreeNode): void {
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
