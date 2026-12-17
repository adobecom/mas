---
type: Spec
id: "SPEC-COM-price-rendering"
title: Shared price rendering
description: API, inputs, markup, diagnostics and golden-test conformance of the framework-free price renderer in the price workspace.
version: "1.0.0"
status: stable
scope: project
---

# SPEC-COM-price-rendering. Shared price rendering

The `price` workspace renders WCS offers into price markup, without runtime dependencies, DOM, network calls or import-time browser configuration, in Node 22+ and browsers. Web-components and the inactive io/www price transformer consume it through relative source imports. This spec is the contract between the renderer and its consumers; how to run its tests is in the [price README](../../../price/README.md).

## Contract

### API

```js
// Example run from price/; consumers use the relative path from their file.
import { applyPlanType, selectOffers, sumOffers } from './src/offers.js';
import { buildPriceHTML } from './src/price.js';

const options = {
    country: 'GB',
    language: 'en',
    displayTax: true,
    forceTaxExclusive: false,
    quantity: [1],
    // Used by the promo-with-annual path; see Time and diagnostics.
    instant: '2025-01-15T12:00:00.000Z',
};

// resolvedOfferGroups contains one WCS result array per OSI.
// Normalize raw WCS offers into copies before selection sorts the arrays.
const selected = resolvedOfferGroups.map((offers) => selectOffers(offers.map(applyPlanType), options)[0]);
const combined = sumOffers(selected);
const html = buildPriceHTML([combined], options);
```

Callers must handle empty WCS groups before summing. No partial-bundle fallback
or fetching occurs here.

