import { LitElement, html, nothing } from 'lit';
import { styleMap } from 'lit/directives/style-map.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { ColumnResizeController, columnResizeStyles } from '../common/column-resize-controller.js';
import Store from '../store.js';
import { styles } from './mas-bulk-edit-editor.css.js';
import StoreController from '../reactivity/store-controller.js';
import { FragmentStore } from '../reactivity/fragment-store.js';
import { Fragment } from '../aem/fragment.js';
import { filterByTags } from '../aem/aem.js';
import router from '../router.js';
import { BULK_EDIT_PROJECT_MODEL_ID, BULK_EDIT_STATUS, BULK_PUBLISH_STATUS, PAGE_NAMES, QUICK_ACTION } from '../constants.js';
import { showToast } from '../utils.js';
import { confirmation } from '../mas-confirm-dialog.js';
import { getFromFragmentCache, removeFromFragmentCache, MasRepository } from '../mas-repository.js';
import {
    formatProjectDate,
    getSearchSurface,
    trackPendingProject,
    untrackPendingProject,
} from '../common/utils/project-list-utils.js';
import {
    SEARCH_FIELDS,
    buildSearchRow,
    findSearchRows,
    highlightSearchText,
    loadSearchVariations,
} from './bulk-edit-search.js';
import { VARIATION_TABS } from '../editors/variation-utils.js';
import { fragmentIsPromoVariation } from '../promotions/promotion-model.js';
import { renderCopyableValue } from '../common/utils/render-utils.js';
import { buildEditorHref } from '../common/utils/editor-link.js';
import {
    buildBulkEditProjectPayload,
    buildBulkEditConfigurationFields,
    isBulkEditProjectTitleTaken,
    isValidBulkEditProjectTitle,
    loadBulkEditProjects,
    prepareBulkEditReplacement,
    startBulkEditReplacement,
    readBulkEditReplacement,
    publishBulkEditProject,
    createBulkEditPublishProject,
    readBulkEditPublication,
    getBulkEditUndoTargets,
    getBulkEditModifiedFragments,
    saveBulkEditFragmentVersions,
    restoreBulkEditFragment,
} from './bulk-edit-repository.js';
import { SAVE_SVG, DELETE_SVG } from '../bulk-publish/bulk-publish-icons.js';
import '../bulk-publish/mas-bulk-publish-delete-dialog.js';
import '../mas-quick-actions.js';
import './mas-bulk-edit-filters.js';

const TITLE_TAKEN_MESSAGE = 'A project with this title already exists.';
const EXECUTION_TITLES = {
    preparing: 'Preparing replacements',
    applying: 'Applying replacements',
    applied: 'Changes applied to preview',
    failed: 'Replacement results could not be verified',
    publishing: 'Publishing project',
    published: 'Project published successfully',
    'publish-failed': 'Publication could not be verified',
    undoing: 'Reverting changes',
    'undo-failed': 'Revert incomplete',
};
const RESULT_COLUMNS = [
    { value: 'offer', label: 'Offer' },
    { value: 'fragmentTitle', label: 'Fragment title' },
    { value: 'offerId', label: 'Offer ID' },
    { value: 'prices', label: 'Prices' },
    { value: 'ctas', label: 'Button label' },
    { value: 'callout', label: 'Callout text' },
    { value: 'fragmentDescription', label: 'Fragment description' },
    { value: 'promoText', label: 'Promo text' },
    { value: 'subtitle', label: 'Subtitle' },
    { value: 'tags', label: 'Tags' },
    { value: 'offerType', label: 'Offer type' },
    { value: 'cardTitle', label: 'Card title' },
    { value: 'description', label: 'Product description' },
    { value: 'features', label: 'Features' },
    { value: 'compareChart', label: 'Compare chart' },
    { value: 'shortDescription', label: 'Short description' },
    { value: 'promoCode', label: 'Promo code' },
    { value: 'status', label: 'Status' },
];

class MasBulkEditEditor extends LitElement {
    static styles = [
        styles,
        columnResizeStyles(
            RESULT_COLUMNS.map(({ value }) => ({ key: value })),
            { match: 'class' },
        ),
    ];

    columnResize = new ColumnResizeController(this);

    static properties = {
        projectTitle: { state: true },
        hasChanges: { state: true },
        loading: { state: true },
        loadFailed: { state: true },
        saving: { state: true },
        saveDialogOpen: { state: true },
        deleteDialogOpen: { state: true },
        findText: { state: true },
        replaceText: { state: true },
        searchFields: { state: true },
        matchCase: { state: true },
        searchResults: { state: true },
        searchedQuery: { state: true },
        searching: { state: true },
        hasMoreResults: { state: true },
        fragmentsFailed: { state: true },
        expandedRows: { state: true },
        variationStates: { state: true },
        selectedFragments: { state: true },
        fragmentVersions: { state: true },
        resultFilters: { state: true },
        fragmentPickerOpen: { state: true },
        pickerSelection: { state: true },
        pickerQuery: { state: true },
        pickerPage: { state: true },
        pickerPageSize: { state: true },
        selectedPage: { state: true },
        selectedPageSize: { state: true },
        selectedFilters: { state: true },
        selectedExpandedRows: { state: true },
        selectedVariationStates: { state: true },
        execution: { state: true },
        applying: { state: true },
        publishing: { state: true },
        undoing: { state: true },
        undoConfirming: { state: true },
        publishConfirming: { state: true },
    };

    inEdit = new StoreController(this, Store.bulkEditProjects.inEdit);
    projects = new StoreController(this, Store.bulkEditProjects.list.data);
    searchContext = new StoreController(this, Store.search);
    filters = new StoreController(this, Store.filters);

    #abortController = null;
    #searchCursor = null;
    #surface = null;
    #locale = null;
    #savedConfiguration;
    #savedTitle = '';
    #selectedPreviewRows = new Map();
    #pickerRows = new Map();
    #pickerContext = null;
    #cachedSearch = null;
    displayRows = [];
    searchSourceFields = [];
    selectableRows = [];
    selectedDisplayedCount = 0;
    selectedRows = [];
    pickerResults = [];
    pickerPageCount = 1;
    pickerFieldLabels = '';
    selectedDisplayRows = [];
    selectedPageCount = 1;
    constructor() {
        super();
        this.projectTitle = '';
        this.hasChanges = false;
        this.loading = false;
        this.loadFailed = false;
        this.saving = false;
        this.saveDialogOpen = false;
        this.deleteDialogOpen = false;
        this.findText = '';
        this.replaceText = '';
        this.searchFields = SEARCH_FIELDS.map(({ value }) => value);
        this.matchCase = false;
        this.searchResults = [];
        this.searchedQuery = '';
        this.searching = false;
        this.hasMoreResults = false;
        this.fragmentsFailed = false;
        this.expandedRows = new Set();
        this.variationStates = new Map();
        this.selectedFragments = new Map();
        this.fragmentVersions = new Map();
        this.pickerSelection = new Map();
        this.fragmentPickerOpen = false;
        this.pickerQuery = '';
        this.pickerPage = 1;
        this.pickerPageSize = 25;
        this.selectedPage = 1;
        this.selectedPageSize = 25;
        this.selectedFilters = { tagPaths: {}, tags: [], statuses: [], locales: null };
        this.selectedExpandedRows = new Set();
        this.selectedVariationStates = new Map();
        this.execution = null;
        this.applying = false;
        this.publishing = false;
        this.undoing = false;
        this.undoConfirming = false;
        this.publishConfirming = false;
        this.modifiedFragments = [];
        this.resultFilters = { tagPaths: {}, tags: [], statuses: [], locales: null };
        this.#savedConfiguration = JSON.stringify(this.configurationFields);
    }

    get repository() {
        return document.querySelector('mas-repository');
    }

    get project() {
        return this.inEdit.value;
    }

    get isNewProject() {
        return !this.project;
    }

