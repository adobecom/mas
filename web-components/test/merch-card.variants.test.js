// Standalone src/merch-card.js (loaded by Milo without mas.js) registers only
// the headless family; non-headless templates are registered by templates/<bundle>.js.
// Importing only ../src/merch-card.js below is intentional.
import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { html } from 'lit';
import '../src/merch-card.js';
import { hydrate } from '../src/hydrate.js';
import {
    EVENT_MAS_ERROR,
    EVENT_MAS_READY,
    TEMPLATE_LOAD_TIMEOUT,
} from '../src/constants.js';
import { VariantLayout } from '../src/variants/variant-layout.js';
import { HEADLESS_AEM_FRAGMENT_MAPPING } from '../src/variants/headless.js';
import { MARQUEE_AEM_FRAGMENT_MAPPING } from '../src/variants/marquee.js';
import { FAQ_AEM_FRAGMENT_MAPPING } from '../src/variants/faq.js';
import { BANNER_BLADE_AEM_FRAGMENT_MAPPING } from '../src/variants/banner-blade.js';
import { FRIES_AEM_FRAGMENT_MAPPING } from '../src/variants/fries.js';
import { IMAGE_AEM_FRAGMENT_MAPPING } from '../src/variants/image.js';
import { PRODUCT_C2_AEM_FRAGMENT_MAPPING } from '../src/variants/product-c2.js';
import { getTemplate } from '../src/template-registry.js';

describe('merch-card variants registry (leaf bundle)', () => {
    const MerchCard = customElements.get('merch-card');

    it('exposes the registry and whenTemplate capability on merch-card', () => {
        expect(MerchCard).to.exist;
        expect(MerchCard.getFragmentMapping).to.be.a('function');
        expect(MerchCard.registerVariant).to.be.a('function');
        expect(MerchCard.whenTemplate).to.be.a('function');
    });

    it('registers only the headless family in standalone merch-card.js', () => {
        expect(MerchCard.getFragmentMapping('headless')).to.equal(
            HEADLESS_AEM_FRAGMENT_MAPPING,
        );
        expect(MerchCard.getFragmentMapping('marquee')).to.equal(
            MARQUEE_AEM_FRAGMENT_MAPPING,
        );
        expect(MerchCard.getFragmentMapping('faq')).to.equal(
            FAQ_AEM_FRAGMENT_MAPPING,
        );
        expect(MerchCard.getFragmentMapping('banner-blade')).to.equal(
            BANNER_BLADE_AEM_FRAGMENT_MAPPING,
        );
        for (const name of ['headless', 'marquee', 'faq', 'banner-blade']) {
            expect(getTemplate(name)?.style, name).to.be.a('string').and.not.be
                .empty;
        }
        for (const name of [
            'plans',
            'catalog',
            'pro',
            'fries',
            'product-c2',
            'image',
            'simplified-pricing-express',
        ]) {
            expect(getTemplate(name), name).to.be.undefined;
        }
    });

    it('registers non-headless templates via surface bundles without replacing overlapping classes or duplicating CSS', async () => {
        const stylesBefore = document.head.querySelectorAll('style').length;

        await import('../src/templates/dc.js');
        const proFromDc = getTemplate('pro');
        const compareFromDc = getTemplate('compare-chart-column');
        expect(proFromDc).to.exist;
        expect(compareFromDc).to.exist;

        await Promise.all([
            import('../src/templates/catalog.js'),
            import('../src/templates/cc.js'),
            import('../src/templates/firefly.js'),
            import('../src/templates/express.js'),
            import('../src/templates/ah.js'),
            import('../src/templates/ccd.js'),
            import('../src/templates/bc.js'),
            import('../src/templates/aup.js'),
        ]);

        expect(MerchCard.getFragmentMapping('fries')).to.equal(
            FRIES_AEM_FRAGMENT_MAPPING,
        );
        expect(MerchCard.getFragmentMapping('product-c2')).to.equal(
            PRODUCT_C2_AEM_FRAGMENT_MAPPING,
        );
        expect(MerchCard.getFragmentMapping('image')).to.equal(
            IMAGE_AEM_FRAGMENT_MAPPING,
        );
        expect(getTemplate('image')?.style).to.be.a('string').and.not.be.empty;
        expect(MerchCard.getFragmentMapping('plans')).to.exist;
        expect(MerchCard.getFragmentMapping('catalog')).to.exist;
        expect(getTemplate('pro')).to.equal(proFromDc);
        expect(getTemplate('compare-chart-column')).to.equal(compareFromDc);
        expect(document.head.querySelectorAll('style').length).to.equal(
            stylesBefore,
        );
    });
});

