import {
    PAGE_NAMES,
    SORT_COLUMNS,
    WCS_LANDSCAPE_DRAFT,
    WCS_LANDSCAPE_PUBLISHED,
    FRAGMENT_STATUS_OPTIONS,
} from './constants.js';
import { ReactiveStore } from './reactivity/reactive-store.js';
import { EditorContextStore } from './reactivity/editor-context-store.js';
import { SettingsStore } from './settings/settings-store.js';
import { OfferMappingStore } from './offer-mapping/offer-mapping-store.js';
import { MasksStore } from './masks/masks-store.js';
import { VARIATION_FILTER, VARIATION_FILTER_OPTIONS } from './fragments/variation-filter.js';

let editorContextInstance = null;

// Store definition with default values - no URL parsing here
const RENDER_MODE_COOKIE = 'mas-render-mode';
// A cookie without an expiry lasts for the browser session and is shared by all its tabs (sessionStorage is per tab).
const savedRenderMode = () =>
    document.cookie
        .split('; ')
        .find((cookie) => cookie.startsWith(`${RENDER_MODE_COOKIE}=`))
        ?.split('=')[1];
export const saveRenderMode = (mode) => {
    document.cookie = `${RENDER_MODE_COOKIE}=${mode}; path=/; SameSite=Lax`;
};