    async connectedCallback() {
        super.connectedCallback();
        this.#abortController = new AbortController();
        this.#surface = getSearchSurface(this.searchContext.value?.path);
        const { signal } = this.#abortController;
        const projectId = Store.bulkEditProjects.projectId.get();
        if (!projectId) {
            Store.bulkEditProjects.inEdit.set(null);
            return;
        }
        this.loading = true;
        try {
            const fragment = (await getFromFragmentCache(projectId)) ?? (await this.repository.getFragmentById(projectId));
            if (signal.aborted) return;
            if (fragment.model?.id !== BULK_EDIT_PROJECT_MODEL_ID)
                throw new Error(`Fragment ${projectId} is not a bulk edit project`);
            const store = new FragmentStore(new Fragment(fragment));
            Store.bulkEditProjects.inEdit.set(store);
            this.projectTitle = store.get().getFieldValue('title') ?? '';
            this.#savedTitle = this.projectTitle;
            const project = store.get();
            this.findText = project.getFieldValue('searchTerm') ?? '';
            this.replaceText = project.getFieldValue('replaceTerm') ?? '';
            const savedFields = project.getField('fieldNames')?.values;
            if (savedFields) {
                const legacyScopes = { callout: 'calloutText', description: 'productDescription' };
                const scopes = savedFields.map((field) => legacyScopes[field] ?? field);
                this.searchFields = SEARCH_FIELDS.filter(({ value }) => scopes.includes(value)).map(({ value }) => value);
                if (savedFields.includes('badge')) {
                    showToast('Badge is no longer a supported Find field. Review Search in before continuing.', 'warning');
                }
            }
            const items = JSON.parse(project.getFieldValue('items') || '{}');
            this.fragmentVersions = new Map((items.fragmentVersions ?? []).map((version) => [version.id, version]));
            this.execution = items.execution ?? null;
            this.matchCase = items.matchCase ?? false;
            this.resultFilters = items.resultFilters ?? this.resultFilters;
            const selection = items.selection ?? [];
            const selected = [];
            for (let start = 0; start < selection.length; start += 8) {
                selected.push(
                    ...(await Promise.all(
                        selection
                            .slice(start, start + 8)
                            .map(
                                async ({ id }) =>
                                    (await getFromFragmentCache(id)) ?? (await this.repository.getFragmentById(id)),
                            ),
                    )),
                );
                if (signal.aborted) return;
            }
            this.selectedFragments = new Map(selected.map((fragment) => [fragment.id, fragment]));
            this.#savedConfiguration = JSON.stringify(this.configurationFields);
            this.loading = false;
            await this.updateComplete;
            if (!signal.aborted && !this.editLocked) await this.searchFragments();
        } catch (err) {
            if (signal.aborted) return;
            console.error('Failed to load bulk edit project:', err);
            this.loadFailed = true;
        } finally {
            if (!signal.aborted) this.loading = false;
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this.#abortController?.abort();
        this.fragmentPickerOpen = false;
        this.pickerSelection = new Map();
        this.#pickerRows = new Map();
        this.#pickerContext = null;
        this.#selectedPreviewRows = new Map();
        for (const state of this.selectedVariationStates.values()) state.controller.abort();
        this.resetSearch();
        this.selectedFragments = new Map();
        Store.bulkEditProjects.inEdit.set(null);
    }

    willUpdate(changed) {
        if (changed.has('searchFields')) {
            const fields = SEARCH_FIELDS.filter(({ value }) => this.searchFields.includes(value));
            this.searchSourceFields = fields.flatMap(({ fields }) => fields);
            this.pickerFieldLabels = fields.map(({ label }) => label.toLowerCase()).join(', ');
        }
        const surface = getSearchSurface(this.searchContext.value?.path);
        const surfaceChanged = this.#surface !== null && surface !== this.#surface;
        const locale = this.filters.value.locale;
        const localeChanged = this.#locale !== null && locale !== this.#locale;
        this.#surface = surface;
        this.#locale = locale;
        if (surfaceChanged || localeChanged || changed.has('findText')) this.resetSearch();
        else if (this.#searchCursor && (changed.has('searchFields') || changed.has('matchCase'))) {
            this.#searchCursor.pauseAutoLoad = true;
            this.filterSearchResults();
        }
        if (surfaceChanged && !this.editLocked) {
            this.#pickerContext = null;
            this.#selectedPreviewRows = new Map();
            this.closeFragmentPicker();
            this.updateSelection(new Map());
            this.resultFilters = { tagPaths: {}, tags: [], statuses: [], locales: null };
            this.selectedFilters = { tagPaths: {}, tags: [], statuses: [], locales: null };
            this.selectedExpandedRows = new Set();
            for (const state of this.selectedVariationStates.values()) state.controller.abort();
            this.selectedVariationStates = new Map();
        }
        if (
            [
                'projectTitle',
                'findText',
                'replaceText',
                'searchFields',
                'matchCase',
                'resultFilters',
                'selectedFragments',
                'fragmentVersions',
                'execution',
            ].some((key) => changed.has(key))
        ) {
            this.hasChanges =
                this.projectTitle !== this.#savedTitle || JSON.stringify(this.configurationFields) !== this.#savedConfiguration;
        }
        const pickerResultsChanged = changed.has('searchResults') || changed.has('pickerQuery');
        if (pickerResultsChanged) {
            const query = this.pickerQuery.trim().toLowerCase();
            this.pickerResults = query
                ? this.searchResults.filter(
                      (row) =>
                          row.text.fragmentTitle.toLowerCase().includes(query) || row.offerId.toLowerCase().includes(query),
                  )
                : this.searchResults;
        }
        if (pickerResultsChanged || changed.has('pickerPageSize')) {
            this.pickerPage = 1;
            this.pickerPageCount = Math.max(1, Math.ceil(this.pickerResults.length / this.pickerPageSize));
        }
        const pickerRowsChanged =
            pickerResultsChanged ||
            ['pickerPage', 'pickerPageSize', 'fragmentPickerOpen', 'expandedRows', 'variationStates', 'resultFilters'].some(
                (key) => changed.has(key),
            );
        if (pickerRowsChanged) {
            this.pickerPage = Math.min(this.pickerPageCount, Math.max(1, this.pickerPage));
            const rows = this.fragmentPickerOpen
                ? this.pickerResults.slice((this.pickerPage - 1) * this.pickerPageSize, this.pickerPage * this.pickerPageSize)
                : this.searchResults;
            this.displayRows = [];
            for (const row of rows) {
                this.displayRows.push(row);
                if (!this.expandedRows.has(row.id)) continue;
                const state = this.variationStates.get(row.id);
                this.displayRows.push({ id: `variations:${row.id}`, kind: 'variations', parent: row, state });
                if (state?.rows) {
                    const selectedLocales = this.resultFilters.locales;
                    const variations =
                        selectedLocales === null
                            ? state.rows[state.tab]
                            : state.rows[state.tab].filter((variation) =>
                                  variation.localeCodes.some((locale) => selectedLocales.includes(locale)),
                              );
                    this.displayRows[this.displayRows.length - 1].empty = !variations.length;
                    for (const [index, variation] of variations.entries()) {
                        this.displayRows.push({
                            ...variation,
                            variationClass: `variation-cell${index === 0 ? ' variation-first' : ''}${
                                index === variations.length - 1 ? ' variation-last' : ''
                            }`,
                        });
                    }
                }
            }
        }
        if (changed.has('selectedFragments')) {
            this.selectedRows = [...this.selectedFragments.values()].map((fragment) => {
                const row = this.#selectedPreviewRows.get(fragment.id);
                return row?.fragment === fragment ? row : buildSearchRow(fragment);
            });
        }
        if (changed.has('selectedFilters') || changed.has('selectedPageSize')) this.selectedPage = 1;
        if (
            [
                'selectedFragments',
                'selectedFilters',
                'selectedPage',
                'selectedPageSize',
                'selectedExpandedRows',
                'selectedVariationStates',
            ].some((key) => changed.has(key))
        ) {
            this.updateSelectedDisplayRows();
        }
        const selectableRowsChanged = pickerRowsChanged || changed.has('selectedFragments');
        if (selectableRowsChanged) {
            this.selectableRows = this.fragmentPickerOpen
                ? this.displayRows.filter((row) => row.kind !== 'variations')
                : this.selectedRows;
        }
        if (selectableRowsChanged || changed.has('pickerSelection')) {
            this.selectedDisplayedCount = this.selectableRows.filter((row) => this.currentSelection.has(row.id)).length;
        }
    }

    updateSelectedDisplayRows() {
        const selectedById = new Map(this.selectedRows.map((row) => [row.id, row]));
        for (const [parentId, state] of this.selectedVariationStates) {
            for (const row of Object.values(state.rows ?? {}).flat()) {
                if (selectedById.has(row.id)) selectedById.set(row.id, { ...row, parentId });
            }
        }
        const matchesTags = filterByTags(this.selectedFilters.tags);
        const matchesSelectedFilters = (row) =>
            matchesTags(row.fragment) &&
            (!this.selectedFilters.statuses.length || this.selectedFilters.statuses.includes(row.status)) &&
            (!row.parentId ||
                this.selectedFilters.locales === null ||
                (row.localeCodes ?? [new Fragment(row.fragment).locale]).some((locale) =>
                    this.selectedFilters.locales.includes(locale),
                ));
        const roots = [...selectedById.values()].filter(
            (row) => !(row.parentId && selectedById.has(row.parentId)) && matchesSelectedFilters(row),
        );
        this.selectedPageCount = Math.max(1, Math.ceil(roots.length / this.selectedPageSize));
        this.selectedPage = Math.min(this.selectedPageCount, Math.max(1, this.selectedPage));
        this.selectedDisplayRows = [];
        for (const row of roots.slice(
            (this.selectedPage - 1) * this.selectedPageSize,
            this.selectedPage * this.selectedPageSize,
        )) {
            this.selectedDisplayRows.push(row);
            if (!this.selectedExpandedRows.has(row.id)) continue;
            const state = this.selectedVariationStates.get(row.id);
            const variations = (state?.rows?.[state.tab] ?? []).filter(
                (child) => selectedById.has(child.id) && matchesSelectedFilters(child),
            );
            this.selectedDisplayRows.push({
                id: `variations:${row.id}`,
                kind: 'variations',
                parent: row,
                state,
                empty: !!state?.rows && !variations.length,
            });
            for (const [index, child] of variations.entries()) {
                this.selectedDisplayRows.push({
                    ...child,
                    variationClass: `variation-cell${index === 0 ? ' variation-first' : ''}${
                        index === variations.length - 1 ? ' variation-last' : ''
                    }`,
                });
            }
        }
    }

    updated(changed) {
        if (
            this.fragmentPickerOpen &&
            ['pickerPage', 'pickerPageSize', 'pickerQuery', 'searchResults'].some((key) => changed.has(key))
        ) {
            this.shadowRoot.querySelector('.fragment-picker .results-scroll')?.scrollTo({ top: 0 });
        }
        if (['selectedPage', 'selectedPageSize', 'selectedFilters'].some((key) => changed.has(key))) {
            this.shadowRoot.querySelector('.selected-results')?.scrollTo({ top: 0 });
        }
    }

    resetSearch() {
        this.#cachedSearch = null;
        this.#searchCursor?.controller.abort();
        this.#searchCursor = null;
        this.searchResults = [];
        this.searchedQuery = '';
        this.searching = false;
        this.hasMoreResults = false;
        this.fragmentsFailed = false;
        for (const state of this.variationStates.values()) state.controller.abort();
        this.variationStates = new Map();
        this.expandedRows = new Set();
    }

    async handleFindSubmit(event) {
        event.preventDefault();
        if (this.editLocked) return;
        this.findText = event.target.value;
        await this.updateComplete;
        return this.openFragmentPicker();
    }

    get currentSelection() {
        return this.fragmentPickerOpen ? this.pickerSelection : this.selectedFragments;
    }

    async openFragmentPicker() {
        if (this.editLocked || !this.findText.trim() || !this.searchFields.length || this.searching) return;
        if (!this.fragmentPickerOpen) {
            this.pickerQuery = '';
            this.pickerPage = 1;
            this.expandedRows = new Set();
            this.pickerSelection = new Map(this.selectedFragments);
            this.#pickerRows = new Map(this.#selectedPreviewRows);
            this.#pickerContext = {
                searchedQuery: this.searchedQuery,
                resultFilters: this.resultFilters,
            };
        }
        this.fragmentPickerOpen = true;
        await this.updateComplete;
        if (this.#cachedSearch?.key === this.searchKey) {
            this.#searchCursor = {
                rows: this.#cachedSearch.rows,
                query: this.findText.trim(),
                controller: new AbortController(),
                pauseAutoLoad: true,
            };
            this.searchedQuery = this.findText.trim();
            this.filterSearchResults();
            return;
        }
        return this.searchFragments();
    }

    closeFragmentPicker() {
        const cached = this.#cachedSearch;
        this.fragmentPickerOpen = false;
        this.pickerSelection = new Map();
        this.#pickerRows = new Map();
        this.resetSearch();
        this.#cachedSearch = cached;
        if (this.#pickerContext) {
            Object.assign(this, this.#pickerContext);
            this.#pickerContext = null;
        }
    }

    addSelectedFragments() {
        if (this.editLocked) return;
        if (this.searching || this.fragmentsFailed || !this.pickerSelection.size) return;
        const states = new Map(this.selectedVariationStates);
        for (const [id, state] of this.variationStates) {
            if (state.rows) {
                states.get(id)?.controller.abort();
                states.set(id, { ...state, controller: new AbortController() });
            }
        }
        this.selectedVariationStates = states;
        this.#selectedPreviewRows = new Map(this.#pickerRows);
        this.updateSelection(new Map(this.pickerSelection));
        this.fragmentPickerOpen = false;
        this.pickerSelection = new Map();
        this.#pickerRows = new Map();
        this.#pickerContext = null;
        this.#searchCursor?.controller.abort();
        this.#searchCursor = null;
        for (const state of this.variationStates.values()) state.controller.abort();
        this.searching = false;
        this.hasMoreResults = false;
    }

    async searchFragments() {
        this.resetSearch();
        const query = this.findText.trim();
        if (!query) return;
        const controller = new AbortController();
        const cursor = {
            controller,
            query,
            pauseAutoLoad: false,
            rows: new Map(),
            iterator: this.repository.searchBulkEditFragmentPages(
                {
                    surface: this.#surface,
                    locale: this.#locale,
                    query,
                    replace: this.replaceText,
                    ...(this.resultFilters.tags.length ? { tags: this.resultFilters.tags } : {}),
                    ...(this.resultFilters.statuses.length ? { status: this.resultFilters.statuses } : {}),
                },
                50,
                controller,
            ),
        };
        this.#searchCursor = cursor;
        this.searchedQuery = query;
        this.hasMoreResults = true;
        await this.loadNextSearchPage();
    }

    get searchKey() {
        return JSON.stringify([
            this.#surface,
            this.#locale,
            this.findText.trim(),
            this.resultFilters.tags,
            this.resultFilters.statuses,
        ]);
    }

    filterSearchResults(newRows) {
        const cursor = this.#searchCursor;
        const matches = findSearchRows(newRows ?? [...cursor.rows.values()], cursor.query, this.searchFields, this.matchCase);
        this.searchResults = newRows ? [...this.searchResults, ...matches] : matches;
    }

    async loadNextSearchPage() {
        const cursor = this.#searchCursor;
        if (!cursor || this.searching || !this.hasMoreResults || this.fragmentsFailed) return;
        cursor.pauseAutoLoad = false;
        this.searching = true;
        const targetCount = this.searchResults.length + MasRepository.MIN_FILTERED_PAGE_RESULTS;
        try {
            for (let round = 0; this.fragmentPickerOpen || round < MasRepository.MAX_REFILL_ROUNDS; round++) {
                const page = await cursor.iterator.next();
                if (this.#searchCursor !== cursor) return;
                if (page.done) {
                    this.hasMoreResults = false;
                    this.#cachedSearch = { key: this.searchKey, rows: cursor.rows };
                    break;
                }
                const rows = page.value
                    .filter((fragment) => !Fragment.isHiddenFromSearch(fragment.path) && !fragmentIsPromoVariation(fragment))
                    .map(buildSearchRow);
                let hasDuplicates = false;
                for (const row of rows) {
                    hasDuplicates ||= cursor.rows.has(row.id);
                    cursor.rows.set(row.id, row);
                }
                this.filterSearchResults(hasDuplicates ? undefined : rows);
                if (
                    !this.fragmentPickerOpen &&
                    (cursor.pauseAutoLoad || !this.searchFields.length || this.searchResults.length >= targetCount)
                )
                    break;
            }
        } catch (error) {
            if (this.#searchCursor !== cursor) return;
            this.fragmentsFailed = true;
            this.repository.processError(error, 'Could not load fragments for text search.');
        } finally {
            if (this.#searchCursor === cursor) this.searching = false;
        }
    }

    handleSearchRangeChange(event) {
        if (!this.fragmentPickerOpen && !this.#searchCursor?.pauseAutoLoad && event.last >= this.displayRows.length - 5) {
            this.loadNextSearchPage();
        }
    }

    handleResultFiltersChange(event) {
        const next = event.detail;
        const searchChanged =
            next.tags.join(',') !== this.resultFilters.tags.join(',') ||
            next.statuses.join(',') !== this.resultFilters.statuses.join(',');
        this.resultFilters = next;
        if (searchChanged && this.searchedQuery) this.searchFragments();
    }

    retrySearch() {
        return this.searchFragments();
    }

    handlePickerPageChange(event, selected = false) {
        const page = event.target.value;
        const property = selected ? 'selectedPage' : 'pickerPage';
        const count = selected ? this.selectedPageCount : this.pickerPageCount;
        if (Number.isInteger(page)) this[property] = Math.min(count, Math.max(1, page));
        event.target.value = this[property];
    }

    async toggleVariations(row, selected = !this.fragmentPickerOpen) {
        const property = selected ? 'selectedExpandedRows' : 'expandedRows';
        const states = selected ? this.selectedVariationStates : this.variationStates;
        const expanded = new Set(this[property]);
        if (expanded.has(row.id)) {
            expanded.delete(row.id);
            this[property] = expanded;
            return;
        }
        expanded.add(row.id);
        this[property] = expanded;
        if (!states.has(row.id)) await this.loadVariations(row, selected);
    }

    async loadVariations(row, selected = !this.fragmentPickerOpen) {
        const property = selected ? 'selectedVariationStates' : 'variationStates';
        this[property].get(row.id)?.controller.abort();
        const state = { controller: new AbortController(), tab: 'locale', loading: true, rows: null, error: false };
        this[property] = new Map(this[property]).set(row.id, state);
        try {
            const rows = await loadSearchVariations(row, this.repository, state.controller);
            if (state.controller.signal.aborted) return;
            state.rows = rows;
        } catch (error) {
            if (state.controller.signal.aborted) return;
            state.error = true;
            this.repository.processError(error, 'Could not load fragment variations.');
        } finally {
            if (!state.controller.signal.aborted) {
                state.loading = false;
                this[property] = new Map(this[property]);
            }
        }
    }

    handleVariationTabChange(event, row, selected = !this.fragmentPickerOpen) {
        const property = selected ? 'selectedVariationStates' : 'variationStates';
        const state = this[property].get(row.id);
        state.tab = event.target.selected;
        this[property] = new Map(this[property]);
    }

    removeFragment(row) {
        if (this.editLocked) return;
        const selection = new Map(this.selectedFragments);
        selection.delete(row.id);
        this.selectedVariationStates.get(row.id)?.controller.abort();
        const states = new Map(this.selectedVariationStates);
        states.delete(row.id);
        this.selectedVariationStates = states;
        const expanded = new Set(this.selectedExpandedRows);
        expanded.delete(row.id);
        this.selectedExpandedRows = expanded;
        this.updateSelection(selection);
    }

    updateSelection(selection) {
        if (this.editLocked) return;
        this.selectedFragments = selection;
        this.dispatchEvent(
            new CustomEvent('fragment-selection-change', {
                detail: { fragments: [...selection.values()] },
                bubbles: true,
                composed: true,
            }),
        );
    }

    handleFragmentSelection(event, row) {
        if (this.editLocked) return;
        const selection = new Map(this.currentSelection);
        if (event.target.checked) {
            selection.set(row.id, row.fragment);
            if (this.fragmentPickerOpen) this.#pickerRows.set(row.id, row);
        } else selection.delete(row.id);
        if (this.fragmentPickerOpen) this.pickerSelection = selection;
        else this.updateSelection(selection);
    }

    handleSelectAll(event) {
        if (this.editLocked) return;
        const selection = new Map(this.currentSelection);
        for (const row of this.selectableRows) {
            if (event.target.checked) {
                selection.set(row.id, row.fragment);
                if (this.fragmentPickerOpen) this.#pickerRows.set(row.id, row);
            } else selection.delete(row.id);
        }
        if (this.fragmentPickerOpen) this.pickerSelection = selection;
        else this.updateSelection(selection);
    }

    handleTitleInput(event) {
        if (this.editLocked) return;
        this.projectTitle = event.target.value;
        this.hasChanges = true;
    }

    get configurationFields() {
        return buildBulkEditConfigurationFields(this);
    }

    openSaveDialog() {
        if (this.editLocked || this.saving || (!this.hasChanges && !this.needsVersionSave)) return;
        if (!this.projectTitle) this.projectTitle = this.project?.get().getFieldValue('title') ?? '';
        this.saveDialogOpen = true;
    }

    closeSaveDialog() {
        this.saveDialogOpen = false;
    }

    get titleError() {
        const title = this.projectTitle.trim();
        if (!isValidBulkEditProjectTitle(title)) {
            return 'Title must follow the format [project title]-MWPW|DOTCOM-[Jira number], e.g. Spring sale-DOTCOM-123456.';
        }
        if (isBulkEditProjectTitleTaken(title, this.project?.get().id)) return TITLE_TAKEN_MESSAGE;
        return null;
    }

    async save() {
        if (this.editLocked || this.saving || this.titleError) return;
        const { signal } = this.#abortController;
        const configuration = {
            findText: this.findText,
            replaceText: this.replaceText,
            searchFields: [...this.searchFields],
            matchCase: this.matchCase,
            resultFilters: structuredClone(this.resultFilters),
            selectedFragments: new Map(this.selectedFragments),
        };
        const project = this.project;
        let recordedVersions = false;
        this.saving = true;
        try {
            const title = this.projectTitle.trim();
            const loaded = await loadBulkEditProjects(this.repository, this.#abortController);
            if (!loaded) return;
            if (isBulkEditProjectTitleTaken(title, project?.get().id)) {
                showToast(TITLE_TAKEN_MESSAGE, 'negative');
                return;
            }
            const fragmentVersions = await saveBulkEditFragmentVersions(
                configuration.selectedFragments,
                this.repository,
                signal,
            );
            recordedVersions = true;
            const configurationFields = buildBulkEditConfigurationFields({ ...configuration, fragmentVersions });
            const savedConfiguration = JSON.stringify(configurationFields);
            if (!project) {
                const raw = await this.repository.createFragment(
                    buildBulkEditProjectPayload({ title, status: BULK_EDIT_STATUS.DRAFT, configurationFields }),
                    false,
                );
                if (!raw) return;
                const store = new FragmentStore(new Fragment(raw));
                trackPendingProject(Store.bulkEditProjects.list.data, store);
                if (signal.aborted) {
                    showToast(`Project "${title}" was created.`, 'positive');
                    return;
                }
                Store.bulkEditProjects.inEdit.set(store);
                Store.bulkEditProjects.projectId.set(raw.id);
            } else {
                const draft = new FragmentStore(new Fragment(project.get().initialValue));
                const fields = [{ name: 'title', type: 'text', values: [title] }, ...configurationFields];
                const names = new Set(fields.map(({ name }) => name));
                draft.get().title = title;
                draft.get().fields = [...draft.get().fields.filter(({ name }) => !names.has(name)), ...fields];
                const saved = await this.repository.saveFragment(draft, {
                    withToast: false,
                    refetchEtag: false,
                    errorMessage: 'Failed to save the project.',
                });
                if (!saved || signal.aborted) return;
                this.refreshSavedProject(project, draft);
            }
            this.projectTitle = title;
            this.fragmentVersions = fragmentVersions;
            this.#savedTitle = title;
            this.#savedConfiguration = savedConfiguration;
            this.hasChanges = JSON.stringify(this.configurationFields) !== savedConfiguration;
            this.saveDialogOpen = false;
            showToast('Project saved successfully.', 'positive');
        } catch (err) {
            if (signal.aborted) return;
            console.error('Failed to save bulk edit project:', err);
            const isConflict = recordedVersions && err.message?.includes(': 409');
            showToast(
                isConflict
                    ? TITLE_TAKEN_MESSAGE
                    : recordedVersions
                      ? 'Failed to save the project.'
                      : `Failed to save the project: ${err.message}`,
                'negative',
            );
        } finally {
            this.saving = false;
        }
    }

    async handleDeleteConfirmed() {
        if (this.editLocked) return;
        this.deleteDialogOpen = false;
        if (!this.isNewProject) {
            const ok = await this.repository.deleteFragment(this.project.get());
            if (!ok) return;
            untrackPendingProject(Store.bulkEditProjects.list.data, this.project.id);
        }
        this.hasChanges = false;
        Store.bulkEditProjects.projectId.set(null);
        router.navigateToPage(PAGE_NAMES.BULK_EDIT)();
    }

    async promptDiscardChanges() {
        if (!this.hasChanges) return true;
        return confirmation({
            title: 'Unsaved changes',
            content: 'You have unsaved changes. Leave anyway?',
            confirmLabel: 'Discard',
            cancelLabel: 'Stay',
            variant: 'confirmation',
        });
    }

    get deleteDialog() {
        if (!this.deleteDialogOpen) return nothing;
        return html`<mas-bulk-publish-delete-dialog
            open
            .projectTitle=${this.project?.get().getFieldValue('title') || 'Untitled project'}
            @delete-confirmed=${this.handleDeleteConfirmed}
            @delete-cancelled=${() => (this.deleteDialogOpen = false)}
        ></mas-bulk-publish-delete-dialog>`;
    }

    get disabledActions() {
        const disabled = new Set();
        if (this.editLocked || this.saving || (!this.hasChanges && !this.needsVersionSave) || this.saveDialogOpen)
            disabled.add(QUICK_ACTION.SAVE);
        if (this.editLocked || this.saving || this.isNewProject) disabled.add(QUICK_ACTION.DELETE);
        if (!this.canPublish) disabled.add(QUICK_ACTION.PUBLISH);
        if (!this.canUndo) disabled.add(QUICK_ACTION.REVERT);
        return disabled;
    }

    get editLocked() {
        return !!this.execution || this.applying || this.publishing || this.undoing;
    }

    get canApply() {
        return (
            !this.editLocked &&
            !this.isNewProject &&
            !this.hasChanges &&
            this.hasSavedFragmentVersions &&
            !this.saving &&
            !this.searching &&
            !this.fragmentPickerOpen &&
            !!this.findText.trim() &&
            !!this.replaceText &&
            this.replaceText !== this.findText.trim() &&
            this.selectedFragments.size > 0 &&
            this.searchFields.some((field) => field !== 'tags')
        );
    }

    get canPublish() {
        return (
            this.execution?.phase === 'applied' &&
            !this.hasChanges &&
            !this.saving &&
            !this.applying &&
            !this.publishing &&
            !this.undoing &&
            !this.undoConfirming &&
            !this.publishConfirming
        );
    }

    get hasSavedFragmentVersions() {
        return (
            this.selectedFragments.size > 0 &&
            [...this.selectedFragments.values()].every(({ id, path }) => {
                const version = this.fragmentVersions.get(id);
                return !!(version?.versionId || version?.snapshot) && version.path === path;
            })
        );
    }

    get needsVersionSave() {
        return !this.editLocked && this.selectedFragments.size > 0 && !this.hasSavedFragmentVersions;
    }

    get showUndo() {
        return ['applied', 'undoing', 'undo-failed'].includes(this.execution?.phase);
    }

    get canUndo() {
        return (
            this.showUndo &&
            this.selectedFragments.size > 0 &&
            !this.saving &&
            !this.applying &&
            !this.publishing &&
            !this.undoing &&
            !this.undoConfirming &&
            !this.publishConfirming
        );
    }

    refreshSavedProject(project, draft) {
        const raw = { ...draft.get() };
        delete raw.initialValue;
        project.refreshFrom(raw);
        for (const listed of Store.bulkEditProjects.list.data.get()) {
            if (listed.id === project.id && listed !== project) listed.refreshFrom(raw);
        }
        if (Store.bulkEditProjects.inEdit.get() === project) Store.bulkEditProjects.inEdit.notify();
        Store.bulkEditProjects.list.data.notify();
    }

    async persistExecution(execution) {
        this.execution = execution;
        const project = this.project;
        const draft = new FragmentStore(new Fragment(project.get().initialValue));
        const publicationStatus = {
            publishing: BULK_PUBLISH_STATUS.PUBLISHING,
            published: BULK_PUBLISH_STATUS.PUBLISHED,
            'publish-failed': BULK_PUBLISH_STATUS.FAILED,
        }[execution?.phase];
        const status =
            publicationStatus ??
            (!execution
                ? BULK_EDIT_STATUS.DRAFT
                : ['undoing', 'undo-failed'].includes(execution.phase)
                  ? BULK_EDIT_STATUS.REVERTING
                  : execution.phase === 'applied'
                    ? BULK_EDIT_STATUS.APPLIED
                    : ['preparing', 'applying'].includes(execution.phase)
                      ? BULK_EDIT_STATUS.APPLYING
                      : execution.phase === 'failed'
                        ? BULK_EDIT_STATUS.FAILED
                        : draft.get().getFieldValue('status'));
        const fields = [
            ...this.configurationFields,
            { name: 'locales', type: 'text', multiple: true, values: [] },
            { name: 'status', type: 'text', values: [status] },
        ];
        const names = new Set(fields.map(({ name }) => name));
        draft.get().fields = [...draft.get().fields.filter(({ name }) => !names.has(name)), ...fields];
        const saved = await this.repository.saveFragment(draft, {
            withToast: false,
            refetchEtag: false,
            errorMessage: 'Could not save the bulk edit execution state.',
        });
        if (!saved) throw new Error('Could not save the execution state. The project remains locked; publishing is blocked.');
        this.refreshSavedProject(project, draft);
        this.#savedConfiguration = JSON.stringify(this.configurationFields);
        this.hasChanges = false;
    }

    async applyToPreview() {
        if (!this.canApply) return;
        this.applying = true;
        const { signal } = this.#abortController;
        try {
            await this.persistExecution({ phase: 'preparing' });
            const prepared = await prepareBulkEditReplacement(this, signal);
            await this.persistExecution({ phase: 'applying', ...prepared });
            const replaceJobId = await startBulkEditReplacement(prepared.findJobId, signal);
            await this.persistExecution({ ...this.execution, replaceJobId });
            await this.finishReplacement(signal);
        } catch (error) {
            if (signal.aborted) return;
            this.execution = { ...this.execution, phase: 'failed', error: error.message };
            this.repository.processError(error, 'Could not apply replacements. Publishing is blocked.');
        } finally {
            this.applying = false;
        }
    }

    async finishReplacement(signal) {
        const result = await readBulkEditReplacement(this.execution.replaceJobId, signal);
        const expected = new Set(this.execution.fragmentIds);
        const outcomes = new Map(result.items.map((item) => [item.id, item]));
        const complete =
            result.dryRun === false &&
            expected.size > 0 &&
            result.items.length === expected.size &&
            outcomes.size === expected.size &&
            [...expected].every((id) => {
                const item = outcomes.get(id);
                return item?.status === 'REPLACED' || (item?.status === 'SKIPPED' && item.reason === 'unchanged');
            });
        const execution = {
            ...this.execution,
            phase: complete ? 'applied' : 'failed',
            report: result.report,
            outcomes: result.items.map(({ id, status, reason, error }) => ({ id, status, reason, error })),
            error: complete ? null : 'Some replacements failed, were skipped, or could not be verified. Publishing is blocked.',
        };
        await this.persistExecution(execution);
        if (!complete) throw new Error(execution.error);
        showToast('Replacements applied to authored content. Nothing has been published.', 'positive');
    }

    async checkReplacement() {
        if (
            !this.execution?.replaceJobId ||
            !['applying', 'failed'].includes(this.execution.phase) ||
            this.applying ||
            this.publishing
        )
            return;
        this.applying = true;
        try {
            await this.finishReplacement(this.#abortController.signal);
        } catch (error) {
            if (!this.#abortController.signal.aborted) this.repository.processError(error, 'Could not verify replacements.');
        } finally {
            this.applying = false;
        }
    }

    async publish() {
        if (!this.canPublish) return;
        this.publishConfirming = true;
        const { signal } = this.#abortController;
        try {
            this.modifiedFragments = await getBulkEditModifiedFragments(
                this.selectedFragments,
                this.repository,
                this.execution.report?.finishedAt,
                this.#abortController,
            );
            signal.throwIfAborted();
            const fields = SEARCH_FIELDS.filter(({ value }) => value !== 'tags' && this.searchFields.includes(value));
            const confirmed = await confirmation({
                title: 'Publish changes?',
                variant: 'publish',
                content: html`
                    <dl class="publish-summary">
                        <dt>Replace</dt>
                        <dd>${this.findText} &rarr; ${this.replaceText}</dd>
                        <dt>Fields</dt>
                        <dd title=${fields.map(({ label }) => label).join(', ')}>
                            ${fields
                                .slice(0, 2)
                                .map(({ label }) => label)
                                .join(', ')}
                            ${fields.length > 2 ? `+${fields.length - 2}` : nothing}
                        </dd>
                        <dt>Fragments</dt>
                        <dd>${this.selectedFragments.size} selected</dd>
                    </dl>
                    ${this.modifiedFragmentsWarning}
                `,
                approvalLabel: 'Project has been approved by QA',
                confirmLabel: 'Publish',
                cancelLabel: 'Cancel',
            });
            if (!confirmed || signal.aborted) return;
            this.publishing = true;
            await this.persistExecution({ ...this.execution, phase: 'publishing' });
            const project = await createBulkEditPublishProject(this.project, this.selectedFragments, this.repository, signal);
            await this.persistExecution({
                ...this.execution,
                bulkPublishProjectId: project.id,
                bulkPublishProjectPath: project.get().path,
            });
            await publishBulkEditProject(project, this.repository, signal);
            await this.persistExecution({ ...this.execution, phase: 'published' });
            showToast('Selected fragments published successfully. Use Bulk Publish to revert this publication.', 'positive');
        } catch (error) {
            if (signal.aborted) return;
            if (this.publishing) this.execution = { ...this.execution, phase: 'publish-failed', error: error.message };
            this.repository.processError(error, 'Could not publish the selected fragments. Review the project status.');
        } finally {
            this.publishing = false;
            this.publishConfirming = false;
        }
    }

    async checkPublication() {
        if (!['publishing', 'publish-failed'].includes(this.execution?.phase) || this.publishing || this.applying) return;
        this.publishing = true;
        try {
            if (!this.execution.bulkPublishProjectId) {
                throw new Error('No linked Bulk Publish project was recorded. Publication cannot be verified.');
            }
            const raw = await this.repository.getFragmentById(this.execution.bulkPublishProjectId);
            await readBulkEditPublication(new FragmentStore(new Fragment(raw)), this.repository, this.#abortController.signal);
            await this.persistExecution({ ...this.execution, phase: 'published', error: null });
        } catch (error) {
            if (!this.#abortController.signal.aborted) this.repository.processError(error, 'Could not verify publication.');
        } finally {
            this.publishing = false;
        }
    }

    async confirmUndo() {
        if (!this.canUndo) return;
        this.undoConfirming = true;
        try {
            this.modifiedFragments = await getBulkEditModifiedFragments(
                this.selectedFragments,
                this.repository,
                this.execution.report?.finishedAt,
                this.#abortController,
            );
            this.#abortController.signal.throwIfAborted();
            const confirmed = await confirmation({
                title: 'Revert changes?',
                variant: 'warning',
                content: html`
                    <p class="warning-summary">
                        The project-saved content will be restored in ${this.selectedFragments.size}
                        ${this.selectedFragments.size === 1 ? 'fragment' : 'fragments'}. Changes will be applied immediately.
                    </p>
                    ${this.modifiedFragmentsWarning}
                `,
                confirmLabel: 'Revert changes',
                cancelLabel: 'Cancel',
            });
            if (!confirmed || this.#abortController.signal.aborted) return;
            this.undoConfirming = false;
            await this.undo();
        } catch (error) {
            if (!this.#abortController.signal.aborted) {
                this.repository.processError(
                    error,
                    'Could not check for changes after Apply to preview. Undo was not started.',
                );
            }
        } finally {
            this.undoConfirming = false;
        }
    }

    get modifiedFragmentsWarning() {
        const modifiedFragments = this.modifiedFragments;
        return html`${modifiedFragments.length
            ? html`
                  <section class="warning-panel" aria-label="Fragments modified after Apply to preview">
                      <div class="warning-panel-heading">
                          <sp-icon size="s" aria-hidden="true">
                              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25">
                                  <path d="M8 1 15 8 8 15 1 8Z" stroke-linejoin="round"></path>
                                  <path d="M8 4.5v4M8 10.5v1" stroke-linecap="round"></path>
                              </svg>
                          </sp-icon>
                          <div>
                              <strong>
                                  ${modifiedFragments.length}
                                  ${modifiedFragments.length === 1 ? 'fragment was' : 'fragments were'} edited after this
                                  change.
                              </strong>
                              <p>
                                  ${this.publishConfirming
                                      ? 'Their newer edits will also be published.'
                                      : 'Their newer edits will be overwritten by the project-saved content.'}
                              </p>
                          </div>
                      </div>
                      <ul class="warning-fragments">
                          ${modifiedFragments.map(
                              (fragment) => html`
                                  <li class="warning-fragment">
                                      <div class="warning-fragment-info">
                                          <div class="warning-fragment-title" title=${fragment.path}>
                                              ${fragment.title || fragment.id}
                                          </div>
                                          <div class="warning-fragment-metadata">
                                              edited by
                                              ${fragment.modified.fullName || fragment.modified.by || 'Unknown author'} on
                                              <time
                                                  datetime=${fragment.modified.at}
                                                  title=${new Date(fragment.modified.at).toLocaleString()}
                                              >
                                                  ${new Date(fragment.modified.at).toLocaleDateString(undefined, {
                                                      month: 'short',
                                                      day: 'numeric',
                                                  })}
                                              </time>
                                          </div>
                                      </div>
                                      <sp-link
                                          href=${buildEditorHref(fragment)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          aria-label=${`Open ${fragment.title || fragment.id} in a new tab`}
                                      >
                                          Open
                                          <sp-icon-link-out size="s" aria-hidden="true"></sp-icon-link-out>
                                      </sp-link>
                                  </li>
                              `,
                          )}
                      </ul>
                  </section>
              `
            : this.publishConfirming
              ? nothing
              : html`<p>No fragments were modified after Apply to preview.</p>`}`;
    }

    async undo() {
        if (!this.canUndo) return;
        this.undoing = true;
        const { signal } = this.#abortController;
        let execution = this.execution;
        try {
            const targets = getBulkEditUndoTargets(this.selectedFragments, this.fragmentVersions);
            const progress = new Map((execution.undoTargets ?? []).map((target) => [target.id, target]));
            for (const target of targets) {
                const previous = progress.get(target.id);
                if (
                    previous?.path === target.path &&
                    (target.versionId
                        ? previous.versionId === target.versionId
                        : JSON.stringify(previous.snapshot) === JSON.stringify(target.snapshot))
                )
                    target.restored = previous.restored;
            }
            signal.throwIfAborted();
            execution = { ...execution, phase: 'undoing', undoTargets: targets, error: null };
            await this.persistExecution(execution);
            for (const target of targets) {
                if (target.restored) continue;
                signal.throwIfAborted();
                await restoreBulkEditFragment(target, this.repository, signal);
                signal.throwIfAborted();
                const undoTargets = execution.undoTargets.map((item) =>
                    item.id === target.id ? { ...item, restored: true } : item,
                );
                execution = { ...execution, undoTargets };
                await this.persistExecution(execution);
            }
            const fragments = new Map();
            for (const { id } of execution.undoTargets) {
                signal.throwIfAborted();
                await removeFromFragmentCache(id);
                const fragment = await this.repository.getFragmentById(id);
                signal.throwIfAborted();
                fragments.set(id, fragment);
            }
            this.resetSearch();
            this.#selectedPreviewRows = new Map();
            for (const state of this.selectedVariationStates.values()) state.controller.abort();
            this.selectedVariationStates = new Map();
            this.selectedExpandedRows = new Set();
            this.selectedFragments = fragments;
            await this.persistExecution(null);
            showToast(
                'Selected fragments restored to the baselines saved with this project. The project is editable again.',
                'positive',
            );
        } catch (error) {
            if (signal.aborted) return;
            this.execution = { ...execution, phase: 'undo-failed', error: error.message };
            this.repository.processError(
                error,
                'Could not undo bulk editing. The project remains locked and publishing is blocked.',
            );
        } finally {
            this.undoing = false;
        }
    }

    get executionNotice() {
        if (!this.execution) return nothing;
        const { phase } = this.execution;
        const success = ['applied', 'published'].includes(phase);
        const failed = this.execution.error || ['failed', 'publish-failed', 'undo-failed'].includes(phase);
        const variant = failed ? 'negative' : success ? 'positive' : 'info';
        return html`<section class="execution-notice ${variant}" aria-live="polite">
            <div class="execution-heading">
                ${failed
                    ? html`<sp-icon-alert size="s" aria-hidden="true"></sp-icon-alert>`
                    : success
                      ? html`<sp-icon-checkmark-circle size="s" aria-hidden="true"></sp-icon-checkmark-circle>`
                      : html`<sp-icon-info-outline size="s" aria-hidden="true"></sp-icon-info-outline>`}
                <strong>${EXECUTION_TITLES[phase] ?? 'Project locked'}</strong>
            </div>
            <p class="execution-summary">
                ${this.execution.error ||
                (phase === 'undoing'
                    ? this.undoing
                        ? 'Restoring project-saved content. Editing and publishing remain locked until every selected fragment is restored.'
                        : 'Undo is incomplete. Use Undo to continue restoring the recorded versions. Editing and publishing remain locked.'
                    : phase === 'applied'
                      ? 'Replacements are saved in authored content, but not published. Publish is now available.'
                      : phase === 'published'
                        ? html`"${this.findText}" was replaced with "${this.replaceText}" in ${this.selectedFragments.size}
                          selected ${this.selectedFragments.size === 1 ? 'fragment' : 'fragments'}.
                          ${this.project?.get().modified?.at ? html`Last updated ${this.projectLastUpdated}.` : nothing}`
                        : 'Editing is locked. This operation is running or its outcome is unverified. Publishing is blocked until replacement results are verified.')}
            </p>
            ${this.execution.findJobId ||
            this.execution.replaceJobId ||
            this.execution.bulkPublishProjectId ||
            this.execution.undoTargets ||
            this.execution.outcomes
                ? html`<details class="execution-details">
                      <summary>Execution details</summary>
                      ${this.execution.findJobId ? html`<p>Find job: ${this.execution.findJobId}</p>` : nothing}
                      ${this.execution.replaceJobId ? html`<p>Replacement job: ${this.execution.replaceJobId}</p>` : nothing}
                      ${this.execution.bulkPublishProjectId
                          ? html`<p>
                                <sp-link
                                    href=${buildEditorHref(
                                        {
                                            id: this.execution.bulkPublishProjectId,
                                            path: this.execution.bulkPublishProjectPath,
                                        },
                                        { page: PAGE_NAMES.BULK_PUBLISH_EDITOR },
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    >Open Bulk Publish project</sp-link
                                >
                                to review or revert this publication.
                            </p>`
                          : nothing}
                      ${this.execution.undoTargets
                          ? html`<p>
                                Restored ${this.execution.undoTargets.filter(({ restored }) => restored).length} of
                                ${this.execution.undoTargets.length} fragments.
                            </p>`
                          : nothing}
                      ${this.execution.outcomes
                          ? html`<ul aria-label="Replacement results">
                                ${this.execution.outcomes.map(
                                    (item) => html`<li>${item.id}: ${item.status} ${item.reason || item.error || ''}</li>`,
                                )}
                            </ul>`
                          : nothing}
                  </details>`
                : nothing}
            ${this.execution.replaceJobId && ['applying', 'failed'].includes(this.execution.phase)
                ? html`<sp-button variant="secondary" ?disabled=${this.applying} @click=${this.checkReplacement}
                      >Check replacement status</sp-button
                  >`
                : nothing}
            ${['publishing', 'publish-failed'].includes(this.execution.phase)
                ? html`<sp-button variant="secondary" ?disabled=${this.publishing} @click=${this.checkPublication}
                      >Check publication status</sp-button
                  >`
                : nothing}
        </section>`;
    }

    get projectLastUpdated() {
        const project = this.project?.get();
        const updated = project?.modified ?? project?.created;
        const author = updated?.fullName || updated?.by;
        return `${formatProjectDate(updated?.at)}${author ? `, by ${author}` : ''}`;
    }

    get projectHeader() {
        const status = this.project?.get().getFieldValue('status') || BULK_EDIT_STATUS.DRAFT;
        const variant = [BULK_EDIT_STATUS.APPLIED, BULK_PUBLISH_STATUS.PUBLISHED].includes(status)
            ? 'positive'
            : [BULK_EDIT_STATUS.FAILED, BULK_PUBLISH_STATUS.PARTIALLY_PUBLISHED].includes(status)
              ? 'negative'
              : 'neutral';
        return html`<header>
            <div class="heading-group">
                <h1>${this.isNewProject ? 'Create new find and replace project' : this.projectTitle || 'Untitled project'}</h1>
                <sp-status-light variant=${variant}>${status}</sp-status-light>
            </div>
            <sp-button class="download-report" variant="secondary" disabled>
                <sp-icon-download slot="icon"></sp-icon-download>
                Download report
            </sp-button>
        </header>`;
    }

    get generalInfo() {
        return html`<section class="card general-info" aria-labelledby="general-info-heading">
            <h2 id="general-info-heading">General info</h2>
            ${this.editLocked
                ? html`<span class="project-title-label">Project title</span>
                      <p class="project-title-value">${this.projectTitle}</p>`
                : html`<sp-field-label for="project-title">Project title</sp-field-label>
                      <sp-textfield
                          id="project-title"
                          placeholder="Project title-MWPW-123456"
                          .value=${this.projectTitle}
                          ?disabled=${this.saving}
                          ?invalid=${!!this.projectTitle && !!this.titleError}
                          @input=${this.handleTitleInput}
                      >
                          <sp-help-text slot="negative-help-text">${this.titleError}</sp-help-text>
                      </sp-textfield>`}
        </section>`;
    }

    get replacementDetails() {
        if (!this.editLocked)
            return html`<section class="replacement-section" aria-labelledby="replacement-details-heading">
                <h2 id="replacement-details-heading">Replacement details</h2>
                ${this.searchForm}
            </section>`;
        return html`<sp-table class="replacement-details" aria-label="Replacement details">
            <sp-table-head>
                <sp-table-head-cell>Replacement details</sp-table-head-cell>
                <sp-table-head-cell>Fragments</sp-table-head-cell>
                <sp-table-head-cell>Last updated</sp-table-head-cell>
            </sp-table-head>
            <sp-table-body>
                <sp-table-row>
                    <sp-table-cell>
                        <span class="replacement-pair">
                            <span>${this.findText}</span>
                            <span aria-hidden="true">&rarr;</span>
                            <span>${this.replaceText}</span>
                        </span>
                    </sp-table-cell>
                    <sp-table-cell>${this.selectedFragments.size}</sp-table-cell>
                    <sp-table-cell>${this.projectLastUpdated}</sp-table-cell>
                </sp-table-row>
            </sp-table-body>
        </sp-table>`;
    }

    get loadErrorView() {
        return html`<div class="card" data-testid="load-error">
            <p>This project could not be loaded. It may have been deleted or the link is invalid.</p>
            <sp-button
                variant="secondary"
                @click=${() => {
                    Store.bulkEditProjects.projectId.set(null);
                    router.navigateToPage(PAGE_NAMES.BULK_EDIT)();
                }}
                >Back to projects</sp-button
            >
        </div>`;
    }

    get searchEverywhere() {
        return this.searchFields.length === SEARCH_FIELDS.length;
    }

    get searchInLabel() {
        if (this.searchEverywhere) return 'Everywhere';
        if (!this.searchFields.length) return 'Select fields';
        if (this.searchFields.length === 1) return SEARCH_FIELDS.find(({ value }) => value === this.searchFields[0]).label;
        const first = SEARCH_FIELDS.find(({ value }) => this.searchFields.includes(value));
        return `${first.label}, +${this.searchFields.length - 1}`;
    }

    handleEverywhereChange(event) {
        if (this.editLocked) return;
        this.searchFields = event.target.checked ? SEARCH_FIELDS.map(({ value }) => value) : [];
    }

    handleSearchFieldChange(event, value) {
        if (this.editLocked) return;
        const selected = new Set(this.searchFields);
        if (event.target.checked) selected.add(value);
        else selected.delete(value);
        this.searchFields = [...selected];
    }

    get searchInTemplate() {
        return html`
            <overlay-trigger placement="bottom-start" offset="4" class="search-in-dropdown">
                <sp-action-button id="search-in" slot="trigger" dir="rtl" label="Search in" ?disabled=${this.editLocked}>
                    ${this.searchInLabel}
                    <sp-icon-chevron-down slot="icon"></sp-icon-chevron-down>
                </sp-action-button>
                <sp-popover slot="click-content" class="search-in-popover">
                    <sp-checkbox
                        data-testid="search-everywhere"
                        .checked=${this.searchEverywhere}
                        ?disabled=${this.editLocked}
                        @change=${this.handleEverywhereChange}
                        >Everywhere</sp-checkbox
                    >
                    <sp-divider size="s"></sp-divider>
                    <sp-field-group vertical aria-label="Search fields">
                        ${SEARCH_FIELDS.map(
                            ({ value, label }) => html`
                                <sp-checkbox
                                    value=${value}
                                    .checked=${this.searchFields.includes(value)}
                                    ?disabled=${this.editLocked}
                                    @change=${(event) => this.handleSearchFieldChange(event, value)}
                                    >${label}</sp-checkbox
                                >
                            `,
                        )}
                    </sp-field-group>
                </sp-popover>
            </overlay-trigger>
        `;
    }

    get searchForm() {
        return html`
            <div class="search-panels">
                <section class="card find-panel" aria-labelledby="find-heading">
                    <h2 id="find-heading">Find</h2>
                    <div class="search-row">
                        <div class="field">
                            <sp-field-label for="find-text">Find</sp-field-label>
                            <sp-search
                                id="find-text"
                                label="Find"
                                size="m"
                                placeholder="Enter word or phrase"
                                .value=${this.findText}
                                ?disabled=${this.editLocked}
                                @input=${(event) => {
                                    if (!this.editLocked) this.findText = event.target.value;
                                }}
                                @change=${(event) => {
                                    if (!this.editLocked && !event.target.value) this.findText = '';
                                }}
                                @submit=${this.handleFindSubmit}
                            ></sp-search>
                            <sp-checkbox
                                .checked=${this.matchCase}
                                ?disabled=${this.editLocked}
                                @change=${(event) => {
                                    if (!this.editLocked) this.matchCase = event.target.checked;
                                }}
                                >Match case</sp-checkbox
                            >
                        </div>
                        <div class="field">
                            <sp-field-label for="search-in">Search in</sp-field-label>
                            ${this.searchInTemplate}
                        </div>
                        <sp-button
                            class="panel-action"
                            data-testid="find-fragments"
                            variant="primary"
                            ?disabled=${this.editLocked || this.searching || !this.findText.trim() || !this.searchFields.length}
                            @click=${async () => {
                                await this.updateComplete;
                                this.openFragmentPicker();
                            }}
                            >Find fragments</sp-button
                        >
                    </div>
                </section>
                <section
                    class="card replace-panel"
                    aria-labelledby="replace-heading"
                    aria-disabled=${this.editLocked || !this.selectedFragments.size}
                >
                    <h2 id="replace-heading">Replace</h2>
                    <div class="search-row">
                        <div class="field">
                            <sp-field-label for="replace-text">Replace</sp-field-label>
                            <sp-textfield
                                id="replace-text"
                                placeholder="Enter word or phrase"
                                .value=${this.replaceText}
                                ?disabled=${this.editLocked || !this.selectedFragments.size}
                                @input=${(event) => {
                                    if (!this.editLocked) this.replaceText = event.target.value;
                                }}
                            ></sp-textfield>
                        </div>
                        <sp-button
                            class="panel-action"
                            data-testid="apply-to-preview"
                            variant="primary"
                            ?disabled=${!this.canApply}
                            @click=${this.applyToPreview}
                            >${this.applying ? 'Applying...' : 'Apply to preview'}</sp-button
                        >
                    </div>
                    <sp-help-text class="replace-help">
                        Typing only previews changes. Saving records existing history versions or snapshots unversioned content
                        for Undo without creating new AEM versions. Save the project before applying. Apply to preview writes
                        authored content but does not publish it, and locks this project.
                    </sp-help-text>
                </section>
            </div>
        `;
    }

    get selectedFragmentsTable() {
        return html`
            <section class="card selected-fragments" aria-labelledby="selected-fragments-heading">
                <h2 id="selected-fragments-heading">Selected fragments (${this.selectedFragments.size})</h2>
                ${this.selectedRows.length
                    ? html`<mas-bulk-edit-filters
                              .inert=${this.editLocked}
                              .surface=${this.#surface}
                              .value=${this.selectedFilters}
                              @filters-change=${(event) => (this.selectedFilters = event.detail)}
                          ></mas-bulk-edit-filters>
                          <div class="results-scroll selected-results">
                              <sp-table
                                  class="item-table search-results selected-table"
                                  style=${styleMap(this.columnResize.tableStyle())}
                                  data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
                                  .items=${this.selectedDisplayRows}
                                  .itemValue=${(row) => row.id}
                                  .renderItem=${(row) => this.renderSearchItem(row, true)}
                              >
                                  ${this.selectedTableHead}
                              </sp-table>
                          </div>
                          ${!this.selectedDisplayRows.length
                              ? html`<p role="status">No selected fragments match these filters.</p>`
                              : nothing}
                          ${this.selectedPagination}`
                    : html`<div class="selected-empty" role="status">
                          <strong>No fragments added yet</strong>
                          <span>Use "Find fragments" to search and choose fragments first before setting a replacement.</span>
                      </div>`}
            </section>
        `;
    }

    get fragmentPicker() {
        if (!this.fragmentPickerOpen) return nothing;
        return html`
            <sp-overlay
                type="modal"
                open
                @sp-closed=${(event) => {
                    if (this.fragmentPickerOpen && event.target === event.currentTarget) this.closeFragmentPicker();
                }}
            >
                <sp-dialog-wrapper class="fragment-picker" headline="Find and add fragments" underlay no-divider size="l">
                    <p class="picker-description">
                        Showing fragments where <strong>"${this.searchedQuery || this.findText}"</strong> appears in
                        ${this.pickerFieldLabels}.
                    </p>
                    <div class="picker-search-row">
                        <sp-search
                            id="picker-search"
                            placeholder="Search fragment title or offer ID"
                            label="Search fragment title or offer ID"
                            .value=${this.pickerQuery}
                            @input=${(event) => (this.pickerQuery = event.target.value)}
                            @change=${(event) => (this.pickerQuery = event.target.value)}
                            @submit=${(event) => event.preventDefault()}
                        ></sp-search>
                        <span class="search-result-count" role="status">
                            ${this.pickerResults.length} result(s)${this.searching ? ' loaded' : ''}
                        </span>
                    </div>
                    <mas-bulk-edit-filters
                        .surface=${this.#surface}
                        .value=${this.resultFilters}
                        @filters-change=${this.handleResultFiltersChange}
                    ></mas-bulk-edit-filters>
                    ${this.fragmentsTable} ${this.pickerPagination}
                    <div class="picker-selection-summary" role="status">
                        <span>Selected fragments (${this.pickerSelection.size})</span>
                        ${this.pickerSelection.size
                            ? html`<sp-action-button quiet @click=${() => (this.pickerSelection = new Map())}
                                  >Clear selection</sp-action-button
                              >`
                            : nothing}
                    </div>
                    <sp-button-group class="picker-actions">
                        <sp-button variant="secondary" @click=${this.closeFragmentPicker}>Cancel</sp-button>
                        <sp-button
                            data-testid="add-selected-fragments"
                            variant="accent"
                            ?disabled=${this.searching || this.fragmentsFailed || !this.pickerSelection.size}
                            @click=${this.addSelectedFragments}
                            >Add selected</sp-button
                        >
                    </sp-button-group>
                </sp-dialog-wrapper>
            </sp-overlay>
        `;
    }

    get pickerPagination() {
        return html`<nav class="picker-pagination" aria-label="Fragment results pages">
            <sp-action-button
                quiet
                label="Previous page"
                ?disabled=${this.searching || this.pickerPage <= 1}
                @click=${() => this.pickerPage--}
                ><sp-icon-chevron-left slot="icon"></sp-icon-chevron-left
            ></sp-action-button>
            <sp-number-field
                id="picker-page"
                class="pagination-page"
                label="Page"
                hide-stepper
                min="1"
                .max=${this.pickerPageCount}
                .value=${this.pickerPage}
                ?disabled=${this.searching}
                @change=${this.handlePickerPageChange}
            ></sp-number-field>
            <span>of ${this.pickerPageCount} pages</span>
            <sp-action-button
                quiet
                label="Next page"
                ?disabled=${this.searching || this.pickerPage >= this.pickerPageCount}
                @click=${() => this.pickerPage++}
                ><sp-icon-chevron-right slot="icon"></sp-icon-chevron-right
            ></sp-action-button>
            <sp-picker
                id="picker-page-size"
                class="pagination-page-size"
                label="Fragments per page"
                .value=${String(this.pickerPageSize)}
                @change=${(event) => (this.pickerPageSize = Number(event.target.value))}
            >
                ${[25, 50, 100].map(
                    (size) => html`<sp-menu-item value=${String(size)}>${size} fragments per page</sp-menu-item>`,
                )}
            </sp-picker>
        </nav>`;
    }

    get selectedPagination() {
        return html`<nav class="picker-pagination" aria-label="Selected fragment pages">
            <sp-action-button
                quiet
                label="Previous selected page"
                ?disabled=${this.selectedPage <= 1}
                @click=${() => this.selectedPage--}
                ><sp-icon-chevron-left slot="icon"></sp-icon-chevron-left
            ></sp-action-button>
            <sp-number-field
                id="selected-page"
                class="pagination-page"
                label="Selected page"
                hide-stepper
                min="1"
                .max=${this.selectedPageCount}
                .value=${this.selectedPage}
                ?disabled=${this.editLocked}
                @change=${(event) => this.handlePickerPageChange(event, true)}
            ></sp-number-field>
            <span>of ${this.selectedPageCount} pages</span>
            <sp-action-button
                quiet
                label="Next selected page"
                ?disabled=${this.selectedPage >= this.selectedPageCount}
                @click=${() => this.selectedPage++}
                ><sp-icon-chevron-right slot="icon"></sp-icon-chevron-right
            ></sp-action-button>
            <sp-picker
                id="selected-page-size"
                class="pagination-page-size"
                label="Selected fragments per page"
                .value=${String(this.selectedPageSize)}
                ?disabled=${this.editLocked}
                @change=${(event) => (this.selectedPageSize = Number(event.target.value))}
            >
                ${[25, 50, 100].map(
                    (size) => html`<sp-menu-item value=${String(size)}>${size} fragments per page</sp-menu-item>`,
                )}
            </sp-picker>
        </nav>`;
    }

    get selectedTableHead() {
        return html`<sp-table-head>
            <sp-table-head-cell class="result-cell expansion"></sp-table-head-cell>
            ${RESULT_COLUMNS.map(
                ({ value, label }) => html`
                    <sp-table-head-cell class="result-cell ${value}">
                        ${label} ${this.columnResize.handle(value, label)}
                    </sp-table-head-cell>
                    ${value === 'offer'
                        ? html`<sp-table-head-cell class="result-cell remove">Remove</sp-table-head-cell>`
                        : nothing}
                `,
            )}
        </sp-table-head>`;
    }

    get fragmentsTable() {
        return html`
            <section class="fragments-table ${this.searchResults.length ? 'has-results' : ''}" aria-label="Fragments">
                <div class="results-scroll">
                    ${this.searchResults.length
                        ? html`<sp-table
                              class="item-table search-results"
                              style=${styleMap(this.columnResize.tableStyle())}
                              data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
                              .items=${this.displayRows}
                              .itemValue=${(row) => (row.parentId ? `${row.parentId}:${row.id}` : row.id)}
                              .renderItem=${(row) => this.renderSearchItem(row)}
                              @rangeChanged=${this.handleSearchRangeChange}
                          >
                              ${this.fragmentTableHead}
                          </sp-table>`
                        : html`<sp-table
                              class="item-table"
                              style=${styleMap(this.columnResize.tableStyle())}
                              data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
                          >
                              ${this.fragmentTableHead}
                              <sp-table-body></sp-table-body>
                          </sp-table>`}
                </div>
                ${!this.fragmentPickerOpen && this.searchResults.length
                    ? html`<p class="search-result-count" role="status">
                          ${this.searchResults.length} result(s)${this.hasMoreResults ? ' loaded' : ''}
                      </p>`
                    : nothing}
                ${!this.fragmentPickerOpen && this.currentSelection.size
                    ? html`<div class="selection-summary" role="status">
                          <span>${this.currentSelection.size} selected</span>
                          <sp-action-button quiet @click=${() => (this.pickerSelection = new Map())}
                              >Clear selection</sp-action-button
                          >
                      </div>`
                    : nothing}
                ${this.fragmentPickerOpen && this.searchResults.length && !this.pickerResults.length && !this.searching
                    ? html`<p class="search-message" role="status">No fragments match this title or offer ID.</p>`
                    : nothing}
                ${!this.searchResults.length || this.searching || this.fragmentsFailed ? this.searchState : nothing}
                ${!this.fragmentPickerOpen && this.hasMoreResults && !this.searching && !this.fragmentsFailed
                    ? html`<div class="search-pagination">
                          <sp-button variant="secondary" @click=${this.loadNextSearchPage}>Load more</sp-button>
                      </div>`
                    : nothing}
            </section>
        `;
    }

    get fragmentTableHead() {
        return html`<sp-table-head>
            <sp-table-head-cell class="result-cell expansion"></sp-table-head-cell>
            <sp-table-head-cell class="result-cell selection">
                <sp-checkbox
                    aria-label="Select all displayed fragments"
                    ?disabled=${!this.selectableRows.length}
                    .checked=${!!this.selectableRows.length && this.selectedDisplayedCount === this.selectableRows.length}
                    .indeterminate=${this.selectedDisplayedCount > 0 &&
                    this.selectedDisplayedCount < this.selectableRows.length}
                    @change=${this.handleSelectAll}
                ></sp-checkbox>
            </sp-table-head-cell>
            ${RESULT_COLUMNS.map(
                ({ value, label }) => html`
                    <sp-table-head-cell class="result-cell ${value}"
                        >${label} ${this.columnResize.handle(value, label)}</sp-table-head-cell
                    >
                `,
            )}
        </sp-table-head>`;
    }

    renderSearchItem(row, selected = !this.fragmentPickerOpen) {
        if (row.kind !== 'variations') return this.renderSearchRow(row, selected);
        const { state, parent } = row;
        const empty = row.empty;
        return html`<sp-table-cell class="variation-controls ${empty ? 'has-empty-variations' : ''}">
            <div class="variation-toolbar">
                <sp-tabs
                    quiet
                    .selected=${state?.tab ?? 'locale'}
                    @change=${(event) => this.handleVariationTabChange(event, parent, selected)}
                    aria-label="Variations of ${parent.text.fragmentTitle}"
                >
                    ${VARIATION_TABS.map(({ id, label }) => html`<sp-tab value=${id} label=${label}>${label}</sp-tab>`)}
                </sp-tabs>
                ${state?.loading
                    ? html`<sp-progress-circle size="s" indeterminate label="Loading variations"></sp-progress-circle>`
                    : state?.error
                      ? html`<span role="alert">Could not load variations.</span>
                            <sp-action-button @click=${() => this.loadVariations(parent, selected)}>Retry</sp-action-button>`
                      : nothing}
            </div>
            ${empty ? html`<p class="variation-empty" role="status">No ${state.tab} variations found.</p>` : nothing}
        </sp-table-cell>`;
    }

    renderSearchRow(row, selected = !this.fragmentPickerOpen) {
        const expanded = selected ? this.selectedExpandedRows : this.expandedRows;
        return html`
            <sp-table-cell class="result-cell expansion ${row.variationClass ?? ''}">
                ${row.parentId
                    ? nothing
                    : html`<sp-action-button
                          quiet
                          label="${expanded.has(row.id) ? 'Collapse' : 'Expand'} variations of ${row.text.fragmentTitle}"
                          aria-expanded=${expanded.has(row.id)}
                          @click=${() => this.toggleVariations(row, selected)}
                      >
                          ${expanded.has(row.id)
                              ? html`<sp-icon-chevron-down slot="icon"></sp-icon-chevron-down>`
                              : html`<sp-icon-chevron-right slot="icon"></sp-icon-chevron-right>`}
                      </sp-action-button>`}
            </sp-table-cell>
            ${selected
                ? nothing
                : html`<sp-table-cell class="result-cell selection ${row.variationClass ?? ''}" data-fragment-id=${row.id}>
                      <sp-checkbox
                          aria-label="Select ${row.parentId ? 'variation' : 'fragment'} ${row.text.fragmentTitle}"
                          .checked=${this.currentSelection.has(row.id)}
                          @change=${(event) => this.handleFragmentSelection(event, row)}
                      ></sp-checkbox>
                  </sp-table-cell>`}
            ${RESULT_COLUMNS.map(({ value }) => {
                const text = row.text[value] ?? row[value] ?? '';
                return html`<sp-table-cell
                        class="result-cell ${value} ${value === 'offerId' ? 'offer-id' : ''} ${row.variationClass ?? ''}"
                        title=${text}
                    >
                        ${value === 'offer' && row.icon ? html`<img class="mnemonic-icon" src=${row.icon} alt="" />` : nothing}
                        ${value === 'offerId'
                            ? text
                                ? renderCopyableValue(this, text, {
                                      ariaLabel: 'Copy Offer ID',
                                      successMessage: 'Offer ID copied to clipboard',
                                      errorMessage: 'Failed to copy Offer ID',
                                  })
                                : nothing
                            : html`<span class="title-clamp">
                                  ${this.searchSourceFields.includes(value)
                                      ? row.values[value].map(
                                            (entry, index) =>
                                                html`${index ? ', ' : ''}${highlightSearchText(
                                                    String(entry ?? ''),
                                                    selected ? this.findText.trim() : this.searchedQuery,
                                                    this.matchCase,
                                                    selected && value !== 'tags' ? this.replaceText : '',
                                                )}`,
                                        )
                                      : text}
                              </span>`}
                    </sp-table-cell>
                    ${selected && value === 'offer'
                        ? html`<sp-table-cell class="result-cell remove ${row.variationClass ?? ''}" data-fragment-id=${row.id}>
                              <sp-action-button
                                  quiet
                                  label="Remove ${row.text.fragmentTitle}"
                                  ?disabled=${this.editLocked}
                                  @click=${() => this.removeFragment(row)}
                              >
                                  <sp-icon-remove-circle slot="icon"></sp-icon-remove-circle>
                              </sp-action-button>
                          </sp-table-cell>`
                        : nothing}`;
            })}
        `;
    }

    get searchState() {
        if (this.fragmentsFailed) {
            return html`<div class="search-message" role="alert">
                <p>Could not load fragments for text search.</p>
                <sp-button variant="secondary" @click=${this.retrySearch}>Retry</sp-button>
            </div>`;
        }
        if (this.searching) {
            return html`<div class="search-message" role="status">
                <sp-progress-circle label="Searching fragments" indeterminate></sp-progress-circle>
                <p>Searching fragments...</p>
            </div>`;
        }
        let heading = 'No search queries entered yet';
        let description = 'Enter a word or phrase in Find to search fragments.';
        if (this.findText.trim() && !this.searchFields.length) {
            heading = 'No search fields selected';
            description = 'Select Everywhere or one or more fields in Search in.';
        } else if (this.findText.trim() && !this.searchedQuery) {
            heading = 'Press Enter to find fragments';
            description = 'Search starts when you press Enter in Find.';
        } else if (this.searchedQuery) {
            heading = this.hasMoreResults ? 'No matches in loaded pages' : 'No matching fragments';
            description = this.hasMoreResults
                ? 'Load more to continue searching.'
                : 'Try different text or select more search fields.';
        }
        return html`<sp-illustrated-message>
            <sp-icon-cloud size="xxl"></sp-icon-cloud>
            <h2 slot="heading">${heading}</h2>
            <p slot="description">${description}</p>
        </sp-illustrated-message>`;
    }

    get saveDialog() {
        if (!this.saveDialogOpen) return nothing;
        return html`
            <sp-overlay
                type="modal"
                open
                @keydown=${(event) => {
                    if (this.saving && event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }}
                @sp-closed=${(event) => {
                    if (event.target === event.currentTarget) this.closeSaveDialog();
                }}
            >
                <sp-dialog-wrapper headline="Save edits" underlay no-divider size="m">
                    <div class="label-row">
                        <sp-field-label for="save-project-title">Title</sp-field-label>
                        <sp-action-button quiet label="Project name format" data-testid="title-info">
                            <sp-icon-info slot="icon"></sp-icon-info>
                            <sp-tooltip self-managed placement="top"
                                >Format: [project title]-MWPW|DOTCOM-[Jira number]</sp-tooltip
                            >
                        </sp-action-button>
                    </div>
                    <sp-textfield
                        id="save-project-title"
                        data-testid="title-input"
                        placeholder="Project title-MWPW-123456"
                        .value=${this.projectTitle}
                        ?disabled=${this.editLocked || this.saving}
                        ?invalid=${!!this.projectTitle && !!this.titleError}
                        @input=${this.handleTitleInput}
                        @keydown=${(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                this.save();
                            }
                        }}
                        autofocus
                    >
                        <sp-help-text slot="negative-help-text" data-testid="title-error">${this.titleError}</sp-help-text>
                    </sp-textfield>
                    <sp-button-group class="save-dialog-actions">
                        <sp-button variant="secondary" ?disabled=${this.saving} @click=${this.closeSaveDialog}
                            >Cancel</sp-button
                        >
                        <sp-button
                            data-testid="confirm-save"
                            variant="accent"
                            ?disabled=${this.saving || !!this.titleError}
                            @click=${this.save}
                            >${this.saving ? 'Saving...' : 'Save'}</sp-button
                        >
                    </sp-button-group>
                </sp-dialog-wrapper>
            </sp-overlay>
        `;
    }

    render() {
        if (this.loading) return html`<sp-progress-circle label="Loading project" indeterminate></sp-progress-circle>`;
        if (this.loadFailed) return this.loadErrorView;
        return html`
            ${this.executionNotice} ${this.projectHeader} ${this.generalInfo} ${this.replacementDetails}
            ${this.selectedFragmentsTable}
            <mas-quick-actions
                drag-handle-style="bar"
                .actions=${[
                    QUICK_ACTION.SAVE,
                    QUICK_ACTION.PUBLISH,
                    ...(this.showUndo ? [QUICK_ACTION.REVERT] : []),
                    QUICK_ACTION.DELETE,
                ]}
                .iconOverrides=${{
                    [QUICK_ACTION.SAVE]: { icon: SAVE_SVG, title: 'Save' },
                    [QUICK_ACTION.REVERT]: { title: 'Undo' },
                    [QUICK_ACTION.DELETE]: { icon: DELETE_SVG, title: 'Delete', className: 'delete-action' },
                }}
                .disabled=${this.disabledActions}
                @save=${this.openSaveDialog}
                @publish=${this.publish}
                @revert=${this.confirmUndo}
                @delete=${() => {
                    if (!this.editLocked) this.deleteDialogOpen = true;
                }}
            ></mas-quick-actions>
            ${this.deleteDialog} ${this.saveDialog} ${this.fragmentPicker}
        `;
    }
}

customElements.define('mas-bulk-edit-editor', MasBulkEditEditor);
