# CLAUDE.md

Rules for code agents in adobecom/mas. Code style for Lit and Spectrum code is in @studio/AGENTS.md.

## Workspaces and commands

Run commands from the repo root unless a `cd` is shown. Node 20 (`.nvmrc`), Node 22 for `io/`.

| Path                           | What it is                                                                                                           | Tests                                                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `web-components/`              | `@adobecom/mas`: merch-card and its variants, inline-price, checkout-link, mas-commerce-service                      | `npm run test:ci -w web-components`                                                                                  |
| `studio/`                      | M@S Studio, the authoring UI (Lit, Spectrum Web Components)                                                          | `npm run test:node -w studio`, then `cd studio && npx wtr --config ./web-test-runner.config.mjs --files test/<file>` |
| `io/www/`                      | Fragment pipeline on Adobe I/O Runtime, transformers in `src/fragment/transformers/`. Own npm project, 100% coverage | `cd io/www && npm ci && npm run test:ci`                                                                             |
| `io/studio/`, `io/operations/` | Studio backend actions                                                                                               | `npm run test:ci -w io/studio`, `npm run test:ci -w io/operations`                                                   |
| `price/`                       | `@adobecom/mas-price`, price rendering. 100% per-file coverage                                                       | `npm run test:ci -w price`                                                                                           |
| `checkout/`                    | Checkout URL building, re-exported by `web-components/src/buildCheckoutUrl.js`. Not a workspace                      | `npm run test:checkout`                                                                                              |
| `ost/`                         | Offer Selector Tool, bundled into `studio/ost/ost-new.js`                                                            | `npm run test:ci -w ost`                                                                                             |
| `scripts/content/`             | Content scripts, shared helpers in `common.js`                                                                       | `npm run test:ci -w scripts/content`                                                                                 |
| `nala/`                        | Playwright E2E suite. Needs IMS credentials and runs in CI                                                           | `npm run nala`                                                                                                       |
| `cfmodels/`                    | AEM content fragment models, generated from AEM                                                                      | none                                                                                                                 |

Run one web-components test file with `cd web-components && npx wtr --config ./web-test-runner.config.mjs --files test/<file>`.

Lint and format only the files you change: `npx eslint <files>` and `npx prettier --write <files>`. Do not reformat other files.

## Build outputs

`studio/build.mjs` bundles these inputs into checked-in files. After you edit an input, run `npm run build -w studio` and commit the outputs. No CI job rebuilds them, and Studio loads the committed file.

| Input                                       | Output                                                |
| ------------------------------------------- | ----------------------------------------------------- |
| `studio/src/swc.js`                         | `studio/libs/swc.js`                                  |
| `studio/src/rte/prosemirror.js`             | `studio/libs/prosemirror.js`                          |
| `studio/src/spectrum.css.js`                | `studio/libs/spectrum.js`, `studio/libs/spectrum.css` |
| `studio/src/markdown.js`                    | `studio/libs/markdown.js`                             |
| `io/studio/src/common/fragment-version.cjs` | `studio/libs/fragment-version.js`                     |
| `ost/src/**`                                | `studio/ost/ost-new.js`                               |

`studio/libs/fragment-client.js` is source, not a build output. Edit it directly.

Do not edit `web-components/dist/` or the `web-components/docs/*.html` pages that `docs/src/build-docs.sh` builds. CI rebuilds and commits them on the PR.

## Adding a field to a card

A card field crosses several layers. Change every one the field needs:

