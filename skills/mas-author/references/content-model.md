# M@S Content Model Reference (for Odin MCP)

> Reference material for the `mas-author` skill. Load this for model IDs, stored fields, paths,
> relationships, and current feature boundaries. Raw AEM fields are not MAS-resolved content.
>
> Reviewed against `adobecom/mas` main at `b71f2ba2` (2026-12-09), with ADR feedback applied on
> 2026-12-11 and safer authoring boundaries applied on 2026-12-15. Implementation and ADR sources are linked in §12.

## 1. Mental model

M@S content is **AEM content fragments** under `/content/dam/mas`. Cards, collections, placeholders,
promotions, settings, and projects use different models and folder layouts. Template/segment baselines
are card-model fragments; product baselines use the offer model.

Most authored content is partitioned by **surface**, then **locale**, but settings and project roots
are exceptions (§4). Do not apply a card's path grammar to every fragment.

## 2. Content-fragment models

**Copy model IDs verbatim**; do not reconstruct their padding. The placeholder entry model is
`dictionnary` (double-n), while the index is `dictionary` (single-n).

All model paths below are under `/conf/mas/settings/dam/cfm/models/`.

| Model                | Model path suffix      | Model ID                                                                   | Purpose                                                           |
| -------------------- | ---------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Merch Card           | `card`                 | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NhcmQ`                      | Cards, masks, and template/segment baselines; distinguish by path |
| Collection           | `collection`           | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24`              | Ordered cards and nested collections                              |
| Dictionary Entry     | `dictionnary`          | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2RpY3Rpb25uYXJ5`             | One placeholder                                                   |
| Dictionary Index     | `dictionary`           | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2RpY3Rpb25hcnk`              | Placeholder index, field `entries`                                |
| Promotion            | `promotion`            | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3Byb21vdGlvbg==`             | Promotion project and its offer/content selections                |
| Translation Project  | `translation-project`  | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3RyYW5zbGF0aW9uLXByb2plY3Q=` | Translation or rollout project                                    |
| Bulk Publish Project | `bulk-publish-project` | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2J1bGstcHVibGlzaC1wcm9qZWN0` | Saved bulk-publish selection                                      |
| Bulk Edit Project    | `bulk-edit-project`    | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2J1bGstZWRpdC1wcm9qZWN0`     | Bulk-edit project metadata                                        |
| Settings Index       | `settings`             | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3NldHRpbmdz`                 | Surface settings index, field `entries`                           |
| Settings Entry       | `settings-entry`       | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3NldHRpbmdzLWVudHJ5`         | A setting or scoped override                                      |
| Offer                | `offer`                | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVy`                     | Product baseline; not a card                                      |
| Offer Mapping Index  | `offer-mapping-index`  | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVyLW1hcHBpbmctaW5kZXg=` | Surface offer-mapping index; read-only in this skill              |
| Offer Mapping Entry  | `offer-mapping-entry`  | `L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVyLW1hcHBpbmctZW50cnk=` | Geo-scoped offer mapping; read-only in this skill                 |

Only card and collection are the plain card/collection creation types in this skill. A familiar model
does not make a baseline, mask, or project safe to create through the plain-card workflow.
New plain cards must store numeric `compatVersion: 1`, matching Studio creation; do not use `"1"` or
omit it and fall back to legacy compatibility behavior. This is not a collection field.

## 3. Stored fields and references

| Field             | Lives on                                | Meaning                                                                        |
| ----------------- | --------------------------------------- | ------------------------------------------------------------------------------ |
| `cards`           | collection                              | Member card references                                                         |
| `collections`     | collection / project                    | Nested or selected collections                                                 |
| `variations`      | parent card/collection                  | Regional and grouped variation references; not a complete list of promo copies |
| `entries`         | dictionary/settings/offer-mapping index | Entry fragment references                                                      |
| `defaultchild`    | collection                              | Default card id; selection rules are MAS behavior                              |
| `offers`          | promotion                               | Offer ids, **plain text**, not content-fragment references                     |
| `fragments`       | promotion / translation project         | Selected fragment references                                                   |
| `placeholders`    | translation project                     | Selected placeholder references                                                |
| `pznTags`         | grouped/promo variation                 | Targeting tag values, separate from general fragment tags                      |
| `enableBaselines` | card/default fragment                   | Opt-in to baseline inheritance; variations follow their default card           |
| `osi`             | default card                            | Offer selector id; variations inherit it                                       |
| `variant`         | card                                    | Template/layout name (§8)                                                      |
| `compatVersion`   | card                                    | Numeric compatibility version; set to `1` for new plain cards                  |

