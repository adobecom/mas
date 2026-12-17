import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import {
    DOMINANT_REGION_SHARE,
    GLOBAL_REGION,
    fetchFragmentUsage,
    fetchFragmentsUsage,
    formatCountries,
    groupPagesByRegion,
    parseUsageResponse,
    resolveRegion,
    canFetchFragmentUsage,
    USAGE_BATCH_LIMIT,
} from '../../src/references/usage-repository.js';
import { clearReferencesCache } from '../../src/references/references-repository.js';
import { REFERENCE_REQUEST_TIMEOUT_MS } from '../../src/references/reference-cache.js';
import { VARIATIONS_CONCURRENCY_LIMIT } from '../../src/common/utils/item-loading.js';

const FRAGMENT_ID = '5c6e5bdb-161b-4d8d-a3c7-3ea3f843cfb4';

function payload(overrides = {}) {
    return {
        available: true,
        updatedAt: '2026-09-17T12:00:00.000Z',
        pages: [{ url: 'https://www.adobe.com/express/', requests: 70, countries: { US: 60, CA: 10 } }],
        ...overrides,
    };
}

function jsonResponse(body, ok = true) {
    return { ok, json: async () => body };
}

describe('usage-repository', () => {
    describe('resolveRegion', () => {
        it('files a page under the region that holds nearly all of its traffic', () => {
            expect(resolveRegion({ US: 95, JP: 5 })).to.equal('LATAM/Americas');
        });

        it('calls a page Global when no region reaches the dominant share', () => {
            expect(resolveRegion({ US: 50, JP: 50 })).to.equal(GLOBAL_REGION);
        });

        it('files a page at exactly the dominant share under that region', () => {
            const dominant = DOMINANT_REGION_SHARE * 100;
            expect(resolveRegion({ GB: dominant, JP: 100 - dominant })).to.equal('EMEA');
        });

        it('lets unmapped countries push a page toward Global rather than voting for a region', () => {
            expect(resolveRegion({ US: 70, DZ: 30 })).to.equal(GLOBAL_REGION);
        });

        it('files Laos traffic as Global, since Akamai reports LA as the ISO code for Laos', () => {
            expect(resolveRegion({ LA: 100 })).to.equal(GLOBAL_REGION);
        });

        it('counts requests outside the listed countries toward the total', () => {
            // The action lists only a page's busiest countries, so they can add up to less than
            // the page served. The rest must still dilute the leading region's share.
            expect(resolveRegion({ GB: 70 }, 100)).to.equal(GLOBAL_REGION);
        });

        it('accepts lower-cased country codes', () => {
            expect(resolveRegion({ us: 100 })).to.equal('LATAM/Americas');
        });

        it('ignores zero and negative counts', () => {
            expect(resolveRegion({ US: 100, JP: 0, KR: -5 })).to.equal('LATAM/Americas');
        });

        it('is Global when there is no traffic at all', () => {
            expect(resolveRegion({})).to.equal(GLOBAL_REGION);
            expect(resolveRegion(undefined)).to.equal(GLOBAL_REGION);
        });

        it('uses the stored region totals when present, over the capped countries', () => {
            // The countries map is capped for display and here holds only the US, which would read
            // as LATAM/Americas; the stored region totals say EMEA dominates, and they win.
            expect(resolveRegion({ US: 10 }, 125, { EMEA: 110, 'LATAM/Americas': 15 })).to.equal('EMEA');
        });

        it('files a region-dominant page under its region even when its tail fell outside the country cap', () => {
            // honstar's case: thirteen EMEA countries at ten requests each plus fifteen US. The
            // display cap keeps only eleven EMEA countries, so a country-only read lands at ~76% and
            // calls it Global; the uncapped region total is 130/145 ~ 90% and keeps it EMEA.
            const cappedCountries = { US: 15 };
            for (let index = 0; index < 11; index += 1) cappedCountries[`E${index}`] = 10;
            expect(resolveRegion(cappedCountries, 145, { EMEA: 130, 'LATAM/Americas': 15 })).to.equal('EMEA');
        });

        it('still dilutes toward Global when stored regions do not cover the page total', () => {
            expect(resolveRegion({}, 100, { EMEA: 70 })).to.equal(GLOBAL_REGION);
        });
    });

    describe('formatCountries', () => {
        it('lists the busiest country first', () => {
            expect(formatCountries({ CA: 5, US: 50, JP: 20 })).to.deep.equal(['us', 'jp', 'ca']);
        });

        it('renders GB as uk, the name every other Adobe surface uses', () => {
            expect(formatCountries({ GB: 5 })).to.deep.equal(['uk']);
        });

        it('breaks ties by country code so the order is stable between renders', () => {
            expect(formatCountries({ MX: 5, BR: 5 })).to.deep.equal(['br', 'mx']);
        });

        it('drops countries with no requests', () => {
            expect(formatCountries({ US: 5, JP: 0 })).to.deep.equal(['us']);
        });

        it('returns an empty list when there are no countries', () => {
            expect(formatCountries(undefined)).to.deep.equal([]);
        });
    });

    describe('groupPagesByRegion', () => {
        const pages = [
            { url: 'a', region: 'EMEA' },
            { url: 'b', region: GLOBAL_REGION },
            { url: 'c', region: 'EMEA' },
        ];

        it('lists Global first, then the locale picker order', () => {
            expect(groupPagesByRegion(pages).map((group) => group.region)).to.deep.equal([GLOBAL_REGION, 'EMEA']);
        });

        it('keeps every page of a region together', () => {
            const emea = groupPagesByRegion(pages).find((group) => group.region === 'EMEA');
            expect(emea.pages.map((page) => page.url)).to.deep.equal(['a', 'c']);
        });

        it('omits regions with no pages rather than showing an empty count line', () => {
            expect(groupPagesByRegion([{ region: 'JAPAC' }]).map((group) => group.region)).to.deep.equal(['JAPAC']);
        });

        it('returns nothing when there are no pages', () => {
            expect(groupPagesByRegion(undefined)).to.deep.equal([]);
            expect(groupPagesByRegion([])).to.deep.equal([]);
        });
    });

    describe('parseUsageResponse', () => {
        it('normalises a well-formed payload', () => {
            const result = parseUsageResponse(payload());
            expect(result.available).to.equal(true);
            expect(result.updatedAt).to.equal('2026-09-17T12:00:00.000Z');
            expect(result.pages).to.have.lengthOf(1);
        });

        it('treats a payload without available:true as unavailable', () => {
            expect(parseUsageResponse({ pages: [] }).available).to.equal(false);
            expect(parseUsageResponse(null).available).to.equal(false);
        });

        it('reports a null updatedAt rather than undefined when the action omitted it', () => {
            expect(parseUsageResponse({ available: true }).updatedAt).to.equal(null);
        });
    });

    describe('page normalisation', () => {
        const parseWith = (pages) => parseUsageResponse({ available: true, pages });

        it('keeps absolute http and https pages', () => {
            const result = parseWith([
                { url: 'https://www.adobe.com/express/', requests: 5 },
                { url: 'http://www.adobe.com/legacy', requests: 1 },
            ]);
            expect(result.pages).to.have.lengthOf(2);
        });

        it('drops a javascript: url so it can never reach an href', () => {
            const result = parseWith([{ url: 'javascript:alert(1)', requests: 5 }]);
            expect(result.pages).to.deep.equal([]);
        });

        it('drops a data: url', () => {
            const result = parseWith([{ url: 'data:text/html,<script></script>', requests: 5 }]);
            expect(result.pages).to.deep.equal([]);
        });

        it('keeps adobe.com and its subdomains', () => {
            const result = parseWith([
                { url: 'https://adobe.com/', requests: 5 },
                { url: 'https://helpx.adobe.com/express.html', requests: 1 },
            ]);
            expect(result.pages).to.have.lengthOf(2);
        });

        it('drops a page on another host, since the referer is client-controlled', () => {
            const result = parseWith([{ url: 'https://evil.example/login', requests: 5 }]);
            expect(result.pages).to.deep.equal([]);
        });

        it('drops a host that only ends in adobe.com', () => {
            const result = parseWith([
                { url: 'https://evil-adobe.com/', requests: 5 },
                { url: 'https://adobe.com.evil.example/', requests: 1 },
            ]);
            expect(result.pages).to.deep.equal([]);
        });

        it('drops relative and malformed urls', () => {
            const result = parseWith([
                { url: '/express', requests: 5 },
                { url: 'not a url', requests: 1 },
            ]);
            expect(result.pages).to.deep.equal([]);
        });

        it('coerces a missing request count to zero rather than NaN', () => {
            const result = parseWith([{ url: 'https://www.adobe.com/express/' }]);
            expect(result.pages[0].requests).to.equal(0);
        });

        it('carries the locale so one url served in several locales stays several rows', () => {
            const result = parseWith([
                { url: 'https://www.adobe.com/', requests: 5, locale: 'en_US' },
                { url: 'https://www.adobe.com/', requests: 3, locale: 'en_GB' },
            ]);
            expect(result.pages.map((page) => page.locale)).to.deep.equal(['en_US', 'en_GB']);
        });

        it('reports a missing locale as an empty string rather than undefined', () => {
            expect(parseWith([{ url: 'https://www.adobe.com/', requests: 5 }]).pages[0].locale).to.equal('');
        });

        it('attaches display countries and a region to each page', () => {
            const result = parseWith([{ url: 'https://www.adobe.com/express/', requests: 5, countries: { US: 4, GB: 1 } }]);
            expect(result.pages[0].countries).to.deep.equal(['us', 'uk']);
            expect(result.pages[0].region).to.equal('LATAM/Americas');
        });

        it('keeps the raw country and region requests so merged pages can be resolved again', () => {
            const result = parseWith([{ url: 'https://www.adobe.com/express/', requests: 5, countries: { US: 4, GB: 1 } }]);
            expect(result.pages[0]).to.deep.include({
                requestsByCountry: { US: 4, GB: 1 },
                requestsByRegion: { 'LATAM/Americas': 4, EMEA: 1 },
            });
        });

        it('weighs the region against the page total, not only its listed countries', () => {
            const result = parseWith([{ url: 'https://www.adobe.com/uk/', requests: 100, countries: { GB: 70 } }]);
            expect(result.pages[0].region).to.equal(GLOBAL_REGION);
        });

        it('resolves the region from the stored region totals when the action sends them', () => {
            const result = parseWith([
                {
                    url: 'https://www.adobe.com/uk/',
                    requests: 145,
                    countries: { US: 15 },
                    regions: { EMEA: 130, 'LATAM/Americas': 15 },
                },
            ]);
            expect(result.pages[0].region).to.equal('EMEA');
        });

        it('falls back to Global for a page the action sent no countries for', () => {
            const result = parseWith([{ url: 'https://www.adobe.com/express/', requests: 5 }]);
            expect(result.pages[0].countries).to.deep.equal([]);
            expect(result.pages[0].region).to.equal(GLOBAL_REGION);
        });

        it('returns an empty list when the action sent no pages', () => {
            expect(parseWith(undefined).pages).to.deep.equal([]);
        });
    });

    describe('canFetchFragmentUsage', () => {
        it('is false when no IO base url is published on the page', () => {
            expect(canFetchFragmentUsage()).to.equal(false);
        });
    });

    describe('fetchFragmentUsage', () => {
        const options = { ioBaseUrl: 'https://io.example', token: 'ims-token' };

        beforeEach(() => {
            clearReferencesCache();
        });

        afterEach(() => {
            sinon.restore();
        });

        it('returns unavailable for a pre-aborted signal without starting a request', async () => {
            const fetchImpl = sinon.stub();

            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl, signal: AbortSignal.abort() });

            expect(result).to.deep.equal({ available: false });
            expect(fetchImpl.called).to.equal(false);
        });

        for (const [field, value] of [
            ['ioBaseUrl', 'https://other-io.example'],
            ['token', 'other-ims-token'],
        ]) {
            it(`does not reuse usage across a change in ${field}`, async () => {
                const fetchImpl = sinon.stub().resolves(jsonResponse(payload()));
                await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
                fetchImpl.resolves(jsonResponse(payload({ pages: [] })));

                const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, [field]: value, fetchImpl });

                expect(fetchImpl.callCount).to.equal(2);
                expect(result.pages).to.deep.equal([]);
            });
        }

        it('bounds a hung request even while a caller still waits, then retries', async () => {
            const clock = sinon.useFakeTimers();
            const fetchImpl = sinon.stub();
            fetchImpl.onFirstCall().returns(new Promise(() => {}));
            fetchImpl.resolves(jsonResponse(payload()));
            let settled = false;
            const pending = fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl }).then((result) => {
                settled = true;
                return result;
            });

            await clock.tickAsync(REFERENCE_REQUEST_TIMEOUT_MS - 1);
            expect(settled).to.equal(false);
            await clock.tickAsync(1);
            expect(settled).to.equal(true);
            expect(await pending).to.deep.equal({ available: false, reason: 'timeout' });
            expect(fetchImpl.firstCall.args[1].signal.aborted).to.equal(true);
            expect((await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl })).available).to.equal(true);
            expect(fetchImpl.callCount).to.equal(2);
            expect(clock.countTimers()).to.equal(0);
        });

        afterEach(() => {
            sinon.restore();
        });

        it('returns unavailable without a fragment id', async () => {
            const result = await fetchFragmentUsage('', options);
            expect(result.available).to.equal(false);
        });

        it('returns unavailable when the IO base url is not configured', async () => {
            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, ioBaseUrl: undefined });
            expect(result.available).to.equal(false);
        });

        it('returns unavailable when there is no access token', async () => {
            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, token: undefined });
            expect(result.available).to.equal(false);
        });

        it('posts the fragment id to the fragment-usage action', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse(payload()));

            await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });

            const [url, init] = fetchImpl.firstCall.args;
            expect(url).to.equal('https://io.example/fragment-usage');
            expect(init.method).to.equal('POST');
            expect(JSON.parse(init.body)).to.deep.equal({ fragmentId: FRAGMENT_ID });
            expect(init.headers.Authorization).to.equal('Bearer ims-token');
        });

        it('returns normalised usage on success', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse(payload()));

            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });

            expect(result.available).to.equal(true);
            expect(result.pages[0].requests).to.equal(70);
        });

        it('degrades rather than throwing when the action errors', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse('nope', false));

            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });

            expect(result.available).to.equal(false);
        });

        it('degrades rather than throwing when the network fails', async () => {
            const fetchImpl = sinon.stub().rejects(new Error('offline'));

            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });

            expect(result.available).to.equal(false);
        });

        it('aborts the request once its only caller stops waiting, and does not keep it', async () => {
            const fetchImpl = sinon.stub();
            fetchImpl.onFirstCall().callsFake(
                (url, { signal }) =>
                    new Promise((resolve, reject) => {
                        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
                    }),
            );
            fetchImpl.resolves(jsonResponse(payload()));
            const controller = new AbortController();

            const pending = fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl, signal: controller.signal });
            controller.abort();

            expect((await pending).available).to.equal(false);
            expect(fetchImpl.firstCall.args[1].signal.aborted).to.equal(true);
            expect((await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl })).available).to.equal(true);
            expect(fetchImpl.callCount).to.equal(2);
        });

        it('reuses a lookup until clearReferencesCache, as saves and deletes call it', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse(payload()));

            await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
            await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
            expect(fetchImpl.callCount).to.equal(1);

            clearReferencesCache();
            await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
            expect(fetchImpl.callCount).to.equal(2);
        });

        it('does not keep a failed lookup, so the next caller retries', async () => {
            const fetchImpl = sinon.stub();
            fetchImpl.onFirstCall().resolves(jsonResponse('nope', false));
            fetchImpl.resolves(jsonResponse(payload()));

            await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
            const result = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });

            expect(result.available).to.equal(true);
            expect(fetchImpl.callCount).to.equal(2);
        });
    });

    describe('fetchFragmentsUsage', () => {
        const options = { ioBaseUrl: 'https://io.example', token: 'ims-token' };
        const OTHER_ID = '2be045ca-0449-4331-86a1-f1d547810a3c';
        const postedIds = (call) => {
            const body = JSON.parse(call.args[1].body);
            return body.fragmentIds ?? [body.fragmentId];
        };
        const batchAnswer = (url, init) => {
            const { fragmentId, fragmentIds } = JSON.parse(init.body);
            if (fragmentId) return jsonResponse(payload());
            const { updatedAt, pages } = payload();
            return jsonResponse({
                available: true,
                items: Object.fromEntries(fragmentIds.map((id) => [id, { updatedAt, pages }])),
            });
        };

        beforeEach(() => {
            clearReferencesCache();
        });

        afterEach(() => {
            sinon.restore();
        });

        it('returns unavailable for a pre-aborted batch without starting a request', async () => {
            const fetchImpl = sinon.stub();

            const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], {
                ...options,
                fetchImpl,
                signal: AbortSignal.abort(),
            });

            expect(result).to.deep.equal({ available: false });
            expect(fetchImpl.called).to.equal(false);
        });

        it('keeps a shared batch alive for its remaining single-fragment caller', async () => {
            let resolve;
            const fetchImpl = sinon.stub().returns(
                new Promise((done) => {
                    resolve = done;
                }),
            );
            const controller = new AbortController();
            const batch = fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl, signal: controller.signal });
            const single = fetchFragmentUsage(OTHER_ID, { ...options, fetchImpl });
            controller.abort();

            expect(await batch).to.deep.equal({ available: false });
            expect(fetchImpl.firstCall.args[1].signal.aborted).to.equal(false);
            resolve(batchAnswer(...fetchImpl.firstCall.args));
            expect((await single).available).to.equal(true);
            expect(fetchImpl.callCount).to.equal(1);
        });

        it('times out a hung batch and releases every waiter and cached id', async () => {
            const clock = sinon.useFakeTimers();
            const fetchImpl = sinon.stub();
            fetchImpl.onFirstCall().returns(new Promise(() => {}));
            fetchImpl.callsFake(batchAnswer);
            let settled = false;
            const batch = fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl }).then((result) => {
                settled = true;
                return result;
            });
            const single = fetchFragmentUsage(OTHER_ID, { ...options, fetchImpl });

            await clock.tickAsync(REFERENCE_REQUEST_TIMEOUT_MS);
            expect(settled).to.equal(true);
            expect(await batch).to.deep.equal({ available: false, reason: 'timeout' });
            expect(await single).to.deep.equal({ available: false, reason: 'timeout' });
            expect((await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl })).available).to.equal(true);
            expect(fetchImpl.callCount).to.equal(2);
        });

        it('posts every id in one request and normalises each item', async () => {
            const fetchImpl = sinon.stub().callsFake(batchAnswer);

            const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });

            expect(fetchImpl.callCount).to.equal(1);
            expect(JSON.parse(fetchImpl.firstCall.args[1].body)).to.deep.equal({ fragmentIds: [FRAGMENT_ID, OTHER_ID] });
            expect(result.available).to.equal(true);
            expect(result.items[FRAGMENT_ID]).to.deep.equal(parseUsageResponse(payload()));
            expect(result.items[OTHER_ID]).to.deep.equal(parseUsageResponse(payload()));
        });

        for (const [label, item] of [
            ['leaves out', undefined],
            ['returns malformed', { updatedAt: null, pages: 'nope' }],
        ]) {
            it(`reports an id the batch answer ${label} as unavailable without caching it, keeping the others`, async () => {
                const { pages, updatedAt } = payload();
                const fetchImpl = sinon.stub().callsFake(batchAnswer);
                fetchImpl
                    .onFirstCall()
                    .resolves(
                        jsonResponse({ available: true, items: { [FRAGMENT_ID]: { updatedAt, pages }, [OTHER_ID]: item } }),
                    );

                const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });
                const retried = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });

                expect(result.items[FRAGMENT_ID]).to.deep.equal(parseUsageResponse(payload()));
                expect(result.items[OTHER_ID]).to.deep.equal({ available: false, reason: 'server' });
                expect(postedIds(fetchImpl.secondCall)).to.deep.equal([OTHER_ID]);
                expect(retried.items[OTHER_ID]).to.deep.equal(parseUsageResponse(payload()));
            });
        }

        it('returns unavailable without ids, without sending a request', async () => {
            const fetchImpl = sinon.stub();

            const result = await fetchFragmentsUsage([], { ...options, fetchImpl });

            expect(result.available).to.equal(false);
            expect(fetchImpl.called).to.equal(false);
        });

        it('degrades rather than throwing when the action errors', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse('nope', false));

            const result = await fetchFragmentsUsage([FRAGMENT_ID], { ...options, fetchImpl });

            expect(result.available).to.equal(false);
        });

        it('requests only the ids fetchFragmentUsage has not already looked up', async () => {
            const fetchImpl = sinon.stub().resolves(jsonResponse(payload()));

            const single = await fetchFragmentUsage(FRAGMENT_ID, { ...options, fetchImpl });
            const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });

            expect(fetchImpl.callCount).to.equal(2);
            expect(postedIds(fetchImpl.secondCall)).to.deep.equal([OTHER_ID]);
            expect(result.items[FRAGMENT_ID]).to.deep.equal(single);
        });

        it('serves fetchFragmentUsage from a batch lookup without another request', async () => {
            const fetchImpl = sinon.stub().callsFake(batchAnswer);

            await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });
            const result = await fetchFragmentUsage(OTHER_ID, { ...options, fetchImpl });

            expect(fetchImpl.callCount).to.equal(1);
            expect(result).to.deep.equal(parseUsageResponse(payload()));
        });

        it('requests the ids a batch answer truncated one at a time', async () => {
            const { updatedAt, pages } = payload();
            const fetchImpl = sinon.stub().callsFake(batchAnswer);
            fetchImpl
                .onFirstCall()
                .resolves(
                    jsonResponse({ available: true, items: { [FRAGMENT_ID]: { updatedAt, pages } }, truncated: [OTHER_ID] }),
                );

            const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });

            expect(fetchImpl.getCalls().map(postedIds)).to.deep.equal([[FRAGMENT_ID, OTHER_ID], [OTHER_ID]]);
            expect(result.items[OTHER_ID]).to.deep.equal(parseUsageResponse(payload()));
        });

        it('marks only the truncated id unavailable when its single request fails', async () => {
            const { updatedAt, pages } = payload();
            const fetchImpl = sinon.stub();
            fetchImpl
                .onFirstCall()
                .resolves(
                    jsonResponse({ available: true, items: { [FRAGMENT_ID]: { updatedAt, pages } }, truncated: [OTHER_ID] }),
                );
            fetchImpl.onSecondCall().resolves({ ok: false, status: 503 });

            const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], { ...options, fetchImpl });

            expect(result.items).to.deep.equal({
                [FRAGMENT_ID]: parseUsageResponse(payload()),
                [OTHER_ID]: { available: false, reason: 'server' },
            });
        });

        it('runs the single requests for truncated ids within the request concurrency limit', async () => {
            const ids = Array.from({ length: 7 }, (_, index) => `truncated-${index}`);
            let active = 0;
            let mostActive = 0;
            const fetchImpl = sinon.stub().callsFake(async (url, init) => {
                active += 1;
                mostActive = Math.max(mostActive, active);
                await new Promise((resolve) => setTimeout(resolve));
                active -= 1;
                const { fragmentIds } = JSON.parse(init.body);
                return fragmentIds
                    ? jsonResponse({ available: true, items: {}, truncated: fragmentIds })
                    : batchAnswer(url, init);
            });

            const result = await fetchFragmentsUsage(ids, { ...options, fetchImpl });

            expect(fetchImpl.callCount).to.equal(ids.length + 1);
            expect(mostActive).to.equal(VARIATIONS_CONCURRENCY_LIMIT);
            expect(Object.values(result.items).every(({ available }) => available)).to.be.true;
        });

        it(`splits more than ${USAGE_BATCH_LIMIT} ids into batches and merges their items`, async () => {
            const fetchImpl = sinon.stub().callsFake(batchAnswer);
            const ids = Array.from({ length: USAGE_BATCH_LIMIT * 2 + 1 }, (_, index) => `id-${index}`);

            const result = await fetchFragmentsUsage(ids, { ...options, fetchImpl });

            expect(fetchImpl.getCalls().map((call) => postedIds(call).length)).to.deep.equal([
                USAGE_BATCH_LIMIT,
                USAGE_BATCH_LIMIT,
                1,
            ]);
            expect(result.available).to.equal(true);
            expect(Object.keys(result.items)).to.have.lengthOf(ids.length);
        });

        for (const [failure, fetchImpl, reason] of [
            ['no IO backend', null, 'notConfigured'],
            ['a network failure', () => sinon.stub().rejects(new TypeError('Failed to fetch')), 'network'],
            ['a 401', () => sinon.stub().resolves({ ok: false, status: 401 }), 'auth'],
            ['a 403', () => sinon.stub().resolves({ ok: false, status: 403 }), 'auth'],
            ['a 404', () => sinon.stub().resolves({ ok: false, status: 404 }), 'notFound'],
            ['a 503', () => sinon.stub().resolves({ ok: false, status: 503 }), 'server'],
            [
                'an unreadable body',
                () => sinon.stub().resolves({ ok: true, json: () => Promise.reject(new SyntaxError()) }),
                'server',
            ],
            ['a batch answer without items', () => sinon.stub().resolves(jsonResponse({ available: true })), 'server'],
            ['an unavailable answer', () => sinon.stub().resolves(jsonResponse({ available: false })), 'server'],
        ]) {
            it(`reports ${failure} as ${reason}`, async () => {
                const request = fetchImpl
                    ? { ...options, fetchImpl: fetchImpl() }
                    : { ...options, ioBaseUrl: undefined, fetchImpl: sinon.stub() };

                const result = await fetchFragmentsUsage([FRAGMENT_ID, OTHER_ID], request);

                expect(result).to.deep.equal({ available: false, reason });
            });
        }

        it('is unavailable when any batch fails', async () => {
            const fetchImpl = sinon.stub().callsFake(batchAnswer);
            fetchImpl.onSecondCall().resolves(jsonResponse('nope', false));
            const ids = Array.from({ length: USAGE_BATCH_LIMIT + 2 }, (_, index) => `id-${index}`);

            const result = await fetchFragmentsUsage(ids, { ...options, fetchImpl });

            expect(result.available).to.equal(false);
        });
    });
});
