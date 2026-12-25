import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import {
    formatLiteral,
    renderAttributes,
    renderSpan,
    createPriceTemplate,
    createPromoPriceTemplate,
    createPriceWithAnnualTemplate,
    createPromoPriceWithAnnualTemplate,
    defaultLiterals,
    cssClassNames,
    literalKeys,
    htmlPattern,
    WCS_TAX_DISPLAY_EXCLUSIVE,
} from '../../src/price/template.js';
import {
    formatRegularPrice,
    formatOpticalPrice,
    formatAnnualPrice,
    isPromotionActive,
    selectPreformattedPrice,
    makeSpacesAroundNonBreaking,
    currencyIsFirstChar,
} from '../../src/price/utilities.js';
import { buildPriceHTML } from '../../src/price.js';
import { legalTemplate } from '../../src/price/legal.js';
import { discount } from '../../src/discount.js';
import { Commitment, Term } from '../../src/constants.js';
import { baseOffer, promotion, priceInfo, instant } from '../fixtures/cases.js';
import { messageCases } from '../fixtures/message-cases.js';

const expectedMessages = JSON.parse(await readFile(new URL('../fixtures/message-format.expected.json', import.meta.url)));

describe('legacy ICU golden literals', () => {
    for (const { id, message, locale, parameters, expected } of messageCases(expectedMessages)) {
        it(`preserves ${id}`, () => {
            const errors = [];
            const actual = formatLiteral({ label: message }, locale, 'label', parameters, {
                error: (...args) => errors.push(args),
            });
            assert.equal(actual, expected);
        });
    }
});

describe('formatLiteral error logging', () => {
    it('logs the error and parameters', () => {
        const errors = [];
        const literal = '{taxTerm} inkl. MwSt.';
        const actual = formatLiteral(
            { label: literal },
            'de-DE',
            'label',
            { perUnit: 'LICENSE' },
            {
                error: (...args) => errors.push(args),
            },
        );
        assert.equal(actual, '');
        assert.deepEqual(errors, [
            [
                'Failed to format literal:',
                literal,
                { error: 'ReferenceError: Missing value: taxTerm', parameters: { perUnit: 'LICENSE' } },
            ],
        ]);
    });

    it('formats when Intl.NumberFormat.supportedLocalesOf is unavailable', () => {
        const descriptor = Object.getOwnPropertyDescriptor(Intl.NumberFormat, 'supportedLocalesOf');
        delete Intl.NumberFormat.supportedLocalesOf;
        const errors = [];
        try {
            const actual = formatLiteral(
                { label: '{recurrenceTerm, select, MONTH {/Monat} YEAR {/Jahr} other {}}' },
                'de-DE',
                'label',
                { recurrenceTerm: 'MONTH' },
                { error: (...args) => errors.push(args) },
            );
            assert.equal(actual, '/Monat');
            assert.deepEqual(errors, []);
        } finally {
            Object.defineProperty(Intl.NumberFormat, 'supportedLocalesOf', descriptor);
        }
    });
});

