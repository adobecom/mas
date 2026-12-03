---
name: visual-compare
description: Capture before/after full-page screenshots (desktop and mobile, lossless PNG) of pages that load M@S, pixel-compare them and write a Markdown report with a diff image for every difference; optionally attach it to a pull request. Use for visual regression checks of a branch through `maslibs`, or when asked for "before/after screenshots", a "visual diff" or a "visual comparison".
---

Compare how pages render with a branch's M@S build ("after") against production M@S
("before"), and report every pixel that changed.

Input: `$ARGUMENTS` — one or more page URLs that load the branch, e.g.
`https://main--da-cc--adobecom.aem.live/creativecloud/plans?maslibs=MWPW-123456&mep=off&martech=off`.
The before URL is the same URL without `maslibs` (production M@S). To compare against
another branch instead, pass `--base <branch>`.

## Before running

- Run from the repository root after `npm ci`. The script only needs the repository's
  Playwright; install its browser once with `npx playwright install chromium`.
- Use `*.aem.live` / `*.aem.page` pages: `www.adobe.com` blocks automated browsers.
- Check that the branch's built `dist` is what aem.live serves, e.g. compare
  `https://<branch>--mas--adobecom.aem.live/web-components/dist/merch-card.js` with
  `web-components/dist/merch-card.js` on the branch. The report lists the bundles each side
  actually loaded.

## Run

```sh
node .github/skills/visual-compare/visual-compare.mjs --out <dir> <after-url>...
```

Options: `--base <branch>` (before = `maslibs=<branch>` instead of production),
`--viewports desktop,mobile` (default both), `--attempts 3` (reloads both sides when one
renders no cards, the card counts differ, or a `mas/io` fragment or price request fails). Without `--out`, the output goes to a new folder in the
system temp directory; never write it inside the repository.

For each URL and viewport it:

1. Loads both pages in Playwright's Chromium (new headless mode), desktop 1440 px wide with
   a desktop Chrome user agent, mobile 390 px wide with a Pixel 7 user agent, at device scale
   1 so the screenshots are at CSS-pixel size.
2. Scrolls through the page, waits for the number of `merch-card` elements to settle, for
   every card's `checkReady()`, for all images and fonts, and hides page widgets that only
   show up on some loads (geo-routing and locale dialogs, the chat button).
3. Takes a full-page PNG (lossless, not resized) with animations disabled.
4. Compares both PNGs pixel by pixel. A pixel is **changed** when a channel differs by more
   than 2/255, and **faint** when it differs by 2/255 or less, which is not visible and is
   usually rasterisation noise in scaled images or gradients. When anything differs it writes
   a `-diff.png`: changed pixels in red and faint ones in yellow, over a faded copy of the
   before page.

Output in `<dir>`: `<page>-<hash>-<viewport>-before.png`, `-after.png`, `-diff.png` (only
when pixels differ), `report.md` and `report.json`. `<hash>` is a short hash of the full after
URL, so the same page with other query parameters gets its own files.

## Reading the result

- `report.md` lists, per page and viewport, the card counts, page sizes, changed and faint
  pixels and the first and last rows with differences, then the diff images and, collapsed,
  the screenshots.
- The report flags rows that were still not a clean load after all attempts (no cards,
  different card counts or failed `mas/io` requests). Run those URLs again with one viewport
  before reading anything into their diff.
- Look at each diff image. Faint pixels alone are not a visual change. Lazy-loaded
  third-party content (videos, personalised banners) can change between loads. Treat a difference as real only if it shows up again on a re-run and
  sits on M@S content.

## Attaching the report to a pull request

Post `report.md` as a pull request comment and let `gh` upload the images it references
(gh ≥ 2.99.0, run from `<dir>` so the relative image paths resolve):

```sh
cd <dir>
gh pr comment <pr-url> --body-file report.md $(for f in *.png; do printf -- '--attach %s ' "$f"; done)
```

Check the comment afterwards: every image link must be a `user-attachments/assets/` URL,
not a local path. GitHub accepts images up to 10 MB; if a screenshot is larger, say so in
the comment instead of shrinking it.
