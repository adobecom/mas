import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import Store from '../../src/store.js';
import { Promotion } from '../../src/aem/promotion.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import {
    applyPromotionsListRefresh,
    assertPromoVariationGeoTagsValid,
    beginPromotionsListRefresh,
    buildPromoVariationParentRefreshCallback,
    clearPersistedPromotionsLists,
    createPromoVariation,
    duplicatePromotionProject,
    getProjectGeosForTag,
    getPromotionProjectsForProbe,
    getPublishedAttachedPromoVariations,
    getUnpublishedAttachedPromoVariations,
    hydratePromotionsList,
    markPromotionsListFetched,
    mergePromoReferencesIntoFragmentData,
    probePromoVariationsForFragment,
    PROMOTIONS_LIST_MAX_AGE,
    removePromotionFromList,
    resolveDefaultFragmentForPromoVariation,
    probePromoVariationSiblings,
    resolvePromoVariationSource,
    upsertPromotionInList,
} from '../../src/promotions/promotions-repository.js';
import { makeSearchStub as makeSharedSearchStub } from '../helpers/aem-tag-fetch.js';

describe('promotions-repository', () => {
    let sandbox;

    const makeSearchStub = (itemsByFolder = {}) => makeSharedSearchStub(sandbox, itemsByFolder);

    beforeEach(() => {
        sandbox = sinon.createSandbox();
    });

    afterEach(() => {
        sandbox.restore();
        Store.promotions.list.data.set([]);
        Store.promotions.list.data.removeMeta('listFetched');
        Store.promotions.list.loading.set(true);
    });

    describe('resolvePromoVariationSource', () => {
        it('resolves the default card for a plain promo copy', async () => {
            const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                        },
                    },
                },
            };
            const fragment = { id: 'var-1', path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card' };

            const source = await resolvePromoVariationSource(aem, fragment, 'mas:promotion/black-friday', []);

            expect(source.path).to.equal(defaultPath);
        });

        it('resolves the grouped variation for a promo copy under /pzn/', async () => {
            const groupedPath = '/content/dam/mas/sandbox/en_US/my-card/pzn/edu';
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getByPath: sandbox.stub().withArgs(groupedPath).resolves({ id: 'grouped-1', path: groupedPath }),
                        },
                    },
                },
            };
            const fragment = { id: 'var-g', path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card/pzn/edu' };

            const source = await resolvePromoVariationSource(aem, fragment, 'mas:promotion/black-friday', []);

            expect(source.path).to.equal(groupedPath);
        });
    });

    describe('probePromoVariationSiblings', () => {
        it('keeps only the geo tags of a promo copy of a grouped variation', async () => {
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const groupedPath = '/content/dam/mas/sandbox/en_US/my-card/pzn/edu';
            const promoPath = `${promoFolder}/my-card/pzn/edu`;
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search: makeSearchStub({
                                [promoFolder]: [
                                    { id: 'var-g', path: promoPath, fields: [] },
                                    {
                                        id: 'sibling-g',
                                        path: `${promoPath}-2`,
                                        fields: [{ name: 'pznTags', values: ['mas:pzn/pzn-edu', 'mas:pzn/country/fr'] }],
                                    },
                                ],
                            }),
                        },
                    },
                },
            };
            const source = { id: 'grouped-1', path: groupedPath, fields: [{ name: 'pznTags', values: ['mas:pzn/pzn-edu'] }] };

            const siblings = await probePromoVariationSiblings(aem, { id: 'var-g' }, source, 'mas:promotion/black-friday');

            expect(siblings.map(({ id, pznTags }) => ({ id, pznTags }))).to.deep.equal([
                { id: 'sibling-g', pznTags: ['mas:pzn/country/fr'] },
            ]);
        });
    });

    describe('getPromotionProjectsForProbe', () => {
        it('shares the initial load between concurrent callers instead of superseding the request', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            let completeLoad;
            const loadPromotions = sandbox.stub().returns(
                new Promise((resolve) => {
                    completeLoad = resolve;
                }),
            );
            const first = getPromotionProjectsForProbe(loadPromotions);
            const second = getPromotionProjectsForProbe(loadPromotions);
            const project = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };
            Store.promotions.list.data.set([{ get: () => project }]);
            completeLoad();

            expect(await Promise.all([first, second])).to.deep.equal([[project], [project]]);
            expect(loadPromotions.calledOnce).to.be.true;
        });

        it('loads promotions when list was never fetched', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            const loadPromotions = sandbox.stub().callsFake(async () => {
                Store.promotions.list.data.set([
                    {
                        get: () => ({
                            id: 'promo-1',
                            tags: [{ id: 'mas:promotion/black-friday' }],
                        }),
                    },
                ]);
                Store.promotions.list.data.setMeta('listFetched', true);
            });

            const projects = await getPromotionProjectsForProbe(loadPromotions);

            expect(loadPromotions.calledOnce).to.be.true;
            expect(projects).to.have.lengthOf(1);
        });

        it('supports a synchronous loader that populates the promotion store', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            const project = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };

            const projects = await getPromotionProjectsForProbe(() => {
                Store.promotions.list.data.set([{ get: () => project }]);
            });

            expect(projects).to.deep.equal([project]);
        });

        it('allows another load after the initial request rejects', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            const error = new Error('Promotions unavailable');
            const loadPromotions = sandbox.stub().rejects(error);
            let failure;
            try {
                await getPromotionProjectsForProbe(loadPromotions);
            } catch (caught) {
                failure = caught;
            }
            expect(failure).to.equal(error);
            const project = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };
            loadPromotions.callsFake(async () => {
                Store.promotions.list.data.set([{ get: () => project }]);
            });

            expect(await getPromotionProjectsForProbe(loadPromotions)).to.deep.equal([project]);
        });

        it('does not load when promotions list was already fetched empty', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.setMeta('listFetched', true);
            const loadPromotions = sandbox.stub().resolves();

            const projects = await getPromotionProjectsForProbe(loadPromotions);

            expect(loadPromotions.called).to.be.false;
            expect(projects).to.deep.equal([]);
        });

        it('serves a stale list right away and revalidates it in the background', async () => {
            const project = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };
            Store.promotions.list.data.set([{ get: () => project }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            let finishLoad;
            const loadPromotions = sandbox.stub().returns(
                new Promise((resolve) => {
                    finishLoad = resolve;
                }),
            );

            expect(await getPromotionProjectsForProbe(loadPromotions)).to.deep.equal([project]);
            expect(await getPromotionProjectsForProbe(loadPromotions)).to.deep.equal([project]);
            expect(loadPromotions.calledOnce).to.be.true;
            finishLoad();
            await loadPromotions.firstCall.returnValue;
            Store.promotions.list.data.removeMeta('fetchedAt');
        });

        it('handles a failed background refresh instead of leaving it unhandled', async () => {
            const project = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };
            Store.promotions.list.data.set([{ get: () => project }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const warn = sandbox.stub(console, 'warn');
            const unhandled = sandbox.spy();
            window.addEventListener('unhandledrejection', unhandled);
            const loadPromotions = sandbox.stub().rejects(new Error('network'));

            expect(await getPromotionProjectsForProbe(loadPromotions)).to.deep.equal([project]);
            await new Promise((resolve) => setTimeout(resolve, 10));
            window.removeEventListener('unhandledrejection', unhandled);
            Store.promotions.list.data.removeMeta('fetchedAt');
            expect(unhandled.called).to.be.false;
            expect(warn.calledWithMatch('Background promotions refresh failed')).to.be.true;
        });

        it('waits for the revalidation of a stale list when fresh projects are required', async () => {
            const stale = { id: 'promo-1', tags: [] };
            const fresh = { id: 'promo-1', tags: [{ id: 'mas:promotion/black-friday' }] };
            Store.promotions.list.data.set([{ get: () => stale }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const loadPromotions = sandbox.stub().callsFake(async () => {
                Store.promotions.list.data.set([{ get: () => fresh }]);
                Store.promotions.list.data.setMeta('fetchedAt', Date.now());
            });

            expect(await getPromotionProjectsForProbe(loadPromotions, { fresh: true })).to.deep.equal([fresh]);
            Store.promotions.list.data.removeMeta('fetchedAt');
        });

        it('surfaces the failure to a fresh caller that joined a refresh whose loader swallowed it', async () => {
            const stale = { id: 'promo-1', tags: [] };
            Store.promotions.list.data.set([{ get: () => stale }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const error = new Error('network');
            const swallowingLoader = sandbox.stub().resolves();
            const rethrowingLoader = sandbox.stub().rejects(error);

            const background = getPromotionProjectsForProbe(swallowingLoader);
            let failure;
            try {
                await getPromotionProjectsForProbe(rethrowingLoader, { fresh: true });
            } catch (caught) {
                failure = caught;
            }
            await background;
            Store.promotions.list.data.removeMeta('fetchedAt');
            expect(swallowingLoader.calledOnce).to.be.true;
            expect(rethrowingLoader.calledOnce).to.be.true;
            expect(failure).to.equal(error);
        });

        it('rejects a fresh caller whose own loader swallowed the revalidation failure', async () => {
            const stale = { id: 'promo-1', tags: [] };
            Store.promotions.list.data.set([{ get: () => stale }]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const swallowingLoader = sandbox.stub().resolves();

            let failure;
            try {
                await getPromotionProjectsForProbe(swallowingLoader, { fresh: true });
            } catch (caught) {
                failure = caught;
            }
            Store.promotions.list.data.removeMeta('fetchedAt');
            expect(swallowingLoader.calledOnce).to.be.true;
            expect(failure?.message).to.equal('Could not revalidate the promotions list.');
        });

        it('does not reload for a joining caller once the shared refresh succeeded', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            const project = { id: 'promo-1', tags: [] };
            const firstLoader = sandbox.stub().callsFake(async () => {
                Store.promotions.list.data.set([{ get: () => project }]);
                Store.promotions.list.data.setMeta('listFetched', true);
            });
            const joiningLoader = sandbox.stub().resolves();

            const [first, second] = await Promise.all([
                getPromotionProjectsForProbe(firstLoader),
                getPromotionProjectsForProbe(joiningLoader),
            ]);
            expect(first).to.deep.equal([project]);
            expect(second).to.deep.equal([project]);
            expect(joiningLoader.called).to.be.false;
        });
    });

    describe('persisted promotions list', () => {
        const scope = 'https://test-scope.example.com';
        const storageKey = `mas-promotions-list:${scope}`;
        const project = (id, title = id) => ({
            id,
            path: `/content/dam/mas/promotions/${id}`,
            title,
            fields: [{ name: 'fragments', values: ['/content/dam/mas/acom/en_US/card'] }],
            tags: [],
        });

        afterEach(() => {
            localStorage.removeItem(storageKey);
            Store.promotions.list.data.removeMeta('fetchedAt');
        });

        it('persists a fetched list and seeds the next load with it', async () => {
            Store.promotions.list.data.set([new FragmentStore(new Promotion(project('p1')))]);
            markPromotionsListFetched(scope);
            const persisted = JSON.parse(localStorage.getItem(storageKey));
            expect(persisted.fragments.map(({ id }) => id)).to.deep.equal(['p1']);
            expect(persisted.fragments[0]).to.not.have.any.keys('initialValue', 'fieldTags');

            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            hydratePromotionsList(scope);

            const loadPromotions = sandbox.stub().resolves();
            const projects = await getPromotionProjectsForProbe(loadPromotions);
            expect(projects.map(({ id }) => id)).to.deep.equal(['p1']);
            expect(projects[0].getFieldValues('fragments')).to.deep.equal(['/content/dam/mas/acom/en_US/card']);
            expect(loadPromotions.called).to.be.false;
            expect(Store.promotions.list.loading.get()).to.be.false;
        });

        it('ignores a corrupted persisted list', () => {
            localStorage.setItem(storageKey, '{not json');
            hydratePromotionsList(scope);
            expect(Store.promotions.list.data.hasMeta('listFetched')).to.be.false;
        });

        it('writes created, saved and deleted projects through to the list and its persisted copy', () => {
            Store.promotions.list.data.set([new FragmentStore(new Promotion(project('p1')))]);
            markPromotionsListFetched(scope);

            upsertPromotionInList(project('p1', 'renamed'), scope);
            upsertPromotionInList(project('p2'), scope);
            expect(Store.promotions.list.data.get().map((store) => [store.get().id, store.get().title])).to.deep.equal([
                ['p2', 'p2'],
                ['p1', 'renamed'],
            ]);

            removePromotionFromList('p1', scope);
            const persisted = JSON.parse(localStorage.getItem(storageKey));
            expect(persisted.fragments.map(({ id }) => id)).to.deep.equal(['p2']);
        });

        it('replays writes made during a refresh over its older response', () => {
            Store.promotions.list.data.set([new FragmentStore(new Promotion(project('p1')))]);
            markPromotionsListFetched(scope);

            beginPromotionsListRefresh();
            removePromotionFromList('p1', scope);
            upsertPromotionInList(project('p2', 'saved'), scope);
            applyPromotionsListRefresh(
                [new FragmentStore(new Promotion(project('p1'))), new FragmentStore(new Promotion(project('p2', 'old')))],
                scope,
            );

            const titles = Store.promotions.list.data.get().map((store) => [store.get().id, store.get().title]);
            expect(titles).to.deep.equal([['p2', 'saved']]);
            const persisted = JSON.parse(localStorage.getItem(storageKey));
            expect(persisted.fragments.map(({ id, title }) => [id, title])).to.deep.equal([['p2', 'saved']]);
        });

        it('neither persists nor hydrates without a scope, and clears persisted lists on sign-out', () => {
            Store.promotions.list.data.set([new FragmentStore(new Promotion(project('p1')))]);
            markPromotionsListFetched(null);
            expect(Object.keys(localStorage).some((key) => key.startsWith('mas-promotions-list:'))).to.be.false;

            markPromotionsListFetched(scope);
            clearPersistedPromotionsLists();
            expect(localStorage.getItem(storageKey)).to.be.null;
        });
    });

    describe('getProjectGeosForTag', () => {
        const makeProject = (tag, geos) => ({
            get: () => ({
                getFieldValues: (name) => {
                    if (name === 'tags') return [tag];
                    if (name === 'geos') return geos;
                    return [];
                },
            }),
        });

        it('returns the geos of the project matching the promotion tag', async () => {
            Store.promotions.list.data.set([
                makeProject('mas:promotion/spring-sale', ['mas:pzn/country/de']),
                makeProject('mas:promotion/black-friday', ['mas:pzn/country/ar', 'mas:pzn/country/fr']),
            ]);
            Store.promotions.list.data.setMeta('listFetched', true);

            const geos = await getProjectGeosForTag('mas:promotion/black-friday', () => Promise.resolve());

            expect(geos).to.deep.equal(['mas:pzn/country/ar', 'mas:pzn/country/fr']);
        });

        it('returns an empty list when no project carries the promotion tag', async () => {
            Store.promotions.list.data.set([makeProject('mas:promotion/spring-sale', ['mas:pzn/country/de'])]);
            Store.promotions.list.data.setMeta('listFetched', true);

            const geos = await getProjectGeosForTag('mas:promotion/black-friday', () => Promise.resolve());

            expect(geos).to.deep.equal([]);
        });

        it('loads promotions when the list was never fetched', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            const loadPromotions = sandbox.stub().callsFake(async () => {
                Store.promotions.list.data.set([makeProject('mas:promotion/black-friday', ['mas:pzn/country/fr'])]);
                Store.promotions.list.data.setMeta('listFetched', true);
            });

            const geos = await getProjectGeosForTag('mas:promotion/black-friday', loadPromotions);

            expect(loadPromotions.calledOnce).to.be.true;
            expect(geos).to.deep.equal(['mas:pzn/country/fr']);
        });
    });

    describe('mergePromoReferencesIntoFragmentData', () => {
        it('probes promo variations using loaded promotion projects', async () => {
            const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card';
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        tags: [{ id: 'mas:promotion/black-friday' }],
                        getFieldValues: (name) => (name === 'fragments' ? [defaultPath] : undefined),
                    }),
                },
            ]);
            Store.promotions.list.loading.set(false);
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const search = makeSearchStub({ [promoFolder]: [{ id: 'promo-var', path: promoPath }] });
            const aem = {
                sites: {
                    cf: {
                        fragments: { search },
                    },
                },
            };

            const result = await mergePromoReferencesIntoFragmentData(aem, { path: defaultPath, references: [] }, () =>
                Promise.resolve(),
            );

            expect(result.references).to.have.lengthOf(1);
            expect(result.references[0].path).to.equal(promoPath);
            expect(result.promoVariationProbeNotNeeded).to.be.true;
        });
    });

    describe('createPromoVariation', () => {
        const parentFragment = {
            id: 'parent-promo-1',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            tags: [{ id: 'mas:product_code/cc' }],
        };
        const promoTag = 'mas:promotion/black-friday';
        const targetPath = '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card';

        it('refreshes parent store after creation when refreshFragment is provided', async () => {
            const createdFragment = { id: 'new-promo-var-id', path: targetPath };
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(parentFragment),
                            search: makeSearchStub(),
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox.stub().resolves(createdFragment),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-promo-var-id' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
            };
            const refreshFragment = sandbox.stub().resolves();
            const parentStore = {
                get: () => ({ id: parentFragment.id, references: [] }),
                refreshFrom: sandbox.stub(),
            };
            sandbox.stub(Store.fragments.list.data, 'get').returns([parentStore]);

            const result = await createPromoVariation(aem, parentFragment.id, promoTag, [], refreshFragment, () =>
                Promise.resolve(),
            );

            expect(result).to.deep.equal(createdFragment);
            expect(refreshFragment.calledOnceWith(parentStore)).to.be.true;
            expect(parentStore.refreshFrom.calledOnce).to.be.true;
        });

        it('passes the attached fragment paths of the matching promo project to the model layer', async () => {
            const createdFragment = { id: 'new-promo-var-id', path: targetPath };
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const search = makeSearchStub();
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(parentFragment),
                            search,
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox.stub().resolves(createdFragment),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-promo-var-id' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
            };
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        tags: [{ id: 'mas:promotion/black-friday' }],
                        getFieldValues: (name) => (name === 'fragments' ? ['/content/dam/mas/sandbox/en_US/my-card-2'] : []),
                    }),
                },
            ]);

            await createPromoVariation(aem, parentFragment.id, promoTag, ['mas:pzn/country/ar']);

            expect(search.calledWith({ path: promoFolder }, 50)).to.be.true;
        });

        it('creates a geo-specific variation even when a legacy sibling (no pznTags) already exists', async () => {
            const variation2Path = '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2';
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const search = makeSearchStub({ [promoFolder]: [{ id: 'existing-var', path: targetPath, fields: [] }] });
            const createdFragment = { id: 'new-promo-var-2', path: variation2Path };
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(parentFragment),
                            search,
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox.stub().resolves(createdFragment),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-promo-var-2' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
            };
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return ['mas:promotion/black-friday'];
                            if (name === 'geos') return ['mas:pzn/country/fr'];
                            return [];
                        },
                    }),
                },
            ]);

            const result = await createPromoVariation(aem, parentFragment.id, promoTag, ['mas:pzn/country/fr']);

            expect(result).to.deep.equal(createdFragment);
        });
    });

    describe('assertPromoVariationGeoTagsValid', () => {
        const promoTag = 'mas:promotion/black-friday';
        const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
        const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
        const variationPath = `${promoFolder}/my-card`;
        const variationFragment = { id: 'var-1', path: variationPath, tags: [{ id: promoTag }] };

        it('does nothing when the fragment has no promotion tag', async () => {
            const aem = { sites: { cf: { fragments: {} } } };
            await assertPromoVariationGeoTagsValid(aem, { id: 'plain', path: defaultPath, tags: [] }, ['mas:pzn/country/de']);
        });

        it('throws when the requested geo tags overlap an existing sibling variation', async () => {
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => (name === 'tags' ? [promoTag] : []),
                    }),
                },
            ]);
            const search = makeSearchStub({
                [promoFolder]: [
                    {
                        id: 'sibling-1',
                        path: `${promoFolder}/my-card-2`,
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/ar'] }],
                    },
                ],
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(variationFragment),
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search,
                        },
                    },
                },
            };

            try {
                await assertPromoVariationGeoTagsValid(aem, variationFragment, ['mas:pzn/country/ar'], () => Promise.resolve());
                expect.fail('Should have thrown');
            } catch (err) {
                expect(err.message).to.include('mas:pzn/country/ar');
            }
        });

        it('allows promo variations of a default card that target different audiences', async () => {
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return [promoTag];
                            if (name === 'geos') return ['mas:pzn/pzn-edu', 'mas:pzn/pzn-smb'];
                            return [];
                        },
                    }),
                },
            ]);
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search: makeSearchStub({
                                [promoFolder]: [
                                    {
                                        id: 'sibling-1',
                                        path: `${promoFolder}/my-card-2`,
                                        fields: [{ name: 'pznTags', values: ['mas:pzn/pzn-smb'] }],
                                    },
                                ],
                            }),
                        },
                    },
                },
            };

            await assertPromoVariationGeoTagsValid(aem, variationFragment, ['mas:pzn/pzn-edu'], () => Promise.resolve());
        });

        it('throws when a full-path geo tag is not part of the promotion project', async () => {
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return [promoTag];
                            if (name === 'geos') return ['/content/cq:tags/mas/pzn/country/fr'];
                            return [];
                        },
                    }),
                },
            ]);
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search: makeSearchStub({ [promoFolder]: [] }),
                        },
                    },
                },
            };

            let failure;
            try {
                await assertPromoVariationGeoTagsValid(aem, variationFragment, ['/content/cq:tags/mas/pzn/country/de'], () =>
                    Promise.resolve(),
                );
            } catch (error) {
                failure = error;
            }

            expect(failure?.message).to.equal(
                'These geos are not part of the promotion project: /content/cq:tags/mas/pzn/country/de',
            );
        });

        it('throws when a requested geo tag is not part of the promotion project', async () => {
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return [promoTag];
                            if (name === 'geos') return ['mas:pzn/country/fr'];
                            return [];
                        },
                    }),
                },
            ]);
            const search = makeSearchStub({ [promoFolder]: [] });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(variationFragment),
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search,
                        },
                    },
                },
            };

            try {
                await assertPromoVariationGeoTagsValid(aem, variationFragment, ['mas:pzn/country/de'], () => Promise.resolve());
                expect.fail('Should have thrown');
            } catch (err) {
                expect(err.message).to.include('mas:pzn/country/de');
            }
        });

        it('does not throw when the requested geo tags have no conflicts', async () => {
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return [promoTag];
                            if (name === 'geos') return ['mas:pzn/country/ar', 'mas:pzn/country/fr'];
                            return [];
                        },
                    }),
                },
            ]);
            const search = makeSearchStub({
                [promoFolder]: [
                    {
                        id: 'sibling-1',
                        path: `${promoFolder}/my-card-2`,
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/ar'] }],
                    },
                ],
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(variationFragment),
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search,
                        },
                    },
                },
            };

            await assertPromoVariationGeoTagsValid(aem, variationFragment, ['mas:pzn/country/fr'], () => Promise.resolve());
        });

        it('validates against revalidated project geos when the list is stale', async () => {
            const projectWithGeos = (geos) => ({
                get: () => ({
                    getFieldValues: (name) => {
                        if (name === 'tags') return [promoTag];
                        if (name === 'geos') return geos;
                        return [];
                    },
                }),
            });
            Store.promotions.list.data.set([projectWithGeos(['mas:pzn/country/fr'])]);
            Store.promotions.list.data.setMeta('listFetched', true);
            Store.promotions.list.data.setMeta('fetchedAt', Date.now() - PROMOTIONS_LIST_MAX_AGE - 1);
            const loadPromotions = sandbox.stub().callsFake(async () => {
                await new Promise((resolve) => setTimeout(resolve));
                Store.promotions.list.data.set([projectWithGeos(['mas:pzn/country/us'])]);
                Store.promotions.list.data.setMeta('fetchedAt', Date.now());
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves(variationFragment),
                            getByPath: sandbox.stub().withArgs(defaultPath).resolves({ id: 'parent-1', path: defaultPath }),
                            search: makeSearchStub({ [promoFolder]: [] }),
                        },
                    },
                },
            };

            let failure;
            try {
                await assertPromoVariationGeoTagsValid(aem, variationFragment, ['mas:pzn/country/fr'], loadPromotions);
            } catch (error) {
                failure = error;
            }
            Store.promotions.list.data.removeMeta('fetchedAt');
            expect(loadPromotions.calledOnce).to.be.true;
            expect(failure?.message).to.include('mas:pzn/country/fr');
        });

        describe('promo variation of a grouped variation', () => {
            const pznEdu = 'mas:pzn/pzn-edu';
            const groupedPath = `${defaultPath}/pzn/edu`;
            const groupedPromoPath = `${promoFolder}/my-card/pzn/edu`;
            const groupedPromo = { id: 'var-g', path: groupedPromoPath, tags: [{ id: promoTag }] };
            const siblingWith = (geo) => ({
                id: 'sibling-g',
                path: `${groupedPromoPath}-2`,
                fields: [{ name: 'pznTags', values: [pznEdu, geo] }],
            });

            const validate = async ({ projectGeos = [], promoVariations = [], sourceTags = [pznEdu], tags }) => {
                Store.promotions.list.data.set([
                    {
                        get: () => ({
                            getFieldValues: (name) => {
                                if (name === 'tags') return [promoTag];
                                if (name === 'geos') return projectGeos;
                                return [];
                            },
                        }),
                    },
                ]);
                const aem = {
                    sites: {
                        cf: {
                            fragments: {
                                getByPath: sandbox
                                    .stub()
                                    .withArgs(groupedPath)
                                    .resolves({
                                        id: 'grouped-1',
                                        path: groupedPath,
                                        fields: [{ name: 'pznTags', values: sourceTags }],
                                    }),
                                search: makeSearchStub({ [promoFolder]: promoVariations }),
                            },
                        },
                    },
                };
                try {
                    await assertPromoVariationGeoTagsValid(aem, groupedPromo, tags, () => Promise.resolve());
                    return null;
                } catch (error) {
                    return error;
                }
            };

            it('saves when the project lists only countries', async () => {
                const failure = await validate({
                    projectGeos: ['mas:pzn/country/fr'],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it('still blocks a geo outside the project geos', async () => {
                const failure = await validate({
                    projectGeos: ['mas:pzn/country/fr'],
                    tags: [pznEdu, 'mas:pzn/country/de'],
                });

                expect(failure?.message).to.equal('These geos are not part of the promotion project: mas:pzn/country/de');
            });

            for (const inheritedGeo of ['mas:pzn/country/de', 'mas:locale/de_DE', '/content/cq:tags/mas/pzn/country/de']) {
                it(`validates inherited geo ${inheritedGeo} against the project`, async () => {
                    const failure = await validate({
                        projectGeos: ['mas:pzn/country/fr'],
                        sourceTags: [pznEdu, inheritedGeo],
                        tags: [pznEdu, inheritedGeo, 'mas:pzn/country/fr'],
                    });

                    expect(failure?.message).to.equal(`These geos are not part of the promotion project: ${inheritedGeo}`);
                });
            }

            it('matches inherited personalization tags across full-path and short forms', async () => {
                const failure = await validate({
                    projectGeos: ['mas:pzn/country/fr'],
                    sourceTags: ['/content/cq:tags/mas/pzn/pzn-edu'],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it('keeps inherited countries in sibling overlap validation', async () => {
                const failure = await validate({
                    sourceTags: [pznEdu, 'mas:pzn/country/fr'],
                    promoVariations: [siblingWith('mas:pzn/country/fr')],
                    tags: [pznEdu, 'mas:pzn/country/fr', 'mas:pzn/country/de'],
                });

                expect(failure?.message).to.equal(
                    'These geos are already used by another variation of this fragment: mas:pzn/country/fr',
                );
            });

            it('saves when the personalization tag of the grouped variation changed after the promo copy was created', async () => {
                const failure = await validate({
                    projectGeos: ['mas:pzn/country/fr'],
                    sourceTags: ['mas:pzn/pzn-smb'],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it('saves when the personalization tag of the grouped variation was removed after the promo copy was created', async () => {
                const failure = await validate({
                    projectGeos: ['mas:pzn/country/fr'],
                    sourceTags: [],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it('allows a sibling with a different geo that kept the same outdated personalization tag', async () => {
                const failure = await validate({
                    sourceTags: ['mas:pzn/pzn-smb'],
                    promoVariations: [siblingWith('mas:pzn/country/ar')],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it("does not mutate the caller's geo tags", async () => {
                const tags = [pznEdu, 'mas:pzn/country/fr'];

                await validate({ projectGeos: ['mas:pzn/country/fr'], tags });

                expect(tags).to.deep.equal([pznEdu, 'mas:pzn/country/fr']);
            });

            it('allows a sibling of the same grouped variation with a different geo', async () => {
                const failure = await validate({
                    promoVariations: [siblingWith('mas:pzn/country/ar')],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });

            it('blocks a sibling of the same grouped variation that shares a geo', async () => {
                const failure = await validate({
                    promoVariations: [siblingWith('mas:pzn/country/fr')],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure?.message).to.equal(
                    'These geos are already used by another variation of this fragment: mas:pzn/country/fr',
                );
            });

            it('ignores promo variations of the default card', async () => {
                const defaultCardPromo = {
                    id: 'default-promo',
                    path: `${promoFolder}/my-card`,
                    fields: [{ name: 'pznTags', values: ['mas:pzn/country/fr'] }],
                };

                const failure = await validate({
                    promoVariations: [defaultCardPromo],
                    tags: [pznEdu, 'mas:pzn/country/fr'],
                });

                expect(failure).to.be.null;
            });
        });
    });

    describe('resolveDefaultFragmentForPromoVariation', () => {
        it('resolves the default fragment for a promo variation path', async () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card';
            const parentPath = '/content/dam/mas/sandbox/en_US/my-card';
            const parentData = { id: 'default-id', path: parentPath, references: [] };
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        tags: [{ id: 'mas:promotion/black-friday' }],
                        getFieldValues: (name) => (name === 'fragments' ? [parentPath] : []),
                    }),
                },
            ]);
            Store.promotions.list.loading.set(false);
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().resolves({
                                id: 'promo-var',
                                path: promoPath,
                                tags: [{ id: 'mas:promotion/black-friday' }],
                            }),
                            getByPath: sandbox.stub().withArgs(parentPath).resolves(parentData),
                            search: makeSearchStub(),
                        },
                    },
                },
            };

            const result = await resolveDefaultFragmentForPromoVariation(aem, promoPath, 'promo-var', () => Promise.resolve());

            expect(result.path).to.equal(parentPath);
        });

        it('resolves a promo variation of a grouped variation to the default card', async () => {
            const groupedPath = '/content/dam/mas/sandbox/en_US/pac/pzn/edu';
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/black-friday/pac/pzn/edu';
            const defaultCard = {
                id: 'default-id',
                path: '/content/dam/mas/sandbox/en_US/pac/default-card',
                fields: [{ name: 'variations', values: [groupedPath] }],
                references: [],
            };
            const fragmentsByPath = {
                [groupedPath]: { id: 'grouped-id', path: groupedPath, references: [] },
                [defaultCard.path]: defaultCard,
            };
            const fragmentsById = {
                'promo-var': { id: 'promo-var', path: promoPath, tags: [{ id: 'mas:promotion/black-friday' }] },
                [defaultCard.id]: defaultCard,
            };
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        tags: [{ id: 'mas:promotion/black-friday' }],
                        getFieldValues: (name) => (name === 'fragments' ? [groupedPath] : []),
                    }),
                },
            ]);
            Store.promotions.list.loading.set(false);
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            getById: sandbox.stub().callsFake(async (id) => fragmentsById[id] ?? null),
                            getByPath: sandbox.stub().callsFake(async (path) => fragmentsByPath[path] ?? null),
                            getReferencedBy: sandbox.stub().resolves({ parentReferences: [{ path: defaultCard.path }] }),
                            search: makeSearchStub(),
                        },
                    },
                },
            };

            const result = await resolveDefaultFragmentForPromoVariation(aem, promoPath, 'promo-var', () => Promise.resolve());

            expect(result.path).to.equal(defaultCard.path);
        });
    });

    describe('getUnpublishedAttachedPromoVariations', () => {
        it('delegates to the promotion-variations model layer and returns its result', async () => {
            const promotionFragment = {
                getFieldValues: (name) => (name === 'fragments' ? ['/content/dam/mas/sandbox/en_US/my-card'] : undefined),
                tags: [{ id: 'mas:promotion/black-friday' }],
            };
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const promoPath = `${promoFolder}/my-card`;
            const search = makeSearchStub({
                [promoFolder]: [{ id: 'promo-var-id', path: promoPath, status: 'DRAFT', title: 'Promo Card' }],
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: { search },
                    },
                },
            };

            const result = await getUnpublishedAttachedPromoVariations(aem, promotionFragment);

            expect(result).to.have.lengthOf(1);
            expect(result[0].path).to.equal(promoPath);
        });
    });

    describe('getPublishedAttachedPromoVariations', () => {
        it('delegates to the promotion-variations model layer and returns its result', async () => {
            const promotionFragment = {
                getFieldValues: (name) => (name === 'fragments' ? ['/content/dam/mas/sandbox/en_US/my-card'] : undefined),
                tags: [{ id: 'mas:promotion/black-friday' }],
            };
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const promoPath = `${promoFolder}/my-card`;
            const search = makeSearchStub({
                [promoFolder]: [{ id: 'promo-var-id', path: promoPath, status: 'PUBLISHED', title: 'Promo Card' }],
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: { search },
                    },
                },
            };

            const result = await getPublishedAttachedPromoVariations(aem, promotionFragment);

            expect(result).to.have.lengthOf(1);
            expect(result[0].path).to.equal(promoPath);
        });
    });

    describe('probePromoVariationsForFragment', () => {
        it('delegates to the promotion-variations model layer and returns its result', async () => {
            const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
            const promoTag = 'mas:promotion/black-friday';
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
            const variationPath = `${promoFolder}/my-card`;
            const search = makeSearchStub({ [promoFolder]: [{ id: 'var-1', path: variationPath, fields: [] }] });
            const aem = { sites: { cf: { fragments: { search } } } };

            const result = await probePromoVariationsForFragment(aem, defaultPath, promoTag);

            expect(result).to.have.lengthOf(1);
            expect(result[0].path).to.equal(variationPath);
        });
    });

    describe('buildPromoVariationParentRefreshCallback', () => {
        it('does nothing when the id is not a top-level entry and not a grouped variation', async () => {
            sandbox.stub(Store.fragments.list.data, 'get').returns([]);
            const getById = sandbox.stub().resolves({ id: 'missing-id', path: '/content/dam/mas/sandbox/en_US/my-card' });
            const aem = { sites: { cf: { fragments: { getById } } } };
            const refreshFragment = sandbox.stub().resolves();
            const callback = buildPromoVariationParentRefreshCallback(aem, 'missing-id', refreshFragment);

            await callback({ id: 'created', path: '/content/dam/mas/sandbox/en_US/promotions/sale/my-card' });

            expect(refreshFragment.called).to.be.false;
        });

        it('does nothing after refresh when the parent store has no data', async () => {
            const parentStore = { get: sandbox.stub(), refreshFrom: sandbox.stub() };
            parentStore.get.onFirstCall().returns({ id: 'parent-1' });
            parentStore.get.onSecondCall().returns(null);
            sandbox.stub(Store.fragments.list.data, 'get').returns([parentStore]);
            const aem = { sites: { cf: { fragments: { getById: sandbox.stub() } } } };
            const refreshFragment = sandbox.stub().resolves();
            const callback = buildPromoVariationParentRefreshCallback(aem, 'parent-1', refreshFragment);

            await callback({ id: 'created', path: '/content/dam/mas/sandbox/en_US/promotions/sale/my-card' });

            expect(refreshFragment.calledOnce).to.be.true;
            expect(parentStore.refreshFrom.called).to.be.false;
        });

        it('remaps a grouped-variation id to its top-level card before refreshing', async () => {
            const parentStore = { get: sandbox.stub().returns({ id: 'card-1', references: [] }), refreshFrom: sandbox.stub() };
            sandbox.stub(Store.fragments.list.data, 'get').returns([parentStore]);
            const groupedPath = '/content/dam/mas/sandbox/en_US/my-card/pzn/my-card-edu';
            const cardPath = '/content/dam/mas/sandbox/en_US/my-card';
            const getById = sandbox.stub();
            getById.withArgs('grouped-1').resolves({ id: 'grouped-1', path: groupedPath });
            getById.withArgs('card-1').resolves({ id: 'card-1', path: cardPath });
            const getByPath = sandbox
                .stub()
                .withArgs(cardPath)
                .resolves({ id: 'card-1', path: cardPath, fields: [{ name: 'variations', values: [groupedPath] }] });
            const getReferencedBy = sandbox
                .stub()
                .withArgs(groupedPath)
                .resolves({ parentReferences: [{ path: cardPath }] });
            const aem = { sites: { cf: { fragments: { getById, getByPath, getReferencedBy } } } };
            const refreshFragment = sandbox.stub().resolves();
            const callback = buildPromoVariationParentRefreshCallback(aem, 'grouped-1', refreshFragment);

            await callback({ id: 'created', path: '/content/dam/mas/sandbox/en_US/promotions/sale/my-card-edu' });

            expect(refreshFragment.calledOnceWith(parentStore)).to.be.true;
            expect(parentStore.refreshFrom.calledOnce).to.be.true;
        });
    });

    describe('mergePromoReferencesIntoFragmentData', () => {
        it('marks promoVariationProbeNotNeeded but leaves other fields untouched when it cannot be probed', async () => {
            const fragmentData = { path: '/content/dam/mas/sandbox/en_US/promotions/sale/my-card', references: [] };
            const result = await mergePromoReferencesIntoFragmentData({}, fragmentData, () => Promise.resolve());
            expect(result).to.not.equal(fragmentData);
            expect(result.promoVariationProbeNotNeeded).to.be.true;
            expect(result.references).to.deep.equal(fragmentData.references);
            expect(result.path).to.equal(fragmentData.path);
        });
    });

    describe('duplicatePromotionProject', () => {
        const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
        const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
        const promoVariationPath = `${promoFolder}/my-card`;

        function makeSourcePromotion() {
            return {
                fields: [
                    { name: 'title', type: 'text', values: ['Black Friday'] },
                    { name: 'tags', type: 'tag', multiple: true, values: ['mas:promotion/black-friday'] },
                    { name: 'fragments', type: 'content-fragment', multiple: true, values: [defaultPath] },
                ],
                tags: [{ id: 'mas:promotion/black-friday' }],
                getFieldValues: (name) =>
                    name === 'fragments' ? [defaultPath] : name === 'tags' ? ['mas:promotion/black-friday'] : [],
            };
        }

        it('creates the duplicated project fragment via repository.createFragment', async () => {
            const newPromotion = { id: 'new-promo-1' };
            const repository = {
                createFragment: sandbox.stub().resolves(newPromotion),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search: makeSearchStub() } } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            const source = { ...makeSourcePromotion(), id: 'source-project' };
            const result = await duplicatePromotionProject(repository, source, { title: 'Black Friday copy' });

            expect(result.newPromotion).to.deep.equal(newPromotion);
            expect(result.failedVariations).to.deep.equal([]);
            expect(repository.createFragment.calledOnce).to.be.true;
            const [payload, addToStoreList] = repository.createFragment.firstCall.args;
            expect(payload.parentPath).to.equal('/content/dam/mas/promotions');
            expect(payload.fields.find((f) => f.name === 'title').values).to.deep.equal(['Black Friday copy']);
            expect(payload.fields.find((f) => f.name === 'tags').values).to.deep.equal(['mas:promotion/black-friday-copy']);
            expect(addToStoreList).to.be.false;
        });

        it('creates the new promotion tag in AEM before creating the fragment', async () => {
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search: makeSearchStub() } } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            await duplicatePromotionProject(repository, makeSourcePromotion(), { title: 'Black Friday copy' });

            expect(repository.aem.tags.create.calledOnce).to.be.true;
            const [tagPath, slug] = repository.aem.tags.create.firstCall.args;
            expect(slug).to.equal('black-friday-copy');
            expect(tagPath).to.include('black-friday-copy');
            expect(repository.aem.tags.create.calledBefore(repository.createFragment)).to.be.true;
        });

        it('deletes the newly created tag when fragment creation fails', async () => {
            const repository = {
                createFragment: sandbox.stub().rejects(new Error('boom')),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search: makeSearchStub() } } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            let thrown = null;
            try {
                await duplicatePromotionProject(repository, makeSourcePromotion(), { title: 'Black Friday copy' });
            } catch (error) {
                thrown = error;
            }

            expect(thrown?.message).to.equal('boom');
            expect(repository.aem.tags.delete.calledOnce).to.be.true;
            expect(repository.aem.tags.delete.firstCall.args[0]).to.include('black-friday-copy');
        });

        it('deletes the newly created tag and does not clone variations when createFragment resolves undefined', async () => {
            const search = makeSearchStub({ [promoFolder]: [{ id: 'existing-var', path: promoVariationPath, fields: [] }] });
            const repository = {
                createFragment: sandbox.stub().resolves(undefined),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search } } },
                    createFragmentCopy: sandbox.stub(),
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            let thrown = null;
            try {
                await duplicatePromotionProject(repository, makeSourcePromotion(), {
                    title: 'Black Friday copy',
                    duplicateVariations: true,
                });
            } catch (error) {
                thrown = error;
            }

            expect(thrown).to.not.be.null;
            expect(repository.aem.tags.delete.calledOnce).to.be.true;
            expect(search.called).to.be.false;
            expect(repository.aem.createFragmentCopy.called).to.be.false;
        });

        it('does not probe or clone promo variations when duplicateVariations is false', async () => {
            const search = makeSearchStub({ [promoFolder]: [{ id: 'existing-var', path: promoVariationPath, fields: [] }] });
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search }, createFragmentCopy: sandbox.stub() } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            await duplicatePromotionProject(repository, makeSourcePromotion(), {
                title: 'Black Friday copy',
                duplicateVariations: false,
            });

            expect(search.called).to.be.false;
        });

        it('clones each attached promo variation under the new promotion tag when duplicateVariations is true', async () => {
            const search = makeSearchStub({ [promoFolder]: [{ id: 'existing-var', path: promoVariationPath, fields: [] }] });
            const createdVariation = { id: 'new-promo-var-1', path: promoVariationPath };
            const getById = sandbox.stub();
            getById
                .withArgs('existing-var')
                .resolves({ id: 'existing-var', path: promoVariationPath, tags: [{ id: 'mas:promotion/black-friday' }] });
            getById.withArgs('default-frag-1').resolves({ id: 'default-frag-1', path: defaultPath, tags: [] });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search,
                            getByPath: sandbox
                                .stub()
                                .withArgs(defaultPath)
                                .resolves({ id: 'default-frag-1', path: defaultPath, fields: [] }),
                            getById,
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox.stub().resolves(createdVariation),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-promo-var-1' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
                tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem,
            };

            await duplicatePromotionProject(repository, makeSourcePromotion(), {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            expect(aem.createFragmentCopy.calledOnce).to.be.true;
            const newTags = aem.saveTags.firstCall.args[0].newTags;
            expect(newTags).to.include('mas:promotion/black-friday-copy');
            expect(newTags).to.not.include('mas:promotion/black-friday');
        });

        it('reports a failed variation clone via failedVariations instead of throwing, since the project already exists', async () => {
            const search = makeSearchStub({ [promoFolder]: [{ id: 'existing-var', path: promoVariationPath, fields: [] }] });
            const getById = sandbox.stub();
            getById
                .withArgs('existing-var')
                .resolves({ id: 'existing-var', path: promoVariationPath, tags: [{ id: 'mas:promotion/black-friday' }] });
            getById.withArgs('default-frag-1').resolves({ id: 'default-frag-1', path: defaultPath, tags: [] });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search,
                            getByPath: sandbox
                                .stub()
                                .withArgs(defaultPath)
                                .resolves({ id: 'default-frag-1', path: defaultPath, fields: [] }),
                            getById,
                            ensureFolderExists: sandbox.stub().resolves(),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().rejects(new Error('AEM write conflict')),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
                tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem,
            };

            const result = await duplicatePromotionProject(repository, makeSourcePromotion(), {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            expect(result.newPromotion).to.deep.equal({ id: 'new-promo-1' });
            expect(result.failedVariations).to.have.lengthOf(1);
            expect(result.failedVariations[0].path).to.equal(promoVariationPath);
            expect(result.failedVariations[0].error.message).to.equal('AEM write conflict');
            expect(repository.aem.tags.delete.called).to.be.false;
        });

        it('does not throw or roll back the already-created project when discovering attached promo variations fails entirely', async () => {
            const sourcePromotion = {
                ...makeSourcePromotion(),
                getFieldValues: sandbox.stub().throws(new Error('boom')),
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem: {
                    sites: { cf: { fragments: { search: makeSearchStub() } } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            };

            const result = await duplicatePromotionProject(repository, sourcePromotion, {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            expect(result.newPromotion).to.deep.equal({ id: 'new-promo-1' });
            expect(result.failedVariations).to.have.lengthOf(1);
            expect(result.failedVariations[0].error.message).to.equal('boom');
            expect(repository.aem.tags.delete.called).to.be.false;
        });

        it('reports a variation whose default fragment cannot be resolved via failedVariations, instead of silently skipping it', async () => {
            const search = makeSearchStub({
                [promoFolder]: [
                    { id: 'existing-var', path: promoVariationPath, fields: [], tags: [{ id: 'mas:promotion/black-friday' }] },
                ],
            });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search,
                            getByPath: sandbox.stub().resolves(null),
                            ensureFolderExists: sandbox.stub().resolves(),
                        },
                    },
                },
                tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem,
            };

            const result = await duplicatePromotionProject(repository, makeSourcePromotion(), {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            expect(result.newPromotion).to.deep.equal({ id: 'new-promo-1' });
            expect(result.failedVariations).to.have.lengthOf(1);
            expect(result.failedVariations[0].path).to.equal(promoVariationPath);
            expect(result.failedVariations[0].error.message).to.include('Could not resolve the default fragment');
        });

        it('clones a promo variation sourced from a PZN variation using that PZN fragment as source, not the default', async () => {
            const groupedPromoFolder = `${promoFolder}/my-card/pzn`;
            const groupedPromoPath = `${groupedPromoFolder}/edu`;
            const groupedSourcePath = '/content/dam/mas/sandbox/en_US/my-card/pzn/edu';
            const search = makeSearchStub({
                [promoFolder]: [],
                [groupedPromoFolder]: [{ id: 'grouped-promo-var-id', path: groupedPromoPath, status: 'DRAFT', fields: [] }],
            });
            const getById = sandbox.stub();
            getById
                .withArgs('grouped-promo-var-id')
                .resolves({ id: 'grouped-promo-var-id', path: groupedPromoPath, tags: [{ id: 'mas:promotion/black-friday' }] });
            getById.withArgs('grouped-source-id').resolves({ id: 'grouped-source-id', path: groupedSourcePath, tags: [] });
            getById.withArgs('default-frag-1').resolves({ id: 'default-frag-1', path: defaultPath, tags: [] });
            const getByPath = sandbox.stub();
            getByPath.withArgs(groupedSourcePath).resolves({ id: 'grouped-source-id', path: groupedSourcePath, fields: [] });
            getByPath.withArgs(defaultPath).resolves({ id: 'default-frag-1', path: defaultPath, fields: [] });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search,
                            getById,
                            getByPath,
                            getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox
                                .stub()
                                .resolves({ id: 'new-grouped-promo-var', path: groupedPromoPath }),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-grouped-promo-var' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
                tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem,
            };

            await duplicatePromotionProject(repository, makeSourcePromotion(), {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            expect(aem.createFragmentCopy.firstCall.args[0].id).to.equal('grouped-source-id');
            expect(getById.calledWith('default-frag-1')).to.be.false;
        });

        it('avoids a suffixed-index collision with another attached fragment when cloning a variation', async () => {
            const collidingPath = `${defaultPath}-2`;
            const newPromoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday-copy';
            const sourcePromotion = {
                fields: [
                    { name: 'title', values: ['Black Friday'] },
                    { name: 'tags', values: ['mas:promotion/black-friday'] },
                    { name: 'fragments', values: [defaultPath, collidingPath] },
                ],
                tags: [{ id: 'mas:promotion/black-friday' }],
                getFieldValues: (name) =>
                    name === 'fragments' ? [defaultPath, collidingPath] : name === 'tags' ? ['mas:promotion/black-friday'] : [],
            };
            const search = makeSearchStub({
                [promoFolder]: [
                    {
                        id: 'existing-var',
                        path: promoVariationPath,
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/fr'] }],
                    },
                ],
                [newPromoFolder]: [
                    {
                        id: 'pre-existing-clone',
                        path: `${newPromoFolder}/my-card`,
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/de'] }],
                    },
                ],
            });
            const getById = sandbox.stub();
            getById
                .withArgs('existing-var')
                .resolves({ id: 'existing-var', path: promoVariationPath, tags: [{ id: 'mas:promotion/black-friday' }] });
            getById.withArgs('default-frag-1').resolves({ id: 'default-frag-1', path: defaultPath, tags: [] });
            const aem = {
                sites: {
                    cf: {
                        fragments: {
                            search,
                            getByPath: sandbox
                                .stub()
                                .withArgs(defaultPath)
                                .resolves({ id: 'default-frag-1', path: defaultPath, fields: [] }),
                            getById,
                            ensureFolderExists: sandbox.stub().resolves(),
                            pollCreatedFragment: sandbox.stub().resolves({ id: 'new-promo-var', path: 'irrelevant' }),
                        },
                    },
                },
                getCsrfToken: sandbox.stub().resolves('csrf-token'),
                createFragmentCopy: sandbox.stub().resolves({ id: 'new-promo-var' }),
                wait: sandbox.stub().resolves(),
                saveTags: sandbox.stub().resolves(),
                tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
            };
            const repository = {
                createFragment: sandbox.stub().resolves({ id: 'new-promo-1' }),
                getPromotionsPath: () => '/content/dam/mas/promotions',
                aem,
            };

            await duplicatePromotionProject(repository, sourcePromotion, {
                title: 'Black Friday copy',
                duplicateVariations: true,
            });

            const fragmentName = aem.createFragmentCopy.firstCall.args[2];
            expect(fragmentName).to.equal('my-card-3');
        });
    });

    describe('resolveDefaultFragmentForPromoVariation edge cases', () => {
        it('returns null when no promoVariationId is provided so the model layer cannot resolve a promo name', async () => {
            Store.promotions.list.data.set([]);
            Store.promotions.list.data.setMeta('listFetched', true);
            const aem = { sites: { cf: { fragments: { getById: sandbox.stub().resolves(null) } } } };

            const result = await resolveDefaultFragmentForPromoVariation(
                aem,
                '/content/dam/mas/sandbox/en_US/promotions/sale/my-card',
                undefined,
                () => Promise.resolve(),
            );

            expect(result).to.be.null;
        });
    });
});
