# Probe: MWPW-199445 (pro/bizpro info-icon tooltip clipped on mobile)

## Before (reproduction attempt, no code changed)

Commands (`ab` = `agent-browser --executable-path /usr/bin/chromium --args --no-sandbox`):

- `ab open "https://main--da-dc--adobecom.aem.live/dc-shared/fragments/tests/2026/q2/ace1205/fragments/ace1205-plans?martech=off"`
- `ab set viewport 390 844`, `ab wait 5000`, `ab snapshot -i`
- `ab wait 8000`, then `ab eval` counting `merch-card`, `.icon-button` and `aem-fragment` elements, and `ab snapshot`

Observed at 390px:

- The snapshot lists only the skip link, the Adobe link, the h1 "Plans that work for you." and the tabs Individuals, Business and Students & Teachers.
- The "Individuals" tabpanel is empty.
- `document.querySelectorAll("merch-card").length` is 0 and `.icon-button` count is 0. This was still true after 13s of waiting in total.
- There is no info icon to hover or tap, so the clipped tooltip could not be reproduced.

Result: NOT REPRODUCED. Per CLAUDE.md I stopped here. I made no source edits and did not run the "after" check on the local preview.
