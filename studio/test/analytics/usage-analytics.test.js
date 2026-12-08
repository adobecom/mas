import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import Store from '../../src/store.js';
import {
    USAGE_METRICS,
    classifySurfaceFragment,
    countSearch,
    fetchFragmentCounts,
    getPathSurface,
    summarizeBulkPublishProjects,
    summarizePlaceholders,
    summarizePromotions,
    summarizeSurfaceFragments,
    summarizeTemplates,
} from '../../src/analytics/usage-analytics.js';
import { CARD_MODEL_PATH, COLLECTION_MODEL_PATH, DICTIONARY_ENTRY_MODEL_ID, SURFACES } from '../../src/constants.js';

const SURFACE_COUNT = Object.keys(SURFACES).length;
const card = (path) => ({ path, model: { path: CARD_MODEL_PATH } });
const promotion = (...surfaces) => ({
    path: '/content/dam/mas/promotions/p',
    fields: [{ name: 'surfaces', values: surfaces }],
});
const count = (metric, key) => metric.rows.find((row) => row.key === key).count;
const sumRows = (metric) => metric.rows.reduce((sum, row) => sum + row.count, 0);

function createRepository(itemsByPath = {}) {
    const search = sinon.spy(async function* ({ path }) {
        yield itemsByPath[path] ?? [];
    });
    return {
        aem: {
            baseUrl: 'https://aem.example.test',
            headers: { Authorization: 'Bearer test-token' },
            sites: { cf: { fragments: { search } } },
        },
        getBulkPublishParentPath: (surface) => `/content/dam/mas/${surface}/bulk-publish-projects`,
        getPromotionsPath: () => '/content/dam/mas/promotions',
    };
}

