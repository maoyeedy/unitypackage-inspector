<script lang="ts">
  import { onMount, tick } from "svelte";
  import type {
    ByteSource,
    ExtractOmissions,
    UnityPackageIndex,
    UnityPackageIndexEntry,
  } from "@upi/core";
  import {
    createZipStream,
    planExtract,
    scanUnityPackage,
    toArrayBuffer,
  } from "@upi/core";
  import { version } from "../package.json";
  import { compareSummary } from "./compare.js";
  import CompareView from "./CompareView.svelte";
  import {
    contentView,
    inspectorChoiceOnSelect,
    inspectorOpens,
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
  import PackageList, { type PackageListItem } from "./PackageList.svelte";
  import SearchResults from "./SearchResults.svelte";
  import SummaryPane from "./SummaryPane.svelte";
  import TreePane from "./TreePane.svelte";
  import { zipPackageEntries } from "./zip-entries.js";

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

  const NARROW = "(max-width: 960px)";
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
  // $state would proxy them and break entry identity. Lists update by
  // reassignment, never by push.
  let loaded = $state.raw<LoadedPackage[]>([]);
  let failures = $state.raw<FailedPackage[]>([]);
  let nextId = 1;
  let selectedId = $state<number | null>(null);
  /** The entry selected in the tree. */
  let selectedEntryIndex = $state<number | null>(null);
  /** The entry the inspector shows; null shows the selected package. */
  let detailsEntry = $state.raw<UnityPackageIndexEntry | null>(null);
  let resultsSort = $state.raw<ResultsSort>({ key: "path", direction: "asc" });
  let tab = $state("contents");
  let query = $state("");
  let scope = $state("package");
  let compareBaseId = $state<number | null>(null);
  let compareOtherId = $state<number | null>(null);
  let activeExtractAbort = $state<AbortController | null>(null);
  let extractRequest = $state.raw<ExtractRequest | null>(null);
  let answerExtract: ((includeProjectSettings: boolean | null) => void) | null = null;
  let addOpen = $state(false);
  let dragDepth = 0;
  /** The status bar's message; empty at rest, and it stays until the next one. */
  let status = $state.raw<Status | null>(null);
  let narrow = $state(window.matchMedia(NARROW).matches);
  /** Null until the user shows or hides the inspector. */
  let inspectorUser = $state<boolean | null>(null);
  let inspectorWidth = $state(window.matchMedia(NARROW).matches ? 320 : 440);

  let currentPackage = $derived(loaded.find((item) => item.id === selectedId) ?? null);
  let listEmpty = $derived(loaded.length === 0 && failures.length === 0);
  // In a narrow window the pane opens with a selection and closes without one.
  let inspectorOpen = $derived(inspectorOpens(inspectorUser, narrow, detailsEntry !== null));

  /** The two packages the diff compares, falling back to sensible picks when
   * stored ids no longer resolve (packages removed, never set). */
  let compareTargets = $derived.by((): { base: LoadedPackage; other: LoadedPackage } | null => {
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
  });

  /** What the main pane shows. A view that cannot be built clears the pane
   * instead of leaving stale data. */
  let content = $derived(
    contentView({
      current: currentPackage,
      query,
      scope: scope === "all" ? "all" : "package",
      compare: tab === "compare" ? compareTargets : null,
      packages: loaded.map((item) => ({
        id: item.id,
        name: item.fileName,
        entries: item.pkg.entries,
      })),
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
    clearSelection();
    const parts: string[] = [];
    if (added.length > 0) {
      parts.push(`loaded ${plural(added.length, "package")}`);
    }
    if (failed.length > 0) {
      parts.push(`${plural(failed.length, "file")} could not be parsed (see list)`);
    }
    setStatus(
      `Done: ${parts.join(", ")}`,
      failed.length > 0 ? "err" : added.length > 0 ? "ok" : undefined,
    );
  }

  function selectPackage(id: number): void {
    const result = resolveSelection(loaded, failures, id);
    if (result.kind === "ignored") {
      return;
    }
    clearSelection();
    tab = "contents";
    if (result.kind === "cleared") {
      // The clicked package failed to load: deselect and say why, so the
      // previously selected package's data does not stay on screen.
      selectedId = null;
      setStatus(`${result.failure.fileName} could not be parsed (see list)`, "err");
      return;
    }
    selectedId = result.id;
  }

  function removePackage(id: number): void {
    clearSelection();
    loaded = loaded.filter((item) => item.id !== id);
    failures = failures.filter((item) => item.id !== id);
    if (selectedId === id) {
      selectedId = loaded[0]?.id ?? null;
    }
    // The switcher turns disabled with nothing left to switch to.
    if (loaded.length === 0 && failures.length === 0) void focusAfter(startButton);
  }

  function clearAll(): void {
    clearSelection();
    loaded = [];
    failures = [];
    selectedId = null;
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
    if (entry !== null) inspectorUser = inspectorChoiceOnSelect(inspectorUser, narrow);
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
    showEntry(entryOf(packageId, entryIndex) ?? null);
  }

  function selectEntry(index: number | null): void {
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
            onleave={() => document.getElementById("package-switcher")?.focus()}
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
                compareBaseId = Number(value);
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
                compareOtherId = Number(value);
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
            <div class="k-empty">
              <Icon name="package" />
              <div class="k-title">Open a Unity package</div>
              <div class="k-note">Files never leave your browser.</div>
              <div class="k-actions">
                <button type="button" class="k-btn is-primary" data-add-packages onclick={() => fileInput.click()}
                  >Add Packages...</button
                >
              </div>
              <div class="k-note">or drop .unitypackage files anywhere in this window</div>
            </div>
          {:else if currentPackage === null && failures.length > 0}
            <div class="k-empty">
              <Icon name="x-circle" severity="err" />
              {#each failures as failure (failure.id)}
                <div class="k-title">Could not read {failure.fileName}</div>
                <div class="k-note u-reason">{failure.message}</div>
              {/each}
              <div class="k-actions">
                <button type="button" class="k-btn is-primary" onclick={() => fileInput.click()}>Add Packages...</button>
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
        storageKey="upi:inspector-width"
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
            <h2 class="k-title u-grow" title={currentPackage?.fileName}>
              {currentPackage?.fileName ?? "Inspector"}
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
              <p class="k-note">Details of the package or file you select appear here.</p>
            {/if}
          </div>
        </div>
      </section>
    {/if}
  </main>

  <footer class="k-statusbar">
    <span>Files never leave your browser</span>
    <StatusMessage message={status} onclear={() => (status = null)} />
    <button
      type="button"
      class="k-btn is-ghost"
      id="toggle-inspector"
      aria-pressed={inspectorOpen}
      onclick={() => (inspectorUser = !inspectorOpen)}>Inspector</button
    >
  </footer>
</div>

{#if extractRequest !== null}
  <ExtractDialog request={extractRequest} onclose={(include) => answerExtract?.(include)} />
{/if}
