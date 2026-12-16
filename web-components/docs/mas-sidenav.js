class MasSidenav extends HTMLElement {
    constructor() {
        super();
        this.classList.add('sidenav');

        this.innerHTML = `
      <a href="/web-components/docs/mas.html">Home</a>
      <a href="/web-components/docs/mas.js.html">mas.js</a>
      <a href="/web-components/docs/step-by-step.html">Step By Step - Enable M@S</a>
      <a href="/web-components/docs/checkout-link.html">Checkout Link</a>
      <a href="/web-components/docs/checkout-button.html">Checkout Button</a>
      <a href="/web-components/docs/upt-link.html">UPT Link</a>
      <a href="/web-components/docs/inline-price.html">Inline Price</a>
      <a href="/web-components/docs/aem-fragment.html">AEM Fragment</a>
      <a href="/web-components/docs/masks.html">Masks</a>
      <a href="/web-components/docs/merch-card.html">Merch Card</a>
      <a href="/web-components/docs/mas-compare-chart.html">Compare Chart</a>
      <a href="/web-components/docs/ccd.html">CCD Gallery</a>
      <a href="/web-components/docs/ccd-mini.html">CCD Mini</a>
      <a href="/web-components/docs/adobe-home.html">Adobe Home Gallery</a>
      <a href="/web-components/docs/express.html">Express Gallery</a>
      <a href="/web-components/docs/plans.html">Plans Gallery</a>
      <a href="/web-components/docs/plans-collection.html">Plans Collection Gallery</a>
      <a href="/web-components/docs/pro.html">Pro Gallery</a>
      <a href="/web-components/docs/product-pricing.html">Product Pricing Gallery</a>
      <a href="/web-components/docs/catalog.html">Catalog Gallery</a>
      <a href="/web-components/docs/commerce.html">Commerce Gallery</a>
      <a href="/web-components/docs/minicompare.html">Mini Compare Gallery</a>
      <a href="/web-components/docs/minicomparemweb.html">Mini Compare MWeb Gallery</a>
      <a href="/web-components/docs/product.html">Product Gallery</a>
      <a href="/web-components/docs/productc2.html">Product-C2 Gallery</a>
      <a href="/web-components/docs/brand-concierge.html">Brand Concierge Gallery</a>
      <a href="/web-components/docs/segment.html">Segment Gallery</a>
      <a href="/web-components/docs/specialoffer.html">Special Offer Gallery</a>
      <a href="/web-components/docs/image.html">Image Gallery</a>
      <a href="/web-components/docs/promo-use-cases.html">Promo Use Cases</a>
      <a href="/web-components/docs/json-ld.html">JSON-LD Pricing Schema</a>
      <a href="/web-components/docs/feature-flags.html">Feature Flags</a>
      <a href="/web-components/docs/benchmarks.html">Benchmarks</a>
      <hr>
      <a href="/web-components/docs/agent.html">Agent API</a>
    `;
    }
}

customElements.define('mas-sidenav', MasSidenav, { extends: 'aside' });
