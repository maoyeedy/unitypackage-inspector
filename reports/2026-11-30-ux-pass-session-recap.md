# UX pass session recap -- 2026-11-30

The manual UX pass over the inspector web UI (the pass v0.4.0 is held for),
driven by the frontend-design skill with its unity preset. Backend layers
(`packages/core`, `packages/backend`, and the find/compare/extract logic in
`packages/frontend/src/{find,compare,extract}.ts`) were untouched by design;
every change below is UI surface (`index.html`, `theme.css`, `layout.css`,
`main.ts`, `render.ts`), its test contracts (`render.test.ts`,
`e2e/inspector.spec.ts`), and `docs/design.md`.

## Current state (uncommitted, on top of 6afb9db)

All changes sit in the working tree. Nothing is committed, per the
instruction to stop for confirmation.

Green at stop time:

- `npx biome check` -- 11 warnings, all the `noDescendingSpecificity`
  heuristic; 8 of them predate this pass, 3 added by it (same class: long
  descendant chains are this stylesheet's house style).
- `npm run typecheck` -- clean.
- `npm test` -- 142/142 (was 140; +2 net new tests: plural, tree selection).
- `npm run build` -- clean.
- `npm run test:e2e` -- 75/75 across chromium, firefox, webkit. One
  environment flake occurred once (`browserType.launch` timeout under
  three-browser parallel load; passed on retry; unrelated to the changes).

Open items at stop (from the round-5 review; deliberately left unfixed
when the session was stopped):

1. Diff table `Base`/`Other` headers: round 5 claims the two numeric
   column headers sit left while their values read right-aligned, and
   asks for a per-column `text-align`. NOT verified numerically before
   the stop -- this reviewer's absolute pixel claims have repeatedly
   needed a probe to adjudicate (see Review calibration). First action
   next session: probe the computed `text-align` and ink extents of
   those th/td pairs; if confirmed, right-align the two numeric headers.
2. Cosmetic, logged not blocking: ~300px of dead width between the Path
   and Base columns in the compare table at 1440px (Path is 54%);
   `NativeFormatImporter` still ellipsizes in the results Importer column.

Decision ledger (deliberate, with reasons -- do not re-litigate casually):

- Light-theme muted stays `#333333`. A lighter grey (`#666`) drops below
  the 4.5:1 text floor on the light panel; the weaker light-mode
  hierarchy is accepted.
- Disabled actions keep Unity's 40%-opacity idiom with a `title` tooltip;
  the click still answers in the status line. Disabled controls are exempt
  from the text contrast floor.
- The dark `asset.meta` block keeps Unity's well tokens (`#2A2A2A` fill,
  `#212121` border on `#282828` panel). Unity itself renders this faint
  on docked panes; the visible caption strip carries the grouping.
- `+`/`-`/`~` diff status markers stay neutral grey. No green clears
  4.5:1 on the light panel, so colored words are out; marker plus word
  scans like a merge tool.
- Motion: all color transitions removed. Selection, hover and press paint
  instantly, the Editor's way; with zero motion left, no
  `prefers-reduced-motion` override is needed.

## Font choice reasoning

The face was not an open axis. The unity preset prescribes Inter (fallback
Verdana, then system-ui) because the Unity Editor itself renders its UI in
Inter (Unity Foundations, which the preset was condensed from), and this
page's stated direction is to wear the Editor's language -- `docs/design.md`
pinned the stack (`"Inter", "Segoe UI", Verdana, system-ui`, 13px body,
12px floor) before this pass; the project doc wins over both the skill
baseline and any taste call.

Why the prescription is also correct on the merits, for a dense tool UI:

- Designed for small sizes: tall x-height and open apertures keep 12px
  labels and 12-13px body legible at the preset's floors.
- UI-grade glyph disambiguation (0/O, 1/l/I) and real tabular numerals
  (`font-variant-numeric: tabular-nums` on sizes, counts and table figures,
  which this pass added) -- the tree, results and diff are number-heavy.
- Neutral grotesque: a text-delivery face, not a personality -- the
  identity comes from the Editor's tokens and flat grammar, so the face
  must not compete with the chrome it imitates.
- One family carries display and text; the mono stack
  (`ui-monospace, "Cascadia Mono", Consolas`) stays on verbatim data only
  (GUID cell, `asset.meta` block), never labels or numbers.

The skill's tells file lists Inter as a second-wave "reflex" face for
generated pages. The tell is a question, not a ban; here the subject
answers it: the Editor's own face is the honest choice, the same way the
tokens are. That reasoning is why Inter stayed without a taste-file
consult.

No webfont is shipped, deliberately. The tool is offline-first (its
privacy line promises nothing leaves the machine, and the page hosts
anywhere -- Pages or the release zip), so it makes zero network requests:
Inter renders when locally installed, and `Segoe UI` (the Windows-native
UI face, the dev platform and likely audience) with Verdana carry the
metrics otherwise. Known upgrade path if exact-Editor fidelity is ever
wanted offline: inline an OFL Inter woff2 per the skill baseline's rule
(ship or inline, never a font CDN) -- rejected now as a size and
complexity cost for two fallback-friendly faces.

