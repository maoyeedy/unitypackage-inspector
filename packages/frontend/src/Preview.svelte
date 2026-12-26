<script lang="ts">
  import { onDestroy } from "svelte";
  import { previewSwap } from "./preview.js";

  let { bytes, mime }: { bytes: Uint8Array; mime: string } = $props();

  let box: HTMLDivElement;

  // The decoded image itself goes into the box, so no frame shows it half loaded.
  const swap = previewSwap<HTMLImageElement>({
    show(picture) {
      if (picture === "failed") {
        const note = document.createElement("span");
        note.className = "k-note";
        note.textContent = "Preview could not be shown";
        box.replaceChildren(note);
      } else {
        box.replaceChildren(...(picture === null ? [] : [picture]));
      }
    },
    release: (url) => URL.revokeObjectURL(url),
    later(run, ms) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });

  $effect(() => {
    // The copy into a fresh buffer keeps the Blob independent of the parser's byte view.
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: mime }));
    const image = new Image();
    image.alt = "preview";
    image.src = url;
    void swap.want(
      url,
      image.decode().then(() => image),
    );
  });

  onDestroy(() => swap.close());
</script>

<div class="preview" bind:this={box}></div>

<style>
  /* One size for every picture: it is scaled down to fit, never up. */
  .preview {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: content-box;
    height: 128px;
    padding: var(--space-sm);
    border: 1px solid var(--divider);
    border-radius: var(--radius-md);
    background: var(--surface-sunken);
  }

  .preview > :global(img) {
    max-width: 100%;
    max-height: 100%;
  }
</style>