describe('merch-card template waiting and timeout diagnostics', () => {
    const MerchCard = customElements.get('merch-card');
    let service;
    let clock;

    beforeEach(() => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'visible',
        });
        service = document.createElement('mas-commerce-service');
        document.body.append(service);
    });

    afterEach(() => {
        delete document.visibilityState;
        clock?.restore();
        clock = null;
        document
            .querySelectorAll('merch-card')
            .forEach((card) => card.remove());
        service.remove();
        sinon.restore();
    });

    it('waits for a late-registered template, renders it, and dispatches mas:ready', async () => {
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'late-card-template');
        const readyPromise = new Promise((resolve) =>
            card.addEventListener(EVENT_MAS_READY, resolve, { once: true }),
        );
        document.body.append(card);
        await card.updateComplete;
        expect(card.variantLayout).to.be.undefined;

        class LateCardLayout extends VariantLayout {
            renderLayout() {
                return html`<div class="late-rendered">ok</div>`;
            }
        }
        MerchCard.registerVariant('late-card-template', LateCardLayout);

        await readyPromise;
        expect(card.failed).to.be.false;
        expect(card.shadowRoot.querySelector('.late-rendered')).to.exist;
    });

    it('fails a card with mas:error and a diagnostic after TEMPLATE_LOAD_TIMEOUT when its template never loads', async () => {
        clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'missing-card-template');
        let errorEvent;
        card.addEventListener(EVENT_MAS_ERROR, (event) => {
            errorEvent = event;
        });
        document.body.append(card);
        await card.updateComplete;

        await clock.tickAsync(TEMPLATE_LOAD_TIMEOUT);

        expect(card.failed).to.be.true;
        expect(errorEvent).to.exist;
        expect(errorEvent.detail.message).to.include('missing-card-template');
    });

    it('waits in hydrate() for a late-registered template and rejects after timeout if missing', async () => {
        const card = document.createElement('merch-card');
        document.body.append(card);

        const hydratePromise = hydrate(
            {
                id: 'frag-late',
                fields: {
                    variant: 'late-hydrate-template',
                    cardTitle: 'Late Title',
                },
            },
            card,
        );

        class LateHydrateLayout extends VariantLayout {
            renderLayout() {
                return html`<slot name="heading-xs"></slot>`;
            }
        }
        MerchCard.registerVariant('late-hydrate-template', LateHydrateLayout, {
            title: { tag: 'h3', slot: 'heading-xs' },
            description: { tag: 'div', slot: 'body-xs' },
        });

        await hydratePromise;
        expect(card.variant).to.equal('late-hydrate-template');
        expect(card.querySelector('[slot="heading-xs"]')?.textContent).to.equal(
            'Late Title',
        );

        clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let caught;
        const missingPromise = hydrate(
            {
                id: 'frag-missing',
                fields: { variant: 'missing-hydrate-template' },
            },
            card,
        ).catch((error) => {
            caught = error;
        });
        await clock.tickAsync(TEMPLATE_LOAD_TIMEOUT);
        await missingPromise;
        expect(caught).to.be.instanceOf(Error);
        expect(caught.message).to.include('missing-hydrate-template');
    });
});
