<script module lang="ts">
  /** Direct children rendered per page before a Show more row appears. */
  export const DIRECT_CHILD_PAGE_SIZE = 200;
</script>

<script lang="ts">
  import type { TreeNode as TreeNodeData, UnityPackageIndexEntry } from "@upi/core";
  import { pathKey } from "@upi/core";
  import { formatBytes } from "./format.js";
  import { siblingKeys } from "./treeview.js";
  import TreeNode from "./TreeNode.svelte";

  interface Props {
    node: TreeNodeData<UnityPackageIndexEntry>;
    entryIndexes: Map<UnityPackageIndexEntry, number>;
    /** Path keys of pathnames shared by more than one entry; rows badge them. */
    duplicatePaths: ReadonlySet<string>;
    selectedIndex: number | null;
    lazy: boolean;
    /** Non-lazy dirs render open; lazy dirs open only for the single-root case. */
    initialOpen: boolean;
    onselect: (index: number) => void;
    onsave: (index: number) => void;
  }

  let {
    node,
    entryIndexes,
    duplicatePaths,
    selectedIndex,
    lazy,
    initialOpen,
    onselect,
    onsave,
  }: Props = $props();

  const children = $derived(node.children ?? []);
  // Unique keys per sibling list: duplicate pathnames would collide as raw
  // paths and crash the keyed each block.
  const childKeys = $derived(siblingKeys(children, entryIndexes));
  const entry = $derived(node.type === "file" ? node.entry : undefined);
  const index = $derived(entry === undefined ? undefined : entryIndexes.get(entry));
  const dirEntry = $derived(node.type === "dir" ? node.entry : undefined);
  const dirIndex = $derived(
    dirEntry === undefined ? undefined : entryIndexes.get(dirEntry),
  );

  // Duplicate pathname badge: the row's entry shares its pathname (letter case
  // ignored) with another entry; the guid prefix tells the
  // duplicates apart.
  const duplicateBadge = $derived(
    entry !== undefined && duplicatePaths.has(pathKey(entry.pathname))
      ? {
          text: `[duplicate ${entry.guid.slice(0, 8)}]`,
          title: `Duplicate pathname: guid ${entry.guid} shares this path with another entry`,
        }
      : null,
  );
  const dirDuplicateBadge = $derived(
    dirEntry !== undefined && duplicatePaths.has(pathKey(dirEntry.pathname))
      ? {
          text: `[duplicate ${dirEntry.guid.slice(0, 8)}]`,
          title: `Duplicate pathname: guid ${dirEntry.guid} shares this path with another entry`,
        }
      : null,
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
    ><summary><span class="row-name" title="{node.path}/">{node.name}/{#if dirDuplicateBadge !== null}<span
          class="dup-badge"
          title={dirDuplicateBadge.title}>{dirDuplicateBadge.text}</span
        >{/if}</span>{#if dirIndex !== undefined}{" "}<button
          type="button"
          data-select={dirIndex}
          onclick={() => onselect(dirIndex)}>Details</button
        >{/if}</summary>{#if hydrated}<ul>
        {#each children.slice(0, lazy ? limit : children.length) as child (childKeys.get(child) ?? child.path)}
          <TreeNode
            node={child}
            {entryIndexes}
            {duplicatePaths}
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
  ><button type="button" data-select={index} title={entry.pathname} onclick={() => onselect(index)}>{node.name}{#if duplicateBadge !== null}<span
        class="dup-badge"
        title={duplicateBadge.title}>{duplicateBadge.text}</span
      >{/if}</button>
    <small>{formatBytes(entry.size)}</small>{#if entry.size > 0}{" "}<button
        type="button"
        data-save={index}
        onclick={() => onsave(index)}>Save</button
      >{/if}</li
  >
{:else}
  <li>{node.name}</li>
{/if}

<style>
  /* Tree row skin. Every list this component renders is nested under a
     folder, so the child indent lives here; the root list is TreePane's.
     The .pane-line primitive and the button/table bases are global. */

  /* One line per row on fixed tracks: the name flexes and truncates, the
     size column and the action column hold the same right edge on every
     row, so nothing shifts between rows or between file and folder rows. */
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 64px;
    column-gap: 6px;
    align-items: center;
    min-height: 26px;
    color: var(--ink);
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0 0 0 16px;
  }

  /* File rows highlight on hover; folder rows carry their subtree, so their
     hover lands on the summary, not on the wrapping li. A selected row
     keeps its blue fill under the mouse -- the click that selects parks
     the pointer there, so hover must never repaint a selected row. */
  li:not(:has(> details)):not([data-entry-selected="true"]):hover {
    background: var(--hover-row);
  }

  li > details {
    grid-column: 1 / -1;
    min-width: 0;
  }

  details > summary {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 64px;
    column-gap: 6px;
    align-items: center;
    min-height: 26px;
    color: var(--ink);
    cursor: pointer;
    list-style: none;
  }

  details > summary::-webkit-details-marker {
    display: none;
  }

  details > summary::before {
    content: "";
    width: 0;
    height: 0;
    border-left: 5px solid var(--muted);
    border-top: 4px solid transparent;
    border-bottom: 4px solid transparent;
  }

  details[open] > summary::before {
    transform: rotate(90deg);
  }

  details > summary:hover {
    background: var(--hover-row);
  }

  .row-name {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The file name is the select trigger, like a Project window row: block
     layout so the ellipsis clips it, row-label skin, no button chrome. */
  li > button[data-select] {
    display: block;
    min-width: 0;
    min-height: 26px;
    padding: 0 4px;
    background: transparent;
    border: 0;
    border-radius: 0;
    color: var(--ink);
    font-size: 13px;
    line-height: 26px;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Folder Details and per-file Save stay quiet action buttons, right-aligned
     in their fixed track so every row shares one right edge. */
  summary button,
  button[data-save] {
    justify-self: end;
    min-height: 24px;
    padding: 0 6px;
    background: transparent;
    border: 0;
    color: var(--muted);
    font-size: 12px;
  }

  summary button:hover,
  button[data-save]:hover {
    background: var(--raised);
    color: var(--button-ink);
  }

  summary button:active,
  button[data-save]:active {
    background: var(--raised-pressed);
  }

  button[data-tree-more] {
    justify-self: start;
    font-size: 12px;
  }

  small {
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  /* Duplicate pathname badge: marks rows whose pathname another entry also
     carries, with the guid prefix so the duplicates stay distinguishable. */
  .dup-badge {
    color: var(--muted);
    font-size: 11px;
    white-space: nowrap;
  }

  /* Selected row: the Editor's blue fill with white text. Only file rows
     carry the marker -- a folder's Details button opens the details pane
     without painting its subtree row, as the string builder did. The
     details pane names the entry, so the state never rides on color
     alone. */
  li[data-entry-selected="true"]:not(:has(> details)) {
    background: var(--selected);
  }

  li[data-entry-selected="true"] > button[data-select],
  li[data-entry-selected="true"] > small {
    color: #ffffff;
  }

  li[data-entry-selected="true"] .dup-badge {
    color: #ffffff;
  }

  @media (max-width: 720px) {
    summary button,
    button[data-save] {
      min-height: 26px;
    }
  }
</style>
