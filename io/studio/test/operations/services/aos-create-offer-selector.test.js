import { expect } from 'chai';
import { AOSClient } from '../../../src/operations/services/aos-client.js';

const STUB_AUTH = { getAuthHeader: async () => 'Bearer fake-token' };
const OFFER = {
    product_arrangement_code: 'ccsn_direct_individual',
    buying_program: 'RETAIL',
    commitment: 'YEAR',
    term: 'MONTHLY',
    customer_segment: 'INDIVIDUAL',
    market_segments: ['COM'],
    sales_channel: 'DIRECT',
    offer_type: 'BASE',
    price_point: 'cc_regional_price',
    merchant: 'ADOBE',
};

describe('AOSClient.createOfferSelector', () => {
    const original = globalThis.fetch;
    const client = new AOSClient(STUB_AUTH, { baseUrl: 'https://aos.example.com', apiKey: 'test-key' });
    let call;

    afterEach(() => {
        globalThis.fetch = original;
    });

    it('posts the offer attributes and returns the id', async () => {
        globalThis.fetch = async (url, init) => {
            call = { url, init };
            return { ok: true, status: 200, json: async () => ({ id: 'OSI-1' }) };
        };
        expect(await client.createOfferSelector(OFFER)).to.equal('OSI-1');
        expect(call.url).to.equal('https://aos.example.com/offer_selectors?api_key=test-key');
        expect(call.init.method).to.equal('POST');
        const body = JSON.parse(call.init.body);
        expect(body.market_segment).to.equal('COM');
        expect(body.price_point).to.equal('cc_regional_price');
    });

    it('throws on an AOS error', async () => {
        globalThis.fetch = async () => ({
            ok: false,
            status: 403,
            statusText: 'Forbidden',
            json: async () => ({ message: 'nope' }),
        });
        let error;
        await client.createOfferSelector(OFFER).catch((e) => (error = e));
        expect(error.message).to.include('403');
    });
});
