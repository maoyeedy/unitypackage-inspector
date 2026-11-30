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

- Optional self-hostable HTTP API wrapping the same service layer, for team
  use cases that do want a server.
- Revisit packing (creating `.unitypackage` files), replacing the older
  one-off packer experiments.

## Quality

- Cross-browser E2E matrix (firefox, webkit) alongside chromium - add it
  with the Find milestone, which touches the most UI.
- A corpus of real-world packages as CI fixtures - grow it as Find and
  Compare need realistic inputs.
- Performance budgets and large-package stress fixtures - deliberately
  last: the fine-tune / test-iterate bench loop belongs after the feature
  suite, not mid-feature.