| Export                                                 | Contract                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applyPlanType(offer)`                                 | Returns a shallow copy of a WCS offer with `planType` derived from commitment/term, overwriting any stale value without mutating the input. See normalization below.                                                                                                                                                                                                                                                              |
| `selectOffers(offers, options)`                        | Prefers offers without a term, then the preferred language (EN in GB, MULT elsewhere). Sorts input arrays in place. Preserves zero/single-array identity unless `forceTaxExclusive` is enabled, which always maps the array. Rewriting creates amended offers and clears stale gross `priceInfo`; already-exclusive offers retain identity.                                                                                       |
| `sumOffers(offers, { logger }?)`                       | Returns null for absent/empty arrays and the same object for one offer. Combines OSIs and positive numeric/annualized sums rounded to two decimals; retains first-offer metadata and regular price fields where a sum is non-positive. Annualized output includes only positive sums. Clears `priceInfo` for bundles. Does not mutate offers. Warns on mismatched commitment, term, or currency format without rejecting the sum. |
| `buildPriceHTML(offers, resolvedOptions, { logger }?)` | Dispatches the first offer to existing templates and flattens its `priceDetails`. Returns the exact markup string, including whitespace/entities/classes/accessibility labels. Returns `''` for non-array/empty offers or missing options; invalid offer entries and missing required price inputs can throw. Does not select/sum offers, merge service settings, or collect options.                                             |

Callers merge service settings with overrides **before** rendering, preserving
the browser's `{ ...settings, ...options }` precedence. Supply resolved
country/language, literals, display flags, quantity, promotion code, and template
options. Geo/segment tax-default resolution, offer fetching, OSI/promo alignment,
checkout URLs, DOM updates, and hydration are not part of this shared renderer.

### Plan-type normalization

Call `applyPlanType` on raw WCS offers before selection/summation and formatting.
The supported mappings are YEAR/MONTHLY -> ABM, YEAR/ANNUAL -> PUF,
MONTH/MONTHLY -> M2M, PERPETUAL -> PERPETUAL, and TERM_LICENSE/P3Y -> P3Y.
Other commitment/term combinations return an empty plan type. The helper uses
the shared constants and introduces no runtime dependencies.

Consumers must supply WCS offer objects; legacy invalid-input sentinels and
non-object compatibility are not part of this API.
Nested properties retain identity because the returned offer is a shallow copy.

Web-components and the inactive IO transformer both normalize WCS offers with
this helper. Missing or unsupported commitments produce an empty plan type.
Direct Node unit tests cover the supported mappings and mutation contract.
Node/Chrome parity remains focused
on price rendering and offer selection/summation, not the pure plan-type mapping.

Templates: default, optical, strikethrough, promo-strikethrough, annual, legal,
discount, alternative, optical-alternative, and monthly-with-annual equivalents.
Promotion dispatch is gated by both the supplied promotion code and the offer's
own promotion. WCS preformatted price leaves are used where compatible; the
original numeric formatting remains the fallback.

### Markup, styles, and input trust

The renderer returns markup, not CSS. Consumers must style the generated price
classes and provide a visually-hidden rule for the **`sr-only` element**, as in
[`web-components/src/global.css.js`](../../../web-components/src/global.css.js).
Labels such as "Regularly at" and "Alternatively at" use `<sr-only>`, not a
`.sr-only` class. Without that rule they appear as visible text; the rule must
preserve their availability to assistive technology.

Supply valid WCS offer data and string literals from trusted sources. The
renderer is **not an HTML sanitizer**: price text and WCS preformatted leaves
can be emitted verbatim, and links in formatted literals retain their authored
attributes. Untrusted inputs require validation/sanitization at the consumer
boundary before rendering or inserting the returned HTML.

### Time and diagnostics

The promo-with-annual path (`pricePromoWithAnnual`) uses
`resolvedOptions.instant`. `buildPriceHTML` selects this path for an ABM offer
with `displayAnnual`, a supplied promotion code, and an offer promotion, unless
another template takes precedence. The ordinary `template: 'annual'` and
non-promo `priceWithAnnual` paths do **not** use `resolvedOptions.instant`;
the compatibility `createPriceTemplate` factory accepts `instant` in its
factory options instead.

The shared renderer never reads `?instant=` from a query string. The browser
adapter preserves the original promo-with-annual fallback, with an explicit
`options.instant` taking precedence over the query parameter, without extending
it to other template paths. Regular promotional rendering retains the legacy
`offer.promotion.displaySummary.instant` input. Where no applicable instant is
provided, existing promotion calculations use current time. Use equivalent
instants and clocks for deterministic Node/browser comparisons.

Pass a logger with `warn(message, details)` to summation and
`error(message, literal)` to HTML rendering. The default is `console`, so
standalone diagnostics are visible. Literal-formatting errors retain the existing
empty-literal behavior and report an error; other errors propagate. No global
logger registration or cross-request mutable state is introduced.

Consumer adapters must supply the required logger methods and forward
diagnostics to the existing Lana-backed browser logging or IO request logging,
rather than relying on the standalone console default.

### Source entry points

Consumers import rendering from `src/price.js` and selection, summation, and
plan-type normalization from `src/offers.js` using relative paths. Price-template
instances remain private to the renderer and are initialized once at module scope.
Supporting modules include `src/constants.js`, `src/price/template.js`,
`src/price/utilities.js`, `src/price/legal.js`, and `src/discount.js`.
All imports use `.js` extensions. Node smoke tests cover
these source entry points; they do not assert an installed-package contract.

The small internal boolean/predicate/escaping helpers and net-price rewrite
preserve `@dexter/tacocat-core` 1.13.1 semantics without importing its
browser-oriented entry point. Price templates, number formatting, and the ICU
formatter retain their existing repository implementations. The renderer also
retains the trial-offer net-price special case.

### Conformance

The committed goldens are the executable form of this contract: 854 raw price HTML strings, 1,731 ICU literal cases and 21 selection/bundle cases, run in Node and Chrome (see the [price README](../../../price/README.md#tests-and-golden-contract)). No expected output is computed by the renderer at test time. Do not regenerate goldens merely to pass changed output.

Future integrations must reuse this corpus, add adapter cases first, and keep the production renderer singular. Finite fixtures cover the declared contract, not every future Intl/ICU/runtime version; supported-input changes require reviewed fixture additions. Node 22 or later is required (Node 20's Intl renders German `{d, time, ::hhmma}` midnight and noon differently).

## Changes

- **1.0.0**: Initial version, extracted from the price README.
