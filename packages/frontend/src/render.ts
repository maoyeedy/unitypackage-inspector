import type { TreeNode, UnityPackageIndexEntry } from "@upi/core";
import type { DiffCounts, DiffResult, DiffRow } from "./compare.js";
import type { SearchRow, SortDirection, SortKey } from "./find.js";
import { formatBytes, plural } from "./format.js";

/**
 * Pure rendering helpers: package state in, HTML strings out. No DOM, so
 * they are directly unit-testable and trivially portable to the future
 * full-suite UI. The package list and summary panes have moved to Svelte
 * components (PackageList.svelte, SummaryPane.svelte); what remains here
 * feeds the panes still awaiting their migration slices.
 */

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface PackageListItem {
  id: number;
  name: string;
  status: "ready" | "error";
  entries?: number;
  files?: number;
  directories?: number;
  size?: string;
  errorMessage?: string;
}

export const LAZY_TREE_THRESHOLD = 500;
export const DIRECT_CHILD_PAGE_SIZE = 200;

export interface TreeRenderOptions {
  lazy?: boolean;
  pageSize?: number;
}

export interface TreeChildrenRenderOptions {
  lazy?: boolean;
  offset?: number;
  limit?: number;
}

function renderNode(
  node: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
  selectedIndex: number | null,
  lazy: boolean,
  pageSize: number,
  expandDir: boolean,
): string {
  if (node.type === "dir") {
    const index = node.entry === undefined ? undefined : entryIndexes.get(node.entry);
    const button =
      index === undefined ? "" : ` <button type="button" data-select="${index}">Details</button>`;
    const pathAttr = lazy ? ` data-tree-path="${escapeHtml(node.path)}"` : "";
    if (lazy && !expandDir) {
      return `<li><details${pathAttr}><summary><span class="row-name" title="${escapeHtml(node.path)}/">${escapeHtml(node.name)}/</span>${button}</summary><ul data-lazy="true"></ul></details></li>`;
    }
    const childrenHtml = renderTreeChildren(node, entryIndexes, selectedIndex, {
      lazy,
      limit: lazy ? pageSize : undefined,
    });
    return `<li><details open${pathAttr}><summary><span class="row-name" title="${escapeHtml(node.path)}/">${escapeHtml(node.name)}/</span>${button}</summary><ul>${childrenHtml}</ul></details></li>`;
  }
  const entry = node.entry;
  const index = entry === undefined ? undefined : entryIndexes.get(entry);
  if (entry === undefined || index === undefined) {
    return `<li>${escapeHtml(node.name)}</li>`;
  }
  const saveButton =
    entry.size > 0 ? ` <button type="button" data-save="${index}">Save</button>` : "";
  const selectedAttr = index === selectedIndex ? ' data-entry-selected="true"' : "";
  return `<li data-entry-index="${index}"${selectedAttr}><button type="button" data-select="${index}" title="${escapeHtml(entry.pathname)}">${escapeHtml(node.name)}</button> <small>${formatBytes(entry.size)}</small>${saveButton}</li>`;
}

/**
 * Render a slice of a directory node's direct children. When more children
 * remain beyond the slice, appends a "Show more" row carrying the parent
 * path and next offset for incremental hydration.
 */
export function renderTreeChildren(
  node: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
  selectedIndex: number | null = null,
  options?: TreeChildrenRenderOptions,
): string {
  const children = node.children ?? [];
  const offset = options?.offset ?? 0;
  const limit = options?.limit ?? children.length;
  const lazy = options?.lazy ?? false;
  const slice = children.slice(offset, offset + limit);
  const items = slice
    .map((child) => renderNode(child, entryIndexes, selectedIndex, lazy, limit, false))
    .join("");
  const nextOffset = offset + slice.length;
  if (nextOffset >= children.length) {
    return items;
  }
  const remaining = children.length - nextOffset;
  return `${items}<li class="tree-more"><button type="button" data-tree-more="${escapeHtml(node.path)}" data-offset="${nextOffset}">Show more (${remaining} remaining)</button></li>`;
}

