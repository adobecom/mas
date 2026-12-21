import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '@spectrum-web-components/button/sp-button.js';
import '@spectrum-web-components/link/sp-link.js';
import '../src/mas.js';
import {
    hydrate,
    processMnemonics,
    processTitle,
    processSize,
    processPrices,
    processBackgroundImage,
    processCTAs,
    processSubtitle,
    processAnalytics,
    ANALYTICS_TAG,
    ANALYTICS_LINK_ATTR,
    ANALYTICS_SECTION_ATTR,
    processDescription,
    updateLinksCSS,
    getTruncatedTextData,
    processBackgroundColor,
    processBorderColor,
    processWhatsIncludedDividerColor,
    appendSlot,
    processImage,
    processBackgrounds,
    processAddon,
    processTrialBadge,
    processBadge,
    processFeatures,
    splitParagraphListItems,
} from '../src/hydrate.js';
import { normalizeVariant } from '../src/utils.js';
import { CCD_SLICE_AEM_FRAGMENT_MAPPING } from '../src/variants/ccd-slice.js';

import { mockFetch } from './mocks/fetch.js';
import { withWcs } from './mocks/wcs.js';
import { delay } from './utils.js';
import { PLANS_AEM_FRAGMENT_MAPPING } from '../src/variants/plans.js';
import { CATALOG_AEM_FRAGMENT_MAPPING } from '../src/variants/catalog.js';
import { PRO_AEM_FRAGMENT_MAPPING } from '../src/variants/pro.js';
import { MARQUEE_AEM_FRAGMENT_MAPPING } from '../src/variants/marquee.js';
import { MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING } from '../src/variants/mini-compare-chart.js';
import { COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING } from '../src/variants/compare-chart-column.js';
import { FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING } from '../src/variants/full-pricing-express.js';
import { SIMPLIFIED_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING } from '../src/variants/simplified-pricing-express.js';
import { COMPAT_VERSION_GLOBAL_PROMO_CODE } from '../src/compat-version.js';

function getFooterElement(merchCard) {
    return merchCard.querySelector('div[slot="footer"]');
}

const mockMerchCard = () => {
    const merchCard = document.createElement('div');
    merchCard.spectrum = 'css';
    merchCard.loading = 'lazy';
    merchCard.priceLiterals = {
        buyNow: 'Buy now',
    };
    merchCard.attachShadow({ mode: 'open' });

    document.body.appendChild(merchCard);

    const originalAppend = merchCard.append;
    merchCard.append = sinon.spy(function (...args) {
        return originalAppend.apply(this, args);
    });

    const originalShadowAppend = merchCard.shadowRoot.append;
    merchCard.shadowRoot.append = sinon.spy(function (...args) {
        return originalShadowAppend.apply(this, args);
    });

    return merchCard;
};

await mockFetch(withWcs);

document.head.appendChild(document.createElement('mas-commerce-service'));

describe('normalizeVariant', () => {
    it('normalizes any plans* variant to plans', () => {
        expect(normalizeVariant('plans')).to.equal('plans');
        expect(normalizeVariant('plans-students')).to.equal('plans');
        expect(normalizeVariant('plans-education')).to.equal('plans');
        expect(normalizeVariant('plans-v2')).to.equal('plans');
    });

    it('normalizes pro to plans for shared collection styling', () => {
        expect(normalizeVariant('pro')).to.equal('plans');
    });

    it('still normalizes legacy bizpro to plans', () => {
        expect(normalizeVariant('bizpro')).to.equal('plans');
    });

    it('leaves unrelated variants untouched', () => {
        expect(normalizeVariant('catalog')).to.equal('catalog');
        expect(normalizeVariant('')).to.equal('');
    });
});

describe('processMnemonics', async () => {
    it('should process mnemonics', async () => {
        const fields = {
            mnemonicIcon: ['test/mocks/img/photoshop.svg'],
            mnemonicAlt: [],
            mnemonicLink: ['www.adobe.com'],
        };
        const merchCard = mockMerchCard();
        const mnemonicsConfig = { size: 'm' };
        processMnemonics(fields, merchCard, mnemonicsConfig);
        expect(merchCard.outerHTML).to.equal(
            '<div><merch-icon slot="icons" src="test/mocks/img/photoshop.svg" loading="lazy" size="m" href="https://www.adobe.com/"></merch-icon></div>',
        );
    });
});

describe('processTitle', async () => {
    it('should process use tag and slot metadata', async () => {
        const fields = { cardTitle: 'Photoshop' };
        const merchCard = mockMerchCard();
        const titleConfig = { tag: 'h2', slot: 'title' };
        processTitle(fields, merchCard, titleConfig);
        expect(merchCard.outerHTML).to.equal(
            '<div><h2 slot="title">Photoshop</h2></div>',
        );
    });
});

describe('processSize', async () => {
    it('should apply size', async () => {
        const fields = { size: 'wide' };
        const merchCard = mockMerchCard();
        processSize(fields, merchCard, ['wide']);
        expect(merchCard.outerHTML).to.equal('<div size="wide"></div>');
    });
});

describe('processPrices', async () => {
    it('keeps authored price terms until a non-empty policy has rendered', async () => {
        const card = document.createElement('merch-card');
        card.variant = 'catalog';
        card.settings = { displayCancellationPolicy: true };
        card.priceLiterals = { 'cancellationPolicy-abm': 'Resolved policy' };
        document.body.append(card);
        try {
            const policy = processPrices(
                {
                    prices: '<strong><span is="inline-price" data-template="price" data-wcs-osi="abm"></span></strong><em>Authored price terms</em>',
                },
                card,
                CATALOG_AEM_FRAGMENT_MAPPING,
            );
            expect(card.textContent).to.include('Authored price terms');
            await policy.onceSettled();
            expect(policy.textContent).to.include('Resolved policy');
            expect(card.textContent).not.to.include('Authored price terms');
        } finally {
            await card.updateComplete;
            await card.checkReady();
            card.remove();
        }
    });

    for (const promotionCode of ['PROMO', 'cancel-context']) {
        it(`selects the primary price with a shared OSI and promotion ${promotionCode}`, () => {
            const card = mockMerchCard();
            card.settings = { displayCancellationPolicy: true };
            const policy = processPrices(
                {
                    prices: `<span is="inline-price" data-template="price" data-wcs-osi="abm"></span><span is="inline-price" data-template="price" data-wcs-osi="abm" data-promotion-code="${promotionCode}"></span>`,
                },
                card,
                PLANS_AEM_FRAGMENT_MAPPING,
            );
            expect(policy.dataset.wcsOsi).to.equal('abm');
            expect(policy.dataset.promotionCode).to.equal(
                promotionCode === 'PROMO' ? 'PROMO' : undefined,
            );
            card.remove();
        });
    }

    it('adds a cancellation-only legal token without changing the authored price', () => {
        const merchCard = mockMerchCard();
        merchCard.settings = {
            displayCancellationPolicy: true,
            displayPlanType: false,
        };
        const prices =
            '<span is="inline-price" data-template="price" data-wcs-osi="test-osi" data-promotion-code="PROMO"></span>';
        processPrices({ prices }, merchCard, PLANS_AEM_FRAGMENT_MAPPING);
        const policy = merchCard.querySelector(
            '[data-display-cancellation-policy="true"]',
        );
        expect(policy).to.exist;
        expect(policy.dataset).to.include({
            template: 'legal',
            displayPlanType: 'false',
            displayPerUnit: 'false',
            displayTax: 'false',
            wcsOsi: 'test-osi',
            promotionCode: 'PROMO',
        });
        expect(policy.previousElementSibling.outerHTML).to.equal(prices);
        expect(merchCard.settings.displayPlanType).to.be.false;
        merchCard.remove();
    });

    for (const displayCancellationPolicy of [undefined, false]) {
        it(`does not inject cancellation text when the setting is ${displayCancellationPolicy}`, () => {
            const merchCard = mockMerchCard();
            merchCard.settings = { displayCancellationPolicy };
            const prices =
                '<span is="inline-price" data-template="price"></span>';
            processPrices({ prices }, merchCard, PLANS_AEM_FRAGMENT_MAPPING);
            expect(
                merchCard.querySelector('[slot="heading-m"]').innerHTML,
            ).to.equal(prices);
            merchCard.remove();
        });
    }

    it('should process prices', async () => {
        const fields = {
            prices: '<span>$9.99</span>',
        };
        const merchCard = mockMerchCard();
        const mapping = {
            prices: { tag: 'p', slot: 'prices' },
        };
        processPrices(fields, merchCard, mapping);
        expect(merchCard.outerHTML).to.equal(
            '<div><p slot="prices"><span>$9.99</span></p></div>',
        );
    });

    it('should preserve white spaces', async () => {
        const fields = {
            prices: 'Starting at  <span is="inline-price" data-display-per-unit="false" data-template="price" data-wcs-osi="nTbB50pS4lLGv_x1l_UKggd-lxxo2zAJ7WYDa2mW19s"></span>',
        };
        const merchCard = mockMerchCard();
        const mapping = {
            prices: { tag: 'p', slot: 'price' },
        };
        processPrices(fields, merchCard, mapping);
        await merchCard.querySelector('span[is="inline-price"]').onceSettled();
        expect(merchCard.textContent).to.equal('Starting at  US$22.19/mo');
    });
});

