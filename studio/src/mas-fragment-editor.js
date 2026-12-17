import { LitElement, html, css, nothing } from 'lit';
import { Fragment } from './aem/fragment.js';
import { DEFAULT_MARKET_SEGMENT, parseBaselinePath } from './baselines/baseline-model.js';
import generateFragmentStore, { createPreviewDataWithParent } from './reactivity/source-fragment-store.js';
import { prepopulateFragmentCache } from './mas-repository.js';
import Store from './store.js';
import { canEditPromotions, canManagePromotions } from './groups.js';
import ReactiveController from './reactivity/reactive-controller.js';
import StoreController from './reactivity/store-controller.js';
import {
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    MAS_PRODUCT_CODE_PREFIX,
    ODIN_PREVIEW_ORIGIN,
    PAGE_NAMES,
    PROMOTION_MODEL_ID,
    TAG_PROMOTION_PREFIX,
} from './constants.js';
import router from './router.js';
import './references/mas-related-artifacts.js';
import './references/mas-related-pages.js';
import './references/mas-delete-impact.js';
import { canFetchFragmentUsage } from './references/usage-repository.js';
import { getReferencesCacheGeneration, REFERENCES_CACHE_TTL_MS } from './references/references-repository.js';
import { migrateLegacyVariant, normalizeVariantName, VARIANTS } from './editors/variant-picker.js';
import { isGeoTag, getPromoVariationPersonalizationTagLabels } from './editors/variation-utils.js';
import {
    extractLocaleFromPath,
    extractSurfaceFromPath,
    formatAuthorPath,
    generateLinkToUse,
    getFragmentMapping,
    getFragmentPartsToUse,
    getService,
    hasNonEmptyCompareChart,
    replaceLocaleInPath,
    showToast,
    createKeyedAsyncLoader,
    MODEL_WEB_COMPONENT_MAPPING,
} from './utils.js';
import { getSpectrumVersion } from './constants/icon-library.js';
import {
    getPromotionTagFromFragment,
    getPromoNameFromTag,
    buildPromoVariationPathForTag,
    getPromoNameFromPromoVariationPath,
    isPromoVariationPath,
} from './promotions/promotion-model.js';
import { splitPromotionTagsFieldValues } from './promotions/promotion-editor-utils.js';
import { applySearchSurfaceFromPath } from './common/utils/render-utils.js';
import { buildEditorHref } from './common/utils/editor-link.js';
import * as promotionsRepository from './promotions/promotions-repository.js';
import { normalizeTagId } from './aem/tag-id-utils.js';
import { countdownNotice, hasCountdownSentinel, nextCountdownBoundary } from './promotions/countdown-preview.js';
import { pushItemsSelectionStore, popItemsSelectionStore } from './common/items-selection-store.js';
import './mas-variation-dialog.js';
import './mas-related-variations.js';
import { getCountryName, getDefaultLocaleCode, getLocaleByCode } from '../../io/www/src/fragment/locales.js';
import { normalizePznTagToLocaleCode } from './editors/variation-utils.js';
import Events from './events.js';
import { branch2Icon } from './icons.js';

const LOCALE_VARIATION_DEPRECATION_MESSAGE =
    'Local variations are deprecated in favour of Grouped Variation. Locale variation will show up as usual until they are migrated. If you can, migrate this variation to become a Grouped variation';

// Preview locale codes from the fragment's pznTags — country tags map to the surface locale so
// they stay in sync with the grouped-preview selector (shared normalizer, see variation-utils).
export function getGroupedPreviewLocaleCodes(fragment) {
    const surface = Store.surface();
    const preferredLang = getLocaleByCode(Store.localeOrRegion())?.lang;
    const tags = fragment?.getFieldValues('pznTags') || [];
    return [...new Set(tags.map((tag) => normalizePznTagToLocaleCode(tag, surface, preferredLang)).filter(Boolean))];
}

/**
 * Sets {@link Store.search.region} and grouped preview locale
 * @param {import('./aem/fragment.js').Fragment} fragment
 * @param {string} parentLocale locale of the parent (catalog) fragment
 * @returns {boolean} true when region or preview override changed
 */
export function syncGroupedPreviewLocale(fragment, parentLocale) {
    if (!fragment?.path || !Fragment.isGroupedVariationPath(fragment.path) || !parentLocale) return null;

    const codes = getGroupedPreviewLocaleCodes(fragment);
    if (!codes.length) return null;

    // Grouped-preview locale is ephemeral UI state and MUST NOT be written to Store.search.region —
    // that is URL-hash-synced and would trigger a regional-variation load. Apply it only to the
    // editor's previewLocaleOverride, matching the selector's default derivation in merch-card-editor.
    const globalLocale = Store.localeOrRegion();
    const previewLocale = codes.includes(globalLocale) ? globalLocale : codes[0];

    const editor = document.querySelector('merch-card-editor');
    if (editor && editor.previewLocaleOverride !== previewLocale) {
        editor.previewLocaleOverride = previewLocale;
        return previewLocale;
    }
    return null;
}

export function snapFilterToPathDefault(fragmentPath) {
    const pathLocale = extractLocaleFromPath(fragmentPath);
    if (!pathLocale) return false;
    const surface = extractSurfaceFromPath(fragmentPath) || Store.surface();
    if (!surface) return false;
    const pathCatalog = getDefaultLocaleCode(surface, pathLocale);
    const filterLocale = Store.filters.value?.locale;
    if (!pathCatalog || !filterLocale) return false;
    const filterCatalog = getDefaultLocaleCode(surface, filterLocale);
    if (!filterCatalog) return false;
    if (pathCatalog === filterCatalog) {
        if (pathLocale === pathCatalog) return false;
        const needsFilterUpdate = filterLocale !== pathCatalog;
        const needsRegionUpdate = Store.search.value.region !== pathLocale;
        if (!needsFilterUpdate && !needsRegionUpdate) return false;
        Store.filters.set((prev) => ({ ...prev, locale: pathCatalog }));
        Store.search.set((prev) => ({ ...prev, region: pathLocale }));
        return true;
    }
    Store.search.set((prev) => ({ ...prev, region: null }));
    Store.filters.set((prev) => ({ ...prev, locale: pathCatalog }));
    return true;
}

function getWhatsIncludedDividerColorFromMarkup(fragment) {
    if (!fragment) return '';
    const html = fragment.getFieldValue('whatsIncluded', 0) || '';
    if (!html.trim()) return '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.querySelector('merch-whats-included')?.getAttribute('whats-included-divider-color')?.trim() || '';
}

export default class MasFragmentEditor extends LitElement {
    static styles = css`
        mas-fragment-editor {
            display: block;
            width: 100%;
            height: 100%;
            min-height: 0;
        }

        #fragment-editor {
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            width: 100%;
            height: 100%;
            min-height: 0;
            padding: 32px;
            max-width: 100%;
            margin: 0 auto;
            background: var(--spectrum-global-color-gray-75);
        }

        #fragment-editor.compare-chart-editor {
            padding: 0;
        }

        sp-underlay + sp-dialog {
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 2000;
            max-width: 500px;
        }

        sp-dialog.delete-impact-dialog[size='l'] {
            --mod-dialog-confirm-large-width: 1100px;
            max-width: 90vw;
        }

        #breadcrumbs {
            margin-bottom: 32px;
        }

        sp-breadcrumbs {
            margin-bottom: 0;
        }

        sp-breadcrumb-item {
            cursor: pointer;
            color: var(--spectrum-global-color-gray-800);
            font-size: 14px;
        }

        sp-breadcrumb-item:hover {
            color: var(--spectrum-global-color-blue-600);
        }

        #editor-content {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 32px;
            flex: 1;
            min-height: 0;
            width: 100%;
            padding-bottom: 48px;
        }

        #editor-content.compare-chart-content {
            display: flex;
            flex: 1 1 auto;
            gap: 0;
            padding-bottom: 0;
            overflow: hidden;
        }

        #editor-content.full-width-content {
            grid-template-columns: 1fr;
        }

        #editor-content.full-width-content #form-column {
            padding-right: 0;
        }

        #form-column {
            padding-right: 16px;
        }

        #form-column.compare-chart-column {
            display: flex;
            flex-direction: column;
            flex: 1 1 auto;
            min-width: 0;
            min-height: 0;
            padding-right: 0;
            overflow: hidden;
        }

        #preview-column {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 16px;
        }

        @media (max-width: 1200px) {
            #editor-content:not(.compare-chart-content) {
                grid-template-columns: 1fr;
                overflow: auto;
            }

            #preview-column {
                position: relative;
                max-height: none;
            }
        }

        @media (min-width: 1201px) {
            #editor-content:not(.compare-chart-content):not(.full-width-content) {
                grid-template-rows: minmax(0, 1fr);
                margin-block: -32px;
                padding-bottom: 0;
            }

            #editor-content:not(.compare-chart-content):not(.full-width-content) > #form-column,
            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column {
                min-height: 0;
                overflow-y: auto;
                padding-block: 32px;
                box-sizing: border-box;
            }

            #editor-content:not(.compare-chart-content):not(.full-width-content) > #form-column {
                padding-left: 8px;
                margin-left: -8px;
            }

            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column > * {
                flex-shrink: 0;
            }

            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column > #preview-wrapper {
                max-height: none;
            }

            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column > mas-related-variations,
            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column > mas-related-artifacts,
            #editor-content:not(.compare-chart-content):not(.full-width-content) > #preview-column > mas-related-pages {
                width: 100%;
                max-width: 600px;
            }
        }

        #preview-wrapper {
            display: flex;
            flex-direction: column;
            align-items: center;
            margin: 0 auto;
            max-width: 100%;
            max-height: 100%;
            border-radius: 12px;
            box-shadow: 0 2px 8px 0 rgba(0, 0, 0, 0.16);
            overflow-y: auto;
        }

        .preview-locale-panel {
            display: flex;
            flex-direction: column;
            gap: 8px;
            width: 100%;
            padding: 20px 20px 0 20px;
            box-sizing: border-box;
        }

        .preview-locale-panel sp-field-label {
            font-size: 14px;
            color: var(--spectrum-global-color-gray-800);
        }

        .preview-locale-panel sp-picker {
            width: 100%;
        }

        .preview-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-wrap: wrap;
            padding: 16px 16px 0 16px;
            width: 100%;
            box-sizing: border-box;
        }

        .preview-header-geos {
            flex-basis: 100%;
        }

        .preview-header-title {
            font-size: 14px;
            font-weight: 400;
            color: var(--spectrum-global-color-gray-800);
        }

        .preview-content {
            padding: 32px;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            min-height: auto;
            position: relative;
            gap: 8px;
        }

        .preview-error-item {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 8px 0;
            font-size: 14px;
            color: var(--merch-color-error);
        }

        .section {
            flex: 1 1 auto;
            min-height: 0;
            box-sizing: border-box;
            background: var(--spectrum-global-color-gray-50);
            border: 1px solid var(--spectrum-global-color-gray-300);
            border-radius: 16px;
            padding: 32px;
            box-shadow: 0 2px 8px 0 rgba(0, 0, 0, 0.16);
        }

        .section.compare-chart-section {
            display: flex;
            flex-direction: column;
            width: 100%;
            padding: 0;
            border: 0;
            border-radius: 0;
            background: transparent;
            box-shadow: none;
        }

        .section.card-editor-section {
            background: none;
            border: 0;
            box-shadow: none;
            padding: 0;
        }

        .section.compare-chart-section #author-path {
            flex: 0 0 auto;
            margin: 16px 16px 0;
        }

        .section.compare-chart-section .locale-variation-header {
            flex: 0 0 auto;
            margin: 16px 16px 0;
        }

        .section.compare-chart-section mas-compare-chart-editor {
            flex: 1 1 auto;
            min-height: 0;
            width: 100%;
        }

        .section-title {
            font-size: 20px;
            font-weight: 700;
            margin-bottom: 8px;
            color: var(--spectrum-global-color-gray-900);
            letter-spacing: -0.01em;
        }

        .section-description {
            font-size: 13px;
            color: var(--spectrum-global-color-gray-700);
            margin-bottom: 24px;
            line-height: 1.5;
        }

        mas-fragment-editor sp-field-group {
            margin-bottom: 16px;
        }

        mas-fragment-editor sp-divider {
            margin: 24px 0;
        }

        .empty-state {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 100%;
            min-height: 400px;
            color: var(--spectrum-global-color-gray-600);
        }

        .empty-state sp-icon {
            width: 64px;
            height: 64px;
            margin-bottom: 16px;
        }

        #missing-variation-panel {
            align-self: anchor-center;
            background: var(--spectrum-gray-50, #f8f8f8);
            border: 1px solid var(--spectrum-gray-300, #dadada);
            border-radius: 10px;
            padding: 20px;
            box-shadow:
                0px 0px 1px 0px rgba(0, 0, 0, 0.08),
                0px 1px 4px 0px rgba(0, 0, 0, 0.04),
                0px 2px 8px 0px rgba(0, 0, 0, 0.08);
            color: var(--spectrum-gray-500, #c6c6c6);
            box-sizing: border-box;
            width: 1148px;
            height: 600px;
        }

        #missing-variation-panel .translation-icon {
            width: 52px;
            height: 52px;
            margin-bottom: 12px;
            color: var(--spectrum-gray-400, #b8b8b8);
        }

        #missing-variation-panel h2 {
            font-size: 20px;
            font-weight: 700;
            line-height: 24px;
            margin: 0 0 2px 0;
            color: var(--spectrum-gray-500, #c6c6c6);
        }

        #missing-variation-panel .empty-state-subtitle {
            font-size: 14px;
            font-weight: 400;
            line-height: 18px;
            margin: 0 0 20px 0;
            color: var(--spectrum-gray-500, #c6c6c6);
        }

        #missing-variation-panel .empty-state-actions {
            display: flex;
            gap: 12px;
            align-items: center;
        }

        .card-variant-change-warning {
            background: var(--spectrum-global-color-yellow-100);
            border-left: 4px solid var(--spectrum-global-color-yellow-400);
            padding: 12px 16px;
            margin-bottom: 16px;
            border-radius: 4px;
        }

        .card-variant-change-warning sp-icon {
            color: var(--spectrum-global-color-yellow-700);
        }

        .locale-variation-deprecation-notice {
            display: flex;
            gap: 8px;
            align-items: flex-start;
            background: var(--spectrum-yellow-100, var(--spectrum-global-color-yellow-100));
            border: 2px solid var(--spectrum-yellow-400, var(--spectrum-global-color-yellow-400));
            border-radius: 12px;
            padding: 16px;
            margin-bottom: 24px;
            font-size: 14px;
            color: var(--spectrum-yellow-900, var(--spectrum-global-color-yellow-700));
        }

        .locale-variation-deprecation-notice-icon {
            flex-shrink: 0;
            color: var(--spectrum-yellow-900, var(--spectrum-global-color-yellow-700));
        }

        #orphan-grouped-variation-panel {
            align-self: anchor-center;
            background: var(--spectrum-global-color-red-100);
            border: 1px solid var(--spectrum-global-color-red-300);
            border-radius: 10px;
            padding: 24px;
            box-shadow:
                0px 0px 1px 0px rgba(0, 0, 0, 0.08),
                0px 1px 4px 0px rgba(0, 0, 0, 0.04),
                0px 2px 8px 0px rgba(0, 0, 0, 0.08);
            color: var(--spectrum-global-color-gray-900);
            box-sizing: border-box;
            width: 1148px;
            min-height: 320px;
        }

        #orphan-grouped-variation-panel .orphan-icon {
            width: 52px;
            height: 52px;
            margin-bottom: 12px;
            color: var(--spectrum-global-color-red-700);
        }

        #orphan-grouped-variation-panel h2 {
            font-size: 20px;
            font-weight: 700;
            line-height: 24px;
            margin: 0 0 8px 0;
            color: var(--spectrum-global-color-gray-900);
        }

        #orphan-grouped-variation-panel .empty-state-subtitle {
            font-size: 14px;
            font-weight: 400;
            line-height: 18px;
            margin: 0 0 8px 0;
            color: var(--spectrum-global-color-gray-800);
        }

        .clickable {
            cursor: pointer;
        }

        .locale-variation-header {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 14px;
            color: var(--spectrum-global-color-gray-700);
            margin-bottom: 16px;
        }

        .locale-variation-header strong {
            font-weight: 700;
            color: var(--spectrum-global-color-gray-900);
        }

        .baseline-banner {
            display: flex;
            flex-direction: column;
            gap: 8px;
            width: 100%;
            box-sizing: border-box;
            padding: 12px 16px;
            border: 1px solid var(--spectrum-purple-400, #dbbbfe);
            border-left: 4px solid var(--spectrum-purple-700, #ae72f9);
            border-radius: 8px;
            background-color: var(--spectrum-purple-100, #f6ebff);
            color: var(--spectrum-purple-900, #893de7);
            font-size: 14px;
            line-height: 20px;
        }

        .baseline-banner-header {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
        }

        .baseline-banner-hint {
            color: var(--spectrum-purple-800, #9d57f4);
        }

        .baseline-banner-details {
            display: flex;
            flex-wrap: wrap;
            gap: 4px 24px;
            margin: 0;
        }

        .baseline-banner-details div {
            display: flex;
            gap: 6px;
            min-width: 0;
        }

        .baseline-banner-details dt {
            color: var(--spectrum-purple-800, #9d57f4);
        }

        .baseline-banner-details dd {
            margin: 0;
            font-weight: 700;
            overflow-wrap: anywhere;
        }

        #author-path {
            margin: 0 0 16px 0;
            font-size: 14px;
            color: var(--spectrum-global-color-gray-700);
        }

        .preview-skeleton {
            width: 300px;
            min-height: 400px;
            background: var(--spectrum-gray-100);
            border-radius: 8px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 16px;
        }

        .skeleton-element {
            background: linear-gradient(
                90deg,
                var(--spectrum-gray-200) 25%,
                var(--spectrum-gray-100) 50%,
                var(--spectrum-gray-200) 75%
            );
            background-size: 200% 100%;
            animation: shimmer 1.5s infinite;
            border-radius: 4px;
        }

        @keyframes shimmer {
            0% {
                background-position: 200% 0;
            }
            100% {
                background-position: -200% 0;
            }
        }

        .skeleton-header {
            height: 24px;
            width: 60%;
        }

        .skeleton-subtitle {
            height: 16px;
            width: 40%;
        }

        .skeleton-body {
            height: 80px;
            width: 100%;
        }

        .skeleton-price {
            height: 32px;
            width: 50%;
        }

        .skeleton-cta {
            height: 40px;
            width: 100%;
            margin-top: auto;
        }

        .form-skeleton {
            display: flex;
            flex-direction: column;
            gap: 24px;
            padding-top: 8px;
        }

        .skeleton-field {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        .skeleton-field-label {
            height: 14px;
            width: 30%;
        }

        .skeleton-field-input {
            height: 32px;
            width: 100%;
        }

        .skeleton-field-input.tall {
            height: 72px;
        }
    `;