export function renderTree(
  root: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
  selectedIndex: number | null = null,
  options?: TreeRenderOptions,
): string {
  const children = root.children ?? [];
  if (children.length === 0) {
    return "<p>The package is empty.</p>";
  }
  const lazy = options?.lazy ?? false;
  const pageSize = options?.pageSize ?? DIRECT_CHILD_PAGE_SIZE;
  if (lazy && children.length === 1 && children[0]?.type === "dir") {
    const first = children[0];
    return `<ul>${renderNode(first, entryIndexes, selectedIndex, true, pageSize, true)}</ul>`;
  }
  const items = renderTreeChildren(root, entryIndexes, selectedIndex, {
    lazy,
    limit: lazy ? pageSize : undefined,
  });
  return `<ul>${items}</ul>`;
}

export function renderEntryDetails(entry: UnityPackageIndexEntry, previewUrl?: string): string {
  // Third tuple slot: an optional class for the value cell. The GUID row is
  // verbatim data and gets the mono face.
  const rows: Array<[string, string, string?]> = [
    ["Path", escapeHtml(entry.pathname)],
    ["Type", entry.isDirectory ? "directory" : "file"],
    ["GUID", escapeHtml(entry.guid), "guid"],
  ];
  if (entry.metaInfo?.importer !== undefined) {
    rows.push(["Importer", escapeHtml(entry.metaInfo.importer)]);
  }
  if (entry.metaInfo?.fileFormatVersion !== undefined) {
    rows.push(["Meta format", escapeHtml(entry.metaInfo.fileFormatVersion)]);
  }
  rows.push(["Size", formatBytes(entry.size)]);
  if (entry.metaInfo?.folderAsset === true) {
    rows.push(["Folder asset", "yes"]);
  }
  const rowsHtml = rows
    .map(
      ([key, value, cellClass]) =>
        `<tr><th scope="row">${key}</th><td${cellClass === undefined ? "" : ` class="${cellClass}"`}>${value}</td></tr>`,
    )
    .join("");
  const previewHtml =
    previewUrl === undefined ? "" : `<p><img src="${previewUrl}" alt="preview" height="128" /></p>`;
  const metaHtml =
    entry.metaText === undefined
      ? ""
      : `<h3>asset.meta</h3><pre>${escapeHtml(entry.metaText)}</pre>`;
  return `<table aria-label="Entry details"><tbody>${rowsHtml}</tbody></table>${previewHtml}${metaHtml}`;
}

/** Idle copy for the always-present details pane: an empty pane invites the
 * action that fills it instead of disappearing and shifting the layout. */
export function renderDetailsIdle(): string {
  return '<p class="pane-empty">Select an entry to see its details.</p>';
}

/* Find -------------------------------------------------------------------- */

export interface ResultsSort {
  key: SortKey;
  direction: SortDirection;
}

const RESULT_COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "package", label: "Package" },
  { key: "path", label: "Path" },
  { key: "type", label: "Type" },
  { key: "size", label: "Size" },
  { key: "importer", label: "Importer" },
];

/** Directories carry no asset bytes: their size cell reads "-", not "0 B". */
function sizeCell(entry: Pick<UnityPackageIndexEntry, "isDirectory" | "size">): string {
  return entry.isDirectory ? "-" : formatBytes(entry.size);
}

/** Count line above the filtered tree. */
export function renderFilterStatus(matched: number, total: number): string {
  return `<p class="pane-line">${matched} of ${total} entries match.</p>`;
}

/** Empty-state line when a query matches nothing. */
export function renderNoMatches(query: string): string {
  return `<p>No matches for "${escapeHtml(query)}".</p>`;
}

/** Count line above the cross-package results table. */
export function renderSearchMatches(matches: number, packages: number): string {
  return `<p class="pane-line">${plural(matches, "match")} across ${plural(packages, "package")}.</p>`;
}

