import type {
  ByteSource,
  TreeNode,
  UnityPackageIndex,
  UnityPackageIndexEntry,
  ZipStreamEntry,
} from "@upi/core";
import { createZipStream, scanUnityPackage, streamAssets, toArrayBuffer } from "@upi/core";
import { compareIndexes } from "./compare.js";
import type { DirectoryHandle } from "./extract.js";
import { directoryPicker, extractPackageTo, fsAccessTarget } from "./extract.js";
import type { SearchablePackage } from "./find.js";
import {
  countMatches,
  filterTree,
  isSortKey,
  normalizeQuery,
  searchRows,
  sortRows,
} from "./find.js";
import type { PackageListItem, ResultsSort } from "./render.js";
import {
  DIRECT_CHILD_PAGE_SIZE,
  formatBytes,
  LAZY_TREE_THRESHOLD,
  plural,
  renderCompareSelects,
  renderCompareSummary,
  renderDiffTable,
  renderEntryDetails,
  renderFilterStatus,
  renderNoMatches,
  renderPackageList,
  renderPackageSummary,
  renderSearchMatches,
  renderSearchResults,
  renderTree,
  renderTreeChildren,
} from "./render.js";

interface LoadedPackage {
  id: number;
  fileName: string;
  pkg: UnityPackageIndex;
  entryIndexes: Map<UnityPackageIndexEntry, number>;
  /** Re-opens the file's stream; assets are read lazily through it. */
  source: ByteSource;
}

interface FailedPackage {
  id: number;
  fileName: string;
  message: string;
}

const statusEl = document.getElementById("status") as HTMLParagraphElement;
const packageListEl = document.getElementById("package-list") as HTMLUListElement;
const contentTitleEl = document.getElementById("content-title") as HTMLHeadingElement;
const treeEl = document.getElementById("tree") as HTMLDivElement;
const summaryEl = document.getElementById("summary") as HTMLDivElement;
const detailsEl = document.getElementById("details") as HTMLDivElement;
const fileInput = document.getElementById("file") as HTMLInputElement;
const folderInput = document.getElementById("folder") as HTMLInputElement;
const clearButton = document.getElementById("clear") as HTMLButtonElement;
const themeToggle = document.getElementById("theme-toggle") as HTMLButtonElement;
const compareButton = document.getElementById("compare") as HTMLButtonElement;
const addFilesButton = document.getElementById("add-files") as HTMLButtonElement;
const addFolderButton = document.getElementById("add-folder") as HTMLButtonElement;
const searchInput = document.getElementById("search") as HTMLInputElement;
const searchScope = document.getElementById("search-scope") as HTMLSelectElement;
const searchToolbarEl = document.getElementById("tree-toolbar") as HTMLElement;

let loaded: LoadedPackage[] = [];
let failures: FailedPackage[] = [];
let nextId = 1;
let selectedId: number | null = null;
/** The entry whose details pane is open, so tree re-renders keep the marker. */
let selectedEntryIndex: number | null = null;
let previewUrl: string | null = null;
let resultsSort: ResultsSort = { key: "path", direction: "asc" };
/** Compare mode replaces the tree pane with the diff of two packages. */
let compareMode = false;
let compareBaseId: number | null = null;
let compareOtherId: number | null = null;
let currentTreeLazy = false;
let currentEntryIndexes: Map<UnityPackageIndexEntry, number> = new Map();
let treeNodesByPath: Map<string, TreeNode<UnityPackageIndexEntry>> = new Map();
let activeExtractAbort: AbortController | null = null;

function indexTreePaths(
  root: TreeNode<UnityPackageIndexEntry>,
): Map<string, TreeNode<UnityPackageIndexEntry>> {
  const byPath = new Map<string, TreeNode<UnityPackageIndexEntry>>();
  const stack: TreeNode<UnityPackageIndexEntry>[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined || node.type !== "dir") {
      continue;
    }
    byPath.set(node.path, node);
    const children = node.children;
    if (children !== undefined) {
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (child !== undefined && child.type === "dir") {
          stack.push(child);
        }
      }
    }
  }
  return byPath;
}

