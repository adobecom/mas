---
type: Guideline
id: "GUIDE-CODE-lit-components"
title: Lit web components
description: Rendering, styling, events and state of M@S custom elements built with Lit and Spectrum.
status: stable
scope: project
related: ["guideline:Adobe-acom/core/GUIDE-CODE-comments"]
---

# GUIDE-CODE-lit-components. Lit web components

Contributors and reviewers follow these rules for custom elements in `web-components` and `studio`, on top of [guideline GUIDE-CODE-javascript](GUIDE-CODE-javascript.md).

## Rules

| Rule | Level |
|---|---|
| [GUIDE-CODE-lit-components-R01. Build custom elements with Lit](#guide-code-lit-components-r01-build-custom-elements-with-lit-must) | MUST |
| [GUIDE-CODE-lit-components-R02. Render declaratively](#guide-code-lit-components-r02-render-declaratively-must) | MUST |
| [GUIDE-CODE-lit-components-R03. Render sections with getters](#guide-code-lit-components-r03-render-sections-with-getters-should) | SHOULD |
| [GUIDE-CODE-lit-components-R04. Use Spectrum Web Components for UI primitives](#guide-code-lit-components-r04-use-spectrum-web-components-for-ui-primitives-should) | SHOULD |
| [GUIDE-CODE-lit-components-R05. Style with static styles and CSS custom properties](#guide-code-lit-components-r05-style-with-static-styles-and-css-custom-properties-should) | SHOULD |
| [GUIDE-CODE-lit-components-R06. Keep web-components CSS in string modules](#guide-code-lit-components-r06-keep-web-components-css-in-string-modules-must) | MUST |
| [GUIDE-CODE-lit-components-R07. Communicate from child to parent with custom events](#guide-code-lit-components-r07-communicate-from-child-to-parent-with-custom-events-should) | SHOULD |
| [GUIDE-CODE-lit-components-R08. Derive state in willUpdate](#guide-code-lit-components-r08-derive-state-in-willupdate-should) | SHOULD |
| [GUIDE-CODE-lit-components-R09. Keep components small and composable](#guide-code-lit-components-r09-keep-components-small-and-composable-should) | SHOULD |
| [GUIDE-CODE-lit-components-R10. Project content with slots](#guide-code-lit-components-r10-project-content-with-slots-should) | SHOULD |
| [GUIDE-CODE-lit-components-R11. Follow Spectrum design tokens](#guide-code-lit-components-r11-follow-spectrum-design-tokens-should) | SHOULD |

### GUIDE-CODE-lit-components-R01. Build custom elements with Lit (MUST)

Every custom element uses [Lit](https://lit.dev/), with reactive properties declared in `static properties`.

### GUIDE-CODE-lit-components-R02. Render declaratively (MUST)

Use `render()` and Lit templates. Do not manipulate the DOM imperatively.

### GUIDE-CODE-lit-components-R03. Render sections with getters (SHOULD)

Render HTML sections with getters (e.g. `get headerTemplate()`) rather than `renderXyz()` methods. Use a per-item render function only when iterating over a list.

### GUIDE-CODE-lit-components-R04. Use Spectrum Web Components for UI primitives (SHOULD)

Use Adobe Spectrum Web Components (`@spectrum-web-components/*`) for UI primitives. Do not reinvent what Spectrum provides.

### GUIDE-CODE-lit-components-R05. Style with static styles and CSS custom properties (SHOULD)

Put CSS in `static styles` and CSS custom properties, not inline styles. Use `styleMap` and `classMap` for dynamic styles.

### GUIDE-CODE-lit-components-R06. Keep web-components CSS in string modules (MUST)

In `web-components/src`, CSS lives in `*.css.js` modules that export only CSS strings (no Lit `css`, no DOM access), so the build can minify them. Lit components wrap them with `unsafeCSS()`.

### GUIDE-CODE-lit-components-R07. Communicate from child to parent with custom events (SHOULD)

Dispatch custom events rather than passing callbacks.

### GUIDE-CODE-lit-components-R08. Derive state in willUpdate (SHOULD)

Compute derived state in `willUpdate()`, not in `render()`.

### GUIDE-CODE-lit-components-R09. Keep components small and composable (SHOULD)

Split a component that grows several responsibilities into smaller components.

### GUIDE-CODE-lit-components-R10. Project content with slots (SHOULD)

Use slots to let a parent supply content, rather than properties carrying markup.

### GUIDE-CODE-lit-components-R11. Follow Spectrum design tokens (SHOULD)

Use Spectrum tokens for spacing, sizing and color, and prefer Spectrum components over custom-styled HTML elements.
