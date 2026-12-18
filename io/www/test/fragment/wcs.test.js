import { expect } from 'chai';
import sinon from 'sinon';
import {
    MAS_ELEMENT_REGEXP,
    transformer as wcs,
    substituteOsi,
    scanMasElements,
    updateOffers,
    buildOfferMapping,
    resolveOfferSubstituteMap,
    clearOfferMappingCache,
    computeWcsCaches,
    clearWcsCache,
} from '../../src/fragment/transformers/wcs.js';
import { createResponse } from './mocks/MockFetch.js';
import FRAGMENT from './mocks/fragment.json' with { type: 'json' };
import {
    ApiKeyNotOnboardedError,
    resetCache as resetConfiguration,
    validateApiKey,
} from '../../src/fragment/utils/configuration.js';

const CONFIGURATION = () => [
    {
        wcsURL: 'https://www.adobe.com/web_commerce_artifact',
        env: 'prod',
    },
];

describe('WCS onboarding failures', () => {
    let fetchStub;
    const context = () => ({
        api_key: 'AdobeExpressWeb',
        locale: 'en_US',
        wcsConfiguration: [
            ...CONFIGURATION(),
            { env: 'stage', wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage' },
        ],
    });

    beforeEach(() => {
        resetConfiguration();
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake(
            () =>
                new Response(
                    JSON.stringify({
                        title: 'ErrInvalidAPIKey',
                        status: 403,
                        error_code: 403003,
                        message: 'API key is invalid',
                    }),
                    { status: 403 },
                ),
        );
    });

    afterEach(() => {
        fetchStub.restore();
        resetConfiguration();
    });

    for (const optional of [false, true]) {
        it(`propagates 403 for an ${optional ? 'optional' : 'required'} lookup without trying another WCS environment`, async () => {
            const error = await computeWcsCaches([{ osi: 'test-osi', optional }], context()).catch((error) => error);

            expect(error).to.be.instanceOf(ApiKeyNotOnboardedError);
            expect(fetchStub.callCount).to.equal(1);
            expect(validateApiKey(context()).statusCode).to.equal(403);
        });
    }

    it('preserves preview behavior without denying the API key', async () => {
        const caches = await computeWcsCaches([{ osi: 'test-osi' }], {
            ...context(),
            preview: true,
            DEFAULT_HEADERS: { Accept: 'application/json' },
        });

        expect(caches).to.deep.equal({ prod: {}, 'stage-legacy': {} });
        expect(validateApiKey(context()).statusCode).to.equal(200);
    });

    it('logs unexpected cache assembly errors and continues with the next WCS environment', async () => {
        const output = sinon.stub(console, 'error');
        const prefetched = { prod: {} };
        Object.defineProperty(prefetched.prod, 'test-osi-us-mult', {
            get() {
                throw new Error('unreadable prefetched offers');
            },
        });
        fetchStub.callsFake(() => createResponse(200, { resolvedOffers: [{ offerId: 'stage-offer' }] }));

        try {
            const caches = await computeWcsCaches([{ osi: 'test-osi' }], context(), prefetched);

            expect(caches).to.deep.equal({ 'stage-legacy': { 'test-osi-us-mult': [{ offerId: 'stage-offer' }] } });
            expect(output.calledWithMatch('Error computing WCS cache for prod: unreadable prefetched offers')).to.be.true;
            expect(validateApiKey(context()).statusCode).to.equal(200);
        } finally {
            output.restore();
        }
    });

    it('does not deny a production key rejected only by stage', async () => {
        const degraded = new Set();
        fetchStub
            .withArgs(sinon.match((url) => new URL(url).hostname === 'www.adobe.com'))
            .callsFake(() => createResponse(200, { resolvedOffers: [{ offerId: 'production-offer' }] }));

        const caches = await computeWcsCaches([{ osi: 'test-osi' }], {
            ...context(),
            degraded,
            wcsConfiguration: [...context().wcsConfiguration].reverse(),
        });

        expect(caches.prod['test-osi-us-mult']).to.deep.equal([{ offerId: 'production-offer' }]);
        expect(caches['stage-legacy']).to.deep.equal({});
        expect(validateApiKey(context()).statusCode).to.equal(200);
        expect(degraded.size).to.equal(0);
    });

    it('does not treat a late optional stage denial as a production denial', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let releaseStage;
        const stage = new Promise((resolve) => (releaseStage = resolve));
        fetchStub.callsFake((url) =>
            new URL(url).hostname === 'www.adobe.com' ? createResponse(200, { resolvedOffers: [] }) : stage,
        );
        const pending = computeWcsCaches([{ osi: 'test-osi', optional: true }], {
            ...context(),
            wcsConfiguration: [...context().wcsConfiguration].reverse(),
        });

        try {
            await clock.tickAsync(1000);
            await pending;
            releaseStage(new Response(JSON.stringify({ title: 'ErrInvalidAPIKey', error_code: 403003 }), { status: 403 }));
            await clock.tickAsync(0);

            expect(validateApiKey(context()).statusCode).to.equal(200);
        } finally {
            await clock.runAllAsync();
            clock.restore();
        }
    });

    for (const body of [
        { detail: 'Forbidden' },
        { title: 'ErrInvalidAPIKey', error_code: 403999 },
        { title: 'FirewallDenied', error_code: 403003 },
        '<html>Access Denied</html>',
        null,
    ]) {
        it(`does not deny the key for an unrecognized production 403: ${JSON.stringify(body)}`, async () => {
            fetchStub.callsFake(() => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 403 }));
            const degraded = new Set();

            const caches = await computeWcsCaches([{ osi: 'test-osi' }], { ...context(), degraded });

            expect(caches).to.deep.equal({ prod: {}, 'stage-legacy': {} });
            expect(validateApiKey(context()).statusCode).to.equal(200);
            expect(degraded).to.include('wcs test-osi');
        });
    }

    it('propagates 403 immediately rather than waiting for another lookup to time out', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const rejected = sinon.spy();
        fetchStub.withArgs(sinon.match((url) => url.includes('offer_selector_ids=slow'))).returns(new Promise(() => {}));
        const pending = computeWcsCaches([{ osi: 'rejected' }, { osi: 'slow' }], {
            ...context(),
            networkConfig: { fetchTimeout: 1000, retries: 1, retryDelay: 0 },
        }).catch((error) => {
            rejected(error);
            return error;
        });

        try {
            await clock.tickAsync(0);
            expect(rejected.calledOnce).to.be.true;
            expect(rejected.firstCall.args[0]).to.be.instanceOf(ApiKeyNotOnboardedError);
        } finally {
            await clock.runAllAsync();
            await pending;
            clock.restore();
        }
    });
});

describe('fragment commerce market', () => {
    it('propagates the resolved pricing country to collection cards without losing their settings', async () => {
        const context = {
            locale: 'es_PR',
            country: 'PR',
            wcsCountry: 'US',
            body: {
                fields: { prices: '<span is="inline-price" data-wcs-osi="ROOT"></span>' },
                settings: { displayAnnual: true },
                references: {
                    card: {
                        value: {
                            fields: { prices: '<span is="inline-price" data-wcs-osi="CARD"></span>' },
                            settings: { hideTrialCTAs: true },
                        },
                    },
                    unpriced: { value: { fields: { cardTitle: 'No price' } } },
                    tag: { value: { title: 'Tag' } },
                },
            },
            promises: { wcs: Promise.resolve([]) },
        };

        const { body } = await wcs.process(context);

        expect(body.settings).to.deep.equal({ displayAnnual: true, market: 'US' });
        expect(body.references.card.value.settings).to.deep.equal({ hideTrialCTAs: true, market: 'US' });
        expect(body.references.unpriced.value).not.to.have.property('settings');
        expect(body.references.tag.value).to.deep.equal({ title: 'Tag' });
    });

    it('does not add settings to a collection without its own commerce elements', () => {
        const context = {
            country: 'BR',
            body: {
                fields: { cards: ['card'] },
                references: {
                    card: { value: { fields: { ctas: '<a is="checkout-link" data-wcs-osi="CARD">Buy</a>' } } },
                },
            },
        };

        updateOffers(context);

        expect(context.body).not.to.have.property('settings');
        expect(context.body.references.card.value.settings).to.deep.equal({ market: 'BR' });
    });

    it('exposes the market for settings-only prices', () => {
        const context = {
            country: 'PR',
            wcsCountry: 'US',
            body: { fields: {}, settings: { addon: '<span is="inline-price" data-wcs-osi="ADDON"></span>' } },
        };

        updateOffers(context);

        expect(context.body.settings.market).to.equal('US');
    });

    it('does not change settings without commerce elements', () => {
        const context = { country: 'BR', body: { fields: {}, settings: { displayAnnual: true } } };

        updateOffers(context);

        expect(context.body.settings).to.deep.equal({ displayAnnual: true });
    });
});

