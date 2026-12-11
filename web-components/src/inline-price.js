import {
    STATE_FAILED,
    FF_DEFAULTS,
    FF_ANNUAL_PRICE,
    ERROR_MESSAGE_OFFER_NOT_FOUND,
} from './constants.js';
import { createMasElement, MasElement } from './mas-element.js';
import { getService } from './utilities.js';
import {
    selectOffers,
    sumOffers,
    withoutPreformattedPrices,
} from '../../price/src/offers.js';
import { Defaults } from './defaults.js';
import {
    defaultLiterals,
    formatLiteral,
    renderSpan,
} from '../../price/src/price/template.js';
import { createLog, Log } from './log.js';

const literalLog = createLog('ConsonantTemplates/price');
const offerLog = Log.module('utilities');

const INDIVIDUAL = 'INDIVIDUAL_COM';
const BUSINESS = 'TEAM_COM';
const STUDENT = 'INDIVIDUAL_EDU';
const UNIVERSITY = 'TEAM_EDU';

// countries where tax is displayed for all segments by default
const DISPLAY_ALL_TAX_COUNTRIES = [
    'AT_de',
    'AU_en',
    'BE_en',
    'BE_fr',
    'BE_nl',
    'BG_bg',
    'CH_de',
    'CH_fr',
    'CH_it',
    'CZ_cs',
    'CO_es',
    'DE_de',
    'DK_da',
    'EE_et',
    'EG_ar',
    'EG_en',
    'ES_es',
    'FI_fi',
    'FR_fr',
    'GB_en',
    'GR_el',
    'GR_en',
    'HU_hu',
    'ID_en',
    'ID_id',
    'ID_in',
    'IE_en',
    'IN_en',
    'IN_hi',
    'IT_it',
    'JP_ja',
    'KR_ko',
    'LU_de',
    'LU_en',
    'LU_fr',
    'LT_lt',
    'LV_lv',
    'MY_en',
    'MY_ms',
    'MU_en',
    'NL_nl',
    'NG_en',
    'NO_nb',
    'NZ_en',
    'PE_es',
    'PL_pl',
    'PT_pt',
    'RO_ro',
    'SE_sv',
    'SI_sl',
    'SK_sk',
    'SG_en',
    'TH_en',
    'TH_th',
    'TR_tr',
    'UA_uk',
    'ZA_en',
    'SA_ar',
    'SA_en',
    'MX_es',
    'CL_es',
    'PE_es',
    'PH_en',
    'PH_fil',
    'VN_vi',
    'VN_en',
    'TW_zh',
    'KE_en',
    'GH_en',
    'TZ_en',
    'AM_en',
    'AZ_en',
    'GE_en',
    'MD_en',
    'KZ_en',
    'KG_en',
    'TJ_en',
    'UZ_en',
    'OM_en',
    'BH_en',
];

// countries where tax is displayed by default for some segments only
const DISPLAY_TAX_MAP = {
    [INDIVIDUAL]: [],
    [BUSINESS]: [],
    [STUDENT]: [],
    [UNIVERSITY]: [],
};

// For most countries where tax label is displayed the tax is included for Individuals and Students
// and excluded for Business and Universities. This is the map of TaxExclusive values for other countries
const TAX_EXCLUDED_MAP = {
    ['MU_en']: [true, true, true, true],
    ['NG_en']: [false, false, false, false],
    ['AU_en']: [false, false, false, false],
    ['JP_ja']: [false, false, false, false],
    ['NZ_en']: [false, false, false, false],
    ['TH_en']: [false, false, false, false],
    ['TH_th']: [false, false, false, false],
    ['ZA_en']: [false, false, false, false],
    ['PE_es']: [false, false, false, false],
};
const TAX_EXCLUDED_MAP_INDEX = [INDIVIDUAL, BUSINESS, STUDENT, UNIVERSITY];
const defaultTaxExcluded = (segment) =>
    [BUSINESS, UNIVERSITY].includes(segment);

/**
 * It returns the right tax config per locale. If both country and language are provided it will return
 * the tax config for that locale. If only country code is provided it will return the first tax config it finds
 * for that country.
 * @param {Object} map Map with tax configs per locale
 * @param {string} country country code
 * @param {string} language language code
 * @param {boolean} isArray true if map is an array, otherwise it is an object
 * @returns
 */
function getTaxConfigFromMap(map, country, language, isArray) {
    if (map[country]) return map[country];
    const locale = `${country}_${language}`;
    if (map[locale]) return map[locale];

    let result;
    if (isArray) {
        result = map.find((item) => item.startsWith(`${country}_`));
    } else {
        const resultKey = Object.keys(map).find((key) =>
            key.startsWith(`${country}_`),
        );
        result = resultKey ? map[resultKey] : null;
    }
    return result;
}

