<script lang="ts">
  type Theme = "light" | "dark";

  function currentTheme(): Theme {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }

  // The pre-paint script in index.html owns the initial theme; this state
  // mirrors it so the toggle label stays reactive.
  let theme = $state<Theme>(currentTheme());

  function toggleTheme(): void {
    const next: Theme = theme === "dark" ? "light" : "dark";
    theme = next;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("upi-theme", next);
    } catch {
      // Storage can be blocked (private mode); the choice still applies now.
    }
  }
</script>

<main>
  <header>
    <h1>Unity Package Inspector</h1>
    <p class="actions">
      <button type="button" id="add-files">Add Packages...</button>
      <button type="button" id="add-folder">Add Folder...</button>
      <button type="button" id="compare">Compare</button>
      <button type="button" id="clear">Clear All</button>
      <button type="button" id="theme-toggle" onclick={toggleTheme}
        >{theme === "dark" ? "Light" : "Dark"}</button
      >
    </p>
    <input hidden type="file" id="file" multiple accept=".unitypackage,.gz" />
    <input hidden type="file" id="folder" webkitdirectory={true} multiple />
  </header>
  <div id="layout">
    <aside>
      <h2>Packages</h2>
      <div id="package-list" class="pane-body"></div>
    </aside>
    <section>
      <h2 id="content-title">Contents</h2>
      <div id="tree-toolbar" class="pane-toolbar">
        <input type="search" id="search" placeholder="Search files" aria-label="Search files" />
        <select id="search-scope" aria-label="Search scope">
          <option value="package">This package</option>
          <option value="all">All packages</option>
        </select>
        <select id="compare-base" aria-label="Base package" hidden></select>
        <span id="compare-vs" hidden>vs</span>
        <select id="compare-other" aria-label="Compare against" hidden></select>
      </div>
      <div id="tree" class="pane-body"></div>
    </section>
    <div id="summary">
      <h2>Summary</h2>
      <div id="summary-body" class="pane-body"></div>
    </div>
    <div id="details">
      <h2>Details</h2>
      <div id="details-body" class="pane-body"></div>
    </div>
  </div>
  <div id="statusbar">
    <p
      id="status"
      role="status"
      aria-live="polite"
      title="Ready. Drop .unitypackage files anywhere to inspect them."
    >
      Ready. Drop .unitypackage files anywhere to inspect them.
    </p>
    <p id="privacy">Files never leave your browser.</p>
  </div>
</main>