describe('processCTAs', async () => {
    let merchCard;
    let aemFragmentMapping;

    beforeEach(async () => {
        merchCard = mockMerchCard();
        aemFragmentMapping = {
            ctas: {
                slot: 'footer',
                size: 'm',
            },
        };
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should not process CTAs when fields.ctas is falsy', async () => {
        const fields = { ctas: null };

        processCTAs(fields, merchCard, aemFragmentMapping);

        expect(merchCard.append.called).to.be.false;
        expect(merchCard.shadowRoot.append.called).to.be.false;
    });

    it('should not throw when fields.ctas has leftover content but the variant mapping has no ctas slot (e.g. FAQ)', async () => {
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent">Click me</a>',
        };

        expect(() => processCTAs(fields, merchCard, {})).to.not.throw();
        expect(merchCard.append.called).to.be.false;
    });

    it('should create spectrum css buttons by default (merchCard.spectrum=css)', async () => {
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent">Click me</a>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;
        expect(footer.getAttribute('slot')).to.equal('footer');

        const button = footer.firstChild;
        expect(button.tagName.toLowerCase()).to.equal('button');
        expect(button.className).to.equal(
            'spectrum-Button spectrum-Button--accent spectrum-Button--sizeM',
        );
    });

    it('should create spectrum wc buttons when merchCard.spectrum="swc"', async () => {
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent">Click me</a>',
        };
        merchCard.spectrum = 'swc';
        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;
        expect(footer.getAttribute('slot')).to.equal('footer');

        const button = footer.firstChild;
        expect(button.tagName.toLowerCase()).to.equal('sp-button');
        expect(button.treatment).to.equal('fill');
        expect(button.variant).to.equal('accent');
        expect(button.getAttribute('tabindex')).to.equal('0');
        expect(button.size).to.equal('m');
    });

    it('should create consonant buttons when merchCard.consonant is true', async () => {
        merchCard.consonant = true;
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" data-replaced-osi="original-abm" class="accent">Click me</a>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;

        const link = footer.firstChild;
        expect(link.classList.contains('con-button')).to.be.true;
        expect(link.classList.contains('blue')).to.be.true;
        expect(link.getAttribute('data-replaced-osi')).to.equal('original-abm');
    });

    const OUTLINE_FIRST =
        '<a is="checkout-link" data-wcs-osi="a" class="primary-outline">Try</a><a is="checkout-link" data-wcs-osi="b" class="accent">Buy</a>';

    ['pro', 'product-pricing', 'plans'].forEach((variant) => {
        it(`should ${variant === 'plans' ? 'keep the authored CTA order' : 'put the filled CTA first'} on ${variant} cards`, async () => {
            merchCard.consonant = true;
            merchCard.variant = variant;

            processCTAs({ ctas: OUTLINE_FIRST }, merchCard, aemFragmentMapping);

            const [first] = getFooterElement(merchCard).children;
            expect(first.classList.contains('blue')).to.equal(
                variant !== 'plans',
            );
        });
    });

    it('should preserve authored aria-label on consonant checkout links', async () => {
        merchCard.consonant = true;
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent" aria-label="Authored checkout name">Click me</a>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const link = getFooterElement(merchCard).firstChild;
        expect(link.getAttribute('aria-label')).to.equal(
            'Authored checkout name',
        );
    });

    it('should handle multiple CTAs', async () => {
        const fields = {
            ctas: `\n                <a is="checkout-link" data-wcs-osi="abm" class="accent">Accent</a>\n                <a is="checkout-link" data-wcs-osi="abm" class="primary">Primary</a>\n                <a is="checkout-link" data-wcs-osi="abm" class="secondary">Secondary</a>\n            `,
        };

        processCTAs(fields, merchCard, aemFragmentMapping);
        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;

        const buttons = footer.children;
        expect(buttons).to.have.lengthOf(3);
        expect(buttons[0].className).to.equal(
            'spectrum-Button spectrum-Button--accent spectrum-Button--sizeM',
        );
        expect(buttons[1].className).to.equal(
            'spectrum-Button spectrum-Button--primary spectrum-Button--sizeM',
        );
        expect(buttons[2].className).to.equal(
            'spectrum-Button spectrum-Button--secondary spectrum-Button--sizeM',
        );
    });

    it('should handle strong wrapped CTAs', async () => {
        const fields = {
            ctas: '<strong><a is="checkout-link" data-wcs-osi="abm" class="accent">Strong CTA</a></strong>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);
        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;

        const button = footer.firstChild;
        expect(button.className).to.equal(
            'spectrum-Button spectrum-Button--accent spectrum-Button--sizeM',
        );
    });

    it('should handle outline CTAs', async () => {
        const fields = {
            ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent-outline">Outline CTA</a>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);
        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;

        const button = footer.firstChild;
        expect(button.className).to.equal(
            'spectrum-Button spectrum-Button--accent spectrum-Button--sizeM spectrum-Button--outline',
        );
    });

    it('should handle link-style CTAs', async () => {
        const fields = {
            ctas: `<a is="checkout-link" data-wcs-osi="abm" class="primary-link">Link Style</a>\n            <a is="checkout-link" data-wcs-osi="abm">Link Style</a>`,
        };

        processCTAs(fields, merchCard, aemFragmentMapping, 'ccd-suggested');
        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;
        const link = footer.firstChild;
        expect(link.tagName.toLowerCase()).to.equal('a');
        expect(link.classList.contains('primary-link')).to.be.true;
    });

    it('should handle regular footer links', async () => {
        const fields = {
            ctas: `<a href="#">Regular link</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping);
        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;
        const link = footer.firstChild;
        expect(link.tagName.toLowerCase()).to.equal('a');
        expect(link.getAttribute('is')).to.be.null;
    });

    it('should filter free-trial CTA when hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<a href="#" data-analytics-id="buy-now" class="accent">Buy now</a><a href="#" data-analytics-id="free-trial" class="primary-outline">Free trial</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        expect(footer.firstChild.className).to.include('accent');
    });

    it('should filter start-free-trial CTA when hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<a href="#" data-analytics-id="buy-now" class="accent">Buy now</a><a href="#" data-analytics-id="start-free-trial" class="primary-outline">Start free trial</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        expect(footer.firstChild.className).to.include('accent');
    });

    it('should filter seven-day-trial CTA when hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<a href="#" data-analytics-id="buy-now" class="accent">Buy now</a><a href="#" data-analytics-id="seven-day-trial" class="primary-outline">Start 7-day free trial</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        expect(footer.firstChild.className).to.include('accent');
    });

    it('should remove CTA post-resolution when offerType is TRIAL', async () => {
        const fields = {
            ctas: `<a href="#" data-wcs-osi="abm" data-analytics-id="buy-now" class="accent">Buy now</a><a href="#" data-wcs-osi="stock-m2m-mult" data-analytics-id="buy-now" class="primary-outline">Try it</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
        const trialButton = footer.children[1];
        await trialButton.onceSettled();
        expect(footer.children).to.have.lengthOf(1);
    });

    it('should keep all CTAs when hideTrialCTAs is false', async () => {
        const fields = {
            ctas: `<a href="#" data-analytics-id="buy-now" class="accent">Buy now</a><a href="#" data-analytics-id="free-trial" class="primary-outline">Free trial</a>`,
        };
        processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: false,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
    });

    it('should replace free-trial CTA with buy-now when hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" daa-ll="free-trial-cta-1" aria-label="Authored text" data-modal="twp" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a></p>`,
            description: `Another CTA <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        const button = footer.querySelector('button');
        expect(button.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect(button.getAttribute('daa-ll')).to.equal('buy-now-cta-1');
        expect(button.getAttribute('data-modal')).to.equal('crm');
        expect(button.getAttribute('aria-label')).to.equal(null);
        expect([...button.classList].includes('blue')).to.be.true;
        expect(button.textContent).to.equal('Buy now');
    });

    it('should swap the aria-label text to buy-now when replacing a free-trial CTA', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" daa-ll="free-trial-cta-1" aria-label="Free trial - Acrobat Pro" data-modal="twp" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a></p>`,
            description: `Another CTA <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const button = getFooterElement(merchCard).querySelector('button');
        expect(button.getAttribute('aria-label')).to.equal(
            'Buy now - Acrobat Pro',
        );
        expect(button.textContent).to.equal('Buy now');
    });

    it('should replace free-trial CTA with buy-now in headless when hideTrialCTAs is true', async () => {
        const merchCard = mockMerchCard();
        const aemFragmentMapping = {
            ctas: {
                slot: 'footer',
                size: 'm',
            },
        };

        merchCard.variant = 'headless';
        const fields = {
            ctas: '<p><a href="#" data-wcs-osi="abm" data-modal="twp" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="#" data-wcs-osi="abm" data-analytics-id="buy-now">Buy now</a></p>',
        };

        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });

        const footer = getFooterElement(merchCard);
        expect(footer).to.exist;
        expect(footer.querySelector('a.blue[data-analytics-id="buy-now"]')).to
            .exist;
        expect(footer.querySelector('a').textContent).to.equal('Buy now');
        expect(footer.querySelector('a[data-analytics-id="free-trial"]')).to.not
            .exist;
    });

    it('hide free-trial CTA with buy-now when hideTrialCTAs is true and no offer mapping', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="#" data-wcs-osi="abm" data-analytics-id="buy-now" class="accent">Buy now</a></p>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        const buttons = footer.querySelectorAll('button');
        expect(buttons).to.have.lengthOf(1);
        const button = buttons[0];
        expect(button.textContent).to.equal('Buy now');
        expect(button.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect([...button.classList].includes('blue')).to.be.false; // swap did not happen, just Free Trial CTA removed
    });

    it('hide free-trial CTA with buy-now when hideTrialCTAs is false and no offer mapping', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="#" data-wcs-osi="abm" data-analytics-id="buy-now" class="accent">Buy now</a></p>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: false,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
        const buttons = footer.querySelectorAll('button');
        expect(buttons).to.have.lengthOf(2);
        const trialBtn = buttons[0];
        expect(trialBtn.textContent).to.equal('Free trial');
        expect(trialBtn.getAttribute('data-analytics-id')).to.equal(
            'free-trial',
        );
        expect([...trialBtn.classList].includes('blue')).to.be.false;
        const buyNowBtn = buttons[1];
        expect(buyNowBtn.textContent).to.equal('Buy now');
        expect(buyNowBtn.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect([...buyNowBtn.classList].includes('blue')).to.be.false;
    });

    const trialPlus = (analyticsId, text, trialOsiAttr = true) =>
        `<p><a href="#" data-wcs-osi="abm" daa-ll="free-trial-cta-1" aria-label="Authored text" data-modal="twp"${trialOsiAttr ? ' data-replaced-osi="original-abm"' : ''} data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="#" data-wcs-osi="abm"${analyticsId ? ` data-analytics-id="${analyticsId}"` : ''} class="accent">${text}</a></p>`;

    const expectQualifyingOnly = (analyticsId, text) => {
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        const button = footer.querySelector('button');
        expect(button.getAttribute('data-analytics-id')).to.equal(analyticsId);
        expect(button.textContent).to.equal(text);
        expect(footer.querySelector('[data-analytics-id="buy-now"]')).to.not
            .exist;
        expect([...button.classList].includes('blue')).to.be.true;
    };

    it('removes Free trial and adds no Buy now when a select CTA is nearby', async () => {
        const fields = { ctas: trialPlus('select', 'Select') };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        expectQualifyingOnly('select', 'Select');
    });

    it('processCTAs applies the select rules to merch card CTAs', async () => {
        for (const [id, text] of [
            ['select', 'Select'],
            ['save-now', 'Save now'],
            ['get-offer', 'Get offer'],
            ['save-today', 'Save now'],
        ]) {
            const card = mockMerchCard();
            card.consonant = true;
            card.priceLiterals = { buyNow: 'Buy now' };
            await processCTAs(
                { ctas: trialPlus(id, text) },
                card,
                aemFragmentMapping,
                undefined,
                { hideTrialCTAs: true },
            );
            const footer = getFooterElement(card);
            expect(footer.children).to.have.lengthOf(1);
            expect(footer.querySelector('[data-analytics-id="buy-now"]')).to.not
                .exist;
            expect(footer.querySelector(`[data-analytics-id="${id}"]`)).to
                .exist;
            card.remove();
        }
    });

    it('Free trial next to Learn more still becomes Buy now', async () => {
        const fields = { ctas: trialPlus('learn-more', 'Learn more') };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
        const button = footer.querySelectorAll('button')[0];
        expect(button.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect(button.textContent).to.equal('Buy now');
    });

    it('leaves Free trial and Select untouched when the swap setting is off', async () => {
        const fields = { ctas: trialPlus('select', 'Select') };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: false,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
        const buttons = footer.querySelectorAll('button');
        expect(buttons[0].getAttribute('data-analytics-id')).to.equal(
            'free-trial',
        );
        expect(buttons[1].getAttribute('data-analytics-id')).to.equal('select');
    });

    it('treats a Select-labelled CTA without data-analytics-id=select as a regular CTA', async () => {
        const fields = { ctas: trialPlus(null, 'Select') };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        const button = footer.querySelectorAll('button, a')[0];
        expect(button.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect(button.textContent).to.equal('Buy now');
    });

    it('should replace free-trial CTA with buy-now when hideTrialCTAs is true when neighbour plain link exists', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" daa-ll="free-trial-cta-1" aria-label="Authored text" data-modal="twp" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="https://www.adobe.com" class="accent">Click me</a></p>`,
            description: `Another CTA <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(2);
        const buttons = footer.querySelectorAll('button, a');
        const button1 = buttons[0];
        expect(button1.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect(button1.getAttribute('daa-ll')).to.equal('buy-now-cta-1');
        expect(button1.getAttribute('data-modal')).to.equal('crm');
        expect(button1.getAttribute('aria-label')).to.equal(null);
        expect([...button1.classList].includes('blue')).to.be.true;
        expect(button1.textContent).to.equal('Buy now');
        const button2 = buttons[1];
        expect(button2.className.includes('accent')).to.be.true;
        expect(button2.textContent).to.equal('Click me');
        expect([...button2.classList].includes('blue')).to.be.false;
    });

    it('should just remove free-trial CTA if buy-now PH is not resolved when hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" daa-ll="free-trial-cta-1" aria-label="Authored text" data-modal="twp" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a></p>`,
            description: `Another CTA <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        merchCard.priceLiterals = {
            buyNow: 'buy-now',
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(0);
    });

    it('should hide free-trial CTA when buy-now exists and hideTrialCTAs is true', async () => {
        const fields = {
            ctas: `<p><a href="#" data-wcs-osi="abm" data-replaced-osi="original-abm" data-analytics-id="free-trial" class="primary-outline">Free trial</a><a href="#" data-wcs-osi="abm" data-analytics-id="buy-now" class="accent">Buy now</a></p>`,
            description: `Another CTA <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        await processCTAs(fields, merchCard, aemFragmentMapping, undefined, {
            hideTrialCTAs: true,
        });
        const footer = getFooterElement(merchCard);
        expect(footer.children).to.have.lengthOf(1);
        const button = footer.querySelector('button');
        expect(button.getAttribute('data-analytics-id')).to.equal('buy-now');
        expect([...button.classList].includes('blue')).to.be.true;
    });
});

