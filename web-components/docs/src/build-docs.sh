#!/bin/bash

node ./docs/src/build-docs.mjs inline-price.md ./docs/inline-price.html
node ./docs/src/build-docs.mjs checkout-link.md ./docs/checkout-link.html
node ./docs/src/build-docs.mjs checkout-button.md ./docs/checkout-button.html
node ./docs/src/build-docs.mjs upt-link.md ./docs/upt-link.html
node ./docs/src/build-docs.mjs mas.md ./docs/mas.html
node ./docs/src/build-docs.mjs step-by-step.md ./docs/step-by-step.html
node ./docs/src/build-docs.mjs mas.js.md ./docs/mas.js.html
node ./docs/src/build-docs.mjs agent.md ./docs/agent.html
node ./docs/src/build-docs.mjs feature-flags.md ./docs/feature-flags.html
node ./docs/src/build-docs.mjs aem-fragment.md ./docs/aem-fragment.html
node ./docs/src/build-docs.mjs masks.md ./docs/masks.html
node ./docs/src/build-docs.mjs merch-card.md ./docs/merch-card.html
node ./docs/src/build-docs.mjs mas-compare-chart.md ./docs/mas-compare-chart.html
node ./docs/src/build-docs.mjs plans.md ./docs/plans.html
node ./docs/src/build-docs.mjs plans-collection.md ./docs/plans-collection.html
node ./docs/src/build-docs.mjs pro.md ./docs/pro.html
node ./docs/src/build-docs.mjs product-pricing.md ./docs/product-pricing.html
node ./docs/src/build-docs.mjs catalog.md ./docs/catalog.html
node ./docs/src/build-docs.mjs minicompare.md ./docs/minicompare.html
node ./docs/src/build-docs.mjs minicomparemweb.md ./docs/minicomparemweb.html
node ./docs/src/build-docs.mjs product.md ./docs/product.html
node ./docs/src/build-docs.mjs productc2.md ./docs/productc2.html
node ./docs/src/build-docs.mjs brand-concierge.md ./docs/brand-concierge.html
node ./docs/src/build-docs.mjs segment.md ./docs/segment.html
node ./docs/src/build-docs.mjs specialoffer.md ./docs/specialoffer.html
node ./docs/src/build-docs.mjs image.md ./docs/image.html
node ./docs/src/build-docs.mjs promo-use-cases.md ./docs/promo-use-cases.html
node ./docs/src/build-docs.mjs commerce.md ./docs/commerce.html
node ./docs/src/build-docs.mjs ccd.md ./docs/ccd.html
node ./docs/src/build-docs.mjs json-ld.md ./docs/json-ld.html
npx esbuild --bundle --external:*.css --outfile=./docs/spectrum.js ./docs/src/spectrum.mjs
