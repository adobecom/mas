# Decisions: delivery

* [DLV-26001. Layer fragment caches from the CDN edge down to Odin and WCS](DLV-26001-layer-caches-from-edge-to-origins.md) - The fragment API is cached at every layer, from the browser and CDN down to io/www memory and App Builder State and Files, with stale-while-revalidate.
* [DLV-26002. Define the fragment API contract](DLV-26002-define-the-fragment-api-contract.md) - The fragment API is a versioned spec, with request defaults per api key and rich text fields served as authored or serialized server-side into html, json or text.
