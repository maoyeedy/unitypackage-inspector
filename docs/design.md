# Design system: Unity-native inspector

Unity-native inspector: flat, dark, honest. The page wears the Unity Editor's
visual language -- flat panels, 1px border depth, blue only for
selection/focus/pressed -- because the audience lives in that language. It is
a web tool, not Editor cosplay: no invented Editor windows or chrome.

This contract consolidates three sources: the project's own v0.4 design, the
Unity Editor dark contract of `Tools/web/DESIGN.md` (coaster web tools), and
the contract of `unity-serve-cli/DESIGN.md`. The consolidation section below
records what was adopted from each and what was deliberately left out.

## Consolidation decisions

Adopted:

- **One window, no page scroll (both sources).** The page is a single
  Editor-style window: header toolbar, a pane grid that fills the viewport,
  and a status bar. Panes scroll inside their own bodies, so no state change
  can move the window chrome. The four panes sit in one grid with named
  areas, so the top and bottom rows share column tracks by construction and
  can never drift apart.
- **Status bar with reserved space (both sources).** One fixed-height line at
  the bottom; the message never wraps, so a one-line state and a busy
  progress state occupy the same box. The full message rides in the `title`;
  the line ellipsizes. Status carries state as word plus color (`ok`,
  `error`), never color alone.
- **Stable geometry invariants (unity-serve).** Hover, focus, pressed and
  selection change only paint, never layout. Row tracks are fixed widths, so
  size and action columns hold one right edge across all rows. Selection
  repaints in place (package list and tree), so the activated control keeps
  focus and no row moves.
- **Always-present panes with idle copy (unity-serve list semantics,
  baseline space reservation).** Summary and Details never appear or
  disappear; an idle pane invites the action that fills it. Selecting the
  first entry no longer grows the layout.
- **One reserved toolbar slot per pane.** The find controls and the compare
  selects swap inside the same box, so entering or leaving compare mode
  never adds or removes a row.
- **Control boundaries lifted to 3:1 (unity-serve color contract, WCAG
  1.4.11).** Button, input and select borders clear 3:1 against every fill
  they border, in both themes. Pane hairlines stay at Unity's decorative
  values; they never carry state on their own.
- **Executable contrast contract (unity-serve).**
  `packages/frontend/src/design-contract.test.ts` computes every real pair
  from the tokens in `theme.css` and asserts the floors; the ratios below are
  minima across those pairs, evaluated without rounding.
- **Extract busy state without re-render (unity-serve refresh
  serialization, adapted).** The Extract button keeps focus with
  `aria-disabled` + `aria-busy` at 40% opacity and a title that says why;
  Cancel appears beside it. Repeated activation is ignored silently on
  purpose: the status line is showing live progress and must not be
  overwritten.
- **Editor keyboard flow, extended.** Ctrl+F focuses find, Escape clears a
  nonempty query and returns focus to the package list when the query is
  already empty, Up/Down/Home/End move between package rows without
  wrapping, Enter activates.
- **Tap floors (both sources).** Controls are 24px, 26px at narrow widths,
  and the primary action (Add Packages) is 44px below 720px.

Deliberately not adopted, with reasons:

- Chart series palette, chart helpers, cross-server nav probing, ARIA
  tabstrip: this tool has no charts, no tabs and one page.
- A third "minimal" theme: light and dark already cover the demand; a third
  theme is surface without a user.
- Self-hosted Inter woff2: the project stance is zero network requests and
  offline-first; the font stack uses Inter when locally installed and falls
  back to Segoe UI/Verdana/system-ui otherwise. No font CDN, ever.
- Unfocused grey selection, alternate row striping, a persisted splitter:
  single-window tool without dockable panes; each adds state without a
  user demand.
- Live-data freshness states, SSE, refresh versioning: no live data here.
  Only the busy-serialization pattern was borrowed, for extract.
- Separate pane-titlebar tokens: one strip role (the toolbar token) is
  enough; the Editor's titlebar/toolbar split is a 2-value difference that
  buys nothing here.
