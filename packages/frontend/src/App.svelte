<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { ExtractOmissions, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
  import { createZipStream, planExtract, toArrayBuffer } from "@upi/core";
  import { version } from "../package.json";
  import { compareSummary } from "./compare.js";
  import CompareView from "./CompareView.svelte";
  import {
    contentView,
    inspectorStartsOpen,
    resolveSelection,
  } from "./controller.js";
  import DetailsPane from "./DetailsPane.svelte";
  import type { DirectoryHandle, ExtractRequest } from "./extract.js";
  import {
    directoryPicker,
    existingPaths,
    extractPackageTo,
    fsAccessTarget,
    planFolderExtract,
  } from "./extract.js";
  import ExtractDialog from "./ExtractDialog.svelte";
  import type { ResultsSort, SortKey } from "./find.js";
  import { formatBytes, plural } from "./format.js";
  import Icon from "./Icon.svelte";
  import Filter from "./kit/Filter.svelte";
  import Menu from "./kit/Menu.svelte";
  import Select from "./kit/Select.svelte";
  import Splitter from "./kit/Splitter.svelte";
  import StatusMessage, { type Status } from "./kit/StatusMessage.svelte";
  import Tabs from "./kit/Tabs.svelte";
  import { panelProps } from "./kit/tabs.js";
  import { loadPackage, taskQueue, type FailureKind } from "./loading.js";
  import PackageList, { type PackageListItem } from "./PackageList.svelte";
  import {
    addPackages,
    bothSides,
    choose,
    comparePair,
    currentPackage as packageShown,
    NO_PACKAGES,
    readyPackages,
    removePackage as withoutPackage,
    restorePackage,
    selectedItem,
    updatePackage,
    type LoadingPackage,
    type PackagesState,
    type ReadyPackage,
    type Removal,
  } from "./packages.js";
  import SearchResults from "./SearchResults.svelte";
  import SummaryPane from "./SummaryPane.svelte";
  import TreePane from "./TreePane.svelte";
  import { zipPackageEntries } from "./zip-entries.js";

  const NARROW = "(max-width: 960px)";
  /** Files read at the same time: a small one need not wait behind a large one. */
  const PARALLEL_LOADS = 3;
  const FAILURE: Record<FailureKind, { title?: string; next?: string; retry: boolean }> = {
    damaged: {
      title: "This package is damaged",
      next: "The file is probably incomplete. Download it again, then choose the new copy.",
      retry: true,
    },
    notunity: {
      title: "Not a Unity package",
      next: "Choose a .unitypackage file that Unity exported.",
      retry: false,
    },
    toobig: { title: "Too large to read", retry: false },
    unreadable: { retry: true },
  };
  // Capability probe, once per page load: browsers without the File System
  // Access API never see the button and use the zip download instead.
  const pickerAvailable = directoryPicker() !== undefined;

  let fileInput: HTMLInputElement;
  let folderInput: HTMLInputElement;
  let addButton = $state<HTMLButtonElement>();
  let toolbarEl = $state<HTMLDivElement>();
  let extractButton = $state<HTMLButtonElement>();
  let actionsEl = $state<HTMLDivElement>();
  const filterToolbar = () => toolbarEl?.querySelector<HTMLInputElement>("input");

  // Domain objects (parsed indexes, identity-keyed maps) stay raw: deep
  // $state would proxy them and break entry identity. The list is replaced on
  // every change, never changed in place.
  let list = $state.raw<PackagesState>(NO_PACKAGES);
  /** Bytes read of each loading file; apart from the list, so progress rebuilds no view. */
  let read = $state.raw<ReadonlyMap<number, number>>(new Map());
  const aborts = new Map<number, AbortController>();
  const queue = taskQueue(PARALLEL_LOADS);
  let nextId = 1;
  /** The entry selected in the tree. */
  let selectedEntryIndex = $state<number | null>(null);
  /** The entry the inspector shows; null shows the selected package. */
  let detailsEntry = $state.raw<UnityPackageIndexEntry | null>(null);
  let resultsSort = $state.raw<ResultsSort>({ key: "path", direction: "asc" });
  let tab = $state("contents");
  let query = $state("");
  let scope = $state("package");
  let activeExtractAbort = $state<AbortController | null>(null);
  let extractRequest = $state.raw<ExtractRequest | null>(null);
  let answerExtract: ((includeProjectSettings: boolean | null) => void) | null = null;
  let addOpen = $state(false);
  let dragDepth = 0;
  /** The status bar's message; empty at rest, and it stays until the next one. */
  let status = $state.raw<Status | null>(null);
  /** The last removal with its Undo, apart so progress cannot replace it. */
  let removed = $state.raw<Status | null>(null);
  let narrow = $state(window.matchMedia(NARROW).matches);
  const INSPECTOR_OPEN = "unpackage:inspector-open";
  let inspectorOpen = $state(inspectorStartsOpen(localStorage.getItem(INSPECTOR_OPEN)));
  let inspectorWidth = $state(
    Number(localStorage.getItem("unpackage:inspector-width")) || (window.matchMedia(NARROW).matches ? 320 : 440),
  );

  // The derived values below keep their identity while another package loads,
  // so the view on screen is not rebuilt.
  let selectedId = $derived(list.selectedId);
  let selected = $derived(selectedItem(list));
  let currentPackage = $derived(packageShown(list));
  let readyCache: ReadyPackage[] = [];
  let loaded = $derived.by(() => {
    const next = readyPackages(list);
    if (next.length !== readyCache.length || next.some((item, i) => item !== readyCache[i])) readyCache = next;
    return readyCache;
  });
  let listEmpty = $derived(list.items.length === 0);

  let compareBase = $derived(comparePair(list)?.base ?? null);
  let compareOther = $derived(comparePair(list)?.other ?? null);
  let compareTargets = $derived(
    bothSides(
      () => compareBase,
      () => compareOther,
    ),
  );

  /** What the main pane shows. A view that cannot be built clears the pane
   * instead of leaving stale data. */
  let content = $derived(
    contentView({
      current: currentPackage,
      query,
      scope: scope === "all" ? "all" : "package",
      compare: tab === "compare" ? compareTargets : null,
      packages:
        scope === "all" && query !== ""
          ? loaded.map((item) => ({ id: item.id, name: item.fileName, entries: item.pkg.entries }))
          : [],
      sort: resultsSort,
    }),
  );
  let view = $derived(content.view);

  $effect(() => {
    if (content.error !== null) {
      setStatus(`Could not build the contents view: ${content.error}`, "err");
    }
  });

  /** The pane's one line about what it shows. */
  let notice = $derived.by(() => {
    if (view.kind === "compare") {
      return compareSummary(view.baseName, view.otherName, view.diff.counts).replace(/\.$/, "");
    }
    if (tab !== "contents") return "";
    if (view.kind === "results") {
      return `${plural(view.rows.length, "match")} across ${plural(view.packageCount, "package")}`;
    }
    return view.kind === "tree" && view.matched !== null
      ? `${view.matched} of ${view.total} entries match`
      : "";
  });

  function percentRead(id: number, size: number): number {
    return size === 0 ? 0 : Math.min(100, Math.floor(((read.get(id) ?? 0) / size) * 100));
  }

  let packageListItems = $derived(
    list.items.map((item): PackageListItem => {
      const row = { id: item.id, name: item.fileName };
      if (item.status === "loading") {
        return { ...row, status: "loading", percent: percentRead(item.id, item.file.size) };
      }
      if (item.status === "failed") {
        return { ...row, status: "error", errorMessage: item.failure.message };
      }
      const { stats } = item.pkg;
      return {
        ...row,
        status: "ready",
        entries: stats.entries,
        files: stats.files,
        directories: stats.directories,
        size: formatBytes(stats.inputBytes ?? 0),
      };
    }),
  );

  function setStatus(text: string, kind?: "ok" | "err"): void {
    status = kind === undefined ? { text, timeout: 0 } : { text, kind, timeout: 0 };
  }

  function entryIndexesFor(pkg: UnityPackageIndex): Map<UnityPackageIndexEntry, number> {
    const entryIndexes = new Map<UnityPackageIndexEntry, number>();
    for (const [index, entry] of pkg.entries.entries()) {
      entryIndexes.set(entry, index);
    }
    return entryIndexes;
  }

  /** Drop the selection before the view changes, so the inspector never
   * shows the previous view's entry. */
  function clearSelection(): void {
    detailsEntry = null;
    selectedEntryIndex = null;
  }

  /**
   * A derived value that nothing reads keeps its last one, which would hold a
   * removed package in memory: call after packages leave the list.
   */
  function dropStale(): void {
    void [selected, currentPackage, loaded, compareTargets];
  }

  /** A package that finishes or comes back does not change the pair on screen. */
  function keepPair(): void {
    if (tab === "compare" && compareTargets !== null) {
      list = { ...list, baseId: compareTargets.base.id, otherId: compareTargets.other.id };
    }
  }

  /** Call before a change; what it returns moves the focus on if the change took its button. */
  function focusHolder(): () => void {
    const held = document.activeElement?.closest("[data-load-screen], [data-start]") != null;
    return () => {
      if (!held) return;
      void tick().then(() => {
        const now = document.activeElement;
        if (now === null || now === document.body) (screenButton() ?? mainContent() ?? switcher())?.focus();
      });
    };
  }

  /** Reads one listed file and puts what came of it in the list. */
  async function readPackage(item: LoadingPackage): Promise<"ready" | "failed" | "canceled"> {
    const abort = new AbortController();
    aborts.set(item.id, abort);
    let shown = 0;
    const outcome = await queue(() =>
      loadPackage(item.file, {
        signal: abort.signal,
        onRead(bytes) {
          // One update per percent is enough for the bar.
          const percent = Math.floor((bytes / item.file.size) * 100);
          if (percent === shown) return;
          shown = percent;
          read = new Map(read).set(item.id, bytes);
        },
      }),
    );
    if (outcome.status === "canceled") return outcome.status;
    aborts.delete(item.id);
    const passFocus = focusHolder();
    keepPair();
    const base = { id: item.id, fileName: item.fileName, file: item.file };
    list = updatePackage(
      list,
      outcome.status === "failed"
        ? { ...base, status: "failed", failure: outcome.failure }
        : {
            ...base,
            status: "ready",
            pkg: outcome.pkg,
            entryIndexes: entryIndexesFor(outcome.pkg),
            source: outcome.source,
          },
    );
    passFocus();
    return outcome.status;
  }

  /** The end of a batch. */
  function reportLoads(results: readonly ("ready" | "failed" | "canceled")[]): void {
    const added = results.filter((result) => result === "ready").length;
    const failed = results.filter((result) => result === "failed").length;
    if (added === 0 && failed === 0) return;
    const parts: string[] = [];
    if (added > 0) parts.push(`loaded ${plural(added, "package")}`);
    if (failed > 0) parts.push(`${plural(failed, "file")} could not be parsed (see list)`);
    setStatus(`Done: ${parts.join(", ")}`, failed > 0 ? "err" : "ok");
  }

  async function handleFiles(files: File[]): Promise<void> {
    if (files.length === 0) {
      return;
    }
    const added = files.map(
      (file): LoadingPackage => ({ id: nextId++, fileName: file.name, file, status: "loading" }),
    );
    const before = selectedId;
    const passFocus = focusHolder();
    list = addPackages(list, added);
    passFocus();
    if (selectedId !== before) clearSelection();
    setStatus(`Parsing ${plural(files.length, "file")}...`);
    reportLoads(await Promise.all(added.map(readPackage)));
  }

  async function retryPackage(id: number): Promise<void> {
    const item = selectedItem(list);
    if (item?.id !== id || item.status !== "failed") return;
    const again: LoadingPackage = { id, fileName: item.fileName, file: item.file, status: "loading" };
    read = new Map(read).set(id, 0);
    list = updatePackage(choose(list, {}), again);
    setStatus(`Parsing ${plural(1, "file")}...`);
    void focusAfter(screenButton);
    reportLoads([await readPackage(again)]);
  }

  function selectPackage(id: number): void {
    const result = resolveSelection(
      list.items.filter((item) => item.status !== "failed"),
      list.items
        .filter((item) => item.status === "failed")
        .map((item) => ({ id: item.id, fileName: item.fileName, message: item.failure.message })),
      id,
    );
    if (result.kind === "ignored") {
      return;
    }
    clearSelection();
    tab = "contents";
    list = choose(list, { selectedId: id });
  }

  /** Cancels a load, which leaves nothing; removes anything else, with Undo. */
  function removePackage(id: number): void {
    const result = withoutPackage(list, id);
    if (result === null) return;
    const { item } = result.removal;
    aborts.get(id)?.abort();
    aborts.delete(id);
    clearSelection();
    list = result.state;
    dropStale();
    if (item.status === "loading") {
      setStatus(`Canceled ${item.fileName}`);
    } else {
      const { removal } = result;
      // An extraction's progress stays where it is.
      if (activeExtractAbort === null) status = null;
      removed = {
        text: `Removed ${item.fileName} from the list`,
        timeout: 8000,
        undo: () => undoRemove(removal),
      };
    }
    // The switcher turns disabled with nothing left to switch to.
    void focusAfter(() => (listEmpty ? startButton() : switcher()));
  }

  function undoRemove(removal: Removal): void {
    const before = selectedId;
    keepPair();
    list = restorePackage(list, removal);
    if (selectedId !== before) clearSelection();
    if (activeExtractAbort === null) setStatus(`Restored ${removal.item.fileName}`, "ok");
    void focusAfter(switcher);
  }

  function clearAll(): void {
    for (const abort of aborts.values()) abort.abort();
    aborts.clear();
    clearSelection();
    list = NO_PACKAGES;
    dropStale();
    removed = null;
    tab = "contents";
    query = "";
    setStatus("Cleared");
    void focusAfter(startButton);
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
    setStatus(`Saved ${anchor.download}`, "ok");
  }

  function downloadBlobParts(parts: BlobPart[], fileName: string): void {
    const url = URL.createObjectURL(new Blob(parts));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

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
  function leftOut(omitted: ExtractOmissions): string {
    const parts: string[] = [];
    if (omitted.skippedUnsafe.length > 0) {
      parts.push(` ${plural(omitted.skippedUnsafe.length, "path")} skipped as unsafe.`);
    }
    if (omitted.skippedUnstorable.length > 0) {
      parts.push(` Could not store ${omitted.skippedUnstorable.join(", ")}.`);
    }
    if (omitted.skippedReplaced.length > 0) {
      parts.push(
        ` Not written, a later entry has the same path: ${omitted.skippedReplaced.join(", ")}.`,
      );
    }
    if (omitted.skippedProjectSettings.length > 0) {
      parts.push(
        ` Left out ${plural(omitted.skippedProjectSettings.length, "project settings file")}.`,
      );
    }
    if (omitted.skippedEditorVersion.length > 0) {
      parts.push(" Left out ProjectVersion.txt: it would change the project's Editor version.");
    }
    if (omitted.skippedMetas.length > 0) {
      parts.push(` Left out the .meta of ${omitted.skippedMetas.join(", ")}: invalid GUID.`);
    }
    if (omitted.oversizedMetas.length > 0) {
      parts.push(` Left out ${omitted.oversizedMetas.join(", ")}: the .meta is too large to read.`);
    }
    if (omitted.outsideProject.length > 0) {
      parts.push(
        ` Outside Assets, Packages and ProjectSettings: ${omitted.outsideProject.join(", ")}.`,
      );
    }
    return parts.join("");
  }

  /**
   * Extract the whole package to a zip: assets with Unity-style .meta sidecars
   * (including folder metas), previews excluded, same defaults as the CLI.
   * The zip streams entry by entry through createZipStream; output chunks land
   * in Blob parts, which the browser can page to disk, so the JS heap never
   * holds the archive. Zip entry order keeps the streaming convention: metas
   * follow the assets.
   */
  async function savePackageAsZip(item: ReadyPackage): Promise<void> {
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
      setStatus("Download canceled");
      return;
    }
    const rules = { includeProjectSettings };
    const plan = planExtract(item.pkg.entries, rules);
    const parts: BlobPart[] = [];
    for await (const chunk of createZipStream(
      zipPackageEntries(item.pkg, item.source, plan, rules),
    )) {
      parts.push(toArrayBuffer(chunk));
    }
    const baseName = item.fileName.replace(/\.unitypackage$/i, "") || "package";
    downloadBlobParts(parts, `${baseName}.zip`);
    setStatus(`Saved ${baseName}.zip.${leftOut(plan)}`, "ok");
  }

  /**
   * Extract the whole package straight to a folder the user picks, assets
   * streaming to disk through the File System Access API -- no in-memory zip,
   * no zip size ceiling. Falls back to nothing here: browsers without the
   * API never see the button and use the zip download instead.
   */
  async function extractToFolder(item: ReadyPackage): Promise<void> {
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
        setStatus("Extraction canceled");
      } else {
        setStatus(
          `Could not open a folder: ${error instanceof Error ? error.message : String(error)}`,
          "err",
        );
      }
      return;
    }
    let includeProjectSettings: boolean | null;
    try {
      includeProjectSettings = await confirmExtract({
        fileName: item.fileName,
        projectSettings: planFolderExtract(item.pkg).skippedProjectSettings,
        existing: await existingPaths(
          root,
          planFolderExtract(item.pkg, { includeProjectSettings: true }).outputPaths,
        ),
        checksExisting: true,
      });
    } catch (error) {
      setStatus(
        `Could not read the folder: ${error instanceof Error ? error.message : String(error)}`,
        "err",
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
    // The extract button is disabled now: hold the focus at the start of its
    // bar, where Cancel is the next stop and Enter cannot cancel by itself.
    void focusAfter(() => actionsEl);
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
      setStatus(
        `Done: extracted ${plural(progress.filesWritten, "file")} and ${plural(progress.metaFilesWritten, "meta sidecar")} (${formatBytes(progress.bytesWritten)}).${leftOut(progress)}`,
        "ok",
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setStatus("Extraction canceled");
      } else {
        setStatus(
          `Extraction failed: ${error instanceof Error ? error.message : String(error)}`,
          "err",
        );
      }
    } finally {
      const held = actionsEl?.contains(document.activeElement) === true;
      activeExtractAbort = null;
      if (held) void focusAfter(() => extractButton);
    }
  }

  function showEntry(entry: UnityPackageIndexEntry | null): void {
    detailsEntry = entry;
    // A new entry opens at the top of the inspector, not at the previous
    // entry's scroll position.
    document.getElementById("inspector-body")?.scrollTo(0, 0);
  }

  /** Sort header click in the results view: the same column toggles
   * direction, a new column starts ascending. */
  function sortResults(key: SortKey): void {
    clearSelection();
    resultsSort =
      key === resultsSort.key
        ? { key, direction: resultsSort.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" };
  }

  function entryOf(packageId: number, entryIndex: number): UnityPackageIndexEntry | undefined {
    return loaded.find((item) => item.id === packageId)?.pkg.entries[entryIndex];
  }

  /** A Details button in the results view: jump to the entry's package and
   * show its details. */
  function openResult(packageId: number, entryIndex: number): void {
    const entry = entryOf(packageId, entryIndex);
    if (entry !== undefined) {
      selectPackage(packageId);
      selectedEntryIndex = entryIndex;
      showEntry(entry);
    }
  }

  function showCompared(packageId: number, entryIndex: number): void {
    list = choose(list, {});
    showEntry(entryOf(packageId, entryIndex) ?? null);
  }

  function selectEntry(index: number | null): void {
    list = choose(list, {});
    selectedEntryIndex = index;
    showEntry(index === null ? null : (currentPackage?.pkg.entries[index] ?? null));
  }

  function selectTab(id: string): void {
    if (id !== tab) clearSelection();
    tab = id;
  }

  function setQuery(value: string): void {
    clearSelection();
    query = value;
  }

  // Controls that disappear or turn disabled under the focus hand it on, so
  // it never falls to the body.
  async function focusAfter(target: () => HTMLElement | null | undefined): Promise<void> {
    await tick();
    target()?.focus();
  }

  const startButton = (): HTMLElement | null => document.querySelector("[data-add-packages]");
  const screenButton = (): HTMLElement | null => document.querySelector("[data-load-screen] button");
  const switcher = (): HTMLElement | null => document.getElementById("package-switcher");

  /** The list on screen, or the filter above a view without one. */
  const mainContent = (): HTMLElement | null | undefined =>
    document.querySelector<HTMLElement>(".u-panel:not([hidden]) .k-list") ?? filterToolbar();

  function backToPackage(): void {
    clearSelection();
    void focusAfter(mainContent);
  }

  function clearFilter(): void {
    setQuery("");
    void focusAfter(filterToolbar);
  }

  function setDragging(active: boolean): void {
    if (active) {
      document.body.dataset.dragging = "on";
    } else {
      delete document.body.dataset.dragging;
    }
  }

  onMount(() => {
    const media = window.matchMedia(NARROW);
    media.addEventListener("change", () => (narrow = media.matches));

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
        setStatus("No .unitypackage files found in that folder");
        return;
      }
      void handleFiles(files);
    });

    // The filter takes Ctrl+F itself. While comparing there is no filter, so
    // Ctrl+F goes to the first compare select, the find-like control there.
    document.addEventListener("keydown", (event) => {
      if (tab === "compare" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        const select = toolbarEl?.querySelector<HTMLButtonElement>("button.k-select");
        if (select) {
          event.preventDefault();
          select.focus();
        }
      }
    });
  });

  function addPicked(value: string): void {
    (value === "files" ? fileInput : folderInput).click();
  }
