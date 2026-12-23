<script lang="ts">
  import { onMount } from "svelte";
  import type {
    ByteSource,
    UnityPackageIndex,
    UnityPackageIndexEntry,
    ZipStreamEntry,
  } from "@upi/core";
  import {
    createZipStream,
    planExtract,
    scanUnityPackage,
    skipsEntry,
    streamAssets,
    toArrayBuffer,
    writesMeta,
  } from "@upi/core";
  import { contentView, resolveSelection } from "./controller.js";
  import type { DirectoryHandle, ExtractRequest } from "./extract.js";
  import { directoryPicker, existingPaths, extractPackageTo, fsAccessTarget } from "./extract.js";
  import ExtractDialog from "./ExtractDialog.svelte";
  import type { ResultsSort, SortKey } from "./find.js";
  import { formatBytes, plural } from "./format.js";
  import DetailsPane from "./DetailsPane.svelte";
  import PackageList, { type PackageListItem } from "./PackageList.svelte";
  import SummaryPane from "./SummaryPane.svelte";
  import TreePane from "./TreePane.svelte";
  import type { TreeView } from "./treeview.js";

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

  type StatusState = "info" | "ok" | "error";

  // Pane elements, bound after mount. The controller drives the shell and
  // the toolbar imperatively; every pane's content is component-rendered.
  let packageListEl: HTMLDivElement;
  let contentTitleEl: HTMLHeadingElement;
  let detailsEl: HTMLDivElement;
  let detailsBodyEl: HTMLDivElement;
  let fileInput: HTMLInputElement;
  let folderInput: HTMLInputElement;
  let addFilesButton: HTMLButtonElement;
  let addFolderButton: HTMLButtonElement;
  let searchInput: HTMLInputElement;
  let searchScope: HTMLSelectElement;
  let searchToolbarEl: HTMLElement;
  let compareBaseEl: HTMLSelectElement;
  let compareOtherEl: HTMLSelectElement;
  let compareVsEl: HTMLElement;

  // Domain objects (parsed indexes, identity-keyed maps) stay raw: deep
  // $state would proxy them and break entry identity. Lists update by
  // reassignment, never by push.
  let loaded = $state.raw<LoadedPackage[]>([]);
  let failures = $state.raw<FailedPackage[]>([]);
  let nextId = 1;
  let selectedId = $state<number | null>(null);
  /** The entry whose details pane is open, so tree re-renders keep the marker. */
  let selectedEntryIndex = $state<number | null>(null);
  /** The entry the details pane shows; null is the idle invitation. Cleared
   * on every renderContent, set again when an entry is opened. */
  let detailsEntry = $state<UnityPackageIndexEntry | null>(null);
  let resultsSort: ResultsSort = { key: "path", direction: "asc" };
  /** Compare mode replaces the tree pane with the diff of two packages. */
  let compareMode = $state(false);
  let compareBaseId: number | null = null;
  let compareOtherId: number | null = null;
  let activeExtractAbort = $state<AbortController | null>(null);
  let dragDepth = 0;

  /** What the contents pane shows; recomputed by renderContent. Raw: deep
   * $state would proxy the tree nodes and the identity-keyed entry index
   * map, breaking entry lookups. */
  let treeView = $state.raw<TreeView>({ kind: "idle" });

  /** The status bar: one fixed-height line, the full message in the title. */
  let status = $state<{ message: string; state: StatusState }>({
    message: "Ready. Drop .unitypackage files anywhere to inspect them.",
    state: "info",
  });

  let currentPackage = $derived(loaded.find((item) => item.id === selectedId) ?? null);

  let packageListItems = $derived.by((): PackageListItem[] => {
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
    return items;
  });

  // Header actions carry their availability on the element: the Unity idiom
  // of a 40%-opacity disabled button with a tooltip for why. The click still
  // lands (keyboard reachable), so it answers with the status line.
  let compareUnavailable = $derived(!compareMode && loaded.length < 2);
  let compareTitle = $derived(
    compareMode
      ? "Leave the compare view."
      : loaded.length >= 2
        ? "Compare two loaded packages."
        : "Load at least two packages to compare.",
  );
  let listEmpty = $derived(loaded.length === 0 && failures.length === 0);

  function setStatus(message: string, state: StatusState = "info"): void {
    // The status bar is one fixed-height line: the full message rides in the
    // title while the line itself ellipsizes, so no message can grow the bar
    // and push the panes. State is word plus color, never color alone.
    status = { message, state };
  }

  function entryIndexesFor(pkg: UnityPackageIndex): Map<UnityPackageIndexEntry, number> {
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    return entryIndexes;
  }

  /**
   * Clear the panes that depend on the selected package -- contents,
   * details and, through the selection, the summary -- before a selection
   * or load changes them. Anything that fails afterwards leaves these idle
   * panes in place, so the previous package's data never stays on screen.
   */
  function clearDependentPanes(): void {
    treeView = { kind: "idle" };
    detailsEntry = null;
    selectedEntryIndex = null;
  }

  /**
   * The contents pane: the tree while browsing, the filtered tree or the
   * cross-package results table while searching, and the diff view while
   * comparing. The view computation is failure-safe: a view that cannot be
   * built clears the pane instead of leaving stale data. The summary and
   * details panes are always present: idle copy fills them, so no selection
   * ever grows or shrinks the layout.
   */
  function renderContent(): void {
    const current = currentPackage;
    if (current === null) {
      compareMode = false;
    }
    if (compareMode && loaded.length < 2) {
      compareMode = false;
    }
    // Clear the details pane first: when the view cannot be built, no pane
    // keeps the previously selected package's data.
    clearDetailsPane();
    const targets = compareMode ? compareTargets() : null;
    if (compareMode && targets === null) {
      compareMode = false;
    }
    const result = contentView({
      current:
        current === null
          ? null
          : {
              id: current.id,
              fileName: current.fileName,
              pkg: current.pkg,
              entryIndexes: current.entryIndexes,
            },
      query: searchInput.value,
      scope: searchScope.value === "all" ? "all" : "package",
      compare:
        targets === null
          ? null
          : {
              base: {
                id: targets.base.id,
                fileName: targets.base.fileName,
                pkg: targets.base.pkg,
                entryIndexes: targets.base.entryIndexes,
              },
              other: {
                id: targets.other.id,
                fileName: targets.other.fileName,
                pkg: targets.other.pkg,
                entryIndexes: targets.other.entryIndexes,
              },
            },
      packages: loaded.map((item) => ({
        id: item.id,
        name: item.fileName,
        entries: item.pkg.entries,
      })),
      sort: resultsSort,
    });
    treeView = result.view;
    contentTitleEl.textContent = result.title;
    // The strip ellipsizes long names; the full name rides in the title.
    contentTitleEl.title = result.title;
    if (result.error !== null) {
      setStatus(`Could not build the contents view: ${result.error}`, "error");
    }
    syncCompareToolbar();
  }

  /**
   * The pane toolbar is one reserved slot: the find controls and the compare
   * controls swap inside it, so entering or leaving compare mode never adds
   * or removes a row. The option lists render reactively from `loaded` (keyed
   * by id, so unchanged sets keep their nodes and focus); only the value and
   * the hidden flags are synced here.
   */
  function syncCompareToolbar(): void {
    const base = loaded.find((item) => item.id === compareBaseId) ?? loaded[0];
    const other =
      loaded.find((item) => item.id === compareOtherId && item.id !== base?.id) ??
      loaded.find((item) => item.id !== base?.id) ??
      base;
    compareBaseEl.value = String(base?.id ?? 0);
    compareOtherEl.value = String(other?.id ?? 0);
    searchInput.hidden = compareMode;
    searchScope.hidden = compareMode;
    compareBaseEl.hidden = !compareMode;
    compareVsEl.hidden = !compareMode;
    compareOtherEl.hidden = !compareMode;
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

  async function handleFiles(files: File[]): Promise<void> {
    if (files.length === 0) {
      return;
    }
    setStatus(`Parsing ${plural(files.length, "file")}...`);
    const added: LoadedPackage[] = [];
    const failed: FailedPackage[] = [];
    for (const file of files) {
      try {
        // Source stays live: readAsset()/streamAssets() re-open it per pass.
        const source: ByteSource = { size: file.size, open: () => file.stream() };
        const pkg = await scanUnityPackage(source);
        added.push({
          id: nextId,
          fileName: file.name,
          pkg,
          entryIndexes: entryIndexesFor(pkg),
          source,
        });
        nextId += 1;
      } catch (error) {
        failed.push({
          id: nextId,
          fileName: file.name,
          message: error instanceof Error ? error.message : String(error),
        });
        nextId += 1;
      }
    }
    // Lists update by reassignment so the raw $state proxies notify.
    loaded = [...loaded, ...added];
    failures = [...failures, ...failed];
    if (selectedId === null && added.length > 0) {
      selectedId = added[0]?.id ?? null;
    }
    renderContent();
    const parts: string[] = [];
    if (added.length > 0) {
      parts.push(`loaded ${plural(added.length, "package")}`);
    }
    if (failed.length > 0) {
      parts.push(`${plural(failed.length, "file")} could not be parsed (see list)`);
    }
    setStatus(
      `Done: ${parts.join(", ")}.`,
      failed.length > 0 ? "error" : added.length > 0 ? "ok" : "info",
    );
  }

  function selectPackage(id: number): void {
    const result = resolveSelection(loaded, failures, id);
    if (result.kind === "ignored") {
      return;
    }
    // Clear the previous package's dependent panes before switching: any
    // failure from here on leaves idle panes, never stale content.
    clearDependentPanes();
    if (result.kind === "cleared") {
      // The clicked package failed to load: deselect and say why, so the
      // previously selected package's data does not stay on screen.
      selectedId = null;
      renderContent();
      setStatus(`${result.failure.fileName} could not be parsed (see list).`, "error");
      return;
    }
    selectedId = result.id;
    compareMode = false;
    renderContent();
  }

  function removePackage(id: number): void {
    clearDependentPanes();
    loaded = loaded.filter((item) => item.id !== id);
    failures = failures.filter((item) => item.id !== id);
    if (selectedId === id) {
      selectedId = loaded[0]?.id ?? null;
    }
    renderContent();
  }

  function clearAll(): void {
    if (loaded.length === 0 && failures.length === 0) {
      setStatus("Nothing to clear.");
      return;
    }
    clearDependentPanes();
    loaded = [];
    failures = [];
    selectedId = null;
    renderContent();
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
    setStatus(`Saved ${anchor.download}.`, "ok");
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

  let extractRequest = $state.raw<ExtractRequest | null>(null);
  let answerExtract: ((includeProjectSettings: boolean | null) => void) | null = null;

  /** Asks about project settings and replaced files; asks nothing when there
   * is nothing to decide. Resolves to null when canceled. */
  async function confirmExtract(request: ExtractRequest): Promise<boolean | null> {
    if (request.projectSettings.length === 0 && request.existing.length === 0) {
      return false;
    }
    const answer = await new Promise<boolean | null>((resolve) => {
      answerExtract = resolve;
      extractRequest = request;
    });
    extractRequest = null;
    answerExtract = null;
    return answer;
  }

  /** What an extraction left out, for the status line. */
  function leftOut(skippedSettings: number, skippedMetas: string[]): string {
    const settings =
      skippedSettings > 0 ? ` Left out ${plural(skippedSettings, "project settings file")}.` : "";
    const metas =
      skippedMetas.length > 0
        ? ` Left out the .meta of ${skippedMetas.join(", ")}: invalid GUID.`
        : "";
    return settings + metas;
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
    if (extractRequest !== null) {
      return;
    }
    const includeProjectSettings = await confirmExtract({
      fileName: item.fileName,
      projectSettings: planExtract(item.pkg.entries).skippedProjectSettings,
      existing: [],
      checksExisting: false,
    });
    if (includeProjectSettings === null) {
      setStatus("Download canceled.");
      return;
    }
    const rules = { includeProjectSettings };
    const plan = planExtract(item.pkg.entries, rules);
    const byGuid = new Map<string, UnityPackageIndexEntry>();
    for (const entry of item.pkg.entries) {
      byGuid.set(entry.guid, entry);
    }
    const metaEntries: ZipStreamEntry[] = [];
    for (const entry of item.pkg.entries) {
      if (entry.meta !== undefined && !skipsEntry(entry, rules) && writesMeta(entry, rules)) {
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
        if (entry === undefined || entry.isDirectory || skipsEntry(entry, rules)) {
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
    setStatus(
      `Saved ${baseName}.zip.${leftOut(plan.skippedProjectSettings.length, plan.skippedMetas)}`,
      "ok",
    );
  }

  /**
   * Extract the whole package straight to a folder the user picks, assets
   * streaming to disk through the File System Access API -- no in-memory zip,
   * no zip size ceiling. Falls back to nothing here: browsers without the
   * API never see the button and use the zip download instead.
   */
  async function extractToFolder(item: LoadedPackage): Promise<void> {
    if (activeExtractAbort !== null || extractRequest !== null) {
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
          "error",
        );
      }
      return;
    }
    let includeProjectSettings: boolean | null;
    try {
      includeProjectSettings = await confirmExtract({
        fileName: item.fileName,
        projectSettings: planExtract(item.pkg.entries).skippedProjectSettings,
        existing: await existingPaths(
          root,
          planExtract(item.pkg.entries, { includeProjectSettings: true }).outputPaths,
        ),
        checksExisting: true,
      });
    } catch (error) {
      setStatus(
        `Could not read the folder: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return;
    }
    if (includeProjectSettings === null) {
      setStatus("Extraction canceled. Nothing was written.");
      return;
    }
    const controller = new AbortController();
    // The summary pane reads this reactively: the extract button keeps its
    // node (and focus) while the busy attributes and Cancel toggle.
    activeExtractAbort = controller;
    setStatus(`Extracting ${item.fileName}...`);
    try {
      const progress = await extractPackageTo(item.pkg, item.source, fsAccessTarget(root), {
        includeProjectSettings,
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
        `Done: extracted ${plural(progress.filesWritten, "file")} and ${plural(progress.metaFilesWritten, "meta sidecar")} (${formatBytes(progress.bytesWritten)}).${unsafe}${leftOut(progress.skippedProjectSettings.length, progress.skippedMetas)}`,
        "ok",
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setStatus("Extraction canceled.");
      } else {
        setStatus(
          `Extraction failed: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      }
    } finally {
      activeExtractAbort = null;
    }
  }

  /** Clears the details pane to its idle copy. The pane component revokes
   * the previous entry's preview URL itself when the entry clears, so no
   * blob URL outlives the pane that displayed it. Remove and clear reach
   * this through renderContent. */
  function clearDetailsPane(): void {
    detailsEntry = null;
  }

  function showEntryDetails(entry: UnityPackageIndexEntry, index: number): void {
    selectedEntryIndex = index;
    detailsEntry = entry;
    // A new entry opens at the top of the details body, not at the previous
    // entry's scroll position.
    detailsBodyEl.scrollTop = 0;
  }

  /** Sort header click in the results view: the same column toggles
   * direction, a new column starts ascending. */
  function sortResults(key: SortKey): void {
    resultsSort =
      key === resultsSort.key
        ? { key, direction: resultsSort.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" };
    renderContent();
  }

  /** A Details button in the results or diff view: jump to the entry's
   * package and open its details. */
  function openResult(packageId: number, entryIndex: number): void {
    const item = loaded.find((candidate) => candidate.id === packageId);
    const entry = item?.pkg.entries[entryIndex];
    if (item !== undefined && entry !== undefined) {
      selectPackage(packageId);
      showEntryDetails(entry, entryIndex);
      detailsEl.scrollIntoView({ block: "nearest" });
    }
  }

  function selectEntry(index: number): void {
    const current = currentPackage;
    const entry = current?.pkg.entries[index];
    if (current !== null && entry !== undefined) {
      showEntryDetails(entry, index);
    }
  }

  function saveEntryByIndex(index: number): void {
    const entry = currentPackage?.pkg.entries[index];
    if (entry !== undefined) {
      void saveEntry(entry);
    }
  }

  function toggleCompare(): void {
    if (compareMode) {
      compareMode = false;
      renderContent();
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
    renderContent();
  }

  function saveZipById(id: number): void {
    const item = loaded.find((candidate) => candidate.id === id);
    if (item !== undefined) {
      void savePackageAsZip(item);
    }
  }

  function extractById(id: number): void {
    const item = loaded.find((candidate) => candidate.id === id);
    if (item !== undefined) {
      void extractToFolder(item);
    }
  }

  function setDragging(active: boolean): void {
    if (active) {
      document.body.dataset.dragging = "on";
    } else {
      delete document.body.dataset.dragging;
    }
  }

  onMount(() => {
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
    // While comparing, the find bar is hidden, so Ctrl+F focuses the compare
    // base select -- the find-like control of that mode.
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
          return;
        }
        event.preventDefault();
        if (compareMode) {
          compareBaseEl.focus();
          return;
        }
        searchInput.focus();
        searchInput.select();
      }
    });

    searchInput.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") {
        return;
      }
      if (searchInput.value !== "") {
        searchInput.value = "";
        renderContent();
        return;
      }
      // Escape on an empty query returns focus to the package list, the
      // Editor's field convention.
      const current =
        packageListEl.querySelector<HTMLElement>("[data-select-package][aria-current='true']") ??
        packageListEl.querySelector<HTMLElement>("[data-select-package]");
      current?.focus();
    });

    searchInput.addEventListener("input", () => {
      renderContent();
    });

    searchScope.addEventListener("change", () => {
      renderContent();
    });

    // The compare selects live in the pane toolbar slot, not in the tree.
    searchToolbarEl.addEventListener("change", (event) => {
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

    renderContent();
  });
