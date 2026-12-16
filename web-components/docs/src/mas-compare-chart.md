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

A maximum of **4** card columns is rendered (`MAX_COMPARE_CHART_CARDS`); extra
cards/references are ignored. The source files are the single authority for this
page; anything the source leaves ambiguous is marked as unclear below.

## Architecture overview

- `MasCompareChart` is a `LitElement`. The host exposes `role="table"` through
  `ElementInternals`.
- Child `merch-card[slot="cards"]` elements stay in the light DOM and keep their
  own `aem-fragment` / hydration / `mas:ready` lifecycle. Each source card is
  marked `hidden` and `aria-hidden="true"` and stamped with `data-card-id`
  (`card-N`), `data-column-index`, `data-cell-color` (from the card's
  `cell-color` attribute, default `default`) and the `--col` custom property.
- The card's header slot content is cloned into the chart's own light DOM as
  `card-N-<slot>` children (marked `data-compare-chart-slot`, inline `style`
  attributes stripped). CTA anchors and buttons are cloned individually.
- The shadow root renders a sticky header grid, a hidden `cards` slot, a
  visually hidden column-header row, and one accordion group per authored group.
- Row labels, cells and tooltips are captured once into JS maps; there are no
  per-row slots. If two rows (or two cells on one card) share a key, the last one
  wins.
- When no card supplies a cell for a row, a synthetic "not applicable" cell is
  rendered for each visible column.
- There is no `MutationObserver`. Cell-level DOM edits are not picked up until a
  `mas-compare-chart:rehydrate` event is dispatched on the host.

### Hydration from an `aem-fragment`

When a direct `aem-fragment` child fires `aem:load`, the element:

1. Parses the fragment's `compareChart` field as HTML, copies every attribute
   on the parsed root (`expanded-groups`, the `*-text` attributes, etc.) onto
   the host, and clones all `div[name]` groups into the light DOM (marked
   `data-compare-chart-generated`).
2. Resolves the ordered `cards` references (field order first, then
   `referencesTree`, then any fragment-bearing reference), creating a
   `merch-card[slot="cards"]` + nested `aem-fragment[loading="cache"]` per card.
3. Awaits every card's `checkReady()`, then performs a final rebuild.

This pass is re-entrancy guarded. Card-level `aem:load` / `mas:ready` events
are coalesced into one `requestAnimationFrame`-batched rebuild.

## Content structure (light DOM)

**Feature groups / rows** are authored as:

```
<div name="<group-key>">
  <h4>Group heading</h4>
  <p name="<feature-key>">Row label</p>
  <p name="<feature-key>" item>Item row label</p>
</div>
```

**Card cells** live inside each `merch-card`, keyed `group-key@feature-key`, as
`p[name]` directly on the card or inside a `[slot="features"]` container:

```
<merch-card slot="cards" cell-color="default">
  ...card header slots...
  <p name="<group-key>@<feature-key>">Cell content</p>
</merch-card>
```

Cells whose key does not match an authored row are ignored. Cell flags are
`primary`, `item`, `title` and `data-tooltip-position`.

**Tables.** Direct `<table>` children are parsed by
`compare-chart-table-parser.js` and appended as groups after the `div[name]`
groups.

### Cell glyph semantics

Cell text is normalized to a chip + caption layout. Recognized glyph tokens:

| Meaning | Tokens | aria-label source |
| --- | --- | --- |
| Included | `✓ ✔ ✅` | `included-text` |
| Excluded | `✗ ✘ ✖ ×` | `not-included-text` |
| Not applicable | `—`, `-`, `--…`, empty | `not-applicable-text` |

- `✅` (or a cell `<p primary>`) renders a green "primary" check.
- A cell `<p item>` renders as plain item-cell text (no chip border).
- An empty cell renders a visible `—` plus screen-reader-only text from
  `sr-only-not-applicable-text`, falling back to `not-applicable-text`, then
  `Not applicable`.

### Tooltips

