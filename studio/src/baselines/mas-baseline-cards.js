import { html, LitElement, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import styles from './mas-baseline-cards.css.js';
import { BASELINE_SOURCE_LOCALE, PAGE_NAMES } from '../constants.js';
import Store from '../store.js';
import router from '../router.js';
import ReactiveController from '../reactivity/reactive-controller.js';
import { getService, showToast } from '../utils.js';
import { confirmation } from '../mas-confirm-dialog.js';
import { buildEditorHref } from '../common/utils/editor-link.js';
import { isFragmentNotFoundError } from '../common/utils/fragment-api.js';
import { processConcurrently } from '../common/utils/item-loading.js';
import { fetchProducts } from '../services/product-api.js';
import { getProductName } from '../utils/mas-chat-helpers.js';
import {
    buildBaselineCardsPlan,
    checkPlanOffers,
    fieldValues,
    getAbmCardError,
    getCardMarketSegment,
    getProductKey,
    getSharedTemplateCards,
    groupCardsByProduct,
    isFreeCard,
    parseFragmentIds,
    PLAN_TYPES,
} from './baseline-cards-model.js';
import {
    findExistingItems,
    getItemIdentity,
    ITEM_STATUS,
    NOT_CREATED,
    reuse,
    runBaselineCardsPlan,
} from './baseline-cards-runner.js';
import '../common/components/mas-offer-field.js';

let latestRun = null;

const FETCH_CONCURRENCY = 4;
const LOOKUP_DELAY_MS = 300;
const CHECKING = 'checking';

const STATUS_LABELS = {
    [CHECKING]: 'Checking…',
    [ITEM_STATUS.PENDING]: 'To create',
    [ITEM_STATUS.EXISTS]: 'Exists · reuse',
    [ITEM_STATUS.ENABLE_BASELINES]: 'Exists · enable baselines',
    [ITEM_STATUS.ENABLING_BASELINES]: 'Enabling baselines…',
    [ITEM_STATUS.BASELINES_ENABLED]: 'Baselines enabled',
    [ITEM_STATUS.CREATING]: 'Creating…',
    [ITEM_STATUS.CREATED]: 'Created',
    [ITEM_STATUS.CONFLICT]: 'Conflict',
    [ITEM_STATUS.FAILED]: 'Failed',
    [ITEM_STATUS.BLOCKED]: 'Blocked',
};

const STATUS_VARIANTS = {
    [ITEM_STATUS.EXISTS]: 'info',
    [ITEM_STATUS.ENABLE_BASELINES]: 'info',
    [ITEM_STATUS.ENABLING_BASELINES]: 'notice',
    [ITEM_STATUS.BASELINES_ENABLED]: 'positive',
    [ITEM_STATUS.CREATING]: 'notice',
    [ITEM_STATUS.CREATED]: 'positive',
    [ITEM_STATUS.CONFLICT]: 'negative',
    [ITEM_STATUS.FAILED]: 'negative',
    [ITEM_STATUS.BLOCKED]: 'negative',
};

const STATUS_NOTES = {
    [ITEM_STATUS.ENABLE_BASELINES]: 'Baselines will be enabled on the existing fragment.',
};

const TO_CREATE = new Set([ITEM_STATUS.PENDING, ITEM_STATUS.ENABLE_BASELINES, ITEM_STATUS.FAILED, ITEM_STATUS.BLOCKED]);
const UNDONE = new Set([
    ITEM_STATUS.PENDING,
    ITEM_STATUS.ENABLE_BASELINES,
    ITEM_STATUS.CREATING,
    ITEM_STATUS.ENABLING_BASELINES,
]);
const OPENABLE = new Set([
    ITEM_STATUS.EXISTS,
    ITEM_STATUS.ENABLE_BASELINES,
    ITEM_STATUS.BASELINES_ENABLED,
    ITEM_STATUS.CREATED,
]);

const ITEM_TYPE_LABELS = { baseline: 'Baseline', card: 'Card', collection: 'Collection' };

const COPIED_RESET_MS = 2000;

const SUMMARY_PARTS = [
    { status: ITEM_STATUS.CREATED, label: (count) => `${count} created` },
    { status: ITEM_STATUS.EXISTS, label: (count) => `${count} reused` },
    { status: ITEM_STATUS.ENABLE_BASELINES, label: (count) => `baselines to enable on ${count}` },
    { status: ITEM_STATUS.BASELINES_ENABLED, label: (count) => `baselines enabled on ${count}` },
    { status: ITEM_STATUS.CONFLICT, label: (count) => `${count} conflicting` },
    { status: ITEM_STATUS.FAILED, label: (count) => `${count} failed` },
    { status: ITEM_STATUS.BLOCKED, label: (count) => `${count} blocked` },
];

const pluralize = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const TRIAL_WARNINGS = [
    ['wrongTrialCardIds', 'Wrong ABM trial: the card keeps its Free trial CTA, fix it on the card.'],
    ['uncheckedTrialCardIds', 'The ABM trial could not be checked: the card keeps its Free trial CTA.'],
];

const formatValues = (values) =>
    values
        .filter((value) => value !== '')
        .map(String)
        .join(', ') || '—';

const OFFER_ROLES = [
    { role: 'osi', label: (plan) => `${plan} offer`, placeholder: (plan) => `Select ${plan} offer…` },
    {
        role: 'trialOsi',
        label: (plan) => `${plan} trial offer`,
        placeholder: (plan) => `Select ${plan} trial offer… (optional)`,
    },
];

/**
 * `loadOfferData` cache that forgets failed lookups, so they are retried. Commerce keeps failed lookups in its own
 * cache, so `retryFailed` flushes it before the next lookups once one failed.
 */
class OfferCache extends Map {
    #failed = false;

    set(key, value) {
        if (value) return super.set(key, value);
        this.#failed = true;
        return this;
    }

    retryFailed() {
        if (!this.#failed) return;
        this.#failed = false;
        getService().flushWcsCache();
    }
}

/**
 * "Create baselines and collections" page: builds the baselines, plan cards & collections of pasted ABM cards, then
 * creates them in en_US.
 */
export class MasBaselineCards extends LitElement {
    static styles = styles;

    static properties = {
        linksText: { state: true },
        freeOverrides: { state: true },
        products: { state: true },
        productNames: { state: true },
        grouping: { state: true },
        unresolvedIds: { state: true },
        invalidCardErrors: { state: true },
        offers: { state: true },
        checks: { state: true },
        label: { state: true },
        existing: { state: true },
        results: { state: true },
        running: { state: true },
        copied: { state: true },
    };

    #surface;
    #landscape;
    #fragments = new Map();
    #fetchAbortController = null;
    #linksStale = false;
    #requestedIds = new Set();
    #offerCache = new OfferCache();
    #cardsKey = '';
    #cardsToGroup = null;
    #groupingId = 0;
    #leftSurface = null;
    #productNamesRequested = false;
    #checkKeys = new Map();
    #lookedUpPaths = new Set();
    #pendingLookups = new Set();
    #itemsToLookUp = [];
    #lookUpTimeout = null;
    #linksTimeout = null;
    #runIdentities = new Map();
    #runAbortController = null;
    #statusByPath = new Map();
    #sharedTemplateCards = new Map();
    #freeCardPlans = new Map();
    #copiedTimeout = null;
    #copyId = 0;

    constructor() {
        super();
        this.linksText = '';
        this.freeOverrides = new Map();
        this.products = [];
        this.productNames = new Map();
        this.grouping = false;
        this.unresolvedIds = new Set();
        this.invalidCardErrors = new Map();
        this.offers = new Map();
        this.checks = new Map();
        this.label = '';
        this.existing = new Map();
        this.results = new Map();
        this.running = false;
        this.copied = false;
        this.links = [];
        this.cardIds = [];
        this.freeCards = [];
        this.items = [];
        this.reactiveController = new ReactiveController(this, [Store.search, Store.landscape]);
    }

    connectedCallback() {
        super.connectedCallback();
        Store.removeRegionOverride();
        if (Store.filters.value.locale !== BASELINE_SOURCE_LOCALE) {
            Store.filters.set((prev) => ({ ...prev, locale: BASELINE_SOURCE_LOCALE }));
        }
        this.#fetchAbortController = new AbortController();
        window.addEventListener('beforeunload', this.#onBeforeUnload);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('beforeunload', this.#onBeforeUnload);
        this.#fetchAbortController.abort();
        this.#runAbortController?.abort();
        clearTimeout(this.#lookUpTimeout);
        clearTimeout(this.#linksTimeout);
        clearTimeout(this.#copiedTimeout);
    }

    #onBeforeUnload = (event) => {
        if (!this.hasChanges) return;
        event.preventDefault();
        event.returnValue = '';
    };

    /**
     * Whether leaving loses input: something was entered and not everything has been created from it yet. Input with an
     * error, or still checked, is not created yet.
     */
    get hasChanges() {
        if (this.running) return true;
        if (this.#settled && !this.#hasLinkError && this.items.length > 0 && !this.#hasUncreatedItems) return false;
        return Boolean(this.linksText.trim() || this.label.trim());
    }

    async promptDiscardChanges() {
        if (!this.hasChanges) return true;
        if (this.running) {
            return confirmation({
                title: 'Items are being created',
                content: 'Leaving stops the creation once the current item is done. Leave anyway?',
                confirmLabel: 'Stop and leave',
                cancelLabel: 'Stay',
                variant: 'confirmation',
            });
        }
        const confirmed = await confirmation({
            title: 'Unsaved changes',
            content: 'You have unsaved changes. Leave anyway?',
            confirmLabel: 'Discard',
            cancelLabel: 'Stay',
            variant: 'confirmation',
        });
        if (confirmed) this.#resetInputs();
        return confirmed;
    }

    #resetInputs() {
        clearTimeout(this.#linksTimeout);
        this.#linksTimeout = null;
        this.linksText = '';
        this.label = '';
        this.freeOverrides = new Map();
    }

    get repository() {
        return document.querySelector('mas-repository');
    }

    /**
     * Derives the links & items from what changed; the requests they need are sent in `updated`. A surface or landscape
     * change waits for the end of a run.
     */
    willUpdate(changed) {
        const surface = Store.surface();
        const surfaceChanged = surface !== this.#surface && !this.running;
        if (surfaceChanged) {
            if (this.#surface && !this.hasChanges) this.#resetInputs();
            this.#changeSurface(surface);
        }
        const landscapeChanged = Store.landscape.value !== this.#landscape && !this.running;
        if (landscapeChanged) this.#changeLandscape();
        const linksChanged =
            surfaceChanged || landscapeChanged || this.#linksStale || changed.has('linksText') || changed.has('freeOverrides');
        if (linksChanged) this.#updateLinks();
        if (!this.running && changed.has('existing')) this.#resetCopied();
        if (linksChanged || ['products', 'checks', 'offers', 'label'].some((name) => changed.has(name))) {
            this.items = this.#buildItems();
            this.#resetCopied();
            this.#pruneResults();
            const items = this.items.filter(({ path }) => !this.#lookedUpPaths.has(path) && !this.#pendingLookups.has(path));
            for (const { path } of items) this.#pendingLookups.add(path);
            this.#itemsToLookUp.push(...items);
            this.#freeCardPlans = new Map();
            for (const { type, cards, plan } of this.items) {
                if (type !== 'collection') continue;
                for (const path of cards) {
                    const plans = this.#freeCardPlans.get(path) ?? [];
                    plans.push(plan.toUpperCase());
                    this.#freeCardPlans.set(path, plans);
                }
            }
        }
        if (linksChanged || changed.has('products')) {
            this.#sharedTemplateCards = new Map(
                this.products.map((product) => [getProductKey(product), getSharedTemplateCards(product)]),
            );
        }
        this.#statusByPath = new Map(this.items.map((item) => [item.path, this.#buildStatus(item)]));
    }

    updated(changed) {
        if (this.#cardsToGroup) {
            this.#groupProducts(this.#cardsToGroup);
            this.#cardsToGroup = null;
        }
        if (changed.has('products') || changed.has('offers')) this.#checkOffers();
        if (this.#itemsToLookUp.length) {
            clearTimeout(this.#lookUpTimeout);
            this.#lookUpTimeout = setTimeout(() => this.#lookUpPlannedItems(), LOOKUP_DELAY_MS);
        }
    }

    /**
     * Switching back to the surface just left, e.g. once leaving is cancelled, restores its products & selected offers.
     */
    #changeSurface(surface) {
        const restored = this.#leftSurface?.surface === surface ? this.#leftSurface : { products: [], offers: new Map() };
        this.#leftSurface = { surface: this.#surface, products: this.products, offers: this.offers };
        this.#surface = surface;
        this.products = restored.products;
        this.offers = restored.offers;
        this.checks = new Map();
        this.#checkKeys = new Map();
        this.#cardsKey = null;
        this.#groupingId += 1;
        this.grouping = false;
        this.freeCards = [];
        this.cardIds = [];
        this.unresolvedIds = new Set();
        this.invalidCardErrors = new Map();
    }

    /**
     * Forgets the offers resolved in the previous landscape, so the cards are grouped and their offers checked again. A
     * new cache keeps the lookups still running from filling it with offers of the previous landscape.
     */
    #changeLandscape() {
        this.#landscape = Store.landscape.value;
        this.#offerCache = new OfferCache();
        this.checks = new Map();
        this.#checkKeys = new Map();
        this.#cardsKey = null;
        this.#groupingId += 1;
    }

    #updateLinks() {
        this.#linksStale = false;
        this.links = this.#buildLinks();
        if (this.links.some(({ loading }) => loading)) return;
        const cards = this.links.filter(({ fragment, error }) => fragment && !error);
        this.cardIds = cards.map(({ id }) => id);
        this.freeCards = cards.filter(({ free }) => free).map(({ fragment }) => fragment);
        const paidCards = cards.filter(({ free }) => !free).map(({ fragment }) => fragment);
        if (this.#linksTimeout !== null) return;
        const cardsKey = paidCards.map(({ id }) => id).join(',');
        if (cardsKey === this.#cardsKey) return;
        this.#cardsKey = cardsKey;
        this.#cardsToGroup = paidCards;
        this.grouping = true;
    }

    #buildLinks() {
        const seenIds = new Set();
        return parseFragmentIds(this.linksText).map((id) => {
            if (seenIds.has(id)) return { id, error: 'Already added.', duplicate: true };
            seenIds.add(id);
            const entry = this.#fragments.get(id);
            if (!entry) return { id, loading: true };
            if (entry.error) return { id, error: entry.error };
            const { fragment, detectedFree } = entry;
            const error = getAbmCardError(fragment, this.#surface);
            if (error) return { id, fragment, error };
            return { id, fragment, detectedFree, free: this.freeOverrides.get(id) ?? detectedFree };
        });
    }

    async #fetchFragments(ids) {
        const newIds = [...new Set(ids)].filter((id) => !this.#requestedIds.has(id));
        if (!newIds.length) return;
        for (const id of newIds) this.#requestedIds.add(id);
        const abortController = this.#fetchAbortController;
        await processConcurrently(
            newIds,
            async (id) => {
                const entry = await this.#fetchFragment(id, abortController);
                if (abortController.signal.aborted) {
                    this.#requestedIds.delete(id);
                    return;
                }
                this.#fragments.set(id, entry);
                this.#linksStale = true;
                this.requestUpdate();
            },
            FETCH_CONCURRENCY,
        );
    }

    async #fetchFragment(id, abortController) {
        try {
            const fragment = await this.repository.aem.sites.cf.fragments.getById(id, abortController, { references: '' });
            return { fragment, detectedFree: isFreeCard(fragment) };
        } catch (error) {
            if (isFragmentNotFoundError(error)) return { error: 'Not found.' };
            return { error: error.message, retry: true };
        }
    }

    async #groupProducts(cards) {
        const groupingId = ++this.#groupingId;
        if (cards.length) this.#loadProductNames();
        this.#offerCache.retryFailed();
        const { products, unresolvedCards, invalidCards } = await groupCardsByProduct(cards, { cache: this.#offerCache });
        if (groupingId !== this.#groupingId) return;
        const leadCardIds = new Map(this.products.map((product) => [getProductKey(product), product.cards[0].id]));
        this.offers = new Map(
            products.map((product) => {
                const key = getProductKey(product);
                const offers = this.offers.get(key);
                if (leadCardIds.get(key) === product.cards[0].id) return [key, offers];
                return [key, { ...offers, ...product.offers }];
            }),
        );
        this.unresolvedIds = new Set(unresolvedCards.map(({ id }) => id));
        this.invalidCardErrors = new Map(invalidCards.map(({ card, error }) => [card.id, error]));
        this.products = products;
        this.grouping = false;
    }

    async #loadProductNames() {
        if (this.#productNamesRequested) return;
        this.#productNamesRequested = true;
        try {
            const { products } = await fetchProducts();
            this.productNames = new Map(products.map((product) => [product.arrangement_code, getProductName(product)]));
        } catch (error) {
            this.#productNamesRequested = false;
            console.warn('Product names not loaded:', error.message);
        }
    }

    #offersOf(product) {
        return this.offers.get(getProductKey(product)) ?? {};
    }

    /**
     * Key of the check of a product's current offers & cards in the current landscape.
     */
    #checkKeyOf(product) {
        const cardIds = product.cards.map(({ id }) => id);
        return JSON.stringify({ landscape: this.#landscape, offers: this.#offersOf(product), cardIds });
    }

    /**
     * Checks the offers of the products whose offers changed, at most 4 at a time, then saves the checks still current
     * at once.
     */
    async #checkOffers() {
        const toCheck = this.products.flatMap((product) => {
            const productKey = getProductKey(product);
            const offers = this.#offersOf(product);
            const key = this.#checkKeyOf(product);
            if (this.#checkKeys.get(productKey) === key) return [];
            this.#checkKeys.set(productKey, key);
            return [{ product: { ...product, offers }, productKey, key }];
        });
        if (!toCheck.length) return;
        this.#offerCache.retryFailed();
        const checks = await processConcurrently(toCheck, (entry) => this.#checkProductOffers(entry), FETCH_CONCURRENCY);
        const current = checks.filter((check) => check && this.#checkKeys.get(check.productKey) === check.key);
        if (!current.length) return;
        const next = new Map(this.checks);
        for (const { productKey, key, offers } of current) next.set(productKey, { key, offers });
        this.checks = next;
    }

    /**
     * Checks the offers of a product, keyed by `key`; a failed check, `null`, is retried on the next offer change.
     */
    async #checkProductOffers({ product, productKey, key }) {
        try {
            const offers = await checkPlanOffers(product, { cache: this.#offerCache });
            return { productKey, key, offers };
        } catch (error) {
            if (this.#checkKeys.get(productKey) !== key) return null;
            this.#checkKeys.delete(productKey);
            this.repository.processError(error, 'Could not check the offers.');
            return null;
        }
    }

    /**
     * Checked offers of a product for its current offers; `null` while they are checked.
     */
    #checkedOffersOf(product) {
        const check = this.checks.get(getProductKey(product));
        return check?.key === this.#checkKeyOf(product) ? check.offers : null;
    }

    get #checking() {
        return this.grouping || this.products.some((product) => !this.#checkedOffersOf(product));
    }

    get #hasInvalidOffer() {
        return this.products.some((product) => Object.values(this.#checkedOffersOf(product) ?? {}).some(({ error }) => error));
    }

    #buildItems() {
        if (!this.products.length) return [];
        const products = this.products.map((product) => ({
            ...product,
            offers: this.#checkedOffersOf(product) ?? {},
        }));
        return buildBaselineCardsPlan({
            surface: this.#surface,
            products,
            freeCards: this.freeCards,
            cardIds: this.cardIds,
            label: this.label,
        });
    }

    /**
     * Drops the results of items that are no longer planned or would now create another fragment.
     */
    #pruneResults() {
        if (this.running || this.#checking || !this.results.size) return;
        const identities = new Map(this.items.map((item) => [item.path, getItemIdentity(item)]));
        const results = [...this.results].filter(([path]) => identities.get(path) === this.#runIdentities.get(path));
        if (results.length < this.results.size) this.results = new Map(results);
    }

    /**
     * Looks up the queued items that are still planned; the others, superseded by later edits, are dropped.
     */
    #lookUpPlannedItems() {
        const paths = new Set(this.items.map(({ path }) => path));
        const items = this.#itemsToLookUp.filter(({ path }) => paths.has(path));
        for (const { path } of this.#itemsToLookUp) {
            if (!paths.has(path)) this.#pendingLookups.delete(path);
        }
        this.#itemsToLookUp = [];
        if (items.length) this.#lookUpItems(items);
    }

    /**
     * Looks up the fragments at the item paths; failed lookups are retried with the next items.
     */
    async #lookUpItems(items) {
        try {
            const found = await findExistingItems(this.repository.aem.sites.cf.fragments, items);
            for (const { path } of items) this.#lookedUpPaths.add(path);
            if (found.size) this.existing = new Map([...this.existing, ...found]);
        } catch (error) {
            this.repository.processError(error, 'Could not check which items already exist.');
        } finally {
            for (const { path } of items) this.#pendingLookups.delete(path);
            this.requestUpdate();
        }
    }

    #statusOf(item) {
        return this.#statusByPath.get(item.path);
    }

    #buildStatus(item) {
        const result = this.results.get(item.path);
        const fragment = this.existing.get(item.path);
        if (result) return result.fragment || !fragment ? result : { ...result, fragment };
        if (fragment) return reuse(item, fragment);
        if (this.#pendingLookups.has(item.path)) return { status: CHECKING };
        return { status: ITEM_STATUS.PENDING };
    }

    get #toCreateCount() {
        return this.items.filter((item) => TO_CREATE.has(this.#statusOf(item).status)).length;
    }

    get #createLabel() {
        if (this.running) return 'Creating…';
        const toRun = this.items.filter((item) => TO_CREATE.has(this.#statusOf(item).status));
        const updateCount = toRun.filter(({ path }) => this.existing.has(path)).length;
        const createCount = toRun.length - updateCount;
        if (!updateCount) return `Create ${pluralize(createCount, 'item')}`;
        if (!createCount) return `Update ${pluralize(updateCount, 'item')}`;
        return `Create ${pluralize(createCount, 'item')}, update ${pluralize(updateCount, 'item')}`;
    }

    get #hasUncreatedItems() {
        return this.items.some((item) => {
            const { status } = this.#statusOf(item);
            return TO_CREATE.has(status) || NOT_CREATED.has(status);
        });
    }

    get #canCreate() {
        return !this.running && this.products.length > 0 && this.#settled && this.#toCreateCount > 0;
    }

    /**
     * Whether the links are loaded, the offers valid and the items checked.
     */
    get #settled() {
        return (
            this.#linksTimeout === null &&
            !this.links.some(({ loading }) => loading) &&
            !this.#checking &&
            !this.#hasInvalidOffer &&
            !this.items.some((item) => this.#statusOf(item).status === CHECKING)
        );
    }

    get #hasLinkError() {
        return this.links.some((link) => !link.duplicate && this.#linkMessage(link));
    }

    async #create() {
        if (!this.#canCreate) return;
        const hadFocus = Boolean(this.shadowRoot.activeElement);
        this.#resetCopied();
        this.running = true;
        Store.baselines.creating.set(true);
        const { items } = this;
        this.#runIdentities = new Map(items.map((item) => [item.path, getItemIdentity(item)]));
        const abortController = new AbortController();
        this.#runAbortController = abortController;
        latestRun = abortController;
        const start = performance.now();
        try {
            const results = await runBaselineCardsPlan(this.repository, items, {
                existing: this.existing,
                signal: abortController.signal,
                onStatus: ({ path }, result) => {
                    this.results = new Map(this.results).set(path, result);
                    if (result.fragment) this.existing = new Map(this.existing).set(path, result.fragment);
                },
            });
            if (abortController.signal.aborted) return;
            const statuses = [...results.values()].map(({ status }) => status);
            const created = statuses.filter((status) => status === ITEM_STATUS.CREATED).length;
            const enabled = statuses.filter((status) => status === ITEM_STATUS.BASELINES_ENABLED).length;
            const notCreated = statuses.filter((status) => NOT_CREATED.has(status)).length;
            const seconds = ((performance.now() - start) / 1000).toFixed(1);
            const outcomes = [
                (created || !enabled) && `${pluralize(created, 'item')} created`,
                enabled && `baselines enabled on ${pluralize(enabled, 'existing item')}`,
            ].filter(Boolean);
            const summary = outcomes.join(' and ');
            if (notCreated) showToast(`${notCreated} of ${items.length} items could not be created.`, 'negative');
            else showToast(`${summary[0].toUpperCase()}${summary.slice(1)} in ${seconds}s.`, 'positive');
        } finally {
            this.#runAbortController = null;
            this.running = false;
            if (latestRun === abortController) Store.baselines.creating.set(false);
            if (hadFocus && this.isConnected) this.#restoreFocus();
        }
    }

    /**
     * Moves the focus lost by the disabled Create button back to it once enabled again, else to the items heading.
     */
    async #restoreFocus() {
        await this.updateComplete;
        const focused = this.shadowRoot.activeElement;
        if (focused && !focused.disabled) return;
        const button = this.shadowRoot.querySelector('.create-actions sp-button');
        (button.disabled ? this.shadowRoot.getElementById('items-heading') : button).focus();
    }

    get #copyableItems() {
        return this.items.map((item) => ({ item, ...this.#statusOf(item) })).filter(({ fragment }) => fragment);
    }

    #countOf(count, word) {
        if (count === this.items.length) return pluralize(count, word);
        return `${count} of ${pluralize(this.items.length, word)}`;
    }

    get #summary() {
        const statuses = this.items.map((item) => this.#statusOf(item).status);
        const parts = SUMMARY_PARTS.map(({ status, label }) => {
            const count = statuses.filter((entry) => entry === status).length;
            return count && label(count);
        }).filter(Boolean);
        return [this.#countOf(this.#copyableItems.length, 'item'), parts.join(', ')].filter(Boolean).join(' · ');
    }

    #linkOf({ item, fragment, status }) {
        const { href } = new URL(buildEditorHref(fragment), window.location.href);
        const type = item.plan ? `${ITEM_TYPE_LABELS[item.type]} · ${item.plan.toUpperCase()}` : ITEM_TYPE_LABELS[item.type];
        const note = OPENABLE.has(status) ? '' : ` (${STATUS_LABELS[status].toLowerCase()})`;
        const anchor = document.createElement('a');
        anchor.setAttribute('href', href);
        anchor.textContent = `${type} : ${item.title}${note}`;
        return { href, richText: anchor.outerHTML };
    }

    async #copyAllLinks() {
        const copyId = ++this.#copyId;
        const links = this.#copyableItems.map((entry) => this.#linkOf(entry));
        const text = links.map(({ href }) => href).join('\n');
        const htmlText = links.map(({ richText }) => richText).join('<br>');
        const message = `${this.#countOf(links.length, 'link')} copied to clipboard`;
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([text], { type: 'text/plain' }),
                    'text/html': new Blob([htmlText], { type: 'text/html' }),
                }),
            ]);
        } catch {
            showToast('Failed to copy links', 'negative');
            return;
        }
        showToast(message, 'positive');
        if (!this.isConnected || copyId !== this.#copyId) return;
        this.copied = true;
        clearTimeout(this.#copiedTimeout);
        this.#copiedTimeout = setTimeout(() => (this.copied = false), COPIED_RESET_MS);
    }

    #resetCopied() {
        this.#copyId++;
        clearTimeout(this.#copiedTimeout);
        this.copied = false;
    }

    #setLinksText(text) {
        clearTimeout(this.#linksTimeout);
        this.#linksTimeout = setTimeout(() => {
            this.#linksTimeout = null;
            for (const [id, { retry }] of this.#fragments) {
                if (!retry) continue;
                this.#fragments.delete(id);
                this.#requestedIds.delete(id);
            }
            if (this.unresolvedIds.size) this.#cardsKey = null;
            this.#linksStale = true;
            this.#fetchFragments(parseFragmentIds(this.linksText));
            this.requestUpdate();
        }, LOOKUP_DELAY_MS);
        this.linksText = text;
        this.requestUpdate();
    }

    #setFree(id, free) {
        this.freeOverrides = new Map(this.freeOverrides).set(id, free);
    }

    #setOffer(product, plan, role, osi) {
        const productKey = getProductKey(product);
        const offers = this.#offersOf(product);
        if ((offers[plan]?.[role] ?? '') === osi) return;
        this.#checkKeys.delete(productKey);
        const planOffer = role === 'osi' && !osi ? {} : { ...offers[plan], [role]: osi };
        this.offers = new Map(this.offers).set(productKey, { ...offers, [plan]: planOffer });
    }

    /**
     * Removes an offer, then moves the focus from the unmounted remove button to its offer field.
     */
    async #removeOffer(event, product, plan, role) {
        const offerField = event.currentTarget.closest('.offer').querySelector('mas-offer-field');
        this.#setOffer(product, plan, role, '');
        await this.updateComplete;
        await offerField.updateComplete;
        offerField.focus();
    }

    /**
     * Progress of the run for screen readers; the toast announces its outcome.
     */
    get #runProgress() {
        if (!this.running) return '';
        const done = this.items.filter((item) => {
            const status = this.results.get(item.path)?.status;
            return status && !UNDONE.has(status);
        }).length;
        return `Creating… ${done} of ${this.items.length} items done.`;
    }

    get #headerTemplate() {
        return html`<div class="baseline-cards-header">
            <sp-action-button quiet size="s" @click=${router.navigateToPage(PAGE_NAMES.BASELINES)}>
                <sp-icon-chevron-left slot="icon"></sp-icon-chevron-left>
                Baselines
            </sp-action-button>
            <h1>Create baselines and collections</h1>
        </div>`;
    }

    #linkMessage({ id, error, free }) {
        if (error) return error;
        if (free) return '';
        if (this.unresolvedIds.has(id)) return 'Its offer could not be resolved.';
        return this.invalidCardErrors.get(id) ?? '';
    }

    #linkWarning({ id, free }) {
        if (free) return nothing;
        const abmChecks = this.products.map((product) => this.#checkedOffersOf(product)?.abm);
        const warning = TRIAL_WARNINGS.find(([key]) => abmChecks.some((abm) => abm?.[key]?.includes(id)))?.[1];
        return warning ? html`<span class="link-warning">${warning}</span>` : nothing;
    }

    /**
     * Errors of the links for screen readers, once the links are loaded and grouped, each named after its card.
     */
    get #linksAnnouncement() {
        if (this.grouping || this.links.some(({ loading }) => loading)) return '';
        return this.links
            .map((link) => [link.fragment?.title ?? link.id, this.#linkMessage(link)])
            .filter(([, message]) => message)
            .map(([name, message]) => `${name}: ${message}`)
            .join(' ');
    }

    #linkTemplate(link) {
        const { id, fragment, loading, error, detectedFree, free } = link;
        const message = this.#linkMessage(link);
        let status = html`<sp-icon-checkmark-circle class="positive" label="Added"></sp-icon-checkmark-circle>`;
        if (loading) status = html`<sp-progress-circle size="s" indeterminate label="Loading"></sp-progress-circle>`;
        else if (message) status = html`<sp-icon-alert class="negative" label="Error"></sp-icon-alert>`;
        return html`<li class="link" data-id=${id}>
            ${status}
            <span class="link-title"
                >${fragment ? html`<a href=${buildEditorHref(fragment)} target="_blank">${fragment.title}</a>` : id}</span
            >
            <span class="link-message"
                >${message ? html`<span class="link-error">${message}</span>` : this.#linkWarning(link)}</span
            >
            ${free && detectedFree ? html`<span class="link-hint">No price or checkout link</span>` : nothing}
            ${fragment && !error
                ? html`<sp-switch size="s" .checked=${free} @change=${(event) => this.#setFree(id, event.target.checked)}
                      >Free<span class="visually-hidden">: ${fragment.title}</span></sp-switch
                  >`
                : nothing}
        </li>`;
    }

    get #cardsTemplate() {
        return html`<section class="form-field step" ?inert=${this.running}>
            <h2>1 · ABM cards</h2>
            <p class="hint">
                ABM cards are reused unchanged as the ABM plan cards, with baselines enabled, so their ABM offers are read-only.
                They keep their own content: later baseline edits only reach the fields they leave empty. A Free card gets no
                baseline nor plan cards: it is added as is to the collections of its template & market segment.
            </p>
            <sp-field-label for="links">Links to the ABM cards</sp-field-label>
            <sp-textfield
                id="links"
                multiline
                grows
                placeholder="Paste Studio search links, fragment editor links or fragment IDs, one per line"
                .value=${this.linksText}
                @input=${(event) => this.#setLinksText(event.target.value)}
            ></sp-textfield>
            <span class="visually-hidden links-announcement" aria-live="polite">${this.#linksAnnouncement}</span>
            ${this.links.length
                ? html`<ul class="links">
                      ${this.links.map((link) => this.#linkTemplate(link))}
                  </ul>`
                : nothing}
        </section>`;
    }

    #offerFieldTemplate(product, plan, { role, label, placeholder }, checked) {
        const { productArrangementCode } = product;
        const osi = this.#offersOf(product)[plan]?.[role] ?? '';
        const PLAN = plan.toUpperCase();
        const readonly = plan === 'abm';
        let error = '';
        if (role === 'osi') error = checked?.error ?? '';
        else if (checked?.removedTrialOsi && !readonly)
            error = `Wrong ${PLAN} trial for ${productArrangementCode}: the Free trial CTA is removed.`;
        return html`<div class="offer" data-role=${role}>
            <mas-offer-field
                label=${label(PLAN)}
                placeholder=${placeholder(PLAN)}
                optional
                ?readonly=${readonly}
                .osi=${osi}
                .error=${error}
                @change=${({ detail }) => this.#setOffer(product, plan, role, detail.osi)}
            ></mas-offer-field>
            ${osi && !readonly
                ? html`<sp-action-button
                      quiet
                      size="s"
                      label="Remove ${label(PLAN)}"
                      @click=${(event) => this.#removeOffer(event, product, plan, role)}
                  >
                      <sp-icon-delete slot="icon"></sp-icon-delete>
                  </sp-action-button>`
                : nothing}
        </div>`;
    }

    #sharedOfferTemplate(productName, [template, cards]) {
        const titles = cards.map(({ title }) => `"${title}"`).join(', ');
        return html`<sp-help-text class="shared-offer" variant="negative" icon>
            The ${template} cards ${titles} all have ${productName} offers. They get one baseline, copied from the first card,
            and the same plan offers below. If a card is for another product, fix its offer or remove its link.
        </sp-help-text>`;
    }

    #productTemplate(product) {
        const { productArrangementCode, productCode, marketSegment, cards } = product;
        const checked = this.#checkedOffersOf(product) ?? {};
        const name = this.productNames.get(productArrangementCode);
        const headingId = `product-${productArrangementCode}-${marketSegment}`;
        return html`<div class="product" role="group" aria-labelledby=${headingId} data-product=${productArrangementCode}>
            <h3 id=${headingId}>${name || productArrangementCode}</h3>
            <p class="product-meta">
                ${[
                    name && productArrangementCode,
                    productCode,
                    marketSegment,
                    cards.map((card) => fieldValues(card, 'variant')[0]).join(', '),
                ]
                    .filter(Boolean)
                    .join(' · ')}
            </p>
            <div aria-live="polite">
                ${(this.#sharedTemplateCards.get(getProductKey(product)) ?? []).map((entry) =>
                    this.#sharedOfferTemplate(name || productArrangementCode, entry),
                )}
            </div>
            <div class="plans">
                ${PLAN_TYPES.map(
                    (plan) =>
                        html`<div class="plan" data-plan=${plan}>
                            ${OFFER_ROLES.map((role) => this.#offerFieldTemplate(product, plan, role, checked[plan]))}
                        </div>`,
                )}
            </div>
        </div>`;
    }

    #freeCardTemplate(card) {
        const template = fieldValues(card, 'variant')[0];
        const marketSegment = getCardMarketSegment(card);
        const plans = this.#freeCardPlans.get(card.path) ?? [];
        const collections = plans.length
            ? html`<p class="free-collections">Added as is to the ${plans.join(', ')} collections.</p>`
            : html`<sp-help-text>In no collection: no other ${template} ${marketSegment} card has a plan card.</sp-help-text>`;
        return html`<div class="product free" role="group" aria-labelledby="card-${card.id}" data-card=${card.id}>
            <h3 id="card-${card.id}">${card.title} <sp-badge size="s" variant="informative">Free</sp-badge></h3>
            <p class="product-meta">${template} · ${marketSegment} · no baseline, no plan cards</p>
            ${collections}
        </div>`;
    }

    get #offersTemplate() {
        let content = html`<div class="empty-state">
            <sp-icon-shopping-cart size="xl"></sp-icon-shopping-cart>
            <div class="label">
                <strong>No products yet</strong><br />
                <span>Add ABM cards to pick the M2M & PUF offers of their products.</span>
            </div>
        </div>`;
        if (this.products.length || this.freeCards.length) {
            content = html`<div class="products">
                ${repeat(
                    this.products,
                    (product) => getProductKey(product),
                    (product) => this.#productTemplate(product),
                )}
                ${repeat(
                    this.freeCards,
                    ({ id }) => id,
                    (card) => this.#freeCardTemplate(card),
                )}
            </div>`;
        }
        return html`<section class="form-field step" ?inert=${this.running}>
            <h2>2 · Offers</h2>
            <p class="hint">A plan without an offer gets no card.</p>
            ${content}
        </section>`;
    }

    #differenceTemplate({ label, existing, planned }) {
        return html`<div class="item-difference">
            <dt>${label}</dt>
            <dd>Existing: ${formatValues(existing)}</dd>
            <dd>Planned: ${formatValues(planned)}</dd>
        </div>`;
    }

    #statusTemplate(item) {
        const { status, fragment, error, differences } = this.#statusOf(item);
        const open =
            OPENABLE.has(status) && fragment
                ? html` · <a href=${buildEditorHref(fragment)} target="_blank" aria-label="Open ${item.title}">open</a>`
                : nothing;
        const note = STATUS_NOTES[status];
        return html`<sp-table-cell class="status" data-status=${status}>
            <sp-status-light size="s" variant=${STATUS_VARIANTS[status] ?? 'neutral'}>
                ${STATUS_LABELS[status]}${open}
            </sp-status-light>
            ${note ? html`<span class="item-note">${note}</span>` : nothing}
            ${error ? html`<span class="item-error">${error}</span>` : nothing}
            ${differences?.length
                ? html`<dl class="item-differences" aria-label="Differences of the fragment at the path of ${item.title}">
                      ${differences.map((difference) => this.#differenceTemplate(difference))}
                  </dl>`
                : nothing}
            ${status === ITEM_STATUS.CONFLICT && fragment
                ? html`<a
                      href=${buildEditorHref(fragment)}
                      target="_blank"
                      aria-label="Open existing fragment for ${item.title}"
                      >Open existing fragment</a
                  >`
                : nothing}
        </sp-table-cell>`;
    }

    #itemTemplate(item) {
        return html`<sp-table-row value=${item.path} data-type=${item.type}>
            <sp-table-cell class="type">${ITEM_TYPE_LABELS[item.type]}</sp-table-cell>
            <sp-table-cell class="item-plan">${item.plan?.toUpperCase() ?? '—'}</sp-table-cell>
            <sp-table-cell class="title">
                <span class="item-title">${item.title}</span>
                <span class="item-path">${item.path}</span>
            </sp-table-cell>
            ${this.#statusTemplate(item)}
        </sp-table-row>`;
    }

    get #itemsToolbarTemplate() {
        if (!this.#copyableItems.length) return nothing;
        return html`<div class="items-toolbar">
            <span class="items-summary">${this.#summary}</span>
            <sp-button
                class="copy-links"
                variant="secondary"
                treatment="outline"
                ?disabled=${this.running}
                @click=${this.#copyAllLinks}
            >
                ${this.copied
                    ? html`<sp-icon-checkmark slot="icon"></sp-icon-checkmark>Links copied`
                    : html`<sp-icon-link slot="icon"></sp-icon-link>Copy all links`}
            </sp-button>
        </div>`;
    }

    get #itemsTemplate() {
        let content = html`<div class="empty-state">
            <sp-icon-apps size="xl"></sp-icon-apps>
            <div class="label">
                <strong>Nothing to create yet</strong><br />
                <span>Baselines, cards and collections show here once ABM cards are added.</span>
            </div>
        </div>`;
        if (this.items.length) {
            content = html`<sp-table class="item-table items">
                <sp-table-head>
                    <sp-table-head-cell class="type">Type</sp-table-head-cell>
                    <sp-table-head-cell class="item-plan">Plan</sp-table-head-cell>
                    <sp-table-head-cell class="title">Title</sp-table-head-cell>
                    <sp-table-head-cell class="status">Status</sp-table-head-cell>
                </sp-table-head>
                <sp-table-body>
                    ${repeat(
                        this.items,
                        ({ path }) => path,
                        (item) => this.#itemTemplate(item),
                    )}
                </sp-table-body>
            </sp-table>`;
        }
        return html`<section class="form-field step">
            <h2 id="items-heading" tabindex="-1">3 · What will be created</h2>
            <p class="hint">
                Existing items are reused, with baselines enabled on those that miss them, so running again only creates what is
                missing.
            </p>
            <div class="collection-label" ?inert=${this.running}>
                <sp-field-label for="collection-label">Collection label</sp-field-label>
                <sp-textfield
                    id="collection-label"
                    placeholder="e.g. Illustrator and CC Pro plans"
                    .value=${this.label}
                    @input=${(event) => (this.label = event.target.value)}
                ></sp-textfield>
            </div>
            ${this.#itemsToolbarTemplate} ${content}
            <div class="create-actions">
                <span class="visually-hidden" aria-live="polite">${this.#runProgress}</span>
                <sp-button variant="accent" ?disabled=${!this.#canCreate} @click=${this.#create}>
                    ${this.#createLabel}
                </sp-button>
            </div>
        </section>`;
    }

    render() {
        return html`<div class="page-container">
            ${this.#headerTemplate} ${this.#cardsTemplate} ${this.#offersTemplate} ${this.#itemsTemplate}
        </div>`;
    }
}

customElements.define('mas-baseline-cards', MasBaselineCards);
