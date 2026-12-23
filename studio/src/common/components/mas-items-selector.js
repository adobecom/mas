import { LitElement, html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import ReactiveController from '../../reactivity/reactive-controller.js';
import ItemsSelectionController from '../../reactivity/items-selection-controller.js';
import Store from '../../store.js';
import { CARD_MODEL_PATH, COLLECTION_MODEL_PATH, DICTIONARY_MODEL_PATH, SURFACES, TABLE_TYPE } from '../../constants.js';
import { uploadIcon } from '../../icons.js';
import { Fragment } from '../../aem/fragment.js';
import { Placeholder } from '../../aem/placeholder.js';
import {
    renderFragmentStatusCell,
    getStudioFragmentDisplayPath,
    stopPropagation,
    toggleShowSelected,
    renderSelectionToggle,
} from '../utils/render-utils.js';
import './mas-select-items-table.js';
import './mas-selected-items.js';
import { DEFAULT_ENABLED_FILTERS } from './mas-search-and-filters.js';
import { styles } from './mas-items-selector.css.js';
import { debounce, isUUID, extractSurfaceFromPath, extractLocaleFromPath } from '../../utils.js';

const IMPORT_CONTENT_TYPES = ['merch-card', 'merch-card-collection', 'mas-compare-chart', 'placeholder'];

export const TABS = [
    { value: TABLE_TYPE.CARDS, label: 'Fragments' },
    { value: TABLE_TYPE.COLLECTIONS, label: 'Collections' },
    { value: TABLE_TYPE.PLACEHOLDERS, label: 'Placeholders' },
];

class MasItemsSelector extends LitElement {
    static styles = styles;

    static properties = {
        viewOnly: { type: Boolean, reflect: true, attribute: 'view-only' },
        includeBaselines: { type: Boolean, attribute: 'include-baselines' },
        variant: { type: String, reflect: true },
        hideSelectedToggle: { type: Boolean, attribute: 'hide-selected-toggle' },
        searchQuery: { type: String, state: true },
        selectedTab: { type: String, state: true },
        importMode: { type: Boolean, state: true },
        importedUrls: { type: Array, state: true },
        allowedTypes: { type: Array, attribute: false },
        customTabs: { type: Array, attribute: false },
        maxSelectedCards: { type: Number, attribute: 'max-selected-cards' },
        lockedTemplateFilter: { type: String, attribute: 'locked-template-filter' },
        defaultTemplateFilter: { type: String, attribute: 'default-template-filter' },
        enabledFilters: { type: Array, attribute: false },
        selectableTabs: { type: Array, attribute: 'selectable-tabs' },
        variationTabs: { type: Array },
        variationColumns: { type: Array, attribute: false },
        variationCells: { type: Array, attribute: false },
        groupedVariationColumns: { type: Array, attribute: false },
        groupedVariationCells: { type: Array, attribute: false },
        hideVariationExpand: { type: Boolean, attribute: false },
        /** @type {(fragmentData: object) => string} */
        getDisplayName: { type: Function },
        renderFragmentStatusCell: { type: Function },
        hidePromoVariations: { type: Boolean, attribute: 'hide-promo-variations' },
        hideVariations: { type: Boolean, attribute: 'hide-variations' },
        hideGroupedVariations: { type: Boolean, attribute: 'hide-grouped-variations' },
        hideImportUrl: { type: Boolean, attribute: 'hide-import-url' },
        /** @type {string|string[]} */
        restrictImportSurface: { attribute: 'restrict-import-surface' },
        /** @type {(fragment: object) => true | string} return true to allow, or an error message to reject */
        validateImportFragment: { type: Function, attribute: false },
        renderTable: { type: Function, attribute: false },
        renderSearchFilters: { type: Function, attribute: false },
        normalizeSearchInput: { type: Function, attribute: false },
        onSearchChange: { type: Function, attribute: false },
        onTabChange: { type: Function, attribute: false },
        renderData: { type: Object, attribute: false },
    };

    itemsSelection = new ItemsSelectionController(this);

    constructor() {
        super();
        this.viewOnly = false;
        this.includeBaselines = false;
        this.variant = '';
        this.hideSelectedToggle = false;
        this.searchQuery = '';
        this.selectedTab = TABLE_TYPE.CARDS;
        this.allowedTypes = TABS.map((tab) => tab.value);
        this.customTabs = null;
        this.maxSelectedCards = Infinity;
        this.lockedTemplateFilter = '';
        this.defaultTemplateFilter = '';
        this.enabledFilters = DEFAULT_ENABLED_FILTERS;
        this.getDisplayName = getStudioFragmentDisplayPath;
        this.renderFragmentStatusCell = renderFragmentStatusCell;
        this.hidePromoVariations = false;
        this.hideVariations = false;
        this.hideGroupedVariations = false;
        this.hideImportUrl = false;
        this.importMode = false;
        this.importedUrls = [];
        this.restrictImportSurface = '';
        this.validateImportFragment = () => true;
        this.renderTable = null;
        this.renderSearchFilters = null;
        this.normalizeSearchInput = (value) => value;
        this.onSearchChange = () => {};
        this.onTabChange = () => {};
        this.renderData = null;
        this.variationColumns = null;
        this.variationCells = null;
        this.groupedVariationColumns = null;
        this.groupedVariationCells = null;
        this.hideVariationExpand = false;
    }

    connectedCallback() {
        super.connectedCallback();
        this.addEventListener('sp-opened', stopPropagation);
        const s = this.itemsSelection.value;
        this.storeController = new ReactiveController(this, [
            s.inEdit,
            s.showSelected,
            s.selectedCards,
            s.selectedCollections,
            s.selectedPlaceholders,
        ]);
    }

    get showSelected() {
        return this.itemsSelection.value.showSelected.value;
    }

    get selectedCount() {
        return this.tabs.reduce((count, tab) => count + this.#selectedPaths(tab.value).length, 0);
    }

    get tabs() {
        if (this.customTabs?.length) return this.customTabs;
        const allowedTypes = this.allowedTypes?.length ? this.allowedTypes : TABS.map((tab) => tab.value);
        const tabs = TABS.filter((tab) => allowedTypes.includes(tab.value));
        return this.includeBaselines ? [...tabs, { value: TABLE_TYPE.BASELINES, label: 'Baselines' }] : tabs;
    }

    #selectedPaths(type) {
        const selectionType = type === TABLE_TYPE.BASELINES ? TABLE_TYPE.CARDS : type;
        const paths = this.itemsSelection.value[`selected${this.#typeUppercased(selectionType)}`].value;
        if (type === TABLE_TYPE.BASELINES) return paths.filter(Fragment.isBaselinePath);
        if (type === TABLE_TYPE.CARDS && this.includeBaselines) return paths.filter((path) => !Fragment.isBaselinePath(path));
        return paths;
    }

    resetFilters() {
        this.shadowRoot.querySelectorAll('mas-search-and-filters').forEach((el) => el.resetFilters());
    }

    get searchFilterElements() {
        return this.shadowRoot.querySelectorAll('mas-search-and-filters');
    }

    /** @type {MasRepository} */
    get repository() {
        return document.querySelector('mas-repository');
    }

    #typeUppercased(type) {
        return type.charAt(0).toUpperCase() + type.slice(1);
    }

    #upsertDisplayCard(fragmentData) {
        if (!fragmentData?.path || fragmentData.model?.path !== CARD_MODEL_PATH) return;
        const store = this.itemsSelection.value;
        const fragment = {
            ...fragmentData,
            studioPath: this.getDisplayName(new Fragment(fragmentData)),
        };
        const upsert = (items = []) => [fragment, ...items.filter((item) => item.path !== fragment.path)];
        store.cardsByPaths.set(new Map(store.cardsByPaths.value).set(fragment.path, fragment));
        store.displayCards.set(upsert(store.displayCards.value));
        store.allCards.set(upsert(store.allCards.value));
        return fragment;
    }

    #appendSelectedCard(fragment) {
        if (!fragment?.path) return false;
        const store = this.itemsSelection.value;
        const selectedCards = store.selectedCards.value || [];
        if (selectedCards.includes(fragment.path)) return false;
        if (selectedCards.length >= this.maxSelectedCards) return false;
        store.selectedCards.set([...selectedCards, fragment.path]);
        return true;
    }

    #upsertDisplayCollection(fragmentData) {
        if (!fragmentData?.path || fragmentData.model?.path !== COLLECTION_MODEL_PATH) return;
        const store = this.itemsSelection.value;
        const fragment = {
            ...fragmentData,
            studioPath: this.getDisplayName(new Fragment(fragmentData)),
        };
        const upsert = (items = []) => [fragment, ...items.filter((item) => item.path !== fragment.path)];
        store.collectionsByPaths.set(new Map(store.collectionsByPaths.value).set(fragment.path, fragment));
        store.displayCollections.set(upsert(store.displayCollections.value));
        store.allCollections.set(upsert(store.allCollections.value));
        return fragment;
    }

    #appendSelectedCollection(fragment) {
        if (!fragment?.path) return false;
        const store = this.itemsSelection.value;
        const selectedCollections = store.selectedCollections.value || [];
        if (selectedCollections.includes(fragment.path)) return false;
        store.selectedCollections.set([...selectedCollections, fragment.path]);
        return true;
    }

    #upsertDisplayPlaceholder(fragmentData) {
        if (!fragmentData?.path || fragmentData.model?.path !== DICTIONARY_MODEL_PATH) return;
        const store = this.itemsSelection.value;
        const placeholder = new Placeholder(fragmentData);
        const upsert = (items = []) => [placeholder, ...items.filter((item) => item.path !== placeholder.path)];
        store.placeholdersByPaths.set(new Map(store.placeholdersByPaths.value).set(placeholder.path, placeholder));
        store.displayPlaceholders.set(upsert(store.displayPlaceholders.value));
        store.allPlaceholders.set(upsert(store.allPlaceholders.value));
        return placeholder;
    }

    #appendSelectedPlaceholder(placeholder) {
        if (!placeholder?.path) return false;
        const store = this.itemsSelection.value;
        const selectedPlaceholders = store.selectedPlaceholders.value || [];
        if (selectedPlaceholders.includes(placeholder.path)) return false;
        store.selectedPlaceholders.set([...selectedPlaceholders, placeholder.path]);
        return true;
    }

    #setImportedUrlStatus(fragmentId, status, errorMessage = null, path = null, displayName = null) {
        this.importedUrls = this.importedUrls.map((item) =>
            item.fragmentId === fragmentId ? { ...item, status, errorMessage, path, displayName } : item,
        );
    }

    #surfaceLabel(surfaceKey) {
        const entry = Object.values(SURFACES).find((s) => s.name === surfaceKey);
        return entry?.label ?? surfaceKey ?? 'This surface';
    }

    #removeAllImportedUrls() {
        const store = this.itemsSelection.value;
        const valid = this.importedUrls.filter((i) => i.status === 'valid');
        const cardPaths = valid.filter((i) => i.contentType === 'merch-card').map((i) => i.path);
        const collectionPaths = valid
            .filter((i) => i.contentType !== 'merch-card' && i.contentType !== 'placeholder')
            .map((i) => i.path);
        const placeholderPaths = valid.filter((i) => i.contentType === 'placeholder').map((i) => i.path);
        store.selectedCards.set(store.selectedCards.value.filter((p) => !cardPaths.includes(p)));
        store.selectedCollections.set(store.selectedCollections.value.filter((p) => !collectionPaths.includes(p)));
        store.selectedPlaceholders.set(store.selectedPlaceholders.value.filter((p) => !placeholderPaths.includes(p)));
        this.importedUrls = [];
    }

    #removeImportedUrl(item) {
        this.importedUrls = this.importedUrls.filter((i) => i.fragmentId !== item.fragmentId);
        if (item.status !== 'valid') return;
        const store = this.itemsSelection.value;
        const key =
            item.contentType === 'merch-card'
                ? 'selectedCards'
                : item.contentType === 'placeholder'
                  ? 'selectedPlaceholders'
                  : 'selectedCollections';
        store[key].set(store[key].value.filter((p) => p !== item.path));
    }

    async #processUrlText(text) {
        const lines = text.split(/\s+/).filter(Boolean);
        const allParsed = [];
        let duplicates = 0;
        for (const url of lines) {
            let parsedUrl;
            try {
                parsedUrl = new URL(url);
            } catch {
                continue;
            }
            const params = new URLSearchParams(parsedUrl.hash.slice(1));
            const contentType = params.get('content-type');
            const fragmentId = params.get(contentType === 'placeholder' ? 'search' : 'query');
            if (!fragmentId || !isUUID(fragmentId) || !IMPORT_CONTENT_TYPES.includes(contentType)) continue;
            if (this.importedUrls.some((item) => item.fragmentId === fragmentId)) {
                duplicates++;
                continue;
            }
            const tableType =
                contentType === 'merch-card'
                    ? TABLE_TYPE.CARDS
                    : contentType === 'placeholder'
                      ? TABLE_TYPE.PLACEHOLDERS
                      : TABLE_TYPE.COLLECTIONS;
            const allowed = this.allowedTypes.includes(tableType);
            allParsed.push({ url, fragmentId, contentType, allowed });
        }

        if (!allParsed.length) {
            if (duplicates > 0) {
                this.openToast(duplicates === 1 ? 'Already added' : `${duplicates} already added`, 'negative');
            } else {
                this.openToast('No valid URLs found', 'negative');
            }
            return;
        }

        const newItems = allParsed.map(({ url, fragmentId, contentType, allowed }) => ({
            url,
            fragmentId,
            contentType,
            allowed,
            status: 'loading',
            errorMessage: null,
            path: null,
        }));

        this.importedUrls = [...this.importedUrls, ...newItems];

        // Resolve every URL concurrently (fast), then decide inclusion sequentially in the
        // original paste order (deterministic) so limits like maxSelectedCards apply predictably.
        const resolved = await Promise.all(
            newItems.map(async (item) => {
                try {
                    const fragment = await this.repository?.aem?.sites?.cf?.fragments?.getById?.(item.fragmentId);
                    return { item, fragment: fragment ?? null };
                } catch {
                    return { item, fragment: null };
                }
            }),
        );

        let added = 0;
        let failed = 0;
        for (const { item, fragment } of resolved) {
            const displayName = fragment ? this.getDisplayName(new Fragment(fragment)) || fragment.path : null;
            const path = fragment?.path ?? null;

            if (!item.allowed) {
                failed++;
                this.#setImportedUrlStatus(item.fragmentId, 'error', 'Type not allowed here.', path, displayName);
                continue;
            }
            if (!fragment) {
                failed++;
                this.#setImportedUrlStatus(item.fragmentId, 'error', 'Fragment not found.');
                continue;
            }
            const surface = extractSurfaceFromPath(fragment.path);
            const allowedSurfaces = Array.isArray(this.restrictImportSurface)
                ? this.restrictImportSurface
                : this.restrictImportSurface
                  ? [this.restrictImportSurface]
                  : [];
            if (allowedSurfaces.length && !allowedSurfaces.includes(surface)) {
                failed++;
                this.#setImportedUrlStatus(
                    item.fragmentId,
                    'error',
                    `${this.#surfaceLabel(surface)} not allowed here.`,
                    path,
                    displayName,
                );
                continue;
            }
            if (item.contentType === 'placeholder') {
                const locale = extractLocaleFromPath(fragment.path);
                if (locale !== Store.localeOrRegion()) {
                    failed++;
                    this.#setImportedUrlStatus(item.fragmentId, 'error', `${locale} not allowed here.`, path, displayName);
                    continue;
                }
            }
            const validation = this.validateImportFragment(fragment);
            if (validation !== true) {
                failed++;
                this.#setImportedUrlStatus(
                    item.fragmentId,
                    'error',
                    typeof validation === 'string' ? validation : 'Not allowed here.',
                    path,
                    displayName,
                );
                continue;
            }
            const isCard = item.contentType === 'merch-card';
            const isPlaceholder = item.contentType === 'placeholder';
            const display = isCard
                ? this.#upsertDisplayCard(fragment)
                : isPlaceholder
                  ? this.#upsertDisplayPlaceholder(fragment)
                  : this.#upsertDisplayCollection(fragment);
            if (!display) {
                failed++;
                this.#setImportedUrlStatus(item.fragmentId, 'error', 'Unsupported fragment type.', path, displayName);
                continue;
            }
            const selectedField = isCard ? 'selectedCards' : isPlaceholder ? 'selectedPlaceholders' : 'selectedCollections';
            const selectedPaths = this.itemsSelection.value[selectedField].value || [];
            if (selectedPaths.includes(display.path)) {
                duplicates++;
                this.#setImportedUrlStatus(item.fragmentId, 'error', 'Already added.', path, displayName);
                continue;
            }
            const appended = isCard
                ? this.#appendSelectedCard(display)
                : isPlaceholder
                  ? this.#appendSelectedPlaceholder(display)
                  : this.#appendSelectedCollection(display);
            if (!appended) {
                failed++;
                this.#setImportedUrlStatus(
                    item.fragmentId,
                    'error',
                    `Max ${this.maxSelectedCards} fragments reached.`,
                    path,
                    displayName,
                );
                continue;
            }
            added++;
            this.#setImportedUrlStatus(item.fragmentId, 'valid', null, path, displayName);
        }

        if (added > 0 && failed === 0) {
            this.openToast(added === 1 ? 'Fragment added' : `${added} fragments added`, 'positive');
        } else if (added > 0 && failed > 0) {
            this.openToast(`${added} added, ${failed} not found`, 'negative');
        } else if (failed > 0) {
            this.openToast(failed === 1 ? 'Fragment not found' : `${failed} fragments not found`, 'negative');
        } else if (duplicates > 0) {
            this.openToast(duplicates === 1 ? 'Already added' : `${duplicates} already added`, 'negative');
        }
    }

    async #handleUrlPaste(e) {
        const text = (e.clipboardData?.getData('text') || '').trim();
        if (!text) return;
        e.preventDefault();
        if (e.target?.value !== undefined) e.target.value = '';
        await this.#processUrlText(text);
    }

    async #handleImportKeydown(e) {
        if (e.key !== 'Enter' || e.shiftKey) return;
        e.preventDefault();
        const text = e.target.value.trim();
        if (!text) return;
        e.target.value = '';
        await this.#processUrlText(text);
    }

    #toggleImportMode() {
        if (this.importMode) return;
        this.importMode = true;
        this.importedUrls = [];
        this.itemsSelection.value.showSelected.set(true);
    }

    #handleSelectedItemRemoved({ detail: { path } }) {
        this.importedUrls = this.importedUrls.filter((i) => i.path !== path);
    }

    #setSearchQuery = debounce((value) => {
        this.searchQuery = value;
        this.onSearchChange(value);
    }, 300);

    #handleSearchInput(e) {
        const raw = e.currentTarget?.value ?? '';
        const normalized = this.normalizeSearchInput(raw);
        if (normalized !== raw && e.currentTarget) e.currentTarget.value = normalized;
        this.#setSearchQuery(normalized);
    }

    #handleSearchSubmit(e) {
        e.preventDefault();
        const raw = e.currentTarget?.value ?? '';
        const normalized = this.normalizeSearchInput(raw);
        if (normalized !== raw && e.currentTarget) e.currentTarget.value = normalized;
        this.searchQuery = normalized;
        this.onSearchChange(normalized);
    }

    #handleTabChange({ target: { selected } }) {
        if (this.importMode) {
            this.importMode = false;
            this.importedUrls = [];
        }
        this.selectedTab = selected;
        this.onTabChange(selected);
    }

    #getTabLabel(tab) {
        if (this.viewOnly) {
            const count = this.#selectedPaths(tab.value).length;
            return `${tab.label} (${count})`;
        }
        return tab.label;
    }

    openToast(text, variant = 'info') {
        const toast =
            this.shadowRoot.querySelector(`sp-tab-panel[value="${this.selectedTab}"] sp-toast`) ??
            this.shadowRoot.querySelector('sp-toast');
        if (toast) {
            toast.textContent = text;
            toast.variant = variant;
            toast.open = true;
        }
    }

    #showToast({ detail: { text, variant } }) {
        this.openToast(text, variant);
    }

    #renderDefaultItemsTable(type) {
        return html`
            <mas-select-items-table
                type=${type}
                .viewOnly=${this.viewOnly}
                .type=${type}
                .separateBaselines=${this.includeBaselines}
                .maxSelectedCards=${this.maxSelectedCards}
                .selectableTabs=${this.selectableTabs}
                .tabs=${this.variationTabs}
                .getDisplayName=${this.getDisplayName}
                .renderFragmentStatusCell=${this.renderFragmentStatusCell}
                .hidePromoVariations=${this.hidePromoVariations}
                .hideVariations=${this.hideVariations}
                .hideGroupedVariations=${this.hideGroupedVariations}
                .variationColumns=${this.variationColumns}
                .variationCells=${this.variationCells}
                .groupedVariationColumns=${this.groupedVariationColumns}
                .groupedVariationCells=${this.groupedVariationCells}
                .hideVariationExpand=${this.hideVariationExpand}
                @show-toast=${this.#showToast}
            ></mas-select-items-table>
        `;
    }

    #renderItemsTable(tab) {
        return this.renderTable ? this.renderTable(tab, this) : this.#renderDefaultItemsTable(tab.value);
    }

    #renderDefaultSearchFilters(tab) {
        return html`
            <mas-search-and-filters
                .type=${tab.value}
                .searchQuery=${tab.value === this.selectedTab ? this.searchQuery : ''}
                .searchOnly=${[TABLE_TYPE.PLACEHOLDERS, TABLE_TYPE.COLLECTIONS, TABLE_TYPE.BASELINES].includes(tab.value)}
                .lockedTemplateFilter=${tab.value === TABLE_TYPE.CARDS ? this.lockedTemplateFilter : ''}
                .defaultTemplateFilter=${tab.value === TABLE_TYPE.CARDS ? this.defaultTemplateFilter : ''}
                .enabledFilters=${this.enabledFilters}
            ></mas-search-and-filters>
        `;
    }

    #renderSearchFilters(tab) {
        return this.renderSearchFilters ? this.renderSearchFilters(tab, this) : this.#renderDefaultSearchFilters(tab);
    }

    willUpdate() {
        const tabs = this.tabs;
        const next = tabs.some((tab) => tab.value === this.selectedTab) ? this.selectedTab : tabs[0]?.value || TABLE_TYPE.CARDS;
        if (next !== this.selectedTab) this.selectedTab = next;
    }

    #renderTabs(tabs, showingSelection) {
        return html`
            <div class="tabs-container">
                <sp-tabs quiet .selected=${this.selectedTab} @change=${this.#handleTabChange}>
                    ${repeat(
                        tabs,
                        (tab) => tab.value,
                        (tab) => html`<sp-tab value=${tab.value} label=${tab.label}>${this.#getTabLabel(tab)}</sp-tab>`,
                    )}
                    ${repeat(
                        tabs,
                        (tab) => tab.value,
                        (tab) => html`
                            <sp-tab-panel value=${tab.value} class=${this.viewOnly ? 'view-only' : ''}>
                                ${this.viewOnly ? nothing : this.#renderSearchFilters(tab)}
                                <div
                                    class="container ${this.viewOnly ? 'view-only' : ''} ${showingSelection
                                        ? 'show-selected'
                                        : ''}"
                                >
                                    ${this.#renderItemsTable(tab)}
                                    ${this.viewOnly
                                        ? nothing
                                        : html`<mas-selected-items
                                              .getDisplayName=${this.getDisplayName}
                                          ></mas-selected-items>`}
                                </div>
                                <sp-toast timeout="6000" @close=${(event) => event.stopPropagation()}></sp-toast>
                            </sp-tab-panel>
                        `,
                    )}
                </sp-tabs>
                ${this.viewOnly || this.hideImportUrl
                    ? nothing
                    : html`
                          <sp-button variant="secondary" class="import-url-btn ghost-button" @click=${this.#toggleImportMode}>
                              <sp-icon slot="icon">${uploadIcon}</sp-icon>
                              Import via URL
                          </sp-button>
                      `}
            </div>
        `;
    }

    #renderImportStatusCell(item) {
        if (item.status === 'loading') {
            return html`<span class="import-item-status status-pending">Loading…</span>`;
        }
        if (item.status === 'valid') {
            return html`<span class="import-item-status status-valid">
                <sp-icon-checkmark-circle></sp-icon-checkmark-circle>
                Validated
            </span>`;
        }
        return html`<span class="import-item-status status-error">
            <sp-icon-alert></sp-icon-alert>
            ${item.errorMessage || 'Invalid.'}
        </span>`;
    }

    #renderInvalidItemsWarning() {
        const invalidCount = this.importedUrls.filter((i) => i.status === 'error').length;
        if (!invalidCount) return nothing;
        return html`<p class="import-invalid-warning">
            <sp-icon-alert></sp-icon-alert>
            ${invalidCount} ${invalidCount === 1 ? 'item is' : 'items are'} invalid and won't be added. Cancel to review the
            links, or continue to add only the valid items.
        </p>`;
    }

    #renderImportPanel() {
        const count = this.importedUrls.length;
        const isLoading = this.importedUrls.some((i) => i.status === 'loading');
        return html`
            <div class="import-url-view">
                <h3 class="import-url-heading">Import from URL</h3>
                <div class="import-url-content">
                    <div class="import-url-left">
                        ${count > 0
                            ? html`<div class="import-items-box">
                                  <div class="import-items-header">
                                      <span>URL</span>
                                      <span>Status</span>
                                      <span>Actions</span>
                                  </div>
                                  <ul class="import-items-list">
                                      ${repeat(
                                          this.importedUrls,
                                          (item) => item.fragmentId,
                                          (item) => html`
                                              <li class="import-item-row">
                                                  <a
                                                      href=${item.url}
                                                      target="_blank"
                                                      rel="noopener noreferrer"
                                                      class="import-item-link"
                                                      @click=${(e) => e.stopPropagation()}
                                                      >${item.displayName || item.path || item.url}</a
                                                  >
                                                  ${this.#renderImportStatusCell(item)}
                                                  <span class="import-actions-cell">
                                                      <sp-action-button
                                                          quiet
                                                          size="xs"
                                                          @click=${() => this.#removeImportedUrl(item)}
                                                      >
                                                          <sp-icon-delete slot="icon"></sp-icon-delete>
                                                          Remove
                                                      </sp-action-button>
                                                  </span>
                                              </li>
                                          `,
                                      )}
                                      <li class="import-footer-row">
                                          <span class="footer-count">${count} URL${count !== 1 ? 's' : ''}</span>
                                          <span></span>
                                          <span class="import-actions-cell">
                                              <sp-action-button
                                                  quiet
                                                  size="xs"
                                                  label="Remove all"
                                                  @click=${this.#removeAllImportedUrls}
                                              >
                                                  <sp-icon-delete slot="icon"></sp-icon-delete>
                                                  Remove all
                                              </sp-action-button>
                                          </span>
                                      </li>
                                  </ul>
                              </div>`
                            : nothing}
                        ${this.#renderInvalidItemsWarning()}
                        <div class="import-url-input-section">
                            <p class="import-url-label">Enter URLs (one per line)</p>
                            <textarea
                                class="import-url-input"
                                placeholder="https://mas.adobe.com/studio.html#..."
                                @paste=${this.#handleUrlPaste}
                                @keydown=${this.#handleImportKeydown}
                            ></textarea>
                        </div>
                    </div>
                    ${this.showSelected
                        ? html`<div class="import-selected-panel">
                              <mas-selected-items
                                  .getDisplayName=${this.getDisplayName}
                                  .loading=${isLoading}
                                  @selected-item-removed=${this.#handleSelectedItemRemoved}
                              ></mas-selected-items>
                          </div>`
                        : nothing}
                </div>
                <sp-toast timeout="6000" @close=${(event) => event.stopPropagation()}></sp-toast>
            </div>
        `;
    }

    render() {
        const count = this.selectedCount;
        const showingSelection = this.showSelected && count;
        const tabs = this.tabs;
        return html`
            ${this.viewOnly
                ? nothing
                : html`
                      <div class="dialog-header">
                          <h2>Select items</h2>
                          ${this.importMode
                              ? nothing
                              : html`<sp-search
                                    size="m"
                                    placeholder="Search..."
                                    @input=${this.#handleSearchInput}
                                    @submit=${this.#handleSearchSubmit}
                                ></sp-search>`}
                      </div>
                  `}
            ${this.importMode
                ? html`
                      <div class="tabs-container import-mode">
                          <sp-tabs quiet .selected=${''} @change=${this.#handleTabChange}>
                              ${repeat(
                                  tabs,
                                  (tab) => tab.value,
                                  (tab) =>
                                      html`<sp-tab value=${tab.value} label=${tab.label}>${this.#getTabLabel(tab)}</sp-tab>`,
                              )}
                          </sp-tabs>
                          <sp-button variant="secondary" class="import-url-btn" @click=${this.#toggleImportMode}>
                              <sp-icon slot="icon">${uploadIcon}</sp-icon>
                              Import via URL
                          </sp-button>
                      </div>
                      ${this.#renderImportPanel()}
                  `
                : this.#renderTabs(tabs, showingSelection)}
            ${this.viewOnly || this.hideSelectedToggle
                ? nothing
                : renderSelectionToggle({ count, showingSelection, onToggle: toggleShowSelected })}
        `;
    }
}

customElements.define('mas-items-selector', MasItemsSelector);
