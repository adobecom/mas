# MWPW-199445 browser check

Viewport 390x844, `agent-browser` with the headless desktop user agent.

## Before (live page, no change)

Page: https://main--da-dc--adobecom.aem.live/dc-shared/fragments/tests/2026/q2/ace1205/fragments/ace1205-plans?martech=off

- `ab snapshot -i` lists the cards. The info icon is a CSS pseudo-element on a span, so it is not in the snapshot. I read it with `ab eval`.
- Pro card `.price-plan-type .icon-button`: icon left 302.5px, width 18px.
- `::before` computed `left: calc(50% - 120px)`, `transform: none`, `bottom: 100%`, `width: max-content`.
- There is a fixed offset and no viewport clamp. Nothing keeps the box on screen for an icon near an edge.

## After (`?maslibs=local`)

NOT VERIFIED in the browser. `aem up --port=3000` ran, but the live page could not load
`http://localhost:3000/web-components/dist/commerce.js` ("Failed to fetch dynamically imported module"),
so no merch-card rendered (0 cards) and the tooltip could not be measured.
The local path `/dc-shared/...` returns "Page not found".

Covered by unit tests instead (`web-components/test/merch-card.pro.test.js`, "pro info tooltip mobile placement"):
above the icon with a blue downward arrow at 390px, negative shift near the right edge,
positive shift near the left edge, 0px for a centred icon, no shift at 1280px, no shift for the plans variant.
