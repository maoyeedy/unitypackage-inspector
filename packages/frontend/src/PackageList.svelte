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
      <p class="pane-empty">No packages loaded yet.</p
      ><p class="pane-empty"
        ><button type="button" data-add-packages onclick={onadd}>Add Packages...</button></p
      >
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

<style>
  /* Package list skin. The empty-state centering itself is the shared
     .pane-empty primitive; this block owns the rows. */

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  /* Name and Remove: two columns, so Remove holds the same right edge on
     every row. The "[selected]" word lives in the full-width detail line,
     not in its own column -- an empty marker cell would collapse and let
     the Remove button drift between rows. */
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 8px;
    align-items: center;
    padding: 2px 0;
    min-height: 26px;
  }

  li:hover {
    background: var(--hover-row);
  }

  /* One line per row: the detail line ellipsizes instead of wrapping (a
     wrapped size token reads as broken), the full text rides in the title.
     Error rows are the exception: a failure message wraps in full -- it is
     the one detail a user must be able to read without hovering. */
  small {
    grid-column: 1 / -1;
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .marker {
    color: inherit;
    white-space: nowrap;
  }

  /* Block layout so the ellipsis clips the label; the row is the select
     surface, not button chrome. */
  [data-select-package] {
    display: block;
    min-width: 0;
    min-height: 24px;
    padding: 2px 6px;
    background: transparent;
    border: 0;
    border-radius: 0;
    color: var(--ink);
    font-size: 13px;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Selection paints the whole row -- name line and detail line -- like the
     Editor. The "[selected]" word and the "failed: ..." words carry the
     same state without color. */
  li[data-selected="true"] {
    background: var(--selected);
  }

  li[data-selected="true"]:hover {
    background: var(--selected);
  }

  li[data-selected="true"] [data-select-package],
  li[data-selected="true"] small,
  li[data-selected="true"] [data-remove-package] {
    color: #ffffff;
  }

  li[data-status="error"] small {
    color: var(--error);
    white-space: normal;
    overflow: visible;
  }

  [data-remove-package] {
    min-height: 24px;
    padding: 0 6px;
    background: transparent;
    border: 0;
    color: var(--muted);
    font-size: 12px;
  }

  /* Kept after the selected-row color rule: on a selected row the Remove
     hover repaints the label, like the old global cascade did. */
  li [data-remove-package]:hover {
    background: var(--raised);
    color: var(--button-ink);
  }

  li.empty {
    display: block;
  }

  li.empty p + p {
    padding-top: 0;
    margin-top: 8px;
  }

  @media (max-width: 720px) {
    [data-remove-package] {
      min-height: 26px;
    }

    [data-add-packages] {
      min-height: 44px;
    }
  }
</style>
