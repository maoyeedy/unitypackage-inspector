<script module lang="ts">
  import type { TreeNode as TreeNodeData, UnityPackageIndexEntry } from "@upi/core";
  import type { DiffResult } from "./compare.js";
  import type { ResultsSort, SearchRow, SortKey } from "./find.js";

  /**
   * What the contents pane shows: the tree while browsing, the filtered tree
   * or the cross-package results while searching, the diff while comparing.
   */
  export type TreeView =
    | { kind: "idle" }
    | { kind: "nomatches"; query: string }
    | { kind: "results"; rows: SearchRow[]; sort: ResultsSort; packageCount: number }
    | {
        kind: "compare";
        baseName: string;
        otherName: string;
        diff: DiffResult;
        baseId: number;
        otherId: number;
      }
    | {
        kind: "tree";
        root: TreeNodeData<UnityPackageIndexEntry>;
        entryIndexes: Map<UnityPackageIndexEntry, number>;
        lazy: boolean;
        matched: number | null;
        total: number;
      };
</script>

<script lang="ts">
  import CompareView from "./CompareView.svelte";
  import SearchResults from "./SearchResults.svelte";
  import TreeNode, { DIRECT_CHILD_PAGE_SIZE } from "./TreeNode.svelte";

  interface Props {
    view: TreeView;
    selectedIndex: number | null;
    onselect: (index: number) => void;
    onsave: (index: number) => void;
    onsort: (key: SortKey) => void;
    onresultselect: (packageId: number, entryIndex: number) => void;
  }

  let { view, selectedIndex, onselect, onsave, onsort, onresultselect }: Props = $props();

  const children = $derived(view.kind === "tree" ? (view.root.children ?? []) : []);
  const first = $derived(children[0]);

  // Root-level paging. The pane rebuilt on every renderContent call, so the
  // page resets whenever the view object changes.
  let rootLimit = $state(DIRECT_CHILD_PAGE_SIZE);
  $effect(() => {
    view;
    rootLimit = DIRECT_CHILD_PAGE_SIZE;
  });
</script>

{#key view}
  {#if view.kind === "idle"}
    <p class="pane-empty">Add or drop a .unitypackage to see its contents.</p>
  {:else if view.kind === "nomatches"}
    <p class="pane-empty">No matches for "{view.query}".</p>
  {:else if view.kind === "results"}
    <SearchResults
      rows={view.rows}
      sort={view.sort}
      packageCount={view.packageCount}
      {onsort}
      onselect={onresultselect}
    />
  {:else if view.kind === "compare"}
    <CompareView
      baseName={view.baseName}
      otherName={view.otherName}
      diff={view.diff}
      baseId={view.baseId}
      otherId={view.otherId}
      onselect={onresultselect}
    />
  {:else}
    {#if view.matched !== null}
      <p class="pane-line">{view.matched} of {view.total} entries match.</p>
    {/if}
    {#if children.length === 0}
      <p class="pane-empty">The package is empty.</p>
    {:else if view.lazy && children.length === 1 && first !== undefined && first.type === "dir"}
      <ul>
        <TreeNode
          node={first}
          entryIndexes={view.entryIndexes}
          {selectedIndex}
          lazy={true}
          initialOpen={true}
          {onselect}
          {onsave}
        />
      </ul>
    {:else}
      <ul>
        {#each children.slice(0, view.lazy ? rootLimit : children.length) as child (child.path)}
          <TreeNode
            node={child}
            entryIndexes={view.entryIndexes}
            {selectedIndex}
            lazy={view.lazy}
            initialOpen={!view.lazy}
            {onselect}
            {onsave}
          />
        {/each}
        {#if view.lazy && rootLimit < children.length}
          <li class="tree-more"><button
              type="button"
              data-tree-more={view.root.path}
              data-offset={rootLimit}
              onclick={() => (rootLimit += DIRECT_CHILD_PAGE_SIZE)}>Show more ({children.length - rootLimit} remaining)</button
            ></li>
        {/if}
      </ul>
    {/if}
  {/if}
{/key}

<style>
  /* Contents pane skin: the root list, the Show more row and the root-level
     folder titles. Row skin lives in TreeNode; the .pane-line and
     .pane-empty primitives are global. */

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  /* The Show more row shares the row grid so its button sits on the same
     tracks as the rows above it. */
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 64px;
    column-gap: 6px;
    align-items: center;
    min-height: 26px;
    color: var(--ink);
  }

  /* Root-level folder titles read as headers; deeper rows stay regular.
     The li, details and summary are rendered by the TreeNode child, hence
     the :global parts. */
  ul > :global(li) > :global(details) > :global(summary) {
    font-weight: 600;
  }

  button[data-tree-more] {
    justify-self: start;
    font-size: 12px;
  }
</style>
