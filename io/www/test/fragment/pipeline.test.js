import { expect } from 'chai';
import sinon from 'sinon';
import { main as action, resetCache, handleGarbageCollection } from '../../src/fragment/pipeline.js';
import { constants } from 'node:perf_hooks';
import v8 from 'v8';
import { createSwrCache, getMemoryStats, setHeapBudget } from '../../src/fragment/utils/swr-cache.js';
import { clearSettingsCache } from '../../src/fragment/transformers/settings.js';
import { clearDictionaryCache } from '../../src/fragment/transformers/replace.js';
import { clearPromoCache } from '../../src/fragment/transformers/promotions.js';
import { mockDictionary } from './replace.test.js';
import SETTINGS_RESPONSE from './mocks/settings-sandbox.json' with { type: 'json' };
import zlib from 'zlib';

import FRAGMENT_RESPONSE_EN from './mocks/fragment-en-default.json' with { type: 'json' };
import FRAGMENT_RESPONSE_FR from './mocks/fragment-fr.json' with { type: 'json' };
import DICTIONARY_FOR_COLLECTION_RESPONSE from './mocks/dictionaryForCollection.json' with { type: 'json' };
import COLLECTION_RESPONSE from './mocks/collection.json' with { type: 'json' };
import { MockFiles } from './mocks/MockFiles.js';
import { MockState } from './mocks/MockState.js';
import { createResponse } from './mocks/MockFetch.js';

let fetchStub;

describe('fragment pipeline garbage collection observer', () => {
    let cache;
    let clock;
    let heapUsed;
    let maxHeapUsed;
    let name;

    beforeEach(function () {
        maxHeapUsed = getMemoryStats().maxHeapUsed;
        setHeapBudget();
        clock = sinon.stub(performance, 'now').returns(1000);
        name = `observer-${this.currentTest.title}`;
        cache = createSwrCache({ name });
        heapUsed = 0;
        setHeapBudget(1000, () => heapUsed);
        for (const key of ['a', 'b', 'c', 'd']) cache.set({}, key, key.repeat(98));
        heapUsed = 1000 + getMemoryStats().bytes - 250;
        cache.set({}, 'e', 'e'.repeat(98));
    });

    afterEach(() => {
        cache.clear();
        sinon.restore();
        setHeapBudget(maxHeapUsed, () => v8.getHeapStatistics().used_heap_size);
    });

    const gc = (startTime, kind = constants.NODE_PERFORMANCE_GC_MAJOR) => ({ startTime, detail: { kind } });
    const notify = (...entries) => handleGarbageCollection({ getEntries: () => entries });
    const stats = () => getMemoryStats().caches[name];

    it('preserves credit for a batch containing only minor GCs', () => {
        notify(gc(1500, constants.NODE_PERFORMANCE_GC_MINOR), gc(2500, constants.NODE_PERFORMANCE_GC_MINOR));
        cache.set({}, 'f', 'f'.repeat(98));

        expect(stats()).to.deep.equal({ entries: 4, bytes: 400, evictions: 2 });
    });

    it('clears credit older than a major GC but preserves credit before a newer minor GC', () => {
        clock.returns(2000);
        heapUsed += 100;
        cache.set({}, 'f', 'f'.repeat(98));
        heapUsed = 1150;

        notify(gc(1500), gc(2500, constants.NODE_PERFORMANCE_GC_MINOR));
        cache.set({}, 'g', 'g'.repeat(98));

        expect(stats()).to.deep.equal({ entries: 3, bytes: 300, evictions: 4 });
    });

    it('uses the newest major GC in a batch containing several major GCs', () => {
        clock.returns(2000);
        heapUsed += 100;
        cache.set({}, 'f', 'f'.repeat(98));
        clock.returns(3000);
        heapUsed += 100;
        cache.set({}, 'g', 'g'.repeat(98));
        heapUsed = 1150;

        notify(gc(1500), gc(2500), gc(3500, constants.NODE_PERFORMANCE_GC_MINOR));
        cache.set({}, 'h', 'h'.repeat(98));

        expect(stats()).to.deep.equal({ entries: 3, bytes: 300, evictions: 5 });
    });

    it('accumulates repeated eviction rounds until the next major GC clears them together', () => {
        notify(gc(500));
        clock.returns(2000);
        heapUsed += 100;
        cache.set({}, 'f', 'f'.repeat(98));
        clock.returns(3000);
        heapUsed += 100;
        cache.set({}, 'g', 'g'.repeat(98));
        cache.set({}, 'h', 'h'.repeat(98));
        expect(stats()).to.deep.equal({ entries: 4, bytes: 400, evictions: 4 });
        heapUsed = 1250;

        notify(gc(3500));
        cache.set({}, 'i', 'i'.repeat(98));

        expect(stats()).to.deep.equal({ entries: 2, bytes: 200, evictions: 7 });
    });

    it('ignores batches with no major GC entries', () => {
        notify({ startTime: 1500 }, gc(2500, constants.NODE_PERFORMANCE_GC_INCREMENTAL));
        notify();
        cache.set({}, 'f', 'f'.repeat(98));

        expect(stats()).to.deep.equal({ entries: 4, bytes: 400, evictions: 2 });
    });
});

function decompress(response) {
    const body =
        response.body?.length > 0
            ? JSON.parse(zlib.brotliDecompressSync(Buffer.from(response.body, 'base64')).toString('utf-8'))
            : undefined;
    return {
        ...response,
        body,
    };
}

// refresh invocations are not triggered from the tests, unless they pass their own openwhisk client
const noRefresh = { openwhiskFactory: () => ({ actions: { invoke: async () => ({}) } }) };

async function getFragment({ state, files, ...params }, deps = noRefresh) {
    return decompress(await action({ api_key: 'wcms-commerce-ims-ro-user-milo', ...params }, { ...deps, state, files }));
}