describe('Orion WCS prefill', () => {
    let fetchStub;
    const tokens = [{ osi: 'test-osi' }];
    const configuration = [
        ...CONFIGURATION(),
        { env: 'stage', wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage', landscape: 'ALL' },
    ];
    const context = {
        api_key: 'testing_wcs',
        locale: 'en_GB',
        wcsConfiguration: configuration,
    };
    const key = 'test-osi-gb';

    beforeEach(() => {
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            const latest = new URL(url).searchParams.get('serveLatest') === 'true';
            return createResponse(200, {
                resolvedOffers: ['EN', 'MULT'].map((language) => ({
                    offerId: `${latest ? 'orion' : 'legacy'}-${language}`,
                    language,
                })),
            });
        });
    });

    afterEach(() => {
        fetchStub.restore();
    });

    for (const value of ['true', true, 'false', false]) {
        it(`forwards serveLatest to all WCS environments for ${JSON.stringify(value)}`, async () => {
            await computeWcsCaches(tokens, { ...context, serveLatest: value });
            const urls = fetchStub.getCalls().map(({ args: [url] }) => new URL(url));
            expect(urls.find(({ hostname }) => hostname === 'www.stage.adobe.com').searchParams.get('serveLatest')).to.equal(
                String(value),
            );
            expect(urls.find(({ hostname }) => hostname === 'www.adobe.com').searchParams.get('serveLatest')).to.equal(
                String(value),
            );
        });
    }

    for (const value of [undefined, 'on']) {
        it(`defaults only stage to legacy for ${JSON.stringify(value)}`, async () => {
            await computeWcsCaches(tokens, { ...context, serveLatest: value });
            const urls = fetchStub.getCalls().map(({ args: [url] }) => new URL(url));
            expect(urls.find(({ hostname }) => hostname === 'www.stage.adobe.com').searchParams.get('serveLatest')).to.equal(
                'false',
            );
            expect(urls.find(({ hostname }) => hostname === 'www.adobe.com').searchParams.has('serveLatest')).to.be.false;
        });
    }

    it('separates latest prefill from normal stage offers while preserving EN and MULT', async () => {
        const caches = await computeWcsCaches(tokens, { ...context, serveLatest: 'true' });
        expect(caches).not.to.have.property('stage');
        expect(caches['stage-latest'][key]).to.deep.equal([
            { offerId: 'orion-EN', language: 'EN' },
            { offerId: 'orion-MULT', language: 'MULT' },
        ]);
        expect(caches['prod-latest'][key].map(({ offerId }) => offerId)).to.deep.equal(['orion-EN', 'orion-MULT']);
    });

    it('does not reuse normal prefetched stage offers in latest mode', async () => {
        const caches = await computeWcsCaches(
            tokens,
            { ...context, serveLatest: 'true' },
            { stage: { [key]: [{ offerId: 'legacy' }] } },
        );
        expect(caches['stage-latest'][key][0].offerId).to.equal('orion-EN');
    });

    it('does not reuse latest prefetched offers in normal mode', async () => {
        const caches = await computeWcsCaches(tokens, context, {
            'stage-latest': { [key]: [{ offerId: 'orion' }] },
        });
        expect(caches['stage-legacy'][key][0].offerId).to.equal('legacy-EN');
    });

    it('does not reuse default production prefill for explicit legacy selection', async () => {
        const caches = await computeWcsCaches(
            tokens,
            { ...context, serveLatest: false },
            {
                prod: { [key]: [{ offerId: 'default' }] },
                stage: { [key]: [{ offerId: 'default' }] },
            },
        );
        expect(caches['prod-legacy'][key][0].offerId).to.equal('legacy-EN');
        expect(caches['stage-legacy'][key][0].offerId).to.equal('legacy-EN');
        expect(fetchStub.callCount).to.equal(2);
    });

    it('reuses latest offers fetched earlier in the fragment pipeline', async () => {
        const latestContext = { ...context, serveLatest: 'true' };
        const prefetched = await computeWcsCaches(tokens, latestContext);
        fetchStub.resetHistory();
        expect(await computeWcsCaches(tokens, latestContext, prefetched)).to.deep.equal(prefetched);
        expect(fetchStub.callCount).to.equal(0);
    });
});

describe('MAS_ELEMENT_REGEXP', function () {
    it('should match a span with osi', function () {
        const span = '<span data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M" data-blah="blah"></span>';
        const matches = span.matchAll(MAS_ELEMENT_REGEXP);
        expect(matches).to.not.be.null;
        expect([...matches][0].groups.osi).to.equal('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M');
    });

    it('should match an a with promo code and osi', function () {
        const span = '<a data-promotion-code="blah" data-foo="bar" data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M">';
        const matches = span.matchAll(MAS_ELEMENT_REGEXP);
        expect(matches).to.not.be.null;
        const groups = [...matches][0].groups;
        expect(groups.osi).to.equal('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M');
    });
});