</script>

<main>
  <header>
    <h1>Unity Package Inspector</h1>
    <p class="actions">
      <button type="button" id="add-files" bind:this={addFilesButton}>Add Packages...</button>
      <button type="button" id="add-folder" bind:this={addFolderButton}>Add Folder...</button>
      <button
        type="button"
        id="compare"
        aria-pressed={compareMode ? "true" : "false"}
        aria-disabled={compareUnavailable ? "true" : undefined}
        title={compareTitle}
        onclick={toggleCompare}>Compare</button
      >
      <button
        type="button"
        id="clear"
        aria-disabled={listEmpty ? "true" : undefined}
        title={listEmpty ? "Nothing is loaded." : "Remove every loaded package."}
        onclick={clearAll}>Clear All</button
      >
    </p>
    <input hidden type="file" id="file" multiple accept=".unitypackage,.gz" bind:this={fileInput} />
    <input
      hidden
      type="file"
      id="folder"
      webkitdirectory={true}
      multiple
      bind:this={folderInput}
    />
  </header>
  <div id="layout">
    <aside>
      <h2>Packages</h2>
      <div id="package-list" class="pane-body" bind:this={packageListEl}>
        <PackageList
          items={packageListItems}
          selectedId={selectedId}
          onselect={selectPackage}
          onremove={removePackage}
          onadd={() => fileInput.click()}
        />
      </div>
    </aside>
    <section>
      <h2 id="content-title" bind:this={contentTitleEl}>Contents</h2>
      <div id="tree-toolbar" class="pane-toolbar" bind:this={searchToolbarEl}>
        <input
          type="search"
          id="search"
          placeholder="Search files"
          aria-label="Search files"
          bind:this={searchInput}
        />
        <select id="search-scope" aria-label="Search scope" bind:this={searchScope}>
          <option value="package">This package</option>
          <option value="all">All packages</option>
        </select>
        <select id="compare-base" aria-label="Base package" hidden bind:this={compareBaseEl}>
          {#each loaded as item (item.id)}
            <option value={item.id}>{item.fileName}</option>
          {/each}
        </select>
        <span id="compare-vs" hidden bind:this={compareVsEl}>vs</span>
        <select id="compare-other" aria-label="Compare against" hidden bind:this={compareOtherEl}>
          {#each loaded as item (item.id)}
            <option value={item.id}>{item.fileName}</option>
          {/each}
        </select>
      </div>
      <div id="tree" class="pane-body">
        <TreePane
          view={treeView}
          selectedIndex={selectedEntryIndex}
          onselect={selectEntry}
          onsave={saveEntryByIndex}
          onsort={sortResults}
          onresultselect={openResult}
        />
      </div>
    </section>
    <div id="summary">
      <h2>Summary</h2>
      <div id="summary-body" class="pane-body">
        <SummaryPane
          fileName={currentPackage?.fileName ?? ""}
          pkg={currentPackage?.pkg ?? null}
          packageId={currentPackage?.id ?? 0}
          extracting={activeExtractAbort !== null}
          onsavezip={saveZipById}
          onextract={extractById}
          oncancel={() => activeExtractAbort?.abort()}
        />
      </div>
    </div>
    <div id="details" bind:this={detailsEl}>
      <h2>Details</h2>
      <div id="details-body" class="pane-body" bind:this={detailsBodyEl}>
        <DetailsPane entry={detailsEntry} />
      </div>
    </div>
  </div>
  <div id="statusbar">
    <p
      id="status"
      role="status"
      aria-live="polite"
      title={status.message}
      data-state={status.state === "info" ? undefined : status.state}>{status.message}</p
    >
    <p id="privacy">Files never leave your browser.</p>
  </div>
</main>

{#if extractRequest !== null}
  <ExtractDialog request={extractRequest} onclose={(include) => answerExtract?.(include)} />
{/if}

<style>
  /* Global primitives: the element bases every component shares (buttons,
     tables, focus, scrollbars) and the shared pane-line / pane-empty
     utilities. Tokens come from tokens.css; pane skin lives in the scoped
     style blocks of the pane components. State changes paint instantly,
     like the Editor: no color transitions anywhere. */

  :global(*),
  :global(*::before),
  :global(*::after) {
    box-sizing: border-box;
  }

  :global(body) {
    margin: 0;
    background: var(--ground);
    color: var(--ink);
    font-family: var(--font);
    font-size: 13px;
    line-height: 1.5;
  }

  :global(h1),
  :global(h2),
  :global(h3),
  :global(p) {
    margin: 0;
  }

  /* Button labels use Unity's own button text token (--button-ink),
     brighter than --ink in dark, so hover can lift the fill instead of
     darkening it. */
  :global(button) {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    background: var(--raised);
    color: var(--button-ink);
    border: 1px solid var(--control-line);
    border-radius: 2px;
    font-family: var(--font);
    font-size: 12px;
    line-height: 1.5;
    text-align: center;
    cursor: pointer;
  }

  :global(button:hover) {
    background: var(--raised-hover);
  }

  :global(button:active) {
    background: var(--raised-pressed);
  }

  /* Unity's disabled idiom: 40% opacity, still visible, the title carries
     why. These buttons stay clickable so the click can answer in the
     status line; nothing here is ever hidden. */
  :global(button[aria-disabled="true"]) {
    opacity: 0.4;
  }

  /* A checked toolbar button (compare mode active, active sort column). */
  :global(button[aria-pressed="true"]) {
    background: var(--toolbar-checked);
  }

  /* The summary, details, results and diff tables share one base. */
  :global(table) {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  /* Captions render as toolbar strips on the tables that carry their own
     title (search results, differences). The summary and details tables
     name themselves with aria-label instead -- one strip per pane. */
  :global(caption) {
    padding: 4px 12px;
    background: var(--toolbar);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.5;
    text-align: left;
    border-bottom: 1px solid var(--line);
  }

  /* Label column: nowrap keeps every summary and details row single-line. */
  :global(th[scope="row"]) {
    width: 55%;
    padding: 4px 12px;
    color: var(--ink);
    font-size: 12px;
    font-weight: 400;
    text-align: left;
    vertical-align: top;
    white-space: nowrap;
  }

  :global(td) {
    padding: 4px 12px;
    color: var(--ink);
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  :global(tbody tr + tr > th),
  :global(tbody tr + tr > td) {
    border-top: 1px solid var(--row-rule);
  }

  /* Count strips: a left-aligned pane line above the content it describes
     (filter counts, search counts, the compare summary). */
  :global(.pane-line) {
    margin: 0;
    padding: 8px 12px 4px;
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: left;
  }

  /* True empty states and idle panes stay centered, the Editor's idle
     form. Every pane is always present, so an idle pane invites the action
     that fills it instead of disappearing. */
  :global(.pane-empty) {
    margin: 0;
    padding: 24px 12px;
    color: var(--muted);
    font-size: 12px;
    text-align: center;
  }

  :global(:focus-visible) {
    outline: 1px solid var(--focus);
    outline-offset: 1px;
  }

  :global(html) {
    scrollbar-width: thin;
    scrollbar-color: var(--scroll-thumb) transparent;
  }

  :global(::-webkit-scrollbar) {
    width: 10px;
    height: 10px;
  }

  :global(::-webkit-scrollbar-thumb) {
    background: var(--scroll-thumb);
  }

  :global(::-webkit-scrollbar-track) {
    background: transparent;
  }

  /* Shell skin: the header, pane frames, toolbar slot and status bar this
     component renders. */

  h1 {
    font-size: 16px;
    font-weight: 600;
  }

  /* Toolbar strips: pane titlebars. Single line with an ellipsis: a long
     single-word package name in the content title must clip, never widen
     the pane (the full name rides in the strip's title and in the package
     list). */
  h2 {
    padding: 4px 12px;
    background: var(--toolbar);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.5;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 8px 16px;
    background: var(--toolbar);
    border-bottom: 1px solid var(--line);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  header .actions button {
    white-space: nowrap;
  }

  /* One fixed-height strip: the message never wraps, so a one-line state
     and a busy progress state occupy the same box and nothing below moves.
     State is word plus color, never color alone. */
  #statusbar {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 4px 12px;
    background: var(--panel);
    border-top: 1px solid var(--line-strong);
    font-size: 12px;
  }

  #status {
    flex: 1 1 auto;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  #status[data-state="ok"] {
    color: var(--ok);
  }

  #status[data-state="error"] {
    color: var(--error);
  }

  #privacy {
    flex: none;
    color: var(--muted);
    white-space: nowrap;
  }

  /* Every pane is a flex column: a fixed title strip over a scrolling
     body. Panes are always present -- idle copy fills an empty pane, so
     selecting the first entry never grows the footer. */
  aside,
  section,
  #summary,
  #details {
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--line-strong);
  }

  aside > h2,
  section > h2,
  #summary > h2,
  #details > h2 {
    flex: none;
  }

  #package-list {
    padding: 8px 12px;
  }

  #tree {
    padding: 8px 12px;
  }

  .pane-body {
    scrollbar-width: thin;
    scrollbar-color: var(--scroll-thumb) transparent;
  }

  /* The find controls and the compare controls swap inside one reserved
     slot, so entering or leaving compare mode never adds or removes a
     toolbar row. */
  .pane-toolbar {
    padding: 8px 12px;
  }

  .pane-toolbar input,
  .pane-toolbar select {
    min-height: 24px;
    padding: 2px 8px;
    background: var(--raised);
    color: var(--ink);
    border: 1px solid var(--control-line);
    border-radius: 2px;
    font-family: var(--font);
    font-size: 12px;
    line-height: 1.5;
  }

  .pane-toolbar input:hover,
  .pane-toolbar select:hover {
    background: var(--raised-hover);
  }

  /* Selects are capped so a long package name can never widen the toolbar
     row. The full name stays visible in the option list and in the compare
     summary line. */
  .pane-toolbar select {
    appearance: none;
    min-width: 0;
    max-width: min(240px, 40%);
    padding-right: 24px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M0 0l4 5 4-5' fill='none' stroke='%23d2d2d2' stroke-width='1'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 8px center;
    cursor: pointer;
  }

  .pane-toolbar span {
    flex: none;
    align-self: center;
    color: var(--muted);
    font-size: 12px;
  }

  /* Signature move: Editor drag-accepted blue over the panes. The pane
     title strips tint with their pane, so the accepted target reads as one
     surface. */
  :global(body[data-dragging="on"]) #layout > * {
    background-color: color-mix(in srgb, #4c7eff 10%, var(--panel));
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }

  :global(body[data-dragging="on"]) #layout h2 {
    background: color-mix(in srgb, #4c7eff 10%, var(--toolbar));
  }

  /* Tap floors at narrow widths: every control lifts to 26px and the
     primary action (Add Packages) to 44px. */
  @media (max-width: 720px) {
    :global(button) {
      min-height: 26px;
    }

    .pane-toolbar input,
    .pane-toolbar select {
      min-height: 26px;
    }

    #add-files {
      min-height: 44px;
    }
  }
</style>
