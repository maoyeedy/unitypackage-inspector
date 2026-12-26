<script lang="ts">
  import type { ResultsSort, SearchRow, SortKey } from "./find.js";
  import { formatEntrySize } from "./format.js";

  interface Props {
    rows: SearchRow[];
    sort: ResultsSort;
    onsort: (key: SortKey) => void;
    onselect: (packageId: number, entryIndex: number) => void;
  }

  let { rows, sort, onsort, onselect }: Props = $props();

  const COLUMNS: Array<{ key: SortKey; label: string }> = [
    { key: "package", label: "Package" },
    { key: "path", label: "Path" },
    { key: "type", label: "Type" },
    { key: "size", label: "Size" },
    { key: "importer", label: "Importer" },
  ];
</script>

<div class="scroller">
  <table class="k-table" aria-label="Search results">
    <thead>
      <tr>
        {#each COLUMNS as column (column.key)}
          <th
            scope="col"
            class={column.key}
            aria-sort={sort.key === column.key
              ? sort.direction === "asc"
                ? "ascending"
                : "descending"
              : undefined}
          >
            <button type="button" class="k-sort" data-sort={column.key} onclick={() => onsort(column.key)}
              >{column.label}<span class="k-caret" aria-hidden="true"></span></button
            >
          </th>
        {/each}
        <th scope="col" class="open"></th>
      </tr>
    </thead>
    <tbody>
      {#each rows as row (row.packageId + ":" + row.entryIndex)}
        <tr>
          <td title={row.packageName}>{row.packageName}</td>
          <td title={row.entry.pathname}>{row.entry.pathname}</td>
          <td>{row.entry.isDirectory ? "folder" : "file"}</td>
          <td>{formatEntrySize(row.entry)}</td>
          <td title={row.entry.metaInfo?.importer}>{row.entry.metaInfo?.importer ?? ""}</td>
          <td
            ><button
              type="button"
              class="k-link"
              data-result-select="{row.packageId}:{row.entryIndex}"
              onclick={() => onselect(row.packageId, row.entryIndex)}>Details</button
            ></td
          >
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .scroller {
    overflow-x: auto;
    padding: 0 var(--pad-pane);
  }

  table {
    min-width: 560px;
  }

  td {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .package {
    width: 19%;
  }

  .type {
    width: 56px;
  }

  .size {
    width: 72px;
  }

  .importer {
    width: 19%;
  }

  .open {
    width: 56px;
  }
</style>