describe('wcs typical cases', function () {
    let context = {};
    let fetchStub;

    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
        context = {
            api_key: 'testing_wcs',
            locale: 'en_US',
        };
        context.body = FRAGMENT;
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('should parse fragment and call related items  with en_US, putting them in a map with right env', async function () {
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M') &&
                        url.includes('country=US') &&
                        url.includes('locale=en_US') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('api_key=testing_wcs') &&
                        url.includes('language=MULT') &&
                        url.includes('promotion_code=UPT_PROMO-1'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ') &&
                        url.includes('country=US') &&
                        url.includes('locale=en_US') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('promotion_code=NICOPROMO') &&
                        url.includes('api_key=testing_wcs') &&
                        url.includes('language=MULT'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ foo: 'bar' }] }));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=anotherOsiForUpt') &&
                        url.includes('country=US') &&
                        url.includes('locale=en_US') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('promotion_code=UPT_PROMO-1') &&
                        url.includes('api_key=testing_wcs') &&
                        url.includes('language=MULT'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ upt: 'foo' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context.body.fields.osi = 'anotherOsiForUpt';
        context.body.fields.promoCode = 'UPT_PROMO-1';
        context = await wcs.process(context);
        expect(context.body.wcs).to.deep.equal({
            prod: {
                'A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-us-mult-upt_promo-1': [
                    {
                        blah: 'blah',
                    },
                ],
                'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ-us-mult-nicopromo': [
                    {
                        foo: 'bar',
                    },
                ],
                'anotherOsiForUpt-us-mult-upt_promo-1': [
                    {
                        upt: 'foo',
                    },
                ],
            },
        });
        delete context.body.fields.osi;
        delete context.body.fields.promoCode;
    });

    it('falls back to the top-level fragment promoCode for a bare markup OSI with no matching reference', async function () {
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M') &&
                        url.includes('promotion_code=CTX_PROMO'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ') &&
                        url.includes('promotion_code=NICOPROMO'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ foo: 'bar' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context.body.fields.promoCode = 'CTX_PROMO';
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-us-mult-ctx_promo');
        expect(context.body.wcs.prod).to.not.have.property('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-us-mult');
        expect(context.body.wcs.prod).to.have.property('Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ-us-mult-nicopromo');
        delete context.body.fields.promoCode;
    });

    it('reference-map promo code takes precedence over the top-level fragment promoCode', async function () {
        context.body.references.card1 = {
            value: {
                fields: { osi: 'A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M', promoCode: 'REF_PROMO' },
            },
        };
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M') &&
                        url.includes('promotion_code=REF_PROMO'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ') &&
                        url.includes('promotion_code=NICOPROMO'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ foo: 'bar' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context.body.fields.promoCode = 'CTX_PROMO';
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-us-mult-ref_promo');
        expect(context.body.wcs.prod).to.not.have.property('A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-us-mult-ctx_promo');
        delete context.body.fields.promoCode;
        delete context.body.references.card1;
    });

    it('omits the promotion_code and caches the plain offer for an inline cancel-context code (MWPW-203600)', async function () {
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=CANCEL-OSI') &&
                        !url.includes('promotion_code'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        context.body = {
            fields: {},
            references: {
                card1: {
                    value: {
                        fields: {
                            osi: 'CANCEL-OSI',
                            ctas: {
                                mimeType: 'text/html',
                                value: '<a data-promotion-code="cancel-context" data-wcs-osi="CANCEL-OSI"></a>',
                            },
                        },
                    },
                },
            },
        };
        context.wcsConfiguration = CONFIGURATION();
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('CANCEL-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('CANCEL-OSI-us-mult-cancel-context');
    });

    it('caches the plain offer, not the fragment promo, for a cancel-context osi under an active promo (MWPW-203600)', async function () {
        fetchStub
            .withArgs(
                sinon.match((url) => url.includes('offer_selector_ids=INTRO-OSI') && url.includes('promotion_code=CCI_PROMO')),
            )
            .returns(createResponse(200, { resolvedOffers: [{ promo: 'yes' }] }));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=INTRO-OSI') && !url.includes('promotion_code')))
            .returns(createResponse(200, { resolvedOffers: [{ promo: 'no' }] }));
        context.body = {
            fields: {
                promoCode: 'CCI_PROMO',
                shortDescription: {
                    mimeType: 'text/html',
                    value:
                        '<span data-wcs-osi="INTRO-OSI"></span>' +
                        '<span data-promotion-code="cancel-context" data-wcs-osi="INTRO-OSI"></span>',
                },
            },
            references: {},
        };
        context.wcsConfiguration = CONFIGURATION();
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('INTRO-OSI-us-mult-cci_promo');
        expect(context.body.wcs.prod).to.have.property('INTRO-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('INTRO-OSI-us-mult-cancel-context');
    });

    it('should parse fragment and call related items  with en_GB, putting them in a map with right env', async function () {
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M') &&
                        url.includes('country=GB') &&
                        url.includes('locale=en_GB') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('api_key=testing_wcs') &&
                        !url.includes('promotion_code'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ') &&
                        url.includes('country=GB') &&
                        url.includes('locale=en_GB') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('promotion_code=NICOPROMO') &&
                        url.includes('api_key=testing_wcs'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ foo: 'bar' }] }));
        context.wcsConfiguration = CONFIGURATION();
        delete context.body.fields.osi;
        delete context.body.fields.promoCode;
        context.locale = 'en_GB';
        context = await wcs.process(context);
        expect(context.body.wcs).to.deep.equal({
            prod: {
                'A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M-gb': [
                    {
                        blah: 'blah',
                    },
                ],
                'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ-gb-nicopromo': [
                    {
                        foo: 'bar',
                    },
                ],
            },
        });
    });

    // MWPW-204652: content transformers see the PR territory (context.country), but WCS must
    // still be queried with the commerce country (context.wcsCountry) set at pipeline ingress.
    it('uses wcsCountry (US) when set, over content country (PR) (MWPW-204652)', async function () {
        fetchStub
            .withArgs(sinon.match((url) => url.includes('web_commerce_artifact') && url.includes('country=US')))
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context.country = 'PR';
        context.wcsCountry = 'US';
        context.locale = 'es_PR';
        delete context.body.fields.osi;
        delete context.body.fields.promoCode;
        context = await wcs.process(context);
        const calledUrls = fetchStub.getCalls().map((call) => call.args[0]);
        expect(calledUrls.some((url) => url.includes('country=US'))).to.be.true;
        expect(calledUrls.some((url) => url.includes('country=PR'))).to.be.false;
    });

    it('falls back to getCountry when wcsCountry is absent (MWPW-204652)', async function () {
        fetchStub
            .withArgs(sinon.match((url) => url.includes('web_commerce_artifact') && url.includes('country=DE')))
            .returns(createResponse(200, { resolvedOffers: [{ blah: 'blah' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context.country = 'DE';
        delete context.wcsCountry;
        context.locale = 'de_DE';
        delete context.body.fields.osi;
        delete context.body.fields.promoCode;
        context = await wcs.process(context);
        const calledUrls = fetchStub.getCalls().map((call) => call.args[0]);
        expect(calledUrls.some((url) => url.includes('country=DE'))).to.be.true;
    });
});

describe('wcs corner cases', function () {
    let context = {};
    let fetchStub;

    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
        context = {
            api_key: 'testing_wcs',
            locale: 'en_US',
        };
        context.body = FRAGMENT;
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('should not do much if no wcs configuration is found', async function () {
        context = wcs.process(context);
        expect(context.body?.wcs).to.be.undefined;
    });

    it('should not do much if no wcs placeholder is found', async function () {
        context.body = { content: '<p>no wcs placeholder here</p>' };
        context.wcsConfiguration = CONFIGURATION();
        context = wcs.process(context);
        expect(context.body?.wcs).to.be.undefined;
    });

    it('should parse fragment and call related items, putting working ones in a map with right env', async function () {
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M') &&
                        url.includes('country=US') &&
                        url.includes('locale=en_US') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('api_key=testing_wcs') &&
                        url.includes('language=MULT') &&
                        !url.includes('promotion_code'),
                ),
            )
            .returns(createResponse(429, {}, 'Too Many Requests'));
        fetchStub
            .withArgs(
                sinon.match(
                    (url) =>
                        url.includes('web_commerce_artifact') &&
                        url.includes('offer_selector_ids=Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ') &&
                        url.includes('country=US') &&
                        url.includes('locale=en_US') &&
                        url.includes('landscape=PUBLISHED') &&
                        url.includes('promotion_code=NICOPROMO') &&
                        url.includes('api_key=testing_wcs') &&
                        url.includes('language=MULT'),
                ),
            )
            .returns(createResponse(200, { resolvedOffers: [{ foo: 'bar' }] }));
        context.wcsConfiguration = CONFIGURATION();
        context = await wcs.process(context);
        expect(context.body.wcs).to.deep.equal({
            prod: {
                'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ-us-mult-nicopromo': [
                    {
                        foo: 'bar',
                    },
                ],
            },
        });
    });
});

describe('wcs OSI substitution', function () {
    let context = {};
    let fetchStub;

    const stubbedOffer = (name) => ({ resolvedOffers: [{ name }] });

    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
        fetchStub.resolves(createResponse(200, stubbedOffer('default')));
        context = {
            api_key: 'testing_wcs',
            locale: 'en_US',
            wcsConfiguration: CONFIGURATION(),
        };
    });

    afterEach(function () {
        fetchStub.restore();
    });

    // Fragments customize scoped to an active promo project carry an entry in context.promoScopeById.
    const scope = (substituteMap, promoMap = {}) => ({ promoMap, substituteMap });

    it('substitutes an OSI referenced in rich text when the fragment is in a promo project', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('BASE-OSI-us-mult');
    });

    it('substitutes the fragment fields.osi when the fragment is in a promo project', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'BASE-OSI', prices: '<span data-wcs-osi="BASE-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.osi).to.equal('SUB-OSI');
        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('BASE-OSI-us-mult');
    });

    it('leaves OSI unchanged when the fragment has no promo scope', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'ORIG-OSI', prices: '<span data-wcs-osi="ORIG-OSI"></span>' },
        };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=ORIG-OSI')))
            .returns(createResponse(200, stubbedOffer('original')));

        context = await wcs.process(context);

        expect(context.body.fields.osi).to.equal('ORIG-OSI');
        expect(context.body.wcs.prod).to.have.property('ORIG-OSI-us-mult');
    });

    it('leaves an out-of-scope fragment untouched even when it shares an OSI a project substitutes', async function () {
        // MWPW-201862: the substitution belongs to a project the collection root is in, but card2 is not.
        context.body = {
            id: 'root',
            fields: { osi: 'BASE-OSI', prices: '<span data-wcs-osi="BASE-OSI"></span>' },
            references: {
                card2: {
                    value: {
                        id: 'card2',
                        fields: { osi: 'BASE-OSI', prices: '<span data-wcs-osi="BASE-OSI"></span>' },
                    },
                },
            },
        };
        context.promoScopeById = { root: scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE-OSI')))
            .returns(createResponse(200, stubbedOffer('base')));

        context = await wcs.process(context);

        expect(context.body.fields.osi).to.equal('SUB-OSI');
        expect(context.body.references.card2.value.fields.osi).to.equal('BASE-OSI');
        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult');
        expect(context.body.wcs.prod).to.have.property('BASE-OSI-us-mult');
    });

    it('leaves OSI unchanged when the substituteMap has no matching entry', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'ORIG-OSI', prices: '<span data-wcs-osi="ORIG-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'OTHER-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=ORIG-OSI')))
            .returns(createResponse(200, stubbedOffer('original')));

        context = await wcs.process(context);

        expect(context.body.fields.osi).to.equal('ORIG-OSI');
        expect(context.body.wcs.prod).to.have.property('ORIG-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('OTHER-OSI-us-mult');
    });

    it('rewrites rich text markup with the substituted OSI', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-OSI"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="BASE-OSI"');
    });

    it('substitutes a text/html field value shaped { mimeType, value }', async function () {
        context.body = {
            id: 'frag-1',
            fields: { description: { mimeType: 'text/html', value: '<span data-wcs-osi="BASE-OSI"></span>' } },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.description.value).to.include('data-wcs-osi="SUB-OSI"');
        expect(context.body.fields.description.mimeType).to.equal('text/html');
    });

    it('rewrites rich text markup even when no wcsConfiguration is available', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        delete context.wcsConfiguration;

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-OSI"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="BASE-OSI"');
        expect(context.body.wcs).to.be.undefined;
    });

    it('substitutes an OSI injected into rich text by the replace transformer (post-replace ordering)', async function () {
        // MWPW-201862: this OSI is not the fragment's own osi and would be invisible to logic that
        // ran in customize (before `replace`). Because promo code + substitution run in wcs, it is
        // both promo-matched and substituted. Simulated by placing the OSI directly in the field.
        context.body = {
            id: 'frag-1',
            fields: {
                osi: 'OWN-OSI',
                description: '<p>from placeholder <span data-wcs-osi="INJECTED-OSI"></span></p>',
            },
        };
        context.promoScopeById = {
            'frag-1': scope({ 'INJECTED-OSI': 'SUB-INJECTED' }, { 'INJECTED-OSI': 'BTS26' }),
        };
        fetchStub
            .withArgs(
                sinon.match((url) => url.includes('offer_selector_ids=SUB-INJECTED') && url.includes('promotion_code=BTS26')),
            )
            .returns(createResponse(200, stubbedOffer('promo')));

        context = await wcs.process(context);

        expect(context.body.fields.promoCode).to.be.undefined;
        expect(context.body.fields.description).to.include('data-wcs-osi="SUB-INJECTED"');
        expect(context.body.fields.description).to.include('data-promotion-code="BTS26"');
        expect(context.body.wcs.prod).to.have.property('SUB-INJECTED-us-mult-bts26');
    });

    it('fills the cache with the promo code from a referenced card (keyed by its substituted osi)', async function () {
        context.body = {
            id: 'root',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
            references: {
                card1: {
                    value: {
                        id: 'card1',
                        fields: { osi: 'BASE-OSI', promoCode: 'PROMO1' },
                    },
                },
            },
        };
        context.promoScopeById = {
            root: scope({ 'BASE-OSI': 'SUB-OSI' }),
            card1: scope({ 'BASE-OSI': 'SUB-OSI' }),
        };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI') && url.includes('promotion_code=PROMO1')))
            .returns(createResponse(200, stubbedOffer('promo')));

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult-promo1');
        expect(context.body.wcs.prod).to.not.have.property('SUB-OSI-us-mult');
    });

    it('fills the cache with the promo code when the referenced card osi is an array', async function () {
        context.body = {
            id: 'root',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
            references: {
                card1: {
                    value: {
                        id: 'card1',
                        fields: { osi: ['BASE-OSI'], promoCode: 'PROMO1' },
                    },
                },
            },
        };
        context.promoScopeById = {
            root: scope({ 'BASE-OSI': 'SUB-OSI' }),
            card1: scope({ 'BASE-OSI': 'SUB-OSI' }),
        };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI') && url.includes('promotion_code=PROMO1')))
            .returns(createResponse(200, stubbedOffer('promo')));

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult-promo1');
    });

    it('only applies the promo code to the card that has one when osis differ', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-B"></span>' },
            references: {
                card1: { value: { fields: { osi: 'OSI-A', promoCode: 'PROMO1' } } },
                card2: { value: { fields: { osi: 'OSI-B' } } },
            },
        };

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult-promo1');
        expect(context.body.wcs.prod).to.have.property('OSI-B-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('OSI-A-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('OSI-B-us-mult-promo1');
    });

    it('caches both promo and plain offers when two cards share an osi but only one has a promo', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-A"></span>' },
            references: {
                card1: { value: { fields: { osi: 'OSI-A', promoCode: 'PROMO1' } } },
                card2: { value: { fields: { osi: 'OSI-A' } } },
            },
        };

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult-promo1');
        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult');
    });

    it('does not add a promo code when the referenced card has none', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
            references: {
                card1: {
                    value: {
                        fields: { osi: 'BASE-OSI' },
                    },
                },
            },
        };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE-OSI') && !url.includes('promotion_code')))
            .returns(createResponse(200, stubbedOffer('no-promo')));

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('BASE-OSI-us-mult');
    });

    it('rewrites multiple data-wcs-osi placeholders in rich text', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-B"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'OSI-A': 'SUBSTITUTED-OSI-A', 'OSI-B': 'B' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUBSTITUTED-OSI-A')))
            .returns(createResponse(200, stubbedOffer('sub-a')));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=B')))
            .returns(createResponse(200, stubbedOffer('sub-b')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUBSTITUTED-OSI-A"');
        expect(context.body.fields.prices).to.include('data-wcs-osi="B"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="OSI-A"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="OSI-B"');
        expect(context.body.wcs.prod).to.have.property('SUBSTITUTED-OSI-A-us-mult');
        expect(context.body.wcs.prod).to.have.property('B-us-mult');
    });

    it('skips HTML rewrite for elements with data-locked-osi="true" even when substituteMap matches', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI" data-locked-osi="true"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE-OSI')))
            .returns(createResponse(200, stubbedOffer('base')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="BASE-OSI"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="SUB-OSI"');
        expect(context.body.fields.prices).to.not.include('data-replaced-osi');
    });

    it('caches base OSI (not substituted) for elements with data-locked-osi="true"', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI" data-locked-osi="true"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE-OSI')))
            .returns(createResponse(200, stubbedOffer('base')));

        context = await wcs.process(context);

        expect(context.body.wcs.prod).to.have.property('BASE-OSI-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('SUB-OSI-us-mult');
    });

    it('applies substitution to unlocked elements but not locked ones in the same fragment', async function () {
        context.body = {
            id: 'frag-1',
            fields: {
                prices:
                    '<span data-wcs-osi="BASE-OSI"></span>' + '<span data-wcs-osi="BASE-OSI" data-locked-osi="true"></span>',
            },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE-OSI')))
            .returns(createResponse(200, stubbedOffer('base')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-OSI"');
        expect(context.body.fields.prices).to.include('data-wcs-osi="BASE-OSI" data-locked-osi="true"');
        expect(context.body.wcs.prod).to.have.property('SUB-OSI-us-mult');
        expect(context.body.wcs.prod).to.have.property('BASE-OSI-us-mult');
    });

    it('substitutes each part of a comma-joined multi-OSI discount placeholder (MWPW-201714)', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-template="discount" data-wcs-osi="OSI-A,OSI-B"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'OSI-A': 'SUB-A', 'OSI-B': 'SUB-B' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-A%2CSUB-B')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-A,SUB-B"');
        expect(context.body.fields.prices).to.not.include('data-wcs-osi="OSI-A,OSI-B"');
        expect(context.body.wcs.prod).to.have.property('SUB-A,SUB-B-us-mult');
    });

    it('substitutes only the matching part of a comma-joined multi-OSI placeholder (MWPW-201714)', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-template="discount" data-wcs-osi="OSI-A,OSI-B"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'OSI-A': 'SUB-A' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-A%2COSI-B')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-A,OSI-B" data-replaced-osi="OSI-A,OSI-B"');
        expect(context.body.wcs.prod).to.have.property('SUB-A,OSI-B-us-mult');
    });

    it('sets data-replaced-osi on a substituted HTML element', async function () {
        context.body = {
            id: 'frag-1',
            fields: { prices: '<span data-wcs-osi="BASE-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'BASE-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-OSI" data-replaced-osi="BASE-OSI"');
        expect(context.body.fields.replacedOsi).to.be.undefined;
    });

    it('sets the full original OSI on a partially substituted soft bundle', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'FIELD-OSI', prices: '<span data-wcs-osi="FIELD-OSI,OTHER-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'FIELD-OSI': 'SUB-FIELD-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-FIELD-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include(
            'data-wcs-osi="SUB-FIELD-OSI,OTHER-OSI" data-replaced-osi="FIELD-OSI,OTHER-OSI"',
        );
        expect(context.body.fields.replacedOsi).to.be.undefined;
    });

    it('does not set data-replaced-osi when no substitution occurs', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'ORIG-OSI', prices: '<span data-wcs-osi="ORIG-OSI"></span>' },
        };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=ORIG-OSI')))
            .returns(createResponse(200, stubbedOffer('original')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.not.include('data-replaced-osi');
        expect(context.body.fields.replacedOsi).to.be.undefined;
    });

    it('does not aggregate replaced OSIs on the card', async function () {
        context.body = {
            id: 'frag-1',
            fields: { osi: 'SAME-OSI', prices: '<span data-wcs-osi="SAME-OSI"></span>' },
        };
        context.promoScopeById = { 'frag-1': scope({ 'SAME-OSI': 'SUB-OSI' }) };
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=SUB-OSI')))
            .returns(createResponse(200, stubbedOffer('substituted')));

        context = await wcs.process(context);

        expect(context.body.fields.prices).to.include('data-replaced-osi="SAME-OSI"');
        expect(context.body.fields.replacedOsi).to.be.undefined;
    });
});