describe('template rendering and factories', () => {
    const options = { country: 'US', language: 'en', instant };
    const value = { ...baseOffer, ...baseOffer.priceDetails };
    const templateCases = Object.entries({
        price: [{}, createPriceTemplate()],
        pricePromo: [{ promotionCode: 'PROMO' }, createPromoPriceTemplate()],
        priceOptical: [{ template: 'optical' }, createPriceTemplate({ displayOptical: true })],
        priceStrikethrough: [{ template: 'strikethrough' }, createPriceTemplate({ displayStrikethrough: true })],
        pricePromoStrikethrough: [
            { template: 'promo-strikethrough' },
            createPriceTemplate({ displayPromoStrikethrough: true }),
        ],
        priceAnnual: [{ template: 'annual' }, createPriceTemplate({ displayAnnual: true })],
        priceAlternative: [{ alternativePrice: true }, createPriceTemplate({ isAlternativePrice: true })],
        priceOpticalAlternative: [
            { template: 'optical', alternativePrice: true },
            createPriceTemplate({ displayOptical: true, isAlternativePrice: true }),
        ],
        priceWithAnnual: [{ displayAnnual: true }, createPriceWithAnnualTemplate()],
        pricePromoWithAnnual: [{ displayAnnual: true, promotionCode: 'PROMO' }, createPromoPriceWithAnnualTemplate()],
        legal: [{ template: 'legal' }, legalTemplate],
    }).map(([name, [templateOptions, template]]) => {
        const offer = templateOptions.promotionCode ? { ...baseOffer, promotion } : baseOffer;
        const context = { ...options, ...templateOptions };
        return { name, offer, context, expected: template(context, { ...offer, ...offer.priceDetails }) };
    });
    for (const { name, offer, context, expected } of templateCases) {
        it(`dispatches ${name} to its exact template HTML without a browser environment`, () => {
            assert.equal(buildPriceHTML([offer], context), expected);
        });
    }
    it('uses distinct fixture HTML for every dispatch variant', () => {
        assert.equal(new Set(templateCases.map(({ expected }) => expected)).size, templateCases.length);
    });
    for (const [name, factory] of Object.entries({
        createPriceTemplate,
        createPromoPriceTemplate,
        createPriceWithAnnualTemplate,
        createPromoPriceWithAnnualTemplate,
    })) {
        it(`${name} produces a reusable formatter`, () => {
            const template = factory();
            assert.equal(template(options, value), template(options, value));
        });
    }
    it('formats a localized discount', () => {
        assert.equal(discount(options, { price: 35, priceWithoutDiscount: 100 }), '<span class="discount">65%</span>');
    });
    it('escapes attribute values', () => {
        assert.equal(renderAttributes({ title: `&<>'"` }), ' title="&amp;&lt;&gt;&#39;&quot;"');
    });
    it('only includes supported attribute types', () => {
        assert.equal(
            renderAttributes({ count: 1, active: true, off: false, empty: null, object: {}, array: [] }),
            ' count="1" active',
        );
    });
    it('omits attributes for non-objects', () => {
        assert.equal(renderAttributes(null), '');
    });
    it('renders empty content as a disabled span', () => {
        assert.equal(renderSpan('price', undefined), '<span class="price disabled"></span>');
    });
    it('converts surrounding spaces to non-breaking entities', () => {
        assert.equal(renderSpan('label', ' value ', null, true), '<span class="label">&nbsp;value&nbsp;</span>');
    });
    it('retains the tax display selector value', () => {
        assert.equal(WCS_TAX_DISPLAY_EXCLUSIVE, 'TAX_EXCLUSIVE');
    });
    it('retains default literal and class selectors', () => {
        assert.equal(defaultLiterals[literalKeys.perUnitLabel], '{perUnit, select, LICENSE {per license} other {}}');
        assert.equal(cssClassNames.containerAnnual, 'price-annual');
        assert.equal('<strong>text</strong>'.replace(htmlPattern, ''), 'text');
    });
    it('exports immutable commitment and term values', () => {
        assert.equal(Commitment.YEAR, 'YEAR');
        assert.equal(Term.ANNUAL, 'ANNUAL');
        assert.ok(Object.isFrozen(Commitment));
        assert.ok(Object.isFrozen(Term));
    });
    it('respects an explicit past promotion instant', () => {
        const promoValue = { ...value, promotion };
        const result = createPromoPriceWithAnnualTemplate()({ ...options, instant: '2020-01-01' }, promoValue);
        assert.doesNotMatch(result, /price-strikethrough/);
    });
    it('uses current time when no annual promo instant is supplied', () => {
        const promoValue = { ...value, promotion: { ...promotion, end: '2099-01-01' } };
        assert.match(
            createPromoPriceWithAnnualTemplate()({ ...options, instant: undefined }, promoValue),
            /price-strikethrough/,
        );
    });
});