describe('processCTAs - headless CTA variant labels', async () => {
    let merchCard;
    let aemFragmentMapping;

    beforeEach(async () => {
        merchCard = mockMerchCard();
        aemFragmentMapping = {
            ctas: {
                slot: 'footer',
                size: 'm',
            },
        };
    });

    afterEach(() => {
        sinon.restore();
    });

    it('labels a <strong>-wrapped CTA as Primary on a headless card', async () => {
        merchCard.variant = 'headless';
        const fields = { ctas: '<strong><a href="#">Buy now</a></strong>' };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        const item = footer.querySelector('.headless-cta-item');
        expect(item.querySelector('a.con-button.blue')).to.exist;
        expect(item.querySelector('strong, em')).to.not.exist;
        expect(
            item.querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Primary');
    });

    it('labels an <em>-wrapped CTA as Secondary', async () => {
        merchCard.variant = 'headless';
        const fields = { ctas: '<em><a href="#">Learn more</a></em>' };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        const item = footer.querySelector('.headless-cta-item');
        expect(item.querySelector('a.con-button.outline')).to.exist;
        expect(item.querySelector('strong, em')).to.not.exist;
        expect(
            item.querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Secondary');
    });

    it('labels a bare CTA (no strong/em wrapper) as Link', async () => {
        merchCard.variant = 'headless';
        const fields = { ctas: '<a href="#">Contact us</a>' };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        const item = footer.querySelector('.headless-cta-item');
        expect(item.querySelector('strong, em')).to.not.exist;
        expect(
            item.querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Link');
    });

    it('wraps each of multiple headless CTAs in its own labeled item', async () => {
        merchCard.variant = 'headless';
        const fields = {
            ctas: '<strong><a href="#">Buy now</a></strong><em><a href="#">Learn more</a></em>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        const items = footer.querySelectorAll('.headless-cta-item');
        expect(items).to.have.lengthOf(2);
        expect(
            items[0].querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Primary');
        expect(
            items[1].querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Secondary');
    });

    ['marquee', 'banner-blade'].forEach((variant) => {
        it(`applies the same variant labeling to the ${variant} template`, async () => {
            merchCard.variant = variant;
            const fields = { ctas: '<strong><a href="#">Buy now</a></strong>' };

            processCTAs(fields, merchCard, aemFragmentMapping);

            const footer = getFooterElement(merchCard);
            const item = footer.querySelector('.headless-cta-item');
            expect(item).to.exist;
            expect(
                item.querySelector('.headless-cta-variant-label').textContent,
            ).to.equal('Primary');
        });
    });

    it('resolves a headless checkout CTA to a real checkout-link, preserving its commitment step/modal options and data-key', async () => {
        merchCard.variant = 'marquee';
        const fields = {
            ctas: '<strong><a href="#" data-key="cta1" data-wcs-osi="abm" data-checkout-workflow-step="segmentation" data-modal="true">Free trial</a></strong>',
        };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        const link = footer.querySelector('a[data-wcs-osi]');
        expect(link.getAttribute('data-key')).to.equal('cta1');
        expect(link.masElement).to.exist;
        await link.onceSettled();
        expect(link.options.checkoutWorkflowStep).to.equal('segmentation');
        expect(link.options.modal).to.be.ok;
    });

    it('labels persisted variants on a headless card', async () => {
        merchCard.variant = 'headless';
        const fields = { ctas: '<a href="#" class="accent">Buy now</a>' };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        expect(footer.querySelector('.headless-cta-item')).to.exist;
        expect(
            footer.querySelector('.headless-cta-variant-label').textContent,
        ).to.equal('Primary');
        expect(footer.querySelector('a.con-button.blue')).to.exist;
    });

    for (const variant of ['headless', 'marquee', 'banner-blade']) {
        it(`hydrates persisted ${variant} variants in authored order, independently of formatting`, () => {
            merchCard.variant = variant;
            const fields = {
                ctas:
                    '<strong><a class="secondary" href="/secondary" data-key="secondary">Secondary</a></strong>' +
                    '<em><a class="primary" href="/primary" data-key="primary">Primary</a></em>' +
                    '<strong><a class="secondary-link" href="/link" data-key="link">Link</a></strong>',
            };
            processCTAs(fields, merchCard, aemFragmentMapping);
            const links = [
                ...getFooterElement(merchCard).querySelectorAll('a'),
            ];
            expect(links.map((link) => link.dataset.key)).to.deep.equal([
                'secondary',
                'primary',
                'link',
            ]);
            expect(links[0].classList.contains('outline')).to.be.true;
            expect(links[1].classList.contains('blue')).to.be.true;
            expect(links[2].classList.contains('con-button')).to.be.false;
            expect(links[0].querySelector('strong')).to.exist;
            expect(links[1].querySelector('em')).to.exist;
            expect(links[2].querySelector('strong')).to.exist;
        });

        it(`preserves ${variant} checkout options and CTA order after asynchronous resolution`, async () => {
            merchCard.variant = variant;
            const fields = {
                ctas:
                    '<a class="secondary" data-key="trial" data-wcs-osi="stock-m2m-mult">Trial</a>' +
                    '<a class="primary button-xl" data-key="buy" data-wcs-osi="abm" data-locked-osi="true" ' +
                    'data-checkout-workflow-step="segmentation" data-modal="true" data-extra-options=\'{"promoid":"test"}\' ' +
                    'aria-label="Buy Adobe" target="_blank" data-analytics-id="buy-now">Buy</a>',
            };
            processCTAs(fields, merchCard, aemFragmentMapping);
            const links = [
                ...getFooterElement(merchCard).querySelectorAll('a'),
            ];
            await Promise.all(links.map((link) => link.onceSettled()));
            expect(links.map((link) => link.dataset.key)).to.deep.equal([
                'trial',
                'buy',
            ]);
            expect(links[1].options.checkoutWorkflowStep).to.equal(
                'segmentation',
            );
            expect(links[1].options.modal).to.be.ok;
            expect(links[1].dataset.extraOptions).to.equal(
                '{"promoid":"test"}',
            );
            expect(links[1].dataset.lockedOsi).to.equal('true');
            expect(links[1].dataset.analyticsId).to.equal('buy-now');
            expect(links[1].getAttribute('aria-label')).to.equal('Buy Adobe');
            expect(links[1].getAttribute('target')).to.equal('_blank');
            expect(links[1].classList.contains('button-xl')).to.be.true;
        });

        it(`continues filtering resolved trial checkout CTAs on ${variant} previews`, async () => {
            merchCard.variant = variant;
            const fields = {
                ctas:
                    '<a class="primary" data-wcs-osi="abm" data-analytics-id="buy-now">Buy</a>' +
                    '<a class="secondary" data-wcs-osi="stock-m2m-mult" data-analytics-id="free-trial">Try</a>',
            };
            processCTAs(fields, merchCard, aemFragmentMapping, variant, {
                hideTrialCTAs: true,
            });
            const footer = getFooterElement(merchCard);
            const items = [...footer.children];
            await Promise.all(items.map((item) => item.source.onceSettled()));
            expect(footer.children).to.have.lengthOf(1);
            expect(footer.querySelector('a').textContent).to.equal('Buy');
        });
    }

    it('does not label CTAs on variants outside the headless-style set', async () => {
        merchCard.variant = 'plans';
        const fields = { ctas: '<a href="#">Buy now</a>' };

        processCTAs(fields, merchCard, aemFragmentMapping);

        const footer = getFooterElement(merchCard);
        expect(footer.querySelector('.headless-cta-item')).to.not.exist;
    });
});

describe('processSubtitle', () => {
    let merchCard;

    before(async () => {
        await mockFetch(withWcs);
    });

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should not append subtitle when fields.subtitle is falsy', () => {
        const fields = { subtitle: null };
        const mapping = { subtitle: { tag: 'h3', slot: 'subtitle' } };

        processSubtitle(fields, merchCard, mapping);

        expect(merchCard.append.called).to.be.false;
        expect(merchCard.outerHTML).to.equal('<div></div>');
    });

    it('should not append subtitle when subtitleConfig is falsy', () => {
        const fields = { subtitle: 'Test Subtitle' };

        processSubtitle(fields, merchCard, {});

        expect(merchCard.append.called).to.be.false;
        expect(merchCard.outerHTML).to.equal('<div></div>');
    });

    it('should append subtitle with correct tag and slot', () => {
        const fields = { subtitle: 'Test Subtitle' };
        const mapping = { subtitle: { tag: 'h3', slot: 'subtitle' } };

        processSubtitle(fields, merchCard, mapping);

        expect(merchCard.outerHTML).to.equal(
            '<div><h3 slot="subtitle">Test Subtitle</h3></div>',
        );
    });
});

describe('processBackgroundImage', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should not process background image when fields.backgroundImage is falsy', () => {
        const fields = {
            backgroundImage: null,
            backgroundImageAltText: 'Test Image',
        };
        const backgroundImageConfig = { tag: 'div', slot: 'image' };
        const variant = 'ccd-slice';

        processBackgroundImage(
            fields,
            merchCard,
            backgroundImageConfig,
            variant,
        );

        expect(merchCard.append.called).to.be.false;
        expect(merchCard.shadowRoot.append.called).to.be.false;
        expect(merchCard.outerHTML).to.equal('<div></div>');
    });

    it('should append background image for ccd-slice variant, merchCard.spectrum=swc', () => {
        const fields = {
            backgroundImage: 'test/mocks/img/photoshop.svg',
            backgroundImageAltText: 'Test Image',
        };
        const backgroundImageConfig = { tag: 'div', slot: 'image' };
        const variant = 'ccd-slice';

        merchCard.spectrum = 'swc';
        processBackgroundImage(
            fields,
            merchCard,
            backgroundImageConfig,
            variant,
        );
        const imageContainer = merchCard.querySelector('div[slot="image"]');
        expect(imageContainer).to.exist;
        expect(imageContainer.innerHTML).to.equal(
            '<img loading="lazy" src="test/mocks/img/photoshop.svg" alt="Test Image">',
        );
    });

    it('should set background-image attribute for ccd-suggested variant', () => {
        const fields = { backgroundImage: 'test/mocks/img/photoshop.svg' };
        const backgroundImageConfig = { attribute: 'background-image' };
        const variant = 'ccd-suggested';

        processBackgroundImage(
            fields,
            merchCard,
            backgroundImageConfig,
            variant,
        );

        expect(merchCard.outerHTML).to.equal(
            '<div background-image="test/mocks/img/photoshop.svg"></div>',
        );
    });

    it('should not append background image for ccd-slice when backgroundImageConfig is falsy', () => {
        const fields = { backgroundImage: 'test/mocks/img/photoshop.svg' };
        const backgroundImageConfig = null;
        const variant = 'ccd-slice';

        processBackgroundImage(
            fields,
            merchCard,
            backgroundImageConfig,
            variant,
        );

        expect(merchCard.append.called).to.be.false;
        expect(merchCard.shadowRoot.append.called).to.be.false;
        expect(merchCard.outerHTML).to.equal('<div></div>');
    });
});

describe('processAnalytics', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should not set analytics attributes if no fields.tags', () => {
        const fields = {};
        processAnalytics(fields, merchCard);
        expect(merchCard.hasAttribute(ANALYTICS_SECTION_ATTR)).to.be.false;
        expect(
            merchCard.querySelectorAll(`a[${ANALYTICS_LINK_ATTR}]`).length,
        ).to.equal(0);
    });

    it(`should not set analytics attributes when no tags start with ${ANALYTICS_TAG}`, () => {
        const fields = { tags: ['mas:term/montly'] };
        processAnalytics(fields, merchCard);
        expect(merchCard.hasAttribute(ANALYTICS_SECTION_ATTR)).to.be.false;
        expect(
            merchCard.querySelectorAll(`a[${ANALYTICS_LINK_ATTR}]`).length,
        ).to.equal(0);
    });

    it('should set analytics-section attribute on merchCard', () => {
        const fields = { tags: ['mas:product_code/phsp'] };
        processAnalytics(fields, merchCard);
        expect(merchCard.getAttribute(ANALYTICS_SECTION_ATTR)).to.equal('phsp');
    });

    it('should set analytics-link attributes on links inside merchCard', () => {
        const fields = { tags: ['mas:term/montly', 'mas:product_code/ccsn'] };

        const seeTerms = document.createElement('a');
        seeTerms.setAttribute('data-analytics-id', 'see-terms');
        const buyNow = document.createElement('a');
        buyNow.setAttribute('data-analytics-id', 'buy-now');
        const noAnalytics = document.createElement('a');
        merchCard.appendChild(seeTerms);
        merchCard.appendChild(buyNow);
        merchCard.appendChild(noAnalytics);

        processAnalytics(fields, merchCard);
        expect(merchCard.getAttribute(ANALYTICS_SECTION_ATTR)).to.equal('ccsn');
        expect(seeTerms.getAttribute(ANALYTICS_LINK_ATTR)).to.equal(
            'see-terms-1',
        );
        expect(buyNow.getAttribute(ANALYTICS_LINK_ATTR)).to.equal('buy-now-2');
        expect(
            merchCard.querySelectorAll(`a[${ANALYTICS_LINK_ATTR}]`).length,
        ).to.equal(2);
    });
});

describe('processFeatures', () => {
    it('unwraps author-style { value, mimeType } entries for compare-chart cells', () => {
        const merchCard = document.createElement('merch-card');
        document.body.appendChild(merchCard);
        processFeatures(
            {
                features: [
                    {
                        value: '<p name="group@a">✓</p>',
                        mimeType: 'text/html',
                    },
                    {
                        value: '<p name="group@b">—</p>',
                        mimeType: 'text/html',
                    },
                ],
            },
            merchCard,
        );
        const slot = merchCard.querySelector(':scope > [slot="features"]');
        expect(slot).to.exist;
        expect(slot.querySelectorAll('p[name]')).to.have.length(2);
        expect(
            slot.querySelector('p[name="group@a"]').textContent.trim(),
        ).to.equal('✓');
        merchCard.remove();
    });

    it('unwraps publish-style features envelope { value: string[] }', () => {
        const merchCard = document.createElement('merch-card');
        document.body.appendChild(merchCard);
        processFeatures(
            {
                features: {
                    mimeType: 'text/html',
                    value: ['<p name="g@x">✓</p>', '<p name="g@y">—</p>'],
                },
            },
            merchCard,
        );
        const slot = merchCard.querySelector(':scope > [slot="features"]');
        expect(slot).to.exist;
        expect(slot.querySelectorAll('p[name]')).to.have.length(2);
        merchCard.remove();
    });

    it('transforms checkout links in the features slot', () => {
        const merchCard = mockMerchCard();
        processFeatures(
            {
                features: [
                    {
                        value: '<p name="cta@buy"><a data-wcs-osi="abm" class="accent">Buy</a></p>',
                        mimeType: 'text/html',
                    },
                ],
            },
            merchCard,
            COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        );
        const slot = merchCard.querySelector('[slot="features"]');
        const button = slot.querySelector('button[data-wcs-osi="abm"]');
        expect(button).to.exist;
        expect(button.classList.contains('spectrum-Button--accent')).to.be.true;
        merchCard.remove();
    });
});

