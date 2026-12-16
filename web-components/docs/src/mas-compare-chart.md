# mas-compare-chart custom element

## Introduction

`mas-compare-chart` renders a multi-column feature-comparison table built from a
set of `merch-card` columns and authored feature groups/rows. It can be driven
two ways:

- **Static light DOM** — author the card columns and feature groups directly as
  children.
- **AEM hydration** — place a single `aem-fragment` child whose fragment carries
  a `compareChart` HTML field and a `cards` reference field. The element parses
  the markup, creates one `merch-card` per referenced card, waits for them to
  resolve, then builds the table.

Child `merch-cards` are kept as real, slot-projected light-DOM children (each
with its own `aem-fragment`/hydration/`mas:ready` lifecycle); the shadow root
only renders the table grid that reads from them.

A maximum of **4** card columns is rendered; extra cards/references are ignored.

Overview: hydration (from an `aem-fragment` or the static light DOM) collects the
cards and feature groups into internal row/cell maps, then Lit renders the header
grid and accordion groups in the shadow root from those maps.

## Hydration

When a direct `aem-fragment` child fires `aem:load`, the element:

1. Parses the fragment's `compareChart` field as HTML, copies every attribute
   on the parsed root (`expanded-groups`, the `*-text` localization attributes,
   etc.) onto the host, and clones all `div[name]` feature groups into the light
   DOM (marked `data-compare-chart-generated`).
2. Resolves the ordered `cards` references (field order first, then
   `referencesTree`, then any fragment-bearing reference), creating a
   `merch-card[slot="cards"]` + nested `aem-fragment[loading="cache"]` per card.
3. Awaits every card's `checkReady()` then performs a final rebuild.

Rebuilds are re-entrancy-guarded and coalesced: card-level `aem:load` /
`mas:ready` events schedule a single `requestAnimationFrame`-batched rebuild
rather than one rebuild per card.

`checkReady()` resolves `true` once hydration completes, or `false` after a
30s timeout / on `aem:error`. Returns `true` immediately when there is no direct
`aem-fragment` child (static authoring).

## Content structure (light DOM)

**Feature groups / rows** are authored as:

```
<div name="<group-key>">
  <h4>Group heading</h4>
  <p name="<feature-key>">Row label</p>
  ...
</div>
```

**Card cells** live inside each `merch-card`, keyed `group-key@feature-key`:

```
<merch-card slot="cards" cell-color="default">
  ...card header slots...
  <p name="<group-key>@<feature-key>">Cell content</p>
</merch-card>
```

Cells may also be sourced from a `[slot="features"]` container inside the card.
Table-style groups (authored as HTML `<table>`s) are additionally parsed by
`compare-chart-table-parser.js` and appended after the `div[name]` groups.

The card's header region is extracted from these source slots and re-rendered as
table header rows: `icons`, `header`, `badge`, `price`, `description`, `detail`,
`callout-content`, `cta`. A header row renders only when at least one visible
card supplies that slot. Inline `style` attributes are stripped from extracted header content.

### Cell glyph semantics

Cell text is normalized to a chip + caption layout. Recognized glyph tokens:

| Meaning | Tokens | aria-label source |
| --- | --- | --- |
| Included | `✓ ✔ ✅` | `included-text` |
| Excluded | `✗ ✘ ✖ ×` | `not-included-text` |
| Not applicable | `—`, `-`, `--…`, empty | `not-applicable-text` |

- `✅` (or a cell `<p primary>`) renders a green "primary" check.
- A cell `<p item>` renders as plain item-cell text (no chip border).
- An empty cell renders a visible `—` plus screen-reader-only text from the
  `sr-only-not-applicable-text` attribute, then `not-applicable-text`, then
  `Not applicable`.
- Columns whose card omits a feature get a synthetic "not applicable" cell so
  every row spans the full grid.

### Tooltips

