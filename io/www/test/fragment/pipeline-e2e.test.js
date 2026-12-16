import zlib from 'zlib';
import { expect } from 'chai';
import sinon from 'sinon';
import { CARD_MODEL_ID, COLLECTION_MODEL_ID } from '../../src/fragment/utils/common.js';
import { readFileSync } from 'fs';
import { resetCache, ACTION_INPUTS } from '../../src/fragment/pipeline.js';
import { getRequestMetadata } from '../../src/fragment/utils/cache.js';
import { clearSettingsCache } from '../../src/fragment/transformers/settings.js';
import { clearPromoCache } from '../../src/fragment/transformers/promotions.js';
import { clearBaselineCache, offersUrl } from '../../src/fragment/transformers/offer.js';
import { mockDictionary } from './replace.test.js';
import DICTIONARY_RESPONSE from './mocks/dictionary.json' with { type: 'json' };
import SETTINGS_RESPONSE from './mocks/settings-sandbox.json' with { type: 'json' };
import FRAGMENT_RESPONSE_EN from './mocks/fragment-en-default.json' with { type: 'json' };
import FRAGMENT_AH_DE_DE_CORRUPTED from './mocks/fragment-ah-de_DE-corrupted.json' with { type: 'json' };
import { MockFiles } from './mocks/MockFiles.js';
import { MockState } from './mocks/MockState.js';
import { createResponse } from './mocks/MockFetch.js';
import { makeProject, makeHydratedProject, FOLDER_URL, hydrateUrl } from './promotions.test.js';
import {
    getFragment,
    setupFragmentMocks,
    runOnFilledState,
    EXPECTED_BODY,
    EXPECTED_BODY_HASH,
    RANDOM_OLD_DATE,
} from './pipeline.test.js';

let fetchStub;

