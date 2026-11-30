import type { UnityPackage, UnityPackageEntry } from "@upi/core";
import { parseUnityPackage, toArrayBuffer, UnityPackageError } from "@upi/core";
import { formatBytes, renderEntryDetails, renderSummary, renderTree } from "./render.js";

const statusEl = document.getElementById("status") as HTMLParagraphElement;
const summarySection = document.getElementById("summary") as HTMLElement;
const packageSection = document.getElementById("package") as HTMLElement;
const detailsSection = document.getElementById("details") as HTMLElement;
const treeEl = document.getElementById("tree") as HTMLDivElement;
const detailsBody = document.getElementById("details-body") as HTMLDivElement;
const fileInput = document.getElementById("file") as HTMLInputElement;

let current: UnityPackage | null = null;
let previewUrl: string | null = null;

function setStatus(message: string): void {
  statusEl.textContent = message;
}

function clearPackageView(): void {
  current = null;
  summarySection.hidden = true;
  packageSection.hidden = true;
  detailsSection.hidden = true;
  treeEl.innerHTML = "";
  detailsBody.innerHTML = "";
  if (previewUrl !== null) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
}

async function handleFile(file: File): Promise<void> {
  setStatus(`Parsing ${file.name} (${formatBytes(file.size)})...`);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pkg = await parseUnityPackage(bytes);
    current = pkg;
    summarySection.innerHTML = `<h2>Summary</h2>${renderSummary(file.name, pkg)}`;
    summarySection.hidden = false;
    const entryIndexes = new Map<UnityPackageEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    treeEl.innerHTML = renderTree(pkg.tree, entryIndexes);
    packageSection.hidden = false;
    detailsSection.hidden = true;
    detailsBody.innerHTML = "";
    setStatus(
      `Parsed ${file.name}: ${pkg.stats.entries} entries (${pkg.stats.files} files, ${pkg.stats.directories} directories).`,
    );
  } catch (error) {
    clearPackageView();
    if (error instanceof UnityPackageError) {
      setStatus(`Could not read this package: ${error.message}`);
    } else {
      setStatus(`Unexpected error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function entryAt(index: number): UnityPackageEntry | undefined {
  return current?.entries[index];
}

function previewMime(bytes: Uint8Array): string | undefined {
  // preview.png files can actually hold JPEG bytes in real packages.
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  return undefined;
}

function showDetails(index: number): void {
  const entry = entryAt(index);
  if (entry === undefined) {
    return;
  }
  if (previewUrl !== null) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  if (entry.preview !== undefined) {
    const mime = previewMime(entry.preview);
    const buffer = mime === undefined ? undefined : toArrayBuffer(entry.preview);
    previewUrl = URL.createObjectURL(
      mime === undefined || buffer === undefined
        ? new Blob([])
        : new Blob([buffer], { type: mime }),
    );
  }
  detailsBody.innerHTML = renderEntryDetails(entry, previewUrl ?? undefined);
  detailsSection.hidden = false;
}

function saveEntry(index: number): void {
  const entry = entryAt(index);
  if (entry === undefined || entry.isDirectory || entry.asset.length === 0) {
    return;
  }
  const url = URL.createObjectURL(new Blob([toArrayBuffer(entry.asset)]));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = entry.pathname.split("/").pop() ?? entry.pathname;
  anchor.click();
  URL.revokeObjectURL(url);
}

document.addEventListener("dragover", (event) => {
  event.preventDefault();
});

document.addEventListener("drop", (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files[0];
  if (file !== undefined) {
    void handleFile(file);
  }
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file !== undefined) {
    void handleFile(file);
  }
});

treeEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const selectButton = target.closest<HTMLElement>("[data-select]");
  if (selectButton !== null) {
    const index = Number(selectButton.dataset.select);
    if (Number.isInteger(index)) {
      showDetails(index);
    }
    return;
  }
  const saveButton = target.closest<HTMLElement>("[data-save]");
  if (saveButton !== null) {
    const index = Number(saveButton.dataset.save);
    if (Number.isInteger(index)) {
      saveEntry(index);
    }
  }
});

setStatus("Ready. Drop a .unitypackage file to inspect it.");
