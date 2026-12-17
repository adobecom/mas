---
name: mas-author
description: Operating rules for authoring Merch-at-Scale (M@S) content through Odin MCP, including cards, collections, placeholders, grouped variations, baselines, settings, promotions, and translation projects. Odin works on raw AEM fragments only; never reproduce MAS Studio or IO resolution, rendering, inheritance, targeting, or project workflows. Use for M@S discovery, editing, tagging, publishing, deletion, variation, or localization requests.
model: sonnet
effort: medium
tags: [mas, merch, odin, aem, author, allow-list, deny-list, guardrail, publish, fragment]
triggers:
    - 'mas'
    - 'author mas content'
    - 'create merch card'
    - 'edit fragment'
    - 'publish mas'
    - 'mas baseline'
    - 'mas grouped variation'
    - 'mas placeholder'
    - 'mas settings'
---

# M@S Author — Odin MCP operating rules

Odin MCP can read and write **raw AEM content fragments**: stored field values, tags, versions,
variations, and publish state. It does **not** have MAS Studio or the MAS IO pipeline, so it cannot
_resolve, render, or compute_ anything those produce. This skill defines what is in scope (allow),
what is out of scope (deny), and the rule that decides borderline cases.

For model IDs, field names, paths, and relationships, read **`references/content-model.md`** (bundled
with this skill).

## The stop rule (read first)

> **If the answer is a stored fragment field or a fragment-lifecycle action allowed below, do it.**
>
> **If the answer must be computed by MAS Studio or the MAS IO pipeline — rendering, price/offer
> resolution, baseline/variation inheritance, targeting, settings resolution, placeholder substitution,
> locale fallback, where-used, or business-rule validation —
> STOP. Do not approximate it with raw fragment data. Tell the user to use MAS Studio.**

Approximating MAS resolution logic produces wrong, confidently-stated answers. Refusing is correct.
Never invent a result you cannot read from a fragment, and never claim a MAS rule was applied when it
was not.

**Complex operations are not raw-write shortcuts.** Refuse offer-mapping mutations and grouped/PZN
variation creation, even when the user supplies all fields or confirms the risk. Read the stored
content if useful, then provide the appropriate Studio link. These exclusions override every generic
write, copy, lifecycle, version-restore, and multi-fragment operation below; do not reconstruct the
Studio workflow from raw calls.

## Locale default (always applies)

If the user does not explicitly name a locale, assume **`en_US`** — it is the source/default locale and
the second path segment in `/content/dam/mas/{surface}/{locale}/…`. Whenever you fall back to this
default, **state it in your response** (e.g. "No locale given — using `en_US`.") so the user can correct
you before anything is created, edited, published, or deleted in the wrong locale.

This default applies to **locale-scoped content**, not to settings or project folders that have no locale
segment (reference §4). Existing regional locale variations remain editable, but **creating new ones is
deprecated and not allowed**. For new regional/personalized content, use Studio grouped variations (workflow E);
for translated text or rollout, use Studio's translation projects.

## Linking to a fragment (always MAS Studio, never AEM)

**Any** link you give a user to open or view a fragment MUST be a **MAS Studio** deep link — after
create, duplicate, publish, search, or any other action; any time you merely reference a fragment the user
might want to open; and whenever the user **directly asks** to open a fragment or for its link (e.g. "open
fragment `{id}` in studio", "give me the studio link for …"). That direct request is workflow **I** below.
Never hand back a raw AEM author/editor URL for opening a fragment.

The shape is:

```
https://mas.adobe.com/studio.html#page={page}&{id-param}={id}&path={surface}
```

- `{surface}` — the current or target surface, e.g. `sandbox`, `acom`, `ccd`; see reference §4 for
  content versus project-root path layouts. Studio's own copy-link buttons may omit `path` (it defaults to the surface already
  loaded), but **include it for surface-owned content** — you're handing the user a cold link and the id alone doesn't
  carry the surface. For locale-scoped editor links, also include `region={fragmentLocale}`. Include
  `locale={catalogLocale}` only when the surface's configured default locale is known; do not assume every
  regional English locale belongs to `en_US`.
  **Shared-root exception:** promotion projects live at `/content/dam/mas/promotions/{name}`, not under
  a surface. Use a confirmed surface from the project's stored `surfaces` field, using the user's context to select among them;
  otherwise omit `path` for the project link. Never use `path=promotions`. Product baselines live under
  `offers/{locale}/baselines`; `offers` is not a consumer surface either.
