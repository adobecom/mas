import { AuthManager } from '../lib/auth-manager.js';
import { StudioURLBuilder } from '../lib/studio-url-builder.js';
import { AOSClient } from '../services/aos-client.js';
import { requireIMSAuth } from '../lib/ims-validator.js';

async function main(params) {
    const { offerId, country = 'US', arrangementCode, __ow_headers } = params;

    try {
        const authError = await requireIMSAuth(__ow_headers);
        if (authError) {
            return authError;
        }

        if (!offerId) {
            return {
                statusCode: 400,
                body: { error: 'Offer ID is required' },
            };
        }

        const accessToken = __ow_headers.authorization.replace('Bearer ', '');

        const authManager = new AuthManager();
        authManager.setAccessToken(accessToken);

        const aosBaseUrl = params.AOS_URL || 'https://aos.adobe.io';
        const aosApiKey = params.AOS_API_KEY || '';
        const studioBaseUrl = params.STUDIO_BASE_URL || 'https://mas.adobe.com/studio.html';

        const aosClient = new AOSClient(authManager, {
            baseUrl: aosBaseUrl,
            apiKey: aosApiKey,
        });
        const urlBuilder = new StudioURLBuilder(studioBaseUrl);

        // AOS does not filter by offer id; arrangement_code is the filter it
        // honours. The release flow knows the product a turn before it asks
        // about the offer, so pass it through and this becomes a real lookup.
        const offer = await aosClient.getOffer(offerId, country, { arrangementCode });

        // Best effort: the offer details are still useful when AOS refuses the selector.
        let osi = null;
        let osiError;
        try {
            osi = await aosClient.createOfferSelector(offer);
        } catch (error) {
            osiError = error.message;
        }

        const studioLinks = urlBuilder.createOfferLinks({
            product_arrangement_code: offer.product_arrangement_code,
            customer_segment: offer.customer_segment,
            offer_type: offer.offer_type,
        });

        return {
            statusCode: 200,
            body: {
                success: true,
                operation: 'get_offer_by_id',
                offer,
                osi,
                ...(osiError && { osiError }),
                studioLinks,
            },
        };
    } catch (error) {
        console.error('Get offer by ID error:', error);
        return {
            statusCode: 500,
            body: { error: error.message },
        };
    }
}

export { main };