function setRenderedTree(
  root: TreeNode<UnityPackageIndexEntry>,
  entryIndexes: Map<UnityPackageIndexEntry, number>,
  lazy: boolean,
): void {
  currentTreeLazy = lazy;
  currentEntryIndexes = entryIndexes;
  treeNodesByPath = indexTreePaths(root);
}

function clearRenderedTree(): void {
  currentTreeLazy = false;
  currentEntryIndexes = new Map();
  treeNodesByPath = new Map();
}

function setStatus(message: string): void {
  statusEl.textContent = message;
}

function selectedPackage(): LoadedPackage | null {
  return loaded.find((item) => item.id === selectedId) ?? null;
}

function entryIndexesFor(pkg: UnityPackageIndex): Map<UnityPackageIndexEntry, number> {
  const entryIndexes = new Map<UnityPackageIndexEntry, number>();
  for (const [index, entry] of pkg.entries.entries()) {
    entryIndexes.set(entry, index);
  }
  return entryIndexes;
}

function renderPackageListPane(): void {
  const items: PackageListItem[] = [];
  for (const item of loaded) {
    items.push({
      id: item.id,
      name: item.fileName,
      status: "ready",
      entries: item.pkg.stats.entries,
      files: item.pkg.stats.files,
      directories: item.pkg.stats.directories,
      size: formatBytes(item.pkg.stats.inputBytes ?? 0),
    });
  }
  for (const failure of failures) {
    items.push({
      id: failure.id,
      name: failure.fileName,
      status: "error",
      errorMessage: failure.message,
    });
  }
  packageListEl.innerHTML = renderPackageList(items, selectedId);
}

/**
 * The contents pane: the tree while browsing, the filtered tree or the
 * cross-package results table while searching, and the diff view while
 * comparing. Search and compare run over the streamed index only -- they
 * never read asset bytes.
 */
function renderContent(): void {
  const current = selectedPackage();
  if (current === null) {
    clearRenderedTree();
    contentTitleEl.textContent = "Contents";
    searchToolbarEl.hidden = false;
    treeEl.innerHTML = "<p>Add or drop a .unitypackage to see its contents.</p>";
    summaryEl.innerHTML = "";
    detailsEl.innerHTML = "";
    return;
  }
  if (compareMode && loaded.length < 2) {
    compareMode = false;
  }
  searchToolbarEl.hidden = compareMode;
  if (compareMode) {
    const targets = compareTargets();
    if (targets !== null) {
      clearRenderedTree();
      contentTitleEl.textContent = "Compare";
      const diff = compareIndexes(targets.base.pkg, targets.other.pkg);
      const options = loaded.map((item) => ({ id: item.id, name: item.fileName }));
      treeEl.innerHTML = [
        renderCompareSelects(options, targets.base.id, targets.other.id),
        renderCompareSummary(targets.base.fileName, targets.other.fileName, diff.counts),
        renderDiffTable(diff, targets.base.id, targets.other.id),
      ].join("");
      renderSummaryPane(current);
      detailsEl.innerHTML = "";
      return;
    }
    compareMode = false;
  }
  contentTitleEl.textContent = current.fileName;
  const query = normalizeQuery(searchInput.value);
  if (query.length === 0) {
    const lazy = current.pkg.stats.entries > LAZY_TREE_THRESHOLD;
    setRenderedTree(current.pkg.tree, current.entryIndexes, lazy);
    treeEl.innerHTML = renderTree(current.pkg.tree, current.entryIndexes, selectedEntryIndex, {
      lazy,
    });
  } else if (searchScope.value === "all") {
    clearRenderedTree();
    treeEl.innerHTML = renderAllPackagesResults(query);
  } else {
    const matches = countMatches(current.pkg.entries, query);
    if (matches === 0) {
      clearRenderedTree();
      treeEl.innerHTML = renderNoMatches(searchInput.value.trim());
    } else {
      const filtered = filterTree(current.pkg.tree, query);
      const lazy = matches > LAZY_TREE_THRESHOLD;
      setRenderedTree(filtered, current.entryIndexes, lazy);
      treeEl.innerHTML =
        renderFilterStatus(matches, current.pkg.stats.entries) +
        renderTree(filtered, current.entryIndexes, selectedEntryIndex, { lazy });
    }
  }
  renderSummaryPane(current);
  detailsEl.innerHTML = "";
}