const EXPECTED_HEADERS = {
    'Access-Control-Expose-Headers': 'X-Request-Id,Etag,Last-Modified,server-timing',
    'Content-Encoding': 'br',
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
};

const SETTINGS_INDEX_URL_SANDBOX =
    'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/settings/index';
const SETTINGS_INDEX_URL_PREVIEW =
    'https://odinpreview.corp.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/settings/index';
const SETTINGS_CONTENT_URL = (settingsId) =>
    `https://odin.adobe.com/adobe/contentFragments/${settingsId}?references=all-hydrated`;
const SETTINGS_CONTENT_URL_PREVIEW = (settingsId) =>
    `https://odinpreview.corp.adobe.com/adobe/contentFragments/${settingsId}?references=all-hydrated`;

function mockSettings(fetchStub, preview = false, settingsId = 'settings-id') {
    const indexUrl = preview ? SETTINGS_INDEX_URL_PREVIEW : SETTINGS_INDEX_URL_SANDBOX;
    const contentUrl = preview ? SETTINGS_CONTENT_URL_PREVIEW(settingsId) : SETTINGS_CONTENT_URL(settingsId);
    fetchStub.withArgs(indexUrl).returns(createResponse(200, { id: settingsId }));
    fetchStub.withArgs(contentUrl).returns(createResponse(200, SETTINGS_RESPONSE));
}

function setupFragmentMocks(fetchStub, { id, path, fields = {} }, preview = false) {
    // setup dictionary mocks
    mockDictionary(preview, fetchStub);
    // setup settings mocks so pipeline context gets settings
    mockSettings(fetchStub, preview);

    const odinDomain = `https://${preview ? 'odinpreview.corp' : 'odin'}.adobe.com`;
    const odinUriRoot = preview ? '/adobe/contentFragments' : '/adobe/contentFragments';
    // english fragment by id
    fetchStub
        .withArgs(`${odinDomain}${odinUriRoot}/some-en-us-fragment?references=all-hydrated`)
        .returns(createResponse(200, FRAGMENT_RESPONSE_EN));

    // french fragment by path
    fetchStub
        .withArgs(`${odinDomain}${odinUriRoot}/byPath?path=/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app`)
        .returns(createResponse(200, { id: 'some-fr-fr-fragment' }));

    // candadian french fragment by path — not found (empty body)
    fetchStub
        .withArgs(`${odinDomain}${odinUriRoot}/byPath?path=/content/dam/mas/sandbox/fr_CA/ccd-slice-wide-cc-all-app`)
        .returns(createResponse(200, {}));

    // french fragment by id
    fetchStub
        .withArgs(`${odinDomain}${odinUriRoot}/some-fr-fr-fragment?references=all-hydrated`)
        .returns(createResponse(200, FRAGMENT_RESPONSE_FR));

    // promotions folder — no active promotions by default
    fetchStub
        .withArgs(`${odinDomain}${odinUriRoot}/?path=/content/dam/mas/promotions&limit=50`)
        .returns(createResponse(200, { items: [] }));

    // WCS prefill — hardcoded prod config is always merged in; return empty offers
    fetchStub
        .withArgs(sinon.match((url) => typeof url === 'string' && url.includes('web_commerce_artifact')))
        .returns(createResponse(200, { resolvedOffers: [] }));
}

const EXPECTED_BODY = {
    id: 'some-fr-fr-fragment',
    path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
};
// Includes the settings, price literals and countdown-copy placeholder.
const EXPECTED_BODY_HASH = '679f15d2c449c265cda36eb7c7ebc9bf921937494f773dc4650dda857118b9ec';

const RANDOM_OLD_DATE = 'Thu, 27 Jul 1978 09:00:00 GMT';

