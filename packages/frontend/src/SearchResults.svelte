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

<style>
  /* Results table skin. The table base, caption strip and .pane-line
     primitive are global. */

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
    /* Plain th text centers by default; every column header sits on its
       column's left edge, matching the sort buttons and the values. */
    text-align: left;
  }

  thead button {
    justify-content: flex-start;
    width: 100%;
    min-height: 26px;
    padding: 0 12px;
    background: transparent;
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    text-align: left;
  }

  /* The active sort column wears the checked fill; the ASCII marker and
     aria-sort carry the same state without color. */
  thead th[aria-sort] button {
    background: var(--toolbar-checked);
  }

  tbody tr:hover {
    background: var(--hover-row);
  }

  /* Column widths from measured content at a 746px pane (1440 viewport):
     longest real cell text plus the 16px cell padding, per column --
     "second.unitypackage" 137.8px, "directory" 66.9px, "8 KiB" 46px,
     "NativeFormatImporter" 140.1px, the Details button 76.5px. The
     remaining headroom sits on Path, the only unbounded column. */
  thead th:nth-child(1) {
    width: 19%;
  }

  thead th:nth-child(2) {
    width: 35.3%;
  }

  thead th:nth-child(3) {
    width: 9.2%;
  }

  thead th:nth-child(4) {
    width: 6.5%;
  }

  thead th:nth-child(5) {
    width: 19%;
  }

  thead th:nth-child(6) {
    width: 11%;
  }

  /* The pane scrolls horizontally on narrow viewports (layout.css), so the
     scrolled table can afford wider content columns there: the type word
     and the importer name must survive at the scrolled width. */
  @media (max-width: 720px) {
    thead th:nth-child(1) {
      width: 16%;
    }

    thead th:nth-child(2) {
      width: 26%;
    }

    thead th:nth-child(3) {
      width: 13%;
    }

    thead th:nth-child(4) {
      width: 9%;
    }

    thead th:nth-child(5) {
      /* NativeFormatImporter measured 140px with padding; 22% of the
         640px scrolled width keeps it whole. */
      width: 22%;
    }

    thead th:nth-child(6) {
      width: 14%;
    }
  }
</style>
