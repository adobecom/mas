# PROBE (MWPW-199445)

Before (remote page, 390x844, `agent-browser`):
- Opened the ace1205-plans URL, waited 5000ms, `snapshot -i` listed only the heading and three tabs.
- `document.querySelectorAll("merch-card")` returned `[]` and `.price-plan-type .icon-button` was `null`. No pro card or info icon rendered, so the clipped tooltip was NOT reproduced in the browser.

After:
- Local preview (`aem up`, `?maslibs=local`) NOT run, so there is no browser before/after of the fix.
- Checked by unit test instead: `merch-card.pro.test.js` computed-style assertions at 390, 1024 and 1280px pass.