describe('hydrate', () => {
    let merchCard;

    for (const variant of [
        'segment',
        'product',
        'mini-compare-chart',
        'product-c2',
        'product-pricing',
        'mini-compare-chart-mweb',
        'pro',
        'bizpro',
        'plans-students',
        'catalog',
    ]) {
        for (const displayPlanType of [true, false]) {
            it(`replaces authored cancellation fields and restores them for ${variant} with plan type ${displayPlanType}`, async () => {
                const card = document.createElement('merch-card');
                card.id = `cancellation-${variant}-${displayPlanType}`;
                document.body.append(card);
                const fields = {
                    variant,
                    prices: '<s><span is="inline-price" data-template="strikethrough" data-wcs-osi="abm-mult"></span></s><strong><span is="inline-price" data-template="price" data-wcs-osi="abm-mult" data-country="GB" data-language="en" data-display-tax="true"></span></strong><em>Manual price terms</em>',
                    shortDescription:
                        '<p>Manual short terms <span class="icon-button" data-tooltip="Manual details"></span></p>',
                    callout: '<p>Manual legal disclaimer</p>',
                    description: '<p>Product description stays</p>',
                    promoText: '<p>Promotion stays</p>',
                    whatsIncluded:
                        '<merch-whats-included><div slot="content">Included features stay</div></merch-whats-included>',
                };
                const originalFields = structuredClone(fields);
                const fragment = {
                    fields,
                    priceLiterals: {
                        'cancellationPolicy-abm':
                            'Automatic cancellation policy',
                    },
                };
                try {
                    for (const enabled of [false, true, false]) {
                        const sourceFields = { ...fields };
                        await hydrate(
                            {
                                ...fragment,
                                fields: sourceFields,
                                settings: {
                                    displayCancellationPolicy: enabled,
                                    displayPlanType,
                                },
                            },
                            card,
                        );
                        await card.updateComplete;
                        await card.variantLayoutPromise;
                        await Promise.all(
                            card.prices.map((price) => price.onceSettled()),
                        );
                        await card.checkReady();
                        const policy = card.querySelector(
                            '[data-display-cancellation-policy="true"]',
                        );
                        expect(
                            card.textContent.includes('Manual price terms'),
                        ).to.equal(!enabled);
                        if (enabled) {
                            expect(card.textContent).not.to.include(
                                'Manual short terms',
                            );
                            if (card.variantLayout.aemFragmentMapping.callout)
                                expect(card.textContent).to.include(
                                    'Manual legal disclaimer',
                                );
                            expect(
                                card.querySelector(
                                    '[data-tooltip="Manual details"]',
                                ),
                            ).not.to.exist;
                            expect(policy.textContent).to.include(
                                'Automatic cancellation policy',
                            );
                            expect(
                                policy.getBoundingClientRect().height,
                            ).to.be.greaterThan(0);
                            expect(
                                [
                                    ...card.querySelectorAll(
                                        '.price-tax-inclusivity',
                                    ),
                                ].some((tax) => tax.textContent.trim()),
                            ).to.be.true;
                            expect(card.hasAttribute('action-menu')).to.be
                                .false;
                        } else {
                            expect(policy).not.to.exist;
                            for (const field of [
                                'shortDescription',
                                'callout',
                            ]) {
                                if (
                                    card.variantLayout.aemFragmentMapping[field]
                                ) {
                                    expect(card.textContent).to.include(
                                        field === 'shortDescription'
                                            ? 'Manual short terms'
                                            : 'Manual legal disclaimer',
                                    );
                                }
                            }
                        }
                        expect(
                            card.querySelector(
                                's [data-template="strikethrough"]',
                            ),
                        ).to.exist;
                        expect(
                            card.querySelector(
                                'strong [data-template="price"]',
                            ),
                        ).to.exist;
                        expect(
                            card.querySelector(
                                '[data-template="price"] .price-integer',
                            ),
                        ).to.exist;
                        expect(card.textContent).to.include(
                            'Product description stays',
                        );
                        for (const [field, text] of [
                            ['promoText', 'Promotion stays'],
                            ['whatsIncluded', 'Included features stay'],
                        ]) {
                            if (card.variantLayout.aemFragmentMapping[field])
                                expect(card.textContent).to.include(text);
                        }
                        for (const field of [
                            'prices',
                            'shortDescription',
                            'callout',
                        ]) {
                            expect(sourceFields[field]).to.equal(
                                originalFields[field],
                            );
                        }
                        await card.updateComplete;
                        await card.variantLayoutPromise;
                    }
                } finally {
                    await card.updateComplete;
                    await card.checkReady();
                    card.remove();
                }
            });
        }
    }

    it('preserves authored cancellation fields when no offer price can generate the replacement', async () => {
        const card = document.createElement('merch-card');
        card.id = 'cancellation-without-price';
        document.body.append(card);
        try {
            await hydrate(
                {
                    settings: { displayCancellationPolicy: true },
                    fields: {
                        variant: 'plans',
                        prices: '<p>Contact us for pricing</p>',
                        shortDescription: '<p>Manual short terms</p>',
                        callout: '<p>Manual legal disclaimer</p>',
                    },
                },
                card,
            );
            await card.updateComplete;
            await card.variantLayoutPromise;
            expect(card.textContent).to.include('Contact us for pricing');
            expect(card.textContent).to.include('Manual legal disclaimer');
            expect(
                card.querySelector('[data-display-cancellation-policy="true"]'),
            ).not.to.exist;
        } finally {
            await card.updateComplete;
            await card.checkReady();
            card.remove();
        }
    });

    for (const policyText of [undefined, '', '   ']) {
        it(`preserves authored terms when the matching cancellation policy is ${JSON.stringify(policyText)}`, async () => {
            const card = document.createElement('merch-card');
            document.body.append(card);
            try {
                await hydrate(
                    {
                        settings: { displayCancellationPolicy: true },
                        priceLiterals: { 'cancellationPolicy-abm': policyText },
                        fields: {
                            variant: 'catalog',
                            prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span><em>Authored price terms</em>',
                            shortDescription: '<p>Authored menu terms</p>',
                            callout: '<p>Callout text</p>',
                        },
                    },
                    card,
                );
                expect(card.textContent).to.include('Authored price terms');
                expect(card.textContent).to.include('Authored menu terms');
                await Promise.all(
                    card.prices.map((price) => price.onceSettled()),
                );
                expect(card.textContent).to.include('Authored price terms');
                expect(card.textContent).to.include('Authored menu terms');
                expect(card.hasAttribute('action-menu')).to.be.true;
            } finally {
                await card.updateComplete;
                await card.checkReady();
                card.remove();
            }
        });
    }

    it('uses the primary promotional offer when the regular price is authored first', async () => {
        const card = document.createElement('merch-card');
        document.body.append(card);
        try {
            await hydrate(
                {
                    settings: { displayCancellationPolicy: true },
                    priceLiterals: {
                        'cancellationPolicy-abm': 'Regular policy',
                        'cancellationPolicy-puf': 'Promotional policy',
                    },
                    fields: {
                        variant: 'plans',
                        prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span><span is="inline-price" data-template="price" data-wcs-osi="puf" data-promotion-code="PROMO"></span>',
                    },
                },
                card,
            );
            const policy = card.querySelector(
                '[data-display-cancellation-policy="true"]',
            );
            expect(policy.dataset.wcsOsi).to.equal('puf');
            expect(policy.dataset.promotionCode).to.equal('PROMO');
            await policy.onceSettled();
            expect(policy.textContent).to.include('Promotional policy');
            expect(policy.textContent).not.to.include('Regular policy');
        } finally {
            await card.variantLayout.postCardUpdateHook();
            await card.updateComplete;
            await card.checkReady();
            card.remove();
        }
    });

    for (const variant of ['plans-students', 'plans-education']) {
        it(`preserves the generic ${variant} callout after cancellation policy resolution`, async () => {
            const card = document.createElement('merch-card');
            document.body.append(card);
            try {
                await hydrate(
                    {
                        settings: { displayCancellationPolicy: true },
                        priceLiterals: {
                            'cancellationPolicy-abm': 'Cancellation policy',
                        },
                        fields: {
                            variant,
                            prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span>',
                            callout: '<p>Callout text</p>',
                        },
                    },
                    card,
                );
                await Promise.all(
                    card.prices.map((price) => price.onceSettled()),
                );
                expect(
                    card.querySelector('[slot="callout-content"]').textContent,
                ).to.equal('Callout text');
                expect(
                    card.querySelector('.price-cancellation-policy')
                        .textContent,
                ).to.equal('Cancellation policy');
            } finally {
                await card.variantLayout.postCardUpdateHook();
                await card.updateComplete;
                await card.checkReady();
                card.remove();
            }
        });
    }

    for (const displayPlanType of [true, false, undefined]) {
        it(`replaces Plans manual price copy independently of plan type (${displayPlanType})`, async () => {
            const card = document.createElement('merch-card');
            card.id = `plans-cancellation-${displayPlanType}`;
            document.body.append(card);
            const prices =
                '<s><span is="inline-price" data-template="strikethrough" data-wcs-osi="abm"></span></s><strong><span is="inline-price" data-template="price" data-wcs-osi="abm"></span></strong><br><em>Manual billing terms</em> <span class="icon-button" data-tooltip="Manual details"></span>';
            const fragment = {
                settings: { displayPlanType },
                priceLiterals: {
                    'cancellationPolicy-abm':
                        'Offer-specific cancellation terms',
                },
                fields: {
                    variant: 'plans',
                    prices,
                    description: '<p>Product description stays</p>',
                    callout: '<p>Separate disclaimer stays</p>',
                },
            };
            try {
                for (const enabled of [false, true, false]) {
                    await hydrate(
                        {
                            ...fragment,
                            settings: {
                                ...fragment.settings,
                                displayCancellationPolicy: enabled,
                            },
                        },
                        card,
                    );
                    await card.updateComplete;
                    await card.variantLayoutPromise;
                    await Promise.all(
                        card.prices.map((price) => price.onceSettled()),
                    );
                    const priceBlock = card.querySelector('[slot="heading-m"]');
                    const replaced = enabled;
                    expect(
                        priceBlock.textContent.includes('Manual billing terms'),
                    ).to.equal(!replaced);
                    expect(!!priceBlock.querySelector('.icon-button')).to.equal(
                        !replaced,
                    );
                    expect(
                        priceBlock.textContent.includes(
                            'Offer-specific cancellation terms',
                        ),
                    ).to.equal(enabled);
                    expect(
                        priceBlock.querySelector(
                            's [data-template="strikethrough"]',
                        ),
                    ).to.exist;
                    expect(
                        priceBlock.querySelector(
                            'strong [data-template="price"]',
                        ),
                    ).to.exist;
                    expect(
                        card.querySelector('[slot="body-xs"]').textContent,
                    ).to.equal('Product description stays');
                    expect(
                        card.querySelector('[slot="callout-content"]')
                            ?.textContent,
                    ).to.equal('Separate disclaimer stays');
                    expect(fragment.fields.prices).to.equal(prices);
                    if (enabled) {
                        const policies = priceBlock.querySelectorAll(
                            '[data-display-cancellation-policy="true"]',
                        );
                        expect(policies).to.have.length(1);
                        expect(
                            policies[0].getClientRects().length,
                        ).to.be.greaterThan(0);
                    } else {
                        expect(
                            priceBlock.querySelector('.icon-button').dataset
                                .tooltip,
                        ).to.equal('Manual details');
                    }
                    await card.updateComplete;
                    await card.variantLayoutPromise;
                }
            } finally {
                await card.updateComplete;
                await card.checkReady();
                card.remove();
            }
        });
    }

    for (const displayPlanType of [true, false]) {
        it(`replaces Pro short description only in the rendered price with plan type ${displayPlanType}`, async () => {
            const card = document.createElement('merch-card');
            card.id = `pro-cancellation-${displayPlanType}`;
            document.body.append(card);
            const shortDescription =
                '<p><strong>Save 30% off</strong></p><p><em>Original cancellation terms</em> <span class="icon-button" data-tooltip="Original details"></span></p>';
            const fragment = {
                settings: {
                    displayCancellationPolicy: true,
                    displayPlanType,
                },
                priceLiterals: {
                    'cancellationPolicy-abm':
                        'Offer-specific cancellation terms',
                },
                fields: {
                    variant: 'pro',
                    prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span>',
                    description: '<p>Product description stays</p>',
                    shortDescription,
                },
            };
            try {
                for (const enabled of [true, false, true]) {
                    await hydrate(
                        {
                            ...fragment,
                            settings: {
                                ...fragment.settings,
                                displayCancellationPolicy: enabled,
                            },
                        },
                        card,
                    );
                    await card.updateComplete;
                    await card.variantLayout.postCardUpdateHook();
                    await Promise.all(
                        card.prices.map((price) => price.onceSettled()),
                    );
                    const priceBlock = card.querySelector('[slot="heading-m"]');
                    const policy = priceBlock.querySelector(
                        '[data-display-cancellation-policy="true"]',
                    );
                    expect(
                        priceBlock.textContent.includes('Save 30% off'),
                    ).to.equal(!enabled);
                    expect(
                        priceBlock.textContent.includes(
                            'Original cancellation terms',
                        ),
                    ).to.equal(!enabled);
                    expect(
                        priceBlock.textContent.includes(
                            'Offer-specific cancellation terms',
                        ),
                    ).to.equal(enabled);
                    if (enabled) {
                        expect(
                            policy.getClientRects().length,
                        ).to.be.greaterThan(0);
                        expect(priceBlock.querySelector('.icon-button')).to.not
                            .exist;
                    } else {
                        expect(policy).to.not.exist;
                        expect(
                            priceBlock.querySelector('strong').textContent,
                        ).to.equal('Save 30% off');
                        expect(
                            priceBlock.querySelector('.icon-button').dataset
                                .tooltip,
                        ).to.equal('Original details');
                    }
                    expect(
                        card.querySelector('[slot="legal-text"]')?.innerHTML,
                    ).to.equal(enabled ? undefined : shortDescription);
                    expect(fragment.fields.shortDescription).to.equal(
                        shortDescription,
                    );
                    expect(card.querySelector('[data-template="price"]')).to
                        .exist;
                    expect(
                        card.querySelector('[slot="body-xs"]').textContent,
                    ).to.equal('Product description stays');
                }
            } finally {
                await card.updateComplete;
                await card.checkReady();
                card.remove();
            }
        });
    }

    it('renders cancellation when enabled after the commerce service is replaced', async () => {
        const card = document.createElement('merch-card');
        document.body.append(card);
        const fragment = {
            settings: { displayCancellationPolicy: false },
            priceLiterals: {
                'cancellationPolicy-abm': 'Cancellation policy for this offer',
            },
            fields: {
                variant: 'plans',
                prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span>',
            },
        };
        try {
            await hydrate(fragment, card);
            const service = document.querySelector('mas-commerce-service');
            service.replaceWith(service.cloneNode(false));

            await hydrate(
                {
                    ...fragment,
                    settings: { displayCancellationPolicy: true },
                },
                card,
            );
            const policy = card.querySelector(
                '[data-display-cancellation-policy="true"]',
            );
            await policy.onceSettled();
            expect(
                policy.querySelector('.price-cancellation-policy')?.textContent,
            ).to.equal('Cancellation policy for this offer');
        } finally {
            await card.updateComplete;
            await card.checkReady();
            card.remove();
        }
    });

    for (const variant of [
        'plans',
        'pro',
        'mini-compare-chart-mweb',
        'ccd-suggested',
        'ah-try-buy-widget',
    ]) {
        it(`renders cancellation independently and removes it on rehydration for ${variant}`, async () => {
            const card = document.createElement('merch-card');
            document.body.append(card);
            const fragment = {
                settings: {
                    displayCancellationPolicy: true,
                    displayPlanType: false,
                },
                priceLiterals: {
                    'cancellationPolicy-abm':
                        '<em>Cancellation policy for this offer</em><span class="icon-button" tabindex="0" role="button" data-tooltip="Cancellation details"></span>',
                },
                fields: {
                    variant,
                    description: '<p>Authored product description</p>',
                    prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span>',
                    shortDescription: '<p>Authored billing terms</p>',
                    callout: '<p>Authored disclaimer</p>',
                },
            };
            try {
                await hydrate(fragment, card);
                const policy = card.querySelector(
                    '[data-display-cancellation-policy="true"]',
                );
                expect(policy).to.exist;
                await policy.onceSettled();
                expect(
                    policy.querySelector('.price-cancellation-policy')
                        ?.textContent,
                ).to.equal('Cancellation policy for this offer');
                expect(
                    policy.querySelector('.price-plan-type')?.textContent,
                ).to.equal('');
                await card.updateComplete;
                await card.checkReady();
                const icon = policy.querySelector('.icon-button');
                expect(icon).to.exist;
                expect(icon.dataset.tooltip).to.equal('Cancellation details');
                expect(getComputedStyle(icon).backgroundImage).not.to.equal(
                    'none',
                );
                expect(getComputedStyle(icon, '::before').display).to.equal(
                    'none',
                );
                icon.classList.add('tooltip-visible');
                expect(getComputedStyle(icon, '::before').content).to.equal(
                    '"Cancellation details"',
                );
                expect(getComputedStyle(icon, '::before').display).to.equal(
                    'block',
                );
                icon.classList.remove('tooltip-visible');
                expect(getComputedStyle(icon, '::before').display).to.equal(
                    'none',
                );
                expect(card.textContent).to.include(
                    'Authored product description',
                );
                expect(card.textContent).not.to.include(
                    'Authored billing terms',
                );
                if (card.variantLayout.aemFragmentMapping.callout)
                    expect(card.textContent).to.include('Authored disclaimer');
                expect(getComputedStyle(policy).display).to.equal('block');
                expect(
                    parseFloat(
                        getComputedStyle(
                            policy.querySelector('.price-cancellation-policy'),
                        ).fontSize,
                    ),
                ).to.be.at.most(14);

                await hydrate(
                    {
                        ...fragment,
                        settings: {
                            ...fragment.settings,
                            displayCancellationPolicy: false,
                        },
                    },
                    card,
                );
                expect(
                    card.querySelector(
                        '[data-display-cancellation-policy="true"]',
                    ),
                ).to.not.exist;
                expect(card.textContent).to.include(
                    'Authored product description',
                );
            } finally {
                await card.updateComplete;
                await card.checkReady();
                card.remove();
            }
        });
    }

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should hydrate a ccd-slice merch card', async () => {
        const fragment = {
            settings: {
                secureLabel: '{{secure-label}}',
            },
            fields: {
                variant: 'ccd-slice',
                mnemonicIcon: ['test/mocks/img/photoshop.svg'],
                mnemonicAlt: [],
                mnemonicLink: ['www.adobe.com'],
                backgroundImage: 'test/mocks/img/photoshop.svg',
                ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent" data-analytics-id="buy-now">Click me</a>',
                tags: ['mas:term/montly', 'mas:product_code/ccsn'],
            },
            settings: {
                secureLabel: 'Secure Label',
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.getAttribute(ANALYTICS_SECTION_ATTR)).to.equal('ccsn');
        const ctaButton = merchCard.querySelector('button[data-analytics-id]');
        expect(ctaButton).to.exist;
        expect(ctaButton.getAttribute('daa-ll')).to.equal('buy-now-1');
    });

    it('sets variation-id when fragment includes variationId', async () => {
        const fragment = {
            variationId: 'ccd-variation-42',
            fields: {
                variant: 'ccd-slice',
                mnemonicIcon: ['test/mocks/img/photoshop.svg'],
                mnemonicAlt: [],
                mnemonicLink: ['www.adobe.com'],
                backgroundImage: 'test/mocks/img/photoshop.svg',
                ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent" data-analytics-id="buy-now">Click me</a>',
                tags: ['mas:term/montly', 'mas:product_code/ccsn'],
            },
            settings: {
                secureLabel: 'Secure Label',
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.getAttribute('variation-id')).to.equal(
            'ccd-variation-42',
        );
    });

    it('sets data-promotion-project and data-promotion-variation-project independently', async () => {
        const fragment = {
            promoProject: 'Summer Sale 2026',
            promoVariationProject: 'Layout Experiment A',
            fields: {
                variant: 'ccd-slice',
                mnemonicIcon: ['test/mocks/img/photoshop.svg'],
                mnemonicAlt: [],
                mnemonicLink: ['www.adobe.com'],
                backgroundImage: 'test/mocks/img/photoshop.svg',
                ctas: '<a is="checkout-link" data-wcs-osi="abm" class="accent" data-analytics-id="buy-now">Click me</a>',
                tags: ['mas:term/montly', 'mas:product_code/ccsn'],
            },
            settings: {
                secureLabel: 'Secure Label',
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.getAttribute('data-promotion-project')).to.equal(
            'Summer Sale 2026',
        );
        expect(
            merchCard.getAttribute('data-promotion-variation-project'),
        ).to.equal('Layout Experiment A');
    });

    it('hydrates MerchCard with variationId and merch-addon for plans variant', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');

        const addonHtml = `<p><strong>Add-on</strong></p><p>Add for <span is="inline-price" data-template="price" data-wcs-osi="puf"></span></p><p>Add for <span is="inline-price" data-template="price" data-wcs-osi="abm"></span></p><p>Add for <span is="inline-price" data-template="price" data-wcs-osi="m2m"></span></p>`;
        const fragment = {
            id: 'plan-card-variation',
            variationId: 'plans-variation-99',
            fields: {
                variant: 'plans',
                cardTitle: 'Creative Cloud',
                prices: '<p><span is="inline-price" data-template="price" data-wcs-osi="main"></span></p>',
                ctas: '<a class="accent" data-wcs-osi="main" data-analytics-id="buy">Buy</a>',
                addon: addonHtml,
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.getAttribute('variation-id')).to.equal(
            'plans-variation-99',
        );
        expect(litCard.addon).to.exist;
        expect(litCard.addon.tagName.toLowerCase()).to.equal('merch-addon');
        expect(litCard.addon.getAttribute('slot')).to.equal('addon');
        litCard.remove();
    });

    it('injects merch-addon at slot="addon" for pro variant', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');

        const addonHtml = `<p><strong>Add Acrobat AI Assistant to your plan for </strong><span is="inline-price" data-template="price" data-wcs-osi="ai"></span></p>`;
        const fragment = {
            id: 'pro-addon',
            fields: {
                variant: 'pro',
                cardTitle: 'Creative Cloud Pro',
                prices: '<p><span is="inline-price" data-template="price" data-wcs-osi="main"></span></p>',
                ctas: '<a class="accent" data-wcs-osi="main">Buy</a>',
                addon: addonHtml,
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.addon).to.exist;
        expect(litCard.addon.tagName.toLowerCase()).to.equal('merch-addon');
        expect(litCard.addon.getAttribute('slot')).to.equal('addon');
        litCard.remove();
    });

    it('names the pro add-on after the hydrated card title', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');
        const fragment = (cardTitle) => ({
            id: 'pro-addon-name',
            fields: {
                variant: 'pro',
                cardTitle,
                addon: '<p><strong>Acrobat AI Assistant</strong></p>',
            },
        });
        const product = async () => {
            await litCard.addon.updateComplete;
            return litCard.addon.shadowRoot.getElementById('addon-product')
                ?.textContent;
        };
        await hydrate(fragment('Acrobat Pro'), litCard);
        expect(await product()).to.equal('Acrobat Pro');
        await hydrate(fragment('Creative Cloud Pro'), litCard);
        expect(await product()).to.equal('Creative Cloud Pro');
        litCard.remove();
    });

    it('hydrates a legacy bizpro fragment as pro', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');

        const fragment = {
            id: 'legacy-bizpro',
            fields: {
                variant: 'bizpro',
                cardTitle: 'Creative Cloud Pro',
                prices: '<p><span is="inline-price" data-template="price" data-wcs-osi="main"></span></p>',
                ctas: '<a class="accent" data-wcs-osi="main">Buy</a>',
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.variant).to.equal('pro');
        expect(litCard.getAttribute('variant')).to.equal('pro');
        litCard.remove();
    });

    it('passes through missing compatVersion as undefined', async () => {
        const fragment = {
            fields: {
                variant: 'ccd-slice',
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.compatVersion).to.equal(undefined);
    });

    it('reads compatVersion from fragment fields', async () => {
        const fragment = {
            fields: {
                variant: 'ccd-slice',
                compatVersion: 1,
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.compatVersion).to.equal(1);
    });

    it('passes through string compatVersion from fragment fields unchanged', async () => {
        const fragment = {
            fields: {
                variant: 'ccd-slice',
                compatVersion: '1',
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        merchCard.variantLayout = {
            aemFragmentMapping: CCD_SLICE_AEM_FRAGMENT_MAPPING,
        };
        await hydrate(fragment, merchCard);
        expect(merchCard.compatVersion).to.equal('1');
    });

    it('hydrates product-pricing when variant layout is not initialized yet', async () => {
        const fragment = {
            id: 'product-pricing-card',
            fields: {
                variant: 'product-pricing',
                cardTitle: 'Photoshop',
                prices: '<p><span is="inline-price" data-template="price" data-wcs-osi="main"></span></p>',
                ctas: '<a class="accent" data-wcs-osi="main">Buy</a>',
            },
        };

        await hydrate(fragment, merchCard);

        expect(merchCard.getAttribute('consonant')).to.equal('true');
        expect(
            merchCard.querySelector('[slot="heading-s"]').textContent,
        ).to.equal('Photoshop');
        expect(
            merchCard.querySelector(
                '[slot="heading-xs"] [data-wcs-osi="main"]',
            ),
        ).to.exist;
        expect(merchCard.querySelector('[slot="footer"] [data-wcs-osi="main"]'))
            .to.exist;
    });

    it('copies fragment promoCode into contextPromotionCode', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');
        const fragment = {
            id: 'context-promo-card',
            fields: {
                variant: 'ccd-slice',
                promoCode: 'CTX_PROMO',
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.promotionCode).to.equal('CTX_PROMO');
        litCard.remove();
    });

    it('keeps each collection card promoCode on its own card when two cards have different promos', async () => {
        await customElements.whenDefined('merch-card');
        const cardA = document.createElement('merch-card');
        const cardB = document.createElement('merch-card');
        document.body.append(cardA, cardB);
        const makeFragment = (id, promoCode) => ({
            id,
            fields: {
                variant: 'ccd-slice',
                promoCode,
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        });
        await hydrate(makeFragment('collection-card-a', 'PROMO_A'), cardA);
        await hydrate(makeFragment('collection-card-b', 'PROMO_B'), cardB);
        expect(cardA.promotionCode).to.equal('PROMO_A');
        expect(cardB.promotionCode).to.equal('PROMO_B');
        cardA.remove();
        cardB.remove();
    });
});

describe('hydrate rendering mode (consonant vs spectrum)', () => {
    let card;

    const ctas = '<a href="#" class="accent">Buy now</a>';
    const brandConciergeFragment = () => ({
        id: 'bc-card',
        fields: {
            variant: 'brand-concierge-product',
            cardTitle: 'Photoshop',
            ctas,
        },
    });
    const ccdSliceFragment = () => ({
        id: 'ccd-slice-card',
        fields: {
            variant: 'ccd-slice',
            mnemonicIcon: [],
            mnemonicAlt: [],
            mnemonicLink: [],
            ctas,
        },
    });

    const createCard = async (attributes = {}) => {
        await customElements.whenDefined('merch-card');
        card = document.createElement('merch-card');
        for (const [name, value] of Object.entries(attributes)) {
            card.setAttribute(name, value);
        }
        document.body.append(card);
        return card;
    };

    const footerCta = () =>
        card.querySelector('[slot="footer"]').firstElementChild;

    afterEach(() => {
        card.remove();
    });

    it('sets consonant from the metadata of a consonant variant', async () => {
        await createCard();
        await hydrate(brandConciergeFragment(), card);
        expect(card.getAttribute('consonant')).to.equal('true');
        expect(card.hasAttribute('spectrum')).to.be.false;
        expect(footerCta().classList.contains('con-button')).to.be.true;
    });

    it('leaves a non-consonant variant without consonant or spectrum attributes', async () => {
        await createCard();
        await hydrate(ccdSliceFragment(), card);
        expect(card.hasAttribute('spectrum')).to.be.false;
        expect(card.hasAttribute('consonant')).to.be.false;
        expect(footerCta().classList.contains('spectrum-Button')).to.be.true;
    });

    it('renders SWC CTAs for spectrum="swc" on a consonant variant', async () => {
        await createCard({ spectrum: 'swc' });
        await hydrate(brandConciergeFragment(), card);
        expect(card.hasAttribute('consonant')).to.be.false;
        expect(card.getAttribute('spectrum')).to.equal('swc');
        expect(footerCta().tagName).to.equal('SP-BUTTON');
    });

    it('renders Spectrum CSS CTAs for spectrum="css" on a consonant variant', async () => {
        await createCard({ spectrum: 'css' });
        await hydrate(brandConciergeFragment(), card);
        expect(card.hasAttribute('consonant')).to.be.false;
        expect(footerCta().classList.contains('spectrum-Button')).to.be.true;
    });

    it('keeps an explicit consonant on a non-consonant variant', async () => {
        await createCard({ consonant: '' });
        await hydrate(ccdSliceFragment(), card);
        expect(card.getAttribute('consonant')).to.equal('');
        expect(card.hasAttribute('spectrum')).to.be.false;
        expect(footerCta().classList.contains('con-button')).to.be.true;
    });

    it('lets an explicit consonant win over spectrum', async () => {
        await createCard({ consonant: '', spectrum: 'swc' });
        await hydrate(brandConciergeFragment(), card);
        expect(footerCta().classList.contains('con-button')).to.be.true;
    });
});

describe('MerchCard promotionCode getter', () => {
    let card;

    beforeEach(async () => {
        await customElements.whenDefined('merch-card');
        card = document.createElement('merch-card');
        document.body.appendChild(card);
    });

    afterEach(() => {
        card.remove();
    });

    function addPriceChild(promotionCode) {
        const span = document.createElement('span', { is: 'inline-price' });
        span.setAttribute('is', 'inline-price');
        span.dataset.wcsOsi = 'abm';
        if (promotionCode !== undefined)
            span.dataset.promotionCode = promotionCode;
        card.appendChild(span);
    }

    it('returns contextPromotionCode when no descendant carries a promotion code', () => {
        card.contextPromotionCode = 'CTX_PROMO';
        expect(card.promotionCode).to.equal('CTX_PROMO');
    });

    it('ignores descendants with data-promotion-code="cancel-context" and falls back to contextPromotionCode', () => {
        card.contextPromotionCode = 'CTX_PROMO';
        addPriceChild('cancel-context');
        expect(card.promotionCode).to.equal('CTX_PROMO');
    });

    it('returns a descendant promotion code when present', () => {
        card.contextPromotionCode = 'CTX_PROMO';
        addPriceChild('CHILD_PROMO');
        expect(card.promotionCode).to.equal('CHILD_PROMO');
    });

    it('returns undefined when no descendant and no contextPromotionCode is set', () => {
        expect(card.promotionCode).to.be.undefined;
    });

    it('reads only the first entry of a bundle placeholder comma-separated code', () => {
        card.contextPromotionCode = 'CTX_PROMO';
        addPriceChild('promo1,');
        expect(card.promotionCode).to.equal('promo1');
    });

    it('falls back to contextPromotionCode when the bundle placeholder has no promo for its first OSI', () => {
        card.contextPromotionCode = 'CTX_PROMO';
        addPriceChild(',cancel-context');
        expect(card.promotionCode).to.equal('CTX_PROMO');
    });
});

describe('MerchCard fragment promo on prices via checkReady', () => {
    let card;

    beforeEach(async () => {
        await customElements.whenDefined('merch-card');
        card = document.createElement('merch-card');
        document.body.appendChild(card);
    });

    afterEach(() => {
        card.remove();
    });

    const buildPricesHtml = () =>
        '<p>' +
        '<span is="inline-price" data-template="price" data-wcs-osi="abm-promo" data-promotion-code="OWN_PROMO" id="own-promo-price"></span>' +
        '<span is="inline-price" data-template="price" data-wcs-osi="abm" id="plain-price"></span>' +
        '</p>';

    it('does not apply fragment promo to plain price when fragment has no promoCode', async () => {
        const fragment = {
            id: 'fr1-card',
            fields: {
                variant: 'plans',
                compatVersion: COMPAT_VERSION_GLOBAL_PROMO_CODE,
                cardTitle: 'Creative Cloud',
                prices: buildPricesHtml(),
            },
        };
        await hydrate(fragment, card);
        await card.checkReady();

        const ownPromoPrice = card.querySelector('#own-promo-price');
        const plainPrice = card.querySelector('#plain-price');

        expect(ownPromoPrice.options.promotionCode).to.equal('OWN_PROMO');
        expect(plainPrice.options.promotionCode).to.not.be.ok;
    });

    it('applies fragment promo to plain price while preserving own promo', async () => {
        const fragment = {
            id: 'fr2-card',
            fields: {
                variant: 'plans',
                compatVersion: COMPAT_VERSION_GLOBAL_PROMO_CODE,
                promoCode: 'CTX_PROMO',
                cardTitle: 'Creative Cloud',
                prices: buildPricesHtml(),
            },
        };
        await hydrate(fragment, card);
        await card.checkReady();

        const ownPromoPrice = card.querySelector('#own-promo-price');
        const plainPrice = card.querySelector('#plain-price');

        expect(ownPromoPrice.options.promotionCode).to.equal('OWN_PROMO');
        expect(plainPrice.options.promotionCode).to.equal('CTX_PROMO');
    });
});

describe('MerchCard data-promotion-code attribute', () => {
    let card;

    beforeEach(async () => {
        await customElements.whenDefined('merch-card');
        card = document.createElement('merch-card');
        document.body.appendChild(card);
    });

    afterEach(() => {
        card.remove();
    });

    it('sets data-promotion-code attribute when contextPromotionCode is assigned', () => {
        card.contextPromotionCode = 'SUMMER_PROMO';
        expect(card.getAttribute('data-promotion-code')).to.equal(
            'SUMMER_PROMO',
        );
    });

    it('does not have data-promotion-code attribute when contextPromotionCode is not set', () => {
        expect(card.hasAttribute('data-promotion-code')).to.be.false;
    });

    it('removes data-promotion-code attribute when contextPromotionCode is cleared', () => {
        card.contextPromotionCode = 'SUMMER_PROMO';
        card.contextPromotionCode = undefined;
        expect(card.hasAttribute('data-promotion-code')).to.be.false;
    });

    it('updates data-promotion-code attribute when contextPromotionCode changes at runtime', () => {
        card.contextPromotionCode = 'PROMO_A';
        card.contextPromotionCode = 'PROMO_B';
        expect(card.getAttribute('data-promotion-code')).to.equal('PROMO_B');
    });
});

describe('MerchCard data-card-osi attribute', () => {
    let card;

    beforeEach(async () => {
        await customElements.whenDefined('merch-card');
        card = document.createElement('merch-card');
        document.body.appendChild(card);
    });

    afterEach(() => {
        card.remove();
    });

    it('sets data-card-osi attribute when cardOsi is assigned', () => {
        card.cardOsi = 'CARD-OSI-123';
        expect(card.getAttribute('data-card-osi')).to.equal('CARD-OSI-123');
    });

    it('does not have data-card-osi attribute when cardOsi is not set', () => {
        expect(card.hasAttribute('data-card-osi')).to.be.false;
    });

    it('removes data-card-osi attribute when cardOsi is cleared', () => {
        card.cardOsi = 'CARD-OSI-123';
        card.cardOsi = undefined;
        expect(card.hasAttribute('data-card-osi')).to.be.false;
    });

    it('joins array values with comma when cardOsi is an array', () => {
        card.cardOsi = ['OSI-A', 'OSI-B'];
        expect(card.getAttribute('data-card-osi')).to.equal('OSI-A,OSI-B');
    });

    it('removes data-card-osi attribute when cardOsi is an empty array', () => {
        card.cardOsi = ['OSI-A'];
        card.cardOsi = [];
        expect(card.hasAttribute('data-card-osi')).to.be.false;
    });

    it('wires fields.osi to data-card-osi via hydrate()', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');
        const fragment = {
            id: 'card-osi-card',
            fields: {
                variant: 'ccd-slice',
                osi: 'CARD-OSI-789',
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.getAttribute('data-card-osi')).to.equal('CARD-OSI-789');
        litCard.remove();
    });

    it('wires array fields.osi to data-card-osi as comma-joined string via hydrate()', async () => {
        const litCard = document.createElement('merch-card');
        document.body.appendChild(litCard);
        await customElements.whenDefined('merch-card');
        const fragment = {
            id: 'card-osi-array-card',
            fields: {
                variant: 'ccd-slice',
                osi: ['OSI-A', 'OSI-B'],
                mnemonicIcon: [],
                mnemonicAlt: [],
                mnemonicLink: [],
            },
        };
        await hydrate(fragment, litCard);
        expect(litCard.getAttribute('data-card-osi')).to.equal('OSI-A,OSI-B');
        litCard.remove();
    });
});

describe('processDescription', async () => {
    let merchCard;
    let aemFragmentMapping;

    beforeEach(async () => {
        merchCard = mockMerchCard();
        aemFragmentMapping = {
            description: { tag: 'div', slot: 'body-xs' },
            promoText: { tag: 'p', slot: 'promo-text' },
            callout: { tag: 'div', slot: 'callout-content' },
        };
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should process regular links', async () => {
        const fields = {
            description: `Buy <a href="#" class="primary-link">Link Style</a>`,
        };

        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);
        expect(merchCard.innerHTML).to.equal(
            '<div slot="body-xs">Buy <a href="#" class="spectrum-Link spectrum-Link--primary">Link Style</a></div>',
        );
    });

    it('should process merch links', async () => {
        const fields = {
            description: `Buy <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);
        expect(merchCard.innerHTML).to.equal(
            '<div slot="body-xs">Buy <a data-wcs-osi="abm" class="spectrum-Link spectrum-Link--primary">Link Style</a><a data-wcs-osi="abm" class="spectrum-Link spectrum-Link--secondary">Link Style</a></div>',
        );
    });

    it('should process merch links when merchCard.consonant is true', async () => {
        const fields = {
            description: `Buy <a data-wcs-osi="abm" class="primary-link">Link Style</a><a data-wcs-osi="abm" class="secondary-link">Link Style</a>`,
        };
        merchCard.consonant = true;
        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);
        expect(merchCard.innerHTML).to.equal(
            '<div slot="body-xs">Buy <a is="checkout-link" data-checkout-workflow-step="email" data-quantity="1" data-wcs-osi="abm"><span style="pointer-events: none;">Link Style</span></a><a is="checkout-link" data-checkout-workflow-step="email" data-quantity="1" data-wcs-osi="abm"><span style="pointer-events: none;">Link Style</span></a></div>',
        );
    });

    it('should create spectrum css buttons by default (merchCard.spectrum=css)', async () => {
        const fields = {
            description: '<a data-wcs-osi="abm" class="accent">Click me</a>',
        };

        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);

        expect(merchCard.innerHTML).to.equal(
            '<div slot="body-xs"><button is="checkout-button" data-checkout-workflow-step="email" data-quantity="1" tabindex="0" data-wcs-osi="abm" class="spectrum-Button spectrum-Button--accent spectrum-Button--sizeM"><span style="pointer-events: none;" class="spectrum-Button-label">Click me</span></button></div>',
        );
    });

    it('should create spectrum swc buttons when merchCard.spectrum="swc"', async () => {
        const fields = {
            description: '<a data-wcs-osi="abm" class="accent">Click me</a>',
        };
        merchCard.spectrum = 'swc';
        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);

        expect(merchCard.innerHTML).to.equal(
            '<div slot="body-xs"><sp-button treatment="fill" variant="accent" tabindex="0" size="m" dir="ltr">Click me</sp-button></div>',
        );
    });

    it('should preserve primary-link and secondary-link on consonant cards', async () => {
        const fields = {
            description: `See <a href="#" class="primary-link">Primary</a> and <a href="#" class="secondary-link">Secondary</a>`,
        };
        merchCard.consonant = true;
        merchCard.spectrum = 'swc';

        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);

        expect(merchCard.querySelector('a.primary-link')).to.exist;
        expect(merchCard.querySelector('a.secondary-link')).to.exist;
        expect(merchCard.querySelector('sp-link')).to.be.null;
    });

    it('should process promo and callout', async () => {
        const fields = {
            promoText: `Save over 30% with an annual plan.`,
            description: `Description Text`,
            callout: `\u003Cp\u003EAI Assistant add-on available.\u003Cimg src=\"https://main--milo--adobecom.hlx.page/drafts/rosahu/info-icon.svg\" title=\"this is a dummy tooltip text\"\u003E\u003C/p\u003E`,
        };

        processDescription(fields, merchCard, aemFragmentMapping);
        updateLinksCSS(merchCard);
        expect(
            merchCard.querySelector('p[slot="promo-text"]')?.textContent,
        ).to.equal('Save over 30% with an annual plan.');
        expect(
            merchCard.querySelector('div[slot="callout-content"]')?.textContent,
        ).to.equal('AI Assistant add-on available.');
    });
});

describe('processAddon', async () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    it('should process addon', async () => {
        const fields = {
            addon: '<p><strong>Acrobat AI Assistant</strong></p><p>Add AI Assistant to your free Reader app for <span is="inline-price" data-template="price" data-wcs-osi="puf"></span></p><p>Add AI Assistant to your free Reader app for <span is="inline-price" data-template="price" data-wcs-osi="abm"></span></p><p>Add AI Assistant to your free Reader app for <span is="inline-price" data-template="price" data-wcs-osi="m2m"></span></p>',
        };
        processAddon(fields, merchCard, PLANS_AEM_FRAGMENT_MAPPING);
        let [puf, abm, m2m] = merchCard.querySelectorAll('p[data-plan-type]');
        expect(puf.getAttribute('data-plan-type')).to.equal('');
        expect(abm.getAttribute('data-plan-type')).to.equal('');
        expect(m2m.getAttribute('data-plan-type')).to.equal('');
        await delay(50);
        [puf, abm, m2m] = merchCard.querySelectorAll('p[data-plan-type]');
        expect(puf.getAttribute('data-plan-type')).to.equal('PUF');
        expect(abm.getAttribute('data-plan-type')).to.equal('ABM');
        expect(m2m.getAttribute('data-plan-type')).to.equal('M2M');
    });

    it('should fall back to settings addon when the field is not provided', () => {
        processAddon({}, merchCard, PLANS_AEM_FRAGMENT_MAPPING, {
            addon: '<p>Resolved settings addon</p>',
        });

        const addon = merchCard.querySelector('merch-addon');
        expect(addon).to.exist;
        expect(addon.innerHTML).to.equal('<p>Resolved settings addon</p>');
    });

    it('should prefer fragment addon over settings addon', () => {
        processAddon(
            { addon: '<p>Fragment addon</p>' },
            merchCard,
            PLANS_AEM_FRAGMENT_MAPPING,
            { addon: '<p>Settings addon</p>' },
        );

        const addon = merchCard.querySelector('merch-addon');
        expect(addon).to.exist;
        expect(addon.innerHTML).to.equal('<p>Fragment addon</p>');
    });

    it('should extract background from merch-addon wrapper and set it as attribute', () => {
        const gradient =
            'linear-gradient(211deg, rgb(245, 246, 253) 33.52%, rgb(248, 241, 248) 67.33%, rgb(249, 233, 237) 110.37%)';
        processAddon(
            {
                addon: `<merch-addon background="${gradient}"><p>Add Lightroom</p></merch-addon>`,
            },
            merchCard,
            PLANS_AEM_FRAGMENT_MAPPING,
        );

        const addon = merchCard.querySelector('merch-addon');
        expect(addon).to.exist;
        expect(addon.getAttribute('background')).to.equal(gradient);
        expect(addon.innerHTML).to.equal('<p>Add Lightroom</p>');
    });

    it('should not set background attribute when no wrapper is present', () => {
        processAddon(
            { addon: '<p>Add Lightroom</p>' },
            merchCard,
            PLANS_AEM_FRAGMENT_MAPPING,
        );

        const addon = merchCard.querySelector('merch-addon');
        expect(addon).to.exist;
        expect(addon.getAttribute('background')).to.be.null;
        expect(addon.innerHTML).to.equal('<p>Add Lightroom</p>');
    });
});

describe('getTruncatedTextData', () => {
    it('closes any open tags in truncated text', () => {
        // The function truncates in the middle of <b>World, then appends closing tags
        // The actual output might be: "<p>Hello <b>W</b>..."
        // (the ellipsis appears outside the <b> tag, then no closing </p> if "p" was the first leftover)
        const text = '<p>Hello <b>World</b> more text</p>';
        const limit = 10; // small to ensure truncation inside <b>World
        const [truncated] = getTruncatedTextData(text, limit);

        // You can simply check that it starts with `<p>Hello <b>` and ends with `</b>...`
        expect(truncated).to.equal('<p>Hello <b>W</b>...');
    });

    it('handles leftover <p> specifically by ignoring if first in openTags', () => {
        // If <p> is the first leftover tag, it gets removed, so the function
        // might produce something like "<p><span>He</span>..."
        const text = '<p><span>Hello world';
        const limit = 5;
        const [truncated] = getTruncatedTextData(text, limit);

        // Actual output might be "<p><span>He</span>..."
        expect(truncated).to.equal('<p><span>He</span>...');
    });

    it('handles slash near tag ends properly', () => {
        // If we truncate before capturing <img>, the function may skip it entirely
        // leading to something like "<div>Hello</div>..."
        const text = '<div>Hello <img src="test.jpg" /> world</div>';
        const limit = 8;
        const [truncated] = getTruncatedTextData(text, limit);

        // The actual output might be "<div>Hello</div>..."
        // because we never traverse far enough to keep the <img> or " world"
        expect(truncated).to.equal('<div>Hello</div>...');
    });

    it('handles null text values', () => {
        const text = null;
        const limit = 5;
        const [truncated] = getTruncatedTextData(text, limit);

        expect(truncated).to.equal('');
    });
});

describe('processBackgroundColor', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    it('should set background color when valid', () => {
        const fields = { backgroundColor: 'gray' };
        const allowedColors = { gray: '--spectrum-gray-50' };

        processBackgroundColor(fields, merchCard, allowedColors);

        expect(
            merchCard.style.getPropertyValue(
                '--merch-card-custom-background-color',
            ),
        ).to.equal('var(--spectrum-gray-50)');
        expect(merchCard.getAttribute('background-color')).to.equal('gray');
    });

    it('should not set color when invalid', () => {
        const fields = { backgroundColor: 'red' };
        const allowedColors = { gray: 'var(--spectrum-gray-50)' };

        processBackgroundColor(fields, merchCard, allowedColors);

        expect(
            merchCard.style.getPropertyValue(
                '--merch-card-custom-background-color',
            ),
        ).to.be.empty;
        expect(merchCard.hasAttribute('background-color')).to.be.false;
    });

    it('should handle allowedColors=null', () => {
        const fields = { backgroundColor: 'gray' };

        processBackgroundColor(fields, merchCard, null);

        expect(
            merchCard.style.getPropertyValue(
                '--merch-card-custom-background-color',
            ),
        ).to.be.empty;
    });

    it('should remove color when set to default', () => {
        merchCard.style.setProperty(
            '--merch-card-custom-background-color',
            'blue',
        );
        merchCard.setAttribute('background-color', 'gray');

        processBackgroundColor({ backgroundColor: 'default' }, merchCard, {});

        expect(
            merchCard.style.getPropertyValue(
                '--merch-card-custom-background-color',
            ),
        ).to.be.empty;
        expect(merchCard.hasAttribute('background-color')).to.be.false;
    });
});

describe('processBorderColor', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    it('should set border color when configured', () => {
        const fields = { borderColor: 'spectrum-gray-800' };
        const borderColorConfig = { attribute: 'border-color' };

        processBorderColor(fields, merchCard, {
            borderColor: borderColorConfig,
        });

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-border-color',
            ),
        ).to.equal('var(--spectrum-gray-800)');
    });

    it('should not set border color without config', () => {
        const fields = { borderColor: 'spectrum-gray-800' };

        processBorderColor(fields, merchCard, null);

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-border-color',
            ),
        ).to.be.empty;
    });

    it('should set transparent border color', () => {
        const fields = { borderColor: 'transparent' };
        const borderColorConfig = { attribute: 'border-color' };

        processBorderColor(fields, merchCard, borderColorConfig);

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-border-color',
            ),
        ).to.equal('transparent');
    });

    it('should clear a stale border color left over from a previous hydration', () => {
        merchCard.style.setProperty(
            '--consonant-merch-card-border-color',
            'var(--spectrum-blue-400)',
        );
        const borderColorConfig = { attribute: 'border-color' };

        processBorderColor({ borderColor: '' }, merchCard, {
            borderColor: borderColorConfig,
        });

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-border-color',
            ),
        ).to.be.empty;
    });
});

