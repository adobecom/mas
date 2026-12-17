---
type: Spec
id: "SPEC-DLV-fragment-api"
title: Fragment API
description: Request parameters, api keys, surface resolution and response types of https://www.adobe.com/mas/io/fragment.
version: "1.0.0"
status: stable
scope: project
related: ["DLV-26001", "DLV-26002", "CONT-26003", "CONT-26005", "CONT-26006", "SPEC-CONT-content-layout"]
---

# SPEC-DLV-fragment-api. Fragment API

`https://www.adobe.com/mas/io/fragment` (the `io/www` `fragment` action) serves merch cards and collections to web pages, native and server clients, agents and tools. This spec is the contract they rely on. It implements [ADR DLV-26002](../../decisions/delivery/DLV-26002-define-the-fragment-api-contract.md); caching is decided in [ADR DLV-26001](../../decisions/delivery/DLV-26001-layer-caches-from-edge-to-origins.md).

## Contract

### Request parameters

| Parameter     | Required                                        | Description                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api_key`     | yes (`400` if missing, `401` if not accepted)   | Identifies the client, see [api keys](#api-keys).                                                                                                                                                                                                                                                                                                                                                                                            |
| `locale`      | yes (`400` if missing or unknown)               | `{lang}_{COUNTRY}`, resolved to the surface's default locale ([SPEC-CONT-content-layout](../content/SPEC-CONT-content-layout.md#delivery-resolution)).                                                                                                                                                                                                                                                                                                  |
| `id`          | `id`, or `offer` + `template` + surface (`400`) | Fragment (card or collection) id.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `offer`       | see `id`                                        | An OSI or an AOS offer id (32 uppercase hexadecimal characters): without `id`, the most specific baseline of that offer and `template` is the response; with `id`, an OSI overrides the root card's offer, an offer id only selects its baselines ([CONT-26005](../../decisions/content/CONT-26005-layer-merch-content-through-baselines.md)). An unknown offer id is a `404`, and an AOS failure a `503` (without `id`; with `id`, baselines are skipped). |
| `template`    | see `id`                                        | A card variant, with the same use as `offer`.                                                                                                                                                                                                                                                                                                                                                                                                |
| `surface`     | no                                              | See [surface resolution](#surface-resolution).                                                                                                                                                                                                                                                                                                                                                                                               |
| `type`        | no, `400` if not `html`, `json` or `text`       | Representation of the rich text fields, see [response types](#response-types). Defaults to the api key's; without any, the fields are served as authored.                                                                                                                                                                                                                                                                                    |
| `country`     | no                                              | Visitor country: picks the region locale and regional variations ([CONT-26006](../../decisions/content/CONT-26006-select-one-fragment-variation.md)), promotion geos ([CONT-26003](../../decisions/content/CONT-26003-model-promotions-as-projects-and-variations.md)) and the WCS pricing country, restricted to the locale's market family.                                                                                                                              |
| `pzn`         | no                                              | Comma separated personalization tokens, matched against PZN variations' `pznTags` ([CONT-26006](../../decisions/content/CONT-26006-select-one-fragment-variation.md)). Ignored (and logged) if a token isn't `[a-zA-Z0-9_-]`.                                                                                                                                                                                                                               |
| `mask`        | no                                              | Name of a mask of the surface, overlaid on the cards. Ignored (and logged) if not `[a-zA-Z0-9_-]` or not found.                                                                                                                                                                                                                                                                                                                              |
| `instant`     | no                                              | Time travel: an ISO date or epoch ms used instead of now to select promotions. Such requests bypass the stored responses.                                                                                                                                                                                                                                                                                                                    |
| `serveLatest` | no                                              | `true` selects the latest WCS offers, `false` the legacy ones, on both stage and production; without it, stage defaults to legacy and production keeps WCS's default. Selections are isolated in `body.wcs` and in the request keys, and the CDN must keep the parameter (including `false`) in its cache key. See the [Orion offer selection](../../../io/www/src/fragment/README.md#orion-offer-selection-stage-and-production) contract.  |
| `preview`     | no                                              | Not supported by this API: `400`.                                                                                                                                                                                                                                                                                                                                                                                                            |

`offer`, `template` and `surface` must match `[a-zA-Z0-9_-]` (`400` otherwise). `refresh` is reserved to the action's own background refreshes and ignored on web requests ([ADR DLV-26001](../../decisions/delivery/DLV-26001-layer-caches-from-edge-to-origins.md)). A response not modified since the `If-Modified-Since` header (its `Last-Modified` isn't later) is a `304`.

### Api keys

An api key is accepted if it is listed, as a literal or a `/regex/`, in `API_KEY_DEFAULTS` (`io/www/src/fragment/utils/configuration.js`) or in the `apiKeys` State configuration. Each key of `API_KEY_DEFAULTS` holds the request defaults of its client, `{ surface?, type? }`:

| Api key                                       | Defaults                   |
| --------------------------------------------- | -------------------------- |
| `/wcms-commerce-ims-ro-user-milo(-[a-z]+)?$/` | none                       |
| `/^CreativeCloud_v\d+_\d+$/`                  | `{ "surface": "ccd" }`     |
| `AdobeExpressWeb`                             | `{ "surface": "express" }` |
| `unified_checkout_client_v3`                  | none                       |
| `concierge-conversation-service`              | none                       |
| `acom-bc-service`                             | none                       |

The legacy `apiKeySurfaces` State configuration (`{ "<apiKey or /regex/>": "<surface>" }`) overrides their surface, and the `apiKeyDefaults` one (`{ "<apiKey or /regex/>": { "surface": "…", "type": "…" } }`) overrides both, so a workspace can add or change defaults without a deployment. Like every `configuration` member, api key settings (`apiKeys`, `apiKeySurfaces`, `apiKeyDefaults`) are read from the State configuration only, never from request parameters.

### Surface resolution

The `surface` parameter wins, then the surface of the `id` fragment, then the api key's (refining [SPEC-CONT-content-layout](../content/SPEC-CONT-content-layout.md#delivery-resolution)):

- a `surface` parameter different from the api key's surface → `404` (`surface '…' is not available for this api_key`);
- a `surface` parameter different from the `id` fragment's surface → `404` (`fragment … not found on surface '…'`);
- without `id`, the api key's surface is used when there is no `surface` parameter.

### Response types

Without a `type` (no parameter, no api key default), the rich text fields are served as authored, for web clients hydrating them (`merch-card`, `inline-price`, `checkout-link`).

With a `type`, the rich text fields of the card model (its `text/html` fields: `badge`, `trialBadge`, `prices`, `shortDescription`, `description`, `callout`, `customFields`; not `ctas`, checkout links not being rich text) of the response and of its referenced cards are parsed once, as the last step of the pipeline (`serialize` transformer), into an allowlisted tree in the Odin multi-line `json` format, then emitted per `type`:

- `html`: `{ "value": "<p>…</p>", "mimeType": "text/html" }`, re-serialized from that tree;
- `json`: `{ "json": [ { "nodeType": "paragraph", "content": [ { "nodeType": "text", "value": "…", "format": { "variants": ["bold"] } } ] } ] }`;
- `text`: `{ "value": "…", "mimeType": "text/plain" }`, one line per block.

The tree vocabulary:

- kept: `paragraph`, `header` (`style` `h1`…`h6`), `unordered-list`, `ordered-list`, `list-item`, `line-break`, `link` (`data: { href, target }`, `https:`, `mailto:` and `tel:` only, unwrapped otherwise; `value` is the Odin plain label, `content` its inline nodes, keeping its spaces and formatting), `text` with `bold`, `italic`, `underline` and `strikethrough` variants (resolved strikethrough prices included);
- unwrapped (content kept): `span`, `div`, `sup`, `sub`, `small` and unknown elements (logged);
- dropped: hidden (`.disabled`, `sr-only`) and unsafe (`script`, `style`, `iframe`…) elements, and, logged as errors, elements that aren't rich text (checkout links, `img`, `button`, `merch-icon`, `mas-mnemonic`).

The collection model has no rich text field (`compareChart` is `text/plain`): its fields are left as they are.

`type` only changes the representation of these fields: the response stays a JSON document (`Content-Type: application/json`) for every type.

The effective type, when there is one, is part of the request key (`.y-<type>`, e.g. `req-<id>-fr_FR.y-html`, DLV-26001), so each type is cached apart; requests without a type keep their `req-<id>-fr_FR` key.

## Changes

- **1.0.0**: Initial version, extracted from ADR DLV-26002.