A per-row or per-cell tooltip is sourced from a `title` attribute on the
authored `<p>`, or from a `<a class="secondary-link" title="…">`. The native
`title` is stripped at capture so the browser hover-box never fires; a custom
popover is rendered instead. Position is set via `data-tooltip-position`
(default `top-center`).

## Attributes / properties

| Attribute | Property | Type | Default | Description |
| --- | --- | --- | --- | --- |
| `expanded-groups` | `expandedGroups` | `string` | first group | Which accordion groups are open. `all`, `none`, or a comma list of 1-based group indices (e.g. `1,3`). Reflected. |
| `collapsed` | `collapsed` | `boolean` | `false` | Renders nothing (collapses the whole chart). Reflected. |
| `consonant` | `consonant` | `boolean` | `false` | Propagated to child cards for Consonant CTA styles. Overrides the cards' own `consonant`. |
| `spectrum` | `spectrum` | `string` | — | Propagated to child cards (`css` / `swc`). Overrides the cards' own `spectrum`. |
| `sticky-offset` | `stickyOffset` | `string` | `64` | Viewport offset (px or any CSS length) for the sticky header pin line (desktop). |
| `mobile-sticky-offset` | `mobileStickyOffset` | `string` | `40` | Viewport offset for the sticky header pin line in mobile layout (below the breakpoint). |
| `sticky-top` | `stickyTop` | `string` | — | **Deprecated** — use `sticky-offset`. |
| `non-sticky` | `nonSticky` | `boolean` | `false` | Disables the sticky-header behavior (used by the Studio editor preview). |
| `*-text` | — | `string` | English | Locale-aware aria/SR strings; see Localization. |

- `sticky-offset` and `mobile-sticky-offset` accept a bare number (a `px` suffix
  is added) or any CSS length. `sticky-offset` takes precedence over the
  deprecated `sticky-top`.
- Toggling a closed group opens it and closes the others.
- There is no `offset-top` attribute; use `sticky-offset` (desktop, default
  64px) and `mobile-sticky-offset` (mobile, default 40px).

### Reflected/host data attributes

Set by the element on itself for styling/state hooks:

- `data-child-count` — number of card columns.
- `data-mobile` — present below the mobile breakpoint.
- `data-sticky-header` — present while the header is pinned.

## Localization (text attributes)

Five aria/screen-reader strings are read directly from `*-text` attributes on
the host (each with an English fallback). During AEM hydration every attribute
on the parsed `compareChart` root markup — including these — is copied onto the
host, so Studio-authored values flow through automatically.

| Attribute | Fallback | Usage |
| --- | --- | --- |
| `included-text` | `Included` | cell aria-label for ✓ |
| `not-included-text` | `Not included` | cell aria-label for ✗ |
| `not-applicable-text` | `Not applicable` | cell aria-label for —/empty |
| `sr-only-not-applicable-text` | value of `not-applicable-text` | SR-only text injected into empty cells |
| `choose-table-column-text` | `Choose column` | mobile column-picker `<select>` aria-label |

The Studio editor stamps these onto the stored `compareChart` markup as `{{key}}`
dictionary tokens (e.g. `included-text="{{included}}"`), which the live page's
dictionary resolves to localized strings before render.

## Slots

### Host slots

| Slot | Purpose |
| --- | --- |
| `cards` | Each `merch-card` column. Rendered hidden (`<slot name="cards" hidden>`); at most 4 are used. |
| `card-N-<slot>` | Generated by the chart: clones of each card's header content, projected into the table. Inline styles are stripped. Authors do not use these directly. |

### Card source slots

Read from each `merch-card[slot="cards"]`:

| Source slot | Feeds |
| --- | --- |
| `icons`, `header`, `badge` | Header segment, together with the mobile column picker |
| `price` | Price row |
| `description` | Description row |
| `detail` | Detail row |
| `callout-content` | Callout row |
| `cta` | CTA row (only `a` / `button` actions are cloned) |

Cell sources are `p[name="group@feature"]`, either directly on the card or inside
a `[slot="features"]` container. When a key appears more than once, the last one
wins.

## Variants

