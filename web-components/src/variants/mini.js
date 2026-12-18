import { VariantLayout } from './variant-layout.js';
import { html } from 'lit';
import { SELECTOR_MAS_INLINE_PRICE } from '../constants.js';
import { primaryPrice } from '../plan-type-text.js';
import { CSS, SHADOW_CSS } from './mini.css.js';

export const MINI_AEM_FRAGMENT_MAPPING = {
    title: { tag: 'p', slot: 'title' },
    prices: { tag: 'p', slot: 'prices' },
    cancellationPolicy: { slot: 'legal' },
    description: {
        tag: 'p',
        slot: 'description',
    },
    planType: true,
    ctas: { slot: 'ctas', size: 'S' },
};

/**
 * This variant is a headless data source for rendering by consumers using their own stack such as React...
 */
export class Mini extends VariantLayout {
    legal = undefined;

    async postCardUpdateHook() {
        await super.postCardUpdateHook();
        this.adjustLegal();
    }

    getGlobalCSS() {
        return CSS;
    }

    get headingSelector() {
        return '[slot="title"]';
    }

    priceOptionsProvider(element, options) {
        // accessibility texts are not needed as part of price text
        options.literals = {
            ...options.literals,
            strikethroughAriaLabel: '',
            alternativePriceAriaLabel: '',
        };
        options.space = true;
        options.displayAnnual = this.card.settings?.displayAnnual ?? false;
    }

    adjustLegal() {
        if (this.legal?.isConnected) return;
        const price = primaryPrice([
            ...this.card.querySelectorAll(
                `[slot="prices"] ${SELECTOR_MAS_INLINE_PRICE}[data-template="price"]`,
            ),
        ]);
        if (!price) return;
        const legal =
            this.card.querySelector('[slot="legal"]') ?? price.cloneNode(false);
        this.legal = legal;
        price.dataset.displayTax = 'false';
        price.dataset.displayPerUnit = 'false';
        legal.dataset.template = 'legal';
        legal.dataset.displayPlanType =
            this.card?.settings?.displayPlanType ?? true;
        legal.setAttribute('slot', 'legal');
        this.card.appendChild(legal);
    }

    renderLayout() {
        return html`
            ${this.badge}
            <div class="body">
                <slot name="title"></slot>
                <slot name="prices"></slot>
                <slot name="legal"></slot>
                <slot name="description"></slot>
                <slot name="ctas"></slot>
            </div>
        `;
    }

    static variantStyle = SHADOW_CSS;
}
