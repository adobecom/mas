const DEFAULT_AOS_PARAMS = {
    buyingProgram: 'RETAIL',
    merchant: 'ADOBE',
    salesChannel: 'DIRECT',
};

/**
 * AOS (Adobe Offer System) Client
 * Handles offer search, retrieval, and offer selector operations
 */
export class AOSClient {
    constructor(authManager, config) {
        this.authManager = authManager;
        this.baseUrl = config.baseUrl || 'https://aos.adobe.io';
        this.apiKey = config.apiKey;
        this.landscape = config.landscape || 'PUBLISHED';
        this.environment = config.environment || 'PRODUCTION';
    }

    /**
     * Search offers via the legacy GET /offers endpoint that AOS actually
     * honours for product-arrangement-code lookups. The v3 POST path is
     * undocumented for arbitrary searches and silently returns empty when
     * service_providers/environment/landscape aren't set, so we mirror the
     * working pattern from the OST's AOS client (ost/src/utils/aos-client.js): GET, snake_case
     * query string, environment=PROD, landscape=PUBLISHED, comma-joined
     * arrangement_code, service_providers=PRICING.
     *
     * Returns an empty array on 404 and on missing-data so callers can render
     * a clean "no offers" state without failing the request.
     */
    async searchOffers(params) {
        const authHeader = await this.authManager.getAuthHeader();

        const arrangementCodes = Array.isArray(params.arrangementCode)
            ? params.arrangementCode.join(',')
            : params.arrangementCode;
        const pricePoint = Array.isArray(params.pricePoint) ? params.pricePoint.join(',') : params.pricePoint;

        const queryParams = {
            arrangement_code: arrangementCodes,
            buying_program: DEFAULT_AOS_PARAMS.buyingProgram,
            commitment: params.commitment,
            country: params.country || 'US',
            customer_segment: params.customerSegment,
            language: params.language || 'MULT',
            market_segment: params.marketSegment,
            merchant: DEFAULT_AOS_PARAMS.merchant,
            offer_type: params.offerType,
            price_point: pricePoint,
            sales_channel: DEFAULT_AOS_PARAMS.salesChannel,
            service_providers: 'PRICING',
            term: params.term,
            environment: 'PROD',
            landscape: 'PUBLISHED',
            page: '0',
            page_size: '1000',
        };

        const filtered = {};
        for (const [key, value] of Object.entries(queryParams)) {
            if (value !== undefined && value !== null && value !== '') {
                filtered[key] = String(value);
            }
        }
        const url = `${this.baseUrl}/offers?${new URLSearchParams(filtered).toString()}`;

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: authHeader,
                'x-api-key': this.apiKey,
            },
        });

        if (response.status === 404) {
            return [];
        }
        if (!response.ok) {
            const error = await response.json().catch(() => ({ message: response.statusText }));
            throw new Error(`AOS search failed: ${error.message || response.statusText}`);
        }

        const data = await response.json();
        const list = Array.isArray(data) ? data : data?.data || [];
        return this.enrichOffersWithPlanType(list);
    }

    /**
     * Fetch one offer by id.
     *
     * AOS does not filter by offer id on GET /offers. Measured 2026-09-02:
     * offer_id, offer_ids and offer_selector_ids are all ignored and the
     * endpoint answers with an unfiltered page, while POST /v3/offers is a 404.
     * arrangement_code is honoured, and asking by it returned 15 rows for one
     * product containing the wanted offer.
     *
     * So pass an arrangementCode whenever the caller has one: it turns a scan
     * of whatever AOS felt like returning into a real lookup. Without it we can
     * only page through the unfiltered list and hope the offer is on it, which
     * is why this used to report "not found" for offers that plainly exist.
     */
    async getOffer(offerId, country, { arrangementCode } = {}) {
        const authHeader = await this.authManager.getAuthHeader();

        const countries = ['US', country, 'CA', 'IN', 'GB', 'DE', 'FR', 'JP', 'AU'].filter(
            (c, i, arr) => c && arr.indexOf(c) === i,
        );
        const landscapes = ['PUBLISHED', 'DRAFT'];

        let lastError = null;
        let lastStatus = 0;
        let sawAnyOffer = false;

        for (const landscape of landscapes) {
            for (const c of countries) {
                const query = {
                    country: c,
                    environment: 'PROD',
                    landscape,
                    page: '0',
                    page_size: '100',
                };
                // Only narrow by something AOS honours. Do NOT add
                // buying_program/merchant/sales_channel here: those belong to
                // searchOffers, and on a lookup they excluded every offer
                // outside RETAIL and DIRECT.
                if (arrangementCode) {
                    query.arrangement_code = arrangementCode;
                    query.service_providers = 'PRICING';
                } else {
                    query.offer_id = offerId;
                }

                const url = `${this.baseUrl}/offers?${new URLSearchParams(query).toString()}`;
                try {
                    const response = await fetch(url, {
                        method: 'GET',
                        headers: {
                            Authorization: authHeader,
                            'x-api-key': this.apiKey,
                        },
                    });
                    if (response.ok) {
                        const data = await response.json();
                        const list = Array.isArray(data) ? data : data?.data || [];
                        if (list.length) sawAnyOffer = true;
                        // Exact match only. Without an arrangement code this
                        // list is whatever AOS returned rather than a filtered
                        // result, so taking list[0] would fabricate an answer.
                        const match = list.find((o) => o.offer_id === offerId);
                        if (match) return this.enrichOffersWithPlanType([match])[0];
                    } else {
                        lastStatus = response.status;
                        if (response.status !== 404) {
                            lastError = await response.json().catch(() => ({ message: response.statusText }));
                        }
                    }
                } catch (err) {
                    lastError = err;
                }
            }
        }

        console.error('[AOS] getOffer failed', {
            offerId,
            arrangementCode: arrangementCode ?? null,
            lastStatus,
            lastError: JSON.stringify(lastError),
        });
        if (!arrangementCode && sawAnyOffer) {
            // Be explicit that this was a scan, not a lookup, so the next
            // reader does not conclude the offer is missing from AOS.
            throw new Error(
                `Failed to get offer: AOS does not filter by offer id, and ${offerId} was not in the unfiltered results. ` +
                    'Retry with the product arrangement code.',
            );
        }
        throw new Error(`Failed to get offer: ${lastError?.message || `Offer ${offerId} not found`}`);
    }

    /**
     * Create (or fetch, AOS is idempotent) the offer selector id for an offer.
     * Mirrors ost/src/utils/aos-client.js resolveOfferSelector.
     */
    async createOfferSelector(offer) {
        if (offer.offer_type?.startsWith('fake-')) return offer.offer_type;
        const authHeader = await this.authManager.getAuthHeader();
        const marketSegment = Array.isArray(offer.market_segments) ? offer.market_segments[0] : offer.market_segments;
        const body = {
            product_arrangement_code: offer.product_arrangement_code,
            buying_program: offer.buying_program,
            commitment: offer.commitment,
            term: offer.term,
            customer_segment: offer.customer_segment,
            market_segment: marketSegment,
            sales_channel: offer.sales_channel,
            offer_type: offer.offer_type,
            price_point: offer.price_point,
            merchant: offer.merchant,
        };
        const response = await fetch(`${this.baseUrl}/offer_selectors?${new URLSearchParams({ api_key: this.apiKey })}`, {
            method: 'POST',
            headers: {
                Authorization: authHeader,
                'x-api-key': this.apiKey,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({ message: response.statusText }));
            throw new Error(`AOS createOfferSelector failed (${response.status}): ${error.message || response.statusText}`);
        }
        const data = await response.json();
        const id = data?.id ?? data?.data?.id;
        if (!id) throw new Error('AOS createOfferSelector returned no id');
        return id;
    }

    async resolveOfferSelector(offerSelectorId, country, { arrangementCode, verifyIdentity = false } = {}) {
        if (typeof offerSelectorId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(offerSelectorId)) return [];
        if (/^[0-9a-f]{32}$/i.test(offerSelectorId)) {
            const offer = await this.getOffer(offerSelectorId, country, { arrangementCode }).catch(() => null);
            return offer ? [offer] : [];
        }
        let verifiedOfferIds;
        if (verifyIdentity) {
            // Match the selector identity contract used by web-components/src/wcs.js.
            const query = new URLSearchParams({
                offer_selector_ids: offerSelectorId,
                country: country || 'US',
                locale: 'en_US',
                landscape: 'PUBLISHED',
                api_key: 'wcms-commerce-ims-ro-user-milo',
                language: 'MULT',
            });
            const response = await fetch(`https://www.adobe.com/web_commerce_artifact?${query}`, { credentials: 'omit' });
            if (!response.ok) return [];
            const data = await response.json();
            const resolved = Array.isArray(data.resolvedOffers) ? data.resolvedOffers : [];
            verifiedOfferIds = new Set(
                resolved
                    .filter(
                        (offer) => Array.isArray(offer.offerSelectorIds) && offer.offerSelectorIds.includes(offerSelectorId),
                    )
                    .map((offer) => offer.offerId)
                    .filter(Boolean),
            );
            if (!verifiedOfferIds.size) return [];
        }
        // AOS has no GET-selector-by-id route (`/offer_selectors/{id}` and
        // `/v3/offer-selectors/{id}` both 404 at the proxy). The supported way
        // to resolve an OSI is the same GET /offers endpoint used for search,
        // filtered by offer_selector_ids — it returns the full offer set with
        // merchandising copy, arrangement code, and pricing in one call.
        const authHeader = await this.authManager.getAuthHeader();
        const params = new URLSearchParams({
            offer_selector_ids: offerSelectorId,
            country: country || 'US',
            locale: 'en_US',
            service_providers: 'MERCHANDISING,PRODUCT_ARRANGEMENT_V2,PRICING',
        });
        const url = `${this.baseUrl}/offers?${params.toString()}`;

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: authHeader,
                'x-api-key': this.apiKey,
            },
        });

        if (response.status === 404) {
            return [];
        }
        if (!response.ok) {
            const error = await response.json().catch(() => ({ message: response.statusText }));
            throw new Error(`Failed to resolve offer selector: ${error.message || response.statusText}`);
        }

        const data = await response.json();
        let offers = Array.isArray(data) ? data : data?.data || [];

        if (verifiedOfferIds) offers = offers.filter((offer) => verifiedOfferIds.has(offer.offer_id));

        // AOS ignores an offer_selector_ids filter it does not recognise and
        // answers with an unfiltered page, the same way it does for offer_id.
        // Verified against the live service: a mistyped OSI and the literal
        // string "THIS_IS_NOT_A_REAL_OSI_AT_ALL_1234567890xyz" both returned
        // the same 20 offers across 19 products. Callers read offers[0], so
        // that silently became a Creative Cloud EDU Team card for someone
        // asking about Firefly.
        //
        // The offers name no selector, so coherence is the only signal we have:
        // a selector resolves offers for ONE product arrangement (its base,
        // trial and term variants). Spanning several means the filter was
        // dropped. Answer empty — callers already handle that, and a wrong
        // offer here becomes a wrong card.
        if (offers.length > 1) {
            const products = new Set(offers.map((o) => o?.product_arrangement_code).filter(Boolean));
            if (products.size > 1) {
                offers = [];
            }
        }

        if (offers.length === 0) {
            return [];
        }
        return this.enrichOffersWithPlanType(offers);
    }

    async validateOfferFields(fields = {}, arrangementCode, resolvedBySelector = new Map()) {
        const selectors = new Set();
        for (const [name, value] of Object.entries(fields ?? {})) {
            for (const entry of Array.isArray(value) ? value : [value]) {
                if (name === 'osi' && entry !== '' && entry != null) {
                    if (typeof entry !== 'string') return false;
                    entry.split(',').forEach((id) => selectors.add(id.trim()));
                }
                if (typeof entry === 'string') {
                    for (const match of entry.matchAll(/\bdata-wcs-osi\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
                        const ids = match[1] ?? match[2] ?? match[3];
                        if (ids) ids.split(',').forEach((id) => selectors.add(id.trim()));
                    }
                }
            }
        }
        for (const selector of selectors) {
            const offers = await this.resolveOfferSelector(selector, undefined, { arrangementCode, verifyIdentity: true });
            resolvedBySelector.set(selector, offers);
            if (
                !offers.length ||
                (arrangementCode && offers.some((offer) => offer.product_arrangement_code !== arrangementCode))
            )
                return false;
        }
        return true;
    }

    enrichOffersWithPlanType(offers) {
        return offers.map((offer) => ({
            ...offer,
            planType: this.calculatePlanType(offer.commitment, offer.term),
        }));
    }

    calculatePlanType(commitment, term) {
        if (commitment === 'YEAR' && term === 'MONTHLY') {
            return 'ABM';
        }
        if (commitment === 'YEAR' && term === 'ANNUAL') {
            return 'PUF';
        }
        if (commitment === 'MONTH' && term === 'MONTHLY') {
            return 'M2M';
        }
        if (commitment === 'PERPETUAL') {
            return 'PERPETUAL';
        }
        if (commitment === 'TERM_LICENSE' && term === 'P3Y') {
            return 'P3Y';
        }
        return 'UNKNOWN';
    }

    getCheckoutUrl(offerSelectorId, options = {}) {
        const baseUrl = 'https://commerce.adobe.com/checkout';
        const params = new URLSearchParams({
            osi: offerSelectorId,
            ...options,
        });

        return `${baseUrl}?${params.toString()}`;
    }
}
