import { VariantLayout } from './variant-layout';
import { html } from 'lit';
import { CSS, SHADOW_CSS } from './candy.css.js';

export const CANDY_AEM_FRAGMENT_MAPPING = {
    cardName: { attribute: 'name' },
    title: { tag: 'p', slot: 'heading-xs' },
    description: { tag: 'div', slot: 'body-xs' },
    prices: { tag: 'p', slot: 'heading-m' },
    ctas: { slot: 'footer', size: 'm' },
    badge: { tag: 'div', slot: 'badge' },
    image: { tag: 'picture', slot: 'image' },
};

export class Candy extends VariantLayout {
    getGlobalCSS() {
        return CSS;
    }

    renderLayout() {
        return html`
            <slot name="image"></slot>
            <div class="body">
                <div class="heading">
                    <slot name="heading-xs"></slot>
                    <slot name="badge"></slot>
                </div>
                <slot name="heading-m"></slot>
                <slot name="body-xs"></slot>
            </div>
            <footer><slot name="footer"></slot></footer>
            <slot></slot>
        `;
    }

    static variantStyle = SHADOW_CSS;
}