describe('wcs OSI helpers', function () {
    const run = (promoScopeById, body) => {
        const context = { promoScopeById, body };
        return { context, elements: updateOffers(context) };
    };

    it('substituteOsi returns the input unchanged when no substituteMap', function () {
        expect(substituteOsi('OSI-A', undefined)).to.equal('OSI-A');
    });

    it('substituteOsi maps each comma-separated part independently', function () {
        expect(substituteOsi('OSI-A,OSI-B', { 'OSI-A': { osi: 'SUB-A' } })).to.equal('SUB-A,OSI-B');
    });

    it('scanMasElements collects osi + inline promo code and skips the osi field and non-markup fields', function () {
        const fields = {
            osi: 'OWN',
            prices: '<span data-wcs-osi="A"></span>',
            ctas: '<a data-promotion-code="CODE" data-wcs-osi="B,C"></a>',
            title: 'no markup here',
        };
        const elements = scanMasElements(fields, undefined);
        expect(elements).to.deep.equal([
            { osi: 'A', rawOsi: 'A', promotionCode: undefined },
            { osi: 'B,C', rawOsi: 'B,C', promotionCode: 'CODE' },
        ]);
        // no substituteMap => fields left untouched
        expect(fields.prices).to.equal('<span data-wcs-osi="A"></span>');
    });

    it('scanMasElements rewrites substituted OSIs in string and { value } fields', function () {
        const fields = {
            prices: '<span data-wcs-osi="A"></span>',
            description: { mimeType: 'text/html', value: '<span data-wcs-osi="B,C"></span>' },
        };
        // debugLogs context exercises the "Substituting OSI ..." debug log path.
        const elements = scanMasElements(fields, { A: { osi: 'SUB-A' }, B: { osi: 'SUB-B' } }, { debugLogs: true });
        expect(elements.map((element) => element.osi)).to.deep.equal(['SUB-A', 'SUB-B,C']);
        expect(fields.prices).to.equal('<span data-wcs-osi="SUB-A" data-replaced-osi="A"></span>');
        expect(fields.description.value).to.equal('<span data-wcs-osi="SUB-B,C" data-replaced-osi="B,C"></span>');
        expect(fields.description.mimeType).to.equal('text/html');
    });

    it('scanMasElements scans every entry of a multi-value text/html field', function () {
        // customFields is the only multi-value rich text field: `value` is an array (MWPW-206423).
        const fields = {
            customFields: {
                mimeType: 'text/html',
                value: ['<span data-wcs-osi="A"></span>', '<p>no markup</p>', '<span data-wcs-osi="B"></span>'],
            },
            customFieldLabels: ['Discount', 'Plain', 'Price'],
        };
        const elements = scanMasElements(fields, { A: { osi: 'SUB-A' } }, {});
        expect(elements.map((element) => element.osi)).to.deep.equal(['SUB-A', 'B']);
        expect(fields.customFields.value).to.deep.equal([
            '<span data-wcs-osi="SUB-A" data-replaced-osi="A"></span>',
            '<p>no markup</p>',
            '<span data-wcs-osi="B"></span>',
        ]);
        expect(fields.customFields.mimeType).to.equal('text/html');
    });

    it('scanMasElements leaves a multi-value field untouched when nothing is substituted', function () {
        const value = ['<span data-wcs-osi="A"></span>'];
        const fields = { customFields: { mimeType: 'text/html', value } };
        const elements = scanMasElements(fields, undefined, {});
        expect(elements).to.deep.equal([{ osi: 'A', rawOsi: 'A', promotionCode: undefined }]);
        expect(fields.customFields.value).to.equal(value);
    });

    it('scanMasElements skips substitution for elements with data-locked-osi="true"', function () {
        const fields = {
            prices: '<span data-wcs-osi="BASE-OSI"></span>' + '<span data-wcs-osi="BASE-OSI" data-locked-osi="true"></span>',
        };
        const elements = scanMasElements(fields, { 'BASE-OSI': { osi: 'SUB-OSI' } }, {});
        expect(elements.map((e) => e.osi)).to.deep.equal(['SUB-OSI', 'BASE-OSI']);
        expect(fields.prices).to.include('data-wcs-osi="SUB-OSI"');
        expect(fields.prices).to.include('data-wcs-osi="BASE-OSI" data-locked-osi="true"');
    });

    it('scanMasElements injects the mapping promo as data-promotion-code only when the element has none', function () {
        const fields = {
            prices: '<span data-wcs-osi="A"></span>',
            ctas: '<a data-promotion-code="OWN" data-wcs-osi="A"></a>',
        };
        // debugLogs exercises the "Substituting OSI ... (promo ...)" log path for both promo/no-promo.
        const elements = scanMasElements(fields, { A: { osi: 'SUB-A', promotionCode: 'BTS26' } }, { debugLogs: true });
        // no authored promo => inject the mapping's promo on the substituted element
        expect(fields.prices).to.equal('<span data-wcs-osi="SUB-A" data-promotion-code="BTS26" data-replaced-osi="A"></span>');
        // authored promo preserved, osi still substituted
        expect(fields.ctas).to.equal('<a data-promotion-code="OWN" data-wcs-osi="SUB-A" data-replaced-osi="A"></a>');
        expect(elements.map((element) => element.promotionCode)).to.deep.equal(['BTS26', 'OWN']);
    });

    it('scanMasElements substitutes and injects the promo on the mapped half of a comma-joined OSI', function () {
        // Discount badge: `data-wcs-osi="A,B"` (MWPW-201714). Mapping A -> SUB-A,BTS26 substitutes the A
        // half and injects its promo, even though the raw attribute key is the whole pair "A,B".
        const fields = { prices: '<span data-wcs-osi="A,B"></span>' };
        const elements = scanMasElements(fields, { A: { osi: 'SUB-A', promotionCode: 'BTS26' } }, {});
        expect(fields.prices).to.equal(
            '<span data-wcs-osi="SUB-A,B" data-promotion-code="BTS26" data-replaced-osi="A,B"></span>',
        );
        expect(elements[0].promotionCode).to.equal('BTS26');
    });

    it('scanMasElements returns [] for a fragment without fields', function () {
        expect(scanMasElements(undefined, undefined)).to.deep.equal([]);
    });

    it('updateOffers prefers the fragment own osi promo code over rich text OSIs', function () {
        const { context, elements } = run(
            { f: { promoMap: { OWN: 'OWN-CODE', RICH: 'RICH-CODE' }, substituteMap: {} } },
            { id: 'f', fields: { osi: 'OWN', description: '<span data-wcs-osi="RICH"></span>' } },
        );
        expect(context.body.fields.promoCode).to.equal('OWN-CODE');
        expect(context.body.fields.description).to.include('data-promotion-code="RICH-CODE"');
        expect(elements).to.deep.equal([{ osi: 'RICH', promotionCode: 'RICH-CODE' }]);
    });

    it('updateOffers applies distinct explicit promo codes to each rich text osi', function () {
        const { context, elements } = run(
            { f: { promoMap: { CROSS_SELL: 'CROSS-CODE', TEAMS: 'TEAMS-CODE' }, substituteMap: {} } },
            {
                id: 'f',
                fields: {
                    osi: 'OWN',
                    description: '<span data-wcs-osi="CROSS_SELL"></span>' + '<span data-wcs-osi="TEAMS"></span>',
                },
            },
        );
        expect(context.body.fields.promoCode).to.be.undefined;
        expect(context.body.fields.description).to.equal(
            '<span data-wcs-osi="CROSS_SELL" data-promotion-code="CROSS-CODE"></span>' +
                '<span data-wcs-osi="TEAMS" data-promotion-code="TEAMS-CODE"></span>',
        );
        expect(elements).to.deep.equal([
            { osi: 'CROSS_SELL', promotionCode: 'CROSS-CODE' },
            { osi: 'TEAMS', promotionCode: 'TEAMS-CODE' },
        ]);
    });

    it('updateOffers preserves an authored promo code for a rich text osi in the promo project', function () {
        const { context, elements } = run(
            { f: { promoMap: { TEAMS: 'PROJECT-CODE' }, substituteMap: {} } },
            {
                id: 'f',
                fields: {
                    osi: 'OWN',
                    description: '<span data-wcs-osi="TEAMS" data-promotion-code="AUTHORED-CODE"></span>',
                },
            },
        );
        expect(context.body.fields.promoCode).to.be.undefined;
        expect(context.body.fields.description).to.equal(
            '<span data-wcs-osi="TEAMS" data-promotion-code="AUTHORED-CODE"></span>',
        );
        expect(elements).to.deep.equal([{ osi: 'TEAMS', promotionCode: 'AUTHORED-CODE' }]);
    });

    it('updateOffers does not set a promo code (even wildcard) when the fragment has no osi', function () {
        const { context } = run(
            { f: { promoMap: { '*': 'WILDCARD' }, substituteMap: {} } },
            { id: 'f', fields: { title: 'text only' } },
        );
        expect(context.body.fields.promoCode).to.be.undefined;
    });

    it('updateOffers falls back to the wildcard promo code when no explicit osi matches', function () {
        const { context } = run(
            { f: { promoMap: { '*': 'WILDCARD' }, substituteMap: {} } },
            { id: 'f', fields: { osi: 'SOME-OSI' } },
        );
        expect(context.body.fields.promoCode).to.equal('WILDCARD');
    });

    // Locks in the intended behavior expansion: a fragment with no own osi still receives the
    // project's wildcard promo code when it references an OSI only in rich text (headless case).
    it('updateOffers applies the wildcard promo code to a fragment whose only osi is in rich text', function () {
        const { context } = run(
            { f: { promoMap: { '*': 'WILDCARD' }, substituteMap: {} } },
            { id: 'f', fields: { prices: '<span data-wcs-osi="RICH-OSI"></span>' } },
        );
        expect(context.body.fields.promoCode).to.equal('WILDCARD');
    });

    it('updateOffers matches a substituted osi against the promo map and substitutes fields.osi', function () {
        const { context } = run(
            { f: { promoMap: { SUB: 'SUB-CODE' }, substituteMap: { BASE: 'SUB' } } },
            { id: 'f', fields: { osi: 'BASE' } },
        );
        expect(context.body.fields.promoCode).to.equal('SUB-CODE');
        expect(context.body.fields.osi).to.equal('SUB');
    });

    it('updateOffers matches either half of a comma-joined fields.osi against the promo map', function () {
        const { context } = run(
            { f: { promoMap: { 'OSI-B': 'MULTI-CODE' }, substituteMap: {} } },
            { id: 'f', fields: { osi: 'OSI-A,OSI-B' } },
        );
        expect(context.body.fields.promoCode).to.equal('MULTI-CODE');
    });

    it('updateOffers substitutes an array fields.osi element-wise', function () {
        const { context } = run(
            { f: { promoMap: {}, substituteMap: { 'OSI-B': 'SUB-B' } } },
            { id: 'f', fields: { osi: ['OSI-A', 'OSI-B'] } },
        );
        expect(context.body.fields.osi).to.deep.equal(['OSI-A', 'SUB-B']);
    });

    it('updateOffers substitutes array fields.osi without adding card-level provenance', function () {
        const { context } = run(
            { f: { promoMap: {}, substituteMap: { 'OSI-B': 'SUB-B' } } },
            { id: 'f', fields: { osi: ['OSI-A', 'OSI-B'] } },
        );
        expect(context.body.fields.osi).to.deep.equal(['OSI-A', 'SUB-B']);
        expect(context.body.fields.replacedOsi).to.be.undefined;
    });

    it('updateOffers leaves out-of-scope fragments and id-less/null references untouched', function () {
        const { context, elements } = run(
            { 'in-scope': { promoMap: {}, substituteMap: { A: 'SUB-A' } } },
            {
                id: 'in-scope',
                fields: { prices: '<span data-wcs-osi="A"></span>' },
                references: {
                    other: { value: { id: 'out-of-scope', fields: { prices: '<span data-wcs-osi="A"></span>' } } },
                    // reference value without an id, and a null reference — both must be skipped safely.
                    noId: { value: { fields: { prices: '<span data-wcs-osi="A"></span>' } } },
                    nullRef: null,
                },
            },
        );
        expect(context.body.fields.prices).to.include('data-wcs-osi="SUB-A"');
        expect(context.body.references.other.value.fields.prices).to.include('data-wcs-osi="A"');
        expect(context.body.references.noId.value.fields.prices).to.include('data-wcs-osi="A"');
        // returns every element across the tree: root (substituted) + the two untouched references
        expect(elements.map((element) => element.osi).sort()).to.deep.equal(['A', 'A', 'SUB-A']);
    });

    it('updateOffers handles a scoped fragment that has no fields', function () {
        const { context, elements } = run({ f: { promoMap: { '*': 'W' }, substituteMap: {} } }, { id: 'f' });
        expect(context.body.fields).to.be.undefined;
        expect(elements).to.deep.equal([]);
    });

    it('updateOffers is a no-op without promoScopeById or body', function () {
        expect(updateOffers({ body: { id: 'f', fields: { osi: 'A' } } })).to.deep.equal([]);
        expect(updateOffers({ promoScopeById: {} })).to.deep.equal([]);
    });

    it("applies the root fragment's promo project to settings OSIs, keeping inline promotion codes", function () {
        const context = {
            body: {
                id: 'root',
                fields: { osi: 'OWN' },
                settings: {
                    addon: '<span is="inline-price" data-wcs-osi="ADDON"></span>',
                    promoted: '<span is="inline-price" data-wcs-osi="PROMOTED"></span>',
                    authored: '<span is="inline-price" data-wcs-osi="AUTHORED" data-promotion-code="INLINE"></span>',
                },
            },
            promoScopeById: {
                root: {
                    substituteMap: { ADDON: 'ADDON-SUB' },
                    promoMap: { PROMOTED: 'PROJECT_PROMO', AUTHORED: 'PROJECT_PROMO' },
                },
            },
        };
        expect(updateOffers(context)).to.deep.include.members([
            { osi: 'ADDON-SUB', promotionCode: undefined, optional: true },
            { osi: 'PROMOTED', promotionCode: 'PROJECT_PROMO', optional: true },
            { osi: 'AUTHORED', promotionCode: 'INLINE', optional: true },
        ]);
        expect(context.body.settings.addon).to.include('data-wcs-osi="ADDON-SUB" data-replaced-osi="ADDON"');
        expect(context.body.settings.promoted).to.include('data-promotion-code="PROJECT_PROMO"');
        expect(context.body.settings.authored).to.include('data-promotion-code="INLINE"');
    });

    it('collects settings OSIs that are not authored as card fields, applying the offer-mapping fallback', function () {
        const context = {
            body: {
                fields: {},
                settings: { displayAnnual: true, addon: '<span is="inline-price" data-wcs-osi="ADDON"></span>' },
            },
        };
        expect(updateOffers(context, { ADDON: { osi: 'MAPPED', promotionCode: 'MAP_PROMO' } })).to.deep.equal([
            { osi: 'MAPPED', promotionCode: 'MAP_PROMO', optional: true },
        ]);
        expect(context.body.settings.addon).to.include('data-wcs-osi="MAPPED" data-promotion-code="MAP_PROMO"');
    });

    it('collects only field OSIs when the fragment has no settings', function () {
        const elements = updateOffers({
            body: { fields: { prices: '<span is="inline-price" data-wcs-osi="FIELD"></span>' } },
        });
        expect(elements).to.deep.equal([{ osi: 'FIELD', promotionCode: undefined }]);
    });
});

