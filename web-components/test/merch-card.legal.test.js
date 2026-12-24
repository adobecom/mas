import { expect } from '@esm-bundle/chai';
import Sinon from 'sinon';
import '../src/mas.js';
import { hydrate, processPrices } from '../src/hydrate.js';
import { MINI_AEM_FRAGMENT_MAPPING } from '../src/variants/mini.js';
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
            options.country =
                element.closest('merch-card')?.dataset.country ?? 'US';
            options.language = options.country === 'FR' ? 'fr' : 'en';
            options.lang = options.language;
        });
    });

    afterEach(() => {
        Sinon.restore();
        for (const card of cards) card.remove();
        cards.length = 0;
    });

    after(() => service.remove());

    async function renderCard({
        settings = {},
        priceLiterals = {},
        fields = {},
        country = 'US',
    } = {}) {
        const card = document.createElement('merch-card');
        card.dataset.country = country;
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
        await card.checkReady();
        return card;
    }

    for (const displayPlanType of [undefined, true, false]) {
        it(`configures the slotted policy before connection with displayPlanType ${displayPlanType}`, () => {
            const card = document.createElement('div');
            card.settings = {
                displayCancellationPolicy: true,
                displayPlanType,
            };
            let planTypeAtAppend;
            const append = card.append.bind(card);
            Sinon.stub(card, 'append').callsFake((element) => {
                if (element.slot === 'legal') {
                    planTypeAtAppend = element.dataset.displayPlanType;
                }
                append(element);
            });
            processPrices(
                { prices: priceHTML },
                card,
                MINI_AEM_FRAGMENT_MAPPING,
            );
            expect(planTypeAtAppend).to.equal(String(displayPlanType ?? true));
        });
    }

    it('does not reattach the connected cancellation policy', async () => {
        const append = Sinon.spy(Node.prototype, 'appendChild');
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
        });
        const legal = card.querySelector('[slot="legal"]');
        expect(
            append.getCalls().filter((call) => call.args[0] === legal),
        ).to.have.length(0);
    });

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

    it('renders the Mini plan type above the cancellation policy', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
        });
        const plan = card.querySelector('.price-plan-type');
        const policy = card.querySelector('.price-cancellation-policy');
        expect(plan.getBoundingClientRect().bottom).to.be.at.most(
            policy.getBoundingClientRect().top,
        );
        expect(plan.getBoundingClientRect().left).to.equal(
            policy.getBoundingClientRect().left,
        );
    });

    it('keeps Mini cancellation policy in its dedicated slot when an authored legal token exists', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: true },
            fields: {
                prices: `${priceHTML}<span is="inline-price" data-template="legal" data-wcs-osi="abm" data-display-tax="false" data-display-per-unit="false"></span>`,
            },
        });
        const policy = card.querySelector('.price-cancellation-policy');
        const plan = card.querySelector('.price-plan-type:not(.disabled)');
        expect(policy.closest('[slot]').slot).to.equal('legal');
        expect(plan.getBoundingClientRect().bottom).to.be.at.most(
            policy.getBoundingClientRect().top,
        );
    });

    for (const country of ['US', 'FR']) {
        for (const displayPlanType of [true, false]) {
            it(`keeps Mini legal directly below prices in ${country} with displayPlanType ${displayPlanType}`, async () => {
                const card = await renderCard({
                    country,
                    settings: {
                        displayCancellationPolicy: true,
                        displayPlanType,
                    },
                });
                expect(
                    card.querySelector('[slot="legal"]').getBoundingClientRect()
                        .top,
                ).to.equal(
                    card
                        .querySelector('[slot="prices"]')
                        .getBoundingClientRect().bottom,
                );
            });
        }
    }

    it('keeps Mini tax and plan labels together above the cancellation policy', async () => {
        const card = await renderCard({
            country: 'FR',
            settings: { displayCancellationPolicy: true },
            priceLiterals: { taxExclusiveLabel: 'Hors taxes' },
        });
        const tax = card.querySelector('[slot="legal"] .price-tax-inclusivity');
        const plan = card.querySelector('.price-plan-type');
        const policy = card.querySelector('.price-cancellation-policy');
        expect(tax.textContent).to.include('Hors taxes');
        expect(tax.getBoundingClientRect().top).to.equal(
            plan.getBoundingClientRect().top,
        );
        expect(plan.getBoundingClientRect().left).to.be.greaterThan(
            tax.getBoundingClientRect().right,
        );
        expect(tax.getBoundingClientRect().left).to.equal(
            policy.getBoundingClientRect().left,
        );
        expect(plan.getBoundingClientRect().bottom).to.be.at.most(
            policy.getBoundingClientRect().top,
        );
    });

    for (const [property, expected] of [
        ['taxText', 'Hors taxes.'],
        ['unitText', 'par licence'],
    ]) {
        it(`preserves Mini ${property} when cancellation policy is enabled`, async () => {
            const card = await renderCard({
                country: 'FR',
                settings: { displayCancellationPolicy: true },
                priceLiterals: {
                    taxExclusiveLabel: 'Hors taxes',
                    perUnitLabel: 'par licence',
                },
                fields: {
                    prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm" data-display-tax="true" data-display-per-unit="true"></span>',
                },
            });
            expect(card[property]).to.equal(expected);
        });
    }

    it('keeps Mini authored price copy when cancellation policy is disabled on the card', async () => {
        const card = await renderCard({
            settings: { displayCancellationPolicy: false },
            fields: {
                prices: `${priceHTML}<em>Authored terms</em><span is="inline-price" data-template="legal" data-wcs-osi="abm" data-display-cancellation-policy="true"></span>`,
            },
        });
        expect(card.cancellationPolicyShort).to.equal(policyText);
        expect(card.textContent).to.include('Authored terms');
    });

    for (const variant of ['mini', 'ah-try-buy-widget']) {
        describe(variant, () => {
            it('hides authored price copy when cancellation policy is available', async () => {
                const card = await renderCard({
                    fields: {
                        variant,
                        prices: `${priceHTML}<em>Authored terms</em>`,
                    },
                    settings: { displayCancellationPolicy: true },
                });
                expect(card.textContent).not.to.include('Authored terms');
                expect(card.cancellationPolicyShort).to.equal(policyText);
            });

            it('hides authored price copy when an authored legal token already exists', async () => {
                const card = await renderCard({
                    fields: {
                        variant,
                        prices: `${priceHTML}<em>Authored terms</em><span is="inline-price" data-template="legal" data-wcs-osi="abm"></span>`,
                    },
                    settings: { displayCancellationPolicy: true },
                });
                expect(card.textContent).not.to.include('Authored terms');
            });

            it('restores authored price copy when cancellation policy stops rendering', async () => {
                const card = await renderCard({
                    fields: {
                        variant,
                        prices: `${priceHTML}<em>Authored terms</em>`,
                    },
                    settings: { displayCancellationPolicy: true },
                });
                const legal = card.querySelector(
                    '[data-display-cancellation-policy="true"]',
                );
                for (const enabled of [false, true, false]) {
                    legal.dataset.displayCancellationPolicy = String(enabled);
                    await legal.onceSettled();
                    expect(
                        card.textContent.includes('Authored terms'),
                    ).to.equal(!enabled);
                }
            });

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

            it('finds the cancellation policy after an earlier legal token', async () => {
                const card = await renderCard({
                    fields: {
                        variant,
                        cardTitle:
                            '<span is="inline-price" data-template="legal" data-wcs-osi="abm" data-display-plan-type="true"></span>',
                    },
                    settings: { displayCancellationPolicy: true },
                });
                expect(
                    card
                        .querySelector('[data-template="legal"]')
                        .querySelector('.price-cancellation-policy'),
                ).not.to.exist;
                expect(card.cancellationPolicyShort).to.equal(policyText);
                expect(card.cancellationPolicyFull).to.equal(tooltipText);
            });

            for (const tooltip of ['', '   ', `  ${tooltipText}  `]) {
                it(`normalizes the ${JSON.stringify(tooltip)} tooltip`, async () => {
                    const card = await renderCard({
                        fields: { variant },
                        settings: { displayCancellationPolicy: true },
                    });
                    card.querySelector(
                        '.price-cancellation-policy [data-tooltip]',
                    ).dataset.tooltip = tooltip;
                    expect(card.cancellationPolicyFull).to.equal(
                        tooltip.trim() || undefined,
                    );
                });
            }
        });
    }

    for (const variant of ['plans', 'catalog']) {
        it(`does not expose cancellation getters on ${variant}`, async () => {
            const card = await renderCard({
                fields: { variant },
                settings: { displayCancellationPolicy: true },
            });
            expect(card.querySelector('.price-cancellation-policy')).to.exist;
            expect(card.cancellationPolicyShort).to.be.undefined;
            expect(card.cancellationPolicyFull).to.be.undefined;
        });
    }

    for (const template of [undefined, 'price', 'optical', 'annual']) {
        it(`deduplicates French multi-price legal labels with template ${template}`, async () => {
            const templateAttribute = template
                ? ` data-template="${template}"`
                : '';
            const card = await renderCard({
                country: 'FR',
                settings: { displayCancellationPolicy: true },
                fields: {
                    prices: `<span is="inline-price"${templateAttribute} data-wcs-osi="abm" data-display-per-unit="true"></span><span is="inline-price"${templateAttribute} data-wcs-osi="puf" data-promotion-code="PROMO" data-display-per-unit="true"></span>`,
                },
                priceLiterals: {
                    taxInclusiveLabel: 'Toutes taxes comprises',
                    taxExclusiveLabel: 'Hors taxes',
                    perUnitLabel: 'par licence',
                    'cancellationPolicy-puf': policyHTML,
                },
            });
            expect(card.planTypeText).to.equal('Annual, billed monthly');
            expect(card.cancellationPolicyShort).to.equal(policyText);
            expect(
                card.querySelector('[slot="legal"]').dataset.wcsOsi,
            ).to.equal('puf');
            expect(
                card.querySelectorAll('.price-tax-inclusivity:not(.disabled)'),
            ).to.have.length(1);
            expect(
                card.querySelectorAll('.price-unit-type:not(.disabled)'),
            ).to.have.length(1);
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
        expect(
            card.querySelector('[slot="legal"]').getBoundingClientRect().top -
                card.querySelector('[slot="prices"]').getBoundingClientRect()
                    .bottom,
        ).to.equal(
            parseFloat(
                getComputedStyle(card.shadowRoot.querySelector('.body')).rowGap,
            ),
        );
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
