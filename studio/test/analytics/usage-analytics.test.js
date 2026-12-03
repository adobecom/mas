import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import Store from '../../src/store.js';
import {
    USAGE_METRICS,
    classifySurfaceFragment,
    countSearch,
    getPathSurface,
    summarizeBulkPublishProjects,
    summarizePlaceholders,
    summarizePromotions,
    summarizeSurfaceFragments,
    summarizeTemplates,
} from '../../src/analytics/usage-analytics.js';
import { CARD_MODEL_PATH, COLLECTION_MODEL_PATH, SURFACES } from '../../src/constants.js';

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
        aem: { sites: { cf: { fragments: { search } } } },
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
});
