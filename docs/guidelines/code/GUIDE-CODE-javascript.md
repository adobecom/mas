---
type: Guideline
id: "GUIDE-CODE-javascript"
title: JavaScript code style
description: Language, syntax, error handling, comments, performance, modules and formatting of M@S JavaScript in every workspace.
status: stable
scope: project
related: ["guideline:Adobe-acom/core/GUIDE-CODE-comments"]
---

# GUIDE-CODE-javascript. JavaScript code style

Contributors and reviewers follow these rules in every M@S workspace (`web-components`, `studio`, `price`, `checkout`, `ost`, `io/studio`, `io/www`, `scripts`). Lit components also follow [guideline GUIDE-CODE-lit-components](GUIDE-CODE-lit-components.md).

## Rules

| Rule | Level |
|---|---|
| [GUIDE-CODE-javascript-R01. Write JavaScript, not TypeScript](#guide-code-javascript-r01-write-javascript-not-typescript-must) | MUST |
| [GUIDE-CODE-javascript-R02. Use modern syntax](#guide-code-javascript-r02-use-modern-syntax-should) | SHOULD |
| [GUIDE-CODE-javascript-R03. Prefer await, for-of loops and early returns](#guide-code-javascript-r03-prefer-await-for-of-loops-and-early-returns-should) | SHOULD |
| [GUIDE-CODE-javascript-R04. Do not write defensive code](#guide-code-javascript-r04-do-not-write-defensive-code-must) | MUST |
| [GUIDE-CODE-javascript-R05. Prefer named exports](#guide-code-javascript-r05-prefer-named-exports-should) | SHOULD |
| [GUIDE-CODE-javascript-R06. Keep barrel files to re-exports](#guide-code-javascript-r06-keep-barrel-files-to-re-exports-must) | MUST |
| [GUIDE-CODE-javascript-R07. Co-locate related code](#guide-code-javascript-r07-co-locate-related-code-should) | SHOULD |
| [GUIDE-CODE-javascript-R08. Pass Prettier formatting](#guide-code-javascript-r08-pass-prettier-formatting-must) | MUST |
| [GUIDE-CODE-javascript-R09. Let unexpected errors propagate](#guide-code-javascript-r09-let-unexpected-errors-propagate-must) | MUST |
| [GUIDE-CODE-javascript-R10. Document top-level exports with JSDoc](#guide-code-javascript-r10-document-top-level-exports-with-jsdoc-should) | SHOULD |
| [GUIDE-CODE-javascript-R11. Comment why, not what](#guide-code-javascript-r11-comment-why-not-what-must) | MUST |
| [GUIDE-CODE-javascript-R12. Write performant code by default](#guide-code-javascript-r12-write-performant-code-by-default-should) | SHOULD |
| [GUIDE-CODE-javascript-R13. Write only the code needed now](#guide-code-javascript-r13-write-only-the-code-needed-now-must) | MUST |
| [GUIDE-CODE-javascript-R14. Keep functions short and single-purpose](#guide-code-javascript-r14-keep-functions-short-and-single-purpose-should) | SHOULD |
| [GUIDE-CODE-javascript-R15. Match the surrounding style](#guide-code-javascript-r15-match-the-surrounding-style-should) | SHOULD |

### GUIDE-CODE-javascript-R01. Write JavaScript, not TypeScript (MUST)

All workspaces are written in modern JavaScript. Do not add TypeScript.

### GUIDE-CODE-javascript-R02. Use modern syntax (SHOULD)

Use `const` and `let`, arrow functions, optional chaining (`?.`), nullish coalescing (`??`), destructuring and template literals.

### GUIDE-CODE-javascript-R03. Prefer await, for-of loops and early returns (SHOULD)

Use `async`/`await` rather than `.then()` chains, `for...of` rather than `.forEach()`, and early returns rather than nested conditionals.

### GUIDE-CODE-javascript-R04. Do not write defensive code (MUST)

No runtime type checks, no `typeof` guards, no `method && method()` patterns, and no `try`/`catch` unless there is a known recoverable failure mode.

### GUIDE-CODE-javascript-R05. Prefer named exports (SHOULD)

Export named bindings rather than a default export.

### GUIDE-CODE-javascript-R06. Keep barrel files to re-exports (MUST)

Barrel `index.js` files only re-export. They hold no logic.

### GUIDE-CODE-javascript-R07. Co-locate related code (SHOULD)

Keep code that changes together in the same module or folder. Avoid scattering logic across many tiny utility files.

### GUIDE-CODE-javascript-R08. Pass Prettier formatting (MUST)

Write code that passes `npx prettier --check .`, the repository-wide check run by CI: single quotes, 4-space indent, 128-character lines at the root (see `.prettierrc`), single quotes and 4-space indent in `web-components`. `npm run format` only rewrites `web-components`, `studio`, `price` and `checkout`; format other paths with `npx prettier --write <path>`.

### GUIDE-CODE-javascript-R09. Let unexpected errors propagate (MUST)

Do not swallow errors, and do not catch an error only to log and rethrow it. Throw custom errors for known failure modes that callers handle.

### GUIDE-CODE-javascript-R10. Document top-level exports with JSDoc (SHOULD)

Every exported function, class and constant has a JSDoc comment.

### GUIDE-CODE-javascript-R11. Comment why, not what (MUST)

Comments explain business logic, edge cases and workarounds that the code does not make obvious. Do not restate the code (e.g. `// handle error`, `// return result`). Comment citations follow [guideline GUIDE-CODE-comments](https://github.com/Adobe-acom/core/blob/main/guidelines/code/GUIDE-CODE-comments.md) in core.

### GUIDE-CODE-javascript-R12. Write performant code by default (SHOULD)

Avoid unnecessary allocations, copies and iterations: prefer `Map` and `Set` for dynamic keys and frequent lookups, a single pass over intermediate arrays, and lazy initialization of expensive resources.

### GUIDE-CODE-javascript-R13. Write only the code needed now (MUST)

Do not add code "just in case" or backward-compatible shims unless asked. Delete dead code rather than commenting it out.

### GUIDE-CODE-javascript-R14. Keep functions short and single-purpose (SHOULD)

Split a function when it does more than one thing.

### GUIDE-CODE-javascript-R15. Match the surrounding style (SHOULD)

When modifying existing code, follow the conventions of the surrounding code.
