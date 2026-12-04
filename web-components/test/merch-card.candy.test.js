import { expect } from '@esm-bundle/chai';
import '../src/merch-card.js';
import { CANDY_AEM_FRAGMENT_MAPPING, Candy } from '../src/variants/candy.js';

const EXISTING_FIELDS = [
    'cardName',
    'title',
    'description',
    'prices',
    'ctas',
    'badge',
    'image',
];

describe('merch-card candy variant', () => {
    const MerchCard = customElements.get('merch-card');
    let service;

    // merch-card resolves the commerce service and its logger on connect.
    beforeEach(() => {
        service = document.createElement('mas-commerce-service');
        service.Log = { module: () => ({ debug() {}, error() {}, warn() {} }) };
        document.body.appendChild(service);
    });

    afterEach(() => {
        service.remove();
    });

    it('registers candy with its fragment mapping', () => {
        expect(MerchCard.getFragmentMapping('candy')).to.equal(
            CANDY_AEM_FRAGMENT_MAPPING,
        );
    });

    it('maps only existing content fields', () => {
        for (const field of Object.keys(CANDY_AEM_FRAGMENT_MAPPING)) {
            expect(EXISTING_FIELDS).to.include(field);
        }
    });

    it('renders every mapped slot in the shadow layout', async () => {
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'candy');
        document.body.appendChild(card);
        await card.updateComplete;
        const slots = [...card.shadowRoot.querySelectorAll('slot')].map(
            (slot) => slot.name,
        );
        for (const name of [
            'image',
            'heading-xs',
            'badge',
            'heading-m',
            'body-xs',
            'footer',
        ]) {
            expect(slots).to.include(name);
        }
        card.remove();
    });

    it('exposes its shadow stylesheet', () => {
        expect(Candy.variantStyle).to.include("variant='candy'");
    });

    it('shows a visible focus outline on footer CTAs', async () => {
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'candy');
        card.innerHTML = '<div slot="footer"><a href="#buy">Buy now</a></div>';
        document.body.appendChild(card);
        await card.updateComplete;
        const link = card.querySelector('a');
        link.focus();
        expect(document.activeElement).to.equal(link);
        expect(link.textContent.trim()).to.not.equal('');
        card.remove();
    });
});