- Lifting pane hairlines to 3:1: they are decorative region separators in
  Unity's language and never identify a control; control boundaries are the
  ones that must clear 3:1, and those are lifted.

## Layout: the window grammar

`index.html` is one `<main>` grid with three rows: `header`, `#layout`,
`#statusbar`. On desktop `main` is `100dvh` and the page never scrolls.

`#layout` is a single grid with named areas:

```
"packages contents"
"summary  details"
```

- Columns: `minmax(260px, 1fr) 4fr` -- the docked package list and the working
  surface.
- Rows: `minmax(120px, 3fr) minmax(120px, 2fr)` -- fixed fractions, so
  selecting an entry or toggling a mode changes what a pane scrolls, never
  how much room it has. The 120px floors keep short viewports usable; below
  them the page scrolls instead of collapsing.
- Gap 8px, padding 8px; the ground shows through as a thin channel between
  panes. Depth comes from 1px borders and background darkening, never
  shadows.

Every pane is a flex column: a fixed title strip (`h2`) over a scrolling body
(`.pane-body`). Strips are static elements in `index.html`; only bodies are
re-rendered. Strips are single-line with an ellipsis and carry their full
text in `title`, so a long single-word package name in the content title
clips instead of widening the pane. A table that sits directly under its pane's strip names itself
with `aria-label` instead of a `caption` -- one strip per pane, never two
stacked. Tables embedded in the multi-content tree pane (search results,
differences) keep their caption strips.

At 720px and below the window stacks: header, status bar (moved directly
under the header so feedback stays visible without scrolling), then the four
panes in one column. The page scrolls vertically; the list and tree keep
internal scroll caps; wide tables scroll inside the tree pane. No
page-level horizontal scroll at 390px.

## Tokens

CSS custom properties in `packages/frontend/src/theme.css`. Light values on
`:root`, dark overrides on `:root[data-theme="dark"]`.

