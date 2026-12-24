---
type: Decision
id: 'CONT-26001'
title: Organize merch content by surface and locale under /content/dam/mas
description: All M@S content lives under /content/dam/mas, by surface then locale, with the same fragment path in every locale, so that paths alone tell a fragment's surface, locale and role.
status: stable
scope: project
related: ['CONT-26002', 'CONT-26003', 'CONT-26004', 'SPEC-CONT-content-layout', 'adr:Adobe-acom/core/KNOW-26001']
---

# CONT-26001. Organize merch content by surface and locale under /content/dam/mas

## Context

M@S content (cards, collections, placeholders, settings, promotions, offers) is authored in AEM (Odin) through M@S Studio and delivered by the fragment pipeline (`io/www`) to many consumer sites. Studio, `io/www`, `io/studio` (translation, bulk publish), scripts and agents all derive meaning from content paths: which surface a fragment belongs to, which locale it is in, and where its translations, variations and companions live. Without one shared layout, every tool would encode its own rules and drift.

## Decision

We will store all M@S content under `/content/dam/mas`, by surface, then by locale:

- a fragment is `/content/dam/mas/{surface}/{locale}/{fragmentPath}`, with the same `fragmentPath` in every locale;
- companion content (placeholders, promotions, masks, baselines, PZN variations, settings, offer mappings) lives in reserved folders of the surface, the locale or the fragment;
- the surfaces and their locales are declared once in code (`DEFAULT_LOCALES`).

The layout, surfaces, locales and reserved folder names are specified in [spec SPEC-CONT-content-layout](../../specs/content/SPEC-CONT-content-layout.md).

## Rationale

- **Paths as the contract**: every tool can parse a path with one regex (`PATH_TOKENS`, `/content/dam/mas/{surface}/{locale}/{fragmentPath}`) without extra lookups, and authors see the same structure in Studio and in the DAM.
- **Surface first, then locale**: surfaces have different locale lists, permissions and settings. Grouping by surface keeps each consumer's content isolated.
- **Same `fragmentPath` across locales**: translation, default-language fallback and regional variations need no mapping table, only a locale swap.
- **One locale list in code**: Studio, `io/www` and translation stay consistent.
- **Regions as variations rather than full copies**: a region inherits its default locale and only stores differences, as a grouped variation tagged with its country.

## Consequences

### Positive

- Any path tells its surface, locale and role. New tools and agents can follow the layout without reading the code.
- Translation, fallback and regional variations are path operations.

### Costs and risks

- Renaming or moving a fragment changes its path in every locale, and its id. Moves need a migration.
- Adding a surface or locale is a code change in `locales.js`, plus folders and permissions in Odin.
- Reserved folder names are a convention, not enforced by AEM.
- `io/studio` still keeps its own copy of `DEFAULT_LOCALES`, which must be kept in sync.

## References

- Diagram: [M@S Content Structure](https://miro.com/app/board/uXjVHu0zLZA=/?moveToWidget=3458764683909791546)