describe('optional settings WCS lookups', function () {
    let clock;
    let fetchStub;
    const offer = (name) => createResponse(200, { resolvedOffers: [{ name }] });
    const isOsi = (osi) =>
        sinon.match((url) => url.includes(`offer_selector_ids=${osi}&`) || url.endsWith(`offer_selector_ids=${osi}`));
    const process = (fields, settings) => {
        let done = false;
        const pending = wcs
            .process({
                api_key: 'k',
                locale: 'en_US',
                wcsConfiguration: CONFIGURATION(),
                promises: { wcs: Promise.resolve([]) },
                body: { fields, settings },
            })
            .then((context) => {
                done = true;
                return context;
            });
        return { pending, isDone: () => done };
    };

    beforeEach(function () {
        clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        fetchStub = sinon.stub(globalThis, 'fetch');
    });

    afterEach(function () {
        clock.restore();
        fetchStub.restore();
    });

    it('stops waiting for a slow settings-only lookup after one second and keeps the required offers', async function () {
        fetchStub.withArgs(isOsi('MAIN')).returns(offer('main'));
        fetchStub.withArgs(isOsi('ADDON')).returns(new Promise(() => {}));
        const { pending, isDone } = process(
            { prices: '<span is="inline-price" data-wcs-osi="MAIN"></span>' },
            { addon: '<span is="inline-price" data-wcs-osi="ADDON"></span>' },
        );
        await clock.tickAsync(999);
        expect(isDone()).to.be.false;
        await clock.tickAsync(1);
        const context = await pending;
        expect(context.body.wcs.prod).to.deep.equal({ 'MAIN-us-mult': [{ name: 'main' }] });
    });

    it('caches a settings-only offer that resolves in time and skips one that fails', async function () {
        fetchStub.withArgs(isOsi('MAIN')).returns(offer('main'));
        fetchStub.withArgs(isOsi('ADDON')).returns(offer('addon'));
        fetchStub.withArgs(isOsi('BROKEN')).returns(createResponse(404, {}, 'Not Found'));
        const { pending } = process(
            { prices: '<span is="inline-price" data-wcs-osi="MAIN"></span>' },
            {
                addon: '<span is="inline-price" data-wcs-osi="ADDON"></span><span is="inline-price" data-wcs-osi="BROKEN"></span>',
            },
        );
        await clock.tickAsync(0);
        const context = await pending;
        expect(context.body.wcs.prod).to.deep.equal({
            'MAIN-us-mult': [{ name: 'main' }],
            'ADDON-us-mult': [{ name: 'addon' }],
        });
    });

    it('keeps waiting for an OSI that a card field also uses', async function () {
        fetchStub
            .withArgs(isOsi('SHARED'))
            .callsFake(() => new Promise((resolve) => setTimeout(() => resolve(offer('shared')), 1500)));
        const { pending, isDone } = process(
            { prices: '<span is="inline-price" data-wcs-osi="SHARED"></span>' },
            { addon: '<span is="inline-price" data-wcs-osi="SHARED"></span>' },
        );
        await clock.tickAsync(1000);
        expect(isDone()).to.be.false;
        await clock.tickAsync(500);
        const context = await pending;
        expect(context.body.wcs.prod).to.deep.equal({ 'SHARED-us-mult': [{ name: 'shared' }] });
    });
});

