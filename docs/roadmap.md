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

Every scheduled feature milestone above is implemented. What remains:
the v0.4.0 cut (held for the manual UX tuning pass below), one scheduled
Hardening milestone, the demand-ordered section (nothing starts there
until someone asks) and the open-ended tail (no completion bar).

### Release v0.4.0, held for the UX tuning pass

The Find/Compare/Extract suite above is on main and unreleased. The
first UX fine-tune pass is underway by hand; cut v0.4.0 once that pass
settles, so the release ships the tuned UI. The bump is minor, not
patch: the release carries new user-facing features, and this project's
own history (v0.2.0, v0.3.0) bumps the minor for a feature suite. A
v0.3.1 would mislabel it. Tune-only fixes after the cut are v0.4.x
patches.

### Hardening: large packages end to end

Scheduled and bounded, promoted out of the open-ended bench loop because
each item has a completion bar. It lands after the v0.4.0 cut, so
hardening builds on a shipped base.

- Tree DOM at scale: the whole tree renders as one `innerHTML` string
  today, so a 100k-entry package puts every node in the DOM on load and
  on every re-render. Done when a large generated fixture browses and
  filters without long tasks (lazy or collapsed rendering, measured).
- Extract feedback: multi-GB extraction is silent today - the status
  line updates only before and after the whole run. Done when it reports
  per-file progress and a cancel stops the pass mid-stream.
- Browser-driven extract E2E: the native directory picker cannot be
  automated, so an E2E injects a scripted picker and drives the real
  page flow. Done when extract-to-folder runs in the E2E suite on all
  three browsers.
- Performance budgets with an oracle: scan, filter, compare and extract
  budgets over the large fixture, measured against an oracle
  independent of the code and enforced in CI. Done when crossing a
  budget fails the build.

### Later, in whichever order demand picks

Not scheduled, and deliberately outside "the roadmap is complete": each
starts only when its trigger fires. The first two leave the project's
core stance - files never leave the machine - which is why they wait for
demand instead of shipping unasked.

- Self-hostable HTTP API wrapping the same service layer - trigger: a
  team asks for shared, server-side inspection.
- Revisit packing (creating `.unitypackage` files) - trigger: a real
  need to produce packages; replaces the older one-off packer
  experiments.
- Deep compare or N-way compare - trigger: someone needs content-hash
  diffs or three-way views. The pairwise index diff is the shipped
  surface; deep compare would read asset bytes, on explicit demand.
- Real-world packages in the fixture corpus - trigger: real packages at
  hand. The generated corpus covers find and compare today.

## Open-ended tail, deliberately last

UX fine-tune and the fine-tune / test-iterate bench loop. Both are loops,
not items: neither has a completion bar, and neither gates a milestone -
the one deliberate exception being that the v0.4.0 cut waits for the
current UX pass to settle. "The roadmap is complete" means every
milestone above has shipped; these two keep running after that, for as
long as the project is alive.

- UX fine-tune: running now, by hand, ahead of the v0.4.0 cut - copy,
  spacing, keyboard flow, responsiveness against real usage. The loop
  itself never finishes.
- The fine-tune / test-iterate bench loop over scan, find, compare and
  extract - scoped after Hardening to re-running its budgets against new
  work, plus the continuous copy and keyboard polish above.