- `mas-compare-chart` has no variant attribute and one layout. It adapts to the
  column count (`data-child-count`; the leading column widens at 1200px and up)
  and switches to a 2-up layout with column pickers below a 900px host width.
- The chart reads any `merch-card[slot="cards"]`, regardless of the card's
  variant.
- Use the `compare-chart-column` merch-card variant for columns in a chart,
  particularly when cards are hydrated from fragments. Its fragment mapping
  produces the slots the chart reads: title to `header`, badge to `badge`,
  prices to `price`, description to `detail`, callout to `callout-content`, ctas
  to `cta`, features to `features`. Its `getContainer()` resolves to the closest
  `mas-compare-chart`, which receives the shared min-height properties.
- Its `callout` mapping has the same shape as `mini-compare-chart`'s.
  `mini-compare-chart` is a standalone card variant (see `merch-card.md`), not a
  chart column.
- `compare-chart` appears only in test fixtures and is not a documented
  registered variant.

## Responsive behavior

Below a host inline-size of **900px** (`data-mobile`), the grid collapses to a
2-column layout. With 3+ card columns each visible column gets a `<select>`
column picker so the user can choose which two columns to compare; selecting a
column that is already shown swaps the two sides.

## Sticky header

The header band pins while scrolling through the chart body. Two
`IntersectionObserver`s (top/bottom sentinels) toggle the pinned state; layout
reads (pin line, header height) happen once when observers are (re)created,
never on the scroll path. Sticky is skipped when `non-sticky`, `collapsed`, or
disconnected.

The pin line offset comes from `sticky-offset` on desktop and
`mobile-sticky-offset` (default `40px`) in mobile layout. A page may additionally
set the `--compare-chart-sticky-top` CSS variable on the host to add a global-nav
offset (ignored in mobile).

## Events

| Event | Direction | Detail | When |
| --- | --- | --- | --- |
| `expanded-groups-change` | dispatched | `{ value }` | a group is toggled (bubbles, composed) |
| `mas-compare-chart:rehydrate` | listened | — | dispatch on the host to force a full rebuild (e.g. Studio after save) |
| `aem:load` | listened | fragment detail | from the direct `aem-fragment`: hydrate from the fragment; from a card's fragment: schedule a rebuild coalesced per frame |
| `aem:error` | listened | — | from the direct `aem-fragment`: clears the table and resolves `checkReady()` with `false` |
| `mas:ready` | listened | — | from a child card: schedule a coalesced rebuild |

There is no MutationObserver, so DOM edits require dispatching
`mas-compare-chart:rehydrate`.

## Methods

| Method | Returns | Description |
| --- | --- | --- |
| `checkReady()` | `Promise<boolean>` | Resolves when hydration completes (or `true` for static authoring); `false` on timeout/error. |

## Lifecycle

- `constructor`: `ElementInternals` sets `role=table`.
- `connectedCallback`: adds listeners, a ResizeObserver and the sticky offset.
- `firstUpdated`: runs the first hydrate and creates the sticky observers.
- `willUpdate`: parses `expanded-groups`.
- `updated`: propagates `consonant`/`spectrum` to cards and refreshes sticky
  state when the sticky attributes, `collapsed` or `non-sticky` change.
- `disconnectedCallback`: removes listeners, observers and the pending frame.

## Commerce service and merch-card

- The chart does not call the commerce service itself.
- Each column is a real light-DOM `merch-card` with its own `aem-fragment`
  hydration and `mas:ready` lifecycle, which resolves its prices and CTAs.
- The page needs a `<mas-commerce-service>`, as on the test page.
- The chart then clones the card's resolved header slots into the table.

## CSS custom properties

Declared on `:host` (override from the page or an ancestor):

