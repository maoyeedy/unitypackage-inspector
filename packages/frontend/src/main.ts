import type { UnityPackage, UnityPackageEntry, ZipEntryInput } from "@upi/core";
import { createZip, parseUnityPackage, toArrayBuffer } from "@upi/core";
import type { PackageListItem } from "./render.js";
import {
  formatBytes,
  renderEntryDetails,
  renderPackageList,
  renderPackageSummary,
  renderTree,
} from "./render.js";

interface LoadedPackage {
  id: number;
  fileName: string;
  pkg: UnityPackage;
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

let loaded: LoadedPackage[] = [];
let failures: FailedPackage[] = [];
let nextId = 1;
let selectedId: number | null = null;
let previewUrl: string | null = null;

function setStatus(message: string): void {
  statusEl.textContent = message;
}

function selectedPackage(): LoadedPackage | null {
  return loaded.find((item) => item.id === selectedId) ?? null;
}

function entryIndexesFor(pkg: UnityPackage): Map<UnityPackageEntry, number> {
  const entryIndexes = new Map<UnityPackageEntry, number>();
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
      size: formatBytes(item.pkg.stats.inputBytes),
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

function renderContent(): void {
  const current = selectedPackage();
  if (current === null) {
    contentTitleEl.textContent = "Contents";
    treeEl.innerHTML = "<p>Select a package from the list.</p>";
    summaryEl.innerHTML = "";
    detailsEl.innerHTML = "";
    return;
  }
  contentTitleEl.textContent = current.fileName;
  treeEl.innerHTML = renderTree(current.pkg.tree, entryIndexesFor(current.pkg));
  summaryEl.innerHTML = [
    `<h2>Summary</h2>`,
    renderPackageSummary(current.fileName, current.pkg),
    `<p><button type="button" id="save-zip" data-save-zip="${current.id}">Save package as .zip</button></p>`,
  ].join("");
  detailsEl.innerHTML = "";
}

function renderAll(): void {
  renderPackageListPane();
  renderContent();
}

async function handleFiles(files: File[]): Promise<void> {
  if (files.length === 0) {
    return;
  }
  setStatus(`Parsing ${files.length} file(s)...`);
  const addedCount = { value: 0 };
  const failedCount = { value: 0 };
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pkg = await parseUnityPackage(bytes);
      loaded.push({ id: nextId, fileName: file.name, pkg });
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
    parts.push(`loaded ${addedCount.value} package(s)`);
  }
  if (failedCount.value > 0) {
    parts.push(`${failedCount.value} file(s) could not be parsed (see list)`);
  }
  setStatus(`Done: ${parts.join(", ")}.`);
}

function selectPackage(id: number): void {
  if (loaded.some((item) => item.id === id)) {
    selectedId = id;
    renderAll();
  }
}

function removePackage(id: number): void {
  loaded = loaded.filter((item) => item.id !== id);
  failures = failures.filter((item) => item.id !== id);
  if (selectedId === id) {
    selectedId = loaded[0]?.id ?? null;
  }
  renderAll();
}

function clearAll(): void {
  loaded = [];
  failures = [];
  selectedId = null;
  renderAll();
  setStatus("Cleared.");
}

function saveEntry(entry: UnityPackageEntry): void {
  if (entry.isDirectory || entry.asset.length === 0) {
    return;
  }
  const url = URL.createObjectURL(new Blob([toArrayBuffer(entry.asset)]));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = entry.pathname.split("/").pop() ?? entry.pathname;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadBlob(data: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([toArrayBuffer(data)]));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Extract the whole package to a zip: assets with Unity-style .meta sidecars
 * (including folder metas), previews excluded, same defaults as the CLI.
 */
function savePackageAsZip(item: LoadedPackage): void {
  const zipEntries: ZipEntryInput[] = [];
  for (const entry of item.pkg.entries) {
    if (!entry.isDirectory) {
      zipEntries.push({ name: entry.pathname, data: entry.asset });
    }
    if (entry.meta !== undefined) {
      zipEntries.push({ name: `${entry.pathname}.meta`, data: entry.meta });
    }
  }
  const baseName = item.fileName.replace(/\.unitypackage$/i, "") || "package";
  downloadBlob(createZip(zipEntries), `${baseName}.zip`);
}

function showEntryDetails(entry: UnityPackageEntry): void {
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
}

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

clearButton.addEventListener("click", () => {
  clearAll();
});

packageListEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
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

treeEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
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
      showEntryDetails(entry);
    }
    return;
  }
  const saveButton = target.closest<HTMLElement>("[data-save]");
  if (saveButton !== null) {
    const index = Number(saveButton.dataset.save);
    const entry = current.pkg.entries[index];
    if (entry !== undefined) {
      saveEntry(entry);
    }
  }
});

summaryEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const zipButton = target.closest<HTMLElement>("[data-save-zip]");
  if (zipButton === null) {
    return;
  }
  const id = Number(zipButton.dataset.saveZip);
  const item = loaded.find((candidate) => candidate.id === id);
  if (item !== undefined) {
    savePackageAsZip(item);
  }
});

renderAll();
