# Merch At Scale

This repository provides a suite of features and web components to support merchandising content across various surfaces, starting from adobe.com. It integrates core commerce capabilities and reusable components designed to simplify development and improve the user experience.

For a developer guide please see [mas.js documentation](https://mas.adobe.com/web-components/docs/mas.js.html)

## Features

### Web Components

Interactive web components built using the [Lit](https://lit.dev/) framework, offering a vanilla HTML/JS approach:

- **Merch Cards**
- `catalog`
- `image`
- `inline-heading`
- `mini-compare-chart`
- `plans`
- `product`
- `segment`
- `special-offers`
- `twp`
- `ccd-slice`
- `ccd-suggested`
- **Merch Card Collection**
    - Features:
        - Filtering by category and device type
        - Keyword search
        - Sorting (natural order)
        - Deep linking
        - Query parameter support
        - "Show more" button

### Commerce Services

Generic commerce-related logic, including:

- `mas-commerce-service` to enable mas commerce in the page
- `price` and `checkout-link` custom elements
- Functions for building checkout URLs and resolving price offers

### Installation

Install development dependencies from the repository root.

```sh
npm install
```

### Shared price rendering

Web-components adapts the [shared price renderer](../docs/specs/commerce/SPEC-COM-price-rendering.md) through
relative `.js` imports, retaining option collection, tax defaults, WCS fetching,
DOM updates and browser diagnostics. `buildPriceHTML(offers, options)` remains
unchanged, including the query-string fallback for missing/falsy `instant`.

Use Node 22+ for web-components tests and builds; Studio and the repository's
`.nvmrc` remain on Node 20.

### Shared checkout decisions

`mas-commerce-service.checkoutDecisions` exposes the frozen, stateless
[shared checkout decision helpers](../checkout/README.md). The read-only getter
is available on constructed service elements before connection or activation,
through both the `commerce.js` and `mas.js` entry points.

The helpers select workflow fallbacks, checkout configs and modal paths/hashes,
and classify 3-in-1 eligibility. Callers provide explicit page flags and offer
context; fetching, localization, DOM changes and action handlers stay in browser
adapters. An unmapped segment or absent segmented path returns `undefined`, so
the adapter must skip the modal rather than select another audience's target.
See the shared module documentation for inputs, precedence and rollout rules.

### Building

mas builds packages both for Milo and external consumers.
the evergreen mas.js is located at /web-components/dist/mas.js

```sh
npm run build
```

Deploy additive commerce exports before switching cards to use them; after CDN propagation, allow at least the two-hour browser cache window (prefer the next day).
Long-lived tabs may retain old modules beyond that window; elapsed time alone does not guarantee version compatibility. Roll back cards before removing exports.

#### Build documentation

```sh
npm run build:docs
```

### Testing

This package uses:

- [Web Test Runner](https://modern-web.dev/docs/test-runner/overview/)
- [ChaiJS](https://www.chaijs.com/api/bdd/)
- [SinonJS](https://sinonjs.org/releases/v15/)

Run all tests:

```sh
npm run test
```

Run a specific test:

```sh
npm run test:file -- test/settings.test.js
```

## Linting

```sh
npm run lint
```

## Troubleshooting

Reach out in the `#merch-at-scale` Slack channel for support.
