---
type: Decision
id: 'DLV-26002'
title: Define the fragment API contract
description: The fragment API is a versioned spec, with request defaults per api key and rich text fields served as authored or serialized server-side into html, json or text.
status: stable
scope: project
related:
    [
        'DLV-26001',
        'CONT-26001',
        'CONT-26003',
        'CONT-26005',
        'CONT-26006',
        'SPEC-DLV-fragment-api',
        'adr:Adobe-acom/core/KNOW-26001',
        'adr:Adobe-acom/core/KNOW-26004',
    ]
---

# DLV-26002. Define the fragment API contract

## Context

`https://www.adobe.com/mas/io/fragment` (the `io/www` `fragment` action, [ADR DLV-26001](./DLV-26001-layer-caches-from-edge-to-origins.md)) serves merch cards and collections to very different clients:

- web pages (acom, Milo sites), which hydrate the authored markup in the browser (`merch-card`, `inline-price`, `checkout-link`);
- native or server clients (Creative Cloud Desktop, Express, commerce services), which can't run that markup and need either sanitized html, a structured tree or plain text;
- agents and tools, which mostly need text.

Rich text fields are authored as html in Odin, with web component markup inside. Each client used to receive them as authored and post-process them itself, with its own sanitization. Most clients also always ask for the same surface, and every new client meant another hardcoded rule in the client or in the action.

The request parameters, their defaults and their errors were only described across the action's README and the content ADRs, so each client team had to read code to know what to send and what to expect.

## Decision

We will define the fragment API in [spec SPEC-DLV-fragment-api](../../specs/delivery/SPEC-DLV-fragment-api.md): each request parameter with whether it's required, its default and its errors. Adding, changing or removing a parameter is a change of that spec, versioned with semver.

- **Api keys** identify clients and carry their request defaults (`surface`, `type`), set in code or in the State configuration, never from request parameters.
- **Response types**: without a `type`, rich text fields are served as authored. With one, they are parsed once, server-side, into an allowlisted tree and served as `html`, `json` or `text`, in a JSON response.

## Rationale

- **One spec rather than README sections and ADRs**: client teams know what to send and what to expect without reading code.
- **Defaults per api key**: clients that always ask for the same surface or type don't repeat it, and a new client is a configuration change, not a code change in the client or the action.
- **Server-side serialization from one allowlisted tree**: sanitization is done once, the same way for every client, and the three representations can't disagree.

## Consequences

### Positive

- Clients rely on a documented, versioned contract.
- Native clients, agents and tools get safe rich text without running web components.

### Costs and risks

- Every API change must update the spec and its version in the same pull request.
- Each effective `type` is cached apart ([ADR DLV-26001](./DLV-26001-layer-caches-from-edge-to-origins.md)).
- Elements outside the allowlist are unwrapped or dropped: new authored markup needs a spec change to reach typed clients.