- `{page}` and `{id-param}` depend on the kind of fragment:

| Fragment kind                                    | `page`               | id param               | id value                                                                              |
| ------------------------------------------------ | -------------------- | ---------------------- | ------------------------------------------------------------------------------------- |
| Card / collection / template or segment baseline | `fragment-editor`    | `fragmentId`           | the fragment id                                                                       |
| Promotion                                        | `promotions-editor`  | `promotionId`          | the promotion fragment id                                                             |
| Translation project                              | `translation-editor` | `translationProjectId` | the project fragment id                                                               |
| Mask                                             | `masks-editor`       | `maskName`             | the mask **name**, not an id                                                          |
| Bulk publish project                             | `bulkPublishEditor`  | `bulkPublishProjectId` | the project fragment id                                                               |
| Bulk edit project                                | `bulkEditEditor`     | `bulkEditProjectId`    | the project fragment id; route availability is deployment-dependent                   |
| Placeholder                                      | `placeholders`       | `search`               | the placeholder fragment id; also include `content-type=placeholder` and its `locale` |

Example (card/collection): `…/studio.html#page=fragment-editor&fragmentId={id}&path=sandbox&region=en_US`

Example (placeholder): `…/studio.html#content-type=placeholder&page=placeholders&path=sandbox&locale=en_US&search={id}`

Example (shared promotion, no surface selected): `…/studio.html#page=promotions-editor&promotionId={id}`

For surface settings, link to `…/studio.html#page=settings&path={surface}`; do not invent a
per-setting editor id. For the baselines list, use `page=baselines&path={surface}&locale={locale}`.
Offer mappings use `page=offer-mapping&path={surface}`. Offer-model product baselines have no card
editor deep link; do not invent `fragmentId` or `path=offers` for them.

Odin MCP returns AEM ids, names, and paths — treat those as the inputs for building this link, not as the
link to hand back. URL-encode parameter values. A Studio editor link is not a rendered preview: use the
editor's **Preview** action for the current surface-specific preview flow.

## Current authoring constraints

- **Stored is not effective.** Cards and variations can inherit content from baselines and parents.
  Label raw values as stored overrides, not as the final title, price, CTA, or rendered content.
- **Preserve inheritance.** Do not copy resolved fields back into a fragment, remove
  `<explicit_empty/>`, or change `enableBaselines` incidentally. For "restore from baseline" or an
  intentional visual clearing of inherited content, use Studio; it handles field and HTML-part rules.
- **OSI belongs to the default card.** Do not set or change `osi` on a variation. Changing a default
  card's OSI can require clearing existing grouped, regional, and promo variation overrides; use Studio
  for that cascade rather than changing the parent alone.
- **Keep metadata distinct.** Fragment `description` metadata is not the card's `description` content
  field. `pznTags` is a targeting field, not the fragment's general tags. Preserve CTA `data-key` and
  analytics ids when editing stored HTML; use Studio's link editor to create/validate links.
- **Read before writing.** Read the model schema for field types and the current fragment for its
  field positions and ETag. Pass that ETag as `ifMatch` for patch/delete; never reuse an old field index
  or blindly retry an optimistic-lock conflict.
- **Confirm shared-content reach before editing or publishing.** For a baseline or setting,
  state the exact entry/path and its potential PA, template, market-segment, geo, or whole-surface
  reach, then get explicit confirmation. These edits are allowed as raw writes, but one shared entry can
  affect many cards; do not claim to have calculated its effective impact or which override wins.
- **Offer mappings are read-only here.** Creating, editing, copying, tagging, publishing, unpublishing,
  restoring versions, deleting, or changing the `entries` of an offer-mapping index belongs in Studio
  Offer Mapping. Confirmation does not authorize a raw-write workaround.
- **Soft-purge is not end-to-end invalidation.** `softpurge-aem-paths` purges only the Odin CDN, not
  MAS pipeline, delivery CDN, or browser caches. Shared pipeline inputs add about five minutes; stored
  responses may be stale for up to an hour and other cache lifetimes also add up. Publishing or purging
  does not make a consumer page update instantly.