/**
 * Resolves the default value for forceTaxExclusive for the provided geo info and segments.
 * @param {string} country - uppercase country code e.g. US, AT, MX
 * @param {string} language - lowercase language code e.g. en, de, es
 * @param {string} customerSegment - customer segment: INDIVIDUAL or TEAM
 * @param {string} marketSegment - market segment: COM or EDU
 * @returns {boolean} true if price will be displayed without tax, otherwise false (default)
 */
const resolveTaxExclusive = (
    country,
    language,
    customerSegment,
    marketSegment,
) => {
    const segment = `${customerSegment}_${marketSegment}`;
    const val = getTaxConfigFromMap(TAX_EXCLUDED_MAP, country, language, false);
    if (val) {
        const index = TAX_EXCLUDED_MAP_INDEX.indexOf(segment);
        return val[index];
    }

    return defaultTaxExcluded(segment);
};

/**
 * Resolves the default value of displayTax property, for the provided geo info and segments.
 * @param {string} country - uppercase country code e.g. US, AT, MX
 * @param {string} language - lowercase language code e.g. en, de, es
 * @param {string} customerSegment - customer segment: INDIVIDUAL or TEAM
 * @param {string} marketSegment - market segment: COM or EDU
 * @returns {boolean} true if tax label will be displayed, otherwise false (default)
 */
const resolveDisplayTaxForGeoAndSegment = (
    country,
    language,
    customerSegment,
    marketSegment,
) => {
    if (getTaxConfigFromMap(DISPLAY_ALL_TAX_COUNTRIES, country, language, true))
        return true;

    const segmentConfig =
        DISPLAY_TAX_MAP[`${customerSegment}_${marketSegment}`];
    if (!segmentConfig) {
        return Defaults.displayTax;
    }

    if (getTaxConfigFromMap(segmentConfig, country, language, true)) {
        return true;
    }

    return Defaults.displayTax;
};

/**
 * Resolves default values of displayTax and forceTaxExclusive, based on provided geo info and segments extracted from offers object.
 * These values will be used when the query parameters "tax" and "exclusive" are not set in the merch link, and in OST for initial
 * values for checkboxes "Tax label" and "Include tax".
 * @param {string} country - uppercase country code e.g. US, AT, MX
 * @param {string} language - lowercase language code e.g. en, de, es
 * @param {string} customerSegment - customer segment: INDIVIDUAL or TEAM
 * @param {string} marketSegment - market segment: COM or EDU
 * @returns {Promise<{displayTax: boolean, forceTaxExclusive: boolean}>} A promise with boolean properties displayTax and forceTaxExclusive
 */
export const resolvePriceTaxFlags = async (
    country,
    language,
    customerSegment,
    marketSegment,
) => {
    const displayTax = resolveDisplayTaxForGeoAndSegment(
        country,
        language,
        customerSegment,
        marketSegment,
    );
    return {
        displayTax,
        forceTaxExclusive: displayTax
            ? resolveTaxExclusive(
                  country,
                  language,
                  customerSegment,
                  marketSegment,
              )
            : Defaults.forceTaxExclusive,
    };
};

/**
 * Picks the offers to render from the WCS offers resolved for a price's OSIs: selects one offer
 * per OSI, applies the FF_DEFAULTS per-unit and tax defaults and the annual-price flag to
 * `options` (mutated), then combines the offers. Shared by `InlinePrice.render` and the
 * server-side agent action so both price an offer the same way.
 * @param {Offer[][]} resolvedOfferArrays - WCS offers, one array per OSI
 * @param {Record<string, any>} options - settings merged with `priceOptions`; mutated
 * @param {Record<string, any>} priceOptions - options set explicitly on the price
 * @param {Record<string, boolean>} featureFlags - commerce service feature flags
 * @returns {Promise<Offer[]>} the single offer to render, as an array
 */
