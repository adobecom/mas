import { expect } from '@esm-bundle/chai';
// mas.js must be imported first to break the circular dep between
// variant-layout.js → variants.js → catalog.js → variant-layout.js
import '../src/mas.js';
import { mockFetch } from './mocks/fetch.js';
import { mockIms, unmockIms } from './mocks/ims.js';
import { mockLana, unmockLana } from './mocks/lana.js';
import { withWcs } from './mocks/wcs.js';
import {
    initMasCommerceService,
    removeMasCommerceService,
} from './utilities.js';

let VariantLayout;
let Candy;
let CANDY_AEM_FRAGMENT_MAPPING;
let MerchCard;

before(async () => {
    ({ VariantLayout } = await import('../src/variants/variant-layout.js'));
    ({ Candy, CANDY_AEM_FRAGMENT_MAPPING } = await import(
        '../src/variants/candy.js'
    ));
    ({ MerchCard } = await import('../src/merch-card.js'));
});

const mountCard = async () => {
    const card = document.createElement('merch-card');
    card.setAttribute('variant', 'candy');
    card.innerHTML = `
        <p slot="subtitle">All-in-one solution</p>
        <h3 slot="heading-xs">Acrobat Studio for teams</h3>
        <p slot="heading-m"><span is="inline-price" data-wcs-osi="abm"></span></p>
        <div slot="body-xs">Annual, billed monthly</div>
        <div slot="footer"><a is="checkout-link" data-wcs-osi="abm">Free trial</a></div>`;
    document.body.append(card);
    await card.updateComplete;
    return card;
};

describe('candy variant', () => {
    beforeEach(async () => {
        await mockFetch(withWcs);
        mockIms();
        mockLana();
        initMasCommerceService();
    });

    afterEach(() => {
        removeMasCommerceService();
        unmockIms();
        unmockLana();
        document
            .querySelectorAll('merch-card[variant="candy"]')
            .forEach((card) => card.remove());
    });

    it('registers the candy fragment mapping', () => {
        expect(MerchCard.getFragmentMapping('candy')).to.equal(
            CANDY_AEM_FRAGMENT_MAPPING,
        );
    });

    it('maps only existing card content fields', () => {
        expect(Object.keys(CANDY_AEM_FRAGMENT_MAPPING)).to.have.members([
            'cardName',
            'subtitle',
            'title',
            'prices',
            'description',
            'ctas',
            'planType',
            'borderColor',
            'style',
        ]);
    });

    it('renders the body and footer slots', async () => {
        const card = await mountCard();
        const { shadowRoot } = card;
        const slots = [...shadowRoot.querySelectorAll('.body slot')].map(
            (slot) => slot.name,
        );
        expect(slots).to.deep.equal([
            'subtitle',
            'heading-xs',
            'heading-m',
            'body-xs',
        ]);
        expect(shadowRoot.querySelector('footer slot[name="footer"]')).to.exist;
    });

    it('adopts the candy shadow stylesheet', async () => {
        const card = await mountCard();
        const rules = card.shadowRoot.adoptedStyleSheets.flatMap((sheet) =>
            [...sheet.cssRules].map((rule) => rule.selectorText),
        );
        expect(
            rules.some(
                (selector) =>
                    selector?.includes('variant="candy"') ||
                    selector?.includes("variant='candy'"),
            ),
        ).to.be.true;
    });

    it('injects the global style once', async () => {
        await mountCard();
        await mountCard();
        const styles = [...document.head.querySelectorAll('style')].filter(
            (style) =>
                style.textContent.includes('merch-card[variant="candy"]'),
        );
        expect(styles).to.have.lengthOf(1);
    });

    it('inherits the shared commerce hooks', () => {
        expect(Candy.prototype.postCardUpdateHook).to.equal(
            VariantLayout.prototype.postCardUpdateHook,
        );
        expect(Candy.prototype.priceOptionsProvider).to.equal(
            VariantLayout.prototype.priceOptionsProvider,
        );
    });

    it('exposes slotted prices and checkout links on the card', async () => {
        const card = await mountCard();
        expect(card.prices).to.have.lengthOf(1);
        expect(card.prices[0].closest('[slot="heading-m"]')).to.exist;
        expect(card.checkoutLinks).to.have.lengthOf(1);
        expect(card.ctas).to.have.lengthOf(1);
    });

    it('resolves prices and checkout links and fires mas:ready', async () => {
        const card = await mountCard();
        const ready = new Promise((resolve) =>
            card.addEventListener('mas:ready', resolve, { once: true }),
        );
        await card.checkReady();
        await ready;
        expect(
            card
                .querySelector('span[is="inline-price"]')
                .classList.contains('placeholder-resolved'),
        ).to.be.true;
        expect(
            card
                .querySelector('a[is="checkout-link"]')
                .classList.contains('placeholder-resolved'),
        ).to.be.true;
    });
});
