import { PAGE_NAMES, SORT_COLUMNS, WCS_LANDSCAPE_PUBLISHED } from './constants.js';
import Store from './store.js';
import { isPromotionItemSelectionDirty, isPromotionOffersSelectionDirty } from './promotions/promotion-editor-utils.js';
import { debounce } from './utils.js';
import { canAccessBulkPublish, canAccessSettings, canAccessMasks, canAccessOfferMapping } from './groups.js';
import { getDefaultLocaleCode } from '../../io/www/src/fragment/locales.js';
import { isFeaturePageEnabled } from './mas-chat/features.js';

const STORE_SEARCH_HASH_KEYS = ['path', 'query', 'region'];
const STORE_SEARCH_HASH_DEFAULT = {};
const BASELINES_HASH_LINK = { hashKeyPrefix: 'baselines.', page: PAGE_NAMES.BASELINES };

// Pages that require access authorization on direct hash/URL navigation, where #getAuthorizedPage
// (programmatic nav only) never runs — mapped to the permission gate for reaching them.
const RESTRICTED_PAGE_ACCESS = {
    [PAGE_NAMES.BULK_PUBLISH]: canAccessBulkPublish,
    [PAGE_NAMES.BULK_PUBLISH_EDITOR]: canAccessBulkPublish,
    [PAGE_NAMES.SETTINGS]: canAccessSettings,
    [PAGE_NAMES.SETTINGS_EDITOR]: canAccessSettings,
    [PAGE_NAMES.MASKS]: canAccessMasks,
    [PAGE_NAMES.MASKS_EDITOR]: canAccessMasks,
    [PAGE_NAMES.OFFER_MAPPING]: canAccessOfferMapping,
};

/**
 * True when the URL hash change only adjusts search-linked params while staying on the same
 * editor page for the same record. Used to skip the discard prompt when the item picker's
 * search/filter (query/path/region) updates the hash.
 * @param {string} previousHash
 * @param {string} nextHash
 * @param {string} page editor page that must stay active
 * @param {string} idKey hash key identifying the edited record (must stay unchanged)
 * @returns {boolean}
 */
function editorHashIsSearchSync(previousHash, nextHash, page, idKey, ignorable = new Set(['query', 'path', 'region'])) {
    const toParams = (h) => new URLSearchParams(h?.startsWith('#') ? h.slice(1) : h || '');
    const prev = toParams(previousHash);
    const next = toParams(nextHash);
    if (next.get('page') !== page) return false;
    if (prev.get('page') && prev.get('page') !== page) return false;
    if (prev.get(idKey) !== next.get(idKey)) return false;
    const keys = new Set([...prev.keys(), ...next.keys()]);
    for (const key of keys) {
        if (ignorable.has(key)) continue;
        if (prev.get(key) !== next.get(key)) return false;
    }
    return true;
}

export function promoHashIsSearchSync(previousHash, nextHash) {
    return editorHashIsSearchSync(
        previousHash,
        nextHash,
        PAGE_NAMES.PROMOTIONS_EDITOR,
        'promotionId',
        new Set(['query', 'path', 'tags', 'locale', 'personalizationFilterEnabled', 'region', 'status', 'variation']),
    );
}

export function translationHashIsSearchSync(previousHash, nextHash) {
    return editorHashIsSearchSync(previousHash, nextHash, PAGE_NAMES.TRANSLATION_EDITOR, 'translationProjectId');
}

export function baselineCardsHashIsLandscapeSync(previousHash, nextHash) {
    return editorHashIsSearchSync(previousHash, nextHash, PAGE_NAMES.BASELINE_CARDS, 'page', new Set(['commerce.landscape']));
}

/**
 * Alphabetical hash order, but places `region` immediately after `locale`.
 * @param {[string, string][]} entries
 * @returns {[string, string][]}
 */
export function orderHashParamEntries(entries) {
    const sorted = [...entries].sort(([keyA], [keyB]) => keyA.localeCompare(keyB));
    const localeIndex = sorted.findIndex(([key]) => key === 'locale');
    const regionIndex = sorted.findIndex(([key]) => key === 'region');
    if (localeIndex === -1 || regionIndex === -1) {
        return sorted;
    }
    const [regionEntry] = sorted.splice(regionIndex, 1);
    const localeIndexAfter = sorted.findIndex(([key]) => key === 'locale');
    sorted.splice(localeIndexAfter + 1, 0, regionEntry);
    return sorted;
}

export class Router extends EventTarget {
    #restoredHash = null;

