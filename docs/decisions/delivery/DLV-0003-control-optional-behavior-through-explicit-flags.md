---
id: DLV-0003
title: Control optional delivery behavior through explicit flags
status: active
scope: project
related: ['DLV-0001', 'adr:Adobe-acom/core/KNOW-0000']
---

# DLV-0003. Control optional delivery behavior through explicit flags

| Flag | Description |
| --- | --- |
| `mas-ff-defaults` | Applies locale- and segment-specific pricing defaults, including tax and unit labels. |
| `mas-ff-3in1` | Enables unified TWP, D2P and CRM checkout modals. |
| `mas-ff-annual-price` | Displays calculated annual pricing alongside monthly prices. |
| `mas-ff-copy-cta` | Adds a copy-to-clipboard button next to checkout CTAs for authoring. |
| `mas-ff-mas-deps` | Legacy Milo flag for loading external M@S components instead of local dependencies; no longer used by the current loader. |
| `maslibs` | Selects the M@S library source for testing, such as a branch build or localhost. |
| `milolibs` | Selects the Milo library source for testing, such as a branch build or localhost. |
| `mas-io-url` | Overrides the M@S delivery API endpoint with an allowed Adobe host or I/O Runtime workspace. |
| `io.studio.env` | Selects the I/O Runtime environment used by M@S Studio backend services. |
| `mas-geo-detection` | Uses geographic detection to resolve the visitor's pricing market and locale. |
| `mas.preview` | Selects preview/unpublished M@S content instead of published content. |
| `checkout-link-sandbox` | Loads sandbox checkout-link configuration for testing outside production. |
| `mas.orion` | Requests latest WCS offers on stage; ignored in production. |
| `lanadebug` | Enables LANA diagnostics, including console output and bypassing sampling. |
| `commerce.debug` | Enables M@S console logging, including debug-level messages. |
| `commerce.env` | Selects stage or production commerce, when overrides are allowed. |
| `commerce.landscape` | Selects the WCS offer landscape, when overrides are allowed. |
| `instant` | Evaluates promotions at a specified date/time. |
| `mas.disableWcsCache` | Prevents prefilling the browser WCS cache from fragment responses. |
| `aup-select` | Enables AUP SDK checkout routing. |
| `mas.cache` | Clears preview pipeline caches when set to `off` as the fragment client loads. |
