import { expect, fixture, fixtureSync, html, nextFrame, waitUntil } from '@open-wc/testing';
import sinon from 'sinon';
import { sendKeys } from '@web/test-runner-commands';
import '../src/swc.js';
import '../src/mas-fragment-editor.js';
import MasFragmentEditor, { snapFilterToPathDefault, syncGroupedPreviewLocale } from '../src/mas-fragment-editor.js';
import Store from '../src/store.js';
import { Fragment } from '../src/aem/fragment.js';
import { MasRepository } from '../src/mas-repository.js';
import { MasPublishDialog } from '../src/publish/mas-publish-dialog.js';
import { MasPublishStagedDialog } from '../src/publish/mas-publish-staged-dialog.js';
import { MasReferenceDiagnosisDialog } from '../src/publish/mas-reference-diagnosis-dialog.js';
import { FragmentStore } from '../src/reactivity/fragment-store.js';
import generateFragmentStore from '../src/reactivity/source-fragment-store.js';
import {
    PAGE_NAMES,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    PROMOTION_MODEL_ID,
    ODIN_PREVIEW_ORIGIN,
    COMPARE_CHART_FIELD,
    STAGED,
} from '../src/constants.js';
import router from '../src/router.js';
import Events from '../src/events.js';
import { extractLocaleFromPath } from '../src/utils.js';
import { nothing, render } from 'lit';
import { makeSearchStub } from './helpers/aem-tag-fetch.js';
import {
    clearReferencesCache,
    getReferencesCacheGeneration,
    REFERENCES_CACHE_TTL_MS,
} from '../src/references/references-repository.js';
import { DELETE_IMPACT_TIMEOUT_MS } from '../src/references/delete-impact.js';

