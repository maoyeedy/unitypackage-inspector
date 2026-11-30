import type { TreeNode, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";

/**
 * Pure rendering helpers: package state in, HTML strings out. No DOM, so
 * they are directly unit-testable and trivially portable to the future
 * full-suite UI.
 */

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unitIndex]}`;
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

export function renderPackageList(items: PackageListItem[], selectedId: number | null): string {
  if (items.length === 0) {
    return "<p>No packages loaded yet.</p>";
  }
  const listItems = items
    .map((item) => {
      const detail =
        item.status === "ready"
          ? `${item.entries ?? 0} entries (${item.files ?? 0} files, ${item.directories ?? 0} directories), ${item.size ?? "0 B"}`
          : `failed: ${escapeHtml(item.errorMessage ?? "unknown error")}`;
      const selected = item.id === selectedId ? " [selected]" : "";
      const selectedAttr = item.id === selectedId ? ' data-selected="true"' : "";
      return [
        `<li data-package-id="${item.id}" data-status="${item.status}"${selectedAttr}>`,
        `<button type="button" data-select-package="${item.id}">${escapeHtml(item.name)}</button>`,
        ` <button type="button" data-remove-package="${item.id}">remove</button>`,
        `${selected}`,
        `<br /><small>${detail}</small>`,
        `</li>`,
      ].join("");
    })
    .join("");
  return `<ul>${listItems}</ul>`;
}

export function renderPackageSummary(fileName: string, pkg: UnityPackageIndex): string {
  const stats = pkg.stats;
  const rows: Array<[string, string]> = [
    ["Package", escapeHtml(fileName)],
    ["Compressed size", formatBytes(stats.inputBytes ?? 0)],
    ["Decompressed size", formatBytes(stats.decompressedBytes)],
    ["Entries", `${stats.entries} (${stats.files} files, ${stats.directories} directories)`],
    ["Asset bytes", formatBytes(stats.totalAssetBytes)],
  ];
  if (stats.duplicatePathnames > 0) {
    rows.push(["Duplicate pathnames", String(stats.duplicatePathnames)]);
  }
  if (stats.nonStandardGuids > 0) {
    rows.push(["Non-standard GUIDs", String(stats.nonStandardGuids)]);
  }
  const rowsHtml = rows
    .map(([key, value]) => `<tr><th scope="row">${key}</th><td>${value}</td></tr>`)
    .join("");
  return `<table><caption>Package summary</caption><tbody>${rowsHtml}</tbody></table>`;
}

function renderNode(
  node: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
): string {
  if (node.type === "dir") {
    const index = node.entry === undefined ? undefined : entryIndexes.get(node.entry);
    const button =
      index === undefined ? "" : ` <button type="button" data-select="${index}">details</button>`;
    const children = (node.children ?? []).map((child) => renderNode(child, entryIndexes)).join("");
    return `<li><details open><summary>${escapeHtml(node.name)}/${button}</summary><ul>${children}</ul></details></li>`;
  }
  const entry = node.entry;
  const index = entry === undefined ? undefined : entryIndexes.get(entry);
  if (entry === undefined || index === undefined) {
    return `<li>${escapeHtml(node.name)}</li>`;
  }
  const saveButton =
    entry.size > 0 ? ` <button type="button" data-save="${index}">save</button>` : "";
  return `<li>${escapeHtml(node.name)} <small>${formatBytes(entry.size)}</small> <button type="button" data-select="${index}">details</button>${saveButton}</li>`;
}

export function renderTree(
  root: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
): string {
  const children = root.children ?? [];
  if (children.length === 0) {
    return "<p>The package is empty.</p>";
  }
  const items = children.map((child) => renderNode(child, entryIndexes)).join("");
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
  return `<table><caption>Entry details</caption><tbody>${rowsHtml}</tbody></table>${previewHtml}${metaHtml}`;
}