## What the pass changed

Batch 1 -- structure, copy, keyboard:

- Header labels became real buttons ("Add Packages...", "Add Folder...")
  so the keyboard can reach the pickers (labels were unreachable by Tab --
  an a11y floor bug). Copy went Title Case with ASCII ellipses on
  picker actions; counts pluralized ("2 packages", never "2 package(s)").
- Tree file rows: the file name is now the select trigger
  (Project-window row select); per-file "Details" button removed, folders
  keep a right-aligned one. Single-line rows: name flexes with ellipsis
  and a `title` of the full path; size and actions hold a stable right edge.
- Selected tree/package rows paint the Editor's blue with white text;
  the details pane names the entry, so state never rides on color alone.
  Package rows: full-row fill, a `[selected]` marker cell kept on every
  row so Remove stays on one right edge.
- Compare button: `aria-pressed` + a `--toolbar-checked` fill while on;
  unavailable actions (Compare with <2 packages, Clear All with nothing
  loaded) are `aria-disabled` at 40% with a tooltip, clickable, answering
  in the status line. Active sort column also wears the checked fill.
- Keyboard: Ctrl/Cmd+F focuses search, Escape reverts it; cross-package
  "Details" scrolls the details pane into view.
- Empty states invite the action: the package list's empty state carries
  an Add Packages... button; the contents pane says "Add or drop a
  .unitypackage to see its contents."
- Status copy: per-save/per-zip confirmations, honest "Nothing to clear."

Batch 2 -- review-driven fixes:

- Package-list selection painted only a clipped button; now the whole
  row (name + detail line) fills blue. The name button went block-layout
  so `text-overflow: ellipsis` actually clips.
- All color transitions removed (a 120ms selection fade made the blue
  paint look grey in element screenshots, and the Editor paints instantly).
- Results/diff tables: single-line rows, cells clip with ellipsis,
  columns retuned; summary pane split Entries/Files/Directories into
  single-line rows with a nowrap label column.
- Dark hover restored to Unity's `#676767` (was darkening `#4F4F4F`)
  via a new `--button-ink` token (Unity's brighter button text, `#EEEEEE`
  dark) so contrast still clears 4.5:1.
- Count lines and the compare summary became left-aligned pane strips on
  the content's edge; true empty states stay centered.
- Diff status words gained merge-tool markers ("+ added", "- removed",
  "~ changed"). Mobile header stacks (title line, wrapping button row);
  drag tint includes the pane title strips; `asset.meta` heading is a
  caption strip flush with its pre block.

Batch 3 -- the specificity bug and table fit:

- The real round-1/2 "no blue selection" mystery: the file-row hover
  rule had higher specificity (1,1,3) than the selected fill (1,1,2), and
  a click parks the pointer on the row -- so the selected row painted
  hover-grey until the mouse moved. The hover rule now excludes selected
  rows. Verified with a probe (hovered selected row computes the blue).
- Directories render "-" in size columns (results and diff), not "0 B".
- Results/diff columns retuned again so the Details button fits its cell
  (the earlier width clipped the button flush and read as a stray ".."),
  the mobile scrolled table widened to 580px min with mobile-specific
  column widths so "directory" survives whole, and plain diff column
  headers left-align (`th` centers by default; the results table hid this
  because its headers are buttons).
- Summary "Package" value clips with ellipsis instead of wrapping
  mid-word.

Docs: `docs/design.md` synced throughout -- token table
(`--toolbar-checked`, `--button-ink`, hover value), the rows/states/keyboard
section, the find/compare surfaces section, and the contrast paragraph
recomputed (ink on toolbar-checked 17.32/5.33; button-ink on raised-hover
16.83/4.87, on raised-pressed 10.90/5.95, on toolbar-checked 17.32/6.94).

## Workflow: the churn loop

Implement -> verify (lint, typecheck, unit, build, e2e) -> rebuild ->
serve the built page -> capture 23 screenshots (full page + focused
crops, dark + light, 1440 + 390, empty/loaded/details/search/results/
compare/drag/hover/focus) -> an explore agent reads the PNGs and reports
-> numeric probes adjudicate every claim against the live DOM -> fix ->
loop. Five rounds.

## Where the churn was worst

- The tree selection "regression" took three rounds to root-cause, and
  the root cause was CSS specificity (hover over selected), not the
  transition I first blamed. Each round the reviewer described the same
  paint differently (no fill / grey fill / blue in one shot only), and
  each description sounded plausible. The probe that finally pinned it
  took one hover and one `getComputedStyle` call.
