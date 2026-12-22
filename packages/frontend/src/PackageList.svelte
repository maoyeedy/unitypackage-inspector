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
  interface Props {
    items: PackageListItem[];
    selectedId: number | null;
    onselect: (id: number) => void;
    onremove: (id: number) => void;
    onadd: () => void;
  }

  let { items, selectedId, onselect, onremove, onadd }: Props = $props();

  function detailOf(item: PackageListItem): string {
    return item.status === "ready"
      ? `${item.entries ?? 0} entries (${item.files ?? 0} files, ${item.directories ?? 0} directories), ${item.size ?? "0 B"}`
      : `failed: ${item.errorMessage ?? "unknown error"}`;
  }

  // Editor list keyboard flow: Up/Down/Home/End move between package rows
  // without wrapping; Enter activates the focused row's button natively.
  function handleKeydown(event: KeyboardEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const button = target.closest<HTMLElement>("[data-select-package]");
    if (button === null) {
      return;
    }
    const list = button.closest("ul");
    if (list === null) {
      return;
    }
    const buttons = Array.from(list.querySelectorAll<HTMLElement>("[data-select-package]"));
    const index = buttons.indexOf(button);
    if (index < 0) {
      return;
    }
    let next: number | null = null;
    if (event.key === "ArrowDown") {
      next = Math.min(index + 1, buttons.length - 1);
    } else if (event.key === "ArrowUp") {
      next = Math.max(index - 1, 0);
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = buttons.length - 1;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    buttons[next]?.focus();
  }
</script>

<ul>
  {#if items.length === 0}
    <li class="empty">
      <p>No packages loaded yet.</p
      ><p><button type="button" data-add-packages onclick={onadd}>Add Packages...</button></p>
    </li>
  {:else}
    {#each items as item (item.id)}
      <li
        data-package-id={item.id}
        data-status={item.status}
        data-selected={item.id === selectedId ? "true" : undefined}
      ><button
          type="button"
          data-select-package={item.id}
          aria-current={item.id === selectedId ? "true" : undefined}
          title={item.name}
          onclick={() => onselect(item.id)}
          onkeydown={handleKeydown}>{item.name}</button
        ><button type="button" data-remove-package={item.id} onclick={() => onremove(item.id)}
          >Remove</button
        ><small title={detailOf(item)}
          ><span class="marker">{item.id === selectedId ? "[selected] " : ""}</span>{detailOf(
            item,
          )}</small
        ></li
      >
    {/each}
  {/if}
</ul>