/**
 * The footer summary plus the save actions: the zip download everywhere,
 * "Extract to folder" only where the File System Access API exists.
 */
function renderSummaryPane(current: LoadedPackage): void {
  const pickerAvailable = directoryPicker() !== undefined;
  const extracting = activeExtractAbort !== null;
  const extractButton = !pickerAvailable
    ? ""
    : extracting
      ? ` <button type="button" id="extract-folder" data-extract="${current.id}" disabled>Extract to Folder...</button> <button type="button" id="cancel-extract">Cancel</button>`
      : ` <button type="button" id="extract-folder" data-extract="${current.id}">Extract to Folder...</button>`;
  summaryEl.innerHTML = [
    "<h2>Summary</h2>",
    renderPackageSummary(current.fileName, current.pkg),
    `<p><button type="button" id="save-zip" data-save-zip="${current.id}">Save Package As .zip...</button>${extractButton}</p>`,
  ].join("");
}

/** The two packages the diff compares, falling back to sensible picks when
 * stored ids no longer resolve (packages removed, never set). */
function compareTargets(): { base: LoadedPackage; other: LoadedPackage } | null {
  const base = loaded.find((item) => item.id === compareBaseId) ?? loaded[0];
  if (base === undefined) {
    return null;
  }
  const other =
    loaded.find((item) => item.id === compareOtherId && item.id !== base.id) ??
    loaded.find((item) => item.id !== base.id);
  if (other === undefined) {
    return null;
  }
  return { base, other };
}

function renderAllPackagesResults(query: string): string {
  const packages: SearchablePackage[] = loaded.map((item) => ({
    id: item.id,
    name: item.fileName,
    entries: item.pkg.entries,
  }));
  const rows = searchRows(packages, query);
  if (rows.length === 0) {
    return renderNoMatches(searchInput.value.trim());
  }
  const sorted = sortRows(rows, resultsSort.key, resultsSort.direction);
  const packageCount = new Set(sorted.map((row) => row.packageId)).size;
  return (
    renderSearchMatches(sorted.length, packageCount) + renderSearchResults(sorted, resultsSort)
  );
}

function renderAll(): void {
  renderPackageListPane();
  renderContent();
  syncHeaderButtons();
}

async function handleFiles(files: File[]): Promise<void> {
  if (files.length === 0) {
    return;
  }
  setStatus(`Parsing ${plural(files.length, "file")}...`);
  const addedCount = { value: 0 };
  const failedCount = { value: 0 };
  for (const file of files) {
    try {
      // Source stays live: readAsset()/streamAssets() re-open it per pass.
      const source: ByteSource = { size: file.size, open: () => file.stream() };
      const pkg = await scanUnityPackage(source);
      loaded.push({
        id: nextId,
        fileName: file.name,
        pkg,
        entryIndexes: entryIndexesFor(pkg),
        source,
      });
      if (selectedId === null) {
        selectedId = nextId;
      }
      nextId += 1;
      addedCount.value += 1;
    } catch (error) {
      failures.push({
        id: nextId,
        fileName: file.name,
        message: error instanceof Error ? error.message : String(error),
      });
      nextId += 1;
      failedCount.value += 1;
    }
  }
  renderAll();
  const parts: string[] = [];
  if (addedCount.value > 0) {
    parts.push(`loaded ${plural(addedCount.value, "package")}`);
  }
  if (failedCount.value > 0) {
    parts.push(`${plural(failedCount.value, "file")} could not be parsed (see list)`);
  }
  setStatus(`Done: ${parts.join(", ")}.`);
}

