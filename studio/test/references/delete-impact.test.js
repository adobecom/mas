import { expect, waitUntil } from '@open-wc/testing';
import sinon from 'sinon';
import { CARD_MODEL_PATH, COLLECTION_MODEL_PATH, PROMOTION_MODEL_PATH } from '../../src/constants.js';
import { PROMOTIONS_LIST_MAX_AGE } from '../../src/promotions/promotions-repository.js';
import {
    hasDeleteImpactFailures,
    loadDeleteImpact,
    mergeUsagePages,
    withDeadline,
} from '../../src/references/delete-impact.js';
import { clearReferencesCache, getReferencingItems } from '../../src/references/references-repository.js';
import Store from '../../src/store.js';

const ROOT = '/content/dam/mas/acom';
const CARD_PATH = `${ROOT}/en_US/my-card`;
const EN_CA_PATH = `${ROOT}/en_CA/my-card`;
const EN_IE_PATH = `${ROOT}/en_IE/my-card`;

const collection = (locale, name, id = `${name}-${locale}`) => ({
    path: `${ROOT}/${locale}/${name}`,
    id,
    title: name,
    model: { path: COLLECTION_MODEL_PATH },
});

describe('hasDeleteImpactFailures', () => {
    const complete = { failedTargets: [], promotionLookupFailed: false, parentLookupFailed: false, usage: null };

    it('is false for a complete impact', () => {
        expect(hasDeleteImpactFailures(complete)).to.be.false;
    });

    for (const [label, change] of [
        ['a target could not be checked', { failedTargets: [CARD_PATH] }],
        ['the promotion lookup failed', { promotionLookupFailed: true }],
        ['the parent lookup failed', { parentLookupFailed: true }],
        ['live page data is unavailable', { usage: { available: false } }],
        ['live page data is incomplete', { usage: { available: true, incomplete: true, pages: [] } }],
    ]) {
        it(`is true when ${label}`, () => {
            expect(hasDeleteImpactFailures({ ...complete, ...change })).to.be.true;
        });
    }
});