| Property | Default | Meaning |
| --- | --- | --- |
| `--comparison-border-radius` | `8px` | Corner radius token |
| `--comparison-desktop-max-width` | `1200px` | Source of `--compare-chart-desktop-max-width` |
| `--comparison-tablet-spacing` | `var(--spectrum-spacing-800, 48px)` | Tablet spacing token |
| `--comparison-table-spacing` | `var(--spectrum-spacing-300, 12px)` | Source of `--compare-chart-spacing` |
| `--compare-chart-row-border-color` | `--spectrum-gray-200`, fallback `#e8e8e8` | Row border color |
| `--compare-chart-desktop-max-width` | `var(--comparison-desktop-max-width)` | Declared alias |
| `--compare-chart-spacing` | `var(--comparison-table-spacing)` | Declared alias |
| `--compare-chart-color-white` | `--spectrum-gray-50`, fallback `#fff` | White surface |
| `--compare-chart-color-gray-100` | `--spectrum-gray-100`, fallback `#f8f8f8` | Light gray surface |
| `--compare-chart-color-gray-300` | `--spectrum-gray-300`, fallback `#d4d4d4` | Gray border |
| `--compare-chart-text-color` | `--spectrum-gray-800`, fallback `#2c2c2c` | Text color |
| `--compare-chart-text-secondary-color` | `--spectrum-gray-600`, fallback `#686868` | Secondary text color |
| `--compare-chart-hover-color` | `--spectrum-accent-color-default`, fallback `#357beb` | Hover/accent color |
| `--compare-chart-primary-color` | `--spectrum-positive-color-default`, fallback `#05834e` | Primary (green) check color |
| `--compare-chart-tooltip-bg` | `--spectrum-gray-800`, fallback `#2c2c2c` | Tooltip background |
| `--compare-chart-tooltip-color` | `--spectrum-gray-50`, fallback `#fff` | Tooltip text |
| `--compare-chart-cols` | `3` | Data column count (see runtime) |
| `--compare-chart-leading-col` | `minmax(192px, 1fr)` | Leading (label) column track |
| `--compare-chart-data-cols` | `repeat(var(--compare-chart-cols), minmax(100px, 1fr))` | Data column tracks |
| `--compare-chart-sticky-inline-inset` | `0px` | Inline inset of the sticky header |
| `--compare-chart-sticky-offset` | `64px` | Sticky pin line (see runtime) |
| `--compare-chart-header-title-font` | `700 16px/24px 'Adobe Clean', sans-serif` | Header title font |
| `--compare-chart-header-price-font` | `700 16px/20px 'Adobe Clean', sans-serif` | Header price font |
| `--compare-chart-header-detail-font` | `italic 400 12px/150% 'Adobe Clean', sans-serif` | Header detail font |
| `--compare-chart-header-cta-font` | `700 15px/19px 'Adobe Clean', sans-serif` | Header CTA font |
| `--compare-chart-toggle-icon-plus` | inline SVG | Collapsed-group toggle icon |
| `--compare-chart-toggle-icon-minus` | inline SVG | Expanded-group toggle icon |

Set at runtime or optional:

| Property | Default | Meaning |
| --- | --- | --- |
| `--compare-chart-cols` | `3` | Set by JS to the card count, or 2 in mobile layout |
| `--compare-chart-sticky-offset` | `64px` / `40px` | Set by JS from `sticky-offset` / `mobile-sticky-offset` |
| `--compare-chart-sticky-top` | `0px` | Page-settable global-nav offset added to the pin line; forced to `0px` in mobile layout |
| `--compare-chart-sticky-spacer-height` | `0px` | Set by JS while the header is pinned; used below 900px |
| `--compare-chart-column-picker-chevron` | — | Optional override of the column picker chevron |

Dark mode: under a `.dark` ancestor or the `data-dark` host attribute, the text
colors and row border color are overridden and the background becomes `#1e1e1e`.

## Accessibility

The host exposes `role="table"` via `ElementInternals`; groups are
`rowgroup`s, rows are `row`s with a `rowheader`, and cells are `cell`s. A
visually-hidden header row exposes the column headers (`columnheader`). Glyph
spans are `aria-hidden`; meaning is conveyed through the localized cell
aria-labels above.
