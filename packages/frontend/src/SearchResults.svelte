<script lang="ts">
  import type { ResultsSort, SearchRow, SortKey } from "./find.js";
  import { formatEntrySize, plural } from "./format.js";

  interface Props {
    rows: SearchRow[];
    sort: ResultsSort;
    packageCount: number;
    onsort: (key: SortKey) => void;
    onselect: (packageId: number, entryIndex: number) => void;
  }

  let { rows, sort, packageCount, onsort, onselect }: Props = $props();

  const COLUMNS: Array<{ key: SortKey; label: string }> = [
    { key: "package", label: "Package" },
    { key: "path", label: "Path" },
    { key: "type", label: "Type" },
    { key: "size", label: "Size" },
    { key: "importer", label: "Importer" },
  ];

  /** The active column wears the checked fill; the ASCII marker and
   * aria-sort carry the same state without color. */
  function marker(key: SortKey): string {
    if (sort.key !== key) {
      return "";
    }
    return sort.direction === "asc" ? " ^" : " v";
  }
</script>

<p class="pane-line">{plural(rows.length, "match")} across {plural(packageCount, "package")}.</p>
<table class="search-results">
  <caption>Search results</caption>
  <thead>
    <tr>
      {#each COLUMNS as column (column.key)}
        <th
          scope="col"
          aria-sort={sort.key === column.key
            ? sort.direction === "asc"
              ? "ascending"
              : "descending"
            : undefined}
        >
          <button type="button" data-sort={column.key} onclick={() => onsort(column.key)}
            >{column.label}{marker(column.key)}</button
          >
        </th>
      {/each}
      <th scope="col"></th>
    </tr>
  </thead>
  <tbody>
    {#each rows as row (row.packageId + ":" + row.entryIndex)}
      <tr>
        <td>{row.packageName}</td>
        <td>{row.entry.pathname}</td>
        <td>{row.entry.isDirectory ? "directory" : "file"}</td>
        <td>{formatEntrySize(row.entry)}</td>
        <td>{row.entry.metaInfo?.importer ?? ""}</td>
        <td
          ><button
            type="button"
            data-result-select="{row.packageId}:{row.entryIndex}"
            onclick={() => onselect(row.packageId, row.entryIndex)}>Details</button
          ></td
        >
      </tr>
    {/each}
  </tbody>
</table>