function selectPackage(id: number): void {
  if (loaded.some((item) => item.id === id)) {
    selectedId = id;
    selectedEntryIndex = null;
    compareMode = false;
    renderAll();
  }
}

function removePackage(id: number): void {
  loaded = loaded.filter((item) => item.id !== id);
  failures = failures.filter((item) => item.id !== id);
  if (selectedId === id) {
    selectedId = loaded[0]?.id ?? null;
    selectedEntryIndex = null;
  }
  renderAll();
}

function clearAll(): void {
  if (loaded.length === 0 && failures.length === 0) {
    setStatus("Nothing to clear.");
    return;
  }
  loaded = [];
  failures = [];
  selectedId = null;
  selectedEntryIndex = null;
  renderAll();
  setStatus("Cleared.");
}

async function saveEntry(entry: UnityPackageIndexEntry): Promise<void> {
  if (entry.isDirectory || entry.size === 0) {
    return;
  }
  const bytes = await entry.readAsset();
  const url = URL.createObjectURL(new Blob([toArrayBuffer(bytes)]));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = entry.pathname.split("/").pop() ?? entry.pathname;
  anchor.click();
  URL.revokeObjectURL(url);
  setStatus(`Saved ${anchor.download}.`);
}

function downloadBlobParts(parts: BlobPart[], fileName: string): void {
  const url = URL.createObjectURL(new Blob(parts));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function* bytesOnce(data: Uint8Array): AsyncGenerator<Uint8Array> {
  yield data;
}

/**
 * Extract the whole package to a zip: assets with Unity-style .meta sidecars
 * (including folder metas), previews excluded, same defaults as the CLI.
 * The zip streams entry by entry through createZipStream; output chunks land
 * in Blob parts, which the browser can page to disk, so the JS heap never
 * holds the archive. Zip entry order keeps the streaming convention: metas
 * follow the assets.
 */
async function savePackageAsZip(item: LoadedPackage): Promise<void> {
  const byGuid = new Map<string, UnityPackageIndexEntry>();
  for (const entry of item.pkg.entries) {
    byGuid.set(entry.guid, entry);
  }
  const metaEntries: ZipStreamEntry[] = [];
  for (const entry of item.pkg.entries) {
    if (entry.meta !== undefined) {
      metaEntries.push({
        name: `${entry.pathname}.meta`,
        size: entry.meta.length,
        data: bytesOnce(entry.meta),
      });
    }
  }
  async function* zipEntries(): AsyncGenerator<ZipStreamEntry> {
    for await (const asset of streamAssets(item.source)) {
      const entry = byGuid.get(asset.guid);
      if (entry === undefined || entry.isDirectory) {
        continue;
      }
      yield { name: entry.pathname, size: asset.size, data: asset.content };
    }
    for (const meta of metaEntries) {
      yield meta;
    }
  }
  const parts: BlobPart[] = [];
  for await (const chunk of createZipStream(zipEntries())) {
    parts.push(toArrayBuffer(chunk));
  }
  const baseName = item.fileName.replace(/\.unitypackage$/i, "") || "package";
  downloadBlobParts(parts, `${baseName}.zip`);
  setStatus(`Saved ${baseName}.zip.`);
}

/**
 * Extract the whole package straight to a folder the user picks, assets
 * streaming to disk through the File System Access API -- no in-memory zip,
 * no zip size ceiling. Falls back to nothing here: browsers without the
 * API never see the button and use the zip download instead.
 */
async function extractToFolder(item: LoadedPackage): Promise<void> {
  if (activeExtractAbort !== null) {
    return;
  }
  const picker = directoryPicker();
  if (picker === undefined) {
    return;
  }
  let root: DirectoryHandle;
  try {
    root = await picker({ mode: "readwrite" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      setStatus("Extraction canceled.");
    } else {
      setStatus(
        `Could not open a folder: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return;
  }
  const controller = new AbortController();
  activeExtractAbort = controller;
  const selectedBefore = selectedPackage();
  if (selectedBefore !== null) {
    renderSummaryPane(selectedBefore);
  }
  setStatus(`Extracting ${item.fileName}...`);
  try {
    const progress = await extractPackageTo(item.pkg, item.source, fsAccessTarget(root), {
      signal: controller.signal,
      onProgress(event) {
        setStatus(
          `Extracting ${item.fileName}: ${event.filesWritten} of ${event.totalFiles} files (${formatBytes(event.bytesWritten)}) - ${event.currentPath}`,
        );
      },
    });
    const unsafe =
      progress.skippedUnsafe.length > 0
        ? ` ${plural(progress.skippedUnsafe.length, "path")} skipped as unsafe.`
        : "";
    setStatus(
      `Done: extracted ${plural(progress.filesWritten, "file")} and ${plural(progress.metaFilesWritten, "meta sidecar")} (${formatBytes(progress.bytesWritten)}).${unsafe}`,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      setStatus("Extraction canceled.");
    } else {
      setStatus(`Extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  } finally {
    activeExtractAbort = null;
    const current = selectedPackage();
    if (current !== null) {
      renderSummaryPane(current);
    }
  }
}

function showEntryDetails(entry: UnityPackageIndexEntry, index: number): void {
  selectedEntryIndex = index;
  if (previewUrl !== null) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  let previewBlobUrl: string | undefined;
  if (entry.preview !== undefined) {
    const mime =
      entry.preview[0] === 0x89 && entry.preview[1] === 0x50
        ? "image/png"
        : entry.preview[0] === 0xff && entry.preview[1] === 0xd8
          ? "image/jpeg"
          : undefined;
    if (mime !== undefined) {
      previewUrl = URL.createObjectURL(new Blob([toArrayBuffer(entry.preview)], { type: mime }));
      previewBlobUrl = previewUrl;
    }
  }
  detailsEl.innerHTML = renderEntryDetails(entry, previewBlobUrl);
  markTreeSelection();
}

/** Applies the selection marker in place, without rebuilding the tree (a
 * rebuild would re-open folders the user collapsed). */
function markTreeSelection(): void {
  for (const row of treeEl.querySelectorAll<HTMLElement>("[data-entry-selected]")) {
    row.removeAttribute("data-entry-selected");
  }
  if (selectedEntryIndex !== null) {
    treeEl
      .querySelector(`li[data-entry-index="${selectedEntryIndex}"]`)
      ?.setAttribute("data-entry-selected", "true");
  }
}

/** Header actions carry their availability on the element: the Unity idiom
 * of a 40%-opacity disabled button with a tooltip for why. The click still
 * lands (keyboard reachable), so it answers with the status line. */
function syncHeaderButtons(): void {
  if (compareMode) {
    compareButton.setAttribute("aria-pressed", "true");
    compareButton.removeAttribute("aria-disabled");
  } else if (loaded.length < 2) {
    compareButton.setAttribute("aria-pressed", "false");
    compareButton.setAttribute("aria-disabled", "true");
    compareButton.title = "Load at least two packages to compare.";
  } else {
    compareButton.setAttribute("aria-pressed", "false");
    compareButton.removeAttribute("aria-disabled");
  }
  if (compareMode) {
    compareButton.title = "Leave the compare view.";
  } else if (loaded.length >= 2) {
    compareButton.title = "Compare two loaded packages.";
  }
  const empty = loaded.length === 0 && failures.length === 0;
  if (empty) {
    clearButton.setAttribute("aria-disabled", "true");
    clearButton.title = "Nothing is loaded.";
  } else {
    clearButton.removeAttribute("aria-disabled");
    clearButton.title = "Remove every loaded package.";
  }
}

type Theme = "light" | "dark";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** The label names the theme the button would switch to. */
function syncThemeToggle(): void {
  themeToggle.textContent = currentTheme() === "dark" ? "Light" : "Dark";
}

themeToggle.addEventListener("click", () => {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("upi-theme", next);
  } catch {
    // Storage can be blocked (private mode); the choice still applies now.
  }
  syncThemeToggle();
});

syncThemeToggle();

let dragDepth = 0;

function setDragging(active: boolean): void {
  if (active) {
    document.body.dataset.dragging = "on";
  } else {
    delete document.body.dataset.dragging;
  }
}

document.addEventListener("dragenter", () => {
  dragDepth += 1;
  setDragging(true);
});

document.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    setDragging(false);
  }
});

