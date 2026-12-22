import { html, LitElement, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { Fragment } from '../aem/fragment.js';
import { styles } from './merch-card-collection-editor.css.js';
import { VARIANT_NAMES } from './variant-picker.js';
import {
    FIELD_MODEL_MAPPING,
    COLLECTION_MODEL_PATH,
    CARD_MODEL_PATH,
    VARIANT_CAPABILITIES,
    STAGED,
    TABLE_TYPE,
    QUICK_ACTION,
    PAGE_NAMES,
    TAG_PROMOTION_PREFIX,
} from '../constants.js';
import Store from '../store.js';
import router from '../router.js';
import { getFromFragmentCache } from '../mas-repository.js';
import generateFragmentStore from '../reactivity/source-fragment-store.js';
import ReactiveController from '../reactivity/reactive-controller.js';
import { parseStudioDeepLinksFromText, previewFragmentOnPage, showToast } from '../utils.js';
import { applyCorrectorToFragment } from '../utils/corrector-helper.js';
import { renderSpIcon } from '../constants/icon-library.js';
import { pushItemsSelectionStore, popItemsSelectionStore } from '../common/items-selection-store.js';
import { classifyVariationByPath } from '../utils/variation-search.js';
import { fragmentIsPromoVariation } from '../promotions/promotion-model.js';
import '../fields/mnemonic-field.js';
import '../common/components/mas-items-selector.js';
import '../mas-quick-actions.js';

const CARDS_SECTION = 'cards-section';
const validateImportFragment = (fragment) => {
    if (!classifyVariationByPath(fragment.path).isVariation && !fragmentIsPromoVariation(fragment)) return true;
    const kind = fragment.model?.path === COLLECTION_MODEL_PATH ? 'collection' : 'card';
    return `Variations can't be added to a collection. Add the default ${kind} instead.`;
};
// Surface/locale the shared picker slice was last loaded for.
let pickerContext = null;

/** Floating quick-actions bar (mas-quick-actions) used for collections instead of the app's
 * global left sidenav toolbar, matching promotions/translation project editors. Mirrors the
 * sidenav toolbar's actions plus the former floating editor's Discard. */
const COLLECTION_QUICK_ACTIONS = [
    QUICK_ACTION.SAVE,
    QUICK_ACTION.DISCARD,
    QUICK_ACTION.CREATE_VARIATION,
    QUICK_ACTION.DUPLICATE,
    QUICK_ACTION.PREVIEW,
    QUICK_ACTION.PUBLISH,
    QUICK_ACTION.COPY,
    QUICK_ACTION.HISTORY,
    QUICK_ACTION.DELETE,
];
// Like the sidenav toolbar, variations can't spawn variations or be duplicated.
const VARIATION_HIDDEN_QUICK_ACTIONS = [QUICK_ACTION.CREATE_VARIATION, QUICK_ACTION.DUPLICATE];

class MerchCardCollectionEditor extends LitElement {
    static get properties() {
        return {
            draggingFieldName: { type: String, state: true },
            draggingIndex: { type: Number, state: true },
            fragmentStore: { type: Object, attribute: false },
            localeDefaultFragment: { type: Object, attribute: false },
            isVariation: { type: Boolean },
            updateFragment: { type: Function },
            collectionPasteLinksInput: { type: String, state: true },
            collectionPasteLinksItems: { type: Array, state: true },
            hideCards: { type: Boolean, state: true },
            sidenavExpanded: { type: Boolean, state: true },
        };
    }

    #fragmentReferencesMap = new Map();
    #itemsSelectionStoreToken = null;
    #mappedReferences;
    #referencesMapRun = 0;
    #referencesMapAppliedRun = 0;

    static get styles() {
        return [styles];
    }

    constructor() {
        super();
        this.draggingIndex = -1;
        this.collectionPasteLinksInput = '';
        this.collectionPasteLinksItems = [];
        this.hideCards = false;
        this.sidenavExpanded = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this.#addEventListeners();
        this.#itemsSelectionStoreToken = pushItemsSelectionStore(Store.collectionCards);
        this.#resetPickerCacheOnContextChange();

        if (this.repository?.loadAllCollections) {
            this.repository.loadAllCollections(Store.collectionCards);
        }

        if (this.fragmentStore) {
            this.initFragmentReferencesMap();
        }
    }

    disconnectedCallback() {
        this.#removeEventListeners();
        popItemsSelectionStore(this.#itemsSelectionStoreToken);
        this.#itemsSelectionStoreToken = null;
        super.disconnectedCallback();
        this.hideItemPreview();
    }

    /** The picker slice outlives the editor and its loader skips subscribing once cards are cached,
     * so drop the cached items when the editor reopens on another surface or locale. */
    #resetPickerCacheOnContextChange() {
        const context = `${Store.search.value.path}/${Store.filters.value.locale}`;
        if (context === pickerContext) return;
        pickerContext = context;
        const store = Store.collectionCards;
        store.allCards.set([]);
        store.cardsByPaths.set(new Map());
        store.displayCards.set([]);
        store.offerDataCache.clear();
        store.groupedVariationsByParent.set(new Map());
        store.groupedVariationsData.set(new Map());
        store.allCollections.set([]);
        store.allCollections.setMeta('loaded', false);
        store.collectionsByPaths.set(new Map());
        store.displayCollections.set([]);
    }

    #addEventListeners() {
        this.addEventListener('dragover', this.handleDragOver);
        this.addEventListener('dragleave', this.handleDragLeave);
        this.addEventListener('drop', this.handleDrop);
    }

    #removeEventListeners() {
        this.removeEventListener('dragover', this.handleDragOver);
        this.removeEventListener('dragleave', this.handleDragLeave);
        this.removeEventListener('drop', this.handleDrop);
    }

    /** @returns {import('../mas-repository.js').MasRepository | null} */
    get repository() {
        return document.querySelector('mas-repository');
    }

    update(changedProperties) {
        // A fragment opened from the list starts without references; the editor's background refresh
        // replaces the `references` array in place later, so rebuild the map whenever it changes too.
        if (
            changedProperties.has('fragmentStore') ||
            changedProperties.has('localeDefaultFragment') ||
            this.fragment?.references !== this.#mappedReferences
        ) {
            this.initFragmentReferencesMap();
        }
        super.update(changedProperties);
    }

    async initFragmentReferencesMap() {
        if (!this.fragmentStore) return;

        this.#mappedReferences = this.fragment?.references;
        // Rebuilds can overlap (connectedCallback, update, late references); only the latest one may apply.
        const run = ++this.#referencesMapRun;
        const referencesMap = new Map();
        const ownReferences = this.fragment?.references || [];
        // In variation context, also load parent references so inherited cards/categories can be displayed
        const parentReferences = this.localeDefaultFragment?.references || [];
        const allReferences = [...ownReferences];
        for (const ref of parentReferences) {
            if (!allReferences.find((r) => r.id === ref.id)) allReferences.push(ref);
        }

        const previewStores = [];
        for (const ref of allReferences) {
            let fragmentStore = Store.fragments.list.data.get().find((store) => store.value.id === ref.id);

            if (!fragmentStore) {
                // Use hydrated ref data first (from ?references=direct-hydrated); fall back to aem-fragment cache
                const fragment = ref.fields ? ref : await getFromFragmentCache(ref.id);
                if (run !== this.#referencesMapRun) return;
                if (!fragment) continue;
                fragmentStore = generateFragmentStore(fragment);
                previewStores.push(fragmentStore.previewStore);
            }
            referencesMap.set(ref.path, fragmentStore);
        }
        if (run !== this.#referencesMapRun || !this.isConnected) return;
        this.#fragmentReferencesMap = referencesMap;
        this.#referencesMapAppliedRun = run;
        const stores = [this.fragmentStore, ...previewStores, Store.profile, Store.users];
        if (this.reactiveController) this.reactiveController.updateStores(stores);
        else this.reactiveController = new ReactiveController(this, stores);

        this.requestUpdate();
    }

    async editFragment(item) {
        const fragmentStore = this.#fragmentReferencesMap.get(item);
        if (fragmentStore) {
            const fragment = fragmentStore.get();
            if (fragment?.id) {
                await router.navigateToFragmentEditor(fragment.id);
            }
        }
    }

    #getFieldValue(fieldName) {
        return this.fragment?.fields?.find((f) => f.name === fieldName)?.values?.[0] || '';
    }

    #getFieldValues(fieldName) {
        return this.fragment?.fields?.find((f) => f.name === fieldName)?.values || [];
    }

    get queryLabel() {
        return this.fragment?.getEffectiveFieldValue('queryLabel', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get label() {
        return this.fragment?.getEffectiveFieldValue('label', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get navigationLabel() {
        return this.fragment?.getEffectiveFieldValue('navigationLabel', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get icon() {
        return this.fragment?.getEffectiveFieldValue('icon', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get iconLight() {
        return this.fragment?.getEffectiveFieldValue('iconLight', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get fragment() {
        return this.fragmentStore?.get();
    }

    get isGroupedVariation() {
        return Fragment.isGroupedVariationPath(this.fragment?.path);
    }

    get pznTagsValue() {
        return this.fragment?.getFieldValues('pznTags').join(',') ?? '';
    }

    get searchText() {
        return this.fragment?.getEffectiveFieldValue('searchText', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get tagFiltersTitle() {
        return this.fragment?.getEffectiveFieldValue('tagFiltersTitle', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get tagFilters() {
        return (this.fragment?.getEffectiveFieldValues('tagFilters', this.localeDefaultFragment, this.isVariation) ?? []).join(
            ',',
        );
    }

    get linksTitle() {
        return this.fragment?.getEffectiveFieldValue('linksTitle', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get link() {
        return this.fragment?.getEffectiveFieldValue('link', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get linkIcon() {
        return this.fragment?.getEffectiveFieldValue('linkIcon', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    get linkText() {
        return this.fragment?.getEffectiveFieldValue('linkText', this.localeDefaultFragment, this.isVariation) ?? '';
    }

    #getField(fieldName) {
        return this.fragment?.fields?.find((field) => field.name === fieldName);
    }

    #getFieldState(fieldName) {
        return this.fragment?.getFieldState(fieldName, this.localeDefaultFragment, this.isVariation);
    }

    /** Only shows restore indicator (sp-icon-unlink) when the field is overridden — same as card editor. */
    #renderTextFieldStatusIndicator(fieldName) {
        if (!this.isVariation || !this.localeDefaultFragment) return nothing;
        if (this.#getFieldState(fieldName) !== 'overridden') return nothing;
        return this.#renderOverrideIndicatorLink(() => this.#resetTextFieldToParent(fieldName));
    }

    #resetTextFieldToParent(fieldName) {
        const success = this.fragmentStore.resetFieldToParent(fieldName);
        if (success) showToast('Field restored to parent value', 'positive');
    }

    #renderOverrideIndicatorLink(resetCallback) {
        return html`
            <div class="field-status-indicator">
                <sp-icon-unlink
                    class="field-status-icon field-status-inherited-link"
                    @click=${(event) => {
                        event.preventDefault();
                        resetCallback();
                    }}
                ></sp-icon-unlink>
                <a
                    href="#"
                    class="field-status-restore-link"
                    @click=${(event) => {
                        event.preventDefault();
                        resetCallback();
                    }}
                    >Click to restore.</a
                >
            </div>
        `;
    }

    #renderInheritedIndicatorLink(overrideCallback) {
        return html`
            <div class="field-status-indicator">
                <sp-icon-link class="field-status-icon field-status-inherited-link"></sp-icon-link>
                <a
                    href="#"
                    class="field-status-restore-link"
                    @click=${(event) => {
                        event.preventDefault();
                        overrideCallback();
                    }}
                    >Click to override.</a
                >
            </div>
        `;
    }

    #renderFieldStatusIndicator(fieldName, overrideCallback, resetCallback) {
        if (!this.isVariation || !this.localeDefaultFragment) return nothing;
        const state = this.#getFieldState(fieldName);
        if (state === 'inherited') return this.#renderInheritedIndicatorLink(overrideCallback);
        if (state === 'overridden' || state === 'same-as-parent') return this.#renderOverrideIndicatorLink(resetCallback);
        return nothing;
    }

    #overrideField(fieldName) {
        const parentField = this.localeDefaultFragment?.fields?.find((f) => f.name === fieldName);
        const parentValues = parentField?.values || [];
        if (!parentValues.length) return;

        // Cannot go through updateField/updateFragment because Fragment.updateField
        // auto-resets to inherited when values exactly match the parent's.
        // Directly mutate fields and notify the store.
        const fragment = this.fragmentStore.get();
        const existingField = fragment.fields?.find((f) => f.name === fieldName);
        if (existingField) {
            existingField.values = [...parentValues];
        } else {
            const newField = { name: fieldName, type: parentField?.type || 'text', values: [...parentValues] };
            if (parentField?.multiple) newField.multiple = true;
            fragment.fields.push(newField);
        }
        fragment.hasChanges = true;
        this.fragmentStore.notify();
        this.requestUpdate();
        showToast(`${fieldName} overridden`, 'positive');
    }

    #resetField(fieldName) {
        this.#updateFieldValues(fieldName, []);
        showToast(`${fieldName} restored to parent`, 'positive');
    }

    get defaultChild() {
        return this.#getFieldValue('defaultchild');
    }

    get #firstCardVariant() {
        if (!this.fragment) return null;

        const cardsField = this.#getField('cards');
        if (!cardsField?.values?.length) return null;

        const firstCardPath = cardsField.values[0];
        const firstCardStore = this.#fragmentReferencesMap.get(firstCardPath);
        if (!firstCardStore) return null;

        const firstCardFragment = firstCardStore.get();
        return firstCardFragment?.fields?.find((f) => f.name === 'variant')?.values?.[0];
    }

    get #supportsDefaultCard() {
        const variant = this.#firstCardVariant;
        if (!variant) return false;

        return VARIANT_CAPABILITIES.defaultCard.supported.includes(variant);
    }

    get #cardsHeader() {
        const cardsValues = this.fragment?.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation) ?? [];
        return html`
            <div class="section-header">
                <div class="section-title collapsible-title">
                    ${this.#renderCollapsibleTitle(
                        `Selected fragments (${cardsValues.length})`,
                        !this.hideCards,
                        'cards-container',
                        this.#toggleCards,
                    )}
                    ${this.#renderFieldStatusIndicator(
                        'cards',
                        () => this.#overrideField('cards'),
                        () => this.#resetField('cards'),
                    )}
                </div>
                <div class="cards-header-actions">
                    <overlay-trigger type="modal" triggered-by="click">
                        ${this.#cardsSelectorDialog}
                        <sp-button slot="trigger" size="s" variant="secondary" treatment="outline">
                            <sp-icon-add slot="icon"></sp-icon-add>
                            Add fragments
                        </sp-button>
                    </overlay-trigger>
                </div>
            </div>
        `;
    }

    #toggleCards = () => {
        this.hideCards = !this.hideCards;
    };

    /** Chevron toggle + heading shared by the collapsible sections. */
    #renderCollapsibleTitle(title, expanded, controls, onToggle) {
        return html`
            <sp-action-button
                quiet
                size="s"
                id="toggle-${controls}"
                label=${expanded ? `Collapse ${title}` : `Expand ${title}`}
                aria-expanded=${expanded}
                aria-controls=${controls}
                @click=${onToggle}
            >
                ${expanded
                    ? html`<sp-icon-chevron-down slot="icon"></sp-icon-chevron-down>`
                    : html`<sp-icon-chevron-right slot="icon"></sp-icon-chevron-right>`}
            </sp-action-button>
            <h2 @click=${onToggle}>${title}</h2>
        `;
    }

    /** Seeds the picker's selection scope with the collection's own current cards, mirroring
     * mas-compare-chart-editor's #openItemsSelector. */
    #openCardsSelector = () => {
        const cardsValues = this.fragment?.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation) ?? [];
        const cardsByPaths = new Map(Store.collectionCards.cardsByPaths.value);
        cardsValues.forEach((path) => {
            const fragment = this.#fragmentReferencesMap.get(path)?.get();
            if (fragment) cardsByPaths.set(path, fragment);
        });
        Store.collectionCards.cardsByPaths.set(cardsByPaths);
        Store.collectionCards.selectedCards.set([...cardsValues]);
        // Both pickers share this slice; clear the other type so its paths don't show up in this selection.
        Store.collectionCards.selectedCollections.set([]);
        Store.collectionCards.showSelected.set(true);
    };

    #confirmCardsSelector = ({ target }) => {
        target.close();
        this.#applyPickerSelection('cards', Store.collectionCards.selectedCards.value, Store.collectionCards.cardsByPaths);
    };

    /** Writes a picker's selection to `fieldName`. An unchanged selection is a no-op so that a
     * variation's inherited values aren't turned into a local override by merely confirming. */
    #applyPickerSelection(fieldName, selectedPaths, byPathsStore) {
        if (!this.fragment) return;

        const paths = [...new Set(selectedPaths || [])];
        const currentPaths =
            this.fragment.getEffectiveFieldValues(fieldName, this.localeDefaultFragment, this.isVariation) ?? [];
        if (paths.length === currentPaths.length && paths.every((path, index) => path === currentPaths[index])) return;
        if (this.#rejectsEmptyingInheritedList(fieldName, paths)) return;

        paths.forEach((path) => {
            const fragmentData = byPathsStore.value?.get(path) || Store.collectionCards.groupedVariationsData.value?.get(path);
            if (fragmentData) this.#addFragmentReference(fragmentData);
        });

        this.#updateFieldValues(fieldName, paths);
    }

    get #cardsSelectorDialog() {
        return html`<sp-dialog-wrapper
            class="collection-cards-selector-dialog"
            slot="click-content"
            headline="Select fragments"
            headline-visibility="none"
            confirm-label="Add selected items"
            cancel-label="Cancel"
            underlay
            no-divider
            @sp-opened=${this.#openCardsSelector}
            @confirm=${this.#confirmCardsSelector}
        >
            <mas-items-selector
                .allowedTypes=${[TABLE_TYPE.CARDS]}
                .selectableTabs=${[]}
                .validateImportFragment=${validateImportFragment}
                hide-variations
            ></mas-items-selector>
        </sp-dialog-wrapper>`;
    }

    get #cards() {
        if (!this.fragment) return nothing;

        const cardsValues = this.fragment.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation);
        const hasCards = cardsValues.length > 0;
        const inherited = this.#getFieldState('cards') === 'inherited';

        return html`
            ${this.#cardsHeader}
            <div id="cards-container" class="cards-container ${this.hideCards ? 'hidden' : ''}">
                ${hasCards
                    ? this.getItems({ values: cardsValues }, inherited)
                    : html`<div class="empty-fragments-placeholder">
                          No fragments selected yet. Use “Add fragments” to get started.
                      </div>`}
            </div>
        `;
    }

    #getCardsPasteLinksLines() {
        return this.collectionPasteLinksItems.filter((line) => line.trim().length > 0);
    }

    #removeCardsPasteLinkLine(line) {
        this.collectionPasteLinksItems = this.collectionPasteLinksItems.filter((l) => l !== line);
        this.requestUpdate();
    }

    /** Pasted clipboard lines are merged into the URL list; editing/deleting the textarea does not remove list rows. */
    #handleCardsPasteLinksPaste(e) {
        const clip = e.clipboardData?.getData('text/plain') ?? '';
        const lines = clip
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
        if (!lines.length) return;

        const seen = new Set(this.collectionPasteLinksItems);
        const merged = [...this.collectionPasteLinksItems];
        for (const line of lines) {
            if (!seen.has(line)) {
                seen.add(line);
                merged.push(line);
            }
        }
        if (merged.length !== this.collectionPasteLinksItems.length) {
            this.collectionPasteLinksItems = merged;
            this.requestUpdate();
        }
    }

    get #collectionPasteLinksSection() {
        const lines = this.#getCardsPasteLinksLines();
        return html`
            <div class="collection-paste-links">
                <sp-field-label for="collection-paste-collection-links">Paste collection links:</sp-field-label>
                ${lines.length
                    ? html`<div class="collection-paste-url-panel" role="list">
                          <div class="collection-paste-url-header" role="presentation">
                              <span class="collection-paste-url-col-url">URL</span>
                              <span class="collection-paste-url-col-action"></span>
                          </div>
                          ${repeat(
                              lines,
                              (line) => line,
                              (line) => html`
                                  <div class="collection-paste-url-row" role="listitem">
                                      <div class="collection-paste-url-text" title=${line}>${line}</div>
                                      <sp-action-button
                                          quiet
                                          size="s"
                                          label="Remove link"
                                          @click=${() => this.#removeCardsPasteLinkLine(line)}
                                      >
                                          <sp-icon-delete slot="icon"></sp-icon-delete>
                                      </sp-action-button>
                                  </div>
                              `,
                          )}
                      </div>`
                    : nothing}
                <sp-field-label for="collection-paste-links">Enter URLs</sp-field-label>
                <sp-textfield
                    id="collection-paste-links"
                    multiline
                    grows
                    .value=${this.collectionPasteLinksInput}
                    @input=${(e) => {
                        this.collectionPasteLinksInput = e.target.value;
                    }}
                    @paste=${this.#handleCardsPasteLinksPaste}
                ></sp-textfield>
                <sp-button variant="secondary" @click=${this.handleAddCardsPasteLinks}>Add from links</sp-button>
            </div>
        `;
    }

    handleAddCardsPasteLinks = async () => {
        if (!this.fragment) return;
        const text =
            this.collectionPasteLinksItems.length > 0
                ? this.collectionPasteLinksItems.join('\n')
                : (this.collectionPasteLinksInput ?? '').trim();
        if (!text) {
            showToast('Paste cards links.', 'negative');
            return;
        }
        await this.#applyCollectionLinksFromText(text);
    };

    /** @param {string} text */
    async #applyCollectionLinksFromText(text) {
        const repo = this.repository;
        if (!repo?.aem?.sites?.cf?.fragments?.getById) {
            showToast('Repository not available', 'negative');
            return;
        }

        const entries = parseStudioDeepLinksFromText(text);
        if (!entries.length) {
            showToast('No valid paste links found', 'negative');
            return;
        }

        const surface =
            Store.surface()?.split?.('/')?.filter(Boolean)?.[0]?.toLowerCase() || String(Store.surface() || '').toLowerCase();

        let added = 0;
        let skipped = 0;
        let variations = 0;

        for (const { contentType, fragmentId } of entries) {
            const targetField =
                contentType === 'merch-card' ? 'cards' : contentType === 'merch-card-collection' ? 'collections' : null;
            if (!targetField) {
                skipped++;
                continue;
            }
            try {
                const raw = await repo.aem.sites.cf.fragments.getById(fragmentId);
                if (!raw?.path || !raw.model?.path) {
                    skipped++;
                    continue;
                }
                applyCorrectorToFragment(raw, surface);
                const expectedModel = contentType === 'merch-card' ? CARD_MODEL_PATH : COLLECTION_MODEL_PATH;
                if (raw.model.path !== expectedModel) {
                    skipped++;
                    continue;
                }
                if (this.isFragmentAlreadyInCollection(raw.path)) {
                    skipped++;
                    continue;
                }
                if (validateImportFragment(raw) !== true) {
                    skipped++;
                    variations++;
                    continue;
                }
                this.#handleExternalDrop(raw, targetField, -1, { target: this });
                added++;
            } catch {
                skipped++;
            }
        }

        const variationLabel = variations === skipped ? 'variations' : `${variations} variation(s)`;
        const reason = variations ? `; ${variationLabel} aren't allowed in a collection` : '';
        if (added > 0) {
            this.collectionPasteLinksInput = '';
            this.collectionPasteLinksItems = [];
            showToast(`Added ${added} item(s)${skipped ? `, skipped ${skipped}${reason}` : ''}`, 'positive');
        } else {
            showToast(skipped ? `Could not add items (${skipped} skipped${reason})` : 'Nothing to add', 'negative');
        }
        this.requestUpdate();
    }

    get #defaultCardDropZone() {
        const hasDefaultCard = !!this.defaultChild;
        const defaultCardPath = hasDefaultCard ? this.getCardPathById(this.defaultChild) : null;
        const defaultCardStore = defaultCardPath ? this.#fragmentReferencesMap.get(defaultCardPath) : null;
        const defaultCardFragment = defaultCardStore?.get();
        const config = VARIANT_CAPABILITIES.defaultCard;

        return html`
            <div class="default-card-section">
                <div class="default-card-header">
                    <sp-icon-star size="s"></sp-icon-star>
                    <span>${config.label}</span>
                </div>
                <div
                    class="default-card-drop-zone ${hasDefaultCard ? 'has-default' : 'empty'}"
                    @dragover=${this.handleDefaultCardDragOver}
                    @dragleave=${this.handleDefaultCardDragLeave}
                    @drop=${this.handleDefaultCardDrop}
                    @dragenter=${(e) => e.preventDefault()}
                >
                    ${hasDefaultCard
                        ? html`
                              <div class="default-card-content">
                                  <div class="default-card-info">
                                      <div class="default-card-details">
                                          <span class="default-card-title"
                                              >${defaultCardFragment?.title ||
                                              defaultCardFragment?.fields?.find((f) => f.name === 'cardTitle')?.values?.[0] ||
                                              'Default Card'}</span
                                          >
                                          <span class="default-card-name">${defaultCardFragment?.name || ''}</span>
                                      </div>
                                  </div>
                                  <sp-action-button quiet size="s" @click=${this.removeDefaultCard}>
                                      <sp-icon-close slot="icon"></sp-icon-close>
                                  </sp-action-button>
                              </div>
                          `
                        : html`
                              <div class="drop-zone-placeholder">
                                  <sp-icon-order size="l"></sp-icon-order>
                                  <p>${config.helpText}</p>
                              </div>
                          `}
                </div>
            </div>
        `;
    }

    getCardPathById(fragmentId) {
        const cardsField = this.#getField('cards');
        if (!cardsField?.values) return null;

        const cardPath = cardsField.values.find((path) => {
            const cardStore = this.#fragmentReferencesMap.get(path);
            return cardStore?.get()?.id === fragmentId;
        });

        return cardPath || this.fragment?.references?.find((ref) => ref.id === fragmentId)?.path || null;
    }

    /** Seeds the picker's selection scope with the collection's own current categories, mirroring
     * #openCardsSelector. */
    #openCollectionsSelector = () => {
        const collectionsValues =
            this.fragment?.getEffectiveFieldValues('collections', this.localeDefaultFragment, this.isVariation) ?? [];
        const collectionsByPaths = new Map(Store.collectionCards.collectionsByPaths.value);
        collectionsValues.forEach((path) => {
            const fragment = this.#fragmentReferencesMap.get(path)?.get();
            if (fragment) collectionsByPaths.set(path, fragment);
        });
        Store.collectionCards.collectionsByPaths.set(collectionsByPaths);
        Store.collectionCards.selectedCollections.set([...collectionsValues]);
        Store.collectionCards.selectedCards.set([]);
        Store.collectionCards.showSelected.set(true);
    };

    #confirmCollectionsSelector = ({ target }) => {
        target.close();
        this.#applyPickerSelection(
            'collections',
            Store.collectionCards.selectedCollections.value,
            Store.collectionCards.collectionsByPaths,
        );
    };

    get #collectionsSelectorDialog() {
        return html`<sp-dialog-wrapper
            class="collection-categories-selector-dialog"
            slot="click-content"
            headline="Select categories"
            headline-visibility="none"
            confirm-label="Add selected items"
            cancel-label="Cancel"
            underlay
            no-divider
            @sp-opened=${this.#openCollectionsSelector}
            @confirm=${this.#confirmCollectionsSelector}
        >
            <mas-items-selector
                .allowedTypes=${[TABLE_TYPE.COLLECTIONS]}
                .selectableTabs=${[]}
                .validateImportFragment=${validateImportFragment}
                hide-variations
            ></mas-items-selector>
        </sp-dialog-wrapper>`;
    }

    get #collections() {
        if (!this.fragment) return nothing;

        const collectionsValues = this.fragment.getEffectiveFieldValues(
            'collections',
            this.localeDefaultFragment,
            this.isVariation,
        );
        const hasCollections = collectionsValues.length > 0;
        const inherited = this.#getFieldState('collections') === 'inherited';

        return html`
            <div data-field-name="collections">
                <div class="section-header">
                    <div class="section-title">
                        <h2>Categories (${collectionsValues.length})</h2>
                        ${this.#renderFieldStatusIndicator(
                            'collections',
                            () => this.#overrideField('collections'),
                            () => this.#resetField('collections'),
                        )}
                    </div>
                    <div class="cards-header-actions">
                        <overlay-trigger type="modal" triggered-by="click">
                            ${this.#collectionsSelectorDialog}
                            <sp-button slot="trigger" size="s" variant="secondary" treatment="outline">
                                <sp-icon-add slot="icon"></sp-icon-add>
                                Add categories
                            </sp-button>
                        </overlay-trigger>
                    </div>
                </div>
                <div class="collections-container">
                    ${hasCollections
                        ? this.getItems({ values: collectionsValues }, inherited)
                        : html`<div class="empty-fragments-placeholder">
                              No categories selected yet. Use “Add categories” to get started.
                          </div>`}
                </div>
            </div>
            ${this.#collectionPasteLinksSection}
        `;
    }

    get #tip() {
        const cardsField = this.#getField('cards');
        const collectionsField = this.#getField('collections');
        const hasCards = cardsField?.values?.length > 0;
        const hasCollections = collectionsField?.values?.length > 0;

        if (hasCards || hasCollections) return nothing;

        return html`
            <div class="tip">
                <sp-icon-info-outline size="m"></sp-icon-info-outline>
                <div>Drag and drop cards or collections to add to this collection.</div>
            </div>
        `;
    }

    #buildItemActions(fragment) {
        return html`
            <div class="item-actions">
                <sp-action-button quiet variant="secondary" @click="${() => this.removeItem(fragment.path)}">
                    <sp-icon-close slot="icon" label="Remove item"></sp-icon-close>
                </sp-action-button>
                <sp-action-button quiet variant="secondary" @click="${() => this.editFragment(fragment.path)}">
                    <sp-icon-edit slot="icon" label="Edit item"></sp-icon-edit>
                </sp-action-button>
                ${fragment.model?.path === CARD_MODEL_PATH
                    ? html`
                          <sp-icon-preview
                              slot="icon"
                              label="Preview item"
                              @mouseover="${(e) => this.showItemPreview(e, fragment)}"
                              @mouseout="${() => this.hideItemPreview()}"
                          ></sp-icon-preview>
                      `
                    : nothing}
                <sp-icon-order size="m" label="Order"></sp-icon-order>
            </div>
        `;
    }

    #extractPlainText(html) {
        if (!html) return '';
        if (!html.includes('<')) return html;
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        return doc.body.textContent || '';
    }

    #getFragmentInfo(fragment) {
        const isCollection = fragment.model?.path === COLLECTION_MODEL_PATH;

        // Get label based on fragment type
        const label =
            fragment.fields?.find((field) => field.name === (isCollection ? 'label' : 'cardTitle'))?.values?.[0] || '';

        // Get icons based on fragment type
        let iconPaths = [];
        if (isCollection) {
            const iconPath = fragment.fields?.find((field) => field.name === 'icon')?.values?.[0];

            if (iconPath) iconPaths = [iconPath];
        } else {
            // For cards, get mnemonic icons
            iconPaths = fragment.fields?.find((field) => field.name === 'mnemonicIcon')?.values || [];
        }

        return { label, iconPaths: iconPaths.slice(0, 2) };
    }

    #renderIcon(iconPath, label) {
        if (!iconPath) {
            return nothing;
        } else if (iconPath.startsWith('sp-icon-')) {
            return html`${renderSpIcon(iconPath, VARIANT_NAMES.PLANS)}`;
        } else {
            return html`<img src="${iconPath}" alt="${label} icon" class="item-icon" />`;
        }
    }

    get #isLoadingReferences() {
        return !this.fragment?.references || this.#referencesMapAppliedRun !== this.#referencesMapRun;
    }

    get #itemPlaceholder() {
        return html`<div class="item-placeholder" aria-busy="true">
            <sp-progress-circle indeterminate size="s" label="Loading item"></sp-progress-circle>
            <span>Loading…</span>
        </div>`;
    }

    getItems(field, inherited = false) {
        return html`
            <div
                class="items-container ${inherited ? 'inherited' : ''}"
                @dragover="${(e) => !inherited && this.#handleItemsContainerDragOver(e, field)}"
                @drop="${(e) => !inherited && this.#handleItemsContainerDrop(e, field)}"
            >
                ${repeat(
                    field.values,
                    (item) => item,
                    (item, index) => {
                        const fragment = this.#fragmentReferencesMap.get(item)?.previewStore.get();
                        if (!fragment) return this.#isLoadingReferences ? this.#itemPlaceholder : nothing;

                        const { label, iconPaths } = this.#getFragmentInfo(fragment);
                        const isDefaultCard =
                            this.#supportsDefaultCard &&
                            fragment.id === this.defaultChild &&
                            fragment.model?.path === CARD_MODEL_PATH;

                        return html`
                            <div
                                class="item-wrapper ${isDefaultCard ? 'is-default-card' : ''}"
                                draggable="${!inherited}"
                                @dragstart="${(e) => !inherited && this.#dragStart(e, index, fragment.model)}"
                                @dragover="${(e) => !inherited && this.#dragOver(e, index, fragment.model)}"
                                @dragleave="${!inherited ? this.#dragLeave : nothing}"
                                @drop="${(e) => !inherited && this.#drop(e, index, fragment.model)}"
                                @dragend="${!inherited ? this.#dragEnd : nothing}"
                            >
                                <div class="item-content">
                                    ${isDefaultCard
                                        ? html` <sp-icon-star class="default-indicator" size="s"></sp-icon-star> `
                                        : nothing}
                                    <div class="item-text">
                                        <div class="item-label">${this.#extractPlainText(label)}</div>
                                        <div class="item-subtext">${this.#extractPlainText(fragment.title)}</div>
                                    </div>
                                    ${iconPaths.length > 0
                                        ? html`
                                              <div class="item-icons">
                                                  ${iconPaths.map((iconPath) => html`${this.#renderIcon(iconPath, label)}`)}
                                              </div>
                                          `
                                        : nothing}
                                </div>
                                ${inherited ? nothing : this.#buildItemActions(fragment)}
                            </div>
                        `;
                    },
                )}
            </div>
        `;
    }

    #dragStart(e, index, model) {
        this.draggingIndex = index;
        this.draggingFieldName = FIELD_MODEL_MAPPING[model.path];

        const field = this.#getField(this.draggingFieldName);
        const fragmentPath = field?.values?.[index];
        const fragmentStore = this.#fragmentReferencesMap.get(fragmentPath);
        const fragment = fragmentStore?.get();

        const dragData = {
            isInternalDrag: true,
            sourceIndex: index,
            fieldName: this.draggingFieldName,
            id: fragment?.id,
            path: fragment?.path,
            model: fragment?.model,
            title: fragment?.title,
        };

        e.dataTransfer.setData('application/json', JSON.stringify(dragData));
        e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
        e.dataTransfer.effectAllowed = 'move';
        e.target.classList.add('dragging');
    }

    #dragOver(e, index, model) {
        e.preventDefault();
        // Handle external drag
        if (this.draggingIndex === -1) {
            if (this.#canAcceptExternalDrag(e)) {
                e.dataTransfer.dropEffect = 'copy';
                e.target.closest('.item-wrapper')?.classList.add('dragover');
            }
            return;
        }

        // For internal drags, only allow if models match
        if (this.draggingIndex !== index && this.draggingFieldName === FIELD_MODEL_MAPPING[model.path]) {
            e.target.classList.add('dragover');
        }
    }

    #dragLeave(e) {
        e.preventDefault();
        e.stopPropagation();

        const itemWrapper = e.currentTarget.closest('.item-wrapper');
        if (itemWrapper) {
            itemWrapper.classList.remove('dragover');
        } else if (e.currentTarget === e.target) {
            e.currentTarget.classList.remove('dragover');
        }
    }

    #drop(e, index, model) {
        if (e.composedPath().find((el) => el.classList?.contains('default-card-drop-zone'))) {
            return;
        }

        e.preventDefault();
        e.stopPropagation();
        if (!this.fragment) return;

        const isInternalDrop = this.draggingIndex !== -1;
        const targetFieldName = isInternalDrop && model ? FIELD_MODEL_MAPPING[model?.path] : null;

        this.handleDropOperation(e, targetFieldName, index, isInternalDrop);

        if (isInternalDrop) {
            this.draggingIndex = -1;
            this.draggingFieldName = null;
        }
    }

    #dragEnd(e) {
        e.target.classList.remove('dragging');
        this.#removeAllDragoverClasses();
        this.draggingIndex = -1;
        this.draggingFieldName = null;
    }

    #canAcceptExternalDrag(event) {
        try {
            let fragmentData;
            try {
                const data = event.dataTransfer.getData('application/json');
                if (data) fragmentData = JSON.parse(data);
            } catch {}

            if (fragmentData?.isInternalDrag === true) return true;
            if (!fragmentData) return event.dataTransfer.types.includes('application/json');

            const modelPath = fragmentData.model?.path;
            if (!modelPath || !FIELD_MODEL_MAPPING[modelPath]) return false;

            return !fragmentData.path || !this.isFragmentAlreadyInCollection(fragmentData.path);
        } catch {
            return true;
        }
    }

    isFragmentAlreadyInCollection(fragmentPath) {
        if (!this.fragment || !fragmentPath) return false;

        const cardPaths = this.fragment.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation);
        const collectionPaths = this.fragment.getEffectiveFieldValues(
            'collections',
            this.localeDefaultFragment,
            this.isVariation,
        );

        return [...cardPaths, ...collectionPaths].includes(fragmentPath);
    }

    handleDropOperation(event, targetFieldName = null, targetIndex = -1, isInternalDrop = false) {
        if (!this.fragment) return;
        event.preventDefault();
        event.stopPropagation();

        this.#removeAllDragoverClasses();

        try {
            const data = event.dataTransfer.getData('application/json');
            if (!data) {
                return;
            }

            const parsedData = JSON.parse(data);

            // Handle internal drag
            if (isInternalDrop && this.draggingFieldName) {
                this.#handleInternalDrop(parsedData, targetFieldName, targetIndex);
                return;
            }

            // Skip internal marker in external context
            if (parsedData.isInternalDrag === true && !isInternalDrop) {
                return;
            }

            this.#handleExternalDrop(parsedData, targetFieldName, targetIndex, event);
        } catch (error) {
            // Silently handle error
        }
    }

    #handleInternalDrop(parsedData, targetFieldName, targetIndex) {
        const fieldName = this.draggingFieldName;
        const field = this.#getField(fieldName);

        if (!field || !field.values) {
            return;
        }

        // Check if dropping into different field type
        if (targetFieldName && targetFieldName !== fieldName) {
            return;
        }

        // For internal reordering
        const newValues = [...field.values];

        // Get the dragged item path
        const draggedPath = newValues[this.draggingIndex];
        if (!draggedPath) {
            return;
        }

        // Remove from original position and insert at new position
        newValues.splice(this.draggingIndex, 1);
        newValues.splice(targetIndex, 0, draggedPath);

        this.#updateFieldValues(fieldName, newValues);
    }

    #handleExternalDrop(fragmentData, targetFieldName, targetIndex, event) {
        // Validate model path
        if (!fragmentData.model || !FIELD_MODEL_MAPPING[fragmentData.model.path]) {
            return;
        }

        // Check for duplicates
        if (this.isFragmentAlreadyInCollection(fragmentData.path)) {
            return;
        }

        const variationError = validateImportFragment(fragmentData);
        if (variationError !== true) {
            showToast(variationError, 'negative');
            return;
        }

        const fieldName = targetFieldName || FIELD_MODEL_MAPPING[fragmentData.model.path];

        // Check if drop is on specific section
        if (!targetFieldName) {
            const dropTarget = event.target.closest('[data-field-name]');
            if (dropTarget) {
                const sectionFieldName = dropTarget.getAttribute('data-field-name');
                if (sectionFieldName !== fieldName && sectionFieldName !== CARDS_SECTION) {
                    return;
                }
            }
        }

        // Add item to values (field may not exist yet if this is the first item)
        const newValues = [...this.fragment.getEffectiveFieldValues(fieldName, this.localeDefaultFragment, this.isVariation)];

        if (targetIndex !== -1) {
            newValues.splice(targetIndex, 0, fragmentData.path);
        } else {
            newValues.push(fragmentData.path);
        }

        // Ensure no duplicates
        const uniqueValues = [...new Set(newValues)];

        this.#updateFieldValues(fieldName, uniqueValues);

        // Add reference if needed
        this.#addFragmentReference(fragmentData);
    }

    #updateFieldValues(fieldName, values) {
        this.updateFragment({
            target: {
                multiline: true,
                dataset: { field: fieldName },
            },
            values: values,
        });

        this.requestUpdate();
    }

    #addFragmentReference(fragmentData) {
        // Check if reference already exists
        const existingReference = this.fragment.references?.find((ref) => ref.path === fragmentData.path);

        if (!existingReference) {
            // Add the new reference
            this.fragment.references = [...(this.fragment.references || []), fragmentData];
            // An in-flight rebuild won't include this reference; leave it unmapped so the next update rebuilds.
            if (this.#referencesMapRun === this.#referencesMapAppliedRun) this.#mappedReferences = this.fragment.references;

            // Create a FragmentStore for the new reference
            const newFragment = new Fragment(fragmentData);
            const newFragmentStore = generateFragmentStore(newFragment);
            this.#fragmentReferencesMap.set(fragmentData.path, newFragmentStore);
        }
    }

    #removeAllDragoverClasses() {
        // Remove from host element
        this.classList.remove('dragover');

        // Remove from shadow DOM elements
        if (this.shadowRoot) {
            this.shadowRoot
                .querySelectorAll('.dragover, .dragging')
                .forEach((element) => element.classList.remove('dragover', 'dragging'));
        }
    }

    removeItem(path) {
        if (!this.fragment) return;

        const fragmentStore = this.#fragmentReferencesMap.get(path);
        if (!fragmentStore) return;

        const fragment = fragmentStore.get();
        if (!fragment) return;

        const fieldName = FIELD_MODEL_MAPPING[fragment.model?.path];
        if (!fieldName) return;

        const field = this.#getField(fieldName);
        if (!field?.values?.length) return;

        const newValues = [...field.values];
        const index = newValues.indexOf(path);
        if (index === -1) return;

        newValues.splice(index, 1);
        if (this.#rejectsEmptyingInheritedList(fieldName, newValues)) return;

        this.#updateFieldValues(fieldName, newValues);
    }

    /** On a variation an empty list means "inherit", so emptying a list the parent fills would bring the parent's items back. */
    #rejectsEmptyingInheritedList(fieldName, values) {
        if (values.length || !this.isVariation || !this.localeDefaultFragment?.getFieldValues(fieldName)?.length) return false;
        showToast('A variation must keep at least one item; an empty list inherits the parent items.', 'negative');
        return true;
    }

    #handleDragEvent(event, action) {
        event.preventDefault();

        if (action === 'over' && this.draggingIndex === -1) {
            const isAcceptable = this.#canAcceptExternalDrag(event);
            event.dataTransfer.dropEffect = isAcceptable ? 'copy' : 'none';
            if (isAcceptable) this.classList.add('dragover');
        } else if (action === 'leave') {
            if (event.currentTarget === this && !this.contains(event.relatedTarget)) {
                this.classList.remove('dragover');
            }
        } else if (action === 'drop') {
            if (this.#canAcceptExternalDrag(event)) {
                this.handleDropOperation(event);
            } else {
                this.#removeAllDragoverClasses();
            }
        }
    }

    handleDragOver(event) {
        this.#handleDragEvent(event, 'over');
    }

    handleDragLeave(event) {
        this.#handleDragEvent(event, 'leave');
    }

    handleDrop(event) {
        this.#handleDragEvent(event, 'drop');
    }

    handleDefaultCardDragOver(event) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        event.currentTarget.classList.add('dragover');
    }

    handleDefaultCardDragLeave(event) {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.classList.remove('dragover');
    }

    #handleItemsContainerDragOver(e, field) {
        if (this.draggingIndex === -1) {
            e.preventDefault();
            if (this.#canAcceptExternalDrag(e)) {
                e.dataTransfer.dropEffect = 'copy';
            }
        } else {
            e.preventDefault();
        }
    }

    #handleItemsContainerDrop(e, field) {
        if (this.draggingIndex === -1) {
            e.preventDefault();
            e.stopPropagation();
            this.handleDropOperation(e, field.name);
        }
    }

    #parseDropData(event) {
        const data =
            event.dataTransfer.getData('aem/fragment') ||
            event.dataTransfer.getData('application/json') ||
            event.dataTransfer.getData('text/plain') ||
            event.dataTransfer.getData('text');

        return data ? JSON.parse(data) : null;
    }

    #isCardInCollection(fragmentId) {
        const cardPaths = this.fragment.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation);
        return cardPaths.some((cardPath) => {
            const cardStore = this.#fragmentReferencesMap.get(cardPath);
            return cardStore?.get()?.id === fragmentId;
        });
    }

    #updateDefaultChild(fragmentId) {
        if (this.updateFragment) {
            this.updateFragment({
                target: {
                    dataset: { field: 'defaultchild' },
                    multiline: false,
                },
                values: [fragmentId],
            });
        } else {
            this.fragmentStore.updateField('defaultchild', [fragmentId]);
        }
    }

    #handleTagFilterChange(e) {
        if (Store.showCloneDialog.get()) return;
        const value = e.target.getAttribute('value');
        const newTags = value ? value.split(',') : []; // do not overwrite the tags array
        this.fragmentStore.updateField('tagFilters', newTags);
    }

    #handlePznTagsChange(e) {
        if (Store.showCloneDialog.get()) return;
        const value = e.target.getAttribute('value');
        const newTags = value ? value.split(',') : [];
        this.fragmentStore.updateField('pznTags', newTags);
    }

    /** Same tags-override tracking as the card editor's Tags field, applied to the collection's own tags. */
    #getTagsFieldState() {
        if (!this.isVariation) return 'no-parent';
        // Promotion tags are set on promo variations by design, so they don't count as an override.
        const ownTags = this.#currentTagIds
            .filter((id) => !id.startsWith(TAG_PROMOTION_PREFIX))
            .sort()
            .join(',');
        const parentTags =
            this.localeDefaultFragment?.tags
                ?.map((t) => t.id)
                .sort()
                .join(',') || '';
        if (!ownTags) return 'inherited';
        return ownTags === parentTags ? 'same-as-parent' : 'overridden';
    }

    #renderTagsStatusIndicator() {
        if (!this.isVariation || this.#getTagsFieldState() !== 'overridden') return nothing;
        return this.#renderOverrideIndicatorLink(() => this.#resetTagsToParent());
    }

    async #resetTagsToParent() {
        const parentTagIds = this.localeDefaultFragment?.tags?.map((t) => t.id) || [];
        const promotionTagIds = this.#currentTagIds.filter((id) => id.startsWith(TAG_PROMOTION_PREFIX));
        this.fragmentStore.updateField('tags', [...new Set([...parentTagIds, ...promotionTagIds])]);
        showToast('Tags restored to parent value', 'positive');
    }

    #handleTagsChange(e) {
        if (Store.showCloneDialog.get()) return;
        const value = e.target.getAttribute('value');
        const newTags = value ? value.split(',') : []; // do not overwrite the tags array
        this.fragmentStore.updateField('tags', newTags);
    }

    get groupedVariationTagsTemplate() {
        if (!this.isGroupedVariation) return nothing;
        return html`
            <div class="form-row span-2">
                <sp-field-group id="grouped-variation-tags">
                    <sp-field-label>Grouped variation tags</sp-field-label>
                    <aem-tag-picker-field
                        selection="checkbox-tags"
                        display-value
                        label="Locale tags"
                        namespace="/content/cq:tags/mas"
                        top="locale,pzn"
                        multiple
                        value="${this.pznTagsValue}"
                        @change=${this.#handlePznTagsChange}
                    ></aem-tag-picker-field>
                </sp-field-group>
            </div>
        `;
    }

    #updateIcon(event, fieldName) {
        const icon = event.detail.icon;
        this.fragmentStore.updateField(fieldName, [icon]);
    }

    /** Current tag ids including unsaved edits; `Fragment.isStaged` only sees saved tags for collections. */
    get #currentTagIds() {
        return this.fragment?.newTags || this.fragment?.tags?.map((tag) => tag.id) || [];
    }

    get #isStaged() {
        return this.#currentTagIds.includes(STAGED.TAG);
    }

    #handleStaged() {
        const tagIds = this.#currentTagIds.filter((id) => id !== STAGED.TAG);
        this.fragmentStore.updateField('tags', this.#isStaged ? tagIds : [...tagIds, STAGED.TAG]);
    }

    handleDefaultCardDrop(event) {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.classList.remove('dragover');

        try {
            const parsedData = this.#parseDropData(event);
            if (!parsedData) return;

            const modelPath = parsedData.model?.path || parsedData.model;
            if (modelPath === COLLECTION_MODEL_PATH) {
                showToast('Cannot set a collection as default card', 'negative');
                return;
            }

            const fragmentId = parsedData.id;
            if (!fragmentId) return;

            if (!this.#isCardInCollection(fragmentId)) {
                showToast('Card is not in this collection', 'negative');
                return;
            }

            this.#updateDefaultChild(fragmentId);

            const cardPath = this.getCardPathById(fragmentId);
            const cardStore = this.#fragmentReferencesMap.get(cardPath);
            const cardFragment = cardStore?.get();
            const cardTitle =
                cardFragment?.title || this.#getFieldValue.call({ fragment: cardFragment }, 'cardTitle') || 'Card';

            showToast(`${cardTitle} set as default card`, 'positive');
            this.requestUpdate();
        } catch (error) {
            showToast('Error setting default card', 'negative');
        }
    }

    removeDefaultCard() {
        if (this.updateFragment) {
            this.updateFragment({
                target: {
                    dataset: { field: 'defaultchild' },
                    multiline: false,
                },
                values: [],
            });
        } else {
            const defaultChildField = this.fragment.fields?.find((f) => f.name === 'defaultchild');
            if (defaultChildField) {
                this.fragmentStore.updateField('defaultchild', []);
            }
        }
        showToast('Default card removed', 'positive');
        this.requestUpdate();
    }

    showItemPreview(event, fragment) {
        event.stopPropagation();

        // Get position information
        const triggerRect = event.target.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const editorRect = this.getBoundingClientRect();

        // Determine which side has more space
        const spaceOnRight = viewportWidth - editorRect.right;
        const spaceOnLeft = editorRect.left;

        const position = {
            top: triggerRect.top,
            ...(spaceOnRight > spaceOnLeft
                ? {
                      left: editorRect.right + spaceOnRight / 2 - 150,
                      right: undefined,
                  }
                : {
                      right: viewportWidth - editorRect.left + spaceOnLeft / 2 - 150,
                      left: undefined,
                  }),
        };

        this.renderPreviewInLightDOM(position, fragment);
    }

    hideItemPreview() {
        const previewElement = document.querySelector('.preview-container');
        if (previewElement && document.body.contains(previewElement)) {
            document.body.removeChild(previewElement);
        }
    }

    async renderPreviewInLightDOM(position, previewItem) {
        this.hideItemPreview();

        const fragmentStore = this.#fragmentReferencesMap.get(previewItem.path);
        if (!fragmentStore?.get()) return;

        const container = document.createElement('div');
        container.className = 'preview-container';
        const positionClass = position.left !== undefined ? 'position-left' : 'position-right';
        const positionValue = position.left !== undefined ? position.left : position.right;
        container.innerHTML = `
            <div class="preview-backdrop"></div>
            <div class="preview-popover">
                <div class="preview-content columns mas-fragment">
                    <merch-card>
                        <aem-fragment author ims fragment="${previewItem.id}"></aem-fragment>
                    </merch-card>
                    <sp-progress-circle class="preview" indeterminate size="l"></sp-progress-circle>
                </div>
            </div>
        `;

        document.body.appendChild(container);

        try {
            await container.querySelector('aem-fragment').updateComplete;
            await container.querySelector('merch-card').checkReady();
            container.querySelector('sp-progress-circle')?.remove();
            // Apply size after hydration (cleanup() removes it)
            const merchCard = container.querySelector('merch-card');
            const size = fragmentStore.get()?.fields?.find((f) => f.name === 'size')?.values?.[0];
            if (size && size.trim()) {
                merchCard.setAttribute('size', size);
            }
        } catch (error) {
            console.error('Failed to load preview card:', error);
            container.querySelector('sp-progress-circle')?.remove();
            const errorMsg = document.createElement('div');
            errorMsg.textContent = 'Failed to load preview';
            errorMsg.style.color = 'var(--spectrum-global-color-red-600)';
            container.querySelector('.preview-content').appendChild(errorMsg);
        }
    }

    get #generalInfo() {
        return html`
            <div class="general-info-container">
                <h2>General info</h2>
                <div class="general-info-grid">
                    <div class="form-row">
                        <sp-field-label for="collection-title">Collection title</sp-field-label>
                        <sp-textfield
                            id="collection-title"
                            data-field="label"
                            data-field-state="${this.#getFieldState('label')}"
                            .value=${this.label}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('label')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="fragment-title">Fragment title (not shown on the page)</sp-field-label>
                        <sp-textfield
                            placeholder="Enter fragment title"
                            id="fragment-title"
                            data-field="title"
                            value="${this.fragment.title}"
                            @input=${this.#updateFragmentInternal}
                        ></sp-textfield>
                    </div>
                    <div class="form-row span-2">
                        <sp-field-label for="collection-description">Collection description</sp-field-label>
                        <sp-textfield
                            placeholder="Enter collection description"
                            id="collection-description"
                            data-field="description"
                            value="${this.fragment.description}"
                            @input=${this.#updateFragmentInternal}
                        ></sp-textfield>
                    </div>
                    <div class="form-row span-2">
                        <sp-field-label for="collection-tags">Tags</sp-field-label>
                        <aem-tag-picker-field
                            id="collection-tags"
                            label="Tags"
                            namespace="/content/cq:tags/mas"
                            multiple
                            data-field-state="${this.#getTagsFieldState()}"
                            value="${this.#currentTagIds.join(',')}"
                            .parentTags="${this.isVariation ? this.localeDefaultFragment?.tags?.map((t) => t.id) || [] : []}"
                            @change=${this.#handleTagsChange}
                        ></aem-tag-picker-field>
                        ${this.#renderTagsStatusIndicator()}
                    </div>
                    ${this.groupedVariationTagsTemplate}
                    <div class="form-row">
                        <sp-field-label for="collection-enable-baselines">Enable baselines</sp-field-label>
                        <sp-switch
                            id="collection-enable-baselines"
                            ?checked="${this.fragment.getField('enableBaselines')?.values[0]}"
                            @click="${this.#handleEnableBaselines}"
                        ></sp-switch>
                    </div>
                </div>
            </div>
        `;
    }

    get #form() {
        return html`
            <h2>Misc</h2>
            <div class="form-container">
                <div class="form-row">
                    <sp-field-label for="queryLabel">Query label</sp-field-label>
                    <sp-textfield
                        id="queryLabel"
                        data-field="queryLabel"
                        data-field-state="${this.#getFieldState('queryLabel')}"
                        .value=${this.queryLabel}
                        @input=${this.updateFragment}
                    ></sp-textfield>
                    ${this.#renderTextFieldStatusIndicator('queryLabel')}
                </div>
                <div class="form-row">
                    <sp-field-label for="icon">Default icon (dark, mandatory if you need icon)</sp-field-label>
                    <mas-mnemonic-field
                        id="icon"
                        data-field-state="${this.#getFieldState('icon')}"
                        .iconLibrary="${true}"
                        .icon="${this.icon}"
                        .variant="${VARIANT_NAMES.PLANS}"
                        @change=${(e) => this.#updateIcon(e, 'icon')}
                    ></mas-mnemonic-field>
                    ${this.#renderTextFieldStatusIndicator('icon')}
                </div>
                <div class="form-row">
                    <sp-field-label for="icon">Selected Icon (light, optional)</sp-field-label>
                    <mas-mnemonic-field
                        id="iconLight"
                        data-field-state="${this.#getFieldState('iconLight')}"
                        .iconLibrary="${true}"
                        .icon="${this.iconLight}"
                        .variant="${VARIANT_NAMES.PLANS}"
                        @change=${(e) => this.#updateIcon(e, 'iconLight')}
                    ></mas-mnemonic-field>
                    ${this.#renderTextFieldStatusIndicator('iconLight')}
                </div>
            </div>
        `;
    }

    /** Most collections leave the side navigation empty, so it starts collapsed unless it has content. */
    get #isSidenavExpanded() {
        if (this.sidenavExpanded !== null) return this.sidenavExpanded;
        const values = [
            this.searchText,
            this.tagFiltersTitle,
            this.tagFilters,
            this.linksTitle,
            this.link,
            this.linkIcon,
            this.linkText,
        ];
        return values.some(Boolean);
    }

    #toggleSidenav = () => {
        this.sidenavExpanded = !this.#isSidenavExpanded;
    };

    get #sidenav() {
        const expanded = this.#isSidenavExpanded;
        return html`
            <div class="section-title collapsible-title">
                ${this.#renderCollapsibleTitle('Side Navigation', expanded, 'sidenav-fields', this.#toggleSidenav)}
            </div>
            <div id="sidenav-fields" class="form-container two-column-grid ${expanded ? '' : 'hidden'}">
                <div class="grid-column">
                    <div class="form-row">
                        <sp-field-label for="searchText">Search Text</sp-field-label>
                        <sp-textfield
                            id="searchText"
                            data-field="searchText"
                            data-field-state="${this.#getFieldState('searchText')}"
                            .value=${this.searchText}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('searchText')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="tagFiltersTitle">Tag Filters Title</sp-field-label>
                        <sp-textfield
                            id="tagFiltersTitle"
                            data-field="tagFiltersTitle"
                            data-field-state="${this.#getFieldState('tagFiltersTitle')}"
                            .value=${this.tagFiltersTitle}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('tagFiltersTitle')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="tagFilters">Tag Filters</sp-field-label>
                        <aem-tag-picker-field
                            label="Tag Filters"
                            id="tagFilters"
                            data-field-state="${this.#getFieldState('tagFilters')}"
                            namespace="/content/cq:tags/mas"
                            multiple
                            value="${this.tagFilters}"
                            @change=${this.#handleTagFilterChange}
                        ></aem-tag-picker-field>
                        ${this.#renderTextFieldStatusIndicator('tagFilters')}
                    </div>
                </div>
                <div class="grid-column">
                    <div class="form-row">
                        <sp-field-label for="linksTitle">Links Title</sp-field-label>
                        <sp-textfield
                            id="linksTitle"
                            data-field="linksTitle"
                            data-field-state="${this.#getFieldState('linksTitle')}"
                            .value=${this.linksTitle}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('linksTitle')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="link">Link</sp-field-label>
                        <sp-textfield
                            id="link"
                            data-field="link"
                            data-field-state="${this.#getFieldState('link')}"
                            .value=${this.link}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('link')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="linkIcon">Link Icon</sp-field-label>
                        <sp-textfield
                            id="linkIcon"
                            data-field="linkIcon"
                            data-field-state="${this.#getFieldState('linkIcon')}"
                            .value=${this.linkIcon}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('linkIcon')}
                    </div>
                    <div class="form-row">
                        <sp-field-label for="linkText">Link Text</sp-field-label>
                        <sp-textfield
                            id="linkText"
                            data-field="linkText"
                            data-field-state="${this.#getFieldState('linkText')}"
                            .value=${this.linkText}
                            @input=${this.updateFragment}
                        ></sp-textfield>
                        ${this.#renderTextFieldStatusIndicator('linkText')}
                    </div>
                </div>
            </div>
        `;
    }

    #updateFragmentInternal({ target }) {
        this.fragmentStore.updateFieldInternal(target.dataset.field, target.value);
    }

    #handleEnableBaselines() {
        const value = !this.fragment.getField('enableBaselines')?.values[0];
        this.fragmentStore.updateField('enableBaselines', [value]);
    }

    /** @returns {import('../mas-fragment-editor.js').default | null} */
    get #hostFragmentEditor() {
        return document.querySelector('mas-fragment-editor');
    }

    #handleQuickActionSave = () => {
        this.#hostFragmentEditor?.saveFragment();
    };

    #handleQuickActionDuplicate = () => {
        this.#hostFragmentEditor?.showClone();
    };

    #handleQuickActionPublish = () => {
        this.#hostFragmentEditor?.publishFragment();
    };

    #handleQuickActionCopy = () => {
        this.#hostFragmentEditor?.copyToUse();
    };

    #handleQuickActionDelete = () => {
        this.#hostFragmentEditor?.deleteFragment();
    };

    #handleQuickActionIntent = ({ detail }) => {
        if (detail.action !== QUICK_ACTION.DELETE || Store.fragmentEditor.loading.get()) return;
        this.#hostFragmentEditor?.prefetchDeleteImpact();
    };

    #handleQuickActionDiscard = () => {
        this.#hostFragmentEditor?.promptDiscardChanges();
    };

    #handleQuickActionCreateVariation = () => {
        this.#hostFragmentEditor?.showCreateVariation();
    };

    #handleQuickActionPreview = () => {
        previewFragmentOnPage(this.fragment);
    };

    #handleQuickActionHistory = () => {
        if (!this.fragment?.id) return;
        Store.version.fragmentId.set(this.fragment.id);
        router.navigateToPage(PAGE_NAMES.VERSION)();
    };

    get #collectionQuickActions() {
        if (!this.isVariation) return COLLECTION_QUICK_ACTIONS;
        return COLLECTION_QUICK_ACTIONS.filter((action) => !VARIATION_HIDDEN_QUICK_ACTIONS.includes(action));
    }

    get #quickActionsDisabled() {
        const loading = Store.fragmentEditor.loading.get();
        // Unpublish isn't wired up yet anywhere in the app (parity with the sidenav toolbar).
        const disabled = new Set([QUICK_ACTION.UNPUBLISH]);
        if (loading) {
            COLLECTION_QUICK_ACTIONS.forEach((action) => disabled.add(action));
            return disabled;
        }
        if (!Store.editor.hasChanges) {
            disabled.add(QUICK_ACTION.SAVE);
            disabled.add(QUICK_ACTION.DISCARD);
        }
        if (this.#hostFragmentEditor?.canDeleteFragment === false) disabled.add(QUICK_ACTION.DELETE);
        if (this.#hostFragmentEditor?.canPublishFragment === false) disabled.add(QUICK_ACTION.PUBLISH);
        if (this.#hostFragmentEditor?.canDuplicateFragment === false) disabled.add(QUICK_ACTION.DUPLICATE);
        return disabled;
    }

    get #quickActions() {
        return html`
            <mas-quick-actions
                drag-handle-style="bar"
                .actions=${this.#collectionQuickActions}
                .disabled=${this.#quickActionsDisabled}
                @save=${this.#handleQuickActionSave}
                @discard=${this.#handleQuickActionDiscard}
                @create-variation=${this.#handleQuickActionCreateVariation}
                @duplicate=${this.#handleQuickActionDuplicate}
                @preview=${this.#handleQuickActionPreview}
                @publish=${this.#handleQuickActionPublish}
                @copy=${this.#handleQuickActionCopy}
                @history=${this.#handleQuickActionHistory}
                @delete=${this.#handleQuickActionDelete}
                @quick-action-intent=${this.#handleQuickActionIntent}
            ></mas-quick-actions>
        `;
    }

    get #status() {
        return html`
            <div class="section-staged-status">
                <sp-switch id="markStaged" ?checked="${this.#isStaged}" @change="${this.#handleStaged}">Staged</sp-switch>
                <mas-fragment-status quiet variant=${this.fragment.status?.toLowerCase()}></mas-fragment-status>
            </div>
        `;
    }

    render() {
        const hasCards =
            (this.fragment?.getEffectiveFieldValues('cards', this.localeDefaultFragment, this.isVariation) ?? []).length > 0;
        const supportsDefault = this.#supportsDefaultCard;

        return html`<div class="editor-container">
            ${this.#status} ${this.#generalInfo}
            <div class="section-box" data-field-name="${CARDS_SECTION}">${this.#cards}</div>
            <div class="section-box">${this.#collections}</div>
            ${hasCards && supportsDefault ? this.#defaultCardDropZone : nothing}
            <div class="section-box">${this.#form}</div>
            ${this.#tip}
            <div class="section-box">${this.#sidenav}</div>
            ${this.#quickActions}
        </div>`;
    }
}

customElements.define('merch-card-collection-editor', MerchCardCollectionEditor);
