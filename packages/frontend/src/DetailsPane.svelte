<script lang="ts">
  import type { UnityPackageIndexEntry } from "@upi/core";
  import { formatBytes } from "./format.js";

  interface Props {
    entry: UnityPackageIndexEntry;
    onsave: (entry: UnityPackageIndexEntry) => void;
  }

  let { entry, onsave }: Props = $props();

  /** Preview bytes sniff to a mime; anything unrecognized gets no image. */
  function previewMime(preview: Uint8Array): string | undefined {
    if (preview[0] === 0x89 && preview[1] === 0x50) {
      return "image/png";
    }
    if (preview[0] === 0xff && preview[1] === 0xd8) {
      return "image/jpeg";
    }
    return undefined;
  }

  // The preview object URL lives and dies with the entry: a new entry or the
  // idle pane revokes the previous URL in the effect cleanup, so no blob URL
  // outlives the pane that displayed it. The copy into a fresh buffer keeps
  // the Blob independent of the parser's byte view.
  let previewUrl = $state<string | undefined>(undefined);
  $effect(() => {
    const preview = entry.preview;
    const mime = preview === undefined ? undefined : previewMime(preview);
    if (preview === undefined || mime === undefined) {
      previewUrl = undefined;
      return;
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(preview).buffer], { type: mime }));
    previewUrl = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  });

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

  let metaOpen = $state(true);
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
{#if previewUrl !== undefined}
  <div class="preview"><img src={previewUrl} alt="preview" height="128" /></div>
{/if}
{#if entry.metaText !== undefined}
  <div class="k-section">
    <div class="k-section-head">
      <button type="button" class="k-section-toggle" aria-expanded={metaOpen} onclick={() => (metaOpen = !metaOpen)}
        ><span class="k-caret" aria-hidden="true"></span>asset.meta</button
      >
    </div>
    <div class="k-section-body"><pre class="k-well">{entry.metaText}</pre></div>
  </div>
{/if}

<style>
  .preview {
    display: flex;
    justify-content: center;
    padding: var(--space-sm);
    border: 1px solid var(--divider);
    border-radius: var(--radius-md);
    background: var(--surface-sunken);
  }

  img {
    max-width: 100%;
    height: auto;
  }

  pre {
    max-height: 360px;
    margin: 0;
    overflow: auto;
  }
</style>