describe('formatting utilities', () => {
    const data = { ...baseOffer, ...baseOffer.priceDetails };
    it('formats the regular monthly amount', () => {
        assert.equal(formatRegularPrice(data).accessiblePrice, 'US$29.99');
    });
    it('formats a per-month optical amount', () => {
        assert.equal(formatOpticalPrice({ ...data, term: 'ANNUAL', price: 120 }).accessiblePrice, 'US$10.00');
    });
    it('formats an annual total', () => {
        assert.equal(formatAnnualPrice(data).accessiblePrice, 'US$359.88');
    });
    it('uses twelve monthly amounts when a promotion duration is not numeric', () => {
        const result = formatAnnualPrice({
            ...data,
            promotion: { ...promotion, displaySummary: { ...promotion.displaySummary, duration: 'invalid' } },
            instant,
        });
        assert.equal(result, 359.88);
    });
    it('preserves the currency position selector', () => {
        assert.equal(currencyIsFirstChar("'US$'#,##0.00", 'US$'), true);
    });
    it('converts leading and trailing whitespace', () => {
        assert.equal(makeSpacesAroundNonBreaking(' text '), '&nbsp;text&nbsp;');
    });
    it('selects the as-is WCS leaf', () => {
        assert.equal(selectPreformattedPrice({ priceInfo }), priceInfo.asIs.withDiscount.withTax);
    });
    it('uses numeric formatting for promo annual totals', () => {
        assert.equal(selectPreformattedPrice({ priceInfo, displayAnnual: true, promotion }), undefined);
    });
    for (const [label, at, expected] of [
        ['start boundary', promotion.start, true],
        ['end boundary', promotion.end, true],
        ['before start', '2020-01-01', false],
        ['after end', '2030-01-01', false],
    ]) {
        it(`reports promotion activity at ${label}`, () => {
            assert.equal(isPromotionActive(promotion, at), expected);
        });
    }
});

describe('legal template custom plan type label', () => {
    const shortDescription =
        '<em>Fee applies of half your remaining annual commitment if you cancel after 14 days.</em> <span class="icon-button" data-tooltip="Details"></span>';
    const vat = { taxDisplay: 'TAX_INCLUSIVE_DETAILS', taxTerm: 'VAT', planType: 'ABM' };
    const options = {
        country: 'CH',
        language: 'en',
        displayTax: true,
        displayPlanType: true,
        literals: { taxInclusiveLabel: 'incl. VAT', planTypeLabel: 'Annual, billed monthly' },
    };
    const planTypeOf = (html) => html.match(/<span class="price-plan-type[^"]*">(.*?)<\/span><\/span>$/)[1];

    it('renders the authored HTML as the plan type, after the dotted tax label', () => {
        const actual = legalTemplate({ ...options, customPlanTypeLabel: shortDescription }, vat);
        assert.match(actual, /<span class="price-tax-inclusivity">incl\. VAT\. <\/span>/);
        assert.equal(planTypeOf(actual), shortDescription);
        assert.doesNotMatch(actual, /Annual, billed monthly/);
    });

    it('renders it whatever the offer plan type', () => {
        const actual = legalTemplate({ ...options, customPlanTypeLabel: shortDescription }, { ...vat, planType: undefined });
        assert.equal(planTypeOf(actual), shortDescription);
    });
    it('keeps the authored casing', () => {
        const actual = legalTemplate({ ...options, planTypeCase: 'upper', customPlanTypeLabel: '<em>fee applies</em>' }, vat);
        assert.equal(planTypeOf(actual), '<em>fee applies</em>');
    });
    it('honors displayDot', () => {
        const actual = legalTemplate({ ...options, displayDot: false, customPlanTypeLabel: shortDescription }, vat);
        assert.match(actual, /<span class="price-tax-inclusivity">incl\. VAT<\/span>/);
    });
    it('is ignored when the plan type line is off', () => {
        const actual = legalTemplate({ ...options, displayPlanType: false, customPlanTypeLabel: shortDescription }, vat);
        assert.equal(actual, legalTemplate({ ...options, displayPlanType: false }, vat));
        assert.doesNotMatch(actual, /Fee applies/);
    });
    it('falls back to the plan type literal when absent or empty', () => {
        const literal = legalTemplate(options, vat);
        assert.equal(planTypeOf(literal), 'Annual, billed monthly');
        assert.equal(legalTemplate({ ...options, customPlanTypeLabel: '' }, vat), literal);
    });
});