/** The cross-package results table; column headers are sort buttons. */
export function renderSearchResults(rows: SearchRow[], sort: ResultsSort): string {
  const head = RESULT_COLUMNS.map(({ key, label }) => {
    const active = sort.key === key;
    const marker = active ? (sort.direction === "asc" ? " ^" : " v") : "";
    const ariaSort = active
      ? ` aria-sort="${sort.direction === "asc" ? "ascending" : "descending"}"`
      : "";
    return `<th scope="col"${ariaSort}><button type="button" data-sort="${key}">${label}${marker}</button></th>`;
  }).join("");
  const body = rows
    .map((row) => {
      const importer = row.entry.metaInfo?.importer ?? "";
      return [
        "<tr>",
        `<td>${escapeHtml(row.packageName)}</td>`,
        `<td>${escapeHtml(row.entry.pathname)}</td>`,
        `<td>${row.entry.isDirectory ? "directory" : "file"}</td>`,
        `<td>${sizeCell(row.entry)}</td>`,
        `<td>${escapeHtml(importer)}</td>`,
        `<td><button type="button" data-result-select="${row.packageId}:${row.entryIndex}">Details</button></td>`,
        "</tr>",
      ].join("");
    })
    .join("");
  return [
    '<table class="search-results"><caption>Search results</caption>',
    `<thead><tr>${head}<th scope="col"></th></tr></thead>`,
    `<tbody>${body}</tbody>`,
    "</table>",
  ].join("");
}

/* Compare ------------------------------------------------------------------ */

export interface CompareOption {
  id: number;
  name: string;
}

/** The option list for one compare select. The selects themselves are
 * static elements in the pane toolbar slot (index.html); only their options
 * are rendered, so entering compare mode swaps content inside a reserved
 * box instead of adding or removing a toolbar row. */
export function renderCompareOptions(packages: CompareOption[], selectedId: number): string {
  return packages
    .map(
      (pkg) =>
        `<option value="${pkg.id}"${pkg.id === selectedId ? " selected" : ""}>${escapeHtml(pkg.name)}</option>`,
    )
    .join("");
}

/** Count line naming both sides, zeros included. */
export function renderCompareSummary(
  baseName: string,
  otherName: string,
  counts: DiffCounts,
): string {
  const { added, removed, changed, unchanged } = counts;
  return `<p class="pane-line">${escapeHtml(baseName)} vs ${escapeHtml(otherName)}: ${added} added, ${removed} removed, ${changed} changed, ${unchanged} unchanged.</p>`;
}

/** Empty-state line for identical packages. */
export function renderNoDifferences(): string {
  return "<p>No differences.</p>";
}

/** The diff table: status, path, per-side sizes, details on the side that
 * has the entry (the base side for "removed" and "changed"). Status words
 * carry a merge-tool marker glyph so the column scans without color. */
const STATUS_MARKERS: Record<DiffRow["status"], string> = {
  added: "+",
  removed: "-",
  changed: "~",
};

export function renderDiffTable(result: DiffResult, baseId: number, otherId: number): string {
  if (result.rows.length === 0) {
    return renderNoDifferences();
  }
  const body = result.rows
    .map((row) => {
      const isAdded = row.status === "added";
      const sideId = isAdded ? otherId : baseId;
      const sideIndex = isAdded ? row.otherIndex : row.baseIndex;
      const details =
        sideIndex === undefined
          ? "<td></td>"
          : `<td><button type="button" data-result-select="${sideId}:${sideIndex}">Details</button></td>`;
      return [
        "<tr>",
        `<td>${STATUS_MARKERS[row.status]} ${row.status}</td>`,
        `<td>${escapeHtml(row.pathname)}</td>`,
        `<td>${row.base === undefined ? "-" : sizeCell(row.base)}</td>`,
        `<td>${row.other === undefined ? "-" : sizeCell(row.other)}</td>`,
        details,
        "</tr>",
      ].join("");
    })
    .join("");
  return [
    '<table class="diff"><caption>Differences</caption>',
    "<thead><tr>",
    '<th scope="col">Status</th><th scope="col">Path</th><th scope="col">Base</th><th scope="col">Other</th><th scope="col"></th>',
    "</tr></thead>",
    `<tbody>${body}</tbody>`,
    "</table>",
  ].join("");
}