export async function resolvePriceOffers(
    resolvedOfferArrays,
    options,
    priceOptions,
    featureFlags = {},
) {
    // Select best offer from each OSI, then sum them
    const selectedOffers = resolvedOfferArrays.map((offerArray) => {
        const selected = selectOffers(offerArray, options);
        return selected?.length ? selected[0] : null;
    });
    // Check if any offer selection failed. `selectOffers` only ever returns an
    // empty array when its input was already empty (a non-empty offer array always
    // yields exactly 1 selected offer), so this is the same "WCS resolved this OSI
    // to zero offers" condition the live-fetch rejection in render reports — unify on
    // the same message so its catch block only has one signal to check.
    if (selectedOffers.some((offer) => !offer)) {
        throw new Error(ERROR_MESSAGE_OFFER_NOT_FOUND);
    }
    let offers = selectedOffers;
    const offer = sumOffers(selectedOffers, { logger: offerLog });

    if (featureFlags[FF_DEFAULTS] || options[FF_DEFAULTS]) {
        if (priceOptions.displayPerUnit === undefined) {
            options.displayPerUnit = offer.customerSegment !== 'INDIVIDUAL';
        }
        // if displayTax or forceTaxExclusive is not set, we need to resolve the values based on the geo and segment
        if (
            priceOptions.displayTax === undefined ||
            priceOptions.forceTaxExclusive === undefined
        ) {
            const { country, language } = options;
            const [marketSegment = ''] = offer.marketSegments;
            // set default value for displayTax and forceTaxExclusive if not set neither in OST nor in merch link
            const flags = await resolvePriceTaxFlags(
                country,
                language,
                offer.customerSegment,
                marketSegment,
            );
            if (priceOptions.displayTax === undefined) {
                options.displayTax = flags?.displayTax || options.displayTax;
            }
            if (priceOptions.forceTaxExclusive === undefined) {
                options.forceTaxExclusive =
                    flags?.forceTaxExclusive || options.forceTaxExclusive;
            }
            if (options.forceTaxExclusive) {
                // Re-select offers with forceTaxExclusive applied, then re-sum
                offers = resolvedOfferArrays.map((offerArray) => {
                    const selected = selectOffers(offerArray, options);
                    return selected?.length ? selected[0] : null;
                });
            }
        }
    } else {
        if (priceOptions.displayOldPrice === undefined) {
            options.displayOldPrice = true;
        }
    }

    if (featureFlags[FF_ANNUAL_PRICE] && options.displayAnnual !== false) {
        options.displayAnnual = true;
    }

    // Dual-OSI discount: use individual prices for cross-offer percentage
    if (
        (options.template === 'discount' ||
            options.template === 'discount-amount') &&
        offers.length === 2
    ) {
        const [discountedOffer, referenceOffer] = offers;
        return [
            {
                ...discountedOffer,
                priceInfo: withoutPreformattedPrices(discountedOffer.priceInfo),
                priceDetails: {
                    ...discountedOffer.priceDetails,
                    priceWithoutDiscount: referenceOffer.priceDetails?.price,
                },
            },
        ];
    }

    // Sum the final offers for rendering
    return [sumOffers(offers, { logger: offerLog })];
}

/**
 * Renders the "no price available" fallback shown in the price slot when WCS
 * resolves an OSI to zero offers (200 OK, empty array) on the public side.
 * Sourced from price literals (defaultLiterals merged with any authored
 * override), never hardcoded, so it stays localizable.
 * @param {Record<string, any>} options - the render options in scope for this offer
 * @returns {string} markup for the fallback span
 */
function renderPriceUnavailable({
    country,
    language,
    literals: priceLiterals = {},
}) {
    const literals = { ...defaultLiterals, ...priceLiterals };
    const locale = `${language.toLowerCase()}-${country.toUpperCase()}`;
    const text = formatLiteral(
        literals,
        locale,
        'priceUnavailableLabel',
        {},
        literalLog,
    );
    return renderSpan('price-unavailable', text);
}

export class InlinePrice extends (globalThis.HTMLSpanElement ?? class {}) {
    static is = 'inline-price';
    static tag = 'span';
    static get observedAttributes() {
        return [
            'data-display-old-price',
            'data-display-per-unit',
            'data-display-recurrence',
            'data-display-tax',
            'data-display-plan-type',
            'data-display-cancellation-policy',
            'data-display-annual',
            'data-perpetual',
            'data-promotion-code',
            'data-force-tax-exclusive',
            'data-template',
            'data-wcs-osi',
            'data-quantity',
        ];
    }

    static createInlinePrice(options) {
        const service = getService();
        if (!service) return null;
        const {
            displayOldPrice,
            displayPerUnit,
            displayRecurrence,
            displayTax,
            displayPlanType,
            displayCancellationPolicy,
            displayAnnual,
            forceTaxExclusive,
            perpetual,
            promotionCode,
            quantity,
            alternativePrice,
            template,
            wcsOsi,
        } = service.collectPriceOptions(options);
        const element = createMasElement(InlinePrice, {
            displayOldPrice,
            displayPerUnit,
            displayRecurrence,
            displayTax,
            displayPlanType,
            displayCancellationPolicy,
            displayAnnual,
            forceTaxExclusive,
            perpetual,
            promotionCode,
            quantity,
            alternativePrice,
            template,
            wcsOsi,
        });
        return element;
    }

    constructor() {
        super();
        this.handleClick = this.handleClick.bind(this);
    }

    get isInlinePrice() {
        return true;
    }

    masElement = new MasElement(this);

    attributeChangedCallback(name, _, value) {
        this.masElement.attributeChangedCallback(name, _, value);
    }

