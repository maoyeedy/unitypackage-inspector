<script lang="ts">
  import type { UnityPackageIndex } from "@upi/core";
  import { directoryPicker } from "./extract.js";
  import { formatBytes } from "./format.js";

  interface Props {
    fileName: string;
    pkg: UnityPackageIndex | null;
    packageId: number;
    extracting: boolean;
    onsavezip: (id: number) => void;
    onextract: (id: number) => void;
    oncancel: () => void;
  }

  let { fileName, pkg, packageId, extracting, onsavezip, onextract, oncancel }: Props = $props();

  // Capability probe, once per page load: browsers without the File System
  // Access API never see the button and use the zip download instead.
  const pickerAvailable = directoryPicker() !== undefined;

  let extractButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let cancelHadFocus = false;

  function handleCancel(): void {
    cancelHadFocus = document.activeElement === cancelButton;
    oncancel();
  }

  // Cancel usually holds focus right after it is clicked; when the busy
  // state clears and Cancel disappears, hand focus to the extract button
  // first so focus never falls to the body.
  $effect(() => {
    if (!extracting && cancelHadFocus) {
      cancelHadFocus = false;
      extractButton?.focus();
    }
  });
</script>

{#if pkg === null}
  <p class="pane-empty">No package selected.</p>
{:else}
  <table aria-label="Package summary">
    <tbody>
      <tr><th scope="row">Package</th><td class="file-name">{fileName}</td></tr>
      <tr>
        <th scope="row">Compressed size</th><td>{formatBytes(pkg.stats.inputBytes ?? 0)}</td>
      </tr>
      <tr>
        <th scope="row">Decompressed size</th><td>{formatBytes(pkg.stats.decompressedBytes)}</td>
      </tr>
      <tr><th scope="row">Entries</th><td>{pkg.stats.entries}</td></tr>
      <tr><th scope="row">Files</th><td>{pkg.stats.files}</td></tr>
      <tr><th scope="row">Directories</th><td>{pkg.stats.directories}</td></tr>
      <tr>
        <th scope="row">Asset bytes</th><td>{formatBytes(pkg.stats.totalAssetBytes)}</td>
      </tr>
      {#if pkg.stats.duplicatePathnames > 0}
        <tr>
          <th scope="row">Duplicate pathnames</th><td>{pkg.stats.duplicatePathnames}</td>
        </tr>
      {/if}
      {#if pkg.stats.nonStandardGuids > 0}
        <tr>
          <th scope="row">Non-standard GUIDs</th><td>{pkg.stats.nonStandardGuids}</td>
        </tr>
      {/if}
    </tbody>
  </table>
  <p>
    <button
      type="button"
      id="save-zip"
      data-save-zip={packageId}
      onclick={() => onsavezip(packageId)}>Save Package As .zip...</button
    >
    {#if pickerAvailable}
      <button
        type="button"
        id="extract-folder"
        data-extract={packageId}
        aria-disabled={extracting ? "true" : undefined}
        aria-busy={extracting ? "true" : undefined}
        title={extracting
          ? "Extraction is already in progress."
          : "Extract every asset to a picked folder."}
        bind:this={extractButton}
        onclick={() => onextract(packageId)}>Extract to Folder...</button
      >
      {#if extracting}
        <button
          type="button"
          id="cancel-extract"
          onclick={handleCancel}
          bind:this={cancelButton}>Cancel</button
        >
      {/if}
    {/if}
  </p>
{/if}

<style>
  /* Summary pane skin: the table and button row sit under the pane's title
     strip; the shared table base and .pane-empty primitive are global. */

  /* The package name clips with an ellipsis in its cell rather than
     wrapping mid-word; the full name is visible in the list and the title
     strip. */
  td.file-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The action row sits inset from the pane edges. */
  p:not(.pane-empty) {
    margin: 12px;
  }
</style>