- **Respect capability gates.** Settings, masks, offer mapping, promotion management, and bulk publish
  have role/surface-specific controls. Odin ACLs still apply; do not use raw writes to bypass a Studio
  restriction or promise an action is permitted merely because a tool exists.

## Self-references ("my fragments", "what I changed")

When the user refers to themselves — "my fragments", "cards I created", "what did I publish/modify" —
resolve "me / my / mine" to the **current signed-in user**. Odin MCP already knows who that is from the
session; **do not ask for a user id.** Filter `search-aem-content-fragments` by the matching author field:
`createdBy` for created, `modifiedBy` for edited/changed, `publishedBy` for published.

## ✅ Allow list — operations Odin MCP may perform

These act on raw fragments and need no MAS code. (Tool names shown without the server prefix; in a real
harness they appear as `mcp__odin-prod__<tool>`.)
The stop rule and deny list take precedence: generic permissions never authorize offer-mapping
mutations or grouped/PZN creation.

| Category                                                                                                     | Allowed operations                                                                                                                                                                                                                                              | Odin MCP tools                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Discover / read**                                                                                          | Search/read raw fragments, models, tags, folders, publish state, ACLs, and versions. For MAS variations, read the parent's `variations` field and fetch each referenced fragment; native AEM variation tools do not apply.                                      | `search-aem-content-fragments`, `get-aem-fragment`, `get-aem-fragment-model`, `resolve-aem-fragment-path`, `manage-aem-fragment-versions` (`action=list/get`), `search-aem-tags`, `search-aem-folders`, `check-aem-folder-exists`, `get-aem-publish-queue`, `get-aem-publish-log`, `get-aem-acls-for-path` |
| **Author / write**                                                                                           | Create a fragment with the correct model id + raw field values; patch stored fields; copy a fragment; create a folder; create/update a content model; import an asset (image) referenced by a card field                                                        | `create-aem-fragment`, `patch-aem-fragment`, `copy-aem-fragment`, `create-aem-folder`, `create-aem-content-model`, `update-aem-content-model`, `import-aem-asset`                                                                                                                                          |
| **Existing grouped / locale variations**                                                                     | MAS variations are **separate fragments**, not AEM-native variations. Read/edit existing regional or grouped variations within these guardrails. Creating grouped variations is a Studio handoff (workflow E); promo variation creation also belongs in Studio. | `get-aem-fragment`, `patch-aem-fragment` (on an existing variation only)                                                                                                                                                                                                                                   |
| **Tags**                                                                                                     | Read / add / replace / delete tags on a fragment or a content model. A variation is itself a fragment, so its tags are **fragment** tags — use the fragment-tag tools on it.                                                                                    | `get-aem-fragment-tags`, `add-aem-fragment-tags`, `replace-aem-fragment-tags`, `delete-aem-fragment-tags`, `get-aem-model-tags`, `add-aem-model-tags`, `replace-aem-model-tags`, `delete-aem-model-tags`                                                                                                   |
| **Lifecycle**                                                                                                | Publish/unpublish fragments; create/restore a version; soft-purge CDN cache. Native multi-fragment publish is a normal one-shot call, not a bulk project.                                                                                                       | `publish-aem-fragments`, `unpublish-aem-fragments`, `manage-aem-fragment-versions` (`action=create/restore`), `softpurge-aem-paths`                                                                                                                                                                        |
| **Batch publish**                                                                                            | Publishing many fragments at once via the native multi-id/path array on `publish-aem-fragments`. This is the **only** allowed bulk write — batch **patch** and batch **delete** are denied (see deny list)                                                      | `publish-aem-fragments`                                                                                                                                                                                                                                                                                    |
| **Destructive** _(confirm first — see workflow C; may be role-gated; one fragment at a time, not via batch)_ | Delete a fragment (a variation is just a fragment, deleted the same way). **Deleting a published one, or deleting more than one, requires an explicit list-and-confirm first.** Folder and content-model deletion are **denied** — see deny list                | `delete-aem-fragment`                                                                                                                                                                                                                                                                                      |
| **Multi-fragment patterns**                                                                                  | Cascades expressed purely as sequences of the above — e.g. publish a placeholder **and** its index; append a path to an index's `entries`; publish a variation with its confirmed default-locale parent. This does not authorize project orchestration.         | (compositions of the tools above)                                                                                                                                                                                                                                                                          |

