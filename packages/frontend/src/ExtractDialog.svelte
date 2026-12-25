<script lang="ts">
  import { isProjectSettingsPath } from "@upi/core";
  import type { ExtractRequest } from "./extract.js";
  import { plural } from "./format.js";
  import Dialog from "./kit/Dialog.svelte";

  interface Props {
    request: ExtractRequest;
    /** The project-settings choice, or null when canceled. */
    onclose: (includeProjectSettings: boolean | null) => void;
  }

  let { request, onclose }: Props = $props();

  let includeSettings = $state(false);

  let replaced = $derived(
    includeSettings
      ? request.existing
      : request.existing.filter((path) => !isProjectSettingsPath(path)),
  );
</script>

<Dialog open title="{request.checksExisting ? 'Extract' : 'Save'} {request.fileName}{request.checksExisting ? '' : ' as ZIP'}" caution={replaced.length > 0} onclose={() => onclose(null)}>
  {#if request.projectSettings.length > 0}
    <label class="k-option">
      <input type="checkbox" class="k-check" id="include-settings" bind:checked={includeSettings} />
      Include project settings
    </label>
    <p class="k-note wrap">
      {request.checksExisting
        ? "They replace the settings of the project you extract into:"
        : "They replace the settings of a project you unzip them into:"}
      {request.projectSettings.join(", ")}
    </p>
  {/if}
  {#if request.checksExisting}
    <p id="replace-count">
      {replaced.length > 0
        ? `${plural(replaced.length, "file")} will be replaced:`
        : "No files will be replaced"}
    </p>
    {#if replaced.length > 0}
      <div class="k-well paths">
        {#each replaced as path (path)}
          <div>{path}</div>
        {/each}
      </div>
    {/if}
  {/if}
  {#snippet actions()}
    <button
      type="button"
      class={["k-btn", replaced.length > 0 ? "is-caution" : "is-primary"]}
      id="extract-confirm"
      onclick={() => onclose(includeSettings)}
      >{replaced.length > 0 ? `Replace ${plural(replaced.length, "File")}` : request.checksExisting ? "Extract" : "Save as ZIP"}</button
    >
  {/snippet}
</Dialog>

<style>
  .wrap {
    overflow-wrap: anywhere;
  }

  .paths {
    max-height: 200px;
    overflow: auto;
  }
</style>
