<script lang="ts">
  import { ICONS, type IconName } from "./icons.js";

  let { name, severity }: { name: IconName; severity?: "err" } = $props();
</script>

<span class={["k-icon", severity && `is-${severity}`]} aria-hidden="true"
  ><svg viewBox="0 0 256 256"><path d={ICONS[name]} /></svg></span
>
