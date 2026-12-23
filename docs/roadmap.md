# Roadmap

Planning doc for the unitypackage-inspector. Layout convention: ../../scope.md, "Member layout".

## Now

The stage-2 Svelte 5 migration and the stage-0 prune pass are done:
every pane is a Svelte 5 component, the product is dark-only, and the
Playwright e2e suite and the perf bench were parked by deletion (533a0ea)
-- re-derived from the redesign picks later, not resurrected. Blocked on:
the farm redesign sessions 1-3, pending -- see ../../design-handoff.md.

## Decisions

Locked; settled means settled.

- **Zero runtime dependencies** across all packages; parsers and zip writers
  are hand-rolled on purpose.
- **Streaming-first parse:** one pass, small members in memory (1 MiB cap),
  assets lazy via `readAsset` / `streamAssets`.
- **Files never leave the machine:** fully client-side page, no uploads.
- **Modern browsers only** (`DecompressionStream`, `file.stream()`); no
  polyfills by design.
- **No npm packages are published**, by design.
- **Demand-triggered items wait for their trigger** (see Open); nothing there
  is scheduled.
- **Redesign direction (owner-confirmed 2026-12-23, farm design round 05):**
  two-pane layout -- contents workspace plus inspector -- with a searchable
  package switcher in the top bar and Contents / Findings / Compare tabs;
  checking is the primary job (open on Contents, findings count on the tab);
  extraction keeps duplicate pathnames with a " (2)" suffix and reports it;
  folders paint a selection marker; the project-folder (Assets) GUID check is
  the next feature after the redesign.

## Shipped

Oldest first; history, not current state:

- v0.1.0: client-side `.unitypackage` parse with tree browse and per-file
  save; `upi` CLI (`inspect` / `extract`); headless `@upi/backend` and pure
  `@upi/core` parser.
- v0.2.0: multi-package explorer, zip extract-all, Playwright e2e suite
  (chromium), tar reader fuzz and property tests.
- v0.3.0: streaming parse for multi-GB packages; Unity Editor-flavored design
  system with light and dark themes (both since removed by the stage-0
  prune).
- v0.4.0: find, compare, streamed extract-to-folder plus streaming zip
  fallback, three-engine e2e matrix, manual UX pass.
- Hardening: lazy paginated tree rendering, per-file extract progress with
  mid-stream cancel, browser-driven extract e2e, perf budgets with an oracle
  in CI.
- Stage-2 Svelte 5 migration (slices 1-6, squash-merged to `main` on
  2026-12-22 via PR #2): all panes as Svelte 5 components, controller in
  `App.svelte`, `render.ts` retired, skin in scoped styles with tokens in
  `tokens.css`.
- Stage-0 prune (533a0ea): dark-only (pre-paint theme script, header toggle,
  light token set removed); parked by deletion -- the UI-pinning tests,
  `perf.budget.ts` and the Playwright e2e suite; recoverable from git
  history, rewrite from the redesign picks later, do not resurrect.

## Open

Not scheduled; each starts only when its trigger fires. The first two leave
the core stance -- files never leave the machine -- which is why they wait
for demand:

- Self-hostable HTTP API wrapping the same service layer -- trigger: a team
  asks for shared, server-side inspection.
- Revisit packing (creating `.unitypackage` files) -- trigger: a real need to
  produce packages.
- Deep or N-way compare -- trigger: someone needs content-hash diffs or
  three-way views; the pairwise index diff is the shipped surface.
- Real-world packages in the fixture corpus -- trigger: real packages at
  hand; the generated corpus covers find and compare.
- Parser hardening from verified real-world quirks (research 2026-12-23):
  read only the first `pathname` line (trailing "00"/hash lines occur in real
  packages); accept plain tar as well as gzip; strip a "./" archive-root
  prefix (macOS repacks); tolerate non-GUID root entries (`packagemanagermanifest`
  = `Packages/manifest.json` plus dependencies JSON, `.icon.png`, macOS `._`
  files); sanitize traversal (including the trailing-space variant), absolute
  paths (old SDK exports leak them) and invalid characters; surface duplicates
  and case collisions instead of overwriting.
- White-space features verified unclaimed by competitors (research
  2026-12-23): two-package content-hash diff (EasyExtract matches by path
  only; Zovo Pro's method unstated); optional-.meta multi-select extraction
  (only the paid desktop tool Packyderm has it); a GUID/hash-aware
  project-overwrite check in a browser tool (ToolkitsLab compares paths
  case-sensitively and never reads folder contents).
- Project-folder check -- read the user's Assets folder (webkitdirectory,
  works in all major browsers) and match entries by GUID from their `.meta`
  files; next feature after the redesign ships. Writing to a chosen folder is
  Chromium-only; Firefox and Safari get a Download ZIP instead.

## Tail

Open-ended loops, no completion bar; neither gates a milestone:

- UX fine-tune: copy, spacing, keyboard flow, responsiveness against real
  usage, by hand. The loop never finishes.
- Bench loop over scan, find, compare and extract: resumes only when the
  budgets are re-derived after the redesign (the stage-0 prune deleted
  `perf.budget.ts`).
