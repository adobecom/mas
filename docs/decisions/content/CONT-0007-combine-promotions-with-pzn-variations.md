---
id: CONT-0007
title: Combine promotions with PZN variations without inheriting the default promotion
status: active
scope: project
related: ['CONT-0003', 'CONT-0005', 'CONT-0006']
---

# CONT-0007. Combine promotions with PZN variations without inheriting the default promotion

## Context

[CONT-0006](./CONT-0006-select-one-fragment-variation.md) defines promotion, regional and PZN variations.
A promotion project can include a default fragment, a PZN variation, or both. Its content overrides and its offer rules
are separate: including an audience in a campaign must not accidentally give that audience the default promotion's copy,
promo code or substituted offer.

These rules describe existing delivery behavior; they do not introduce new audience or geo matching policies.

## Decision

### Promotion content

- For the selected fragment path, the default-locale and regional promotion variations are selected separately.
  When both exist, merge the regional promotion over the default promotion before applying the result to the fragment.
  Regional fields win; fields supplied only by the default promotion remain. The resulting `variationId` keeps the
  default promotion's id. This is the exception to the single-variation rule in CONT-0006.
- A promotion of a PZN variation uses that PZN variation's full path. Only PZN variations referenced by the requested
  fragment, or the requested PZN fragment itself, can supply that path; another card's identically tagged variation cannot.
- An included PZN variation's own promotion can take precedence over an ordinary regional variation.
  It is applied over the fragment and its baselines, not stacked over the ordinary regional or PZN variation.

### Audience membership

When a matching PZN variation has a matching request audience token and no ordinary regional variation takes precedence,
use that PZN path to determine promotion-project membership:

| PZN path in the selected project's fragments | Promotion of that PZN path | Content                                            | Offer rules                                         |
| -------------------------------------------- | -------------------------- | -------------------------------------------------- | --------------------------------------------------- |
| No                                           | Not applicable             | Matching PZN; do not inherit the default promotion | Do not inherit the project's default-fragment scope |
| Yes                                          | No                         | Matching PZN; do not inherit the default promotion | Apply the selected project's applicable rules       |
| Yes                                          | Yes                        | Promotion of the matching PZN                      | Apply the selected project's applicable rules       |

Without a matching audience PZN, keep default-fragment membership. Ordinary regional precedence and geo-only PZN
matching do not acquire the audience suppression rule merely because they use PZN tags or paths.

For geo-only PZN content, a selected project that curates other PZN paths but excludes the matching path can suppress
the ordinary variation fallback when no applicable promotion content exists. This explicit exclusion keeps the default
fragment's content; it is different from finding no promotion and allowing the normal regional/PZN fallback.

### Content exclusion is not offer exclusion

An offer flagged `ignore-variations` for the request geo skips promotion-content merging only.
Ordinary regional/PZN content and the selected project's promo-code and OSI-substitution rules can still apply.
Offer-rule application remains scoped to each fragment and happens after placeholder replacement.

## Rationale

- Audience campaigns are explicitly curated; a default promotion does not imply that every audience participates.
- Regional promotion copy extends the campaign's default copy without repeating every field.
- Content and offer rules are separate so a campaign can change pricing without replacing audience copy.
- Explicit suppression distinguishes an intentional exclusion from an absent promotion.

## Consequences

- Authors include a PZN path explicitly when that audience participates in a campaign, and create its promotion when
  its campaign copy differs.
- The default and regional promotion can contribute content while provenance retains the default promotion id.
- Debugging must inspect both the selected content variation and the fragment's promotion scope.
- Geo-only personalization, audience personalization and ordinary regional variations are not interchangeable.

## References

- Projects: [CONT-0003](./CONT-0003-model-promotions-as-projects-and-variations.md)
- Selection: [CONT-0006](./CONT-0006-select-one-fragment-variation.md)
- Implementation: [`customize.js`](../../../io/www/src/fragment/transformers/customize.js),
  [`promotions.js`](../../../io/www/src/fragment/transformers/promotions.js)
- Characterization: [`customize.test.js`](../../../io/www/test/fragment/customize.test.js),
  [`customize-refactor.test.js`](../../../io/www/test/fragment/customize-refactor.test.js)
