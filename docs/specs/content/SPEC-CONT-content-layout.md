---
type: Spec
id: "SPEC-CONT-content-layout"
title: Content layout under /content/dam/mas
description: Folder layout, surfaces, locales, fragment paths and reserved folder names that Studio, io/www, io/studio, scripts and agents rely on.
version: "1.0.0"
status: stable
scope: project
related: ["CONT-26001", "CONT-26002", "CONT-26003", "CONT-26004", "CONT-26005", "CONT-26006"]
---

# SPEC-CONT-content-layout. Content layout under /content/dam/mas

Every M@S tool derives meaning from content paths: Studio, the fragment pipeline (`io/www`), `io/studio` (translation, bulk publish), scripts and agents. This spec is that shared contract. It implements [ADR CONT-26001](../../decisions/content/CONT-26001-organize-content-by-surface-and-locale.md).

## Contract

### Layout

```
/content/dam/mas
├── {surface}/                     one folder per consuming surface
│   ├── {locale}/                  one folder per locale, {lang}_{COUNTRY}
│   │   ├── {fragmentPath}         cards, collections, … (free sub-folders)
│   │   │   └── pzn/{name}         PZN variations of that fragment (CONT-26006)
│   │   ├── dictionary/            placeholders (CONT-26002)
│   │   ├── promotions/{project}/  promotion variations (CONT-26003)
│   │   ├── masks/                 masks
│   │   └── baselines/{template}/  template baselines (CONT-26005)
│   ├── settings/                  surface settings, locale-free (CONT-26004)
│   ├── offer-mapping/             OSI substitutions, locale-free (CONT-26004)
│   └── translations/              translation projects
├── promotions/                    promotion projects, cross-surface (CONT-26003)
└── offers/{locale}/baselines/     product baselines (CONT-26005)
```

### Surfaces

- A surface is a consumer of M@S content. The surfaces are the keys of `DEFAULT_LOCALES` in `io/www/src/fragment/locales.js`: `acom`, `acom-cc`, `acom-dc`, `acom-edu`, `adobe-home`, `brand-concierge`, `ccd`, `commerce`, `dalp`, `elements`, `express` and `genuine` are production surfaces; `sandbox` and `nala` are test surfaces.
- The surface folder name is its identifier: an api key, a delivery request and a fragment path MUST agree on it.
- Fragments MUST NOT reference content across surfaces. The only shared content is the `acom` placeholders baseline ([ADR CONT-26002](../../decisions/content/CONT-26002-store-placeholders-as-dictionary-entries.md)) and the global `promotions` and `offers` folders.

### Locales

- A locale folder is named `{lang}_{COUNTRY}` (e.g. `fr_FR`).
- Each surface declares its locales in `io/www/src/fragment/locales.js` (`DEFAULT_LOCALES`), the single source used by Studio. `io/studio/src/locales.js` mirrors it, and a parity test in `io/studio/test/locales.test.js` keeps them aligned.
- A **default locale** carries authored and translated content. Its **regions** (e.g. `BE`, `LU` for `fr_FR`; region, country and market are synonyms) are the countries it serves: a request country outside them falls back to the locale's own country, and grouped variations target them by country tag. A country can be listed under several default locales (e.g. US under `en_US`, `de_DE` and `ja_JP` on express).
- Region locale folders (e.g. `fr_LU`) only hold legacy regional variations, deprecated in favour of grouped variations ([ADR CONT-26006](../../decisions/content/CONT-26006-select-one-fragment-variation.md)).
- `en_US` is the source locale: content is authored there and translated into the other default locales.

### Fragment paths

- A fragment is identified by `/content/dam/mas/{surface}/{locale}/{fragmentPath}`, parsed by `PATH_TOKENS` (`studio/src/constants.js`).
- `fragmentPath` is free (sub-folders allowed) but MUST be **identical across locales**: a translation or legacy regional variation keeps the `fragmentPath` and only swaps the locale segment.
- The folder names `dictionary`, `promotions`, `masks`, `baselines`, `pzn`, `settings`, `offer-mapping` and `translations` are reserved for the uses above and MUST NOT be used as content folders.

### Models

Content fragment models live under `/conf/mas/settings/dam/cfm/models` and are versioned in [`cfmodels/`](../../../cfmodels/README.md). A folder holds the models documented for it (e.g. `dictionary` holds dictionary index and entries).

### Delivery resolution

- A request asks for a fragment by `id` (or by `offer` + `template` + `surface`, [ADR CONT-26005](../../decisions/content/CONT-26005-layer-merch-content-through-baselines.md)), with a `locale` and optional `country` ([spec SPEC-DLV-fragment-api](../delivery/SPEC-DLV-fragment-api.md)).
- The pipeline resolves the request `locale` to the surface's default locale (same language, else any locale of the language), reads the fragment at the same `fragmentPath` in that locale, and derives the region locale from `country`.
- Companion content (placeholders, settings, masks, promotions, baselines) is then read by path, following the content ADRs.

## Examples

The paths below are illustrative.

- `/content/dam/mas/acom/fr_FR/cards/photoshop-plans` is a card of the `acom` surface, in the `fr_FR` default locale, with `fragmentPath` `cards/photoshop-plans`. Its German translation is `/content/dam/mas/acom/de_DE/cards/photoshop-plans`.
- `/content/dam/mas/acom/fr_FR/cards/photoshop-plans/pzn/edu` is a PZN variation of that card.
- `/content/dam/mas/ccd/settings` holds the settings of the `ccd` surface, for all its locales.

## Changes

- **1.0.0**: Initial version, extracted from ADR CONT-26001. The surface list now follows `DEFAULT_LOCALES` (adds `acom-edu`, `dalp`, `elements` and `genuine`).

## References

- Implementation: `studio/src/constants.js` (`ROOT_PATH`, `SURFACES`, `PATH_TOKENS`), `io/www/src/fragment/utils/paths.js`, `io/www/src/fragment/locales.js`, `io/www/src/fragment/transformers/defaultLanguage.js`, `io/studio/src/common.js` (`getTargetPath`)
- Diagram: [M@S Content Structure](https://miro.com/app/board/uXjVHu0zLZA=/?moveToWidget=3458764683909791546)
