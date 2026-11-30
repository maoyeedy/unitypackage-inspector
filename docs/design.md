# Design system: Unity-native inspector

Unity-native inspector: flat, dark, honest. The page wears the Unity Editor's
visual language -- flat panels, 1px border depth, blue only for
selection/focus/pressed -- because the audience lives in that language. It is
a web tool, not Editor cosplay: no invented Editor windows or chrome.

## Tokens

CSS custom properties in `packages/frontend/src/theme.css`. Light values on
`:root`, dark overrides on `:root[data-theme="dark"]`.

| Token               | Light      | Dark       | Role                                                       |
| ------------------- | ---------- | ---------- | ---------------------------------------------------------- |
| `--ground`          | `#C8C8C8`  | `#383838`  | page background                                            |
| `--panel`           | `#A5A5A5`  | `#282828`  | panes, tree, list, footer cards                            |
| `--toolbar`         | `#CBCBCB`  | `#3C3C3C`  | header bar, pane h2, table captions                        |
| `--toolbar-checked` | `#EFEFEF`  | `#505050`  | checked toolbar buttons (compare mode, active sort column) |
| `--raised`          | `#E4E4E4`  | `#585858`  | buttons and labels-as-buttons                              |
| `--raised-hover`    | `#ECECEC`  | `#676767`  | button hover (Unity's value)                               |
| `--raised-pressed`  | `#96C3FB`  | `#445C76`  | button active                                              |
| `--button-ink`      | `#090909`  | `#EEEEEE`  | button labels (Unity's button text token)                  |
| `--well`            | `#F0F0F0`  | `#2A2A2A`  | the `asset.meta` pre block                                 |
| `--ink`             | `#090909`  | `#D2D2D2`  | text                                                       |
| `--muted`           | `#333333`  | `#A6A6A6`  | secondary text, empty states                               |
| `--line-strong`     | `#939393`  | `#242424`  | pane borders                                               |
| `--line`            | `#999999`  | `#232323`  | toolbar and caption bottom borders                         |
| `--control-line`    | `#B2B2B2`  | `#303030`  | button borders                                             |
| `--well-line`       | `#B7B7B7`  | `#212121`  | well borders                                               |
| `--row-rule`        | ink @ 12%  | ink @ 12%  | table row separators                                       |
| `--selected`        | `#3A72B0`  | `#2C5D87`  | selected row fill, text is `#FFFFFF`                       |
| `--hover-row`       | black 6.3% | white 6.3% | row hover fill                                             |
| `--focus`           | `#1D5087`  | `#4E90D4`  | focus outlines, drop affordance                            |
| `--error`           | `#5A0000`  | `#FF8177`  | failed-package text                                        |
| `--scroll-thumb`    | `#9A9A9A`  | `#5F5F5F`  | scrollbar thumb                                            |

## Type

Body is `"Inter", "Segoe UI", Verdana, system-ui` at 13px / 1.5. Small text
(file sizes, detail lines, status) is 12px. `h1` is 16px/600. Pane `h2` and
table captions are 12px/600 rendered as toolbar strips. The mono stack
(`ui-monospace, "Cascadia Mono", Consolas`) is used only for verbatim data:
the GUID cell in the details table and the `asset.meta` pre block. 12px is
the floor. Button labels are Title Case, verb-led, and carry an ASCII
ellipsis ("...") when a picker or dialog follows ("Add Packages...",
"Extract to Folder..."). Counts are pluralized ("2 packages", never "2
package(s)"), and table figures, sizes and counts use tabular numerals.

## Shape, space, motion

2px radius on buttons, labels-as-buttons and pre only; everything else is
square. 1px borders carry all depth: no shadows, no gradients, no glass.
Space scale is 4/8/12/16/24/32: pane padding 12px, tree and list rows
min-height 26px, header bar 8px 16px, gaps 16px. State changes paint
instantly, like the Editor: no color transitions anywhere, no load
animation, no fade-up, no hover lift. With no motion left,
`prefers-reduced-motion` needs no override.

Button labels use `--button-ink` (Unity's own button text token, brighter
than `--ink` in dark), which is what lets dark-theme hover lift the fill to
Unity's `#676767` instead of darkening it.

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
and the `#layout` panes get a 2px `--focus` outline plus the Editor's
drag-accepted blue fill, an exact rgba(76,126,255,.10) composite expressed as
`color-mix(in srgb, #4C7EFF 10%, var(--panel))`. A dragenter/dragleave depth
counter drives it; drop and dragend reset it. No new copy.

## Rows, states and keyboard

- Tree rows are single-line grids: the name flexes and truncates with an
  ellipsis, its `title` carries the full path, the muted size and the row
  actions hold a stable right edge. The file name is the select trigger
  (Project-window row select); folders keep a right-aligned "Details" button
  because their summary click toggles. A selected row paints the Editor's
  blue fill with white text instantly -- the file `li`, or the folder
  `summary` whose `li` wraps the subtree -- and the details pane names the
  entry, so the state never rides on color alone. A selected row keeps its
  blue fill under the pointer -- the click that selects parks the mouse
  there, so no hover rule repaints a selected row. Package-list rows share
  the grid and a full-row fill: the blue covers the name line and the
  detail line, and a `[selected]` marker cell (present but empty on
  unselected rows) keeps every Remove button on the same right edge. The
  summary pane renders one single-line row per stat (Entries, Files,
  Directories split out) with a nowrap label column; the package name
  clips with an ellipsis in its cell.
- Header actions follow the Editor's state idiom. A mode button (Compare)
  is `aria-pressed` and wears `--toolbar-checked` while on. An unavailable
  action (Compare with fewer than two packages, Clear All with nothing
  loaded) is `aria-disabled` at 40% opacity with a `title` that says why;
  it stays on the page and clickable, and the click answers in the status
  line -- nothing is hidden.
- The header pickers are real buttons ("Add Packages...", "Add Folder...")
  so the keyboard reaches them; Enter opens the picker. Ctrl+F focuses the
  find bar and Escape reverts it, the Editor's field conventions. On
  narrow screens the header stacks: title on its own line, the buttons
  wrapping as one left-aligned toolbar below it.
- Empty states invite the action: the package list's empty state carries
  an "Add Packages..." button; an empty contents pane says "Add or drop a
  .unitypackage to see its contents." True empty states center; count
  lines (`1 of 5 entries match.`, `7 matches across 2 packages.`, the
  compare summary) are left-aligned pane strips that sit on the content's
  left edge.
- The active sort column wears `--toolbar-checked`; the ASCII " ^"/" v"
  marker and `aria-sort` carry the same state without color. The `asset.meta`
  heading renders as a caption strip, flush with its pre block.

## Find and compare surfaces

- Pane toolbars (`.pane-toolbar`): the search bar above the tree and the
  compare selects live in one shared toolbar idiom. Inputs and selects wear
  the button skin (`--raised` fill, `--control-line` border, 2px radius,
  12px text, 24px minimum height); the search box flexes, the selects keep
  their content width. Selects drop the native chrome (`appearance: none`)
  and draw a stroke-only chevron as an inline SVG whose stroke is `--ink`
  per theme. The compare pair separates its two selects with a `vs` in
  `--muted` 12px.
- Search: scope "This package" filters the tree in place with a left-aligned
  pane strip above it ("N of M entries match."); scope "All packages" swaps
  the tree for a results table. No-match lines stay centered muted
  empty-state lines.
- Results table (`caption` "Search results"): the caption renders as the
  toolbar strip, the column headers as a second toolbar strip. Headers
  are buttons; the active one wears `--toolbar-checked`, appends an ASCII
  direction marker (" ^" or " v") and carries `aria-sort`, so the sort
  state never rides on color alone. Column widths are fixed in the
  stylesheet; rows take the standard `--hover-row` hover fill. Results and
  diff cells are single-line: they clip with an ellipsis instead of
  wrapping, keeping the Editor's row rhythm at any width. On narrow
  viewports the tables scroll inside the tree pane at a 580px minimum and
  widen their content columns (theme.css media block), so the type word
  and the importer name stay whole in the scrolled view; directories
  render "-" in size columns, never "0 B".
- Compare view: the content title strip reads "Compare", the pane hosts
  the select pair, a left-aligned pane strip naming both sides with all
  four counts, and a diff table (`caption` "Differences") with
  Status/Path/Base/Other columns. The status column carries state as
  merge-tool marker glyphs plus words ("+ added", "- removed",
  "~ changed"); the missing side renders as a literal "-". Identical
  packages show the "No differences." empty-state line.
- The find toolbar hides while comparing; the `[hidden]` rule is explicit
  in layout.css because the flex rule would otherwise override the
  attribute's `display: none`.

## Contrast

Every text/surface pair is computed, not eyeballed, and clears 4.5:1 in both
themes: ink on ground 11.90/7.76, ink on panel 8.08/9.75, ink on raised
15.66/4.71, button-ink on raised 15.66/6.13, button-ink on raised-hover
16.83/4.87 (Unity's own pair), button-ink on raised-pressed 10.90/5.95,
muted on panel 5.13/6.06, muted on ground 7.55/4.82, error on
panel 5.94/6.08, white on selected 4.98/6.95, ink on toolbar-checked
17.32/5.33 (compare mode, active sort column; button-ink on it 17.32/6.94).
Marks clear 3:1: focus ring on
panel 3.34/4.40 (and 3.19/3.88 over the drag fill). Structural borders
are decorative in Unity's language and sit below 3:1 against their surfaces
(1.25-1.86:1); they never carry state on their own. State is never
color-only: the `[selected]` text marker and the `failed: ...` words stand
without color. Focus is always visible as a 1px `--focus` outline at 1px
offset; no rule removes it without a replacement. At 390px the page does not
scroll horizontally and every button keeps a 24px tap target; the wide
results and diff tables scroll inside the tree pane instead. The 40%
`aria-disabled` opacity is the Editor's disabled idiom and applies to
controls the user cannot use yet; each carries a tooltip, and a click
answers in the status line.

Four values moved off the first draft to clear 4.5:1, each by the smallest
step that worked: `--muted` light `#3A3A3A` -> `#333333` (4.09:1 on a hovered
row), `--muted` dark `#9A9A9A` -> `#A6A6A6` (4.17:1 on `--ground`, 3.92:1 on
`--toolbar`), `--raised-hover` dark restored to Unity's `#676767` once
button labels moved to `--button-ink` `#EEEEEE` (4.87:1, so dark-theme hover
lifts the fill like the Editor's instead of darkening it) and
`--raised-pressed` dark `#46607C` -> `#445C76` (4.31:1 with `--ink`; 5.95:1
with `--button-ink`).
