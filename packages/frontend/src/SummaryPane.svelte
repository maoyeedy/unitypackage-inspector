<script lang="ts">
  import type { UnityPackageIndex } from "@upi/core";
  import { formatBytes } from "./format.js";

  let { pkg }: { pkg: UnityPackageIndex } = $props();

  let rows = $derived.by((): Array<[string, string | number]> => {
    const stats = pkg.stats;
    const list: Array<[string, string | number]> = [
      ["Compressed", formatBytes(stats.inputBytes ?? 0)],
      ["Decompressed", formatBytes(stats.decompressedBytes)],
      ["Entries", stats.entries],
      ["Files", stats.files],
      ["Folders", stats.directories],
      ["Assets", formatBytes(stats.totalAssetBytes)],
    ];
    if (stats.duplicatePathnames > 0) list.push(["Duplicate Paths", stats.duplicatePathnames]);
    if (stats.nonStandardGuids > 0) list.push(["Invalid GUIDs", stats.nonStandardGuids]);
    return list;
  });
</script>

<div class="k-section-body">
  {#each rows as [key, value] (key)}
    <div class="k-prop">
      <span class="k-prop-label">{key}</span>
      <div class="k-prop-field"><span class="k-prop-value k-num">{value}</span></div>
    </div>
  {/each}
</div>
