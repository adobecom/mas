# PROBE (before edit)

- `agent-browser open <ace1205-plans URL>` -> opened "Plans that work for you."
- `agent-browser wait 5000` -> Done
- `agent-browser snapshot -i` -> listed tabs, card headings, info `button [ref=e184]`, `e187`, `e191`, etc.
- `agent-browser set viewport 390 844` -> Done
- `agent-browser eval` (pro card icon computed style, scrolled into view) -> variant=pro, icon left=268.5px width=18, `::before` left=`calc(50% - 120px)`, position absolute, width max-content: bubble is offset by a fixed amount, not centered on the icon and not clamped to the card.

# PROBE (after edit)

- `agent-browser open http://localhost:8765/index.html` (static page with dist/merch-card.js and one pro card) -> loaded.
- `agent-browser set viewport 390 844`, `agent-browser eval` (`::before` computed style) -> positionArea `none`, justifySelf `auto`. The override did not show here. The static page may not load the card's variant styles. Not confirmed in the preview.
- `agent-browser screenshot /tmp/after390.png` -> saved, not inspected.
- `agent-browser set viewport 1280 800`, eval positionArea -> `none` (desktop unchanged).
- Unit tests in web-components/test/merch-card.pro.test.js (Chrome via wtr) did show positionArea `top` and justifySelf `anchor-center` at 390px: 207 passed, 0 failed.
