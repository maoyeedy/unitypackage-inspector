<script lang="ts">
  import { ICONS, type IconName } from "./icons.js";

  let { name, severity, busy = false }: { name: IconName; severity?: "err"; busy?: boolean } = $props();
</script>

<span class={["k-icon", severity && `is-${severity}`, busy && "is-busy"]} aria-hidden="true"
  ><svg viewBox="0 0 256 256"><path d={ICONS[name]} /></svg></span
>