const Store = {
    fragments: {
        list: {
            loading: new ReactiveStore(true),
            firstPageLoaded: new ReactiveStore(false),
            data: new ReactiveStore([]),
            hasMore: new ReactiveStore(false),
        },
        recentlyUpdated: {
            loading: new ReactiveStore(true),
            data: new ReactiveStore([]),
            limit: new ReactiveStore(6),
        },
        inEdit: new ReactiveStore(null),
        expandedId: new ReactiveStore(null), // Fragment ID to auto-expand in variations table
        highlightedVariationId: new ReactiveStore(null), // Variation ID to highlight after UUID variation search
        variationSearchTab: new ReactiveStore(null), // 'locale' | 'promotion' | 'grouped' tab to open in variations panel
    },
    fragmentEditor: {
        fragmentId: new ReactiveStore(null),
        translatedLocales: new ReactiveStore(null), // Array of locale codes like ['en_US', 'fr_FR'] or null
        loading: new ReactiveStore(false),
        get editorContext() {
            if (!editorContextInstance) {
                editorContextInstance = new EditorContextStore(null);
            }
            return editorContextInstance;
        },
        itemsSelection: {
            groupedVariationsByParent: new ReactiveStore(new Map()),
            groupedVariationsData: new ReactiveStore(new Map()),
            offerDataCache: new Map(),
            cardsByPaths: new ReactiveStore(new Map()),
        },
    },
    operation: new ReactiveStore(),
    editor: {
        referencedFragmentStoresHaveChanges: new ReactiveStore(false),
        resetChanges() {
            const fragmentData = Store.fragments.inEdit.get()?.get();
            if (fragmentData) {
                fragmentData.hasChanges = false;
            }
            Store.editor.referencedFragmentStoresHaveChanges.set(false);
        },
        get hasChanges() {
            return (
                Store.fragments.inEdit.get()?.get()?.hasChanges ||
                Store.editor.referencedFragmentStoresHaveChanges.get() ||
                false
            );
        },
    },
    folders: {
        loaded: new ReactiveStore(false),
        data: new ReactiveStore([]),
    },
    search: new ReactiveStore({}),
    filters: new ReactiveStore({ locale: 'en_US', personalizationFilterEnabled: false }, filtersValidator),
    sort: new ReactiveStore({}),
    renderMode: new ReactiveStore(savedRenderMode() || 'table'),
    viewMode: new ReactiveStore('default'),
    selecting: new ReactiveStore(false),
    selection: new ReactiveStore([]),
    page: new ReactiveStore(PAGE_NAMES.WELCOME, pageValidator),
    landscape: new ReactiveStore(WCS_LANDSCAPE_PUBLISHED, landscapeValidator),
    productCatalog: {
        search: new ReactiveStore(''),
    },
    placeholders: {
        search: new ReactiveStore(''),
        list: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(true),
        },
        index: new ReactiveStore(null),
        selection: new ReactiveStore([]),
        editing: new ReactiveStore(null),
        addons: {
            loading: new ReactiveStore(false),
            data: new ReactiveStore([{ value: 'disabled', itemText: 'disabled' }]),
        },
        previewByLocale: new ReactiveStore({}),
    },
    settings: new SettingsStore(),
    offerMapping: new OfferMappingStore(),
    masks: new MasksStore(),
    profile: new ReactiveStore({}),
    createdByUsers: new ReactiveStore([]),
    users: new ReactiveStore([]),
    confirmDialogOptions: new ReactiveStore(null),
    showCloneDialog: new ReactiveStore(false),
    preview: new ReactiveStore(null, previewValidator),
    productDetail: {
        arrangementCode: new ReactiveStore(null),
    },
    version: {
        fragmentId: new ReactiveStore(null),
    },
    promotions: {
        list: {
            loading: new ReactiveStore(true),
            data: new ReactiveStore([]),
            filter: new ReactiveStore('active'),
            // Kept independent of `filter` so switching status filters never clears a typed search term.
            search: new ReactiveStore(''),
            filterOptions: new ReactiveStore([
                { value: 'all', label: 'All' },
                { value: 'draft', label: 'Draft' },
                { value: 'active', label: 'Active' },
                { value: 'scheduled', label: 'Scheduled' },
                { value: 'expired', label: 'Expired' },
                { value: 'archived', label: 'Archived' },
            ]),
        },
        inEdit: new ReactiveStore(null),
        promotionId: new ReactiveStore(null),

        // Local search/filters for the editor's item picker, kept off the router
        // hash so the picker never dirties the URL.
        search: new ReactiveStore({}),
        filters: new ReactiveStore({ locale: 'en_US' }, filtersValidator),

        allCards: new ReactiveStore([]),
        cardsByPaths: new ReactiveStore(new Map()),
        displayCards: new ReactiveStore([]),
        selectedCards: new ReactiveStore([]),
        selectedOffers: new ReactiveStore([]),
        // Raw WCS offer objects keyed by OSI, shared with cards/variations enrichment (see loadOfferData).
        offerDataCache: new Map(),
        // Offers-table display records ({ path, id, offerData, tags, fields, getTagTitle }) keyed by offer selector id.
        // Kept separate from offerDataCache so the two shapes never collide under the same OSI key.
        offerRecordsCache: new Map(),
        // Bumped whenever offerRecordsCache is (re)hydrated; offer-derived UI subscribes to
        // this so it can refresh once records land, since the cache itself is a plain Map.
        offerRecordsHydrated: new ReactiveStore(0),
        groupedVariationsByParent: new ReactiveStore(new Map()),
        groupedVariationsData: new ReactiveStore(new Map()),

        allCollections: new ReactiveStore([]),
        collectionsByPaths: new ReactiveStore(new Map()),
        displayCollections: new ReactiveStore([]),
        selectedCollections: new ReactiveStore([]),

        allPlaceholders: new ReactiveStore([]),
        placeholdersByPaths: new ReactiveStore(new Map()),
        displayPlaceholders: new ReactiveStore([]),
        selectedPlaceholders: new ReactiveStore([]),

        showSelected: new ReactiveStore(false),
        itemHydrateUnreachablePaths: new ReactiveStore([]),
        // for "Select items" modal from Promotion editor
        itemPickerSurface: new ReactiveStore(null),
    },
    localeOrRegion: function () {
        return Store.search.value.region || Store.filters.value.locale || 'en_US';
    },
    previewDictionary: function (locale = Store.localeOrRegion()) {
        return Store.placeholders.previewByLocale.value[locale];
    },
    /** True when the given locale has a loaded dictionary with at least one entry (empty `{}` is not ready). */
    previewDictionaryReady: function (locale = Store.localeOrRegion()) {
        const d = Store.previewDictionary(locale);
        return d != null && Object.keys(d).length > 0;
    },
    removeRegionOverride: function () {
        if (Store.search.value.region) {
            Store.search.set((prev) => ({ ...prev, region: null }));
        }
    },
    surface: function () {
        return Store.search.value.path;
    },
    translationProjects: {
        list: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(true),
        },
        inEdit: new ReactiveStore(null),
        translationProjectId: new ReactiveStore(null),
        prefill: new ReactiveStore(null),

        // Local search/filters for the editor's item picker, kept off the router
        // hash so the picker never dirties the URL.
        search: new ReactiveStore({}),
        filters: new ReactiveStore({ locale: 'en_US' }, filtersValidator),

        allCards: new ReactiveStore([]),
        cardsByPaths: new ReactiveStore(new Map()),
        displayCards: new ReactiveStore([]),
        selectedCards: new ReactiveStore([]),
        baselinesList: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(true),
        },
        allBaselines: new ReactiveStore([]),
        displayBaselines: new ReactiveStore([]),
        offerDataCache: new Map(),
        groupedVariationsByParent: new ReactiveStore(new Map()), // should not be modified directly, use setCardVariationsByPaths to modify
        groupedVariationsData: new ReactiveStore(new Map()),

        allCollections: new ReactiveStore([]),
        collectionsByPaths: new ReactiveStore(new Map()),
        displayCollections: new ReactiveStore([]),
        selectedCollections: new ReactiveStore([]),

        allPlaceholders: new ReactiveStore([]),
        placeholdersByPaths: new ReactiveStore(new Map()),
        displayPlaceholders: new ReactiveStore([]),
        selectedPlaceholders: new ReactiveStore([]),

        targetLocales: new ReactiveStore([]),
        showSelected: new ReactiveStore(false),
        projectType: new ReactiveStore(null),
    },
    baselines: {
        list: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(true),
        },
        search: new ReactiveStore({}),
        filters: new ReactiveStore({}),
        allBaselines: new ReactiveStore([]),
        displayBaselines: new ReactiveStore([]),
        creating: new ReactiveStore(false),
    },
    bulkEditProjects: {
        list: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(true),
        },
        inEdit: new ReactiveStore(null),
        projectId: new ReactiveStore(null),
    },
    bulkPublishProjects: {
        list: {
            data: new ReactiveStore([]),
            loading: new ReactiveStore(false),
        },
        inEdit: new ReactiveStore(null),
        projectId: new ReactiveStore(null),
        publishing: new ReactiveStore({}),
        // Local search/filters for the add-items picker, kept off the router hash
        // so the picker never dirties the URL.
        search: new ReactiveStore({}),
        filters: new ReactiveStore({ locale: 'en_US' }, filtersValidator),
        allCards: new ReactiveStore([]),
        cardsByPaths: new ReactiveStore(new Map()),
        displayCards: new ReactiveStore([]),
        selectedCards: new ReactiveStore([]),
        offerDataCache: new Map(),
        groupedVariationsByParent: new ReactiveStore(new Map()),
        groupedVariationsData: new ReactiveStore(new Map()),
        allCollections: new ReactiveStore([]),
        collectionsByPaths: new ReactiveStore(new Map()),
        displayCollections: new ReactiveStore([]),
        selectedCollections: new ReactiveStore([]),
        allPlaceholders: new ReactiveStore([]),
        placeholdersByPaths: new ReactiveStore(new Map()),
        displayPlaceholders: new ReactiveStore([]),
        selectedPlaceholders: new ReactiveStore([]),
        targetLocales: new ReactiveStore([]),
        showSelected: new ReactiveStore(false),
        projectType: new ReactiveStore(null),
    },
    compareChart: {
        // Local search/filters for the editor's item picker, kept off the router
        // hash so the picker never dirties the URL.
        search: new ReactiveStore({}),
        filters: new ReactiveStore({ locale: 'en_US' }, filtersValidator),
        inEdit: new ReactiveStore(null),
        allCards: new ReactiveStore([]),
        cardsByPaths: new ReactiveStore(new Map()),
        displayCards: new ReactiveStore([]),
        selectedCards: new ReactiveStore([]),
        offerDataCache: new Map(),
        groupedVariationsByParent: new ReactiveStore(new Map()),
        groupedVariationsData: new ReactiveStore(new Map()),
        allCollections: new ReactiveStore([]),
        collectionsByPaths: new ReactiveStore(new Map()),
        displayCollections: new ReactiveStore([]),
        selectedCollections: new ReactiveStore([]),
        allPlaceholders: new ReactiveStore([]),
        placeholdersByPaths: new ReactiveStore(new Map()),
        displayPlaceholders: new ReactiveStore([]),
        selectedPlaceholders: new ReactiveStore([]),
        showSelected: new ReactiveStore(false),
    },
    // Local search/filters for merch-card-collection-editor's "Selected fragments" cards picker,
    // kept off the router hash so the picker never dirties the URL.
    collectionCards: {
        search: new ReactiveStore({}),
        filters: new ReactiveStore({ locale: 'en_US' }, filtersValidator),
        inEdit: new ReactiveStore(null),
        allCards: new ReactiveStore([]),
        cardsByPaths: new ReactiveStore(new Map()),
        displayCards: new ReactiveStore([]),
        selectedCards: new ReactiveStore([]),
        offerDataCache: new Map(),
        groupedVariationsByParent: new ReactiveStore(new Map()),
        groupedVariationsData: new ReactiveStore(new Map()),
        allCollections: new ReactiveStore([]),
        collectionsByPaths: new ReactiveStore(new Map()),
        displayCollections: new ReactiveStore([]),
        selectedCollections: new ReactiveStore([]),
        allPlaceholders: new ReactiveStore([]),
        placeholdersByPaths: new ReactiveStore(new Map()),
        displayPlaceholders: new ReactiveStore([]),
        selectedPlaceholders: new ReactiveStore([]),
        showSelected: new ReactiveStore(false),
    },
};