describe('usage analytics', () => {
    it('surface totals sum to the overall total for non-overlapping inventory metrics', () => {
        const metrics = [
            summarizeBulkPublishProjects([
                { path: '/content/dam/mas/acom/bulk-publish-projects/a' },
                { path: '/content/dam/mas/unknown/bulk-publish-projects/b' },
            ]),
            summarizePlaceholders([{ path: '/content/dam/mas/ccd/en_US/dictionary/k' }]),
            ...Object.values(
                summarizeSurfaceFragments([
                    card('/content/dam/mas/acom/en_US/a'),
                    card('/content/dam/mas/unknown/en_US/a'),
                    card('/content/dam/mas/acom/en_US/pzn/a'),
                ]),
            ),
        ];
        for (const metric of metrics) expect(metric.total).to.equal(sumRows(metric));
        expect(metrics[0].total).to.equal(2);
        expect(count(metrics[0], 'other')).to.equal(1);
    });

    it('counts bulk publish projects overall and by surface', async () => {
        const ccd = Array.from({ length: 12 }, (_, i) => ({ path: `/content/dam/mas/ccd/bulk-publish-projects/${i}` }));
        const acom = Array.from({ length: 8 }, (_, i) => ({ path: `/content/dam/mas/acom/bulk-publish-projects/${i}` }));
        const repository = createRepository({
            '/content/dam/mas/ccd/bulk-publish-projects': ccd,
            '/content/dam/mas/acom/bulk-publish-projects': acom,
        });
        const { projects } = await USAGE_METRICS.find(({ id }) => id === 'bulk-publish').load({
            repository,
            shared: new Map(),
        });
        expect(projects.total).to.equal(20);
        expect(count(projects, 'ccd')).to.equal(12);
        expect(count(projects, 'acom')).to.equal(8);
        expect(count(projects, 'express')).to.equal(0);
        expect(projects.rows.length).to.equal(SURFACE_COUNT);
    });

    it('counts promotion projects overall and by surface', () => {
        const metric = summarizePromotions([promotion('acom'), promotion('ccd'), promotion('acom', 'ccd'), promotion()]);
        expect(metric.total).to.equal(4);
        expect(count(metric, 'acom')).to.equal(2);
        expect(count(metric, 'ccd')).to.equal(2);
        expect(count(metric, 'none')).to.equal(1);
        expect(sumRows(metric)).to.equal(5);
    });

    it('deduplicates promotion targets and preserves unknown surface membership', () => {
        const metric = summarizePromotions([
            promotion('ACOM, acom', 'ccd'),
            promotion('unknown', 'another'),
            promotion('acom', 'nope'),
        ]);
        expect(metric.total).to.equal(3);
        expect(count(metric, 'acom')).to.equal(2);
        expect(count(metric, 'ccd')).to.equal(1);
        expect(count(metric, 'other')).to.equal(2);
    });

    it('counts grouped variations and promo variations separately, overall and by surface', () => {
        const items = [
            ...Array.from({ length: 5 }, (_, i) => card(`/content/dam/mas/acom/en_US/pzn/g${i}`)),
            ...Array.from({ length: 2 }, (_, i) => card(`/content/dam/mas/acom/en_US/promotions/promo/p${i}`)),
            card('/content/dam/mas/acom/en_US/promotions/promo/pzn/copy'),
        ];
        const { groupedVariations, promoVariations } = summarizeSurfaceFragments(items);
        expect(groupedVariations.total).to.equal(5);
        expect(count(groupedVariations, 'acom')).to.equal(5);
        expect(promoVariations.total).to.equal(3);
        expect(count(promoVariations, 'acom')).to.equal(3);
        expect(count(promoVariations, 'ccd')).to.equal(0);
    });

    it('counts template baselines by surface', () => {
        const { templateBaselines, cards } = summarizeSurfaceFragments([
            card('/content/dam/mas/acom/en_US/baselines/plans/abc/baseline'),
            card('/content/dam/mas/acom/en_US/baselines/plans/abc/other'),
            card('/content/dam/mas/ccd/en_US/baselines/slice/xyz/baseline'),
        ]);
        expect(templateBaselines.total).to.equal(2);
        expect(count(templateBaselines, 'acom')).to.equal(1);
        expect(count(templateBaselines, 'express')).to.equal(0);
        expect(cards.total).to.equal(3);
    });

    it('includes variations and baselines in totals without including them in default counts', () => {
        const items = ['ordinary', 'pzn/grouped', 'promotions/sale/promo', 'baselines/plans/abc/baseline'].flatMap((suffix) => [
            card(`/content/dam/mas/acom/en_US/${suffix}`),
            { path: `/content/dam/mas/ccd/en_US/${suffix}`, model: { path: COLLECTION_MODEL_PATH } },
        ]);
        const { cards, collections, defaultCards, defaultCollections } = summarizeSurfaceFragments(items);
        expect(cards.total).to.equal(4);
        expect(collections.total).to.equal(4);
        expect(defaultCards.total).to.equal(1);
        expect(defaultCollections.total).to.equal(1);
    });

    it('counts template assignments rather than treating baseline definitions as adoption', () => {
        const templateCard = (path, variant) => ({
            ...card(path),
            fields: [{ name: 'variant', values: [variant] }],
        });
        const templates = summarizeTemplates([
            templateCard('/content/dam/mas/acom/en_US/a', 'plans'),
            templateCard('/content/dam/mas/acom/en_US/pzn/b', 'plans'),
            templateCard('/content/dam/mas/ccd/en_US/c', 'plans'),
            templateCard('/content/dam/mas/ccd/en_US/baselines/mini/abc/baseline', 'mini'),
            card('/content/dam/mas/acom/en_US/no-variant'),
            { path: '/content/dam/mas/acom/en_US/collection', model: { path: COLLECTION_MODEL_PATH } },
        ]);
        expect(templates.map(({ label, cards }) => [label, cards.total])).to.deep.equal([
            ['plans', 3],
            ['mini', 1],
            ['Unspecified / inherited', 1],
        ]);
        expect(count(templates[0].cards, 'acom')).to.equal(2);
        expect(count(templates[0].cards, 'ccd')).to.equal(1);
    });

    it('only scans the selected surface and reuses the scan across related groups', async () => {
        const repository = createRepository({
            '/content/dam/mas/acom': [card('/content/dam/mas/acom/en_US/a')],
        });
        const context = { repository, shared: new Map(), surface: 'acom' };
        const variations = USAGE_METRICS.find(({ id }) => id === 'variations');
        const templates = USAGE_METRICS.find(({ id }) => id === 'templates');
        await variations.load(context);
        const { cards } = await templates.load(context);
        expect(cards.total).to.equal(1);
        expect(repository.aem.sites.cf.fragments.search.callCount).to.equal(1);
        expect(repository.aem.sites.cf.fragments.search.firstCall.args[0].path).to.equal('/content/dam/mas/acom');
    });

    it('filters multi-surface promotions without losing their membership in the selected surface', async () => {
        const repository = createRepository({
            '/content/dam/mas/promotions': [promotion('acom', 'ccd'), promotion('ccd'), promotion('acom')],
        });
        const { promotions } = await USAGE_METRICS.find(({ id }) => id === 'promotions').load({ repository, surface: 'acom' });
        expect(promotions.total).to.equal(2);
        expect(promotions.rows.map(({ key, count }) => [key, count])).to.deep.equal([['acom', 2]]);
    });

    it('collects every page and forwards the cancellation signal', async () => {
        const signal = new AbortController().signal;
        const search = sinon.spy(async function* () {
            yield [{ id: 'one' }];
            yield [{ id: 'two' }];
        });
        const items = await countSearch(
            { sites: { cf: { fragments: { search } } } },
            { path: '/content/dam/mas/acom' },
            signal,
        );
        expect(items.map(({ id }) => id)).to.deep.equal(['one', 'two']);
        expect(search.firstCall.args[2].signal).to.equal(signal);
    });

    it('counts cards, collections and placeholders separately by surface', () => {
        const { cards, collections } = summarizeSurfaceFragments([
            card('/content/dam/mas/acom/en_US/c1'),
            { path: '/content/dam/mas/acom/en_US/col', model: { path: COLLECTION_MODEL_PATH } },
        ]);
        const placeholders = summarizePlaceholders([
            { path: '/content/dam/mas/acom/en_US/dictionary/index' },
            { path: '/content/dam/mas/acom/en_US/dictionary/key1' },
            { path: '/content/dam/mas/acom/en_US/other/key2' },
        ]);
        expect(count(cards, 'acom')).to.equal(1);
        expect(count(collections, 'acom')).to.equal(1);
        expect(placeholders.total).to.equal(1);
    });

    it('attributes unknown folders to other instead of a surface', () => {
        expect(getPathSurface('/content/dam/mas/ccd/en_US/x')).to.equal('ccd');
        expect(getPathSurface('/content/dam/mas/mystery/en_US/x')).to.equal('other');
        expect(classifySurfaceFragment({ path: '/content/dam/mas/ccd/en_US/x' })).to.equal(null);
    });

    it('loaders never call Store list setters', async () => {
        sinon.stub(window, 'fetch').resolves({ ok: true, json: async () => ({ success: true, hits: [], more: false }) });
        const setters = [Store.fragments.list.data, Store.promotions.list.data, Store.placeholders.list.data].map((store) =>
            sinon.spy(store, 'set'),
        );
        const repository = createRepository();
        for (const metric of USAGE_METRICS) {
            if (metric.id === 'activity') continue;
            await metric.load({ repository, signal: undefined, shared: new Map() });
        }
        await countSearch(repository.aem, { path: '/content/dam/mas/acom' });
        for (const setter of setters) expect(setter.called).to.be.false;
        sinon.restore();
    });

    describe('cached fragment inventory', () => {
        let requests;
        const fragments = USAGE_METRICS.find(({ id }) => id === 'fragments');
        const prefix = 'mas-fragment-inventory:';
        const page = (paths = [], more = false) => ({
            ok: true,
            json: async () => ({
                success: true,
                total: 999999,
                more,
                hits: paths.map((path) => ({ 'jcr:path': path })),
            }),
        });
        const cacheKeys = () => Object.keys(localStorage).filter((key) => key.startsWith(prefix));

        beforeEach(() => {
            for (const key of cacheKeys()) localStorage.removeItem(key);
            requests = sinon.stub(window, 'fetch').resolves(page());
        });

        afterEach(() => {
            sinon.restore();
            for (const key of cacheKeys()) localStorage.removeItem(key);
        });

        it('counts bounded path-only pages without asking AEM for totals or scanning defaults separately', async () => {
            const repository = createRepository();
            const signal = new AbortController().signal;
            requests.callsFake(async (url) => {
                const query = new URL(url).searchParams;
                if (query.get('property.value') !== CARD_MODEL_PATH) return page();
                return Number(query.get('p.offset')) === 0
                    ? page(['/content/dam/mas/acom/en_US/a', '/content/dam/mas/acom/en_US/pzn/b'], true)
                    : page(['/content/dam/mas/acom/en_US/c']);
            });
            const data = await fragments.load({ repository, surface: 'acom', signal });
            expect(data.cards.total).to.equal(3);
            expect(data.defaultCards.total).to.equal(2);
            expect(data.collections.total).to.equal(0);
            expect(data.placeholders.total).to.equal(0);
            expect(requests.callCount).to.equal(4);
            expect(repository.aem.sites.cf.fragments.search.called).to.be.false;
            for (const {
                args: [url, options],
            } of requests.getCalls()) {
                const query = new URL(url).searchParams;
                expect(new URL(url).pathname).to.equal('/bin/querybuilder.json');
                expect(query.get('path')).to.equal('/content/dam/mas/acom');
                expect(query.get('type')).to.equal('dam:Asset');
                expect(query.get('contentfragment')).to.equal('true');
                expect(query.get('property')).to.equal('jcr:content/data/cq:model');
                expect(query.get('p.limit')).to.equal('200');
                expect(query.get('p.guessTotal')).to.equal('true');
                expect(query.get('p.hits')).to.equal('selective');
                expect(query.get('p.properties')).to.equal('jcr:path');
                expect(query.has('excludepaths')).to.be.false;
                expect(options.headers).to.equal(repository.aem.headers);
                expect(options.signal).to.equal(signal);
            }
            const cardOffsets = requests
                .getCalls()
                .map(({ args: [url] }) => new URL(url).searchParams)
                .filter((query) => query.get('property.value') === CARD_MODEL_PATH)
                .map((query) => Number(query.get('p.offset')));
            expect(cardOffsets).to.deep.equal([0, 2]);
        });

        it('preserves fragment and placeholder classification using the returned paths', async () => {
            const dictionaryModel = atob(DICTIONARY_ENTRY_MODEL_ID);
            const items = [
                ...[
                    'ordinary',
                    'pzn/grouped',
                    'nested/pzn/grouped',
                    'baselines/plans/abc/baseline',
                    'promotions/sale/promo',
                    'nested/promotions/ordinary',
                    'not-pzn/ordinary',
                    'nested/not-baselines/ordinary',
                ].flatMap((suffix) => [
                    card(`/content/dam/mas/acom/en_US/${suffix}`),
                    { path: `/content/dam/mas/acom/en_US/${suffix}-collection`, model: { path: COLLECTION_MODEL_PATH } },
                ]),
                { path: '/content/dam/mas/acom/en_US/dictionary/key', model: { path: dictionaryModel } },
                { path: '/content/dam/mas/acom/en_US/dictionary/nested/key', model: { path: dictionaryModel } },
                { path: '/content/dam/mas/acom/en_US/dictionary/index', model: { path: dictionaryModel } },
                { path: '/content/dam/mas/acom/en_US/not-dictionary/key', model: { path: dictionaryModel } },
            ];
            requests.callsFake(async (url) => {
                const query = new URL(url).searchParams;
                const matching = items.filter((item) => item.model.path === query.get('property.value'));
                return page(matching.map(({ path }) => path));
            });
            const data = await fragments.load({ repository: createRepository(), surface: 'acom' });
            const expected = summarizeSurfaceFragments(items);
            for (const key of ['cards', 'collections', 'defaultCards', 'defaultCollections']) {
                expect(data[key].total, key).to.equal(expected[key].total);
            }
            expect(data.placeholders.total).to.equal(2);
        });

        it('shows saved batches on a new load before refreshing and retains independent completion times', async () => {
            let finishPlaceholders;
            let placeholderStarted;
            const started = new Promise((resolve) => {
                placeholderStarted = resolve;
            });
            requests.callsFake(async (url) => {
                const query = new URL(url).searchParams;
                if (query.get('property.value') === atob(DICTIONARY_ENTRY_MODEL_ID)) {
                    await new Promise((resolve) => {
                        finishPlaceholders = resolve;
                        placeholderStarted();
                    });
                }
                return page(['/content/dam/mas/acom/en_US/dictionary/key']);
            });
            const updates = [];
            const context = {
                repository: createRepository(),
                surface: 'acom',
                onProgress: (partial) => updates.push(partial),
            };
            const pending = fragments.load(context);
            await started;
            const partial = Object.assign({}, ...updates);
            expect(partial.cards.total).to.equal(1);
            expect(partial.collections.total).to.equal(1);
            expect(partial.placeholders.total).to.equal(null);
            expect(partial.placeholders.rows[0].count).to.equal(null);
            expect(cacheKeys()).to.have.length(2);
            finishPlaceholders();
            await pending;
            let finishRefresh;
            const gate = new Promise((resolve) => {
                finishRefresh = resolve;
            });
            requests.callsFake(async () => {
                await gate;
                return page();
            });
            let refreshed;
            const cached = await new Promise((resolve) => {
                refreshed = fragments.load({ ...context, onProgress: resolve });
            });
            expect(cached.cards.total).to.equal(1);
            expect(cached.placeholders.total).to.equal(1);
            expect(Object.keys(cached.batchUpdatedAt)).to.have.length(3);
            for (const key of cacheKeys()) {
                expect(key).not.to.include('test-token');
                const snapshot = JSON.parse(localStorage.getItem(key));
                expect(snapshot.updatedAt).to.be.a('number');
                expect(snapshot).not.to.have.property('hits');
            }
            finishRefresh();
            const fresh = await refreshed;
            expect(fresh.cards.total).to.equal(0);
            expect(requests.callCount).to.equal(6);
        });

        it('isolates saved counts by effective AEM identity and environment', async () => {
            requests.resolves(page(['/content/dam/mas/acom/en_US/a']));
            const repository = createRepository();
            await fragments.load({ repository, surface: 'acom' });
            for (const aem of [
                { ...repository.aem, headers: { Authorization: 'Bearer another-user' } },
                { ...repository.aem, baseUrl: 'https://other-aem.example.test' },
            ]) {
                const progress = sinon.spy();
                await fragments.load({ repository: { aem }, surface: 'acom', onProgress: progress });
                expect(progress.firstCall.args[0].cards.total).to.equal(null);
            }
            const progress = sinon.spy();
            await fragments.load({ repository, surface: 'acom', onProgress: progress });
            expect(progress.firstCall.args[0].cards.total).to.equal(1);
        });

        it('bounds concurrent scans across all models and all surfaces', async () => {
            let active = 0;
            let maximum = 0;
            requests.callsFake(async () => {
                active += 1;
                maximum = Math.max(maximum, active);
                await new Promise((resolve) => setTimeout(resolve, 0));
                active -= 1;
                return page(['/content/dam/mas/acom/en_US/a', '/content/dam/mas/acom/en_US/b']);
            });
            const data = await fragments.load({ repository: createRepository(), surface: 'all' });
            expect(maximum).to.equal(2);
            expect(requests.callCount).to.equal(SURFACE_COUNT * 3);
            expect(data.cards.total).to.equal(SURFACE_COUNT * 2);
            expect(data.cards.rows).to.have.length(SURFACE_COUNT);
        });

        it('keeps saved counts when a refresh fails without saving partial pages as complete', async () => {
            const repository = createRepository();
            requests.resolves(page(['/content/dam/mas/acom/en_US/a']));
            await fragments.load({ repository, surface: 'acom' });
            const saved = cacheKeys().find((key) => key.endsWith(':cards'));
            const snapshot = localStorage.getItem(saved);
            requests.callsFake(async (url) => {
                const query = new URL(url).searchParams;
                if (query.get('property.value') !== CARD_MODEL_PATH) return page();
                return query.get('p.offset') === '0'
                    ? page(['/content/dam/mas/acom/en_US/new-a', '/content/dam/mas/acom/en_US/new-b'], true)
                    : { ok: false, status: 503, statusText: 'Unavailable' };
            });
            const data = await fragments.load({ repository, surface: 'acom' });
            expect(data.cards.total).to.equal(1);
            expect(data.defaultCards.total).to.equal(1);
            expect(data.collections.total).to.equal(0);
            expect(data.columnErrors.cards.acom.message).to.include('503');
            expect(data.columnErrors.defaultCards.acom.message).to.include('503');
            expect(localStorage.getItem(saved)).to.equal(snapshot);
        });

        it('keeps totals unavailable when a surface has no saved count and cannot be refreshed', async () => {
            requests.callsFake(async (url) => {
                const query = new URL(url).searchParams;
                return query.get('path') === '/content/dam/mas/acom' && query.get('property.value') === CARD_MODEL_PATH
                    ? { ok: false, status: 503, statusText: 'Unavailable' }
                    : page(['/content/dam/mas/ccd/en_US/a']);
            });
            const data = await fragments.load({ repository: createRepository(), surface: 'all' });
            expect(data.cards.total).to.equal(null);
            expect(count(data.cards, 'acom')).to.equal(null);
            expect(count(data.cards, 'ccd')).to.equal(1);
            expect(data.collections.total).to.equal(SURFACE_COUNT);
            expect(data.columnErrors.cards.acom.message).to.include('503');
        });

        it('stops queued queries and progress updates when selection is cancelled', async () => {
            const controller = new AbortController();
            requests.callsFake(async () => {
                controller.abort();
                throw new DOMException('Aborted', 'AbortError');
            });
            const progress = sinon.spy();
            const error = await fragments
                .load({
                    repository: createRepository(),
                    surface: 'all',
                    signal: controller.signal,
                    onProgress: progress,
                })
                .catch((error) => error);
            expect(error.name).to.equal('AbortError');
            expect(requests.callCount).to.be.at.most(2);
            expect(progress.callCount).to.equal(1);
            expect(cacheKeys()).to.have.length(0);
        });

        it('does not present AEM query errors returned with HTTP 200 as real counts', async () => {
            requests.resolves({ ok: true, json: async () => ({ success: false, total: 0 }) });
            const error = await fetchFragmentCounts(createRepository().aem, {
                surface: 'acom',
                modelPath: CARD_MODEL_PATH,
            }).catch((error) => error);
            expect(error.message).to.include('could not refresh');
        });

        it('rejects an empty page that claims more results instead of caching an incomplete count', async () => {
            requests.resolves(page([], true));
            const data = await fragments.load({ repository: createRepository(), surface: 'acom' });
            expect(data.cards.total).to.equal(null);
            expect(data.columnErrors.cards.acom.message).to.include('incomplete');
            expect(cacheKeys()).to.have.length(0);
        });

        it('still refreshes if browser storage is unavailable or contains malformed JSON', async () => {
            const repository = createRepository();
            await fragments.load({ repository, surface: 'acom' });
            localStorage.setItem(
                cacheKeys().find((key) => key.endsWith(':cards')),
                '{',
            );
            const progress = sinon.spy();
            const data = await fragments.load({ repository, surface: 'acom', onProgress: progress });
            expect(data.cards.total).to.equal(0);
            expect(progress.firstCall.args[0].cards.total).to.equal(null);
            sinon.stub(Storage.prototype, 'setItem').throws(new DOMException('Full', 'QuotaExceededError'));
            const refreshed = await fragments.load({ repository, surface: 'acom' });
            expect(refreshed.cards.total).to.equal(0);
            expect(refreshed.columnErrors).to.deep.equal({});
        });
    });
});