</script>

<div class="k-app">
  <header class="k-appbar">
    <Icon name="package" />
    <h1 class="k-title">Unpackage</h1>
    <span class="k-meta k-wide">{version}</span>
    <span class="k-sep" aria-hidden="true"></span>
    <button
      bind:this={addButton}
      type="button"
      class="k-btn is-ghost"
      id="add"
      aria-haspopup="menu"
      aria-expanded={addOpen}
      onclick={() => (addOpen = !addOpen)}
      ><Icon name="plus" />Add<span class="k-caret" aria-hidden="true"></span></button
    >
    <Menu
      open={addOpen}
      anchor={addButton}
      label="Add"
      items={[
        { value: "files", label: "Add Packages..." },
        { value: "folder", label: "Add Folder..." },
      ]}
      onpick={addPicked}
      onclose={() => (addOpen = false)}
    />
    <PackageList
      items={packageListItems}
      {selectedId}
      onselect={selectPackage}
      onremove={removePackage}
      onclear={clearAll}
    />
    <input hidden type="file" id="file" multiple accept=".unitypackage,.gz" bind:this={fileInput} />
    <input hidden type="file" id="folder" webkitdirectory={true} multiple bind:this={folderInput} />
  </header>

  <main class="k-workspace">
    <section class="k-pane u-main" aria-label="Package contents">
      <div class="k-panebar">
        <Tabs
          name="main"
          label="Main pane views"
          tabs={[
            { id: "contents", label: "Contents" },
            { id: "compare", label: "Compare" },
          ]}
          selected={tab}
          onselect={selectTab}
        />
      </div>

      <div class="k-toolbar" bind:this={toolbarEl}>
        {#if tab === "contents"}
          <Filter
            main
            value={query}
            onchange={setQuery}
            placeholder="Filter files by path or .meta text (Ctrl+F)"
            disabled={currentPackage === null}
            onleave={() => switcher()?.focus()}
          />
          <Select
            label="Filter scope"
            options={[
              { value: "package", label: "This package" },
              { value: "all", label: "All packages" },
            ]}
            value={scope}
            onchange={(value) => {
              clearSelection();
              scope = value;
            }}
            disabled={currentPackage === null}
          />
        {:else}
          {const options = $derived(loaded.map((item) => ({ value: String(item.id), label: item.fileName })))}
          <div class="u-compare-select">
            <Select
              label="Base package"
              {options}
              value={String(compareTargets?.base.id ?? "")}
              disabled={compareTargets === null}
              onchange={(value) => {
                clearSelection();
                list = choose(list, { baseId: Number(value) });
              }}
            />
          </div>
          <span class="k-note">vs</span>
          <div class="u-compare-select">
            <Select
              label="Compare against"
              {options}
              value={String(compareTargets?.other.id ?? "")}
              disabled={compareTargets === null}
              onchange={(value) => {
                clearSelection();
                list = choose(list, { otherId: Number(value) });
              }}
            />
          </div>
        {/if}
      </div>

      <div class="k-notice"><span class="k-notice-text" title={notice}>{notice}</span></div>

      <div class="k-scroll">
        <div class="u-panel" {...panelProps("main", "contents", tab)}>
          {#if tab !== "contents"}
            <!-- The panel is hidden. -->
          {:else if listEmpty}
            <div class="k-empty" data-start>
              <Icon name="package" />
              <div class="k-title">Open a Unity package</div>
              <div class="k-note">See its files before you import it into your project.</div>
              <div class="k-actions">
                <button type="button" class="k-btn is-primary" data-add-packages onclick={() => fileInput.click()}
                  >Add Packages...</button
                >
              </div>
              <div class="k-note">or drop .unitypackage files anywhere in this window</div>
              <div class="k-note">Files never leave your browser.</div>
            </div>
          {:else if selected?.status === "loading"}
            {const percent = $derived(percentRead(selected.id, selected.file.size))}
            <div class="k-empty" data-load-screen>
              <div class="k-title">Reading package...</div>
              <div
                class="k-progress"
                role="progressbar"
                aria-label="Reading package"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={percent}
              >
                <div style:width="{percent}%"></div>
              </div>
              <div class="k-note k-num">
                <!-- The count has a slot of the widest it can be, so the line stands still. -->
                <span class="u-count"
                  ><span aria-hidden="true">1023.9 MB</span><span>{formatBytes(read.get(selected.id) ?? 0)}</span></span
                >
                of {formatBytes(selected.file.size)} read. You can keep using other packages.
              </div>
              <button type="button" class="k-btn" onclick={() => removePackage(selected.id)}>Cancel</button>
            </div>
          {:else if selected?.status === "failed"}
            {const screen = $derived(FAILURE[selected.failure.kind])}
            <div class="k-empty" data-load-screen>
              <Icon name="x-circle" severity="err" />
              <div class="k-title">{screen.title ?? `Could not read ${selected.fileName}`}</div>
              <div class="k-note k-mono u-reason">{selected.failure.message}</div>
              {#if screen.next}<div class="k-note">{screen.next}</div>{/if}
              <div class="k-actions">
                <button type="button" class="k-btn is-primary" onclick={() => fileInput.click()}
                  >Choose Another File...</button
                >
                {#if screen.retry}
                  <button type="button" class="k-btn" onclick={() => void retryPackage(selected.id)}>Retry</button>
                {/if}
                <button type="button" class="k-btn" onclick={() => removePackage(selected.id)}>Remove from List</button>
              </div>
            </div>
          {:else if view.kind === "results"}
            <!-- Not rebuilt per view, so a sort button keeps the focus. -->
            <SearchResults rows={view.rows} sort={view.sort} onsort={sortResults} onselect={openResult} />
          {:else}
            {#key view}
              {#if view.kind === "tree"}
                {#if (view.root.children ?? []).length === 0}
                  <div class="k-empty"><div class="k-title">The package is empty</div></div>
                {:else}
                  <TreePane {view} selectedIndex={selectedEntryIndex} onselect={selectEntry} />
                {/if}
              {:else if view.kind === "nomatches"}
                <div class="k-empty">
                  <Icon name="magnifying-glass" />
                  <div class="k-title">No files match "{view.query}"</div>
                  <button type="button" class="k-btn" onclick={clearFilter}>Clear Filter</button>
                </div>
              {:else}
                <div class="k-empty">
                  <Icon name="package" />
                  <div class="k-title">No package selected</div>
                  <div class="k-note">Add or drop a .unitypackage to see its contents.</div>
                </div>
              {/if}
            {/key}
          {/if}
        </div>
        <div class="u-panel" {...panelProps("main", "compare", tab)}>
          {#if view.kind === "compare"}
            {#key view}
              <CompareView diff={view.diff} baseId={view.baseId} otherId={view.otherId} onselect={showCompared} />
            {/key}
          {:else}
            <div class="k-empty">
              <Icon name="package" />
              <div class="k-title">Nothing to compare</div>
              <div class="k-note">Load at least two packages to compare.</div>
            </div>
          {/if}
        </div>
      </div>

      <div class="k-actionbar u-actions" role="group" aria-label="Package actions" tabindex="-1" bind:this={actionsEl}>
        <span class="k-spacer"></span>
        {#if activeExtractAbort !== null}
          <button type="button" class="k-btn" id="cancel-extract" onclick={() => activeExtractAbort?.abort()}
            >Cancel</button
          >
        {/if}
        <button
          type="button"
          class={["k-btn", !pickerAvailable && "is-primary"]}
          id="save-zip"
          disabled={currentPackage === null}
          onclick={() => currentPackage && void savePackageAsZip(currentPackage)}>Save as ZIP...</button
        >
        {#if pickerAvailable}
          <button
            type="button"
            class="k-btn is-primary"
            id="extract-folder"
            bind:this={extractButton}
            disabled={currentPackage === null || activeExtractAbort !== null}
            title={activeExtractAbort !== null
              ? "Extraction is already in progress."
              : "Extract every asset to a picked folder."}
            onclick={() => currentPackage && void extractToFolder(currentPackage)}>Extract to Folder...</button
          >
        {/if}
      </div>
    </section>

    {#if inspectorOpen}
      <Splitter
        label="Resize main and inspector panes"
        side="right"
        value={inspectorWidth}
        onchange={(size) => (inspectorWidth = size)}
        min={narrow ? 320 : 340}
        rest={320}
        initial={narrow ? 320 : 440}
        storageKey="unpackage:inspector-width"
      />
      <section class="k-pane u-inspector" aria-label="Inspector" style:width="{inspectorWidth}px">
        <div class="k-panebar">
          <Icon
            name={detailsEntry === null ? "package" : detailsEntry.isDirectory ? "folder" : "file-text"}
          />
          {#if detailsEntry !== null}
            {const name = $derived(detailsEntry.pathname.replace(/\/$/, "").split("/").pop() ?? "")}
            <h2 class="k-title u-grow" title={detailsEntry.pathname}>{name}</h2>
            <button type="button" class="k-btn" onclick={backToPackage}>Package Details</button>
          {:else}
            <h2 class="k-title u-grow" title={selected?.fileName}>
              {currentPackage?.fileName ?? (selected === null ? "Inspector" : "Package Details")}
            </h2>
          {/if}
        </div>
        <div class="k-scroll" id="inspector-body">
          <div class="k-stack">
            {#if detailsEntry !== null}
              {#key detailsEntry}
                <DetailsPane entry={detailsEntry} onsave={(entry) => void saveEntry(entry)} />
              {/key}
            {:else if currentPackage !== null}
              <SummaryPane pkg={currentPackage.pkg} />
            {:else}
              <p class="k-note">
                {selected === null
                  ? "Details of the package or file you select appear here."
                  : selected.status === "loading"
                    ? "Details appear once the package loads."
                    : "No details available."}
              </p>
            {/if}
          </div>
        </div>
      </section>
    {/if}
  </main>

  <footer class="k-statusbar">
    <span>Files never leave your browser</span>
    <StatusMessage message={status} onclear={() => (status = null)} />
    <StatusMessage message={removed} onclear={() => (removed = null)} />
    <button
      type="button"
      class="k-btn is-ghost"
      id="toggle-inspector"
      aria-pressed={inspectorOpen}
      onclick={() => {
        inspectorOpen = !inspectorOpen;
        localStorage.setItem(INSPECTOR_OPEN, String(inspectorOpen));
      }}>Inspector</button
    >
  </footer>
</div>

{#if extractRequest !== null}
  <ExtractDialog request={extractRequest} onclose={(include) => answerExtract?.(include)} />
{/if}