// #region Validators

/**
 * @param {object} value
 * @returns {object}
 */
function filtersValidator(value) {
    if (!value) return { locale: 'en_US', tags: undefined, personalizationFilterEnabled: false };
    if (!value.locale) value.locale = 'en_US';

    const rawPzn = value.personalizationFilterEnabled;
    value.personalizationFilterEnabled =
        rawPzn === true || rawPzn === 'true' || (typeof rawPzn === 'string' && rawPzn.toLowerCase() === 'true');

    // Ensure tags is always a string
    if (!value.tags) {
        value.tags = undefined;
    } else if (Array.isArray(value.tags)) {
        value.tags = value.tags.join(',');
    } else if (typeof value.tags !== 'string') {
        value.tags = String(value.tags);
    }

    // Ensure status is always a comma-joined, uppercase, validated string
    const validStatuses = new Set(FRAGMENT_STATUS_OPTIONS.map((option) => option.id));
    const rawStatus = value.status;
    if (!rawStatus) {
        value.status = undefined;
    } else {
        const list = Array.isArray(rawStatus) ? rawStatus : String(rawStatus).split(',');
        const cleaned = list.map((entry) => String(entry).trim().toUpperCase()).filter((entry) => validStatuses.has(entry));
        value.status = cleaned.length > 0 ? cleaned.join(',') : undefined;
    }

    const variations = value.variation?.split(',') ?? [];
    value.variation = variations.includes(VARIATION_FILTER.NONE)
        ? VARIATION_FILTER.NONE
        : VARIATION_FILTER_OPTIONS.filter((option) => variations.includes(option.id))
              .map((option) => option.id)
              .join(',') || undefined;
    return value;
}

