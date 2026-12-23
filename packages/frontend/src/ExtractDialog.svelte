<script lang="ts">
  import { isProjectSettingsPath } from "@upi/core";
  import type { ExtractRequest } from "./extract.js";
  import { plural } from "./format.js";

  interface Props {
    request: ExtractRequest;
    /** The project-settings choice, or null when canceled. */
    onclose: (includeProjectSettings: boolean | null) => void;
  }

  let { request, onclose }: Props = $props();

  let dialog: HTMLDialogElement;
  let includeSettings = $state(false);

  let replaced = $derived(
    includeSettings
      ? request.existing
      : request.existing.filter((path) => !isProjectSettingsPath(path)),
  );

  $effect(() => {
    dialog.showModal();
  });

  // Escape fires "cancel"; the owner unmounts the dialog, so nothing else closes it.
  function cancel(event: Event): void {
    event.preventDefault();
    onclose(null);
  }
</script>

<dialog id="extract-dialog" aria-labelledby="extract-title" bind:this={dialog} oncancel={cancel}>
  <h2 id="extract-title">Extract {request.fileName}</h2>
  <div class="body">
    {#if request.projectSettings.length > 0}
      <label>
        <input type="checkbox" id="include-settings" bind:checked={includeSettings} />
        Include project settings
      </label>
      <p class="note">
        They replace the settings of the project you extract into:
        {request.projectSettings.join(", ")}
      </p>
    {/if}
    {#if request.checksExisting}
      <p id="replace-count" class={{ warn: replaced.length > 0 }}>
        {replaced.length > 0
          ? `${plural(replaced.length, "file")} will be replaced:`
          : "No files will be replaced."}
      </p>
      <ul>
        {#each replaced as path (path)}
          <li>{path}</li>
        {/each}
      </ul>
    {/if}
  </div>
  <p class="actions">
    <button type="button" id="extract-confirm" onclick={() => onclose(includeSettings)}
      >{replaced.length > 0 ? `Replace ${plural(replaced.length, "File")}` : "Extract"}</button
    >
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" id="extract-cancel" autofocus onclick={() => onclose(null)}>Cancel</button>
  </p>
</dialog>

<style>
  dialog {
    width: min(480px, calc(100vw - 32px));
    padding: 0;
    background: var(--panel);
    color: var(--ink);
    border: 1px solid var(--control-line);
    font-size: 12px;
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.5);
  }

  h2 {
    padding: 4px 12px;
    background: var(--toolbar);
    font-size: 12px;
    font-weight: 600;
    border-bottom: 1px solid var(--line);
    overflow-wrap: anywhere;
  }

  .body {
    padding: 12px;
  }

  .note {
    margin-bottom: 12px;
    color: var(--muted);
    overflow-wrap: anywhere;
  }

  .warn {
    font-weight: 600;
  }

  ul {
    max-height: 200px;
    margin: 4px 0 0;
    padding-left: 16px;
    overflow-y: auto;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 0 12px 12px;
  }
</style>
