# Design system: Unity-native inspector

Unity-native inspector: flat, dark, honest. The page wears the Unity Editor's
visual language -- flat panels, 1px border depth, blue only for
selection/focus/pressed -- because the audience lives in that language. It is
a web tool, not Editor cosplay: no invented Editor windows or chrome.

## Tokens

CSS custom properties in `packages/frontend/src/theme.css`. Light values on
`:root`, dark overrides on `:root[data-theme="dark"]`.

| Token              | Light      | Dark       | Role                                 |
| ------------------ | ---------- | ---------- | ------------------------------------ |
| `--ground`         | `#C8C8C8`  | `#383838`  | page background                      |
| `--panel`          | `#A5A5A5`  | `#282828`  | panes, tree, list, footer cards      |
| `--toolbar`        | `#CBCBCB`  | `#3C3C3C`  | header bar, pane h2, table captions  |
| `--raised`         | `#E4E4E4`  | `#585858`  | buttons and labels-as-buttons        |
| `--raised-hover`   | `#ECECEC`  | `#4F4F4F`  | button hover                         |
| `--raised-pressed` | `#96C3FB`  | `#445C76`  | button active                        |
| `--well`           | `#F0F0F0`  | `#2A2A2A`  | the `asset.meta` pre block           |
| `--ink`            | `#090909`  | `#D2D2D2`  | text                                 |
| `--muted`          | `#333333`  | `#A6A6A6`  | secondary text, empty states         |
| `--line-strong`    | `#939393`  | `#242424`  | pane borders                         |
| `--line`           | `#999999`  | `#232323`  | toolbar and caption bottom borders   |
| `--control-line`   | `#B2B2B2`  | `#303030`  | button borders                       |
| `--well-line`      | `#B7B7B7`  | `#212121`  | well borders                         |
| `--row-rule`       | ink @ 12%  | ink @ 12%  | table row separators                 |
| `--selected`       | `#3A72B0`  | `#2C5D87`  | selected row fill, text is `#FFFFFF` |
| `--hover-row`      | black 6.3% | white 6.3% | row hover fill                       |
| `--focus`          | `#1D5087`  | `#4E90D4`  | focus outlines, drop affordance      |
| `--error`          | `#5A0000`  | `#FF8177`  | failed-package text                  |
| `--scroll-thumb`   | `#9A9A9A`  | `#5F5F5F`  | scrollbar thumb                      |

## Type

Body is `"Inter", "Segoe UI", Verdana, system-ui` at 13px / 1.5. Small text
(file sizes, detail lines, status) is 12px. `h1` is 16px/600. Pane `h2` and
table captions are 12px/600 rendered as toolbar strips. The mono stack
(`ui-monospace, "Cascadia Mono", Consolas`) is used only for verbatim data:
the GUID cell in the details table and the `asset.meta` pre block. 12px is
the floor. Button labels keep their existing Title Case copy.

## Shape, space, motion

2px radius on buttons, labels-as-buttons and pre only; everything else is
square. 1px borders carry all depth: no shadows, no gradients, no glass.
Space scale is 4/8/12/16/24/32: pane padding 12px, tree and list rows
min-height 26px, header bar 8px 16px, gaps 16px. Motion is a 120ms ease-out
color transition on hover, press and selected, and nothing else -- no load
animation, no fade-up, no hover lift. `prefers-reduced-motion: reduce` zeroes
transitions and animations.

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

## Find and compare surfaces

- Pane toolbars (`.pane-toolbar`): the search bar above the tree and the
  compare selects live in one shared toolbar idiom. Inputs and selects wear
  the button skin (`--raised` fill, `--control-line` border, 2px radius,
  12px text, 24px minimum height); the search box flexes, the selects keep
  their content width. Selects drop the native chrome (`appearance: none`)
  and draw a stroke-only chevron as an inline SVG whose stroke is `--ink`
  per theme. The compare pair separates its two selects with a `vs` in
  `--muted` 12px.
- Search: scope "This package" filters the tree in place with a centered
  muted count line ("N of M entries match."); scope "All packages" swaps
  the tree for a results table. No-match lines are the same centered
  muted empty-state voice.
- Results table (`caption` "Search results"): the caption renders as the
  toolbar strip, the column headers as a second toolbar strip. Headers
  are buttons; the active one appends an ASCII direction marker (" ^" or
  " v") and carries `aria-sort`, so the sort state never rides on color
  alone. Column widths are fixed in the stylesheet; rows take the
  standard `--hover-row` hover fill.
- Compare view: the content title strip reads "Compare", the pane hosts
  the select pair, a centered muted summary line naming both sides with
  all four counts, and a diff table (`caption` "Differences") with
  Status/Path/Base/Other columns. The status column carries state as
  words ("added", "removed", "changed"); the missing side renders as a
  literal "-". Identical packages show the "No differences." empty-state
  line.
- The find toolbar hides while comparing; the `[hidden]` rule is explicit
  in layout.css because the flex rule would otherwise override the
  attribute's `display: none`.

## Contrast

Every text/surface pair is computed, not eyeballed, and clears 4.5:1 in both
themes: ink on ground 11.90/7.76, ink on panel 8.08/9.75, ink on raised
15.66/4.71, muted on panel 5.13/6.06, muted on ground 7.55/4.82, error on
panel 5.94/6.08, white on selected 4.98/6.95. Marks clear 3:1: focus ring on
panel 3.34/4.40 (and 3.19/3.88 over the drag fill). Structural borders are
decorative in Unity's language and sit below 3:1 against their surfaces
(1.25-1.86:1); they never carry state on their own. State is never
color-only: the ` [selected]` text marker and the `failed: ...` words stand
without color. Focus is always visible as a 1px `--focus` outline at 1px
offset; no rule removes it without a replacement. At 390px the page does not
scroll horizontally and every button keeps a 24px tap target.

Four values moved off the first draft to clear 4.5:1, each by the smallest
step that worked: `--muted` light `#3A3A3A` -> `#333333` (4.09:1 on a hovered
row), `--muted` dark `#9A9A9A` -> `#A6A6A6` (4.17:1 on `--ground`, 3.92:1 on
`--toolbar`), `--raised-hover` dark `#676767` -> `#4F4F4F` (3.74:1 with
`--ink`, so dark-theme hover darkens instead of lifting the fill) and
`--raised-pressed` dark `#46607C` -> `#445C76` (4.31:1).