    connectedCallback() {
        this.masElement.connectedCallback();
        // only prices inside a link or button need the re-dispatch; a click
        // listener on plain text makes screen readers announce it as "clickable"
        if (this.closest('a, button')) {
            this.addEventListener('click', this.handleClick);
        }
    }

    disconnectedCallback() {
        this.masElement.disconnectedCallback();
        this.removeEventListener('click', this.handleClick);
    }

    handleClick(event) {
        /* c8 ignore next 4 */
        if (event.target === this) return;
        // re-dispatch click event from the price element
        event.stopImmediatePropagation();
        this.dispatchEvent(
            new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                view: window,
            }),
        );
    }

    onceSettled() {
        return this.masElement.onceSettled();
    }

    get value() {
        return this.masElement.value;
    }

    get options() {
        return this.masElement.options;
    }

    get isFailed() {
        return this.masElement.state === STATE_FAILED;
    }

    requestUpdate(force = false) {
        return this.masElement.requestUpdate(force);
    }

    /**
     * Resolves associated osi via Wcs and renders price offer.
     * @param {Record<string, any>} overrides
     */
    async render(overrides = {}) {
        if (!this.isConnected) return false;
        const service = getService();
        if (!service) return false;
        const priceOptions = service.collectPriceOptions(overrides, this);
        const options = {
            ...service.settings,
            ...priceOptions,
        };
        if (!options.wcsOsi.length) return false;
        try {
            const version = this.masElement.togglePending({});
            this.innerHTML = '';
            // Resolve all OSI promises - if any fails, Promise.all rejects
            const offerSelectorPromises =
                service.resolveOfferSelectors(options);
            const resolvedOfferArrays = await Promise.all(
                offerSelectorPromises,
            );
            const offers = await resolvePriceOffers(
                resolvedOfferArrays,
                options,
                priceOptions,
                service.featureFlags,
            );
            return this.renderOffers(offers, options, version);
        } catch (error) {
            // WCS finding no offer at all (200 OK, empty array) still errors/logs like any
            // other failure (below, via toggleFailed) - Studio/preview keeps today's blank
            // placeholder-failed treatment so authors see something is broken, but a genuine
            // public visitor gets a graceful, localized message instead of a blank price.
            this.innerHTML =
                error.message === ERROR_MESSAGE_OFFER_NOT_FOUND &&
                !service.settings.preview
                    ? renderPriceUnavailable(options)
                    : '';
            throw error;
        }
    }

    // TODO: can be extended to accept array of offers and compute subtotal price
    /**
     * Renders price offer as HTML of this component
     * using consonant price template functions
     * @param {Offer[]} offers
     * @param {Record<string, any>} options
     * @param {number} version
     */
    renderOffers(offers, options, version = undefined) {
        if (!this.isConnected) return;
        const service = getService();
        if (!service) return false;
        version ??= this.masElement.togglePending();
        if (offers.length) {
            if (this.masElement.toggleResolved(version, offers, options)) {
                this.innerHTML = service.buildPriceHTML(offers, this.options);

                // Adding logic for options.alternativePrice to add <sr-only>Alternatively at</sr-only>
                const parentEl = this.closest('p, h3, div');
                if (
                    !parentEl ||
                    !parentEl.querySelector(
                        'span[data-template="strikethrough"]',
                    ) ||
                    parentEl.querySelector('.alt-aria-label')
                )
                    return true;
                const inlinePrices = parentEl?.querySelectorAll(
                    'span[is="inline-price"]:not([data-template="legal"])',
                );
                if (
                    inlinePrices.length > 1 &&
                    inlinePrices.length ===
                        parentEl.querySelectorAll(
                            'span[data-template="strikethrough"]',
                        ).length *
                            2
                ) {
                    inlinePrices.forEach((price) => {
                        if (
                            price.dataset.template !== 'strikethrough' &&
                            price.options &&
                            !price.options.alternativePrice &&
                            !price.isFailed
                        ) {
                            price.options.alternativePrice = true;
                            price.innerHTML = service.buildPriceHTML(
                                offers,
                                price.options,
                            );
                        }
                    });
                }
                return true;
            }
        } else {
            const error = new Error(
                `Not provided: ${this.options?.wcsOsi ?? '-'}`,
            );
            if (this.masElement.toggleFailed(version, error, this.options)) {
                this.innerHTML = '';
                return true;
            }
        }
        /* c8 ignore next 1 */
        return false;
    }
}

// Define custom DOM element
if (
    globalThis.customElements &&
    !globalThis.customElements.get(InlinePrice.is)
) {
    globalThis.customElements.define(InlinePrice.is, InlinePrice, {
        extends: InlinePrice.tag,
    });
}
