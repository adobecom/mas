import { html } from 'lit';
import { VariantLayout } from './variant-layout.js';
import { CSS, CONTENT_RICH_MODAL_SHADOW_CSS } from './headless.css.js';

/** AEM fragment field → slot mapping so hydrate() can populate all Content Rich Modal slots. */
export const CONTENT_RICH_MODAL_AEM_FRAGMENT_MAPPING = {
    cardName: { attribute: 'name' },
    title: { tag: 'p', slot: 'heading-xs' },
    cardTitle: { tag: 'p', slot: 'heading-xs' },
    mnemonics: { size: 'm' },
    whatsIncluded: { tag: 'div', slot: 'whats-included' },
    promoText: { tag: 'p', slot: 'promo-text' },
    description: { tag: 'div', slot: 'body-xs' },
    quantitySelect: { tag: 'div', slot: 'quantity-select' },
    additionalProductInformation: {
        tag: 'div',
        slot: 'additional-product-information',
    },
    recommendedUsage: { tag: 'div', slot: 'recommended-usage' },
    marketingValues: { tag: 'div', slot: 'marketing-values' },
    addon: true,
};

/** Slot name to display label. Order defines render order. */
const CONTENT_RICH_MODAL_FIELDS = [
    { slot: 'icons', label: 'Mnemonic icon' },
    { slot: 'heading-xs', label: 'Title' },
    { slot: 'body-xs', label: 'Product description' },
    { slot: 'promo-text', label: 'Promo Text' },
    { slot: 'whats-included', label: "What's included" },
    {
        slot: 'additional-product-information',
        label: 'Additional product information',
    },
    { slot: 'recommended-usage', label: 'Recommended usage' },
    { slot: 'marketing-values', label: 'Marketing values' },
    { slot: 'quantity-select', label: 'Quantity select' },
    { slot: 'addon', label: 'Addon' },
];

export class ContentRichModal extends VariantLayout {
    getGlobalCSS() {
        return CSS;
    }

    #hasContent(slot) {
        const slotted = [...this.card.children].filter(
            (child) => child.getAttribute('slot') === slot,
        );
        if (slot === 'quantity-select') {
            // The "off" markup is a bare <merch-quantity-select> with no attributes.
            return slotted.some((child) =>
                [...child.querySelectorAll('merch-quantity-select')].some(
                    (select) => select.attributes.length > 0,
                ),
            );
        }
        return slotted.some(
            (child) => child.textContent.trim() || child.children.length,
        );
    }

    renderLayout() {
        return html`
            <div class="headless">
                ${CONTENT_RICH_MODAL_FIELDS.map(
                    ({ slot, label }) => html`
                        <div
                            class="headless-row"
                            ?hidden=${!this.#hasContent(slot)}
                        >
                            <span class="headless-label">${label}</span>
                            <span class="headless-value" data-slot="${slot}">
                                <slot
                                    name="${slot}"
                                    @slotchange=${() =>
                                        this.card.requestUpdate()}
                                ></slot>
                            </span>
                        </div>
                    `,
                )}
            </div>
        `;
    }

    static variantStyle = CONTENT_RICH_MODAL_SHADOW_CSS;
}
