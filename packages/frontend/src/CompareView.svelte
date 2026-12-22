<script lang="ts">
  import type { DiffResult, DiffRow } from "./compare.js";
  import { formatEntrySize } from "./format.js";

  interface Props {
    baseName: string;
    otherName: string;
    diff: DiffResult;
    baseId: number;
    otherId: number;
    onselect: (packageId: number, entryIndex: number) => void;
  }

  let { baseName, otherName, diff, baseId, otherId, onselect }: Props = $props();

  /** Status words carry a merge-tool marker glyph so the column scans
   * without color. */
  const STATUS_MARKERS: Record<DiffRow["status"], string> = {
    added: "+",
    removed: "-",
    changed: "~",
  };

  /** The side that has the entry carries the Details button: the other side
   * for "added", the base side for "removed" and "changed". */
  function sideOf(row: DiffRow): { id: number; index: number } | null {
    const isAdded = row.status === "added";
    const index = isAdded ? row.otherIndex : row.baseIndex;
    if (index === undefined) {
      return null;
    }
    return { id: isAdded ? otherId : baseId, index };
  }

  const rows = $derived(diff.rows.map((row) => ({ row, side: sideOf(row) })));

  function selectSide(side: { id: number; index: number } | null): void {
    if (side !== null) {
      onselect(side.id, side.index);
    }
  }
</script>

<p class="pane-line"
  >{baseName} vs {otherName}: {diff.counts.added} added, {diff.counts.removed} removed, {diff.counts
    .changed} changed, {diff.counts.unchanged} unchanged.</p
>
{#if rows.length === 0}
  <p class="pane-empty">No differences.</p>
{:else}
  <table class="diff">
    <caption>Differences</caption>
    <thead>
      <tr>
        <th scope="col">Status</th>
        <th scope="col">Path</th>
        <th scope="col">Base</th>
        <th scope="col">Other</th>
        <th scope="col"></th>
      </tr>
    </thead>
    <tbody>
      {#each rows as item (item.row.status + item.row.pathname)}
        <tr>
          <td>{STATUS_MARKERS[item.row.status]} {item.row.status}</td>
          <td>{item.row.pathname}</td>
          <td>{item.row.base === undefined ? "-" : formatEntrySize(item.row.base)}</td>
          <td>{item.row.other === undefined ? "-" : formatEntrySize(item.row.other)}</td>
          {#if item.side === null}
            <td></td>
          {:else}
            <td
              ><button
                type="button"
                data-result-select="{item.side.id}:{item.side.index}"
                onclick={() => selectSide(item.side)}>Details</button
              ></td
            >
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  /* Diff table skin. The table base, caption strip, .pane-line and
     .pane-empty primitives are global. */

  /* Single-line rows sized to their content: cells clip with an ellipsis
     instead of wrapping, so the table keeps the Editor's row rhythm. */
  th,
  td {
    padding: 4px 8px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  thead th {
    padding: 0;
    background: var(--toolbar);
    border-bottom: 1px solid var(--line);
    text-align: left;
  }

  tbody tr:hover {
    background: var(--hover-row);
  }

  /* Column widths from measured content at a 746px pane (1440 viewport). */
  thead th:nth-child(1) {
    width: 14%;
  }

  thead th:nth-child(2) {
    /* Path only needs headroom for long asset paths; wider reads as dead
       width next to the short size columns at desktop widths. */
    width: 44%;
  }

  thead th:nth-child(3),
  thead th:nth-child(4) {
    width: 12%;
  }

  thead th:nth-child(5) {
    width: 18%;
  }

  /* The pane scrolls horizontally on narrow viewports (layout.css). */
  @media (max-width: 720px) {
    thead th:nth-child(1) {
      width: 16%;
    }

    thead th:nth-child(2) {
      width: 46%;
    }

    thead th:nth-child(3),
    thead th:nth-child(4) {
      width: 10%;
    }

    thead th:nth-child(5) {
      width: 18%;
    }
  }
</style>
