# Merch card template bundles

Each entry file in this folder builds to `web-components/dist/templates/<bundle>.js` and registers the card templates
used on a surface.

## How templates load

Milo (`MERCH_CARD_TEMPLATE_RULES` in `libs/utils/utils.js`) matches the page path against the rules below and
preloads/loads `templates/<bundle>.js` in parallel with `merch-card.js`.

| Rule (path after the locale) | Bundle                                |
| ---------------------------- | ------------------------------------- |
| `acrobat/plans`              | `dc`                                  |
| `products/catalog`           | `catalog`                             |
| `products/firefly/`          | `firefly`                             |
| `products/`                  | `cc`                                  |
| `creativecloud`              | `cc`                                  |
| `creativecloud/`             | `cc`                                  |
| `express/`                   | `express`                             |
| no rule matches              | every web bundle, plus a LANA warning |

- A trailing `/` matches every page under that path. Without it, the rule matches that page only (`.html` optional).
- Without a leading `/`, a rule applies to every locale (`acrobat/plans` matches `/acrobat/plans` and
  `/fr/acrobat/plans`). With a leading `/`, it applies to that exact path only (`/fr/acrobat/plans`).
- The most specific rule wins: a locale-specific rule beats an all-locale one, and a longer path beats a shorter one.
  `/products/firefly/*` matches `firefly`; `/products/firefly.html` matches `products/` (`cc`, which includes `pro`).
- Template bundles can execute either before or after `merch-card.js` (`register.js` registers synchronously when
  `merch-card` is already defined, or via `customElements.whenDefined('merch-card')` otherwise).
- Registration is idempotent (first registration of a name wins) and page CSS is deduplicated per document, so multiple
  bundles containing the same template or Phase 1 dual registration with `merch-card.js` produce no errors or duplicate
  stylesheets.
- `MerchCard.whenTemplate` is the static capability signal (`typeof customElements.get('merch-card')?.whenTemplate === 'function'`)
  indicating template-bundle support. Cards, hydration, and collections wait for templates via `whenTemplate(name)`. A
  template that is never registered rejects after `TEMPLATE_LOAD_TIMEOUT` (5 seconds foreground time) with a diagnostic
  naming the template and current pathname.

### Rollout status

- **Phase 1 (MWPW-215945, additive):** `dist/templates/*.js` and the registry are published while standalone
  `dist/merch-card.js` still registers all core templates so existing pages keep working with zero 404s before Milo
  deploys.
- **Phase 2 (MWPW-218231, Milo):** Milo preloads and loads the matching `templates/<bundle>.js` in parallel with
  `merch-card.js`.
- **Phase 3 (MWPW-218232, MAS):** Non-headless templates are removed from standalone `dist/merch-card.js` (keeping the
  headless family: `headless`, `marquee`, `faq`, `banner-blade`). Monolithic `dist/mas.js` (Studio, CCD, Adobe Home,
  Brand Concierge, Commerce) continues including every template.

## Bundles

| Bundle    | Used by                          | Templates                                                                                                                                                                                                             |
| --------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dc`      | Acrobat plans                    | pro, compare-chart-column                                                                                                                                                                                             |
| `catalog` | Catalog                          | catalog                                                                                                                                                                                                               |
| `cc`      | Creative Cloud and product pages | plans, plans-students, plans-education, plans-v2, pro, segment, special-offers, product, product-c2, product-pricing, mini-compare-chart, mini-compare-chart-mweb, image, media, compare-chart-column, inline-heading |
| `firefly` | Firefly                          | pro                                                                                                                                                                                                                   |
| `express` | Express                          | simplified-pricing-express, full-pricing-express, compare-chart-column                                                                                                                                                |
| `ah`      | Adobe Home (opt-in)              | ah-try-buy-widget, ah-promoted-plans, mini                                                                                                                                                                            |
| `ccd`     | Creative Cloud Desktop (opt-in)  | ccd-slice, ccd-suggested, mini                                                                                                                                                                                        |
| `bc`      | Brand Concierge (opt-in)         | brand-concierge-product                                                                                                                                                                                               |
| `aup`     | Commerce (opt-in)                | fries                                                                                                                                                                                                                 |

The headless family (`headless`, `marquee`, `faq`, `banner-blade`) lives in `merch-card.js` rather than a surface
bundle because the global nav uses headless cards across adobe.com.

## Adding a template to a bundle

1. Add the variant module in `web-components/src/variants/` and register it in `web-components/src/variants/variants.js`
   (or `mas.js` for opt-in app-only variants).
2. Import and register it in each surface entry file under `web-components/src/templates/` that renders it.
3. If introducing a new surface bundle, add its name to `TEMPLATE_BUNDLES` in `web-components/build.mjs`, update this
   README, and add its path rule to `MERCH_CARD_TEMPLATE_RULES` in Milo `libs/utils/utils.js`.
