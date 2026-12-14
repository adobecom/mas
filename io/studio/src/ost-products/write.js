const stateLib = require('@adobe/aio-lib-state');
const zlib = require('zlib');
const crypto = require('crypto');
const { isTrustedAosUrl, logSuspicious } = require('../../utils.js');

const KEY_PA = 'product_arrangement_code';
const ABM = 'ABM';
const PUF = 'PUF';
const M2M = 'M2M';
const PERPETUAL = 'PERPETUAL';
const P3Y = 'P3Y';
const COMMITMENT_YEAR = 'YEAR';
const COMMITMENT_MONTH = 'MONTH';
const COMMITMENT_TERM_LICENSE = 'TERM_LICENSE';
const TERM_ANNUAL = 'ANNUAL';
const TERM_MONTHLY = 'MONTHLY';
const errorValueNotOffer = 'NOT_IN_OFFER';

const getProductCopy = (offer) => {
    const copy = offer.merchandising?.copy || {};
    const normalizedCopy = {};

    if (copy.description) normalizedCopy.description = copy.description;
    if (copy.short_description) normalizedCopy.short_description = copy.short_description;
    if (copy.shortDescription) normalizedCopy.shortDescription = copy.shortDescription;

    return normalizedCopy;
};

const getPlanType = ({ commitment, term }) => {
    switch (commitment) {
        case undefined:
            return errorValueNotOffer;
        case '':
            return '';
        case COMMITMENT_YEAR:
            return term === TERM_MONTHLY ? ABM : term === TERM_ANNUAL ? PUF : '';
        case COMMITMENT_MONTH:
            return term === TERM_MONTHLY ? M2M : '';
        case PERPETUAL:
            return PERPETUAL;
        case COMMITMENT_TERM_LICENSE:
            return term === P3Y ? P3Y : '';
        default:
            return '';
    }
};

const keyMatches = (given, expected) => {
    if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const paginatedOffers = (allProducts, landscape, locale, params, page = 0) => {
    const { AOS_URL, AOS_API_KEY } = params;
    if (!isTrustedAosUrl(AOS_URL)) {
        logSuspicious('untrusted-aos-host', { host: String(AOS_URL).split('?')[0] });
        return Promise.reject(new Error('AOS_URL is not an AOS host'));
    }
    const [, country] = locale.split('_');
    const offersEndpoint = `${AOS_URL}?country=${country}&merchant=ADOBE&service_providers=MERCHANDISING,PRODUCT_ARRANGEMENT_V2&locale=${locale}&api_key=${AOS_API_KEY}&landscape=${landscape}&page_size=100&page=${page}`;
    return fetch(offersEndpoint, { redirect: 'error' })
        .then((response) => response.json())
        .then((offers) => {
            console.log(`received ${landscape} - ${page}`);
            if (offers && offers.length > 0) {
                const products = allProducts[landscape];
                for (const offer of offers) {
                    if (offer.term || offer.commitment === 'PERPETUAL') {
                        const pa = offer[KEY_PA];
                        let p = products[pa];
                        if (!p) {
                            p = products[pa] = {
                                name: offer.merchandising?.copy?.name,
                                arrangement_code: pa,
                                icon: offer.merchandising?.assets?.icons?.svg,
                                product_code: offer.product_code,
                                product_family: offer.product_arrangement_v2?.family,
                                copy: getProductCopy(offer),
                                planTypes: {},
                                customerSegments: {},
                                marketSegments: {},
                            };
                        }
                        p.copy = {
                            ...p.copy,
                            ...getProductCopy(offer),
                        };
                        p.planTypes[getPlanType(offer)] = true;
                        p.customerSegments[offer.customer_segment] = true;
                        offer.market_segments.forEach((s) => (p.marketSegments[s] = true));
                    }
                }
                return paginatedOffers(allProducts, landscape, locale, params, ++page);
            } else {
                console.log(`collected ${Object.entries(allProducts[landscape]).length} products for ${landscape}`);
            }
        });
};

const getProducts = async (params) => {
    const options = [
        { locale: 'en_US', landscape: 'DRAFT' },
        { locale: 'en_US', landscape: 'PUBLISHED' },
        { locale: 'en_CA', landscape: 'DRAFT' },
        { locale: 'en_CA', landscape: 'PUBLISHED' },
        { locale: 'en_IN', landscape: 'DRAFT' },
        { locale: 'en_IN', landscape: 'PUBLISHED' },
    ];
    const allProducts = { DRAFT: {}, PUBLISHED: {} };
    const promises = options.map((option) => {
        console.log(`fetching ${option.landscape} products for locale: ${option.locale}`);
        return paginatedOffers(allProducts, option.landscape, option.locale, params);
    });
    await Promise.all(promises);
    console.log('awaited');
    console.log('fetched all AOS responses, assembling...');
    const combinedProducts = allProducts.PUBLISHED;
    Object.keys(allProducts.DRAFT).forEach((pa) => {
        const draftOffer = allProducts.DRAFT[pa];
        if (!combinedProducts[pa]) {
            console.log(`found ${pa} to be draft`);
            combinedProducts[pa] = {
                ...draftOffer,
                draft: true,
            };
        } // merge planTypes, customerSegments and marketSegments for published and draft offers
        else if (JSON.stringify(combinedProducts[pa]) !== JSON.stringify(draftOffer)) {
            console.log(`found ${pa} to be draft, but there is already a published offer with the same PA.`);
            combinedProducts[pa].planTypes = {
                ...combinedProducts[pa].planTypes,
                ...draftOffer.planTypes,
            };
            combinedProducts[pa].customerSegments = {
                ...combinedProducts[pa].customerSegments,
                ...draftOffer.customerSegments,
            };
            combinedProducts[pa].marketSegments = {
                ...combinedProducts[pa].marketSegments,
                ...draftOffer.marketSegments,
            };
        }
    });
    return combinedProducts;
};

async function main(params) {
    try {
        const { key, OST_WRITE_API_KEY } = params;
        if (!keyMatches(key, OST_WRITE_API_KEY)) {
            throw new Error('Invalid or missing action api key');
        }
        const state = await stateLib.init();
        const combinedProducts = await getProducts(params);
        const ostResult = {
            combinedProducts,
            dateTime: new Date().toString(),
        };
        const compressed = zlib.brotliCompressSync(JSON.stringify(ostResult, null, 0)).toString('base64');
        // will be stored in state for a year. state is separated per workspace.
        await state.put('ostResult', compressed, { ttl: stateLib.MAX_TTL });
        return {
            statusCode: 200,
            body: 'Successfully generated OST Products List',
        };
    } catch (error) {
        return {
            statusCode: 500,
            body: `ERROR in I/O action: ${error.toString()}.`,
        };
    }
}

exports.main = main;
exports.getProducts = getProducts;