## ⛔ Deny list — STOP and send the user to MAS Studio

These need MAS code or violate current authoring constraints. Do **not** attempt them with raw fragments.

This includes **"show the effective value after baselines, settings, offer mapping, or variation
selection"**, even when all candidate stored values can be read.

| Request                                                                                                                                                              | Why Odin MCP can't                                                                                                                                       | Where it belongs                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| "Show the card as it will appear" / render / preview the variant layout                                                                                              | Card rendering & variant layout live in MAS web components                                                                                               | MAS Studio preview / consumer page                                                      |
| Resolve placeholders (`{{key}}` → value) or compute placeholder locale fallback                                                                                      | Placeholder substitution is the MAS IO pipeline                                                                                                          | MAS IO / Studio                                                                         |
| Resolve or display a price / offer (OSI/OST/commerce value)                                                                                                          | Price resolution is MAS + commerce code                                                                                                                  | MAS Studio / OST                                                                        |
| Compute which locale would actually serve (locale fallback chain)                                                                                                    | Fallback logic is the MAS IO pipeline                                                                                                                    | MAS IO                                                                                  |
| Create a new regional locale variation, even an empty shell                                                                                                          | Studio deprecated this flow; raw creation would bypass that constraint                                                                                   | Studio grouped variations or translation/rollout projects                               |
| Create a grouped/PZN variation, including by copying and linking an existing fragment                                                                                | Studio coordinates offer-derived paths, targeting, compatibility fields, collection snapshots, and parent links; do not reproduce that workflow          | Studio grouped-variation creation (workflow E)                                          |
| Mutate an offer-mapping entry or index, including publish, unpublish, restore, delete, or index cleanup                                                              | Studio coordinates index membership/publishing and blocks deletion of `PUBLISHED`/`MODIFIED` entries; raw calls bypass these lifecycle rules             | Studio Offer Mapping                                                                    |
| Resolve a baseline, compute inherited/effective values, restore baseline fields, or generate baselines/cards/collections from offers                                 | Requires offer resolution, layered merging, field/HTML-part rules, or the baseline-cards runner                                                          | Studio Baselines / Create baselines and collections / card editor                       |
| Predict which grouped/promo variation, country override, mask, or offer mapping will apply                                                                           | MAS IO evaluates targeting, precedence, scopes, and offer mappings                                                                                       | Studio / MAS IO                                                                         |
| Compute effective settings or placeholder remapping                                                                                                                  | Settings resolve per surface, template, geo, tags, and fragment fields                                                                                   | Studio Settings / MAS IO                                                                |
| "Where is this fragment used" / referenced-by / impact — when raw AEM references don't answer it                                                                     | MAS computes this in Studio; Odin search has no referenced-by                                                                                            | MAS Studio                                                                              |
| Validate against MAS business rules (required fields per variant, one-variation-per-locale, mask resolution, default-card logic beyond the raw `defaultchild` field) | These rules live in MAS Studio; there is no raw-fragment equivalent you can reproduce                                                                    | MAS Studio                                                                              |
| Run a bulk publish/edit **project**: publish/revert, compare saved snapshots, find/replace, or apply a CSV selection                                                 | Project execution, snapshot/revision checks, and field-aware edits are not plain fragment operations                                                     | Studio bulk features, where enabled                                                     |
| Create/manage/publish promotion variations, apply project geo mappings, or restore promotion history                                                                 | Studio coordinates geo validation, default/grouped sources, history checkpoints, and Bulk Publish handoff                                                | Studio Promotions                                                                       |
| "Send to Localization", rollout/sync, or infer translation completion                                                                                                | Studio submits a saved translation project to asynchronous Runtime workers; a queued/accepted or sent-to-loc state is not completion                     | Studio Translation projects                                                             |
| Produce translated field **values** (actual translation of text)                                                                                                     | Translation is a MAS/translation-pipeline concern                                                                                                        | MAS translation feature                                                                 |
| **Delete a folder** (`delete-aem-folder`)                                                                                                                            | Too broad and irreversible — recursively removes every fragment beneath it; not an authoring action                                                      | An AEM admin, out of band                                                               |
| **Delete a content model** (through any tool)                                                                                                                        | Affects every fragment of that type across all surfaces/locales; not an authoring action                                                                 | An AEM admin, out of band                                                               |
| AEM-native content-fragment variations (`manage-aem-fragment-variations` and native variation-tag tools)                                                             | MAS variations are separate fragments, not native alternate renditions; the generic tool's "use for all variations" guidance does not describe MAS       | Grouped creation is workflow E; read/edit an existing MAS variation as its own fragment |
| **Batch patch** — mass-edit fields across many fragments via `aem_create_batch`                                                                                      | Bypasses per-fragment review and the ordered reference/index cleanup the workflows require; a single bad patch silently hits every fragment in the batch | Patch fragments one at a time, per the relevant workflow                                |
| **Batch delete** — mass-delete via `aem_create_batch`                                                                                                                | Bypasses the per-fragment confirm gates, published-content check, and kind-specific reference cleanup in workflow C                                      | Delete one fragment/variation at a time, per workflow C                                 |

