<script lang="ts">
  import type { UnityPackageIndexEntry } from "@upi/core";
  import { formatBytes } from "./format.js";
  import { previewMime } from "./preview.js";
  import Preview from "./Preview.svelte";

  interface Props {
    entry: UnityPackageIndexEntry;
    onsave: (entry: UnityPackageIndexEntry) => void;
  }

  let { entry, onsave }: Props = $props();

  let previewType = $derived(previewMime(entry.preview));

  // Third slot: the GUID row is verbatim data and gets the mono face.
  const rows = $derived.by((): Array<{ key: string; value: string; mono: boolean }> => {
    const list: Array<{ key: string; value: string; mono: boolean }> = [
      { key: "Path", value: entry.pathname, mono: false },
      { key: "Type", value: entry.isDirectory ? "folder" : "file", mono: false },
      { key: "GUID", value: entry.guid, mono: true },
    ];
    if (entry.metaInfo?.importer !== undefined) {
      list.push({ key: "Importer", value: entry.metaInfo.importer, mono: false });
    }
    if (entry.metaInfo?.fileFormatVersion !== undefined) {
      list.push({ key: "Meta Format", value: entry.metaInfo.fileFormatVersion, mono: false });
    }
    list.push({ key: "Size", value: formatBytes(entry.size), mono: false });
    if (entry.metaInfo?.folderAsset === true) {
      list.push({ key: "Folder Asset", value: "yes", mono: false });
    }
    return list;
  });

  // Open again for each entry.
  let metaOpen = $derived(entry !== undefined);
</script>

{#if !entry.isDirectory && entry.size > 0}
  <div><button type="button" class="k-btn" id="save-file" onclick={() => onsave(entry)}>Save This File</button></div>
{/if}
<div class="k-section-body">
  {#each rows as row (row.key)}
    <div class="k-prop">
      <span class="k-prop-label">{row.key}</span>
      <div class="k-prop-field"><span class={["k-prop-value", row.mono && "k-mono"]}>{row.value}</span></div>
    </div>
  {/each}
</div>
<!-- Not rebuilt per entry, so the old picture stays until the new one is decoded. -->
{#if entry.preview !== undefined && previewType !== undefined}
  <Preview bytes={entry.preview} mime={previewType} />
{/if}
{#if entry.metaText !== undefined}
  <div class="k-section">
    <div class="k-section-head">
      <button type="button" class="k-section-toggle" aria-expanded={metaOpen} onclick={() => (metaOpen = !metaOpen)}
        ><span class="k-caret" aria-hidden="true"></span>asset.meta</button
      >
    </div>
    <!-- A new element per entry: it starts at its top. -->
    <div class="k-section-body">{#key entry}<pre class="k-well">{entry.metaText}</pre>{/key}</div>
  </div>
{/if}

<style>
  pre {
    max-height: 360px;
    margin: 0;
    overflow: auto;
  }
</style>