A per-row or per-cell tooltip is sourced from a `title` attribute on the
authored `<p>`, or from a `<a class="secondary-link" title="…">`. The native
`title` is stripped at capture so the browser hover-box never fires; a custom
popover is rendered instead. Position is set via `data-tooltip-position`
(default `top-center`).

## Attributes and properties

| Attribute | Property | Type | Behaviour |
| --- | --- | --- | --- |
| `expanded-groups` | `expandedGroups` | `string`, reflected | Empty opens group 1. Also accepts `all`, `none`, or comma-separated 1-based indices (e.g. `1,3`); out-of-range indices are ignored. Toggling a closed group opens only that group; toggling an open group closes it. |
| `collapsed` | `collapsed` | `boolean`, reflected | Renders nothing and skips the sticky observers. |
| `consonant` | `consonant` | `boolean` | Copied to each child card as property and attribute. |
| `spectrum` | `spectrum` | `string` | Copied to child cards when set; the cards' `spectrum` attribute is removed when unset. Allowed values are defined by `merch-card`. |
| `sticky-offset` | `stickyOffset` | `string` | Pin-line offset on desktop. Bare integers get `px`; other CSS lengths pass through. Default `64px`. |
| `mobile-sticky-offset` | `mobileStickyOffset` | `string` | Pin-line offset when the host is narrower than 900px. Default `40px`. |
| `sticky-top` | `stickyTop` | `string`, deprecated | Used only when `sticky-offset` is absent (desktop only). |
| `non-sticky` | `nonSticky` | `boolean` | No sticky observers; the header is `position: static`. Used by the Studio editor preview. |
| `offset-top` | — | — | **Not implemented.** The component defines no `offset-top` attribute or property. Use `sticky-offset` / `mobile-sticky-offset` to control the pin line. |

### Text attributes

These are read with `getAttribute` at build time; they are not reactive
properties. During AEM hydration every attribute on the parsed `compareChart`
root is copied onto the host, so Studio-authored values (stored as `{{key}}`
dictionary tokens) flow through.

| Attribute | Fallback | Usage |
| --- | --- | --- |
| `included-text` | `Included` | cell aria-label for ✓ |
| `not-included-text` | `Not included` | cell aria-label for ✗ |
| `not-applicable-text` | `Not applicable` | cell aria-label for —/empty |
| `sr-only-not-applicable-text` | `not-applicable-text`, then `Not applicable` | SR-only text injected into empty cells |
| `choose-table-column-text` | `Choose column` | mobile column-picker `<select>` aria-label |

## Slots

**Light-DOM children the chart reads**

- `merch-card[slot="cards"]` columns (max 4).
- `div[name]` groups, each with an `h4` heading and `p[name]` rows; `p[item]`
  marks an item row.
- Direct `<table>` children.
- One direct `aem-fragment` (AEM hydration).

**Slots read from each card (8)**

| Card slot | Rendered in |
| --- | --- |
| `icons`, `header`, `badge` | Header segment, plus the mobile column picker. The column title is the `header` text (fallback `Card N`). |
| `price` | Own row |
| `description` | Own row |
| `detail` | Own row |
| `callout-content` | Own row (`callout` segment) |
| `cta` | Own row; each `a` / `button` is cloned separately |

The `price`, `description`, `detail`, callout and `cta` rows are shown only
when at least one visible card supplies that slot.

**Shadow slots rendered:** `cards` (hidden) and `card-N-<slot>` for the
cloned header content. The stylesheet has a rule for `slot[name='column']`
with no matching slot in the render output; its purpose is unclear.

## Public API

### Methods

| Method | Returns | Description |
| --- | --- | --- |
| `checkReady()` | `Promise<boolean>` | Resolves `true` immediately when there is no direct `aem-fragment` child. Otherwise races hydration against a 30000 ms foreground timeout that resolves `false`. An `aem:error` from the direct fragment resolves `false` and clears the table. |

### Events dispatched