Inspect field definitions and returned values before patching. Reference fields can contain paths/ids,
but not every multi-valued field is a reference. A fragment's top-level `description` metadata and its
`description` **content field** are different targets.
The parent's `variations` field holds **regional and PZN references, not translations**; different-language
copies are coordinated by translation projects.
Name a placeholder fragment after its `key` and set **either** plain `value` **or** HTML `richTextValue`,
leaving the other empty. The dictionary index must reference it before it is delivered.

## 4. Path & locale grammar

Paths below are relative to `/content/dam/mas/`:

| Content                          | Path shape                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------ |
| Card / collection                | `{surface}/{locale}/{rest-of-path}`                                            |
| Newly authored grouped variation | `{surface}/en_US/{productArrangementCode}/pzn/{name}`                          |
| Promo variation                  | `{surface}/{locale}/promotions/{campaign}/{rest-of-path}`                      |
| Promotion project                | `promotions/{name}` (shared across surfaces; no locale)                        |
| Mask                             | `{surface}/{locale}/masks/{name}`                                              |
| Placeholder index                | `{surface}/{locale}/dictionary/index`                                          |
| Template baseline                | `{surface}/{locale}/baselines/{template}/{pa}/baseline`                        |
| Market segment baseline          | `{surface}/{locale}/baselines/{template}/{pa}/{segment}/baseline`              |
| Product baseline                 | `offers/{locale}/baselines/{pa}/baseline`                                      |
| Settings index / entries         | `{surface}/settings/index` / `{surface}/settings/{name}`                       |
| Offer-mapping index / entries    | `{surface}/offer-mapping/index` / `{surface}/offer-mapping/{name}` (no locale) |
| Translation projects             | `{surface}/translations/{name}`                                                |
| Bulk publish projects            | `bulk-publish-projects/{surface}/{name}`                                       |
| Bulk edit projects               | `bulk-edit-projects/{surface}/{name}`                                          |

`{pa}` is a full product arrangement code; `{segment}` is lower-case (e.g. `edu`). COM uses the
template baseline path without a segment folder. These baseline paths are deterministic: do not
append a random suffix to bypass an existing baseline.

`en_US` is the authoring default when the user gives no locale, **not** the parent of every translated
or regional fragment. Existing `de_CH` content belongs to the `de_DE` language family. Some surfaces
have two independent English defaults, `en_US` and `en_GB` (§9).

Plain cards/collections belong in **default-locale** trees. Regional locales only hold regional
variations; their exact `fragmentPath` must match the parent, with only the locale folder changed.
Translations preserve that same relative path too. Never use `dictionary`, `promotions`, `masks`,
`baselines`, `pzn`, `settings`, `offer-mapping`, or `translations` as free content-folder names.

The shared `promotions` and `offers` roots are **not surfaces**. A promotion project's Studio link uses
a confirmed surface from its `surfaces` field/context, or omits `path`; never use `path=promotions`.
Product baselines do not have a card-editor deep link and must not produce `path=offers`.

### Surfaces

`acom`, `acom-cc`, `acom-dc`, `acom-edu`, `adobe-home`, `brand-concierge`, `ccd`, `commerce`, `dalp`,
`elements`, `express`, `genuine`, `nala`, `sandbox`.

Template availability and user permissions are surface-specific; a listed surface does not grant
access or support every template.

## 5. Variations and targeting

A MAS variation is a **separate fragment**, not an AEM-native content-fragment variation.

