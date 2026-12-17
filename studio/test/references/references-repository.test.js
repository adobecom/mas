import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import { AEM } from '../../src/aem/aem.js';
import Store from '../../src/store.js';
import {
    BULK_PUBLISH_PROJECT_MODEL_PATH,
    BULK_PUBLISH_PROJECTS_FOLDER,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    PAGE_NAMES,
    PROMOTION_MODEL_PATH,
    PROMOTIONS_PATH_PREFIX,
    PZN_FOLDER,
    TRANSLATION_PROJECT_MODEL_PATH,
} from '../../src/constants.js';
import {
    ARTIFACT_TYPE_KEYS,
    REFERENCED_BY_MAX_PAGES,
    REFERENCED_BY_PAGE_LIMIT,
    REFERENCES_CACHE_TTL_MS,
    REFERENCE_TYPES,
    bucketReferences,
    chooseRepresentative,
    classifyReference,
    clearReferencesCache,
    fetchAllReferencingItems,
    findPromotionProjectForVariation,
    findPromotionProjectsByTags,
    getFragmentTokens,
    getReferencingFragments,
    getReferencingItems,
    groupFlatReferences,
    groupReferencesByCollection,
    isCrossSurfaceReference,
    isExcludedReference,
    isSelfLocaleVariationPath,
    isSelfLocaleVariationReference,
    parsePathTokens,
} from '../../src/references/references-repository.js';
import { REFERENCE_REQUEST_TIMEOUT_MS } from '../../src/references/reference-cache.js';

const hashParams = (link) => Object.fromEntries(new URLSearchParams(new URL(link).hash.slice(1)));

