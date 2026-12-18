import { expect } from '@esm-bundle/chai';
import '../src/mas.js';
import { hydrate } from '../src/hydrate.js';
import { mockFetch } from './mocks/fetch.js';
import { withWcs } from './mocks/wcs.js';

const policyText =
    'Fee applies up to half your remaining annual commitment if you cancel after 14 days.';
const tooltipText =
    "If you cancel after 14 days, your service will only continue until the end of that month's billing period.";
const policyHTML = `<p>${policyText} <span class="icon-button" tabindex="0" role="button" data-tooltip="${tooltipText}"></span></p>`;
const priceHTML =
    '<span is="inline-price" data-template="price" data-wcs-osi="abm"></span>';

describe('Mini and Try/Buy legal disclosures', () => {
    const cards = [];
    let service;

    before(async () => {
        await mockFetch(withWcs);
        service = document.createElement('mas-commerce-service');
        service.dataset.masFfDefaults = 'on';
        document.head.append(service);
        service.providers.price((element, options) => {
            options.country = 'US';
            options.language = 'en';
            options.lang = 'en';
        });
    });

    afterEach(() => {
        for (const card of cards) card.remove();
        cards.length = 0;
    });

    after(() => service.remove());

    async function renderCard({
        settings = {},
        priceLiterals = {},
        fields = {},
    } = {}) {
        const card = document.createElement('merch-card');
        cards.push(card);
        document.body.append(card);
        await card.updateComplete;
        await hydrate(
            {
                id: card.id,
                fields: {
                    variant: 'mini',
                    cardTitle: 'Test Mini',
                    prices: priceHTML,
                    ...fields,
                },
                settings,
                priceLiterals: {
                    planTypeLabel: 'Annual, billed monthly',
                    'cancellationPolicy-abm': policyHTML,
                    ...priceLiterals,
                },
            },
            card,
        );
        await card.updateComplete;
        await card.variantLayout.postCardUpdateHook();
        await card.checkReady();
        return card;
    }

    it('uses one legal slot for the cancellation policy and existing Mini legal content', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
        });
        const legal = card.querySelectorAll('[data-template="legal"]');
        expect(legal).to.have.length(1);
        expect(legal[0].slot).to.equal('legal');
        expect(
            legal[0]
                .querySelector('.price-cancellation-policy')
                .textContent.trim(),
        ).to.equal(policyText);
        expect(card.planTypeText).to.equal('Annual, billed monthly');
    });

    for (const variant of ['mini', 'ah-try-buy-widget']) {
        describe(variant, () => {
            it('returns the visible cancellation message through cancellationPolicyShort', async () => {
                const card = await renderCard({
                    fields: { variant },
                    settings: { displayCancellationPolicy: true },
                });
                expect(card.cancellationPolicyShort).to.equal(policyText);
            });

            it('returns the tooltip message through cancellationPolicyFull', async () => {
                const card = await renderCard({
                    fields: { variant },
                    settings: { displayCancellationPolicy: true },
                });
                expect(card.cancellationPolicyFull).to.equal(tooltipText);
            });

            it('leaves cancellationPolicyFull undefined when the policy has no tooltip', async () => {
                const card = await renderCard({
                    fields: { variant },
                    settings: { displayCancellationPolicy: true },
                    priceLiterals: {
                        'cancellationPolicy-abm': `<p>${policyText}</p>`,
                    },
                });
                expect(card.cancellationPolicyShort).to.equal(policyText);
                expect(card.cancellationPolicyFull).to.be.undefined;
            });
        });
    }

    it('leaves the Try/Buy cancellation getters undefined when cancellation policy is disabled', async () => {
        const card = await renderCard({
            fields: { variant: 'ah-try-buy-widget' },
        });
        expect(card.cancellationPolicyShort).to.be.undefined;
        expect(card.cancellationPolicyFull).to.be.undefined;
    });

    it('keeps the original Mini legal when cancellation policy is disabled', async () => {
        const card = await renderCard();
        expect(card.querySelectorAll('[data-template="legal"]')).to.have.length(
            1,
        );
        expect(card.cancellationPolicyShort).to.be.undefined;
        expect(card.cancellationPolicyFull).to.be.undefined;
        expect(card.planTypeText).to.equal('Annual, billed monthly');
    });

    for (const missingPolicy of [undefined, '', '   ']) {
        it(`preserves the plan and authored price copy when policy is ${JSON.stringify(missingPolicy)}`, async () => {
            const card = await renderCard({
                settings: { displayCancellationPolicy: true },
                priceLiterals: { 'cancellationPolicy-abm': missingPolicy },
                fields: { prices: `${priceHTML} Authored terms` },
            });
            expect(
                card.querySelectorAll('[data-template="legal"]'),
            ).to.have.length(1);
            expect(card.textContent).to.include('Authored terms');
            expect(card.planTypeText).to.equal('Annual, billed monthly');
            expect(card.cancellationPolicyShort).to.be.undefined;
            expect(card.cancellationPolicyFull).to.be.undefined;
        });
    }

    it('uses the promotional offer for the combined legal when the regular price comes first', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
            fields: {
                prices: `${priceHTML}<span is="inline-price" data-template="price" data-wcs-osi="puf" data-promotion-code="PROMO"></span>`,
            },
            priceLiterals: {
                'cancellationPolicy-puf':
                    'No refund if you cancel after 14 days.',
            },
        });
        const legal = card.querySelector('[slot="legal"]');
        expect(legal.dataset.wcsOsi).to.equal('puf');
        expect(legal.dataset.promotionCode).to.equal('PROMO');
        expect(card.cancellationPolicyShort).to.equal(
            'No refund if you cancel after 14 days.',
        );
    });

    it('updates the same card when the cancellation toggle changes', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
        });
        await hydrate(
            {
                id: card.id,
                fields: { variant: 'mini', prices: priceHTML },
                settings: {
                    displayCancellationPolicy: false,
                    displayPlanType: true,
                },
            },
            card,
        );
        await card.updateComplete;
        await card.variantLayout.postCardUpdateHook();
        await card.checkReady();
        expect(card.querySelectorAll('[data-template="legal"]')).to.have.length(
            1,
        );
        expect(card.querySelector('.price-cancellation-policy')).not.to.exist;
        expect(card.cancellationPolicyShort).to.be.undefined;
        expect(card.cancellationPolicyFull).to.be.undefined;
        expect(card.planTypeText).to.equal('Annual, billed monthly');
    });
});
