# Roadmap

Direction markers for where this project goes next. This is intent, not
design; every item below gets its own design pass before implementation.

## Shipped in v0.1.0

- Drag & drop a single `.unitypackage`: parsed fully client-side, browsable
  as a file tree, with per-file metadata (GUID, importer, meta text, preview
  image) and per-file save.
- CLI (`upi inspect` / `upi extract`) for scripted, CI-friendly verification,
  with Unity-style `.meta` sidecar extraction.
- Headless Node API (`@upi/backend`) and a pure isomorphic parser
  (`@upi/core`).

## Shipped in v0.2.0

- The explorer shape: multi-package loading (drop many files, file picker,
  folder picker), left pane with the package list, right pane with the file
  tree, header actions (add, clear) and a footer with summary and details.
- Extract-all in the browser: save a whole package as a `.zip`, built by a
  zero-dependency STORE-method zip writer in core, with Unity-style `.meta`
  sidecars.
- Playwright E2E suite (chromium): drag & drop, tree browsing, details,
  per-file save, zip download, error paths, multi-package switching.
- Tar reader fuzz and property tests: randomized round-trips, single-byte
  corruption sweep, full truncation sweep.
- Layout-only CSS (grid, no colors or fonts) - still no design system.

## Shipped since v0.2.0 (unreleased)

- Streaming parse for multi-GB packages: streaming gzip + tar in core
  (`gunzipStream`, `readTarStream`, `scanUnityPackage`, `streamAssets`), a
  lazily-readable package index (`readAsset()`), CLI `inspect`/`extract` that
  never buffer a whole package, and a frontend that scans through
  `file.stream()` instead of whole-file ArrayBuffers. Small members (meta,
  preview, icon, manifest) are kept in memory up to a 1 MiB cap; the zip
  writer is unchanged - its streaming output belongs to the File System
  Access / performance work below.
- The styling pass: a Unity Editor-flavored design system
  (`docs/design.md` is the direction of record) with light and dark themes
  (dark by default, toggle in the header, choice persisted), a token set in
  `theme.css`, responsive behavior down to 390px, and the Editor-style
  drag-accepted affordance for drops.

## Next milestones

Direction of record for the order of the remaining work.

### Release v0.3.0

The streaming parser and the styling pass above are on main and unreleased;
cut v0.3.0 (release ritual in CLAUDE.md) before starting the next feature
chunk, so the suite builds on a shipped base.

### Find

Search and filtering across the file tree, sortable metadata columns, and
cross-package search over every loaded package. One milestone because the
streaming work makes trees huge - a multi-GB package can hold a hundred
thousand entries, and finding a file is now the biggest UX gap. Builds on
the streamed index: search matches pathname and meta text, never asset
bytes, so it never triggers an archive pass.

### Compare

Comparison view across loaded packages (added, removed, changed), diffing
the streamed indexes of two or more loaded packages.

### Extract without the zip ceiling

File System Access API as an extract target where the browser supports it:
assets stream straight to disk through `streamAssets`, no in-memory zip;
the zip download stays the fallback where the API is missing. Zip-writer
streaming output lands here too, if it is still needed once direct-to-disk
exists.

### Later, in whichever order demand picks

Not scheduled, and deliberately outside "the roadmap is complete": these
start only when someone asks for them.

- Optional self-hostable HTTP API wrapping the same service layer, for team
  use cases that do want a server.
- Revisit packing (creating `.unitypackage` files), replacing the older
  one-off packer experiments.

## Quality, grown with the milestones

- Cross-browser E2E matrix (firefox, webkit) alongside chromium - it lands
  with the Find milestone, which touches the most UI.
- A corpus of real-world packages as fixtures - grown as Find and Compare
  need realistic inputs, alongside the features that consume them.

## Open-ended tail, deliberately last

UX fine-tune and the fine-tune / test-iterate bench loop. Both are loops,
not items: neither has a completion bar, and neither starts until every
milestone above is wired and implemented. "The roadmap is complete" means
every milestone above has shipped; these two keep running after that, for
as long as the project is alive, and no release waits on them.

- UX fine-tune: iterate copy, spacing, keyboard flow and responsiveness
  against real usage, once all features exist and the UI underneath is no
  longer moving.
- Performance budgets and large-package stress fixtures: the fine-tune /
  test-iterate bench loop over scan, find, compare and extract.