- Shot 17 (focus ring) failed silently for three rounds because my
  capture used programmatic `.focus()` (no `:focus-visible`), then
  because Chromium's sequential focus navigation resumes from the last
  focused element after `blur()` -- so Tab landed on Clear All, byte-
  identical every time. The fix was a fresh page + one Tab, plus a
  probe printing `document.activeElement` at each step.
- Table columns at two viewports: three retune rounds, each fixing the
  previous round's trade-off (trailing column waste -> content truncation
  -> button clipping). The lesson: measure the widest real content
  ("directory", "NativeImporter", "Details" button) once and size the
  columns from those numbers, per breakpoint.

## Hardest to reach optimal

The state layer, not the visual language. The flat 1px-border grammar,
row rhythm, tokens and type were stable from batch 1 -- the reviewer's
verdict stayed "genuinely Unity-Editor-native" throughout. What took
nearly all the rounds: making every state paint correctly at the same
time (selection under hover, disabled vs enabled, hover direction in
dark, focus-visible), because states interact and each is one CSS
specificity accident away from wrong. The other hard one: contrast
floors vs Unity's own values -- Unity ships pairs that fail WCAG
(#676767 hover with grey text, light greens); every "just use Unity's
value" move needed either a token split (`--button-ink`) or a
deliberate documented refusal (light muted, status colors).

## Working as an image-blind model: Playwright + explore agent

Division of labor that worked:

- Playwright captured the evidence (full-page and element crops at 2x,
  both themes, mobile) and -- more importantly -- served as ground
  truth: `getBoundingClientRect`, `getComputedStyle`, `scrollWidth` vs
  `clientWidth`, and `document.activeElement` return numbers I can read.
- The explore agent read the PNGs and returned detailed, confident,
  partially wrong reports. Roughly: of its flagged defects, about half
  were real, a quarter were capture-method artifacts (programmatic
  focus, hover parked by the click, mid-transition paints), and a
  quarter were measurement misreads (an "overflow" that was the pane's
  padding at 2x, an empty-state "split" that was two side-by-side panes,
  a "7 vs 10 matches" that was two different fixture pairs).
- The loop only converged once I stopped treating its pixel claims as
  facts: every round's report went through a probe before CSS changed,
  and the reviewer got measured facts back with the next round's brief,
  which visibly improved its next report (round 5 opened by re-checking
  hashes and withdrawing its round-4 overflow claim unprompted).

What I would do differently: probe first, review second -- capture the
numeric geometry of any suspect region in the same pass as the
screenshots, and attach the numbers to the review brief from round 1.

## How the skill was run, and feedback to it

Procedure followed (frontend-design, unity preset):

1. Discover: subject, audience, primary action, artifact type (app/tool,
   compact, shell + panes).
2. Plan: read `references/unity.md` (it replaces the house values) and
   `references/baseline.md`; the project's own `docs/design.md` is the
   direction of record and won over both where they conflicted.
3. Review the plan against `references/tells.md` before code; none of
   the tells applied (no card kit, no gradients, mono only for verbatim
   data, no decorative motion).
4. Build in batches from tokens; keep the theme.css/layout.css split.
5. Purpose/honesty/function passes; `references/gates.md` before
   delivery; the a11y/mobile floors are checkable without eyes
   (computed styles, rects, scrollWidth), so I ran them as probes.

Feedback to the skill:

- The unity preset is the best part: concrete tokens, component specs
  and "Do not" rules made the visual language decidable without ever
  seeing a pixel. The disabled idiom, the checked fill, the ellipsis
  convention and "blue only for focus/pressed/selected" each resolved a
  real decision instantly.
- The skill says "taking screenshots to review if your environment
  supports it -- a picture is worth 1000 tokens", but gives no protocol
  for the case where the model cannot read images. That was the entire
  middle of this task. A short section on evidence review by proxy
  (capture set, an image-reading reviewer, numeric probes as the
  adjudicator, expected reviewer error modes) would have saved three of
  the five rounds.
- The tells/gates checklists work well for marketing-page tells but say
  nothing about the failure modes that actually dominated here: CSS
  specificity between state rules, `:focus-visible` keyboard heuristics,
  transition races in screenshots, `text-overflow` on flex containers,
  and fixed-layout column sizing per breakpoint. A "state layer" gate
  (every state pair rendered side by side: rest/hover/selected/disabled/
  focus) would have caught the specificity bug in round 1.
- The gates' "compare control states side by side in the screenshot" is
  exactly right and exactly what I would institutionalize: my capture
  script grew toward it ad hoc (empty vs loaded header, selected vs rest
  rows, hover, focus). Making it an explicit capture list is cheap.
- Overengineering risk is real and was mine, not the skill's: the skill
  defines no completion bar for a polish loop ("the loop itself never
  finishes" per the roadmap), so the loop needs an externally set
  stopping condition -- a fixed round budget, or a "clean verdict with
  zero new defects" bar agreed up front. Five rounds with a reviewer
  that finds something every round will always find something.
