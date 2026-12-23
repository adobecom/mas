import { LitElement, html, css, nothing } from 'lit';
import router from './router.js';
import Store from './store.js';
import { PAGE_NAMES, SURFACES, COLLECTION_MODEL_PATH } from './constants.js';
import Events from './events.js';
import {
    generateFieldLink,
    generateJsonLdLink,
    camelToTitle,
    previewValue,
    previewFragmentOnPage,
    getFragmentMapping,
    extractImageUrl,
} from './utils.js';
import { parseCtas } from './editors/variation-utils.js';
import { parseBackgroundsUrls } from './editors/backgrounds-url.js';
import { masaIcon } from './img/masa-icon.js';
import { placeholderTextIcon, contentTemplateIcon } from './icons.js';
import { canAccessMasks } from './groups.js';
import { getStudioFeatures } from './mas-chat/features.js';
import './mas-side-nav-item.js';
import ReactiveController from './reactivity/reactive-controller.js';

const EVENT_MAS_READY = 'mas:ready';
const EVENT_MAS_ERROR = 'mas:error';
const INLINE_PRICE_SELECTOR = 'span[is="inline-price"]';
/** Renders a preview string, converting <s>…</s> segments to Lit <s> elements. */
function renderPreview(preview) {
    if (!preview?.includes('<s>')) return preview;
    return preview.split(/(<s>.*?<\/s>)/).map((part) => {
        const match = part.match(/^<s>(.*)<\/s>$/);
        return match ? html`<s>${match[1]}</s>` : part;
    });
}

class MasSideNav extends LitElement {
    static properties = {
        variationDataLoading: { type: Boolean, state: true },
        expanded: { type: Boolean, reflect: true },
    };

    static styles = css`
        :host {
            display: flex;
            flex-direction: column;
            height: calc(100% - 35px);
            padding: 12px 10px;
            box-sizing: content-box;
            overflow-y: auto;
        }

        /* Expanded rail overlays the page; the 75px grid column in style.css stays untouched. */
        :host([expanded]) {
            position: relative;
            z-index: 2;
            width: auto;
        }

        .nav-toggle {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 34px;
            height: 34px;
            margin: 0 0 12px 4px;
            padding: 0;
            border: none;
            border-radius: 8px;
            background: var(--spectrum-gray-200, #e8e8e8);
            color: var(--spectrum-gray-800, #292929);
            cursor: pointer;
        }

        .nav-divider {
            height: 1px;
            margin: 8px 0;
            background: var(--spectrum-gray-200, #e8e8e8);
        }

        .nav-container {
            display: flex;
            flex-direction: column;
            flex: 1;
            min-height: 0;
        }

        .nav-items {
            display: flex;
            flex-direction: column;
            flex: 1;
            position: relative;
            padding-bottom: 116px;
        }

        sp-menu-divider {
            margin: 1px 0;
            opacity: 0.4;
        }

        .field-entry {
            display: flex;
            flex-direction: column;
            gap: 3px;
            padding: 2px 0;
        }

        .copy-section-item {
            --mod-menu-item-min-height: 28px;
            --mod-menu-item-top-edge-to-text: 6px;
            --mod-menu-item-bottom-edge-to-text: 6px;
        }

        .copy-section-label {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
        }

        .copy-field-scroll {
            /* Fit to content by default; only cap height when the field list is long. */
            max-height: min(72vh, calc(100vh - 96px));
            overflow-y: auto;
            overscroll-behavior: contain;
        }

        .field-label {
            font-size: 10px;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: #999;
        }

        .field-value {
            font-weight: 600;
            word-break: break-word;
        }

        /* Emphasize fields that have content; keep empty placeholders muted. */
        .field-entry-filled .field-label {
            font-weight: 700;
            color: #6e6e6e;
        }

        .field-value-empty {
            font-weight: 400;
            font-style: italic;
            opacity: 0.6;
        }
    `;

    reactiveController = new ReactiveController(
        this,
        [
            Store.page,
            Store.search,
            Store.viewMode,
            Store.fragmentEditor.editorContext,
            Store.fragmentEditor.loading,
            Store.editor.referencedFragmentStoresHaveChanges,
            Store.profile,
            Store.users,
        ],
        this.handleStoreChanges,
    );

