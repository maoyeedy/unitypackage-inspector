<script lang="ts">
  import { onMount } from "svelte";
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
  import { formatBytes, plural } from "./format.js";
  import type { PackageListItem, ResultsSort } from "./render.js";
  import {
    DIRECT_CHILD_PAGE_SIZE,
    LAZY_TREE_THRESHOLD,
    renderCompareOptions,
    renderCompareSummary,
    renderDetailsIdle,
    renderDiffTable,
    renderEntryDetails,
    renderFilterStatus,
    renderNoMatches,
    renderSearchMatches,
    renderSearchResults,
    renderTree,
    renderTreeChildren,
  } from "./render.js";
  import PackageList from "./PackageList.svelte";
  import SummaryPane from "./SummaryPane.svelte";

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

  type Theme = "light" | "dark";
  type StatusState = "info" | "ok" | "error";

  function currentTheme(): Theme {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }

  // The pre-paint script in index.html owns the initial theme; this state
  // mirrors it so the toggle label stays reactive.
  let theme = $state<Theme>(currentTheme());

  function toggleTheme(): void {
    const next: Theme = theme === "dark" ? "light" : "dark";
    theme = next;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("upi-theme", next);
    } catch {
      // Storage can be blocked (private mode); the choice still applies now.
    }
  }

  // Pane elements, bound after mount. The controller below drives the panes
  // imperatively until their migration slices land.
  let packageListEl: HTMLDivElement;
  let contentTitleEl: HTMLHeadingElement;
  let treeEl: HTMLDivElement;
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
  let selectedEntryIndex: number | null = null;
  let previewUrl: string | null = null;
  let resultsSort: ResultsSort = { key: "path", direction: "asc" };
  /** Compare mode replaces the tree pane with the diff of two packages. */
  let compareMode = $state(false);
  let compareBaseId: number | null = null;
  let compareOtherId: number | null = null;
  let currentTreeLazy = false;
  let currentEntryIndexes: Map<UnityPackageIndexEntry, number> = new Map();
  let treeNodesByPath: Map<string, TreeNode<UnityPackageIndexEntry>> = new Map();
  let activeExtractAbort = $state<AbortController | null>(null);
  let compareOptionsKey = "";
  let dragDepth = 0;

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
   * The contents pane: the tree while browsing, the filtered tree or the
   * cross-package results table while searching, and the diff view while
   * comparing. Search and compare run over the streamed index only -- they
   * never read asset bytes. The summary and details panes are always present:
   * idle copy fills them, so no selection ever grows or shrinks the layout.
   */
  function renderContent(): void {
    const current = currentPackage;
    if (current === null) {
      clearRenderedTree();
      compareMode = false;
      contentTitleEl.textContent = "Contents";
      contentTitleEl.title = "Contents";
      treeEl.innerHTML = "<p>Add or drop a .unitypackage to see its contents.</p>";
      clearDetailsPane();
      syncCompareToolbar();
      return;
    }
    if (compareMode && loaded.length < 2) {
      compareMode = false;
    }
    if (compareMode) {
      const targets = compareTargets();
      if (targets !== null) {
        clearRenderedTree();
        contentTitleEl.textContent = "Compare";
        contentTitleEl.title = "Compare";
        const diff = compareIndexes(targets.base.pkg, targets.other.pkg);
        treeEl.innerHTML = [
          renderCompareSummary(targets.base.fileName, targets.other.fileName, diff.counts),
          renderDiffTable(diff, targets.base.id, targets.other.id),
        ].join("");
        clearDetailsPane();
        syncCompareToolbar();
        return;
      }
      compareMode = false;
    }
    contentTitleEl.textContent = current.fileName;
    // The strip ellipsizes long names; the full name rides in the title.
    contentTitleEl.title = current.fileName;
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
    clearDetailsPane();
    syncCompareToolbar();
  }

  /**
   * The pane toolbar is one reserved slot: the find controls and the compare
   * controls swap inside it, so entering or leaving compare mode never adds
   * or removes a row. Options re-render only when the loaded set changes;
   * otherwise the selects keep their nodes (and focus) and only their value
   * is synced.
   */
  function syncCompareToolbar(): void {
    const options = loaded.map((item) => ({ id: item.id, name: item.fileName }));
    const base = loaded.find((item) => item.id === compareBaseId) ?? loaded[0];
    const other =
      loaded.find((item) => item.id === compareOtherId && item.id !== base?.id) ??
      loaded.find((item) => item.id !== base?.id) ??
      base;
    const key = options.map((option) => option.id).join(",");
    if (key !== compareOptionsKey) {
      compareBaseEl.innerHTML = renderCompareOptions(options, base?.id ?? 0);
      compareOtherEl.innerHTML = renderCompareOptions(options, other?.id ?? 0);
      compareOptionsKey = key;
    }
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
    if (loaded.some((item) => item.id === id)) {
      selectedId = id;
      selectedEntryIndex = null;
      compareMode = false;
      renderContent();
    }
  }

  function removePackage(id: number): void {
    loaded = loaded.filter((item) => item.id !== id);
    failures = failures.filter((item) => item.id !== id);
    if (selectedId === id) {
      selectedId = loaded[0]?.id ?? null;
      selectedEntryIndex = null;
    }
    renderContent();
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
    setStatus(`Saved ${baseName}.zip.`, "ok");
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
          "error",
        );
      }
      return;
    }
    const controller = new AbortController();
    // The summary pane reads this reactively: the extract button keeps its
    // node (and focus) while the busy attributes and Cancel toggle.
    activeExtractAbort = controller;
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

  /** Clears the details pane to its idle copy and revokes the previous
   * entry's preview URL. Remove and clear reach this through renderContent,
   * so no blob URL outlives the pane that displayed it. */
  function clearDetailsPane(): void {
    if (previewUrl !== null) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    detailsBodyEl.innerHTML = renderDetailsIdle();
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
    detailsBodyEl.innerHTML = renderEntryDetails(entry, previewBlobUrl);
    // A new entry opens at the top of the details body, not at the previous
    // entry's scroll position.
    detailsBodyEl.scrollTop = 0;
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
      const current = currentPackage;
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
      <button type="button" id="theme-toggle" onclick={toggleTheme}
        >{theme === "dark" ? "Light" : "Dark"}</button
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
        <select id="compare-base" aria-label="Base package" hidden bind:this={compareBaseEl}
        ></select>
        <span id="compare-vs" hidden bind:this={compareVsEl}>vs</span>
        <select id="compare-other" aria-label="Compare against" hidden bind:this={compareOtherEl}
        ></select>
      </div>
      <div id="tree" class="pane-body" bind:this={treeEl}></div>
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
      <div id="details-body" class="pane-body" bind:this={detailsBodyEl}></div>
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