describe('WCS API key onboarding', () => {
    let state;
    let clock;
    const request = () => ({ id: 'some-en-us-fragment', locale: 'en_US', state });
    const wcsUrl = sinon.match((url) => url.includes('web_commerce_artifact'));

    beforeEach(() => {
        resetCache();
        clearSettingsCache();
        clearDictionaryCache();
        clearPromoCache();
        state = new MockState();
        clock = sinon.useFakeTimers({ toFake: ['Date'] });
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake(() => createResponse(404, {}));
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment' });
        fetchStub
            .withArgs(wcsUrl)
            .returns(createResponse(403, { title: 'ErrInvalidAPIKey', error_code: 403003, message: 'API key is invalid' }));
    });

    afterEach(() => {
        fetchStub.restore();
        clock.restore();
        resetCache();
    });

    it('returns an explicit, non-cacheable 403 instead of a successful fragment without prices', async () => {
        const response = await getFragment(request());

        expect(response.statusCode).to.equal(403);
        expect(response.body).to.deep.equal({ message: 'api_key not onboarded on WCS' });
        expect(response.headers['Cache-Control']).to.equal('no-store');
        expect(state.store).not.to.have.property('req-some-en-us-fragment-en_US');
    });

    it('logs the WCS denial without a generic pipeline error or stack trace', async () => {
        const output = sinon.stub(console, 'error');
        try {
            const response = await getFragment(request());

            expect(response.statusCode).to.equal(403);
            expect(output.calledWithMatch('api_key deny-listed on WCS')).to.be.true;
            expect(output.calledWithMatch('Error occurred while processing request')).to.be.false;
        } finally {
            output.restore();
        }
    });

    it('rejects subsequent fragment requests in the same runtime without upstream calls or content reads', async () => {
        await getFragment(request());
        fetchStub.resetHistory();
        const stateGet = sinon.spy(state, 'get');

        const fragment = await getFragment({ ...request(), id: 'another-fragment' });
        expect(fragment.statusCode).to.equal(403);
        expect(fragment.body).to.deep.equal({ message: 'api_key not onboarded on WCS' });
        expect(fragment.headers['Cache-Control']).to.equal('no-store');
        expect(fetchStub.called).to.be.false;
        expect(stateGet.getCalls().filter(({ args: [key] }) => key !== 'configuration')).to.be.empty;
    });

    it('retries upstream exactly when the default 60-second denial expires', async () => {
        await getFragment(request());
        fetchStub.withArgs(wcsUrl).returns(createResponse(200, { resolvedOffers: [] }));
        fetchStub.resetHistory();
        clock.tick(59999);
        expect((await getFragment(request())).statusCode).to.equal(403);
        expect(fetchStub.called).to.be.false;

        clock.tick(1);
        expect((await getFragment(request())).statusCode).to.equal(200);
        expect(fetchStub.calledWith(wcsUrl)).to.be.true;
    });

    it('uses the trusted TTL configuration instead of a request-supplied override', async () => {
        state.store.configuration = JSON.stringify({ networkConfig: { apiKeyDenyListTtl: '2000' } });
        await getFragment(request());
        fetchStub.withArgs(wcsUrl).returns(createResponse(200, { resolvedOffers: [] }));
        clock.tick(1000);
        expect((await getFragment({ ...request(), networkConfig: { apiKeyDenyListTtl: 0 } })).statusCode).to.equal(403);

        clock.tick(1000);
        expect((await getFragment(request())).statusCode).to.equal(200);
    });

    it('does not deny a different accepted API key', async () => {
        await getFragment(request());
        fetchStub.withArgs(wcsUrl).returns(createResponse(200, { resolvedOffers: [] }));

        const response = await getFragment({ ...request(), api_key: 'wcms-commerce-ims-ro-user-milo-test' });

        expect(response.statusCode).to.equal(200);
    });

    it('shares a successful in-flight rebuild across different API keys', async () => {
        let signalWcs;
        let releaseWcs;
        const started = new Promise((resolve) => (signalWcs = resolve));
        const gate = new Promise((resolve) => (releaseWcs = resolve));
        fetchStub.withArgs(wcsUrl).callsFake(async () => {
            signalWcs();
            await gate;
            return createResponse(200, { resolvedOffers: [{ offerId: 'shared-offer' }] });
        });

        const first = getFragment(request());
        await started;
        const second = getFragment({ ...request(), api_key: 'wcms-commerce-ims-ro-user-milo-test' });
        await new Promise((resolve) => setImmediate(resolve));
        releaseWcs();
        const responses = await Promise.all([first, second]);

        expect(responses.map(({ statusCode }) => statusCode)).to.deep.equal([200, 200]);
        expect(responses[0].body).to.deep.equal(responses[1].body);
        expect(
            fetchStub
                .getCalls()
                .filter(({ args: [url] }) => wcsUrl.test(url))
                .map(({ args: [url] }) => new URL(url).searchParams.get('api_key')),
        ).to.deep.equal(['wcms-commerce-ims-ro-user-milo', 'wcms-commerce-ims-ro-user-milo']);
    });

    it('stores production prices despite a permanent stage key rejection', async () => {
        state.store.configuration = JSON.stringify({
            wcsConfiguration: [{ env: 'stage', wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage' }],
        });
        fetchStub
            .withArgs(sinon.match((url) => new URL(url).hostname === 'www.adobe.com'))
            .returns(createResponse(200, { resolvedOffers: [{ offerId: 'production-offer' }] }));

        const first = await getFragment(request());
        expect(first.statusCode).to.equal(200);
        expect(Object.values(first.body.wcs.prod).flat()).to.have.lengthOf(2);
        expect(first.body.wcs['stage-legacy']).to.deep.equal({});
        expect(state.store).to.have.property('req-some-en-us-fragment-en_US-stage-legacy');
        fetchStub.resetHistory();

        expect((await getFragment(request())).body).to.deep.equal(first.body);
        expect(fetchStub.called).to.be.false;
    });

    it('serves shared cached prices except during a known key denial', async () => {
        const rejectedKey = 'wcms-commerce-ims-ro-user-milo-test';
        fetchStub.withArgs(wcsUrl).returns(createResponse(200, { resolvedOffers: [{ offerId: 'cached-offer' }] }));
        const cached = await getFragment(request());
        fetchStub.withArgs(wcsUrl).returns(createResponse(403, { title: 'ErrInvalidAPIKey', error_code: 403003 }));
        fetchStub.resetHistory();

        expect((await getFragment({ ...request(), api_key: rejectedKey })).body).to.deep.equal(cached.body);
        expect(fetchStub.called).to.be.false;
        expect((await getFragment({ ...request(), api_key: rejectedKey, locale: 'fr_FR' })).statusCode).to.equal(403);
        fetchStub.resetHistory();

        expect((await getFragment({ ...request(), api_key: rejectedKey })).statusCode).to.equal(403);
        expect(fetchStub.called).to.be.false;
        clock.tick(60000);

        expect((await getFragment({ ...request(), api_key: rejectedKey })).body).to.deep.equal(cached.body);
        expect(fetchStub.called).to.be.false;
    });

    it('does not propagate an in-flight WCS 403 to a concurrent request with a different API key', async () => {
        const rejectedKey = 'wcms-commerce-ims-ro-user-milo-test';
        let signalWcs;
        let releaseWcs;
        const wcsStarted = new Promise((resolve) => (signalWcs = resolve));
        const wcsGate = new Promise((resolve) => (releaseWcs = resolve));
        fetchStub.withArgs(wcsUrl).callsFake(async (url) => {
            if (new URL(url).searchParams.get('api_key') === rejectedKey) {
                signalWcs();
                await wcsGate;
                return createResponse(403, { title: 'ErrInvalidAPIKey', error_code: 403003, message: 'API key is invalid' });
            }
            return createResponse(200, { resolvedOffers: [{ offerId: 'valid-offer' }] });
        });

        const rejected = getFragment({ ...request(), api_key: rejectedKey });
        await wcsStarted;
        const legitimate = getFragment(request());
        const otherLegitimate = getFragment({ ...request(), api_key: 'wcms-commerce-ims-ro-user-milo-other' });
        await new Promise((resolve) => setImmediate(resolve));
        releaseWcs();
        const [bad, good, otherGood] = await Promise.all([rejected, legitimate, otherLegitimate]);

        expect(bad.statusCode).to.equal(403);
        expect(good.statusCode).to.equal(200);
        expect(otherGood.statusCode).to.equal(200);
        expect(otherGood.body).to.deep.equal(good.body);
        expect(Object.values(good.body.wcs.prod).flat()).to.deep.equal([
            { offerId: 'valid-offer' },
            { offerId: 'valid-offer' },
        ]);
        expect(fetchStub.getCalls().filter(({ args: [url] }) => wcsUrl.test(url))).to.have.lengthOf(4);
    });

    it('propagates an in-flight WCS 403 to a joined request with the same API key without retrying', async () => {
        let signalWcs;
        let releaseWcs;
        const started = new Promise((resolve) => (signalWcs = resolve));
        const gate = new Promise((resolve) => (releaseWcs = resolve));
        fetchStub.withArgs(wcsUrl).callsFake(async () => {
            signalWcs();
            await gate;
            return createResponse(403, { title: 'ErrInvalidAPIKey', error_code: 403003 });
        });

        const first = getFragment(request());
        await started;
        const second = getFragment(request());
        await new Promise((resolve) => setImmediate(resolve));
        releaseWcs();
        const responses = await Promise.all([first, second]);

        for (const response of responses) {
            expect(response.statusCode).to.equal(403);
            expect(response.body).to.deep.equal({ message: 'api_key not onboarded on WCS' });
            expect(response.headers['Cache-Control']).to.equal('no-store');
        }
        expect(fetchStub.getCalls().filter(({ args: [url] }) => wcsUrl.test(url))).to.have.lengthOf(2);
        expect(state.store).not.to.have.property('req-some-en-us-fragment-en_US');
    });

    for (const status of [400, 401, 403, 404, 429, 500, 503, 504]) {
        it(`preserves the current response and retries after a WCS ${status}`, async () => {
            state.store.configuration = JSON.stringify({ networkConfig: { retries: 1, retryDelay: 0 } });
            fetchStub.withArgs(wcsUrl).returns(createResponse(status, { detail: 'Unavailable' }));
            expect((await getFragment(request())).statusCode).to.equal(200);
            fetchStub.resetHistory();

            expect((await getFragment({ ...request(), instant: new Date().toISOString() })).statusCode).to.equal(200);
            expect(fetchStub.calledWith(wcsUrl)).to.be.true;
        });
    }
});

describe('Orion fragment pipeline', () => {
    beforeEach(() => {
        resetCache();
        clearSettingsCache();
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake(() => createResponse(404, {}));
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment' });
        fetchStub
            .withArgs(sinon.match((url) => typeof url === 'string' && url.includes('web_commerce_artifact')))
            .callsFake((url) =>
                createResponse(200, {
                    resolvedOffers: [
                        {
                            offerId: new URL(url).searchParams.get('serveLatest') === 'true' ? 'orion' : 'legacy',
                        },
                    ],
                }),
            );
    });

    afterEach(() => {
        fetchStub.restore();
        resetCache();
        clearSettingsCache();
    });

    it('returns isolated latest prefill for both stage and production', async () => {
        const state = new MockState();
        await state.put(
            'configuration',
            JSON.stringify({
                wcsConfiguration: [
                    { env: 'stage', wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage', landscape: 'ALL' },
                ],
            }),
        );
        const response = await getFragment({
            id: 'some-en-us-fragment',
            locale: 'en_US',
            serveLatest: 'true',
            state,
        });
        expect(response.statusCode).to.equal(200);
        expect(response.body.wcs).to.have.property('stage-latest');
        expect(response.body.wcs).not.to.have.property('stage');
        const latest = Object.values(response.body.wcs['stage-latest']).flat();
        expect(latest).not.to.be.empty;
        expect(latest.every(({ offerId }) => offerId === 'orion')).to.be.true;
        expect(
            Object.values(response.body.wcs['prod-latest'])
                .flat()
                .every(({ offerId }) => offerId === 'orion'),
        ).to.be.true;
    });

    it('isolates latest production response metadata without a stage configuration', async () => {
        const state = new MockState();
        const response = await getFragment({
            id: 'some-en-us-fragment',
            locale: 'en_US',
            serveLatest: 'true',
            state,
        });
        expect(response.statusCode).to.equal(200);
        expect(state.store).not.to.have.property('req-some-en-us-fragment-en_US');
        expect(state.store).to.have.property('req-some-en-us-fragment-en_US-latest-v2');
        expect(response.body.wcs).to.have.all.keys('prod-latest');
    });

    it('rebuilds latest offers instead of serving a fresh pre-rollout mixed-environment response', async () => {
        const state = new MockState();
        const files = new MockFiles();
        const oldKey = 'req-some-en-us-fragment-en_US-latest';
        const oldBody = { ...EXPECTED_BODY, wcs: { prod: {}, 'stage-latest': {} } };
        await state.put(
            'configuration',
            JSON.stringify({
                wcsConfiguration: [
                    { env: 'stage', wcsURL: 'https://www.stage.adobe.com/web_commerce_artifact_stage', landscape: 'ALL' },
                ],
            }),
        );
        await state.put(oldKey, JSON.stringify({ hash: 'old-hash', lastModified: RANDOM_OLD_DATE, refreshedAt: Date.now() }));
        await files.write(
            'fragment-cache/res-some-en-us-fragment-en_US-latest.json',
            JSON.stringify({
                hash: 'old-hash',
                body: zlib.brotliCompressSync(JSON.stringify(oldBody)).toString('base64'),
            }),
        );
        const request = { id: 'some-en-us-fragment', locale: 'en_US', serveLatest: 'true', state, files };

        const response = await getFragment(request);

        expect(response.statusCode).to.equal(200);
        expect(response.body.wcs).to.have.all.keys('prod-latest', 'stage-latest');
        expect(Object.values(response.body.wcs['prod-latest']).flat()).not.to.be.empty;
        const fetchCount = fetchStub.callCount;
        expect((await getFragment(request)).body).to.deep.equal(response.body);
        expect(fetchStub.callCount).to.equal(fetchCount);
    });

    it('keeps production default, legacy and latest stored responses separate', async () => {
        const state = new MockState();
        const files = new MockFiles();
        for (const [serveLatest, namespace, suffix] of [
            [undefined, 'prod', ''],
            [false, 'prod-legacy', '-legacy'],
            [true, 'prod-latest', '-latest-v2'],
        ]) {
            const response = await getFragment({
                id: 'some-en-us-fragment',
                locale: 'en_US',
                serveLatest,
                state,
                files,
            });
            expect(response.statusCode).to.equal(200);
            expect(response.body.wcs).to.have.all.keys(namespace);
            expect(state.store).to.have.property(`req-some-en-us-fragment-en_US${suffix}`);
            const offers = Object.values(response.body.wcs[namespace]).flat();
            expect(offers).not.to.be.empty;
            expect(offers.every(({ offerId }) => offerId === (serveLatest ? 'orion' : 'legacy'))).to.be.true;
        }
    });
});

const runOnFilledState = async (fetchStub, entry, headers) => {
    setupFragmentMocks(fetchStub, {
        id: 'some-en-us-fragment',
        path: 'someFragment',
        fields: {
            description: 'corps',
            cta: '{{buy-now}}',
        },
    });
    const state = new MockState();
    await state.put('req-some-en-us-fragment-fr_FR', entry);
    await state.put('configuration', JSON.stringify({ debugLogs: true }));
    return await getFragment({
        id: 'some-en-us-fragment',
        state,
        locale: 'fr_FR',
        __ow_headers: headers,
    });
};

describe('collection placeholders', () => {
    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            console.warn('[test] unmatched fetch stub:', url);
            return createResponse(404, { detail: 'Not Found' }, 'Not Found');
        });
        clearSettingsCache();
        clearDictionaryCache();
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('should work', async () => {
        mockSettings(fetchStub);
        const state = new MockState();
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/07f9729e-dc1f-4634-829d-7aa469bb0d33?references=all-hydrated',
            )
            .returns(createResponse(200, COLLECTION_RESPONSE));
        // Placeholders resolve from the acom baseline dictionary (direct-hydrated).
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/acom/en_US/dictionary/index')
            .returns(createResponse(200, { id: 'acom_en_US_dictionary' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/acom_en_US_dictionary?references=direct-hydrated')
            .returns(createResponse(200, DICTIONARY_FOR_COLLECTION_RESPONSE));
        state.put(
            'req-07f9729e-dc1f-4634-829d-7aa469bb0d33-en_US',
            '{"hash":"c4b6f3c040708c47444316d4e103268c8f2fb91c35dc4609ecccc29803f2aec0","lastModified":"Mon, 09 Jun 2025 07:43:58 GMT","fragmentsIds":{"settings-id":"settings-id","dictionary-id":"412fda08-7b73-4a01-a04f-1953e183bad2"}}',
        );
        const result = await getFragment({
            id: '07f9729e-dc1f-4634-829d-7aa469bb0d33',
            state,
            locale: 'en_US',
        });
        expect(result.body.placeholders.searchResultsMobileText).to.equal(
            '<p><span data-placeholder="resultCount"></span>&nbsp;results in&nbsp;<strong><span data-placeholder="searchTerm"></span></strong></p>',
        );
    });
});

describe('pipeline corner cases', () => {
    beforeEach(() => {
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            console.warn('[test] unmatched fetch stub:', url);
            return createResponse(404, { detail: 'Not Found' }, 'Not Found');
        });
        mockDictionary(false, fetchStub);
        resetCache();
        clearSettingsCache();
        clearPromoCache();
    });

    afterEach(() => {
        fetchStub.restore();
    });

    it('includes init-phase fetch durations in the final pipeline timings log', async () => {
        setupFragmentMocks(fetchStub, {});
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/promotions&limit=50').returns(
            createResponse(200, {
                items: [
                    {
                        id: 'timed-project',
                        path: '/content/dam/mas/promotions/sale',
                        fields: { surfaces: ['sandbox'], tags: ['mas:promotion/sale'] },
                    },
                ],
            }),
        );
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/timed-project?references=all-hydrated')
            .returns(createResponse(200, { fields: { offers: ['|SAVE|'] } }));
        const output = sinon.stub(console, 'log');
        try {
            const result = await getFragment({
                id: 'some-en-us-fragment',
                locale: 'en_US',
                state: new MockState(),
            });
            expect(result.statusCode).to.equal(200);
            const timings = output.getCalls().find(({ args }) => args[0].includes('timings (time and duration)'));
            expect(timings.args[0]).to.match(/main-fetch-fragment t:[\d.]+, d:[\d.]+/);
            expect(timings.args[0]).to.match(/main-fetch-promotions-hydrate-timed-project t:[\d.]+, d:[\d.]+/);
        } finally {
            output.restore();
        }
    });

    it('should handle main timeout', async () => {
        const odinDomain = 'https://odin.adobe.com';
        const odinUriRoot = '/adobe/contentFragments';
        //simulate slow response
        fetchStub
            .withArgs(`${odinDomain}${odinUriRoot}/some-en-us-fragment?references=all-hydrated`)
            .returns(new Promise((resolve) => setTimeout(() => resolve(createResponse(200, FRAGMENT_RESPONSE_EN)), 50)));

        fetchStub
            .withArgs(`${odinDomain}${odinUriRoot}?path=/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app`)
            .returns(createResponse(200, { id: 'some-fr-fr-fragment' }));

        fetchStub
            .withArgs(`${odinDomain}${odinUriRoot}/some-fr-fr-fragment?references=all-hydrated`)
            .returns(createResponse(200, FRAGMENT_RESPONSE_FR));

        const state = new MockState();
        await state.put('configuration', `{"networkConfig":{"mainTimeout":10,"retries": 1}}`);

        const result = await action(
            {
                api_key: 'wcms-commerce-ims-ro-user-milo',
                id: 'some-en-us-fragment',
                locale: 'fr_FR',
            },
            { state },
        );
        expect(result.statusCode).to.equal(504);
        expect(result.message).to.equal('Fragment pipeline timed out');
    });

    it('action should be defined', () => {
        expect(action).to.be.a('function');
    });

    it('should reject preview mode with 400', async () => {
        const result = await action(
            {
                id: 'some-en-us-fragment',
                locale: 'en_US',
                preview: true,
            },
            { state: new MockState() },
        );
        expect(result.statusCode).to.equal(400);
        expect(result.message).to.equal('Preview mode is not supported in this pipeline');
        expect(fetchStub.called).to.be.false;
    });

    it('should 400 on an unknown type', async () => {
        const result = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', type: 'xml', state: new MockState() });
        expect(result.statusCode).to.equal(400);
        expect(result.body.message).to.equal("invalid parameter 'type'");
        expect(fetchStub.called).to.be.false;
    });

    it('should 400 on an empty type', async () => {
        const result = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', type: '', state: new MockState() });
        expect(result.statusCode).to.equal(400);
        expect(result.body.message).to.equal("invalid parameter 'type'");
        expect(fetchStub.called).to.be.false;
    });

    it("should 400 on an invalid api key's type", async () => {
        const state = new MockState();
        await state.put(
            'configuration',
            JSON.stringify({ apiKeyDefaults: { 'wcms-commerce-ims-ro-user-milo': { type: 'txt' } } }),
        );
        const result = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', state });
        expect(result.statusCode).to.equal(400);
        expect(result.body.message).to.equal("invalid parameter 'type'");
        expect(fetchStub.called).to.be.false;
    });

    it("keys the request metadata on the requested type, or the api key's one", async () => {
        setupFragmentMocks(fetchStub, {});
        const state = new MockState();
        await state.put(
            'configuration',
            JSON.stringify({ apiKeyDefaults: { 'wcms-commerce-ims-ro-user-milo': { type: 'text' } } }),
        );
        expect((await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', state })).statusCode).to.equal(200);
        expect((await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', type: 'json', state })).statusCode).to.equal(
            200,
        );
        const keys = Object.keys(state.store).filter((key) => key.startsWith('req-'));
        expect(keys).to.include.members(['req-some-en-us-fragment-en_US.y-text', 'req-some-en-us-fragment-en_US.y-json']);
    });

    it('ignores request parameters that are not part of the request', async () => {
        setupFragmentMocks(fetchStub, {});
        const result = await getFragment({
            id: 'some-en-us-fragment',
            locale: 'en_US',
            state: new MockState(),
            fragmentsIds: { 'settings-id': 'other-id', 'default-locale-id': 'other-id' },
            offerId: 'other-offer',
            networkConfig: { mainTimeout: 1 },
        });
        expect(result.statusCode).to.equal(200);
        expect(fetchStub.getCalls().some(({ args: [url] }) => url.includes('other-'))).to.be.false;
    });

    it('serves the fields as authored without type nor api key default', async () => {
        setupFragmentMocks(fetchStub, {});
        const state = new MockState();
        const result = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', state });
        expect(result.statusCode).to.equal(200);
        expect(result.body.fields.description.value).to.include('<a class="modal-Link"');
        expect(Object.keys(state.store)).to.include('req-some-en-us-fragment-en_US');
    });

    // SNYK-JS-PARSE5-22742152: a field with consecutive low surrogates made the parser throw, which was a 503
    it('serves a rich text field with consecutive low surrogates for every type', async () => {
        const fragment = structuredClone(FRAGMENT_RESPONSE_EN);
        fragment.fields.description.value = '<p>a\uDC00\uDC00b</p>';
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
            .returns(createResponse(200, fragment));
        for (const type of ['html', 'json', 'text']) {
            const result = await getFragment({ id: 'some-en-us-fragment', locale: 'en_US', type, state: new MockState() });
            expect(result.statusCode, type).to.equal(200);
            expect(JSON.stringify(result.body.fields.description), type).to.include('a\\udc00\\udc00b');
        }
    });

    it('should 400 when api_key param is missing', async () => {
        const result = await action(
            {
                id: 'some-en-us-fragment',
                locale: 'en_US',
            },
            { state: new MockState() },
        );
        expect(result.statusCode).to.equal(400);
        expect(result.message).to.equal('missing api_key');
        expect(fetchStub.called).to.be.false;
    });

    it('should 401 when api_key is not in the accepted list', async () => {
        const result = await getFragment({
            id: 'some-en-us-fragment',
            locale: 'en_US',
            api_key: 'not-a-real-client',
            state: new MockState(),
        });
        expect(result.statusCode).to.equal(401);
        expect(result.message).to.equal('unauthorized api_key');
        expect(fetchStub.called).to.be.false;
    });

    it('should 401 when the request parameters list the api_key', async () => {
        const result = await getFragment({
            id: 'some-en-us-fragment',
            locale: 'en_US',
            api_key: 'not-a-real-client',
            apiKeys: ['not-a-real-client'],
            state: new MockState(),
        });
        expect(result.statusCode).to.equal(401);
    });

    it('should 200 when api_key matches a hardcoded CreativeCloud version regex', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: new MockState(),
            locale: 'fr_FR',
            api_key: 'CreativeCloud_v42_99',
        });
        expect(result.statusCode).to.equal(200);
    });

    it('should return 200 for an es_PR territory request (content PR, commerce US)', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        // es_PR is a region of the ACOM es_ES default locale; defaultLanguage looks up the
        // es_ES default-locale fragment id, then fetches it hydrated.
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/es_ES/ccd-slice-wide-cc-all-app',
            )
            .returns(createResponse(200, { id: 'some-es-es-fragment' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-es-es-fragment?references=all-hydrated')
            .returns(createResponse(200, FRAGMENT_RESPONSE_FR));
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: new MockState(),
            locale: 'es_PR',
            country: 'US',
        });
        expect(result.statusCode).to.equal(200);
    });

    it('does not leak a US-scoped WCS request as country=PR for an es_PR request (MWPW-204652)', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        // es_PR is a region of the ACOM es_ES default locale; defaultLanguage looks up the
        // es_ES default-locale fragment id, then fetches it hydrated.
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/es_ES/ccd-slice-wide-cc-all-app',
            )
            .returns(createResponse(200, { id: 'some-es-es-fragment' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-es-es-fragment?references=all-hydrated')
            .returns(createResponse(200, FRAGMENT_RESPONSE_FR));
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: new MockState(),
            locale: 'es_PR',
            country: 'US',
        });
        expect(result.statusCode).to.equal(200);
        const wcsCalls = fetchStub.getCalls().filter((call) => String(call.args[0]).includes('web_commerce_artifact'));
        expect(wcsCalls.length).to.be.greaterThan(0);
        expect(wcsCalls.every((call) => String(call.args[0]).includes('country=US'))).to.be.true;
        expect(wcsCalls.some((call) => String(call.args[0]).includes('country=PR'))).to.be.false;
    });

    it('does not resolve WCS pricing against an account country outside the locale market (MWPW-207865)', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        // en_GB is its own default locale on ACOM (regions AU, IN); a US country param must not
        // reach the WCS pricing lookup, even though it flows through unrestricted elsewhere.
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/en_GB/ccd-slice-wide-cc-all-app',
            )
            .returns(createResponse(200, { id: 'some-en-gb-fragment' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-gb-fragment?references=all-hydrated')
            .returns(createResponse(200, FRAGMENT_RESPONSE_FR));
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: new MockState(),
            locale: 'en_GB',
            country: 'US',
        });
        expect(result.statusCode).to.equal(200);
        const wcsCalls = fetchStub.getCalls().filter((call) => String(call.args[0]).includes('web_commerce_artifact'));
        expect(wcsCalls.length).to.be.greaterThan(0);
        expect(wcsCalls.every((call) => String(call.args[0]).includes('country=GB'))).to.be.true;
        expect(wcsCalls.some((call) => String(call.args[0]).includes('country=US'))).to.be.false;
    });

    it('should accept a state-supplied literal api_key', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['my-test-key'] }));
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
            api_key: 'my-test-key',
        });
        expect(result.statusCode).to.equal(200);
    });

    it('should accept a state-supplied slash-wrapped regex pattern', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['/^my_v\\d+$/'] }));
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
            api_key: 'my_v3',
        });
        expect(result.statusCode).to.equal(200);
    });

    it('no arguments should return 400', async () => {
        const result = await getFragment({
            state: new MockState(),
        });
        expect(result).to.deep.equal({
            headers: EXPECTED_HEADERS,
            body: {
                message: 'requested parameters id (or offer, template & surface) & locale are not present',
            },
            statusCode: 400,
        });
    });

    it('unknown locale should return 400 without hitting Odin', async () => {
        const result = await getFragment({ id: 'some-fragment', locale: 'zz_ZZ', state: new MockState() });
        expect(result.statusCode).to.equal(400);
        expect(result.body.message).to.match(/unknown locale/i);
        expect(fetchStub.called).to.be.false;
    });

    it('bad path should return 400', async () => {
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated')
            .returns(createResponse(200, { path: '/content/bad-path' }));
        const state = new MockState();
        await state.put(
            'req-some-en-us-fragment-fr_FR',
            JSON.stringify({
                fragmentsIds: {
                    'dictionary-id': 'sandbox_fr_FR_dictionary',
                    'default-locale-id': 'some-fr-fr-fragment',
                    'settings-id': 'settings-id',
                },
                lastModified: 'Tue, 21 Nov 2024 08:00:00 GMT',
                hash: EXPECTED_BODY_HASH,
            }),
        );
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
        });
        expect(result).to.deep.equal({
            headers: EXPECTED_HEADERS,
            body: {
                message: 'source path is either not here or invalid',
            },
            statusCode: 400,
        });
    });

    it('should handle fetch timeouts', async () => {
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/test-fragment?references=all-hydrated')
            .returns(new Promise((resolve) => setTimeout(() => resolve(createResponse(200, {})), 50)));

        const state = new MockState();
        await state.put('configuration', '{"networkConfig":{"fetchTimeout":20,"retries":1,"retryDelay":1}}');
        const result = await getFragment({
            id: 'test-fragment',
            state,
            locale: 'fr_FR',
        });

        expect(result).to.deep.equal({
            statusCode: 504,
            headers: EXPECTED_HEADERS,
            body: {
                message: 'fetch timeout',
            },
        });
    });

    it('should handle fetch exceptions', async () => {
        fetchStub.withArgs(sinon.match(/adobe\/contentFragments\/test-fragment/)).rejects(new Error('Network error'));
        const state = new MockState();
        await state.put('configuration', '{"networkConfig":{"retries": 2, "retryDelay": 1}}');
        const result = await getFragment({
            id: 'test-fragment',
            state,
            locale: 'fr_FR',
        });

        expect(result).to.deep.equal({
            statusCode: 503,
            headers: EXPECTED_HEADERS,
            body: {
                message: 'fetch error',
            },
        });
    });

    it('should handle 404 response status', async () => {
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/test-fragment?references=all-hydrated')
            .returns(createResponse(404, null, 'Not Found'));

        const result = await getFragment({
            id: 'test-fragment',
            state: new MockState(),
            locale: 'fr_FR',
        });

        expect(result).to.deep.equal({
            statusCode: 404,
            headers: EXPECTED_HEADERS,
            body: {
                message: 'nok',
            },
        });
    });

    it('should manage ignore old if-modified', async () => {
        const result = await runOnFilledState(
            fetchStub,
            JSON.stringify({
                fragmentsIds: {
                    'dictionary-id': 'sandbox_fr_FR_dictionary',
                    'default-locale-id': 'some-fr-fr-fragment',
                    'settings-id': 'settings-id',
                },
                lastModified: 'Tue, 21 Nov 2024 08:00:00 GMT',
                hash: EXPECTED_BODY_HASH,
            }),
            {
                'if-modified-since': RANDOM_OLD_DATE,
            },
        );
        expect(result.body).to.deep.include(EXPECTED_BODY);
        expect(result.statusCode).to.equal(200);
    });

    it('should manage same etag with no lastmodified', async () => {
        const result = await runOnFilledState(
            fetchStub,
            JSON.stringify({
                fragmentsIds: {
                    'dictionary-id': 'sandbox_fr_FR_dictionary',
                    'default-locale-id': 'some-fr-fr-fragment',
                    'settings-id': 'settings-id',
                },
                hash: EXPECTED_BODY_HASH,
            }),
            {
                'if-modified-since': RANDOM_OLD_DATE,
            },
        );
        expect(result.statusCode).to.equal(200);
        expect(result.body).to.deep.include(EXPECTED_BODY);
    });

    it('should manage bad cache entry', async () => {
        const result = await runOnFilledState(fetchStub, 'undefined', {});
        expect(result.body).to.deep.include(EXPECTED_BODY);
        expect(result.statusCode).to.equal(200);
    });

    it('should manage null cache entry', async () => {
        const result = await runOnFilledState(fetchStub, 'null', {});
        expect(result.body).to.deep.include(EXPECTED_BODY);
        expect(result.statusCode).to.equal(200);
    });
});

