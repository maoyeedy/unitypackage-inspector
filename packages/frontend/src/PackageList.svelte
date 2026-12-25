<script module lang="ts">
  /** One row of the package list: a loaded package or a failed load. */
  export interface PackageListItem {
    id: number;
    name: string;
    status: "ready" | "error";
    entries?: number;
    files?: number;
    directories?: number;
    size?: string;
    errorMessage?: string;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { placePopup } from "./kit/geometry.js";
  import { addTyped, isLetter, stepIndex, type Typed, typeAhead } from "./kit/keys.js";

  interface Props {
    items: PackageListItem[];
    selectedId: number | null;
    onselect: (id: number) => void;
    onremove: (id: number) => void;
    onclear: () => void;
  }

  let { items, selectedId, onselect, onremove, onclear }: Props = $props();

  let button: HTMLButtonElement | undefined = $state();
  let box: HTMLDivElement | undefined = $state();
  let open = $state(false);
  let typed: Typed = { text: "", at: 0 };

  let selected = $derived(items.find((item) => item.id === selectedId));
  let current = $derived(selected?.name ?? "No package selected");

  function detailOf(item: PackageListItem): string {
    return item.status === "ready"
      ? `${item.entries ?? 0} entries (${item.files ?? 0} files, ${item.directories ?? 0} folders), ${item.size ?? "0 B"}`
      : `Failed: ${item.errorMessage ?? "unknown error"}`;
  }

  /** The buttons Up and Down move over: one per package, then Clear All. */
  const primaries = (): HTMLButtonElement[] => [...(box?.querySelectorAll<HTMLButtonElement>("[data-main]") ?? [])];

  function close(): void {
    button?.focus();
    open = false;
  }

  function place(): void {
    if (!box || !button) return;
    box.style.maxHeight = "";
    const at = placePopup(
      button.getBoundingClientRect(),
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: document.documentElement.clientWidth, height: window.innerHeight },
    );
    box.style.left = `${at.left}px`;
    box.style.top = `${at.top}px`;
    box.style.maxHeight = `${at.maxHeight}px`;
  }

  $effect(() => {
    if (!open || !box) return;
    box.showPopover();
    void tick().then(() => {
      place();
      const list = primaries();
      (list.find((item) => item.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (box?.contains(target) || button?.contains(target)) return;
      open = false;
      setTimeout(() => {
        if (document.activeElement === document.body || document.activeElement === null) button?.focus();
      });
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
    };
  });

  function remove(id: number): void {
    close();
    onremove(id);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
      return;
    }
    const list = primaries();
    const target = event.target as HTMLElement;
    const line = target.closest("[data-line]");
    const main = line?.querySelector<HTMLButtonElement>("[data-main]") ?? (target as HTMLButtonElement);
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      (event.key === "ArrowRight" ? line?.querySelector<HTMLButtonElement>("[data-remove]") : main)?.focus();
      return;
    }
    const at = list.indexOf(main);
    let next = stepIndex(list.length, at, event.key, true);
    if (next === null && isLetter(event)) {
      typed = addTyped(typed, event.key, Date.now());
      next = typeAhead(items.map((item) => item.name), at, typed.text);
    }
    if (next === null || next < 0) return;
    event.preventDefault();
    list[next]?.focus();
  }

  function onbuttonkey(event: KeyboardEvent): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    open = true;
  }
</script>

<button
  bind:this={button}
  type="button"
  class="k-select u-switcher"
  id="package-switcher"
  aria-label="Package: {current}"
  aria-haspopup="menu"
  aria-expanded={open}
  title={selected === undefined ? current : `${selected.name}: ${detailOf(selected)}`}
  disabled={items.length === 0}
  onclick={() => (open = !open)}
  onkeydown={onbuttonkey}
  ><Icon name="package" /><span class="k-select-value">{current}</span><span
    class="k-caret"
    aria-hidden="true"
  ></span></button
>

{#if open}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={box}
    class="k-menu k-scroll"
    popover="manual"
    role="menu"
    aria-label="Packages"
    tabindex="-1"
    style="inset: auto; margin: 0; color: inherit"
    {onkeydown}
  >
    {#each items as item (item.id)}
      <div class="line" data-line>
        <button
          type="button"
          class="k-menu-item"
          role="menuitemradio"
          aria-checked={item.id === selectedId}
          tabindex="-1"
          data-main
          title="{item.name}: {detailOf(item)}"
          onclick={() => {
            close();
            onselect(item.id);
          }}
          >{#if item.status === "error"}<Icon name="x-circle" severity="err" />{/if}<span class="name">{item.name}</span
          >{#if item.status === "ready"}<span class="k-meta">{item.entries} entries, {item.size}</span>{/if}</button
        >
        <button
          type="button"
          class="k-btn is-ghost is-icon"
          role="menuitem"
          tabindex="-1"
          data-remove
          aria-label="Remove {item.name}"
          title="Remove from List"
          onclick={() => remove(item.id)}><Icon name="x" /></button
        >
      </div>
      {#if item.status === "error"}<p class="k-note failure">{detailOf(item)}</p>{/if}
    {/each}
    <div class="k-menu-sep" role="separator"></div>
    <button
      type="button"
      class="k-menu-item"
      role="menuitem"
      tabindex="-1"
      data-main
      title="Remove every loaded package."
      onclick={() => {
        close();
        onclear();
      }}>Clear All</button
    >
  </div>
{/if}

<style>
  .line {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .line > .k-menu-item {
    flex: 1 1 0;
    min-width: 0;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .failure {
    max-width: 380px;
    padding: 0 var(--space-md) var(--space-xs) var(--space-2xl);
    overflow-wrap: anywhere;
    white-space: normal;
  }
</style>
