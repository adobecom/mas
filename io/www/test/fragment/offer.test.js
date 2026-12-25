import { expect } from 'chai';
import sinon from 'sinon';
import zlib from 'zlib';
import { main as action, resetCache } from '../../src/fragment/pipeline.js';
import { clearSettingsCache } from '../../src/fragment/transformers/settings.js';
import { clearPromoCache } from '../../src/fragment/transformers/promotions.js';
import {
    clearBaselineCache,
    isOfferId,
    offersUrl,
    resolveOfferInfos,
    transformer as offerTransformer,
} from '../../src/fragment/transformers/offer.js';
import { mockDictionary } from './replace.test.js';
import SETTINGS_RESPONSE from './mocks/settings-sandbox.json' with { type: 'json' };
import FRAGMENT_RESPONSE_EN from './mocks/fragment-en-default.json' with { type: 'json' };
import { MockState } from './mocks/MockState.js';
import { createResponse } from './mocks/MockFetch.js';

const ODIN = 'https://odin.adobe.com/adobe/contentFragments';
const OSI = 'A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M';
const PA = 'phsp_direct_individual';
const CARD_MODEL = { id: 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NhcmQ' };
const COLLECTION_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24';
const OFFER_MODEL = { id: 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVy' };

const PS_ICON = 'https://mcs.odin.adobe.com/content/dam/mcs/en/icons/raw/svg/ps_appicon.svg';

const OFFER_BASELINE = {
    id: 'offer-baseline-id',
    path: `/content/dam/mas/offers/en_US/baselines/${PA}/baseline`,
    model: OFFER_MODEL,
    fields: {
        name: 'Photoshop',
        description: 'Photoshop',
        shortDescription: 'Edit photos and create art with Photoshop.',
        icons: [PS_ICON, 'https://mcs.odin.adobe.com/content/dam/mcs/en/icons/raw/48x48/ps_appicon_48x48.png'],
        paCode: PA,
    },
};

const FRAGMENT_BASELINE = {
    id: 'fragment-baseline-id',
    path: `/content/dam/mas/sandbox/en_US/baselines/plans/${PA}/baseline`,
    model: CARD_MODEL,
    fields: {
        variant: 'plans',
        cardTitle: 'Photoshop baseline',
        prices: `<span is="inline-price" data-wcs-osi="${OSI}"></span>`,
        variations: ['some-variation'],
    },
};

const EDU_BASELINE = {
    id: 'edu-baseline-id',
    path: `/content/dam/mas/sandbox/en_US/baselines/plans/${PA}/edu/baseline`,
    model: CARD_MODEL,
    fields: { cardTitle: 'Photoshop for students', eduNote: 'Students & teachers', variations: ['some-edu-variation'] },
};

const OFFER_ID = '257E1D82082387D152029F93C1030624';
const AOS = { AOS_URL: 'https://aos.example/offers', AOS_API_KEY: 'aos-key' };
const aosUrl = (offerId = OFFER_ID) => `https://aos.example/offers/${offerId}?country=US&landscape=PUBLISHED`;
const AOS_EDU_OFFER = [{ offer_id: OFFER_ID, product_arrangement_code: PA, market_segments: ['EDU'] }];

const PLANS_FOLDER = '/content/dam/mas/sandbox/en_US/baselines/plans';
const listing = (folder, cursor) => `${ODIN}/?path=${folder}&limit=50${cursor ? `&cursor=${cursor}` : ''}`;
// template folders may hold other fragments, only `<pa>/baseline` & `<pa>/<segment>/baseline` are baselines
const noise = (folder) => [
    { id: 'nested', path: `${folder}/${PA}/nested/fragment`, fields: {} },
    { id: 'other', path: `${folder}/${PA}/other`, fields: {} },
    { id: 'legacy', path: `${folder}/${PA}`, fields: {} },
    { id: 'too-deep', path: `${folder}/${PA}/edu/nested/baseline`, fields: {} },
];

const RESOLVED_OFFERS = [{ offerSelectorIds: [OSI], productArrangementCode: PA, marketSegments: ['COM'] }];
const EDU_RESOLVED_OFFERS = [{ offerSelectorIds: [OSI], productArrangementCode: PA, marketSegments: ['EDU'] }];

let fetchStub;
let state;

const isWcsCall = (url, osi = OSI) =>
    typeof url === 'string' && url.includes('web_commerce_artifact') && url.includes(`offer_selector_ids=${osi}`);

const wcsCalls = (osi = OSI) => fetchStub.getCalls().filter(({ args: [url] }) => isWcsCall(url, osi));

function mockOdin({
    offerBaseline = OFFER_BASELINE,
    fragmentBaseline = FRAGMENT_BASELINE,
    offerLocale = 'en_US',
    resolvedOffers = RESOLVED_OFFERS,
    enableBaselines = true,
} = {}) {
    mockDictionary(false, fetchStub);
    fetchStub
        .withArgs(`${ODIN}/byPath?path=/content/dam/mas/sandbox/settings/index`)
        .returns(createResponse(200, { id: 'settings-id' }));
    fetchStub.withArgs(`${ODIN}/settings-id?references=all-hydrated`).returns(createResponse(200, SETTINGS_RESPONSE));
    fetchStub.withArgs(`${ODIN}/?path=/content/dam/mas/promotions`).returns(createResponse(200, { items: [] }));
    fetchStub
        .withArgs(sinon.match((url) => typeof url === 'string' && url.includes('web_commerce_artifact')))
        .returns(createResponse(200, { resolvedOffers: [] }));
    fetchStub.withArgs(sinon.match((url) => isWcsCall(url))).returns(createResponse(200, { resolvedOffers }));
    if (offerBaseline) fetchStub.withArgs(offersUrl(offerLocale)).returns(createResponse(200, { [PA]: offerBaseline }));
    const plansItems = [...noise(PLANS_FOLDER), ...(fragmentBaseline ? [fragmentBaseline] : []), EDU_BASELINE];
    fetchStub.withArgs(listing(PLANS_FOLDER)).returns(createResponse(200, { items: plansItems }));
    fetchStub
        .withArgs(`${ODIN}/some-en-us-fragment?references=all-hydrated`)
        .returns(createResponse(200, { ...FRAGMENT_RESPONSE_EN, fields: { ...FRAGMENT_RESPONSE_EN.fields, enableBaselines } }));
}

async function getFragment(params) {
    const response = await action({ api_key: 'wcms-commerce-ims-ro-user-milo', ...params }, { state });
    const body =
        response.body?.length > 0
            ? JSON.parse(zlib.brotliDecompressSync(Buffer.from(response.body, 'base64')).toString('utf-8'))
            : undefined;
    return { ...response, body };
}

describe('isOfferId', () => {
    const cases = [
        ['257E1D82082387D152029F93C1030624', true],
        ['257E1D82082387D152029F93C103062', false],
        ['257E1D82082387D152029F93C10306245', false],
        ['257e1d82082387d152029f93c1030624', false],
        ['257E1D82082387D152029F93C103062G', false],
        [OSI, false],
        [undefined, false],
    ];
    for (const [offer, expected] of cases) {
        it(`${offer} -> ${expected}`, () => expect(isOfferId(offer)).to.equal(expected));
    }
});

describe('offer transformer', () => {
    beforeEach(() => {
        state = new MockState();
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake(() => createResponse(404, { detail: 'Not Found' }, 'Not Found'));
        clearSettingsCache();
        clearPromoCache();
        clearBaselineCache();
        resetCache();
    });

    afterEach(() => {
        fetchStub.restore();
    });

    describe('without fragment id', () => {
        it('returns 403 without unhandled rejections when WCS rejects offer-based request initialization', async () => {
            mockOdin();
            fetchStub
                .withArgs(sinon.match((url) => isWcsCall(url)))
                .returns(createResponse(403, { title: 'ErrInvalidAPIKey', error_code: 403003, message: 'API key is invalid' }));
            const unhandled = sinon.spy();
            process.on('unhandledRejection', unhandled);

            try {
                const response = await getFragment({ offer: OSI, template: 'plans', surface: 'sandbox', locale: 'en_US' });
                await new Promise((resolve) => setImmediate(resolve));
                expect(response.statusCode).to.equal(403);
                expect(response.body).to.deep.equal({ message: 'api_key not onboarded on WCS' });
                expect(unhandled.called).to.be.false;
            } finally {
                process.off('unhandledRejection', unhandled);
            }
        });

        it('keeps the offer baseline icon when higher layers deliver unset icons as empty arrays', async () => {
            const fields = { ...FRAGMENT_BASELINE.fields, mnemonicIcon: [], mnemonicAlt: [] };
            mockOdin({ fragmentBaseline: { ...FRAGMENT_BASELINE, fields } });
            const { body } = await getFragment({ offer: OSI, template: 'plans', surface: 'sandbox', locale: 'en_US' });
            expect(body.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Photoshop']);
        });

        it('uses the fragment baseline as main body, merged over the offer baseline', async () => {
            mockOdin();
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('fragment-baseline-id');
            expect(body.offerBaselineId).to.equal('offer-baseline-id');
            expect(body.fields.cardTitle).to.equal('Photoshop baseline');
            expect(body.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
            expect(body.fields.osi).to.equal(OSI);
            expect(body.wcs.prod[`${OSI}-us-mult`]).to.deep.equal(RESOLVED_OFFERS);
            expect(wcsCalls()).to.have.length(1);
            const fetched = (url) => fetchStub.getCalls().filter(({ args: [called] }) => called === url);
            expect(fetched(listing(PLANS_FOLDER))).to.have.length(1);
            expect(fetched(listing(PLANS_FOLDER))).to.have.length(1);
        });

        it('uses the market segment override of the fragment baseline as main body (EDU offer)', async () => {
            mockOdin({ resolvedOffers: EDU_RESOLVED_OFFERS });
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('edu-baseline-id');
            expect(body.offerBaselineId).to.equal('offer-baseline-id');
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(body.fields.cardTitle).to.equal('Photoshop for students');
            expect(body.fields.variant).to.equal('plans');
            expect(body.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
        });

        it('uses the market segment override even without fragment baseline', async () => {
            mockOdin({ resolvedOffers: EDU_RESOLVED_OFFERS, fragmentBaseline: null });
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('edu-baseline-id');
            expect(body.fragmentBaselineId).to.be.undefined;
            expect(body.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
        });

        it('ignores market segment overrides of other segments', async () => {
            mockOdin({ resolvedOffers: [{ ...RESOLVED_OFFERS[0], marketSegments: ['GOV'] }] });
            const { body } = await getFragment({ offer: OSI, template: 'plans', surface: 'sandbox', locale: 'en_US' });
            expect(body.id).to.equal('fragment-baseline-id');
            expect(body.fragmentSegmentBaselineId).to.be.undefined;
        });

        it('falls back to the offer baseline as main body', async () => {
            mockOdin({ fragmentBaseline: null });
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('offer-baseline-id');
            // MCS fields are mapped to card fields, the others (e.g. MCS description & blurb) are dropped
            expect(body.fields).to.deep.equal({
                cardTitle: 'Photoshop',
                mnemonicIcon: [PS_ICON],
                mnemonicAlt: ['Photoshop'],
                osi: OSI,
            });
            expect(body.fields.osi).to.equal(OSI);
            expect(body.wcs.prod[`${OSI}-us-mult`]).to.deep.equal(RESOLVED_OFFERS);
            expect(wcsCalls()).to.have.length(1);
        });

        describe('with an offer id', () => {
            const request = (offer = OFFER_ID) =>
                getFragment({ offer, template: 'plans', surface: 'sandbox', locale: 'en_US', ...AOS });

            it('selects baselines from the AOS offer, the main body osi driving prices', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
                const { statusCode, body } = await request();
                expect(statusCode).to.equal(200);
                expect(body.id).to.equal('edu-baseline-id');
                expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
                expect(body.offerBaselineId).to.equal('offer-baseline-id');
                expect(body.fields.osi).not.to.equal(OFFER_ID);
                expect(body.fields.eduNote).to.equal('Students & teachers');
                expect(wcsCalls(OFFER_ID)).to.have.length(0);
                resetCache();
                await request();
                const aosCalls = fetchStub.getCalls().filter(({ args: [url] }) => url === aosUrl());
                expect(aosCalls).to.have.length(1);
                // the api key is a header, out of the logged url & cache key
                expect(aosCalls[0].args[1].headers['x-api-key']).to.equal('aos-key');
                expect(aosCalls[0].args[1].redirect).to.equal('error');
            });

            it('returns 404 for an unknown offer id, looked up again once published', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(404, { status: 404 }, 'Not Found'));
                expect((await request()).statusCode).to.equal(404);
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
                const now = Date.now();
                const clock = sinon.stub(Date, 'now').returns(now + 2 * 60 * 1000);
                try {
                    resetCache();
                    // the expired 404 is served once while it is looked up again in the background
                    expect((await request()).statusCode).to.equal(404);
                    await new Promise((resolve) => setTimeout(resolve, 10));
                    resetCache();
                    const { statusCode, body } = await request();
                    expect(statusCode).to.equal(200);
                    expect(body.id).to.equal('edu-baseline-id');
                } finally {
                    clock.restore();
                }
            });

            it('returns 404 when AOS has no such offer in a 200', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, []));
                expect((await request()).statusCode).to.equal(404);
            });

            it('returns 503 when AOS answers a 200 that is not a list of offers', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, { offer_id: OFFER_ID }));
                expect((await request()).statusCode).to.equal(503);
            });

            it('selects the baselines without segment of an offer without market segment', async () => {
                mockOdin();
                fetchStub
                    .withArgs(aosUrl())
                    .returns(createResponse(200, [{ offer_id: OFFER_ID, product_arrangement_code: PA }]));
                const { statusCode, body } = await request();
                expect(statusCode).to.equal(200);
                expect(body.id).to.equal('fragment-baseline-id');
                expect(body.offerBaselineId).to.equal('offer-baseline-id');
                expect(body.fields.eduNote).to.be.undefined;
            });

            it('never logs the AOS api key', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
                const logs = [sinon.spy(console, 'log'), sinon.spy(console, 'info'), sinon.spy(console, 'error')];
                try {
                    await request();
                    const logged = logs.flatMap(({ args }) => args.flat().map(String)).join('\n');
                    expect(logged).to.include('starting request pipeline');
                    expect(logged).not.to.include(AOS.AOS_API_KEY);
                } finally {
                    logs.forEach((spy) => spy.restore());
                }
            });

            it('returns 503 when AOS fails or is not configured', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(500, {}, 'Internal Server Error'));
                expect((await request()).statusCode).to.equal(503);
                resetCache();
                const { statusCode } = await getFragment({
                    offer: OFFER_ID,
                    template: 'plans',
                    surface: 'sandbox',
                    locale: 'en_US',
                });
                expect(statusCode).to.equal(503);
            });

            it('does not deny the caller API key when the internal AOS key receives 403', async () => {
                mockOdin();
                fetchStub.withArgs(aosUrl()).returns(createResponse(403, { detail: 'Forbidden' }));
                expect((await request()).statusCode).to.equal(503);
                fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));

                expect((await request()).statusCode).to.equal(200);
            });
        });

        it('only maps the MCS fields an offer baseline has', async () => {
            const fields = { paCode: PA, description: 'Photoshop', icons: [PS_ICON] };
            mockOdin({ offerBaseline: { ...OFFER_BASELINE, fields } });
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.equal('offer-baseline-id');
            expect(body.fields.cardTitle).to.equal('Photoshop baseline');
            // no name: no alt text for the icon
            expect(body.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
            expect(body.fields).to.not.have.any.keys('mnemonicAlt', 'description', 'paCode', 'name');
        });

        it('maps an offer baseline without icons', async () => {
            mockOdin({ fragmentBaseline: null, offerBaseline: { ...OFFER_BASELINE, fields: { name: 'Photoshop' } } });
            const { body } = await getFragment({ offer: OSI, template: 'plans', surface: 'sandbox', locale: 'en_US' });
            expect(body.fields).to.deep.equal({ cardTitle: 'Photoshop', osi: OSI });
        });

        it('fetches the offer baselines of the default locale, en_US fallback included', async () => {
            mockOdin({ fragmentBaseline: null, offerLocale: 'fr_FR' });
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'fr_FR',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('offer-baseline-id');
        });

        it('lists every page of a baselines folder', async () => {
            mockOdin({ fragmentBaseline: null });
            fetchStub
                .withArgs(listing(PLANS_FOLDER))
                .returns(createResponse(200, { items: noise(PLANS_FOLDER), cursor: 'next' }));
            fetchStub.withArgs(listing(PLANS_FOLDER, 'next')).returns(createResponse(200, { items: [FRAGMENT_BASELINE] }));
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('fragment-baseline-id');
        });

        it('converts author-format (preview) listed baselines to card fields', async () => {
            mockOdin({ fragmentBaseline: null });
            const authorBaseline = {
                ...FRAGMENT_BASELINE,
                fields: [
                    { name: 'variant', values: ['plans'] },
                    { name: 'cardTitle', values: ['Preview title'] },
                    { name: 'mnemonicIcon', multiple: true, values: ['preview.svg'] },
                ],
            };
            fetchStub.withArgs(listing(PLANS_FOLDER)).returns(createResponse(200, { items: [authorBaseline] }));
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.fields.cardTitle).to.equal('Preview title');
            expect(body.fields.mnemonicIcon).to.deep.equal(['preview.svg']);
            expect(body.fields).to.not.have.property('0');
        });

        it('falls back to the offer baseline when the fragment baseline fails to load', async () => {
            mockOdin();
            fetchStub.withArgs(listing(PLANS_FOLDER)).returns(createResponse(500, { detail: 'boom' }, 'Internal Server Error'));
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('offer-baseline-id');
        });

        it('returns 404 when no baseline exists', async () => {
            mockOdin({ fragmentBaseline: null, offerBaseline: null });
            const { statusCode } = await getFragment({ offer: OSI, template: 'plans', surface: 'sandbox', locale: 'en_US' });
            expect(statusCode).to.equal(404);
        });

        it('returns 404 when the offer does not resolve', async () => {
            mockOdin();
            const { statusCode } = await getFragment({
                offer: 'unknown-osi',
                template: 'plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(404);
        });

        it('returns 400 when template or surface is missing', async () => {
            expect((await getFragment({ offer: OSI, surface: 'sandbox', locale: 'en_US' })).statusCode).to.equal(400);
            expect((await getFragment({ offer: OSI, template: 'plans', locale: 'en_US' })).statusCode).to.equal(400);
            expect(fetchStub.called).to.be.false;
        });

        it('returns 400 on invalid parameter values', async () => {
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: '../plans',
                surface: 'sandbox',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(400);
            expect(body.message).to.equal("invalid parameter 'template'");
        });

        it('returns 400 when the locale has no default locale on the surface', async () => {
            const result = await resolveOfferInfos({ offer: OSI, template: 'plans', surface: 'unknown', locale: 'xx_XX' });
            expect(result.status).to.equal(400);
        });
    });

    describe('with fragment id', () => {
        it('merges offer and fragment baselines under the requested fragment', async () => {
            mockOdin();
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', offer: OSI, locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal(FRAGMENT_RESPONSE_EN.id);
            expect(body.offerBaselineId).to.equal('offer-baseline-id');
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(body.fields.cardTitle).to.equal(FRAGMENT_RESPONSE_EN.fields.cardTitle ?? 'Photoshop baseline');
            // the fragment's own icons win over the offer baseline's, and so does their alt text
            expect(body.fields.mnemonicIcon).to.deep.equal(FRAGMENT_RESPONSE_EN.fields.mnemonicIcon);
            expect(body.fields.mnemonicAlt).to.deep.equal(FRAGMENT_RESPONSE_EN.fields.mnemonicAlt);
            expect(body.fields.osi).to.equal(OSI);
            expect(body.fields).not.to.have.property('variations');
            expect(wcsCalls()).to.have.length(1);
        });

        it('layers the market segment override between the fragment baseline and the fragment (EDU offer)', async () => {
            mockOdin({ resolvedOffers: EDU_RESOLVED_OFFERS });
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', offer: OSI, locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal(FRAGMENT_RESPONSE_EN.id);
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(body.fragmentSegmentBaselineId).to.equal('edu-baseline-id');
            expect(body.fields.eduNote).to.equal('Students & teachers');
            expect(body.fields.cardTitle).to.equal(FRAGMENT_RESPONSE_EN.fields.cardTitle);
            // the fragment's own icons win over the offer baseline's, and so does their alt text
            expect(body.fields.mnemonicIcon).to.deep.equal(FRAGMENT_RESPONSE_EN.fields.mnemonicIcon);
            expect(body.fields.mnemonicAlt).to.deep.equal(FRAGMENT_RESPONSE_EN.fields.mnemonicAlt);
            expect(body.fields).not.to.have.property('variations');
        });

        it('layers the baselines of an offer id, keeping the fragment osi', async () => {
            mockOdin();
            fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
            const { statusCode, body } = await getFragment({
                id: 'some-en-us-fragment',
                offer: OFFER_ID,
                template: 'plans',
                locale: 'en_US',
                ...AOS,
            });
            expect(statusCode).to.equal(200);
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(body.fragmentSegmentBaselineId).to.equal('edu-baseline-id');
            expect(body.fields.osi).to.equal(FRAGMENT_RESPONSE_EN.fields.osi);
        });

        it('rebuilds a response whose offer id failed to resolve once AOS recovers', async () => {
            mockOdin();
            fetchStub
                .withArgs(`${ODIN}/?path=/content/dam/mas/promotions&limit=50`)
                .returns(createResponse(200, { items: [] }));
            fetchStub.withArgs(aosUrl()).returns(createResponse(500, {}, 'Internal Server Error'));
            const params = { id: 'some-en-us-fragment', offer: OFFER_ID, template: 'plans', locale: 'en_US', ...AOS };
            const failed = await getFragment(params);
            expect(failed.statusCode).to.equal(200);
            expect(failed.body.fragmentBaselineId).to.be.undefined;
            fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
            // the degraded response was not stored: the same request is rebuilt
            const { body } = await getFragment(params);
            expect(body.fragmentSegmentBaselineId).to.equal('edu-baseline-id');
        });

        it('rebuilds a response whose offer id was not published yet once it is', async () => {
            mockOdin();
            fetchStub
                .withArgs(`${ODIN}/?path=/content/dam/mas/promotions&limit=50`)
                .returns(createResponse(200, { items: [] }));
            fetchStub.withArgs(aosUrl()).returns(createResponse(404, { status: 404 }, 'Not Found'));
            const params = { id: 'some-en-us-fragment', offer: OFFER_ID, template: 'plans', locale: 'en_US', ...AOS };
            const missing = await getFragment(params);
            expect(missing.statusCode).to.equal(200);
            expect(missing.body.fragmentBaselineId).to.be.undefined;
            fetchStub.withArgs(aosUrl()).returns(createResponse(200, AOS_EDU_OFFER));
            clearBaselineCache();
            // the response without baselines was not stored: the same request is rebuilt
            const { body } = await getFragment(params);
            expect(body.fragmentSegmentBaselineId).to.equal('edu-baseline-id');
        });

        it('skips baselines when an offer id does not resolve', async () => {
            mockOdin();
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', offer: OFFER_ID, locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.be.undefined;
            expect(body.fields.osi).to.equal(FRAGMENT_RESPONSE_EN.fields.osi);
        });

        it("resolves the fragment's own osi when only a template is requested", async () => {
            mockOdin();
            const fragmentOsi = FRAGMENT_RESPONSE_EN.fields.osi;
            fetchStub
                .withArgs(sinon.match((url) => isWcsCall(url, fragmentOsi)))
                .returns(createResponse(200, { resolvedOffers: [{ productArrangementCode: PA }] }));
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', template: 'plans', locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.fields.osi).to.equal(fragmentOsi);
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(wcsCalls(fragmentOsi)).to.have.length(1);
        });

        it('ignores baselines when the offer does not resolve', async () => {
            mockOdin();
            const { statusCode, body } = await getFragment({
                id: 'some-en-us-fragment',
                offer: 'unknown-osi',
                locale: 'en_US',
            });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.be.undefined;
            expect(body.fields.osi).to.equal('unknown-osi');
        });

        it("looks baselines up with the fragment's own osi & variant", async () => {
            mockOdin();
            const fragmentOsi = FRAGMENT_RESPONSE_EN.fields.osi;
            fetchStub
                .withArgs(sinon.match((url) => isWcsCall(url, fragmentOsi)))
                .returns(createResponse(200, { resolvedOffers: [{ productArrangementCode: PA }] }));
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.equal('offer-baseline-id');
            expect(body.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(body.fields.osi).to.equal(fragmentOsi);
            expect(wcsCalls(fragmentOsi)).to.have.length(1);
        });

        it("skips baselines when the fragment's offer does not resolve", async () => {
            mockOdin();
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.be.undefined;
            expect(body.fields.osi).to.equal(FRAGMENT_RESPONSE_EN.fields.osi);
        });

        it('skips baselines when the fragment has no osi', async () => {
            const promises = {
                requestInfos: Promise.resolve({ status: 200 }),
                defaultLanguage: Promise.resolve({ status: 200, body: { fields: {} } }),
            };
            expect(await offerTransformer.init({ promises })).to.be.null;
        });

        it('skips baselines, without any baseline request, when the fragment does not enable them', async () => {
            mockOdin({ enableBaselines: false });
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', offer: OSI, locale: 'en_US' });
            expect(statusCode).to.equal(200);
            expect(body.offerBaselineId).to.be.undefined;
            expect(body.fragmentBaselineId).to.be.undefined;
            expect(body.fields.cardTitle).to.equal(FRAGMENT_RESPONSE_EN.fields.cardTitle);
            const urls = fetchStub.getCalls().map(({ args: [url] }) => url);
            expect(urls).to.not.include(listing(PLANS_FOLDER));
            expect(urls).to.not.include(offersUrl('en_US'));
        });

        it('skips baselines when the fragment fails to load', async () => {
            const promises = { defaultLanguage: Promise.resolve({ status: 404 }) };
            expect(await offerTransformer.init({ id: 'some', offer: OSI, promises })).to.be.null;
        });
    });

    describe('surface resolution', () => {
        const stateWithSurfaces = async () => {
            await state.put(
                'configuration',
                JSON.stringify({ apiKeySurfaces: { 'wcms-commerce-ims-ro-user-milo': 'sandbox' } }),
            );
            return state;
        };

        it("falls back on the api key's surface without id nor surface parameter", async () => {
            mockOdin();
            const state = await stateWithSurfaces();
            const { statusCode, body } = await getFragment({ offer: OSI, template: 'plans', locale: 'en_US', state });
            expect(statusCode).to.equal(200);
            expect(body.id).to.equal('fragment-baseline-id');
        });

        it("returns 404 when the requested surface differs from the api key's", async () => {
            const state = await stateWithSurfaces();
            const { statusCode, body } = await getFragment({
                offer: OSI,
                template: 'plans',
                surface: 'acom',
                locale: 'en_US',
                state,
            });
            expect(statusCode).to.equal(404);
            expect(body.message).to.equal("surface 'acom' is not available for this api_key");
            expect(fetchStub.called).to.be.false;
        });

        it("returns 404 when the requested surface differs from the fragment's", async () => {
            mockOdin();
            const { statusCode } = await getFragment({ id: 'some-en-us-fragment', surface: 'acom', locale: 'en_US' });
            expect(statusCode).to.equal(404);
        });

        it("serves the fragment when the requested surface is the fragment's", async () => {
            mockOdin();
            const { statusCode } = await getFragment({ id: 'some-en-us-fragment', surface: 'sandbox', locale: 'en_US' });
            expect(statusCode).to.equal(200);
        });

        it("prefers the fragment's surface over the api key's", async () => {
            mockOdin();
            await state.put('configuration', JSON.stringify({ apiKeySurfaces: { 'wcms-commerce-ims-ro-user-milo': 'acom' } }));
            const { statusCode, body } = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', state });
            expect(statusCode).to.equal(200);
            expect(body.path).to.equal(FRAGMENT_RESPONSE_EN.path);
        });
    });

    describe('collection', () => {
        const OTHER_OSI = 'other-photoshop-osi';
        const card = (id, fields) => ({
            type: 'content-fragment',
            value: { id, path: `/content/dam/mas/sandbox/en_US/${id}`, model: CARD_MODEL, fields },
        });
        const COLLECTION = {
            id: 'collection-id',
            path: '/content/dam/mas/sandbox/en_US/my-collection',
            model: { id: COLLECTION_MODEL_ID },
            fields: { enableBaselines: true, cards: ['card-1', 'card-2', 'card-3', 'card-4', 'missing-card'] },
            references: {
                'card-1': card('card-1', { variant: 'plans', osi: OSI, cardTitle: 'own title' }),
                'card-2': card('card-2', { variant: 'plans', osi: OSI }),
                'card-3': card('card-3', { variant: 'mini', osi: OTHER_OSI }),
                'card-4': card('card-4', { variant: 'plans' }),
            },
            referencesTree: ['card-1', 'card-2', 'card-3', 'card-4', 'missing-card'].map((identifier) => ({
                fieldName: 'cards',
                identifier,
                referencesTree: [],
            })),
        };
        const MINI_LISTING = listing('/content/dam/mas/sandbox/en_US/baselines/mini');
        const callsTo = (url) => fetchStub.getCalls().filter(({ args: [called] }) => called === url);

        beforeEach(() => {
            mockOdin();
            fetchStub.withArgs(`${ODIN}/collection-id?references=all-hydrated`).returns(createResponse(200, COLLECTION));
            fetchStub
                .withArgs(sinon.match((url) => isWcsCall(url, OTHER_OSI)))
                .returns(createResponse(200, { resolvedOffers: RESOLVED_OFFERS }));
            fetchStub.withArgs(MINI_LISTING).returns(createResponse(200, { items: [] }));
        });

        it('resolves baselines of each card, requesting each offer & baseline once', async () => {
            const { statusCode, body } = await getFragment({ id: 'collection-id', locale: 'en_US' });
            expect(statusCode).to.equal(200);
            const [card1, card2, card3, card4] = ['card-1', 'card-2', 'card-3', 'card-4'].map(
                (id) => body.references[id].value,
            );
            expect(card1.fields.cardTitle).to.equal('own title');
            expect(card1.fragmentBaselineId).to.equal('fragment-baseline-id');
            expect(card2.fields.cardTitle).to.equal('Photoshop baseline');
            expect(card2.fields.mnemonicIcon).to.deep.equal([PS_ICON]);
            expect(card3.offerBaselineId).to.equal('offer-baseline-id');
            expect(card3.fragmentBaselineId).to.be.undefined;
            expect(card4.offerBaselineId).to.be.undefined;
            expect(body.offerBaselineId).to.be.undefined;
            expect(wcsCalls()).to.have.length(1);
            expect(wcsCalls(OTHER_OSI)).to.have.length(1);
            expect(callsTo(listing(PLANS_FOLDER))).to.have.length(1);
            expect(callsTo(MINI_LISTING)).to.have.length(1);
            expect(callsTo(offersUrl('en_US'))).to.have.length(1);
        });

        it('caches baselines and their absence across requests', async () => {
            await getFragment({ id: 'collection-id', locale: 'en_US' });
            await getFragment({ id: 'collection-id', locale: 'en_US' });
            expect(callsTo(MINI_LISTING)).to.have.length(1);
            expect(callsTo(listing(PLANS_FOLDER))).to.have.length(1);
            expect(callsTo(offersUrl('en_US'))).to.have.length(1);
        });

        it('prefetches baseline offers for cards introduced by the selected collection promo', async () => {
            const collection = {
                ...COLLECTION,
                fields: { enableBaselines: true, cards: ['card-1'] },
                references: { 'card-1': COLLECTION.references['card-1'] },
                referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
            };
            const variation = {
                id: 'promo-collection',
                path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-collection',
                model: { id: COLLECTION_MODEL_ID },
                fields: { cards: ['promo-card'] },
            };
            fetchStub.withArgs(`${ODIN}/collection-id?references=all-hydrated`).returns(createResponse(200, collection));
            fetchStub.withArgs(listing('/content/dam/mas/promotions')).returns(
                createResponse(200, {
                    items: [
                        {
                            id: 'proj-1',
                            path: '/content/dam/mas/promotions/black-friday',
                            fields: {
                                surfaces: ['sandbox'],
                                startDate: '2020-01-01T00:00:00Z',
                                endDate: '2099-12-31T23:59:59Z',
                                tags: ['mas:promotion/black-friday'],
                            },
                        },
                    ],
                }),
            );
            fetchStub.withArgs(`${ODIN}/proj-1?references=all-hydrated`).returns(
                createResponse(200, {
                    fields: { fragments: [collection.id], promoCode: 'PROMO10', offers: [], title: null },
                    references: {
                        [collection.id]: {
                            type: 'content-fragment',
                            value: { id: collection.id, path: collection.path, fields: {} },
                        },
                    },
                }),
            );
            fetchStub
                .withArgs(listing('/content/dam/mas/sandbox/en_US/promotions/black-friday'))
                .returns(createResponse(200, { items: [variation] }));
            fetchStub.withArgs(`${ODIN}/${variation.id}?references=all-hydrated`).returns(
                createResponse(200, {
                    ...variation,
                    references: {
                        'promo-card': card('promo-card', {
                            variant: 'mini',
                            osi: OTHER_OSI,
                            promoCode: 'COLLECTION-PROMO',
                            prices: `<span data-wcs-osi="${OTHER_OSI}"></span>`,
                        }),
                    },
                    referencesTree: [{ fieldName: 'cards', identifier: 'promo-card', referencesTree: [] }],
                }),
            );

            const { statusCode, body } = await getFragment({ id: collection.id, locale: 'en_US' });

            expect(statusCode).to.equal(200);
            expect(body.references).to.have.all.keys('promo-card');
            expect(body.references['promo-card'].value.offerBaselineId).to.equal(OFFER_BASELINE.id);
            expect(wcsCalls()).to.have.length(0);
            expect(wcsCalls(OTHER_OSI)).to.have.length(1);
            expect(body.wcs.prod).to.have.all.keys(`${OTHER_OSI}-us-mult-collection-promo`);
        });

        it('looks up baselines of cards a variation brings, even without references tree entry', async () => {
            const collection = {
                ...COLLECTION,
                fields: { enableBaselines: true, cards: ['card-1'], variations: ['collection-be'] },
                references: {
                    'card-1': COLLECTION.references['card-1'],
                    'card-5': card('card-5', { variant: 'mini', osi: OSI }),
                    'collection-be': {
                        type: 'content-fragment',
                        value: {
                            id: 'collection-be',
                            path: '/content/dam/mas/sandbox/en_BE/my-collection',
                            model: { id: COLLECTION_MODEL_ID },
                            fields: { cards: ['card-1', 'card-5'] },
                        },
                    },
                },
                referencesTree: [
                    { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                    { fieldName: 'variations', identifier: 'collection-be', referencesTree: [] },
                ],
            };
            fetchStub.withArgs(`${ODIN}/collection-id?references=all-hydrated`).returns(createResponse(200, collection));
            const { statusCode } = await getFragment({ id: 'collection-id', locale: 'en_BE' });
            expect(statusCode).to.equal(200);
            expect(callsTo(MINI_LISTING)).to.have.length(1);
            expect(callsTo(listing(PLANS_FOLDER))).to.have.length(1);
        });

        for (const [country, pzn, expectedCalls] of [
            ['US', undefined, 0],
            ['BE', undefined, 1],
            ['US', 'country/BE', 0],
        ]) {
            it(`only prefetches offers from the matching grouped collection for ${country}${pzn ? ' with invalid pzn' : ''}`, async () => {
                const collection = {
                    ...COLLECTION,
                    fields: { enableBaselines: true, cards: ['card-1'], variations: ['grouped'] },
                    references: {
                        'card-1': COLLECTION.references['card-1'],
                        'card-5': card('card-5', {
                            variant: 'mini',
                            osi: OTHER_OSI,
                            promoCode: 'GROUPED-PROMO',
                        }),
                        nested: {
                            type: 'content-fragment',
                            value: {
                                id: 'nested',
                                path: '/content/dam/mas/sandbox/en_US/nested',
                                fields: { cards: ['card-5'] },
                            },
                        },
                        grouped: {
                            type: 'content-fragment',
                            value: {
                                id: 'grouped',
                                path: '/content/dam/mas/sandbox/en_US/my-collection/pzn/be',
                                fields: {
                                    cards: ['card-1'],
                                    collections: ['nested'],
                                    pznTags: ['mas:pzn/country/BE'],
                                },
                            },
                        },
                    },
                    referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
                };
                fetchStub.withArgs(`${ODIN}/collection-id?references=all-hydrated`).returns(createResponse(200, collection));

                const { statusCode, body } = await getFragment({ id: 'collection-id', locale: 'en_US', country, pzn });

                expect(statusCode).to.equal(200);
                expect(wcsCalls(OTHER_OSI)).to.have.length(expectedCalls);
                expect(callsTo(MINI_LISTING)).to.have.length(expectedCalls);
                expect(Object.keys(body.wcs.prod).filter((key) => key.includes('grouped-promo'))).to.have.length(expectedCalls);
            });
        }

        it('retries offer baselines that failed to load on the next request', async () => {
            fetchStub.withArgs(offersUrl('en_US')).returns(createResponse(500, { detail: 'boom' }, 'Internal Server Error'));
            const failed = await getFragment({ id: 'collection-id', locale: 'en_US' });
            expect(failed.statusCode).to.equal(200);
            expect(failed.body.references['card-3'].value.offerBaselineId).to.be.undefined;
            expect(failed.body.references['card-2'].value.fragmentBaselineId).to.equal('fragment-baseline-id');
            fetchStub.withArgs(offersUrl('en_US')).returns(createResponse(200, { [PA]: OFFER_BASELINE }));
            // the degraded response was not stored: the same request is rebuilt
            const { body } = await getFragment({ id: 'collection-id', locale: 'en_US' });
            expect(body.references['card-3'].value.offerBaselineId).to.equal('offer-baseline-id');
        });
    });

    it('process leaves context untouched without init result', async () => {
        const context = { promises: { offer: Promise.resolve(null) } };
        expect(await offerTransformer.process(context)).to.equal(context);
    });
});