describe('caching headers', () => {
    beforeEach(() => {
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            console.warn('[test] unmatched fetch stub:', url);
            return createResponse(404, { detail: 'Not Found' }, 'Not Found');
        });
        resetCache();
        clearSettingsCache();
    });

    afterEach(() => {
        fetchStub.restore();
    });

    it('should include Cache-Control header in successful responses', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            locale: 'fr_FR',
        });

        expect(result.statusCode).to.equal(200);
        expect(result.headers).to.have.property('Cache-Control');
        expect(result.headers['Cache-Control']).to.equal('public, max-age=300, stale-while-revalidate=86400');
    });

    it('should include Cache-Control header in 304 responses', async () => {
        const result = await runOnFilledState(
            fetchStub,
            JSON.stringify({
                fragmentsIds: {
                    'dictionary-id': 'sandbox_fr_FR_dictionary',
                    'default-locale-id': 'some-fr-fr-fragment',
                    'settings-id': 'settings-id',
                },
                lastModified: RANDOM_OLD_DATE,
                hash: EXPECTED_BODY_HASH,
            }),
            {
                'if-modified-since': 'Tue, 21 Nov 2050 08:00:00 GMT',
            },
        );

        expect(result.statusCode).to.equal(304);
        expect(result.headers).to.have.property('Cache-Control');
        expect(result.headers['Cache-Control']).to.equal('public, max-age=300, stale-while-revalidate=86400');
    });

    it('should include Cache-Control header in error responses', async () => {
        mockSettings(fetchStub);
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/test-fragment?references=all-hydrated')
            .returns(createResponse(404, { message: 'Fragment not found' }));

        const result = await getFragment({
            id: 'test-fragment',
            state: new MockState(),
            locale: 'fr_FR',
        });

        expect(result.statusCode).to.equal(404);
        expect(result.headers).to.have.property('Cache-Control');
        expect(result.headers['Cache-Control']).to.equal('public, max-age=300, stale-while-revalidate=86400');
    });

    it('should include Cache-Control header in timeout responses', async () => {
        fetchStub.restore();
        resetCache();
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/test-fragment?references=all-hydrated')
            .returns(createResponse(200, {}));

        const state = new MockState();
        state.put('configuration', '{"networkConfig":{"fetchTimeout":20,"retries":1,"retryDelay":1}}');

        const result = await getFragment({
            id: 'test-fragment',
            state,
            locale: 'fr_FR',
        });

        expect(result.statusCode).to.equal(504);
        expect(result.headers).to.have.property('Cache-Control');
        expect(result.headers['Cache-Control']).to.equal('public, max-age=300, stale-while-revalidate=86400');
    });
});

export { getFragment, setupFragmentMocks, mockSettings, runOnFilledState, EXPECTED_BODY, EXPECTED_BODY_HASH, RANDOM_OLD_DATE };