describe('legal template cancellation policy', () => {
    const options = { country: 'US', language: 'en', displayCancellationPolicy: true };

    it('preserves authored formatting and info-icon tooltips in the selected policy', () => {
        const policy =
            '<em>Cancel anytime, no fee.</em><span class="icon-button" tabindex="0" role="button" data-tooltip="Cancellation details"></span>';
        const actual = legalTemplate(
            { ...options, literals: { 'cancellationPolicy-m2m': policy } },
            { planType: 'M2M', customerSegment: 'INDIVIDUAL', offerType: 'BASE' },
        );
        assert.ok(actual.includes(`<span class="price-cancellation-policy">${policy}</span>`));
    });

    it('renders no cancellation policy when the selected literal is missing', () => {
        const actual = legalTemplate(options, { planType: 'M2M' });
        assert.doesNotMatch(actual, /price-cancellation-policy/);
    });

    for (const { offer, key } of [
        {
            offer: { planType: 'M2M', customerSegment: 'INDIVIDUAL', offerType: 'PROMOTION' },
            key: 'cancellationPolicy-m2m-promotion',
        },
        {
            offer: { planType: 'P3Y', customerSegment: 'TEAM', offerType: 'PROMOTION' },
            key: 'cancellationPolicy-p3y-teams-promotion',
        },
        {
            offer: { planType: 'PERPETUAL', customerSegment: 'ENTERPRISE', offerType: 'BASE' },
            key: 'cancellationPolicy-perpetual-enterprise',
        },
        {
            offer: { planType: 'P3Y' },
            key: 'cancellationPolicy-p3y',
        },
    ]) {
        it(`selects ${key} from the offer and preserves its authored tooltip`, () => {
            const policy =
                '<em>Cancellation terms.</em><span class="icon-button" tabindex="0" role="button" data-tooltip="Offer-specific details"></span>';
            const actual = legalTemplate({ ...options, literals: { [key]: policy } }, offer);
            assert.ok(actual.includes(`<span class="price-cancellation-policy">${policy}</span>`));
        });
    }

    it('does not fall back to another policy when the promotion literal is missing', () => {
        const actual = legalTemplate(
            {
                ...options,
                literals: {
                    'cancellationPolicy-p3y': 'Individual base policy',
                    'cancellationPolicy-p3y-teams': 'Team base policy',
                    'cancellationPolicy-p3y-teams-trial': 'Team trial policy',
                },
            },
            { planType: 'P3Y', customerSegment: 'TEAM', offerType: 'PROMOTION' },
        );
        assert.doesNotMatch(actual, /price-cancellation-policy/);
    });

    for (const planType of ['ABM', 'M2M', 'PUF', 'PERPETUAL', 'P3Y']) {
        for (const customerSegment of ['INDIVIDUAL', 'TEAM']) {
            for (const offerType of ['BASE', 'TRIAL']) {
                const suffix = [
                    planType.toLowerCase(),
                    ...(customerSegment === 'TEAM' ? ['teams'] : []),
                    ...(offerType === 'TRIAL' ? ['trial'] : []),
                ].join('-');
                it(`selects the cancellation policy for ${suffix} independently of plan-type display`, () => {
                    const actual = legalTemplate(
                        { ...options, literals: { [`cancellationPolicy-${suffix}`]: `Policy for ${suffix}` } },
                        { planType, customerSegment, offerType },
                    );
                    assert.match(actual, new RegExp(`<span class="price-cancellation-policy">Policy for ${suffix}</span>`));
                    assert.doesNotMatch(actual, /Annual, billed monthly/);
                });
            }
        }
    }

    it('does not change existing markup when cancellation policy is off or absent', () => {
        const offer = { planType: 'ABM' };
        const baseline = legalTemplate({ country: 'US', language: 'en', displayPlanType: true }, offer);
        for (const displayCancellationPolicy of [undefined, false, 'false']) {
            assert.equal(
                legalTemplate(
                    {
                        ...options,
                        displayPlanType: true,
                        displayCancellationPolicy,
                        literals: { 'cancellationPolicy-abm': 'Cancellation text' },
                    },
                    offer,
                ),
                baseline,
            );
        }
    });

    it('preserves a custom plan-type label alongside the cancellation policy', () => {
        const actual = legalTemplate(
            {
                ...options,
                displayPlanType: true,
                customPlanTypeLabel: '<em>Custom billing terms</em>',
                literals: { 'cancellationPolicy-abm': 'Cancellation text' },
            },
            { planType: 'ABM' },
        );
        assert.match(actual, /<span class="price-plan-type"><em>Custom billing terms<\/em><\/span>/);
        assert.match(actual, /<span class="price-cancellation-policy">Cancellation text<\/span>/);
    });
});