| Event | Detail | When |
| --- | --- | --- |
| `expanded-groups-change` | `{ value }` | A user toggles a group (bubbles, composed). |

### Events listened to

| Event | Behaviour |
| --- | --- |
| `mas-compare-chart:rehydrate` | Full rebuild. Dispatch on the host after editing the DOM (e.g. Studio after save). |
| `aem:load` | From the direct fragment: triggers hydration. From a child card: schedules a rebuild. |
| `aem:error` | From the direct fragment only: clears the table. |
| `mas:ready` | From direct child cards: schedules a rebuild. |

### Host attributes and properties set by the component

- `data-child-count` — number of card columns.
- `data-mobile` — host narrower than 900px.
- `data-sticky-header` — present while the header is pinned.
- `--compare-chart-cols`, `--compare-chart-sticky-offset`,
  `--compare-chart-sticky-spacer-height` — see CSS custom properties.

`MOBILE_BREAKPOINT` (900) and `MAX_COMPARE_CHART_CARDS` (4) are internal
constants and are not configurable.

## Responsive and sticky behaviour

Below a host inline-size of **900px** the grid shows 2 columns. With 3 or more
cards each visible column gets a `<select>` picker; choosing the column shown on
the other side swaps the two.

Two `IntersectionObserver` sentinels (top/bottom) drive the sticky header.
Layout reads (pin line, header height) happen only when the observers are
created, never on the scroll path. Opening a group scrolls it below the sticky
chrome.

## Related merch-card variants

- **`compare-chart-column`** is the variant for chart columns; use it for every
  card placed in a chart. Its fragment mapping produces `header` (h3), `badge`,
  `price`, `detail` (from the `description` field), `callout-content`, `cta`
  (size M) and `features` (unwrapped). Its `getContainer()` resolves to the
  closest `mas-compare-chart`. The mapping never fills the card `description`
  slot, so the description row appears only with statically authored content.
- **`mini-compare-chart`** and **`mini-compare-chart-mweb`** are standalone
  merch-card variants for mini compare cards outside this table.
  `mas-compare-chart.js` does not reference them. The only code-level tie is
  that the `callout` fragment mapping is tested to be identical to
  `mini-compare-chart`'s.

Unclear / unverified:

- The component tests use `variant="compare-chart"`, which is not a registered
  variant; its effect is unclear.
- Source cards are hidden, and the variant's measured min-height sync skips
  zero-width cards, so it may not run inside the chart. Its effect on the chart
  is unverified.

## CSS custom properties

The stylesheet also consumes Spectrum and Milo typography, colour and spacing
tokens, each with a fallback.

### Chart host (defined on `:host`)

| Name | Default | Purpose |
| --- | --- | --- |
| `--comparison-border-radius` | `8px` | Segment border radius |
| `--comparison-desktop-max-width` | `1200px` | Max width at 1200px viewport and above |
| `--comparison-tablet-spacing` | `--spectrum-spacing-800`, fallback `48px` | Table-container inset at 900px and above |
| `--comparison-table-spacing` | `--spectrum-spacing-300`, fallback `12px` | Grid gap and padding |
| `--compare-chart-row-border-color` | `--spectrum-gray-200`, fallback `#e8e8e8` | Row border colour |
| `--compare-chart-color-white` | `--spectrum-gray-50`, fallback `#fff` | White surface |
| `--compare-chart-color-gray-100` | `--spectrum-gray-100`, fallback `#f8f8f8` | Light grey surface |
| `--compare-chart-color-gray-300` | `--spectrum-gray-300`, fallback `#d4d4d4` | Borders |
| `--compare-chart-text-color` | `--spectrum-gray-800`, fallback `#2c2c2c` | Text colour |
| `--compare-chart-text-secondary-color` | `--spectrum-gray-600`, fallback `#686868` | Secondary text |
| `--compare-chart-hover-color` | `--spectrum-accent-color-default`, fallback `#357beb` | Focus / hover colour |
| `--compare-chart-primary-color` | `--spectrum-positive-color-default`, fallback `#05834e` | Primary (green) colour |
| `--compare-chart-tooltip-bg` | `--spectrum-gray-800`, fallback `#2c2c2c` | Tooltip background |
| `--compare-chart-tooltip-color` | `--spectrum-gray-50`, fallback `#fff` | Tooltip text |
| `--compare-chart-cols` | `3` | Overwritten by JS with the card count, or 2 below 900px |
| `--compare-chart-leading-col` | `minmax(192px, 1fr)` | Leading column; `0px` below 900px; 268px minimum at 1200px and above, scaled by `data-child-count` |
| `--compare-chart-data-cols` | `repeat(var(--compare-chart-cols), minmax(100px, 1fr))` | Data columns |
| `--compare-chart-sticky-offset` | `64px` | Pin-line offset; overwritten by JS |
| `--compare-chart-header-title-font` | `700 16px/24px 'Adobe Clean'` | Used by the leading CTA cell |
| `--compare-chart-header-cta-font` | `700 15px/19px 'Adobe Clean'` | CTA font |
| `--compare-chart-toggle-icon-plus` / `--compare-chart-toggle-icon-minus` | Inline SVG data URIs | Accordion icons |