// Separate listeners, so the existing dragover and drop handlers stay as they
// are: they only reset the depth counter that drives the drag affordance.
document.addEventListener("drop", () => {
  dragDepth = 0;
  setDragging(false);
});

document.addEventListener("dragend", () => {
  dragDepth = 0;
  setDragging(false);
});

document.addEventListener("dragover", (event) => {
  event.preventDefault();
});

document.addEventListener("drop", (event) => {
  event.preventDefault();
  const files = Array.from(event.dataTransfer?.files ?? []);
  void handleFiles(files);
});

fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files ?? []);
  fileInput.value = "";
  void handleFiles(files);
});

folderInput.addEventListener("change", () => {
  const files = Array.from(folderInput.files ?? []).filter((file) =>
    file.name.toLowerCase().endsWith(".unitypackage"),
  );
  folderInput.value = "";
  if (files.length === 0) {
    setStatus("No .unitypackage files found in that folder.");
    return;
  }
  void handleFiles(files);
});

addFilesButton.addEventListener("click", () => {
  fileInput.click();
});

addFolderButton.addEventListener("click", () => {
  folderInput.click();
});

// Unity keyboard flow: Ctrl+F focuses the find bar; Esc reverts the field.
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      return;
    }
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && searchInput.value !== "") {
    searchInput.value = "";
    renderContent();
  }
});