1. Confirm the field exists in `cfmodels/card.model.json` and use its name. Code cannot add a field to the AEM model.
2. Add the field to the variant's `*_AEM_FRAGMENT_MAPPING` in `web-components/src/variants/<variant>.js`. `variants.js` registers each mapping with `registerVariant`.
3. Render it in `web-components/src/hydrate.js`. `hydrate()` calls one `process*` function per field. Extend the existing one or add one beside it.
4. Style it in the variant's `static variantStyle` (shadow DOM) or in `<variant>.css.js` (light DOM). A new row joins the variant's height sync (`syncHeights` or `updateCardElementMinHeight`) so it lines up across the cards in a row.
5. Add the Studio control to `studio/src/editors/merch-card-editor.js` as `sp-field-group.toggle#<mappingKey>`. `toggleFields()` hides every toggle group whose id is not a key of the current variant's mapping.
6. Touch `io/www/src/fragment/transformers/` only when the field needs server-side resolution, such as placeholders (`replace.js`), settings (`settings.js`) or prices (`wcs.js`).
7. Test the card by hydrating a fragment and asserting the rendered DOM in `web-components/test/merch-card.<variant>.test.*` or `hydrate.test.js`. A test that only reads the mapping object proves nothing.
8. The docs source `web-components/docs/src/<page>.md` lists the gallery cards by fragment id. The visual gate and the Nala docs specs load the built page.
9. Update the Nala spec for the card in `nala/docs/<variant>/` or `nala/docs/acom/`, and for the editor in `nala/studio/merch-card-editor/`.

## Nala

You cannot run Nala here. CI runs it on the PR.

- Grep `nala/` for every selector, class name, label, CSS value and fragment field you change or remove. Update each page object (`*.page.js`) and spec (`*.spec.js`) that uses them.
- A change visible on a card or in Studio needs a Nala test. Add one if no spec covers it.
- Follow `nala/README-test-authoring.md`.

## Design work

- Take every value from the Figma node in the brief: colors, sizes, spacing, radius, icon paths and labels. Do not approximate a value, and do not draw a placeholder icon.
- Copy the nearest existing control of the same kind, including its markup, tokens and behavior. A new filter works like the other filters, and a field looks like `sp-textfield`.
- Studio runs inside `<sp-theme system="spectrum-two">` (`studio.html`). `studio/src/swc.js` imports the Spectrum 2 tokens from `@spectrum-web-components/theme/spectrum-two/`. Use global tokens such as `--spectrum-gray-500` and the `--system-*` tokens. `--mod-*` and `--spectrum-<component>-*` tokens resolve only inside that component's shadow root.
- Studio icons are inline SVG templates in `studio/src/icons.js`.

## Reuse first

Before you write a helper, component or feature, search this checkout for it. It is the base branch the change targets. Search the user-visible label, the field name and the behavior. Known shared code:

- Lana logging: `lanaAppender` in `web-components/src/lana.js`, `logToLana` in `studio/src/utils/lana-logger.js`
- Index fragment reads: `fetchIndexFragment` in `scripts/content/common.js`
- Studio helpers: `studio/src/utils/`

Put a value or helper that more than two files need in one shared module, and import it.

## Scope

- Change only what an acceptance criterion names. Add no permission, option, refactor, CSS or wrapper element that no criterion asks for.
- A struck-through criterion is removed. Do not build it.
- Find every entry point a criterion covers before you edit, for example every publish path, every creation path or every table view. Grep the callers and change each one.
- Do not change shared behavior, such as the `aem-fragment` cache, to fix one card.

## Contracts outside this repo

Unit tests mock these, so they pass when the code is wrong.

- Milo's `window.lana.log(message, options)` keeps only its own options and drops unknown keys. Put data in the message facts, as `lanaAppender` does.
- Milo wraps page content in `div.section`. A selector inside a card must not match the page around it. Scope it with `:scope`, as `pro.js` does.
- Copy AEM tag ids from an existing constant or a real fragment, never derive them. `TAG_WORKFLOW_STEP` is `mas:workflow-step` with a hyphen, while `mas:product_code` uses an underscore.
- A merch-card's `title` can be empty at first render on real pages. Read it after the card updates, as `merch-addon.js` does.
- OST returns `promotionCode: 'cancel-context'` when the promo is disabled. It is not a promo code.

## Repo style

- Do not add comments that narrate the code. Comment only why.
- No inline styles. Use `static styles`, `classMap` or `styleMap`.
- Add tests to the existing test file for the module. Create a new file only when none exists.