- **Existing regional/locale variation:** same surface and fragment sub-path as its same-language
  default parent, different locale segment. Studio still opens, edits, publishes, and renders these,
  but **new regional variations can no longer be created**. Do not create empty shells as a workaround.
  Preserve the parent's **exact** relative path, not just a similar name or product folder.
- **Grouped/PZN variation:** a fragment under a `/pzn/` path, linked through the parent's `variations`.
  New Studio creation uses the `en_US` path in §4; collections use the folder code
  `merch-card-collection`. Translation may produce grouped copies under another default-language
  locale: preserve those paths. Grouped collections snapshot the parent's stored `cards` and
  `collections` lists when created. These are Studio implementation details, **not raw creation
  instructions**: grouped/PZN creation for cards and collections is Studio-only in this skill.
- **Promo variation:** content under `promotions/`, or marked by `mas:promotion/{name}`. A promo can
  target a default fragment or a grouped source; do not classify a `/promotions/.../pzn/...` path as
  only an ordinary grouped variation. Promo discovery is not limited to the parent's `variations`.

Targeting is stored in **`pznTags`**, using existing locale/country/audience tags such as
`mas:locale/...`, `mas:pzn/country/...`, and `mas:pzn/...`. Read actual tag ids rather than manufacturing
them from a label or bare locale. General fragment-tag operations are not a substitute for patching
this field. Promo geo tags must satisfy the promotion project's mappings; use Studio for those edits.

Geo-specific promo siblings can have suffixes `-2`, `-3`, … and share a locale. They are intentional,
not duplicates. A PZN audience segment is also **not** the offer's WCS market segment: changing audience
tags does not select an EDU/COM baseline.

MAS IO selects and merges one effective variation, using promotion state, regional content, country,
and PZN matching. **Do not calculate the winner, combine overrides, or infer the served locale from
raw tags.** Use Studio/IO for effective targeting and preview.

Before deleting a card/collection, inspect `{surface}/{locale}/promotions/*/{fragmentPath}` and the
geo-suffixed/PZN promo candidates; they are discovered by path, not parent references. Incomplete
discovery requires a Studio handoff. Deleting a global promotion project **does not delete its
variation fragments**; they remain orphaned until separately cleaned up.

## 6. Tags and stored HTML

- `mas:promotion/{name}` associates promotion content; `mas:masks/...` identifies masks.
- Product and baseline metadata can use `mas:product_code/...`, `mas:market_segments/...`, and
  `mas:product_arrangement_code/...`; use existing tags.
- `mas:status/draft` and staged-content tags are authoring state. Studio clears staging during publish;
  raw lifecycle calls do not imply that Studio transition occurred.
- `mas:studio/content-type/merch-card` and `.../merch-card-collection` are internal filter tokens,
  **not** real tags to write. Determine card/collection kind from its model.
- Preserve CTA `data-key` reference keys, analytics ids, placeholder tokens, and price/checkout
  attributes when changing stored HTML. New non-OST links require analytics ids in Studio; use its
  link editor rather than claiming raw HTML was business-rule validated.

General tags may be edited on **any configured default-locale fragment**, not only `en_US`.
Regional and PZN variations inherit those tags from their default-locale parent; PZN targeting is
edited separately in the `pznTags` field, not by changing the fragment's general tags.

## 7. Feature map and handoff boundaries