clearButton.addEventListener("click", () => {
  clearAll();
});

compareButton.addEventListener("click", () => {
  if (compareMode) {
    compareMode = false;
    renderAll();
    return;
  }
  if (loaded.length < 2) {
    setStatus("Load at least two packages to compare.");
    return;
  }
  const targets = compareTargets();
  if (targets === null) {
    return;
  }
  compareBaseId = targets.base.id;
  compareOtherId = targets.other.id;
  compareMode = true;
  renderAll();
});

packageListEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const addButton = target.closest<HTMLElement>("[data-add-packages]");
  if (addButton !== null) {
    fileInput.click();
    return;
  }
  const removeButton = target.closest<HTMLElement>("[data-remove-package]");
  if (removeButton !== null) {
    const id = Number(removeButton.dataset.removePackage);
    if (Number.isInteger(id)) {
      removePackage(id);
    }
    return;
  }
  const selectButton = target.closest<HTMLElement>("[data-select-package]");
  if (selectButton !== null) {
    const id = Number(selectButton.dataset.selectPackage);
    if (Number.isInteger(id)) {
      selectPackage(id);
    }
  }
});

treeEl.addEventListener(
  "toggle",
  (event) => {
    const target = event.target;
    if (!(target instanceof HTMLDetailsElement) || !target.open || !currentTreeLazy) {
      return;
    }
    const path = target.dataset.treePath;
    if (path === undefined) {
      return;
    }
    const list = target.querySelector<HTMLUListElement>(":scope > ul[data-lazy]");
    if (list === null) {
      return;
    }
    const node = treeNodesByPath.get(path);
    if (node === undefined) {
      return;
    }
    list.removeAttribute("data-lazy");
    list.innerHTML = renderTreeChildren(node, currentEntryIndexes, selectedEntryIndex, {
      lazy: true,
      limit: DIRECT_CHILD_PAGE_SIZE,
    });
  },
  true,
);

treeEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const moreButton = target.closest<HTMLElement>("[data-tree-more]");
  if (moreButton !== null) {
    const path = moreButton.dataset.treeMore ?? "";
    const offset = Number(moreButton.dataset.offset);
    const node = treeNodesByPath.get(path);
    const moreItem = moreButton.closest("li");
    if (node !== undefined && Number.isInteger(offset) && moreItem !== null) {
      const nextHtml = renderTreeChildren(node, currentEntryIndexes, selectedEntryIndex, {
        lazy: currentTreeLazy,
        offset,
        limit: DIRECT_CHILD_PAGE_SIZE,
      });
      moreItem.insertAdjacentHTML("beforebegin", nextHtml);
      moreItem.remove();
    }
    return;
  }
  const sortButton = target.closest<HTMLElement>("[data-sort]");
  if (sortButton !== null) {
    const key = sortButton.dataset.sort ?? "";
    if (isSortKey(key)) {
      resultsSort =
        key === resultsSort.key
          ? { key, direction: resultsSort.direction === "asc" ? "desc" : "asc" }
          : { key, direction: "asc" };
      renderContent();
    }
    return;
  }
  const resultButton = target.closest<HTMLElement>("[data-result-select]");
  if (resultButton !== null) {
    const [packageIdText, entryIndexText] = (resultButton.dataset.resultSelect ?? "").split(":");
    const packageId = Number(packageIdText);
    const entryIndex = Number(entryIndexText);
    const item = loaded.find((candidate) => candidate.id === packageId);
    const entry = item?.pkg.entries[entryIndex];
    if (item !== undefined && entry !== undefined) {
      selectPackage(packageId);
      showEntryDetails(entry, entryIndex);
      detailsEl.scrollIntoView({ block: "nearest" });
    }
    return;
  }
  const current = selectedPackage();
  if (current === null) {
    return;
  }
  const selectButton = target.closest<HTMLElement>("[data-select]");
  if (selectButton !== null) {
    const index = Number(selectButton.dataset.select);
    const entry = current.pkg.entries[index];
    if (entry !== undefined) {
      showEntryDetails(entry, index);
    }
    return;
  }
  const saveButton = target.closest<HTMLElement>("[data-save]");
  if (saveButton !== null) {
    const index = Number(saveButton.dataset.save);
    const entry = current.pkg.entries[index];
    if (entry !== undefined) {
      void saveEntry(entry);
    }
  }
});

searchInput.addEventListener("input", () => {
  renderContent();
});

searchScope.addEventListener("change", () => {
  renderContent();
});

treeEl.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) {
    return;
  }
  if (target.id === "compare-base") {
    compareBaseId = Number(target.value);
    renderContent();
  } else if (target.id === "compare-other") {
    compareOtherId = Number(target.value);
    renderContent();
  }
});

summaryEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  if (target.closest("#cancel-extract") !== null) {
    activeExtractAbort?.abort();
    return;
  }
  const zipButton = target.closest<HTMLElement>("[data-save-zip]");
  if (zipButton !== null) {
    const id = Number(zipButton.dataset.saveZip);
    const item = loaded.find((candidate) => candidate.id === id);
    if (item !== undefined) {
      void savePackageAsZip(item);
    }
    return;
  }
  const extractButton = target.closest<HTMLElement>("[data-extract]");
  if (extractButton !== null) {
    const id = Number(extractButton.dataset.extract);
    const item = loaded.find((candidate) => candidate.id === id);
    if (item !== undefined) {
      void extractToFolder(item);
    }
  }
});

renderAll();
