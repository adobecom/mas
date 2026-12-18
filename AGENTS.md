# Agent instructions for M@S

Rules for humans and AI agents (Copilot, Claude Code, Codex, Cursor, Piñata…) working in this repository. Tool-specific setup lives in [`.github/copilot-instructions.md`](.github/copilot-instructions.md).

## Knowledge: decisions, guidelines and specs

M@S follows the knowledge format of [Adobe-acom/core](https://github.com/Adobe-acom/core) ([SPEC-KNOW-bundle-format](https://github.com/Adobe-acom/core/blob/main/specs/knowledge/SPEC-KNOW-bundle-format.md)). Before changing code or docs, read in this order:

1. [Core's index](https://github.com/Adobe-acom/core/blob/main/index.md): org-wide decisions, guidelines and specs that apply to every project, e.g. [GUIDE-CODE-comments](https://github.com/Adobe-acom/core/blob/main/guidelines/code/GUIDE-CODE-comments.md) and [GUIDE-KNOW-contributing](https://github.com/Adobe-acom/core/blob/main/guidelines/knowledge/GUIDE-KNOW-contributing.md).
2. [M@S's index](docs/index.md): project decisions (ADRs), guidelines and specs.
3. The ADRs and specs of the area you change, e.g. [SPEC-DLV-fragment-api](docs/specs/delivery/SPEC-DLV-fragment-api.md) for `io/www` request parameters, [SPEC-CONT-content-layout](docs/specs/content/SPEC-CONT-content-layout.md) for content paths, [SPEC-COM-price-rendering](docs/specs/commerce/SPEC-COM-price-rendering.md) for the `price` workspace.

- A change to a spec's contract updates the spec and bumps its `version` in the same pull request. Merged ADRs are append-only: supersede them with a new ADR instead of changing their meaning.
- Code comments cite decisions as `ADR <ID>:`, guideline rules as `RULE <ID>:` and specs by their id, e.g. `SPEC-DLV-fragment-api:`, not tickets.
- Cite rule ids in reviews. When a project rule conflicts with core, raise it instead of diverging (GUIDE-KNOW-contributing-R13).

## Guideline rules

[GUIDE-CODE-javascript](docs/guidelines/code/GUIDE-CODE-javascript.md), in every workspace:

- GUIDE-CODE-javascript-R01. Write JavaScript, not TypeScript (MUST)
- GUIDE-CODE-javascript-R02. Use modern syntax (SHOULD)
- GUIDE-CODE-javascript-R03. Prefer await, for-of loops and early returns (SHOULD)
- GUIDE-CODE-javascript-R04. Do not write defensive code (MUST)
- GUIDE-CODE-javascript-R05. Prefer named exports (SHOULD)
- GUIDE-CODE-javascript-R06. Keep barrel files to re-exports (MUST)
- GUIDE-CODE-javascript-R07. Co-locate related code (SHOULD)
- GUIDE-CODE-javascript-R08. Pass Prettier formatting (MUST)
- GUIDE-CODE-javascript-R09. Let unexpected errors propagate (MUST)
- GUIDE-CODE-javascript-R10. Document top-level exports with JSDoc (SHOULD)
- GUIDE-CODE-javascript-R11. Comment why, not what (MUST)
- GUIDE-CODE-javascript-R12. Write performant code by default (SHOULD)
- GUIDE-CODE-javascript-R13. Write only the code needed now (MUST)
- GUIDE-CODE-javascript-R14. Keep functions short and single-purpose (SHOULD)
- GUIDE-CODE-javascript-R15. Match the surrounding style (SHOULD)

[GUIDE-CODE-lit-components](docs/guidelines/code/GUIDE-CODE-lit-components.md), for custom elements in `web-components` and `studio`:

- GUIDE-CODE-lit-components-R01. Build custom elements with Lit (MUST)
- GUIDE-CODE-lit-components-R02. Render declaratively (MUST)
- GUIDE-CODE-lit-components-R03. Render sections with getters (SHOULD)
- GUIDE-CODE-lit-components-R04. Use Spectrum Web Components for UI primitives (SHOULD)
- GUIDE-CODE-lit-components-R05. Style with static styles and CSS custom properties (SHOULD)
- GUIDE-CODE-lit-components-R06. Keep web-components CSS in string modules (MUST)
- GUIDE-CODE-lit-components-R07. Communicate from child to parent with custom events (SHOULD)
- GUIDE-CODE-lit-components-R08. Derive state in willUpdate (SHOULD)
- GUIDE-CODE-lit-components-R09. Keep components small and composable (SHOULD)
- GUIDE-CODE-lit-components-R10. Project content with slots (SHOULD)
- GUIDE-CODE-lit-components-R11. Follow Spectrum design tokens (SHOULD)

[GUIDE-CODE-commits](docs/guidelines/code/GUIDE-CODE-commits.md):

- GUIDE-CODE-commits-R01. Make one logical change per commit (SHOULD)
- GUIDE-CODE-commits-R02. Write concise imperative messages (SHOULD)

[GUIDE-TEST-nala-authoring](docs/guidelines/test/GUIDE-TEST-nala-authoring.md), for Nala E2E tests:

- GUIDE-TEST-nala-authoring-R01. Import tests from the Nala fixtures (MUST)
- GUIDE-TEST-nala-authoring-R02. Keep test data in the feature's spec (MUST)
- GUIDE-TEST-nala-authoring-R03. Tag every test (MUST)
- GUIDE-TEST-nala-authoring-R04. Isolate Studio tests (MUST)
- GUIDE-TEST-nala-authoring-R05. Reuse the editor only for immutable setups (MUST)
- GUIDE-TEST-nala-authoring-R06. Persist changes only on test-owned fragments (MUST)
- GUIDE-TEST-nala-authoring-R07. Register new creation flows for cleanup (MUST)
- GUIDE-TEST-nala-authoring-R08. Interact through the readiness helpers (MUST)
- GUIDE-TEST-nala-authoring-R09. Wait for state, not time (MUST)
- GUIDE-TEST-nala-authoring-R10. Perform each mutation once (MUST)
- GUIDE-TEST-nala-authoring-R11. Do not fake application behavior (MUST)
- GUIDE-TEST-nala-authoring-R12. Keep required assertions unconditional (MUST)
- GUIDE-TEST-nala-authoring-R13. Follow the Docs page lifecycle (MUST)
- GUIDE-TEST-nala-authoring-R14. Restore shared Docs pages (MUST)
- GUIDE-TEST-nala-authoring-R15. Name files for discovery and sharding (MUST)
- GUIDE-TEST-nala-authoring-R16. Do not change parallelism from a test (MUST)
- GUIDE-TEST-nala-authoring-R17. Run the affected scenario before submitting (MUST)
- GUIDE-TEST-nala-authoring-R18. Report failures without leaking data (MUST)