describe('offer-mapping fallback (MWPW-203764)', function () {
    let fetchStub;
    const ODIN = 'https://odin.adobe.com/adobe/contentFragments';
    const byPathUrl = (surface) => `${ODIN}/byPath?path=/content/dam/mas/${surface}/offer-mapping/index`;
    const directUrl = (id) => `${ODIN}/${id}?references=direct-hydrated`;
    const stubbedOffer = (name) => ({ resolvedOffers: [{ name }] });

    // Builds a `direct-hydrated` index response from a list of entry field objects.
    const indexFixture = (entries) => {
        const references = {};
        const ids = entries.map((fields, index) => {
            const id = `entry-${index}`;
            references[id] = { type: 'content-fragment', value: { id, fields } };
            return id;
        });
        return { fields: { entries: ids }, references };
    };
    const stubIndex = (surface, id, fixture) => {
        fetchStub.withArgs(byPathUrl(surface)).returns(createResponse(200, { id }));
        fetchStub.withArgs(directUrl(id)).returns(createResponse(200, fixture));
    };
    // Bare surface is enough for getRequestInfos to resolve without the requestInfos promise.
    const ctx = (extra) => ({ api_key: 'k', locale: 'en_US', surface: 'ccd', ...extra });

    beforeEach(function () {
        clearOfferMappingCache();
        fetchStub = sinon.stub(globalThis, 'fetch');
    });

    afterEach(function () {
        fetchStub.restore();
        clearOfferMappingCache();
    });

    it('buildOfferMapping collects entries and skips those missing a source or target offer', async function () {
        stubIndex(
            'ccd',
            'idx',
            indexFixture([
                { sourceoffer: 'SRC', targetoffer: 'TGT', geos: ['mas:country/US'] },
                { sourceoffer: 'ONLY-SRC' },
                { sourceoffer: 'NOGEO', targetoffer: 'NOGEO-T' },
            ]),
        );
        expect(await buildOfferMapping(ctx())).to.deep.equal([
            { sourceOffer: 'SRC', targetOffer: 'TGT', geos: ['mas:country/US'] },
            { sourceOffer: 'NOGEO', targetOffer: 'NOGEO-T', geos: [] },
        ]);
    });

    it('buildOfferMapping returns [] when the surface cannot be resolved', async function () {
        expect(await buildOfferMapping({ api_key: 'k' })).to.deep.equal([]);
    });

    it('buildOfferMapping tolerates an index with no entries or references', async function () {
        fetchStub.withArgs(byPathUrl('ccd')).returns(createResponse(200, { id: 'idx' }));
        fetchStub.withArgs(directUrl('idx')).returns(createResponse(200, {}));
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
    });

    it('buildOfferMapping caches an empty list on a 404 index (stable absence)', async function () {
        fetchStub.withArgs(byPathUrl('ccd')).returns(createResponse(404, null, 'not found'));
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
        const afterFirst = fetchStub.withArgs(byPathUrl('ccd')).callCount;
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
        // A 404 is a stable absence: the empty list is cached, so the second call must not re-fetch.
        expect(fetchStub.withArgs(byPathUrl('ccd')).callCount).to.equal(afterFirst);
    });

    it('buildOfferMapping does not cache a transient (non-404) id failure', async function () {
        fetchStub.withArgs(byPathUrl('ccd')).returns(createResponse(503, null, 'boom'));
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
        const afterFirst = fetchStub.withArgs(byPathUrl('ccd')).callCount;
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
        // A 503 is transient: nothing is cached, so the second call re-fetches the index.
        expect(fetchStub.withArgs(byPathUrl('ccd')).callCount).to.be.greaterThan(afterFirst);
    });

    it('buildOfferMapping resolves [] when the hydrated fetch fails', async function () {
        fetchStub.withArgs(byPathUrl('ccd')).returns(createResponse(200, { id: 'idx' }));
        fetchStub.withArgs(directUrl('idx')).returns(createResponse(500, null, 'err'));
        expect(await buildOfferMapping(ctx())).to.deep.equal([]);
    });

    it('buildOfferMapping revalidates an expired index with its ETag and keeps it on a 304', async function () {
        const now = sinon.stub(Date, 'now').returns(1_000_000);
        try {
            fetchStub.withArgs(byPathUrl('ccd')).returns(createResponse(200, { id: 'idx' }));
            const index = fetchStub.withArgs(directUrl('idx'));
            const fixture = indexFixture([{ sourceoffer: 'SRC', targetoffer: 'TGT' }]);
            index.onFirstCall().returns(createResponse(200, fixture, 'OK', { etag: '"m1"' }));
            index.onSecondCall().returns(createResponse(304, null, 'Not Modified'));
            const mappings = [{ sourceOffer: 'SRC', targetOffer: 'TGT', geos: [] }];
            expect(await buildOfferMapping(ctx())).to.deep.equal(mappings);
            now.returns(1_000_000 + 10 * 60 * 1000);
            await buildOfferMapping(ctx());
            await new Promise((resolve) => setImmediate(resolve));
            expect(await buildOfferMapping(ctx())).to.deep.equal(mappings);
            expect(index.callCount).to.equal(2);
            expect(index.secondCall.args[1].headers['If-None-Match']).to.equal('"m1"');
        } finally {
            now.restore();
        }
    });

    it('resolveOfferSubstituteMap keeps only geo-matching entries and splits an optional promo code', function () {
        const mappings = [
            { sourceOffer: 'SRC', targetOffer: 'TGT', geos: ['mas:country/US'] },
            { sourceOffer: 'PROMO-SRC', targetOffer: 'PTGT / BTS26', geos: ['mas:country/US'] },
            { sourceOffer: 'OTHER', targetOffer: 'OTHER-T', geos: ['mas:country/FR'] },
            { sourceOffer: 'NOGEO', targetOffer: 'NOGEO-T', geos: [] },
        ];
        // debugLogs exercises the "[offer-mapping] ..." debug log path.
        expect(resolveOfferSubstituteMap(mappings, { locale: 'en_US', debugLogs: true })).to.deep.equal({
            SRC: { conditions: [], osi: 'TGT', promotionCode: undefined },
            'PROMO-SRC': { conditions: [], osi: 'PTGT', promotionCode: 'BTS26' },
        });
    });

    it('resolveOfferSubstituteMap keeps a comma-joined multi-OSI target intact (no promo mis-parse)', function () {
        // Comma is the discount-badge OSI-pair separator (MWPW-201714); only a slash marks a promo, so a
        // multi-OSI target must resolve to the whole pair as the osi, with no promotion code.
        const mappings = [{ sourceOffer: 'PAIR-SRC', targetOffer: 'OSI-A,OSI-B', geos: ['mas:country/US'] }];
        expect(resolveOfferSubstituteMap(mappings, { locale: 'en_US' })).to.deep.equal({
            'PAIR-SRC': { conditions: [], osi: 'OSI-A,OSI-B', promotionCode: undefined },
        });
    });

    it('resolveOfferSubstituteMap stores a source promo code as a match condition on the source osi', function () {
        const mappings = [
            { sourceOffer: 'BASE', targetOffer: 'BARE-T', geos: ['mas:country/US'] },
            { sourceOffer: 'BASE/OLDP', targetOffer: 'COND-T/NEWP', geos: ['mas:country/US'] },
        ];
        expect(resolveOfferSubstituteMap(mappings, { locale: 'en_US' })).to.deep.equal({
            BASE: {
                osi: 'BARE-T',
                promotionCode: undefined,
                conditions: [{ promotionCode: 'OLDP', target: { osi: 'COND-T', promotionCode: 'NEWP' } }],
            },
        });
    });

    it('applies the geo-scoped offer mapping as a fallback substitution on any fragment', async function () {
        stubIndex('ccd', 'idx', indexFixture([{ sourceoffer: 'BASE', targetoffer: 'MAPPED', geos: ['mas:country/US'] }]));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=MAPPED')))
            .returns(createResponse(200, stubbedOffer('mapped')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                body: { id: 'frag', fields: { osi: 'BASE', prices: '<span data-wcs-osi="BASE"></span>' } },
            }),
        );
        expect(result.body.fields.osi).to.equal('MAPPED');
        expect(result.body.fields.prices).to.include('data-wcs-osi="MAPPED" data-replaced-osi="BASE"');
        expect(result.body.wcs.prod).to.have.property('MAPPED-us-mult');
    });

    it('injects a slash-joined target promo code as data-promotion-code and prices the placeholder with it', async function () {
        stubIndex('ccd', 'idx', indexFixture([{ sourceoffer: 'BASE', targetoffer: 'MAPPED/BTS26', geos: ['mas:country/US'] }]));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=MAPPED') && url.includes('promotion_code=BTS26')))
            .returns(createResponse(200, stubbedOffer('promo')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                // own osi (no rich-text placeholder) gets the osi substitution but NOT the promo.
                body: { id: 'frag', fields: { osi: 'BASE', prices: '<span data-wcs-osi="BASE"></span>' } },
            }),
        );
        expect(result.body.fields.osi).to.equal('MAPPED');
        expect(result.body.fields.prices).to.include('data-wcs-osi="MAPPED"');
        expect(result.body.fields.prices).to.include('data-promotion-code="BTS26"');
        expect(result.body.wcs.prod).to.have.property('MAPPED-us-mult-bts26');
    });

    it('fires a source-promo conditioned mapping only on a direct placeholder carrying that osi and promo', async function () {
        stubIndex(
            'ccd',
            'idx',
            indexFixture([{ sourceoffer: 'BASE/OLDP', targetoffer: 'MAPPED/NEWP', geos: ['mas:country/US'] }]),
        );
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=MAPPED') && url.includes('promotion_code=NEWP')))
            .returns(createResponse(200, stubbedOffer('cond')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                body: { id: 'frag', fields: { prices: '<span data-wcs-osi="BASE" data-promotion-code="OLDP"></span>' } },
            }),
        );
        // The placeholder matches osi AND promo: osi substituted and its promo overridden by the target's.
        expect(result.body.fields.prices).to.include('data-wcs-osi="MAPPED"');
        expect(result.body.fields.prices).to.include('data-promotion-code="NEWP"');
        expect(result.body.fields.prices).to.not.include('OLDP');
        expect(result.body.wcs.prod).to.have.property('MAPPED-us-mult-newp');
    });

    it('does not fire a source-promo mapping on a placeholder whose promo differs', async function () {
        stubIndex(
            'ccd',
            'idx',
            indexFixture([{ sourceoffer: 'BASE/OLDP', targetoffer: 'MAPPED/NEWP', geos: ['mas:country/US'] }]),
        );
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE')))
            .returns(createResponse(200, stubbedOffer('base')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                body: { id: 'frag', fields: { prices: '<span data-wcs-osi="BASE" data-promotion-code="OTHER"></span>' } },
            }),
        );
        expect(result.body.fields.prices).to.include('data-wcs-osi="BASE"');
        expect(result.body.fields.prices).to.include('data-promotion-code="OTHER"');
        expect(result.body.wcs.prod).to.have.property('BASE-us-mult-other');
    });

    it('prefers a source-promo condition over the bare default for the same source osi', async function () {
        stubIndex(
            'ccd',
            'idx',
            indexFixture([
                { sourceoffer: 'BASE', targetoffer: 'BARE', geos: ['mas:country/US'] },
                { sourceoffer: 'BASE/P', targetoffer: 'COND', geos: ['mas:country/US'] },
            ]),
        );
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=COND')))
            .returns(createResponse(200, stubbedOffer('c')));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BARE')))
            .returns(createResponse(200, stubbedOffer('b')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                body: {
                    id: 'frag',
                    fields: {
                        prices: '<p><span data-wcs-osi="BASE" data-promotion-code="P"></span><span data-wcs-osi="BASE"></span></p>',
                    },
                },
            }),
        );
        // promo P selects the condition (COND); the promo-free placeholder falls back to the bare default (BARE).
        expect(result.body.fields.prices).to.include('data-wcs-osi="COND"');
        expect(result.body.fields.prices).to.include('data-wcs-osi="BARE"');
    });

    it('does not substitute when the request country is outside the entry geos', async function () {
        stubIndex('ccd', 'idx', indexFixture([{ sourceoffer: 'BASE', targetoffer: 'MAPPED', geos: ['mas:country/FR'] }]));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=BASE')))
            .returns(createResponse(200, stubbedOffer('base')));
        const result = await wcs.process(
            ctx({ wcsConfiguration: CONFIGURATION(), body: { id: 'frag', fields: { osi: 'BASE' } } }),
        );
        expect(result.body.fields.osi).to.equal('BASE');
    });

    it('lets promo substitution win over the offer-mapping fallback', async function () {
        stubIndex('ccd', 'idx', indexFixture([{ sourceoffer: 'BASE', targetoffer: 'MAPPED', geos: ['mas:country/US'] }]));
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=PROMO')))
            .returns(createResponse(200, stubbedOffer('promo')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                promoScopeById: { frag: { promoMap: {}, substituteMap: { BASE: 'PROMO' } } },
                body: { id: 'frag', fields: { osi: 'BASE' } },
            }),
        );
        expect(result.body.fields.osi).to.equal('PROMO');
    });

    it('prefetches the offer mapping through transformer.init', async function () {
        stubIndex('ccd', 'idx', indexFixture([{ sourceoffer: 'BASE', targetoffer: 'MAPPED', geos: ['mas:country/US'] }]));
        expect(await wcs.init(ctx())).to.deep.equal([{ sourceOffer: 'BASE', targetOffer: 'MAPPED', geos: ['mas:country/US'] }]);
    });

    it('uses the offer mapping prefetched on context.promises.wcs', async function () {
        // No index stub — if wcs.process re-fetched instead of reading the prefetch, the map would be empty.
        fetchStub
            .withArgs(sinon.match((url) => url.includes('offer_selector_ids=MAPPED')))
            .returns(createResponse(200, stubbedOffer('mapped')));
        const result = await wcs.process(
            ctx({
                wcsConfiguration: CONFIGURATION(),
                promises: { wcs: Promise.resolve([{ sourceOffer: 'BASE', targetOffer: 'MAPPED', geos: ['mas:country/US'] }]) },
                body: { id: 'frag', fields: { osi: 'BASE' } },
            }),
        );
        expect(result.body.fields.osi).to.equal('MAPPED');
    });
});