describe('pipeline end to end', () => {
    beforeEach(() => {
        fetchStub = sinon.stub(globalThis, 'fetch').callsFake((url) => {
            console.warn('[test] unmatched fetch stub:', url);
            return createResponse(404, { detail: 'Not Found' }, 'Not Found');
        });
        mockDictionary(false, fetchStub);
        resetCache();
        clearSettingsCache();
        clearPromoCache();
        clearBaselineCache();
    });

    afterEach(() => {
        fetchStub.restore();
    });

    for (const { surface, locale, country, market } of [
        { surface: 'acom', locale: 'pt_BR', country: 'US', market: 'BR' },
        { surface: 'express', locale: 'pt_BR', country: 'FR', market: 'BR' },
        { surface: 'express', locale: 'pt_BR', country: 'US', market: 'US' },
        { surface: 'express', locale: 'pt_BR', country: 'BR', market: 'BR' },
        { surface: 'acom', locale: 'fr_FR', country: 'BE', market: 'BE' },
        { surface: 'acom', locale: 'es_PR', country: 'PR', market: 'US' },
    ]) {
        it(`exposes the WCS market ${market} for ${surface} ${locale} + ${country}`, async () => {
            setupFragmentMocks(fetchStub, {});
            fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/market-fragment?references=all-hydrated').returns(
                createResponse(200, {
                    id: 'market-fragment',
                    path: `/content/dam/mas/${surface}/${locale === 'es_PR' ? 'es_ES' : locale}/market-fragment`,
                    model: { id: CARD_MODEL_ID },
                    fields: {
                        variant: 'headless',
                        osi: 'market-osi',
                        prices: {
                            mimeType: 'text/html',
                            value: '<span is="inline-price" data-wcs-osi="market-osi"></span>',
                        },
                    },
                }),
            );
            fetchStub
                .withArgs(sinon.match((url) => String(url).includes('web_commerce_artifact')))
                .returns(createResponse(200, { resolvedOffers: [{ offerId: 'market-offer' }] }));

            const result = await getFragment({
                id: 'market-fragment',
                state: new MockState(),
                locale,
                country,
            });

            expect(result.statusCode).to.equal(200);
            expect(result.body.settings.market).to.equal(market);
            expect(result.body.wcs.prod[`market-osi-${market.toLowerCase()}-mult`]).to.have.lengthOf(1);
            const requests = fetchStub.getCalls().filter(({ args: [url] }) => String(url).includes('web_commerce_artifact'));
            expect(requests).not.to.be.empty;
            expect(requests.every(({ args: [url] }) => new URL(url).searchParams.get('country') === market)).to.be.true;
        });
    }

    it('should return fully baked /content/dam/mas/sandbox/fr_FR/someFragment', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        const files = new MockFiles();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            files,
            locale: 'fr_FR',
        });
        expect(result.statusCode).to.equal(200);
        expect(result.body).to.deep.include(EXPECTED_BODY);
        expect(result.body.placeholders.countdownTimerText).to.equal('countdown-timer-text');
        expect(result.headers).to.have.property('Last-Modified');
        expect(result.headers).to.have.property('ETag');
        expect(result.headers['ETag']).to.equal(EXPECTED_BODY_HASH);
        expect(Object.keys(state.store)).to.have.members(['req-some-en-us-fragment-fr_FR']);
        expect(Object.keys(files.store)).to.have.members(['fragment-cache/res-some-en-us-fragment-fr_FR.json']);
        const stored = JSON.parse(files.store['fragment-cache/res-some-en-us-fragment-fr_FR.json']);
        expect(stored.hash).to.equal(EXPECTED_BODY_HASH);
        expect(JSON.parse(zlib.brotliDecompressSync(Buffer.from(stored.body, 'base64')))).to.deep.equal(result.body);
        const json = JSON.parse(state.store['req-some-en-us-fragment-fr_FR']);
        delete json.lastModified; // removing the date to avoid flakiness
        expect(json).to.deep.include({
            fragmentsIds: {
                'dictionary-id-acom-fr_FR': 'acom_fr_FR_dictionary',
                'dictionary-id-sandbox-fr_FR': 'sandbox_fr_FR_dictionary',
                'default-locale-id': 'some-fr-fr-fragment',
                'settings-id': 'settings-id',
            },
            hash: EXPECTED_BODY_HASH,
        });
    });

    it('should log a cache miss with its timings, then cache hits with their status', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        const output = sinon.stub(console, 'log');
        const request = { id: 'some-en-us-fragment', state, locale: 'fr_FR' };
        const summary = (prefix) =>
            output
                .getCalls()
                .map(({ args }) => args[0])
                .filter((line) => line.includes(prefix));
        try {
            await getFragment(request);
            await getFragment(request);
            await getFragment({ ...request, __ow_headers: { 'if-modified-since': 'Tue, 21 Nov 2050 08:00:00 GMT' } });
            expect(summary('memory:')).to.have.lengthOf(1);
            const now = Date.now();
            sinon.stub(Date, 'now').returns(now + 61 * 1000);
            await getFragment(request);
        } finally {
            output.restore();
            Date.now.restore?.();
        }
        // memory usage is logged on its own line, on the first request then at most once a minute
        const memory = summary('memory:');
        expect(memory).to.have.lengthOf(2);
        expect(memory[0]).to.match(
            /memory: process rss=[\d.]+MB heap used [\d.]+MB of [\d.]+MB \| caches [\d.]+[KM]B up to heap used [\d.]+MB in \d+ entries, \d+ evicted: .* \| container [0-9a-f]{8} up \d+m$/,
        );
        const [miss, ...others] = summary('cache miss');
        expect(others).to.be.empty;
        expect(miss).to.match(
            /pipeline completed: some-en-us-fragment fr_FR -> 200 in [\d.]+ms \| cache miss req-some-en-us-fragment-fr_FR \| timings \(time and duration\) .*main-fetch-fragment t:.*d:[\d.]+$/,
        );
        const hits = summary('cache hit');
        expect(hits).to.have.lengthOf(3);
        expect(hits[0]).to.match(
            /pipeline completed: some-en-us-fragment fr_FR -> 200 in [\d.]+ms \| cache hit req-some-en-us-fragment-fr_FR \(refreshed \d+s ago\)$/,
        );
        expect(hits[1]).to.match(/-> 304 in [\d.]+ms \| cache hit req-some-en-us-fragment-fr_FR \(refreshed \d+s ago\)$/);
        expect(hits[1]).not.to.include('timings');
    });

    it('should rebuild once for concurrent requests on the same key', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        // a slow fragment fetch keeps the first rebuild in progress while the second request reads the cache
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
            .returns(new Promise((resolve) => setTimeout(() => resolve(createResponse(200, FRAGMENT_RESPONSE_EN)), 30)));
        const state = new MockState();
        const output = sinon.stub(console, 'log');
        const request = { id: 'some-en-us-fragment', state, locale: 'fr_FR' };
        let results;
        try {
            results = await Promise.all([
                getFragment(request),
                getFragment({ ...request, __ow_headers: { 'if-modified-since': 'Tue, 21 Nov 2050 08:00:00 GMT' } }),
            ]);
        } finally {
            output.restore();
        }
        const [first, second] = results;
        expect(first.statusCode).to.equal(200);
        expect(first.body).to.deep.include(EXPECTED_BODY);
        expect(second.statusCode).to.equal(304);
        expect(second.headers.ETag).to.equal(first.headers.ETag);
        const fragmentFetches = fetchStub
            .getCalls()
            .filter(({ args }) => args[0].includes('/some-en-us-fragment?references=all-hydrated'));
        expect(fragmentFetches).to.have.lengthOf(1);
        const lines = output.getCalls().map(({ args }) => args[0]);
        expect(lines.filter((line) => line.includes('cache miss'))).to.have.lengthOf(1);
        expect(lines.find((line) => line.includes('cache joined'))).to.match(
            /-> 304 in [\d.]+ms \| cache joined req-some-en-us-fragment-fr_FR$/,
        );
    });

    // a stored response with its metadata, refreshed `age` ago
    const storeResponse = (age, body = '{"stale":true}') => {
        const state = new MockState();
        if (age !== undefined) {
            state.store['req-some-en-us-fragment-fr_FR'] = JSON.stringify({
                hash: 'old-hash',
                lastModified: RANDOM_OLD_DATE,
                refreshedAt: Date.now() - age,
            });
        }
        const files = new MockFiles();
        files.store['fragment-cache/res-some-en-us-fragment-fr_FR.json'] = JSON.stringify({
            hash: 'old-hash',
            body: zlib.brotliCompressSync(body).toString('base64'),
        });
        return { state, files };
    };

    it('should not serve a stored response older than an hour when the rebuild fails', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
            .returns(createResponse(500, {}));
        const { state, files } = storeResponse(61 * 60 * 1000);
        const result = await getFragment({ id: 'some-en-us-fragment', state, files, locale: 'fr_FR' });
        expect(result.statusCode).to.be.at.least(500);
    });

    it('should not store a degraded rebuild', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/acom/fr_FR/dictionary/index')
            .returns(createResponse(500, {}));
        const { state, files } = storeResponse(61 * 60 * 1000);
        const metadata = state.store['req-some-en-us-fragment-fr_FR'];
        const response = files.store['fragment-cache/res-some-en-us-fragment-fr_FR.json'];
        const output = sinon.stub(console, 'log');
        let result;
        try {
            result = await getFragment({ id: 'some-en-us-fragment', state, files, locale: 'fr_FR' });
        } finally {
            output.restore();
        }
        const summary = output
            .getCalls()
            .map(({ args }) => args[0])
            .find((line) => line.includes('pipeline completed'));
        expect(state.store['req-some-en-us-fragment-fr_FR']).to.equal(metadata);
        expect(files.store['fragment-cache/res-some-en-us-fragment-fr_FR.json']).to.equal(response);
        expect(result.statusCode).to.equal(200);
        expect(result.body.id).to.equal('some-fr-fr-fragment');
        expect(summary).to.match(/cache miss req-some-en-us-fragment-fr_FR \(degraded by dictionary acom\/fr_FR, not stored\)/);
    });

    describe('serving a stale response while refreshing it in the background', () => {
        const request = { id: 'some-en-us-fragment', locale: 'fr_FR' };
        let invoke;
        const deps = () => ({ openwhiskFactory: () => ({ actions: { invoke } }) });
        const fragmentFetches = () =>
            fetchStub.getCalls().filter(({ args }) => args[0].includes('/some-en-us-fragment?references=all-hydrated'));
        const logs = async (run) => {
            const output = sinon.stub(console, 'log');
            const errors = sinon.stub(console, 'error');
            try {
                return {
                    result: await run(),
                    lines: [...output.getCalls(), ...errors.getCalls()].map(({ args }) => args[0]),
                };
            } finally {
                output.restore();
                errors.restore();
            }
        };
        const summaries = (lines) => lines.filter((line) => line.includes('pipeline completed'));

        beforeEach(() => {
            process.env.__OW_ACTION_NAME = '/namespace/MerchAtScale/fragment';
            invoke = sinon.stub().resolves({ activationId: 'some-activation' });
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        });

        afterEach(() => {
            delete process.env.__OW_ACTION_NAME;
            Date.now.restore?.();
        });

        it('should not pass back any of the fragment action inputs declared in app.config.yaml', () => {
            const config = readFileSync(new URL('../../app.config.yaml', import.meta.url), 'utf8');
            const inputs = config.match(/ fragment:\n[\s\S]*?inputs:\n((?: +\w+: .*\n)+)/)[1].match(/\w+(?=:)/g);
            expect(ACTION_INPUTS).to.have.members(inputs);
        });

        for (const { title, age, detail } of [
            { title: 'a frequent request, 5 minutes after the last refresh', age: 5 * 60 * 1000 + 2000, detail: /5m\d+s/ },
            { title: 'an infrequent request, 59 minutes after the last refresh', age: 59 * 60 * 1000, detail: /59m\d+s/ },
        ]) {
            it(`should serve ${title} the stored response, and trigger a refresh once`, async () => {
                const { state, files } = storeResponse(age);
                const { result: results, lines } = await logs(async () => [
                    await getFragment(
                        {
                            ...request,
                            state,
                            files,
                            AOS_URL: 'https://aos.example/offers',
                            AOS_API_KEY: 'some-aos-key',
                            __ow_method: 'get',
                            __ow_headers: { 'x-request-id': 'some-request' },
                        },
                        deps(),
                    ),
                    await getFragment({ ...request, state, files, __ow_method: 'get' }, deps()),
                ]);
                for (const result of results) {
                    expect(result.statusCode).to.equal(200);
                    expect(result.body).to.deep.equal({ stale: true });
                    expect(result.headers.ETag).to.equal('old-hash');
                    expect(result.headers['Cache-Control']).to.equal('public, max-age=30, stale-while-revalidate=86400');
                }
                expect(fragmentFetches()).to.be.empty;
                expect(invoke.calledOnce).to.be.true;
                expect(invoke.firstCall.args[0]).to.deep.equal({
                    name: '/namespace/MerchAtScale/fragment',
                    params: { api_key: 'wcms-commerce-ims-ro-user-milo', ...request, refresh: 'some-request' },
                    blocking: false,
                });
                const [first, second] = summaries(lines);
                expect(first).to.match(
                    /-> 200 in [\d.]+ms \| cache stale req-some-en-us-fragment-fr_FR \(refreshed .*, refresh triggered \(activation some-activation\)\)$/,
                );
                expect(first).to.match(detail);
                expect(second).to.match(
                    /cache stale req-some-en-us-fragment-fr_FR \(refreshed .*, refresh already triggered\)$/,
                );
            });
        }

        it('should send stale responses with the configured CDN max-age', async () => {
            const { state, files } = storeResponse(10 * 60 * 1000);
            await state.put('configuration', '{"networkConfig":{"staleCacheMaxAge":10}}');
            const result = await getFragment({ ...request, state, files }, deps());
            expect(result.headers['Cache-Control']).to.equal('public, max-age=10, stale-while-revalidate=86400');
        });

        it('should trigger a refresh again a minute later', async () => {
            const { state, files } = storeResponse(10 * 60 * 1000);
            await getFragment({ ...request, state, files }, deps());
            const now = Date.now();
            sinon.stub(Date, 'now').returns(now + 61 * 1000);
            await getFragment({ ...request, state, files }, deps());
            expect(invoke.calledTwice).to.be.true;
        });

        it('should rebuild a stored response older than an hour while the request waits', async () => {
            const { state, files } = storeResponse(61 * 60 * 1000);
            const { result, lines } = await logs(() => getFragment({ ...request, state, files }, deps()));
            expect(result.body).to.deep.include(EXPECTED_BODY);
            expect(result.headers['Cache-Control']).to.equal('public, max-age=300, stale-while-revalidate=86400');
            expect(invoke.called).to.be.false;
            expect(summaries(lines)[0]).to.match(/cache miss req-some-en-us-fragment-fr_FR \| timings/);
        });

        it('should rebuild and store the response on a refresh invocation', async () => {
            const { state, files } = storeResponse(10 * 60 * 1000);
            const { result, lines } = await logs(() =>
                getFragment({ ...request, state, files, refresh: 'some-request' }, deps()),
            );
            expect(result.body).to.deep.include(EXPECTED_BODY);
            expect(invoke.called).to.be.false;
            expect(JSON.parse(state.store['req-some-en-us-fragment-fr_FR']).hash).to.equal(EXPECTED_BODY_HASH);
            // every line of the refresh is marked with the id of the request triggering it
            expect(lines.every((line) => line.includes('[refresh-some-request]'))).to.be.true;
            expect(summaries(lines)[0]).to.match(/cache refresh req-some-en-us-fragment-fr_FR \| timings/);
        });

        it('should not rebuild on a refresh invocation when the stored response is fresh', async () => {
            const { state, files } = storeResponse(60 * 1000);
            const { lines } = await logs(() => getFragment({ ...request, state, files, refresh: 'some-request' }, deps()));
            expect(fragmentFetches()).to.be.empty;
            expect(summaries(lines)[0]).to.include('cache hit');
        });

        it('should ignore refresh on a web request', async () => {
            const { state, files } = storeResponse(10 * 60 * 1000);
            const result = await getFragment({ ...request, state, files, refresh: 'some-request', __ow_method: 'get' }, deps());
            expect(result.body).to.deep.equal({ stale: true });
            expect(fragmentFetches()).to.be.empty;
            expect(invoke.calledOnce).to.be.true;
        });

        it('should not trigger a refresh while this container rebuilds the response', async () => {
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
                .returns(new Promise((resolve) => setTimeout(() => resolve(createResponse(200, FRAGMENT_RESPONSE_EN)), 30)));
            const { state, files } = storeResponse(10 * 60 * 1000);
            const { result: results, lines } = await logs(() =>
                Promise.all([
                    getFragment({ ...request, state, files, refresh: 'some-request' }, deps()),
                    getFragment({ ...request, state, files }, deps()),
                ]),
            );
            expect(results[1].body).to.deep.equal({ stale: true });
            expect(invoke.called).to.be.false;
            expect(summaries(lines).find((line) => line.includes('cache stale'))).to.match(/, rebuild in progress\)$/);
        });

        it('should serve the stale response when triggering the refresh fails, and retry next time', async () => {
            invoke.rejects(new Error('throttled'));
            const { state, files } = storeResponse(10 * 60 * 1000);
            const { result, lines } = await logs(async () => {
                const first = await getFragment({ ...request, state, files }, deps());
                await getFragment({ ...request, state, files }, deps());
                return first;
            });
            expect(result.body).to.deep.equal({ stale: true });
            expect(invoke.calledTwice).to.be.true;
            expect(
                lines.some((line) =>
                    line.includes('failed to trigger the refresh of req-some-en-us-fragment-fr_FR: throttled'),
                ),
            ).to.be.true;
            expect(summaries(lines)[0]).to.match(/cache stale .*, refresh trigger failed\)$/);
        });

        it('should serve the stale response when triggering the refresh is slow, and not trigger it again', async () => {
            invoke.returns(new Promise(() => {}));
            const { state, files } = storeResponse(10 * 60 * 1000);
            const { result, lines } = await logs(async () => {
                const first = await getFragment({ ...request, state, files }, deps());
                await getFragment({ ...request, state, files }, deps());
                return first;
            });
            expect(result.body).to.deep.equal({ stale: true });
            expect(invoke.calledOnce).to.be.true;
            expect(
                lines.some((line) =>
                    line.includes('refresh of req-some-en-us-fragment-fr_FR not acknowledged: timed out after 500ms'),
                ),
            ).to.be.true;
            const [first, second] = summaries(lines);
            expect(first).to.match(/cache stale .*, refresh trigger timed out\)$/);
            expect(second).to.match(/cache stale .*, refresh already triggered\)$/);
        });

        it('should serve the stale response before the request deadline when triggering the refresh is slow', async () => {
            invoke.returns(new Promise(() => {}));
            const { state, files } = storeResponse(10 * 60 * 1000);
            await state.put('configuration', '{"networkConfig":{"mainTimeout":200}}');
            const { result, lines } = await logs(() => getFragment({ ...request, state, files }, deps()));
            expect(result.statusCode).to.equal(200);
            expect(result.body).to.deep.equal({ stale: true });
            expect(summaries(lines)[0]).to.match(/cache stale .*, refresh trigger timed out\)$/);
        });
    });

    describe('re-reading State before rebuilding', () => {
        const requestKey = 'req-some-en-us-fragment-fr_FR';
        const responsePath = 'fragment-cache/res-some-en-us-fragment-fr_FR.json';
        const metadata = (age) => ({ hash: 'old-hash', lastModified: RANDOM_OLD_DATE, refreshedAt: Date.now() - age });
        let files;
        const request = (state) => ({ id: 'some-en-us-fragment', state, files, locale: 'fr_FR' });
        const fragmentFetches = () =>
            fetchStub.getCalls().filter(({ args }) => args[0].includes('/some-en-us-fragment?references=all-hydrated'));
        // State and Files hold a response refreshed `age` ago, and this container has a memory copy of it
        const storedState = async (age, body = '{"stored":true}') => {
            const state = new MockState();
            state.store[requestKey] = JSON.stringify(metadata(age));
            files.store[responsePath] = JSON.stringify({
                hash: 'old-hash',
                body: zlib.brotliCompressSync(body).toString('base64'),
            });
            await getRequestMetadata(request(state));
            return state;
        };
        const logs = async (run) => {
            const output = sinon.stub(console, 'log');
            const errors = sinon.stub(console, 'error');
            try {
                return { result: await run(), lines: [...output.getCalls(), ...errors.getCalls()].map(({ args }) => args[0]) };
            } finally {
                output.restore();
                errors.restore();
            }
        };

        beforeEach(() => {
            files = new MockFiles();
            setupFragmentMocks(fetchStub, {
                id: 'some-en-us-fragment',
                path: 'someFragment',
            });
        });

        it('should serve what another container refreshed', async () => {
            const state = await storedState(6 * 60 * 1000);
            state.store[requestKey] = JSON.stringify(metadata(0));
            const { result: results, lines } = await logs(async () => [
                await getFragment(request(state)),
                await getFragment(request(state)),
            ]);
            for (const result of results) {
                expect(result.statusCode).to.equal(200);
                expect(result.body).to.deep.equal({ stored: true });
            }
            expect(fragmentFetches()).to.be.empty;
            const hits = lines.filter((line) => line.includes('cache hit'));
            expect(hits).to.have.lengthOf(2);
            expect(hits[0]).to.match(
                /-> 200 in [\d.]+ms \| cache hit req-some-en-us-fragment-fr_FR \(refreshed \d+s ago, re-read from State\)$/,
            );
            // the memory copy was updated by the re-read
            expect(hits[1]).not.to.include('re-read from State');
        });

        it('should keep the memory copy when State lost it', async () => {
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
                .returns(createResponse(500, {}));
            const state = await storedState(10 * 60 * 1000);
            state.store = {};
            files.store = {};
            const result = await getFragment(request(state));
            expect(result.statusCode).to.equal(200);
            expect(result.body).to.deep.equal({ stored: true });
        });

        it('should rebuild when the State re-read fails', async () => {
            const state = await storedState(2 * 60 * 60 * 1000);
            const get = state.get.bind(state);
            sinon
                .stub(state, 'get')
                .callsFake((key) => (key.startsWith('re') ? Promise.reject(new Error('throttled')) : get(key)));
            const { result, lines } = await logs(() => getFragment(request(state)));
            expect(result.statusCode).to.equal(200);
            expect(result.body).to.deep.include(EXPECTED_BODY);
            expect(fragmentFetches()).to.have.lengthOf(1);
            expect(lines.some((line) => line.includes(`failed to re-read ${requestKey}: throttled`))).to.be.true;
        });

        it('should not re-read what was just read from State', async () => {
            const state = new MockState();
            state.store[requestKey] = JSON.stringify(metadata(2 * 60 * 60 * 1000));
            const get = sinon.spy(state, 'get');
            const read = sinon.spy(files, 'read');
            const result = await getFragment(request(state));
            expect(result.body).to.deep.include(EXPECTED_BODY);
            expect(get.getCalls().filter(({ args }) => args[0] === requestKey)).to.have.lengthOf(1);
            expect(read.getCalls().filter(({ args }) => args[0] === responsePath)).to.have.lengthOf(1);
        });
    });

    it('should not make an instant request join a rebuild in progress', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
            .callsFake(
                () => new Promise((resolve) => setTimeout(() => resolve(createResponse(200, FRAGMENT_RESPONSE_EN)), 30)),
            );
        const state = new MockState();
        const output = sinon.stub(console, 'log');
        const request = { id: 'some-en-us-fragment', state, locale: 'fr_FR' };
        try {
            // the instant request starts once the normal rebuild is in progress
            const delayed = new Promise((resolve) => setTimeout(resolve, 10)).then(() =>
                getFragment({ ...request, instant: '2050-01-01T00:00:00Z' }),
            );
            await Promise.all([getFragment(request), delayed]);
        } finally {
            output.restore();
        }
        const fragmentFetches = fetchStub
            .getCalls()
            .filter(({ args }) => args[0].includes('/some-en-us-fragment?references=all-hydrated'));
        expect(fragmentFetches).to.have.lengthOf(2);
        const lines = output.getCalls().map(({ args }) => args[0]);
        expect(lines.filter((line) => line.includes('cache joined'))).to.be.empty;
    });

    for (const { title, refreshedAt } of [
        { title: 'refreshed 2 hours ago', refreshedAt: Date.now() - 2 * 60 * 60 * 1000 },
        { title: 'never refreshed' },
    ]) {
        it(`should make concurrent requests wait for the rebuild of a stored response ${title}`, async () => {
            setupFragmentMocks(fetchStub, {
                id: 'some-en-us-fragment',
                path: 'someFragment',
            });
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
                .returns(new Promise((resolve) => setTimeout(() => resolve(createResponse(200, FRAGMENT_RESPONSE_EN)), 30)));
            const state = new MockState();
            state.store['req-some-en-us-fragment-fr_FR'] = JSON.stringify({
                hash: 'old-hash',
                lastModified: RANDOM_OLD_DATE,
                refreshedAt,
            });
            const files = new MockFiles();
            files.store['fragment-cache/res-some-en-us-fragment-fr_FR.json'] = JSON.stringify({
                hash: 'old-hash',
                body: zlib.brotliCompressSync('{"stale":true}').toString('base64'),
            });
            const output = sinon.stub(console, 'log');
            const request = { id: 'some-en-us-fragment', state, files, locale: 'fr_FR' };
            let results;
            try {
                results = await Promise.all([getFragment(request), getFragment(request)]);
            } finally {
                output.restore();
            }
            for (const result of results) {
                expect(result.statusCode).to.equal(200);
                expect(result.body).to.deep.include(EXPECTED_BODY);
                expect(result.headers.ETag).to.equal(EXPECTED_BODY_HASH);
            }
            const lines = output.getCalls().map(({ args }) => args[0]);
            expect(lines.filter((line) => line.includes('cache miss'))).to.have.lengthOf(1);
            expect(lines.filter((line) => line.includes('cache joined'))).to.have.lengthOf(1);
        });
    }

    it('should detect already treated /content/dam/mas/sandbox/fr_FR/someFragment if not changed', async () => {
        const result = await runOnFilledState(
            fetchStub,
            JSON.stringify({
                fragmentsIds: {
                    'dictionary-id': 'sandbox_fr_FR_dictionary',
                    'default-locale-id': 'some-fr-fr-fragment',
                    'settings-id': 'settings-id',
                },
                fragmentPath: 'someFragment',
                lastModified: RANDOM_OLD_DATE,
                hash: EXPECTED_BODY_HASH,
            }),
            {
                'if-modified-since': 'Tue, 21 Nov 2050 08:00:00 GMT',
            },
        );
        expect(result.body).to.be.undefined;
        expect(result.statusCode).to.equal(304);
        expect(result.headers).to.have.property('Last-Modified');
        expect(result.headers['Last-Modified']).to.equal(RANDOM_OLD_DATE);
    });

    it('should return fully baked /content/dam/mas/sandbox/fr_FR/someFragment from fr_CA locale request', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_CA/dictionary/index',
            )
            .returns(createResponse(404, {}, 'Not Found'));
        const state = new MockState();
        const files = new MockFiles();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            files,
            locale: 'fr_CA',
        });
        expect(result.statusCode).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            id: 'some-fr-fr-fragment',
        });
        expect(result.headers).to.have.property('Last-Modified');
        expect(result.headers).to.have.property('ETag');
        expect(Object.keys(state.store)).to.have.members(['req-some-en-us-fragment-fr_CA']);
        expect(Object.keys(files.store)).to.have.members(['fragment-cache/res-some-en-us-fragment-fr_CA.json']);
        const json = JSON.parse(state.store['req-some-en-us-fragment-fr_CA']);
        expect(json.fragmentsIds['dictionary-id']).to.not.equal('sandbox_fr_FR_dictionary');
        expect(json.fragmentsIds['default-locale-id']).to.equal('some-fr-fr-fragment');
    });

    it('should return fully baked /content/dam/mas/sandbox/fr_CA/someFragment from fr_FR locale request, and country CA', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_CA/dictionary/index',
            )
            .returns(createResponse(404, {}, 'Not Found'));
        const state = new MockState();
        const files = new MockFiles();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            files,
            locale: 'fr_FR',
            country: 'CA',
        });
        expect(result.statusCode).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            id: 'some-fr-fr-fragment',
        });
        expect(result.headers).to.have.property('Last-Modified');
        expect(result.headers).to.have.property('ETag');
        expect(Object.keys(state.store)).to.have.members(['req-some-en-us-fragment-fr_FR-CA']);
        expect(Object.keys(files.store)).to.have.members(['fragment-cache/res-some-en-us-fragment-fr_FR-CA.json']);
        const json = JSON.parse(state.store['req-some-en-us-fragment-fr_FR-CA']);
        expect(json.fragmentsIds['dictionary-id']).to.not.equal('sandbox_fr_FR_dictionary');
        expect(json.fragmentsIds['default-locale-id']).to.equal('some-fr-fr-fragment');
    });

    it('fetches the region overlay from the regional path when locale=fr_FR + country=BE', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        // country=BE → regionLocale=fr_BE. Base stays acom/fr_FR (setupFragmentMocks); the region
        // overlay is fetched from the fr_BE regional path (direct-hydrated).
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_BE/dictionary/index',
            )
            .returns(createResponse(200, { id: 'sandbox_fr_BE_dictionary' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/sandbox_fr_BE_dictionary?references=direct-hydrated')
            .returns(createResponse(200, { id: 'sandbox_fr_BE_dictionary', references: {} }));
        const state = new MockState();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
            country: 'BE',
        });
        expect(result.statusCode).to.equal(200);
        expect(state.store).to.have.property('req-some-en-us-fragment-fr_FR-BE');
        const json = JSON.parse(state.store['req-some-en-us-fragment-fr_FR-BE']);
        expect(json.fragmentsIds['dictionary-id-sandbox-fr_BE']).to.equal('sandbox_fr_BE_dictionary');
    });

    it('should NOT apply fr_FR settings override when country=CA forces regionLocale=fr_CA', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        const state = new MockState();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
            country: 'CA',
        });
        expect(result.statusCode).to.equal(200);
        // Override `secureLabel` locales = ["fr_FR","fr_BE","fr_CH"] (NOT fr_CA). When the regional
        // locale is fr_CA, the override must NOT fire — default booleanValue=false → optional-text
        // returns ''. If settings see the request locale (fr_FR) by mistake, override fires and
        // secureLabel becomes '{{secure-label}}' (or 'secure-label' after replace).
        expect(result.body.settings?.secureLabel).to.equal('');
    });

    it('should include pzn segment in cache key when pzn is provided', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            locale: 'fr_FR',
            pzn: 'segment-A',
        });
        expect(result.statusCode).to.equal(200);
        expect(state.store).to.have.property('req-some-en-us-fragment-fr_FR.p-segment-A');
    });

    function stubMask(fetchStub) {
        // Mask fragment: variables map 'promo-label' to '{{select}}', a key already in the
        // dictionary mock — replace resolves the nested placeholder in a second pass.
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/masks/black-friday',
            )
            .returns(createResponse(200, { id: 'mask-holiday-id' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/masks/holiday')
            .returns(createResponse(200, { id: 'mask-holiday-id' }));
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/mask-holiday-id').returns(
            createResponse(200, {
                id: 'mask-holiday-id',
                path: '/content/dam/mas/sandbox/fr_FR/masks/holiday',
                model: { id: CARD_MODEL_ID },
                fields: { variables: ['promo-label:{{select}}'] },
                references: {},
            }),
        );
    }

    it('should include mask segment in cache key when mask is provided', async () => {
        setupFragmentMocks(fetchStub, {
            id: 'some-en-us-fragment',
            path: 'someFragment',
        });
        const state = new MockState();
        stubMask(fetchStub);
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state: state,
            locale: 'fr_FR',
            mask: 'black-friday',
        });
        expect(result.statusCode).to.equal(200);
        expect(result.body.id).to.equal('some-fr-fr-fragment');
        expect(result.body.path).to.equal('/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app');
        expect(result.body.maskId).to.equal('mask-holiday-id');
        expect(state.store).to.have.property('req-some-en-us-fragment-fr_FR.m-black-friday');
    });

    it('masks every card of a collection and keys the cache on the mask', async () => {
        const collectionId = 'mask-coll-fr-fr';
        const cardIds = ['mask-card-a-fr-fr', 'mask-card-b-fr-fr'];
        const cardModel = { id: CARD_MODEL_ID };
        const buildCard = (id) => ({
            type: 'content-fragment',
            value: {
                id,
                path: `/content/dam/mas/sandbox/fr_FR/${id}`,
                model: cardModel,
                fields: { variant: 'plans', badge: 'ORIGINAL', variations: [] },
            },
        });
        const collection = {
            id: collectionId,
            path: '/content/dam/mas/sandbox/fr_FR/mask-coll',
            model: { id: COLLECTION_MODEL_ID },
            fields: { cards: cardIds, collections: [], variations: [] },
            references: Object.fromEntries(cardIds.map((id) => [id, buildCard(id)])),
            referencesTree: cardIds.map((id) => ({ fieldName: 'cards', identifier: id, referencesTree: [] })),
        };
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/mask-coll-en-us?references=all-hydrated').returns(
            createResponse(200, {
                ...collection,
                id: 'mask-coll-en-us',
                path: '/content/dam/mas/sandbox/en_US/mask-coll',
                references: {},
                referencesTree: [],
            }),
        );
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/mask-coll')
            .returns(createResponse(200, { id: collectionId }));
        fetchStub
            .withArgs(`https://odin.adobe.com/adobe/contentFragments/${collectionId}?references=all-hydrated`)
            .returns(createResponse(200, collection));
        stubMask(fetchStub);
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/mask-holiday-id').returns(
            createResponse(200, {
                id: 'mask-holiday-id',
                path: '/content/dam/mas/sandbox/fr_FR/masks/holiday',
                model: cardModel,
                fields: { badge: 'MASKED' },
                references: {},
            }),
        );
        const state = new MockState();
        const result = await getFragment({ id: 'mask-coll-en-us', state, locale: 'fr_FR', mask: 'holiday' });
        expect(result.statusCode).to.equal(200);
        expect(result.body.maskId).to.be.undefined;
        for (const id of cardIds) {
            expect(result.body.references[id].value.maskId).to.equal('mask-holiday-id');
            expect(result.body.references[id].value.fields.badge).to.equal('MASKED');
        }
        expect(state.store).to.have.property('req-mask-coll-en-us-fr_FR.m-holiday');
    });

    it('should replace fragment placeholders with values from mask variables', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });

        // Override the fr fragment: badge field contains a placeholder solved by the mask's variables
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated').returns(
            createResponse(200, {
                path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                id: 'some-fr-fr-fragment',
                model: { id: CARD_MODEL_ID },
                fields: {
                    variant: 'plans',
                    osi: 'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ',
                    badge: { value: '{{promo-label}}', mimeType: 'text/html' },
                },
                references: {},
                referencesTree: [],
            }),
        );

        stubMask(fetchStub);

        const state = new MockState();
        const result = await getFragment({
            id: 'some-en-us-fragment',
            state,
            locale: 'fr_FR',
            mask: 'holiday',
        });

        expect(result.statusCode).to.equal(200);
        // {{promo-label}} → {{select}} (from mask variables) → 'Select' (from dictionary)
        expect(result.body.fields.badge.value).to.equal('Select');
    });

    it('should fix corrupted data-extra-options in adobe-home fragment', async () => {
        const fragmentId = '8ede258f-a996-43c4-8525-b52543925ab0';

        // Mock settings for adobe-home surface
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/adobe-home/settings/index')
            .returns(createResponse(200, { id: 'adobe-home-settings-id' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/adobe-home-settings-id?references=all-hydrated')
            .returns(createResponse(200, SETTINGS_RESPONSE));

        // Mock the fragment fetch
        fetchStub
            .withArgs(`https://odin.adobe.com/adobe/contentFragments/${fragmentId}?references=all-hydrated`)
            .returns(createResponse(200, FRAGMENT_AH_DE_DE_CORRUPTED));

        // Mock dictionary for adobe-home de_DE (note the path structure matches adobe-home)
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/adobe-home/de_DE/dictionary/index',
            )
            .returns(createResponse(200, { id: 'de_DE_dictionary' }));

        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/de_DE_dictionary?references=all-hydrated')
            .returns(createResponse(200, DICTIONARY_RESPONSE));

        // Mock promotions folder for adobe-home
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/promotions')
            .returns(createResponse(200, { items: [] }));

        const state = new MockState();
        const result = await getFragment({
            id: fragmentId,
            state: state,
            locale: 'de_DE',
            surface: 'adobe-home',
        });

        expect(result.statusCode).to.equal(200);
        expect(result.body.fields.ctas.value).to.include(
            'data-extra-options="{&quot;actionId&quot;:&quot;try&quot;,&quot;ctx&quot;:&quot;if&quot;}"',
        );
        expect(result.body.fields.ctas.value).to.include(
            'data-extra-options="{&quot;actionId&quot;:&quot;buy&quot;,&quot;ctx&quot;:&quot;if&quot;}"',
        );
        expect(result.body.fields.ctas.value).to.not.include('\\"actionId\\"');
    });

    it('should apply promoCode from active promotion project', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });

        // Active promotion for the sandbox surface, all geos, open date range
        const project = makeProject({
            id: 'proj-bf',
            path: '/content/dam/mas/promotions/black-friday',
            surfaces: ['sandbox'],
            geos: [],
            startDate: null,
            endDate: null,
        });
        fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [project] }));

        // Project-level promoCode applies to all matching fragments
        const hydrated = makeHydratedProject({
            fragmentId: 'some-fr-fr-fragment',
            fragmentPath: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
            promoCode: 'BF2025',
        });
        fetchStub.withArgs(hydrateUrl('proj-bf')).returns(createResponse(200, hydrated));

        const state = new MockState();
        const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR' });

        expect(result.statusCode).to.equal(200);
        // replace transformer resolved {{select}} placeholder
        expect(result.body.fields.ctas.value).to.include('data-analytics-id="buy-now"');
        // promotion applied promoCode from project-level wildcard
        expect(result.body.fields.promoCode).to.equal('BF2025');
    });

    it('should use promo variation over fr_CA regional variation when both match', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });

        // fr_CA dictionary not available — pipeline falls back to fr_FR dict
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_CA/dictionary/index',
            )
            .returns(createResponse(404, {}, 'Not Found'));

        // Active promotion for the sandbox surface
        const project = makeProject({
            id: 'proj-bf',
            path: '/content/dam/mas/promotions/black-friday',
            surfaces: ['sandbox'],
            geos: [],
            startDate: null,
            endDate: null,
        });
        fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [project] }));

        // Project-level promoCode applies as wildcard
        const hydrated = makeHydratedProject({
            fragmentId: 'some-fr-fr-fragment',
            fragmentPath: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
            promoCode: 'BF2025',
        });
        fetchStub.withArgs(hydrateUrl('proj-bf')).returns(createResponse(200, hydrated));

        // Promo variation folder — fr_FR default locale variation
        const variationFolderUrl =
            'https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/sandbox/fr_FR/promotions/black-friday&limit=50';
        fetchStub.withArgs(variationFolderUrl).returns(
            createResponse(200, {
                items: [
                    {
                        id: 'promo-var-id',
                        path: '/content/dam/mas/sandbox/fr_FR/promotions/black-friday/ccd-slice-wide-cc-all-app',
                        fields: { promoText: 'Black Friday Sale' },
                    },
                ],
            }),
        );

        const state = new MockState();
        // fr_FR + CA country → regionLocale resolves to fr_CA → fr_CA regional variation would normally win
        const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR', country: 'CA' });

        expect(result.statusCode).to.equal(200);
        // Promo variation applied: promoText is set from the promo variation
        expect(result.body.fields.promoText).to.equal('Black Friday Sale');
        // fr_CA regional variation NOT applied: badge has no "canadian card"
        expect(result.body.fields.badge?.value).to.not.equal('canadian card');
        // promoCode also applied from promotion
        expect(result.body.fields.promoCode).to.equal('BF2025');
    });

    describe('per-offer promo + substitute + ignore-variations for one country, global variation for another', () => {
        const OFFER_OSI = 'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ';
        const VARIATION_FOLDER_FR_FR =
            'https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/sandbox/fr_FR/promotions/black-friday&limit=50';

        // Active seasonal promo project targeting the fragment. For DE, the offer carries a promo
        // code, an OSI substitution, and an ignore-variations flag. A single global promo variation
        // lives in the default-locale (fr_FR) folder and applies wherever it is not ignored.
        // `withPriceElement` adds an inline price carrying the offer's osi, so the wcs transformer
        // actually resolves pricing for it (a bare `fields.osi` alone is skipped by scanMasElements).
        function setupPromoScenario(fetchStub, { withPriceElement = false } = {}) {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });

            // Controlled base fragment: known osi, no local variations, so the only variation in play
            // is the project's global promo variation.
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated')
                .returns(
                    createResponse(200, {
                        path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                        id: 'some-fr-fr-fragment',
                        model: { id: CARD_MODEL_ID },
                        fields: {
                            variant: 'plans',
                            osi: OFFER_OSI,
                            ...(withPriceElement && {
                                prices: {
                                    value: `<span is="inline-price" data-wcs-osi="${OFFER_OSI}"></span>`,
                                    mimeType: 'text/html',
                                },
                            }),
                        },
                        references: {},
                        referencesTree: [],
                    }),
                );

            const project = makeProject({
                id: 'proj-bf',
                path: '/content/dam/mas/promotions/black-friday',
                surfaces: ['sandbox'],
                geos: [],
            });
            fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [project] }));

            const hydrated = makeHydratedProject({
                fragmentId: 'some-fr-fr-fragment',
                fragmentPath: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
                promoCode: null,
                offers: [
                    `${OFFER_OSI}|DE20|mas:country/DE`,
                    `substitute|${OFFER_OSI}|OSI-DE|mas:country/DE`,
                    `ignore-variations|${OFFER_OSI}|mas:country/DE`,
                ],
            });
            fetchStub.withArgs(hydrateUrl('proj-bf')).returns(createResponse(200, hydrated));

            // The single global promo variation (default locale folder).
            fetchStub.withArgs(VARIATION_FOLDER_FR_FR).returns(
                createResponse(200, {
                    items: [
                        {
                            id: 'promo-var-id',
                            path: '/content/dam/mas/sandbox/fr_FR/promotions/black-friday/ccd-slice-wide-cc-all-app',
                            fields: { promoText: 'Global Promo' },
                        },
                    ],
                }),
            );
            // No region-specific variation folder for fr_DE.
            fetchStub
                .withArgs(
                    'https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/sandbox/fr_DE/promotions/black-friday&limit=50',
                )
                .returns(createResponse(404, {}, 'Not Found'));
        }

        it('DE (outside fr_FR market): country is restricted to FR before promo matching, so the DE-only offer never applies (MWPW-207865)', async () => {
            setupPromoScenario(fetchStub);
            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR', country: 'DE' });

            expect(result.statusCode).to.equal(200);
            // DE is not a registered region of fr_FR on ACOM, so the effective country for this
            // request is restricted to FR before promo/customize matching ever runs — the DE-only
            // offer (promo code + OSI substitution + ignore-variations) never matches, and the
            // outcome is identical to an actual FR request (see the FR test just below).
            expect(result.body.fields.promoText).to.equal('Global Promo');
            expect(result.body.fields.promoCode).to.be.undefined;
            expect(result.body.fields.osi).to.equal(OFFER_OSI);
        });

        it('FR: applies the global promo variation (no ignore flag for this country)', async () => {
            setupPromoScenario(fetchStub);
            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR', country: 'FR' });

            expect(result.statusCode).to.equal(200);
            // Global promo variation applies here.
            expect(result.body.fields.promoText).to.equal('Global Promo');
            // The DE-only promo code / substitution do not apply.
            expect(result.body.fields.promoCode).to.be.undefined;
            expect(result.body.fields.osi).to.equal(OFFER_OSI);
        });

        it('DE (outside fr_FR market): promo, grouped-variation matching AND WCS pricing all consistently use the restricted FR country (MWPW-207865)', async () => {
            setupPromoScenario(fetchStub, { withPriceElement: true });
            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR', country: 'DE' });

            expect(result.statusCode).to.equal(200);
            // Same restriction applies here as above: DE is not in fr_FR's market family, so the
            // DE-only promo/substitution never matches, and the global variation applies instead.
            expect(result.body.fields.promoText).to.equal('Global Promo');
            expect(result.body.fields.promoCode).to.be.undefined;
            expect(result.body.fields.osi).to.equal(OFFER_OSI);
            // WCS pricing agrees with the same restricted country — there is no longer a split
            // between content/promo country and commerce country once the request country itself
            // is restricted to the locale's market family.
            const wcsCalls = fetchStub.getCalls().filter((call) => String(call.args[0]).includes('web_commerce_artifact'));
            expect(wcsCalls.length).to.be.greaterThan(0);
            expect(wcsCalls.every((call) => String(call.args[0]).includes('country=FR'))).to.be.true;
            expect(wcsCalls.some((call) => String(call.args[0]).includes('country=DE'))).to.be.false;
        });
    });

    it('does not promo-match an OSI injected into a placeholder value when the fragment osi has no explicit or wildcard mapping', async () => {
        setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });

        // Fragment prices field is a placeholder; its own osi (OWN-OSI) is NOT in the promo.
        fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated').returns(
            createResponse(200, {
                path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                id: 'some-fr-fr-fragment',
                model: { id: CARD_MODEL_ID },
                fields: {
                    variant: 'plans',
                    osi: 'OWN-OSI',
                    prices: { value: '{{promo-price}}', mimeType: 'text/html' },
                },
                references: {},
                referencesTree: [],
            }),
        );

        // Dictionary resolves {{promo-price}} to inline price markup carrying INJECTED-OSI. This OSI
        // only exists in the baked fragment AFTER the replace transformer runs — it is invisible to
        // customize, which runs earlier.
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/dictionary/index',
            )
            .returns(createResponse(200, { id: 'sandbox_fr_FR_dictionary' }));
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/sandbox_fr_FR_dictionary?references=direct-hydrated')
            .returns(
                createResponse(200, {
                    id: 'sandbox_fr_FR_dictionary',
                    fields: { entries: ['promo-price-entry'] },
                    references: {
                        'promo-price-entry': {
                            type: 'content-fragment',
                            value: {
                                id: 'promo-price-entry',
                                path: '/content/dam/mas/sandbox/fr_FR/dictionary/promo-price',
                                fields: {
                                    key: 'promo-price',
                                    value: '<span is="inline-price" data-wcs-osi="INJECTED-OSI"></span>',
                                },
                            },
                        },
                    },
                }),
            );

        // Promo project targets this fragment's path, and does define a substitution/promo code —
        // but only for INJECTED-OSI/SUB-INJECTED, neither of which is the fragment's own osi
        // (OWN-OSI) at customize time, and there is no wildcard promoCode either. So the project
        // does not qualify for this fragment: no scope is recorded, and the OSI injected later by
        // the replace transformer is never seen by wcs.
        const project = makeProject({
            id: 'proj-bts',
            path: '/content/dam/mas/promotions/bts',
            surfaces: ['sandbox'],
            geos: [],
            startDate: null,
            endDate: null,
        });
        fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [project] }));

        const hydrated = makeHydratedProject({
            fragmentId: 'some-fr-fr-fragment',
            fragmentPath: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
            promoCode: null,
            offers: [
                'substitute|INJECTED-OSI|SUB-INJECTED|/content/cq:tags/mas/locale/fr_FR',
                'SUB-INJECTED|BTS26|/content/cq:tags/mas/locale/fr_FR',
            ],
        });
        fetchStub.withArgs(hydrateUrl('proj-bts')).returns(createResponse(200, hydrated));

        // WCS resolves the plain, unpromoted injected offer (falls through to the default
        // resolvedOffers:[] stub registered by setupFragmentMocks for any web_commerce_artifact call).
        const state = new MockState();
        const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR' });

        expect(result.statusCode).to.equal(200);
        // The placeholder-injected OSI is left untouched — no substitution happened...
        expect(result.body.fields.prices.value).to.include('data-wcs-osi="INJECTED-OSI"');
        expect(result.body.fields.prices.value).to.not.include('SUB-INJECTED');
        // ...no promo code was applied...
        expect(result.body.fields.promoCode).to.be.undefined;
        // ...and only the plain, unpromoted offer is in the WCS cache.
        const cacheKeys = Object.keys(result.body.wcs.prod);
        expect(cacheKeys.some((key) => key.startsWith('SUB-INJECTED-'))).to.be.false;
        expect(cacheKeys.some((key) => key.startsWith('INJECTED-OSI-') && !key.endsWith('bts26'))).to.be.true;
    });

    describe('acom-cc placeholder layering with country=AU', () => {
        // Stubs one `direct-hydrated` dictionary layer for (surface, locale) from a { key: value } map.
        const stubDictLayer = (surface, locale, entries) => {
            const id = `${surface}_${locale}_dictionary`;
            const references = {};
            const ids = Object.keys(entries).map((key) => {
                const refId = `entry-${surface}-${locale}-${key}`;
                references[refId] = { type: 'content-fragment', value: { id: refId, fields: { key, value: entries[key] } } };
                return refId;
            });
            fetchStub
                .withArgs(
                    `https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/${surface}/${locale}/dictionary/index`,
                )
                .returns(createResponse(200, { id }));
            fetchStub
                .withArgs(`https://odin.adobe.com/adobe/contentFragments/${id}?references=direct-hydrated`)
                .returns(createResponse(200, { fields: { entries: ids }, references }));
            return id;
        };

        // Neutralizes the surface-level machinery so the assertions isolate placeholder layering +
        // content locale: no settings entries, no promotions, empty WCS.
        const stubSurfaceNoise = () => {
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/acom-cc/settings/index')
                .returns(createResponse(404, {}));
            fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [] }));
            fetchStub
                .withArgs(sinon.match((url) => typeof url === 'string' && url.includes('web_commerce_artifact')))
                .returns(createResponse(200, { resolvedOffers: [] }));
        };

        it('locale en_US + country AU: content stays en_US, placeholders layer acom/en_US → acom-cc/en_US → acom-cc/en_AU', async () => {
            stubSurfaceNoise();
            fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/acom-cc-card-us?references=all-hydrated').returns(
                createResponse(200, {
                    id: 'acom-cc-card-us',
                    path: '/content/dam/mas/acom-cc/en_US/card',
                    model: { id: CARD_MODEL_ID },
                    fields: { variant: 'ccd-slice', description: '{{baseKey}}/{{surfaceKey}}/{{label}}/{{regionKey}}' },
                    references: {},
                    referencesTree: [],
                }),
            );
            // base (acom/en_US) < surface baseline (acom-cc/en_US) < region overlay (acom-cc/en_AU)
            stubDictLayer('acom', 'en_US', { baseKey: 'base-only', surfaceKey: 'base-surface', label: 'base-label' });
            stubDictLayer('acom-cc', 'en_US', { surfaceKey: 'cc-surface', label: 'cc-label' });
            stubDictLayer('acom-cc', 'en_AU', { label: 'au-label', regionKey: 'au-region' });

            const state = new MockState();
            const result = await getFragment({ id: 'acom-cc-card-us', state, locale: 'en_US', country: 'AU' });

            expect(result.statusCode).to.equal(200);
            // Content unchanged: en_US request stays on en_US (AU is not a region of en_US).
            expect(result.body.path).to.equal('/content/dam/mas/acom-cc/en_US/card');
            // baseKey only in base, surfaceKey wins at surface baseline, label wins at region overlay, regionKey overlay-only.
            expect(result.body.fields.description).to.equal('base-only/cc-surface/au-label/au-region');
            const json = JSON.parse(state.store['req-acom-cc-card-us-en_US-AU']);
            expect(json.fragmentsIds).to.include({
                'dictionary-id-acom-en_US': 'acom_en_US_dictionary',
                'dictionary-id-acom-cc-en_US': 'acom-cc_en_US_dictionary',
                'dictionary-id-acom-cc-en_AU': 'acom-cc_en_AU_dictionary',
            });
        });

        it('locale en_GB + country AU: content resolves to en_AU variation, placeholders layer acom/en_GB → acom-cc/en_GB → acom-cc/en_AU', async () => {
            stubSurfaceNoise();
            fetchStub.withArgs('https://odin.adobe.com/adobe/contentFragments/acom-cc-card-gb?references=all-hydrated').returns(
                createResponse(200, {
                    id: 'acom-cc-card-gb',
                    path: '/content/dam/mas/acom-cc/en_GB/card',
                    model: { id: CARD_MODEL_ID },
                    fields: {
                        variant: 'ccd-slice',
                        description: '{{baseKey}}/{{surfaceKey}}/{{label}}/{{regionKey}}',
                        variations: ['var-au'],
                    },
                    references: {
                        'var-au': {
                            type: 'content-fragment',
                            value: {
                                id: 'var-au',
                                path: '/content/dam/mas/acom-cc/en_AU/card',
                                fields: { badge: { value: 'AU exclusive', mimeType: 'text/html' } },
                            },
                        },
                    },
                    referencesTree: [],
                }),
            );
            // base (acom/en_GB) < surface baseline (acom-cc/en_GB) < region overlay (acom-cc/en_AU)
            stubDictLayer('acom', 'en_GB', { baseKey: 'gb-base-only', surfaceKey: 'gb-base-surface', label: 'gb-base-label' });
            stubDictLayer('acom-cc', 'en_GB', { surfaceKey: 'gb-cc-surface', label: 'gb-cc-label' });
            stubDictLayer('acom-cc', 'en_AU', { label: 'au-label', regionKey: 'au-region' });

            const state = new MockState();
            const result = await getFragment({ id: 'acom-cc-card-gb', state, locale: 'en_GB', country: 'AU' });

            expect(result.statusCode).to.equal(200);
            // Content en_GB → en_AU: the en_AU regional variation is merged in (badge override applied).
            expect(result.body.variationId).to.equal('var-au');
            expect(result.body.fields.badge.value).to.equal('AU exclusive');
            // Placeholders base on en_GB (the request's own default language), then acom-cc/en_GB, then acom-cc/en_AU.
            expect(result.body.fields.description).to.equal('gb-base-only/gb-cc-surface/au-label/au-region');
            const json = JSON.parse(state.store['req-acom-cc-card-gb-en_GB-AU']);
            expect(json.fragmentsIds).to.include({
                'dictionary-id-acom-en_GB': 'acom_en_GB_dictionary',
                'dictionary-id-acom-cc-en_GB': 'acom-cc_en_GB_dictionary',
                'dictionary-id-acom-cc-en_AU': 'acom-cc_en_AU_dictionary',
            });
        });
    });

    // Reproduces the real /content/dam/mas/nala/en_US/cc-modal-promo-placeholder case: the base card
    // carries no rich text at all, and the `countdown-timer` link only exists in the promo variation
    // merged by customize. The countdown dates come from that same promo project.
    describe('countdown timer from a promo variation', () => {
        const CDT_START = '2001-12-12T12:12:00Z';
        const CDT_END = '2027-12-12T12:12:00Z';
        const CDT_START_LOCAL = '2001-12-12T12:12:00';
        const CDT_END_LOCAL = '2027-12-12T12:12:00';
        const CARD_OSI = 'PpnQ-UmW9NBwZwXlFw79zw2JybhvwIUwMTDYiIlu5qI';
        const VARIATION_DESCRIPTION =
            '<p>Buy creative for only <span is="inline-price" data-quantity="true" data-template="price" ' +
            `data-wcs-osi="${CARD_OSI}"></span></p>` +
            '<p><a class="secondary-link" href="#" target="_self">countdown-timer</a></p>';

        // Base card: every rich text field is empty, exactly like the authored fragment.
        const stubBaseCard = () =>
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated')
                .returns(
                    createResponse(200, {
                        path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                        id: 'some-fr-fr-fragment',
                        model: { id: CARD_MODEL_ID },
                        fields: { variant: 'headless', osi: CARD_OSI, description: '', callout: '' },
                        references: {},
                        referencesTree: [],
                    }),
                );

        const stubPromoProject = ({ cdtStart = CDT_START, cdtEnd = CDT_END } = {}) => {
            const project = makeProject({
                id: 'proj-cdt',
                path: '/content/dam/mas/promotions/nalaevergreen',
                surfaces: ['sandbox'],
                geos: [],
                startDate: '2026-05-01T15:09:00Z',
                endDate: null, // evergreen, like the real project
                tags: ['mas:promotion/nala-evergreen'],
                cdtStart,
                cdtEnd,
            });
            fetchStub.withArgs(FOLDER_URL).returns(createResponse(200, { items: [project] }));
            fetchStub.withArgs(hydrateUrl('proj-cdt')).returns(
                createResponse(
                    200,
                    makeHydratedProject({
                        fragmentId: 'some-fr-fr-fragment',
                        fragmentPath: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
                        promoCode: 'NICOPROMO',
                        title: 'NalaEvergreen',
                    }),
                ),
            );
        };

        // The promo variation is the only place the countdown-timer link exists.
        const stubPromoVariation = (description = VARIATION_DESCRIPTION) =>
            fetchStub
                .withArgs(
                    'https://odin.adobe.com/adobe/contentFragments/?path=/content/dam/mas/sandbox/fr_FR/promotions/nala-evergreen&limit=50',
                )
                .returns(
                    createResponse(200, {
                        items: [
                            {
                                id: 'promo-var-cdt',
                                path: '/content/dam/mas/sandbox/fr_FR/promotions/nala-evergreen/ccd-slice-wide-cc-all-app',
                                fields: {
                                    cardTitle: 'Creative cloud promotion!',
                                    subtitle: 'Get a great discount on creativecloud',
                                    description: { mimeType: 'text/html', value: description },
                                },
                            },
                        ],
                    }),
                );

        it('exposes cdtStart/cdtEnd when the merged promo variation carries the countdown-timer link', async () => {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
            stubBaseCard();
            stubPromoProject();
            stubPromoVariation();

            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR' });

            expect(result.statusCode).to.equal(200);
            expect(result.body.variationId).to.equal('promo-var-cdt');
            expect(result.body.promoProject).to.equal('NalaEvergreen');
            expect(result.body.fields.description.value).to.include('countdown-timer');
            expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
            expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
        });

        // The `countdown-timer` link is supplied by a dictionary placeholder, so it only exists once
        // `replace` has expanded it - after `customize` ran.
        const stubDictionary = (entries) => {
            const references = {};
            const ids = Object.keys(entries).map((key) => {
                const refId = `entry-${key}`;
                references[refId] = { type: 'content-fragment', value: { id: refId, fields: { key, value: entries[key] } } };
                return refId;
            });
            fetchStub
                .withArgs(
                    'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/dictionary/index',
                )
                .returns(createResponse(200, { id: 'sandbox_fr_FR_dictionary' }));
            fetchStub
                .withArgs('https://odin.adobe.com/adobe/contentFragments/sandbox_fr_FR_dictionary?references=direct-hydrated')
                .returns(createResponse(200, { fields: { entries: ids }, references }));
        };

        it('exposes cdtStart/cdtEnd when the countdown-timer link comes from a placeholder', async () => {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
            stubBaseCard();
            stubPromoProject();
            stubPromoVariation('<p>{{promo-countdown}}</p>');
            stubDictionary({ 'promo-countdown': '<a class="secondary-link" href="#">countdown-timer</a>' });

            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR' });

            expect(result.statusCode).to.equal(200);
            expect(result.body.fields.description.value).to.include('countdown-timer');
            expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
            expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
        });

        it('exposes nothing when the promo project only defines one of the two dates', async () => {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
            stubBaseCard();
            stubPromoProject({ cdtEnd: null });
            stubPromoVariation();

            const state = new MockState();
            const result = await getFragment({ id: 'some-en-us-fragment', state, locale: 'fr_FR' });

            expect(result.statusCode).to.equal(200);
            expect(result.body.fields.description.value).to.include('countdown-timer');
            expect(result.body.cdtStart).to.be.undefined;
            expect(result.body.cdtEnd).to.be.undefined;
        });
    });
    describe('collection of plans cards on one product with offer & fragment baselines (ADR CONT-0005)', () => {
        const ODIN = 'https://odin.adobe.com/adobe/contentFragments';
        const PA = 'phsp_direct_individual';
        const COLLECTION_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24';
        const OFFER_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVy';
        const PLAN_TYPES = {
            ABM: { commitment: 'YEAR', term: 'MONTHLY' },
            PUF: { commitment: 'YEAR', term: 'ANNUAL' },
            M2M: { commitment: 'MONTH', term: 'MONTHLY' },
        };
        const price = (osi) => `<span is="inline-price" data-template="price" data-wcs-osi="${osi}"></span>`;
        // one card per market segment & plan type, each overriding its own fields over the baselines
        const CARDS = [
            { segment: 'COM', planType: 'ABM', overrides: { badge: 'Best value' } },
            { segment: 'COM', planType: 'PUF', overrides: { callout: '<p>Pay upfront and save</p>' } },
            { segment: 'COM', planType: 'M2M', overrides: { shortDescription: '<p>Cancel anytime</p>' } },
            { segment: 'EDU', planType: 'ABM', overrides: { cardTitle: 'Photoshop for students and teachers' } },
            {
                segment: 'EDU',
                planType: 'PUF',
                overrides: { cardTitle: 'Photoshop for students and teachers', badge: 'Save 60%' },
            },
            {
                segment: 'EDU',
                planType: 'M2M',
                overrides: { description: '<p>Student pricing, cancel anytime.</p>' },
            },
        ].map(({ segment, planType, overrides }) => {
            const id = `phsp-${segment}-${planType}`.toLowerCase();
            const osi = `osi-${id}`;
            return {
                id,
                osi,
                segment,
                planType,
                overrides,
                fragment: {
                    id,
                    path: `/content/dam/mas/sandbox/en_US/photoshop/${id}`,
                    model: { id: CARD_MODEL_ID },
                    fields: {
                        variant: 'plans',
                        osi,
                        prices: price(osi),
                        tags: [`mas:market_segments/${segment.toLowerCase()}`, `mas:plan_type/${planType.toLowerCase()}`],
                        ...overrides,
                    },
                },
                resolvedOffer: {
                    offerSelectorIds: [osi],
                    productArrangementCode: PA,
                    customerSegment: 'INDIVIDUAL',
                    marketSegments: [segment],
                    offerType: 'BASE',
                    ...PLAN_TYPES[planType],
                },
            };
        });
        const COLLECTION = {
            id: 'photoshop-plans-collection',
            path: '/content/dam/mas/sandbox/en_US/photoshop/plans-collection',
            model: { id: COLLECTION_MODEL_ID },
            fields: { enableBaselines: true, cards: CARDS.map(({ id }) => id) },
            references: Object.fromEntries(
                CARDS.map(({ id, fragment }) => [id, { type: 'content-fragment', value: fragment }]),
            ),
            referencesTree: CARDS.map(({ id }) => ({ fieldName: 'cards', identifier: id, referencesTree: [] })),
        };
        const OFFER_BASELINE = {
            id: 'phsp-offer-baseline',
            path: `/content/dam/mas/offers/en_US/baselines/${PA}/baseline`,
            model: { id: OFFER_MODEL_ID },
            fields: {
                name: 'Photoshop',
                description: 'Creative Cloud single-app membership for Photoshop',
                icons: ['https://mcs.odin.adobe.com/content/dam/mcs/en/icons/raw/svg/ps_appicon_256x256.svg'],
                paCode: PA,
            },
        };
        const FRAGMENT_BASELINE = {
            id: 'phsp-plans-baseline',
            path: `/content/dam/mas/sandbox/en_US/baselines/plans/${PA}/baseline`,
            model: { id: CARD_MODEL_ID },
            fields: {
                variant: 'plans',
                cardTitle: 'Photoshop',
                mnemonicIcon: ['https://www.adobe.com/cc-shared/assets/img/product-icons/svg/photoshop.svg'],
                description: '<p>Create gorgeous images, rich graphics, and incredible art.</p>',
                shortDescription: '<p>Includes 100GB of cloud storage</p>',
                ctas: '<a href="https://www.adobe.com/products/photoshop.html">Learn more</a>',
                variations: ['ignored-baseline-variation'],
            },
        };
        const offerSelectorIds = (url) =>
            typeof url === 'string' && url.includes('web_commerce_artifact')
                ? new URL(url).searchParams.get('offer_selector_ids')
                : null;
        const callsTo = (url) => fetchStub.getCalls().filter(({ args: [called] }) => called === url);
        let state;
        const PLANS_LISTING = `${ODIN}/?path=/content/dam/mas/sandbox/en_US/baselines/plans&limit=50`;

        beforeEach(() => {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
            fetchStub.withArgs(`${ODIN}/${COLLECTION.id}?references=all-hydrated`).returns(createResponse(200, COLLECTION));
            for (const { osi, resolvedOffer } of CARDS) {
                fetchStub
                    .withArgs(sinon.match((url) => offerSelectorIds(url) === osi))
                    .returns(createResponse(200, { resolvedOffers: [resolvedOffer] }));
            }
            state = new MockState();
            fetchStub.withArgs(offersUrl('en_US')).returns(createResponse(200, { [PA]: OFFER_BASELINE }));
            fetchStub.withArgs(PLANS_LISTING).returns(createResponse(200, { items: [FRAGMENT_BASELINE] }));
        });

        it('layers offer baseline < plans baseline < card overrides for each of the 6 cards', async () => {
            const result = await getFragment({ id: COLLECTION.id, state, locale: 'en_US' });
            expect(result.statusCode).to.equal(200);
            expect(result.body.id).to.equal(COLLECTION.id);
            expect(result.body.fields.cards).to.deep.equal(CARDS.map(({ id }) => id));
            for (const { id, osi, segment, planType, overrides } of CARDS) {
                const card = result.body.references[id].value;
                const label = `${segment} ${planType}`;
                expect(card.offerBaselineId, label).to.equal(OFFER_BASELINE.id);
                expect(card.fragmentBaselineId, label).to.equal(FRAGMENT_BASELINE.id);
                // offer baseline fields are mapped to card fields (cardTitle, mnemonicIcon), the others dropped
                expect(card.fields, label).to.not.have.any.keys('name', 'paCode', 'icons');
                // the plans baseline sets its own icon: the offer baseline's alt text, describing its icon, is dropped
                expect(card.fields.mnemonicAlt, label).to.be.undefined;
                expect(card.fields, label).to.deep.include({
                    // plans baseline, over the offer baseline (cardTitle, mnemonicIcon) unless the card overrides it
                    variant: 'plans',
                    cardTitle: FRAGMENT_BASELINE.fields.cardTitle,
                    mnemonicIcon: FRAGMENT_BASELINE.fields.mnemonicIcon,
                    description: FRAGMENT_BASELINE.fields.description,
                    shortDescription: FRAGMENT_BASELINE.fields.shortDescription,
                    ctas: FRAGMENT_BASELINE.fields.ctas,
                    // card's own fields
                    osi,
                    prices: price(osi),
                    ...overrides,
                });
                // baselines' variations never leak into cards
                expect(card.fields.variations, label).to.be.undefined;
                expect(result.body.wcs.prod[`${osi}-us-mult`], label).to.deep.equal([
                    CARDS.find((c) => c.osi === osi).resolvedOffer,
                ]);
            }
            const EDU_ABM = result.body.references['phsp-edu-abm'].value;
            expect(EDU_ABM.fields.badge).to.be.undefined;
            expect(result.body.references['phsp-com-abm'].value.fields.cardTitle).to.equal('Photoshop');
        });

        it('requests each offer, the offer baseline and the plans baselines once', async () => {
            await getFragment({ id: COLLECTION.id, state, locale: 'en_US' });
            for (const { osi } of CARDS) {
                const calls = fetchStub.getCalls().filter(({ args: [url] }) => offerSelectorIds(url) === osi);
                expect(calls, osi).to.have.length(1);
            }
            expect(callsTo(offersUrl('en_US'))).to.have.length(1);
            expect(callsTo(PLANS_LISTING)).to.have.length(1);
        });
    });
    describe('collection of plans cards on 3 products & 3 plan types with offer & fragment baselines (ADR CONT-0005)', () => {
        const ODIN = 'https://odin.adobe.com/adobe/contentFragments';
        const COLLECTION_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24';
        const OFFER_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL29mZmVy';
        const PLAN_TYPES = {
            ABM: { commitment: 'YEAR', term: 'MONTHLY' },
            PUF: { commitment: 'YEAR', term: 'ANNUAL' },
            M2M: { commitment: 'MONTH', term: 'MONTHLY' },
        };
        const PRODUCTS = [
            { key: 'phsp', pa: 'phsp_direct_individual', name: 'Photoshop', icon: 'ps' },
            { key: 'ilst', pa: 'ilst_direct_individual', name: 'Illustrator', icon: 'ai' },
            { key: 'ppro', pa: 'ppro_direct_individual', name: 'Premiere Pro', icon: 'pr' },
        ].map((product) => ({
            ...product,
            offerBaseline: {
                id: `${product.key}-offer-baseline`,
                path: `/content/dam/mas/offers/en_US/baselines/${product.pa}/baseline`,
                model: { id: OFFER_MODEL_ID },
                fields: {
                    name: product.name,
                    description: `Creative Cloud single-app membership for ${product.name}`,
                    icons: [`https://mcs.odin.adobe.com/content/dam/mcs/en/icons/raw/svg/${product.icon}_appicon_256x256.svg`],
                    paCode: product.pa,
                },
            },
            fragmentBaseline: {
                id: `${product.key}-plans-baseline`,
                path: `/content/dam/mas/sandbox/en_US/baselines/plans/${product.pa}/baseline`,
                model: { id: CARD_MODEL_ID },
                fields: {
                    variant: 'plans',
                    cardTitle: product.name,
                    description: `<p>${product.name} plans description.</p>`,
                    ctas: `<a href="https://www.adobe.com/products/${product.key}.html">Learn more</a>`,
                    variations: ['ignored-baseline-variation'],
                },
            },
        }));
        const PLAN_OVERRIDES = {
            ABM: { badge: 'Best value' },
            PUF: { callout: '<p>Pay upfront and save</p>' },
            M2M: { shortDescription: '<p>Cancel anytime</p>' },
        };
        const CARDS = PRODUCTS.flatMap((product) =>
            Object.keys(PLAN_TYPES).map((planType) => {
                const id = `${product.key}-${planType}`.toLowerCase();
                const osi = `osi-${id}`;
                return {
                    id,
                    osi,
                    product,
                    planType,
                    overrides: PLAN_OVERRIDES[planType],
                    fragment: {
                        id,
                        path: `/content/dam/mas/sandbox/en_US/plans/${id}`,
                        model: { id: CARD_MODEL_ID },
                        fields: {
                            variant: 'plans',
                            osi,
                            tags: [`mas:plan_type/${planType.toLowerCase()}`],
                            ...PLAN_OVERRIDES[planType],
                        },
                    },
                    resolvedOffer: {
                        offerSelectorIds: [osi],
                        productArrangementCode: product.pa,
                        customerSegment: 'INDIVIDUAL',
                        marketSegments: ['COM'],
                        offerType: 'BASE',
                        ...PLAN_TYPES[planType],
                    },
                };
            }),
        );
        const COLLECTION = {
            id: 'cc-single-apps-plans-collection',
            path: '/content/dam/mas/sandbox/en_US/plans/single-apps-collection',
            model: { id: COLLECTION_MODEL_ID },
            fields: { enableBaselines: true, cards: CARDS.map(({ id }) => id) },
            references: Object.fromEntries(
                CARDS.map(({ id, fragment }) => [id, { type: 'content-fragment', value: fragment }]),
            ),
            referencesTree: CARDS.map(({ id }) => ({ fieldName: 'cards', identifier: id, referencesTree: [] })),
        };
        const offerSelectorIds = (url) =>
            typeof url === 'string' && url.includes('web_commerce_artifact')
                ? new URL(url).searchParams.get('offer_selector_ids')
                : null;
        const callsTo = (url) => fetchStub.getCalls().filter(({ args: [called] }) => called === url);
        let state;
        const PLANS_LISTING = `${ODIN}/?path=/content/dam/mas/sandbox/en_US/baselines/plans&limit=50`;

        beforeEach(() => {
            setupFragmentMocks(fetchStub, { id: 'some-en-us-fragment', path: 'someFragment' });
            fetchStub.withArgs(`${ODIN}/${COLLECTION.id}?references=all-hydrated`).returns(createResponse(200, COLLECTION));
            for (const { osi, resolvedOffer } of CARDS) {
                fetchStub
                    .withArgs(sinon.match((url) => offerSelectorIds(url) === osi))
                    .returns(createResponse(200, { resolvedOffers: [resolvedOffer] }));
            }
            state = new MockState();
            const offerBaselines = Object.fromEntries(PRODUCTS.map(({ pa, offerBaseline }) => [pa, offerBaseline]));
            fetchStub.withArgs(offersUrl('en_US')).returns(createResponse(200, offerBaselines));
            const fragmentBaselines = PRODUCTS.map(({ fragmentBaseline }) => fragmentBaseline);
            fetchStub.withArgs(PLANS_LISTING).returns(createResponse(200, { items: fragmentBaselines }));
        });

        it('layers each product offer baseline < its plans baseline < card overrides for the 9 cards', async () => {
            const result = await getFragment({ id: COLLECTION.id, state, locale: 'en_US' });
            expect(result.statusCode).to.equal(200);
            expect(result.body.fields.cards).to.deep.equal(CARDS.map(({ id }) => id));
            for (const { id, osi, product, planType, overrides, resolvedOffer } of CARDS) {
                const card = result.body.references[id].value;
                const label = `${product.name} ${planType}`;
                const { offerBaseline, fragmentBaseline } = product;
                expect(card.offerBaselineId, label).to.equal(offerBaseline.id);
                expect(card.fragmentBaselineId, label).to.equal(fragmentBaseline.id);
                expect(card.fields, label).to.deep.include({
                    // offer baseline: the plans baseline defines no icon
                    mnemonicIcon: [offerBaseline.fields.icons[0]],
                    mnemonicAlt: [offerBaseline.fields.name],
                    variant: 'plans',
                    cardTitle: fragmentBaseline.fields.cardTitle,
                    description: fragmentBaseline.fields.description,
                    ctas: fragmentBaseline.fields.ctas,
                    osi,
                    ...overrides,
                });
                expect(card.fields.variations, label).to.be.undefined;
                for (const [otherPlanType, otherOverrides] of Object.entries(PLAN_OVERRIDES)) {
                    if (otherPlanType === planType) continue;
                    for (const field of Object.keys(otherOverrides)) {
                        expect(card.fields[field], `${label} ${field}`).to.be.undefined;
                    }
                }
                expect(result.body.wcs.prod[`${osi}-us-mult`], label).to.deep.equal([resolvedOffer]);
            }
        });

        it('requests each of the 9 offers, the offer baselines and the plans baselines once', async () => {
            await getFragment({ id: COLLECTION.id, state, locale: 'en_US' });
            for (const { osi } of CARDS) {
                const calls = fetchStub.getCalls().filter(({ args: [url] }) => offerSelectorIds(url) === osi);
                expect(calls, osi).to.have.length(1);
            }
            expect(callsTo(offersUrl('en_US'))).to.have.length(1);
            expect(callsTo(PLANS_LISTING)).to.have.length(1);
        });
    });
});