    resolvedPriceText = '';
    #copyFieldMenuOpenedByPointer = false;
    #onMerchCardReady = (event) => {
        const card = this.#getPreviewCard();
        if (!card) return;
        if (!(event.composedPath?.()?.includes(card) ?? false)) return;
        this.#updateResolvedPrice(this.#getFirstResolvedPriceText(card));
    };
    #onCopyFieldTriggerPointerDown = () => {
        this.#copyFieldMenuOpenedByPointer = true;
    };
    #clearFocusedCopyFieldMenuItem = (overlayTrigger) => {
        const menu = overlayTrigger.querySelector('sp-menu');
        const focusedItem = menu?.querySelector('sp-menu-item[focused]');
        if (!focusedItem) return false;
        focusedItem.blur();
        focusedItem.removeAttribute('focused');
        return true;
    };
    #onCopyFieldMenuOpened = (event) => {
        if (!this.#copyFieldMenuOpenedByPointer) return;
        this.#copyFieldMenuOpenedByPointer = false;
        this.requestUpdate();
        const overlayTrigger = event.currentTarget;
        queueMicrotask(() => {
            if (this.#clearFocusedCopyFieldMenuItem(overlayTrigger)) return;
            this.updateComplete.then(() => {
                this.#clearFocusedCopyFieldMenuItem(overlayTrigger);
            });
        });
    };
    #onCopyFieldMenuClosed = () => {
        this.#copyFieldMenuOpenedByPointer = false;
    };

    constructor() {
        super();
        this.variationDataLoading = false;
        this.expanded = false;
    }

    connectedCallback() {
        super.connectedCallback();
        Store.fragments.inEdit.subscribe(this.#handleFragmentInEditChange);
        document.addEventListener(EVENT_MAS_READY, this.#onMerchCardReady);
        document.addEventListener(EVENT_MAS_ERROR, this.#onMerchCardReady);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        Store.fragments.inEdit.unsubscribe(this.#handleFragmentInEditChange);
        document.removeEventListener(EVENT_MAS_READY, this.#onMerchCardReady);
        document.removeEventListener(EVENT_MAS_ERROR, this.#onMerchCardReady);
    }

    #handleFragmentInEditChange = (fragmentStore) => {
        const stores = [
            Store.page,
            Store.search,
            Store.viewMode,
            Store.fragmentEditor.editorContext,
            Store.fragmentEditor.loading,
            Store.editor.referencedFragmentStoresHaveChanges,
            Store.profile,
            Store.users,
        ];
        if (fragmentStore) {
            stores.push(fragmentStore);
            if (fragmentStore.previewStore) {
                stores.push(fragmentStore.previewStore);
            }
            this.resolvedPriceText = '';
            this.variationDataLoading = true;
            this.#syncPricePreview();
        } else {
            this.variationDataLoading = false;
        }
        this.reactiveController.updateStores(stores);
    };

    handleStoreChanges() {
        this.updateVariationLoadingState();
    }

    async updateVariationLoadingState() {
        if (!this.variationDataLoading) {
            return;
        }

        const editorContextStore = Store.fragmentEditor.editorContext;
        const fragmentId = this.fragmentEditor?.fragment?.id;

        if (!fragmentId) {
            this.variationDataLoading = false;
            this.requestUpdate();
            return;
        }

        if (editorContextStore.isVariation(fragmentId) && editorContextStore.parentFetchPromise) {
            const didTimeout = await Promise.race([
                editorContextStore.parentFetchPromise
                    .then(() => false)
                    .catch((error) => {
                        console.warn('Variation parent fetch failed:', error);
                        return false;
                    }),
                new Promise((resolve) => {
                    setTimeout(() => resolve(true), 10000);
                }),
            ]);
            if (didTimeout) {
                console.warn('Variation parent fetch timeout - forcing buttons to enable');
            }
        }

        this.variationDataLoading = false;
        this.requestUpdate();
    }

    get fragmentEditor() {
        return document.querySelector('mas-fragment-editor');
    }

    async saveFragment() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.saveFragment();
    }

    async createVariant() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.showCreateVariation();
    }

    async duplicateFragment() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.showClone();
    }

    async publishFragment() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.publishFragment();
    }

    previewFragment() {
        previewFragmentOnPage(this.fragmentEditor?.fragment);
    }

    async copyLink() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.copyToUse();
    }

    // --- Copy Field config ---

    static FIELD_DISPLAY_NAMES = {
        variant: 'Template',
        osi: 'OSI',
        ctas: 'CTAs',
        whatsIncluded: "What's Included",
        originalId: 'Original ID',
        jsonLdSchema: 'JSON-LD Schema',
        cardTitle: 'Title',
        description: 'Product description',
        callout: 'Callout text',
        prices: 'Product price',
    };
    static SHOW_FIELDS = new Set([
        'prices',
        'cardTitle',
        'title',
        'description',
        'shortDescription',
        'promoText',
        'callout',
        'badge',
        'subtitle',
        'ctas',
        'image',
        'backgroundImage',
        'backgrounds',
    ]);

    #getPreviewCard() {
        return this.fragmentEditor?.querySelector?.('merch-card');
    }

    #queryAllInlinePriceElements(card) {
        const collected = [];
        const visit = (root) => {
            collected.push(...root.querySelectorAll(INLINE_PRICE_SELECTOR));
            root.querySelectorAll('*').forEach((node) => {
                if (node.shadowRoot) visit(node.shadowRoot);
            });
        };
        visit(card);
        return collected;
    }

    #syncPricePreview() {
        const card = this.#getPreviewCard();
        if (!card) return;
        this.#updateResolvedPrice(this.#getFirstResolvedPriceText(card));
    }

    #normalizePreviewText(value) {
        return value?.replace(/\s+/g, ' ').trim() ?? '';
    }

    /** Returns visible text from an element, excluding sr-only aria labels. */
    #getVisibleText(el) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll('sr-only').forEach((n) => n.remove());
        return this.#normalizePreviewText(clone.textContent);
    }

    /**
     * Extracts price text from a rendered inline-price element, wrapping
     * strikethrough portions in <s> tags based on the rendered DOM classes.
     * Returns both full text (with per-unit/tax labels) and core text (price only).
     */
    #getFormattedPriceTexts(el) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll('sr-only').forEach((n) => n.remove());
        const priceSpans = [...clone.querySelectorAll('.price')];
        if (!priceSpans.length) {
            const text = this.#getVisibleText(el);
            return { full: text, core: text };
        }
        const fullParts = [];
        const coreParts = [];
        for (const span of priceSpans) {
            const isStrikethrough =
                span.classList.contains('price-strikethrough') || span.classList.contains('price-promo-strikethrough');
            // CSS ::before pseudo-elements add visual spacing before these
            // labels, but textContent doesn't capture pseudo-element content.
            span.querySelectorAll('.price-unit-type, .price-tax-inclusivity').forEach((n) => {
                if (n.textContent.trim()) n.prepend(' ');
            });
            const fullText = this.#normalizePreviewText(span.textContent);
            // Strip per-unit and tax labels for the core version.
            span.querySelectorAll('.price-unit-type, .price-tax-inclusivity').forEach((n) => n.remove());
            const coreText = this.#normalizePreviewText(span.textContent);
            if (fullText) fullParts.push(isStrikethrough ? `<s>${fullText}</s>` : fullText);
            if (coreText) coreParts.push(isStrikethrough ? `<s>${coreText}</s>` : coreText);
        }
        return { full: fullParts.join(' '), core: coreParts.join(' ') };
    }

    #getFirstResolvedPriceText(card) {
        const prices = this.#queryAllInlinePriceElements(card);
        let fallbackText = '';

        for (const price of prices) {
            const text = this.#getVisibleText(price);
            if (!text) continue;
            if (price.getAttribute('data-template') === 'price') return text;
            if (!fallbackText) fallbackText = text;
        }

        return fallbackText;
    }

    #updateResolvedPrice(value) {
        const text = this.#normalizePreviewText(value);
        if (!text || text === this.resolvedPriceText) return;
        this.resolvedPriceText = text;
        this.requestUpdate();
    }

    #getInlinePriceAttributes(el) {
        const attrs = new Map();
        for (const attr of [...el.attributes]) {
            attrs.set(attr.name, attr.value ?? '');
        }
        return attrs;
    }

    #getResolvedInlinePriceCandidates(card = this.#getPreviewCard()) {
        if (!card) return [];
        return this.#queryAllInlinePriceElements(card)
            .map((el) => {
                const { full, core } = this.#getFormattedPriceTexts(el);
                return {
                    attrs: this.#getInlinePriceAttributes(el),
                    text: this.#getVisibleText(el),
                    formattedText: full,
                    coreText: core,
                };
            })
            .filter(({ text }) => !!text);
    }

    #matchesInlinePriceAttrs(sourceAttrs, candidateAttrs) {
        for (const [name, value] of sourceAttrs) {
            if (name === 'class' || name === 'style') continue;
            if (candidateAttrs.get(name) !== value) return false;
        }
        return true;
    }

    #findInlinePriceCandidate(sourceAttrs, candidates, usedIndices) {
        // 1) Best match: source attrs are a subset of candidate attrs.
        let idx = candidates.findIndex(
            (candidate, i) => !usedIndices.has(i) && this.#matchesInlinePriceAttrs(sourceAttrs, candidate.attrs),
        );
        if (idx !== -1) return idx;

        // 2) Fallback: match by common commerce identity attrs.
        const sourceTemplate = sourceAttrs.get('data-template');
        const sourceOsi = sourceAttrs.get('data-wcs-osi');
        if (sourceTemplate || sourceOsi) {
            idx = candidates.findIndex((candidate, i) => {
                if (usedIndices.has(i)) return false;
                const templateMatches = !sourceTemplate || candidate.attrs.get('data-template') === sourceTemplate;
                const osiMatches = !sourceOsi || candidate.attrs.get('data-wcs-osi') === sourceOsi;
                return templateMatches && osiMatches;
            });
            if (idx !== -1) return idx;
        }

        // 3) Last fallback: preserve ordering by using first unresolved candidate.
        return candidates.findIndex((_, i) => !usedIndices.has(i));
    }

    #resolveInlinePricesInHtml(value, resolvedInlinePrices) {
        if (typeof value !== 'string' || !value.includes('inline-price') || !resolvedInlinePrices?.length) {
            return value;
        }
        const doc = new DOMParser().parseFromString(value, 'text/html');
        const inlinePrices = [...doc.body.querySelectorAll(INLINE_PRICE_SELECTOR)];
        if (!inlinePrices.length) return value;

        const usedIndices = new Set();
        inlinePrices.forEach((inlinePrice) => {
            const sourceAttrs = this.#getInlinePriceAttributes(inlinePrice);
            const candidateIdx = this.#findInlinePriceCandidate(sourceAttrs, resolvedInlinePrices, usedIndices);
            if (candidateIdx === -1) return;
            usedIndices.add(candidateIdx);
            const candidate = resolvedInlinePrices[candidateIdx];
            // Mirror the rendered preview: per-unit and tax labels are resolved
            // from locale defaults (e.g. FR_fr → "TTC"), not authored on the
            // source span, so the rendered DOM is the source of truth. Fall
            // back to coreText only if the rendered output had no labels.
            const renderedText = candidate.formattedText || candidate.coreText;
            const temp = doc.createElement('span');
            temp.innerHTML = renderedText;
            inlinePrice.replaceWith(...temp.childNodes);
        });
        return doc.body.innerHTML;
    }

    #resolveInlinePricesInValues(values, resolvedInlinePrices) {
        if (!Array.isArray(values) || !values.length) return values;
        return values.map((value) => this.#resolveInlinePricesInHtml(value, resolvedInlinePrices));
    }

    #hasDisplayValue(values) {
        return values?.some((v) => v !== '' && v !== null && v !== undefined);
    }

    #getDisplayValues(field) {
        const previewFragment = this.fragmentEditor?.fragmentStore?.previewStore?.value;
        const previewField = previewFragment?.fields?.find((f) => f.name === field.name);
        return this.#hasDisplayValue(previewField?.values) ? previewField.values : field.values;
    }

    #isVariationFragment(fragmentId) {
        return !!fragmentId && !!this.fragmentEditor?.editorContextStore?.isVariation?.(fragmentId);
    }

    /** Individual CTA items extracted from the ctas field. */
    get copyableCtas() {
        const fragment = this.fragmentEditor?.fragment;
        if (!fragment?.fields) return [];

        const ctasField = fragment.fields.find((f) => f.name === 'ctas');
        if (!ctasField || fragment.isValueEmpty(ctasField.values)) return [];

        return parseCtas(this.#getDisplayValues(ctasField)?.[0] ?? ctasField.values[0]).map((cta, i) => ({
            ...cta,
            index: i + 1,
            sourceFragment: fragment,
        }));
    }

    /** previewValue() concatenates text nodes with no separator, which runs multiple CTAs
     *  together (e.g. "Buy nowFree trial"); join each CTA's own text/href with a separator instead. */
    #previewCtas(values) {
        const raw = values?.[0];
        if (!raw) return '';
        return parseCtas(raw)
            .map((cta) => cta.text || cta.href)
            .filter(Boolean)
            .join(', ');
    }

    /** Resolves a field's display name, preferring the current variant's editorLabel override. */
    #getFieldDisplayName(fieldName, fragment) {
        const variantEditorLabel = getFragmentMapping(fragment?.getFieldValue?.('variant'))?.[fieldName]?.editorLabel;
        return variantEditorLabel ?? MasSideNav.FIELD_DISPLAY_NAMES[fieldName] ?? camelToTitle(fieldName);
    }

    /** Orders copyable fields to match the variant's fragment-mapping key order (e.g. FAQ answer 1/2/3), leaving any field the mapping doesn't know about after the ones it does, in their original relative order. */
    #sortFieldsByVariantOrder(fields, fragment) {
        const mapping = getFragmentMapping(fragment?.getFieldValue?.('variant'));
        if (!mapping) return fields;
        const order = Object.keys(mapping);
        return [...fields].sort((a, b) => {
            const ai = order.indexOf(a.name);
            const bi = order.indexOf(b.name);
            if (ai === -1 && bi === -1) return 0;
            if (ai === -1) return 1;
            if (bi === -1) return -1;
            return ai - bi;
        });
    }

    /** Returns an array of one or more copyable rows for this field. Most fields
     *  produce a single row; "backgrounds" splits into one row per breakpoint so
     *  each can be copy-linked independently (per-breakpoint art direction). */
    #buildCopyableField(field, sourceFragment, resolvedInlinePrices) {
        if (field.name === 'image') {
            return [
                {
                    name: field.name,
                    displayName: this.#getFieldDisplayName(field.name, sourceFragment),
                    preview: extractImageUrl(field.values?.[0] ?? ''),
                    sourceFragment,
                },
            ];
        }
        if (field.name === 'backgrounds') {
            const { desktop, tablet, mobile } = parseBackgroundsUrls(field.values?.[0] ?? '');
            return [
                { key: 'desktop', label: 'Desktop', preview: desktop },
                { key: 'tablet', label: 'Tablet', preview: tablet },
                { key: 'mobile', label: 'Mobile', preview: mobile },
            ].map(({ key, label, preview }) => ({
                name: `backgrounds[${key}]`,
                displayName: `Background ${label}`,
                preview,
                sourceFragment,
            }));
        }
        const displayValues = this.#getDisplayValues(field);
        // If the previewStore resolved inline-prices to text, fall back to the original
        // field values which preserve data-template attributes for strikethrough detection.
        const displayHasInlinePrices = displayValues?.some((v) => typeof v === 'string' && v.includes('inline-price'));
        const sourceHasInlinePrices = field.values?.some((v) => typeof v === 'string' && v.includes('inline-price'));
        const resolveSource = displayHasInlinePrices || !sourceHasInlinePrices ? displayValues : field.values;
        const resolvedValues = this.#resolveInlinePricesInValues(resolveSource, resolvedInlinePrices);
        const preview = field.name === 'ctas' ? this.#previewCtas(resolvedValues) : previewValue(resolvedValues);

        return [
            {
                name: field.name,
                displayName: this.#getFieldDisplayName(field.name, sourceFragment),
                preview,
                sourceFragment,
            },
        ];
    }

    /**
     * Fragment fields with display names and value previews, including empty ones so authors
     * can copy a link to an empty placeholder (e.g. inject promo-only content where the default
     * is blank). Non-empty fields are emphasized in the UI.
     */
    get copyableFields() {
        const fragment = this.fragmentEditor?.fragment;
        if (!fragment?.fields) return [];
        const resolvedInlinePrices = this.#getResolvedInlinePriceCandidates();
        return this.#sortFieldsByVariantOrder(
            fragment.fields
                .filter((f) => MasSideNav.SHOW_FIELDS.has(f.name))
                .flatMap((f) => this.#buildCopyableField(f, fragment, resolvedInlinePrices)),
            fragment,
        );
    }

    getCtaInfo(key) {
        if (key) {
            const button = document.querySelector(`.preview-content [data-key="${key}"]`);
            if (!button || !button.masElement) return '';

            const masElement = button.masElement;
            const text = button.textContent;
            const wfStep = masElement.options.checkoutWorkflowStep;
            const modalText = !!masElement.options.modal ? ' - modal' : '';
            return `${wfStep}${modalText}`;
        }

        return '';
    }

    /** Copy Field popover listing fragment fields with preview values. */
    get copyFieldButton() {
        const loading = this.variationDataLoading || Store.fragmentEditor.loading.get();
        const fragment = this.fragmentEditor?.fragment;
        // Copy Field is disabled for variations: a field link must target a stable
        // fragment, and a variation would either reference itself (direct references
        // to variations are not allowed) or silently fall through to its base
        // fragment. Authors should copy the field link from the base (default
        // locale) fragment instead.
        if (this.#isVariationFragment(fragment?.id)) {
            return html`
                <overlay-trigger placement="right" offset="8">
                    <mas-side-nav-item label="Copy Field" disabled slot="trigger">
                        <sp-icon-copy slot="icon"></sp-icon-copy>
                    </mas-side-nav-item>
                    <sp-tooltip slot="hover-content" placement="right">
                        Variations can't be referenced directly. Copy the field link from its base (default locale) fragment
                        instead.
                    </sp-tooltip>
                </overlay-trigger>
            `;
        }
        const allFields = this.copyableFields;
        const fields = allFields.filter((field) => field.name !== 'ctas');
        const ctasFieldRow = allFields.find((field) => field.name === 'ctas');
        const currentCtas = this.copyableCtas;
        const hasCtaItems = currentCtas.length;
        const currentCustomFields = this.copyableCustomFields;
        const hasCustomFields = currentCustomFields.length;
        const renderRow = ({ name, displayName, preview, sourceFragment }) => html`
            <sp-menu-item @click=${() => this.copyField(name, sourceFragment, displayName)}>
                <div class="field-entry ${preview ? 'field-entry-filled' : ''}">
                    <span class="field-label">${displayName}</span>
                    ${preview
                        ? html`<span class="field-value">${renderPreview(preview)}</span>`
                        : html`<span class="field-value field-value-empty">Empty</span>`}
                </div>
            </sp-menu-item>
        `;
        return html`
            <overlay-trigger
                placement="right"
                offset="8"
                @sp-opened=${this.#onCopyFieldMenuOpened}
                @sp-closed=${this.#onCopyFieldMenuClosed}
            >
                <mas-side-nav-item
                    label="Copy Field"
                    ?disabled=${loading}
                    slot="trigger"
                    @pointerdown=${this.#onCopyFieldTriggerPointerDown}
                >
                    <sp-icon-copy slot="icon"></sp-icon-copy>
                </mas-side-nav-item>
                <sp-popover slot="click-content" direction="right" tip>
                    <div class="copy-field-scroll">
                        <sp-menu>
                            ${fields.map(
                                (field, i) =>
                                    html`${i > 0 ? html`<sp-menu-divider></sp-menu-divider>` : nothing}${renderRow(field)}`,
                            )}
                            ${fields.length ? html`<sp-menu-divider></sp-menu-divider>` : nothing}
                            ${!fragment
                                ? nothing
                                : hasCtaItems
                                  ? html`
                                        <sp-menu-item disabled class="copy-section-item">
                                            <span class="copy-section-label">CTAs</span>
                                        </sp-menu-item>
                                        ${ctasFieldRow ? renderRow({ ...ctasFieldRow, displayName: 'All CTAs' }) : nothing}
                                        ${ctasFieldRow ? html`<sp-menu-divider></sp-menu-divider>` : nothing}
                                        ${currentCtas.map(
                                            (cta, i) => html`
                                                ${i > 0 ? html`<sp-menu-divider></sp-menu-divider>` : nothing}
                                                <sp-menu-item
                                                    @click=${() => this.copyCtaItem(cta.text, cta.index, cta.sourceFragment)}
                                                >
                                                    <div class="field-entry field-entry-filled">
                                                        <span class="field-label"
                                                            >CTA - ${this.getCtaInfo(cta.key) || cta.index}</span
                                                        >
                                                        <span class="field-value">${cta.text || cta.href}</span>
                                                    </div>
                                                </sp-menu-item>
                                            `,
                                        )}
                                    `
                                  : renderRow({
                                        name: 'ctas',
                                        displayName: MasSideNav.FIELD_DISPLAY_NAMES.ctas,
                                        preview: '',
                                        sourceFragment: fragment,
                                    })}
                            ${hasCustomFields
                                ? html`
                                      <sp-menu-divider></sp-menu-divider>
                                      <sp-menu-item disabled class="copy-section-item">
                                          <span class="copy-section-label">Custom Fields</span>
                                      </sp-menu-item>
                                      ${currentCustomFields.map(
                                          (cf, i) => html`
                                              ${i > 0 ? html`<sp-menu-divider></sp-menu-divider>` : nothing}
                                              <sp-menu-item
                                                  @click=${() =>
                                                      this.copyCustomFieldItem(cf.label, cf.index, cf.sourceFragment)}
                                              >
                                                  <div class="field-entry">
                                                      <span class="field-label">${cf.label || `Custom Field ${cf.index}`}</span>
                                                      <span class="field-value">${renderPreview(cf.value)}</span>
                                                  </div>
                                              </sp-menu-item>
                                          `,
                                      )}
                                  `
                                : nothing}
                            <sp-menu-divider></sp-menu-divider>
                            <sp-menu-item @click=${() => this.copyJsonLd()}>JSON-LD Schema</sp-menu-item>
                        </sp-menu>
                    </div>
                </sp-popover>
            </overlay-trigger>
        `;
    }

    /** Copies a rich link for the given field to the clipboard. displayNameOverride
     *  is used for rows that don't map to a plain field name (e.g. "backgrounds[desktop]"),
     *  where #getFieldDisplayName can't produce a sensible label on its own. */
    async copyField(fieldName, sourceFragment = this.fragmentEditor?.fragment, displayNameOverride) {
        const fragment = sourceFragment;
        if (!fragment) return;
        const path = Store.search.get().path;
        const displayName = displayNameOverride ?? this.#getFieldDisplayName(fieldName, fragment);
        const link = generateFieldLink(fragment, path, PAGE_NAMES.CONTENT, fieldName, displayName);
        if (!link) return;
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([link.displayText], { type: 'text/plain' }),
                    'text/html': new Blob([link.richText], { type: 'text/html' }),
                }),
            ]);
            Events.toast.emit({ variant: 'positive', content: `Copied ${displayName} field link` });
        } catch {
            Events.toast.emit({ variant: 'negative', content: 'Failed to copy field link' });
        }
    }

    /**
     * hydrate.js#processCustomFields hydrates each customFields[i] value into its own
     * `[slot="custom-field-i"]` light-DOM child of the live preview card, where inline-price
     * (and other mas-element) custom elements auto-upgrade and resolve in place. Reading the
     * slot's live innerHTML mirrors exactly what the rendered card preview shows, rather than
     * re-deriving resolved price text via attribute-matching against unrelated price elements
     * on the card (e.g. the main "Prices" field), which can pick the wrong match.
     */
    #getResolvedCustomFieldSlotHtml(index) {
        const slot = this.#getPreviewCard()?.querySelector(`[slot="custom-field-${index}"]`);
        if (!slot) return undefined;
        const clone = slot.cloneNode(true);
        clone.querySelectorAll('sr-only').forEach((n) => n.remove());
        // previewValue() only preserves literal <s> tags, so wrap rendered strikethrough
        // price spans in <s> before serializing, or the strikethrough is lost.
        clone.querySelectorAll('.price-strikethrough, .price-promo-strikethrough').forEach((price) => {
            const s = document.createElement('s');
            s.innerHTML = price.innerHTML;
            price.replaceWith(s);
        });
        return clone.innerHTML;
    }

    /** Individual custom field items extracted from customFields/customFieldLabels. */
    get copyableCustomFields() {
        const fragment = this.fragmentEditor?.fragment;
        if (!fragment?.fields) return [];

        const resolvedInlinePrices = this.#getResolvedInlinePriceCandidates();
        const valuesField = fragment.fields.find((f) => f.name === 'customFields');
        const labelsField = fragment.fields.find((f) => f.name === 'customFieldLabels');

        return (valuesField?.values ?? [])
            .map((v, i) => {
                const liveHtml = this.#getResolvedCustomFieldSlotHtml(i);
                const resolved = liveHtml ?? this.#resolveInlinePricesInHtml(v, resolvedInlinePrices);
                const value = previewValue([resolved]);
                return { value, label: labelsField?.values?.[i] || '', index: i + 1, sourceFragment: fragment };
            })
            .filter(({ value }) => value);
    }

    #getCtaKey(fragment, index) {
        const html = fragment.getFieldValue('ctas');
        if (!html) return index;
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const ctas = doc.querySelectorAll('a');
        const cta = ctas[index - 1];
        return cta.getAttribute('data-key') || index;
    }

    /** Copies an indexed CTA reference that inherits Studio presentation unless the page overrides it. */
    async copyCtaItem(text, index, sourceFragment = this.fragmentEditor?.fragment) {
        const fragment = sourceFragment;
        if (!fragment) return;
        const ctaId = this.#getCtaKey(fragment, index);
        const path = Store.search.get().path;
        const fieldName = `ctas[${ctaId}]`;
        const ctaInfo = this.getCtaInfo(ctaId);
        const dashCtaInfo = ctaInfo ? ` - ${ctaInfo}` : '';
        const fieldText = `ctas[${text}${dashCtaInfo}]`;
        const fieldMarkup = fieldText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const link = generateFieldLink(fragment, path, PAGE_NAMES.CONTENT, fieldName, fieldText, fieldMarkup);
        if (!link) return;
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([link.displayText], { type: 'text/plain' }),
                    'text/html': new Blob([link.richText], { type: 'text/html' }),
                }),
            ]);
            Events.toast.emit({ variant: 'positive', content: `Copied CTA: "${text}"` });
        } catch {
            Events.toast.emit({ variant: 'negative', content: 'Failed to copy CTA' });
        }
    }

    /** Copies a labeled customFields link to the clipboard (mas-field: … → customFields[label] format). */
    async copyCustomFieldItem(label, index, sourceFragment = this.fragmentEditor?.fragment) {
        const fragment = sourceFragment;
        if (!fragment) return;
        const path = Store.search.get().path;
        const fieldName = `customFields[${label || index}]`;
        const link = generateFieldLink(fragment, path, PAGE_NAMES.CONTENT, fieldName);
        if (!link) return;
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([link.displayText], { type: 'text/plain' }),
                    'text/html': new Blob([link.richText], { type: 'text/html' }),
                }),
            ]);
            Events.toast.emit({ variant: 'positive', content: `Copied custom field: "${label || index}"` });
        } catch {
            Events.toast.emit({ variant: 'negative', content: 'Failed to copy custom field link' });
        }
    }

    async copyJsonLd() {
        const fragment = this.fragmentEditor?.fragment;
        if (!fragment) return;
        const path = Store.search.get().path;
        const link = generateJsonLdLink(fragment, path, PAGE_NAMES.CONTENT);
        if (!link) {
            Events.toast.emit({ variant: 'negative', content: 'Failed to copy JSON-LD Schema link' });
            return;
        }
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([link.displayText], { type: 'text/plain' }),
                    'text/html': new Blob([link.richText], { type: 'text/html' }),
                }),
            ]);
            Events.toast.emit({ variant: 'positive', content: 'Copied JSON-LD Schema link' });
        } catch {
            Events.toast.emit({ variant: 'negative', content: 'Failed to copy JSON-LD Schema link' });
        }
    }

    async showHistory() {
        const fragmentId = this.fragmentEditor?.fragment?.id;
        if (!fragmentId) return;

        // Store the fragment ID in the version store
        Store.version.fragmentId.set(fragmentId);

        // Navigate to the version history page
        router.navigateToPage(PAGE_NAMES.VERSION)();
    }

    async unlockFragment() {
        Events.toast.emit({
            variant: 'info',
            content: 'Unlock feature coming soon',
        });
    }

    prefetchDeleteImpact() {
        if (Store.fragmentEditor.loading.get()) return;
        this.fragmentEditor?.prefetchDeleteImpact();
    }

    async deleteFragment() {
        if (!this.fragmentEditor) return;
        await this.fragmentEditor.deleteFragment();
    }

    toggleExpanded() {
        this.expanded = !this.expanded;
    }

    get defaultNavigation() {
        const features = getStudioFeatures();
        const page = Store.page.get();
        const toggleLabel = this.expanded ? 'Collapse navigation' : 'Expand navigation';
        return html`
            <button class="nav-toggle" aria-label=${toggleLabel} aria-expanded=${this.expanded} @click=${this.toggleExpanded}>
                ${this.expanded ? html`<sp-icon-chevron-double-left />` : html`<sp-icon-chevron-double-right />`}
            </button>
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Home"
                ?selected=${page === PAGE_NAMES.WELCOME}
                @nav-click="${router.navigateToPage(PAGE_NAMES.WELCOME)}"
            >
                <sp-icon-home slot="icon"></sp-icon-home>
            </mas-side-nav-item>
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Fragments"
                ?selected=${page === PAGE_NAMES.CONTENT}
                @nav-click="${router.navigateToPage(PAGE_NAMES.CONTENT)}"
            >
                <sp-icon-apps slot="icon"></sp-icon-apps>
            </mas-side-nav-item>
            <mas-side-nav-item rail ?expanded=${this.expanded} label="Collections" disabled>
                <sp-icon-collection slot="icon"></sp-icon-collection>
            </mas-side-nav-item>
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Translations"
                ?selected=${page === PAGE_NAMES.TRANSLATIONS}
                @nav-click=${router.navigateToPage(PAGE_NAMES.TRANSLATIONS)}
            >
                <sp-icon-translate slot="icon"></sp-icon-translate>
            </mas-side-nav-item>
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Placeholders"
                ?selected=${page === PAGE_NAMES.PLACEHOLDERS}
                @nav-click="${router.navigateToPage(PAGE_NAMES.PLACEHOLDERS)}"
            >
                ${placeholderTextIcon}
            </mas-side-nav-item>
            ${canAccessMasks(Store.surface())
                ? html`<mas-side-nav-item
                      rail
                      ?expanded=${this.expanded}
                      label="Masks"
                      ?selected=${[PAGE_NAMES.MASKS, PAGE_NAMES.MASKS_EDITOR].includes(page)}
                      @nav-click="${router.navigateToPage(PAGE_NAMES.MASKS)}"
                  >
                      <sp-icon-view-transparency slot="icon"></sp-icon-view-transparency>
                  </mas-side-nav-item>`
                : nothing}
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Surface baselines"
                ?selected=${[PAGE_NAMES.BASELINES, PAGE_NAMES.BASELINE_CARDS].includes(page)}
                @nav-click="${router.navigateToPage(PAGE_NAMES.BASELINES)}"
            >
                ${contentTemplateIcon}
            </mas-side-nav-item>
            <div class="nav-divider" role="separator"></div>
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                label="Promotions"
                ?selected=${[PAGE_NAMES.PROMOTIONS, PAGE_NAMES.PROMOTIONS_EDITOR, PAGE_NAMES.PROMOTIONS_HISTORY].includes(page)}
                @nav-click="${router.navigateToPage(PAGE_NAMES.PROMOTIONS)}"
            >
                <sp-icon-promote slot="icon"></sp-icon-promote>
            </mas-side-nav-item>
            ${features.offers
                ? html`<mas-side-nav-item
                      rail
                      ?expanded=${this.expanded}
                      label="Products"
                      ?selected=${page === PAGE_NAMES.PRODUCT_CATALOG}
                      @nav-click="${router.navigateToPage(PAGE_NAMES.PRODUCT_CATALOG)}"
                  >
                      <sp-icon-template slot="icon"></sp-icon-template>
                  </mas-side-nav-item>`
                : html`<mas-side-nav-item rail ?expanded=${this.expanded} label="Products" disabled
                      ><sp-icon-template slot="icon"></sp-icon-template
                  ></mas-side-nav-item>`}
            ${features.assistant
                ? html`<mas-side-nav-item
                      rail
                      ?expanded=${this.expanded}
                      label="MASA"
                      ?selected=${page === PAGE_NAMES.AI_ASSISTANT}
                      @nav-click="${router.navigateToPage(PAGE_NAMES.AI_ASSISTANT)}"
                  >
                      ${masaIcon}
                  </mas-side-nav-item>`
                : nothing}
            <mas-side-nav-item
                rail
                ?expanded=${this.expanded}
                class="bottom"
                label="Advanced tools"
                ?selected=${page === PAGE_NAMES.ADVANCED_TOOLS}
                @nav-click="${router.navigateToPage(PAGE_NAMES.ADVANCED_TOOLS)}"
            >
                <sp-icon-briefcase slot="icon"></sp-icon-briefcase>
            </mas-side-nav-item>
        `;
    }

    get editNavigation() {
        // Collections use the floating mas-quick-actions bar instead (see merch-card-collection-editor.js);
        // fall back to the main nav so Home/Fragments/etc. remain visible.
        if (this.fragmentEditor?.fragment?.model?.path === COLLECTION_MODEL_PATH && !this.fragmentEditor.isCompareChart) {
            return this.defaultNavigation;
        }

        const fragmentId = this.fragmentEditor?.fragment?.id;
        const isVariation = fragmentId && this.fragmentEditor?.editorContextStore?.isVariation(fragmentId);
        const loading = Store.fragmentEditor.loading.get();
        return html`
            <mas-side-nav-item label="Save" ?disabled=${!Store.editor.hasChanges || loading} @nav-click="${this.saveFragment}">
                <sp-icon-save-floppy slot="icon"></sp-icon-save-floppy>
            </mas-side-nav-item>
            ${!isVariation
                ? html`
                      <mas-side-nav-item label="Create Variation" ?disabled=${loading} @nav-click="${this.createVariant}">
                          <sp-icon-add slot="icon"></sp-icon-add>
                      </mas-side-nav-item>
                      <mas-side-nav-item
                          label="Duplicate"
                          ?disabled=${loading || this.fragmentEditor?.canDuplicateFragment === false}
                          @nav-click="${this.duplicateFragment}"
                      >
                          <sp-icon-duplicate slot="icon"></sp-icon-duplicate>
                      </mas-side-nav-item>
                  `
                : ''}
            <mas-side-nav-item label="Preview" ?disabled=${loading} @nav-click="${this.previewFragment}">
                <sp-icon-preview slot="icon"></sp-icon-preview>
            </mas-side-nav-item>
            <mas-side-nav-item
                label="Publish"
                ?disabled=${loading || this.fragmentEditor?.canPublishFragment === false}
                @nav-click="${this.publishFragment}"
            >
                <sp-icon-publish slot="icon"></sp-icon-publish>
            </mas-side-nav-item>
            <mas-side-nav-item label="Unpublish" disabled>
                <sp-icon-publish-remove slot="icon"></sp-icon-publish-remove>
            </mas-side-nav-item>
            <mas-side-nav-item label="Copy Link" ?disabled=${loading} @nav-click="${this.copyLink}">
                <sp-icon-link slot="icon"></sp-icon-link>
            </mas-side-nav-item>
            ${this.copyFieldButton}
            <mas-side-nav-item label="History" ?disabled=${loading} @nav-click="${this.showHistory}">
                <sp-icon-history slot="icon"></sp-icon-history>
            </mas-side-nav-item>
            <mas-side-nav-item label="Unlock" @nav-click="${this.unlockFragment}" disabled>
                <sp-icon-settings slot="icon"></sp-icon-settings>
            </mas-side-nav-item>
            <mas-side-nav-item
                label="Delete"
                ?disabled=${loading || this.fragmentEditor?.canDeleteFragment === false}
                @nav-click="${this.deleteFragment}"
                @pointerenter="${this.prefetchDeleteImpact}"
                @focusin="${this.prefetchDeleteImpact}"
            >
                <sp-icon-delete slot="icon"></sp-icon-delete>
            </mas-side-nav-item>
        `;
    }

    render() {
        const isEditMode = Store.viewMode.value === 'editing';

        return html`<div class="nav-container">
            <div class="nav-items">${isEditMode ? this.editNavigation : this.defaultNavigation}</div>
        </div>`;
    }
}

customElements.define('mas-side-nav', MasSideNav);