describe('loadDeleteImpact', () => {
    let sandbox;
    let byId;
    let parentReferences;
    let fragmentsByPath;
    let fragments;

    const fragment = {
        id: 'card-id',
        path: CARD_PATH,
        locale: 'en_US',
        references: [{ path: EN_CA_PATH, id: 'ca-id' }],
    };

    const load = (variationsToDelete = [], options = {}) =>
        loadDeleteImpact(
            { aem: { baseUrl: 'https://author.example.com', sites: { cf: { fragments } } } },
            fragment,
            variationsToDelete,
            {
                abortController: new AbortController(),
                ...options,
            },
        );

    const bucket = (impact, key) => impact.buckets.find((b) => b.key === key);

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(console, 'error');
        byId = {};
        parentReferences = [];
        fragmentsByPath = { [EN_IE_PATH]: { id: 'ie-id' } };
        fragments = {
            getReferencedByFragmentId: sandbox.stub().callsFake(async (id) => {
                const items = byId[id] ?? [];
                if (items instanceof Error) throw items;
                return { items };
            }),
            getReferencedBy: sandbox.stub().callsFake(async (path) => {
                if (parentReferences instanceof Error) throw parentReferences;
                return { path, parentReferences };
            }),
            getByPath: sandbox.stub().callsFake(async (path) => {
                if (!fragmentsByPath[path]) throw Object.assign(new Error('Fragment not found'), { status: 404 });
                return fragmentsByPath[path];
            }),
        };
    });

    afterEach(() => {
        clearReferencesCache();
        sandbox.restore();
    });

    it('links an Other fragment to its configured AEM author and retains its model', async () => {
        const path = `${ROOT}/en_US/custom fragment`;
        parentReferences = [{ path, title: 'Custom fragment' }];
        fragmentsByPath[path] = { id: 'custom-id', model: { path: '/conf/mas/settings/dam/cfm/models/custom' } };
        const impact = await loadDeleteImpact(
            { aem: { baseUrl: 'https://author.example.com', sites: { cf: { fragments } } } },
            fragment,
            [],
            { abortController: new AbortController(), fetchUsage: null },
        );

        expect(bucket(impact, 'other').rows[0]).to.include({
            title: 'Custom fragment',
            modelPath: '/conf/mas/settings/dam/cfm/models/custom',
            availability: 'available',
            link: `https://author.example.com/assetdetails.html${ROOT}/en_US/custom%20fragment`,
        });
    });

    it('retains a not-found outcome only for the exact Other path checked', async () => {
        parentReferences = ['en_US', 'en_CA', 'en_IE'].map((locale) => ({ path: `${ROOT}/${locale}/missing` }));

        const impact = await load();
        const rows = bucket(impact, 'other').rows;

        expect(rows.map(({ availability }) => availability)).to.deep.equal(['not-found', 'not-found', 'unverified']);
        expect(rows.every(({ link }) => link === null)).to.be.true;
    });

    for (const status of [403, 500]) {
        it(`does not classify an Other lookup failing with ${status} as deleted`, async () => {
            parentReferences = [{ path: `${ROOT}/en_US/unavailable` }];
            fragments.getByPath.rejects(Object.assign(new Error('Lookup failed'), { status }));

            const impact = await load();

            expect(bucket(impact, 'other').rows[0]).to.include({ availability: 'unverified', link: null });
            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
        });
    }

    it('does not borrow availability or a link from an existing locale sibling', async () => {
        const missing = `${ROOT}/en_US/custom`;
        const existing = `${ROOT}/en_CA/custom`;
        parentReferences = [{ path: missing }, { path: existing }];
        fragmentsByPath[existing] = { id: 'custom-ca', model: { path: '/conf/mas/settings/dam/cfm/models/custom' } };

        const impact = await load();
        const rows = bucket(impact, 'other').rows;

        expect(rows.find(({ path }) => path === missing)).to.include({ availability: 'not-found', link: null });
        expect(rows.find(({ path }) => path === existing)).to.include({
            availability: 'available',
            link: `https://author.example.com/assetdetails.html${existing}`,
        });
    });

    it('shows an Other lookup timeout as unverified, not deleted', async () => {
        parentReferences = [{ path: `${ROOT}/en_US/timeout` }];
        fragments.getByPath.rejects(Object.assign(new Error('Timed out'), { name: 'TimeoutError' }));

        const impact = await load();

        expect(bucket(impact, 'other').rows[0]).to.include({ availability: 'unverified', link: null });
        expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
    });

    it('updates Other availability and its link when a failed lookup succeeds on retry', async () => {
        const path = `${ROOT}/en_US/retry`;
        parentReferences = [{ path }];
        fragments.getByPath.onFirstCall().rejects(Object.assign(new Error('Server error'), { status: 500 }));
        fragmentsByPath[path] = { id: 'retry-id', model: { path: '/conf/mas/settings/dam/cfm/models/custom' } };
        const previousImpact = await load();

        const impact = await load([], { previousImpact });

        expect(bucket(previousImpact, 'other').rows[0]).to.include({ availability: 'unverified', link: null });
        expect(bucket(impact, 'other').rows[0]).to.include({
            availability: 'available',
            link: `https://author.example.com/assetdetails.html${path}`,
        });
        expect(impact.failedTargets).to.deep.equal([]);
    });

    it('looks up the card and every variation, resolving a variation id missing from the references by path', async () => {
        const impact = await load([EN_CA_PATH, EN_IE_PATH]);

        expect(fragments.getReferencedByFragmentId.args.map(([id]) => id)).to.have.members(['card-id', 'ca-id', 'ie-id']);
        expect(
            fragments.getByPath.calledOnceWithExactly(EN_IE_PATH, {
                references: 'none',
                signal: sinon.match.instanceOf(AbortSignal),
            }),
        ).to.be.true;
        expect(impact).to.include({ checked: 3, total: 3 });
        expect(impact.failedTargets).to.deep.equal([]);
    });

    it('looks up the card without waiting for a variation to resolve by path', async () => {
        let cardLookedUp;
        const cardLookup = new Promise((resolve) => {
            cardLookedUp = resolve;
        });
        fragments.getReferencedByFragmentId.callsFake(async (id) => {
            if (id === 'card-id') cardLookedUp();
            return { items: [] };
        });
        fragments.getByPath.callsFake(async () => {
            await cardLookup;
            return { id: 'ie-id' };
        });

        const impact = await load([EN_IE_PATH], { timeoutMs: 200 });

        expect(impact.failedTargets).to.deep.equal([]);
    });

    describe('shared and deleted referrers', () => {
        let impact;
        let rows;
        const row = (title) => rows.find((r) => r.title === title);

        beforeEach(async () => {
            const shared = collection('en_US', 'plans');
            byId['card-id'] = [shared, collection('en_US', 'catalog')];
            byId['ca-id'] = [
                { path: CARD_PATH, id: 'card-id', model: { path: CARD_MODEL_PATH } },
                shared,
                collection('en_CA', 'catalog'),
                collection('en_CA', 'deals'),
            ];

            impact = await load([EN_CA_PATH]);
            rows = bucket(impact, 'collections').rows;
        });

        it('drops referrers that are deleted too without creating a cards bucket', () => {
            expect(bucket(impact, 'cards')).to.be.undefined;
        });

        it('lists a shared referrer once without marking it as reached only through a variation', () => {
            expect(rows.filter((r) => r.title === 'plans')).to.have.lengthOf(1);
            expect(row('plans')).to.deep.include({ locales: ['en_US'], via: [] });
        });

        it('folds locale copies into one referrer', () => {
            expect(rows).to.have.lengthOf(3);
            expect(rows.filter((r) => r.title === 'catalog')).to.have.lengthOf(1);
            expect(row('catalog').locales).to.have.members(['en_US', 'en_CA']);
        });

        it('does not mark a folded referrer as reached through a variation when one copy is direct', () => {
            expect(row('catalog').via).to.deep.equal([]);
        });

        it('retains a referrer found only through a variation', () => {
            expect(row('deals')).to.deep.include({ locales: ['en_CA'], via: [EN_CA_PATH] });
        });
    });

    it('retains resolved variation details even when its reference lookup fails', async () => {
        const variation = { id: 'ie-id', title: 'Irish card', fields: [{ name: 'pznTags', values: ['mas:pzn/edu'] }] };
        fragmentsByPath[EN_IE_PATH] = variation;
        byId['ie-id'] = new Error('500');

        const impact = await load([EN_IE_PATH]);

        expect(impact.variationsByPath.get(EN_IE_PATH)).to.deep.include(variation);
        expect(impact.failedTargets).to.deep.equal([EN_IE_PATH]);
    });

    it('shares a five-request cap across POST resolution and paginated variation lookups', async () => {
        const variations = ['en_CA', 'en_IE', 'fr_FR', 'de_DE', 'ja_JP', 'ko_KR'].map((locale) => `${ROOT}/${locale}/my-card`);
        parentReferences = Array.from({ length: 8 }, (_, i) => collection('en_US', `plans-${i}`));
        let active = 0;
        let peak = 0;
        const held = [];
        const saturated = Promise.withResolvers();
        let arrived = Promise.withResolvers();
        const request = async (result) => {
            active += 1;
            peak = Math.max(peak, active);
            if (active === 5) saturated.resolve();
            const gate = Promise.withResolvers();
            held.push(gate.resolve);
            arrived.resolve();
            await gate.promise;
            active -= 1;
            return result;
        };
        fragments.getReferencedByFragmentId.callsFake((id, { cursor }) =>
            request(cursor ? { items: [] } : { items: [], cursor: 'next' }),
        );
        fragments.getReferencedBy.callsFake(() => request({ parentReferences }));
        fragments.getByPath.callsFake((path) =>
            request(parentReferences.find((reference) => reference.path === path) ?? { id: path }),
        );

        const loading = load(variations);
        await saturated.promise;
        while (held.length) {
            for (const release of held.splice(0)) release();
            arrived = Promise.withResolvers();
            await Promise.race([loading, arrived.promise]);
        }
        const impact = await loading;

        expect(peak).to.equal(5);
        expect(active).to.equal(0);
        expect(impact.failedTargets).to.deep.equal([]);
    });

    it('drops the parent of a deleted variation, whose link to it is removed rather than the parent', async () => {
        const variation = { id: 'pzn-id', path: `${ROOT}/en_US/pzn/my-card-ua`, locale: 'en_US' };
        byId['pzn-id'] = [{ path: CARD_PATH, id: 'card-id', model: { path: CARD_MODEL_PATH } }, collection('en_US', 'plans')];

        const impact = await loadDeleteImpact({ aem: { sites: { cf: { fragments } } } }, variation, [], {
            abortController: new AbortController(),
            parentPath: CARD_PATH,
        });

        expect(impact.buckets.map((b) => b.key)).to.deep.equal(['collections']);
    });

    describe('POST completeness pass', () => {
        for (const modelPath of [COLLECTION_MODEL_PATH, CARD_MODEL_PATH]) {
            it(`inherits ${modelPath} from a known locale sibling without resolving each copy`, async () => {
                const plans = { ...collection('en_US', 'plans'), model: { path: modelPath } };
                byId['card-id'] = [plans];
                parentReferences = ['en_CA', 'en_IE', 'fr_FR'].map((locale) => collection(locale, 'plans'));

                const impact = await load();

                expect(fragments.getByPath.called).to.be.false;
                expect(bucket(impact, 'other')).to.be.undefined;
                const [row] = bucket(impact, modelPath === CARD_MODEL_PATH ? 'cards' : 'collections').rows;
                expect(row.locales).to.have.members(['en_US', 'en_CA', 'en_IE', 'fr_FR']);
                expect(row.link).to.include('plans-en_US');
            });
        }

        it('resolves one representative for POST-only locale copies', async () => {
            const plans = collection('en_US', 'plans');
            parentReferences = [plans, collection('en_CA', 'plans'), collection('en_IE', 'plans')];
            fragmentsByPath[plans.path] = plans;

            const impact = await load();

            expect(fragments.getByPath.callCount).to.equal(1);
            expect(bucket(impact, 'other')).to.be.undefined;
            expect(bucket(impact, 'collections').rows[0].locales).to.have.members(['en_US', 'en_CA', 'en_IE']);
        });

        it('links a POST-only compare chart to the compare chart editor', async () => {
            const chart = collection('en_US', 'chart');
            parentReferences = [{ path: chart.path, title: chart.title }];
            fragmentsByPath[chart.path] = { ...chart, fields: [{ name: 'compareChart', values: ['<table></table>'] }] };

            const impact = await load();

            expect(bucket(impact, 'collections').rows[0].link).to.include('content-type=mas-compare-chart');
        });

        it('folds a failed locale lookup into the model resolved from another sibling', async () => {
            const plans = collection('en_CA', 'plans');
            parentReferences = [collection('en_US', 'plans'), plans, collection('en_IE', 'plans')];
            fragmentsByPath[plans.path] = plans;

            const impact = await load();

            expect(fragments.getByPath.args.map(([path]) => path)).to.deep.equal([`${ROOT}/en_US/plans`, plans.path]);
            expect(bucket(impact, 'other')).to.be.undefined;
            expect(bucket(impact, 'collections').rows[0].locales).to.have.members(['en_US', 'en_CA', 'en_IE']);
        });

        it('inherits the model of a locale sibling returned by a later variation lookup', async () => {
            parentReferences = [collection('en_IE', 'plans')];
            const cardChecked = Promise.withResolvers();
            fragments.getReferencedByFragmentId.callsFake(async (id) => {
                if (id !== 'ca-id') return { items: [] };
                await cardChecked.promise;
                return { items: [collection('en_CA', 'plans')] };
            });

            const impact = await load([EN_CA_PATH], {
                onProgress: ({ checked }) => {
                    if (checked) cardChecked.resolve();
                },
            });

            expect(bucket(impact, 'other')).to.be.undefined;
            expect(bucket(impact, 'collections').rows[0].locales).to.have.members(['en_CA', 'en_IE']);
        });

        it('adds the parents only the POST finds, resolved for their id and model', async () => {
            byId['card-id'] = [collection('en_US', 'plans')];
            parentReferences = [
                { path: `${ROOT}/en_US/plans`, title: 'plans' },
                { path: `${ROOT}/en_US/all-apps`, title: 'All apps' },
                { path: '/content/dam/mas/promotions/black-friday', title: 'Black Friday' },
            ];
            fragmentsByPath[`${ROOT}/en_US/all-apps`] = {
                id: 'all-apps-id',
                title: 'All apps',
                model: { path: COLLECTION_MODEL_PATH },
            };
            fragmentsByPath['/content/dam/mas/promotions/black-friday'] = {
                id: 'bf-id',
                title: 'Black Friday',
                model: { path: PROMOTION_MODEL_PATH },
            };

            const impact = await load();

            expect(fragments.getByPath.args.map(([path]) => path)).to.have.members([
                `${ROOT}/en_US/all-apps`,
                '/content/dam/mas/promotions/black-friday',
            ]);
            for (const [, options] of fragments.getByPath.args) {
                expect(options.references).to.equal('none');
                expect(options.signal).to.be.instanceOf(AbortSignal);
            }
            expect(bucket(impact, 'collections').rows.map((row) => row.title)).to.deep.equal(['plans', 'All apps']);
            expect(bucket(impact, 'collections').rows[1].link).to.include('all-apps-id');
            expect(bucket(impact, 'promoProjects').rows[0].link).to.include('promotionId=bf-id');
        });

        it('resolves each duplicate POST-only parent path once, including unresolved parents', async () => {
            const plans = collection('en_US', 'plans');
            const unresolved = { path: `${ROOT}/en_US/unresolved-collection`, title: 'Unresolved' };
            parentReferences = [plans, plans, unresolved, unresolved];
            fragmentsByPath[plans.path] = plans;

            const impact = await load();

            expect(fragments.getByPath.args.map(([path]) => path)).to.have.members([plans.path, unresolved.path]);
            expect(bucket(impact, 'collections').rows).to.have.lengthOf(1);
            expect(bucket(impact, 'other').rows[0]).to.include({ title: 'Unresolved', link: null });
            expect(impact.failedTargets).to.deep.equal([]);
        });

        it('lists a parent that cannot be resolved without a link, classifying a project by its folder', async () => {
            const bulkPublishPath = `${ROOT}/bulk-publish-projects/holiday-push`;
            const promotionPath = '/content/dam/mas/promotions/black-friday';
            parentReferences = [
                { path: `${ROOT}/translations/spring-launch`, title: 'Spring launch' },
                { path: bulkPublishPath, title: 'Holiday push' },
                { path: promotionPath, title: 'Black Friday' },
                { path: `${ROOT}/en_US/unresolved-collection`, title: 'Unresolved' },
            ];

            const impact = await load();

            expect(bucket(impact, 'localizationProjects').rows).to.deep.equal([
                { title: 'Spring launch', path: `${ROOT}/translations/spring-launch`, link: null, via: [] },
            ]);
            expect(bucket(impact, 'bulkPublishProjects').rows).to.deep.equal([
                { title: 'Holiday push', path: bulkPublishPath, link: null, via: [] },
            ]);
            expect(bucket(impact, 'promoProjects').rows).to.deep.equal([
                { title: 'Black Friday', path: promotionPath, link: null, via: [] },
            ]);
            expect(bucket(impact, 'other').rows[0]).to.include({ title: 'Unresolved', link: null });
        });

        it('tries at most one fallback sibling and reports the card as unchecked when a parent group fails', async () => {
            parentReferences = ['en_US', 'en_CA', 'en_IE', 'fr_FR'].map((locale) => ({
                path: `${ROOT}/${locale}/plans`,
                title: 'plans',
            }));
            fragments.getByPath = sandbox.stub().rejects(Object.assign(new Error('Server error'), { status: 500 }));

            const impact = await load();

            expect(fragments.getByPath.callCount).to.equal(2);
            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
            expect(bucket(impact, 'other').rows).to.have.lengthOf(4);
        });

        it('keeps the title of a parent the POST finds when a variation lookup listed it first without one', async () => {
            const projectPath = `${ROOT}/translations/spring-launch`;
            parentReferences = [{ path: projectPath, title: 'Spring launch' }];
            const variationChecked = Promise.withResolvers();
            fragments.getReferencedByFragmentId = sandbox
                .stub()
                .callsFake(async (id) => ({ items: id === 'ca-id' ? [{ path: projectPath, id: 'spring-id' }] : [] }));
            fragments.getReferencedBy = sandbox.stub().callsFake(async (path) => {
                await variationChecked.promise;
                return { path, parentReferences };
            });

            const impact = await load([EN_CA_PATH], {
                onProgress: ({ checked }) => {
                    if (checked) variationChecked.resolve();
                },
            });

            expect(bucket(impact, 'localizationProjects').rows[0]).to.include({ title: 'Spring launch', path: projectPath });
        });

        it('keeps the parents the POST finds when the GET fails, reporting the card as unchecked', async () => {
            const plans = collection('en_US', 'plans');
            byId['card-id'] = new Error('500');
            parentReferences = [{ path: plans.path, title: 'plans' }];
            fragmentsByPath[plans.path] = plans;

            const impact = await load();

            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
            expect(bucket(impact, 'collections').rows[0].link).to.include('plans-en_US');
        });

        it('takes the id and model of a parent it could not resolve from a later variation lookup', async () => {
            const allApps = collection('en_US', 'all-apps');
            parentReferences = [{ path: allApps.path, title: 'All apps' }];
            const cardChecked = Promise.withResolvers();
            fragments.getReferencedByFragmentId = sandbox.stub().callsFake(async (id) => {
                if (id !== 'ca-id') return { items: [] };
                await cardChecked.promise;
                return { items: [allApps] };
            });

            const impact = await load([EN_CA_PATH], {
                onProgress: ({ checked }) => {
                    if (checked) cardChecked.resolve();
                },
            });

            expect(bucket(impact, 'other')).to.be.undefined;
            expect(bucket(impact, 'collections').rows[0].link).to.include('all-apps-en_US');
        });

        it('keeps the title and folder model of a parent when a later variation lookup only adds its id', async () => {
            const projectPath = `${ROOT}/translations/spring-launch`;
            parentReferences = [{ path: projectPath, title: 'Spring launch' }];
            const cardChecked = Promise.withResolvers();
            fragments.getReferencedByFragmentId = sandbox.stub().callsFake(async (id) => {
                if (id !== 'ca-id') return { items: [] };
                await cardChecked.promise;
                return { items: [{ path: projectPath, id: 'spring-id' }] };
            });

            const impact = await load([EN_CA_PATH], {
                onProgress: ({ checked }) => {
                    if (checked) cardChecked.resolve();
                },
            });

            expect(bucket(impact, 'localizationProjects').rows[0]).to.include({ title: 'Spring launch', path: projectPath });
        });

        it('reports the card as unchecked when a POST-only project fails to resolve, keeping its folder model', async () => {
            const promotionPath = '/content/dam/mas/promotions/black-friday';
            parentReferences = [{ path: promotionPath, title: 'Black Friday' }];
            fragments.getByPath = sandbox.stub().rejects(Object.assign(new Error('Server error'), { status: 500 }));

            const impact = await load();

            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
            expect(bucket(impact, 'promoProjects').rows[0]).to.include({ title: 'Black Friday', link: null });
        });

        it('links a compare chart to its editor when a variation lookup listed it first without fields', async () => {
            const chart = collection('en_US', 'chart');
            parentReferences = [{ path: chart.path, title: chart.title }];
            fragmentsByPath[chart.path] = { ...chart, fields: [{ name: 'compareChart', values: ['<table></table>'] }] };
            const variationChecked = Promise.withResolvers();
            fragments.getReferencedByFragmentId = sandbox
                .stub()
                .callsFake(async (id) => ({ items: id === 'ca-id' ? [chart] : [] }));
            fragments.getReferencedBy = sandbox.stub().callsFake(async (path) => {
                await variationChecked.promise;
                return { path, parentReferences };
            });

            const impact = await load([EN_CA_PATH], {
                onProgress: ({ checked }) => {
                    if (checked) variationChecked.resolve();
                },
            });

            expect(bucket(impact, 'collections').rows[0].link).to.include('content-type=mas-compare-chart');
        });

        it('resolves POST-only parents without waiting for a pending parent path, dropping the parent once known', async () => {
            const plans = collection('en_US', 'plans');
            const parentCardPath = `${ROOT}/en_US/parent-card`;
            parentReferences = [
                { path: plans.path, title: 'plans' },
                { path: parentCardPath, title: 'parent-card' },
            ];
            fragmentsByPath[plans.path] = plans;
            const parentPath = Promise.withResolvers();

            const loading = load([], { parentPath: parentPath.promise });
            await waitUntil(() => fragments.getByPath.calledWith(plans.path), 'POST resolution waited for the parent path');
            parentPath.resolve(parentCardPath);
            const impact = await loading;

            expect(impact.buckets.map((b) => b.key)).to.deep.equal(['collections']);
            expect(bucket(impact, 'collections').rows.map((row) => row.title)).to.deep.equal(['plans']);
        });

        it('drops a POST-only parent from another surface without resolving it', async () => {
            parentReferences = [{ path: '/content/dam/mas/nala/en_US/plans', title: 'plans' }];

            const impact = await load();

            expect(fragments.getByPath.called).to.be.false;
            expect(impact.buckets).to.deep.equal([]);
        });

        it('drops deleted targets, the parent of a deleted variation and locale variations without resolving them', async () => {
            const parentPath = `${ROOT}/en_US/parent-card`;
            parentReferences = [
                { path: EN_CA_PATH, title: 'my-card' },
                { path: parentPath, title: 'parent-card' },
                { path: `${ROOT}/fr_FR/my-card`, title: 'my-card' },
            ];

            const impact = await load([EN_CA_PATH], { parentPath });

            expect(fragments.getByPath.called).to.be.false;
            expect(impact.buckets).to.deep.equal([]);
        });

        it('runs for the card only, never for its variations', async () => {
            await load([EN_CA_PATH, EN_IE_PATH]);

            expect(fragments.getReferencedBy.calledOnceWith(CARD_PATH)).to.be.true;
        });

        it('reports the card as unchecked when the POST fails, keeping what the GET found', async () => {
            byId['card-id'] = [collection('en_US', 'plans')];
            parentReferences = new Error('500');

            const impact = await load();

            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
            expect(bucket(impact, 'collections').rows).to.have.lengthOf(1);
        });
    });

    it('reports a failed variation lookup without discarding the other results', async () => {
        byId['card-id'] = [collection('en_US', 'plans')];
        byId['ca-id'] = new Error('500');

        const impact = await load([EN_CA_PATH]);

        expect(impact.failedTargets).to.deep.equal([EN_CA_PATH]);
        expect(impact.checked).to.equal(2);
        expect(bucket(impact, 'collections').rows).to.have.lengthOf(1);
    });

    it('reports a variation it cannot resolve to an id as unchecked', async () => {
        const missingPath = `${ROOT}/en_NZ/my-card`;

        const impact = await load([missingPath]);

        expect(impact.failedTargets).to.deep.equal([missingPath]);
    });

    it('leaves no unhandled rejection for an unresolvable variation when live pages are skipped', async () => {
        const missingPath = `${ROOT}/en_NZ/my-card`;
        const unhandled = [];
        const onUnhandled = (event) => {
            event.preventDefault();
            unhandled.push(event.reason);
        };
        window.addEventListener('unhandledrejection', onUnhandled);
        try {
            const impact = await load([missingPath], { fetchUsage: null });
            await new Promise((resolve) => setTimeout(resolve));

            expect(impact.failedTargets).to.deep.equal([missingPath]);
            expect(unhandled).to.deep.equal([]);
        } finally {
            window.removeEventListener('unhandledrejection', onUnhandled);
        }
    });

    it('retries only failed variations and retains successful references and live-page data', async () => {
        byId['card-id'] = [collection('en_US', 'plans')];
        byId['ca-id'] = new Error('500');
        const fetchUsage = sandbox.stub().resolves({
            available: true,
            items: {
                'card-id': { available: true, pages: [] },
                'ca-id': { available: true, pages: [] },
                'ie-id': { available: true, pages: [] },
            },
        });
        const previousImpact = await load([EN_CA_PATH, EN_IE_PATH], { fetchUsage });
        clearReferencesCache();
        fragments.getReferencedByFragmentId.resetHistory();
        fragments.getReferencedBy.resetHistory();
        fragments.getByPath.resetHistory();
        fetchUsage.resetHistory();
        byId['ca-id'] = [collection('en_CA', 'other-plans')];

        const impact = await load([EN_CA_PATH, EN_IE_PATH], { previousImpact, fetchUsage });

        expect(fragments.getReferencedByFragmentId.args.map(([id]) => id)).to.deep.equal(['ca-id']);
        expect(fragments.getReferencedBy.called).to.be.false;
        expect(fragments.getByPath.called).to.be.false;
        expect(fetchUsage.called).to.be.false;
        expect(impact.usage).to.equal(previousImpact.usage);
        expect(bucket(impact, 'collections').rows.map(({ title }) => title)).to.have.members(['plans', 'other-plans']);
        expect(impact.failedTargets).to.deep.equal([]);
        expect(impact).to.include({ checked: 3, total: 3 });
    });

    it('requests live pages again on retry for a variation that resolves only then', async () => {
        const fetchUsage = sandbox.stub().callsFake(async (ids) => ({
            available: true,
            items: Object.fromEntries(
                ids.map((id) => [
                    id,
                    {
                        available: true,
                        pages: [{ url: `https://www.adobe.com/${id}`, locale: 'en_US', requests: 1, countries: [] }],
                    },
                ]),
            ),
        }));
        fragmentsByPath = {};
        const previousImpact = await load([EN_IE_PATH], { fetchUsage });
        fragmentsByPath = { [EN_IE_PATH]: { id: 'ie-id' } };
        fetchUsage.resetHistory();

        const impact = await load([EN_IE_PATH], { previousImpact, fetchUsage });

        expect(previousImpact.usage.incomplete).to.be.true;
        expect(fetchUsage.args.map(([ids]) => ids)).to.deep.equal([['card-id'], ['ie-id']]);
        expect(impact.usage.incomplete).to.be.false;
        expect(impact.usage.pages.map(({ url }) => url)).to.have.members([
            'https://www.adobe.com/card-id',
            'https://www.adobe.com/ie-id',
        ]);
    });

    it('keeps partial reference results and permits another retry when a reference check fails again', async () => {
        byId['card-id'] = [collection('en_US', 'plans')];
        parentReferences = new Error('500');
        const first = await load();
        clearReferencesCache();
        byId['card-id'] = new Error('500');
        const second = await load([], { previousImpact: first });

        expect(second.failedTargets).to.deep.equal([CARD_PATH]);
        expect(bucket(second, 'collections').rows.map(({ title }) => title)).to.deep.equal(['plans']);

        byId['card-id'] = [collection('en_US', 'updated-plans')];
        parentReferences = [];
        const third = await load([], { previousImpact: second });

        expect(third.failedTargets).to.deep.equal([]);
        expect(bucket(third, 'collections').rows.map(({ title }) => title)).to.deep.equal(['updated-plans']);
    });

    it('retries the card without repeating its POST or resolving the parents already resolved', async () => {
        const plans = collection('en_US', 'plans');
        const allApps = collection('en_US', 'all-apps');
        parentReferences = [
            { path: plans.path, title: 'plans' },
            { path: allApps.path, title: 'all-apps' },
        ];
        fragmentsByPath[plans.path] = plans;
        fragments.getByPath.callsFake(async (path) => {
            if (path === allApps.path) throw Object.assign(new Error('Server error'), { status: 500 });
            return fragmentsByPath[path];
        });
        const previousImpact = await load();
        clearReferencesCache();
        fragments.getReferencedBy.resetHistory();
        fragments.getByPath.resetHistory();
        fragments.getByPath.callsFake(async (path) => (path === allApps.path ? allApps : fragmentsByPath[path]));

        const impact = await load([], { previousImpact });

        expect(previousImpact.failedTargets).to.deep.equal([CARD_PATH]);
        expect(fragments.getReferencedBy.called).to.be.false;
        expect(fragments.getByPath.args.map(([path]) => path)).to.deep.equal([allApps.path]);
        expect(impact.failedTargets).to.deep.equal([]);
        expect(bucket(impact, 'collections').rows.map(({ title }) => title)).to.have.members(['plans', 'all-apps']);
    });

    it('retries resolving a failed variation without repeating successful variation resolution', async () => {
        const missingPath = `${ROOT}/en_NZ/my-card`;
        const previousImpact = await load([missingPath, EN_IE_PATH]);
        fragmentsByPath[missingPath] = { id: 'nz-id' };
        fragments.getByPath.resetHistory();

        const impact = await load([missingPath, EN_IE_PATH], { previousImpact });

        expect(fragments.getByPath.args.map(([path]) => path)).to.deep.equal([missingPath]);
        expect(impact.failedTargets).to.deep.equal([]);
        expect(impact.variationsByPath.get(missingPath).id).to.equal('nz-id');
    });

    describe('request deadlines', () => {
        let clock;

        beforeEach(() => {
            clock = sandbox.useFakeTimers();
            sandbox.stub(AbortSignal, 'timeout').callsFake((timeoutMs) => {
                const controller = new AbortController();
                setTimeout(() => controller.abort(new DOMException('The signal timed out', 'TimeoutError')), timeoutMs);
                return controller.signal;
            });
        });

        it('reports a lookup that does not answer in time as unchecked', async () => {
            fragments.getReferencedByFragmentId = sandbox
                .stub()
                .callsFake((id) => (id === 'ca-id' ? new Promise(() => {}) : Promise.resolve({ items: [] })));

            const loading = load([EN_CA_PATH], { timeoutMs: 20 });
            await clock.tickAsync(20);
            const impact = await loading;

            expect(impact.failedTargets).to.deep.equal([EN_CA_PATH]);
        });

        it('gives resolving a variation id and looking up its references a deadline each', async () => {
            const answerLate = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 200));
            fragments.getByPath = sandbox.stub().callsFake(() => answerLate({ id: 'ie-id' }));
            fragments.getReferencedByFragmentId = sandbox.stub().callsFake(() => answerLate({ items: [] }));

            const loading = load([EN_IE_PATH], { timeoutMs: 300 });
            await clock.tickAsync(400);
            const impact = await loading;

            expect(impact.failedTargets).to.deep.equal([]);
        });

        it('stops resolving a parent group once a sibling lookup times out, reporting the card as unchecked', async () => {
            parentReferences = ['en_US', 'en_CA', 'en_IE'].map((locale) => ({
                path: `${ROOT}/${locale}/plans`,
                title: 'plans',
            }));
            fragments.getByPath = sandbox.stub().returns(new Promise(() => {}));

            const loading = load([], { timeoutMs: 20 });
            await clock.tickAsync(20);
            const impact = await loading;

            expect(fragments.getByPath.callCount).to.equal(1);
            expect(bucket(impact, 'other').rows).to.have.lengthOf(3);
            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
        });

        it('reports every target still pending when the whole load runs out of time as unchecked', async () => {
            let page = 0;
            fragments.getReferencedByFragmentId = sandbox.stub().callsFake(
                () =>
                    new Promise((resolve) => {
                        page += 1;
                        setTimeout(() => resolve({ items: [], cursor: `page-${page}` }), 80);
                    }),
            );

            const loading = load([EN_CA_PATH, EN_IE_PATH], { timeoutMs: 100, totalTimeoutMs: 150 });
            await clock.tickAsync(150);
            const impact = await loading;

            expect(impact.failedTargets).to.have.members([CARD_PATH, EN_CA_PATH, EN_IE_PATH]);
            expect(impact.checked).to.equal(3);
        });

        it('keeps resolving POST-only parents after the whole load runs out of time', async () => {
            parentReferences = ['plans', 'all-apps', 'photo', 'video', 'design', 'acrobat'].map((name) => ({
                path: `${ROOT}/en_US/${name}`,
                title: name,
            }));
            fragments.getByPath = sandbox
                .stub()
                .callsFake(
                    (path) =>
                        new Promise((resolve) => setTimeout(() => resolve(collection('en_US', path.split('/').pop())), 80)),
                );

            const loading = load([], { timeoutMs: 100, totalTimeoutMs: 150 });
            await clock.tickAsync(200);
            const impact = await loading;

            expect(impact.failedTargets).to.deep.equal([]);
            expect(bucket(impact, 'collections').rows).to.have.lengthOf(6);
        });

        it('stops resolving stalled POST-only parents after the resolution timeout, keeping them as unverified', async () => {
            parentReferences = ['plans', 'all-apps', 'photo', 'video', 'design', 'acrobat', 'stock', 'express'].map((name) => ({
                path: `${ROOT}/en_US/${name}`,
                title: name,
            }));
            fragments.getByPath = sandbox.stub().returns(new Promise(() => {}));
            let settled = false;

            const loading = load([], { timeoutMs: 100, totalTimeoutMs: 50, resolutionTimeoutMs: 150 }).then((impact) => {
                settled = true;
                return impact;
            });
            await clock.tickAsync(150);

            expect(settled).to.equal(true);
            const impact = await loading;
            expect(bucket(impact, 'other').rows).to.have.lengthOf(8);
            expect(bucket(impact, 'other').rows.every(({ availability }) => availability === 'unverified')).to.equal(true);
            expect(impact.failedTargets).to.deep.equal([CARD_PATH]);
        });

        it('bounds every page of a paginated reference lookup with one deadline', async () => {
            fragments.getReferencedByFragmentId = sandbox
                .stub()
                .callsFake(
                    (id, { cursor }) =>
                        new Promise((resolve) =>
                            setTimeout(() => resolve(cursor ? { items: [] } : { items: [], cursor: 'next' }), 100),
                        ),
                );

            const loading = load([], { timeoutMs: 300 });
            await clock.tickAsync(400);
            const impact = await loading;

            expect(fragments.getReferencedByFragmentId.callCount).to.equal(2);
            expect(impact.failedTargets).to.deep.equal([]);
        });
    });

    it("reuses the card's lookup from the details panel instead of repeating it", async () => {
        byId['card-id'] = [collection('en_US', 'plans')];
        const aem = { sites: { cf: { fragments } } };
        await getReferencingItems(aem, fragment);

        const impact = await loadDeleteImpact({ aem }, fragment, [], { abortController: new AbortController() });

        expect(fragments.getReferencedByFragmentId.callCount).to.equal(1);
        expect(bucket(impact, 'collections').rows).to.have.length(1);
    });

    it('stops quietly when cancelled, skipping the remaining targets without reporting them as failed', async () => {
        const variations = ['de_DE', 'fr_FR', 'it_IT', 'es_ES', 'ja_JP', 'ko_KR'].map((locale) => `${ROOT}/${locale}/my-card`);
        const card = { ...fragment, references: variations.map((path) => ({ path, id: `${path}-id` })) };
        const saturated = Promise.withResolvers();
        fragments.getReferencedByFragmentId = sandbox.stub().callsFake(() => {
            if (fragments.getReferencedByFragmentId.callCount === 5) saturated.resolve();
            return new Promise(() => {});
        });
        const abortController = new AbortController();
        const onProgress = sandbox.spy();

        const loading = loadDeleteImpact({ aem: { sites: { cf: { fragments } } } }, card, variations, {
            abortController,
            onProgress,
        });
        await saturated.promise;
        abortController.abort();
        const impact = await loading;

        expect(fragments.getReferencedByFragmentId.callCount).to.equal(5);
        expect(impact.checked).to.equal(0);
        expect(onProgress.args).to.deep.equal([[{ checked: 0, total: variations.length + 1 }]]);
        expect(impact.failedTargets).to.deep.equal([]);
        expect(console.error.called).to.be.false;
    });

    describe('promotion project of a promo variation', () => {
        const promoVariation = { ...fragment, tags: [{ id: 'mas:promotion/black-friday' }] };
        const project = {
            id: 'bf-id',
            title: 'Black Friday',
            path: '/content/dam/mas/promotions/black-friday',
            tags: [{ id: 'mas:promotion/black-friday' }],
        };

        const loadPromoVariation = (loadPromotions) =>
            loadDeleteImpact({ aem: { sites: { cf: { fragments } } }, loadPromotions }, promoVariation, [], {
                abortController: new AbortController(),
            });

        const stubLoadPromotions = () =>
            sandbox.stub().callsFake(async () => {
                Store.promotions.list.data.set([{ get: () => project }]);
                Store.promotions.list.data.setMeta('listFetched', true);
                Store.promotions.list.data.setMeta('fetchedAt', Date.now());
            });

        afterEach(() => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            Store.promotions.list.data.removeMeta('fetchedAt');
        });

        it('lists the promotion project the variation is tagged with', async () => {
            const loadPromotions = stubLoadPromotions();

            const impact = await loadPromoVariation(loadPromotions);

            expect(loadPromotions.calledOnceWith({ rethrow: true })).to.be.true;
            expect(bucket(impact, 'promoProjects').rows[0].link).to.include('promotionId=bf-id');
            expect(impact.promotionLookupFailed).to.be.false;
        });

        it('lists the promotion project of a promo variation deleted with the card', async () => {
            const promoPath = `${ROOT}/en_US/promotions/black-friday/my-card`;
            fragmentsByPath[promoPath] = { id: 'promo-id' };

            const impact = await loadDeleteImpact(
                { aem: { sites: { cf: { fragments } } }, loadPromotions: stubLoadPromotions() },
                fragment,
                [promoPath],
                { abortController: new AbortController() },
            );

            const [row] = bucket(impact, 'promoProjects').rows;
            expect(row.link).to.include('promotionId=bf-id');
            expect(row.via).to.deep.equal([promoPath]);
        });

        it('reports a failed promotion lookup without discarding the references', async () => {
            byId['card-id'] = [collection('en_US', 'plans')];

            const impact = await loadPromoVariation(sandbox.stub().rejects(new Error('500')));

            expect(impact.promotionLookupFailed).to.be.true;
            expect(bucket(impact, 'promoProjects')).to.be.undefined;
            expect(bucket(impact, 'collections').rows).to.have.lengthOf(1);
        });

        it('requests promotions again on retry after a failed promotion lookup', async () => {
            const loadPromotions = sandbox.stub().rejects(new Error('500'));
            const repository = { aem: { sites: { cf: { fragments } } }, loadPromotions };
            const previousImpact = await loadDeleteImpact(repository, promoVariation, [], {
                abortController: new AbortController(),
            });
            loadPromotions.callsFake(stubLoadPromotions());

            const impact = await loadDeleteImpact(repository, promoVariation, [], {
                abortController: new AbortController(),
                previousImpact,
            });

            expect(previousImpact.promotionLookupFailed).to.be.true;
            expect(loadPromotions.calledTwice).to.be.true;
            expect(impact.promotionLookupFailed).to.be.false;
            expect(bucket(impact, 'promoProjects').rows[0].link).to.include('promotionId=bf-id');
        });

        it('awaits revalidation of a stale promotion list before reporting impact', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const refresh = stubLoadPromotions();
            const loadPromotions = sandbox.stub().callsFake(async () => {
                await Promise.resolve();
                await refresh();
            });

            const impact = await loadPromoVariation(loadPromotions);

            expect(loadPromotions.calledOnceWithExactly({ rethrow: true })).to.be.true;
            expect(bucket(impact, 'promoProjects').rows[0].link).to.include('promotionId=bf-id');
            expect(impact.promotionLookupFailed).to.be.false;
        });

        it('reports failed revalidation instead of returning a stale promotion list', async () => {
            Store.promotions.list.data.set([{ get: () => project }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            byId['card-id'] = [collection('en_US', 'plans')];

            const impact = await loadPromoVariation(sandbox.stub().rejects(new Error('500')));

            expect(impact.promotionLookupFailed).to.be.true;
            expect(bucket(impact, 'promoProjects')).to.be.undefined;
            expect(bucket(impact, 'collections').rows).to.have.lengthOf(1);
        });

        it('reports a promotion lookup that does not answer in time as failed', async () => {
            let finishLoading;
            const loadPromotions = sandbox.stub().returns(
                new Promise((resolve) => {
                    finishLoading = resolve;
                }),
            );

            try {
                const impact = await loadDeleteImpact(
                    { aem: { sites: { cf: { fragments } } }, loadPromotions },
                    promoVariation,
                    [],
                    { abortController: new AbortController(), timeoutMs: 20 },
                );

                expect(impact.promotionLookupFailed).to.be.true;
                expect(bucket(impact, 'promoProjects')).to.be.undefined;
            } finally {
                finishLoading();
                await loadPromotions.firstCall.returnValue;
            }
        });

        it('stops quietly when cancelled while loading promotion projects', async () => {
            let finishLoading;
            const loadPromotions = sandbox.stub().returns(
                new Promise((resolve) => {
                    finishLoading = resolve;
                }),
            );
            const abortController = new AbortController();

            try {
                const loading = loadDeleteImpact(
                    { aem: { sites: { cf: { fragments } } }, loadPromotions },
                    promoVariation,
                    [],
                    { abortController },
                );
                await waitUntil(() => loadPromotions.calledOnce);
                expect(loadPromotions.calledOnce).to.be.true;
                abortController.abort();
                const impact = await loading;

                expect(impact.promotionLookupFailed).to.be.false;
                expect(bucket(impact, 'promoProjects')).to.be.undefined;
                expect(impact.failedTargets).to.deep.equal([]);
                expect(console.error.called).to.be.false;
            } finally {
                finishLoading();
                await loadPromotions.firstCall.returnValue;
            }
        });
    });

    describe('live pages', () => {
        const page = (url, requests, region = 'Global', locale = 'en_US') => ({ url, locale, requests, countries: [], region });
        const sentPage = (url, requests, region, locale = 'en_US', requestsByRegion = { [region]: requests }) => ({
            ...page(url, requests, region, locale),
            requestsByRegion,
        });
        const usageOf = (pages, updatedAt = '2026-12-01T10:00:00.000Z') => ({ available: true, updatedAt, pages });

        it('is skipped without an IO backend', async () => {
            const impact = await load([EN_CA_PATH]);

            expect(impact.usage).to.equal(null);
        });

        const usageResponse = (items) => async (ids) => ({
            available: true,
            items: Object.fromEntries(ids.map((id) => [id, items[id] ?? usageOf([])])),
        });

        it('requests the card with the known variation ids, then each variation resolved by path, merging their pages', async () => {
            const fetchUsage = sandbox.stub().callsFake(
                usageResponse({
                    'card-id': usageOf([page('https://www.adobe.com/plans', 10, 'Global')]),
                    'ca-id': usageOf(
                        [sentPage('https://www.adobe.com/plans', 30, 'LATAM/Americas'), page('https://www.adobe.com/ca', 5)],
                        '2026-12-01T11:00:00.000Z',
                    ),
                    'ie-id': usageOf([sentPage('https://www.adobe.com/ie', 7, 'EMEA', 'en_IE')]),
                }),
            );

            const impact = await load([EN_CA_PATH, EN_IE_PATH], { fetchUsage });

            expect(fetchUsage.args.map(([ids]) => ids)).to.have.deep.members([['card-id', 'ca-id'], ['ie-id']]);
            expect(impact.usage).to.deep.equal({
                available: true,
                incomplete: false,
                updatedAt: '2026-12-01T11:00:00.000Z',
                pages: [
                    { ...page('https://www.adobe.com/plans', 40, 'Global'), via: [] },
                    { ...page('https://www.adobe.com/ie', 7, 'EMEA', 'en_IE'), via: [EN_IE_PATH] },
                    { ...page('https://www.adobe.com/ca', 5), via: [EN_CA_PATH] },
                ],
            });
        });

        it('reports live pages as incomplete when a variation cannot be resolved to an id', async () => {
            const fetchUsage = sandbox
                .stub()
                .callsFake(usageResponse({ 'card-id': usageOf([page('https://www.adobe.com/a', 2)]) }));
            fragmentsByPath = {};

            const impact = await load([EN_IE_PATH], { fetchUsage });

            expect(fetchUsage.args.map(([ids]) => ids)).to.deep.equal([['card-id']]);
            expect(impact.usage).to.include({ available: true, incomplete: true });
            expect(impact.usage.pages).to.have.lengthOf(1);
        });

        it('reports live pages as incomplete when a variation request fails', async () => {
            const fetchUsage = sandbox
                .stub()
                .callsFake(async (ids) => (ids.includes('ie-id') ? { available: false } : usageResponse({})(ids)));

            const impact = await load([EN_IE_PATH], { fetchUsage });

            expect(impact.usage).to.include({ available: true, incomplete: true });
        });

        it('keeps the pages of the other ids when one id in a batch comes back unavailable', async () => {
            const fetchUsage = sandbox.stub().callsFake(
                usageResponse({
                    'card-id': usageOf([page('https://www.adobe.com/plans', 10)]),
                    'ca-id': { available: false, reason: 'server' },
                }),
            );

            const impact = await load([EN_CA_PATH], { fetchUsage });

            expect(impact.usage).to.include({ available: true, incomplete: true });
            expect(impact.usage.pages.map(({ url }) => url)).to.deep.equal(['https://www.adobe.com/plans']);
        });

        it('requests the known ids without waiting for a variation to resolve by path', async () => {
            const resolving = Promise.withResolvers();
            fragments.getByPath.callsFake(async () => {
                await resolving.promise;
                return { id: 'ie-id' };
            });
            const fetchUsage = sandbox.stub().callsFake(usageResponse({}));

            const loading = load([EN_IE_PATH], { fetchUsage });
            await waitUntil(() => fetchUsage.called, 'live pages waited for the variation to resolve');
            resolving.resolve();
            const impact = await loading;

            expect(fetchUsage.args.map(([ids]) => ids)).to.deep.equal([['card-id'], ['ie-id']]);
            expect(impact.usage.incomplete).to.be.false;
        });

        it('reports unavailable usage without failing a target', async () => {
            const fetchUsage = sandbox.stub().resolves({ available: false });

            const impact = await load([], { fetchUsage });

            expect(impact.usage).to.deep.equal({ available: false });
            expect(impact.failedTargets).to.deep.equal([]);
        });

        it('reports a usage lookup that does not answer in time as unavailable', async () => {
            const fetchUsage = sandbox.stub().returns(new Promise(() => {}));

            const impact = await load([], { fetchUsage, timeoutMs: 20 });

            expect(impact.usage).to.deep.equal({ available: false, reason: 'timeout' });
        });

        it('reports why the live page request failed', async () => {
            const fetchUsage = sandbox.stub().resolves({ available: false, reason: 'auth' });

            const impact = await load([EN_CA_PATH], { fetchUsage });

            expect(impact.usage).to.deep.equal({ available: false, reason: 'auth' });
        });

        it('requests live pages without waiting for the reference lookups', async () => {
            let answerUsage;
            const usageRequested = new Promise((resolve) => {
                answerUsage = resolve;
            });
            fragments.getReferencedByFragmentId.callsFake(async () => {
                await usageRequested;
                return { items: [] };
            });
            const fetchUsage = sandbox.stub().callsFake(async (ids) => {
                answerUsage();
                return usageResponse({})(ids);
            });

            const impact = await load([EN_CA_PATH, EN_IE_PATH], { fetchUsage, timeoutMs: 200 });

            expect(fetchUsage.args.flatMap(([ids]) => ids)).to.have.members(['card-id', 'ca-id', 'ie-id']);
            expect(impact.failedTargets).to.deep.equal([]);
        });

        it('requests live pages without queuing behind the AEM request limit', async () => {
            const variations = ['de_DE', 'fr_FR', 'it_IT', 'es_ES', 'ja_JP', 'ko_KR'].map(
                (locale) => `${ROOT}/${locale}/my-card`,
            );
            const card = { ...fragment, references: variations.map((path) => ({ path, id: `${path}-id` })) };
            const held = Promise.withResolvers();
            fragments.getReferencedByFragmentId.callsFake(async () => {
                await held.promise;
                return { items: [] };
            });
            const fetchUsage = sandbox.stub().resolves({ available: false });

            const loading = loadDeleteImpact({ aem: { sites: { cf: { fragments } } } }, card, variations, {
                abortController: new AbortController(),
                fetchUsage,
            });
            await waitUntil(() => fetchUsage.called, 'live pages waited for a free AEM request slot');
            held.resolve();
            const impact = await loading;

            expect(fetchUsage.firstCall.args[0]).to.have.length(variations.length + 1);
            expect(impact.failedTargets).to.deep.equal([]);
        });

        const loadWithKnownVariations = (count, options) => {
            const variations = Array.from({ length: count }, (_, index) => `${ROOT}/en_US/variation-${index}`);
            const card = { ...fragment, references: variations.map((path, index) => ({ path, id: `v${index}-id` })) };
            return loadDeleteImpact({ aem: { sites: { cf: { fragments } } } }, card, variations, {
                abortController: new AbortController(),
                ...options,
            });
        };

        it('keeps the live pages of the answered batches when another batch fails', async () => {
            const fetchUsage = sandbox
                .stub()
                .callsFake(async (ids) =>
                    ids.includes('v10-id')
                        ? { available: false }
                        : usageResponse({ 'card-id': usageOf([page('https://www.adobe.com/a', 2)]) })(ids),
                );

            const impact = await loadWithKnownVariations(11, { fetchUsage });

            expect(fetchUsage.args.map(([ids]) => ids.length)).to.deep.equal([10, 2]);
            expect(impact.usage).to.include({ available: true, incomplete: true });
            expect(impact.usage.pages).to.have.lengthOf(1);
        });

        it('starts the live page timeout of a queued batch when it is sent', async () => {
            const fetchUsage = sandbox.stub().callsFake(async (ids) => {
                await new Promise((resolve) => setTimeout(resolve, 60));
                return usageResponse({})(ids);
            });

            const impact = await loadWithKnownVariations(50, { fetchUsage, timeoutMs: 100 });

            expect(fetchUsage.callCount).to.equal(6);
            expect(impact.usage).to.include({ available: true, incomplete: false });
        });

        it('aborts the live page request when cancelled, without reporting it unavailable', async () => {
            const abortController = new AbortController();
            const fetchUsage = sandbox.stub().returns(new Promise(() => {}));

            const loading = load([EN_CA_PATH], { abortController, fetchUsage });
            await waitUntil(() => fetchUsage.called);
            abortController.abort();
            const impact = await loading;

            expect(fetchUsage.firstCall.args[1].signal.aborted).to.be.true;
            expect(impact.usage).to.equal(null);
            expect(console.error.called).to.be.false;
        });

        it('lists a page requested through several variations once, via each of them', () => {
            const { pages } = mergeUsagePages([
                { path: EN_CA_PATH, usage: usageOf([page('https://www.adobe.com/a', 2)]) },
                { path: EN_IE_PATH, usage: usageOf([page('https://www.adobe.com/a', 3)]) },
                { path: null, usage: usageOf([page('https://www.adobe.com/a', 1, 'Global', 'fr_FR')]) },
            ]);

            expect(pages).to.deep.equal([
                { ...page('https://www.adobe.com/a', 5), via: [EN_CA_PATH, EN_IE_PATH] },
                { ...page('https://www.adobe.com/a', 1, 'Global', 'fr_FR'), via: [] },
            ]);
        });

        it('merges duplicate direct page entries without labeling them as variations', () => {
            const { pages } = mergeUsagePages([
                {
                    path: null,
                    usage: usageOf([page('https://www.adobe.com/a', 2), page('https://www.adobe.com/a', 3)]),
                },
            ]);

            expect(pages).to.deep.equal([{ ...page('https://www.adobe.com/a', 5), via: [] }]);
        });

        it('lists via in path order whatever order the targets arrive in', () => {
            const { pages } = mergeUsagePages([
                { path: EN_IE_PATH, usage: usageOf([page('https://www.adobe.com/a', 3)]) },
                { path: EN_CA_PATH, usage: usageOf([page('https://www.adobe.com/a', 3)]) },
            ]);

            expect(pages[0].via).to.deep.equal([EN_CA_PATH, EN_IE_PATH]);
        });

        it('files a merged page under Global when no region dominates its summed requests', () => {
            const { pages } = mergeUsagePages([
                { path: EN_CA_PATH, usage: usageOf([sentPage('https://www.adobe.com/a', 30, 'EMEA')]) },
                { path: EN_IE_PATH, usage: usageOf([sentPage('https://www.adobe.com/a', 25, 'APAC')]) },
            ]);

            expect(pages[0]).to.include({ requests: 55, region: 'Global' });
        });

        it('keeps the region of a merged page that every target files under it', () => {
            const { pages } = mergeUsagePages([
                { path: EN_CA_PATH, usage: usageOf([sentPage('https://www.adobe.com/a', 30, 'EMEA')]) },
                { path: EN_IE_PATH, usage: usageOf([sentPage('https://www.adobe.com/a', 25, 'EMEA')]) },
            ]);

            expect(pages[0]).to.include({ requests: 55, region: 'EMEA' });
        });

        it('counts the regional requests of a target filed under Global toward the merged region', () => {
            const { pages } = mergeUsagePages([
                {
                    path: EN_CA_PATH,
                    usage: usageOf([sentPage('https://www.adobe.com/a', 50, 'Global', 'en_US', { EMEA: 35, APAC: 15 })]),
                },
                { path: EN_IE_PATH, usage: usageOf([sentPage('https://www.adobe.com/a', 50, 'EMEA')]) },
            ]);

            expect(pages[0]).to.include({ requests: 100, region: 'EMEA' });
        });

        it('does not credit a borderline regional target with its requests from other regions', () => {
            const { pages } = mergeUsagePages([
                {
                    path: EN_CA_PATH,
                    usage: usageOf([sentPage('https://www.adobe.com/a', 100, 'EMEA', 'en_US', { EMEA: 80, APAC: 20 })]),
                },
                {
                    path: EN_IE_PATH,
                    usage: usageOf([sentPage('https://www.adobe.com/a', 20, 'Global', 'en_US', { APAC: 20 })]),
                },
            ]);

            expect(pages[0]).to.include({ requests: 120, region: 'Global' });
        });

        it('lists the countries of every target a merged page was requested through', () => {
            const { pages } = mergeUsagePages([
                {
                    path: EN_CA_PATH,
                    usage: usageOf([
                        { ...page('https://www.adobe.com/a', 5), countries: ['us'], requestsByCountry: { US: 5 } },
                    ]),
                },
                {
                    path: EN_IE_PATH,
                    usage: usageOf([
                        { ...page('https://www.adobe.com/a', 9), countries: ['de'], requestsByCountry: { DE: 9 } },
                    ]),
                },
            ]);

            expect(pages[0].countries).to.deep.equal(['de', 'us']);
        });
    });

    it('reports progress as each target is checked', async () => {
        const onProgress = sandbox.spy();

        await load([EN_CA_PATH, EN_IE_PATH], { onProgress });

        expect(onProgress.args.map(([progress]) => progress)).to.deep.equal([
            { checked: 0, total: 3 },
            { checked: 1, total: 3 },
            { checked: 2, total: 3 },
            { checked: 3, total: 3 },
        ]);
    });
});

describe('withDeadline', () => {
    it('rejects without starting work when the caller already aborted', async () => {
        const abortController = new AbortController();
        abortController.abort(new Error('cancelled'));
        const work = sinon.stub().resolves('done');
        const error = await withDeadline(abortController, 1000, work).catch((e) => e);
        expect(error.message).to.equal('cancelled');
        expect(work.called).to.be.false;
    });

    it('aborts the inner signal and rejects when the timeout fires', async () => {
        let inner;
        const work = (controller) => {
            inner = controller;
            return new Promise(() => {});
        };
        const error = await withDeadline(new AbortController(), 10, work).catch((e) => e);
        expect(error.name).to.equal('TimeoutError');
        expect(inner.signal.aborted).to.be.true;
        expect(inner.signal.reason).to.equal(error);
    });
});