| Feature                | Stored content / current behavior                                                                                                         | Use Studio for                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Cards / collections    | Sparse fields and explicit references; optional baseline inheritance                                                                      | Template validation, offers/prices, effective content, rendering                                           |
| Baselines              | Product, template, and segment defaults (§10); template/segment baselines use the card model                                              | Baseline selection, impact, restore, and Create baselines and collections                                  |
| Placeholders           | Entry fields `key`, `value`, `richTextValue`, `locReady`; index `entries`                                                                 | Referring-placeholder checks, substitution, fallback, settings-based remapping                             |
| Settings               | Surface index plus entry/override fragments (§11)                                                                                         | Scope/conflict validation, effective values, role-gated management                                         |
| Promotions             | Project offers/fragments, geo/PZN variation copies, staged content                                                                        | Geo mappings, custom-field consistency, publish via Bulk Publish, history/restore                          |
| Translations / rollout | Project fields `fragments`, `collections`, `placeholders`, `targetLocales`, `projectType`, `status`, `submissionDate`, `completedLocales` | Selection/duplication rules, baseline localization, rollout, job submission and progress                   |
| Bulk publish           | Saved selection and version/revert workflow                                                                                               | Project execution, check modifications, revision/snapshot validation                                       |
| Bulk edit              | Project metadata; field-aware find/replace and CSV tooling exist in code                                                                  | Execution where enabled; do not assume every deployment exposes it                                         |
| Offer mapping / masks  | Configuration and card-model mask fragments; offer mappings are read-only in this skill                                                   | All offer-mapping mutations/lifecycle actions; effective mapping/mask resolution and role-gated management |
| Countdown timers       | Rich-text `countdown-timer` markers on Pro and Plans templates; dates are interpreted in the visitor's local time                         | Timer visibility, localized labels, and rendered behavior                                                  |

Translation projects can select non-`en_US` content and baselines; do not impose an English-only
selection rule. Submission uses the **saved** project and asynchronous Runtime workers. Read and report
the recorded status verbatim: `QUEUED`, `RUNNING`, or `ASYNC_PROCESSING` is not proof of completed
translation. An accepted submission is not an idempotency guarantee; inspect before retrying.
Translation/rollout completion and **publishing are separate**.
Do not use `send-cf-for-translation`, `sync-cf-locales`, `retrigger-glaas-task`, or `cancel-glaas-task`
to bypass `translation-project-start`'s queue and worker-capacity controls.

Studio has scoped curator controls (including CCD/Adobe Home), promotion editor/poweruser tiers,
and per-surface settings/mask/offer-mapping gates. A tool being available is not permission to bypass
these controls; Odin remains authoritative for its ACLs.

## 8. Card variants

Current authorable values include:
`catalog`, `plans`, `plans-v2`, `plans-students`, `plans-education`, `pro`, `product`,
`brand-concierge-product`, `product-pricing`, `product-c2`, `segment`, `media`, `special-offers`,
`ccd-slice`, `ccd-suggested`, `ah-try-buy-widget`, `ah-promoted-plans`, `headless`, `mini`, `image`,
`mini-compare-chart`, `mini-compare-chart-mweb`, `simplified-pricing-express`, `full-pricing-express`,
`compare-chart-column`, `fries`, `marquee`, `faq`, `banner-blade`.

The picker filters by surface. `all` is a filter, not an authorable variant. Existing `bizpro` is a
legacy alias for `pro`; do not introduce new `bizpro` cards. Do not invent a variant for an inline
heading or assume a field is valid merely because another template stores it.

## 9. Locale support, not regional-creation permission

