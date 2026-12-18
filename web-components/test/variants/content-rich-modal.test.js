import { expect } from '@esm-bundle/chai';
import '../../src/mas.js';
import { hydrate } from '../../src/hydrate.js';
import { CONTENT_RICH_MODAL_AEM_FRAGMENT_MAPPING } from '../../src/variants/content-rich-modal.js';

document.head.appendChild(document.createElement('mas-commerce-service'));

const INCLUDED_HTML =
    '<merch-whats-included><div slot="content"><ul><li><p>A</p><p>B</p></li></ul></div></merch-whats-included>';

const hydrateCard = async (fields) => {
    const card = document.createElement('merch-card');
    document.body.appendChild(card);
    await customElements.whenDefined('merch-card');
    await hydrate(
        {
            id: 'content-rich-modal-test',
            fields: {
                variant: 'content-rich-modal',
                cardTitle: 'Content rich modal',
                ...fields,
            },
        },
        card,
    );
    await card.updateComplete;
    return card;
};

const getRow = (card, label) =>
    [...card.shadowRoot.querySelectorAll('.headless-row')].find(
        (row) =>
            row.querySelector('.headless-label')?.textContent.trim() === label,
    );

describe('content-rich-modal variant', () => {
    let card;

    afterEach(() => {
        card?.remove();
    });

    it('maps the addon field', () => {
        expect(CONTENT_RICH_MODAL_AEM_FRAGMENT_MAPPING.addon).to.equal(true);
    });

    it('hydrates recommendedUsage and marketingValues like whatsIncluded', async () => {
        card = await hydrateCard({
            recommendedUsage: INCLUDED_HTML,
            marketingValues: INCLUDED_HTML,
        });
        for (const slot of ['recommended-usage', 'marketing-values']) {
            const slotted = card.querySelectorAll(`[slot="${slot}"]`);
            expect(slotted.length).to.equal(1);
            expect(slotted[0].querySelectorAll('li').length).to.equal(2);
        }
    });

    it('renders a visible Addon row when an addon is set', async () => {
        card = await hydrateCard({
            addon: '<p>Add for <span is="inline-price" data-template="price" data-wcs-osi="ai"></span></p>',
        });
        expect(card.querySelector('merch-addon[slot="addon"]')).to.exist;
        const row = getRow(card, 'Addon');
        expect(row).to.exist;
        expect(row.hasAttribute('hidden')).to.be.false;
    });

    it('hides the Addon row when the addon is empty', async () => {
        card = await hydrateCard({});
        const row = getRow(card, 'Addon');
        expect(row).to.exist;
        expect(row.hasAttribute('hidden')).to.be.true;
        expect(getComputedStyle(row).display).to.equal('none');
    });
});
