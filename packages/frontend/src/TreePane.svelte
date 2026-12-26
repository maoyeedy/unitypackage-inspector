<script lang="ts">
  import Icon from "./Icon.svelte";
  import { formatBytes } from "./format.js";
  import { pathKey } from "@upi/core";
  import { cutText } from "./kit/cutText.js";
  import List from "./kit/List.svelte";
  import { closedAtStart, DIRECT_CHILD_PAGE_SIZE, listNodes, type RowNode, type TreeView } from "./treeview.js";

  interface Props {
    view: Extract<TreeView, { kind: "tree" }>;
    selectedIndex: number | null;
    /** The entry to show, or null for a row that has none. */
    onselect: (index: number | null) => void;
  }

  let { view, selectedIndex, onselect }: Props = $props();

  // How far each long folder has been paged, and the row without an entry
  // that is selected. The pane is rebuilt for every new view, so both reset.
  let limits = $state.raw<ReadonlyMap<string, number>>(new Map());
  let bare = $state<string | null>(null);
  let list = $state<{ focus: () => void }>();
  let nodes = $derived(listNodes(view.root, view.entryIndexes, view.lazy, limits));
  // Only the first build decides: what the user opened stays open.
  // svelte-ignore state_referenced_locally
  let closed = $state.raw<ReadonlySet<string>>(closedAtStart(nodes, view.lazy));

  let ids = $derived.by(() => {
    const found = new Map<number, string>();
    const walk = (list: readonly RowNode[]): void => {
      for (const node of list) {
        if (node.index !== undefined) found.set(node.index, node.id);
        if (node.children !== undefined) walk(node.children);
      }
    };
    walk(nodes);
    return found;
  });
  let selected = $derived.by(() => {
    if (bare !== null) return [bare];
    const id = selectedIndex === null ? undefined : ids.get(selectedIndex);
    return id === undefined ? [] : [id];
  });

  function find(list: readonly RowNode[], id: string): RowNode | undefined {
    for (const node of list) {
      if (node.id === id) return node;
      const inner = node.children === undefined ? undefined : find(node.children, id);
      if (inner !== undefined) return inner;
    }
    return undefined;
  }

  function choose(node: RowNode): void {
    bare = node.index === undefined ? node.id : null;
    onselect(node.index ?? null);
  }

  /** Pages the folder of a "more" row and selects the first row it adds. */
  function showMore(more: NonNullable<RowNode["more"]>): void {
    limits = new Map(limits).set(more.folder, more.limit + DIRECT_CHILD_PAGE_SIZE);
    const siblings = more.folder === "" ? nodes : (find(nodes, more.folder)?.children ?? []);
    const added = siblings[more.limit];
    if (added === undefined) return;
    // A folder that arrives with a page starts as the others did.
    if (view.lazy) closed = new Set([...closed, ...closedAtStart(siblings.slice(more.limit), true)]);
    choose(added);
  }

  function select(_: string[], cursor: string): void {
    const node = find(nodes, cursor);
    // Moving onto a "more" row loads nothing; Enter or its link does.
    if (node !== undefined && node.more === undefined) choose(node);
  }

  /** Enter and double click: page a "more" row, open or close a folder. */
  function activate(id: string): void {
    const node = find(nodes, id);
    if (node?.more !== undefined) showMore(node.more);
    else if (node?.children !== undefined) toggle(id);
  }

  function toggle(id: string): void {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    closed = next;
  }

  function duplicate(node: RowNode): string | null {
    const entry = node.entry;
    return entry !== undefined && view.duplicatePaths.has(pathKey(entry.pathname)) ? entry.guid : null;
  }
</script>

<List bind:this={list} label="Package contents" tree {nodes} {selected} onselect={select} {closed} ontoggle={toggle} onactivate={activate}>
  {#snippet row(node: RowNode)}
    {#if node.more !== undefined}
      <span class="k-caret is-leaf" aria-hidden="true"></span>
      {const more = $derived(node.more)}
      <button
        type="button"
        class="k-link"
        tabindex="-1"
        onclick={(event) => {
          event.stopPropagation();
          // The link goes away with its page, so the list takes the focus back.
          list?.focus();
          showMore(more);
        }}>{node.name}</button
      >
    {:else}
      {const guid = $derived(duplicate(node))}
      <Icon name={node.children === undefined ? "file-text" : "folder"} />
      <span class="k-row-name" {@attach cutText(node.name)}>{node.name}</span>
      {#if guid !== null}<span
          class="k-tag is-info"
          title="Duplicate pathname: guid {guid} shares this path with another entry"
          >Duplicate {guid.slice(0, 8)}</span
        >{/if}
      {#if node.children === undefined && node.entry !== undefined}<span class="k-row-meta"
          >{formatBytes(node.entry.size)}</span
        >{/if}
    {/if}
  {/snippet}
</List>