    // Initialization states: 'idle' | 'loading' | 'ready'
    static INIT_STATE = { IDLE: 'idle', LOADING: 'loading', READY: 'ready' };

    static properties = {
        showDeleteDialog: { type: Boolean, state: true },
        deleteInProgress: { type: Boolean, state: true },
        showDiscardDialog: { type: Boolean, state: true },
        showCloneDialog: { type: Boolean, state: true },
        showCreateVariationDialog: { type: Boolean, state: true },
        cloneInProgress: { type: Boolean, state: true },
        localeDefaultFragment: { type: Object, state: true },
        previewResolved: { type: Boolean, state: true },
        previewError: { type: String, state: true },
        variationsToDelete: { type: Array, state: true },
        deleteImpact: { type: Object, state: true },
        deleteImpactLoading: { type: Boolean, state: true },
        deleteImpactRetrying: { type: Boolean, state: true },
        initState: { type: String, state: true },
        groupedVariationOrphanMessage: { type: String, state: true },
        promotionGeoOptions: { type: Array, state: true },
        disabledPromoGeoOptions: { type: Array, state: true },
        fragmentSaveCount: { type: Number, state: true },
    };

    page = new StoreController(this, Store.page);
    inEdit = Store.fragments.inEdit;
    operation = Store.operation;
    reactiveController = new ReactiveController(this, [
        Store.fragmentEditor.fragmentId,
        Store.fragmentEditor.loading,
        Store.editor.referencedFragmentStoresHaveChanges,
        Store.fragmentEditor.editorContext,
        Store.promotions.promotionId,
        Store.promotions.inEdit,
        Store.search,
        Store.filters,
        Store.profile,
        Store.users,
    ]);
    editorContextStore = Store.fragmentEditor.editorContext;

    get localeDefaultFragment() {
        return this.editorContextStore?.localeDefaultFragment ?? null;
    }

    set localeDefaultFragment(value) {
        if (value) {
            this.editorContextStore?.setParent(value);
        }
    }

    get fragmentId() {
        return Store.fragmentEditor.fragmentId.get();
    }

    discardPromiseResolver;
    #pendingDiscardPromise = null;
    #translatedLocalesRequest = null;
    #pendingVariationParents = new Map();
    #pendingPromoRefresh = null;
    #deleteImpactLoad = null;
    #deleteDialogRequest = 0;
    #countdownNoticeTimer;
    #promotionGeoOptionsLoader = createKeyedAsyncLoader();
    #disabledPromoGeoOptionsLoader = createKeyedAsyncLoader();
    #itemsSelectionStoreToken = null;
    titleClone = '';
    tagsClone = [];
    osiClone = null;

    constructor() {
        super();
        this.showDeleteDialog = false;
        this.showDiscardDialog = false;
        this.showCloneDialog = false;
        this.showCreateVariationDialog = false;
        this.cloneInProgress = false;
        this.previewResolved = false;
        this.previewError = null;
        this.discardPromiseResolver = null;
        this.variationsToDelete = [];
        this.deleteImpact = null;
        this.deleteImpactLoading = false;
        this.deleteImpactRetrying = false;
        this.deleteImpactPromise = null;
        this.initState = MasFragmentEditor.INIT_STATE.IDLE;
        this.groupedVariationOrphanMessage = null;
        this.promotionGeoOptions = [];
        this.disabledPromoGeoOptions = [];
        this.fragmentSaveCount = 0;

        this.updateFragment = this.updateFragment.bind(this);
        this.deleteFragment = this.deleteFragment.bind(this);
        this.confirmDelete = this.confirmDelete.bind(this);
        this.cancelDelete = this.cancelDelete.bind(this);
        this.discardConfirmed = this.discardConfirmed.bind(this);
        this.cancelDiscard = this.cancelDiscard.bind(this);
    }

    createRenderRoot() {
        return this;
    }

    get styles() {
        return html`<style>
            ${MasFragmentEditor.styles.cssText}
        </style>`;
    }

    connectedCallback() {
        super.connectedCallback();
        this.#itemsSelectionStoreToken = pushItemsSelectionStore(Store.fragmentEditor.itemsSelection);
        if (this.#shouldInitFragment()) {
            this.initFragment();
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        popItemsSelectionStore(this.#itemsSelectionStoreToken);
        this.#itemsSelectionStoreToken = null;
        clearTimeout(this.#countdownNoticeTimer);
        this.#resetDeleteImpact();
    }

    willUpdate(changedProperties) {
        super.willUpdate(changedProperties);

        if (this.fragmentStore?.previewStore) {
            this.previewResolved = this.fragmentStore.previewStore.resolved || false;
        }

        // Handle fragmentId changes or inEdit cleared (e.g., locale switch).
        // Guard against re-entering initFragment() on every store-driven rerender while loading.
        if (this.#shouldInitFragment()) {
            this.initFragment();
        }

        void this.#loadPromotionGeoOptions().then(() => this.#loadDisabledPromoGeoOptions());
    }

    async #loadDisabledPromoGeoOptions() {
        await this.#disabledPromoGeoOptionsLoader({
            guard: () => Boolean(this.fragment && this.isPromoVariationFragment() && this.localeDefaultFragment?.path),
            computeKey: () => `${this.fragment.id}:${this.localeDefaultFragment.path}`,
            load: async () => {
                const promoTagId = getPromotionTagFromFragment(this.fragment) || this.getActivePromotionTagId();
                if (!promoTagId) return [];
                const siblings = await promotionsRepository.probePromoVariationsForFragment(
                    this.repository.aem,
                    this.localeDefaultFragment.path,
                    promoTagId,
                );
                return siblings
                    .filter((variation) => variation.id !== this.fragment.id)
                    .flatMap((variation) => (variation.pznTags?.length ? variation.pznTags : this.promotionGeoOptions));
            },
            apply: (geos) => {
                this.disabledPromoGeoOptions = geos;
            },
            reset: () => {
                if (this.disabledPromoGeoOptions.length) this.disabledPromoGeoOptions = [];
            },
        });
    }

