---
type: Guideline
id: "GUIDE-TEST-nala-authoring"
title: Nala test authoring
description: Fixtures, isolation, readiness, assertions and validation of Nala Studio and Docs E2E tests.
status: stable
scope: project
---

# GUIDE-TEST-nala-authoring. Nala test authoring

Contributors and agents follow these rules when they add or update Nala Studio and Docs tests. Execution, caching and CI behavior are described in the [Nala guide](../../../nala/README-nala.md); ownership and recovery in the [cleanup guide](../../../nala/utils/README-cleanup.md).

## Rules

| Rule | Level |
|---|---|
| [GUIDE-TEST-nala-authoring-R01. Import tests from the Nala fixtures](#guide-test-nala-authoring-r01-import-tests-from-the-nala-fixtures-must) | MUST |
| [GUIDE-TEST-nala-authoring-R02. Keep test data in the feature's spec](#guide-test-nala-authoring-r02-keep-test-data-in-the-features-spec-must) | MUST |
| [GUIDE-TEST-nala-authoring-R03. Tag every test](#guide-test-nala-authoring-r03-tag-every-test-must) | MUST |
| [GUIDE-TEST-nala-authoring-R04. Isolate Studio tests](#guide-test-nala-authoring-r04-isolate-studio-tests-must) | MUST |
| [GUIDE-TEST-nala-authoring-R05. Reuse the editor only for immutable setups](#guide-test-nala-authoring-r05-reuse-the-editor-only-for-immutable-setups-must) | MUST |
| [GUIDE-TEST-nala-authoring-R06. Persist changes only on test-owned fragments](#guide-test-nala-authoring-r06-persist-changes-only-on-test-owned-fragments-must) | MUST |
| [GUIDE-TEST-nala-authoring-R07. Register new creation flows for cleanup](#guide-test-nala-authoring-r07-register-new-creation-flows-for-cleanup-must) | MUST |
| [GUIDE-TEST-nala-authoring-R08. Interact through the readiness helpers](#guide-test-nala-authoring-r08-interact-through-the-readiness-helpers-must) | MUST |
| [GUIDE-TEST-nala-authoring-R09. Wait for state, not time](#guide-test-nala-authoring-r09-wait-for-state-not-time-must) | MUST |
| [GUIDE-TEST-nala-authoring-R10. Perform each mutation once](#guide-test-nala-authoring-r10-perform-each-mutation-once-must) | MUST |
| [GUIDE-TEST-nala-authoring-R11. Do not fake application behavior](#guide-test-nala-authoring-r11-do-not-fake-application-behavior-must) | MUST |
| [GUIDE-TEST-nala-authoring-R12. Keep required assertions unconditional](#guide-test-nala-authoring-r12-keep-required-assertions-unconditional-must) | MUST |
| [GUIDE-TEST-nala-authoring-R13. Follow the Docs page lifecycle](#guide-test-nala-authoring-r13-follow-the-docs-page-lifecycle-must) | MUST |
| [GUIDE-TEST-nala-authoring-R14. Restore shared Docs pages](#guide-test-nala-authoring-r14-restore-shared-docs-pages-must) | MUST |
| [GUIDE-TEST-nala-authoring-R15. Name files for discovery and sharding](#guide-test-nala-authoring-r15-name-files-for-discovery-and-sharding-must) | MUST |
| [GUIDE-TEST-nala-authoring-R16. Do not change parallelism from a test](#guide-test-nala-authoring-r16-do-not-change-parallelism-from-a-test-must) | MUST |
| [GUIDE-TEST-nala-authoring-R17. Run the affected scenario before submitting](#guide-test-nala-authoring-r17-run-the-affected-scenario-before-submitting-must) | MUST |
| [GUIDE-TEST-nala-authoring-R18. Report failures without leaking data](#guide-test-nala-authoring-r18-report-failures-without-leaking-data-must) | MUST |

### GUIDE-TEST-nala-authoring-R01. Import tests from the Nala fixtures (MUST)

Studio tests belong under `nala/studio/<feature>/tests/` and import `test`, `expect` and page objects from `nala/libs/mas-test.js`. Live Docs tests belong under `nala/docs/` and import `test` and `expect` from `nala/libs/docs-test.js`. Do not bypass these fixtures with a direct Playwright `test` import: they install request pacing, static caching, reporting and owned teardown. Benchmark/timing tests retain their dedicated fixtures.

### GUIDE-TEST-nala-authoring-R02. Keep test data in the feature's spec (MUST)

Keep test inputs in the feature's spec: fragment IDs, OSIs, locales, search terms and expected content. Define each feature's data explicitly; reuse shared constants such as `PRICE_PATTERN`, not a mutable shared data object.

### GUIDE-TEST-nala-authoring-R03. Tag every test (MUST)

Include the existing `@mas-studio` or `@mas-docs` tag and a specific scenario tag.

### GUIDE-TEST-nala-authoring-R04. Isolate Studio tests (MUST)

Call `setTestPage(testPage)` for failure reporting and `await studio.openPage(testPage)` for the starting route. The Studio fixture creates fresh page objects and a fresh context for each test. Do not share a writable fragment, page, context or editor store between tests, or rely on another test having run first.

### GUIDE-TEST-nala-authoring-R05. Reuse the editor only for immutable setups (MUST)

Leave `reuseEditor` unset for navigation, initialization, refresh and other scenarios whose setup reads are themselves under test. For repeated editor or clone/save setups against an immutable source, a suite can opt into `test.use({ reuseEditor: true })`. This reuses only successful initial source reads; edits, commerce assertions, refreshes, saves and deletes must remain live. Do not add test-specific HAR files or broader API mocks to make an E2E pass.

### GUIDE-TEST-nala-authoring-R06. Persist changes only on test-owned fragments (MUST)

Persisted changes must use a test-owned clone or newly created fragment, not a shared baseline. Use `studio.cloneCard()`, `studio.createFragment()` and `studio.createVariation()` for their supported flows. These helpers register creation intent and ownership; use their returned IDs to locate the result:

```js
const clonedId = await studio.cloneCard(data.cardid);
await editor.fillRteField(editor.title, data.title);
await studio.saveCard();
await expect(await studio.getCard(clonedId)).toBeVisible();
```

Do not find a clone by selecting any fragment different from the source ID or by matching a generic name. Unsaved edit/discard scenarios can use baseline fixtures, but must use `studio.discardEditorChanges(editor)` and verify that the original content is unchanged. Keep a real UI delete action when deletion is the behavior under test.

### GUIDE-TEST-nala-authoring-R07. Register new creation flows for cleanup (MUST)

If a new creation flow cannot use an existing helper, integrate `beginFragmentCreation()` before the single creation action and `completeFragmentCreation()` after successful creation. Follow existing helpers rather than adding separate cleanup searches. New recovery folders must also be covered by the [cleanup guide](../../../nala/utils/README-cleanup.md) and recovery path configuration. Cleanup deletes exact run-owned IDs; a unique name alone does not replace registration. Never delete everything created by the automation account, another worker or another run.

### GUIDE-TEST-nala-authoring-R08. Interact through the readiness helpers (MUST)

| Action                   | Required approach                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Rich-text edit or clear  | Use `editor.fillRteField()` or `editor.clearRteField()`; they verify the editor model, not just DOM text.    |
| Spectrum picker          | Use the shared picker helper where applicable; verify visibility, enabled state, selected value and closure. |
| Grouped locale selection | Use `studio.createVariation(id, locales)`; it checks actionability and committed tags before creation.       |
| Save                     | Use `studio.saveCard()`; a transient toast is not proof that the write completed.                            |
| Search or filtering      | Wait for the committed query/selection, finished loading and expected results.                               |
| Table content            | Resolve fields by their headers and wait for hydrated cells, not fixed column counts or empty row hosts.     |
| Price or checkout        | Assert the resolved live value/link; editor visibility alone is insufficient.                                |

### GUIDE-TEST-nala-authoring-R09. Wait for state, not time (MUST)

Use locator assertions and existing readiness helpers instead of `waitForTimeout()` or `networkidle`. For a new operation without a helper, register its response/event wait before the action, then verify the successful response and authoritative UI state.

### GUIDE-TEST-nala-authoring-R10. Perform each mutation once (MUST)

Do not put clones, saves, deletes or selections inside retry loops or retrying assertions.

### GUIDE-TEST-nala-authoring-R11. Do not fake application behavior (MUST)

Do not dispatch synthetic application events, set component state or suppress errors to make the test pass. Do not introduce blanket force-clicks. Existing bounded opening/actionability recovery is allowed before the actual selection or write; a genuine application failure must remain a failure.

### GUIDE-TEST-nala-authoring-R12. Keep required assertions unconditional (MUST)

Do not skip validation because a widget or field is missing, catch an assertion error, remove commerce/accessibility checks or increase global timeouts to hide instability.

### GUIDE-TEST-nala-authoring-R13. Follow the Docs page lifecycle (MUST)

For a simple Docs scenario, use the page fixture from `docs-test.js`. For existing named-page suites, follow `createWorkerPageSetup()` and its setup, `beginTest()`, `finishTest()` and cleanup hooks. Await `getPage(name)` only when that locale/theme is needed; do not eagerly load every configured page. Do not add an unused page fixture to a named-page test.

### GUIDE-TEST-nala-authoring-R14. Restore shared Docs pages (MUST)

Named Docs pages are reused, so restore viewport, accordion, theme and other UI mutations even after a failure. Keep tests independently retryable; do not introduce serial dependencies or share API/event state.

### GUIDE-TEST-nala-authoring-R15. Name files for discovery and sharding (MUST)

Name executable files `*.test.js`. Studio shard selection is automatic through `utils/studio-shards.js`; keep whole files together and use the existing suite/workload naming conventions. New files are included automatically, but review shard balance when adding a large workload or changing a suite's behavior.

### GUIDE-TEST-nala-authoring-R16. Do not change parallelism from a test (MUST)

Do not raise workers or override EDS/Odin caps in a test. Dependency caches are separate from run-only HARs, auth and data.

### GUIDE-TEST-nala-authoring-R17. Run the affected scenario before submitting (MUST)

Check discovery and run the affected scenario against the intended branch:

```sh
npx playwright test --list --project=mas-studio-chromium
npx playwright test --list --project=mas-docs-chromium

# Example: substitute your branch, scenario tag and project.
npm run nala MWPW-209637-2 @studio-create-grouped-variation-editor project=mas-studio-chromium
```

Use the credentials/setup described in the [Nala guide](../../../nala/README-nala.md). For a fork deployment, pass the matching `owner=<owner>`. When changing fixtures, caching, readiness or teardown, also exercise affected tests together with the configured parallel allocation; a single passing test or discovery-only run does not demonstrate parallel stability. Report the exact command, branch and outcome in the PR, and explicitly identify anything not run.

### GUIDE-TEST-nala-authoring-R18. Report failures without leaking data (MUST)

Preserve useful failure/request reporting without logging credentials, response bodies or implementation-only debug output.