> A tool's generic capability does not override these rules. In particular, do not use native AEM
> translation/synchronization tools to sidestep MAS translation-project orchestration, or create an
> empty regional variation as a workaround for its deprecation.

**Explicit localization deny list:** do not call `send-cf-for-translation`, `sync-cf-locales`,
`retrigger-glaas-task`, or `cancel-glaas-task` for MAS translation/rollout jobs. They bypass the
`translation-project-start` queue and worker-capacity controls. Use Studio translation projects or
operator recovery through the MAS localization workflow instead.

## Guardrail workflows — step by step

Odin MCP performs none of the allowed cascades on its own — each is a sequence of allow-list operations.
Run the matching workflow or Studio handoff whenever its action is requested. Model ids, field names, and the
locale path segment are in `references/content-model.md`. When a step below touches **2 or more**
fragments: **publishing** many is one native call (`publish-aem-fragments` with an array of ids/paths);
**patching or deleting** many is **not** batched — do each as its own reviewed call so the confirm gates
and reference/index cleanup can't be skipped. Never use `aem_create_batch` for patch or delete.
(`aem_create_batch` is the real Odin tool name — underscored, unlike the hyphenated `*-aem-*` tools; not a typo.)

### A. Publish safely

1. **Read** the fragment; from its model/path/`variant` decide what kind it is.
   **Offer-mapping entry or index → STOP** and link to Studio Offer Mapping before any version or publish call.
2. **Offer a version first** — `manage-aem-fragment-versions` with `action=create` (Odin MCP does not auto-version). Skip only
   if the user declines.
3. **Cascade by kind.** Studio publishes placeholder/settings indexes with their entries. The
   variation and collection cascades below are this skill's recommendation, not mandatory MAS behavior —
   say so if asked.
    - **Placeholder (dictionary entry) — always cascade.** The index is **not** found by search — it lives
      at a fixed path: the placeholder's own parent dictionary folder, in a fragment named `index`. Publish
      the placeholder, `get-aem-fragment` at `{parentPath}/index`, publish that too. If no index exists at
      that path, stop and tell the user — an unindexed placeholder can't resolve, and this workflow does not
      create one implicitly.
    - **Regional / grouped variation — recommendation, not enforced.** Publishing a variation on its own leaves the
      parent untouched; if its default-locale parent is still a draft, the variation can go live while
      the parent stays unpublished. Recommend also publishing the confirmed parent (the fragment that lists this one in
      `variations`) and let the user decide; don't claim MAS requires it.
      For a regional variation, use the **same-language default** parent (`de_CH` → `de_DE`), never
      substitute `en_US` merely because it is the source locale.
    - **Collection — recommendation, not enforced.** Publishing a collection on its own does not publish its
      members. Studio offers opt-in reference publishing as well as a separate **bulk-publish project**
      workflow (deny list). For a single collection here, read members from `cards` (and nested
      `collections`), list any unpublished ones, and offer to include them — but tell the user this is a
      courtesy check, not something MAS does automatically.
    - **Setting / override:** also publish the settings index at
      `/content/dam/mas/{surface}/settings/index`. If applying the change requires computing scope,
      conflicts, or override precedence, stop and use Studio Settings.
    - **Baseline:** warn that consumers may inherit the changed values without explicit AEM references.
      Do not claim to have enumerated affected cards; request impact review in Studio before publishing.
    - **Plain card:** publish it. Ask before `includeReferences=true`.
