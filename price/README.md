# Shared price rendering

Framework-free, source-ESM price rendering extracted from M@S web-components.
Runs natively in Node 22+ and browsers, with **no runtime dependencies**, DOM,
network calls, or import-time browser configuration.

This private workspace is not published. Web-components and the inactive io/www
price transformer import the shared source directly via relative paths, without
declaring an installed-package dependency. The workspace provides test tooling.
Web-components retains browser option/diagnostic adapters, not a separate renderer.
Production pipeline rendering is not enabled.

## API

The renderer's API, inputs, markup, diagnostics and conformance rules are specified in [SPEC-COM-price-rendering](../docs/specs/commerce/SPEC-COM-price-rendering.md). A change to that contract updates the spec and bumps its version.

## Tests and golden contract

From the repository root:

```sh
npm --prefix price run test:ci
npm --prefix price run test:node
npm --prefix price run test:browser
```

`test:ci` runs native Node contracts with coverage, then real Chrome tests.
Coverage includes all `src/**`, with no inherited blanket exclusions.
Statements, branches, functions, and lines must each reach **100% in every source file**.
CI runs Node 22 and 24.
Chrome must be installed, as for existing Web Test Runner workspaces.

Renderer-owned price, legal, discount, formatting, and literal tests are
co-located under `test/browser/price/` and `test/browser/discount/`, with their
original snapshots and matrix data. Their HTML snapshot helper is test-only;
production rendering does not depend on browser test utilities. Literal tests
also validate the authored consumer data in `web-components/price-literals.json`;
shared-price CI runs when that file changes. The browser service retains its
own integration tests and all 854 service-level goldens in
`web-components/test/price.test.js`.

`test/fixtures/price-html.expected.json` contains **854 raw HTML golden strings**
captured before extraction from `web-components/src/price.js` at
`58b8724dfdfaea7bc1aa17422adb75991c058cfe`, in Chrome with UTC and a fixed
`2025-01-15T12:00:00.000Z` clock. The file records browser/source provenance.
`cases.js` retains inputs for the complete captured matrix:
6 locales × 4 customer segments × 11 template paths × 3 offer shapes, plus
62 named edge cases. Segment display flags are explicit resolved inputs, not
tests of tax-policy fetching. Preformatted cases deliberately test verbatim
WCS leaves, not consistency between arbitrary leaf strings and numeric prices.

The independent Node/browser tests compare against those committed strings,
and the browser also compares directly against freshly computed native Node
results served by its test-only middleware. The executed `parityCases` matrix
uses INDIVIDUAL and TEAM as representatives for per-unit display off/on:
6 locales × 2 resolved-flag states × 11 template paths × 3 offer shapes,
plus all 62 edge cases and two focused STUDENT/UNIVERSITY label regressions.
This executes **460 price cases** rather than repeating equivalent segment
combinations. Fixture contract tests require every omitted segment row to have
the same original golden output as its TEAM representative. All 854 original
inputs and expectations remain available for characterization and integration;
add executed cases whenever a segment acquires distinct renderer behavior.
No expected HTML is computed by
the new renderer at test time. A differing actual price is rejected by the
parity-harness regression.

`message-format.expected.json` preserves the existing repository's 1,731 ICU
golden literal cases, including plural/select, number/date/time skeletons,
escaping, links, invalid syntax, and missing arguments. Node and Chrome run
the same corpus in UTC.

The browser template suite also retains the inherited plural arguments and
string/null/undefined input variants, de-duplicating identical inputs against
that corpus. It uses the same canonical fixture under `test/fixtures/`, not a
second snapshot copy.

Selection/summation contracts additionally test mutation, identity, warnings,
tax-exclusive/trial rewriting, soft bundles, annualized prices, and non-positive
sums. `offers.expected.json` captures 21 selection/bundle cases from the same
unchanged legacy browser revision; both runtimes check returned values and
input-array mutation against those goldens and against each other.
Test names describe one behavior each. Follow red/green/refactor when
adding functionality: write the failing test, observe it fail, implement, then
refactor while green. Do not regenerate goldens merely to pass changed output.

Future integrations must reuse this corpus, add adapter cases first, and keep
the production renderer singular. Finite fixtures cover the declared contract,
not every future Intl/ICU/runtime version; supported-input changes require
reviewed fixture additions.

Node 20 is deliberately excluded: its Intl implementation renders German
`{d, time, ::hhmma}` with `00` rather than Chrome/Node 22's `12` at midnight and
noon. Although every price HTML fixture matches on Node 20, the two strict
time-literal goldens do not. Requiring Node 22 (already required by io/www)
preserves the extracted formatter unchanged instead of concealing drift or
changing locale-sensitive behavior during extraction.