describe('wcs preview request reuse', function () {
    let fetchStub;

    const context = (osis = 'OSI-A', overrides = {}) => ({
        api_key: 'testing_wcs',
        locale: 'es_AR',
        preview: { url: 'https://preview.example.com' },
        wcsConfiguration: CONFIGURATION(),
        body: { fields: { prices: `<span data-wcs-osi="${osis}"></span>` } },
        ...overrides,
    });

    beforeEach(function () {
        globalThis.localStorage = {
            getItem: () => null,
            setItem: () => {},
        };
        clearWcsCache();
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            const params = new URL(url).searchParams;
            return createResponse(200, {
                resolvedOffers: params
                    .get('offer_selector_ids')
                    .split(',')
                    .map((osi) => ({ offerSelectorIds: [osi], promotionCode: params.get('promotion_code') })),
            });
        });
    });

    afterEach(function () {
        clearWcsCache();
        fetchStub.restore();
        delete globalThis.localStorage;
    });

    it('reuses completed requests across preview fragments', async function () {
        await wcs.process(context());
        const second = await wcs.process(context());

        expect(fetchStub.callCount).to.equal(1);
        expect(second.body.wcs.prod['OSI-A-ar-mult'][0].offerSelectorIds).to.deep.equal(['OSI-A']);
    });

    it('reuses concurrent requests across preview fragments', async function () {
        await Promise.all([wcs.process(context()), wcs.process(context())]);

        expect(fetchStub.callCount).to.equal(1);
    });

    it('reuses an individual offer for comparison placeholders without losing the other offer', async function () {
        await wcs.process(context());
        const comparison = await wcs.process(context('OSI-B,OSI-A'));
        await wcs.process(context('OSI-B,OSI-A'));

        expect(fetchStub.callCount).to.equal(2);
        expect(
            fetchStub.getCalls().map(({ args: [url] }) => new URL(url).searchParams.get('offer_selector_ids')),
        ).to.deep.equal(['OSI-A', 'OSI-B']);
        expect(comparison.body.wcs.prod['OSI-A-ar-mult'][0].offerSelectorIds).to.deep.equal(['OSI-A']);
        expect(comparison.body.wcs.prod['OSI-B-ar-mult'][0].offerSelectorIds).to.deep.equal(['OSI-B']);
    });

    it('keeps plain and promoted lookups separate', async function () {
        await wcs.process(context());
        const promoContext = () =>
            context('OSI-A', {
                body: {
                    fields: {
                        osi: 'OSI-A',
                        promoCode: 'ACTIVE_PROMO',
                        prices: '<span data-wcs-osi="OSI-A"></span>',
                    },
                },
            });
        const promoted = await wcs.process(promoContext());
        await wcs.process(promoContext());

        expect(fetchStub.callCount).to.equal(2);
        expect(promoted.body.wcs.prod['OSI-A-ar-mult-active_promo'][0].promotionCode).to.equal('ACTIVE_PROMO');
    });

    it('does not let an optional comparison lookup shorten the timeout of a required offer', async function () {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        fetchStub
            .withArgs(sinon.match((url) => new URL(url).searchParams.get('offer_selector_ids') === 'OSI-A'))
            .callsFake(
                () =>
                    new Promise((resolve) =>
                        setTimeout(
                            () => resolve(createResponse(200, { resolvedOffers: [{ offerSelectorIds: ['OSI-A'] }] })),
                            1100,
                        ),
                    ),
            );
        try {
            const pending = wcs.process(
                context('OSI-A', {
                    body: {
                        fields: { prices: '<span data-wcs-osi="OSI-A"></span>' },
                        settings: { prices: '<span data-wcs-osi="OSI-A,OSI-B"></span>' },
                    },
                }),
            );
            await clock.tickAsync(1100);
            const result = await pending;

            expect(result.body.wcs.prod['OSI-A-ar-mult'][0].offerSelectorIds).to.deep.equal(['OSI-A']);
        } finally {
            clock.restore();
        }
    });

    for (const [name, overrides] of [
        ['country', { locale: 'es_CL' }],
        ['locale', { locale: 'en_AR' }],
        ['API key', { api_key: 'another_client' }],
        [
            'endpoint',
            { wcsConfiguration: [{ wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage', env: 'stage' }] },
        ],
        ['landscape', { wcsConfiguration: [{ ...CONFIGURATION()[0], landscape: 'ALL' }] }],
    ]) {
        it(`does not reuse offers for a different ${name}`, async function () {
            await wcs.process(context());
            await wcs.process(context('OSI-A', overrides));

            expect(fetchStub.callCount).to.equal(2);
        });
    }

    it('does not share mutations between preview fragments', async function () {
        const first = await wcs.process(context());
        first.body.wcs.prod['OSI-A-ar-mult'][0].offerSelectorIds.push('changed');
        const second = await wcs.process(context());

        expect(second.body.wcs.prod['OSI-A-ar-mult'][0].offerSelectorIds).to.deep.equal(['OSI-A']);
    });

    it('retries failed requests instead of caching failures', async function () {
        fetchStub.onFirstCall().returns(createResponse(404, {}));
        await wcs.process(context());
        const retry = await wcs.process(context());

        expect(fetchStub.callCount).to.equal(2);
        expect(retry.body.wcs.prod).to.have.property('OSI-A-ar-mult');
    });

    it('fetches fresh offers after clearing the preview cache', async function () {
        await wcs.process(context());
        clearWcsCache();
        await wcs.process(context());

        expect(fetchStub.callCount).to.equal(2);
    });

    it('fetches fresh offers after the preview cache expires', async function () {
        await wcs.process(context());
        const expired = Date.now() + 6 * 60 * 1000 + 1;
        const now = sinon.stub(Date, 'now').returns(expired);
        try {
            await wcs.process(context());
        } finally {
            now.restore();
        }

        expect(fetchStub.callCount).to.equal(2);
    });

    it('does not cache requests carrying custom headers', async function () {
        const overrides = { DEFAULT_HEADERS: { 'X-Test': 'custom' } };
        await wcs.process(context('OSI-A', overrides));
        await wcs.process(context('OSI-A', overrides));

        expect(fetchStub.callCount).to.equal(2);
    });

    it('does not cache published requests', async function () {
        await wcs.process(context('OSI-A', { preview: false }));
        await wcs.process(context('OSI-A', { preview: false }));

        expect(fetchStub.callCount).to.equal(2);
    });
});

describe('wcs collection promos', function () {
    let context = {};
    let fetchStub;

    const stubbedOffer = (name) => ({ resolvedOffers: [{ name }] });

    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
        fetchStub.resolves(createResponse(200, stubbedOffer('default')));
        context = {
            api_key: 'testing_wcs',
            locale: 'en_US',
            wcsConfiguration: CONFIGURATION(),
        };
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('caches each card with its own promo when two cards have different promos', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-B"></span>' },
            references: {
                card1: { value: { fields: { osi: 'OSI-A', promoCode: 'PROMO_A' } } },
                card2: { value: { fields: { osi: 'OSI-B', promoCode: 'PROMO_B' } } },
            },
        };
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult-promo_a');
        expect(context.body.wcs.prod).to.have.property('OSI-B-us-mult-promo_b');
        expect(context.body.wcs.prod).to.not.have.property('OSI-A-us-mult-promo_b');
        expect(context.body.wcs.prod).to.not.have.property('OSI-B-us-mult-promo_a');
    });

    it('caches the plain offer for a no-promo card sharing a collection with a promoted card', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-B"></span>' },
            references: {
                card1: { value: { fields: { osi: 'OSI-A', promoCode: 'PROMO_A' } } },
                card2: { value: { fields: { osi: 'OSI-B' } } },
            },
        };
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult-promo_a');
        expect(context.body.wcs.prod).to.have.property('OSI-B-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('OSI-B-us-mult-promo_a');
    });

    it('never applies a collection card promo to a different cards bare osi', async function () {
        context.body = {
            fields: { prices: '<span data-wcs-osi="OSI-A"></span><span data-wcs-osi="OSI-BARE"></span>' },
            references: {
                card1: { value: { fields: { osi: 'OSI-A', promoCode: 'PROMO_A' } } },
            },
        };
        context = await wcs.process(context);
        expect(context.body.wcs.prod).to.have.property('OSI-A-us-mult-promo_a');
        expect(context.body.wcs.prod).to.have.property('OSI-BARE-us-mult');
        expect(context.body.wcs.prod).to.not.have.property('OSI-BARE-us-mult-promo_a');
    });
});
