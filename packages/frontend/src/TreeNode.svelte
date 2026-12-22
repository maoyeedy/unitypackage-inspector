<script module lang="ts">
  /** Direct children rendered per page before a Show more row appears. */
  export const DIRECT_CHILD_PAGE_SIZE = 200;
</script>

<script lang="ts">
  import type { TreeNode as TreeNodeData, UnityPackageIndexEntry } from "@upi/core";
  import { formatBytes } from "./format.js";
  import TreeNode from "./TreeNode.svelte";

  interface Props {
    node: TreeNodeData<UnityPackageIndexEntry>;
    entryIndexes: Map<UnityPackageIndexEntry, number>;
    selectedIndex: number | null;
    lazy: boolean;
    /** Non-lazy dirs render open; lazy dirs open only for the single-root case. */
    initialOpen: boolean;
    onselect: (index: number) => void;
    onsave: (index: number) => void;
  }

  let { node, entryIndexes, selectedIndex, lazy, initialOpen, onselect, onsave }: Props = $props();

  const children = $derived(node.children ?? []);
  const entry = $derived(node.type === "file" ? node.entry : undefined);
  const index = $derived(entry === undefined ? undefined : entryIndexes.get(entry));
  const dirIndex = $derived(
    node.type === "dir" && node.entry !== undefined ? entryIndexes.get(node.entry) : undefined,
  );

  // Lazy dirs hydrate their children on first expand and page them from
  // there; non-lazy dirs render everything up front, like the string
  // builder did. Both reset when the pane rebuilds (keyed by the view).
  let expandedOnce = $state(false);
  let hydrated = $derived(!lazy || initialOpen || expandedOnce);
  let limit = $state(DIRECT_CHILD_PAGE_SIZE);

  function handleToggle(event: Event): void {
    const details = event.currentTarget;
    if (details instanceof HTMLDetailsElement && details.open) {
      expandedOnce = true;
    }
  }
</script>

{#if node.type === "dir"}
  <li>
    <details
      data-tree-path={lazy ? node.path : undefined}
      open={initialOpen}
      ontoggle={handleToggle}
    ><summary><span class="row-name" title="{node.path}/">{node.name}/</span>{#if dirIndex !== undefined}{" "}<button
          type="button"
          data-select={dirIndex}
          onclick={() => onselect(dirIndex)}>Details</button
        >{/if}</summary>{#if hydrated}<ul>
        {#each children.slice(0, lazy ? limit : children.length) as child (child.path)}
          <TreeNode
            node={child}
            {entryIndexes}
            {selectedIndex}
            {lazy}
            initialOpen={!lazy}
            {onselect}
            {onsave}
          />
        {/each}
        {#if lazy && limit < children.length}
          <li class="tree-more"><button
              type="button"
              data-tree-more={node.path}
              data-offset={limit}
              onclick={() => (limit += DIRECT_CHILD_PAGE_SIZE)}>Show more ({children.length - limit} remaining)</button
            ></li>
        {/if}
      </ul>{:else}<ul data-lazy="true"></ul>{/if}</details>
  </li>
{:else if entry !== undefined && index !== undefined}
  <li
    data-entry-index={index}
    data-entry-selected={index === selectedIndex ? "true" : undefined}
  ><button type="button" data-select={index} title={entry.pathname} onclick={() => onselect(index)}>{node.name}</button>
    <small>{formatBytes(entry.size)}</small>{#if entry.size > 0}{" "}<button
        type="button"
        data-save={index}
        onclick={() => onsave(index)}>Save</button
      >{/if}</li
  >
{:else}
  <li>{node.name}</li>
{/if}
