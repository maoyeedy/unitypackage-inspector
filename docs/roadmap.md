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

## Shipped in v0.3.0

- Streaming parse for multi-GB packages: streaming gzip + tar in core
  (`gunzipStream`, `readTarStream`, `scanUnityPackage`, `streamAssets`), a
  lazily-readable package index (`readAsset()`), CLI `inspect`/`extract` that
  never buffer a whole package, and a frontend that scans through
  `file.stream()` instead of whole-file ArrayBuffers. Small members (meta,
  preview, icon, manifest) are kept in memory up to a 1 MiB cap.
- The styling pass: a Unity Editor-flavored design system
  (`docs/design.md` is the direction of record) with light and dark themes
  (dark by default, toggle in the header, choice persisted), a token set in
  `theme.css`, responsive behavior down to 390px, and the Editor-style
  drag-accepted affordance for drops.

## Shipped since v0.3.0 (unreleased)

- Find: a search bar over the tree. Scope "This package" filters the tree
  in place (matching files keep their ancestors, a matching directory keeps
  its subtree); scope "All packages" is a flat results table across every
  loaded package with sortable columns (package, path, type, size,
  importer). Matches run on pathname and meta text over the streamed
  index - never asset bytes, never an archive pass.
- Compare: a header button diffs two loaded packages on their indexes:
  added, removed and changed pathnames (size, guid or meta text differ),
  grouped by status with per-side sizes and details buttons.
- Extract without the zip ceiling: "Extract to folder" streams a package
  straight to a picked directory through the File System Access API with
  Unity-style `.meta` sidecars, same defaults as the CLI - no in-memory
  zip, and browsers without the API never see the button. The zip fallback
  now streams too: `createZipStream` in core writes the archive entry by
  entry with data descriptors, and the browser feeds the chunks into Blob
  parts instead of building the zip in the JS heap. The streamed archive
  is verified extractable by system bsdtar in the test suite.
- Quality grown with the milestones: the E2E matrix now runs chromium,
  firefox and webkit; the fixture corpus grew a third package sharing
  paths with the sample, so find and compare test against realistic
  shared-path inputs.

## State of the roadmap

Every scheduled milestone above is implemented. What remains is the
demand-ordered section (nothing starts there until someone asks) and the
open-ended tail (it has no completion bar). The natural next step is the
release cut that ships Find, Compare and Extract, before any
demand-ordered item starts.

### Later, in whichever order demand picks

Not scheduled, and deliberately outside "the roadmap is complete": these
start only when someone asks for them.

- Optional self-hostable HTTP API wrapping the same service layer, for team
  use cases that do want a server.
- Revisit packing (creating `.unitypackage` files), replacing the older
  one-off packer experiments.
- Real-world packages in the fixture corpus: the generated corpus covers
  find and compare today; real packages join it when they are at hand.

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
