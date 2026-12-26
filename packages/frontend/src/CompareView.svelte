<script lang="ts">
  import type { DiffResult, DiffRow } from "./compare.js";
  import { formatEntrySize } from "./format.js";
  import { cutText } from "./kit/cutText.js";
  import List from "./kit/List.svelte";

  interface Props {
    diff: DiffResult;
    baseId: number;
    otherId: number;
    onselect: (packageId: number, entryIndex: number) => void;
  }

  let { diff, baseId, otherId, onselect }: Props = $props();

  const STATUS: Record<DiffRow["status"], { label: string; tag: string }> = {
    added: { label: "Added", tag: "is-info" },
    removed: { label: "Removed", tag: "is-err" },
    changed: { label: "Changed", tag: "is-warn" },
  };

  interface Node {
    id: string;
    name: string;
    row: DiffRow;
  }

  let nodes = $derived(
    diff.rows.map((row): Node => ({ id: `${row.status}:${row.pathname}`, name: row.pathname, row })),
  );
  let selected = $state<string[]>([]);

  /** The side that has the entry: the other side for "added", else the base. */
  function select(ids: string[], cursor: string): void {
    selected = ids;
    const row = nodes.find((node) => node.id === cursor)?.row;
    if (row === undefined) return;
    const added = row.status === "added";
    const index = added ? row.otherIndex : row.baseIndex;
    if (index !== undefined) onselect(added ? otherId : baseId, index);
  }

  function size(entry: DiffRow["base"]): string {
    return entry === undefined ? "-" : formatEntrySize(entry);
  }
</script>

{#if nodes.length === 0}
  <div class="k-empty"><div class="k-title">No differences found</div></div>
{:else}
  <List label="Differences" {nodes} {selected} onselect={select}>
    {#snippet row(node: Node)}
      <span class={["k-tag", "status", STATUS[node.row.status].tag]}>{STATUS[node.row.status].label}</span>
      <span class="k-row-name" {@attach cutText(node.row.pathname)}>{node.row.pathname}</span>
      <span class="k-row-meta">{size(node.row.base)} -> {size(node.row.other)}</span>
    {/snippet}
  </List>
{/if}

<style>
  .status {
    justify-content: center;
    width: 64px;
  }
</style>