    #restrictedAccessRouteWatcher = () => {
        this.#resolveRestrictedAccessRoute();
    };

    constructor(location = window.location) {
        super();
        this.location = location;
        this.updateHistory = debounce(this.updateHistory.bind(this), 50);
        this.linkedStores = [];
        this.isNavigating = false;
    }

    #hashValue() {
        return this.location.hash?.startsWith('#') ? this.location.hash.slice(1) : this.location.hash || '';
    }

    updateHistory() {
        // Sort the parameters by name
        const sortedParams = new URLSearchParams();
        orderHashParamEntries(Array.from(this.currentParams.entries())).forEach(([key, value]) =>
            sortedParams.append(key, value),
        );
        const newHash = sortedParams.toString();
        if (newHash !== this.location.hash) {
            this.location.hash = newHash;
            this.dispatchEvent(new Event('change'));
        }
        this.currentParams = undefined;
    }

    translationEditorHasUnsavedChanges() {
        const inEdit = Store.translationProjects.inEdit?.get()?.get();
        if (!inEdit) return false;
        if (inEdit.hasChanges) return true;

        const savedData = {
            selectedCards: inEdit.getFieldValues('fragments'),
            selectedCollections: inEdit.getFieldValues('collections'),
            selectedPlaceholders: inEdit.getFieldValues('placeholders'),
            targetLocales: inEdit.getFieldValues('targetLocales'),
        };

        const fieldsToCompare = ['selectedCards', 'selectedCollections', 'selectedPlaceholders', 'targetLocales'];

        for (const field of fieldsToCompare) {
            const currentValues = Store.translationProjects[field].value || [];
            const savedValues = savedData[field] || [];

            if (currentValues.length !== savedValues.length) {
                return true;
            }

            const currentSet = new Set(currentValues);
            const savedSet = new Set(savedValues);

            if (currentSet.size !== savedSet.size) {
                return true;
            }

            for (const item of currentSet) {
                if (!savedSet.has(item)) {
                    return true;
                }
            }
        }
        return false;
    }

    promotionsEditorHasUnsavedChanges() {
        const inEdit = Store.promotions.inEdit?.get()?.get();
        if (!inEdit) return false;
        if (inEdit.hasChanges) return true;

        return (
            isPromotionItemSelectionDirty(
                inEdit,
                Store.promotions.selectedCards.value,
                Store.promotions.selectedCollections.value,
                Store.promotions.itemHydrateUnreachablePaths.value,
            ) || isPromotionOffersSelectionDirty(inEdit, Store.promotions.selectedOffers.value)
        );
    }

    /**
     * Gets the active editor element and its hasChanges state based on the current page
     * @returns {{ editor: Element|null, hasChanges: boolean }}
     */
    getActiveEditor() {
        const currentPage = Store.page.value;

        switch (currentPage) {
            case PAGE_NAMES.FRAGMENT_EDITOR: {
                const editor = document.querySelector('mas-fragment-editor');
                return {
                    editor,
                    hasChanges: editor && Store.editor.hasChanges,
                    shouldCheckUnsavedChanges: editor && Store.editor.hasChanges,
                };
            }
            case PAGE_NAMES.TRANSLATION_EDITOR: {
                const editor = document.querySelector('mas-translation-editor');
                const hasUnsavedChanges = this.translationEditorHasUnsavedChanges();
                return {
                    editor,
                    hasChanges: editor && hasUnsavedChanges,
                    shouldCheckUnsavedChanges: editor && !editor.isLoading && hasUnsavedChanges,
                };
            }
            case PAGE_NAMES.PROMOTIONS_EDITOR: {
                const editor = document.querySelector('mas-promotions-editor');
                const hasUnsavedChanges = this.promotionsEditorHasUnsavedChanges();
                return {
                    editor,
                    hasChanges: editor && hasUnsavedChanges,
                    shouldCheckUnsavedChanges: editor && !editor.loadingPromotion && hasUnsavedChanges,
                };
            }
            case PAGE_NAMES.BULK_PUBLISH_EDITOR: {
                const editor = document.querySelector('mas-bulk-publish-editor');
                const hasUnsavedChanges = editor && editor.hasChanges;
                return {
                    editor,
                    hasChanges: hasUnsavedChanges,
                    shouldCheckUnsavedChanges: hasUnsavedChanges,
                };
            }
            case PAGE_NAMES.BASELINE_CARDS: {
                const editor = document.querySelector('mas-baseline-cards');
                const hasUnsavedChanges = editor && editor.hasChanges;
                return {
                    editor,
                    hasChanges: hasUnsavedChanges,
                    shouldCheckUnsavedChanges: hasUnsavedChanges,
                };
            }
            case PAGE_NAMES.BULK_EDIT_EDITOR: {
                const editor = document.querySelector('mas-bulk-edit-editor');
                const hasUnsavedChanges = editor && editor.hasChanges;
                return {
                    editor,
                    hasChanges: hasUnsavedChanges,
                    shouldCheckUnsavedChanges: hasUnsavedChanges,
                };
            }
            case PAGE_NAMES.SETTINGS:
            case PAGE_NAMES.SETTINGS_EDITOR: {
                const editor = document.querySelector('mas-settings');
                const hasUnsavedChanges = editor && editor.hasUnsavedChanges;
                return {
                    editor,
                    hasChanges: hasUnsavedChanges,
                    shouldCheckUnsavedChanges: hasUnsavedChanges,
                };
            }
            default:
                return { editor: null, hasChanges: false, shouldCheckUnsavedChanges: false };
        }
    }

    #resetPromotionEditorState() {
        Store.promotions.promotionId.set(null);
        Store.promotions.inEdit.set(null);
        Store.promotions.showSelected.set(false);
        Store.promotions.selectedCards.set([]);
        Store.promotions.selectedOffers.set([]);
        Store.promotions.selectedCollections.set([]);
        Store.promotions.selectedPlaceholders.set([]);
        Store.filters.set((prev) => ({ ...prev, tags: undefined }));
    }

    #clearsPromotionContextOnNavigateTo(targetPage) {
        return ![PAGE_NAMES.PROMOTIONS_EDITOR, PAGE_NAMES.PROMOTIONS_HISTORY, PAGE_NAMES.FRAGMENT_EDITOR].includes(targetPage);
    }

    /**
     * Navigation function to change the current page
     * @param {string} value - The page to navigate to
     * @param {object} [options] - Optional state to set on navigation
     * @param {string} [options.bulkPublishProjectId] - Project ID for bulk publish editor
     * @param {string} [options.translationProjectId] - Project ID for translation editor
     * @returns {Function} A function that when called will navigate to the page
     */
    navigateToPage(value, options = {}) {
        return async () => {
            const targetPage = this.#getAuthorizedPage(value);
            if (Store.page.value === targetPage) return;

            this.isNavigating = true;
            try {
                const { editor, shouldCheckUnsavedChanges } = this.getActiveEditor();
                const confirmed = !shouldCheckUnsavedChanges || (editor ? await editor.promptDiscardChanges() : true);
                if (confirmed) {
                    Store.fragmentEditor.translatedLocales.set(null);
                    if (
                        (Store.page.value === PAGE_NAMES.FRAGMENT_EDITOR || Store.page.value === PAGE_NAMES.VERSION) &&
                        targetPage !== PAGE_NAMES.FRAGMENT_EDITOR &&
                        targetPage !== PAGE_NAMES.VERSION
                    ) {
                        Store.fragmentEditor.fragmentId.set(null);
                        Store.fragmentEditor.loading.set(false);
                        Store.version.fragmentId.set(null);
                    }
                    if (Store.page.value === PAGE_NAMES.TRANSLATION_EDITOR && targetPage !== PAGE_NAMES.TRANSLATION_EDITOR) {
                        Store.translationProjects.translationProjectId.set(null);
                        Store.translationProjects.inEdit.set(null);
                        Store.translationProjects.showSelected.set(false);
                    }
                    if (this.#clearsPromotionContextOnNavigateTo(targetPage)) {
                        this.#resetPromotionEditorState();
                    }
                    if (targetPage === PAGE_NAMES.TRANSLATIONS && Store.page.value !== PAGE_NAMES.TRANSLATIONS) {
                        Store.filters.set((prev) => ({ ...prev, locale: 'en_US' }));
                    }
                    Store.fragments.inEdit.set();
                    if (targetPage !== PAGE_NAMES.CONTENT) {
                        Store.fragments.list.data.set([]);
                        Store.search.set((prev) => ({ ...prev, query: undefined }));
                        Store.filters.set((prev) => ({ ...prev, tags: undefined, status: undefined, variation: undefined }));
                    }
                    if (
                        (Store.page.value === PAGE_NAMES.SETTINGS || Store.page.value === PAGE_NAMES.SETTINGS_EDITOR) &&
                        targetPage !== PAGE_NAMES.SETTINGS_EDITOR
                    ) {
                        Store.settings.creating.set(false);
                        Store.settings.fragmentId.set(null);
                    }
                    // Clear the product-detail arrangement code when leaving
                    // the product catalog so the hash-linked `arrangementCode`
                    // param doesn't bleed into unrelated pages (MASA,
                    // Fragments, etc.) where it's semantically meaningless.
                    if (Store.page.value === PAGE_NAMES.PRODUCT_CATALOG && targetPage !== PAGE_NAMES.PRODUCT_CATALOG) {
                        Store.productDetail.arrangementCode.set(null);
                    }
                    if (
                        (Store.page.value === PAGE_NAMES.MASKS || Store.page.value === PAGE_NAMES.MASKS_EDITOR) &&
                        targetPage !== PAGE_NAMES.MASKS_EDITOR
                    ) {
                        Store.masks.creating.set(false);
                        Store.masks.fragmentId.set(null);
                        Store.masks.editing.set(null);
                        Store.masks.editingName.set('');
                    }
                    if (targetPage === PAGE_NAMES.BULK_PUBLISH_EDITOR && options.bulkPublishProjectId !== undefined) {
                        Store.bulkPublishProjects.projectId.set(options.bulkPublishProjectId);
                    }
                    if (options.bulkEditProjectId !== undefined) {
                        Store.bulkEditProjects.projectId.set(options.bulkEditProjectId);
                    }
                    if (options.translationProjectId !== undefined) {
                        Store.translationProjects.translationProjectId.set(options.translationProjectId);
                    }
                    Store.viewMode.set('default');
                    if (
                        targetPage === PAGE_NAMES.CONTENT &&
                        (Store.page.value === PAGE_NAMES.FRAGMENT_EDITOR || Store.page.value === PAGE_NAMES.VERSION)
                    ) {
                        this.#snapContentLocaleToParentDefault();
                    }
                    Store.page.set(targetPage);
                }
            } finally {
                this.isNavigating = false;
            }
        };
    }

    /**
     * Navigate to the fragment editor
     * @param {string} fragmentId - The fragment ID to edit
     * @param {Object} options - Navigation options
     * @param {string} options.locale - Optional locale to set before navigation
     */
    async navigateToFragmentEditor(fragmentId, options = {}) {
        if (!fragmentId) {
            console.error('Fragment ID is required for navigation');
            return;
        }

        const { locale } = options;

        this.isNavigating = true;
        try {
            // Always use the full-page fragment editor, for cards and collections alike.
            if (locale && locale !== Store.filters.value.locale) {
                Store.search.set((prev) => ({ ...prev, region: locale }));
            }

            if (Store.editor.hasChanges) {
                const fragmentEditor = document.querySelector('mas-fragment-editor');
                const confirmed = fragmentEditor ? await fragmentEditor.promptDiscardChanges() : true;
                if (!confirmed) return;
            }

            Store.fragments.inEdit.set();
            Store.fragmentEditor.fragmentId.set(fragmentId);
            Store.search.set((prev) => ({ ...prev, query: undefined }));
            Store.page.set(PAGE_NAMES.FRAGMENT_EDITOR);
            Store.viewMode.set('editing');
        } finally {
            this.isNavigating = false;
        }
    }

    /**
     * Navigate to the translation editor with optional pre-fill data
     * @param {Object} options - Navigation options
     * @param {string} options.targetLocale - Optional target locale to pre-fill
     * @param {string} options.fragmentPath - Optional fragment path to pre-fill
     * @param {boolean} [options.isCollection] - When true, prefill targets the collections field
     */
    async navigateToTranslationEditor(options = {}) {
        const { targetLocale, fragmentPath, isCollection } = options;

        this.isNavigating = true;
        try {
            // Check for unsaved changes
            const { editor, shouldCheckUnsavedChanges } = this.getActiveEditor();
            const confirmed = !shouldCheckUnsavedChanges || (editor ? await editor.promptDiscardChanges() : true);

            if (!confirmed) return;

            // Clear fragment editor state
            Store.fragmentEditor.fragmentId.set(null);
            Store.fragments.inEdit.set();
            Store.viewMode.set('default');

            // Reset locale to default
            Store.search.set((prev) => ({ ...prev, region: null }));
            Store.filters.set((prev) => ({ ...prev, locale: 'en_US' }));

            // Store pre-fill data for the translation editor to consume
            if (targetLocale || fragmentPath) {
                Store.translationProjects.prefill.set({
                    targetLocale,
                    fragmentPath,
                    isCollection: Boolean(isCollection),
                });
            }

            // Set the page - the store subscription will update the URL
            Store.page.set(PAGE_NAMES.TRANSLATION_EDITOR);
        } finally {
            this.isNavigating = false;
        }
    }

    /**
     * Syncs a store with the current URL hash parameters
     * @param {ReactiveStore} store - The store to sync
     * @param {any} currentValue - The current value of the store
     * @param {boolean} isObject - Whether the store value is an object
     * @param {string[]} keysArray - The keys to sync
     * @param {any} defaultValue - The default value to use if the key is not in the hash
     * @param {{ hashKeyPrefix?: string }} [options] - hashKeyPrefix maps store key `k` to hash key `${hashKeyPrefix}k`
     * @returns {boolean} Whether the store was updated
     */
    syncStoreFromHash(store, currentValue, isObject, keysArray, defaultValue = undefined, { hashKeyPrefix = '' } = {}) {
        this.currentParams ??= new URLSearchParams(this.#hashValue());
        let newValue = isObject ? structuredClone(currentValue) : currentValue;

        for (const key of keysArray) {
            const hashKey = `${hashKeyPrefix}${key}`;
            if (this.currentParams.has(hashKey)) {
                const value = this.currentParams.get(hashKey);
                let parsedValue;
                try {
                    parsedValue = JSON.parse(value);
                } catch (e) {
                    // Not JSON, use as is
                    parsedValue = value;
                }

                if (isObject) {
                    newValue[key] = parsedValue;
                } else {
                    newValue = parsedValue;
                }
            } else {
                const defaultVal = defaultValueGetter(defaultValue)();
                if (isObject) {
                    newValue[key] = defaultVal?.[key];
                } else {
                    newValue = defaultVal;
                }
            }
        }

        if (JSON.stringify(store.value) !== JSON.stringify(newValue)) {
            store.set(newValue);
            this.dispatchEvent(new Event('change'));
        }
    }

    /**
     * Links a store to the URL hash
     * @param {ReactiveStore} store - The store to link
     * @param {string|string[]} keys - The key(s) to link
     * @param {any} defaultValue - The default value to use if the key is not in the hash
     * @param {{ hashKeyPrefix?: string, page?: string }} [options]
     *   hashKeyPrefix - maps store key `k` to hash key `${hashKeyPrefix}k`, avoiding collisions with other linked stores
     *   page - links the store only while this page is active; its hash keys are dropped when another page is shown
     */
    linkStoreToHash(store, keys, defaultValue, { hashKeyPrefix = '', page } = {}) {
        const getDefaultValue = defaultValueGetter(defaultValue);
        store.set(getDefaultValue());
        const keysArray = Array.isArray(keys) ? keys : [keys];
        const link = { store, keysArray, defaultValue, hashKeyPrefix, page };

        // Store the link configuration for later use with popstate
        this.linkedStores.push(link);

        const newValue = store.get();
        const isObject = typeof newValue === 'object' && newValue !== null;
        // Initial sync from hash to store
        if (this.#isLinkActive(link)) {
            this.syncStoreFromHash(store, newValue, isObject, keysArray, defaultValue, { hashKeyPrefix });
        }

        const self = this;
        store.subscribe((value) => {
            if (!self.#isLinkActive(link)) return;
            self.currentParams ??= new URLSearchParams(self.#hashValue());

            for (const storeKey of keysArray) {
                const key = `${hashKeyPrefix}${storeKey}`;
                const hadParamBeforeUpdate = self.currentParams.has(key);
                const storeValue = isObject ? value?.[storeKey] : value;

                if (Array.isArray(storeValue) && storeValue.length === 0) {
                    if (self.currentParams.has(key)) {
                        self.currentParams.delete(key);
                    }
                    continue;
                }

                if (storeValue === undefined || storeValue === null) {
                    if (self.currentParams.has(key)) {
                        self.currentParams.delete(key);
                    }
                    continue;
                }

                const stringValue = typeof storeValue === 'object' ? JSON.stringify(storeValue) : String(storeValue);

                if (self.currentParams.get(key) !== stringValue) {
                    self.currentParams.set(key, stringValue);
                }

                const defaultValue = getDefaultValue();
                const defaultValueToCompare = isObject ? defaultValue?.[storeKey] : defaultValue;
                const currentParamValue = self.currentParams.get(key);
                if (currentParamValue === String(defaultValueToCompare) && currentParamValue !== PAGE_NAMES.WELCOME) {
                    self.currentParams.delete(key);
                }
            }
            self.#dropInactivePageScopedParams();
            for (const [key, value] of self.currentParams.entries()) {
                if (!value || value === '') {
                    self.currentParams.delete(key);
                }
            }
            if (self.currentParams.toString() === self.#hashValue()) {
                return;
            }
            self.updateHistory();
        });
    }

    #isLinkActive({ page }, activePage = Store.page.value) {
        return !page || activePage === page;
    }

    /**
     * Uses the page in the pending hash params, not Store.page, so a hash navigation that updates
     * other linked stores before the page switch keeps the destination page's scoped params.
     */
    #dropInactivePageScopedParams() {
        const activePage = this.currentParams.get('page') ?? Store.page.value;
        for (const link of this.linkedStores) {
            if (this.#isLinkActive(link, activePage)) continue;
            for (const key of link.keysArray) this.currentParams.delete(`${link.hashKeyPrefix}${key}`);
        }
    }

    start() {
        this.currentParams = new URLSearchParams(this.#hashValue());
        const normalizedOnStart = this.#normalizeSettingsEditorRoute() || this.#normalizeMasksEditorRoute();
        this.linkStoreToHash(Store.page, 'page', PAGE_NAMES.WELCOME);
        this.linkStoreToHash(Store.search, STORE_SEARCH_HASH_KEYS, STORE_SEARCH_HASH_DEFAULT);
        this.linkStoreToHash(Store.filters, ['locale', 'tags', 'personalizationFilterEnabled', 'status', 'variation'], {
            locale: 'en_US',
            personalizationFilterEnabled: false,
        });
        this.linkStoreToHash(Store.sort, ['sortBy', 'sortDirection'], getSortDefaultValue);
        this.linkStoreToHash(Store.placeholders.search, 'search');
        this.linkStoreToHash(Store.landscape, 'commerce.landscape', WCS_LANDSCAPE_PUBLISHED);
        this.linkStoreToHash(Store.version.fragmentId, 'fragmentId');
        this.linkStoreToHash(Store.fragmentEditor.fragmentId, 'fragmentId');
        this.linkStoreToHash(Store.promotions.promotionId, 'promotionId');
        this.linkStoreToHash(Store.translationProjects.translationProjectId, 'translationProjectId');
        this.linkStoreToHash(Store.bulkPublishProjects.projectId, 'bulkPublishProjectId');
        this.linkStoreToHash(Store.bulkEditProjects.projectId, 'bulkEditProjectId');
        this.linkStoreToHash(Store.settings.fragmentId, 'fragmentId');
        this.linkStoreToHash(Store.productDetail.arrangementCode, 'arrangementCode');
        this.linkStoreToHash(Store.masks.editingName, 'maskName');
        this.linkStoreToHash(Store.baselines.search, ['query'], {}, BASELINES_HASH_LINK);
        this.linkStoreToHash(Store.baselines.filters, ['tags', 'paCodes', 'createdBy'], {}, BASELINES_HASH_LINK);
        const redirectedOnStart = this.#enforceRestrictedAccessFromParams();
        const normalizedLocaleRegionOnStart = this.#normalizeLocaleRegionFromHash();
        if (normalizedOnStart || redirectedOnStart || normalizedLocaleRegionOnStart) {
            this.updateHistory();
        }
        if (Store.search.value.query) {
            Store.page.set(PAGE_NAMES.CONTENT);
        }

        if (this.currentParams.get('page') === PAGE_NAMES.FRAGMENT_EDITOR) {
            Store.viewMode.set('editing');
            if (this.currentParams.has('query')) {
                this.currentParams.delete('query');
                Store.search.set((prev) => ({ ...prev, query: undefined }));
                this.updateHistory();
            }
        }

        this.previousHash = this.location.hash;

        window.addEventListener('hashchange', async (event) => {
            const restoringHash = this.location.hash === this.#restoredHash;
            this.#restoredHash = null;
            if (!this.isNavigating && !restoringHash) {
                const { editor, shouldCheckUnsavedChanges } = this.getActiveEditor();
                const skipDiscardForSearchHash =
                    shouldCheckUnsavedChanges &&
                    (promoHashIsSearchSync(this.previousHash, this.location.hash) ||
                        translationHashIsSearchSync(this.previousHash, this.location.hash) ||
                        baselineCardsHashIsLandscapeSync(this.previousHash, this.location.hash));

                if (shouldCheckUnsavedChanges && !skipDiscardForSearchHash) {
                    const confirmed = editor ? await editor.promptDiscardChanges() : true;
                    if (!confirmed) {
                        event.preventDefault();
                        // the hashchange of the restored hash syncs the stores back without asking again
                        this.#restoredHash = this.previousHash;
                        this.location.hash = this.previousHash;
                        return;
                    }
                }
            }

            /* fix hash when missing params(e.g: manual edit) */
            this.currentParams = new URLSearchParams(this.#hashValue());
            const currentPage = this.currentParams.get('page') || Store.page.value;
            const isContentPage = !currentPage || currentPage === PAGE_NAMES.CONTENT || currentPage === PAGE_NAMES.WELCOME;
            if (this.currentParams.has('query') && !this.currentParams.has('fragmentId') && isContentPage) {
                Store.page.set(PAGE_NAMES.CONTENT);
            }
            const page = this.currentParams.get('page');
            const isSandboxRouteWithoutPage = !page && this.currentParams.get('path') === 'sandbox';
            if (!page && Store.page.value && !isSandboxRouteWithoutPage) {
                this.currentParams.set('page', Store.page.value);
            }
            const path = this.currentParams.get('path');
            if (!path && Store.search.value.path) {
                this.currentParams.set('path', Store.search.value.path);
            }
            const normalizedSettingsRoute = this.#normalizeSettingsEditorRoute() || this.#normalizeMasksEditorRoute();
            this.#syncSearchStoreFromHashParams();
            const redirectedSettingsRoute = this.#enforceRestrictedAccessFromParams();
            if (normalizedSettingsRoute || redirectedSettingsRoute) {
                this.updateHistory();
            }

            if (page === PAGE_NAMES.FRAGMENT_EDITOR) {
                Store.viewMode.set('editing');
                if (this.currentParams.has('query')) {
                    this.currentParams.delete('query');
                    Store.search.set((prev) => ({ ...prev, query: undefined }));
                    this.updateHistory();
                }
            } else {
                Store.fragmentEditor.loading.set(false);
                Store.fragments.inEdit.set(null);
                if (Store.viewMode.value === 'editing') {
                    Store.viewMode.set('default');
                }
            }

            const normalizedLocaleRegion = this.#normalizeLocaleRegionFromHash();

            // Sync all linked stores from the current hash
            this.linkedStores.forEach((link) => {
                if (!this.#isLinkActive(link)) return;
                const { store, keysArray, defaultValue, hashKeyPrefix } = link;
                const currentValue = store.get();
                const isObject = typeof currentValue === 'object' && currentValue !== null;
                this.syncStoreFromHash(store, currentValue, isObject, keysArray, defaultValue, { hashKeyPrefix });
            });

            this.#clearRedundantRegionOverride();
            this.#snapLocaleWhenLeavingFragmentEditorForContent(this.previousHash);

            if (normalizedLocaleRegion) {
                this.updateHistory();
            }

            this.previousHash = this.location.hash;
        });

        window.addEventListener('beforeunload', (event) => {
            if (Store.editor.hasChanges && Store.page.value === PAGE_NAMES.FRAGMENT_EDITOR) {
                event.preventDefault();
                event.returnValue = '';
                return '';
            }
        });
    }

    /**
     * Legacy URLs put a regional locale (e.g. en_BE) in `locale`; move it to `region` and set catalog locale.
     * @returns {boolean} true when hash params were adjusted
     */
    #normalizeLocaleRegionFromHash() {
        const surface = this.currentParams.get('path') || Store.search.value?.path;
        const hashLocale = this.currentParams.get('locale');
        if (!surface || !hashLocale) return false;

        const catalogLocale = getDefaultLocaleCode(surface, hashLocale);
        if (!catalogLocale || catalogLocale === hashLocale) return false;

        this.currentParams.set('locale', catalogLocale);
        this.currentParams.set('region', hashLocale);
        Store.filters.set((prev) => ({ ...prev, locale: catalogLocale }));
        Store.search.set((prev) => ({ ...prev, region: hashLocale }));
        return true;
    }

    #clearRedundantRegionOverride() {
        const region = Store.search.value.region;
        if (!region) return;
        const surface = Store.surface();
        const catalogLocale =
            (surface && getDefaultLocaleCode(surface, Store.filters.value.locale)) || Store.filters.value.locale;
        if (region !== catalogLocale && region !== Store.filters.value.locale) return;
        Store.search.set((prev) => ({ ...prev, region: null }));
        this.currentParams?.delete('region');
    }

    #snapContentLocaleToParentDefault() {
        const surface = Store.surface();
        if (!surface) return;
        Store.removeRegionOverride();
        const current = Store.filters.value.locale;
        const parent = getDefaultLocaleCode(surface, current);
        if (!parent || parent === current) return;
        Store.filters.set((prev) => ({ ...prev, locale: parent }));
    }

    #snapLocaleWhenLeavingFragmentEditorForContent(previousHash) {
        const raw = previousHash?.startsWith('#') ? previousHash.slice(1) : previousHash || '';
        const prev = new URLSearchParams(raw);
        const prevPage = prev.get('page');
        const wasEditor = prevPage === PAGE_NAMES.FRAGMENT_EDITOR || prevPage === PAGE_NAMES.VERSION;
        if (!wasEditor) return;
        if (Store.page.value !== PAGE_NAMES.CONTENT) return;
        this.#snapContentLocaleToParentDefault();
    }

    #isSettingsPage(page) {
        return page === PAGE_NAMES.SETTINGS || page === PAGE_NAMES.SETTINGS_EDITOR;
    }

    #isMasksPage(page) {
        return page === PAGE_NAMES.MASKS || page === PAGE_NAMES.MASKS_EDITOR;
    }

    #isOfferMappingPage(page) {
        return page === PAGE_NAMES.OFFER_MAPPING;
    }

    #isBulkPublishPage(page) {
        return page === PAGE_NAMES.BULK_PUBLISH || page === PAGE_NAMES.BULK_PUBLISH_EDITOR;
    }

    #syncSearchStoreFromHashParams() {
        const currentValue = Store.search.get();
        this.syncStoreFromHash(Store.search, currentValue, true, STORE_SEARCH_HASH_KEYS, STORE_SEARCH_HASH_DEFAULT);
    }

    #getAuthorizedPage(page) {
        if (!isFeaturePageEnabled(page)) return PAGE_NAMES.WELCOME;
        if (this.#isBulkPublishPage(page)) {
            if (!Store.users.getMeta('loaded')) return page;
            return canAccessBulkPublish(Store.surface()) ? page : PAGE_NAMES.WELCOME;
        }
        if (this.#isSettingsPage(page)) {
            if (!Store.users.getMeta('loaded')) return page;
            if (canAccessSettings(Store.surface())) return page;
            Store.settings.creating.set(false);
            Store.settings.fragmentId.set(null);
            return PAGE_NAMES.WELCOME;
        }
        if (this.#isMasksPage(page)) {
            if (!Store.users.getMeta('loaded')) return page;
            if (canAccessMasks(Store.surface())) return page;
            Store.masks.creating.set(false);
            Store.masks.fragmentId.set(null);
            return PAGE_NAMES.WELCOME;
        }
        if (this.#isOfferMappingPage(page)) {
            if (!Store.users.getMeta('loaded')) return page;
            if (canAccessOfferMapping(Store.surface())) return page;
            return PAGE_NAMES.WELCOME;
        }
        return page;
    }

    #normalizeSettingsEditorRoute() {
        if (this.currentParams.get('page') !== PAGE_NAMES.SETTINGS_EDITOR) return false;
        if (this.currentParams.get('fragmentId')) return false;
        if (Store.settings.creating.get()) return false;
        this.currentParams.set('page', PAGE_NAMES.SETTINGS);
        return true;
    }

    #normalizeMasksEditorRoute() {
        if (this.currentParams.get('page') !== PAGE_NAMES.MASKS_EDITOR) return false;
        if (this.currentParams.get('maskName')) return false;
        if (Store.masks.creating.get()) return false;
        this.currentParams.set('page', PAGE_NAMES.MASKS);
        return true;
    }

    #enforceRestrictedAccessFromParams() {
        if (!isFeaturePageEnabled(this.currentParams.get('page'))) {
            this.currentParams.set('page', PAGE_NAMES.WELCOME);
            this.currentParams.delete('arrangementCode');
            Store.page.set(PAGE_NAMES.WELCOME);
            return true;
        }
        const canAccess = RESTRICTED_PAGE_ACCESS[this.currentParams.get('page')];
        if (!canAccess) return false;
        if (!Store.users.getMeta('loaded')) {
            this.#startWatchingRestrictedAccessRoute();
            return false;
        }
        this.#stopWatchingRestrictedAccessRoute();
        if (canAccess(Store.surface())) return false;
        if (this.#isBulkPublishPage(this.currentParams.get('page'))) {
            this.currentParams.delete('bulkPublishProjectId');
            Store.bulkPublishProjects.projectId.set(null);
        }
        this.currentParams.set('page', PAGE_NAMES.WELCOME);
        this.currentParams.delete('fragmentId');
        Store.page.set(PAGE_NAMES.WELCOME);
        // Clear any in-progress editor state for the restricted pages (harmless when not on that page).
        Store.settings.creating.set(false);
        Store.settings.fragmentId.set(null);
        Store.masks.creating.set(false);
        Store.masks.fragmentId.set(null);
        return true;
    }

    #startWatchingRestrictedAccessRoute() {
        Store.profile.subscribe(this.#restrictedAccessRouteWatcher);
        Store.users.subscribe(this.#restrictedAccessRouteWatcher);
    }

    #stopWatchingRestrictedAccessRoute() {
        Store.profile.unsubscribe(this.#restrictedAccessRouteWatcher);
        Store.users.unsubscribe(this.#restrictedAccessRouteWatcher);
    }

    #resolveRestrictedAccessRoute() {
        this.currentParams ??= new URLSearchParams(this.#hashValue());
        if (!RESTRICTED_PAGE_ACCESS[this.currentParams.get('page')]) {
            this.#stopWatchingRestrictedAccessRoute();
            return false;
        }
        const redirected = this.#enforceRestrictedAccessFromParams();
        if (redirected) {
            this.updateHistory();
        }
        return redirected;
    }
}

export default new Router();

// Default value handling

function defaultValueGetter(defaultValue) {
    if (!defaultValue) return () => undefined;
    if (typeof defaultValue === 'function') return defaultValue;
    return () => defaultValue;
}

function getSortDefaultValue() {
    const page = Store.page.get();
    const defaultSortBy = SORT_COLUMNS[page]?.[0];
    return { sortBy: defaultSortBy, sortDirection: 'asc' };
}