    async #loadPromotionGeoOptions() {
        await this.#promotionGeoOptionsLoader({
            guard: () => Boolean(this.fragment && this.isPromoVariationFragment()),
            computeKey: () => this.fragment.id,
            load: async () => {
                // The variation's own mas:promotion/ tag identifies its project, so the picker is
                // populated on a direct fragment link too, not only when a promotion is open.
                const promoTagId = getPromotionTagFromFragment(this.fragment) || this.getActivePromotionTagId();
                const projectGeos = await promotionsRepository.getProjectGeosForTag(promoTagId, () =>
                    this.repository?.loadPromotions?.(),
                );
                if (projectGeos.length) return projectGeos;
                const promotionId = Store.promotions.inEdit.get()?.get?.()?.id || Store.promotions.promotionId.get();
                if (!promotionId) return [];
                const promotion = await this.repository.aem.sites.cf.fragments.getById(promotionId);
                return promotion?.fields?.find((field) => field.name === 'geos')?.values || [];
            },
            apply: (geos) => {
                this.promotionGeoOptions = geos;
            },
            reset: () => {
                if (this.promotionGeoOptions.length) this.promotionGeoOptions = [];
            },
        });
    }

    updated(changedProperties) {
        super.updated?.(changedProperties);
        this.#preloadEditorModule();
        this.#scheduleCountdownNotice();
    }

    #scheduleCountdownNotice() {
        clearTimeout(this.#countdownNoticeTimer);
        const preview = this.fragmentStore?.previewStore?.value;
        if (!this.isConnected || getService()?.settings?.instant || !hasCountdownSentinel(preview?.fields)) return;
        const now = Date.now();
        const next = nextCountdownBoundary(preview, now);
        if (next) {
            this.#countdownNoticeTimer = setTimeout(() => this.requestUpdate(), Math.min(next - now + 1, 2147483647));
        }
    }

    #preloadEditorModule() {
        switch (this.fragment?.model?.path) {
            case CARD_MODEL_PATH:
                if (!customElements.get('merch-card-editor')) {
                    import('./editors/merch-card-editor.js')
                        .then(() => this.requestUpdate())
                        .catch(() => Events.toast.emit({ variant: 'negative', content: 'Failed to load merch card editor' }));
                }
                break;
            case COLLECTION_MODEL_PATH:
                if (this.isCompareChart) {
                    if (!customElements.get('mas-compare-chart-editor')) {
                        import('./editors/mas-compare-chart-editor.js')
                            .then(() => this.requestUpdate())
                            .catch(() =>
                                Events.toast.emit({ variant: 'negative', content: 'Failed to load compare chart editor' }),
                            );
                    }
                } else {
                    if (!customElements.get('merch-card-collection-editor')) {
                        import('./editors/merch-card-collection-editor.js')
                            .then(() => this.requestUpdate())
                            .catch(() =>
                                Events.toast.emit({ variant: 'negative', content: 'Failed to load collection editor' }),
                            );
                    }
                }
                break;
        }
    }

    // Returns true when editor should lazily initialize the fragment for the current route.
    #shouldInitFragment() {
        if (!this.fragmentId || this.initState === MasFragmentEditor.INIT_STATE.LOADING) return false;
        const currentInEdit = this.inEdit.get();
        if (!currentInEdit) return true;
        return currentInEdit.get()?.id !== this.fragmentId;
    }

    get previewSkeleton() {
        return html`
            <div id="preview-column">
                <div class="preview-content">
                    <div class="preview-skeleton">
                        <div class="skeleton-element skeleton-header"></div>
                        <div class="skeleton-element skeleton-subtitle"></div>
                        <div class="skeleton-element skeleton-body"></div>
                        <div class="skeleton-element skeleton-price"></div>
                        <div class="skeleton-element skeleton-cta"></div>
                    </div>
                </div>
            </div>
        `;
    }

    // Full-editor loading state: a masked shell (form fields + preview) instead of a blocking
    // spinner, so the editor feels present while init runs. The preview mask is continuous with
    // the real preview's own skeleton, so only the form column swaps in when the store activates.
    get editorSkeleton() {
        return html`
            ${this.styles}
            <div id="fragment-editor">
                <div id="editor-content">
                    <div id="form-column">
                        <div class="form-skeleton" aria-hidden="true">
                            ${[0, 1, 2, 3, 4, 5].map(
                                (index) => html`
                                    <div class="skeleton-field">
                                        <div class="skeleton-element skeleton-field-label"></div>
                                        <div class="skeleton-element skeleton-field-input ${index % 2 ? '' : 'tall'}"></div>
                                    </div>
                                `,
                            )}
                        </div>
                    </div>
                    ${this.previewSkeleton}
                </div>
            </div>
        `;
    }

    get repository() {
        return document.querySelector('mas-repository');
    }

    get fragment() {
        return this.fragmentStore?.get();
    }

    get isCompareChart() {
        return this.fragment?.model?.path === COLLECTION_MODEL_PATH && hasNonEmptyCompareChart(this.fragment);
    }

    /** Collections without a preview column render full width. */
    get #isFullWidthContent() {
        if (this.isCompareChart) return false;
        if (this.fragment?.model?.path !== COLLECTION_MODEL_PATH) return false;
        return this.previewColumn === nothing;
    }

    get fragmentStore() {
        return this.inEdit.get();
    }

    get previewAttributes() {
        const attrs = {};
        const fragment = this.fragmentStore?.previewStore?.value || this.fragment;

        if (!fragment) {
            return attrs;
        }

        // Helper to get field value
        const getField = (name, index = 0) => fragment.getFieldValue(name, index);
        const getAllFieldValues = (name) => fragment.getField(name)?.values || [];

        // Variant (required)
        const variant = getField('variant');

        if (variant) attrs.variant = variant;

        // Size (validate against allowed sizes for the variant)
        const size = getField('size');

        if (size && size !== 'Default') {
            const variantMapping = getFragmentMapping(variant);
            const allowedSizes = variantMapping?.size || [];
            const sizeLower = size.toLowerCase();
            const allowedSizesLower = allowedSizes.map((s) => s.toLowerCase());

            if (allowedSizesLower.includes(sizeLower)) {
                attrs.size = sizeLower;
            }
        }

        // Card name
        const cardName = getField('cardName');
        if (cardName) attrs.name = cardName;

        // Background image
        const backgroundImage = getField('backgroundImage');
        if (backgroundImage !== undefined) {
            attrs.backgroundImage = backgroundImage || '';
        }

        // Stock offers
        const stockOfferOsis = getAllFieldValues('stockOfferOsis');
        if (stockOfferOsis?.length > 0) {
            attrs.stockOfferOsis = stockOfferOsis.join(',');
        }

        // Checkbox label
        const checkboxLabel = getField('checkboxLabel');
        if (checkboxLabel) attrs.checkboxLabel = checkboxLabel;

        // Storage option
        const storageOption = getField('storageOption');
        if (storageOption) attrs.storage = storageOption;

        // Analytics ID (from tags with mas:product_code/ prefix)
        const productCodeTag = fragment.tags?.find((tag) => tag.id?.startsWith('mas:product_code/'));
        if (productCodeTag) {
            const analyticsId = productCodeTag.id.replace(MAS_PRODUCT_CODE_PREFIX, '');
            if (analyticsId) attrs.analyticsId = analyticsId;
        }

        return attrs;
    }

    get previewWhatsIncludedDividerAttribute() {
        const fragment = this.fragmentStore?.previewStore?.value || this.fragment;
        if (!fragment) return '';

        const v = getWhatsIncludedDividerColorFromMarkup(fragment) || fragment.getFieldValue('whatsIncludedDividerColor', 0);
        if (!v || v === 'Default' || v.toLowerCase() === 'default') {
            return '';
        }
        if (/-gradient/.test(v) || /^gradient-/.test(v)) {
            return v;
        }
        if (/^spectrum-.*-(plans|special-offers)$/.test(v)) {
            return v;
        }
        return '';
    }

    get previewCSSCustomProperties() {
        const styles = [];
        const fragment = this.fragmentStore?.previewStore?.value || this.fragment;
        if (!fragment) return '';

        const getField = (name, index = 0) => fragment.getFieldValue(name, index);

        // Background color
        const backgroundColor = getField('backgroundColor');
        if (backgroundColor && backgroundColor.toLowerCase() !== 'default') {
            const allowedColors = {
                'gray-100': '--spectrum-gray-100',
                'gray-200': '--spectrum-gray-200',
                'gray-75': '--spectrum-gray-75',
            };
            if (allowedColors[backgroundColor]) {
                styles.push(`--merch-card-custom-background-color: var(${allowedColors[backgroundColor]})`);
            }
        }

        // Border color
        const borderColor = getField('borderColor');
        if (borderColor) {
            if (borderColor.toLowerCase() === 'transparent') {
                styles.push('--consonant-merch-card-border-color: transparent');
            } else if (!borderColor.includes('-gradient')) {
                // Regular color (not gradient)
                styles.push(`--consonant-merch-card-border-color: var(--${borderColor})`);
            }
        }

        const whatsIncludedDividerColor =
            getWhatsIncludedDividerColorFromMarkup(fragment) || fragment.getFieldValue('whatsIncludedDividerColor', 0);
        if (whatsIncludedDividerColor) {
            if (whatsIncludedDividerColor.toLowerCase() === 'transparent') {
                styles.push('--consonant-merch-card-whats-included-divider-color: transparent');
            } else if (!/-gradient/.test(whatsIncludedDividerColor) && !/^gradient-/.test(whatsIncludedDividerColor)) {
                styles.push(`--consonant-merch-card-whats-included-divider-color: var(--${whatsIncludedDividerColor})`);
            }
        }

        return styles.join('; ');
    }

    get previewBorderColorAttributes() {
        const attrs = {};
        const fragment = this.fragmentStore?.previewStore?.value || this.fragment;
        if (!fragment) return attrs;

        const borderColor = fragment.getFieldValue('borderColor', 0);
        if (!borderColor) return attrs;

        // Check if it's a gradient
        const isGradient = /-gradient/.test(borderColor);

        if (isGradient) {
            attrs.gradientBorder = true;
            attrs.borderColor = borderColor;
        }

        return attrs;
    }

    // Derives locale from fragment path and applies a region override when it is safe to do so.
    #updateLocaleIfNeeded(path) {
        const locale = extractLocaleFromPath(path);
        // Only update region if the current locale filter is the default (en_US)
        // This preserves the locale when viewing missing variations (e.g., locale=tr_TR with en_US fragment)
        if (locale && Store.filters.value.locale === 'en_US' && Store.localeOrRegion() !== locale) {
            Store.search.set((prev) => ({ ...prev, region: locale }));
        }
        return locale;
    }

    // Activates a fragment store in the editor and wires reactive dependencies.
    #activateEditorStore(fragmentStore, { resetChanges = false } = {}) {
        this.inEdit.set(fragmentStore);
        if (resetChanges) {
            Store.editor.resetChanges();
        }
        this.reactiveController.updateStores([
            Store.fragmentEditor.loading,
            this.inEdit,
            fragmentStore,
            fragmentStore.previewStore,
            this.operation,
            Store.search,
            Store.filters,
            Store.profile,
            Store.users,
        ]);
    }

    // Folds background promo-variation refs into the active store once the probe resolves.
    // Only `references` (+ the list-row re-probe guard flag) are touched, so a card render and
    // any field edits made while the probe was in flight are preserved (refs aren't user-editable).
    #applyPromoReferencesWhenReady(fragmentStore, fragmentId, promoMerge) {
        void promoMerge
            .then((enriched) => {
                if (Store.fragmentEditor.fragmentId.get() !== fragmentId) return;
                const fragment = fragmentStore.get();
                if (!fragment) return;
                fragment.references = enriched.references;
                fragment.promoVariationProbeNotNeeded = true;
                // Notify re-renders the editor; the recomputed per-block variation counts passed to
                // mas-related-variations then change (promo 0 -> N), so that prop-driven panel
                // re-renders even though `fragment` was mutated in place.
                fragmentStore.notify();
            })
            .catch((error) => console.error('Promo variation probe failed:', error));
    }

    // Marks init flow as complete and clears loading state.
    #markInitReady() {
        this.initState = MasFragmentEditor.INIT_STATE.READY;
        Store.fragmentEditor.loading.set(false);
    }

    // Resolves and applies parent context for an existing variation store, including preview re-merge.
    async #attachParentToCachedVariation(existingStore, fragmentPath) {
        const parentData = await this.resolveVariationParentFragment(fragmentPath);

        if (parentData) {
            const parentFragment = new Fragment(parentData);
            this.localeDefaultFragment = parentFragment;

            // Existing list stores are created without parent context.
            // Re-attach parent + merged preview so inheritance is initialized correctly in editor.
            if (existingStore.parentFragment?.id !== parentFragment.id) {
                existingStore.parentFragment = parentFragment;
                if (existingStore.previewStore) {
                    const previewData = createPreviewDataWithParent(existingStore.get(), parentFragment);
                    existingStore.previewStore.refreshFrom(previewData);
                }
            }
            return;
        }

        if (!Fragment.isGroupedVariationPath(fragmentPath)) {
            this.localeDefaultFragment = existingStore.parentFragment;
        }
    }

    // Initializes editor state when the fragment already exists in the list store cache.
    async #initializeFromCachedStore(fragmentId, existingStore) {
        if (this.repository.search.value.path) {
            void this.repository.loadPreviewPlaceholders(Store.localeOrRegion());
        }
        const fragmentPath = existingStore.get().path;
        snapFilterToPathDefault(fragmentPath);

        const fragmentLocale = extractLocaleFromPath(fragmentPath);
        const pathDetection = this.editorContextStore.detectVariationFromPath(fragmentPath);
        if (pathDetection.isVariation && fragmentLocale && !Fragment.isGroupedVariationPath(fragmentPath)) {
            Store.search.set((prev) => ({ ...prev, region: fragmentLocale }));
        }

        this.#updateLocaleIfNeeded(fragmentPath);
        await this.editorContextStore.loadFragmentContext(fragmentId, fragmentPath);
        const isVariationAfterContext = this.editorContextStore.isVariation(fragmentId);
        const isGroupedVariation = this.editorContextStore.isGroupedVariationByPath;

        const skipVariation = existingStore.skipVariationDetection;
        if (skipVariation) existingStore.skipVariationDetection = false;

        if (isVariationAfterContext && !skipVariation) {
            const localeChanged = fragmentLocale && fragmentLocale !== Store.localeOrRegion();
            if (localeChanged && !isGroupedVariation) {
                Store.search.set((prev) => ({ ...prev, region: fragmentLocale }));
                void this.repository.loadPreviewPlaceholders();
                existingStore.resolvePreviewFragment();
            }
            await this.#attachParentToCachedVariation(existingStore, fragmentPath);
            if (fragmentLocale && fragmentLocale !== Store.localeOrRegion() && !isGroupedVariation) {
                Store.search.set((prev) => ({ ...prev, region: fragmentLocale }));
                void this.repository.loadPreviewPlaceholders();
                existingStore.resolvePreviewFragment();
            }
        } else {
            this.localeDefaultFragment = existingStore.parentFragment;
        }

        this.updateTranslatedLocalesStore(fragmentPath);

        if (existingStore.previewStore) {
            existingStore.previewStore.resolved = false;
        }
        const refreshPromise = this.repository.refreshFragment(existingStore);
        this.#pendingPromoRefresh = { fragmentId, promise: refreshPromise };
        refreshPromise
            .then(() => this.dispatchFragmentLoaded())
            .catch((error) => console.error('Failed to refresh fragment:', error))
            .finally(() => {
                if (this.#pendingPromoRefresh?.promise === refreshPromise) this.#pendingPromoRefresh = null;
            });

        if (isGroupedVariation) {
            const parentLocale =
                extractLocaleFromPath(this.localeDefaultFragment?.path) ||
                getDefaultLocaleCode(Store.surface(), Store.filters.value.locale) ||
                Store.filters.value.locale;
            const previewLocale = syncGroupedPreviewLocale(existingStore.get(), parentLocale);
            if (previewLocale) {
                void this.repository.loadPreviewPlaceholders(previewLocale);
                existingStore.resolvePreviewFragment();
            }
        }

        this.#activateEditorStore(existingStore, { resetChanges: true });
        this.#markInitReady();
    }

    // Resolves parent for newly opened variations using context first, then pending parent fallback.
    async #resolveParentForFetchedVariation(fragmentId, fragment, isVariationAfterContext) {
        let pendingParent = null;
        if (fragmentId && this.#pendingVariationParents.has(fragmentId)) {
            const parentData = this.#pendingVariationParents.get(fragmentId);
            this.#pendingVariationParents.delete(fragmentId);
            pendingParent = parentData instanceof Fragment ? parentData : new Fragment(parentData);
        }
        if (!isVariationAfterContext && !pendingParent) {
            return null;
        }

        if (isVariationAfterContext) {
            const parentData = await this.resolveVariationParentFragment(fragment.path);
            if (parentData) {
                const parentFragment = new Fragment(parentData);
                this.localeDefaultFragment = parentFragment;
                return parentFragment;
            }
        }

        if (pendingParent) {
            this.localeDefaultFragment = pendingParent;
            return pendingParent;
        }

        return null;
    }

    // Initializes editor state for fragments that are not yet present in list store cache.
    async #initializeFromRepository(fragmentId) {
        try {
            if (this.repository.search.value.path) {
                void this.repository.loadPreviewPlaceholders(Store.localeOrRegion());
            }
            const fragmentData = await this.repository.aem.sites.cf.fragments.getById(fragmentId);
            // Probe promo variations in the background: the merge only adds `references`, which the
            // card fields and preview don't need. Awaiting it here used to block both for ~2s while
            // the promotions tree was searched. Its refs are folded in via #applyPromoReferencesWhenReady.
            const promoMerge = promotionsRepository.mergePromoReferencesIntoFragmentData(
                this.repository.aem,
                fragmentData,
                () => this.repository.loadPromotions(),
            );
            this.#pendingPromoRefresh = { fragmentId, promise: promoMerge };
            promoMerge
                .catch(() => {})
                .finally(() => {
                    if (this.#pendingPromoRefresh?.promise === promoMerge) this.#pendingPromoRefresh = null;
                });
            const fragment = new Fragment(fragmentData);

            snapFilterToPathDefault(fragment.path);

            this.#updateLocaleIfNeeded(fragment.path);
            await this.editorContextStore.loadFragmentContext(fragmentId, fragment.path);

            const isVariationAfterContext = this.editorContextStore.isVariation(fragmentId);
            let parentFragment = await this.#resolveParentForFetchedVariation(fragmentId, fragment, isVariationAfterContext);
            if (parentFragment?.path && fragment.model?.path === COLLECTION_MODEL_PATH) {
                try {
                    const hydrated = await this.repository.aem.sites.cf.fragments.getByPath(parentFragment.path, {
                        references: 'direct-hydrated',
                    });
                    if (Store.fragmentEditor.fragmentId.get() === fragmentId) {
                        parentFragment = new Fragment(hydrated);
                        this.localeDefaultFragment = parentFragment;
                    }
                } catch (e) {
                    console.debug('Hydrated collection parent fetch failed', e);
                }
            }
            const isVariationForStore = isVariationAfterContext || !!parentFragment;

            const isGroupedVariation = this.editorContextStore.isGroupedVariationByPath;
            if (isVariationForStore && !isGroupedVariation) {
                const fragmentLocale = extractLocaleFromPath(fragment.path);
                if (fragmentLocale && fragmentLocale !== Store.localeOrRegion()) {
                    Store.search.set((prev) => ({ ...prev, region: fragmentLocale }));
                }
            }

            if (this.repository.search.value.path) {
                void this.repository.loadPreviewPlaceholders();
            }

            const fragmentStore = generateFragmentStore(fragment, parentFragment);
            // Only add to main list if not a variation (variations appear under parent's variations panel)
            if (!isVariationForStore) {
                Store.fragments.list.data.set((prev) => [fragmentStore, ...prev]);
            }

            if (isGroupedVariation) {
                const parentLocale =
                    extractLocaleFromPath(this.localeDefaultFragment?.path) ||
                    getDefaultLocaleCode(Store.surface(), Store.filters.value.locale) ||
                    Store.filters.value.locale;
                const previewLocale = syncGroupedPreviewLocale(fragment, parentLocale);
                if (previewLocale) {
                    void this.repository.loadPreviewPlaceholders(previewLocale);
                    fragmentStore.resolvePreviewFragment();
                }
            }

            this.#activateEditorStore(fragmentStore);
            this.dispatchFragmentLoaded();
            this.#applyPromoReferencesWhenReady(fragmentStore, fragmentId, promoMerge);

            // Handle locale-specific placeholder reload for variations
            if (isVariationForStore && !isGroupedVariation) {
                const fragmentLocale = extractLocaleFromPath(fragment.path);
                if (fragmentLocale) {
                    const localeChanged = fragmentLocale !== Store.localeOrRegion();
                    Store.search.set((prev) => ({ ...prev, region: fragmentLocale }));
                    if (localeChanged) {
                        void this.repository.loadPreviewPlaceholders();
                        fragmentStore.resolvePreviewFragment();
                    }
                }
            }

            Store.editor.resetChanges();
            this.updateTranslatedLocalesStore(fragment.path); // no need to await
            this.#markInitReady();
        } catch (error) {
            console.error('Failed to fetch fragment:', error);
            showToast(`Failed to load fragment: ${error.message}`, 'negative');
            this.initState = MasFragmentEditor.INIT_STATE.IDLE;
            Store.fragmentEditor.loading.set(false);
        }
    }

    async initFragment() {
        const fragmentId = this.fragmentId;
        this.#pendingPromoRefresh = null;
        this.variationsToDelete = [];
        this.showDeleteDialog = false;
        this.#resetDeleteImpact();

        if (!fragmentId) {
            console.error('No fragment ID in store');
            return;
        }

        const existingStore = Store.fragments.list.data.get().find((store) => store.get()?.id === fragmentId);

        if (existingStore) {
            this.groupedVariationOrphanMessage = null;
            this.previewError = null;
            await this.#initializeFromCachedStore(fragmentId, existingStore);
            return;
        }

        this.groupedVariationOrphanMessage = null;
        this.previewResolved = false;
        this.previewError = null;
        this.initState = MasFragmentEditor.INIT_STATE.LOADING;
        Store.fragmentEditor.loading.set(true);

        await this.#initializeFromRepository(fragmentId);
    }

    async resolveVariationParentFragment(fragmentPath) {
        let parentData = await this.editorContextStore.getLocaleDefaultFragmentAsync();
        if (parentData) {
            this.groupedVariationOrphanMessage = null;
            return parentData;
        }

        if (isPromoVariationPath(fragmentPath)) {
            parentData = await promotionsRepository.resolveDefaultFragmentForPromoVariation(
                this.repository.aem,
                fragmentPath,
                this.fragment?.id,
                () => this.repository.loadPromotions(),
            );
            if (parentData) {
                this.editorContextStore?.setParent(parentData);
                this.groupedVariationOrphanMessage = null;
                return parentData;
            }
            this.groupedVariationOrphanMessage = null;
            return null;
        }

        if (!Fragment.isGroupedVariationPath(fragmentPath)) {
            this.groupedVariationOrphanMessage = null;
            return null;
        }

        parentData = await this.pollGroupedVariationParentReference(fragmentPath);

        if (parentData) {
            this.groupedVariationOrphanMessage = null;
            return parentData;
        }

        this.groupedVariationOrphanMessage =
            'No default-locale fragment currently references this grouped variation. Inheritance cannot be resolved, and this fragment may be orphaned.';

        return null;
    }

    async pollGroupedVariationParentReference(fragmentPath, { timeoutMs = 15000, intervalMs = 1000 } = {}) {
        const startedAt = Date.now();
        while (Date.now() - startedAt <= timeoutMs) {
            try {
                const parentData = await this.repository.resolveHydratedParentFragment(fragmentPath);
                if (parentData) {
                    this.editorContextStore?.setParent(parentData);
                    this.groupedVariationOrphanMessage = null;
                    return parentData;
                }
            } catch (error) {
                console.debug('Grouped variation parent lookup retry failed:', error.message);
            }

            const elapsed = Date.now() - startedAt;
            const remaining = timeoutMs - elapsed;
            if (remaining <= 0) break;
            await new Promise((resolve) => {
                setTimeout(resolve, Math.min(intervalMs, remaining));
            });
        }

        return null;
    }

    async updateTranslatedLocalesStore(fragmentPath) {
        if (!this.editorContextStore.isFragmentTranslatable) {
            Store.fragmentEditor.translatedLocales.set(null);
            return;
        }

        const fragmentId = Store.fragmentEditor.fragmentId.get();
        if (!fragmentId) {
            Store.fragmentEditor.translatedLocales.set(null);
            return;
        }

        try {
            if (this.#translatedLocalesRequest?.fragmentId === fragmentId) {
                return;
            }
            this.#translatedLocalesRequest = { fragmentId, requestPromise: null };

            const currentLocale = fragmentPath ? extractLocaleFromPath(fragmentPath) : null;
            const filPhLocale = 'fil_PH';
            const isFilPh = currentLocale === filPhLocale;

            let languageCopies = [];
            if (isFilPh && fragmentPath) {
                const enUsPath = replaceLocaleInPath(fragmentPath, 'en_US');
                if (enUsPath) {
                    const enUsUrl = `${ODIN_PREVIEW_ORIGIN}${enUsPath}.json`;
                    const res = await fetch(enUsUrl);
                    if (res.ok) {
                        const data = await res.json().catch(() => ({}));
                        const enUsFragmentId = data['jcr:uuid'];
                        if (enUsFragmentId) {
                            const requestPromise = this.repository.aem.sites.cf.fragments.getTranslations(enUsFragmentId);
                            this.#translatedLocalesRequest.requestPromise = requestPromise;
                            const result = await requestPromise;
                            languageCopies = result.languageCopies ?? [];
                        }
                    }
                }
            }
            if (languageCopies.length === 0) {
                const requestPromise = this.repository.aem.sites.cf.fragments.getTranslations(fragmentId);
                this.#translatedLocalesRequest.requestPromise = requestPromise;
                const result = await requestPromise;
                languageCopies = result.languageCopies ?? [];
            }

            let locales = languageCopies
                .map((copy) => ({
                    locale: extractLocaleFromPath(copy.path),
                    id: copy.id,
                    path: copy.path,
                }))
                .filter((item) => item.locale);

            if (isFilPh && fragmentPath) {
                const existing = locales.find((item) => item.locale === filPhLocale);
                if (!existing) {
                    locales = [...locales, { locale: filPhLocale, id: fragmentId, path: fragmentPath }];
                }
            } else {
                const hasFilPh = locales.some((item) => item.locale === filPhLocale);
                if (fragmentPath && !hasFilPh) {
                    const filPhPath = replaceLocaleInPath(fragmentPath, filPhLocale);
                    if (filPhPath) {
                        try {
                            const filPhUrl = `${ODIN_PREVIEW_ORIGIN}${filPhPath}.json`;
                            const res = await fetch(filPhUrl);
                            if (res.ok) {
                                const data = await res.json().catch(() => ({}));
                                locales = [...locales, { locale: filPhLocale, id: data['jcr:uuid'] ?? null, path: filPhPath }];
                            }
                        } catch {
                            // No fil_PH for this fragment.
                        }
                    }
                }
            }

            // Ignore stale responses when fragment/context changes while request is in flight.
            if (Store.fragmentEditor.fragmentId.get() !== fragmentId || !this.editorContextStore.isFragmentTranslatable) {
                return;
            }

            Store.fragmentEditor.translatedLocales.set(locales);
        } catch (error) {
            console.warn('Failed to fetch fragment translations:', error.message);
            Store.fragmentEditor.translatedLocales.set(null);
        } finally {
            if (this.#translatedLocalesRequest?.fragmentId === fragmentId) {
                this.#translatedLocalesRequest = null;
            }
        }
    }

    dispatchFragmentLoaded() {
        this.dispatchEvent(
            new CustomEvent('fragment-loaded', {
                bubbles: true,
                composed: true,
            }),
        );
    }

    #handleLocaleDefaultLinkClick(event) {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        this.navigateToLocaleDefaultFragment();
    }

    async navigateToLocaleDefaultFragment() {
        if (!this.localeDefaultFragment) return;
        const parentPath = this.localeDefaultFragment.path;
        const parentLocale = extractLocaleFromPath(parentPath);
        // Reset changes to avoid discard dialog since we're navigating to the parent
        Store.editor.resetChanges();
        Store.promotions.promotionId.set(null);
        applySearchSurfaceFromPath(parentPath);
        if (parentLocale) {
            Store.removeRegionOverride();
            // Also update the locale filter to match the parent fragment's locale
            Store.filters.set((prev) => ({ ...prev, locale: parentLocale }));
        }
        await router.navigateToFragmentEditor(this.localeDefaultFragment.id);
    }

    promptDiscardChanges() {
        if (this.#pendingDiscardPromise) {
            return this.#pendingDiscardPromise;
        }
        this.#pendingDiscardPromise = new Promise((resolve) => {
            this.discardPromiseResolver = resolve;
            this.showDiscardDialog = true;
        });
        return this.#pendingDiscardPromise;
    }

    discardConfirmed() {
        this.showDiscardDialog = false;
        if (this.discardPromiseResolver) {
            this.querySelector('mas-compare-chart-editor')?.discardCardFragmentChanges();
            this.fragmentStore.discardChanges();
            this.discardPromiseResolver(true);
            this.discardPromiseResolver = null;
        }
        this.#pendingDiscardPromise = null;
    }

    cancelDiscard() {
        this.showDiscardDialog = false;
        Store.viewMode.set('editing');
        if (this.discardPromiseResolver) {
            this.discardPromiseResolver(false);
            this.discardPromiseResolver = null;
        }
        this.#pendingDiscardPromise = null;
    }

    updateCloneFragmentInternal(event) {
        this.titleClone = event.target.value;
    }

    updateFragment({ target, detail, values }) {
        const fieldName = target.dataset.field;
        let value = values;
        if (!value) {
            value = target.value || detail?.value || target.checked;
            value = target.multiline ? value?.split(',') : [value ?? ''];
        }

        this.fragmentStore.updateField(fieldName, value);
        if (fieldName === 'promoCode') {
            this.querySelector('merch-card-editor')?.refreshRenderedPrices?.();
        }
    }

    get canDeleteFragment() {
        return canManagePromotions() || !this.isPromoVariationFragment();
    }

    /**
     * Paths of the variations deleted with the open fragment: its locale and grouped variations and
     * its promo variations, once the pending promo variation probe has settled. A variation deletes
     * only its own promo variations; a grouped variation also lists its own.
     * @param {Object} fragment the fragment to delete, captured before any await
     * @param {boolean} isVariation
     * @returns {Promise<string[]>} rejects when the promo variation probe failed
     */
    async #resolveVariationsToDelete(fragment, isVariation) {
        if (isVariation && !Fragment.isGroupedVariationPath(fragment.path)) return [];
        if (this.#pendingPromoRefresh?.fragmentId === fragment.id) await this.#pendingPromoRefresh.promise;
        const promoVariationPaths = fragment.listPromoVariations().map((variation) => variation.path);
        const fieldVariations = isVariation ? [] : fragment.getVariations();
        return [...new Set([...fieldVariations, ...promoVariationPaths])];
    }

    async deleteFragment() {
        if (!this.canDeleteFragment) {
            this.variationsToDelete = [];
            showToast('You do not have permission to delete promo variations.', 'negative');
            return;
        }
        const fragment = this.fragment;
        const isVariation = this.editorContextStore.isVariation(fragment.id);
        const request = ++this.#deleteDialogRequest;
        this.variationsToDelete = [];
        this.deleteImpact = null;
        this.deleteImpactLoading = true;
        this.showDeleteDialog = true;
        const variationsToDelete = await this.#resolveVariationsToDelete(fragment, isVariation).catch((error) => {
            console.error('Failed to probe promo variations:', error);
            return null;
        });
        if (request !== this.#deleteDialogRequest || !this.showDeleteDialog) return;
        if (!this.isConnected || this.fragment !== fragment) {
            this.cancelDelete();
            return;
        }
        if (!this.canDeleteFragment) {
            this.cancelDelete();
            showToast('You do not have permission to delete promo variations.', 'negative');
            return;
        }
        if (!variationsToDelete) {
            this.cancelDelete();
            showToast('Failed to check for promo variations. Please try again.', 'negative');
            return;
        }
        this.variationsToDelete = variationsToDelete;
        const load = this.#startDeleteImpactLoad(isVariation, this.variationsToDelete);
        this.deleteImpactPromise = load.promise;
        this.showDeleteDialog = true;
        this.deleteImpact = load.impact;
        this.deleteImpactLoading = load.loading;
    }

    /** Called on hover or focus of Delete, so the dialog opens with results. Resolves once the load settles. */
    async prefetchDeleteImpact() {
        if (!this.fragment || this.showDeleteDialog || !this.canDeleteFragment) return;
        const fragment = this.fragment;
        const isVariation = this.editorContextStore.isVariation(fragment.id);
        const variationsToDelete = await this.#resolveVariationsToDelete(fragment, isVariation).catch(() => null);
        if (
            !variationsToDelete ||
            !this.isConnected ||
            this.showDeleteDialog ||
            this.fragment !== fragment ||
            !this.canDeleteFragment
        )
            return;
        return this.#startDeleteImpactLoad(isVariation, variationsToDelete).promise;
    }

    /** Reuses a running or recent matching load (e.g. a prefetch) unless it failed or a save or delete made it stale. */
    #startDeleteImpactLoad(isVariation, variationsToDelete, retry = false) {
        const key = [getReferencesCacheGeneration(), this.fragment.id, isVariation, ...variationsToDelete].join('|');
        const current = this.#deleteImpactLoad;
        const reusable =
            current?.key === key &&
            Date.now() - current.startedAt < REFERENCES_CACHE_TTL_MS &&
            (current.loading || !current.failed);
        if (reusable) return current;
        current?.abortController.abort();
        const load = {
            key,
            startedAt: Date.now(),
            abortController: new AbortController(),
            impact: { checked: 0, total: variationsToDelete.length + 1 },
            loading: true,
            previousImpact: retry && current?.key === key && current.impact.referenceResults ? current.impact : undefined,
            parentLookup: retry && current?.key === key ? current.parentLookup : undefined,
        };
        this.#deleteImpactLoad = load;
        load.promise = this.#loadDeleteImpact(load, isVariation, variationsToDelete);
        return load;
    }

    #retryDeleteImpact() {
        if (
            !this.showDeleteDialog ||
            this.deleteImpactLoading ||
            this.deleteInProgress ||
            !this.deleteImpact?.failedTargets?.length
        )
            return;
        const isVariation = this.editorContextStore.isVariation(this.fragment.id);
        const retryingImpact = this.deleteImpact;
        const load = this.#startDeleteImpactLoad(isVariation, this.variationsToDelete, true);
        load.retryingImpact = retryingImpact;
        this.deleteImpactPromise = load.promise;
        this.#updateDeleteImpact(load, { loading: true });
    }

    #updateDeleteImpact(load, changes) {
        Object.assign(load, changes);
        if (this.#deleteImpactLoad !== load || !this.showDeleteDialog) return;
        const retrying = load.loading && Boolean(load.retryingImpact);
        this.deleteImpact = retrying ? load.retryingImpact : load.impact;
        this.deleteImpactLoading = load.loading;
        this.deleteImpactRetrying = retrying;
    }

    async #loadDeleteImpact(load, isVariation, variationsToDelete) {
        const { abortController } = load;
        const fragment = this.fragment;
        const isCurrent = () => this.#deleteImpactLoad === load && this.fragment?.id === fragment.id;
        const total = variationsToDelete.length + 1;
        try {
            const parentFetch =
                isVariation && !load.previousImpact
                    ? this.editorContextStore.getLocaleDefaultFragmentAsync().then(
                          (parent) => ({ parent }),
                          (error) => ({ error }),
                      )
                    : null;
            const { loadDeleteImpact, hasDeleteImpactFailures, withDeadline, DELETE_IMPACT_TIMEOUT_MS } = await import(
                './references/delete-impact.js'
            );
            if (!isCurrent()) return;
            const parentLookup =
                load.parentLookup ??
                (parentFetch
                    ? withDeadline(abortController, DELETE_IMPACT_TIMEOUT_MS, () => parentFetch).catch((error) => ({ error }))
                    : Promise.resolve({}));
            load.parentLookup = parentLookup;
            let pendingProgress = null;
            const flushProgress = () => {
                if (isCurrent() && load.loading)
                    this.#updateDeleteImpact(load, { impact: { ...load.impact, ...pendingProgress } });
                pendingProgress = null;
            };
            const [impact, { error: parentError }] = await Promise.all([
                loadDeleteImpact(this.repository, fragment, variationsToDelete, {
                    abortController,
                    previousImpact: load.previousImpact,
                    parentPath: parentLookup.then(({ parent }) => parent?.path),
                    onProgress: (progress) => {
                        if (!pendingProgress) requestAnimationFrame(flushProgress);
                        pendingProgress = { ...pendingProgress, ...progress };
                    },
                }),
                parentLookup,
            ]);
            if (!isCurrent()) return;
            if (parentError) console.error('Delete impact: parent lookup failed:', parentError);
            const settled = { ...impact, parentLookupFailed: Boolean(parentError) };
            this.#updateDeleteImpact(load, { impact: settled, failed: hasDeleteImpactFailures(settled) });
        } catch (error) {
            if (!isCurrent()) return;
            console.error('Failed to check what the delete affects:', error);
            this.#updateDeleteImpact(load, {
                impact: { buckets: [], checked: 0, total, failedTargets: [fragment.path, ...variationsToDelete] },
                failed: true,
            });
        } finally {
            if (isCurrent()) this.#updateDeleteImpact(load, { loading: false });
        }
    }

    #resetDeleteImpact() {
        this.#deleteDialogRequest++;
        this.#deleteImpactLoad?.abortController.abort();
        this.#deleteImpactLoad = null;
        this.deleteImpact = null;
        this.deleteImpactLoading = false;
        this.deleteImpactRetrying = false;
    }

    async confirmDelete() {
        if (this.deleteImpactLoading || this.deleteInProgress) return;
        if (!this.canDeleteFragment) {
            showToast('You do not have permission to delete promo variations.', 'negative');
            return;
        }
        this.deleteInProgress = true;
        document.addEventListener('keydown', this.#blockEscape, true);
        showToast('Deleting fragment...');
        const wasPromoVariation = this.isPromoVariationFragment();
        try {
            if (this.editorContextStore.isVariation(this.fragment.id)) {
                const localeDefaultFragment = await this.editorContextStore.getLocaleDefaultFragmentAsync();
                const { deleted, failedVariations, parentUpdateFailed } = await promotionsRepository.deletePromotionFragment(
                    this.repository,
                    this.fragment,
                    () =>
                        this.repository.deleteVariationFragment(this.fragment, {
                            localeDefaultFragment,
                            promoVariationPaths: this.variationsToDelete,
                        }),
                );
                if (!deleted) {
                    showToast('Failed to delete fragment', 'negative');
                    this.deleteInProgress = false;
                    return;
                }
                const issues = [];
                if (parentUpdateFailed) issues.push("the parent's variation reference wasn't updated");
                if (failedVariations.length > 0) issues.push(`${failedVariations.length} promo variation(s) failed to delete`);
                if (issues.length > 0) {
                    showToast(`Fragment deleted but ${issues.join(' and ')}`, 'warning');
                } else {
                    showToast('Fragment successfully deleted.', 'positive');
                }
            } else {
                await promotionsRepository.deletePromotionFragment(this.repository, this.fragment, () =>
                    this.repository.deleteFragmentWithVariations(this.fragment, this.variationsToDelete),
                );
            }
            Store.fragments.inEdit.set(null);
            Store.viewMode.set('default');
            await router.navigateToPage(wasPromoVariation ? PAGE_NAMES.PROMOTIONS_EDITOR : PAGE_NAMES.CONTENT)();
        } catch (error) {
            console.error('Error deleting fragment:', error);
            showToast('Failed to delete fragment', 'negative');
            this.deleteInProgress = false;
        } finally {
            document.removeEventListener('keydown', this.#blockEscape, true);
            this.showDeleteDialog = false;
            this.#resetDeleteImpact();
        }
    }

    #handleDeleteOverlayClosed(event) {
        if (event.target !== event.currentTarget) return;
        this.cancelDelete();
    }

    #blockEscape = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
    };

    cancelDelete() {
        if (this.deleteInProgress) return;
        this.showDeleteDialog = false;
        this.variationsToDelete = [];
        this.#resetDeleteImpact();
    }

    get isPromotionProject() {
        return this.fragment?.model?.id === PROMOTION_MODEL_ID || this.fragment?.model?.path === atob(PROMOTION_MODEL_ID);
    }

    get canDuplicateFragment() {
        return !this.isPromotionProject || canManagePromotions();
    }

    async showClone() {
        if (this.canDuplicateFragment && Store.editor.hasChanges) {
            const confirmed = await this.promptDiscardChanges();
            if (!confirmed) return;
        }
        if (!this.canDuplicateFragment) {
            showToast('You do not have permission to duplicate promotion projects.', 'negative');
            return;
        }
        this.showCloneDialog = true;
        Store.showCloneDialog.set(true);
    }

    showCreateVariation() {
        this.showCreateVariationDialog = true;
    }

    cancelCreateVariation() {
        this.showCreateVariationDialog = false;
    }

    async confirmClone() {
        if (!this.canDuplicateFragment) {
            showToast('You do not have permission to duplicate promotion projects.', 'negative');
            return;
        }
        const osi = this.fragment.getFieldValue('osi', 0);
        if (this.fragment.model.path === CARD_MODEL_PATH && !this.osiClone && !osi) {
            showToast('Please select an offer', 'negative');
            return;
        }

        try {
            this.cloneInProgress = true;
            await this.repository.copyFragment(this.titleClone, this.osiClone, this.tagsClone);
            this.cancelClone();
        } catch (error) {
            console.error('Error cloning fragment:', error);
        } finally {
            this.cloneInProgress = false;
        }
    }

    cancelClone() {
        this.showCloneDialog = false;
        Store.showCloneDialog.set(false);
        this.tagsClone = [];
        this.osiClone = null;
    }

    handleTagsChangeOnClone(e) {
        const value = e.target.getAttribute('value');
        this.tagsClone = value ? value.split(',') : [];
    }

    onOstSelectClone = ({ detail: { offerSelectorId, offer } }) => {
        if (!offer) return;
        this.osiClone = offerSelectorId;
    };

    async saveFragment() {
        try {
            const compareChartEditor = this.querySelector('mas-compare-chart-editor');
            let dirtyCardFragmentStores = [];
            if (compareChartEditor) {
                compareChartEditor.commitFeatureDrafts();
                dirtyCardFragmentStores = compareChartEditor.dirtyCardFragmentStores.filter(
                    (store) => store.get?.().hasChanges,
                );
            }
            if (
                (this.isPromoVariationFragment() ||
                    dirtyCardFragmentStores.some((store) => isPromoVariationPath(store.get().path))) &&
                !canEditPromotions()
            ) {
                showToast('You do not have permission to update promo variations.', 'negative');
                return;
            }
            if (this.#rejectEmptyRequiredFields()) return;
            if (this.fragment?.model?.path === CARD_MODEL_PATH) {
                migrateLegacyVariant(this.fragmentStore);
            }
            if (dirtyCardFragmentStores.length) showToast('Saving fragment...');
            for (const cardFragmentStore of dirtyCardFragmentStores) {
                const savedCard = await promotionsRepository.savePromotionFragment(this.repository, cardFragmentStore, {
                    withToast: false,
                    refetchEtag: false,
                });
                if (!savedCard) return;
            }
            Store.editor.referencedFragmentStoresHaveChanges.set(false);
            const savedFragment = await promotionsRepository.savePromotionFragment(this.repository, this.fragmentStore, {
                withToast: !dirtyCardFragmentStores.length,
                refetchEtag: false,
            });
            if (savedFragment) this.fragmentSaveCount += 1;
            if (dirtyCardFragmentStores.length && savedFragment) {
                showToast('Fragment successfully saved.', 'positive');
            }
        } catch (error) {
            console.error('Failed to save fragment:', error);
            showToast(`Failed to save fragment: ${error.message}`, 'negative');
            throw error;
        }
    }

    /** Shows an error when template-required fields are empty, or cannot be validated yet, as the card cannot be saved then. */
    #rejectEmptyRequiredFields() {
        const cardEditor = this.querySelector('merch-card-editor');
        const unvalidatedMessage = cardEditor?.unvalidatedRequiredFieldsMessage;
        if (unvalidatedMessage) {
            showToast(unvalidatedMessage, 'negative');
            return true;
        }
        const emptyRequiredFields = cardEditor?.emptyRequiredFields ?? [];
        if (!emptyRequiredFields.length) return false;
        showToast(`Fill in the required fields: ${emptyRequiredFields.join(', ')}.`, 'negative');
        return true;
    }

    get canPublishFragment() {
        if (this.isPromotionProject) {
            return canManagePromotions();
        }
        return canEditPromotions() || !this.isPromoVariationFragment();
    }

    async publishFragment() {
        if (!this.canPublishFragment) {
            showToast('You do not have permission to publish this content.', 'negative');
            return;
        }
        // Publishing a staged card saves its pending changes (clearStagedTag), so it needs the save validation.
        if (this.fragment?.isStaged && this.#rejectEmptyRequiredFields()) return;
        const refs = this.fragment?.getPublishableReferences?.() ?? { variations: [], cards: [] };
        try {
            let publishOptions;
            if (refs.variations.length || refs.cards.length) {
                const { MasPublishDialog } = await import('./publish/mas-publish-dialog.js');
                const result = await MasPublishDialog.show(refs);
                if (!result.confirmed) return;

                const anyStaged =
                    this.fragment.isStaged ||
                    [...refs.variations, ...refs.cards].some((variation) => {
                        if (!result.selectedIds.includes(variation.id)) return false;
                        const variationObj = new Fragment(variation);
                        return variationObj.isStaged;
                    });
                if (anyStaged) {
                    const { MasPublishStagedDialog } = await import('./publish/mas-publish-staged-dialog.js');
                    const resultStaged = await MasPublishStagedDialog.show(true);
                    if (!resultStaged.confirmed) return;
                }

                publishOptions = {
                    selectedRefIds: result.selectedIds,
                    allSelected: result.allSelected,
                };
            } else if (this.fragment.isStaged) {
                const { MasPublishStagedDialog } = await import('./publish/mas-publish-staged-dialog.js');
                const resultStaged = await MasPublishStagedDialog.show();
                if (!resultStaged.confirmed) return;
            }

            if (!this.canPublishFragment) {
                showToast('You do not have permission to publish this content.', 'negative');
                return;
            }
            await this.repository.publishFragment(this.fragment, publishOptions);
        } catch (error) {
            console.error('Failed to publish fragment:', error);
            showToast(`Failed to publish fragment: ${error.message}`, 'negative');
            throw error;
        }
    }

    async copyToUse() {
        const { code, richText, href } = generateLinkToUse(
            this.fragment,
            Store.search.get().path,
            PAGE_NAMES.CONTENT,
            'Failed to copy link to clipboard',
        );
        if (!code || !richText || !href) return;

        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([href], { type: 'text/plain' }),
                    'text/html': new Blob([richText], { type: 'text/html' }),
                }),
            ]);
            showToast('Link copied to clipboard', 'positive');
        } catch (e) {
            showToast('Failed to copy link to clipboard', 'negative');
        }
    }

    get deleteDialogHeading() {
        const title = this.fragment?.title?.trim();
        if (title) return `Delete "${title}"?`;
        if (this.editorContextStore.isVariation(this.fragment?.id)) return 'Delete this variation?';
        if (this.isCompareChart) return 'Delete this compare chart?';
        return this.fragment?.model?.path === COLLECTION_MODEL_PATH ? 'Delete this collection?' : 'Delete this card?';
    }

    get deleteConfirmationDialog() {
        if (!this.showDeleteDialog) return nothing;
        const deleteDisabled = this.deleteInProgress || this.deleteImpactLoading;
        return html`
            <sp-overlay
                type="modal"
                open
                receives-focus="auto"
                @sp-opened=${(event) => event.currentTarget.querySelector('#delete-dialog-heading').focus()}
                @sp-closed=${this.#handleDeleteOverlayClosed}
            >
                <sp-underlay open @click="${this.deleteInProgress ? undefined : this.cancelDelete}"></sp-underlay>
                <sp-dialog
                    class="delete-impact-dialog"
                    open
                    variant="confirmation"
                    aria-labelledby="delete-dialog-heading"
                    aria-describedby="delete-dialog-impact"
                    size=${this.deleteImpactLoading && !this.deleteImpactRetrying ? nothing : 'l'}
                    @sp-dialog-confirm="${this.confirmDelete}"
                    @sp-dialog-dismiss="${this.cancelDelete}"
                >
                    <h1 slot="heading" id="delete-dialog-heading" tabindex="-1">${this.deleteDialogHeading}</h1>
                    <mas-delete-impact
                        id="delete-dialog-impact"
                        .fragment=${this.fragment}
                        .variationsToDelete=${this.variationsToDelete}
                        .impact=${this.deleteImpact}
                        .loading=${this.deleteImpactLoading && !this.deleteImpactRetrying}
                        .retrying=${this.deleteImpactRetrying}
                        .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
                        @retry-failed-references=${() => this.#retryDeleteImpact()}
                    ></mas-delete-impact>
                    <sp-button
                        slot="button"
                        variant="secondary"
                        treatment="outline"
                        ?disabled=${this.deleteInProgress}
                        @click="${this.cancelDelete}"
                    >
                        Cancel
                    </sp-button>
                    <sp-button slot="button" variant="negative" ?disabled=${deleteDisabled} @click="${this.confirmDelete}">
                        Delete
                    </sp-button>
                </sp-dialog>
            </sp-overlay>
        `;
    }

    get discardConfirmationDialog() {
        if (!this.showDiscardDialog) return nothing;
        return html`
            <sp-underlay open @click="${this.cancelDiscard}"></sp-underlay>
            <sp-dialog
                open
                variant="confirmation"
                @sp-dialog-confirm="${this.discardConfirmed}"
                @sp-dialog-dismiss="${this.cancelDiscard}"
            >
                <h1 slot="heading">Confirm Discard</h1>
                <p>Are you sure you want to discard changes? This action cannot be undone.</p>
                <sp-button slot="button" variant="secondary" @click="${this.cancelDiscard}"> Cancel </sp-button>
                <sp-button slot="button" variant="accent" id="btnDiscard" @click="${this.discardConfirmed}">
                    Discard
                </sp-button>
            </sp-dialog>
        `;
    }

    get cloneConfirmationDialog() {
        if (!this.showCloneDialog) return nothing;
        const osiValues = this.fragment.getField('osi')?.values;
        return html`
            <sp-underlay open @click="${this.cancelClone}"></sp-underlay>
            <sp-dialog
                open
                variant="confirmation"
                class="clone-dialog"
                @sp-dialog-confirm="${this.confirmClone}"
                @sp-dialog-dismiss="${this.cancelClone}"
                @ost-offer-select="${this.onOstSelectClone}"
            >
                <h1 slot="heading">Confirm Cloning</h1>
                <p>Please enter new fragment title</p>
                <sp-textfield
                    placeholder="new fragment title"
                    id="new-fragment-title"
                    data-field="title"
                    value="${this.fragment.title}"
                    @input=${this.updateCloneFragmentInternal}
                ></sp-textfield>
                ${this.fragment.model.path === CARD_MODEL_PATH
                    ? html`
                          <sp-field-group>
                              <sp-field-label for="osi">OSI Search</sp-field-label>
                              <osi-field
                                  id="osi"
                                  .value=${osiValues?.length ? osiValues[0] : null}
                                  data-field="osi"
                              ></osi-field>
                          </sp-field-group>
                          <aem-tag-picker-field
                              label="Tags"
                              namespace="/content/cq:tags/mas"
                              multiple
                              value="${this.fragment.tags.map((tag) => tag.id).join(',')}"
                              @change=${this.handleTagsChangeOnClone}
                          ></aem-tag-picker-field>
                      `
                    : nothing}
                <sp-button slot="button" variant="secondary" @click="${this.cancelClone}"> Cancel </sp-button>
                <sp-button
                    slot="button"
                    variant="accent"
                    ?disabled=${this.cloneInProgress || !this.canDuplicateFragment}
                    @click="${this.confirmClone}"
                >
                    ${this.cloneInProgress
                        ? html`<sp-progress-circle indeterminate size="s"></sp-progress-circle>`
                        : html`Clone`}
                </sp-button>
            </sp-dialog>
        `;
    }

    get copyVariationDialog() {
        if (!this.showCreateVariationDialog) return nothing;
        const parentForVariation = this.localeDefaultFragment || this.fragment;
        return html`
            <mas-variation-dialog
                .fragment=${parentForVariation}
                .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
                @fragment-copied=${this.handleFragmentCopied}
                @cancel=${this.cancelCreateVariation}
            ></mas-variation-dialog>
        `;
    }

    handleFragmentCopied(e) {
        this.cancelCreateVariation();
        const copiedFragment = e.detail?.fragment;
        const parentFragment = e.detail?.parentFragment;
        if (copiedFragment?.id && parentFragment) {
            this.#pendingVariationParents.set(copiedFragment.id, parentFragment);
        }
        if (copiedFragment?.id) {
            const AemFragment = customElements.get('aem-fragment');
            if (AemFragment?.cache) {
                AemFragment.cache.add(copiedFragment);
            }
            router.navigateToFragmentEditor(copiedFragment.id);
        }
    }

    displayRegionalVarationInfo(clazz) {
        const localeCode = extractLocaleFromPath(this.fragment.path);
        if (!localeCode) return nothing;
        const [lang, country] = localeCode.split('_');
        if (!lang || !country) return nothing;
        return html`<div class="${clazz}">
            <span>Regional variation: <strong>${getCountryName(country)} (${lang.toUpperCase()})</strong></span>
        </div>`;
    }

    displayGroupedVariationInfo(clazz) {
        if (!Fragment.isGroupedVariationPath(this.fragment?.path)) return nothing;
        const pznTags = this.fragment.getFieldValues('pznTags') || [];
        if (pznTags.length === 0) return nothing;
        // Extract locale codes from tag paths like "/content/cq:tags/mas/locale/fr_FR"
        const localeCodes = pznTags.map((tag) => {
            const parts = tag.split('/');
            return parts[parts.length - 1];
        });
        return html`<div class="${clazz}">
            <span>Grouped variation: <strong>${localeCodes.join(', ')}</strong></span>
        </div>`;
    }

    get isPromoReadOnly() {
        return this.isPromoVariationFragment() && !canEditPromotions();
    }

    isPromoVariationFragment() {
        if (!this.fragment) return false;
        if (isPromoVariationPath(this.fragment.path)) return true;
        if (this.editorContextStore?.isPromoVariationByPath) return true;
        if (getPromotionTagFromFragment(this.fragment)) return true;
        return this.#matchesActivePromoVariationPath();
    }

    getActivePromotionTagId() {
        const promotion = Store.promotions.inEdit.get()?.get?.();
        if (!promotion) return null;
        const { promotion: promotionTags } = splitPromotionTagsFieldValues(promotion.getFieldValues('tags'));
        const first = promotionTags[0];
        return first ? normalizeTagId(first) : null;
    }

    #matchesActivePromoVariationPath() {
        const promoTag = this.getActivePromotionTagId();
        if (!promoTag || !this.fragment?.path) return false;
        const parent = this.localeDefaultFragment;
        if (parent?.path && buildPromoVariationPathForTag(parent.path, promoTag) === this.fragment.path) {
            return true;
        }
        return isPromoVariationPath(this.fragment.path);
    }

    #formatPromoLabel(rawName) {
        if (!rawName) return '';
        return rawName
            .split('/')
            .pop()
            .split(/[-_]/)
            .filter(Boolean)
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(' ');
    }

    #promoVariationGeoCodes() {
        const pznTags = this.fragment.getFieldValues('pznTags') || [];
        return pznTags.filter((tag) => isGeoTag(tag)).map((tag) => tag.split('/').pop());
    }

    displayPromoVariationInfo(clazz) {
        const promotionTagId = getPromotionTagFromFragment(this.fragment) || this.getActivePromotionTagId();
        const promotionName =
            this.fragment.getCurrentTagTitle(TAG_PROMOTION_PREFIX) ||
            (promotionTagId ? this.#formatPromoLabel(getPromoNameFromTag(promotionTagId)) : '') ||
            this.#formatPromoLabel(getPromoNameFromPromoVariationPath(this.fragment.path)) ||
            Store.promotions.inEdit.get()?.get?.()?.title ||
            'Promotion';
        const geoCodes = this.#promoVariationGeoCodes();
        const groupedVariationTags = Fragment.isGroupedVariationPath(this.fragment.path)
            ? getPromoVariationPersonalizationTagLabels(this.fragment)
            : '';
        return html`<div class="${clazz}">
            <span>Promo variation: <strong>${promotionName}</strong></span>
            ${geoCodes.length
                ? html`<span class="preview-header-geos">Geos: <strong>${geoCodes.join(', ')}</strong></span>`
                : nothing}
            ${groupedVariationTags
                ? html`<span class="preview-header-geos">Grouped variation: <strong>${groupedVariationTags}</strong></span>`
                : nothing}
        </div>`;
    }

    get promoVariationGeosTemplate() {
        const geoCodes = this.#promoVariationGeoCodes();
        if (!geoCodes.length) return nothing;
        return html`<div class="locale-variation-header">
            <span>Geos: <strong>${geoCodes.join(', ')}</strong></span>
        </div>`;
    }

    displayBaselineInfo(clazz) {
        const { template, productArrangementCode, marketSegment } = parseBaselinePath(this.fragment.path) ?? {};
        const templateLabel = VARIANTS.find(({ value }) => value === template)?.label ?? template;
        return html`<div class="${clazz}">
            <section class="baseline-banner" aria-label="Baseline">
                <div class="baseline-banner-header">
                    <sp-badge size="s" variant="purple">Baseline</sp-badge>
                    <span class="baseline-banner-hint">Cards with this offer and template inherit its values (if enabled)</span>
                </div>
                <dl class="baseline-banner-details">
                    <div>
                        <dt>Template</dt>
                        <dd>${templateLabel}</dd>
                    </div>
                    <div>
                        <dt>PA code</dt>
                        <dd>${productArrangementCode}</dd>
                    </div>
                    <div>
                        <dt>Market segment</dt>
                        <dd>${(marketSegment ?? DEFAULT_MARKET_SEGMENT).toUpperCase()}</dd>
                    </div>
                </dl>
            </section>
        </div>`;
    }

    variationTypeHeader(clazz) {
        if (!this.fragment) return nothing;
        if (Fragment.isBaselinePath(this.fragment.path)) {
            return this.displayBaselineInfo(clazz);
        }
        if (this.isPromoVariationFragment()) {
            return this.displayPromoVariationInfo(clazz);
        }
        if (Fragment.isGroupedVariationPath(this.fragment.path)) {
            return this.displayGroupedVariationInfo(clazz);
        }
        return this.displayRegionalVarationInfo(clazz);
    }

    showsPreviewVariationTypeHeader() {
        if (!this.fragment) return false;
        if (Fragment.isBaselinePath(this.fragment.path)) return true;
        if (this.isPromoVariationFragment()) return true;
        return this.editorContextStore.isVariation(this.fragment.id);
    }

    get previewVariationHeader() {
        if (!this.showsPreviewVariationTypeHeader()) {
            return nothing;
        }
        return this.variationTypeHeader('preview-header');
    }

    get localeVariationHeader() {
        if (!this.fragment) {
            return nothing;
        }
        if (Fragment.isBaselinePath(this.fragment.path)) {
            return this.displayBaselineInfo('locale-variation-header');
        }
        if (this.isPromoVariationFragment()) {
            return this.promoVariationGeosTemplate;
        }
        if (!this.editorContextStore.isVariation(this.fragment.id)) {
            return nothing;
        }
        return this.variationTypeHeader('locale-variation-header');
    }

    /** A deprecated locale (regional) variation: neither a promo nor a grouped variation. */
    get isLocaleVariation() {
        if (!this.fragment || this.isPromoVariationFragment()) return false;
        if (Fragment.isGroupedVariationPath(this.fragment.path)) return false;
        return this.editorContextStore.isVariation(this.fragment.id);
    }

    get localeVariationDeprecationNotice() {
        if (!this.isLocaleVariation) return nothing;
        return html`<div class="locale-variation-deprecation-notice" role="status">
            <sp-icon-alert class="locale-variation-deprecation-notice-icon"></sp-icon-alert>
            <span class="locale-variation-deprecation-notice-message">${LOCALE_VARIATION_DEPRECATION_MESSAGE}</span>
        </div>`;
    }

    #handleGroupedPreviewLocaleChange = (event) => {
        // Grouped preview locale is ephemeral UI state; keep its picker `change` from leaking to any
        // ancestor listener. Setting previewLocaleOverride re-prices the card and fires
        // preview-locale-change (which re-resolves the preview). It must NOT write Store.search.region
        // — that is URL-hash-synced and would trigger a regional-variation load.
        event.stopPropagation();
        const editor = document.querySelector('merch-card-editor');
        if (!editor) return;
        editor.previewLocaleOverride = event.target.value || null;
    };

    #handlePreviewLocaleChange = (event) => {
        if (!this.fragmentStore?.previewStore) return;
        const localeValue = event.detail?.value ?? null;
        const changed = this.fragmentStore.previewStore.setPreviewLocaleOverride(localeValue);
        if (!changed) return;
        if (localeValue) void this.repository?.loadPreviewPlaceholders(localeValue);
        this.fragmentStore.previewStore.resolveFragment();
        this.requestUpdate();
    };

    get groupedPreviewLocaleSelector() {
        const editor = document.querySelector('merch-card-editor');
        const locales = editor?.groupedPreviewLocales || [];
        if (!locales.length) return nothing;

        const selectedLocale = editor?.previewLocaleOverride || locales[0].code;

        return html`
            <div class="preview-locale-panel">
                <sp-field-label for="grouped-preview-locale">Preview card for:</sp-field-label>
                <sp-picker
                    id="grouped-preview-locale"
                    value="${selectedLocale}"
                    @change=${this.#handleGroupedPreviewLocaleChange}
                >
                    ${locales.map((locale) => html`<sp-menu-item value="${locale.code}">${locale.label}</sp-menu-item>`)}
                </sp-picker>
            </div>
        `;
    }

    get localeDefaultLocaleLabel() {
        if (!this.localeDefaultFragment) return '';
        const localeCode = extractLocaleFromPath(this.localeDefaultFragment.path);
        if (!localeCode) return '';
        const [lang, country] = localeCode.split('_');
        return `: Default ${country} (${lang.toUpperCase()})`;
    }

    get derivedFromContainer() {
        if (!this.fragment || !this.localeDefaultFragment || this.localeDefaultFragment.id === this.fragment.id) {
            return nothing;
        }

        return html`
            <div class="derived-from-container">
                <div class="derived-from-header">
                    <div class="derived-from-label">
                        <sp-icon size="s"> ${branch2Icon} </sp-icon>
                        <span>Derived from default fragment</span>
                    </div>
                    <a
                        href=${buildEditorHref(this.localeDefaultFragment)}
                        @click=${this.#handleLocaleDefaultLinkClick}
                        class="derived-from-link clickable"
                    >
                        <span>View default</span>
                        <sp-icon-open-in size="s"></sp-icon-open-in>
                    </a>
                </div>
                <a
                    href=${buildEditorHref(this.localeDefaultFragment)}
                    @click=${this.#handleLocaleDefaultLinkClick}
                    class="derived-from-content clickable"
                >
                    ${this.localeDefaultFragment.title}${this.localeDefaultLocaleLabel}
                </a>
            </div>
        `;
    }

    get orphanGroupedVariationState() {
        if (!this.groupedVariationOrphanMessage) return null;

        return html`
            <div id="orphan-grouped-variation-panel" class="empty-state" role="alert" aria-live="polite">
                <sp-icon-alert class="orphan-icon"></sp-icon-alert>
                <h2>Parent reference missing for this grouped variation.</h2>
                <p class="empty-state-subtitle">${this.groupedVariationOrphanMessage}</p>
                <p class="empty-state-subtitle">Please contact #merch-at-scale on Slack for assistance.</p>
            </div>
        `;
    }

    get relatedVariationsTargetFragment() {
        if (!this.fragment) return null;
        const isVariation = this.editorContextStore.isVariation(this.fragment?.id);
        if (!isVariation) return this.fragment;
        return this.localeDefaultFragment ? new Fragment(this.localeDefaultFragment) : null;
    }

    get relatedVariationsSection() {
        if (!this.fragment || isPromoVariationPath(this.fragment.path)) return nothing;
        const target = this.relatedVariationsTargetFragment;
        return html`<mas-related-variations
            .fragment=${this.fragment}
            .targetFragment=${target}
            .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
            .isPromoVariation=${this.isPromoVariationFragment()}
            .repository=${this.repository}
            .localeVariationCount=${target?.getLocaleVariationCount() ?? 0}
            .promoVariationCount=${target?.getPromoVariationCount() ?? 0}
            .groupedVariationCount=${target?.getGroupedVariationCount() ?? 0}
        ></mas-related-variations>`;
    }

    get authorPath() {
        if (!this.fragment) return nothing;
        const modelName = MODEL_WEB_COMPONENT_MAPPING[this.fragment.model.path] || 'fragment';

        if (this.fragment.model.path === COLLECTION_MODEL_PATH) {
            let fragmentParts = '';
            if (Fragment.isGroupedVariationPath(this.fragment.path) && this.localeDefaultFragment) {
                const pathParts = this.fragment.path?.split('/') || [];
                const masIndex = pathParts.indexOf('mas');
                const surfaceFromPath = masIndex >= 0 && pathParts[masIndex + 1] ? pathParts[masIndex + 1].toUpperCase() : '';
                const search = Store.search.get();
                const searchSurface = search?.path ? String(search.path).toUpperCase() : '';
                const surface = searchSurface || surfaceFromPath;
                fragmentParts = surface ? `${surface} / ${this.localeDefaultFragment.title}` : this.localeDefaultFragment.title;
            } else {
                fragmentParts = getFragmentPartsToUse(this.fragment, Store.search.value.path).fragmentParts || '';
            }
            if (!fragmentParts) return nothing;
            return html`<p id="author-path">${formatAuthorPath(modelName, fragmentParts)}</p>`;
        }

        const pathParts = this.fragment.path?.split('/') || [];
        const masIndex = pathParts.indexOf('mas');
        const surface = masIndex >= 0 && pathParts[masIndex + 1] ? pathParts[masIndex + 1].toUpperCase() : '';

        const variantCode = normalizeVariantName(this.fragment.getField('variant')?.values[0]);
        const variantLabel = VARIANTS.find((v) => v.value === variantCode)?.label || '';
        const customerSegment = this.fragment.getCurrentTagTitle('customer_segment') || '';
        const marketSegment = this.fragment.getCurrentTagTitle('market_segment') || '';
        const productCode =
            this.fragment.getCurrentTagTitle(MAS_PRODUCT_CODE_PREFIX) ||
            this.fragment.getTagTitle(MAS_PRODUCT_CODE_PREFIX) ||
            '';
        const promotion = this.fragment.getCurrentTagTitle(TAG_PROMOTION_PREFIX) || '';

        const buildPart = (part) => (part ? ` / ${part}` : '');
        const fragmentParts = `${surface}${buildPart(variantLabel)}${buildPart(customerSegment)}${buildPart(marketSegment)}${buildPart(productCode)}${buildPart(promotion)}`;

        return html`<p id="author-path">${formatAuthorPath(modelName, fragmentParts)}</p>`;
    }

    // Collections and projects that reference the open card or collection; other models have none.
    get relatedArtifactsSection() {
        const modelPath = this.fragment?.model?.path;
        if (modelPath !== CARD_MODEL_PATH && modelPath !== COLLECTION_MODEL_PATH) return nothing;
        return html`<mas-related-artifacts
            .fragment=${this.fragment}
            .repository=${this.repository}
            .saveCount=${this.fragmentSaveCount}
        ></mas-related-artifacts>`;
    }

    // Pages that serve the open fragment, from CDN traffic.
    get relatedPagesSection() {
        if (!this.fragment) return nothing;
        return html`<mas-related-pages .fragment=${this.fragment}></mas-related-pages>`;
    }

    get fragmentEditor() {
        if (!this.fragment) return nothing;

        let editorContent = nothing;

        switch (this.fragment.model.path) {
            case CARD_MODEL_PATH:
                editorContent = html`
                    <merch-card-editor
                        .fragmentStore=${this.fragmentStore}
                        .updateFragment=${this.updateFragment}
                        .localeDefaultFragment=${this.localeDefaultFragment}
                        .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
                        .promotionGeoOptions=${this.promotionGeoOptions}
                        .disabledPromoGeoOptions=${this.disabledPromoGeoOptions}
                        @preview-locale-change=${this.#handlePreviewLocaleChange}
                    ></merch-card-editor>
                `;
                break;
            case COLLECTION_MODEL_PATH:
                editorContent = this.isCompareChart
                    ? html`
                          <mas-compare-chart-editor
                              .fragmentStore=${this.fragmentStore}
                              .updateFragment=${this.updateFragment}
                              .localeDefaultFragment=${this.localeDefaultFragment}
                              .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
                          ></mas-compare-chart-editor>
                      `
                    : html`
                          <merch-card-collection-editor
                              .fragmentStore=${this.fragmentStore}
                              .updateFragment=${this.updateFragment}
                              .localeDefaultFragment=${this.localeDefaultFragment}
                              .isVariation=${this.editorContextStore.isVariation(this.fragment?.id)}
                          ></merch-card-collection-editor>
                      `;
                break;
        }

        return html`
            ${this.derivedFromContainer} ${this.localeVariationDeprecationNotice}
            ${this.isPromoReadOnly
                ? html`<p role="status">Read-only: you do not have permission to edit promo variations.</p>`
                : nothing}
            <div
                class=${`section${this.isCompareChart ? ' compare-chart-section' : ''}${this.fragment.model.path === CARD_MODEL_PATH ? ' card-editor-section' : ''}`}
                ?inert=${this.isPromoReadOnly}
            >
                ${this.isCompareChart ? nothing : this.authorPath} ${this.localeVariationHeader} ${editorContent}
            </div>
        `;
    }

    #handlePreviewError = (e) => {
        let defaultErrorMessage = 'Card failed to load';
        if (!/hydrate\: no template/.test(e.detail?.message)) {
            defaultErrorMessage = e.detail?.message;
        }
        this.previewError = defaultErrorMessage;
    };

    #clearPreviewError = () => {
        this.previewError = null;
    };

    get previewErrorMessages() {
        if (!this.previewError) return nothing;
        return html`<div class="preview-error-item">
            <sp-icon-alert class="price-error-icon"></sp-icon-alert>
            <span>${this.previewError}</span>
        </div>`;
    }

    get countdownPreviewNotice() {
        const preview = this.fragmentStore?.previewStore?.value;
        if (!this.previewResolved || !hasCountdownSentinel(preview?.fields)) return nothing;
        const instant = getService()?.settings?.instant;
        const now = instant ? Date.parse(instant) : Date.now();
        const notice = countdownNotice(preview, now, preview.previewLocale || Store.localeOrRegion());
        if (!notice) return nothing;
        return html`<sp-help-text id="countdown-preview-notice" role="status" icon
                >Countdown timer: ${notice.text}</sp-help-text
            >
            ${notice.state === 'lookup-failed'
                ? html`<sp-button
                      size="s"
                      variant="secondary"
                      @click=${() => this.fragmentStore.previewStore.resolveFragment(true)}
                      >Retry countdown preview</sp-button
                  >`
                : nothing}`;
    }

    get previewColumn() {
        if (!this.fragment) return nothing;
        if (this.fragment.model.path === COLLECTION_MODEL_PATH) {
            const isGroupedVariation =
                this.editorContextStore.isVariation(this.fragment.id) && Fragment.isGroupedVariationPath(this.fragment.path);
            // Pages request collections directly, so a collection -- compare charts included -- has
            // external usage and internal references of its own; grouped variations also list their
            // sibling variations. Related pages always renders where usage can be fetched, so only
            // without it could the column be empty.
            if (!isGroupedVariation && !canFetchFragmentUsage()) return nothing;
            return html`<div id="preview-column">
                ${isGroupedVariation ? this.relatedVariationsSection : nothing} ${this.relatedArtifactsSection}
                ${this.relatedPagesSection}
            </div>`;
        }
        if (this.fragment.model.path !== CARD_MODEL_PATH) return nothing;

        if (!this.previewResolved) {
            return this.previewSkeleton;
        }

        const attrs = this.previewAttributes;
        const borderAttrs = this.previewBorderColorAttributes;
        const cssProps = this.previewCSSCustomProperties;
        const whatsIncludedDividerAttr = this.previewWhatsIncludedDividerAttribute;

        const previewFragment = this.fragmentStore?.previewStore?.value;
        prepopulateFragmentCache(this.fragment.id, previewFragment);

        return html`
            <div id="preview-column">
                <div id="preview-wrapper">
                    ${this.previewVariationHeader} ${this.groupedPreviewLocaleSelector}
                    <div class="preview-content columns mas-fragment">
                        <sp-theme color="light" scale="medium" system="${getSpectrumVersion(attrs.variant)}">
                            <merch-card
                                variant=${attrs.variant || nothing}
                                size=${attrs.size || nothing}
                                name=${attrs.name || nothing}
                                border-color=${borderAttrs.borderColor || nothing}
                                whats-included-divider-color=${whatsIncludedDividerAttr || nothing}
                                background-image=${attrs.backgroundImage || nothing}
                                stock-offer-osis=${attrs.stockOfferOsis || nothing}
                                checkbox-label=${attrs.checkboxLabel || nothing}
                                storage=${attrs.storage || nothing}
                                daa-lh=${attrs.analyticsId || nothing}
                                ?gradient-border=${borderAttrs.gradientBorder}
                                .heightSync=${false}
                                style=${cssProps || nothing}
                                @mas:error=${this.#handlePreviewError}
                                @aem:load=${this.#clearPreviewError}
                            >
                                <aem-fragment ?author=${true} loading="cache" fragment="${this.fragment.id}"></aem-fragment>
                            </merch-card>
                        </sp-theme>
                        ${this.countdownPreviewNotice} ${this.previewErrorMessages}
                    </div>
                </div>
                ${this.relatedVariationsSection} ${this.relatedArtifactsSection} ${this.relatedPagesSection}
            </div>
        `;
    }

    get missingVariationState() {
        if (this.fragmentId && this.fragment?.id !== this.fragmentId) return null;

        if (this.editorContextStore.isGroupedVariationByPath && this.fragment) {
            const groupedLocales = getGroupedPreviewLocaleCodes(this.fragment);
            const previewLocale = Store.search.value.region || Store.filters.value.locale;
            if (groupedLocales.includes(previewLocale)) {
                return null;
            }
        }

        const currentLocale = Store.localeOrRegion();
        const fragmentLocale = extractLocaleFromPath(this.fragment?.path);

        if (fragmentLocale && currentLocale !== fragmentLocale) {
            if (!this.editorContextStore.isFragmentTranslatable) return null;

            let hasVariation = false;
            if (this.editorContextStore.isGroupedVariationByPath || this.editorContextStore.isPromoVariationByPath) {
                const translatedLocales = Store.fragmentEditor.translatedLocales.get();
                if (!translatedLocales) return null;
                hasVariation = translatedLocales.some((t) => t.locale === currentLocale);
            } else {
                const variations = this.fragment?.listLocaleVariations() || [];
                hasVariation = variations.some((v) => extractLocaleFromPath(v.path) === currentLocale);
            }

            if (!hasVariation) {
                const targetLocale = getLocaleByCode(currentLocale);
                const targetCountryName = getCountryName(targetLocale.country);

                return html`
                    <div id="missing-variation-panel" class="empty-state">
                        <sp-icon-translate class="translation-icon"></sp-icon-translate>
                        <h2>
                            This card hasn't been translated into ${targetCountryName} (${targetLocale.lang.toUpperCase()}) yet.
                        </h2>
                        <p class="empty-state-subtitle">
                            Create a new translation project or view the United States (EN) version.
                        </p>
                        <div class="empty-state-actions">
                            <sp-button id="view-source-fragment" variant="secondary" @click="${this.viewSourceFragment}">
                                View United States (EN) version
                            </sp-button>
                            <sp-button id="create-translation-project" variant="accent" @click="${this.goToTranslationEditor}">
                                Create translation project
                            </sp-button>
                        </div>
                    </div>
                `;
            }
        }
        return null;
    }

    async viewSourceFragment() {
        Store.editor.resetChanges();
        Store.search.set((prev) => ({ ...prev, region: null }));
        if (this.editorContextStore.isGroupedVariationByPath) {
            const translatedLocales = Store.fragmentEditor.translatedLocales.get();
            const enUsTranslation = translatedLocales?.find((t) => t.locale === 'en_US');
            const enUsFragmentId = enUsTranslation?.id;
            if (enUsFragmentId && enUsFragmentId !== this.fragment?.id) {
                Store.filters.set((prev) => ({ ...prev, locale: 'en_US' }));
                await router.navigateToFragmentEditor(enUsFragmentId);
                return;
            }
        }
        const fragmentLocale = extractLocaleFromPath(this.fragment?.path) ?? 'en_US';
        Store.filters.set((prev) => ({ ...prev, locale: fragmentLocale }));
    }

    async goToTranslationEditor() {
        const targetLocale = Store.localeOrRegion();
        // Get en_US fragment path from translatedLocales store
        const translatedLocales = Store.fragmentEditor.translatedLocales.get();
        const enUsTranslation = translatedLocales?.find((t) => t.locale === 'en_US');
        const fragmentPath = enUsTranslation?.path;
        await router.navigateToTranslationEditor({
            targetLocale,
            fragmentPath,
            isCollection: this.fragment?.model?.path === COLLECTION_MODEL_PATH,
        });
    }

    render() {
        if (!this.fragment || this.initState === MasFragmentEditor.INIT_STATE.LOADING) {
            return this.editorSkeleton;
        }

        const orphanGroupedVariation = this.orphanGroupedVariationState;
        if (orphanGroupedVariation) {
            return html`
                ${this.styles}
                <div id="fragment-editor">${orphanGroupedVariation}</div>
            `;
        }

        const missingVariation = this.missingVariationState;
        if (missingVariation) {
            return html`
                ${this.styles}
                <div id="fragment-editor">${missingVariation} ${this.copyVariationDialog}</div>
            `;
        }

        return html`
            ${this.styles}
            <div id="fragment-editor" class=${this.isCompareChart ? 'compare-chart-editor' : ''}>
                <div
                    id="editor-content"
                    class=${this.isCompareChart
                        ? 'compare-chart-content'
                        : this.#isFullWidthContent
                          ? 'full-width-content'
                          : ''}
                >
                    <div id="form-column" class=${this.isCompareChart ? 'compare-chart-column' : ''}>
                        ${this.fragmentEditor}
                    </div>
                    ${this.previewColumn}
                </div>
                ${this.deleteConfirmationDialog} ${this.discardConfirmationDialog} ${this.cloneConfirmationDialog}
                ${this.copyVariationDialog}
            </div>
        `;
    }
}

customElements.define('mas-fragment-editor', MasFragmentEditor);
