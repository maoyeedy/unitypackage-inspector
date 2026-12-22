<script lang="ts">
  import type { UnityPackageIndexEntry } from "@upi/core";
  import { formatBytes } from "./format.js";

  interface Props {
    /** The entry whose details show; null renders the idle invitation. */
    entry: UnityPackageIndexEntry | null;
  }

  let { entry }: Props = $props();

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
    const preview = entry?.preview;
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
    if (entry === null) {
      return [];
    }
    const list: Array<{ key: string; value: string; mono: boolean }> = [
      { key: "Path", value: entry.pathname, mono: false },
      { key: "Type", value: entry.isDirectory ? "directory" : "file", mono: false },
      { key: "GUID", value: entry.guid, mono: true },
    ];
    if (entry.metaInfo?.importer !== undefined) {
      list.push({ key: "Importer", value: entry.metaInfo.importer, mono: false });
    }
    if (entry.metaInfo?.fileFormatVersion !== undefined) {
      list.push({ key: "Meta format", value: entry.metaInfo.fileFormatVersion, mono: false });
    }
    list.push({ key: "Size", value: formatBytes(entry.size), mono: false });
    if (entry.metaInfo?.folderAsset === true) {
      list.push({ key: "Folder asset", value: "yes", mono: false });
    }
    return list;
  });
</script>

{#if entry === null}
  <p class="pane-empty">Select an entry to see its details.</p>
{:else}
  <table aria-label="Entry details">
    <tbody>
      {#each rows as row (row.key)}
        <tr
          ><th scope="row">{row.key}</th><td class={row.mono ? "guid" : undefined}
            >{row.value}</td
          ></tr
        >
      {/each}
    </tbody>
  </table>
  {#if previewUrl !== undefined}
    <p><img src={previewUrl} alt="preview" height="128" /></p>
  {/if}
  {#if entry.metaText !== undefined}
    <h3>asset.meta</h3>
    <pre>{entry.metaText}</pre>
  {/if}
{/if}

<style>
  /* Details pane skin. The table base and the .pane-empty primitive are
     global. */

  h3 {
    margin: 12px 0 0;
    padding: 4px 12px;
    background: var(--toolbar);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.5;
    border-bottom: 1px solid var(--line);
  }

  /* The meta block reads as one unit with its caption strip: flush under
     the strip, inset from the pane edges like a well. */
  pre {
    margin: 0 12px 12px;
    padding: 8px;
    background: var(--well);
    border: 1px solid var(--well-line);
    border-radius: 2px;
    color: var(--ink);
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.5;
    overflow: auto;
    max-height: 360px;
    scrollbar-width: thin;
    scrollbar-color: var(--scroll-thumb) transparent;
  }

  img {
    max-width: 100%;
    height: auto;
    border: 1px solid var(--line-strong);
  }

  /* The GUID value is verbatim data: the one table cell that goes mono. */
  td.guid {
    font-family: var(--mono);
    font-size: 12px;
  }

  /* The preview line sits inset from the pane edges. */
  p:not(.pane-empty) {
    margin: 12px;
  }
</style>