describe('processWhatsIncludedDividerColor', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    it('should read divider from merch-whats-included markup (spectrum token)', () => {
        const wi = document.createElement('merch-whats-included');
        wi.setAttribute(
            'whats-included-divider-color',
            'spectrum-yellow-300-plans',
        );
        merchCard.append(wi);

        processWhatsIncludedDividerColor(
            {},
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.equal('var(--spectrum-yellow-300-plans)');
        expect(merchCard.getAttribute('whats-included-divider-color')).to.equal(
            'spectrum-yellow-300-plans',
        );
    });

    it('should fall back to legacy whatsIncludedDividerColor field when markup has no attribute', () => {
        const fields = {
            whatsIncludedDividerColor: 'spectrum-yellow-300-plans',
        };

        processWhatsIncludedDividerColor(
            fields,
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.equal('var(--spectrum-yellow-300-plans)');
        expect(merchCard.getAttribute('whats-included-divider-color')).to.equal(
            'spectrum-yellow-300-plans',
        );
    });

    it('should prefer markup attribute over legacy fragment field', () => {
        const wi = document.createElement('merch-whats-included');
        wi.setAttribute(
            'whats-included-divider-color',
            'spectrum-green-900-plans',
        );
        merchCard.append(wi);

        processWhatsIncludedDividerColor(
            { whatsIncludedDividerColor: 'spectrum-yellow-300-plans' },
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(merchCard.getAttribute('whats-included-divider-color')).to.equal(
            'spectrum-green-900-plans',
        );
    });

    it('should not set divider color without mapping config', () => {
        const fields = {
            whatsIncludedDividerColor: 'spectrum-yellow-300-plans',
        };

        processWhatsIncludedDividerColor(
            fields,
            merchCard,
            PLANS_AEM_FRAGMENT_MAPPING,
        );

        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.be.empty;
    });

    it('should clear divider when field is Default', () => {
        merchCard.setAttribute(
            'whats-included-divider-color',
            'spectrum-yellow-300-plans',
        );
        merchCard.style.setProperty(
            '--consonant-merch-card-whats-included-divider-color',
            '#ffd947',
        );

        processWhatsIncludedDividerColor(
            { whatsIncludedDividerColor: 'Default' },
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(merchCard.hasAttribute('whats-included-divider-color')).to.be
            .false;
        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.be.empty;
    });

    it('should set transparent divider via CSS variable only', () => {
        processWhatsIncludedDividerColor(
            { whatsIncludedDividerColor: 'transparent' },
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(merchCard.hasAttribute('whats-included-divider-color')).to.be
            .false;
        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.equal('transparent');
    });

    it('should treat gradient token as attribute styling (gradient- prefix)', () => {
        const mappingWithSpecialValues = {
            ...MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
            whatsIncludedDividerColor: {
                attribute: 'whats-included-divider-color',
                specialValues: {
                    'gradient-purple-blue':
                        'linear-gradient(135deg, #9256dc, #1473e6)',
                },
            },
        };

        processWhatsIncludedDividerColor(
            {
                whatsIncludedDividerColor:
                    'linear-gradient(135deg, #9256dc, #1473e6)',
            },
            merchCard,
            mappingWithSpecialValues,
        );

        expect(merchCard.getAttribute('whats-included-divider-color')).to.equal(
            'gradient-purple-blue',
        );
        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.be.empty;
    });

    it('should set generic divider via CSS variable', () => {
        processWhatsIncludedDividerColor(
            { whatsIncludedDividerColor: 'spectrum-gray-800' },
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(merchCard.hasAttribute('whats-included-divider-color')).to.be
            .false;
        expect(
            merchCard.style.getPropertyValue(
                '--consonant-merch-card-whats-included-divider-color',
            ),
        ).to.equal('var(--spectrum-gray-800)');
    });

    it('should read divider from merch-whats-included inside footer-rows slot', () => {
        const footer = document.createElement('div');
        footer.setAttribute('slot', 'footer-rows');
        const wi = document.createElement('merch-whats-included');
        wi.setAttribute(
            'whats-included-divider-color',
            'spectrum-red-700-plans',
        );
        footer.append(wi);
        merchCard.append(footer);

        processWhatsIncludedDividerColor(
            {},
            merchCard,
            MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        );

        expect(merchCard.getAttribute('whats-included-divider-color')).to.equal(
            'spectrum-red-700-plans',
        );
    });
});

describe('processTrialBadge', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('should not append trial badge if mapping.trialBadge is undefined', () => {
        const fields = { trialBadge: 'Test Badge', variant: 'fries' };
        const mapping = {};
        processTrialBadge(fields, merchCard, mapping);
        expect(merchCard.querySelector('merch-badge')).to.be.null;
    });

    it('should not append trial badge if fields.trialBadge is undefined', () => {
        const fields = { variant: 'fries' };
        const mapping = { trialBadge: { tag: 'div', slot: 'trial-badge' } };
        processTrialBadge(fields, merchCard, mapping);
        expect(merchCard.querySelector('merch-badge')).to.be.null;
    });

    it('should use fields.variant for the merch-badge variant attribute', async () => {
        const fields = {
            trialBadge: 'Another Badge',
            variant: 'another-variant',
        };
        const mapping = { trialBadge: { tag: 'div', slot: 'trial-badge' } };
        processTrialBadge(fields, merchCard, mapping);
        const badge = merchCard.querySelector(
            'div[slot="trial-badge"] merch-badge',
        );
        expect(badge).to.exist;
        await delay(50);
        expect(badge.getAttribute('variant')).to.equal('another-variant');
    });
});

describe('processBadge', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('preserves the black Pro frame while projecting a badge into the eyebrow row', () => {
        const fields = {
            variant: 'pro',
            badge: 'Leftover',
            borderColor: 'black',
        };
        processBadge(fields, merchCard, PRO_AEM_FRAGMENT_MAPPING);
        expect(merchCard.getAttribute('border-color')).to.equal('black');
        expect(merchCard.getAttribute('badge-text')).to.be.null;
        expect(
            merchCard.querySelector('[slot="badge"] merch-badge').textContent,
        ).to.equal('Leftover');
    });

    it('keeps the Pro frame independent of the selected badge color', () => {
        const fields = {
            variant: 'pro',
            badge: 'Leftover',
            badgeBackgroundColor: 'spectrum-red-700-plans',
        };
        processBadge(fields, merchCard, PRO_AEM_FRAGMENT_MAPPING);
        const defaultBorder = merchCard.getAttribute('border-color');
        expect(defaultBorder).to.not.equal('spectrum-red-700-plans');
        expect(
            merchCard
                .querySelector('[slot="badge"] merch-badge')
                .getAttribute('background-color'),
        ).to.equal('spectrum-red-700-plans');

        const defaultCard = mockMerchCard();
        processBadge(
            { variant: 'pro', badge: 'Leftover' },
            defaultCard,
            PRO_AEM_FRAGMENT_MAPPING,
        );
        expect(defaultCard.getAttribute('border-color')).to.equal(
            defaultBorder,
        );
        expect(defaultCard.getAttribute('badge-text')).to.be.null;
    });

    it('keeps badge-driven border-color on a badge-displaying legacy variant with no borderColor', () => {
        const mapping = { badge: { tag: 'div' } };
        expect(mapping.badge?.slot).to.not.be.ok;
        const fields = {
            variant: 'catalog',
            badge: 'New',
            badgeBackgroundColor: 'spectrum-red-700-plans',
        };
        processBadge(fields, merchCard, mapping);
        expect(merchCard.getAttribute('border-color')).to.equal(
            'spectrum-red-700-plans',
        );
        expect(merchCard.getAttribute('badge-text')).to.equal('New');
    });

    it('should not append a badge when text is empty on full-pricing-express', () => {
        const fields = { badge: '', variant: 'full-pricing-express' };
        processBadge(
            fields,
            merchCard,
            FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelector('[slot="badge"]')).to.be.null;
    });

    it('should not honor a stray mapping.badge.alwaysRender flag', () => {
        const fields = { badge: '', variant: 'full-pricing-express' };
        const mapping = {
            ...FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
            badge: {
                ...FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING.badge,
                alwaysRender: true,
            },
        };
        processBadge(fields, merchCard, mapping);
        expect(merchCard.querySelector('[slot="badge"]')).to.be.null;
    });

    it('should not append a badge when text is empty on simplified-pricing-express', () => {
        const fields = { badge: '', variant: 'simplified-pricing-express' };
        processBadge(
            fields,
            merchCard,
            SIMPLIFIED_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelector('[slot="badge"]')).to.be.null;
    });

    it('should not double-wrap when badge already contains merch-badge markup', () => {
        const fields = {
            badge: '<merch-badge variant="full-pricing-express">Sale</merch-badge>',
            variant: 'full-pricing-express',
        };
        processBadge(
            fields,
            merchCard,
            FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelectorAll('merch-badge').length).to.equal(1);
    });

    it('should not append a legacy merch-badge tag that has no text or price content', () => {
        const fields = {
            badge: '<merch-badge variant="full-pricing-express" background-color="spectrum-blue-400" border-color="spectrum-blue-400"></merch-badge>',
            variant: 'full-pricing-express',
        };
        processBadge(
            fields,
            merchCard,
            FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelector('[slot="badge"]')).to.be.null;
    });

    it('should still append a legacy merch-badge tag that only wraps an inline price', () => {
        const fields = {
            badge: '<merch-badge variant="full-pricing-express"><span is="inline-price">$9.99</span></merch-badge>',
            variant: 'full-pricing-express',
        };
        processBadge(
            fields,
            merchCard,
            FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelector('[slot="badge"] merch-badge')).to.exist;
    });

    it('wraps plain compare-chart-column badge text into the badge slot', () => {
        const fields = {
            badge: 'Save 10%',
            badgeBackgroundColor: 'spectrum-green-900-plans',
            variant: 'compare-chart-column',
        };
        processBadge(
            fields,
            merchCard,
            COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        );
        const badge = merchCard.querySelector('[slot="badge"] merch-badge');
        expect(badge).to.exist;
        expect(badge.getAttribute('background-color')).to.equal(
            'spectrum-green-900-plans',
        );
        expect(badge.textContent).to.equal('Save 10%');
    });

    it('falls back to the compare-chart-column default badge color', () => {
        const fields = { badge: 'Save 10%', variant: 'compare-chart-column' };
        processBadge(
            fields,
            merchCard,
            COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        );
        const badge = merchCard.querySelector('[slot="badge"] merch-badge');
        expect(badge.getAttribute('background-color')).to.equal(
            COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING.badge.default,
        );
    });
});

describe('merch-badge rendering', () => {
    it('keeps its text when cloned, as mas-compare-chart clones header slots', async () => {
        const host = document.createElement('div');
        host.innerHTML =
            '<merch-badge background-color="spectrum-green-900-plans">Save 10%</merch-badge>';
        document.body.append(host);
        const badge = host.querySelector('merch-badge');
        await badge.updateComplete;

        const clone = badge.cloneNode(true);
        document.body.append(clone);
        await clone.updateComplete;

        const assigned = clone.shadowRoot
            .querySelector('.badge slot')
            .assignedNodes()
            .map((node) => node.textContent)
            .join('')
            .trim();
        expect(assigned).to.equal('Save 10%');

        host.remove();
        clone.remove();
    });
});

describe('splitParagraphListItems', () => {
    const run = (html) => {
        const root = document.createElement('div');
        root.innerHTML = html;
        splitParagraphListItems(root);
        return root.innerHTML;
    };

    it('splits paragraphs into sibling list items', () => {
        expect(
            run('<ul><li>Keep</li><li><p>A</p><p>B</p></li><li>End</li></ul>'),
        ).to.equal('<ul><li>Keep</li><li>A</li><li>B</li><li>End</li></ul>');
    });

    it('turns empty paragraphs into empty list items', () => {
        expect(run('<ul><li><p>A</p><p></p><p>B</p></li></ul>')).to.equal(
            '<ul><li>A</li><li></li><li>B</li></ul>',
        );
    });

    it('preserves inline markup and list attributes', () => {
        expect(
            run(
                '<ul><li class="x"><p>Go <a href="#x">link</a> <strong>b</strong></p><p><em>i</em></p></li></ul>',
            ),
        ).to.equal(
            '<ul><li class="x">Go <a href="#x">link</a> <strong>b</strong></li><li class="x"><em>i</em></li></ul>',
        );
    });

    it('leaves plain, mixed and nested items unchanged', () => {
        const html =
            '<ul><li>A</li><li>Text <p>A</p></li><li><p>A</p><span>x</span></li><li><p>A</p><ul><li>n</li></ul></li></ul>';
        expect(run(html)).to.equal(html);
    });

    it('is idempotent and tolerates a missing root', () => {
        const root = document.createElement('div');
        root.innerHTML = '<ul><li><p>A</p><p>B</p></li></ul>';
        splitParagraphListItems(root);
        const once = root.innerHTML;
        splitParagraphListItems(root);
        expect(root.innerHTML).to.equal(once);
        expect(() => splitParagraphListItems(null)).to.not.throw();
    });

    it('splits whatsIncluded but not description in processDescription', () => {
        const markup = '<ul><li><p>A</p><p>B</p></li></ul>';
        const card = document.createElement('div');
        processDescription(
            { whatsIncluded: markup, description: markup },
            card,
            PLANS_AEM_FRAGMENT_MAPPING,
            {},
        );
        expect(
            card.querySelector('[slot="whats-included"]').innerHTML,
        ).to.equal('<ul><li>A</li><li>B</li></ul>');
        expect(card.querySelector('[slot="body-xs"]').innerHTML).to.equal(
            markup,
        );
    });
});

describe('appendSlot', () => {
    let el;

    beforeEach(() => {
        el = document.createElement('div');
    });

    it('should append element with content when field exists', () => {
        const fieldName = 'testField';
        const fields = { testField: 'Test Content' };
        const mapping = { testField: { tag: 'p', slot: 'test-slot' } };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.tagName).to.equal('P');
        expect(appended.textContent).to.equal('Test Content');
    });

    it('should not append element when field does not exist', () => {
        const fieldName = 'missingField';
        const fields = { otherField: 'Test Content' };
        const mapping = { missingField: { tag: 'p', slot: 'test-slot' } };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.not.exist;
    });

    it('should truncate content when maxCount is specified and content exceeds limit', () => {
        const fieldName = 'longField';
        const longText = 'This is a very long text that should be truncated';
        const fields = { longField: longText };
        const mapping = {
            longField: { tag: 'p', slot: 'test-slot', maxCount: 10 },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent).to.equal('This is...');
        expect(appended.getAttribute('title')).to.equal(longText);
    });

    it('should not truncate content when maxCount is specified but content is within limit', () => {
        const fieldName = 'shortField';
        const shortText = 'Short text';
        const fields = { shortField: shortText };
        const mapping = {
            shortField: { tag: 'p', slot: 'test-slot', maxCount: 20 },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent).to.equal(shortText);
        expect(appended.getAttribute('title')).to.be.null;
    });

    it('should respect withSuffix=false when truncating', () => {
        const fieldName = 'longField';
        const longText =
            'This is a very long text that should be truncated without ellipsis';
        const fields = { longField: longText };
        const mapping = {
            longField: {
                tag: 'p',
                slot: 'test-slot',
                maxCount: 10,
                withSuffix: false,
            },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent).to.equal('This is a');
        expect(appended.textContent).to.not.include('...');
        expect(appended.getAttribute('title')).to.equal(longText);
    });

    it('should handle HTML content when truncating', () => {
        const fieldName = 'htmlField';
        const htmlText =
            '<strong>This</strong> is a <em>formatted</em> text that should be truncated';
        const fields = { htmlField: htmlText };
        const mapping = {
            htmlField: { tag: 'p', slot: 'test-slot', maxCount: 15 },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent.length).to.be.lessThan(htmlText.length);
        expect(appended.getAttribute('title')).to.not.be.null;
    });

    it('should not attempt truncation on non-string content', () => {
        const fieldName = 'objectField';
        const objectContent = { key: 'value' };
        const fields = { objectField: objectContent };
        const mapping = {
            objectField: { tag: 'p', slot: 'test-slot', maxCount: 10 },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent).to.equal(objectContent.toString());
    });

    it('should break at word boundaries when truncating', () => {
        const fieldName = 'textField';
        const text = 'This is a sentence with multiple words';
        const fields = { textField: text };
        const mapping = {
            textField: { tag: 'p', slot: 'test-slot', maxCount: 12 },
        };

        appendSlot(fieldName, fields, el, mapping);

        const appended = el.querySelector('[slot="test-slot"]');
        expect(appended).to.exist;
        expect(appended.textContent).to.equal('This is a...');
    });
});

describe('processImage (marquee)', () => {
    it('slots stored image markup into a <picture slot="image">', () => {
        const el = document.createElement('div');
        const fields = {
            image: '<source srcset="x?width=750"><img src="x?width=750">',
        };

        processImage(fields, el, MARQUEE_AEM_FRAGMENT_MAPPING);

        const picture = el.querySelector('picture[slot="image"]');
        expect(picture).to.exist;
        expect(picture.querySelector('img')).to.exist;
    });

    it('does not slot anything when the image field is empty', () => {
        const el = document.createElement('div');

        processImage({ image: '' }, el, MARQUEE_AEM_FRAGMENT_MAPPING);

        expect(el.querySelector('[slot="image"]')).to.not.exist;
    });

    it('does not append anything for variants where image has no mapping.slot', () => {
        const el = document.createElement('div');
        const fields = {
            image: '<img src="x?width=750">',
        };

        processImage(fields, el, { image: true });

        expect(el.children).to.have.lengthOf(0);
    });

    it('strips markup outside the picture/source/img allow-list from a tampered image field', () => {
        const el = document.createElement('div');
        const fields = {
            image: '<img src="x?width=750" data-evil="1"><script>1+1</script>',
        };

        processImage(fields, el, MARQUEE_AEM_FRAGMENT_MAPPING);

        const picture = el.querySelector('picture[slot="image"]');
        expect(picture.querySelector('script')).to.not.exist;
        expect(picture.querySelector('img').hasAttribute('data-evil')).to.be
            .false;
    });
});

describe('hydrate (marquee callout)', () => {
    let merchCard;

    beforeEach(() => {
        merchCard = mockMerchCard();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('marquee callout maps into div[slot="callout-content"]', async () => {
        processDescription(
            { callout: '<p>Limited-time offer</p>' },
            merchCard,
            MARQUEE_AEM_FRAGMENT_MAPPING,
        );
        const callout = merchCard.querySelector('div[slot="callout-content"]');
        expect(callout).to.exist;
        expect(callout.textContent.trim()).to.equal('Limited-time offer');
        const keys = Object.keys(MARQUEE_AEM_FRAGMENT_MAPPING);
        expect(keys.indexOf('callout')).to.equal(
            keys.indexOf('shortDescription') + 1,
        );
    });

    it('marquee with empty callout renders no callout-content slot', async () => {
        processDescription(
            { callout: '' },
            merchCard,
            MARQUEE_AEM_FRAGMENT_MAPPING,
        );
        expect(merchCard.querySelector('[slot="callout-content"]')).to.be.null;
    });
});

describe('processBackgrounds (marquee)', () => {
    it('slots stored backgrounds markup into a <picture slot="backgrounds">', () => {
        const el = document.createElement('div');
        const fields = {
            backgrounds:
                '<source srcset="x?width=2000" media="(min-width: 1200px)"><img src="x?width=750">',
        };

        processBackgrounds(fields, el, MARQUEE_AEM_FRAGMENT_MAPPING);

        const picture = el.querySelector('picture[slot="backgrounds"]');
        expect(picture).to.exist;
        expect(picture.querySelector('source')).to.exist;
        expect(picture.querySelector('img')).to.exist;
    });

    it('does not slot anything when the backgrounds field is empty', () => {
        const el = document.createElement('div');

        processBackgrounds(
            { backgrounds: '' },
            el,
            MARQUEE_AEM_FRAGMENT_MAPPING,
        );

        expect(el.querySelector('[slot="backgrounds"]')).to.not.exist;
    });

    it('does not slot anything for variants where backgrounds is a boolean flag', () => {
        const el = document.createElement('div');
        const fields = {
            backgrounds: '<img src="x?width=750">',
        };

        processBackgrounds(fields, el, { backgrounds: true });

        expect(el.querySelector('picture')).to.not.exist;
    });

    it('strips markup outside the picture/source/img allow-list from a tampered backgrounds field', () => {
        const el = document.createElement('div');
        const fields = {
            backgrounds:
                '<source srcset="x?width=2000" media="(min-width: 1200px)" data-evil="1"><img src="x?width=750"><script>1+1</script>',
        };

        processBackgrounds(fields, el, MARQUEE_AEM_FRAGMENT_MAPPING);

        const picture = el.querySelector('picture[slot="backgrounds"]');
        expect(picture.querySelector('script')).to.not.exist;
        expect(picture.querySelector('source').hasAttribute('data-evil')).to.be
            .false;
    });
});
