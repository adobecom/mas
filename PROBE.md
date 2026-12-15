# PROBE: MWPW-199445 pro info-icon tooltip at 390px

Ran with `agent-browser` (Chromium, desktop UA, 390x844) on
https://main--da-dc--adobecom.aem.live/dc-shared/fragments/tests/2026/q2/ace1205/fragments/ace1205-plans?martech=off

## Before (live page)

- Clicked the Acrobat Pro info icon. The pro `.price-plan-type .icon-button::before`
  computed `left: calc(50% - 120px)` with no clamp. For the open icon (icon left 268px)
  the bubble resolved to `left: -112px`, so it runs past the card/screen edge.

## After (local preview, `aem up --port=3000`, `?maslibs=local`)

- Not verified in the browser: with `?maslibs=local` the page rendered 0 `merch-card`
  elements in the sandbox, so the icon could not be inspected.
- Covered by unit tests instead (`web-components/test/merch-card.pro.test.js`, "plan-type
  tooltip placement"): at 390px the bubble sits above the icon with a blue down arrow;
  icons at the left and right card edges get a shift that keeps the 140px bubble inside
  the card and viewport; at 1440px no shift is set and the desktop rule is unchanged.
