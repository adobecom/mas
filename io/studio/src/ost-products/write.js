const stateLib = require('@adobe/aio-lib-state');
const zlib = require('zlib');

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

const paginatedOffers = (allProducts, landscape, locale, params, page = 0) => {
    const { AOS_URL, AOS_API_KEY } = params;
    const [, country] = locale.split('_');
    const offersEndpoint = `${AOS_URL}?country=${country}&merchant=ADOBE&service_providers=MERCHANDISING,PRODUCT_ARRANGEMENT_V2&locale=${locale}&api_key=${AOS_API_KEY}&landscape=${landscape}&page_size=100&page=${page}`;
    return fetch(offersEndpoint)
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
        const headers = params.__ow_headers ?? {};
        console.log(
            JSON.stringify({
                event: 'ost-products-write-request',
                activationId: process.env.__OW_ACTIVATION_ID,
                namespace: process.env.__OW_NAMESPACE,
                method: params.__ow_method,
                requestId: headers['x-request-id']?.slice(0, 128),
                forwardedFor: headers['x-forwarded-for']?.slice(0, 512),
                userAgent: headers['user-agent']?.slice(0, 512),
                origin: headers.origin?.slice(0, 256),
                caller: headers['x-ost-caller']?.slice(0, 128),
                githubRunId: headers['x-github-run-id']?.slice(0, 64),
                githubRunAttempt: headers['x-github-run-attempt']?.slice(0, 32),
                githubEvent: headers['x-github-event-name']?.slice(0, 64),
            }),
        );
        const { key, OST_WRITE_API_KEY, AOS_API_KEY } = params;
        if (!OST_WRITE_API_KEY || key !== OST_WRITE_API_KEY) {
            console.error('OST product refresh rejected: invalid or missing action api key');
            throw new Error('Invalid or missing action api key');
        }
        if (!AOS_API_KEY) {
            const error = new Error('Missing AOS API key');
            console.error(error.message);
            throw error;
        }
        const state = await stateLib.init();
        const combinedProducts = await getProducts(params);
        if (Object.keys(combinedProducts).length === 0) {
            throw new Error('OST product list is empty; existing cache was not updated.');
        }
        const ostResult = {
            combinedProducts,
            dateTime: new Date().toString(),
        };
        const compressed = zlib.brotliCompressSync(JSON.stringify(ostResult, null, 0)).toString('base64');
        // will be stored in state for a year. state is separated per workspace.
        await state.put('ostResult', compressed, { ttl: stateLib.MAX_TTL });
        console.log(
            JSON.stringify({
                event: 'ost-products-write-saved',
                activationId: process.env.__OW_ACTIVATION_ID,
                productCount: Object.keys(combinedProducts).length,
                dateTime: ostResult.dateTime,
            }),
        );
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