4. **Account for Studio-only checks.** Studio diagnoses unresolved references and clears a fragment's
   staged flag when publishing. A raw publish does not reproduce those steps; inspect stored staging
   tags and stop for Studio if their required transition or reference safety is unclear. Placeholder
   `{{key}}` usage is textual and is not covered by AEM content-fragment references.
5. **Report** exactly what published and what did **not** (e.g. an index you couldn't resolve). Never
   claim the index/parent/members were published if they weren't, and never imply MAS auto-cascades
   variation or collection publishing when it doesn't. If the response only confirms a workflow was
   triggered/accepted, report that state; verify publish status before calling it live.

### B. Create a placeholder

1. **Verify** the target dictionary folder exists (`check-aem-folder-exists`).
2. **Create** the entry fragment with the dictionary-entry model id, stored `key` field, fragment **name equal to `key`**,
   and `locReady` (`create-aem-fragment`). Set **either** plain `value` **or** HTML `richTextValue`;
   leave the other empty. Do not populate both with the same text.
3. **Index it:** read the dictionary **index** fragment, append the new entry's path to `entries`,
   `patch-aem-fragment`. If no index exists, create it first and tell the user. An unindexed placeholder
   does not resolve.
4. Publishing is workflow **A**.

### C. Delete safely

1. **Read** the fragment. Settings/overrides have special lifecycle restrictions (reference §11); use
   Studio Settings rather than the generic delete flow. **Offer-mapping entry or index → STOP** and
   link to Studio Offer Mapping; do not delete it or patch its index through this workflow.
2. **Find usages from raw references only:** the dictionary index `entries`, any collection `cards` /
   `collections`, a parent's `variations`, and a promotion's `fragments`.
   `aem-fragment-operation-with-references` **executes** cascades; it is not a read-only usage lookup.
   Do not invoke it to discover dependencies or bypass this workflow's confirmations.
   Include grouped and promo copies, not just regional variations. Before deleting a card/collection,
   inspect the campaign folders matching
   `/content/dam/mas/{surface}/{locale}/promotions/*/{fragmentPath}`, including suffixed geo siblings
   and promo copies of grouped content. The `*` describes candidate folders to enumerate and read,
   not a promise that the search tool accepts wildcard paths. These copies are found by path, not
   the parent's `variations` field; if the complete set cannot be established, stop for Studio.
   **Deleting a shared promotion project leaves its variations behind.** Warn explicitly and use
   Studio Promotions for project deletion and a separately confirmed cleanup; never claim an automatic
   cascade. Placeholder tokens, baseline
   inheritance, settings, and offer mappings also create dependencies outside raw CF references.
3. **If usages can't be fully determined from raw data → STOP** (deny rule): tell the user to confirm
   where-used in MAS Studio before deleting. Do not guess.
4. **Confirm — deletes are permanent. Two mandatory gates, both may apply:**
    - **Published fragment.** Read status first. If the fragment (or any variation that will be deleted
      with it, per the parent cascade below) is **published**, name it as published and get explicit
      confirmation before deleting — deleting a published fragment takes live content down.
    - **More than one fragment.** If the delete removes 2+ fragments (an explicit multi-select, or a
      parent whose variation cascade pulls in others), **list every fragment that will be deleted — path
      and published/draft status each — and get one explicit confirmation covering the whole list.** Never
      delete a set the user hasn't seen enumerated.
    - Folder and content-model deletion are on the deny list — never offer them here.
5. **Clean references BEFORE deleting, in this order** — this skill uses a conservative raw-operation
   sequence, not a promise to reproduce Studio's full deletion implementation:
    - **Placeholder:** `patch-aem-fragment` the index to drop the entry from `entries` and publish the
      updated index, **then** delete the placeholder. Never delete an indexed placeholder while it's still
      listed.
    - **Locale-default (parent, non-variation) fragment:** deleting it is **not** a single-fragment
      operation. The review set includes regional, grouped, and promo copies. If that complete set and
      its project cleanup cannot be established from raw data, stop for Studio. Otherwise list and confirm
      the whole set, clear `variations` on the parent, delete each confirmed variation, then the parent.
    - **Locale variation (not the parent):** the parent is left alone. Remove the variation's path from the
      parent's `variations` field first, **then** delete the variation fragment. Do not touch the parent's
      other fields.
    - **Collection member / promotion reference:** remove the path from the collection's `cards`/
      `collections` or the promotion's `fragments`, `patch-aem-fragment`, offer to publish that update. The
      only rule here: don't leave a dangling reference.
6. **Delete** with `delete-aem-fragment` (a variation is a fragment — same tool), following the per-kind
   order above. Stop on failure; do not force-delete or continue a partial cascade silently. Report what
   was cleaned, what was deleted, and what may remain.

### D. Edit tags on a default-locale fragment

This workflow covers **general fragment tags**, not the `pznTags` targeting field.

1. **Resolve and classify** the fragment's path and parent. Verify its surface's configured default
   locale (reference §9); `en_US` is not the only default.
2. **Default-locale fragment** (e.g. `de_DE`, `fr_FR`, or `en_GB` where configured) → proceed with
   `add-aem-fragment-tags`, `replace-aem-fragment-tags`, or `delete-aem-fragment-tags`.
3. **Regional or PZN variation** → general tags inherit from the default-locale parent. Offer to edit
   that confirmed parent instead; do not write tag overrides merely because the variation is at `en_US`.
4. **Targeting changes** are different: `pznTags` is a stored field using `mas:pzn/{segment}`,
   `mas:pzn/country/{xx}`, and supported locale tags. Patch that field on an identified grouped variation
   only for an explicitly requested raw targeting edit; do not calculate which audience wins. Promo
   targeting requires project geo validation and belongs in Studio Promotions. Reads are always fine.

### E. Create a grouped / PZN variation, not a new regional variation

1. **Identify the request.** New regional locale variations are no longer authorable, including empty
   shells. Existing ones remain readable/editable. Do not silently substitute grouped creation for a
   regional or translation request.
2. **STOP raw creation.** Grouped/PZN creation belongs in Studio for both cards and collections, even
   with a supplied product arrangement code or audience tags. Do not create/copy a variation, snapshot
   collection lists, or append a new variation path to the parent as a workaround.
3. **Hand off.** Read the parent if needed and provide its Studio editor link (workflow I), directing
   the user to grouped-variation creation there. For translated text or rollout, use Studio translation
   projects instead. Do not claim to have created or linked anything.

Existing localized grouped copies may live under another default-language locale after translation;
do not move them to `en_US`. Promo variations of grouped content belong in Studio Promotions.

### F. Duplicate a card or collection

Duplicating is `copy-aem-fragment` plus, only if needed, one `patch-aem-fragment` — never a
field-by-field rebuild.

1. **Card only — OSI is required.** Before copying, check that a card has an `osi` value unless it carries an
   `offerless` tag. Ask for a target OSI (or confirm the offerless tag) before copying if the source
   doesn't already have one you can reuse.
   Check its destination against the default-locale and reserved-folder rules in workflow G too.
2. **Copy** the fragment (`copy-aem-fragment`).
3. **If the title, OSI, or tags should differ from the source**, `patch-aem-fragment` those fields on the
   copy (OSI is patched by value, not by search) and update tags via the tag tools. Otherwise the copy is
   done after step 2 — do not touch any other field.
4. Publishing the copy is workflow **A**; it starts a fresh fragment, so it is never itself a variation.
   Do not use this plain-copy flow for a grouped/promo variation or a translation project; Studio has
   separate duplication behavior, including parent links, targeting, and project status resets.

### G. Create a plain card or collection

1. **Model id** is deterministic — use the Merch Card / Collection row in `references/content-model.md`
   §2, never search for it.
   **Validate the destination before creating:** plain cards/collections belong in a configured
   **default-locale** folder, not a regional locale. Regional folders hold legacy regional variations
   only; new regional creation is deprecated. Reject reserved names used as free content folders:
   `dictionary`, `promotions`, `masks`, `baselines`, `pzn`, `settings`, `offer-mapping`, `translations`.
   Existing translations/regional variations keep the parent's exact `fragmentPath` with only the
   locale folder changed; do not rename or move them through the plain-create collision retry.
2. **Create** with `create-aem-fragment`. Card: `osi` is required unless you're also adding an `offerless`
   tag; set the stored `compatVersion` field to numeric **`1`**, not the string `"1"`, so a new card
   does not use legacy compatibility behavior. Collection: needs at least a `label` field; do not add
   this card-only compatibility field.
3. **On a name/path collision (409):** retry with a random suffix appended to the fragment **name** (a few
   attempts) — safe for a **brand-new** card or collection. **Never** apply this retry-with-suffix pattern
   to an existing regional variation or deterministic baseline path — stop and inspect the existing
   fragment. New regional variation creation is forbidden (workflow E).
4. **No content-type tag needed.** `mas:studio/content-type/merch-card` and `…/merch-card-collection` are
   not real tags ever written to a fragment — a fragment's kind is determined by its model id alone. Don't
   invent a tag-write step here.
5. **Baseline-assisted creation is a separate feature.** If the request is to select a baseline,
   generate plan cards/collections, or populate fields from an offer, use Studio. Do not replace this
   with a raw card whose inherited values were guessed or flattened.

### H. Unpublish safely

Unpublish always acts on live content, so the same confirmation gates as delete (workflow C step 4)
apply — an unpublish is never silent.

1. **Read status and kind.** Offer-mapping entries/indexes must be handled in Studio Offer Mapping;
   stop before any unpublish call. Only published fragments can be unpublished; if it isn't published,
   say so and stop.
2. **Confirm before unpublishing** — this takes content off live pages. Name the fragment and get
   explicit confirmation.
3. **More than one → list and confirm.** For a multi-select, list every fragment (path + status) and get
   one confirmation covering the whole list. Never unpublish a set the user hasn't seen enumerated.
4. **Warn on referenced content.** `unpublish-aem-fragments` takes fragment UUIDs, not paths, and can
   break live pages that still reference the content. Surface any references you can see from raw fields
   before proceeding.

### I. Open a fragment in Studio (produce its link)

This is the response to **"open fragment `{id}` in studio"**, "give me the studio link for …", "link to
this fragment", and the like. The deliverable is a **MAS Studio deep link** — building it _is_ the whole
task; do not treat it as impossible or hand back an AEM URL.

1. **Get what the link needs.** To fill the link you need the fragment's **kind** (→ `page` + id param)
   and its **surface** (→ `path`). If you were given only an id or path, `get-aem-fragment` first and read
   its **model** and **path**. Kind comes from the
   model id (card/collection → `fragment-editor`, promotion → `promotions-editor`, translation-project →
   `translation-editor`, bulk-publish-project → `bulkPublishEditor`, bulk-edit-project → `bulkEditEditor`,
   dictionary-entry → the `placeholders` page), **except** a card-model fragment
   whose path is under a `masks/` folder → that's a **mask** (`masks-editor`, keyed by `maskName`). If you
   already know the kind and surface (e.g. you just created it), skip the read. Settings live at
   `{surface}/settings`; bulk projects live at `bulk-publish-projects/{surface}/...` or
   `bulk-edit-projects/{surface}/...` (reference §4), so extract the surface from the second segment
   after the MAS root for those projects. Offer-model product baselines do not have a card editor link.
   Promotion projects at `/content/dam/mas/promotions/{name}` are shared across surfaces: choose only
   a confirmed listed surface, or omit `path`. Never treat the shared `promotions`/`offers` roots as
   surfaces; do not add a locale/region parameter to a shared promotion project.
2. **Build the link** using the "Linking to a fragment" table above — match the kind to the right `page`
   and id param.
3. **Return the link.** If the id doesn't resolve to a fragment, say so; don't guess a link.

## Quick decision test

Ask: _"Can I answer this by reading or writing a stored fragment field, or by a publish/version/tag
action?"_

- **Yes, and the request is allowed by the authoring rules above** → do it.
- **No — or it is a deprecated/role-gated flow, or needs something rendered, priced, inherited, targeted,
  substituted, fallen-back, where-used, or validated by MAS**
  → it's on the deny list; **stop and direct the user to MAS Studio.**
