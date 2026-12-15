# Probe: MWPW-199445 pro info-icon tooltip at 390px

Page: https://main--da-dc--adobecom.aem.live/dc-shared/fragments/tests/2026/q2/ace1205/fragments/ace1205-plans?martech=off

Before (production page, `agent-browser`, 390px): the pro `.price-plan-type .icon-button::before`
used the shared mobile rule: `left: calc(50% - 120px)`, `transform: none`, `width: max-content`. The
icon sat at x=268, so the bubble was not centered on it and ignored the viewport edge.

After (`aem up --port=3000`, same page with `?maslibs=local`, 390px, icon tapped):

- icon gets `tooltip-visible`
- `::before` bottom `17px`, margin-bottom `8px`, transform `matrix(1, 0, 0, 1, -70, 0)`, width `140px`
- shift `0px` (the bubble, x=207..347, is already inside the 16px gutters)
- screenshot: blue bubble above the icon, arrow pointing at it, text fully visible

Not checked: an icon close to the left or right edge on the live page (only unit tests cover that).
Chromium needed `--disable-features=LocalNetworkAccessChecks,...` to let the https page load localhost.
