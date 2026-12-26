<script module lang="ts">
  /** One row of the package list: a loaded package, a loading one or one just removed. */
  export interface PackageListItem {
    id: number;
    name: string;
    status: "ready" | "loading" | "removed";
    /** How much of a loading file is read. */
    percent?: number;
    entries?: number;
    files?: number;
    directories?: number;
    size?: string;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import Filter from "./kit/Filter.svelte";
  import { placePopup } from "./kit/geometry.js";
  import { addTyped, isLetter, isUndo, stepIndex, type Typed, typeAhead } from "./kit/keys.js";
  import { enterPick } from "./packages.js";

  interface Props {
    items: PackageListItem[];
    selectedId: number | null;
    onselect: (id: number) => void;
    onremove: (id: number) => void;
    onundo: (id: number) => void;
    onundonewest: () => void;
    onclosed: () => void;
    onclear: () => void;
  }

  let { items, selectedId, onselect, onremove, onundo, onundonewest, onclosed, onclear }: Props = $props();

  let button: HTMLButtonElement | undefined = $state();
  let box: HTMLDivElement | undefined = $state();
  let open = $state(false);
  let typed: Typed = { text: "", at: 0 };
  let query = $state("");
  /** Whether the filter has typing of its own to undo. */
  let typedInFilter = false;
  let shown = $derived(items.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase())));

  let selected = $derived(items.find((item) => item.id === selectedId));
  let current = $derived(selected?.name ?? "No package selected");

  function detailOf(item: PackageListItem): string {
    if (item.status === "loading") return `Loading ${item.percent ?? 0}%`;
    return item.status === "ready"
      ? `${item.entries ?? 0} entries (${item.files ?? 0} files, ${item.directories ?? 0} folders), ${item.size ?? "0 B"}`
      : "Removed";
  }

  /** The buttons Up and Down move over: one per package, then Remove All. */
  const primaries = (): HTMLButtonElement[] => [...(box?.querySelectorAll<HTMLButtonElement>("[data-main]") ?? [])];

  function shut(): void {
    query = "";
    typedInFilter = false;
    open = false;
    onclosed();
  }

  function close(): void {
    button?.focus();
    shut();
  }

  // Nothing left to list.
  $effect(() => {
    if (open && items.length === 0) close();
  });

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
      // The menu does not shrink while its filter narrows the list.
      if (box) box.style.minWidth = `${box.getBoundingClientRect().width}px`;
      box?.querySelector("input")?.focus();
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (box?.contains(target) || button?.contains(target)) return;
      shut();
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

  // Filtering changes the height, which moves a menu that opened upwards.
  $effect(() => {
    if (open && shown.length >= 0) place();
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
      return;
    }
    const list = primaries();
    const target = event.target as HTMLElement;
    const inField = target.tagName === "INPUT";
    // The filter has the focus when the list opens. Until something is typed there, Ctrl+Z is the list's.
    const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
    if (inField && !typedInFilter && isUndo({ key, ctrlKey, metaKey, altKey, shiftKey, target: null })) {
      event.preventDefault();
      onundonewest();
      return;
    }
    if (inField && event.key === "Enter") {
      event.preventDefault();
      const id = enterPick(
        shown.filter((item) => item.status !== "removed"),
        query,
        selectedId,
      );
      if (id !== undefined) {
        close();
        onselect(id);
      }
      return;
    }
    // The other keys a text field uses stay with it.
    if (inField && event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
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
      next = typeAhead(shown.map((item) => item.name), at, typed.text);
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
  onclick={() => (open ? shut() : (open = true))}
  onkeydown={onbuttonkey}
  ><Icon name="package" /><span class="k-select-value">{current}</span><span
    class="k-caret"
    aria-hidden="true"
  ></span></button
>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
  <div
    bind:this={box}
    class="k-menu k-scroll"
    popover="manual"
    tabindex="-1"
    style="inset: auto; margin: 0; color: inherit"
    {onkeydown}
  >
    <Filter
      value={query}
      onchange={(value) => {
        typedInFilter = true;
        query = value;
      }}
      placeholder="Filter packages"
      onleave={close}
    />
    <div role="menu" aria-label="Packages">
      {#each shown as item (item.id)}
        {const removed = $derived(item.status === "removed")}
        <div class="line" data-line>
          <button
            type="button"
            class="k-menu-item"
            role="menuitemradio"
            aria-checked={item.id === selectedId}
            aria-disabled={removed}
            tabindex="-1"
            data-main
            title="{item.name}: {detailOf(item)}"
            onclick={() => {
              if (removed) return;
              close();
              onselect(item.id);
            }}
            ><span class={["name", removed && "gone"]}>{item.name}</span><span class="k-meta"
              >{item.status === "ready" ? `${item.entries} entries, ${item.size}` : detailOf(item)}</span
            ></button
          >
          <!-- One button for both, so the focus stays on it. -->
          <button
            type="button"
            class={["k-btn is-ghost act", !removed && "is-icon"]}
            role="menuitem"
            tabindex="-1"
            data-remove
            aria-label={removed ? `Undo removing ${item.name}` : `Remove ${item.name}`}
            title={removed ? undefined : "Remove from List"}
            onclick={() => {
              if (removed) return onundo(item.id);
              // A canceled load leaves no row to stay on.
              if (item.status === "loading") close();
              onremove(item.id);
            }}
            >{#if removed}Undo{:else}<Icon name="x" />{/if}</button
          >
        </div>
      {:else}
        <p class="k-note none">No packages match "{query.trim()}"</p>
      {/each}
      <div class="k-menu-sep" role="separator"></div>
      <button
        type="button"
        class="k-menu-item"
        role="menuitem"
        tabindex="-1"
        data-main
        title="Remove every package from the list."
        onclick={() => {
          // Before closing, which would offer Undo for what this is about to take over.
          onclear();
          close();
        }}>Remove All</button
      >
    </div>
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

  /* As wide as "Undo", so a row stays as it is when its button changes. */
  .line > .act {
    flex: none;
    justify-content: center;
    width: 44px;
    padding: 0;
  }

  .gone {
    color: var(--text-tertiary);
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .none {
    padding: var(--space-xs) var(--space-md);
  }
</style>