describe('MasFragmentEditor', () => {
    let sandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        Store.page.value = PAGE_NAMES.FRAGMENT_EDITOR;
    });

    afterEach(() => {
        clearReferencesCache();
        sandbox.restore();
    });

    function createEditor({ resolveHydratedParentFragment, aem, getLocaleDefaultFragmentAsync } = {}) {
        const editor = new MasFragmentEditor();
        const repository = {
            resolveHydratedParentFragment: resolveHydratedParentFragment || sandbox.stub().resolves(null),
            aem: aem || {
                sites: {
                    cf: {
                        fragments: {
                            getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                            getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                        },
                    },
                },
            },
            loadPromotions: sandbox.stub().resolves(),
        };

        sandbox.stub(editor, 'repository').get(() => repository);

        editor.editorContextStore = {
            localeDefaultFragment: null,
            defaultLocaleId: null,
            parentFetchPromise: null,
            notify: sandbox.stub(),
            setParent(parentData) {
                if (!parentData) return;
                this.localeDefaultFragment = parentData;
                this.defaultLocaleId = parentData.id;
                this.parentFetchPromise = Promise.resolve(parentData);
                this.notify();
            },
            getLocaleDefaultFragmentAsync: getLocaleDefaultFragmentAsync || sandbox.stub().resolves(null),
        };

        return { editor, repository };
    }

    describe('grouped variation parent resolution', () => {
        it('resolves parent through promo variation resolver for promo paths', async () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card';
            const parentPath = '/content/dam/mas/sandbox/en_US/my-card';
            const parentData = { id: 'default-id', path: parentPath };
            const resolveGroupedStub = sandbox.stub().resolves(null);
            const { editor } = createEditor({
                resolveHydratedParentFragment: resolveGroupedStub,
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                getById: sandbox.stub().resolves({
                                    id: 'promo-var-id',
                                    path: promoPath,
                                    tags: [{ id: 'mas:promotion/back-to-school' }],
                                }),
                                getByPath: sandbox.stub().withArgs(parentPath).resolves(parentData),
                                getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                            },
                        },
                    },
                },
            });
            editor.inEdit.value = { get: () => ({ id: 'promo-var-id' }) };

            const result = await editor.resolveVariationParentFragment(promoPath);

            expect(result).to.deep.equal({ ...parentData, promoVariationProbeNotNeeded: true });
            expect(resolveGroupedStub.called).to.be.false;
            expect(editor.editorContextStore.defaultLocaleId).to.equal('default-id');
        });

        it('polls grouped references every second for up to 15 seconds', async () => {
            const clock = sandbox.useFakeTimers();
            const resolveHydratedParentFragment = sandbox.stub().resolves(null);
            const { editor } = createEditor({ resolveHydratedParentFragment });

            const resultPromise = editor.pollGroupedVariationParentReference('/content/dam/mas/sandbox/en_US/pac/pzn/grouped');
            await clock.tickAsync(15000);
            const result = await resultPromise;

            expect(result).to.be.null;
            expect(resolveHydratedParentFragment.callCount).to.equal(16);
        });

        it('resolves parent when a grouped variation reference appears during polling', async () => {
            const clock = sandbox.useFakeTimers();
            const groupedPath = '/content/dam/mas/sandbox/en_US/pac/pzn/grouped';
            const parentData = { id: 'parent-fragment-id', path: '/content/dam/mas/sandbox/en_US/pac/default-fragment' };
            const resolveHydratedParentFragment = sandbox.stub();
            resolveHydratedParentFragment.onCall(0).resolves(null);
            resolveHydratedParentFragment.onCall(1).resolves(parentData);
            const { editor } = createEditor({ resolveHydratedParentFragment });

            const resultPromise = editor.pollGroupedVariationParentReference(groupedPath);
            await clock.tickAsync(1000);
            const result = await resultPromise;

            expect(result).to.deep.equal(parentData);
            expect(resolveHydratedParentFragment.callCount).to.equal(2);
            expect(resolveHydratedParentFragment.alwaysCalledWith(groupedPath)).to.be.true;
            expect(editor.editorContextStore.defaultLocaleId).to.equal('parent-fragment-id');
            expect(editor.editorContextStore.localeDefaultFragment).to.deep.equal(parentData);
        });

        it('sets orphan warning message when grouped variation remains unreferenced', async () => {
            const { editor } = createEditor();
            sandbox.stub(editor, 'pollGroupedVariationParentReference').resolves(null);

            const result = await editor.resolveVariationParentFragment('/content/dam/mas/sandbox/en_US/pac/pzn/grouped');

            expect(result).to.be.null;
            expect(editor.groupedVariationOrphanMessage).to.equal(
                'No default-locale fragment currently references this grouped variation. Inheritance cannot be resolved, and this fragment may be orphaned.',
            );
        });

        it('clears orphan message when resolving a locale variation path', async () => {
            const localePath = '/content/dam/mas/sandbox/de_DE/my-card';
            const { editor } = createEditor();
            editor.groupedVariationOrphanMessage =
                'No default-locale fragment currently references this grouped variation. Inheritance cannot be resolved, and this fragment may be orphaned.';

            const result = await editor.resolveVariationParentFragment(localePath);

            expect(result).to.be.null;
            expect(editor.groupedVariationOrphanMessage).to.be.null;
        });

        it('renders orphan grouped-variation state as a panel', () => {
            const { editor } = createEditor();
            editor.groupedVariationOrphanMessage =
                'No default-locale fragment currently references this grouped variation. Inheritance cannot be resolved, and this fragment may be orphaned.';

            const panel = editor.orphanGroupedVariationState;
            const markup = panel.strings.join('');

            expect(markup).to.include('orphan-grouped-variation-panel');
            expect(markup).to.include('Parent reference missing for this grouped variation.');
        });
    });

    it('renders the masked editor skeleton (not a blocking spinner) when no fragment', async () => {
        const el = await fixture(html`<mas-fragment-editor></mas-fragment-editor>`);
        expect(el.querySelector('#loading-state')).to.not.exist;
        expect(el.querySelector('.form-skeleton')).to.exist;
        expect(el.querySelector('.preview-skeleton')).to.exist;
    });

    it('extracts locale from path', async () => {
        expect(extractLocaleFromPath('/content/dam/mas/surface/en_US/fragment')).to.equal('en_US');
    });

    it('does not derive variation dialog offerData from fragment path', () => {
        const el = document.createElement('mas-fragment-editor');
        const fragment = new Fragment({
            id: 'test-id',
            path: '/content/dam/mas/surface/en_US/pac/fragment',
            fields: [],
            references: [],
        });
        el.inEdit.value = { get: () => fragment };

        expect(el.variationDialogOfferData).to.be.undefined;
    });

    it('calculates preview attributes correctly', async () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [
                { name: 'variant', values: ['plans'] },
                { name: 'size', values: ['wide'] },
                { name: 'cardName', values: ['Test Card'] },
            ],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        const mockMapping = { size: ['wide', 'standard'] };
        if (!customElements.get('merch-card')) {
            customElements.define(
                'merch-card',
                class extends HTMLElement {
                    static getFragmentMapping() {
                        return mockMapping;
                    }
                },
            );
        }

        const attrs = el.previewAttributes;
        expect(attrs.variant).to.equal('plans');
        expect(attrs.size).to.equal('wide');
        expect(attrs.name).to.equal('Test Card');
    });

    it('calculates preview CSS custom properties', async () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [
                { name: 'backgroundColor', values: ['gray-100'] },
                { name: 'borderColor', values: ['transparent'] },
            ],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        const css = el.previewCSSCustomProperties;
        expect(css).to.contain('--merch-card-custom-background-color: var(--spectrum-gray-100)');
        expect(css).to.contain('--consonant-merch-card-border-color: transparent');
    });

    it('adds transparent whats-included divider to preview CSS custom properties', () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [{ name: 'whatsIncludedDividerColor', values: ['transparent'] }],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewCSSCustomProperties).to.contain('--consonant-merch-card-whats-included-divider-color: transparent');
    });

    it('adds non-gradient whats-included divider as var() in preview CSS custom properties', () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [{ name: 'whatsIncludedDividerColor', values: ['gray-100'] }],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewCSSCustomProperties).to.contain(
            '--consonant-merch-card-whats-included-divider-color: var(--gray-100)',
        );
    });

    it('omits gradient divider from preview CSS (attribute-only tokens)', () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [{ name: 'whatsIncludedDividerColor', values: ['gradient-purple-blue'] }],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewCSSCustomProperties).to.not.contain('--consonant-merch-card-whats-included-divider-color');
    });

    it('prefers markup whats-included divider over fragment field for preview attribute', () => {
        const html = '<merch-whats-included whats-included-divider-color="spectrum-green-900-plans"></merch-whats-included>';
        const fragment = new Fragment({
            id: 'test-id',
            fields: [
                { name: 'whatsIncluded', values: [html] },
                { name: 'whatsIncludedDividerColor', values: ['spectrum-yellow-300-plans'] },
            ],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewWhatsIncludedDividerAttribute).to.equal('spectrum-green-900-plans');
    });

    it('exposes gradient divider on previewWhatsIncludedDividerAttribute', () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [{ name: 'whatsIncludedDividerColor', values: ['gradient-purple-blue'] }],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewWhatsIncludedDividerAttribute).to.equal('gradient-purple-blue');
    });

    it('returns empty previewWhatsIncludedDividerAttribute for non-spectrum tokens', () => {
        const fragment = new Fragment({
            id: 'test-id',
            fields: [{ name: 'whatsIncludedDividerColor', values: ['gray-100'] }],
        });
        const el = document.createElement('mas-fragment-editor');
        el.inEdit.value = { get: () => fragment };

        expect(el.previewWhatsIncludedDividerAttribute).to.equal('');
    });

    describe('initFragment', () => {
        let el;
        let mockRepo;
        let originalStoreState;

        const fragmentPath = (locale, slug) => `/content/dam/mas/s/${locale}/${slug}`;
        const createFragmentData = ({ id, locale = 'en_US', slug = 'fragment' } = {}) => ({
            id,
            path: fragmentPath(locale, slug),
            fields: [],
            references: [],
            model: { path: CARD_MODEL_PATH },
        });

        const createEditorContextStore = () => ({
            localeDefaultFragment: null,
            defaultLocaleId: null,
            parentFetchPromise: null,
            loadFragmentContext: sandbox.stub().resolves(),
            isVariation: sandbox.stub().returns(false),
            isFragmentTranslatable: true,
            detectVariationFromPath: sandbox.stub().returns({ isVariation: false, defaultLocale: null }),
            setParent(parentData) {
                if (!parentData) return;
                this.localeDefaultFragment = parentData;
                this.defaultLocaleId = parentData.id;
                this.parentFetchPromise = Promise.resolve(parentData);
            },
            getLocaleDefaultFragmentAsync: sandbox.stub().resolves(null),
        });

        const disposePreviewStore = (store) => {
            store?.previewStore?.dispose?.();
        };

        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            mockRepo = {
                refreshFragment: sandbox.stub().resolves(),
                loadPreviewPlaceholders: sandbox.stub().resolves(),
                loadPromotions: sandbox.stub().resolves(),
                search: { value: { path: 'sandbox' } },
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                getById: sandbox.stub(),
                                getTranslations: sandbox.stub().resolves({ languageCopies: [] }),
                                getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                                getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                            },
                        },
                    },
                },
            };
            sandbox.stub(el, 'repository').get(() => mockRepo);
            sandbox.stub(el.reactiveController, 'updateStores');
            sandbox.stub(el, 'dispatchFragmentLoaded');
            sandbox.stub(el, 'updateTranslatedLocalesStore').resolves();
            el.editorContextStore = createEditorContextStore();

            originalStoreState = {
                listData: Store.fragments.list.data.get(),
                inEdit: Store.fragments.inEdit.get(),
                fragmentId: Store.fragmentEditor.fragmentId.get(),
                loading: Store.fragmentEditor.loading.get(),
                search: structuredClone(Store.search.get()),
                filters: structuredClone(Store.filters.get()),
                translatedLocales: Store.fragmentEditor.translatedLocales.get(),
                placeholdersPreview: Store.placeholders.previewByLocale.get(),
                profile: Store.profile.get(),
                users: Store.users.get(),
            };

            Store.fragments.list.data.value = [];
            Store.fragments.inEdit.value = null;
            Store.fragmentEditor.fragmentId.value = null;
            Store.fragmentEditor.loading.value = false;
            Store.search.value = {};
            Store.filters.value = { locale: 'en_US' };
            Store.fragmentEditor.translatedLocales.value = null;
            Store.placeholders.previewByLocale.value = {};
        });

        afterEach(async () => {
            el.cancelDelete();
            await el.deleteImpactPromise;
            el.remove();
            disposePreviewStore(Store.fragments.inEdit.get());
            Store.fragments.list.data.get().forEach((store) => disposePreviewStore(store));

            Store.fragments.list.data.value = originalStoreState.listData;
            Store.fragments.inEdit.value = originalStoreState.inEdit;
            Store.fragmentEditor.fragmentId.value = originalStoreState.fragmentId;
            Store.fragmentEditor.loading.value = originalStoreState.loading;
            Store.search.value = originalStoreState.search;
            Store.filters.value = originalStoreState.filters;
            Store.fragmentEditor.translatedLocales.value = originalStoreState.translatedLocales;
            Store.placeholders.previewByLocale.value = originalStoreState.placeholdersPreview;
            Store.profile.set(originalStoreState.profile);
            Store.users.set(originalStoreState.users);
        });

        it('returns early when no fragment ID exists', async () => {
            const consoleErrorStub = sandbox.stub(console, 'error');

            await el.initFragment();

            expect(consoleErrorStub.calledOnceWith('No fragment ID in store')).to.be.true;
            expect(mockRepo.aem.sites.cf.fragments.getById.called).to.be.false;
            expect(Store.fragmentEditor.loading.get()).to.equal(false);
            expect(el.initState).to.equal(MasFragmentEditor.INIT_STATE.IDLE);
        });

        it('reuses existing store and updates locale/filter state', async () => {
            const existingData = createFragmentData({ id: 'existing-id', locale: 'fr_FR', slug: 'existing' });
            const existingStore = generateFragmentStore(new Fragment(existingData));
            existingStore.previewStore.resolved = true;
            Store.fragments.list.data.value = [existingStore];
            Store.fragmentEditor.fragmentId.value = 'existing-id';

            await el.initFragment();

            expect(mockRepo.refreshFragment.calledOnce).to.be.true;
            expect(el.editorContextStore.loadFragmentContext.calledOnceWith('existing-id', existingData.path)).to.be.true;
            expect(el.inEdit.get()).to.equal(existingStore);
            expect(Store.search.get().region).to.equal('fr_FR');
            expect(el.updateTranslatedLocalesStore.calledOnceWith(existingData.path)).to.be.true;
            expect(el.initState).to.equal(MasFragmentEditor.INIT_STATE.READY);
            expect(Store.fragmentEditor.loading.get()).to.equal(false);
            expect(existingStore.previewStore.resolved).to.equal(false);
        });

        for (const identityStore of ['profile', 'users']) {
            for (const readOnly of [false, true]) {
                it(`updates the active promo form to read-only=${readOnly} when ${identityStore} changes`, async () => {
                    const profile = { email: 'author@adobe.com' };
                    const users = [{ userPrincipalName: profile.email, groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }];
                    Store.profile.set(identityStore === 'profile' && !readOnly ? {} : profile);
                    Store.users.set(identityStore === 'users' && !readOnly ? [] : users);
                    const fragment = new Fragment({
                        ...createFragmentData({ id: 'active-promo', slug: 'promotions/summer/my-card' }),
                        tags: [],
                    });
                    const store = generateFragmentStore(fragment);
                    Store.fragments.list.data.value = [store];
                    Store.fragmentEditor.fragmentId.value = fragment.id;
                    el.reactiveController.updateStores.restore();
                    sandbox.stub(el, 'render').callsFake(() => el.fragmentEditor);
                    sandbox.stub(el, 'updated');

                    await el.initFragment();
                    fixtureSync(el);
                    await el.updateComplete;
                    expect(el.querySelector('.section').inert).to.equal(!readOnly);

                    Store[identityStore].set(identityStore === 'profile' ? (readOnly ? {} : profile) : readOnly ? [] : users);
                    await el.updateComplete;

                    expect(el.querySelector('.section').inert).to.equal(readOnly);
                    expect(Boolean(el.querySelector('[role="status"]'))).to.equal(readOnly);
                });
            }
        }

        it('opens the delete dialog while a cached-store promo refresh is still pending', async () => {
            const existingData = createFragmentData({ id: 'existing-id', locale: 'en_US', slug: 'existing' });
            const existingStore = generateFragmentStore(new Fragment(existingData));
            Store.fragments.list.data.value = [existingStore];
            Store.fragmentEditor.fragmentId.value = 'existing-id';

            let resolveRefresh;
            mockRepo.refreshFragment = sandbox.stub().returns(
                new Promise((resolve) => {
                    resolveRefresh = resolve;
                }),
            );

            await el.initFragment();

            const listPromoVariationsStub = sandbox
                .stub(existingStore.get(), 'listPromoVariations')
                .returns([{ path: '/content/dam/mas/s/en_US/promotions/summer/existing' }]);
            mockRepo.aem.sites.cf.fragments.getByPath = sandbox.stub().resolves({
                id: 'promo-id',
                path: '/content/dam/mas/s/en_US/promotions/summer/existing',
                fields: [],
            });

            sandbox.stub(el, 'isConnected').get(() => true);
            let deleteResolved = false;
            const deletePromise = el.deleteFragment().then(() => {
                deleteResolved = true;
            });

            await Promise.resolve();
            expect(deleteResolved).to.be.false;
            expect(listPromoVariationsStub.called).to.be.false;
            expect(el.showDeleteDialog).to.be.true;
            expect(el.deleteImpactLoading).to.be.true;
            const container = document.createElement('div');
            render(el.deleteConfirmationDialog, container);
            expect(container.querySelector('mas-delete-overlay').open).to.be.true;
            expect(container.querySelector('sp-button[variant="negative"]').disabled).to.be.true;
            const impact = container.querySelector('mas-delete-impact');
            fixtureSync(impact);
            await impact.updateComplete;
            expect(impact.shadowRoot.textContent).to.include('Checking usages of the card');
            mockRepo.deleteFragmentWithVariations = sandbox.stub();
            await el.confirmDelete();
            expect(mockRepo.deleteFragmentWithVariations.called).to.be.false;
            render(nothing, container);

            resolveRefresh();
            await deletePromise;

            expect(deleteResolved).to.be.true;
            expect(listPromoVariationsStub.calledOnce).to.be.true;
            expect(el.variationsToDelete).to.include('/content/dam/mas/s/en_US/promotions/summer/existing');
            await el.deleteImpactPromise;
        });

        it('ignores a cancelled delete request when the dialog reopens during the promo refresh', async () => {
            const data = createFragmentData({ id: 'existing-id', locale: 'en_US', slug: 'existing' });
            const store = generateFragmentStore(new Fragment(data));
            Store.fragments.list.data.value = [store];
            Store.fragmentEditor.fragmentId.value = 'existing-id';
            const refresh = Promise.withResolvers();
            mockRepo.refreshFragment = sandbox.stub().returns(refresh.promise);
            await el.initFragment();
            sandbox.stub(el, 'isConnected').get(() => true);
            const listPromoVariations = sandbox.stub(store.get(), 'listPromoVariations').returns([]);

            const first = el.deleteFragment();
            el.cancelDelete();
            expect(el.showDeleteDialog).to.be.false;
            expect(el.deleteImpactLoading).to.be.false;
            const second = el.deleteFragment();
            refresh.resolve();
            await first;

            expect(el.showDeleteDialog).to.be.true;
            await second;
            expect(listPromoVariations.callCount).to.equal(2);
            expect(el.showDeleteDialog).to.be.true;
            expect(el.deleteImpactPromise).to.exist;
            await el.deleteImpactPromise;
        });

        it('reattaches parent for existing variation when resolved parent changes', async () => {
            const oldParent = new Fragment(createFragmentData({ id: 'old-parent-id', locale: 'en_US', slug: 'default-old' }));
            const existingVariationData = createFragmentData({
                id: 'existing-variation-id',
                locale: 'fr_FR',
                slug: 'variation',
            });
            const existingStore = generateFragmentStore(new Fragment(existingVariationData), oldParent);
            const refreshPreviewSpy = sandbox.spy(existingStore.previewStore, 'refreshFrom');
            const newParentData = createFragmentData({ id: 'new-parent-id', locale: 'en_US', slug: 'default-new' });

            el.editorContextStore.isVariation.returns(true);
            sandbox.stub(el, 'resolveVariationParentFragment').resolves(newParentData);

            Store.fragments.list.data.value = [existingStore];
            Store.fragmentEditor.fragmentId.value = 'existing-variation-id';

            await el.initFragment();

            expect(el.resolveVariationParentFragment.calledOnceWith(existingVariationData.path)).to.be.true;
            expect(existingStore.parentFragment.id).to.equal('new-parent-id');
            expect(refreshPreviewSpy.calledOnce).to.be.true;
            expect(el.editorContextStore.localeDefaultFragment.id).to.equal('new-parent-id');
            expect(el.updateTranslatedLocalesStore.calledOnceWith(existingVariationData.path)).to.be.true;
        });

        it('initializes a new non-variation fragment and adds it to the list', async () => {
            const fragmentData = createFragmentData({ id: 'new-id', locale: 'en_US', slug: 'fresh' });
            mockRepo.aem.sites.cf.fragments.getById.resolves(fragmentData);
            Store.fragmentEditor.fragmentId.value = 'new-id';

            await el.initFragment();

            expect(mockRepo.loadPreviewPlaceholders.callCount).to.equal(2);
            expect(el.editorContextStore.loadFragmentContext.calledOnceWith('new-id', fragmentData.path)).to.be.true;
            expect(Store.fragments.list.data.get()).to.have.lengthOf(1);
            expect(Store.fragments.list.data.get()[0].id).to.equal('new-id');
            expect(el.inEdit.get().id).to.equal('new-id');
            expect(el.updateTranslatedLocalesStore.calledOnceWith(fragmentData.path)).to.be.true;
            expect(el.initState).to.equal(MasFragmentEditor.INIT_STATE.READY);
        });

        it('skips parent lookup when store skipVariationDetection flag is set', async () => {
            const fragmentData = createFragmentData({ id: 'variation-id', locale: 'fr_FR', slug: 'variation' });
            const fragment = new Fragment(fragmentData);
            const sourceStore = generateFragmentStore(fragment);
            sourceStore.skipVariationDetection = true;
            Store.fragments.list.data.set([sourceStore]);

            el.editorContextStore.isVariation.returns(true);
            const resolveParentStub = sandbox.stub(el, 'resolveVariationParentFragment').resolves(null);

            Store.fragmentEditor.fragmentId.value = 'variation-id';

            await el.initFragment();

            expect(resolveParentStub.called).to.be.false;
            expect(sourceStore.skipVariationDetection).to.equal(false);
            expect(el.inEdit.get().id).to.equal('variation-id');
            expect(el.updateTranslatedLocalesStore.calledOnceWith(fragmentData.path)).to.be.true;
        });

        it('reloads locale placeholders for variations when active locale differs', async () => {
            const fragmentData = createFragmentData({ id: 'variation-id', locale: 'fr_FR', slug: 'variation' });

            Store.filters.value = { locale: 'tr_TR' };
            mockRepo.aem.sites.cf.fragments.getById.resolves(fragmentData);
            el.editorContextStore.isVariation.returns(true);
            sandbox.stub(el, 'resolveVariationParentFragment').resolves(null);
            Store.fragmentEditor.fragmentId.value = 'variation-id';

            mockRepo.loadPreviewPlaceholders.callsFake(async () => {
                Store.placeholders.previewByLocale.set((prev) => ({ ...prev, fr_FR: { testDictionary: true } }));
            });

            await el.initFragment();

            expect(mockRepo.loadPreviewPlaceholders.callCount).to.equal(2);
            expect(Store.search.get().region).to.equal('fr_FR');
            expect(Store.previewDictionary()).to.deep.equal({ testDictionary: true });
        });

        it('reloads locale placeholders for cached variation when locale differs from Store.localeOrRegion()', async () => {
            const fragmentData = createFragmentData({ id: 'cached-var-id', locale: 'fr_FR', slug: 'variation' });
            const parentData = createFragmentData({ id: 'parent-id', locale: 'en_US', slug: 'default' });
            const sourceStore = generateFragmentStore(new Fragment(fragmentData), new Fragment(parentData));
            sandbox.spy(sourceStore, 'resolvePreviewFragment');

            mockRepo.loadPreviewPlaceholders.callsFake(async () => {
                Store.placeholders.previewByLocale.set((prev) => ({ ...prev, fr_FR: { fromCachedVariation: true } }));
            });

            el.editorContextStore.isVariation.returns(true);
            sandbox.stub(el, 'resolveVariationParentFragment').resolves(new Fragment(parentData));

            Store.filters.value = { locale: 'tr_TR' };
            Store.search.value = { path: 'sandbox' };
            Store.fragments.list.data.value = [sourceStore];
            Store.fragmentEditor.fragmentId.value = 'cached-var-id';

            await el.initFragment();

            expect(mockRepo.loadPreviewPlaceholders.callCount).to.equal(2);
            expect(Store.search.get().region).to.equal('fr_FR');
            expect(Store.previewDictionary()).to.deep.equal({ fromCachedVariation: true });
            expect(sourceStore.resolvePreviewFragment.calledOnce).to.be.true;
        });

        it('does not reload preview placeholders when cached variation locale matches Store.localeOrRegion()', async () => {
            const fragmentData = createFragmentData({ id: 'cached-var-id', locale: 'fr_FR', slug: 'variation' });
            const parentData = createFragmentData({ id: 'parent-id', locale: 'en_US', slug: 'default' });
            const sourceStore = generateFragmentStore(new Fragment(fragmentData), new Fragment(parentData));

            el.editorContextStore.isVariation.returns(true);
            sandbox.stub(el, 'resolveVariationParentFragment').resolves(new Fragment(parentData));

            Store.filters.value = { locale: 'fr_FR' };
            Store.search.value = { path: 'sandbox' };
            Store.fragments.list.data.value = [sourceStore];
            Store.fragmentEditor.fragmentId.value = 'cached-var-id';

            await el.initFragment();

            expect(mockRepo.loadPreviewPlaceholders.callCount).to.equal(1);
        });

        it('uses pending parent from create variation event when context is not ready', async () => {
            const parentData = createFragmentData({ id: 'parent-id', locale: 'en_US', slug: 'parent' });
            const variationData = createFragmentData({ id: 'new-variation-id', locale: 'fr_FR', slug: 'variation' });
            const parentFragment = new Fragment(parentData);

            mockRepo.aem.sites.cf.fragments.getById.resolves(variationData);
            el.editorContextStore.isVariation.returns(false);
            const resolveParentStub = sandbox.stub(el, 'resolveVariationParentFragment').resolves(null);
            const navigateSpy = sandbox.stub(router, 'navigateToFragmentEditor').resolves();

            el.handleFragmentCopied({
                detail: {
                    fragment: { id: 'new-variation-id', path: variationData.path },
                    parentFragment,
                },
            });

            expect(navigateSpy.calledOnce).to.be.true;
            expect(navigateSpy.firstCall.args[0]).to.equal('new-variation-id');
            expect(navigateSpy.firstCall.args[1]).to.be.undefined;

            Store.fragmentEditor.fragmentId.value = 'new-variation-id';
            await el.initFragment();

            expect(resolveParentStub.called).to.be.false;
            expect(Store.fragments.list.data.get()).to.have.lengthOf(0);
            expect(el.inEdit.get().parentFragment.id).to.equal('parent-id');
            expect(el.editorContextStore.localeDefaultFragment.id).to.equal('parent-id');
            expect(el.updateTranslatedLocalesStore.calledOnceWith(variationData.path)).to.be.true;
        });

        it('sets idle state when new fragment fetch fails', async () => {
            const consoleErrorStub = sandbox.stub(console, 'error');
            mockRepo.aem.sites.cf.fragments.getById.rejects(new Error('boom'));
            Store.fragmentEditor.fragmentId.value = 'broken-id';

            await el.initFragment();

            expect(consoleErrorStub.called).to.be.true;
            expect(el.updateTranslatedLocalesStore.called).to.be.false;
            expect(el.initState).to.equal(MasFragmentEditor.INIT_STATE.IDLE);
            expect(Store.fragmentEditor.loading.get()).to.equal(false);
        });

        describe('background promo-variation probe', () => {
            const defaultPath = '/content/dam/mas/sandbox/en_US/frag';
            const promotionsRoot = '/content/dam/mas/sandbox/en_US/promotions';
            const groupedPath = `${defaultPath}/pzn/edu`;
            const promoCopyPath = `${promotionsRoot}/bf/frag/pzn/edu`;
            const groupedItem = {
                id: 'gpromo',
                path: promoCopyPath,
                tags: [],
                status: 'DRAFT',
                title: 'Promo copy',
                model: { path: CARD_MODEL_PATH },
                fields: [],
            };
            const makeFragmentData = (id) => ({
                id,
                path: defaultPath,
                fields: [{ name: 'variations', values: [groupedPath], multiple: true }],
                references: [],
                model: { path: CARD_MODEL_PATH },
            });
            const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 20));
            let originalPromotions;

            beforeEach(() => {
                originalPromotions = Store.promotions.list.data.get();
                Store.promotions.list.data.value = [];
            });

            afterEach(() => {
                Store.promotions.list.data.value = originalPromotions;
            });

            // Gates the promo probe on a controllable search generator so we can observe the
            // editor state while the probe is still in flight.
            const gateSearch = () => {
                let release;
                const gate = new Promise((resolve) => {
                    release = resolve;
                });
                mockRepo.aem.sites.cf.fragments.search = sandbox.stub().callsFake(async function* () {
                    await gate;
                    yield [groupedItem];
                });
                return release;
            };

            it('activates the store before the probe resolves, then folds in promo refs', async () => {
                const fragmentData = makeFragmentData('bg-id');
                mockRepo.aem.sites.cf.fragments.getById.resolves(fragmentData);
                const releaseSearch = gateSearch();
                Store.fragmentEditor.fragmentId.value = 'bg-id';

                await el.initFragment();

                // Store is active while the probe is still pending — render/preview didn't wait.
                const store = el.inEdit.get();
                expect(store.get().id).to.equal('bg-id');
                expect(store.get().references).to.deep.equal([]);
                expect(store.get().promoVariationProbeNotNeeded).to.not.equal(true);

                releaseSearch();
                await flushAsync();

                expect(store.get().references.map((ref) => ref.path)).to.deep.equal([promoCopyPath]);
                expect(store.get().promoVariationProbeNotNeeded).to.equal(true);
                // The folded-in ref lives under promotions/, so it counts as a promo variation —
                // the count the editor passes to the related-variations panel now reflects it,
                // which is what drives that prop-driven panel's re-render.
                expect(store.get().getPromoVariationCount()).to.equal(1);
            });

            it('preserves field edits made while the probe is in flight', async () => {
                const fragmentData = makeFragmentData('edit-id');
                mockRepo.aem.sites.cf.fragments.getById.resolves(fragmentData);
                const releaseSearch = gateSearch();
                Store.fragmentEditor.fragmentId.value = 'edit-id';

                await el.initFragment();

                const store = el.inEdit.get();
                store.get().updateFieldInternal('cardTitle', 'user typed');

                releaseSearch();
                await flushAsync();

                // Refs applied without a full refreshFrom, so the in-flight edit survives.
                expect(store.get().cardTitle).to.equal('user typed');
                expect(store.get().hasChanges).to.equal(true);
                expect(store.get().references.map((ref) => ref.path)).to.deep.equal([promoCopyPath]);
            });

            it('does not mutate the store when the user navigated away before the probe resolves', async () => {
                const fragmentData = makeFragmentData('nav-id');
                mockRepo.aem.sites.cf.fragments.getById.resolves(fragmentData);
                const releaseSearch = gateSearch();
                Store.fragmentEditor.fragmentId.value = 'nav-id';

                await el.initFragment();
                const store = el.inEdit.get();

                Store.fragmentEditor.fragmentId.value = 'other-id';
                releaseSearch();
                await flushAsync();

                expect(store.get().references).to.deep.equal([]);
                expect(store.get().promoVariationProbeNotNeeded).to.not.equal(true);
            });
        });
    });

    describe('translated locales fetching', () => {
        it('dedupes in-flight translation requests for the same fragment', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalFragmentId = Store.fragmentEditor.fragmentId.value;
            try {
                const deferred = {};
                const getTranslations = sandbox.stub().returns(
                    new Promise((resolve) => {
                        deferred.resolve = resolve;
                    }),
                );
                const mockRepo = {
                    aem: {
                        sites: {
                            cf: {
                                fragments: { getTranslations },
                            },
                        },
                    },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                Store.fragmentEditor.fragmentId.value = 'test-id';

                const firstCall = el.updateTranslatedLocalesStore();
                const secondCall = el.updateTranslatedLocalesStore();
                deferred.resolve({ languageCopies: [] });

                await Promise.all([firstCall, secondCall]);
                expect(getTranslations.calledOnceWith('test-id')).to.be.true;
            } finally {
                Store.fragmentEditor.fragmentId.value = originalFragmentId;
            }
        });

        it('adds fil_PH to locales when not in languageCopies and Odin preview returns OK', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            const fragmentPath = '/content/dam/mas/acom/en_US/my-fragment';
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };

                const fetchStub = sandbox.stub(window, 'fetch').resolves({
                    ok: true,
                    json: () => Promise.resolve({ 'jcr:uuid': 'fil-ph-frag-id' }),
                });

                await el.updateTranslatedLocalesStore(fragmentPath);

                const locales = Store.fragmentEditor.translatedLocales.get();
                expect(locales).to.have.lengthOf(2);
                const filPh = locales.find((l) => l.locale === 'fil_PH');
                expect(filPh).to.deep.include({
                    locale: 'fil_PH',
                    id: 'fil-ph-frag-id',
                    path: '/content/dam/mas/acom/fil_PH/my-fragment',
                });
                expect(fetchStub.calledOnce).to.be.true;
                expect(fetchStub.firstCall.args[0]).to.equal(
                    `${ODIN_PREVIEW_ORIGIN}/content/dam/mas/acom/fil_PH/my-fragment.json`,
                );
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('does not fetch fil_PH when already in languageCopies', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [
                        { path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' },
                        { path: '/content/dam/mas/acom/fil_PH/my-fragment', id: 'fil-ph-id' },
                    ],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                const fetchStub = sandbox.stub(window, 'fetch');

                await el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');

                expect(Store.fragmentEditor.translatedLocales.get()).to.have.lengthOf(2);
                expect(fetchStub.called).to.be.false;
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('keeps locales from languageCopies when fil_PH fetch fails', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                sandbox.stub(window, 'fetch').rejects(new Error('Network error'));

                await el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');

                const locales = Store.fragmentEditor.translatedLocales.get();
                expect(locales).to.have.lengthOf(1);
                expect(locales[0].locale).to.equal('en_US');
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('keeps locales from languageCopies when fil_PH URL returns not ok', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                sandbox.stub(window, 'fetch').resolves({ ok: false });

                await el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');

                const locales = Store.fragmentEditor.translatedLocales.get();
                expect(locales).to.have.lengthOf(1);
                expect(locales[0].locale).to.equal('en_US');
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('does not fetch fil_PH when fragmentPath is not provided', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                const fetchStub = sandbox.stub(window, 'fetch');

                await el.updateTranslatedLocalesStore();

                expect(Store.fragmentEditor.translatedLocales.get()).to.have.lengthOf(1);
                expect(fetchStub.called).to.be.false;
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('sets translatedLocales to null and warns when getTranslations throws', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            const warnStub = sandbox.stub(console, 'warn');
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().rejects(new Error('API error'));
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };

                await el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');

                expect(Store.fragmentEditor.translatedLocales.get()).to.be.null;
                expect(warnStub.calledOnce).to.be.true;
                expect(warnStub.firstCall.args[0]).to.include('Failed to fetch fragment translations');
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('does not set locales when fragmentId changes before getTranslations resolves', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            const originalFragmentId = Store.fragmentEditor.fragmentId.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const deferred = {};
                const getTranslations = sandbox.stub().returns(
                    new Promise((resolve) => {
                        deferred.resolve = resolve;
                    }),
                );
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };

                const updatePromise = el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');
                Store.fragmentEditor.fragmentId.value = 'other-frag';
                deferred.resolve({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });

                await updatePromise;

                expect(Store.fragmentEditor.translatedLocales.get()).to.be.null;
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = originalFragmentId;
            }
        });

        it('adds fil_PH with id null when response json has no id', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = 'frag-1';
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [{ path: '/content/dam/mas/acom/en_US/my-fragment', id: 'frag-1' }],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                sandbox.stub(window, 'fetch').resolves({
                    ok: true,
                    json: () => Promise.resolve({}),
                });

                await el.updateTranslatedLocalesStore('/content/dam/mas/acom/en_US/my-fragment');

                const locales = Store.fragmentEditor.translatedLocales.get();
                const filPh = locales.find((l) => l.locale === 'fil_PH');
                expect(filPh).to.deep.include({ locale: 'fil_PH', id: null, path: '/content/dam/mas/acom/fil_PH/my-fragment' });
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });

        it('when current locale is fil_PH, fetches en_US path from Odin and getTranslations(enUsFragmentId) for languageCopies then adds fil_PH', async () => {
            const el = document.createElement('mas-fragment-editor');
            const originalTranslatedLocales = Store.fragmentEditor.translatedLocales.value;
            const filPhPath = '/content/dam/mas/acom/fil_PH/my-fragment';
            const filPhFragmentId = 'fil-ph-frag-id';
            const enUsFragmentId = 'en-us-frag-id';
            try {
                Store.fragmentEditor.translatedLocales.value = null;
                Store.fragmentEditor.fragmentId.value = filPhFragmentId;
                const getTranslations = sandbox.stub().resolves({
                    languageCopies: [
                        { path: '/content/dam/mas/acom/en_US/my-fragment', id: enUsFragmentId },
                        { path: '/content/dam/mas/acom/fr_FR/my-fragment', id: 'fr-frag-id' },
                    ],
                });
                const mockRepo = {
                    aem: { sites: { cf: { fragments: { getTranslations } } } },
                };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.editorContextStore = { isVariation: sandbox.stub().returns(false), isFragmentTranslatable: true };
                const fetchStub = sandbox.stub(window, 'fetch').resolves({
                    ok: true,
                    json: () => Promise.resolve({ 'jcr:uuid': enUsFragmentId }),
                });

                await el.updateTranslatedLocalesStore(filPhPath);

                const locales = Store.fragmentEditor.translatedLocales.get();
                expect(locales).to.have.lengthOf(3);
                expect(getTranslations.calledOnceWith(enUsFragmentId)).to.be.true;
                expect(fetchStub.firstCall.args[0]).to.equal(
                    `${ODIN_PREVIEW_ORIGIN}/content/dam/mas/acom/en_US/my-fragment.json`,
                );
                const enUs = locales.find((l) => l.locale === 'en_US');
                expect(enUs).to.deep.include({
                    locale: 'en_US',
                    id: enUsFragmentId,
                    path: '/content/dam/mas/acom/en_US/my-fragment',
                });
                const filPh = locales.find((l) => l.locale === 'fil_PH');
                expect(filPh).to.deep.include({ locale: 'fil_PH', id: filPhFragmentId, path: filPhPath });
            } finally {
                Store.fragmentEditor.translatedLocales.value = originalTranslatedLocales;
                Store.fragmentEditor.fragmentId.value = null;
            }
        });
    });

    describe('discard changes', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            // Mock fragmentStore without functions that break structuredClone if possible,
            // or just mock the methods el uses.
            el.inEdit.value = {
                discardChanges: sandbox.stub(),
                get: () => ({}),
            };
        });

        it('confirms discard', async () => {
            const promptPromise = el.promptDiscardChanges();
            expect(el.showDiscardDialog).to.be.true;

            el.discardConfirmed();
            const result = await promptPromise;
            expect(result).to.be.true;
            expect(el.showDiscardDialog).to.be.false;
            expect(el.inEdit.value.discardChanges.calledOnce).to.be.true;
        });

        it('cancels discard', async () => {
            const promptPromise = el.promptDiscardChanges();
            el.cancelDiscard();
            const result = await promptPromise;
            expect(result).to.be.false;
            expect(el.showDiscardDialog).to.be.false;
        });
    });

    describe('saving referenced fragments', () => {
        let originalProfile;
        let originalUsers;
        let originalReferencedChanges;

        beforeEach(() => {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            originalReferencedChanges = Store.editor.referencedFragmentStoresHaveChanges.get();
            Store.profile.set({ email: 'author@adobe.com' });
        });

        afterEach(() => {
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
            Store.editor.referencedFragmentStoresHaveChanges.set(originalReferencedChanges);
        });

        for (const { group, promotional, allowed } of [
            { group: 'GRP-ODIN-MAS-ACOM-EDITORS', promotional: true, allowed: false },
            { group: 'GRP-ODIN-MAS-PROMO-EDITORS', promotional: true, allowed: true },
            { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', promotional: true, allowed: true },
            { group: 'GRP-ODIN-MAS-ADMINS', promotional: true, allowed: true },
            { group: 'GRP-ODIN-MAS-ACOM-EDITORS', promotional: false, allowed: true },
        ]) {
            it(`saves referenced promotional=${promotional} fragments=${allowed} for ${group}`, async () => {
                await import('../src/editors/mas-compare-chart-editor.js');
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: [group] }]);
                const el = document.createElement('mas-fragment-editor');
                const collection = new FragmentStore(
                    new Fragment({
                        id: 'compare-chart',
                        path: '/content/dam/mas/sandbox/en_US/compare-chart',
                        model: { path: COLLECTION_MODEL_PATH },
                        fields: [],
                    }),
                );
                const cardPaths = [
                    '/content/dam/mas/sandbox/en_US/regular-card',
                    promotional
                        ? '/content/dam/mas/sandbox/en_US/promotions/summer/promo-card'
                        : '/content/dam/mas/sandbox/en_US/other-card',
                ];
                const cards = cardPaths.map(
                    (path, index) =>
                        new FragmentStore(
                            new Fragment({
                                id: `card-${index}`,
                                path,
                                model: { path: CARD_MODEL_PATH },
                                fields: [{ name: 'features', type: 'long-text', multiple: true, values: ['Original'] }],
                            }),
                        ),
                );
                el.inEdit.value = collection;
                const compareChart = document.createElement('mas-compare-chart-editor');
                sandbox.stub(compareChart, 'commitFeatureDrafts').callsFake(() => {
                    for (const store of cards) store.updateField('features', ['Updated']);
                });
                sandbox.stub(compareChart, 'dirtyCardFragmentStores').get(() => cards);
                el.appendChild(compareChart);
                const savedPaths = [];
                sandbox.stub(el, 'repository').get(() => ({
                    async saveFragment(store) {
                        savedPaths.push(store.get().path);
                        return store.get();
                    },
                }));

                await el.saveFragment();

                expect(savedPaths).to.deep.equal(allowed ? [...cardPaths, collection.get().path] : []);
            });
        }
    });

    describe('publishing promo variations', () => {
        let originalProfile;
        let originalUsers;
        let originalOperation;
        let repository;
        let save;
        let publish;

        beforeEach(() => {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            originalOperation = Store.operation.get();
            Store.profile.set({ email: 'author@adobe.com' });
            repository = new MasRepository();
            save = sandbox.stub().callsFake(async (fragment) => structuredClone(fragment));
            publish = sandbox.stub().resolves();
            repository.aem = { sites: { cf: { fragments: { save, publish } } } };
            sandbox.stub(MasPublishStagedDialog, 'show').resolves({ confirmed: true });
            sandbox.stub(MasReferenceDiagnosisDialog, 'confirmFor').resolves(true);
        });

        afterEach(() => {
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
            Store.operation.set(originalOperation);
        });

        function createPublishingEditor({ model, promotional = true, staged = true, hasUnsavedChanges = true }) {
            const fragment = new Fragment({
                id: 'publishing-fragment',
                title: 'Saved title',
                path: promotional
                    ? '/content/dam/mas/sandbox/en_US/promotions/summer/my-fragment'
                    : '/content/dam/mas/sandbox/en_US/my-fragment',
                model: { path: model },
                tags: model === COLLECTION_MODEL_PATH && staged ? [{ id: STAGED.TAG }] : [],
                fields: [{ name: 'tags', type: 'tag', multiple: true, values: staged ? [STAGED.TAG] : [] }],
            });
            if (hasUnsavedChanges) fragment.updateFieldInternal('title', 'Unsaved title');
            const el = document.createElement('mas-fragment-editor');
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el, 'repository').get(() => repository);
            return { el, fragment };
        }

        for (const modelKey of ['id', 'path']) {
            for (const { group, allowed } of [
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', allowed: false },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', allowed: false },
                { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', allowed: true },
                { group: 'GRP-ODIN-MAS-ADMINS', allowed: true },
                { group: null, allowed: false },
            ]) {
                it(`publishes a promotion project identified by model ${modelKey} as ${group}: ${allowed}`, async () => {
                    Store.users.set(group ? [{ userPrincipalName: 'author@adobe.com', groups: [group] }] : []);
                    const { el, fragment } = createPublishingEditor({
                        model: atob(PROMOTION_MODEL_ID),
                        promotional: false,
                    });
                    fragment.model = { [modelKey]: modelKey === 'id' ? PROMOTION_MODEL_ID : atob(PROMOTION_MODEL_ID) };
                    const toast = sandbox.spy(Events.toast, 'emit');

                    await el.publishFragment();

                    expect(el.canPublishFragment).to.equal(allowed);
                    expect(publish.calledOnce).to.equal(allowed);
                    if (!allowed) {
                        expect(save.called).to.be.false;
                        expect(MasPublishStagedDialog.show.called).to.be.false;
                        expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
                    }
                });
            }
        }

        it('rechecks project management permission after staged confirmation', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const { el } = createPublishingEditor({ model: atob(PROMOTION_MODEL_ID), promotional: false });
            MasPublishStagedDialog.show.callsFake(async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
                return { confirmed: true };
            });

            await el.publishFragment();

            expect(save.called).to.be.false;
            expect(publish.called).to.be.false;
        });

        for (const model of [CARD_MODEL_PATH, COLLECTION_MODEL_PATH]) {
            for (const { group, promotional = true, staged = true, hasUnsavedChanges = true, allowed } of [
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', allowed: false },
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', allowed: true },
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', hasUnsavedChanges: false, allowed: true },
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', staged: false, allowed: true },
                { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', allowed: true },
                { group: 'GRP-ODIN-MAS-ADMINS', allowed: true },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', hasUnsavedChanges: false, allowed: false },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', promotional: false, allowed: true },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', staged: false, allowed: false },
                { group: null, staged: false, hasUnsavedChanges: false, allowed: false },
            ]) {
                it(`publishes ${model} promo=${promotional} staged=${staged} hasUnsavedChanges=${hasUnsavedChanges} as ${group}: ${allowed}`, async () => {
                    Store.users.set(group ? [{ userPrincipalName: 'author@adobe.com', groups: [group] }] : []);
                    const { el, fragment } = createPublishingEditor({ model, promotional, staged, hasUnsavedChanges });
                    const toast = sandbox.spy(Events.toast, 'emit');

                    await el.publishFragment();

                    expect(el.canPublishFragment).to.equal(allowed);
                    expect(save.calledOnce).to.equal(allowed && staged);
                    expect(publish.calledOnce).to.equal(allowed);
                    if (!allowed) {
                        expect(MasPublishStagedDialog.show.called).to.be.false;
                        expect(fragment.title).to.equal(hasUnsavedChanges ? 'Unsaved title' : 'Saved title');
                        expect(fragment.isStaged).to.equal(staged);
                        expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
                    } else if (staged) {
                        expect(save.firstCall.args[0].title).to.equal(hasUnsavedChanges ? 'Unsaved title' : 'Saved title');
                    }
                });
            }
        }

        for (const staged of [true, false]) {
            it(`${staged ? 'does not' : 'does'} publish a ${staged ? '' : 'non-'}staged card with empty required fields`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-ADMINS'] }]);
                const { el } = createPublishingEditor({ model: CARD_MODEL_PATH, promotional: false, staged });
                sandbox
                    .stub(el, 'querySelector')
                    .callsFake((selector) => (selector === 'merch-card-editor' ? { emptyRequiredFields: ['Title'] } : null));
                const toast = sandbox.spy(Events.toast, 'emit');

                await el.publishFragment();

                expect(save.called).to.be.false;
                expect(publish.called).to.equal(!staged);
                expect(toast.calledWithMatch({ content: 'Fill in the required fields: Title.', variant: 'negative' })).to.equal(
                    staged,
                );
            });
        }

        it('does not publish a staged card while its required fields await the baseline lookup', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-ADMINS'] }]);
            const { el } = createPublishingEditor({ model: CARD_MODEL_PATH, promotional: false, staged: true });
            sandbox.stub(el, 'querySelector').callsFake((selector) =>
                selector === 'merch-card-editor'
                    ? {
                          unvalidatedRequiredFieldsMessage:
                              'Looking for a baseline to validate the required fields. Try again in a moment.',
                          emptyRequiredFields: [],
                      }
                    : null,
            );
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.publishFragment();

            expect(save.called).to.be.false;
            expect(publish.called).to.be.false;
            expect(
                toast.calledWithMatch({
                    content: 'Looking for a baseline to validate the required fields. Try again in a moment.',
                    variant: 'negative',
                }),
            ).to.be.true;
        });

        it('rejects unauthorized staged promo changes before showing the references dialog', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-ACOM-EDITORS'] }]);
            const { el } = createPublishingEditor({ model: CARD_MODEL_PATH });
            sandbox.stub(el.fragment, 'getPublishableReferences').returns({
                variations: [{ id: 'reference', path: '/reference', fields: [] }],
                cards: [],
            });
            const dialog = sandbox.stub(MasPublishDialog, 'show').resolves({ confirmed: false });
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.publishFragment();

            expect(dialog.called).to.be.false;
            expect(MasPublishStagedDialog.show.called).to.be.false;
            expect(publish.called).to.be.false;
            expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
        });

        for (const withReferences of [false, true]) {
            it(`rechecks publish permission after staged confirmation with references=${withReferences}`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
                const { el } = createPublishingEditor({ model: CARD_MODEL_PATH });
                if (withReferences) {
                    sandbox.stub(el.fragment, 'getPublishableReferences').returns({
                        variations: [{ id: 'reference', path: '/reference', fields: [] }],
                        cards: [],
                    });
                    sandbox.stub(MasPublishDialog, 'show').resolves({
                        confirmed: true,
                        selectedIds: [],
                        allSelected: false,
                    });
                }
                MasPublishStagedDialog.show.callsFake(async () => {
                    Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-ACOM-EDITORS'] }]);
                    return { confirmed: true };
                });

                await el.publishFragment();

                expect(save.called).to.be.false;
                expect(publish.called).to.be.false;
            });
        }

        it('preserves Select all for parent locale and grouped variations without including discovered promos', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            const { el, fragment } = createPublishingEditor({
                model: CARD_MODEL_PATH,
                promotional: false,
                staged: false,
                hasUnsavedChanges: false,
            });
            const locale = { id: 'locale-ref', path: '/content/dam/mas/sandbox/en_DZ/my-fragment', fields: [] };
            const grouped = { id: 'grouped-ref', path: '/content/dam/mas/sandbox/en_US/pzn/my-fragment', fields: [] };
            const promo = {
                id: 'promo-ref',
                path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-fragment',
                fields: [],
            };
            fragment.fields.push({ name: 'variations', values: [locale.path, grouped.path] });
            fragment.references = [locale, grouped, promo];
            const selectedIds = [locale.id, grouped.id];
            const dialog = sandbox.stub(MasPublishDialog, 'show').resolves({
                confirmed: true,
                selectedIds,
                allSelected: true,
            });
            const publishFragment = sandbox.spy(repository, 'publishFragment');
            const getWithEtag = sandbox.stub();
            getWithEtag.withArgs(locale.id).resolves(locale);
            getWithEtag.withArgs(grouped.id).resolves(grouped);
            repository.aem.sites.cf.fragments.getWithEtag = getWithEtag;

            await el.publishFragment();

            expect(dialog.firstCall.args[0]).to.deep.equal({ variations: [locale, grouped], cards: [] });
            expect(publishFragment.firstCall.args[1]).to.deep.equal({ selectedRefIds: selectedIds, allSelected: true });
            expect(publish.getCalls().map(({ args }) => args[0].id)).to.deep.equal([fragment.id, ...selectedIds]);
            expect(getWithEtag.calledWith(promo.id)).to.be.false;
        });

        for (const { group, allowed } of [
            { group: 'GRP-ODIN-MAS-PROMO-EDITORS', allowed: true },
            { group: 'GRP-ODIN-MAS-ACOM-EDITORS', allowed: false },
        ]) {
            for (const source of ['metadata', 'field', 'context']) {
                it(`publishes clean ${source}-identified promos=${allowed} for ${group}`, async () => {
                    Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: [group] }]);
                    const { el, fragment } = createPublishingEditor({
                        model: CARD_MODEL_PATH,
                        promotional: false,
                        staged: false,
                        hasUnsavedChanges: false,
                    });
                    if (source === 'metadata') fragment.tags = [{ id: 'mas:promotion/summer' }];
                    if (source === 'field') fragment.getField('tags').values = ['mas:promotion/summer'];
                    if (source === 'context') {
                        sandbox.stub(el.editorContextStore, 'isPromoVariationByPath').get(() => true);
                    }
                    const toast = sandbox.spy(Events.toast, 'emit');

                    await el.publishFragment();

                    expect(el.canPublishFragment).to.equal(allowed);
                    expect(publish.calledOnce).to.equal(allowed);
                    expect(toast.calledWithMatch({ variant: 'negative' })).to.equal(!allowed);
                });
            }
        }
    });

    describe('promo variation read-only form', () => {
        let originalProfile;
        let originalUsers;
        let originalInEdit;

        beforeEach(() => {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            originalInEdit = Store.fragments.inEdit.get();
            Store.profile.set({ email: 'author@adobe.com' });
        });

        afterEach(() => {
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
            Store.fragments.inEdit.value = originalInEdit;
        });

        for (const model of [CARD_MODEL_PATH, COLLECTION_MODEL_PATH]) {
            for (const { group, promotional = true, readOnly } of [
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', readOnly: true },
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', readOnly: false },
                { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', readOnly: false },
                { group: 'GRP-ODIN-MAS-ADMINS', readOnly: false },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', promotional: false, readOnly: false },
                { group: null, readOnly: true },
            ]) {
                it(`renders ${model} promo=${promotional} read-only=${readOnly} for ${group ?? 'unloaded users'}`, () => {
                    Store.users.set(group ? [{ userPrincipalName: 'author@adobe.com', groups: [group] }] : []);
                    const el = document.createElement('mas-fragment-editor');
                    const fragment = new Fragment({
                        id: 'readonly-fragment',
                        path: promotional
                            ? '/content/dam/mas/sandbox/en_US/promotions/summer/my-fragment'
                            : '/content/dam/mas/sandbox/en_US/my-fragment',
                        model: { path: model },
                        fields: [],
                        tags: [],
                    });
                    el.inEdit.value = { get: () => fragment };
                    const container = fixtureSync(html`<section></section>`);

                    render(el.fragmentEditor, container);

                    expect(container.querySelector('.section').inert).to.equal(readOnly);
                    expect(Boolean(container.querySelector('[role="status"]'))).to.equal(readOnly);
                    if (readOnly) {
                        expect(container.querySelector('[role="status"]').textContent).to.match(/read-only/i);
                        expect(container.querySelector('[role="status"]').closest('[inert]')).to.be.null;
                    }
                });
            }
        }
    });

    describe('delete fragment', () => {
        let el;
        let mockRepo;
        let originalProfile;
        let originalUsers;
        let connected;
        let defaultFragment;

        beforeEach(() => {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            Store.profile.set({ email: 'author@adobe.com' });
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-ADMINS'] }]);
            el = document.createElement('mas-fragment-editor');
            connected = true;
            sandbox.stub(el, 'isConnected').get(() => connected);
            mockRepo = {
                deleteFragmentWithVariations: sandbox.stub().resolves({ success: true, failedVariations: [] }),
                deleteVariationFragment: sandbox.stub().resolves({ deleted: true, failedVariations: [] }),
                loadPromotions: sandbox.stub().resolves(),
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                getByPath: sandbox.stub().resolves({ id: 'variation-id' }),
                                getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                                getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                            },
                        },
                    },
                },
            };
            sandbox.stub(el, 'repository').get(() => mockRepo);
            // Bypass structuredClone
            defaultFragment = { id: 'test-id', path: '/path', getVariations: () => [] };
            el.inEdit.value = { get: () => defaultFragment };
            sandbox.stub(Store.fragments.inEdit, 'set').callsFake((val) => {
                Store.fragments.inEdit.value = val;
            });
        });

        afterEach(async () => {
            el.cancelDelete();
            await el.deleteImpactPromise;
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
        });

        for (const { group, allowed } of [
            { group: 'GRP-ODIN-MAS-PROMO-EDITORS', allowed: true },
            { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', allowed: true },
            { group: 'GRP-ODIN-MAS-ACOM-EDITORS', allowed: false },
        ]) {
            it(`allows saving promo variations=${allowed} for ${group}`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: [group] }]);
                const fragment = new Fragment({
                    id: 'promo-variation',
                    path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-card',
                    fields: [],
                });
                el.inEdit.value = { get: () => fragment };
                mockRepo.saveFragment = sandbox.stub().resolves(fragment);

                await el.saveFragment();

                expect(mockRepo.saveFragment.calledOnce).to.equal(allowed);
            });
        }

        it('does not save a card with empty required fields', async () => {
            const fragment = new Fragment({ id: 'card', path: '/content/dam/mas/sandbox/en_US/card', fields: [] });
            el.inEdit.value = { get: () => fragment };
            mockRepo.saveFragment = sandbox.stub().resolves(fragment);
            sandbox
                .stub(el, 'querySelector')
                .callsFake((selector) => (selector === 'merch-card-editor' ? { emptyRequiredFields: ['Title'] } : null));
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.saveFragment();

            expect(mockRepo.saveFragment.called).to.be.false;
            expect(toast.calledWithMatch({ content: 'Fill in the required fields: Title.', variant: 'negative' })).to.be.true;
        });

        it('does not save a card while its required fields await the baseline lookup', async () => {
            const fragment = new Fragment({ id: 'card', path: '/content/dam/mas/sandbox/en_US/card', fields: [] });
            el.inEdit.value = { get: () => fragment };
            mockRepo.saveFragment = sandbox.stub().resolves(fragment);
            sandbox.stub(el, 'querySelector').callsFake((selector) =>
                selector === 'merch-card-editor'
                    ? {
                          unvalidatedRequiredFieldsMessage:
                              'Looking for a baseline to validate the required fields. Try again in a moment.',
                          emptyRequiredFields: [],
                      }
                    : null,
            );
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.saveFragment();

            expect(mockRepo.saveFragment.called).to.be.false;
            expect(
                toast.calledWithMatch({
                    content: 'Looking for a baseline to validate the required fields. Try again in a moment.',
                    variant: 'negative',
                }),
            ).to.be.true;
        });

        it('rejects deleting a promo variation through a direct editor link for promo editors', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            const fragment = new Fragment({
                id: 'promo-variation',
                path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-card',
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.deleteFragment();

            expect(el.showDeleteDialog).to.be.false;
            expect(
                toast.calledWithMatch({
                    content: 'You do not have permission to delete promo variations.',
                    variant: 'negative',
                }),
            ).to.be.true;
        });

        for (const source of ['metadata', 'field', 'context']) {
            it(`rejects deleting a promo variation identified by ${source} outside the promo folder`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
                const fragment = new Fragment({
                    id: 'legacy-promo',
                    path: '/content/dam/mas/sandbox/en_US/legacy-promo',
                    fields: source === 'field' ? [{ name: 'tags', values: ['mas:promotion/summer'] }] : [],
                    tags: source === 'metadata' ? [{ id: 'mas:promotion/summer' }] : [],
                });
                el.inEdit.value = { get: () => fragment };
                if (source === 'context') {
                    sandbox.stub(el.editorContextStore, 'isPromoVariationByPath').get(() => true);
                }

                await el.deleteFragment();
                await el.confirmDelete();

                expect(el.canDeleteFragment).to.be.false;
                expect(el.showDeleteDialog).to.be.false;
                expect(mockRepo.deleteVariationFragment.called).to.be.false;
                expect(mockRepo.deleteFragmentWithVariations.called).to.be.false;
            });
        }

        it('rechecks delete permission after resolving variations', async () => {
            const fragment = new Fragment({
                id: 'promo-variation',
                path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-card',
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            const toast = sandbox.spy(Events.toast, 'emit');

            const opening = el.deleteFragment();
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            await opening;

            expect(el.showDeleteDialog).to.be.false;
            expect(
                toast.calledWithMatch({
                    content: 'You do not have permission to delete promo variations.',
                    variant: 'negative',
                }),
            ).to.be.true;
        });

        it('rechecks the poweruser permission when deletion is confirmed', async () => {
            const fragment = new Fragment({
                id: 'promo-variation',
                path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-card',
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            await el.deleteFragment();
            expect(el.showDeleteDialog).to.be.true;
            await waitUntil(() => !el.deleteImpactLoading);
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.confirmDelete();

            expect(mockRepo.deleteVariationFragment.called).to.be.false;
            expect(
                toast.calledWithMatch({
                    content: 'You do not have permission to delete promo variations.',
                    variant: 'negative',
                }),
            ).to.be.true;
        });

        for (const group of ['GRP-ODIN-MAS-PROMO-EDITORS', 'GRP-ODIN-MAS-ACOM-EDITORS']) {
            it(`allows parent deletion with promo variations for ${group}`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: [group] }]);
                const promoPath = '/content/dam/mas/sandbox/en_US/promotions/summer/my-card';
                const fragment = new Fragment({
                    id: 'parent',
                    path: '/content/dam/mas/sandbox/en_US/my-card',
                    fields: [{ name: 'variations', values: [promoPath] }],
                    references: [{ id: 'promo', path: promoPath, fields: [] }],
                });
                el.inEdit.value = { get: () => fragment };
                sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

                await el.deleteFragment();

                expect(el.canDeleteFragment).to.be.true;
                expect(el.showDeleteDialog).to.be.true;
                expect(el.variationsToDelete).to.deep.equal([promoPath]);
            });

            it(`deletes the parent and its staged promo variations for ${group}`, async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: [group] }]);
                const fragment = new Fragment({
                    id: 'parent',
                    path: '/content/dam/mas/sandbox/en_US/my-card',
                    fields: [],
                });
                el.inEdit.value = { get: () => fragment };
                sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
                const promoPaths = ['/content/dam/mas/sandbox/en_US/promotions/summer/my-card'];
                el.variationsToDelete = promoPaths;

                await el.confirmDelete();

                expect(mockRepo.deleteFragmentWithVariations.calledOnceWithExactly(fragment, promoPaths)).to.be.true;
            });
        }

        it('confirms delete for non-variation', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            await el.confirmDelete();
            expect(mockRepo.deleteFragmentWithVariations.calledOnce).to.be.true;
        });

        it('ignores a repeated confirm while the delete is in progress', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

            await Promise.all([el.confirmDelete(), el.confirmDelete()]);

            expect(mockRepo.deleteFragmentWithVariations.calledOnce).to.be.true;
        });

        for (const { title, model, fields = [], isVariation = false, heading } of [
            { title: 'My card', model: CARD_MODEL_PATH, heading: 'Delete "My card"?' },
            { title: '  ', model: CARD_MODEL_PATH, heading: 'Delete this card?' },
            { title: '', model: COLLECTION_MODEL_PATH, heading: 'Delete this collection?' },
            {
                title: '',
                model: COLLECTION_MODEL_PATH,
                fields: [{ name: 'compareChart', values: ['<table></table>'] }],
                heading: 'Delete this compare chart?',
            },
            {
                title: '',
                model: COLLECTION_MODEL_PATH,
                fields: [{ name: 'compareChart', values: ['<table></table>'] }],
                isVariation: true,
                heading: 'Delete this variation?',
            },
            { title: '', model: CARD_MODEL_PATH, isVariation: true, heading: 'Delete this variation?' },
        ]) {
            it(`titles the delete dialog "${heading}"`, () => {
                sandbox.stub(el.editorContextStore, 'isVariation').returns(isVariation);
                const fragment = new Fragment({
                    id: 'card-id',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    title,
                    model: { path: model },
                    fields,
                });
                el.inEdit.value = { get: () => fragment };

                expect(el.deleteDialogHeading).to.equal(heading);
            });
        }

        it('delegates variation delete to the repository with the locale default parent and staged promo variations', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').resolves({ id: 'parent' });
            el.variationsToDelete = ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'];

            await el.confirmDelete();

            expect(
                mockRepo.deleteVariationFragment.calledOnceWith(sinon.match.object, {
                    localeDefaultFragment: { id: 'parent' },
                    promoVariationPaths: ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'],
                }),
            ).to.be.true;
        });

        it('shows a failure toast and does not navigate away when the repository reports the delete failed', async () => {
            mockRepo.deleteVariationFragment = sandbox.stub().resolves({ deleted: false, failedVariations: [] });
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').resolves({ id: 'parent' });
            const navigateSpy = sandbox.stub().resolves();
            sandbox.stub(router, 'navigateToPage').returns(navigateSpy);
            const toastEmitSpy = sandbox.stub(Events.toast, 'emit');

            await el.confirmDelete();

            expect(toastEmitSpy.calledWithMatch({ variant: 'negative' })).to.be.true;
            expect(toastEmitSpy.calledWithMatch({ variant: 'positive' })).to.be.false;
            expect(navigateSpy.called).to.be.false;
            expect(Store.fragments.inEdit.set.called).to.be.false;
            expect(el.deleteInProgress).to.be.false;
        });

        it('stages already-known promo variations when deleting a grouped variation directly', async () => {
            const listPromoVariations = sandbox
                .stub()
                .returns([{ path: '/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment' }]);
            const fragment = {
                id: 'test-id',
                path: '/content/dam/mas/sandbox/en_US/pzn/my-fragment',
                getVariations: () => [],
                listPromoVariations,
            };
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            await el.deleteFragment();

            expect(listPromoVariations.calledOnce).to.be.true;
            expect(el.variationsToDelete).to.deep.equal([
                '/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment',
            ]);
            expect(el.showDeleteDialog).to.be.true;
        });

        it('does not check promo variations when deleting a non-grouped variation', async () => {
            const listPromoVariations = sandbox.stub().returns([]);
            const fragment = {
                id: 'test-id',
                path: '/content/dam/mas/sandbox/en_BE/my-fragment',
                getVariations: () => [],
                listPromoVariations,
            };
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            await el.deleteFragment();

            expect(listPromoVariations.called).to.be.false;
            expect(el.variationsToDelete).to.deep.equal([]);
        });

        it('does not open the dialog for a fragment that switched during the promo variation probe', async () => {
            const fragment = {
                id: 'test-id',
                path: '/path',
                getVariations: () => ['/content/dam/mas/sandbox/en_CA/my-fragment'],
                listPromoVariations: () => [],
            };
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const toast = sandbox.spy(Events.toast, 'emit');

            const deleting = el.deleteFragment();
            el.inEdit.value = { get: () => defaultFragment };
            await deleting;

            expect(el.showDeleteDialog).to.be.false;
            expect(el.variationsToDelete).to.deep.equal([]);
            expect(toast.called).to.be.false;
        });

        it('does not reopen a cancelled dialog when variation resolution finishes', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            defaultFragment.listPromoVariations = sandbox.stub().returns([]);

            const deleting = el.deleteFragment();
            el.cancelDelete();
            await deleting;

            expect(el.showDeleteDialog).to.be.false;
            expect(el.deleteImpactLoading).to.be.false;
            expect(el.variationsToDelete).to.deep.equal([]);
            expect(mockRepo.aem.sites.cf.fragments.getReferencedByFragmentId.called).to.be.false;
        });

        it('reports a failed promo variation probe without opening the delete dialog', async () => {
            const error = new Error('probe failed');
            sandbox.stub(console, 'error');
            defaultFragment.listPromoVariations = sandbox.stub().throws(error);
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.deleteFragment();

            expect(el.showDeleteDialog).to.be.false;
            expect(el.variationsToDelete).to.deep.equal([]);
            expect(mockRepo.aem.sites.cf.fragments.getReferencedByFragmentId.called).to.be.false;
            expect(console.error.calledOnceWith('Failed to probe promo variations:', error)).to.be.true;
            expect(toast.calledOnceWithMatch({ variant: 'negative' })).to.be.true;
        });

        it('does not report a failed promo variation probe once the fragment switched', async () => {
            sandbox.stub(console, 'error');
            const fragment = {
                id: 'test-id',
                path: '/path',
                getVariations: () => [],
                listPromoVariations: () => {
                    throw new Error('probe failed');
                },
            };
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const toast = sandbox.spy(Events.toast, 'emit');

            const deleting = el.deleteFragment();
            el.inEdit.value = { get: () => defaultFragment };
            await deleting;

            expect(el.showDeleteDialog).to.be.false;
            expect(toast.called).to.be.false;
        });

        it('stages promo variations to delete when confirming delete of a grouped variation', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').resolves({ id: 'parent' });
            el.variationsToDelete = ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'];

            await el.confirmDelete();

            expect(
                mockRepo.deleteVariationFragment.calledOnceWith(sinon.match.object, {
                    localeDefaultFragment: { id: 'parent' },
                    promoVariationPaths: ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'],
                }),
            ).to.be.true;
        });

        it('warns instead of claiming success when a staged promo variation fails to force-delete', async () => {
            mockRepo.deleteVariationFragment = sandbox.stub().resolves({
                deleted: true,
                failedVariations: ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'],
            });
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').resolves({ id: 'parent' });
            el.variationsToDelete = ['/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/my-fragment'];
            const toastEmitSpy = sandbox.stub(Events.toast, 'emit');

            await el.confirmDelete();

            expect(toastEmitSpy.calledWithMatch({ variant: 'warning' })).to.be.true;
            expect(toastEmitSpy.calledWithMatch({ variant: 'positive' })).to.be.false;
        });

        describe('impact', () => {
            let getReferencedByFragmentId;
            let pendingLookup;
            let ioBaseUrlMeta;
            let originalToken;

            const livePagesResponse = {
                ok: true,
                json: async () => ({
                    available: true,
                    pages: [{ url: 'https://www.adobe.com/express/', requests: 70, countries: { US: 70 } }],
                }),
            };

            const stubUsage = (...responses) => {
                clearReferencesCache();
                ioBaseUrlMeta = Object.assign(document.createElement('meta'), {
                    name: 'io-base-url',
                    content: 'https://io.test',
                });
                document.head.append(ioBaseUrlMeta);
                originalToken = sessionStorage.getItem('masAccessToken');
                sessionStorage.setItem('masAccessToken', 'token');
                const usageFetch = sandbox.stub();
                responses.forEach((response, index) => usageFetch.onCall(index).resolves(response));
                const originalFetch = window.fetch;
                sandbox
                    .stub(window, 'fetch')
                    .callsFake((url, init) =>
                        String(url).endsWith('/fragment-usage') ? usageFetch(url, init) : originalFetch(url, init),
                    );
                return usageFetch;
            };

            const deleteButton = () => {
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                return container.querySelector('sp-button[variant="negative"]');
            };

            afterEach(() => {
                if (!ioBaseUrlMeta) return;
                ioBaseUrlMeta.remove();
                ioBaseUrlMeta = null;
                if (originalToken === null) sessionStorage.removeItem('masAccessToken');
                else sessionStorage.setItem('masAccessToken', originalToken);
            });

            beforeEach(() => {
                sandbox.stub(console, 'error');
                pendingLookup = Promise.withResolvers();
                getReferencedByFragmentId = sandbox.stub().returns(pendingLookup.promise);
                mockRepo.aem = {
                    sites: {
                        cf: {
                            fragments: {
                                getReferencedByFragmentId,
                                getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                            },
                        },
                    },
                };
                const fragment = new Fragment({ id: 'card-id', path: '/content/dam/mas/sandbox/en_US/card', fields: [] });
                el.inEdit.value = { get: () => fragment };
                sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            });

            it('starts loading when the dialog opens, with Delete disabled until it ends', async () => {
                await el.deleteFragment();

                expect(el.showDeleteDialog).to.be.true;
                expect(el.deleteImpactLoading).to.be.true;
                expect(deleteButton().hasAttribute('disabled')).to.be.true;
                await waitUntil(() => getReferencedByFragmentId.called);
                expect(getReferencedByFragmentId.firstCall.args[0]).to.equal('card-id');

                pendingLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.deleteImpact).to.include({ checked: 1, total: 1 });
                expect(deleteButton().hasAttribute('disabled')).to.be.false;
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                expect(container.querySelector('sp-dialog').getAttribute('size')).to.equal('l');
            });

            describe('keyboard and assistive technology', function () {
                this.timeout(20000);

                const modalTransition = { timeout: 8000 };
                let container;

                const renderDialog = () => render(el.deleteConfirmationDialog, container, { host: el });
                const dialogHasFocus = () => container.querySelector('sp-dialog').matches(':focus-within');

                beforeEach(async () => {
                    container = await fixture(html`<div></div>`);
                    await el.deleteFragment();
                    let opened = false;
                    let focusSettled = false;
                    const Overlay = customElements.get('sp-overlay');
                    const applyFocus = Overlay.prototype.applyFocus;
                    sandbox.stub(Overlay.prototype, 'applyFocus').callsFake(async function (targetOpenState, focusEl) {
                        if (targetOpenState) {
                            await waitUntil(() => opened, 'The delete dialog should finish opening', modalTransition);
                        }
                        await applyFocus.call(this, targetOpenState, focusEl);
                        if (targetOpenState) focusSettled = true;
                    });
                    container.addEventListener('sp-opened', () => (opened = true), { once: true, capture: true });
                    renderDialog();
                    await waitUntil(() => opened, 'The delete dialog should finish opening', modalTransition);
                    await waitUntil(() => focusSettled, 'The delete dialog should finish applying focus', modalTransition);
                    await waitUntil(dialogHasFocus, 'Focus should move into the delete dialog', modalTransition);
                });

                afterEach(async () => {
                    const overlay = container.querySelector('mas-delete-overlay');
                    if (overlay?.open) {
                        const closed = new Promise((resolve) => {
                            overlay.addEventListener('sp-closed', resolve, { once: true });
                            setTimeout(resolve, 1000);
                        });
                        overlay.open = false;
                        await closed;
                    }
                    render(nothing, container);
                });

                it('initially focuses the heading after Spectrum finishes applying focus', async () => {
                    await waitUntil(
                        () => document.activeElement === container.querySelector('#delete-dialog-heading'),
                        'Focus should move to the delete dialog heading',
                        modalTransition,
                    );
                });

                it('moves from the heading to Cancel without adding the heading to the Tab order', async () => {
                    const cancel = container.querySelector('sp-button[variant="secondary"]');

                    await sendKeys({ press: 'Tab' });
                    expect(cancel.matches(':focus-within')).to.be.true;

                    await sendKeys({ down: 'Shift' });
                    await sendKeys({ press: 'Tab' });
                    await sendKeys({ up: 'Shift' });
                    expect(cancel.matches(':focus-within')).to.be.true;
                });

                it('names the dialog after its heading', () => {
                    const labelIds = container.querySelector('sp-dialog').getAttribute('aria-labelledby').split(' ');

                    const name = labelIds.map((id) => document.getElementById(id).textContent).join(' ');

                    expect(name).to.equal('Delete this card?');
                });

                it('describes the dialog with the impact, so the loading progress is read on open', async () => {
                    const description = document.getElementById(
                        container.querySelector('sp-dialog').getAttribute('aria-describedby'),
                    );
                    await description.updateComplete;

                    expect(description.localName).to.equal('mas-delete-impact');
                    expect(description.shadowRoot.textContent).to.include('Checking usages of the card');
                });

                it('keeps Tab focus inside the dialog while Delete is disabled', async () => {
                    const background = await fixture(html`<button>Background</button>`);

                    for (const _ of [1, 2, 3, 4]) {
                        await sendKeys({ press: 'Tab' });
                        expect(document.activeElement).not.to.equal(background);
                    }
                });

                it('cancels the delete on Escape', async () => {
                    await sendKeys({ press: 'Escape' });

                    await waitUntil(() => !el.showDeleteDialog, 'Escape should cancel the delete', modalTransition);
                });

                for (const close of ['Escape', 'Cancel']) {
                    it(`returns focus to the opener after closing with ${close}`, async () => {
                        render(nothing, container);
                        const opener = await fixture(html`<button>Delete</button>`);
                        opener.focus();
                        renderDialog();
                        await waitUntil(dialogHasFocus, 'Focus should move into the delete dialog', modalTransition);

                        if (close === 'Escape') await sendKeys({ press: 'Escape' });
                        else container.querySelector('sp-button[variant="secondary"]').click();
                        renderDialog();

                        await waitUntil(
                            () => document.activeElement === opener,
                            'Focus should return to the opener',
                            modalTransition,
                        );
                    });
                }

                it('ignores Escape while the delete is in progress', async () => {
                    pendingLookup.resolve({ items: [] });
                    await waitUntil(() => !el.deleteImpactLoading);
                    const pendingDelete = Promise.withResolvers();
                    mockRepo.deleteFragmentWithVariations = sandbox.stub().returns(pendingDelete.promise);
                    sandbox.stub(router, 'navigateToPage').returns(sandbox.stub().resolves());
                    const deleting = el.confirmDelete();
                    renderDialog();

                    await sendKeys({ press: 'Escape' });

                    expect(el.showDeleteDialog).to.be.true;
                    expect(container.querySelector('mas-delete-overlay').open).to.be.true;
                    pendingDelete.resolve({});
                    await deleting;
                });
            });

            it('widens the dialog only once the impact has a table to show', async () => {
                const variationPath = '/content/dam/mas/sandbox/en_CA/card';
                const fragment = new Fragment({
                    id: 'card-id',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    fields: [{ name: 'variations', values: [variationPath] }],
                    references: [{ id: 'variation-id', path: variationPath }],
                });
                el.inEdit.value = { get: () => fragment };
                getReferencedByFragmentId.withArgs('variation-id').resolves({ items: [] });
                const dialogSize = () => {
                    const container = document.createElement('div');
                    render(el.deleteConfirmationDialog, container);
                    return container.querySelector('sp-dialog').getAttribute('size');
                };

                await el.deleteFragment();
                expect(dialogSize()).to.be.null;

                pendingLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);
                expect(dialogSize()).to.equal('l');
            });

            it('widens the dialog when only referrers have rows', async () => {
                await el.deleteFragment();
                pendingLookup.resolve({
                    items: [
                        {
                            id: 'collection-id',
                            path: '/content/dam/mas/sandbox/en_US/collection',
                            title: 'Collection',
                            model: { path: COLLECTION_MODEL_PATH },
                        },
                    ],
                });
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.variationsToDelete).to.deep.equal([]);
                expect(el.deleteImpact.buckets.some(({ rows }) => rows.length)).to.be.true;
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                expect(container.querySelector('sp-dialog').getAttribute('size')).to.equal('l');
            });

            it('widens the dialog when only live pages have rows', async () => {
                stubUsage(livePagesResponse);
                pendingLookup.resolve({ items: [] });

                await el.deleteFragment();
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.variationsToDelete).to.deep.equal([]);
                expect(el.deleteImpact.buckets.some(({ rows }) => rows.length)).to.be.false;
                expect(el.deleteImpact.usage.pages).to.have.lengthOf(1);
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                expect(container.querySelector('sp-dialog').getAttribute('size')).to.equal('l');
            });

            it('aborts the previous load when delete is triggered again after its results went stale', async () => {
                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.calledOnce);
                const { abortController: first } = getReferencedByFragmentId.firstCall.args[1];

                clearReferencesCache();
                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.calledTwice);
                const { abortController: second } = getReferencedByFragmentId.secondCall.args[1];

                expect(first.signal.aborted).to.be.true;
                expect(second.signal.aborted).to.be.false;
                pendingLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);
            });

            it('reports progress as each target is checked', async () => {
                const variationPath = '/content/dam/mas/sandbox/en_CA/card';
                const fragment = new Fragment({
                    id: 'card-id',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    fields: [{ name: 'variations', values: [variationPath] }],
                    references: [{ id: 'variation-id', path: variationPath }],
                });
                el.inEdit.value = { get: () => fragment };
                const pendingVariationLookup = Promise.withResolvers();
                getReferencedByFragmentId.withArgs('variation-id').returns(pendingVariationLookup.promise);

                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.calledWith('variation-id'));
                expect(el.deleteImpact).to.include({ checked: 0, total: 2 });

                pendingLookup.resolve({ items: [] });
                await waitUntil(() => el.deleteImpact.checked === 1);
                expect(el.deleteImpactLoading).to.be.true;

                pendingVariationLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);
                expect(el.deleteImpact).to.include({ checked: 2, total: 2 });
            });

            it('coalesces progress into one update per frame without overwriting the result', async () => {
                const frames = [];
                sandbox.stub(window, 'requestAnimationFrame').callsFake((callback) => frames.push(callback));
                const variationPath = '/content/dam/mas/sandbox/en_CA/card';
                const fragment = new Fragment({
                    id: 'card-id',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    fields: [{ name: 'variations', values: [variationPath] }],
                    references: [{ id: 'variation-id', path: variationPath }],
                });
                el.inEdit.value = { get: () => fragment };
                const pendingVariationLookup = Promise.withResolvers();
                getReferencedByFragmentId.withArgs('variation-id').returns(pendingVariationLookup.promise);

                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.calledWith('variation-id'));
                expect(frames).to.have.length(1);
                frames.shift()();
                expect(el.deleteImpact).to.include({ checked: 0, total: 2 });

                pendingLookup.resolve({ items: [] });
                pendingVariationLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);
                const result = el.deleteImpact;
                expect(frames).to.have.length(1);
                frames.shift()();
                expect(el.deleteImpact).to.equal(result);
            });

            it('ignores confirm while the load is running', async () => {
                await el.deleteFragment();

                await el.confirmDelete();

                expect(mockRepo.deleteFragmentWithVariations.called).to.be.false;
                expect(el.showDeleteDialog).to.be.true;
                pendingLookup.resolve({ items: [] });
                await waitUntil(() => !el.deleteImpactLoading);
            });

            it('waits for the locale default parent and leaves it out of the impact when deleting a variation', async () => {
                const parent = {
                    id: 'parent-id',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    model: { path: CARD_MODEL_PATH },
                };
                const fragment = new Fragment({
                    id: 'variation-id',
                    path: '/content/dam/mas/sandbox/en_US/pzn/card',
                    fields: [],
                });
                el.inEdit.value = { get: () => fragment };
                el.editorContextStore.isVariation.returns(true);
                sandbox.stub(el, 'localeDefaultFragment').get(() => null);
                const parentFetch = Promise.withResolvers();
                sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').returns(parentFetch.promise);

                await el.deleteFragment();
                parentFetch.resolve(parent);
                pendingLookup.resolve({ items: [parent] });
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.deleteImpact.buckets).to.deep.equal([]);
                expect(el.deleteImpact.parentLookupFailed).to.be.false;
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                expect(container.querySelector('mas-delete-impact').isVariation).to.be.true;
            });

            it('aborts the load on cancel and ignores its late result', async () => {
                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.called);
                const { abortController } = getReferencedByFragmentId.firstCall.args[1];

                el.cancelDelete();
                pendingLookup.resolve({ items: [] });
                await el.deleteImpactPromise;

                expect(abortController.signal.aborted).to.be.true;
                expect(el.deleteImpact).to.be.null;
                expect(el.deleteImpactLoading).to.be.false;
            });

            it('closes the dialog and ignores the late result when the fragment switches', async () => {
                await el.deleteFragment();
                await waitUntil(() => getReferencedByFragmentId.called);
                const { abortController } = getReferencedByFragmentId.firstCall.args[1];
                sandbox.stub(el, 'fragmentId').get(() => null);

                await el.initFragment();
                pendingLookup.resolve({ items: [] });
                await el.deleteImpactPromise;

                expect(abortController.signal.aborted).to.be.true;
                expect(el.showDeleteDialog).to.be.false;
                expect(el.deleteImpact).to.be.null;
                expect(el.deleteImpactLoading).to.be.false;
            });

            describe('prefetch', () => {
                it('starts the load on hover without opening the dialog, and the dialog reuses it', async () => {
                    el.prefetchDeleteImpact();
                    await waitUntil(() => getReferencedByFragmentId.called);

                    expect(el.showDeleteDialog).to.be.false;
                    expect(el.deleteImpact).to.be.null;

                    const prefetch = el.prefetchDeleteImpact();
                    pendingLookup.resolve({ items: [] });
                    await prefetch;
                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(getReferencedByFragmentId.callCount).to.equal(1);
                    expect(el.deleteImpact).to.include({ checked: 1, total: 1 });
                });

                it('shows a prefetched result at once when the dialog opens', async () => {
                    pendingLookup.resolve({ items: [] });
                    await el.prefetchDeleteImpact();

                    await el.deleteFragment();

                    expect(getReferencedByFragmentId.callCount).to.equal(1);
                    expect(el.deleteImpactLoading).to.be.false;
                    expect(el.deleteImpact).to.include({ checked: 1, total: 1 });
                });

                it('aborts the prefetch when the fragment switches', async () => {
                    const prefetch = el.prefetchDeleteImpact();
                    await waitUntil(() => getReferencedByFragmentId.called);
                    const { abortController } = getReferencedByFragmentId.firstCall.args[1];
                    sandbox.stub(el, 'fragmentId').get(() => null);

                    await el.initFragment();
                    pendingLookup.resolve({ items: [] });
                    await prefetch;

                    expect(abortController.signal.aborted).to.be.true;
                });

                it('aborts the live page request when the fragment switches during the prefetch', async () => {
                    const usageFetch = stubUsage();
                    const pendingUsage = Promise.withResolvers();
                    usageFetch.returns(pendingUsage.promise);
                    const prefetch = el.prefetchDeleteImpact();
                    await waitUntil(() => usageFetch.called);
                    const { signal } = usageFetch.firstCall.args[1];
                    sandbox.stub(el, 'fragmentId').get(() => null);

                    await el.initFragment();
                    pendingLookup.resolve({ items: [] });
                    await prefetch;

                    expect(signal.aborted).to.be.true;
                    pendingUsage.resolve(livePagesResponse);
                });

                it('does not prefetch a promo variation the author cannot delete', async () => {
                    sandbox.stub(el, 'canDeleteFragment').get(() => false);

                    await el.prefetchDeleteImpact();

                    expect(getReferencedByFragmentId.called).to.be.false;
                });

                it('does not start a load once the delete permission is lost during the probe', async () => {
                    let allowed = true;
                    sandbox.stub(el, 'canDeleteFragment').get(() => allowed);

                    const prefetch = el.prefetchDeleteImpact();
                    allowed = false;
                    await prefetch;

                    expect(getReferencedByFragmentId.called).to.be.false;
                });

                it('looks the live pages up again when the prefetched lookup failed', async () => {
                    const usageFetch = stubUsage({ ok: false }, livePagesResponse);
                    pendingLookup.resolve({ items: [] });
                    await el.prefetchDeleteImpact();

                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(usageFetch.callCount).to.equal(2);
                    expect(el.deleteImpact.usage.available).to.be.true;
                    expect(el.deleteImpact.usage.pages).to.have.lengthOf(1);
                });

                it('looks the references up again once a save or delete clears the references cache', async () => {
                    pendingLookup.resolve({ items: [] });
                    await el.prefetchDeleteImpact();

                    clearReferencesCache();
                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(getReferencedByFragmentId.callCount).to.equal(2);
                });

                it('looks the references up again when the prefetch failed', async () => {
                    pendingLookup.reject(new Error('500'));
                    await el.prefetchDeleteImpact();
                    getReferencedByFragmentId.resolves({ items: [] });

                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(getReferencedByFragmentId.callCount).to.equal(2);
                    expect(el.deleteImpact.failedTargets).to.deep.equal([]);
                });

                it('looks the references up again once the prefetch is older than the cache TTL', async () => {
                    pendingLookup.resolve({ items: [] });
                    await el.prefetchDeleteImpact();
                    const now = Date.now();
                    sandbox.stub(Date, 'now').returns(now + REFERENCES_CACHE_TTL_MS + 1);

                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(getReferencedByFragmentId.callCount).to.equal(2);
                });

                it('checks the new variations when they changed since the prefetch', async () => {
                    pendingLookup.resolve({ items: [] });
                    await el.prefetchDeleteImpact();
                    const variationPath = '/content/dam/mas/sandbox/en_CA/card';
                    const fragment = new Fragment({
                        id: 'card-id',
                        path: '/content/dam/mas/sandbox/en_US/card',
                        fields: [{ name: 'variations', values: [variationPath] }],
                        references: [{ id: 'variation-id', path: variationPath }],
                    });
                    el.inEdit.value = { get: () => fragment };
                    getReferencedByFragmentId.withArgs('variation-id').resolves({ items: [] });

                    await el.deleteFragment();
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(getReferencedByFragmentId.calledWith('variation-id')).to.be.true;
                    expect(el.deleteImpact).to.include({ checked: 2, total: 2 });
                });

                it('does not start a load once the editor is disconnected', async () => {
                    const prefetch = el.prefetchDeleteImpact();
                    connected = false;
                    await prefetch;

                    expect(getReferencedByFragmentId.called).to.be.false;
                });
            });

            it('clears the references cache once, through the committed delete', async () => {
                pendingLookup.resolve({ items: [] });
                await el.deleteFragment();
                await waitUntil(() => !el.deleteImpactLoading);
                sandbox.stub(router, 'navigateToPage').returns(async () => {});
                mockRepo.deleteFragmentWithVariations = sandbox.stub().callsFake(async () => {
                    Events.fragmentChanged.emit();
                    return { success: true, failedVariations: [] };
                });
                const generation = getReferencesCacheGeneration();

                await el.confirmDelete();

                expect(getReferencesCacheGeneration()).to.equal(generation + 1);
                expect(el.deleteImpact).to.be.null;
            });

            it('keeps the references cache when the delete fails', async () => {
                pendingLookup.resolve({ items: [] });
                await el.deleteFragment();
                await waitUntil(() => !el.deleteImpactLoading);
                mockRepo.deleteFragmentWithVariations = sandbox.stub().rejects(new Error('500'));
                const generation = getReferencesCacheGeneration();

                await el.confirmDelete();
                await el.deleteFragment();
                await waitUntil(() => !el.deleteImpactLoading);

                expect(getReferencesCacheGeneration()).to.equal(generation);
                expect(getReferencedByFragmentId.callCount).to.equal(1);
            });

            it('enables Delete after a failed lookup', async () => {
                await el.deleteFragment();
                pendingLookup.reject(new Error('500'));
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.deleteImpact.failedTargets).to.deep.equal(['/content/dam/mas/sandbox/en_US/card']);
                expect(deleteButton().hasAttribute('disabled')).to.be.false;
            });

            it('retries failed reference checks from the dialog and blocks Delete until the retry settles', async () => {
                await el.deleteFragment();
                pendingLookup.reject(new Error('500'));
                await el.deleteImpactPromise;
                const retryLookup = Promise.withResolvers();
                getReferencedByFragmentId.returns(retryLookup.promise);
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                const requestRetry = () =>
                    container.querySelector('mas-delete-impact').dispatchEvent(new CustomEvent('retry-failed-references'));

                requestRetry();
                const retryPromise = el.deleteImpactPromise;
                requestRetry();
                expect(el.deleteImpactPromise).to.equal(retryPromise);
                expect(el.deleteImpactLoading).to.be.true;
                expect(el.deleteImpactRetrying).to.be.true;
                expect(el.deleteImpact.failedTargets).to.deep.equal(['/content/dam/mas/sandbox/en_US/card']);
                render(el.deleteConfirmationDialog, container);
                const impactElement = container.querySelector('mas-delete-impact');
                expect(impactElement.retrying).to.be.true;
                expect(impactElement.loading).to.be.false;
                expect(deleteButton().hasAttribute('disabled')).to.be.true;
                await el.confirmDelete();
                expect(mockRepo.deleteFragmentWithVariations.called).to.be.false;
                retryLookup.resolve({ items: [] });
                await retryPromise;

                expect(getReferencedByFragmentId.callCount).to.equal(2);
                expect(el.deleteImpact.failedTargets).to.deep.equal([]);
                expect(el.deleteImpactLoading).to.be.false;
                expect(el.deleteImpactRetrying).to.be.false;
                expect(deleteButton().hasAttribute('disabled')).to.be.false;
                render(nothing, container);
            });

            it('does not restore retry results after cancelling the delete dialog', async () => {
                await el.deleteFragment();
                pendingLookup.reject(new Error('500'));
                await el.deleteImpactPromise;
                const retryLookup = Promise.withResolvers();
                getReferencedByFragmentId.returns(retryLookup.promise);
                const container = document.createElement('div');
                render(el.deleteConfirmationDialog, container);
                container.querySelector('mas-delete-impact').dispatchEvent(new CustomEvent('retry-failed-references'));
                const retryPromise = el.deleteImpactPromise;

                await waitUntil(() => getReferencedByFragmentId.calledTwice);
                expect(el.deleteImpactLoading).to.be.true;
                el.cancelDelete();
                retryLookup.resolve({ items: [] });
                await retryPromise;

                expect(el.showDeleteDialog).to.be.false;
                expect(el.deleteImpact).to.be.null;
                expect(el.deleteImpactLoading).to.be.false;
                render(nothing, container);
            });

            describe('deleting a variation', () => {
                beforeEach(() => {
                    const fragment = new Fragment({
                        id: 'variation-id',
                        path: '/content/dam/mas/sandbox/en_US/pzn/card',
                        fields: [],
                    });
                    el.inEdit.value = { get: () => fragment };
                    el.editorContextStore.isVariation.returns(true);
                    sandbox.stub(el, 'localeDefaultFragment').get(() => null);
                });

                it('still checks referrers and flags the impact as incomplete when the parent lookup fails', async () => {
                    const parentError = new Error('500');
                    sandbox.stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync').rejects(parentError);

                    await el.deleteFragment();
                    await waitUntil(() => getReferencedByFragmentId.called);
                    pendingLookup.resolve({ items: [] });
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(el.deleteImpact).to.include({ checked: 1, total: 1, parentLookupFailed: true });
                    expect(el.deleteImpact.failedTargets).to.deep.equal([]);
                    expect(console.error.calledWith('Delete impact: parent lookup failed:', parentError)).to.be.true;
                    expect(deleteButton().hasAttribute('disabled')).to.be.false;
                });

                it('does not flag the impact when the variation has no parent', async () => {
                    await el.deleteFragment();
                    await waitUntil(() => getReferencedByFragmentId.called);
                    pendingLookup.resolve({ items: [] });
                    await waitUntil(() => !el.deleteImpactLoading);

                    expect(el.deleteImpact.parentLookupFailed).to.be.false;
                });

                it('checks referrers while a hung parent lookup runs, then flags the impact once its deadline expires', async () => {
                    const deadlines = [];
                    sandbox.stub(AbortSignal, 'timeout').callsFake((ms) => {
                        const deadline = new AbortController();
                        deadlines.push({ ms, deadline });
                        return deadline.signal;
                    });
                    sandbox
                        .stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync')
                        .returns(Promise.withResolvers().promise);

                    await el.deleteFragment();
                    await waitUntil(() => getReferencedByFragmentId.called);
                    const { abortController } = getReferencedByFragmentId.firstCall.args[1];
                    pendingLookup.resolve({ items: [] });
                    await new Promise((resolve) => setTimeout(resolve));
                    expect(el.deleteImpactLoading).to.be.true;

                    for (const { ms, deadline } of deadlines) {
                        if (ms === DELETE_IMPACT_TIMEOUT_MS) deadline.abort(new DOMException('Timed out', 'TimeoutError'));
                    }
                    await el.deleteImpactPromise;

                    expect(abortController.signal.aborted).to.be.false;
                    expect(el.deleteImpact).to.include({ checked: 1, total: 1, parentLookupFailed: true });
                    expect(el.deleteImpact.failedTargets).to.deep.equal([]);
                    expect(deleteButton().hasAttribute('disabled')).to.be.false;
                });

                it('stops waiting for a stalled parent lookup on cancel', async () => {
                    sandbox
                        .stub(el.editorContextStore, 'getLocaleDefaultFragmentAsync')
                        .returns(Promise.withResolvers().promise);

                    await el.deleteFragment();
                    el.cancelDelete();
                    await el.deleteImpactPromise;

                    expect(getReferencedByFragmentId.called).to.be.false;
                    expect(el.deleteImpact).to.be.null;
                    expect(el.deleteImpactLoading).to.be.false;
                });
            });

            it('reports every target as failed and enables Delete when the load throws', async () => {
                Object.defineProperty(mockRepo, 'aem', {
                    get() {
                        throw new Error('boom');
                    },
                });

                await el.deleteFragment();
                await waitUntil(() => !el.deleteImpactLoading);

                expect(el.deleteImpactLoading).to.be.false;
                expect(el.deleteImpact.failedTargets).to.deep.equal(['/content/dam/mas/sandbox/en_US/card']);
                expect(deleteButton().hasAttribute('disabled')).to.be.false;
            });
        });
    });

    describe('cloning', () => {
        let el;
        let mockRepo;
        let originalProfile;
        let originalUsers;
        let originalShowCloneDialog;
        let hasChanges;

        beforeEach(() => {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            originalShowCloneDialog = Store.showCloneDialog.get();
            Store.profile.set({ email: 'author@adobe.com' });
            Store.users.set([]);
            Store.showCloneDialog.set(false);
            hasChanges = false;
            sandbox.stub(Store.editor, 'hasChanges').get(() => hasChanges);
            el = document.createElement('mas-fragment-editor');
            mockRepo = { copyFragment: sandbox.stub().resolves() };
            sandbox.stub(el, 'repository').get(() => mockRepo);
            const fragment = new Fragment({
                id: 'test-id',
                model: { path: CARD_MODEL_PATH },
                fields: [{ name: 'osi', values: ['osi'] }],
            });
            el.inEdit.value = { get: () => fragment };
        });

        afterEach(() => {
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
            Store.showCloneDialog.set(originalShowCloneDialog);
        });

        it('confirms clone', async () => {
            el.titleClone = 'New Title';
            await el.confirmClone();
            expect(mockRepo.copyFragment.calledWith('New Title')).to.be.true;
            expect(el.showCloneDialog).to.be.false;
        });

        for (const modelKey of ['id', 'path']) {
            for (const { group, allowed } of [
                { group: 'GRP-ODIN-MAS-PROMO-EDITORS', allowed: false },
                { group: 'GRP-ODIN-MAS-ACOM-EDITORS', allowed: false },
                { group: 'GRP-ODIN-MAS-PROMO-POWERUSERS', allowed: true },
                { group: 'GRP-ODIN-MAS-ADMINS', allowed: true },
                { group: null, allowed: false },
            ]) {
                describe(`promotion project with model ${modelKey} as ${group}`, () => {
                    beforeEach(() => {
                        Store.users.set(group ? [{ userPrincipalName: 'author@adobe.com', groups: [group] }] : []);
                        el.fragment.model = { [modelKey]: modelKey === 'id' ? PROMOTION_MODEL_ID : atob(PROMOTION_MODEL_ID) };
                    });

                    it(`allows opening the clone dialog: ${allowed}`, async () => {
                        hasChanges = true;
                        const discard = sandbox.stub(el, 'promptDiscardChanges').resolves(true);
                        const toast = sandbox.spy(Events.toast, 'emit');

                        await el.showClone();

                        expect(el.showCloneDialog).to.equal(allowed);
                        expect(Store.showCloneDialog.get()).to.equal(allowed);
                        expect(discard.calledOnce).to.equal(allowed);
                        if (!allowed) {
                            expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
                        }
                    });

                    it(`allows copying the project: ${allowed}`, async () => {
                        const toast = sandbox.spy(Events.toast, 'emit');

                        await el.confirmClone();

                        expect(mockRepo.copyFragment.calledOnce).to.equal(allowed);
                        if (!allowed) expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
                    });
                });
            }
        }

        it('rechecks project management permission after discard confirmation', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            el.fragment.model = { path: atob(PROMOTION_MODEL_ID) };
            hasChanges = true;
            sandbox.stub(el, 'promptDiscardChanges').callsFake(async () => {
                Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
                return true;
            });
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.showClone();

            expect(el.showCloneDialog).to.be.false;
            expect(Store.showCloneDialog.get()).to.be.false;
            expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
        });

        it('rechecks project management permission before confirming an open clone dialog', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            el.fragment.model = { path: atob(PROMOTION_MODEL_ID) };
            await el.showClone();
            expect(el.showCloneDialog).to.be.true;
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            const toast = sandbox.spy(Events.toast, 'emit');

            await el.confirmClone();

            expect(mockRepo.copyFragment.called).to.be.false;
            expect(toast.calledWithMatch({ variant: 'negative' })).to.be.true;
        });

        it('disables clone confirmation when project management permission is revoked', async () => {
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            el.fragment.model = { path: atob(PROMOTION_MODEL_ID) };
            await el.showClone();
            Store.users.set([{ userPrincipalName: 'author@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            const container = document.createElement('div');

            render(el.cloneConfirmationDialog, container);

            expect(container.querySelector('sp-button[variant="accent"]').hasAttribute('disabled')).to.be.true;
        });

        for (const path of [CARD_MODEL_PATH, COLLECTION_MODEL_PATH]) {
            it(`still duplicates ordinary fragments with model ${path} without promotion management permission`, async () => {
                el.fragment.model = { path };

                await el.showClone();
                await el.confirmClone();

                expect(mockRepo.copyFragment.calledOnce).to.be.true;
            });
        }
    });

    describe('updateFragment', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            el.inEdit.value = { updateField: sandbox.stub() };
        });

        it('updates field from target value', () => {
            const event = { target: { dataset: { field: 'title' }, value: 'New Title' } };
            el.updateFragment(event);
            expect(el.inEdit.value.updateField.calledWith('title', ['New Title'])).to.be.true;
        });

        it('updates field from target checked', () => {
            const event = { target: { dataset: { field: 'locReady' }, checked: true } };
            el.updateFragment(event);
            expect(el.inEdit.value.updateField.calledWith('locReady', [true])).to.be.true;
        });

        it('updates field from multiline value', () => {
            const event = { target: { dataset: { field: 'tags' }, value: 'tag1,tag2', multiline: true } };
            el.updateFragment(event);
            expect(el.inEdit.value.updateField.calledWith('tags', ['tag1', 'tag2'])).to.be.true;
        });
    });

    describe('dialog visibility', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            sandbox.stub(el, 'isConnected').get(() => true);
            const fragment = new Fragment({ id: 'test-id', path: '/path' });
            el.inEdit.value = { get: () => fragment };
            // Mock Store.editor
            sandbox.stub(Store.editor, 'hasChanges').get(() => false);
        });

        it('shows and cancels delete dialog', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const repository = {
                getPromoVariationPaths: sandbox.stub().resolves([]),
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                                getReferencedBy: sandbox.stub().resolves({ parentReferences: [] }),
                            },
                        },
                    },
                },
            };
            sandbox.stub(el, 'repository').get(() => repository);
            await el.deleteFragment();
            expect(el.showDeleteDialog).to.be.true;
            el.cancelDelete();
            await el.deleteImpactPromise;
            expect(el.showDeleteDialog).to.be.false;
        });

        it('shows and cancels clone dialog', async () => {
            await el.showClone();
            expect(el.showCloneDialog).to.be.true;
            el.cancelClone();
            expect(el.showCloneDialog).to.be.false;
        });

        it('shows and cancels create variation dialog', () => {
            el.showCreateVariation();
            expect(el.showCreateVariationDialog).to.be.true;
            el.cancelCreateVariation();
            expect(el.showCreateVariationDialog).to.be.false;
        });
    });

    describe('utility functions', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
        });

        it('goToTranslationEditor navigates to translation editor', async () => {
            const navigateSpy = sandbox.stub(router, 'navigateToTranslationEditor');
            Store.fragmentEditor.translatedLocales.set([{ locale: 'en_US', path: '/path/en_US/f' }]);
            await el.goToTranslationEditor();
            expect(navigateSpy.calledOnce).to.be.true;
            expect(navigateSpy.firstCall.args[0]).to.deep.equal({
                targetLocale: 'en_US',
                fragmentPath: '/path/en_US/f',
                isCollection: false,
            });
        });

        it('goToTranslationEditor passes isCollection when fragment model is collection', async () => {
            const navigateSpy = sandbox.stub(router, 'navigateToTranslationEditor');
            Store.fragmentEditor.translatedLocales.set([{ locale: 'en_US', path: '/path/coll' }]);
            sandbox.stub(Store, 'localeOrRegion').returns('pl_PL');
            const collectionFragment = new Fragment({
                id: 'c1',
                path: '/path/coll',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [],
                tags: [],
            });
            Object.defineProperty(el, 'fragment', { get: () => collectionFragment, configurable: true });
            await el.goToTranslationEditor();
            expect(navigateSpy.firstCall.args[0]).to.deep.equal({
                targetLocale: 'pl_PL',
                fragmentPath: '/path/coll',
                isCollection: true,
            });
        });
    });

    describe('rendering helpers', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'test-id',
                path: '/content/dam/mas/s/en_US/f',
                model: { path: CARD_MODEL_PATH },
                fields: [{ name: 'variant', values: ['plans'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
        });

        it('renders authorPath', async () => {
            const authorPath = el.authorPath;
            expect(authorPath.values[0]).to.contain('merch-card');
        });

        it('renders fragmentEditor', async () => {
            const editor = el.fragmentEditor;
            expect(editor).to.not.equal(nothing);
        });

        it('renders previewColumn', async () => {
            el.previewResolved = true;
            const preview = el.previewColumn;
            expect(preview).to.not.equal(nothing);
        });

        describe('countdown preview notice', () => {
            const start = '2026-11-02T04:00:00Z';
            const end = '2026-11-13T14:00:00Z';
            let preview;
            let service;

            beforeEach(() => {
                preview = new Fragment({
                    ...el.fragment,
                    previewLocale: 'en_IN',
                    fields: [
                        ...el.fragment.fields,
                        { name: 'description', values: ['<p><a href="#">countdown-timer</a></p>'] },
                    ],
                });
                el.inEdit.value.previewStore = { value: preview, resolved: true, resolveFragment: sandbox.stub() };
                el.previewResolved = true;
                service = { settings: { instant: '2026-11-05T12:00:00Z' } };
                sandbox.stub(document, 'querySelector').callThrough().withArgs('mas-commerce-service').returns(service);
            });

            const renderNotice = () => {
                const container = document.createElement('div');
                render(el.countdownPreviewNotice, container);
                return container;
            };

            for (const dates of [{}, { cdtStart: start }, { cdtEnd: end }]) {
                it(`explains missing countdown dates with ${Object.keys(dates).join(', ') || 'neither date'} resolved`, () => {
                    Object.assign(preview, dates, { countdownStatus: 'missing-dates' });
                    const container = document.createElement('div');
                    render(el.previewColumn, container);

                    const notice = container.querySelector('#countdown-preview-notice');
                    expect(notice).to.exist;
                    expect(notice.getAttribute('role')).to.equal('status');
                    expect(notice.textContent.trim()).to.match(/^Countdown timer:/);
                    expect(notice.textContent).to.include('selected promotion is missing');
                    expect(notice.textContent).to.include('Countdown Timer Start and Countdown Timer End (local time)');
                });
            }

            for (const [state, text] of [
                ['no-project', 'No promotion project is linked'],
                ['no-match', 'No matching promotion applies'],
                ['lookup-failed', "Couldn't load countdown settings"],
            ]) {
                it(`explains ${state} without claiming countdown dates are missing`, () => {
                    preview.countdownStatus = state;
                    const textContent = renderNotice().textContent;
                    expect(textContent.trim()).to.match(/^Countdown timer:/);
                    expect(textContent).to.include(text);
                    expect(textContent).to.not.include('selected promotion is missing');
                });
            }

            it('explains clone membership without assuming every unlinked card is a clone', () => {
                preview.countdownStatus = 'no-project';
                expect(renderNotice().textContent).to.include('For cloned cards, copying an offer or promo code does not copy');
            });

            it('shows the effective preview locale and UTC time for an unmatched promotion', () => {
                preview.countdownStatus = 'no-match';
                const text = renderNotice().textContent;
                expect(text).to.include('en_IN');
                expect(text).to.include('5 Nov 2026, 12:00 UTC');
            });

            for (const [instant, expected] of [
                ['2026-11-01T12:00:00Z', 'Countdown starts on 2 Nov 2026, 04:00 local time'],
                ['2026-11-14T12:00:00Z', 'Countdown ended on 13 Nov 2026, 14:00 local time'],
            ]) {
                it(`uses the preview's effective time ${instant}`, () => {
                    Object.assign(preview, { cdtStart: start, cdtEnd: end, countdownStatus: 'ready' });
                    service.settings.instant = instant;
                    expect(renderNotice().textContent).to.include(expected);
                });
            }

            it('clears the notice when both dates resolve and the countdown is active', () => {
                preview.countdownStatus = 'missing-dates';
                expect(el.countdownPreviewNotice).to.not.equal(nothing);
                Object.assign(preview, { cdtStart: start, cdtEnd: end, countdownStatus: 'ready' });
                expect(el.countdownPreviewNotice).to.equal(nothing);
            });

            it('stays silent while the countdown lookup has not run for a freshly typed sentinel', () => {
                delete preview.countdownStatus;
                expect(el.countdownPreviewNotice).to.equal(nothing);
            });

            it('explains an invalid countdown range', () => {
                Object.assign(preview, { cdtStart: end, cdtEnd: start, countdownStatus: 'ready' });
                expect(renderNotice().textContent).to.include('Countdown end must be later than countdown start.');
            });

            it('refreshes live notices at start and expiry and clears its timer on disconnect', () => {
                const now = Date.parse('2026-11-05T12:00:00Z');
                const clock = sandbox.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
                service.settings.instant = undefined;
                Object.assign(preview, {
                    cdtStart: new Date(now + 1000).toISOString(),
                    cdtEnd: new Date(now + 2000).toISOString(),
                    countdownStatus: 'ready',
                });
                sandbox.stub(el, 'isConnected').get(() => true);
                sandbox.stub(el, 'fragment').get(() => null);
                const requestUpdate = sandbox.stub(el, 'requestUpdate');

                el.updated(new Map());
                expect(renderNotice().textContent).to.include('Countdown starts');
                clock.tick(1001);
                expect(requestUpdate.calledOnce).to.be.true;
                expect(el.countdownPreviewNotice).to.equal(nothing);

                el.updated(new Map());
                clock.tick(1000);
                expect(requestUpdate.calledTwice).to.be.true;
                expect(renderNotice().textContent).to.include('Countdown ended');

                preview.cdtEnd = new Date(now + 10000).toISOString();
                el.updated(new Map());
                expect(clock.countTimers()).to.equal(1);
                el.disconnectedCallback();
                expect(clock.countTimers()).to.equal(0);
            });

            it('does not run a live clock for a fixed preview instant', () => {
                const clock = sandbox.useFakeTimers({ now: Date.parse(start), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
                Object.assign(preview, { cdtStart: start, cdtEnd: end });
                sandbox.stub(el, 'isConnected').get(() => true);
                sandbox.stub(el, 'fragment').get(() => null);
                el.updated(new Map());
                expect(clock.countTimers()).to.equal(0);
            });

            it('retries failed lookups through the existing preview resolver', () => {
                preview.countdownStatus = 'lookup-failed';
                const button = renderNotice().querySelector('sp-button');
                button.click();
                expect(el.fragmentStore.previewStore.resolveFragment.calledOnceWithExactly(true)).to.be.true;
            });

            it('does not show a notice without a countdown link', () => {
                preview.updateField('description', ['<p>Offer details</p>']);
                expect(el.countdownPreviewNotice).to.equal(nothing);
            });

            it('waits for preview resolution before showing a notice', () => {
                el.previewResolved = false;
                expect(el.countdownPreviewNotice).to.equal(nothing);
            });
        });
    });

    describe('missing variation state', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            sandbox.stub(Store, 'localeOrRegion').returns('tr_TR');
            el.inEdit.value = {
                get: () => ({
                    id: 'test-id',
                    path: '/content/dam/mas/s/en_US/f',
                    listLocaleVariations: () => [],
                }),
            };
        });

        it('returns missing variation panel when locale mismatch and no variation exists', async () => {
            const state = el.missingVariationState;
            expect(state).to.not.be.null;
            // Check that the template contains the expected ID
            expect(state.strings.join('')).to.contain('id="missing-variation-panel"');
        });

        it('does not show missing variation when grouped preview locale is in pzn tags', () => {
            Store.search.set({ path: 'sandbox', region: 'fr_CA' });
            Store.filters.set({ locale: 'fr_FR' });
            sandbox.stub(el.editorContextStore, 'isGroupedVariationByPath').value(true);
            const groupedFragment = new Fragment({
                id: 'grouped-id',
                path: '/content/dam/mas/sandbox/fr_FR/pac/pzn/grouped',
                fields: [{ name: 'pznTags', values: ['/content/cq:tags/mas/locale/fr_CA'] }],
            });
            el.inEdit.value = { get: () => groupedFragment };
            Store.fragmentEditor.fragmentId.set('grouped-id');
            expect(el.missingVariationState).to.be.null;
        });

        it('viewSourceFragment resets region and sets locale to en_US', () => {
            const searchSetSpy = sandbox.stub(Store.search, 'set');
            const filtersSetSpy = sandbox.stub(Store.filters, 'set');
            el.viewSourceFragment();
            expect(searchSetSpy.calledOnce).to.be.true;
            expect(filtersSetSpy.calledOnce).to.be.true;
            expect(filtersSetSpy.firstCall.args[0]({ locale: 'tr_TR' })).to.deep.equal({ locale: 'en_US' });
        });

        it('viewSourceFragment does not navigate when the grouped en_US variation is already loaded', async () => {
            sandbox.stub(el.editorContextStore, 'isGroupedVariationByPath').value(true);
            Store.fragmentEditor.translatedLocales.set([
                { locale: 'en_US', id: 'test-id', path: '/content/dam/mas/s/en_US/f' },
            ]);
            const searchSetSpy = sandbox.stub(Store.search, 'set');
            const filtersSetSpy = sandbox.stub(Store.filters, 'set');
            const navigateSpy = sandbox.stub(router, 'navigateToFragmentEditor').resolves();

            await el.viewSourceFragment();

            expect(navigateSpy.called).to.be.false;
            expect(searchSetSpy.calledOnce).to.be.true;
            expect(filtersSetSpy.calledOnce).to.be.true;
            expect(filtersSetSpy.firstCall.args[0]({ locale: 'tr_TR' })).to.deep.equal({ locale: 'en_US' });
        });
    });

    describe('navigation', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            el.localeDefaultFragment = { id: 'parent-id', path: '/content/dam/mas/s/en_US/f' };
        });

        it('navigates to locale default fragment', async () => {
            const navigateSpy = sandbox.stub(router, 'navigateToFragmentEditor');
            await el.navigateToLocaleDefaultFragment();
            expect(navigateSpy.calledWith('parent-id')).to.be.true;
        });

        it('sets Store.search.path to parent surface on navigateToLocaleDefaultFragment', async () => {
            el.localeDefaultFragment = { id: 'parent-id', path: '/content/dam/mas/nala/en_US/parent-card' };
            sandbox.stub(router, 'navigateToFragmentEditor').resolves();
            const searchSetSpy = sandbox.stub(Store.search, 'set');
            await el.navigateToLocaleDefaultFragment();
            const pathCall = searchSetSpy.getCalls().find((call) => {
                const result = call.args[0]({ path: 'sandbox' });
                return result?.path === 'nala';
            });
            expect(pathCall, 'Store.search.set should be called with path=nala').to.not.be.undefined;
        });
    });

    describe('additional rendering and logic', () => {
        let el;
        beforeEach(() => {
            el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'test-id',
                path: '/content/dam/mas/s/en_US/f',
                model: { path: CARD_MODEL_PATH },
                fields: [{ name: 'variant', values: ['plans'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
        });

        it('updates clone fragment internal', () => {
            const event = { target: { value: 'New Clone Title' } };
            el.updateCloneFragmentInternal(event);
            expect(el.titleClone).to.equal('New Clone Title');
        });

        it('handles fragment copied', () => {
            const navigateSpy = sandbox.stub(router, 'navigateToFragmentEditor');
            el.handleFragmentCopied({ detail: { fragment: { id: 'copied-id' } } });
            expect(navigateSpy.calledOnce).to.be.true;
            expect(navigateSpy.firstCall.args[0]).to.equal('copied-id');
        });

        it('handleFragmentCopied calls cancelCreateVariation and navigates when parentFragment is present', () => {
            const navigateSpy = sandbox.stub(router, 'navigateToFragmentEditor');
            sandbox.stub(el, 'cancelCreateVariation');
            el.handleFragmentCopied({
                detail: { fragment: { id: 'copied-with-parent' }, parentFragment: { id: 'parent-id', path: '/p' } },
            });
            expect(el.cancelCreateVariation.calledOnce).to.be.true;
            expect(navigateSpy.calledOnce).to.be.true;
            expect(navigateSpy.firstCall.args[0]).to.equal('copied-with-parent');
        });

        it('renders locale variation header', async () => {
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            const header = el.localeVariationHeader;
            expect(header).to.not.equal(nothing);
        });

        describe('baseline header', () => {
            const showBaseline = (path) => {
                const fragment = new Fragment({
                    id: 'baseline-id',
                    path,
                    model: { path: CARD_MODEL_PATH },
                    tags: [],
                    fields: [],
                });
                el.inEdit.value = { get: () => fragment };
                sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            };
            const details = (template) => {
                const container = document.createElement('div');
                render(template, container);
                const banner = container.querySelector('.baseline-banner');
                return {
                    badge: banner.querySelector('sp-badge[variant="purple"]').textContent.trim(),
                    details: Object.fromEntries(
                        [...banner.querySelectorAll('.baseline-banner-details > div')].map((row) => [
                            row.querySelector('dt').textContent.trim(),
                            row.querySelector('dd').textContent.trim(),
                        ]),
                    ),
                };
            };

            it('marks a baseline with its template and PA code above the form and the preview', () => {
                showBaseline('/content/dam/mas/sandbox/en_US/baselines/plans/ccsn_direct_individual/baseline');

                for (const header of [el.localeVariationHeader, el.previewVariationHeader]) {
                    expect(details(header)).to.deep.equal({
                        badge: 'Baseline',
                        details: { Template: 'Plans', 'PA code': 'ccsn_direct_individual', 'Market segment': 'COM' },
                    });
                }
            });

            it('marks the market segment of a segment baseline', () => {
                showBaseline('/content/dam/mas/sandbox/en_US/baselines/plans/ccsn_direct_individual/edu/baseline');

                expect(details(el.previewVariationHeader).details).to.deep.equal({
                    Template: 'Plans',
                    'PA code': 'ccsn_direct_individual',
                    'Market segment': 'EDU',
                });
            });

            it('shows an unknown template as is', () => {
                showBaseline('/content/dam/mas/sandbox/en_US/baselines/custom-template/PA-1/baseline');

                expect(details(el.previewVariationHeader).details.Template).to.equal('custom-template');
            });
        });

        it('renders promo variation header in preview for promo paths', () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card';
            const fragment = new Fragment({
                id: 'promo-var-id',
                path: promoPath,
                model: { path: CARD_MODEL_PATH },
                tags: [],
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

            const leftContainer = document.createElement('div');
            render(el.localeVariationHeader, leftContainer);
            expect(leftContainer.textContent).to.not.include('Promo variation');

            const previewContainer = document.createElement('div');
            render(el.previewVariationHeader, previewContainer);
            expect(previewContainer.textContent).to.include('Promo variation:');
            expect(previewContainer.textContent).to.include('Back To School');
            expect(previewContainer.textContent).to.not.include('Regional variation');
        });

        it('renders promo variation preview header from path when mas:promotion tag is missing', () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card';
            const fragment = new Fragment({
                id: 'promo-var-id',
                path: promoPath,
                model: { path: CARD_MODEL_PATH },
                tags: [{ id: 'mas:status/draft' }],
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

            const leftContainer = document.createElement('div');
            render(el.localeVariationHeader, leftContainer);
            expect(leftContainer.textContent).to.not.include('Promo variation');

            const previewContainer = document.createElement('div');
            render(el.previewVariationHeader, previewContainer);
            expect(previewContainer.textContent).to.include('Promo variation:');
            expect(previewContainer.textContent).to.include('Back To School');
        });

        it('renders the promo variation header (not the grouped variation header) for a promo variation created from a grouped variation, with Grouped variation shown separately from Geos', () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card/pzn/edu';
            const fragment = new Fragment({
                id: 'promo-var-grouped-id',
                path: promoPath,
                model: { path: CARD_MODEL_PATH },
                tags: [{ id: 'mas:promotion/back-to-school' }],
                fields: [{ name: 'pznTags', values: ['mas:pzn/edu', 'mas:pzn/country/ar'] }],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

            const previewContainer = document.createElement('div');
            render(el.previewVariationHeader, previewContainer);
            expect(previewContainer.textContent).to.include('Promo variation:');
            expect(previewContainer.textContent).to.include('Back To School');
            const geosLine = previewContainer.querySelectorAll('.preview-header-geos')[0].textContent;
            expect(geosLine).to.include('Geos:');
            expect(geosLine).to.include('ar');
            expect(geosLine).to.not.include('edu');
            expect(previewContainer.textContent).to.include('Grouped variation:');
            expect(previewContainer.textContent).to.include('edu');
        });

        describe('disabled geos on a promo variation of a default card', () => {
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/back-to-school';
            const promoPath = `${promoFolder}/my-card`;
            let originalFragmentId;

            const openPromoVariation = (projectGeos, siblingPznTags) => {
                const fragment = new Fragment({
                    id: 'promo-var-id',
                    path: promoPath,
                    model: { path: CARD_MODEL_PATH },
                    tags: [{ id: 'mas:promotion/back-to-school' }],
                    fields: [{ name: 'tags', values: ['mas:promotion/back-to-school'] }],
                });
                el.inEdit.value = { get: () => fragment };
                el.editorContextStore.localeDefaultFragment = {
                    id: 'parent-id',
                    path: '/content/dam/mas/sandbox/en_US/my-card',
                };
                Store.promotions.promotionId.set('promo-project-id');
                Store.fragmentEditor.fragmentId.value = fragment.id;
                const fragments = {
                    getById: sandbox
                        .stub()
                        .resolves({ id: 'promo-project-id', fields: [{ name: 'geos', values: projectGeos }] }),
                    search: makeSearchStub(sandbox, {
                        [promoFolder]: [
                            { id: fragment.id, path: promoPath, fields: [] },
                            { id: 'sibling-id', path: `${promoPath}-2`, fields: [{ name: 'pznTags', values: siblingPznTags }] },
                        ],
                    }),
                    getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                };
                const mockRepo = { loadPromotions: sandbox.stub().resolves(), aem: { sites: { cf: { fragments } } } };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.disabledPromoGeoOptions = ['not-loaded'];
                el.willUpdate(new Map());
            };

            beforeEach(() => {
                originalFragmentId = Store.fragmentEditor.fragmentId.value;
            });

            afterEach(() => {
                Store.promotions.promotionId.set(null);
                Store.fragmentEditor.fragmentId.value = originalFragmentId;
            });

            it('keeps every geo selectable when a sibling has no pznTags', async () => {
                openPromoVariation(['mas:locale/de_AT', 'mas:locale/en_NG'], []);
                await waitUntil(() => !el.disabledPromoGeoOptions.includes('not-loaded'), 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal([]);
            });

            it('disables only the audience a sibling targets', async () => {
                openPromoVariation(['mas:pzn/pzn-edu', 'mas:pzn/pzn-smb'], ['mas:pzn/pzn-smb']);
                await waitUntil(() => !el.disabledPromoGeoOptions.includes('not-loaded'), 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal(['mas:pzn/pzn-smb']);
            });
        });

        describe('disabled geos on a promo variation of a grouped variation', () => {
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/back-to-school';
            const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
            const groupedPath = `${defaultPath}/pzn/edu`;
            const promoPath = `${promoFolder}/my-card/pzn/edu`;
            const projectGeos = ['mas:pzn/country/in', 'mas:pzn/country/fr', 'mas:pzn/country/de'];
            const groupedSibling = {
                id: 'grouped-sibling-id',
                path: `${promoPath}-2`,
                fields: [{ name: 'pznTags', values: ['mas:pzn/edu', 'mas:pzn/country/fr'] }],
            };
            let originalFragmentId;

            const openPromoVariation = (otherPromoVariations) => {
                const fragment = new Fragment({
                    id: 'promo-var-grouped-id',
                    path: promoPath,
                    model: { path: CARD_MODEL_PATH },
                    tags: [{ id: 'mas:promotion/back-to-school' }],
                    fields: [{ name: 'pznTags', values: ['mas:pzn/edu'] }],
                });
                el.inEdit.value = { get: () => fragment };
                el.editorContextStore.localeDefaultFragment = { id: 'parent-id', path: defaultPath };
                Store.promotions.promotionId.set('promo-project-id');
                Store.fragmentEditor.fragmentId.value = fragment.id;
                const fragments = {
                    getById: sandbox.stub().resolves({
                        id: 'promo-project-id',
                        fields: [{ name: 'geos', values: projectGeos }],
                    }),
                    getByPath: sandbox
                        .stub()
                        .withArgs(groupedPath)
                        .resolves({
                            id: 'grouped-id',
                            path: groupedPath,
                            fields: [{ name: 'pznTags', values: ['mas:pzn/edu'] }],
                        }),
                    search: makeSearchStub(sandbox, {
                        [promoFolder]: [{ id: fragment.id, path: promoPath, fields: [] }, ...otherPromoVariations],
                    }),
                    getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                };
                const mockRepo = { loadPromotions: sandbox.stub().resolves(), aem: { sites: { cf: { fragments } } } };
                sandbox.stub(el, 'repository').get(() => mockRepo);
                el.willUpdate(new Map());
            };

            beforeEach(() => {
                originalFragmentId = Store.fragmentEditor.fragmentId.value;
            });

            afterEach(() => {
                Store.promotions.promotionId.set(null);
                Store.fragmentEditor.fragmentId.value = originalFragmentId;
            });

            it('keeps a geo used by a promo variation of the default card selectable', async () => {
                const defaultCardPromo = {
                    id: 'default-promo-id',
                    path: `${promoFolder}/my-card`,
                    fields: [{ name: 'pznTags', values: ['mas:pzn/country/in'] }],
                };

                openPromoVariation([defaultCardPromo, groupedSibling]);
                await waitUntil(() => el.disabledPromoGeoOptions.length, 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal(['mas:pzn/country/fr']);
            });

            it('does not disable every geo when the default card has a geo-less promo variation', async () => {
                const geoLessDefaultCardPromo = { id: 'default-promo-id', path: `${promoFolder}/my-card`, fields: [] };

                openPromoVariation([geoLessDefaultCardPromo, groupedSibling]);
                await waitUntil(() => el.disabledPromoGeoOptions.length, 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal(['mas:pzn/country/fr']);
            });

            it('disables the geo of a sibling of the same grouped variation, without its personalization tag', async () => {
                openPromoVariation([groupedSibling]);
                await waitUntil(() => el.disabledPromoGeoOptions.length, 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal(['mas:pzn/country/fr']);
            });

            it('keeps every geo selectable when a sibling of the same grouped variation has no geo', async () => {
                const geoLessGroupedSibling = {
                    id: 'grouped-sibling-id',
                    path: `${promoPath}-2`,
                    fields: [{ name: 'pznTags', values: ['mas:pzn/edu'] }],
                };
                el.disabledPromoGeoOptions = ['not-loaded'];

                openPromoVariation([geoLessGroupedSibling]);
                await waitUntil(() => !el.disabledPromoGeoOptions.includes('not-loaded'), 'disabled geos should load');

                expect(el.disabledPromoGeoOptions).to.deep.equal([]);
            });
        });

        it('loads promo geo options from the fragment promotion tag when no promotion project is open', async () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card';
            const fragment = new Fragment({
                id: 'promo-var-deeplink-id',
                path: promoPath,
                model: { path: CARD_MODEL_PATH },
                tags: [{ id: 'mas:promotion/back-to-school' }],
                fields: [],
            });
            el.inEdit.value = { get: () => fragment };
            Store.promotions.inEdit.set(null);
            Store.promotions.promotionId.set(null);
            Store.promotions.list.data.set([
                {
                    get: () => ({
                        getFieldValues: (name) => {
                            if (name === 'tags') return ['mas:promotion/back-to-school'];
                            if (name === 'geos') return ['mas:pzn/country/ar', 'mas:pzn/country/fr'];
                            return [];
                        },
                    }),
                },
            ]);
            Store.promotions.list.data.setMeta('listFetched', true);
            const originalFragmentId = Store.fragmentEditor.fragmentId.value;
            Store.fragmentEditor.fragmentId.value = fragment.id;
            sandbox.stub(el, 'repository').get(() => ({
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                search: makeSearchStub(sandbox, {}),
                                getReferencedByFragmentId: sandbox.stub().resolves({ items: [] }),
                            },
                        },
                    },
                },
                loadPromotions: sandbox.stub().resolves(),
            }));

            el.willUpdate(new Map());
            await new Promise((resolve) => setTimeout(resolve, 20));

            expect(el.promotionGeoOptions).to.deep.equal(['mas:pzn/country/ar', 'mas:pzn/country/fr']);

            Store.promotions.list.data.set([]);
            Store.promotions.list.data.removeMeta('listFetched');
            Store.fragmentEditor.fragmentId.value = originalFragmentId;
        });

        it('does not render promo variation preview header on default fragment opened from promotion project', () => {
            const defaultPath = '/content/dam/mas/sandbox/en_US/my-card';
            const fragment = new Fragment({
                id: 'default-card-id',
                path: defaultPath,
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            el.editorContextStore.localeDefaultFragment = null;
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            Store.promotions.promotionId.set('promo-project-id');

            const leftContainer = document.createElement('div');
            render(el.localeVariationHeader, leftContainer);
            expect(leftContainer.textContent).to.not.include('Promo variation');

            const previewContainer = document.createElement('div');
            render(el.previewVariationHeader, previewContainer);
            expect(previewContainer.textContent).to.not.include('Promo variation');
            Store.promotions.promotionId.set(null);
        });

        it('renders regional variation header for non-promo locale variations', () => {
            const fragment = new Fragment({
                id: 'locale-var-id',
                path: '/content/dam/mas/sandbox/en_QA/my-card',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            const container = document.createElement('div');
            render(el.localeVariationHeader, container);
            expect(container.textContent).to.include('Regional variation:');
            expect(container.textContent).to.not.include('Promo variation');
        });

        it('renders the deprecation notice for regional variations at the validation alert spot, not in the locale header', () => {
            const fragment = new Fragment({
                id: 'locale-var-id',
                path: '/content/dam/mas/sandbox/en_QA/my-card',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            const container = document.createElement('div');
            render(el.localeVariationHeader, container);
            expect(container.textContent).to.include('Regional variation:');
            expect(container.querySelector('.locale-variation-deprecation-notice')).to.not.exist;

            const noticeContainer = document.createElement('div');
            render(el.localeVariationDeprecationNotice, noticeContainer);
            const notice = noticeContainer.querySelector('.locale-variation-deprecation-notice');
            expect(notice).to.exist;
            expect(notice.getAttribute('role')).to.equal('status');
            expect(notice.querySelector('sp-icon-alert')).to.exist;
            expect(notice.textContent.trim()).to.equal(
                'Local variations are deprecated in favour of Grouped Variation. Locale variation will show up as usual until they are migrated. If you can, migrate this variation to become a Grouped variation',
            );
            expect(notice.querySelector('a, button, sp-button')).to.not.exist;

            sandbox.stub(el, 'localeDefaultFragment').get(() => ({
                id: 'parent-id',
                title: 'Parent',
                path: '/content/dam/mas/sandbox/en_US/my-card',
            }));
            const editorContainer = document.createElement('div');
            render(el.fragmentEditor, editorContainer);
            const cardEditor = editorContainer.querySelector('merch-card-editor');
            expect(cardEditor).to.exist;
            expect(
                editorContainer
                    .querySelector('.derived-from-container')
                    .nextElementSibling.classList.contains('locale-variation-deprecation-notice'),
            ).to.be.true;
            expect(editorContainer.querySelector('merch-card-editor .locale-variation-deprecation-notice')).to.not.exist;
            expect(editorContainer.querySelector('.section .locale-variation-deprecation-notice')).to.not.exist;
            expect(cardEditor.deprecationNotice).to.be.undefined;

            const previewContainer = document.createElement('div');
            render(el.previewVariationHeader, previewContainer);
            expect(previewContainer.querySelector('.locale-variation-deprecation-notice')).to.not.exist;
        });

        it('does not render the deprecation notice for grouped or non-variation fragments', () => {
            const grouped = new Fragment({
                id: 'grouped-var-id',
                path: '/content/dam/mas/sandbox/en_US/pzn/my-card',
                model: { path: CARD_MODEL_PATH },
                fields: [{ name: 'pznTags', type: 'tag', values: ['mas:locale/fr_FR'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => grouped };
            const isVariation = sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            const container = document.createElement('div');
            expect(el.localeVariationDeprecationNotice).to.equal(nothing);
            render(el.fragmentEditor, container);
            expect(container.querySelector('.locale-variation-deprecation-notice')).to.not.exist;

            isVariation.returns(false);
            expect(el.localeVariationDeprecationNotice).to.equal(nothing);
            render(el.fragmentEditor, container);
            expect(container.querySelector('.locale-variation-deprecation-notice')).to.not.exist;

            isVariation.returns(true);
            sandbox.stub(el, 'isPromoVariationFragment').returns(true);
            expect(el.localeVariationDeprecationNotice).to.equal(nothing);
        });

        it('renders the deprecation notice right after the derived-from block for collection regional variations', () => {
            const fragment = new Fragment({
                id: 'collection-var-id',
                path: '/content/dam/mas/sandbox/en_QA/my-collection',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            sandbox.stub(el, 'localeDefaultFragment').get(() => ({
                id: 'parent-id',
                title: 'Parent',
                path: '/content/dam/mas/sandbox/en_US/my-collection',
            }));

            const container = document.createElement('div');
            render(el.fragmentEditor, container);
            expect(
                container
                    .querySelector('.derived-from-container')
                    .nextElementSibling.classList.contains('locale-variation-deprecation-notice'),
            ).to.be.true;
            expect(container.querySelector('.section .locale-variation-deprecation-notice')).to.not.exist;
        });

        it('renders the deprecation notice before the section when there is no distinct parent', () => {
            const fragment = new Fragment({
                id: 'locale-var-id',
                path: '/content/dam/mas/sandbox/en_QA/my-card',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            const container = document.createElement('div');
            render(el.fragmentEditor, container);
            const notice = container.querySelector('.locale-variation-deprecation-notice');
            expect(notice).to.exist;
            expect(container.querySelector('.section').previousElementSibling).to.equal(notice);
        });

        it('renders derived from container', async () => {
            el.localeDefaultFragment = { id: 'parent-id', path: '/content/dam/mas/s/en_US/f', title: 'Parent' };
            const container = el.derivedFromContainer;
            expect(container).to.not.equal(nothing);
        });

        describe('derived from links', () => {
            let container;

            beforeEach(() => {
                el.localeDefaultFragment = { id: 'parent-id', path: '/content/dam/mas/s/en_US/f', title: 'Parent' };
                container = document.createElement('div');
                container.addEventListener('click', (event) => event.preventDefault());
                render(el.derivedFromContainer, container, { host: el });
            });

            const click = (init = {}) =>
                container
                    .querySelector('.derived-from-link')
                    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));

            it('link to the editor of the locale default fragment, so it can open in a new tab', () => {
                const fragmentIds = [...container.querySelectorAll('.derived-from-container a')].map((link) =>
                    new URLSearchParams(link.getAttribute('href').slice(1)).get('fragmentId'),
                );
                expect(fragmentIds).to.deep.equal(['parent-id', 'parent-id']);
            });

            it('open the locale default fragment in place on a plain click', () => {
                const navigate = sandbox.stub(el, 'navigateToLocaleDefaultFragment');
                click();
                expect(navigate.calledOnce).to.be.true;
            });

            it('leave modified clicks to the browser', () => {
                const navigate = sandbox.stub(el, 'navigateToLocaleDefaultFragment');
                click({ metaKey: true });
                click({ ctrlKey: true });
                expect(navigate.called).to.be.false;
            });
        });

        it('renders preview skeleton', () => {
            const skeleton = el.previewSkeleton;
            expect(skeleton).to.not.equal(nothing);
        });

        it('binds no target fragment to mas-related-variations when there is no fragment', () => {
            el.inEdit.value = { get: () => null };
            const container = document.createElement('div');
            render(el.relatedVariationsSection, container);
            const related = container.querySelector('mas-related-variations');
            expect(related).to.be.null;
        });

        it('renders nothing from mas-related-variations for promo variation paths', () => {
            const promoPath = '/content/dam/mas/sandbox/en_US/promotions/back-to-school/my-card';
            const fragment = new Fragment({
                id: 'promo-var-id',
                path: promoPath,
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            const container = document.createElement('div');
            render(el.relatedVariationsSection, container);
            const related = container.querySelector('mas-related-variations');
            expect(related).to.be.null;
        });

        it('binds fragment, targetFragment, isVariation, isPromoVariation, and repository to mas-related-variations', () => {
            const fragment = new Fragment({
                id: 'test-id',
                path: '/content/dam/mas/s/en_US/f',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            sandbox.stub(el, 'isPromoVariationFragment').returns(false);

            const container = document.createElement('div');
            render(el.relatedVariationsSection, container);
            const related = container.querySelector('mas-related-variations');
            expect(related.fragment).to.equal(fragment);
            expect(related.targetFragment).to.equal(fragment);
            expect(related.isVariation).to.be.false;
            expect(related.isPromoVariation).to.be.false;
            expect(related.repository).to.equal(el.repository);
        });

        it('resolves relatedVariationsTargetFragment to the fragment itself when it is not a variation', () => {
            const fragment = new Fragment({
                id: 'test-id',
                path: '/content/dam/mas/sandbox/en_US/my-fragment',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);

            expect(el.relatedVariationsTargetFragment).to.equal(fragment);
        });

        it('resolves relatedVariationsTargetFragment to localeDefaultFragment when viewing a variation', () => {
            const fragment = new Fragment({
                id: 'variation-id',
                path: '/content/dam/mas/sandbox/en_BE/my-fragment',
                model: { path: CARD_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            el.localeDefaultFragment = { id: 'parent-id', path: '/content/dam/mas/sandbox/en_US/my-fragment', fields: [] };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);

            expect(el.relatedVariationsTargetFragment.id).to.equal('parent-id');
        });
    });

    describe('previewColumn for collections', () => {
        let ioMeta;

        beforeEach(() => {
            ioMeta = document.createElement('meta');
            ioMeta.name = 'io-base-url';
            ioMeta.content = 'https://io.example';
            document.head.append(ioMeta);
            sessionStorage.setItem('masAccessToken', 'ims-token');
        });

        afterEach(() => {
            ioMeta.remove();
            sessionStorage.removeItem('masAccessToken');
        });

        it('leaves a plain collection without a preview column when usage cannot be fetched', () => {
            ioMeta.remove();
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'coll-id',
                path: '/content/dam/mas/sandbox/en_US/pac/parent-collection',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            expect(el.previewColumn).to.equal(nothing);
        });

        it('mounts related pages and artifacts for a plain collection, without related variations', () => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'coll-id',
                path: '/content/dam/mas/sandbox/en_US/pac/parent-collection',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const container = document.createElement('div');
            render(el.previewColumn, container);
            expect(container.querySelector('#preview-column')).to.exist;
            expect(container.querySelector('mas-related-pages')).to.exist;
            expect(container.querySelector('mas-related-artifacts')).to.exist;
            expect(container.querySelector('mas-related-variations')).to.not.exist;
        });

        it('mounts related pages and artifacts for a compare chart', () => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'compare-chart',
                path: '/content/dam/mas/sandbox/en_US/compare-chart',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [{ name: COMPARE_CHART_FIELD, values: ['<mas-compare-chart></mas-compare-chart>'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(false);
            const container = document.createElement('div');
            render(el.previewColumn, container);
            expect(container.querySelector('mas-related-pages')).to.exist;
            expect(container.querySelector('mas-related-artifacts')).to.exist;
        });

        it('mounts related variations, artifacts and pages for a grouped collection variation', () => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'grouped-var',
                path: '/content/dam/mas/sandbox/en_US/pac/pzn/grouped-one',
                model: { path: COLLECTION_MODEL_PATH, name: 'Collection' },
                fields: [{ name: 'label', values: ['L'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            el.localeDefaultFragment = {
                id: 'parent-collection-id',
                path: '/content/dam/mas/sandbox/en_US/pac/parent-collection',
                fields: [
                    {
                        name: 'variations',
                        values: ['/content/dam/mas/sandbox/en_US/promotions/back-to-school/parent-collection'],
                    },
                ],
                references: [
                    {
                        id: 'ref-1',
                        path: '/content/dam/mas/sandbox/en_US/promotions/back-to-school/parent-collection',
                        tags: [],
                    },
                ],
            };
            sandbox.stub(el.editorContextStore, 'isVariation').returns(true);
            const container = document.createElement('div');
            render(el.previewColumn, container);
            expect(container.querySelector('#preview-column')).to.exist;
            expect(container.querySelector('mas-related-variations')).to.exist;
            expect(container.querySelector('mas-related-artifacts')).to.exist;
            expect(container.querySelector('mas-related-pages')).to.exist;
        });
    });

    describe('editor content layout', () => {
        const renderEditorContentClass = (fragmentData, { groupedPreview = false } = {}) => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({ tags: [], ...fragmentData });
            el.inEdit.value = { get: () => fragment };
            el.initState = MasFragmentEditor.INIT_STATE.READY;
            sandbox.stub(el, 'previewColumn').get(() => (groupedPreview ? html`<div class="preview-column"></div>` : nothing));
            const container = document.createElement('div');
            render(el.render(), container);
            return container.querySelector('#editor-content').className;
        };

        it('renders a collection without a preview column full width', () => {
            const className = renderEditorContentClass({
                id: 'plain-coll',
                path: '/content/dam/mas/sandbox/en_US/plain-coll',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [{ name: 'label', values: ['L'] }],
            });
            expect(className).to.equal('full-width-content');
        });

        it('does not render a compare chart full width', () => {
            const className = renderEditorContentClass({
                id: 'compare-chart',
                path: '/content/dam/mas/sandbox/en_US/compare-chart',
                model: { path: COLLECTION_MODEL_PATH },
                fields: [{ name: COMPARE_CHART_FIELD, values: ['<mas-compare-chart></mas-compare-chart>'] }],
            });
            expect(className).to.equal('compare-chart-content');
        });

        it('does not render a collection with a related-variations preview column full width', () => {
            const className = renderEditorContentClass(
                {
                    id: 'grouped-coll',
                    path: '/content/dam/mas/sandbox/en_US/pac/pzn/grouped-coll',
                    model: { path: COLLECTION_MODEL_PATH },
                    fields: [{ name: 'label', values: ['L'] }],
                },
                { groupedPreview: true },
            );
            expect(className).to.equal('');
        });

        it('does not render a card full width', () => {
            const className = renderEditorContentClass({
                id: 'card',
                path: '/content/dam/mas/sandbox/en_US/card',
                model: { path: CARD_MODEL_PATH },
                fields: [{ name: 'variant', values: ['plans'] }],
            });
            expect(className).to.equal('');
        });
    });

    describe('authorPath for collection grouped variation', () => {
        it('includes parent title in grouped collection author path', () => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'var-id',
                path: '/content/dam/mas/sandbox/en_US/pac/pzn/my-var',
                title: 'Var',
                model: { path: COLLECTION_MODEL_PATH, name: 'Collection' },
                fields: [{ name: 'label', values: ['L'] }],
                tags: [],
            });
            el.inEdit.value = { get: () => fragment };
            el.localeDefaultFragment = {
                id: 'parent-id',
                title: 'Parent collection title',
                path: '/content/dam/mas/sandbox/en_US/pac/parent',
            };
            const ap = el.authorPath;
            expect(ap).to.not.equal(nothing);
            expect(ap.values[0]).to.include('Parent collection title');
            expect(ap.values[0]).to.match(/ \/ merch-card-collection \/ Parent collection title$/);
        });

        it('renders non-grouped collection author path from fragment parts helper', () => {
            const el = document.createElement('mas-fragment-editor');
            const fragment = new Fragment({
                id: 'collection-id',
                path: '/content/dam/mas/sandbox/en_US/pac/root-collection',
                title: 'Root collection',
                model: { path: COLLECTION_MODEL_PATH, name: 'Collection' },
                fields: [{ name: 'label', values: ['L'] }],
                tags: [],
            });
            Store.search.set({ path: 'sandbox' });
            el.inEdit.value = { get: () => fragment };

            const ap = el.authorPath;

            expect(ap).to.not.equal(nothing);
            expect(ap.values[0]).to.equal('SANDBOX / merch-card-collection / Root collection');
        });
    });

    describe('previewBorderColorAttributes', () => {
        it('detects gradient border', () => {
            const fragment = new Fragment({
                fields: [{ name: 'borderColor', values: ['blue-gradient'] }],
            });
            const el = document.createElement('mas-fragment-editor');
            el.inEdit.value = { get: () => fragment };

            const attrs = el.previewBorderColorAttributes;
            expect(attrs.gradientBorder).to.be.true;
            expect(attrs.borderColor).to.equal('blue-gradient');
        });
    });

    describe('snapFilterToPathDefault', () => {
        let savedSearch;
        let savedFilters;

        beforeEach(() => {
            savedSearch = structuredClone(Store.search.get());
            savedFilters = structuredClone(Store.filters.get());
        });

        afterEach(() => {
            Store.search.set(savedSearch);
            Store.filters.set(savedFilters);
        });

        it('syncs locale filter to path default when filter and path defaults differ', () => {
            Store.search.set({ path: 'sandbox' });
            Store.filters.set({ locale: 'it_IT' });
            const path = '/content/dam/mas/sandbox/fr_FR/some/pzn/card';
            expect(snapFilterToPathDefault(path)).to.be.true;
            expect(Store.filters.get().locale).to.equal('fr_FR');
            expect(Store.search.get().region).to.be.null;
        });

        it('moves regional hash locale to region when path is a regional variation of same catalog', () => {
            Store.search.set({ path: 'sandbox' });
            Store.filters.set({ locale: 'en_BE' });
            const path = '/content/dam/mas/sandbox/en_BE/some/pzn/card';
            expect(snapFilterToPathDefault(path)).to.be.true;
            expect(Store.filters.get().locale).to.equal('en_US');
            expect(Store.search.get().region).to.equal('en_BE');
        });

        it('sets region when filter is default catalog and path is regional variation', () => {
            Store.search.set({ path: 'sandbox' });
            Store.filters.set({ locale: 'en_US' });
            const path = '/content/dam/mas/sandbox/en_BE/some/pzn/card';
            expect(snapFilterToPathDefault(path)).to.be.true;
            expect(Store.filters.get().locale).to.equal('en_US');
            expect(Store.search.get().region).to.equal('en_BE');
        });
    });

    describe('syncGroupedPreviewLocale', () => {
        let savedSearch;
        let savedFilters;
        let editor;

        beforeEach(() => {
            savedSearch = structuredClone(Store.search.get());
            savedFilters = structuredClone(Store.filters.get());
            Store.search.set({ path: 'sandbox' });
            Store.filters.set({ locale: 'fr_FR' });
            editor = document.createElement('merch-card-editor');
            document.body.append(editor);
        });

        afterEach(() => {
            editor.remove();
            Store.search.set(savedSearch);
            Store.filters.set(savedFilters);
        });

        it('applies the preview locale to the editor override without writing region to the URL', () => {
            const fragment = new Fragment({
                id: 'grouped',
                path: '/content/dam/mas/sandbox/fr_FR/pac/pzn/grouped',
                fields: [{ name: 'pznTags', values: ['/content/cq:tags/mas/locale/fr_CA'] }],
            });
            expect(syncGroupedPreviewLocale(fragment, 'fr_FR')).to.equal('fr_CA');
            expect(editor.previewLocaleOverride).to.equal('fr_CA');
            expect(Store.search.get().region).to.be.undefined;
        });

        it('prefers the global locale when it is one of the grouped codes', () => {
            const fragment = new Fragment({
                id: 'grouped',
                path: '/content/dam/mas/sandbox/fr_FR/pac/pzn/grouped',
                fields: [
                    {
                        name: 'pznTags',
                        values: ['/content/cq:tags/mas/locale/fr_FR', '/content/cq:tags/mas/locale/fr_CA'],
                    },
                ],
            });
            expect(syncGroupedPreviewLocale(fragment, 'fr_FR')).to.equal('fr_FR');
            expect(editor.previewLocaleOverride).to.equal('fr_FR');
            expect(Store.search.get().region).to.be.undefined;
        });

        it('returns null and writes no region when the override already matches', () => {
            editor.previewLocaleOverride = 'fr_CA';
            const fragment = new Fragment({
                id: 'grouped',
                path: '/content/dam/mas/sandbox/fr_FR/pac/pzn/grouped',
                fields: [{ name: 'pznTags', values: ['/content/cq:tags/mas/locale/fr_CA'] }],
            });
            expect(syncGroupedPreviewLocale(fragment, 'fr_FR')).to.be.null;
            expect(Store.search.get().region).to.be.undefined;
        });
    });

    describe('Related studio artifacts section', () => {
        const renderSection = (editor) => {
            const host = document.createElement('div');
            render(editor.relatedArtifactsSection, host);
            return host.querySelector('mas-related-artifacts');
        };
        const withModel = (modelPath) => {
            const { editor } = createEditor();
            sandbox
                .stub(editor, 'fragment')
                .get(() => ({ id: 'f1', path: '/content/dam/mas/acom/en_US/f1', model: { path: modelPath } }));
            return editor;
        };

        it('renders related artifacts for a card', () => {
            expect(renderSection(withModel(CARD_MODEL_PATH))).to.not.equal(null);
        });

        it('renders related artifacts for a collection', () => {
            expect(renderSection(withModel(COLLECTION_MODEL_PATH))).to.not.equal(null);
        });

        it('does not render related artifacts for other models', () => {
            expect(renderSection(withModel('/conf/mas/settings/dam/cfm/models/dictionnary'))).to.equal(null);
        });

        it('renders related pages for the open fragment', () => {
            const editor = withModel(CARD_MODEL_PATH);
            const host = document.createElement('div');
            render(editor.relatedPagesSection, host);
            expect(host.querySelector('mas-related-pages').fragment.id).to.equal('f1');
        });

        describe('after a save', () => {
            const collection = {
                id: 'connected-collection',
                path: '/content/dam/mas/acom/en_US/connected-collection',
                model: { path: COLLECTION_MODEL_PATH },
            };
            let editor;
            let repository;

            beforeEach(async () => {
                ({ editor, repository } = createEditor());
                sandbox.stub(editor, 'fragmentId').get(() => null);
                sandbox.stub(editor, 'fragment').get(() => collection);
                sandbox.stub(editor, 'render').callsFake(() => editor.relatedArtifactsSection);
                await fixture(editor);
            });

            afterEach(() => editor.remove());

            it('passes an incremented save count to related artifacts', async () => {
                repository.saveFragment = async () => collection;
                await editor.saveFragment();
                await editor.updateComplete;
                expect(editor.querySelector('mas-related-artifacts').saveCount).to.equal(1);
            });

            it('keeps the save count when the save does not complete', async () => {
                repository.saveFragment = async () => null;
                await editor.saveFragment();
                await editor.updateComplete;
                expect(editor.querySelector('mas-related-artifacts').saveCount).to.equal(0);
            });
        });
    });
});

describe('MasFragmentEditor – #preloadEditorModule', () => {
    let sandbox;
    let savedInEdit;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        savedInEdit = Store.fragments.inEdit.value;
    });

    afterEach(() => {
        sandbox.restore();
        Store.fragments.inEdit.value = savedInEdit;
    });

    function makeEditorWithFragment(modelPath, extraFields = []) {
        const editor = new MasFragmentEditor();
        const fragment = new Fragment({
            id: 'test-frag',
            path: '/content/dam/mas/acom/en_US/test',
            model: { path: modelPath, id: 'test-model' },
            fields: extraFields,
        });
        editor.inEdit.value = { get: () => fragment };
        return { editor, fragment };
    }

    it('checks customElements.get for merch-card-editor on CARD_MODEL_PATH fragment', () => {
        const getStub = sandbox.stub(customElements, 'get').returns(class extends HTMLElement {});
        const { editor } = makeEditorWithFragment(CARD_MODEL_PATH);

        editor.updated(new Map([['fragment', undefined]]));

        expect(getStub.calledWith('merch-card-editor')).to.be.true;
    });

    it('skips import for CARD_MODEL_PATH when merch-card-editor is already defined', () => {
        sandbox.stub(customElements, 'get').returns(class extends HTMLElement {});
        const toastSpy = sandbox.spy(Events.toast, 'emit');
        const { editor } = makeEditorWithFragment(CARD_MODEL_PATH);

        editor.updated(new Map([['fragment', undefined]]));

        expect(toastSpy.called).to.be.false;
    });

    it('starts import for CARD_MODEL_PATH when merch-card-editor is not yet defined', () => {
        const getStub = sandbox.stub(customElements, 'get').returns(undefined);
        const { editor } = makeEditorWithFragment(CARD_MODEL_PATH);

        editor.updated(new Map([['fragment', undefined]]));

        expect(getStub.calledWith('merch-card-editor')).to.be.true;
    });

    it('checks for mas-compare-chart-editor on compare-chart COLLECTION_MODEL_PATH', () => {
        const getStub = sandbox.stub(customElements, 'get').returns(class extends HTMLElement {});
        const { editor } = makeEditorWithFragment(COLLECTION_MODEL_PATH, [
            { name: COMPARE_CHART_FIELD, values: ['<mas-compare-chart></mas-compare-chart>'] },
        ]);

        editor.updated(new Map([['fragment', undefined]]));

        expect(getStub.calledWith('mas-compare-chart-editor')).to.be.true;
    });

    it('checks for merch-card-collection-editor on non-compare COLLECTION_MODEL_PATH', () => {
        const getStub = sandbox.stub(customElements, 'get').returns(class extends HTMLElement {});
        const { editor } = makeEditorWithFragment(COLLECTION_MODEL_PATH);

        editor.updated(new Map([['fragment', undefined]]));

        expect(getStub.calledWith('merch-card-collection-editor')).to.be.true;
    });

    it('emits negative toast when merch-card-editor import fails', async () => {
        sandbox.stub(customElements, 'get').returns(undefined);
        const toastSpy = sandbox.spy(Events.toast, 'emit');
        const { editor } = makeEditorWithFragment(CARD_MODEL_PATH);

        editor.updated = function () {
            if (this.fragment?.model?.path === CARD_MODEL_PATH) {
                if (!customElements.get('merch-card-editor')) {
                    Promise.reject(new Error('load failed'))
                        .then(() => this.requestUpdate())
                        .catch(() =>
                            Events.toast.emit({
                                variant: 'negative',
                                content: 'Failed to load merch card editor',
                            }),
                        );
                }
            }
        };

        editor.updated(new Map());
        await new Promise((r) => setTimeout(r, 0));

        expect(toastSpy.calledOnce).to.be.true;
        expect(toastSpy.firstCall.args[0]).to.deep.equal({
            variant: 'negative',
            content: 'Failed to load merch card editor',
        });
    });

    it('does not check for editor elements when fragment has unknown model path', () => {
        const getSpy = sandbox.spy(customElements, 'get');
        const { editor } = makeEditorWithFragment('/some/unknown/model');

        editor.updated(new Map([['fragment', undefined]]));

        expect(getSpy.calledWith('merch-card-editor')).to.be.false;
        expect(getSpy.calledWith('merch-card-collection-editor')).to.be.false;
        expect(getSpy.calledWith('mas-compare-chart-editor')).to.be.false;
    });
});