Defined but not referenced elsewhere in the component styles; purpose unclear:
`--compare-chart-desktop-max-width`, `--compare-chart-spacing`,
`--compare-chart-sticky-inline-inset`, `--compare-chart-header-price-font`,
`--compare-chart-header-detail-font`.

Dark mode: a `.dark` ancestor or the `data-dark` attribute overrides
`--compare-chart-text-color`, `--compare-chart-text-secondary-color` and
`--compare-chart-row-border-color`.

### Read but not defined on the host

- `--compare-chart-sticky-top` — page-supplied global-nav offset added to the
  pin line; forced to `0px` below 900px.
- `--compare-chart-sticky-spacer-height` — set by JS while the header is pinned.
- `--compare-chart-column-picker-chevron` — override for the mobile picker icon.
- `--col` and `--row` — per-element grid placement, internal.

### Variant `compare-chart-column`

| Scope | Name | Default |
| --- | --- | --- |
| Light DOM | `--compare-chart-cell-border-color` | `--spectrum-gray-300`, fallback `#d3d3d3` |
| Light DOM | `--compare-chart-cell-bg` | `#fff` |
| Light DOM | `--compare-chart-cell-bg-alt` | `--color-gray-100`, fallback `#f8f8f8`; purpose unclear |
| Light DOM | `--consonant-merch-card-border-width` / `--consonant-merch-card-border-radius` | `1px` / `8px` |
| Shadow | `--compare-chart-card-padding` | `12px` |
| Shadow | `--compare-chart-seg-radius` | `4px` |
| Shadow | `--compare-chart-seg-border-color` | `--spectrum-gray-300`, fallback `#d3d3d3` |
| Shadow | `--compare-chart-card-min-width` | `100px` |
| Shadow | `--compare-chart-card-max-width` | `280px` |
| Read | `--consonant-merch-card-compare-chart-header-height`, `-price-height`, `-detail-height`, `-cta-height` | Stamped by `updateCardElementMinHeight` on the container (unverified inside the chart) |

## Accessibility

The host exposes `role="table"` via `ElementInternals`; groups are `rowgroup`s,
rows are `row`s with a `rowheader`, and cells are `cell`s. A visually hidden
header row exposes the column headers (`columnheader`). Glyph spans are
`aria-hidden`; meaning is conveyed through the localized cell aria-labels.
Accordion headers are buttons with `aria-expanded` / `aria-controls`.

## Where to re-check

This page is written from, and can drift from:

- `web-components/src/mas-compare-chart.js`
- `web-components/src/mas-compare-chart.css.js`
- `web-components/src/compare-chart-table-parser.js`
- `web-components/src/variants/compare-chart-column.js`
- `web-components/src/variants/compare-chart-column.css.js`