The source of truth is the surface-specific
[locale configuration](https://github.com/adobecom/mas/blob/main/io/www/src/fragment/locales.js).
The former regional-creation tables are intentionally replaced: their locale lists had drifted, and
regional **creation** is now deprecated. Locale support still matters for reads, targeting, preview,
and translation; it does not authorize creating regional variation fragments.

| Surface(s)                                                                                                    | Shared locale configuration | Examples and important distinctions                                                                                                                |
| ------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acom`, `acom-cc`, `acom-dc`, `acom-edu`, `brand-concierge`, `genuine`, `dalp`, `elements`, `nala`, `sandbox` | ACOM                        | Independent `en_US` and `en_GB` defaults; `en_AU`/`en_IN` belong to `en_GB`. Includes expanded English fallback markets and `fil_PH`.              |
| `ccd`, `adobe-home`                                                                                           | CCD                         | `en_US` is the English default, including regions `en_GB`, `en_AU`, `en_IN`, `en_HK`, and newer markets such as `en_BD`/`en_PK`. Includes `hi_IN`. |
| `express`                                                                                                     | EXPRESS                     | Independent `en_GB` and `en_US` defaults; includes `ar_SA`; Portuguese uses `pt_BR`, with `pt_PT` as a region.                                     |
| `commerce`                                                                                                    | COMMERCE                    | Separate configuration; do not copy ACOM or CCD's locale set.                                                                                      |

These are examples, not exhaustive allow lists. For an unfamiliar locale, verify the current
configuration or use Studio's surface-specific picker; do not infer support, a fallback chain, or an
effective pricing country. Cross-language translation and same-language rollout are project workflows.

## 10. Baselines and explicit empties

For a fragment opting in with `enableBaselines=true`, MAS resolves defaults in this order:
**product baseline → template baseline → market-segment baseline → fragment → selected variation**.
The offer determines product arrangement and market segment; this is not derivable from raw OSI text.
Variations follow the default card's baseline toggle and baseline context.

Fragment API requests can resolve an AOS offer id as well as an OSI when selecting baselines. That does
not make the AOS id an `osi` field value or guarantee an exact promotional price; keep raw authoring
and offer/price resolution separate.

Template/segment baselines have no separate baseline model, and a baseline's own variations are not
resolved as another personalization layer. Product baseline fields are mapped into card fields, not
copied by name. Masks are applied separately.

Empty stored values can mean **inherit**, not "render blank". The persisted sentinel
`<explicit_empty/>` represents intentional emptiness for supported optional fields; the pipeline
normalizes it after merging. Preserve it exactly; do not strip it, spread it across arbitrary fields,
or synthesize it to simulate Studio's restore/clear behavior. Studio also tracks inherited pieces of
HTML fields and individual What's included items.

Read/edit a specifically identified raw baseline field only as a raw operation. Baseline discovery
from an offer, effective field computation, restoring inheritance, and generating baselines/plan
cards/collections are Studio features. Baseline impact is not an ordinary AEM referenced-by list.

**Confirm reach before a raw edit or publish:** a product baseline can affect cards of a PA across
surfaces; a template baseline affects a surface/template/PA; a segment baseline narrows that scope.
Name the exact baseline and potential reach, obtain explicit confirmation, and do not claim to have
computed the effective affected-card set.

## 11. Surface settings

Settings live outside locale folders at `{surface}/settings`; the index references entry and override
fragments through `entries`. Stored fields include `name`, `valuetype`, `textValue`, `richTextValue`,
`booleanValue`, `templates`, `locales`, `geos`, `tags`, `data`, and `overrides`. Read the actual fragment:
some fields carry JSON text, not references.

Known setting names include `addon`, `secureLabel`, `displayAnnual`, `displayPlanType`, `quantitySelect`,
`hideTrialCTAs`, `hideEduDisclaimer`, `additionalModalTriggers`, and `placeholderRemap`.
Values can be scoped by template, country/locale, tags, and fragment fields. Read stored scope and
values; **do not compute which override wins**.

An offer-mapping index at `{surface}/offer-mapping/index` references `offer-mapping-entry` fragments
with `sourceoffer`, `targetoffer`, and `geos`. **Read only** in this skill; do not compute effective OSI
substitutions or mutate either model, including its tags or versions. Creating, editing, copying,
publishing, unpublishing, restoring, deleting, and index cleanup belong in **Studio Offer Mapping** at
`https://mas.adobe.com/studio.html#page=offer-mapping&path={surface}`. Settings and mappings both have
**no locale folder**.

Before editing or publishing a setting, name the exact entry and its stored scope, warn that
it can affect every matching card or the entire surface, and obtain explicit confirmation. Never
present a computed effective value after baselines, settings, offer mapping, or variation selection.
Confirmation does not make offer-mapping mutations allowed.

Studio publishes the settings or offer-mapping index along with its entry/override. Both use `entries`
for index membership and block deletion of `PUBLISHED`/`MODIFIED` entries; deleting an eligible entry
also requires index cleanup. These explain the lifecycle constraints, not permission to reproduce the
offer-mapping workflow with raw calls. Use Studio Settings or Studio Offer Mapping respectively for
scoped authoring, validation, and lifecycle management; never bypass those rules with generic deletion.

## Delivery cache caveat

`softpurge-aem-paths` invalidates **only the Odin CDN**. Pipeline input caches add roughly five minutes;
stored fragment responses can be served stale for up to one hour, and delivery-CDN/browser caches have
their own lifetimes. Neither a successful publish nor a soft-purge proves an instant consumer update.
Verify consumer state separately; do not promise a fixed propagation deadline.

## 12. Implementation sources

These links are maintenance/verification references, not permission to reimplement MAS behavior:

- [Models, surfaces, routes, and project constants](https://github.com/adobecom/mas/blob/main/studio/src/constants.js)
- [Grouped-only creation and regional deprecation](https://github.com/adobecom/mas/blob/main/studio/src/mas-variation-dialog.js)
- [Raw fragment lifecycle and grouped creation](https://github.com/adobecom/mas/blob/main/studio/src/mas-repository.js)
- [Placeholder Studio links](https://github.com/adobecom/mas/blob/main/studio/src/placeholders/placeholder-studio-link.js) and [editor links](https://github.com/adobecom/mas/blob/main/studio/src/common/utils/editor-link.js)
- [Template names and surface restrictions](https://github.com/adobecom/mas/blob/main/studio/src/editors/variant-picker.js)
- [Baseline model and paths](https://github.com/adobecom/mas/blob/main/studio/src/baselines/baseline-model.js), [inheritance ADR](https://github.com/adobecom/mas/blob/main/docs/decisions/content/CONT-0005-layer-merch-content-through-baselines.md), and [explicit empties](https://github.com/adobecom/mas/blob/main/io/www/src/fragment/utils/explicit-empty.js)
- [Settings storage/lifecycle](https://github.com/adobecom/mas/blob/main/studio/src/settings/settings-store.js) and [resolution](https://github.com/adobecom/mas/blob/main/io/www/src/fragment/transformers/settings.js)
- [Localization contract and completion limits](https://github.com/adobecom/mas/blob/main/io/studio/docs/localization-api.md)
- [Promotion publish handoff](https://github.com/adobecom/mas/blob/main/studio/src/promotions/promotion-publish-utils.js)
- [Studio role and surface gates](https://github.com/adobecom/mas/blob/main/studio/src/groups.js)
- [Countdown rules](https://github.com/adobecom/mas/blob/main/io/www/src/fragment/utils/countdown.js)
- [Content paths and reserved folders (CONT-0001)](https://github.com/adobecom/mas/blob/main/docs/decisions/content/CONT-0001-organize-content-by-surface-and-locale.md)
- [Placeholder entry naming and value choice (CONT-0002)](https://github.com/adobecom/mas/blob/main/docs/decisions/content/CONT-0002-store-placeholders-as-dictionary-entries.md)
- [Shared promotion projects and deletion (CONT-0003)](https://github.com/adobecom/mas/blob/main/docs/decisions/content/CONT-0003-model-promotions-as-projects-and-variations.md)
- [Settings and offer mapping (CONT-0004)](https://github.com/adobecom/mas/blob/main/docs/decisions/content/CONT-0004-scope-settings-per-surface.md)
- [Offer-mapping storage](https://github.com/adobecom/mas/blob/main/studio/src/offer-mapping/offer-mapping-store.js)
- [Plain-card creation fields](https://github.com/adobecom/mas/blob/main/studio/src/mas-create-dialog.js)
- [Card compatibility version](https://github.com/adobecom/mas/blob/main/web-components/src/compat-version.js)
- [Localization queue and capacity (LOC-0001)](https://github.com/adobecom/mas/blob/main/docs/decisions/localization/LOC-0001-decouple-localization-through-runtime-actions.md)
- [Delivery cache layers (DLV-0001)](https://github.com/adobecom/mas/blob/main/docs/decisions/delivery/DLV-0001-layer-caches-from-edge-to-origins.md)