/**
 * @param {string} value
 * @returns {string}
 */
function pageValidator(value) {
    const validPages = [
        PAGE_NAMES.WELCOME,
        PAGE_NAMES.CONTENT,
        PAGE_NAMES.PLACEHOLDERS,
        PAGE_NAMES.SETTINGS,
        PAGE_NAMES.SETTINGS_EDITOR,
        PAGE_NAMES.VERSION,
        PAGE_NAMES.FRAGMENT_EDITOR,
        PAGE_NAMES.PROMOTIONS,
        PAGE_NAMES.PROMOTIONS_EDITOR,
        PAGE_NAMES.PROMOTIONS_HISTORY,
        PAGE_NAMES.TRANSLATIONS,
        PAGE_NAMES.TRANSLATION_EDITOR,
        PAGE_NAMES.AI_ASSISTANT,
        PAGE_NAMES.PRODUCT_CATALOG,
        PAGE_NAMES.PRODUCT_DETAIL,
        PAGE_NAMES.BULK_PUBLISH,
        PAGE_NAMES.BULK_PUBLISH_EDITOR,
        PAGE_NAMES.BULK_EDIT,
        PAGE_NAMES.BULK_EDIT_EDITOR,
        PAGE_NAMES.ADVANCED_TOOLS,
        PAGE_NAMES.MASKS,
        PAGE_NAMES.MASKS_EDITOR,
        PAGE_NAMES.OFFER_MAPPING,
        PAGE_NAMES.BASELINES,
        PAGE_NAMES.USAGE_ANALYTICS,
        PAGE_NAMES.BASELINE_CARDS,
    ];
    return validPages.includes(value) ? value : PAGE_NAMES.WELCOME;
}