describe('references-repository', () => {
    let sandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
    });

    afterEach(() => {
        clearReferencesCache();
        sandbox.restore();
    });

    describe('ARTIFACT_TYPE_KEYS (displayed types)', () => {
        it('lists the four Figma artifact types in order and excludes cards/other', () => {
            expect(ARTIFACT_TYPE_KEYS).to.deep.equal([
                'collections',
                'bulkPublishProjects',
                'promoProjects',
                'localizationProjects',
            ]);
            expect(ARTIFACT_TYPE_KEYS).to.not.include('cards');
            expect(ARTIFACT_TYPE_KEYS).to.not.include('other');
        });

        it('uses the singular Figma labels for the project types', () => {
            const labelOf = (key) => REFERENCE_TYPES.find((type) => type.key === key)?.label;
            expect(labelOf('bulkPublishProjects')).to.equal('Bulk Publish Project');
            expect(labelOf('promoProjects')).to.equal('Promo Project');
            expect(labelOf('localizationProjects')).to.equal('Translation Project');
        });
    });

    describe('classifyReference', () => {
        it('classifies a reference with an unknown model as other', () => {
            expect(classifyReference({ model: { path: '/conf/mas/settings/dam/cfm/models/unknown' } })).to.equal('other');
        });
    });

    describe('isSelfLocaleVariationReference (self-locale-variation predicate)', () => {
        it('excludes a reference that is the same collection on the same surface', () => {
            expect(isSelfLocaleVariationReference('acom', 'my-collection', 'acom', 'my-collection')).to.be.true;
        });

        it('keeps a reference to a different collection on the same surface', () => {
            expect(isSelfLocaleVariationReference('acom', 'other-collection', 'acom', 'my-collection')).to.be.false;
        });

        it('keeps a reference on a different surface even with the same fragmentPath', () => {
            expect(isSelfLocaleVariationReference('nala', 'my-collection', 'acom', 'my-collection')).to.be.false;
        });
    });

    describe('isCrossSurfaceReference (cross-surface predicate)', () => {
        it('excludes a parent from a different surface', () => {
            expect(isCrossSurfaceReference('/content/dam/mas/nala/en_US/my-collection', 'sandbox')).to.be.true;
        });

        it('keeps a parent from the same surface', () => {
            expect(isCrossSurfaceReference('/content/dam/mas/sandbox/en_US/my-collection', 'sandbox')).to.be.false;
        });

        it('is false when the surface of the open fragment is unknown', () => {
            expect(isCrossSurfaceReference('/content/dam/mas/nala/en_US/my-collection', undefined)).to.be.false;
        });
    });

    describe('parsePathTokens / PATH_TOKENS no-match fallback', () => {
        it('parses surface, locale and fragmentPath out of a well-formed path', () => {
            const tokens = parsePathTokens('/content/dam/mas/acom/en_US/plans-two-wide-reflow-all');
            expect(tokens).to.deep.equal({ surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'plans-two-wide-reflow-all' });
        });

        it('returns null when PATH_TOKENS cannot parse the path', () => {
            expect(parsePathTokens('/content/dam/mas/promotions/campaign-card')).to.equal(null);
        });

        it('returns null for a missing path', () => {
            expect(parsePathTokens(undefined)).to.equal(null);
        });
    });

    describe('isExcludedReference', () => {
        const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'my-card' };
        const collection = (path) => ({ path, model: { path: COLLECTION_MODEL_PATH } });

        it('keeps a pzn collection variation that holds the open card', () => {
            const reference = collection(`/content/dam/mas/acom/en_US/${PZN_FOLDER}/black-friday/my-collection`);
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('keeps a promo collection variation that holds the open card', () => {
            const reference = collection(`/content/dam/mas/acom/en_US/${PROMOTIONS_PATH_PREFIX}black-friday/my-collection`);
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('excludes the self locale variation', () => {
            const reference = { path: '/content/dam/mas/acom/fr_FR/my-card', model: { path: CARD_MODEL_PATH } };
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.true;
        });

        it('excludes a locale copy of the open pzn variation', () => {
            const openVariationTokens = parsePathTokens(`/content/dam/mas/acom/fr_FR/${PZN_FOLDER}/black-friday/my-card`);
            const reference = {
                path: `/content/dam/mas/acom/en_US/${PZN_FOLDER}/black-friday/my-card`,
                model: { path: CARD_MODEL_PATH },
            };
            expect(isExcludedReference(reference, openVariationTokens)).to.be.true;
        });

        it('excludes a locale copy of the open promo variation', () => {
            const openVariationTokens = parsePathTokens(
                `/content/dam/mas/acom/fr_FR/${PROMOTIONS_PATH_PREFIX}black-friday/my-collection`,
            );
            const reference = collection(`/content/dam/mas/acom/en_US/${PROMOTIONS_PATH_PREFIX}black-friday/my-collection`);
            expect(isExcludedReference(reference, openVariationTokens)).to.be.true;
        });

        it('excludes cross-surface clones', () => {
            const reference = collection('/content/dam/mas/nala/en_US/my-collection');
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.true;
        });

        it('keeps a legitimate same-surface collection parent', () => {
            const reference = collection('/content/dam/mas/acom/en_US/plans-two-wide-reflow-all');
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('keeps a promotion project, which is stored outside every surface folder', () => {
            const reference = { path: '/content/dam/mas/promotions/summer-sale', model: { path: PROMOTION_MODEL_PATH } };
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('keeps a bulk-publish project named like the open card', () => {
            const reference = {
                path: `/content/dam/mas/acom/${BULK_PUBLISH_PROJECTS_FOLDER}/my-card`,
                model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
            };
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('keeps a translation project named like the open card', () => {
            const reference = {
                path: '/content/dam/mas/acom/translations/my-card',
                model: { path: TRANSLATION_PROJECT_MODEL_PATH },
            };
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });

        it('excludes a cross-surface bulk-publish project', () => {
            const reference = {
                path: `/content/dam/mas/nala/${BULK_PUBLISH_PROJECTS_FOLDER}/holiday-push`,
                model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
            };
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.true;
        });

        it('keeps an unparseable path rather than excluding it', () => {
            const reference = collection('/content/dam/mas/acom/weird-path');
            expect(isExcludedReference(reference, openFragmentTokens)).to.be.false;
        });
    });

    describe('isSelfLocaleVariationPath', () => {
        const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'my-card' };

        it('is true for a locale copy of the open fragment', () => {
            expect(isSelfLocaleVariationPath('/content/dam/mas/acom/fr_FR/my-card', openFragmentTokens)).to.be.true;
        });

        it('is false for a different fragment on the same surface', () => {
            expect(isSelfLocaleVariationPath('/content/dam/mas/acom/fr_FR/other-card', openFragmentTokens)).to.be.false;
        });

        it('is false for a path PATH_TOKENS cannot parse', () => {
            expect(isSelfLocaleVariationPath('/content/dam/mas/promotions/my-card', openFragmentTokens)).to.be.false;
        });
    });

    describe('getFragmentTokens', () => {
        it('returns the parsed path tokens of a well-formed fragment path', () => {
            expect(getFragmentTokens({ path: '/content/dam/mas/acom/en_US/my-card' })).to.deep.equal({
                surface: 'acom',
                parsedLocale: 'en_US',
                fragmentPath: 'my-card',
            });
        });

        it('falls back to the raw path without surface or locale when PATH_TOKENS cannot parse it', () => {
            const path = '/content/dam/mas/promotions/campaign-card';
            expect(getFragmentTokens({ path })).to.deep.equal({ surface: null, parsedLocale: null, fragmentPath: path });
        });
    });

    describe('chooseRepresentative', () => {
        const items = [
            { locale: 'fr_FR', id: 'fr-id' },
            { locale: 'en_US', id: 'en-id' },
            { locale: 'ja_JP', id: 'ja-id' },
        ];

        it('prefers the open fragment locale when present in the group', () => {
            expect(chooseRepresentative(items, 'ja_JP', 'en_US').id).to.equal('ja-id');
        });

        it('falls back to the surface default locale when the open locale is absent', () => {
            expect(chooseRepresentative(items, 'de_DE', 'en_US').id).to.equal('en-id');
        });

        it('falls back to the first item when neither locale is present', () => {
            expect(chooseRepresentative(items, 'de_DE', 'it_IT').id).to.equal('fr-id');
        });
    });

    describe('groupReferencesByCollection', () => {
        const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'my-card' };

        it('groups the same collection across locales into a single row', () => {
            const items = [
                {
                    path: '/content/dam/mas/acom/en_US/plans-two-wide-reflow-all',
                    id: 'en-id',
                    title: 'Plans',
                    status: 'PUBLISHED',
                },
                {
                    path: '/content/dam/mas/acom/fr_FR/plans-two-wide-reflow-all',
                    id: 'fr-id',
                    title: 'Plans FR',
                    status: 'DRAFT',
                },
                {
                    path: '/content/dam/mas/acom/ja_JP/plans-two-wide-reflow-all',
                    id: 'ja-id',
                    title: 'Plans JA',
                    status: 'DRAFT',
                },
            ];

            const groups = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(groups).to.deep.equal([
                {
                    title: 'Plans',
                    path: '/content/dam/mas/acom/en_US/plans-two-wide-reflow-all',
                    link: groups[0].link,
                    locales: ['en_US', 'fr_FR', 'ja_JP'],
                    via: [],
                },
            ]);
        });

        it('lists the variations a row was reached through once, across its locale copies', () => {
            const enCa = '/content/dam/mas/acom/en_CA/my-card';
            const enIe = '/content/dam/mas/acom/en_IE/my-card';
            const items = [
                { path: '/content/dam/mas/acom/en_CA/collection-a', id: 'ca-id', via: [enCa] },
                { path: '/content/dam/mas/acom/en_IE/collection-a', id: 'ie-id', via: [enIe, enCa] },
            ];

            const [row] = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(row.via).to.deep.equal([enCa, enIe]);
        });

        it('treats a row as direct when any locale copy references the card directly', () => {
            const items = [
                { path: '/content/dam/mas/acom/en_US/collection-a', id: 'us-id', via: [] },
                { path: '/content/dam/mas/acom/en_CA/collection-a', id: 'ca-id', via: ['/content/dam/mas/acom/en_CA/my-card'] },
            ];

            const [row] = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(row.via).to.deep.equal([]);
        });

        it('links a row through a resolved locale copy when the representative has no id', () => {
            const model = { path: COLLECTION_MODEL_PATH };
            const items = [
                { path: '/content/dam/mas/acom/en_US/collection-a', model },
                { path: '/content/dam/mas/acom/en_CA/collection-a', id: 'ca-id', model },
            ];

            const [row] = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(row.path).to.equal('/content/dam/mas/acom/en_US/collection-a');
            expect(hashParams(row.link)).to.include({ query: 'ca-id' });
        });

        it('keeps distinct collections in separate rows', () => {
            const items = [
                { path: '/content/dam/mas/acom/en_US/collection-a', id: 'a-id' },
                { path: '/content/dam/mas/acom/en_US/collection-b', id: 'b-id' },
            ];

            const groups = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(groups.map((group) => group.path)).to.deep.equal([
                '/content/dam/mas/acom/en_US/collection-a',
                '/content/dam/mas/acom/en_US/collection-b',
            ]);
        });

        it('keeps a path PATH_TOKENS cannot parse as its own row', () => {
            const items = [{ path: '/content/dam/mas/promotions/campaign-card', id: 'weird-id' }];

            const groups = groupReferencesByCollection(items, openFragmentTokens, 'en_US');

            expect(groups.map((group) => group.path)).to.deep.equal(['/content/dam/mas/promotions/campaign-card']);
        });
    });

    describe('groupFlatReferences', () => {
        it('lists one row per project', () => {
            const items = [
                {
                    path: `/content/dam/mas/acom/${BULK_PUBLISH_PROJECTS_FOLDER}/holiday-push`,
                    id: 'project-1',
                    title: 'Holiday Push',
                    status: 'PUBLISHED',
                    model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
                },
            ];

            const projects = groupFlatReferences(items);

            expect(projects).to.deep.equal([{ title: 'Holiday Push', path: items[0].path, link: null, via: [] }]);
        });

        it('deduplicates repeated project parents by path', () => {
            const item = {
                path: `/content/dam/mas/acom/${BULK_PUBLISH_PROJECTS_FOLDER}/holiday-push`,
                id: 'project-1',
                model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
            };

            const projects = groupFlatReferences([item, { ...item }]);

            expect(projects).to.have.lengthOf(1);
        });

        it('merges the via paths of repeated project parents', () => {
            const item = {
                path: `/content/dam/mas/acom/${BULK_PUBLISH_PROJECTS_FOLDER}/holiday-push`,
                id: 'project-1',
                model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
            };
            const enCa = '/content/dam/mas/acom/en_CA/my-card';
            const frFr = '/content/dam/mas/acom/fr_FR/my-card';

            const projects = groupFlatReferences([
                { ...item, via: [enCa] },
                { ...item, via: [frFr, enCa] },
            ]);

            expect(projects.map((project) => project.via)).to.deep.equal([[enCa, frFr]]);
        });
    });

    describe('fetchAllReferencingItems (cursor pagination)', () => {
        it('follows cursor until it is absent, assembling every page', async () => {
            const getReferencedByFragmentId = sandbox.stub();
            getReferencedByFragmentId
                .onCall(0)
                .resolves({ items: [{ id: 'ref-1' }, { id: 'ref-2' }], cursor: 'cursor-page-2' });
            getReferencedByFragmentId.onCall(1).resolves({ items: [{ id: 'ref-3' }], cursor: undefined });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const items = await fetchAllReferencingItems(aem, 'fragment-id');

            expect(items.map((item) => item.id)).to.deep.equal(['ref-1', 'ref-2', 'ref-3']);
            expect(getReferencedByFragmentId.calledTwice).to.be.true;
            expect(getReferencedByFragmentId.firstCall.args).to.deep.equal([
                'fragment-id',
                { cursor: undefined, limit: REFERENCED_BY_PAGE_LIMIT, abortController: undefined },
            ]);
            expect(getReferencedByFragmentId.secondCall.args[1].cursor).to.equal('cursor-page-2');
        });

        it('stops after a single page when no cursor is returned', async () => {
            const getReferencedByFragmentId = sandbox.stub().resolves({ items: [{ id: 'only-ref' }] });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const items = await fetchAllReferencingItems(aem, 'fragment-id');

            expect(items).to.deep.equal([{ id: 'only-ref' }]);
            expect(getReferencedByFragmentId.calledOnce).to.be.true;
        });

        it('passes the abort controller through to the aem layer', async () => {
            const getReferencedByFragmentId = sandbox.stub().resolves({ items: [] });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };
            const abortController = { signal: {} };

            await fetchAllReferencingItems(aem, 'fragment-id', { abortController });

            expect(getReferencedByFragmentId.firstCall.args[1].abortController).to.equal(abortController);
        });

        it(`rejects incomplete results after ${REFERENCED_BY_MAX_PAGES} pages`, async () => {
            const getReferencedByFragmentId = sandbox.stub().callsFake(async (id, { cursor }) => {
                if (getReferencedByFragmentId.callCount > REFERENCED_BY_MAX_PAGES) throw new Error('pagination is unbounded');
                return { items: [{ id: `ref-${cursor}` }], cursor: `${cursor ?? 0}+` };
            });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const result = await fetchAllReferencingItems(aem, 'fragment-id').catch((error) => error);
            expect(result).to.be.instanceOf(Error);
            expect(result.message).to.include('Reference lookup incomplete');

            expect(getReferencedByFragmentId.callCount).to.equal(REFERENCED_BY_MAX_PAGES);
        });

        it('rejects incomplete results when the server repeats a cursor', async () => {
            const getReferencedByFragmentId = sandbox.stub().callsFake(async () => {
                if (getReferencedByFragmentId.callCount > 2) throw new Error('a repeated cursor is followed');
                return { items: [{ id: 'ref' }], cursor: 'stuck' };
            });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const result = await fetchAllReferencingItems(aem, 'fragment-id').catch((error) => error);
            expect(result).to.be.instanceOf(Error);
            expect(result.message).to.include('Reference lookup incomplete');

            expect(getReferencedByFragmentId.callCount).to.equal(2);
        });
    });

    describe('getReferencingItems', () => {
        const collection = (path) => ({ path, model: { path: COLLECTION_MODEL_PATH } });
        const aemResolving = (items) => ({
            sites: { cf: { fragments: { getReferencedByFragmentId: sandbox.stub().resolves({ items }) } } },
        });

        it('drops self-locale variations and cross-surface clones, keeping the rest', async () => {
            const kept = collection('/content/dam/mas/acom/en_US/my-collection');
            const aem = aemResolving([
                kept,
                { path: '/content/dam/mas/acom/fr_FR/my-card', model: { path: CARD_MODEL_PATH } },
                collection('/content/dam/mas/nala/en_US/my-collection'),
            ]);

            const items = await getReferencingItems(aem, { id: 'card-id', path: '/content/dam/mas/acom/en_US/my-card' });

            expect(items).to.deep.equal([kept]);
        });

        it('fetches by fragment id with an abort controller of its own', async () => {
            const aem = aemResolving([]);

            await getReferencingItems(aem, { id: 'card-id', path: '/content/dam/mas/acom/en_US/my-card' });

            const [fragmentId, options] = aem.sites.cf.fragments.getReferencedByFragmentId.firstCall.args;
            expect(fragmentId).to.equal('card-id');
            expect(options.abortController).to.be.instanceOf(AbortController);
        });

        describe('shared lookup', () => {
            const card = { id: 'card-id', path: '/content/dam/mas/acom/en_US/my-card' };
            const kept = collection('/content/dam/mas/acom/en_US/my-collection');
            const aemPending = () => {
                let resolve;
                const getReferencedByFragmentId = sandbox.stub().callsFake(
                    (id, { abortController }) =>
                        new Promise((res, reject) => {
                            resolve = res;
                            abortController.signal.addEventListener('abort', () => reject(abortController.signal.reason));
                        }),
                );
                return {
                    aem: { sites: { cf: { fragments: { getReferencedByFragmentId } } } },
                    getReferencedByFragmentId,
                    resolve: (items) => resolve({ items }),
                };
            };

            it('sends one request for concurrent and later callers', async () => {
                const { aem, getReferencedByFragmentId, resolve } = aemPending();

                const first = getReferencingItems(aem, card);
                const second = getReferencingItems(aem, card);
                resolve([kept]);
                const results = await Promise.all([first, second, getReferencingItems(aem, card)]);

                expect(getReferencedByFragmentId.callCount).to.equal(1);
                expect(results).to.deep.equal([[kept], [kept], [kept]]);
            });

            it('gives each caller its own copies, so enriching them leaves the cached items untouched', async () => {
                const aem = aemResolving([collection('/content/dam/mas/acom/en_US/my-collection')]);

                const [first] = await getReferencingItems(aem, card);
                Object.assign(first, { id: 'resolved-id', availability: 'available' });

                expect(await getReferencingItems(aem, card)).to.deep.equal([kept]);
                expect(aem.sites.cf.fragments.getReferencedByFragmentId.callCount).to.equal(1);
            });

            it('does not reuse references after the AEM bucket changes behind the same proxy', async () => {
                const aem = aemResolving([kept]);
                aem.baseUrl = 'http://localhost:3000';
                aem.bucket = 'first';
                await getReferencingItems(aem, card);

                aem.bucket = 'second';
                aem.sites.cf.fragments.getReferencedByFragmentId.resolves({ items: [] });

                expect(await getReferencingItems(aem, card)).to.deep.equal([]);
            });

            it('does not reuse references when the IMS user changes and then switches back', async () => {
                const profile = Store.profile.get();
                const aem = aemResolving([kept]);
                try {
                    Store.profile.set({ userId: 'first' });
                    await getReferencingItems(aem, card);
                    Store.profile.set(null);
                    Store.profile.set({ userId: 'second' });
                    await getReferencingItems(aem, card);
                    aem.sites.cf.fragments.getReferencedByFragmentId.resolves({ items: [] });
                    Store.profile.set({ userId: 'first' });

                    expect(await getReferencingItems(aem, card)).to.deep.equal([]);
                } finally {
                    Store.profile.set(profile);
                }
            });

            it('bounds a hung shared request even with a timeout-less waiter and retries immediately', async () => {
                const clock = sandbox.useFakeTimers();
                const { aem, getReferencedByFragmentId } = aemPending();
                const dialog = new AbortController();
                const waiting = getReferencingItems(aem, card).catch((error) => error);
                const deleted = getReferencingItems(aem, card, { signal: dialog.signal }).catch((error) => error);
                dialog.abort(new DOMException('Delete timed out', 'TimeoutError'));

                await clock.tickAsync(REFERENCE_REQUEST_TIMEOUT_MS);

                expect(getReferencedByFragmentId.firstCall.args[1].abortController.signal.aborted).to.equal(true);
                expect((await waiting).name).to.equal('TimeoutError');
                expect((await deleted).name).to.equal('TimeoutError');
                getReferencedByFragmentId.resolves({ items: [kept] });
                expect(await getReferencingItems(aem, card)).to.deep.equal([kept]);
                expect(getReferencedByFragmentId.callCount).to.equal(2);
            });

            it('rejects at once for an already aborted signal, without a request', async () => {
                const { aem, getReferencedByFragmentId } = aemPending();
                const abortController = new AbortController();
                abortController.abort(new Error('closed'));

                const error = await getReferencingItems(aem, card, { signal: abortController.signal }).catch((e) => e);

                expect(error.message).to.equal('closed');
                expect(getReferencedByFragmentId.called).to.equal(false);
            });

            it('retries after a failed lookup', async () => {
                const getReferencedByFragmentId = sandbox.stub();
                getReferencedByFragmentId.onFirstCall().rejects(new Error('503'));
                getReferencedByFragmentId.onSecondCall().resolves({ items: [kept] });
                const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

                const error = await getReferencingItems(aem, card).catch((e) => e);

                expect(error.message).to.equal('503');
                expect(await getReferencingItems(aem, card)).to.deep.equal([kept]);
            });

            it('does not reuse a lookup from another AEM client', async () => {
                const first = aemResolving([kept]);
                const second = aemResolving([]);

                await getReferencingItems(first, card);

                expect(await getReferencingItems(second, card)).to.deep.equal([]);
                expect(second.sites.cf.fragments.getReferencedByFragmentId.calledOnce).to.equal(true);
            });

            for (const [field, initial, changed] of [
                ['baseUrl', 'https://author.example', 'https://other-author.example'],
                ['headers', { Authorization: 'Bearer first-user' }, { Authorization: 'Bearer second-user' }],
            ]) {
                it(`does not reuse a lookup after the AEM ${field} changes`, async () => {
                    const aem = aemResolving([kept]);
                    aem[field] = initial;
                    await getReferencingItems(aem, card);
                    aem[field] = changed;
                    aem.sites.cf.fragments.getReferencedByFragmentId.resolves({ items: [] });

                    expect(await getReferencingItems(aem, card)).to.deep.equal([]);
                    expect(aem.sites.cf.fragments.getReferencedByFragmentId.callCount).to.equal(2);
                });
            }

            it('looks up again after clearReferencesCache or once the TTL has passed', async () => {
                const clock = sandbox.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
                const aem = aemResolving([kept]);
                const { getReferencedByFragmentId } = aem.sites.cf.fragments;

                await getReferencingItems(aem, card);
                clearReferencesCache();
                await getReferencingItems(aem, card);
                clock.tick(REFERENCES_CACHE_TTL_MS + 1);
                await getReferencingItems(aem, card);

                expect(getReferencedByFragmentId.callCount).to.equal(3);
            });

            const writes = [
                ['raw save / version-page restore', (aem, fragment) => aem.sites.cf.fragments.save(fragment)],
                ['classic copy', (aem, fragment) => aem.sites.cf.fragments.copy(fragment)],
                ['copy to folder', (aem, fragment) => aem.sites.cf.fragments.copyToFolder(fragment, '/content/dam/mas/acom')],
                ['create', (aem, fragment) => aem.sites.cf.fragments.create(fragment)],
                ['delete', (aem, fragment) => aem.sites.cf.fragments.delete(fragment)],
                ['force delete / promo delete', (aem, fragment) => aem.sites.cf.fragments.forceDelete(fragment)],
                ['API version restore', (aem, fragment) => aem.sites.cf.fragments.restoreVersion(fragment.id, 'version')],
                [
                    'parent variation update',
                    (aem, fragment) => aem.updateParentVariations(fragment, '/content/dam/mas/acom/fr_FR/card'),
                ],
                ['tag save', (aem, fragment) => aem.saveTags({ ...fragment, newTags: ['mas:promotion/test'] })],
                ['validated tag save', (aem, fragment) => aem.saveValidTags(fragment.id, ['mas:promotion/test'])],
            ];
            for (const [name, write] of writes) {
                it(`invalidates references at the underlying ${name} boundary`, async () => {
                    const aem = new AEM('test');
                    const fragment = {
                        ...card,
                        title: 'Card',
                        parentPath: '/content/dam/mas/acom/en_US',
                        model: { id: 'model' },
                        fields: [],
                        etag: 'etag',
                    };
                    sandbox.stub(aem, 'getCsrfToken').resolves('csrf');
                    sandbox.stub(aem, 'getFragmentWithEtag').resolves(fragment);
                    sandbox.stub(aem, 'getFragmentByPath').resolves(fragment);
                    sandbox.stub(aem, 'getFragment').resolves(fragment);
                    sandbox.stub(aem, 'pollCreatedFragment').resolves(fragment);
                    sandbox.stub(aem, 'pollUpdatedFragment').resolves(fragment);
                    sandbox.stub(aem, 'ensureFolderExists').resolves();
                    sandbox.stub(aem, 'generateUniqueName').resolves({ name: 'copy' });
                    sandbox.stub(aem, 'wait').resolves();
                    sandbox.stub(aem.sites.cf.fragments, 'getById').resolves(fragment);
                    sandbox
                        .stub(window, 'fetch')
                        .callsFake(
                            async (url) =>
                                new Response(
                                    url === aem.wcmcommandUrl
                                        ? `<div id="Message">${card.path}-copy</div>`
                                        : JSON.stringify(fragment),
                                    { headers: { Etag: 'etag' } },
                                ),
                        );
                    const getReferencedByFragmentId = sandbox
                        .stub(aem.sites.cf.fragments, 'getReferencedByFragmentId')
                        .resolves({ items: [kept] });
                    await getReferencingItems(aem, card);

                    await write(aem, fragment);
                    getReferencedByFragmentId.resolves({ items: [] });

                    expect(await getReferencingItems(aem, card)).to.deep.equal([]);
                });
            }

            it('invalidates after a committed save even if its follow-up polling fails', async () => {
                const aem = new AEM('test');
                sandbox.stub(window, 'fetch').resolves({ ok: true });
                sandbox.stub(aem, 'pollUpdatedFragment').rejects(new Error('Polling failed'));
                const getReferencedByFragmentId = sandbox
                    .stub(aem.sites.cf.fragments, 'getReferencedByFragmentId')
                    .resolves({ items: [kept] });
                await getReferencingItems(aem, card);

                const error = await aem.saveFragment({ ...card, fields: [] }, { refetchEtag: false }).catch((e) => e);
                expect(error.message).to.equal('Polling failed');
                getReferencedByFragmentId.resolves({ items: [] });

                expect(await getReferencingItems(aem, card)).to.deep.equal([]);
            });
        });

        it('skips the surface-based exclusions when the open fragment path is unparseable', async () => {
            const items = [
                collection('/content/dam/mas/nala/en_US/my-collection'),
                collection('/content/dam/mas/acom/en_US/campaign-card'),
            ];

            const result = await getReferencingItems(aemResolving(items), {
                id: 'card-id',
                path: '/content/dam/mas/promotions/campaign-card',
            });

            expect(result).to.deep.equal(items);
        });
    });

    describe('findPromotionProjectsByTags', () => {
        const spring = { id: 'spring-id', tags: [{ id: 'mas:promotion/springsale' }] };
        const summer = { id: 'summer-id', tags: [{ id: 'mas:promotion/summersale' }] };
        const springTag = { tagId: 'mas:promotion/springsale', via: ['/content/dam/mas/acom/en_US/spring-card'] };
        const summerTag = { tagId: 'mas:promotion/summersale', via: ['/content/dam/mas/acom/en_US/summer-card'] };

        it('matches a single promotion tag and preserves its metadata', async () => {
            const loadPromotionProjects = sandbox.stub().resolves([summer, spring]);

            const result = await findPromotionProjectsByTags([springTag], loadPromotionProjects);

            expect(result).to.deep.equal({ matches: [{ ...springTag, project: spring }], failed: false });
        });

        it('matches multiple promotion tags in tag order while loading projects once', async () => {
            const loadPromotionProjects = sandbox.stub().resolves([summer, spring]);

            const result = await findPromotionProjectsByTags([springTag, summerTag], loadPromotionProjects);

            expect(result).to.deep.equal({
                matches: [
                    { ...springTag, project: spring },
                    { ...summerTag, project: summer },
                ],
                failed: false,
            });
            expect(loadPromotionProjects.calledOnce).to.be.true;
        });

        it('keeps matching projects when only some promotion tags match', async () => {
            const loadPromotionProjects = sandbox.stub().resolves([summer, spring]);

            const result = await findPromotionProjectsByTags(
                [{ tagId: 'mas:promotion/missing' }, summerTag, { tagId: 'mas:promotion/spring' }],
                loadPromotionProjects,
            );

            expect(result).to.deep.equal({ matches: [{ ...summerTag, project: summer }], failed: false });
        });
    });

    describe('findPromotionProjectForVariation', () => {
        const promoVariation = { tags: [{ id: 'mas:promotion/augdemo' }] };
        const project = (id, promoName) => ({ id, tags: [{ id: `mas:promotion/${promoName}` }] });

        it('resolves the project whose promotion tag matches the variation', async () => {
            const augdemo = project('aug-id', 'augdemo');
            const loadPromotionProjects = sandbox.stub().resolves([project('spring-id', 'springsale'), augdemo]);

            const result = await findPromotionProjectForVariation(promoVariation, loadPromotionProjects);

            expect(result).to.deep.equal({ project: augdemo, failed: false });
        });

        it('resolves no project when none carries the variation tag', async () => {
            const loadPromotionProjects = sandbox.stub().resolves([project('spring-id', 'springsale')]);

            const result = await findPromotionProjectForVariation(promoVariation, loadPromotionProjects);

            expect(result).to.deep.equal({ project: null, failed: false });
        });

        it('does not load projects for a fragment without a promotion tag', async () => {
            const loadPromotionProjects = sandbox.stub().resolves([]);

            const result = await findPromotionProjectForVariation({ tags: [] }, loadPromotionProjects);

            expect(result).to.deep.equal({ project: null, failed: false });
            expect(loadPromotionProjects.called).to.be.false;
        });

        it('resolves no project when no loader is provided', async () => {
            expect(await findPromotionProjectForVariation(promoVariation)).to.deep.equal({ project: null, failed: false });
        });

        it('reports a failed lookup instead of throwing', async () => {
            sandbox.stub(console, 'error');
            const loadPromotionProjects = sandbox.stub().rejects(new Error('promotions 500'));

            const result = await findPromotionProjectForVariation(promoVariation, loadPromotionProjects);

            expect(result).to.deep.equal({ project: null, failed: true });
        });
    });

    describe('bucketReferences', () => {
        const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'my-card' };
        const reference = (id, modelPath) => ({ id, path: `/content/dam/mas/acom/en_US/${id}`, model: { path: modelPath } });

        it('returns only non-empty buckets in display order', () => {
            const items = [
                reference('translation', TRANSLATION_PROJECT_MODEL_PATH),
                reference('collection', COLLECTION_MODEL_PATH),
            ];

            const buckets = bucketReferences(items, openFragmentTokens, 'en_US');

            expect(buckets.map((b) => b.key)).to.deep.equal(['collections', 'localizationProjects']);
        });

        it('adds the resolved promotion project to the promo bucket', () => {
            const promotionProject = { id: 'promo-id', path: '/content/dam/mas/promotions/augdemo', title: 'AugDemo' };

            const [promoBucket] = bucketReferences([], openFragmentTokens, 'en_US', promotionProject);

            expect(promoBucket.key).to.equal('promoProjects');
            expect(promoBucket.rows[0].title).to.equal('AugDemo');
        });

        [
            ['bulkPublishProjects', BULK_PUBLISH_PROJECT_MODEL_PATH, PAGE_NAMES.BULK_PUBLISH_EDITOR, 'bulkPublishProjectId'],
            ['promoProjects', PROMOTION_MODEL_PATH, PAGE_NAMES.PROMOTIONS_EDITOR, 'promotionId'],
            ['localizationProjects', TRANSLATION_PROJECT_MODEL_PATH, PAGE_NAMES.TRANSLATION_EDITOR, 'translationProjectId'],
        ].forEach(([key, modelPath, page, param]) => {
            it(`links a ${key} row to ${page} on the open fragment surface`, () => {
                const [projectBucket] = bucketReferences([reference('proj-1', modelPath)], openFragmentTokens, 'en_US');

                expect(projectBucket.key).to.equal(key);
                expect(hashParams(projectBucket.rows[0].link)).to.deep.equal({
                    page,
                    [param]: 'proj-1',
                    path: 'acom',
                });
            });
        });

        it('leaves other references unlinked', () => {
            const [otherBucket] = bucketReferences([reference('unknown', '/conf/x')], openFragmentTokens, 'en_US');

            expect(otherBucket.key).to.equal('other');
            expect(otherBucket.rows[0].link).to.equal(null);
        });
    });

    describe('getReferencingFragments', () => {
        const fragment = { id: 'card-id', path: '/content/dam/mas/acom/en_US/my-card', locale: 'en_US' };
        const bucket = (result, key) => result.buckets.find((b) => b.key === key);
        const coll = (locale, id, title, status, surface = 'acom') => ({
            path: `/content/dam/mas/${surface}/${locale}/plans-two-wide-reflow-all`,
            id,
            title,
            status,
            model: { path: COLLECTION_MODEL_PATH },
        });

        it('excludes false positives and buckets the rest by type in display order', async () => {
            const referencedBy = [
                coll('en_US', 'coll-en', 'Plans', 'PUBLISHED'),
                coll('fr_FR', 'coll-fr', 'Plans FR', 'DRAFT'),
                { path: '/content/dam/mas/acom/fr_FR/my-card', id: 'self-locale-variation', model: { path: CARD_MODEL_PATH } },
                coll('en_US', 'cross-surface', 'Plans', 'PUBLISHED', 'nala'),
                {
                    path: `/content/dam/mas/acom/${BULK_PUBLISH_PROJECTS_FOLDER}/holiday-push`,
                    id: 'project-1',
                    title: 'Holiday Push',
                    status: 'PUBLISHED',
                    model: { path: BULK_PUBLISH_PROJECT_MODEL_PATH },
                },
                {
                    path: '/content/dam/mas/promotions/summer-sale',
                    id: 'promo-proj',
                    title: 'Summer',
                    model: { path: PROMOTION_MODEL_PATH },
                },
                {
                    path: '/content/dam/mas/acom/translations/loc-1',
                    id: 'loc-proj',
                    title: 'Loc',
                    model: { path: TRANSLATION_PROJECT_MODEL_PATH },
                },
            ];
            const getReferencedByFragmentId = sandbox.stub().resolves({ items: referencedBy });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const result = await getReferencingFragments(aem, fragment);

            expect(getReferencedByFragmentId.calledWith('card-id')).to.be.true;
            expect(result.buckets.map((b) => b.key)).to.deep.equal([
                'collections',
                'promoProjects',
                'bulkPublishProjects',
                'localizationProjects',
            ]);
            const collections = bucket(result, 'collections');
            expect(collections.label).to.equal('Collections');
            expect(collections.rows).to.have.lengthOf(1);
            expect(collections.rows[0].path).to.equal('/content/dam/mas/acom/en_US/plans-two-wide-reflow-all');
            expect(bucket(result, 'bulkPublishProjects').rows[0].title).to.equal('Holiday Push');
            expect(bucket(result, 'promoProjects').rows[0].link).to.include('promotionId=promo-proj');
            expect(bucket(result, 'localizationProjects').rows[0].link).to.include('translationProjectId=loc-proj');
        });

        it('lists collection variations that hold the card as collections of their own', async () => {
            const referencedBy = [
                {
                    path: `/content/dam/mas/acom/en_US/${PZN_FOLDER}/black-friday/my-collection`,
                    id: 'pzn-collection',
                    model: { path: COLLECTION_MODEL_PATH },
                },
                {
                    path: `/content/dam/mas/acom/en_US/${PROMOTIONS_PATH_PREFIX}black-friday/my-collection`,
                    id: 'promo-collection',
                    model: { path: COLLECTION_MODEL_PATH },
                },
            ];
            const getReferencedByFragmentId = sandbox.stub().resolves({ items: referencedBy });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const result = await getReferencingFragments(aem, fragment);

            expect(bucket(result, 'collections').rows.map((row) => row.path)).to.deep.equal(
                referencedBy.map((item) => item.path),
            );
        });

        describe('promo variations', () => {
            const promoVariation = {
                id: 'variation-id',
                path: `/content/dam/mas/sandbox/en_US/${PROMOTIONS_PATH_PREFIX}augdemo/marquee`,
                tags: [{ id: 'mas:promotion/augdemo' }],
            };
            const project = (id, promoName) => ({
                id,
                path: `/content/dam/mas/promotions/${promoName}`,
                title: promoName,
                tags: [{ id: `mas:promotion/${promoName}` }],
            });
            const noReferences = () => ({
                sites: { cf: { fragments: { getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }) } } },
            });

            it('lists the project a promo variation belongs to, which referencedBy never returns', async () => {
                const loadPromotionProjects = sandbox
                    .stub()
                    .resolves([project('other-id', 'springsale'), project('aug-id', 'augdemo')]);

                const result = await getReferencingFragments(noReferences(), promoVariation, { loadPromotionProjects });

                const [row] = bucket(result, 'promoProjects').rows;
                expect(row.link).to.include('promotionId=aug-id');
            });

            it('does not load promotion projects for a fragment without a promotion tag', async () => {
                const loadPromotionProjects = sandbox.stub().resolves([]);

                await getReferencingFragments(noReferences(), fragment, { loadPromotionProjects });

                expect(loadPromotionProjects.called).to.be.false;
            });

            describe('when the promotion-project lookup rejects', () => {
                const withCollection = () => ({
                    sites: {
                        cf: {
                            fragments: {
                                getReferencedByFragmentId: sandbox
                                    .stub()
                                    .resolves({ items: [coll('en_US', 'coll-en', 'Plans', 'PUBLISHED', 'sandbox')] }),
                            },
                        },
                    },
                });
                const rejectingLoader = () => sandbox.stub().rejects(new Error('promotions 500'));

                beforeEach(() => {
                    sandbox.stub(console, 'error');
                });

                it('keeps the references that were already fetched', async () => {
                    const result = await getReferencingFragments(withCollection(), promoVariation, {
                        loadPromotionProjects: rejectingLoader(),
                    });

                    expect(result.buckets.map((b) => b.key)).to.deep.equal(['collections']);
                });

                it('flags the lookup failure', async () => {
                    const result = await getReferencingFragments(withCollection(), promoVariation, {
                        loadPromotionProjects: rejectingLoader(),
                    });

                    expect(result.promotionLookupFailed).to.be.true;
                });
            });
        });

        it('returns no buckets and no lookup failure when there are no references', async () => {
            const getReferencedByFragmentId = sandbox.stub().resolves({ items: [] });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };
            expect(await getReferencingFragments(aem, fragment)).to.deep.equal({ buckets: [], promotionLookupFailed: false });
        });

        it('assembles references across multiple pages before filtering and grouping', async () => {
            const getReferencedByFragmentId = sandbox.stub();
            getReferencedByFragmentId.onCall(0).resolves({
                items: [coll('en_US', 'a-id', 'A', 'PUBLISHED')],
                cursor: 'page-2',
            });
            getReferencedByFragmentId.onCall(1).resolves({ items: [coll('fr_FR', 'a-fr-id', 'A', 'DRAFT')] });
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };

            const result = await getReferencingFragments(aem, fragment);

            expect(getReferencedByFragmentId.calledTwice).to.be.true;
            expect(bucket(result, 'collections').rows.map((row) => row.path)).to.deep.equal([
                '/content/dam/mas/acom/en_US/plans-two-wide-reflow-all',
            ]);
        });
    });

    describe('review coverage: links, default-locale representative, error propagation', () => {
        const collItem = (locale, id) => ({
            type: 'content-fragment',
            title: `Plans All ${locale}`,
            path: `/content/dam/mas/acom/${locale}/plans-all`,
            status: 'PUBLISHED',
            id,
            model: { path: COLLECTION_MODEL_PATH },
        });

        it('picks the default-locale representative when the open locale is absent, and builds its deep link', () => {
            // open fragment is an acom en_US card; user viewing fr_CA, whose acom default locale is fr_FR
            const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'some-card' };
            const items = [collItem('en_US', 'en1'), collItem('fr_FR', 'fr1'), collItem('de_DE', 'de1')];
            const [group] = groupReferencesByCollection(items, openFragmentTokens, 'fr_CA');
            // fr_CA is absent → falls back to the surface default (fr_FR), NOT items[0] (en_US)
            expect(group.path).to.equal('/content/dam/mas/acom/fr_FR/plans-all');
            // link-ready: the headline feature of the GET-by-id endpoint
            expect(hashParams(group.link).query).to.equal('fr1');
        });

        it('links a collection row on its surface, not its DAM path', () => {
            const openFragmentTokens = { surface: 'acom', parsedLocale: 'en_US', fragmentPath: 'some-card' };
            const [group] = groupReferencesByCollection([collItem('en_US', 'en1')], openFragmentTokens, 'en_US');
            expect(hashParams(group.link).path).to.equal('acom');
        });

        it('propagates an error from getReferencedByFragmentId (never swallows to empty)', async () => {
            const getReferencedByFragmentId = sandbox
                .stub()
                .rejects(new Error('Failed to get referenced by fragment id: 403 Forbidden'));
            const aem = { sites: { cf: { fragments: { getReferencedByFragmentId } } } };
            let threw = false;
            try {
                await getReferencingFragments(aem, { id: 'card1', path: '/content/dam/mas/acom/en_US/card1' });
            } catch (error) {
                threw = true;
                expect(error.message).to.include('403');
            }
            expect(threw).to.be.true;
        });
    });
});
