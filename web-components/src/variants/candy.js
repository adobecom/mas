import { VariantLayout } from './variant-layout';
import { html } from 'lit';
import { CSS, SHADOW_CSS } from './candy.css.js';

export const CANDY_AEM_FRAGMENT_MAPPING = {
    cardName: { attribute: 'name' },
    subtitle: { tag: 'p', slot: 'subtitle' },
    title: { tag: 'h3', slot: 'heading-xs' },
    prices: { tag: 'p', slot: 'heading-m' },
    description: { tag: 'div', slot: 'body-xs' },
    ctas: { slot: 'footer', size: 'm' },
    planType: true,
    borderColor: { attribute: 'border-color' },
    style: 'consonant',
};

export class Candy extends VariantLayout {
    getGlobalCSS() {
        return CSS;
    }

    renderLayout() {
        return html`
            <div class="body">
                <slot name="subtitle"></slot>
                <slot name="heading-xs"></slot>
                <slot name="heading-m"></slot>
                <slot name="body-xs"></slot>
            </div>
            <footer><slot name="footer"></slot></footer>
            <slot></slot>
        `;
    }

    static variantStyle = SHADOW_CSS;
}
