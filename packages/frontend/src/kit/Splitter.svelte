<!-- sync-kit sha256:091b9c503c2cb5d27f5591acb56af3d2b14903d41af84e03acb89b62531dcb31 from unity-farm/design/kit/svelte/Splitter.svelte; edit there, then sync -->
<script lang="ts">
  import { clampSize, dragSize, percent } from "./geometry.ts";

  interface Props {
    label: string;
    /** Width in px of the pane this splitter sizes. */
    value: number;
    onchange: (size: number) => void;
    /** Which side that pane is on. */
    side: "left" | "right";
    min: number;
    max?: number;
    /** What the other side of the row keeps. */
    rest?: number;
    /** Arrow key step in px; three times that with Shift. */
    step?: number;
    /** localStorage key; the value is the plain number of pixels. */
    storageKey?: string;
    /** The size a double click goes back to. */
    initial?: number;
    /** Replaces the reset on double click and Enter, for a splitter that closes its pane. */
    ondouble?: () => void;
  }

  let { label, value, onchange, side, min, max = Infinity, rest = 0, step = 16, storageKey, initial, ondouble }: Props = $props();

  let bar: HTMLDivElement | undefined = $state();
  let available = $state(0);
  let drag: { x: number; size: number } | null = $state(null);

  const clamp = (size: number): number => clampSize(size, available, { min, max, rest, bar: bar?.offsetWidth ?? 0 });

  function change(size: number, save = true): void {
    const next = clamp(size);
    if (next !== value) onchange(next);
    if (save && storageKey) localStorage.setItem(storageKey, String(next));
  }

  // Measure the row, restore the saved size once, and keep the limits when the row changes.
  $effect(() => {
    const row = bar?.parentElement;
    if (!row) return;
    let first = true;
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(row);
      available = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // A hidden row measures 0 and must not shrink the pane to its minimum.
      if (available <= 0) return;
      const saved = first && storageKey ? Number(localStorage.getItem(storageKey) ?? Number.NaN) : Number.NaN;
      first = false;
      // The window shrinking does not overwrite what the user chose.
      change(saved > 0 ? saved : value, false);
    });
    observer.observe(row);
    return () => observer.disconnect();
  });

  function reset(): void {
    if (ondouble) ondouble();
    else if (initial !== undefined) change(initial);
  }

  function onpointerdown(e: PointerEvent): void {
    if (e.button !== 0 || !bar) return;
    e.preventDefault();
    bar.focus();
    bar.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, size: value };
  }

  function onpointermove(e: PointerEvent): void {
    if (drag) change(dragSize(drag.size, e.clientX - drag.x, side), false);
  }

  function onpointerend(): void {
    if (!drag) return;
    const moved = drag.size !== value;
    drag = null;
    if (moved) change(value);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      reset();
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = (e.shiftKey ? 3 : 1) * step * (e.key === "ArrowRight" ? 1 : -1);
    change(dragSize(value, delta, side));
  }
</script>

<!-- A focusable separator is a widget in ARIA; the checker treats it as static. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={bar}
  class={["k-splitter", drag && "is-dragging"]}
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={percent(value, available)}
  tabindex="0"
  style="touch-action: none"
  {onpointerdown}
  {onpointermove}
  onpointerup={onpointerend}
  onlostpointercapture={onpointerend}
  ondblclick={reset}
  {onkeydown}
></div>