| Token               | Light      | Dark       | Role                                                       |
| ------------------- | ---------- | ---------- | ---------------------------------------------------------- |
| `--ground`          | `#C8C8C8`  | `#383838`  | page background; the channel between panes                 |
| `--panel`           | `#A5A5A5`  | `#282828`  | panes, status bar, tree, list                              |
| `--toolbar`         | `#CBCBCB`  | `#3C3C3C`  | header bar, pane title strips, table captions              |
| `--toolbar-checked` | `#EFEFEF`  | `#505050`  | checked toolbar buttons (compare mode, active sort column) |
| `--raised`          | `#E4E4E4`  | `#585858`  | buttons, inputs, selects                                   |
| `--raised-hover`    | `#ECECEC`  | `#676767`  | control hover (Unity's value)                              |
| `--raised-pressed`  | `#96C3FB`  | `#445C76`  | control active                                             |
| `--button-ink`      | `#090909`  | `#EEEEEE`  | button labels (Unity's button text token)                  |
| `--well`            | `#F0F0F0`  | `#2A2A2A`  | the `asset.meta` pre block                                 |
| `--ink`             | `#090909`  | `#D2D2D2`  | text                                                       |
| `--muted`           | `#333333`  | `#A6A6A6`  | secondary text, empty states, privacy line                 |
| `--line-strong`     | `#939393`  | `#242424`  | pane borders, status bar top rule                          |
| `--line`            | `#999999`  | `#232323`  | strip bottom borders                                       |
| `--control-line`    | `#525252`  | `#C4C4C4`  | control borders, lifted to clear 3:1 on every fill         |
| `--well-line`       | `#B7B7B7`  | `#212121`  | well borders (decorative)                                  |
| `--row-rule`        | ink @ 12%  | ink @ 12%  | table row separators                                       |
| `--selected`        | `#3A72B0`  | `#2C5D87`  | selected row fill, text is `#FFFFFF`                       |
| `--hover-row`       | black 6.3% | white 6.3% | row hover fill                                             |
| `--focus`           | `#1D5087`  | `#4E90D4`  | focus outlines, drop affordance                            |
| `--error`           | `#5A0000`  | `#FF8177`  | failed-package text, error status                          |
| `--ok`              | `#004313`  | `#4ED17A`  | ok status text (lifted from Unity's mark hue for text)     |
| `--scroll-thumb`    | `#525252`  | `#8A8A8A`  | scrollbar thumb, lifted to clear 3:1 on panel/ground/well  |

## Type

Body is `"Inter", "Segoe UI", Verdana, system-ui` at 13px / 1.5. Small text
(file sizes, detail lines, status) is 12px. `h1` is 16px/600. Pane `h2`
strips and table captions are 12px/600. The mono stack
(`ui-monospace, "Cascadia Mono", Consolas`) is used only for verbatim data:
the GUID cell in the details table and the `asset.meta` pre block. 12px is
the floor. Button labels are Title Case, verb-led, and carry an ASCII
ellipsis ("...") when a picker or dialog follows ("Add Packages...",
"Extract to Folder..."). Counts are pluralized ("2 packages", never "2
package(s)"), and table figures, sizes and counts use tabular numerals.

## Shape, space, motion

2px radius on buttons, inputs, selects and pre only; everything else is
square. 1px borders carry all depth: no shadows, no gradients, no glass.
Space scale is 4/8/12/16/24/32: pane gap and padding 8px, tree and list body
padding 8px 12px (summary and details tables carry their own cell padding),
header bar 8px 16px. State changes paint instantly, like the
Editor: no color transitions anywhere, no load animation, no fade-up, no
hover lift. With no motion left, `prefers-reduced-motion` needs no override.

Button labels use `--button-ink` (Unity's own button text token, brighter
than `--ink` in dark), which is what lets dark-theme hover lift the fill to
Unity's `#676767` instead of darkening it.

## Interaction invariants

1. **Stable geometry.** Hover, focus, pressed, selection and busy states
   change only non-layout properties. Row tracks are fixed widths (tree:
   name / 72px size / 64px action; package list: name / Remove), so right
   edges hold across rows and between file and folder rows. A selected row
   keeps its fill under the pointer; hover never repaints it. Focus outlines
   are `outline`, which never affects layout.
2. **Status reservation.** `#status` is one nowrap line with ellipsis; the
   full message rides in `title`. A one-line state and a multi-hundred-character
   progress state occupy the same 27px bar. Status state is word plus color
   (`data-state="ok"` / `"error"`), never color alone.
3. **In-place selection.** Package selection and tree selection repaint
   attributes in place (`markPackageSelection`, `markTreeSelection`); the
   list and tree DOM are not rebuilt, so the activated control keeps focus
   and no row moves. Structural changes (load, remove, clear, search) still
   re-render.
4. **Reserved toolbar slot.** The find controls and the compare selects are
   static siblings in `#tree-toolbar`; exactly one group is visible at a
   time. Selects are width-capped (`min(240px, 40%)` with `min-width: 0`), so
   a long package name can never wrap the toolbar row -- both groups stay one
   row at any width and mode switches never change the toolbar height.
   Compare options re-render only when the loaded set changes; otherwise the
   selects keep their nodes and focus and only their value syncs.
5. **Always-present panes.** Summary and Details render idle copy ("No
   package selected.", "Select an entry to see its details.") instead of
   collapsing; no selection ever grows or shrinks the layout. Empty states
   name the action that fills them.
6. **Extract serialization.** One extraction at a time. While busy, the
   Extract button keeps focus with `aria-disabled="true"`,
   `aria-busy="true"`, 40% opacity and a title explaining why; Cancel appears
   beside it. The busy transition is applied in place -- no re-render, no
   focus loss. Repeated activation is ignored silently so live progress in
   the status line is never overwritten. A structural re-render mid-extract
   (package switch) still shows the busy state.
7. **Keyboard.** Ctrl+F focuses find -- or the compare base select while
   comparing, since the find bar is hidden in that mode (unless a field
   already has focus); Escape clears a nonempty query, and on an empty query
   returns focus to the package list. Up/Down/Home/End move between package
   rows without wrapping; Enter activates the focused row natively.
   Foldouts keep native details behavior. Sort headers are buttons with
   `aria-sort` and an ASCII direction marker.
8. **Focus and scroll.** A new entry opens at the top of the details body
   (`scrollTop = 0`), not at the previous entry's scroll position. Focus
   outlines stay visible inside the padded pane bodies.
9. **Honest availability.** An unavailable action (Compare with fewer than
   two packages, Clear All with nothing loaded) is `aria-disabled` at 40%
   opacity with a `title` that says why; it stays on the page and clickable,
   and the click answers in the status line -- nothing is hidden.
10. **Offline and mobile.** The UI makes no external requests. At 390px
    there is no page-level horizontal scroll; wide tables scroll inside the
    tree pane; controls are 26px and the primary action 44px.

## Rows, states and keyboard

- Tree rows are single-line grids on fixed tracks: the name flexes and
  truncates with an ellipsis, its `title` carries the full path, and the
  72px size column (right-aligned, tabular numerals) and 64px action column
  hold a stable right edge on every row. The file name is the select trigger
  (Project-window row select); folders keep a right-aligned "Details" button
  in the same 64px track because their summary click toggles. A selected row
  paints the Editor's blue fill with white text instantly -- the file `li`,
  or the folder `summary` whose `li` wraps the subtree -- and the details
  pane names the entry, so the state never rides on color alone.
- Package-list rows are two-column grids (name, Remove); Remove holds the
  same right edge on every row. The "[selected]" word rides in the
  full-width detail line as an always-present marker span -- an empty marker
  _column_ would collapse and let Remove drift between rows. The detail line
  is single-line with an ellipsis (a wrapped size token reads as broken) and
  carries its full text in `title`; error rows are the exception and wrap in
  full, because a failure message must be readable without hovering. A
  selected row paints name line and detail line blue with white text;
  "failed: ..." words carry failure without color.
- The selection fill itself measures about 2:1 against the pane in both
  themes (Unity's own blue). It is decorative reinforcement: the state is
  carried by the marker word, the white text and the details pane, so the
  fill is not a contracted 3:1 pair.
- Header actions follow the Editor's state idiom (invariant 9). The
  window-level theme toggle sits apart from the document actions.
- The active sort column wears `--toolbar-checked`; the ASCII " ^"/" v"
  marker and `aria-sort` carry the same state without color.

## Find and compare surfaces

- Pane toolbar (`#tree-toolbar`): one reserved slot holding the find group
  (search input + scope select) and the compare group (base select, `vs`,
  other select). Inputs and selects wear the control skin (`--raised` fill,
  lifted `--control-line` border, 2px radius, 12px text, 24px minimum
  height); the search box flexes, the selects keep their content width.
  Selects drop the native chrome (`appearance: none`) and draw a stroke-only
  chevron as an inline SVG whose stroke is `--ink` per theme.
- Search: scope "This package" filters the tree in place with a left-aligned
  pane strip above it ("N of M entries match."); scope "All packages" swaps
  the tree for a results table. No-match lines stay centered muted
  empty-state lines.
- Results table (`caption` "Search results"): the caption renders as the
  toolbar strip, the column headers as a second toolbar strip. Headers are
  buttons; the active one wears `--toolbar-checked`, appends an ASCII
  direction marker and carries `aria-sort`. Column widths are fixed in the
  stylesheet; rows take the standard `--hover-row` hover fill. Cells are
  single-line: they clip with an ellipsis instead of wrapping. On narrow
  viewports the table scrolls inside the tree pane at a 640px minimum and
  widens its content columns, so the type word and the importer name stay
  whole in the scrolled view; directories render "-" in size columns, never
  "0 B".
- Compare view: the content title strip reads "Compare", the toolbar slot
  swaps to the select pair, a left-aligned pane strip names both sides with
  all four counts, and a diff table (`caption` "Differences") with
  Status/Path/Base/Other columns follows. The status column carries state as
  merge-tool marker glyphs plus words ("+ added", "- removed", "~ changed");
  the missing side renders as a literal "-". Identical packages show the
  "No differences." empty-state line.

## Theme mechanism

`index.html` carries `<meta name="color-scheme" content="light dark" />` and a
small inline script before the stylesheets. It resolves the theme once and
writes `document.documentElement.dataset.theme`: stored `localStorage`
`upi-theme` (`"light"` or `"dark"`) wins, otherwise
`window.matchMedia("(prefers-color-scheme: light)")` decides, defaulting to
dark. `localStorage` access is wrapped in try/catch. `main.ts` sets the label
of `#theme-toggle` to the theme it would switch to, flips the dataset on
click and persists the choice. Dark is the default for a first visit on a
machine that does not ask for light.

## Drop affordance

While files are dragged over the page, `body` carries `data-dragging="on"`
and all four `#layout` panes get a 2px `--focus` outline plus the Editor's
drag-accepted blue fill, an exact rgba(76,126,255,.10) composite expressed as
`color-mix(in srgb, #4C7EFF 10%, var(--panel))`. A dragenter/dragleave depth
counter drives it; drop and dragend reset it. No new copy.

## Contrast

Every pair below is computed from the real tokens by
`packages/frontend/src/design-contract.test.ts` (run with `bun run test`),
which is the executable inventory; the numbers here are minima across the
stated pairs, evaluated without rounding. Text clears 4.5:1, control
boundaries and marks clear 3:1, in both themes.

- Text minima (light / dark): ink on ground 11.90/7.76, ink on panel
  8.08/9.75, ink on toolbar 12.27/7.30, ink on toolbar-checked 17.32/5.33,
  ink on raised 15.66/4.71, ink on well 17.47/9.49, button-ink on raised
  15.66/6.13, button-ink on raised-hover 16.86/4.87, button-ink on
  raised-pressed 10.90/5.96, button-ink on toolbar-checked 17.32/6.95, muted
  on panel 5.13/6.06, muted on ground 7.55/4.82, error on panel 5.94/6.08,
  ok on panel 4.70/7.53, white on selected 4.98/6.95, muted on a hovered row
  4.55/4.96, ink on a hovered row 7.16/7.99.
- Boundary and mark minima (light / dark): focus on panel 3.34/4.40, focus on
  ground 4.92/3.50, control-line on raised 6.15/4.08, on raised-hover
  6.61/3.24, on raised-pressed 4.28/3.96, on panel 3.17/8.45, on ground
  4.67/6.72, on toolbar-checked 6.80/4.62, scroll-thumb on panel 3.17/4.27,
  on ground 4.67/3.40, on well 6.86/4.16.
- Structural pane hairlines (`--line-strong`, `--line`, `--well-line`) stay
  at Unity's decorative values below 3:1; they never carry state on their
  own and never identify a control. The selection fill (about 2:1 against
  the pane) is likewise decorative; the marker word carries the state.

Four token values moved off Unity's originals to clear the floors, each by
the smallest step that worked, continuing the v0.4 lifts: `--control-line`
light `#B2B2B2` -> `#525252` and dark `#303030` -> `#C4C4C4` (control
boundaries were 1.67/1.86:1 against their fills), `--scroll-thumb` light
`#9A9A9A` -> `#525252` and dark `#5F5F5F` -> `#8A8A8A` (thumbs were
1.14/2.31:1 on the pane), and the new `--ok` text token uses `#004313` /
`#4ED17A` (Unity's ok mark `#14D368` holds as a mark but not as light-theme
text). The earlier v0.4 lifts (`--muted`, `--raised-hover`,
`--raised-pressed`) are unchanged.

## Verification

- Unit + contract: `bun run test` (includes the executable contrast
  inventory). Typecheck, lint, build: `bun run typecheck && bun run lint &&
bun run build`.
- E2E (chromium + firefox + webkit): `bun run test:e2e` -- drag and drop,
  tree browsing, details, saves, extract with mid-stream cancel, error
  paths, multi-package switching, find, compare, lazy tree at scale, plus
  the interaction invariants: idle panes, status title reservation,
  in-place selection focus, arrow-key list navigation, toolbar slot swap.
- Rendered evidence at 1440x900 and 390x844 is captured during the design
  pass; see the delivery report of the redesign commit for the screenshots
  and the click-through list.
