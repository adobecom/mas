# Probe: MWPW-199445 plan-type tooltip at 390px

Tool: agent-browser (chromium, viewport 390x844), page
`https://main--da-dc--adobecom.aem.live/dc-shared/fragments/tests/2026/q2/ace1205/fragments/ace1205-plans?martech=off`.

## Before (production mas.js)

- `ab eval` found 8 merch-cards and 6 `.price-plan-type .icon-button`.
- With `tooltip-visible` added, the icon at x=303 had `::before` `left: -112px`,
  `transform: none`, width 140px. The bubble is not centred and no clamp applies.

## After (local preview)

- `aem up --port=3000 --no-open` started, but the proxy failed
  (`failed to proxy AEM request /index.html: unexpected end of file`; curl returned 502).
- The page with `?maslibs=local` rendered no `.price-plan-type .icon-button` elements.
- The after state was NOT checked on the page. The unit test in
  `web-components/test/merch-card.test.html.js` covers the 390px clamp and the 1280px placement.