/**
 * @param {string} value
 * @returns {string}
 */
function landscapeValidator(value) {
    return [WCS_LANDSCAPE_DRAFT, WCS_LANDSCAPE_PUBLISHED].includes(value) ? value : WCS_LANDSCAPE_PUBLISHED;
}

function sortValidator(value) {
    const page = Store.page.get();
    const defaultSortBy = SORT_COLUMNS[page]?.[0];
    if (!value) return { sortBy: defaultSortBy, sortDirection: 'asc' };
    const result = { ...value };
    if (!result.sortBy) result.sortBy = defaultSortBy;
    else {
        const isValidField = (SORT_COLUMNS[page] || []).includes(result.sortBy);
        if (!isValidField) result.sortBy = defaultSortBy;
    }
    if (result.sortDirection !== 'asc' && result.sortDirection !== 'desc') result.sortDirection = 'asc';
    return result;
}
// This validator accesses the store object, so it can't be passed in the
// ReactiveStore contructor - it gets registered separately
Store.sort.registerValidator(sortValidator);

function previewValidator(value) {
    const defaultPosition = { top: 0, right: undefined, bottom: undefined, left: 0 };
    if (!value || typeof value !== 'object') return { id: null, position: defaultPosition };
    if (!value.position) return { ...value, position: defaultPosition };
    value.position = { ...defaultPosition, ...value.position };
    return value;
}

// #endregion

/**
 * Toggle selection of a fragment
 */
export function toggleSelection(id) {
    const selection = Store.selection.get();
    if (selection.includes(id)) Store.selection.set(selection.filter((selectedId) => selectedId !== id));
    else Store.selection.set([...selection, id]);
}

export default Store;

// Reset sort on page change
Store.page.subscribe((value) => {
    Store.sort.set({ sortBy: SORT_COLUMNS[value]?.[0], sortDirection: 'asc' });
});

Store.placeholders.previewByLocale.subscribe(() => {
    if (Store.page.value === PAGE_NAMES.CONTENT) {
        for (const fragmentStore of Store.fragments.list.data.value) {
            fragmentStore.resolvePreviewFragment();
        }
    }
    if (Store.page.value === PAGE_NAMES.WELCOME) {
        for (const fragmentStore of Store.fragments.recentlyUpdated.data.value) {
            fragmentStore.resolvePreviewFragment();
        }
    }
    if (Store.page.value === PAGE_NAMES.FRAGMENT_EDITOR) {
        const fragmentStore = Store.fragments.inEdit.get();
        if (fragmentStore) {
            fragmentStore.resolvePreviewFragment();
        }
    }
});

Store.filters.subscribe(() => {
    const regionLocale = Store.search.value.region;
    if (!regionLocale) return;
    const currentLocale = Store.filters.value.locale;
    const main = currentLocale.split('_')[0];
    const region = regionLocale.split('_')[0];
    if (region !== main) {
        // If region language doesn't match filter language, reset filter language
        Store.search.set((prev) => ({
            ...prev,
            region: undefined,
        }));
    }
});
