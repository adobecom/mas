import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture, fixtureCleanup, waitUntil } from '@open-wc/testing-helpers/pure';
import sinon from 'sinon';
import Store from '../../src/store.js';
import { setItemsSelectionStore } from '../../src/common/items-selection-store.js';
import {
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    TABLE_TYPE,
    FRAGMENT_STATUS,
    VARIATION_TAB_NAME,
} from '../../src/constants.js';
import { renderFragmentStatusCell } from '../../src/translation/translation-utils.js';
import '../../src/swc.js';
import '../../src/translation/mas-collapsible-table-row.js';
import '../../src/common/components/mas-select-items-table.js';

describe('MasSelectItemsTable', () => {
    let sandbox;

    const createMockCard = (path, title, options = {}) => ({
        path,
        title,
        studioPath: options.studioPath || `merch-card: ACOM / ${title}`,
        status: options.status || FRAGMENT_STATUS.PUBLISHED,
        model: { path: CARD_MODEL_PATH },
        tags: options.tags || [],
        fields: options.fields || [],
        offerData: options.offerData !== undefined ? options.offerData : null,
    });

    const createMockCollection = (path, title, options = {}) => ({
        path,
        title,
        studioPath: options.studioPath || `merch-card-collection: ACOM / ${title}`,
        status: options.status || FRAGMENT_STATUS.PUBLISHED,
        model: { path: COLLECTION_MODEL_PATH },
    });

    const createMockPlaceholder = (path, key, value, options = {}) => ({
        path,
        key,
        value,
        status: options.status || FRAGMENT_STATUS.PUBLISHED,
    });

    /**
     * Sets up cards in all stores needed for testing.
     * This prevents the component from subscribing to fragments.list.data
     */
    const setupCardsInStore = (cards, store = Store.translationProjects) => {
        store.allCards.set(cards);
        store.cardsByPaths.set(new Map(cards.map((c) => [c.path, c])));
        store.displayCards.set([...cards]);
    };

    /**
     * Sets up collections in all stores needed for testing.
     * This prevents the component from subscribing to fragments.list.data
     */
    const setupCollectionsInStore = (collections) => {
        Store.translationProjects.allCollections.set(collections);
        Store.translationProjects.collectionsByPaths.set(new Map(collections.map((c) => [c.path, c])));
        Store.translationProjects.displayCollections.set([...collections]);
    };

    /**
     * Sets up placeholders in all stores needed for testing.
     * This prevents the component from subscribing to placeholders.list.data
     */
    const setupPlaceholdersInStore = (placeholders) => {
        Store.translationProjects.allPlaceholders.set(placeholders);
        Store.translationProjects.placeholdersByPaths.set(new Map(placeholders.map((p) => [p.path, p])));
        Store.translationProjects.displayPlaceholders.set([...placeholders]);
    };

    const resetStore = () => {
        Store.translationProjects.allCards.set([]);
        Store.translationProjects.cardsByPaths.set(new Map());
        Store.translationProjects.displayCards.set([]);
        Store.translationProjects.selectedCards.set([]);
        Store.translationProjects.offerDataCache.clear();

        Store.translationProjects.allCollections.set([]);
        Store.translationProjects.collectionsByPaths.set(new Map());
        Store.translationProjects.displayCollections.set([]);
        Store.translationProjects.selectedCollections.set([]);

        Store.translationProjects.allPlaceholders.set([]);
        Store.translationProjects.placeholdersByPaths.set(new Map());
        Store.translationProjects.displayPlaceholders.set([]);
        Store.translationProjects.selectedPlaceholders.set([]);
        Store.translationProjects.baselinesList.data.set([]);
        Store.translationProjects.baselinesList.loading.set(false);

        Store.fragments.list.data.set([]);
        Store.fragments.list.firstPageLoaded.set(true);
        Store.fragments.list.loading.set(false);
        Store.fragments.list.hasMore.set(false);
        Store.placeholders.list.data.set([]);
        Store.placeholders.list.loading.set(false);
    };

    let mockCommerceService;

    const createMockCommerceService = () => {
        const service = document.createElement('mas-commerce-service');
        service.collectPriceOptions = sinon.stub().returns({});
        service.resolveOfferSelectors = sinon.stub().returns([Promise.resolve([{ offerId: 'test-offer-id' }])]);
        document.body.appendChild(service);
        return service;
    };

    const removeMockCommerceService = () => {
        const service = document.querySelector('mas-commerce-service');
        if (service) {
            service.remove();
        }
    };

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        setItemsSelectionStore(Store.translationProjects);
        resetStore();
        mockCommerceService = createMockCommerceService();
    });

    afterEach(() => {
        fixtureCleanup();
        sandbox.restore();
        resetStore();
        removeMockCommerceService();
        setItemsSelectionStore(null);
    });

    describe('initialization', () => {
        it('selects and deselects all baselines without changing regular fragment selections', async () => {
            const baseline = createMockCard('/content/dam/mas/acom/en_US/baselines/catalog/phsp/baseline', 'Baseline');
            Store.translationProjects.baselinesList.data.set([{ value: baseline }]);
            Store.translationProjects.selectedCards.set(['/regular-card']);
            const el = await fixture(
                html`<mas-select-items-table
                    type="baselines"
                    .getDisplayName=${(fragment) => fragment.path}
                ></mas-select-items-table>`,
            );
            const checkbox = el.shadowRoot.querySelector('sp-table-head sp-checkbox');
            checkbox.dispatchEvent(new Event('change'));
            expect(Store.translationProjects.selectedCards.get()).to.deep.equal(['/regular-card', baseline.path]);
            checkbox.dispatchEvent(new Event('change'));
            expect(Store.translationProjects.selectedCards.get()).to.deep.equal(['/regular-card']);
        });

        it('uses baseline loading independently of the card search and does not request card pages', async () => {
            const querySelector = document.querySelector.bind(document);
            const repository = { loadNextPage: sandbox.stub() };
            sandbox
                .stub(document, 'querySelector')
                .callsFake((selector) => (selector === 'mas-repository' ? repository : querySelector(selector)));
            Store.translationProjects.baselinesList.loading.set(true);
            Store.fragments.list.loading.set(true);
            Store.fragments.list.firstPageLoaded.set(false);
            Store.fragments.list.hasMore.set(true);
            const el = await fixture(html`<mas-select-items-table type="baselines"></mas-select-items-table>`);
            expect(el.shadowRoot.querySelector('.skeleton-row')).to.exist;

            Store.translationProjects.baselinesList.loading.set(false);
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('.skeleton-row')).to.not.exist;
            expect(el.shadowRoot.textContent).to.include('No items found.');
            Store.fragments.list.loading.set(false);
            await el.updateComplete;
            expect(repository.loadNextPage.called).to.be.false;
        });

        it('separates saved baseline references from regular cards in view-only tables', async () => {
            const card = createMockCard('/content/dam/mas/acom/en_US/cards/photoshop', 'Photoshop');
            const baseline = createMockCard('/content/dam/mas/acom/en_US/baselines/catalog/phsp/baseline', 'Baseline');
            Store.translationProjects.selectedCards.set([card.path, baseline.path]);
            const getFragmentByPath = sandbox.stub().callsFake(async (path) => (path === card.path ? card : baseline));
            const querySelector = document.querySelector.bind(document);
            sandbox
                .stub(document, 'querySelector')
                .callsFake((selector) =>
                    selector === 'mas-repository' ? { aem: { getFragmentByPath } } : querySelector(selector),
                );
            const cardsTable = await fixture(
                html`<mas-select-items-table
                    type="cards"
                    .viewOnly=${true}
                    .separateBaselines=${true}
                ></mas-select-items-table>`,
            );
            const baselinesTable = await fixture(
                html`<mas-select-items-table type="baselines" .viewOnly=${true}></mas-select-items-table>`,
            );
            await waitUntil(() => !cardsTable.viewOnlyLoading && !baselinesTable.viewOnlyLoading);

            expect(cardsTable.itemsToDisplay.map(({ path }) => path)).to.deep.equal([card.path]);
            expect(baselinesTable.itemsToDisplay.map(({ path }) => path)).to.deep.equal([baseline.path]);
            expect(baselinesTable.shadowRoot.textContent).to.include('Baseline title');
        });

        it('hides grouped, promo and regional collections unless already selected when hideVariations is set', async () => {
            const base = '/content/dam/mas/acom';
            const defaultCollection = createMockCollection(`${base}/en_US/collections/default`, 'Default');
            const grouped = createMockCollection(`${base}/en_US/merch-card-collection/pzn/default-pzn-ua`, 'Grouped');
            const promo = createMockCollection(`${base}/en_US/promotions/bf/default`, 'Promo');
            const regional = createMockCollection(`${base}/en_CA/collections/default`, 'Regional');
            const taggedPromo = {
                ...createMockCollection(`${base}/en_US/collections/tagged`, 'Tagged promo'),
                tags: [{ id: 'mas:promotion/bf' }],
            };
            const savedPromo = createMockCollection(`${base}/en_US/promotions/bf/saved`, 'Saved promo');
            setupCollectionsInStore([defaultCollection, grouped, promo, regional, taggedPromo, savedPromo]);
            Store.translationProjects.selectedCollections.set([savedPromo.path]);
            const el = await fixture(
                html`<mas-select-items-table type="collections" .hideVariations=${true}></mas-select-items-table>`,
            );
            expect(el.itemsToDisplay.map(({ path }) => path)).to.deep.equal([defaultCollection.path, savedPromo.path]);
        });

        it('exposes collection editor links without changing row selection on plain click', async () => {
            const collection = {
                ...createMockCollection('/content/dam/mas/acom/en_US/collections/example', 'Example collection'),
                id: 'collection-1',
            };
            setupCollectionsInStore([collection]);
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const link = el.shadowRoot.querySelector('sp-table-row a');
            expect(link).to.exist;
            const params = new URLSearchParams(new URL(link.href).hash.slice(1));
            expect(params.get('fragmentId')).to.equal('collection-1');
            link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
            expect(Store.translationProjects.selectedCollections.get()).to.deep.equal([collection.path]);
        });

        it('selects a collection without navigating when its title link is activated with Enter', async () => {
            const collection = {
                ...createMockCollection('/content/dam/mas/acom/en_US/collections/example', 'Example collection'),
                id: 'collection-1',
            };
            setupCollectionsInStore([collection]);
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 });

            el.shadowRoot.querySelector('sp-table-row a').dispatchEvent(event);

            expect(event.defaultPrevented).to.be.true;
            expect(Store.translationProjects.selectedCollections.get()).to.deep.equal([collection.path]);
        });

        it('should initialize with default values', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.selectedInTable).to.deep.equal(new Set());
            expect(el.viewOnly).to.not.equal(true);
        });

        it('should accept type property for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.type).to.equal('cards');
        });

        it('should accept type property for collections', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await el.updateComplete;
            expect(el.type).to.equal('collections');
        });

        it('should accept type property for placeholders', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.type).to.equal('placeholders');
        });

        it('should accept viewOnly property', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            setupCardsInStore([card]);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            expect(el.viewOnly).to.be.true;
        });

        it('keeps grouped-variation paths in the top-level viewOnlyLoading state by default (translation)', () => {
            Store.translationProjects.selectedCards.set(['/content/dam/mas/sandbox/en_US/PA-123/pzn/edu']);
            const el = document.createElement('mas-select-items-table');
            el.setAttribute('type', 'cards');
            el.viewOnly = true;
            document.body.appendChild(el);
            expect(el.viewOnlyLoading).to.be.true;
            el.remove();
        });

        it('excludes grouped-variation paths from the top-level viewOnlyLoading state when hideGroupedVariations is set (promotions)', () => {
            Store.translationProjects.selectedCards.set(['/content/dam/mas/sandbox/en_US/PA-123/pzn/edu']);
            const el = document.createElement('mas-select-items-table');
            el.setAttribute('type', 'cards');
            el.viewOnly = true;
            el.hideGroupedVariations = true;
            document.body.appendChild(el);
            expect(el.viewOnlyLoading).to.be.false;
            el.remove();
        });
    });

    describe('tableColumns getter', () => {
        it('exposes selectable card columns', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal([
                'chevron',
                'checkbox',
                'offer',
                'path',
                'fragmentTitle',
                'offerId',
                'status',
            ]);
        });

        it('exposes view-only card columns without actions or preview by default', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal([
                'chevron',
                'offer',
                'path',
                'fragmentTitle',
                'offerId',
                'itemType',
                'status',
            ]);
        });

        it('appends preview and actions columns for view-only cards when those renderers are provided', async () => {
            const el = await fixture(
                html`<mas-select-items-table
                    type="cards"
                    .viewOnly=${true}
                    .renderPreviewCell=${() => html`preview`}
                    .renderActionsCell=${() => html`actions`}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal([
                'chevron',
                'offer',
                'path',
                'fragmentTitle',
                'offerId',
                'itemType',
                'status',
                'preview',
                'actions',
            ]);
        });

        it('exposes selectable collection columns', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal(['checkbox', 'path', 'collectionTitle', 'status']);
        });

        it('exposes view-only collection columns without a preview column even when a preview renderer is provided', async () => {
            const el = await fixture(
                html`<mas-select-items-table
                    type="collections"
                    .viewOnly=${true}
                    .renderPreviewCell=${() => html`preview`}
                    .renderActionsCell=${() => html`actions`}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal(['path', 'collectionTitle', 'status', 'actions']);
        });

        it('exposes selectable placeholder columns', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal(['checkbox', 'key', 'value', 'status']);
        });

        it('never appends actions to view-only placeholder columns', async () => {
            const el = await fixture(
                html`<mas-select-items-table
                    type="placeholders"
                    .viewOnly=${true}
                    .renderActionsCell=${() => html`actions`}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            expect(el.tableColumns.map((c) => c.key)).to.deep.equal(['key', 'value', 'status']);
        });
    });

    describe('typeUppercased getter', () => {
        it('should return Cards for cards type', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.typeUppercased).to.equal('Cards');
        });

        it('should return Collections for collections type', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await el.updateComplete;
            expect(el.typeUppercased).to.equal('Collections');
        });

        it('should return Placeholders for placeholders type', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.typeUppercased).to.equal('Placeholders');
        });
    });

    describe('isLoading getter', () => {
        it('should return true for cards when firstPageLoaded is false', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            el.dataReady = false;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.isLoading).to.be.true;
        });

        it('should return false for cards when firstPageLoaded is true', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            el.dataReady = true;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.isLoading).to.be.false;
        });

        it('should return true for collections when firstPageLoaded is false', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            el.dataReady = false;
            expect(el.isLoading).to.be.true;
        });

        it('should return true for placeholders when placeholders are loading', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            Store.placeholders.list.loading.set(true);
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.isLoading).to.be.true;
        });

        it('should return false for placeholders when not loading', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            Store.placeholders.list.loading.set(false);
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.isLoading).to.be.false;
        });

        it('should return viewOnlyLoading for cards when viewOnly is true', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            setupCardsInStore([card]);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            el.viewOnlyLoading = true;
            expect(el.isLoading).to.be.true;
            el.viewOnlyLoading = false;
            expect(el.isLoading).to.be.false;
        });

        it('should return viewOnlyLoading for collections when viewOnly is true', async () => {
            const el = await fixture(
                html`<mas-select-items-table type="collections" .viewOnly=${true}></mas-select-items-table>`,
            );
            await el.updateComplete;
            const collection = createMockCollection('/path/collection1', 'Collection 1');
            setupCollectionsInStore([collection]);
            Store.translationProjects.selectedCollections.set(['/path/collection1']);
            await el.updateComplete;
            el.viewOnlyLoading = true;
            expect(el.isLoading).to.be.true;
        });

        it('should return false for a type without a defined loading behavior', () => {
            const el = document.createElement('mas-select-items-table');
            el.type = 'offers';
            expect(el.isLoading).to.be.false;
        });
    });

    describe('itemsToDisplay getter', () => {
        it('should return displayCards from store when not viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            expect(el.itemsToDisplay.length).to.equal(1);
            expect(el.itemsToDisplay[0].path).to.equal('/path/card1');
        });

        it('should return displayCollections from store when not viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/collection1', 'Collection 1')];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            expect(el.itemsToDisplay.length).to.equal(1);
            expect(el.itemsToDisplay[0].path).to.equal('/path/collection1');
        });

        it('should return displayPlaceholders from store when not viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key1', 'value1')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            expect(el.itemsToDisplay.length).to.equal(1);
            expect(el.itemsToDisplay[0].path).to.equal('/path/placeholder1');
        });

        it('should return viewOnlyFragments when viewOnly is true', async () => {
            const card = createMockCard('/path/card1', 'Card 1');
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            expect(el.itemsToDisplay).to.have.lengthOf(1);
            expect(el.itemsToDisplay[0].path).to.equal('/path/card1');
        });

        it('should return empty array when viewOnlyFragments is empty', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyFragments = [];
            await el.updateComplete;
            expect(el.itemsToDisplay).to.deep.equal([]);
        });

        it('reads the store captured at connect, not a global swapped in by another editor afterward', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            setItemsSelectionStore(Store.compareChart);
            expect(() => el.itemsToDisplay).to.not.throw();
            expect(el.itemsToDisplay.map((c) => c.path)).to.deep.equal(['/path/card1']);
        });
    });

    describe('rendering - loading state', () => {
        async function mountSearchTable(repository = null, store = Store.promotions) {
            setItemsSelectionStore(store);
            store.allCards.set([]);
            store.displayCards.set([]);
            store.cardsByPaths.set(new Map());
            store.groupedVariationsByParent.set(new Map());
            store.groupedVariationsData.set(new Map());
            const el = document.createElement('mas-select-items-table');
            el.type = TABLE_TYPE.CARDS;
            el.getDisplayName = (fragment) => fragment.path;
            sandbox.stub(el, 'repository').get(() => repository);
            await fixture(el);
            await waitUntil(() => el.dataReady && !el.dataState.isProcessingCards);
            return el;
        }

        for (const name of ['translationProjects', 'compareChart', 'collectionCards', 'bulkPublishProjects']) {
            it(`preserves the existing post-load empty state while fetching in ${name}`, async () => {
                const el = await mountSearchTable(null, Store[name]);
                Store.fragments.list.loading.set(true);
                await el.updateComplete;
                expect(el.shadowRoot.textContent).to.include('No items found.');
                expect(el.shadowRoot.querySelector('.skeleton-row')).not.to.exist;
            });
        }

        it('keeps the loading skeleton when an empty search is still fetching after the initial page', async () => {
            const el = await mountSearchTable();
            Store.fragments.list.loading.set(true);
            await el.updateComplete;
            expect(el.shadowRoot.textContent).not.to.include('No items found.');
            expect(el.shadowRoot.querySelector('.skeleton-row')).to.exist;
        });

        it('keeps the loading skeleton while more search pages remain and no matches are available yet', async () => {
            const el = await mountSearchTable();
            Store.fragments.list.hasMore.set(true);
            await el.updateComplete;
            expect(el.shadowRoot.textContent).not.to.include('No items found.');
            expect(el.shadowRoot.querySelector('.skeleton-row')).to.exist;
        });

        it('keeps loading until a grouped variation search result is ready to render', async () => {
            const path = '/content/dam/mas/acom/en_US/parent';
            const variationPath = `${path}/pzn/smb`;
            let resolveVariation;
            const variationPending = new Promise((resolve) => {
                resolveVariation = resolve;
            });
            const getFragmentByPath = sandbox.stub().returns(variationPending);
            const el = await mountSearchTable({ aem: { getFragmentByPath } });
            const card = {
                ...createMockCard(path, 'UUID parent result'),
                fields: [{ name: 'variations', values: [variationPath] }],
                references: [{ path: variationPath }],
            };
            try {
                Store.fragments.list.data.set([{ value: card }]);
                await waitUntil(() => getFragmentByPath.calledWith(variationPath));
                await el.updateComplete;
                expect(el.shadowRoot.textContent).not.to.include('No items found.');
                expect(el.shadowRoot.querySelector('.skeleton-row')).to.exist;

                resolveVariation({ path: variationPath, fields: [], fieldTags: [{ id: 'mas:personalization/smb' }] });
                await waitUntil(() => !el.dataState.isProcessingCards);
                await el.updateComplete;
                const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
                await row.updateComplete;
                expect(row.shadowRoot.textContent).to.include('UUID parent result');
                expect(el.shadowRoot.querySelector('.skeleton-row')).not.to.exist;
            } finally {
                resolveVariation(null);
                await waitUntil(() => !el.dataState.isProcessingCards);
            }
        });

        it('shows the empty state once fetching and card processing have both completed without results', async () => {
            const el = await mountSearchTable();
            Store.fragments.list.loading.set(true);
            await el.updateComplete;
            Store.fragments.list.data.set([]);
            Store.fragments.list.loading.set(false);
            await waitUntil(() => !el.dataState.isProcessingCards);
            await el.updateComplete;
            expect(el.shadowRoot.textContent).to.include('No items found.');
            expect(el.shadowRoot.querySelector('.skeleton-row')).not.to.exist;
        });

        it('keeps existing results visible while fetching another page', async () => {
            const el = await mountSearchTable();
            setupCardsInStore([createMockCard('/existing', 'Existing result')], Store.promotions);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            Store.fragments.list.loading.set(true);
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('mas-collapsible-table-row')).to.equal(row);
            expect(el.shadowRoot.querySelector('.skeleton-row')).not.to.exist;
        });

        it('should render skeleton rows when loading', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            el.dataReady = false;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            const skeletonRows = el.shadowRoot.querySelectorAll('.skeleton-row');
            expect(skeletonRows.length).to.be.greaterThan(0);
        });

        it('should not render skeleton rows when not loading', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            el.dataReady = true;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            const skeletonRows = el.shadowRoot.querySelectorAll('.skeleton-row');
            expect(skeletonRows.length).to.equal(0);
        });
    });

    describe('rendering - empty state', () => {
        it('should render "No items found" when no items to display', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([]);
            await el.updateComplete;
            const emptyMessage = el.shadowRoot.querySelector('p');
            expect(emptyMessage).to.exist;
            expect(emptyMessage.textContent).to.equal('No items found.');
        });

        it('does not render the table when there are no items', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([]);
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('sp-table')).to.be.null;
            expect(el.shadowRoot.querySelectorAll('sp-table-head-cell').length).to.equal(0);
        });
    });

    describe('rendering - table structure', () => {
        it('should render table when items exist', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const table = el.shadowRoot.querySelector('sp-table');
            expect(table).to.exist;
        });

        it('should render table headers for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const headers = el.shadowRoot.querySelectorAll('sp-table-head-cell');
            expect(headers.length).to.equal(7);
            expect(headers[2].textContent.trim()).to.include('Offer');
            expect(headers[3].textContent.trim()).to.include('Path');
            expect(headers[4].textContent.trim()).to.include('Fragment title');
            expect(headers[5].textContent.trim()).to.include('Offer ID');
            expect(headers[6].textContent.trim()).to.include('Status');
        });

        it('should render table headers for collections', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/collection1', 'Collection 1')];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const headers = el.shadowRoot.querySelectorAll('sp-table-head-cell');
            expect(headers.length).to.equal(4);
            expect(headers[1].textContent.trim()).to.include('Path');
            expect(headers[2].textContent.trim()).to.include('Collection title');
            expect(headers[3].textContent.trim()).to.include('Status');
        });

        it('should keep non-Path/title column order unchanged in the full header lists', async () => {
            const cardsEl = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await cardsEl.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await cardsEl.updateComplete;
            const cardHeaders = [...cardsEl.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) => h.textContent.trim());
            expect(cardHeaders).to.deep.equal(['', '', 'Offer', 'Path', 'Fragment title', 'Offer ID', 'Status']);

            const collectionsEl = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await collectionsEl.updateComplete;
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await collectionsEl.updateComplete;
            const collectionHeaders = [...collectionsEl.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) =>
                h.textContent.trim(),
            );
            expect(collectionHeaders.slice(1)).to.deep.equal(['Path', 'Collection title', 'Status']);
        });

        it('should render table headers for placeholders', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key1', 'value1')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const headers = el.shadowRoot.querySelectorAll('sp-table-head-cell');
            expect(headers.length).to.equal(4);
            expect(headers[1].textContent.trim()).to.include('Key');
            expect(headers[2].textContent.trim()).to.include('Value');
            expect(headers[3].textContent.trim()).to.include('Status');
        });
    });

    describe('column resizing', () => {
        const press = (handle, key) =>
            handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));

        it('has no handle on icon columns and one on every labelled column', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            const handles = [...el.shadowRoot.querySelectorAll('.column-resize-handle')];
            expect(handles.map((h) => h.dataset.column)).to.deep.equal(['offer', 'path', 'fragmentTitle', 'offerId', 'status']);
        });

        it('applies a resized width to the header and to the card row cells', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            press(el.shadowRoot.querySelector('.column-resize-handle[data-column="path"]'), 'ArrowRight');
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            await row.updateComplete;
            const width = `${el.columnResize.widths.get('path')}px`;
            expect(getComputedStyle(el.shadowRoot.querySelectorAll('sp-table-head-cell')[3]).width).to.equal(width);
            expect(getComputedStyle(row.shadowRoot.querySelectorAll('.top-level-row > sp-table-cell')[3]).width).to.equal(
                width,
            );
        });

        it('applies a resized width to collection rows', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await el.updateComplete;
            press(el.shadowRoot.querySelector('.column-resize-handle[data-column="path"]'), 'ArrowRight');
            await el.updateComplete;
            const width = `${el.columnResize.widths.get('path')}px`;
            expect(getComputedStyle(el.shadowRoot.querySelectorAll('sp-table-cell')[1]).width).to.equal(width);
        });
    });

    describe('rendering - cards table body', () => {
        it('should render card rows with correct data', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Test Card', {
                    tags: [{ id: 'mas:product_code/photoshop', title: 'Photoshop' }],
                    offerData: { offerId: 'offer-123' },
                    studioPath: 'merch-card: ACOM / Plans',
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            expect(collapsibleRow).to.exist;
            const cells = collapsibleRow.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[2].textContent.trim()).to.equal('Photoshop');
            expect(cells[4].textContent.trim()).includes('Test Card');
        });

        it('should display placeholder when no product tag exists', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Test Card')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const cells = collapsibleRow.shadowRoot.querySelectorAll('sp-table-cell');
            const offerCell = cells[2]?.textContent?.trim() || '';
            expect(offerCell === '-' || offerCell === 'no offer name').to.be.true;
        });

        it('should forward selectableTabs to mas-collapsible-table-row', async () => {
            const el = await fixture(
                html`<mas-select-items-table type="cards" .selectableTabs=${['groupedVariation']}></mas-select-items-table>`,
            );
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Test Card')]);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            expect(collapsibleRow.selectableTabs).to.deep.equal(['groupedVariation']);
        });

        it('should forward tabs to mas-collapsible-table-row', async () => {
            const customTabs = [VARIATION_TAB_NAME.PROMOTION];
            const el = await fixture(html`<mas-select-items-table type="cards" .tabs=${customTabs}></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Test Card')]);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            expect(collapsibleRow.tabs).to.deep.equal(customTabs);
        });

        it('should render copy button when offer data exists', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Test Card', {
                    offerData: { offerId: 'offer-123' },
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const copyButton = collapsibleRow.shadowRoot.querySelector('sp-action-button');
            expect(copyButton).to.exist;
        });

        it('should display "no offer data" when offerData is null', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Test Card')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const cells = collapsibleRow.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[5].textContent).to.include('no offer data');
        });
    });

    describe('rendering - collections table body', () => {
        it('should render collection rows with correct data', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [
                createMockCollection('/path/collection1', 'Test Collection', {
                    studioPath: 'merch-card-collection: ACOM / Test Collection',
                }),
            ];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(1);
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[1].textContent.trim()).to.equal('merch-card-collection: ACOM / Test Collection');
            expect(cells[2].textContent.trim()).to.equal('Test Collection');
        });

        it('should display "-" for collection with no title', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/collection1', null)];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[2].textContent.trim()).to.equal('-');
        });
    });

    describe('rendering - placeholders table body', () => {
        it('should render placeholder rows with correct data', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'test-key', 'test-value')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(1);
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[1].textContent.trim()).to.equal('test-key');
            expect(cells[2].textContent.trim()).to.equal('test-value');
        });

        it('should display "-" for placeholder with no key', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', null, 'test-value')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[1].textContent.trim()).to.equal('-');
        });

        it('should truncate long placeholder values to 100 characters', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const longValue = 'A'.repeat(150);
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key', longValue)];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[2].textContent.trim()).to.equal(`${'A'.repeat(100)}...`);
        });

        it('should display "-" for placeholder with no value', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key', null)];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            const cells = rows[0].querySelectorAll('sp-table-cell');
            expect(cells[2].textContent.trim()).to.equal('-');
        });
    });

    describe('rendering - status cell', () => {
        it('should render Published status with green dot', async () => {
            const cards = [createMockCard('/path/card1', 'Card 1', { status: FRAGMENT_STATUS.PUBLISHED })];
            setupCardsInStore(cards);
            const el = await fixture(
                html`<mas-select-items-table
                    type="cards"
                    .renderFragmentStatusCell=${renderFragmentStatusCell}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const statusCell = collapsibleRow.shadowRoot.querySelector('.status-cell');
            const statusDot = statusCell.querySelector('.status-dot');
            expect(statusDot.classList.contains('green')).to.be.true;
            expect(statusCell.textContent).to.include('Published');
        });

        it('should render Modified status with blue dot', async () => {
            const cards = [createMockCard('/path/card1', 'Card 1', { status: FRAGMENT_STATUS.MODIFIED })];
            setupCardsInStore(cards);
            const el = await fixture(
                html`<mas-select-items-table
                    type="cards"
                    .renderFragmentStatusCell=${renderFragmentStatusCell}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const statusCell = collapsibleRow.shadowRoot.querySelector('.status-cell');
            const statusDot = statusCell.querySelector('.status-dot');
            expect(statusDot.classList.contains('blue')).to.be.true;
            expect(statusCell.textContent).to.include('Modified');
        });

        it('should render Draft status without color class', async () => {
            const cards = [createMockCard('/path/card1', 'Card 1', { status: FRAGMENT_STATUS.DRAFT })];
            setupCardsInStore(cards);
            const el = await fixture(
                html`<mas-select-items-table
                    type="cards"
                    .renderFragmentStatusCell=${renderFragmentStatusCell}
                ></mas-select-items-table>`,
            );
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const statusCell = collapsibleRow.shadowRoot.querySelector('.status-cell');
            const statusDot = statusCell.querySelector('.status-dot');
            expect(statusDot.classList.contains('green')).to.be.false;
            expect(statusDot.classList.contains('blue')).to.be.false;
            expect(statusCell.textContent).to.include('Draft');
        });
    });

    describe('table selection behavior', () => {
        it('should render checkboxes when not viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            expect(checkbox).to.exist;
        });

        it('should not render checkboxes when viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            expect(checkbox).to.be.null;
        });

        it('should reflect store selection in selectedInTable', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1'), createMockCard('/path/card2', 'Card 2')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            expect(el.selectedInTable).to.include('/path/card1');
        });
    });

    describe('selection preselection', () => {
        it('should preselect items that are in the store selection', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1'), createMockCard('/path/card2', 'Card 2')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            expect(el.selectedInTable).to.include('/path/card1');
        });

        it('should reflect store selection in selectedInTable', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1', '/path/card2']);
            await el.updateComplete;
            expect(el.selectedInTable).to.include('/path/card1');
            expect(el.selectedInTable).to.include('/path/card2');
        });
    });

    describe('selection updates', () => {
        it('should update store when checkbox selection changes', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1'), createMockCard('/path/card2', 'Card 2')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            await row?.updateComplete;
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            if (checkbox) {
                checkbox.click();
                await el.updateComplete;
                expect(Store.translationProjects.selectedCards.get()).to.not.include('/path/card1');
            }
        });
    });

    describe('collections/placeholders selection interaction', () => {
        it('adds a collection path to the store when its checkbox is checked', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/col1', 'Collection 1')];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const checkbox = el.shadowRoot.querySelector('sp-table-row sp-checkbox');
            expect(checkbox).to.exist;
            checkbox.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(Store.translationProjects.selectedCollections.get()).to.include('/path/col1');
        });

        it('removes a collection path from the store when its row is clicked outside the checkbox while selected', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/col1', 'Collection 1')];
            setupCollectionsInStore(collections);
            Store.translationProjects.selectedCollections.set(['/path/col1']);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            const titleCell = row.querySelectorAll('sp-table-cell')[2];
            titleCell.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(Store.translationProjects.selectedCollections.get()).to.not.include('/path/col1');
        });

        it('ignores the row click for selection when the click originates from the checkbox itself', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/ph1', 'key1', 'value1')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const checkbox = el.shadowRoot.querySelector('sp-table-row sp-checkbox');
            checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(Store.translationProjects.selectedPlaceholders.get()).to.deep.equal([]);
        });
    });

    describe('copy to clipboard', () => {
        it('should dispatch show-toast event on successful copy', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const writeTextStub = sandbox.stub(navigator.clipboard, 'writeText').resolves();
            const cards = [
                createMockCard('/path/card1', 'Test Card', {
                    offerData: { offerId: 'offer-123' },
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;

            let toastEvent = null;
            el.addEventListener('show-toast', (e) => {
                toastEvent = e;
            });

            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const copyButton = row?.shadowRoot?.querySelector('sp-action-button');
            copyButton?.click();
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 10));

            expect(writeTextStub.calledWith('offer-123')).to.be.true;
            expect(toastEvent).to.not.be.null;
            expect(toastEvent.detail.variant).to.equal('positive');
        });

        it('should dispatch negative toast on copy failure', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            sandbox.stub(navigator.clipboard, 'writeText').rejects(new Error('Copy failed'));
            const cards = [
                createMockCard('/path/card1', 'Test Card', {
                    offerData: { offerId: 'offer-123' },
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;

            let toastEvent = null;
            el.addEventListener('show-toast', (e) => {
                toastEvent = e;
            });

            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const copyButton = row?.shadowRoot?.querySelector('sp-action-button');
            copyButton?.click();
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 50));

            expect(toastEvent).to.not.be.null;
            expect(toastEvent.detail.variant).to.equal('negative');
        });
    });

    describe('disconnectedCallback', () => {
        it('should unsubscribe from data subscription on disconnect', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            const unsubscribeSpy = sandbox.spy();
            el.dataSubscription = { unsubscribe: unsubscribeSpy };

            el.disconnectedCallback();

            expect(unsubscribeSpy.calledOnce).to.be.true;
        });

        it('should abort process controller on disconnect', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            const abortSpy = sandbox.spy();
            el.processAbortController = { abort: abortSpy };

            el.disconnectedCallback();

            expect(abortSpy.calledOnce).to.be.true;
        });

        it('should set processAbortController to null on disconnect', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            el.processAbortController = { abort: () => {} };

            el.disconnectedCallback();

            expect(el.processAbortController).to.be.null;
        });

        it('does not throw unsubscribing the collections-ready listener after the global store was swapped by another editor', async () => {
            // type="collections" with an empty, not-yet-loaded store takes the
            // subscribe branch in connectedCallback, arming #collectionsReadyUnsub.
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;

            // Simulate another owner claiming the shared items-selection-store
            // singleton before this table's own disconnectedCallback runs (e.g. a
            // nested owner like mas-compare-chart-editor pushing its own slice
            // while this table's ancestor is still mid-teardown).
            setItemsSelectionStore(Store.compareChart);

            expect(() => el.disconnectedCallback()).to.not.throw();
        });
    });

    describe('store controllers', () => {
        it('should initialize display store controller when not viewOnly', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.displayCardsStoreController).to.exist;
        });

        it('should initialize selected store controller for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.selectedCardsStoreController).to.exist;
        });

        it('should initialize selected store controller for collections', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await el.updateComplete;
            expect(el.selectedCollectionsStoreController).to.exist;
        });

        it('should initialize selected store controller for placeholders', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.selectedPlaceholdersStoreController).to.exist;
        });

        it('should initialize display store controller when viewOnly (for consistent reactivity)', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            setupCardsInStore([card]);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            expect(el.displayCardsStoreController).to.exist;
        });
    });

    describe('hidden selection preservation', () => {
        it('should preserve hidden selections when deselecting visible item', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1', '/path/hidden-card']);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            await row?.updateComplete;
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            checkbox?.click();
            await el.updateComplete;
            expect(Store.translationProjects.selectedCards.get()).to.include('/path/hidden-card');
            expect(Store.translationProjects.selectedCards.get()).to.not.include('/path/card1');
        });
    });

    describe('multiple rows rendering', () => {
        it('should render multiple card rows', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Card 1'),
                createMockCard('/path/card2', 'Card 2'),
                createMockCard('/path/card3', 'Card 3'),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('mas-collapsible-table-row');
            expect(rows.length).to.equal(3);
        });

        it('should render multiple collection rows', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [
                createMockCollection('/path/collection1', 'Collection 1'),
                createMockCollection('/path/collection2', 'Collection 2'),
            ];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(2);
        });

        it('should render multiple placeholder rows', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [
                createMockPlaceholder('/path/placeholder1', 'key1', 'value1'),
                createMockPlaceholder('/path/placeholder2', 'key2', 'value2'),
            ];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(2);
        });
    });

    describe('row value attribute', () => {
        it('should set row value attribute to fragment path for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const row = collapsibleRow?.shadowRoot?.querySelector('sp-table-row');
            expect(row?.getAttribute('value')).to.equal('/path/card1');
        });

        it('should set row value attribute to fragment path for placeholders', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key1', 'value1')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            expect(row.getAttribute('value')).to.equal('/path/placeholder1');
        });
    });

    describe('edge cases', () => {
        it('should handle empty value in placeholder gracefully', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key', '')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            const cells = row?.querySelectorAll('sp-table-cell');
            expect(cells?.[2]?.textContent.trim()).to.equal('-');
        });

        it('should handle undefined status gracefully', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [{ ...createMockCard('/path/card1', 'Card 1'), status: undefined }];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            expect(collapsibleRow).to.exist;
        });

        it('should handle placeholder value exactly 100 characters', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const exactValue = 'B'.repeat(100);
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key', exactValue)];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            const cells = row?.querySelectorAll('sp-table-cell');
            expect(cells?.[2]?.textContent.trim()).to.equal(exactValue);
        });

        it('should handle card with only non-product tags', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Card 1', {
                    tags: [{ id: 'mas:other/tag', title: 'Other' }],
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const cells = collapsibleRow?.shadowRoot?.querySelectorAll('sp-table-cell');
            const offerCell = Array.from(cells || []).find((c) => c.textContent.includes('no offer') || c.textContent === '-');
            expect(offerCell).to.exist;
        });

        it('should handle card with multiple tags including product code', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Card 1', {
                    tags: [
                        { id: 'mas:other/tag', title: 'Other' },
                        { id: 'mas:product_code/illustrator', title: 'Illustrator' },
                    ],
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const collapsibleRow = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const cells = collapsibleRow?.shadowRoot?.querySelectorAll('sp-table-cell');
            expect(cells?.[2]?.textContent.trim()).to.equal('Illustrator');
        });
    });

    describe('viewOnly loading skeleton (reactive state)', () => {
        it('should hide skeleton when viewOnlyLoading becomes false without a store update', async () => {
            const card = createMockCard('/path/card1', 'Card 1');
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyLoading = true;
            el.viewOnlyFragments = [];
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('sp-table-row.skeleton-row')).to.exist;
            el.viewOnlyLoading = false;
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('sp-table-row.skeleton-row')).to.be.null;
            expect(el.shadowRoot.querySelector('sp-table')).to.exist;
        });

        it('clears viewOnlyLoading for placeholders once the global placeholders list finishes loading', async () => {
            Store.placeholders.list.loading.set(true);
            const el = await fixture(
                html`<mas-select-items-table type="placeholders" .viewOnly=${true}></mas-select-items-table>`,
            );
            el.viewOnlyLoading = true;
            await el.updateComplete;
            expect(el.viewOnlyLoading).to.be.true;

            Store.placeholders.list.loading.set(false);
            await el.updateComplete;
            expect(el.viewOnlyLoading).to.be.false;
        });
    });

    describe('pagination on scroll-loading completion', () => {
        const createMockRepository = () => {
            const repo = document.createElement('mas-repository');
            document.body.appendChild(repo);
            return repo;
        };

        afterEach(() => {
            document.querySelector('mas-repository')?.remove();
            Store.fragments.list.hasMore.set(false);
        });

        it('loads the next page once loading finishes while more items remain', async () => {
            Store.fragments.list.loading.set(true);
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;

            const repo = createMockRepository();
            repo.loadNextPage = sandbox.stub();
            Store.fragments.list.hasMore.set(true);
            Store.fragments.list.loading.set(false);
            await el.updateComplete;

            expect(repo.loadNextPage.calledOnce).to.be.true;
        });

        it('does not load the next page for placeholders even when loading finishes with more items', async () => {
            Store.fragments.list.loading.set(true);
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;

            const repo = createMockRepository();
            repo.loadNextPage = sandbox.stub();
            Store.fragments.list.hasMore.set(true);
            Store.fragments.list.loading.set(false);
            await el.updateComplete;

            expect(repo.loadNextPage.called).to.be.false;
        });
    });

    describe('viewOnly mode rendering', () => {
        it('should render table when viewOnlyFragments has items', async () => {
            const card = createMockCard('/path/card1', 'Card 1');
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            const table = el.shadowRoot.querySelector('sp-table');
            expect(table).to.exist;
        });

        it('should render selected collection in viewOnly mode', async () => {
            const collection = createMockCollection('/path/collection1', 'Test Collection');
            const el = await fixture(
                html`<mas-select-items-table type="collections" .viewOnly=${true}></mas-select-items-table>`,
            );
            el.viewOnlyFragments = [collection];
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(1);
        });

        it('should render selected placeholders in viewOnly mode', async () => {
            const placeholder = createMockPlaceholder('/path/placeholder1', 'key1', 'value1');
            const el = await fixture(
                html`<mas-select-items-table type="placeholders" .viewOnly=${true}></mas-select-items-table>`,
            );
            el.viewOnlyFragments = [placeholder];
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(1);
        });
    });

    describe('studioPath display', () => {
        it('should display studioPath for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [
                createMockCard('/path/card1', 'Card 1', {
                    studioPath: 'merch-card: ACOM / Plans / Consumer',
                }),
            ];
            setupCardsInStore(cards);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const cells = row?.shadowRoot?.querySelectorAll('sp-table-cell');
            const pathCell = Array.from(cells || []).find((c) => c.textContent.includes('merch-card: ACOM'));
            expect(pathCell?.textContent.trim()).to.include('merch-card: ACOM / Plans / Consumer');
        });

        it('should display studioPath for collections', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [
                createMockCollection('/path/collection1', 'Collection 1', {
                    studioPath: 'merch-card-collection: ACOM / Collection 1',
                }),
            ];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            const cells = row?.querySelectorAll('sp-table-cell');
            expect(cells?.[1]?.textContent.trim()).to.equal('merch-card-collection: ACOM / Collection 1');
        });

        for (const viewOnly of [false, true]) {
            const mode = viewOnly ? 'viewOnly' : 'selectable';

            it(`should render collection path cell before the title cell and match header order (${mode})`, async () => {
                const el = await fixture(
                    html`<mas-select-items-table type="collections" .viewOnly=${viewOnly}></mas-select-items-table>`,
                );
                await el.updateComplete;
                const collections = [
                    createMockCollection('/path/collection1', 'Collection 1', {
                        studioPath: 'merch-card-collection: ACOM / Collection 1',
                    }),
                ];
                setupCollectionsInStore(collections);
                if (viewOnly) el.viewOnlyFragments = collections;
                await el.updateComplete;
                const headers = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) => h.textContent.trim());
                const cells = [...el.shadowRoot.querySelector('sp-table-row').querySelectorAll('sp-table-cell')];
                const pathIndex = headers.indexOf('Path');
                const titleIndex = headers.indexOf('Collection title');
                expect(titleIndex).to.equal(pathIndex + 1);
                expect(cells[pathIndex].textContent.trim()).to.equal('merch-card-collection: ACOM / Collection 1');
                expect(cells[titleIndex].textContent.trim()).to.equal('Collection 1');
            });

            it(`should render card path cell immediately before the title cell (${mode})`, async () => {
                const el = await fixture(
                    html`<mas-select-items-table type="cards" .viewOnly=${viewOnly}></mas-select-items-table>`,
                );
                await el.updateComplete;
                const cards = [createMockCard('/path/card1', 'Card 1')];
                setupCardsInStore(cards);
                if (viewOnly) el.viewOnlyFragments = cards;
                await el.updateComplete;
                const headers = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) => h.textContent.trim());
                expect(headers.indexOf('Fragment title')).to.equal(headers.indexOf('Path') + 1);
                const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
                const path = row.shadowRoot.querySelector('.path');
                expect(path.nextElementSibling.classList.contains('title')).to.be.true;
            });
        }
    });

    describe('data loading early returns', () => {
        it('should not create real subscription when allPlaceholders already has data', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            const placeholders = [createMockPlaceholder('/path/placeholder1', 'key1', 'value1')];
            setupPlaceholdersInStore(placeholders);
            await el.updateComplete;
            expect(el.dataSubscription).to.exist;
            expect(el.dataSubscription.unsubscribe).to.be.a('function');
        });

        it('should not create real subscription when allCards already has data', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            expect(el.dataSubscription).to.exist;
            expect(el.dataSubscription.unsubscribe).to.be.a('function');
        });

        it('should not create real subscription when allCollections already has data', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            const collections = [createMockCollection('/path/collection1', 'Collection 1')];
            setupCollectionsInStore(collections);
            await el.updateComplete;
            expect(el.dataSubscription).to.exist;
            expect(el.dataSubscription.unsubscribe).to.be.a('function');
        });
    });

    describe('data subscription and processing', () => {
        it('should create subscription and process placeholders when store is empty', async () => {
            Store.translationProjects.allPlaceholders.set([]);
            const mockPlaceholder = {
                value: {
                    path: '/path/placeholder1',
                    key: 'test-key',
                    value: 'test-value',
                    status: FRAGMENT_STATUS.PUBLISHED,
                },
            };
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            Store.placeholders.list.data.set([mockPlaceholder]);
            await el.updateComplete;
            expect(el.dataSubscription).to.exist;
            expect(Store.translationProjects.allPlaceholders.get()).to.have.lengthOf(1);
            expect(Store.translationProjects.displayPlaceholders.get()).to.have.lengthOf(1);
        });
    });

    describe('preselection edge cases', () => {
        it('should handle preselection when selectedInTable equals visible selections', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            Store.translationProjects.displayCards.set([...cards]);
            await el.updateComplete;
            expect(el.selectedInTable).to.include('/path/card1');
        });

        it('should not update selectedInTable when already equal', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            const initialSelected = el.selectedInTable;
            Store.translationProjects.displayCards.set([...cards]);
            await el.updateComplete;
            expect(el.selectedInTable).to.deep.equal(initialSelected);
        });
    });

    describe('viewOnly mode data sources', () => {
        it('should display viewOnlyFragments as itemsToDisplay for cards', async () => {
            const card = createMockCard('/path/card1', 'Card 1');
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            expect(el.itemsToDisplay).to.have.lengthOf(1);
            expect(el.itemsToDisplay[0].path).to.equal('/path/card1');
        });

        it('should display viewOnlyFragments as itemsToDisplay for collections', async () => {
            const collection = createMockCollection('/path/collection1', 'Collection 1');
            const el = await fixture(
                html`<mas-select-items-table type="collections" .viewOnly=${true}></mas-select-items-table>`,
            );
            el.viewOnlyFragments = [collection];
            await el.updateComplete;
            expect(el.itemsToDisplay).to.have.lengthOf(1);
        });

        it('should display viewOnlyFragments as itemsToDisplay for placeholders', async () => {
            const placeholder = createMockPlaceholder('/path/placeholder1', 'key1', 'value1');
            const el = await fixture(
                html`<mas-select-items-table type="placeholders" .viewOnly=${true}></mas-select-items-table>`,
            );
            el.viewOnlyFragments = [placeholder];
            await el.updateComplete;
            expect(el.itemsToDisplay).to.have.lengthOf(1);
        });
    });

    describe('display store controller', () => {
        it('should initialize displayCardsStoreController when not viewOnly for cards', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.displayCardsStoreController).to.not.be.null;
        });

        it('should initialize displayCollectionsStoreController when not viewOnly for collections', async () => {
            const el = await fixture(html`<mas-select-items-table type="collections"></mas-select-items-table>`);
            await el.updateComplete;
            setupCollectionsInStore([createMockCollection('/path/collection1', 'Collection 1')]);
            await el.updateComplete;
            expect(el.displayCollectionsStoreController).to.not.be.null;
        });

        it('should initialize displayPlaceholdersStoreController when not viewOnly for placeholders', async () => {
            const el = await fixture(html`<mas-select-items-table type="placeholders"></mas-select-items-table>`);
            await el.updateComplete;
            setupPlaceholdersInStore([createMockPlaceholder('/path/placeholder1', 'key1', 'value1')]);
            await el.updateComplete;
            expect(el.displayPlaceholdersStoreController).to.not.be.null;
        });
    });

    describe('dataState', () => {
        it('should have dataState with isProcessingCards false by default', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            await el.updateComplete;
            expect(el.dataState?.isProcessingCards).to.be.false;
        });
    });

    describe('rendering with different statuses', () => {
        it('should render null status gracefully', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [{ ...createMockCard('/path/card1', 'Card 1'), status: null }];
            setupCardsInStore(cards);
            await el.updateComplete;
            const statusCell = el.shadowRoot.querySelector('.status-cell');
            expect(statusCell).to.be.null;
        });
    });

    describe('fallback value handling', () => {
        it('should render without error when selectedCards is empty array', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set([]);
            await el.updateComplete;
            expect(el.selectedInTable).to.deep.equal(new Set());
        });
    });

    describe('constructor default values', () => {
        it('should initialize with correct default values', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.selectedInTable).to.be.an('Set');
            expect(el.dataState).to.exist;
        });
    });

    describe('multiple selection scenarios', () => {
        it('should add item to selection when checkbox is clicked', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1'), createMockCard('/path/card2', 'Card 2')];
            setupCardsInStore(cards);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            await row?.updateComplete;
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            if (checkbox && !Store.translationProjects.selectedCards.get().includes('/path/card1')) {
                checkbox.click();
                await el.updateComplete;
            }
            expect(Store.translationProjects.selectedCards.get()).to.include('/path/card1');
        });

        it('should remove item from selection when checkbox is clicked', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            const cards = [createMockCard('/path/card1', 'Card 1'), createMockCard('/path/card2', 'Card 2')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/path/card1', '/path/card2']);
            await el.updateComplete;
            const rows = el.shadowRoot.querySelectorAll('mas-collapsible-table-row');
            const card2Row = Array.from(rows).find((row) => row.getAttribute('value') === '/path/card2');
            await card2Row?.updateComplete;
            const checkbox = card2Row?.shadowRoot?.querySelector('sp-checkbox');
            checkbox?.click();
            await el.updateComplete;
            expect(Store.translationProjects.selectedCards.get()).to.not.include('/path/card2');
        });
    });

    describe('viewOnly preselection skipping', () => {
        it('should not render checkboxes in viewOnly mode', async () => {
            const card = createMockCard('/path/card1', 'Card 1');
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            el.viewOnlyFragments = [card];
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
            const checkbox = row?.shadowRoot?.querySelector('sp-checkbox');
            expect(checkbox).to.be.null;
        });
    });

    describe('repository getter', () => {
        it('should return null when mas-repository does not exist', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.repository).to.be.null;
        });
    });

    describe('fetchSelectedFragments early returns', () => {
        it('should return early when repository is not available', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            setupCardsInStore([card]);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            // Since repository is null, it returns early and viewOnlyLoading stays false
            expect(el.viewOnlyLoading).to.be.false;
        });

        it('should not fetch for placeholders in viewOnly mode', async () => {
            const el = await fixture(
                html`<mas-select-items-table type="placeholders" .viewOnly=${true}></mas-select-items-table>`,
            );
            await el.updateComplete;
            const placeholder = createMockPlaceholder('/path/placeholder1', 'key1', 'value1');
            setupPlaceholdersInStore([placeholder]);
            Store.translationProjects.selectedPlaceholders.set(['/path/placeholder1']);
            await el.updateComplete;
            // Placeholders don't trigger fetchSelectedFragments
            expect(el.viewOnlyLoading).to.be.false;
        });
    });

    describe('viewOnlyLoading property', () => {
        it('should initialize viewOnlyLoading to false', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;
            setupCardsInStore([createMockCard('/path/card1', 'Card 1')]);
            await el.updateComplete;
            expect(el.viewOnlyLoading).to.be.false;
        });

        it('should affect isLoading in viewOnly mode', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards" .viewOnly=${true}></mas-select-items-table>`);
            await el.updateComplete;
            const card = createMockCard('/path/card1', 'Card 1');
            setupCardsInStore([card]);
            Store.translationProjects.selectedCards.set(['/path/card1']);
            await el.updateComplete;
            expect(el.isLoading).to.equal(el.viewOnlyLoading);
        });
    });

    describe('Select All — loadedPaths getter', () => {
        it('returns paths of all items currently in itemsToDisplay (cards)', async () => {
            const cards = [createMockCard('/path/a', 'A'), createMockCard('/path/b', 'B'), createMockCard('/path/c', 'C')];
            setupCardsInStore(cards);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.loadedPaths).to.deep.equal(['/path/a', '/path/b', '/path/c']);
        });
    });

    describe('Select All — selectAllDisabled getter', () => {
        it('is true when itemsToDisplay is empty', async () => {
            setupCardsInStore([]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.selectAllDisabled).to.equal(true);
        });

        it('is true when viewOnly is true', async () => {
            setupCardsInStore([createMockCard('/path/a', 'A')]);
            const el = await fixture(
                html`<mas-select-items-table .type=${TABLE_TYPE.CARDS} .viewOnly=${true}></mas-select-items-table>`,
            );
            await el.updateComplete;
            expect(el.selectAllDisabled).to.equal(true);
        });

        it('is false when items are loaded and not viewOnly', async () => {
            setupCardsInStore([createMockCard('/path/a', 'A')]);
            Store.fragments.list.firstPageLoaded.set(true);
            Store.fragments.list.loading.set(false);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllDisabled).to.equal(false);
        });
    });

    describe('Select All — selectAllChecked getter', () => {
        it('is false when selectAllDisabled is true (empty)', async () => {
            setupCardsInStore([]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.selectAllChecked).to.equal(false);
        });

        it('is true when every loaded path is in selectedCards', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a', '/p/b']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllChecked).to.equal(true);
        });

        it('is false when at least one loaded path is missing from selection', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllChecked).to.equal(false);
        });
    });

    describe('Select All — selectAllIndeterminate getter', () => {
        it('is false when selectAllDisabled is true', async () => {
            setupCardsInStore([]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.selectAllIndeterminate).to.equal(false);
        });

        it('is false when fully checked', async () => {
            const cards = [createMockCard('/p/a', 'A')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllIndeterminate).to.equal(false);
        });

        it('is true when some but not all loaded paths are selected', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B'), createMockCard('/p/c', 'C')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllIndeterminate).to.equal(true);
        });

        it('is false when no loaded paths are selected', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set([]);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            expect(el.selectAllIndeterminate).to.equal(false);
        });

        it('checked and indeterminate are never both true', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            for (const selection of [[], ['/p/a'], ['/p/a', '/p/b']]) {
                Store.translationProjects.selectedCards.set(selection);
                await el.updateComplete;
                expect(el.selectAllChecked && el.selectAllIndeterminate).to.equal(false);
            }
        });
    });

    describe('loading more indicator', () => {
        it('should render loading-more indicator when loading subsequent pages', async () => {
            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;

            setupCardsInStore([createMockCard('/card/1', 'Card 1')]);
            Store.fragments.list.firstPageLoaded.set(true);
            Store.fragments.list.loading.set(true);
            await el.updateComplete;

            const loadingMore = el.renderRoot.querySelector('.loading-more');
            expect(loadingMore).to.not.be.null;
        });

        it('should not render loading-more indicator when first page not yet loaded', async () => {
            Store.fragments.list.firstPageLoaded.set(false);
            Store.fragments.list.loading.set(true);

            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;

            const loadingMore = el.renderRoot.querySelector('.loading-more');
            expect(loadingMore).to.be.null;
        });

        it('should not render loading-more indicator when not loading', async () => {
            Store.fragments.list.firstPageLoaded.set(true);
            Store.fragments.list.loading.set(false);
            setupCardsInStore([createMockCard('/card/1', 'Card 1')]);

            const el = await fixture(html`<mas-select-items-table type="cards"></mas-select-items-table>`);
            await el.updateComplete;

            const loadingMore = el.renderRoot.querySelector('.loading-more');
            expect(loadingMore).to.be.null;
        });
    });

    describe('Select All — header rendering', () => {
        const HEADER_CHECKBOX_SELECTOR = 'sp-table-head-cell sp-checkbox[aria-label="Select all loaded items"]';

        const expectHeaderCheckbox = async (el, { present, checked, indeterminate, disabled }) => {
            await el.updateComplete;
            const found = el.shadowRoot.querySelector(HEADER_CHECKBOX_SELECTOR);
            if (!present) {
                expect(found, 'header checkbox should not be present').to.equal(null);
                return;
            }
            expect(found, 'header checkbox should be present').to.not.equal(null);
            expect(found.hasAttribute('checked')).to.equal(checked);
            expect(found.hasAttribute('indeterminate')).to.equal(indeterminate);
            expect(found.hasAttribute('disabled')).to.equal(disabled);
        };

        it('renders on cards tab', async () => {
            setupCardsInStore([createMockCard('/p/a', 'A')]);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await expectHeaderCheckbox(el, { present: true, checked: false, indeterminate: false, disabled: false });
        });

        it('renders on collections tab', async () => {
            setupCollectionsInStore([createMockCollection('/c/a', 'A')]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.COLLECTIONS}></mas-select-items-table>`);
            el.dataReady = true;
            await expectHeaderCheckbox(el, { present: true, checked: false, indeterminate: false, disabled: false });
        });

        it('renders on placeholders tab', async () => {
            setupPlaceholdersInStore([createMockPlaceholder('/ph/a', 'KEY_A', 'value-a')]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.PLACEHOLDERS}></mas-select-items-table>`);
            await expectHeaderCheckbox(el, { present: true, checked: false, indeterminate: false, disabled: false });
        });

        it('is absent in viewOnly mode (cards)', async () => {
            setupCardsInStore([createMockCard('/p/a', 'A')]);
            const el = await fixture(
                html`<mas-select-items-table .type=${TABLE_TYPE.CARDS} .viewOnly=${true}></mas-select-items-table>`,
            );
            await expectHeaderCheckbox(el, { present: false });
        });

        it('reflects checked state when all loaded paths are selected (cards)', async () => {
            setupCardsInStore([createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')]);
            Store.translationProjects.selectedCards.set(['/p/a', '/p/b']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await expectHeaderCheckbox(el, { present: true, checked: true, indeterminate: false, disabled: false });
        });

        it('reflects indeterminate state when some loaded paths are selected (cards)', async () => {
            setupCardsInStore([createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')]);
            Store.translationProjects.selectedCards.set(['/p/a']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await expectHeaderCheckbox(el, { present: true, checked: false, indeterminate: true, disabled: false });
        });

        it('is disabled when no items loaded (cards)', async () => {
            setupCardsInStore([]);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            await el.updateComplete;
            expect(el.selectAllDisabled).to.equal(true);
        });

        it('click event triggers toggle', async () => {
            setupCardsInStore([createMockCard('/p/a', 'A')]);
            Store.translationProjects.selectedCards.set([]);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            const cb = el.shadowRoot.querySelector(HEADER_CHECKBOX_SELECTOR);
            expect(cb, 'checkbox must exist').to.not.equal(null);
            cb.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(Store.translationProjects.selectedCards.get()).to.deep.equal(['/p/a']);
        });
    });

    describe('Select All — toggleSelectAll', () => {
        it('selects all loaded paths when none were selected', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set([]);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            const e = new Event('change');
            sandbox.stub(e, 'stopPropagation');
            el.__test_toggleSelectAll(e);
            expect(Store.translationProjects.selectedCards.get().sort()).to.deep.equal(['/p/a', '/p/b']);
            expect(e.stopPropagation.calledOnce).to.equal(true);
        });

        it('preserves off-screen selections when adding loaded paths', async () => {
            const cards = [createMockCard('/p/a', 'A')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/off-screen/x']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            el.__test_toggleSelectAll(new Event('change'));
            expect(Store.translationProjects.selectedCards.get().sort()).to.deep.equal(['/off-screen/x', '/p/a']);
        });

        it('removes only loaded paths when fully checked, preserving off-screen', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a', '/p/b', '/off-screen/x']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            el.__test_toggleSelectAll(new Event('change'));
            expect(Store.translationProjects.selectedCards.get()).to.deep.equal(['/off-screen/x']);
        });

        it('unions loaded paths when partially checked', async () => {
            const cards = [createMockCard('/p/a', 'A'), createMockCard('/p/b', 'B')];
            setupCardsInStore(cards);
            Store.translationProjects.selectedCards.set(['/p/a']);
            Store.fragments.list.firstPageLoaded.set(true);
            const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
            el.dataReady = true;
            await el.updateComplete;
            el.__test_toggleSelectAll(new Event('change'));
            expect(Store.translationProjects.selectedCards.get().sort()).to.deep.equal(['/p/a', '/p/b']);
        });
    });
});

describe('MasSelectItemsTable column overrides and sorting', () => {
    const createCard = (path, title, offerTitle) => ({
        path,
        title,
        studioPath: `merch-card: ACOM / ${title}`,
        status: FRAGMENT_STATUS.PUBLISHED,
        model: { path: CARD_MODEL_PATH },
        tags: offerTitle ? [{ id: 'mas:product_code/x', title: offerTitle }] : [],
        fields: [],
        offerData: null,
    });

    const setupCards = (cards) => {
        Store.translationProjects.allCards.set(cards);
        Store.translationProjects.cardsByPaths.set(new Map(cards.map((c) => [c.path, c])));
        Store.translationProjects.displayCards.set([...cards]);
    };

    beforeEach(() => {
        setItemsSelectionStore(Store.translationProjects);
        Store.translationProjects.selectedCards.set([]);
        setupCards([]);
    });

    afterEach(() => {
        fixtureCleanup();
        setItemsSelectionStore(null);
        setupCards([]);
    });

    it('keeps the default headers when no override is provided', async () => {
        setupCards([createCard('/p/a', 'A')]);
        const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
        el.dataReady = true;
        await el.updateComplete;
        const headers = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) => h.textContent.trim());
        expect(headers).to.deep.equal(['', '', 'Offer', 'Path', 'Fragment title', 'Offer ID', 'Status']);
    });

    it('renders columnsOverride verbatim', async () => {
        const columnsOverride = [
            { label: '', key: 'chevron' },
            { label: 'Offer', key: 'offer', sortable: true },
            { label: 'Actions', key: 'actions' },
        ];
        setupCards([createCard('/p/a', 'A')]);
        const el = await fixture(
            html`<mas-select-items-table
                .type=${TABLE_TYPE.CARDS}
                .viewOnly=${true}
                .viewOnlyFragments=${[createCard('/p/a', 'A')]}
                .viewOnlyFragmentsFetchedByParent=${true}
                .columnsOverride=${columnsOverride}
            ></mas-select-items-table>`,
        );
        await el.updateComplete;
        const headers = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((h) => h.textContent.trim());
        expect(headers).to.deep.equal(['', 'Offer', 'Actions']);
    });

    it('forwards the cell override props to mas-collapsible-table-row', async () => {
        const cellsOverride = ['OfferName', 'Actions'];
        const variationCells = ['OfferName', 'Country'];
        const variationColumns = [{ label: 'Offer', key: 'offer' }];
        setupCards([createCard('/p/a', 'A')]);
        const el = await fixture(
            html`<mas-select-items-table
                .type=${TABLE_TYPE.CARDS}
                .cellsOverride=${cellsOverride}
                .variationCells=${variationCells}
                .variationColumns=${variationColumns}
                .hideVariationExpand=${true}
            ></mas-select-items-table>`,
        );
        el.dataReady = true;
        await el.updateComplete;
        const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
        expect(row.cellsOverride).to.deep.equal(cellsOverride);
        expect(row.variationCells).to.deep.equal(variationCells);
        expect(row.variationColumns).to.deep.equal(variationColumns);
        expect(row.hideVariationExpand).to.be.true;
    });

    it('forwards the grouped variation column and cell props to mas-collapsible-table-row', async () => {
        const groupedVariationCells = ['OfferName', 'PersonalizationTags'];
        const groupedVariationColumns = [{ label: 'Offer', key: 'offer', sortable: true }];
        setupCards([createCard('/p/a', 'A')]);
        const el = await fixture(
            html`<mas-select-items-table
                .type=${TABLE_TYPE.CARDS}
                .groupedVariationCells=${groupedVariationCells}
                .groupedVariationColumns=${groupedVariationColumns}
            ></mas-select-items-table>`,
        );
        el.dataReady = true;
        await el.updateComplete;
        const row = el.shadowRoot.querySelector('mas-collapsible-table-row');
        expect(row.groupedVariationCells).to.equal(groupedVariationCells);
        expect(row.groupedVariationColumns).to.equal(groupedVariationColumns);
    });

    it('sorts items by offer name when the Offer column is sorted', async () => {
        setupCards([createCard('/p/a', 'A', 'Zebra'), createCard('/p/b', 'B', 'Acrobat'), createCard('/p/c', 'C')]);
        const el = await fixture(html`<mas-select-items-table .type=${TABLE_TYPE.CARDS}></mas-select-items-table>`);
        el.dataReady = true;
        await el.updateComplete;
        expect(el.itemsToDisplay.map((i) => i.path)).to.deep.equal(['/p/a', '/p/b', '/p/c']);

        const offerHeader = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].find(
            (h) => h.getAttribute('sort-key') === 'offer',
        );
        offerHeader.dispatchEvent(
            new CustomEvent('sorted', { detail: { sortKey: 'offer', sortDirection: 'asc' }, bubbles: true }),
        );
        await el.updateComplete;
        expect(el.itemsToDisplay.map((i) => i.path)).to.deep.equal(['/p/c', '/p/b', '/p/a']);

        offerHeader.dispatchEvent(
            new CustomEvent('sorted', { detail: { sortKey: 'offer', sortDirection: 'desc' }, bubbles: true }),
        );
        await el.updateComplete;
        expect(el.itemsToDisplay.map((i) => i.path)).to.deep.equal(['/p/a', '/p/b', '/p/c']);
    });

    it('delegates the offer sort to the parent when it fetches the viewOnly rows', async () => {
        const rows = [createCard('/p/a', 'A', 'Zebra'), createCard('/p/b', 'B', 'Acrobat')];
        const el = await fixture(
            html`<mas-select-items-table
                .type=${TABLE_TYPE.CARDS}
                .viewOnly=${true}
                .viewOnlyFragmentsFetchedByParent=${true}
                .viewOnlyFragments=${rows}
            ></mas-select-items-table>`,
        );
        const onSort = sinon.spy();
        el.addEventListener('view-only-sort', onSort);
        const offerHeader = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].find(
            (h) => h.getAttribute('sort-key') === 'offer',
        );
        offerHeader.dispatchEvent(
            new CustomEvent('sorted', { detail: { sortKey: 'offer', sortDirection: 'asc' }, bubbles: true }),
        );
        await el.updateComplete;
        expect(onSort.firstCall.args[0].detail).to.deep.equal({ sortKey: 'offer', sortDirection: 'asc' });
        expect(el.itemsToDisplay.map((i) => i.path)).to.deep.equal(['/p/a', '/p/b']);
    });
});
