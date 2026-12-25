import { html, LitElement, nothing } from 'lit';
import { boltIcon } from '../icons.js';
import '../fields/multifield.js';
import '../fields/included-field.js';
import '../fields/icon-picker-field.js';
import '../fields/whats-included-modal.js';
import { ADOBE_PRODUCTS } from '../constants/adobe-products.js';
import { ICON_LIBRARY, renderSpIcon } from '../constants/icon-library.js';
import {
    BASELINE_FIELD_STATE,
    EMPTY_INHERITED_TEXT,
    fieldStatus,
    inheritedText,
    inheritedValueLine,
    itemStatusIndicator,
    overrideStatus,
    resetButton,
} from '../common/fields/item-status.js';
import '../aem/aem-tag-picker-field.js';
import '../promotions/mas-promo-variation-geos.js';
import { isPromoVariationPath } from '../promotions/promotion-model.js';
import { isGeoTag } from './variation-utils.js';
import './variant-picker.js';
import '../rte/rte-field.js';
import { SPECTRUM_COLORS } from '../utils/spectrum-colors.js';
import '../rte/osi-field.js';
import { CARD_MODEL_PATH, COMPAT_VERSION, MAS_PRODUCT_CODE_PREFIX, STAGED } from '../constants.js';
import { HEADLESS_STYLE_CTA_VARIANTS } from '../../../web-components/src/constants.js';
import '../fields/secure-text-field.js';
import '../fields/plan-type-field.js';
import '../fields/quantity-select-settings-field.js';
import { deepEquals, extractImageUrl, getFragmentMapping, showToast } from '../utils.js';
import {
    buildPictureInnerMarkup as buildPictureHtml,
    extractImageDimensions,
    getImageDimensions,
    isSupportedAssetHostname as isSupportedImageUrl,
} from '../../../web-components/src/image-markup.js';
import {
    buildBackgroundsHtml,
    parseBackgroundsUrls,
    parseBackgroundsDimensions,
    resolveOwnBackgroundsUrls,
    resolveBackgroundBreakpointState,
} from './backgrounds-url.js';
import '../fields/addon-field.js';
import '../fields/rte-field-item.js';
import {
    colorDisplayName,
    parseBadgeHtml,
    renderColorSwatch,
    serializeBadgeHtml,
    TRANSPARENT_SWATCH_BACKGROUND,
} from '../fields/badge-section.js';
import {
    createQuantitySelectValue,
    isSameQuantitySelectValue,
    parseQuantitySelectValue,
    QUANTITY_SELECT_TAG,
} from '../common/fields/quantity-select.js';
import Store from '../store.js';
import Events from '../events.js';
import { normalizeVariantName, VARIANT_NAMES, VARIANTS } from './variant-picker.js';
import { buildFragmentTitle, parseFragmentTitle, splitFragmentTitle } from '../utils/fragment-title.js';
import { supportsCountdown } from '../../../io/www/src/fragment/utils/countdown.js';
import ReactiveController from '../reactivity/reactive-controller.js';
import { Fragment, isTemplateRequiredField } from '../aem/fragment.js';
import { isExplicitEmptySentinel } from '../../../io/www/src/fragment/utils/explicit-empty.js';
import { toAttribute } from '../aem/tag-path-utils.js';
import { getGlobalSettingsDefaults } from '../settings/settings-store.js';
import { fieldStatusStyles } from '../common/fields/field-status.css.js';
import { imageRowStyles } from '../common/fields/image-row.css.js';
import { getLocaleByCode } from '../../../io/www/src/fragment/locales.js';
import { normalizePznTagToLocaleCode, parseCtas, getCtaKeyIssues, summarizeCtaKeyIssues } from './variation-utils.js';
import { parseProWhatsIncluded, serializeProWhatsIncluded } from '../utils/pro-whats-included.js';
import { BASELINE_STATUS, CardBaselinesController } from '../baselines/card-baselines-controller.js';
import { hasContent } from '../baselines/baseline-model.js';
import { cachedInheritanceParent } from '../aem/variation-utils.js';
import { buildEditorHref } from '../common/utils/editor-link.js';

const QUANTITY_MODEL = 'quantitySelect';
const TOGGLE_SETTINGS = new Set(['showPlanType', 'showCancellationPolicy', 'showSecureLabel']);
const isToggleOn = (value) => hasContent([value]) && `${value}` !== 'false';
const WHAT_IS_INCLUDED = 'whatsIncluded';
/** Plain-text projection of an html label, for the non-edu textfield path. */
const htmlToText = (html) => new DOMParser().parseFromString(html || '', 'text/html').body.textContent.trim();
const QUANTITY_EMPTY = `<${QUANTITY_SELECT_TAG}/>`;
const ADDON_OFF = '{{}}';
const EVENT_COMMERCE_READY = 'wcms:commerce:ready';

/**
 * Sections that render only when the template supports them and they hold content (or were added in this session).
 * `mappingKeys` are the variant mapping keys that make a section supported; `fields` are the stored fields
 * that count as content (`addonBackground` lives inside the addon HTML).
 */
export const OPTIONAL_SECTIONS = [
    { id: 'callout', title: 'Callout text', mappingKeys: ['callout'], fields: ['callout'] },
    {
        id: 'badge',
        title: 'Badge and card decoration',
        mappingKeys: [
            'badge',
            'trialBadge',
            'borderColor',
            'backgroundColor',
            'addonBackground',
            'addon',
            'backgroundImage',
            'backgroundImageAltText',
        ],
        fields: [
            'badge',
            'trialBadge',
            'borderColor',
            'backgroundColor',
            'backgroundImage',
            'backgroundImageAltText',
            'addonBackground',
        ],
    },
    {
        id: 'whatsIncluded',
        title: "What's included",
        mappingKeys: ['whatsIncluded', 'whatsIncludedIconPicker', 'whatsIncludedDividerColor'],
        fields: ['whatsIncluded'],
    },
    {
        id: 'quantityAddon',
        title: 'Quantity selector/Addon',
        mappingKeys: ['quantitySelect', 'addon', 'addonConfirmation'],
        fields: ['quantitySelect', 'addon', 'addonConfirmation'],
    },
];

const getOptionalSection = (id) => OPTIONAL_SECTIONS.find((section) => section.id === id);
const CALLOUT_SECTION = getOptionalSection('callout').title;
const BADGE_SECTION = getOptionalSection('badge').title;
const WHATS_INCLUDED_SECTION = getOptionalSection('whatsIncluded').title;
const ADDON_SECTION = getOptionalSection('quantityAddon').title;

export const SECTION_FIELD_NAMES = {
    'Card framework': ['variant', 'size', 'org', 'state'],
    'Meta data': ['cardName'],
    'Card header': ['cardTitle', 'mnemonicIcon'],
    'Price and Promo': ['osi', 'prices', 'showPlanType', 'shortDescription', 'promoCode', 'promoText', 'perUnitLabel'],
    'Product description': ['description', 'subtitle'],
    'Call to action': ['ctas', 'showSecureLabel'],
    Visuals: ['backgrounds', 'image'],
    'Footer rows': ['footerRows'],
    'Custom fields': ['customFields'],
    Marquee: ['cardTitle', 'description', 'ctas'],
    FAQs: ['description', 'shortDescription', 'callout'],
    'Sticky bar': ['cardTitle', 'description', 'ctas'],
    ...Object.fromEntries(OPTIONAL_SECTIONS.map(({ title, fields }) => [title, fields])),
};

const SOURCE_LABELS = { offer: 'product', template: 'template', segment: 'market segment' };
const SOURCE_ORDER = ['segment', 'template', 'offer'];
const LAYER_ORDER = ['offer', 'template', 'segment'];
const SECTIONS_WITHOUT_STATUS = new Set(['Price and Promo', 'Meta data']);

export function computeSectionState(fieldNames, { getFieldState, sources = {}, isVariation = false }) {
    const fields = fieldNames.map((name) => ({ name, state: getFieldState(name) }));
    const total = fields.length;
    const overridden = fields.filter(({ state }) => state === 'overridden').length;
    const withParent = fields.filter(({ state }) => state !== 'no-parent');
    let state = 'inherited';
    if (withParent.length === 0) state = 'none';
    else if (overridden === total) state = 'all overridden';
    else if (overridden > 0) state = 'partly overridden';
    let source = '';
    let layers = [];
    if (state !== 'none') {
        if (isVariation) source = 'default fragment';
        else {
            const parentLayers = withParent.map(({ name }) => sources[name]);
            const layer = SOURCE_ORDER.find((candidate) => parentLayers.includes(candidate));
            source = layer ? SOURCE_LABELS[layer] : '';
            const inheritedLayers = withParent
                .filter(({ state: fieldState }) => fieldState !== 'overridden')
                .map(({ name }) => sources[name]);
            layers = LAYER_ORDER.filter((candidate) => inheritedLayers.includes(candidate));
        }
    }
    return { state, count: { overridden, total }, source, layers };
}

/**
 * Mirrors the toggleFields rules: a section is supported when one of its mapping keys is non-empty
 * and not listed in the mapping's disabledAttributes.
 */
export function isSectionSupported(section, mapping, claimedKeys = []) {
    return section.mappingKeys.some((key) => {
        if (claimedKeys.includes(key)) return false;
        const value = mapping?.[key];
        if (!value || (Array.isArray(value) && value.length === 0)) return false;
        return !mapping.disabledAttributes?.includes(key);
    });
}

/**
 * `readValue(name)` returns the fragment or parent value, except for `addon` and `quantitySelect`, where it may
 * return the effective settings value because the preview renders a global settings default too.
 */
export function sectionHasContent(section, readValue) {
    return section.fields.some((name) => {
        const value = readValue(name);
        if (value === undefined || value === null) return false;
        const text = String(value).trim();
        return text !== '' && text !== 'Default' && text !== QUANTITY_EMPTY && text !== ADDON_OFF;
    });
}

const hasStoredValues = (section, readValues) =>
    section.fields.some((name) => readValues(name).some((value) => `${value ?? ''}`.trim() !== ''));

export function isSectionShown(supported, hasContent, added) {
    return supported && (hasContent || added);
}
const INLINE_PRICE_SELECTOR = 'span[is="inline-price"][data-wcs-osi]';
const ADDON_TAG = 'merch-addon';
const ADDON = 'addon';
const REQUIRED_FIELD_MESSAGE = 'This field is required.';
const REQUIRED_FIELD_LABELS = { cardTitle: 'Title', description: 'Description', prices: 'Prices', ctas: 'CTAs' };
/** Baseline statuses that leave unknown whether a baseline fills the required fields, with why they cannot be validated. */
const UNVALIDATED_REQUIRED_FIELDS_MESSAGES = {
    [BASELINE_STATUS.PENDING]: 'Looking for a baseline to validate the required fields. Try again in a moment.',
    [BASELINE_STATUS.ERROR]: 'Baselines could not be looked up to validate the required fields. Reload the page and try again.',
};
const QUANTITY_FIELDS = ['title', 'min', 'step', 'defaultValue'];
/** Only Plans-page collections read the card `name`, so the Deep linking name is shown on these templates only. */
const PLANS_TEMPLATES = new Set([
    VARIANT_NAMES.PLANS,
    VARIANT_NAMES.PLANS_V2,
    VARIANT_NAMES.PLANS_STUDENTS,
    VARIANT_NAMES.PLANS_EDUCATION,
]);

export const parseWhatsIncludedDivider = (html) => {
    const divider =
        new DOMParser()
            .parseFromString(html || '', 'text/html')
            .querySelector('merch-whats-included')
            ?.getAttribute('whats-included-divider-color')
            ?.trim() ?? '';
    return { divider: divider.toLowerCase() === 'default' ? '' : divider };
};

const whatsIncludedFormat = (html) => {
    if (!html?.trim() || isExplicitEmptySentinel(html)) return 'empty';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (doc.querySelector('merch-whats-included')) return 'mnemonic';
    if (doc.querySelector('div.section')) return 'sections';
    return 'unrecognized';
};

const whatsIncludedGroup = (variant) => {
    const normalized = normalizeVariantName(variant);
    if (normalized === VARIANT_NAMES.PRO) return 'pro';
    if (normalized === VARIANT_NAMES.MINI_COMPARE_CHART) return 'mcc';
    return 'list';
};

const rowHtml = (alt) => {
    if (alt.startsWith('<p>')) return new DOMParser().parseFromString(alt, 'text/html').querySelector('p').innerHTML;
    const element = document.createElement('div');
    element.textContent = alt;
    return element.innerHTML;
};

const toRows = ({ values, bullets }, format) => {
    if (format !== 'sections')
        return [...bullets, ...values].map(({ icon, alt, link }) => ({ icon, html: rowHtml(alt), link }));
    const rows = [];
    for (const { icon, alt, link } of bullets) {
        const [title, ...rest] = new DOMParser().parseFromString(alt, 'text/html').querySelectorAll('p');
        rows.push({ icon, html: title?.innerHTML ?? '', link });
        for (const paragraph of rest) rows.push({ icon: '', html: paragraph.innerHTML, link: '' });
    }
    return rows;
};

const toParagraphItems = (rows) => rows.map(({ icon, html, link }) => ({ icon, alt: html ? `<p>${html}</p>` : '', link }));

const WHATS_INCLUDED_WRITERS = {
    pro: (rows, label) => {
        const sections = [];
        for (const { icon, html } of rows) {
            if (icon || !sections.length) sections.push({ icon, title: html, rows: [] });
            else sections.at(-1).rows.push(html);
        }
        const bullets = sections.map(({ icon, title, rows: items }) => ({
            icon,
            alt: `<p>${title}</p>${items.map((html) => `<p>${html}</p>`).join('')}`,
            link: '',
        }));
        return { model: { label, values: [], bullets }, dropped: rows.some(({ link }) => link) ? ['links'] : [] };
    },
    mcc: (rows, label) => ({
        model: { label: '', values: toParagraphItems(rows), bullets: [] },
        dropped: label ? ['Section title'] : [],
    }),
    list: (rows, label) => ({
        model: { label, values: [], bullets: toParagraphItems(rows) },
        dropped: [],
    }),
};

const parseAddonBackground = (html) => {
    const element = new DOMParser().parseFromString(html || '', 'text/html').body.firstElementChild;
    return { background: element?.localName === ADDON_TAG ? element.getAttribute('background') || '' : '' };
};

/** Pairs each item with an equal, not yet paired parent item regardless of position, so removing or reordering items keeps the others inherited. */
const matchParentItems = (items, parentItems) => {
    const unmatched = parentItems.map((_, index) => index);
    const matches = items.map((item) => {
        const position = unmatched.findIndex((index) => deepEquals(item, parentItems[index]));
        return position < 0 ? -1 : unmatched.splice(position, 1)[0];
    });
    return { matches, unmatched };
};

/** Restores the item at `index` to the parent item at the same position, or the first unpaired one; with none left the item is removed. */
const restoreParentItem = (items, parentItems, index) => {
    const { unmatched } = matchParentItems(items, parentItems);
    const parentIndex = unmatched.includes(index) ? index : unmatched[0];
    const parentItem = parentItems[parentIndex];
    const restored = [...items];
    if (parentItem) restored[index] = parentItem;
    else restored.splice(index, 1);
    return { items: restored, parentItem };
};

/** Plain text of the parent item an overridden item goes back to: its icon file name, else its alt text. */
const parentItemText = (items, parentItems, index) => {
    const { parentItem } = restoreParentItem(items, parentItems, index);
    return inheritedText(parentItem?.icon || parentItem?.alt);
};

function isEditorPriceElement(element) {
    if (element.closest('#preview-wrapper')) return true;
    const host = element.getRootNode()?.host;
    return host?.nodeName === 'RTE-FIELD' && !!host.closest('merch-card-editor');
}

function groupedPreviewLocaleProvider(element, options) {
    if (!isEditorPriceElement(element)) return;
    const merchCardEditor = document.querySelector('merch-card-editor');
    const localeCode = merchCardEditor?.previewLocaleOverride;
    if (!localeCode) return;

    const locale = getLocaleByCode(localeCode);
    if (!locale) return;

    options.locale = localeCode;
    options.language = locale.lang;
    options.country = locale.country;
}

function editorPromoCodeProvider(element, options) {
    if (!isEditorPriceElement(element)) return;
    const merchCardEditor = document.querySelector('merch-card-editor');
    const promoCode = merchCardEditor?.getEffectiveFieldValue('promoCode', 0);
    if (!promoCode) return;
    options.promotionCode = promoCode;
}

function checkoutOptionsProvider(element, options) {
    if (!isEditorPriceElement(element)) return;
    const merchCardEditor = document.querySelector('merch-card-editor');
    const promoCode = merchCardEditor?.getEffectiveFieldValue('promoCode', 0);
    if (!promoCode) return;
    options.promotionCode = promoCode;
}

const ADDON_STYLE_BY_BACKGROUND = { grey: 'Grey', transparent: 'Transparent' };
const ADDON_BACKGROUND_BY_STYLE = { Grey: 'grey', Transparent: 'transparent' };

const CTA_MODIFICATION_WARNING =
    'Changing these CTAs may affect the user experience on pages using this fragment. Removing or reordering CTAs may affect existing page references. Review the impact before publishing.';

const PLAN_TYPE_TOOLTIP = 'Shows the plan type, for example Annual, paid monthly, with the price.';

const VARIANT_RTE_MARKS = {
    [VARIANT_NAMES.MINI]: {
        description: {
            marks: ['promo-text', 'promo-duration-text', 'renewal-text'],
        },
    },
};

/** Basic format buttons allowed on FAQ's 3 answer fields (bold, italic, underline only). */
const FAQ_ANSWER_FORMAT_MARKS = ['strong', 'em', 'underline'];

class MerchCardEditor extends LitElement {
    static properties = {
        currentVariantMapping: { type: Object, attribute: false },
        fragmentStore: { type: Object, attribute: false },
        updateFragment: { type: Function },
        localeDefaultFragment: { type: Object, attribute: false },
        isVariation: { type: Boolean, attribute: false },
        promotionGeoOptions: { type: Array, attribute: false },
        disabledPromoGeoOptions: { type: Array, attribute: false },
        fieldsReady: { type: Boolean, state: true },
        previewLocaleOverride: { type: String, state: true },
        imageUrlInvalid: { type: Boolean, state: true },
        backgroundsUrlInvalid: { type: Object, state: true },
        imageDimensionsInvalid: { type: Boolean, state: true },
        backgroundsDimensionsInvalid: { type: Object, state: true },
        titleOrg: { type: String, state: true },
        titleState: { type: String, state: true },
        titleBlockPage: { type: String, state: true },
        titleOrgTouched: { type: Boolean, state: true },
        addedSections: { type: Object, state: true },
        sectionEdits: { type: Object, state: true },
        whatsIncludedPopup: { type: Object, state: true },
        metaCollapsed: { type: Boolean, state: true },
    };

    /** Content fields a headless template groups into its own card, keyed by normalized variant. */
    static TEMPLATE_SECTIONS = {
        marquee: { title: 'Marquee', fields: ['title', 'description', 'ctas'] },
        faq: { title: 'FAQs', fields: ['description', 'shortDescription', 'callout'] },
        'banner-blade': { title: 'Sticky bar', fields: ['title', 'description', 'ctas'] },
    };

    static SECTION_FIELDS = {
        ...Object.fromEntries(Object.values(this.TEMPLATE_SECTIONS).map(({ title, fields }) => [title, fields])),
        'Price and Promo': ['prices', 'planType', 'cancellationPolicy', 'shortDescription', 'promoText', 'perUnitLabel'],
        Visuals: ['backgrounds', 'image'],
        'Card header': ['title', 'mnemonics'],
        'Product description': ['description', 'subtitle'],
        'Call to action': ['ctas', 'secureLabel'],
        'Footer rows': ['footerRows'],
        'Custom fields': ['customFields'],
        'Callout text': ['callout'],
        'Badge and card decoration': [
            'badge',
            'trialBadge',
            'border-color',
            'backgroundColor',
            'addonBackground',
            'addonStyle',
            'backgroundImage',
            'backgroundImageAltText',
        ],
        "What's included": ['whatsIncluded', 'whatsIncludedIconPicker', 'whats-included-divider-color'],
        'Quantity selector/Addon': ['addon', 'quantitySelect', 'addonConfirmation'],
    };

    static SETTINGS_FIELDS = ['addon', 'showPlanType', 'showCancellationPolicy', 'showSecureLabel', 'quantitySelect'];

    availableSizes = [];
    availableColors = [];
    availableBorderColors = [];
    #inheritanceParent = cachedInheritanceParent();
    #mnemonicsParent = cachedInheritanceParent();
    availableWhatsIncludedDividerColors = [];
    availableBadgeColors = [];
    availableBackgroundColors = [];
    imageUpdateId = 0;
    backgroundsUpdateId = 0;
    quantitySelectorValues = '';
    lastMnemonicState = null;
    reactiveController = null;

    constructor() {
        super();
        this.fragmentStore = null;
        this.updateFragment = null;
        this.currentVariantMapping = null;
        this.localeDefaultFragment = null;
        this.isVariation = false;
        this.titleOrg = '';
        this.titleState = '';
        this.titleBlockPage = '';
        this.titleOrgTouched = false;
        this.promotionGeoOptions = [];
        this.disabledPromoGeoOptions = [];
        this.lastMnemonicState = null;
        this.fieldsReady = false;
        this.previewLocaleOverride = null;
        this.imageUrlInvalid = false;
        this.backgroundsUrlInvalid = { desktop: false, tablet: false, mobile: false };
        this.imageDimensionsInvalid = false;
        this.backgroundsDimensionsInvalid = { desktop: false, tablet: false, mobile: false };
        this.metaCollapsed = false;
        this.localeSearch = '';
        this.addedSections = new Set();
        this.sectionEdits = new Map();
        this.whatsIncludedPopup = {
            open: false,
            items: [],
            focusIndex: 0,
            tab: 'icon',
            logo: { icon: '', alt: '', link: '' },
            logoIndex: -1,
        };
        this.reactiveController = new ReactiveController(this, []);
        this.baselinesController = new CardBaselinesController(this);
        this.renderQuantitySelectSettingOverrideIndicator = this.renderQuantitySelectSettingOverrideIndicator.bind(this);
        this.resetQuantitySettingToDefault = this.resetQuantitySettingToDefault.bind(this);
        this.resetSettingToDefault = this.resetSettingToDefault.bind(this);
    }

    createRenderRoot() {
        return this;
    }

    get effectiveIsVariation() {
        return (this.isVariation || this.isGroupedVariation) && this.localeDefaultFragment !== null;
    }

    get isGroupedVariation() {
        return Fragment.isGroupedVariationPath(this.fragment?.path);
    }

    /** The offer is chosen on the base card; every variation kind (locale, grouped, promo) inherits it read-only. */
    get isOsiReadOnly() {
        return this.isVariation || this.isGroupedVariation;
    }

    /** Parent baseline CTAs (text + data-key) offered to a variation as override targets. */
    get parentCtas() {
        if (!this.effectiveIsVariation) return [];
        return parseCtas(this.localeDefaultFragment?.getFieldValue('ctas', 0) || '');
    }

    get pznTagsValue() {
        return (this.fragment.getFieldValues('pznTags') || []).filter(Boolean).join(',');
    }

    #normalizeGroupedPreviewLocaleCode(tagValue) {
        const preferredLang = getLocaleByCode(Store.localeOrRegion())?.lang;
        return normalizePznTagToLocaleCode(tagValue, Store.surface(), preferredLang);
    }

    get groupedPreviewLocales() {
        if (!this.isGroupedVariation) return [];
        const tags = this.fragment?.getFieldValues('pznTags') || [];
        const localeCodes = [...new Set(tags.map((tag) => this.#normalizeGroupedPreviewLocaleCode(tag)).filter(Boolean))];
        return localeCodes.map((code) => {
            const locale = getLocaleByCode(code);
            return {
                code,
                lang: locale.lang,
                country: locale.country,
                label: `${locale.country} (${locale.lang.toUpperCase()})`,
            };
        });
    }

    #syncGroupedPreviewLocale() {
        const locales = this.groupedPreviewLocales;
        if (!locales.length) {
            if (this.previewLocaleOverride !== null) {
                this.previewLocaleOverride = null;
            }
            return;
        }

        const codes = locales.map((locale) => locale.code);
        const globalLocale = Store.localeOrRegion();
        this.previewLocaleOverride = codes.includes(this.previewLocaleOverride)
            ? this.previewLocaleOverride
            : codes.includes(globalLocale)
              ? globalLocale
              : codes[0];
    }

    #normalizePznTagIds(value) {
        const rawValues = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
        return [
            ...new Set(
                rawValues
                    .flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : []))
                    .map((entry) => entry.trim())
                    .filter(Boolean)
                    .map((entry) => toAttribute([entry]))
                    .filter(Boolean),
            ),
        ];
    }

    #handlePznTagsChange = (event) => {
        const tagPicker = event.target;
        const normalizedTagIds = this.#normalizePznTagIds(tagPicker.value);
        this.fragmentStore.updateField('pznTags', normalizedTagIds);
    };

    /** The parent has no grouped variation tags, so a changed set goes back to the saved one. */
    get #savedPznTags() {
        return (this.fragment.initialValue?.fields?.find((field) => field.name === 'pznTags')?.values ?? []).filter(Boolean);
    }

    get groupedVariationTagsTemplate() {
        if (!this.isGroupedVariation || this.isPromoVariation) return nothing;
        const locale = this.fragment?.locale;
        const isReadonly = locale !== 'en_US';
        const saved = this.#savedPznTags;
        const overridden = [...saved].sort().join(',') !== this.pznTagsValue.split(',').filter(Boolean).sort().join(',');
        return html`
            <sp-field-group id="grouped-variation-tags">
                <sp-field-label>Grouped variation tags</sp-field-label>
                ${fieldStatus({
                    overridden,
                    prefix: 'Saved',
                    text: inheritedText(saved.map((tag) => tag.split('/').pop())),
                    onReset: () => this.fragmentStore.updateField('pznTags', saved),
                    field: html`<aem-tag-picker-field
                        selection="checkbox-tags"
                        display-value
                        ?readonly=${isReadonly}
                        label="Locale tags"
                        namespace="/content/cq:tags/mas"
                        top="locale,pzn"
                        multiple
                        value="${this.pznTagsValue}"
                        .parentTags=${saved}
                        @change=${this.#handlePznTagsChange}
                    ></aem-tag-picker-field>`,
                })}
            </sp-field-group>
        `;
    }

    get isPromoVariation() {
        return isPromoVariationPath(this.fragment?.path);
    }

    get promoGeoTags() {
        return (this.fragment.getFieldValues('pznTags') || []).filter(Boolean).filter((tag) => isGeoTag(tag));
    }

    #nonGeoPznTags() {
        return (this.fragment.getFieldValues('pznTags') || []).filter(Boolean).filter((tag) => !isGeoTag(tag));
    }

    #removePromoGeoTag(tag) {
        this.fragmentStore.updateField('pznTags', [
            ...this.#nonGeoPznTags(),
            ...this.promoGeoTags.filter((existing) => existing !== tag),
        ]);
    }

    #handlePromoGeoTagsChange(e) {
        this.fragmentStore.updateField('pznTags', [...this.#nonGeoPznTags(), ...e.detail.value]);
    }

    get promoVariationGeoTagsTemplate() {
        if (!this.isPromoVariation) return nothing;
        return html`
            <sp-field-group id="promo-geo-tags">
                <sp-field-label>Geos tags</sp-field-label>
                <sp-tags>
                    ${this.promoGeoTags.map(
                        (tag) => html`
                            <sp-tag deletable @delete=${(e) => (e.preventDefault(), this.#removePromoGeoTag(tag))}>
                                ${tag.split('/').pop()}
                            </sp-tag>
                        `,
                    )}
                    <overlay-trigger placement="bottom">
                        <sp-action-button slot="trigger" quiet size="m">
                            <sp-icon-add slot="icon"></sp-icon-add>
                        </sp-action-button>
                        <sp-popover slot="click-content">
                            <mas-promo-variation-geos
                                compact
                                .geos=${this.promotionGeoOptions}
                                .disabledGeos=${this.disabledPromoGeoOptions}
                                .value=${this.promoGeoTags}
                                @change=${(e) => this.#handlePromoGeoTagsChange(e)}
                            ></mas-promo-variation-geos>
                        </sp-popover>
                    </overlay-trigger>
                </sp-tags>
            </sp-field-group>
        `;
    }

    /** The fragment empty fields inherit from: the locale default fragment of a variation and/or the card baselines. */
    get inheritanceParent() {
        const parentFragment = this.effectiveIsVariation ? this.localeDefaultFragment : null;
        return this.#inheritanceParent(parentFragment, this.baselinesController.parent);
    }

    getEffectiveFieldValue(fieldName, index = 0) {
        const parent = this.inheritanceParent;
        const value = this.fragment.getEffectiveFieldValue(fieldName, parent, Boolean(parent), index);
        return fieldName === 'variant' ? normalizeVariantName(value) : value;
    }

    getEffectiveFieldValues(fieldName) {
        const parent = this.inheritanceParent;
        const values = this.fragment.getEffectiveFieldValues(fieldName, parent, Boolean(parent));
        return fieldName === 'variant' ? values.map(normalizeVariantName) : values;
    }

    isFieldOverridden(fieldName) {
        return this.getFieldState(fieldName) === 'overridden';
    }

    getFieldState(fieldName) {
        const parent = this.inheritanceParent;
        if (!parent || (!this.effectiveIsVariation && !parent.getField(fieldName))) return 'no-parent';
        return this.fragment.getFieldState(fieldName, parent, true);
    }

    isInheritedFromBaseline(fieldName, baselineParent = this.baselinesController.parent) {
        return !this.effectiveIsVariation && hasContent(baselineParent?.getFieldValues(fieldName));
    }

    /** Fragment the visuals are compared to: unlike `inheritanceParent`, it keeps the offer icon when the card has own visuals. */
    get mnemonicsParent() {
        const parentFragment = this.effectiveIsVariation ? this.localeDefaultFragment : null;
        return this.#mnemonicsParent(parentFragment, this.baselinesController.mnemonicsParent);
    }

    get mnemonicsFromBaseline() {
        return this.isInheritedFromBaseline('mnemonicIcon', this.baselinesController.mnemonicsParent);
    }

    getTagsFieldState() {
        if (!this.effectiveIsVariation) return 'no-parent';
        const ownTags = (this.fragment.newTags || this.fragment.tags.map((t) => t.id)).slice().sort().join(',');
        const parentTags =
            this.localeDefaultFragment?.tags
                .map((t) => t.id)
                .sort()
                .join(',') || '';
        if (!ownTags && !parentTags) return 'inherited';
        if (!ownTags) return 'inherited';
        return ownTags === parentTags ? 'same-as-parent' : 'overridden';
    }

    get #inheritedPrefix() {
        return this.effectiveIsVariation ? 'Default' : 'Baseline';
    }

    /** Plain text of the value an overridden field goes back to, from the baselines or the locale default fragment. */
    #inheritedFieldText(fieldName) {
        const values = this.inheritanceParent?.getFieldValues(fieldName) ?? [];
        const texts = values.map((value) => inheritedText(fieldName === 'image' ? extractImageUrl(value) : value));
        return texts.filter((text) => text !== EMPTY_INHERITED_TEXT).join(', ') || EMPTY_INHERITED_TEXT;
    }

    #overrideStatus(text, onReset, field = nothing) {
        return overrideStatus({ prefix: this.#inheritedPrefix, text, onReset, field });
    }

    /** Same template whether or not the field is overridden, so Lit keeps the field element (and its focus). */
    #fieldStatus(overridden, getText, onReset, field = nothing) {
        return fieldStatus({
            overridden,
            prefix: this.#inheritedPrefix,
            text: overridden ? getText() : EMPTY_INHERITED_TEXT,
            onReset,
            field,
        });
    }

    renderTagsStatusIndicator(field = nothing) {
        const overridden = this.effectiveIsVariation && this.getTagsFieldState() === 'overridden';
        return this.#fieldStatus(
            overridden,
            () => inheritedText(this.localeDefaultFragment?.tags),
            () => this.resetTagsToParent(),
            field,
        );
    }

    async resetTagsToParent() {
        const parentTagIds = this.localeDefaultFragment?.tags?.map((t) => t.id) || [];
        this.fragmentStore.updateField('tags', parentTagIds);
        showToast('Tags restored to parent value', 'positive');
    }

    static MNEMONIC_FIELDS = ['mnemonicIcon', 'mnemonicAlt', 'mnemonicLink', 'mnemonicTooltipText', 'mnemonicTooltipPlacement'];

    /**
     * Gets the combined field state for all mnemonic fields.
     * Returns 'overridden' if ANY mnemonic field is overridden, 'no-parent' if no parent provides any of them.
     */
    getMnemonicsFieldState() {
        if (!this.inheritanceParent) return 'no-parent';
        const states = MerchCardEditor.MNEMONIC_FIELDS.map((fieldName) => this.getFieldState(fieldName));
        if (states.includes('overridden')) return 'overridden';
        return states.every((state) => state === 'no-parent') ? 'no-parent' : 'inherited';
    }

    async resetMnemonicsToParent() {
        const source = this.mnemonicsFromBaseline ? 'baseline' : 'parent';
        this.#resetMnemonicFields();
        showToast(`Visuals restored to ${source} value`, 'positive');
    }

    /** Through the store, so the preview shows the inherited visuals again. */
    #resetMnemonicFields() {
        for (const fieldName of MerchCardEditor.MNEMONIC_FIELDS) {
            this.fragmentStore.resetFieldToParent(fieldName);
        }
        this.requestUpdate();
    }

    async resetFieldToParent(fieldName) {
        const success = this.fragmentStore.resetFieldToParent(fieldName);
        if (success) this.#showRestoredToast(fieldName);
        return success;
    }

    #isRequiredFieldMissing(fieldName) {
        return (
            !this.isBaseline &&
            this.baselinesController.enabled &&
            isTemplateRequiredField(this.getEffectiveFieldValue('variant'), fieldName) &&
            !hasContent(this.getEffectiveFieldValues(fieldName))
        );
    }

    /** Why the required fields cannot be validated: baselines are being looked up or their lookup failed. */
    get #requiredFieldsUnvalidatedReason() {
        return UNVALIDATED_REQUIRED_FIELDS_MESSAGES[this.baselinesController.status] ?? null;
    }

    /** Not flagged while it is unknown whether a baseline fills the field. */
    isRequiredFieldEmpty(fieldName) {
        return !this.#requiredFieldsUnvalidatedReason && this.#isRequiredFieldMissing(fieldName);
    }

    /** Why the card cannot be saved when a required field is empty and it is unknown whether a baseline fills it; `null` otherwise. */
    get unvalidatedRequiredFieldsMessage() {
        const reason = this.#requiredFieldsUnvalidatedReason;
        if (!reason) return null;
        return Object.keys(REQUIRED_FIELD_LABELS).some((fieldName) => this.#isRequiredFieldMissing(fieldName)) ? reason : null;
    }

    /** Labels of the template-required fields that are empty on the card and not inherited; the card cannot be saved then. */
    get emptyRequiredFields() {
        return Object.entries(REQUIRED_FIELD_LABELS)
            .filter(([fieldName]) => this.isRequiredFieldEmpty(fieldName))
            .map(([, label]) => label);
    }

    #fieldStateIndicator(fieldName, field) {
        return this.#fieldStatus(
            this.getFieldState(fieldName) === 'overridden',
            () => this.#inheritedFieldText(fieldName),
            () => this.resetFieldToParent(fieldName),
            field,
        );
    }

    /** The field with its inherited value and reset button when overridden; a missing required value is flagged under it. */
    renderFieldStatusIndicator(fieldName, field = nothing, readOnly = null) {
        return html`${readOnly ?? this.#fieldStateIndicator(fieldName, field)}
        ${this.isRequiredFieldEmpty(fieldName)
            ? html`<sp-help-text variant="negative">${REQUIRED_FIELD_MESSAGE}</sp-help-text>`
            : nothing}`;
    }

    /** Flags reference-key problems (missing or duplicated `data-key`) in the CTAs field that would
     *  keep `cta[<key>]` references from resolving. On a variation the offending CTAs live in the base
     *  fragment and can only be fixed there; on a baseline the author can normalize them in place. */
    renderCtaKeyWarning() {
        if (this.effectiveIsVariation) {
            const issues = getCtaKeyIssues(this.parentCtas);
            if (!issues.hasIssues) return nothing;
            return html`
                <div class="field-status-indicator field-status-indicator--error" role="alert">
                    <sp-icon-alert class="field-status-icon"></sp-icon-alert>
                    <span class="field-status-label">Base fragment CTAs need fixing (${summarizeCtaKeyIssues(issues)}).</span>
                </div>
            `;
        }
        const issues = getCtaKeyIssues(parseCtas(this.fragment?.getFieldValue('ctas', 0) || ''));
        if (!issues.hasIssues) return nothing;
        return html`
            <div class="field-status-indicator field-status-indicator--error" role="alert">
                <sp-icon-alert class="field-status-icon"></sp-icon-alert>
                <span class="field-status-label">CTA references need fixing (${summarizeCtaKeyIssues(issues)}).</span>
                <sp-link href="#" class="field-status-restore-link" @click=${(e) => this.#fixCtaKeys(e)}
                    >Fix references</sp-link
                >
            </div>
        `;
    }

    /** Warns that consuming pages reference these CTAs by position or key. Compares against the as-loaded
     *  snapshot rather than the rte-field output, so add/edit/remove/reorder are all covered and the
     *  editor's first-open normalization cannot trigger it. */
    renderCtaModificationWarning() {
        if (!HEADLESS_STYLE_CTA_VARIANTS.includes(this.getEffectiveFieldValue('variant'))) return nothing;
        const initial = this.#initialFieldValue('ctas') ?? '';
        const current = this.fragment?.getFieldValue('ctas', 0) ?? '';
        if (initial === current) return nothing;
        return html`
            <div class="field-status-indicator cta-modification-warning" role="status">
                <sp-icon-alert class="field-status-icon"></sp-icon-alert>
                <span class="field-status-label">${CTA_MODIFICATION_WARNING}</span>
            </div>
        `;
    }

    #fixCtaKeys(event) {
        event.preventDefault();
        this.querySelector('rte-field#ctas')?.fixCtaKeys();
    }

    isAddonBgOverridden() {
        return (
            this.getComponentState(ADDON, parseAddonBackground, 'background', this.globalSettingsDefaults[ADDON]) ===
            'overridden'
        );
    }

    renderAddonBgFieldStatusIndicator(field, readOnly = null) {
        if (readOnly) return readOnly;
        return this.renderComponentStatusIndicator(
            ADDON,
            parseAddonBackground,
            'background',
            () => this.#restoreAddonBackground(),
            this.globalSettingsDefaults[ADDON],
            field,
        );
    }

    #restoreAddonBackground() {
        const parentHtml = this.inheritanceParent.getFieldValue(ADDON, 0) || this.globalSettingsDefaults[ADDON];
        this.#setAddonBackground(parseAddonBackground(parentHtml).background);
        this.#showRestoredToast(ADDON);
    }

    renderValidationBanner() {
        const errors = this.fragment?.getValidationErrors() ?? [];
        if (!errors.length) return nothing;
        return html`
            <div class="fragment-validation-banner" role="alert">
                <sp-icon-alert class="fragment-validation-banner-icon"></sp-icon-alert>
                <div class="fragment-validation-banner-body">
                    <span class="fragment-validation-banner-title">This fragment has validation errors.</span>
                    ${errors.map(
                        (error) =>
                            html`<span class="fragment-validation-banner-message"
                                ><span class="fragment-validation-banner-property">${error.property}</span>:
                                ${error.message}</span
                            >`,
                    )}
                </div>
            </div>
        `;
    }

    sectionState(title, sources = this.baselinesController.sources) {
        return computeSectionState(
            SECTION_FIELD_NAMES[title].filter((name) => !MerchCardEditor.SETTINGS_FIELDS.includes(name)),
            {
                getFieldState: (name) => this.#sectionFieldState(name),
                sources,
                isVariation: this.effectiveIsVariation,
            },
        );
    }

    isSectionOverridden(fieldNames) {
        if (!this.isVariation || !this.localeDefaultFragment) {
            return false;
        }
        return fieldNames.some((fieldName) => this.getFieldState(fieldName) === 'overridden');
    }

    resetSectionToParent(fieldNames) {
        let restored = false;
        let variantRestored = false;
        const previousVariant = this.getEffectiveFieldValue('variant');
        const names = fieldNames.filter((name) => !MerchCardEditor.SETTINGS_FIELDS.includes(name));
        for (const fieldName of names) {
            if (fieldName === 'org' || fieldName === 'state') {
                if (this.#titlePartState(fieldName) === 'overridden') {
                    this.#resetTitleToParent();
                    restored = true;
                }
            } else if (fieldName === 'mnemonicIcon') {
                if (this.getMnemonicsFieldState() === 'overridden') {
                    this.#resetMnemonicFields();
                    restored = true;
                }
            } else if (this.getFieldState(fieldName) === 'overridden' && this.fragmentStore.resetFieldToParent(fieldName)) {
                restored = true;
                if (fieldName === 'variant') variantRestored = true;
            }
        }
        if (variantRestored) this.#applyVariantChange(previousVariant);
        if (restored) showToast('Section restored', 'positive');
        this.requestUpdate();
    }

    get #hasSettingsParent() {
        return this.effectiveIsVariation || this.inheritsSettingsFromBaseline;
    }

    /** Org and State compare with the parts of the parent title; every other name uses its field state. */
    #titlePartState(part) {
        const parentTitle = this.#parentTitle;
        if (!parentTitle) return 'no-parent';
        if ((this.fragment.title ?? '') === parentTitle) return 'inherited';
        const parentParts = parseFragmentTitle(parentTitle, this.#titleParts);
        return (part === 'org' ? this.titleOrg : this.titleState) !== parentParts[part] ? 'overridden' : 'inherited';
    }

    #sectionFieldState(name) {
        if (name === 'org' || name === 'state') return this.#titlePartState(name);
        return this.getFieldState(name);
    }

    /** The stored fields behind the names of a section; the title comes from the render site, never from a field name. */
    #sectionFields(title) {
        const names = (SECTION_FIELD_NAMES[title] ?? []).flatMap((name) => {
            if (name === 'mnemonicIcon') return MerchCardEditor.MNEMONIC_FIELDS;
            if (name === 'addonBackground') return [ADDON];
            if (name === 'customFields') return ['customFields', 'customFieldLabels'];
            if (name === 'org' || name === 'state') return ['title'];
            return [name];
        });
        return [...new Set(names)];
    }

    #fieldInherited(name) {
        if (name === 'org' || name === 'state') return this.#titlePartState(name) === 'inherited';
        if (name === 'mnemonicIcon') return this.getMnemonicsFieldState() === 'inherited';
        if (name === 'addonBackground') return this.#hasSettingsParent && !this.isAddonBgOverridden();
        if (MerchCardEditor.SETTINGS_FIELDS.includes(name)) return this.#hasSettingsParent && !this.isSettingOverridden(name);
        const state = this.getFieldState(name);
        return state !== 'overridden' && state !== 'no-parent';
    }

    #sectionHasInherited(title) {
        const names = (SECTION_FIELD_NAMES[title] ?? []).flatMap((name) =>
            name === 'customFields' ? [name, 'customFieldLabels'] : [name],
        );
        return names.some((name) => this.#fieldInherited(name));
    }

    isSectionReadOnly(title) {
        return (
            Boolean(SECTION_FIELD_NAMES[title]) &&
            !SECTIONS_WITHOUT_STATUS.has(title) &&
            !this.sectionEdits.has(title) &&
            this.#sectionHasInherited(title)
        );
    }

    #readOnlyValue(text) {
        return html`<div class="section-readonly-value">${text || '-'}</div>`;
    }

    /** The plain text of an inherited value while its section is read-only; null when the field stays editable. */
    #readOnly(title, inherited, text) {
        return inherited && this.isSectionReadOnly(title) ? this.#readOnlyValue(text) : null;
    }

    #isFieldReadOnly(title, name) {
        return this.#fieldInherited(name) && this.isSectionReadOnly(title);
    }

    #readOnlyField(title, name, text) {
        return this.#readOnly(title, this.#fieldInherited(name), text);
    }

    #readOnlyList(items) {
        if (!items.length) return this.#readOnlyValue('');
        return html`<div class="section-readonly-list">${items}</div>`;
    }

    #readOnlyIconRow(icon, name, description = '', className = '') {
        return html`<div class="section-readonly-row ${className}">
            <div class="section-readonly-icon">${this.#featureRowIcon(icon ?? '')}</div>
            <div class="section-readonly-row-text">
                <span class="section-readonly-value">${name || '-'}</span>
                ${description ? html`<span class="section-readonly-description">${description}</span>` : nothing}
            </div>
        </div>`;
    }

    #readOnlySwitch(label, checked) {
        return html`<sp-switch class="section-readonly-switch" disabled ?checked=${checked}>${label}</sp-switch>`;
    }

    get #mnemonicsReadOnlyTemplate() {
        return this.#readOnlyList(
            this.mnemonics
                .filter(({ icon }) => icon)
                .map(({ icon }) => this.#readOnlyIconRow(icon, this.#featureRowName(icon))),
        );
    }

    #sectionEditControlsTemplate(title) {
        if (!SECTION_FIELD_NAMES[title] || SECTIONS_WITHOUT_STATUS.has(title)) return nothing;
        if (this.sectionEdits.has(title)) {
            return html`<sp-button
                    class="section-cancel"
                    variant="secondary"
                    treatment="outline"
                    size="m"
                    @click=${() => this.#cancelSection(title)}
                    >Cancel</sp-button
                >
                <sp-button
                    class="section-save"
                    variant="primary"
                    treatment="fill"
                    size="m"
                    @click=${() => this.#saveSection(title)}
                    >Save</sp-button
                >`;
        }
        if (!this.#sectionHasInherited(title)) return nothing;
        return html`<sp-button
            class="section-edit"
            variant="secondary"
            treatment="outline"
            size="m"
            @click=${() => this.#editSection(title)}
        >
            <sp-icon-edit slot="icon"></sp-icon-edit>
            Edit
        </sp-button>`;
    }

    #editSection(title) {
        const fragment = this.fragment;
        const isBadge = title === BADGE_SECTION;
        const fields = new Map(
            this.#sectionFields(title)
                .filter((name) => name !== 'title' && !(isBadge && name === ADDON))
                .map((name) => [name, structuredClone(fragment.fields.find((field) => field.name === name) ?? null)]),
        );
        const snapshot = {
            fields,
            hasChanges: fragment.hasChanges,
            card: { fields: structuredClone(fragment.fields), title: fragment.title },
        };
        if (title === 'Card framework') snapshot.title = fragment.title;
        if (isBadge) snapshot.addonBackground = this.#getAddonBackground(this.getEffectiveSettingValue(ADDON));
        this.sectionEdits = new Map(this.sectionEdits).set(title, snapshot);
    }

    #closeSectionEdit(title) {
        const edits = new Map(this.sectionEdits);
        edits.delete(title);
        this.sectionEdits = edits;
    }

    /** Keeps the edits, which are already in the fragment; nothing is written to AEM. */
    #saveSection(title) {
        this.#closeSectionEdit(title);
    }

    #cancelSection(title) {
        const snapshot = this.sectionEdits.get(title);
        if (!snapshot) return;
        const fragment = this.fragmentStore.get();
        const previousVariant = this.getEffectiveFieldValue('variant');
        for (const [name, saved] of snapshot.fields) {
            const index = fragment.fields.findIndex((field) => field.name === name);
            if (saved && index >= 0) fragment.fields[index] = structuredClone(saved);
            else if (saved) fragment.fields.push(structuredClone(saved));
            else if (index >= 0) fragment.fields.splice(index, 1);
        }
        if ('title' in snapshot) {
            fragment.title = snapshot.title;
            this.#setTitleParts(snapshot.title ?? '');
        }
        if (snapshot.fields.has('variant') && this.getEffectiveFieldValue('variant') !== previousVariant) {
            this.#applyVariantChange(previousVariant);
        }
        // Only the background goes back: the addon text belongs to the Quantity selector/Addon section.
        if ('addonBackground' in snapshot) this.#setAddonBackground(snapshot.addonBackground);
        // Edits made outside this section while it was open must keep the card marked as changed.
        fragment.hasChanges = this.#matchesCardSnapshot(fragment, snapshot.card) ? snapshot.hasChanges : true;
        this.fragmentStore.set(fragment);
        this.#closeSectionEdit(title);
    }

    #matchesCardSnapshot(fragment, card) {
        if ((fragment.title ?? '') !== (card.title ?? '')) return false;
        const current = new Map(fragment.fields.map((field) => [field.name, field]));
        const saved = new Map(card.fields.map((field) => [field.name, field]));
        for (const name of new Set([...current.keys(), ...saved.keys()])) {
            if (!current.has(name) || !saved.has(name)) return false;
            if (!deepEquals(current.get(name), saved.get(name))) return false;
        }
        return true;
    }

    #sectionStatusTemplate(title) {
        if (!SECTION_FIELD_NAMES[title] || SECTIONS_WITHOUT_STATUS.has(title)) return nothing;
        const { state, count, source, layers } = this.sectionState(title);
        let text = '';
        if (state === 'inherited' && source === 'default fragment') {
            text = 'Inherited from default fragment';
        } else if (state === 'inherited' && layers.length) {
            const labels = layers.map((layer) => SOURCE_LABELS[layer]);
            const last = labels.pop();
            const names = labels.length ? `${labels.join(', ')} and ${last} baselines` : `${last} baseline`;
            text = `Inherited from ${names}`;
        } else if (state === 'partly overridden') {
            text = `${count.overridden} of ${count.total} fields overridden`;
        } else if (state === 'all overridden') {
            text = 'All fields overridden';
        }
        if (!text) return nothing;
        return html`<span
            class="section-badge ${state === 'inherited' ? 'section-badge--inherited' : 'section-badge--overridden'}"
            data-state=${state}
        >
            <sp-icon-link></sp-icon-link>
            <span class="section-badge-text">${text}</span>
        </span>`;
    }

    #sectionResetAllTemplate(title) {
        if (!SECTION_FIELD_NAMES[title] || SECTIONS_WITHOUT_STATUS.has(title)) return nothing;
        if (this.sectionEdits.has(title) || this.sectionState(title).count.overridden === 0) return nothing;
        return html`<sp-action-button
            quiet
            class="section-reset-all"
            aria-label="Reset all ${title}"
            @click=${() => this.resetSectionToParent(SECTION_FIELD_NAMES[title])}
        >
            <sp-icon-undo slot="icon"></sp-icon-undo>
            Reset all
        </sp-action-button>`;
    }

    #sectionTitleTemplate(title) {
        return html`
            <div class="section-header-row">
                <div class="section-title">${title}</div>
                <div class="section-header-actions">
                    ${this.#sectionResetAllTemplate(title)} ${this.#sectionEditControlsTemplate(title)}
                </div>
            </div>
            ${this.#sectionStatusTemplate(title)}
        `;
    }

    renderSectionStatusIndicator(fieldNames) {
        if (!this.effectiveIsVariation) return nothing;
        if (!this.isSectionOverridden(fieldNames)) return nothing;
        return this.#overrideStatus('-', () => this.resetSectionToParent(fieldNames));
    }

    getSettingsContextFragment() {
        if (!this.effectiveIsVariation || !this.localeDefaultFragment) {
            return this.fragment;
        }

        const settingsContextFragment = structuredClone(this.fragment);
        const inheritedVariant = this.localeDefaultFragment.getFieldValue('variant');
        const ownVariant = this.fragment.getFieldValue('variant');

        if ((ownVariant === undefined || ownVariant === null || ownVariant === '') && inheritedVariant) {
            const variantField = settingsContextFragment.fields.find((field) => field.name === 'variant');
            if (variantField) {
                variantField.values = [inheritedVariant];
            } else {
                settingsContextFragment.fields.push({
                    name: 'variant',
                    type: 'text',
                    multiple: false,
                    values: [inheritedVariant],
                });
            }
        }
        const variantField = settingsContextFragment.fields.find((field) => field.name === 'variant');
        if (variantField?.values?.length) {
            variantField.values = variantField.values.map(normalizeVariantName);
        }

        if (!(settingsContextFragment.tags || []).length && (this.localeDefaultFragment.tags || []).length) {
            settingsContextFragment.tags = structuredClone(this.localeDefaultFragment.tags);
        }

        if (!settingsContextFragment.locale) settingsContextFragment.locale = this.fragment.locale;
        if (!settingsContextFragment.country)
            settingsContextFragment.country = settingsContextFragment.locale?.split('_')[1] || '';

        return settingsContextFragment;
    }

    get globalSettingsDefaults() {
        if (!this.#cachedGlobalDefaults) {
            this.#cachedGlobalDefaults = getGlobalSettingsDefaults(
                this.getSettingsContextFragment(),
                Store.settings.rows.get(),
            );
        }
        return this.#cachedGlobalDefaults;
    }

    /** Global settings the baselines inherit: resolved without the card's own settings, which would otherwise win. */
    get #baselineGlobalSettings() {
        if (!this.#cachedBaselineGlobalSettings) {
            const context = this.getSettingsContextFragment();
            this.#cachedBaselineGlobalSettings = getGlobalSettingsDefaults(
                {
                    ...context,
                    locale: context.locale,
                    fields: context.fields.filter(({ name }) => !MerchCardEditor.SETTINGS_FIELDS.includes(name)),
                },
                Store.settings.rows.get(),
            );
        }
        return this.#cachedBaselineGlobalSettings;
    }

    /** A card with baselines inherits its settings from them, and the baselines inherit the global settings. */
    get inheritsSettingsFromBaseline() {
        return !this.effectiveIsVariation && Boolean(this.baselinesController.parent);
    }

    /** Value a card with baselines inherits for a setting: the baselines value, else the global setting. */
    baselineSettingValue(fieldName) {
        const values = this.baselinesController.parent?.getFieldValues(fieldName);
        return hasContent(values) ? values[0] : (this.#baselineGlobalSettings[fieldName] ?? '');
    }

    #isBaselineSettingValue(fieldName, value) {
        const baselineValue = this.baselineSettingValue(fieldName);
        if (TOGGLE_SETTINGS.has(fieldName)) return isToggleOn(value) === isToggleOn(baselineValue);
        if (fieldName === ADDON) return this.#addonText(value) === this.#addonText(baselineValue);
        if (fieldName === QUANTITY_MODEL) return isSameQuantitySelectValue(value, baselineValue);
        return `${value ?? ''}` === `${baselineValue ?? ''}`;
    }

    #addonText(value) {
        return this.isAddonWebComponent(value) ? this.getAddonElement(value).textContent : value;
    }

    getEffectiveSettingValue(fieldName) {
        const value = this.getEffectiveFieldValue(fieldName, 0);
        if (value === undefined || value === null || value === '') {
            return this.globalSettingsDefaults[fieldName] ?? '';
        }
        return value;
    }

    /**
     * Returns true when the card has an explicit setting value.
     * Empty values ([] or ['']) mean "inherit from global settings" — notably
     * ['false'] is a real override, not an inherit sentinel.
     */
    hasExplicitSettingOverride(fieldName) {
        const field = this.fragment.getField(fieldName);
        const values = field?.values || [];
        if (values.length === 0) return false;
        if (values.length === 1 && values[0] === '') return false;
        return true;
    }

    #baselineSetsSetting(fieldName) {
        return hasContent(this.baselinesController.parent?.getFieldValues(fieldName));
    }

    /**
     * For cards with baselines: true when the own value differs from the value inherited from the baselines.
     * For variations: true when the own value differs from the parent's.
     * For other top-level fragments: true when the card has an explicit value (overriding global settings).
     */
    isSettingOverridden(fieldName) {
        if (this.inheritsSettingsFromBaseline) {
            return (
                this.hasExplicitSettingOverride(fieldName) &&
                !this.#isBaselineSettingValue(fieldName, this.fragment.getFieldValue(fieldName, 0))
            );
        }
        if (this.effectiveIsVariation) {
            return this.getFieldState(fieldName) === 'overridden';
        }
        return this.hasExplicitSettingOverride(fieldName);
    }

    /**
     * The card has baselines and does not override the setting, so it takes the setting from the baselines.
     * A card that stores its own addon copy, e.g. to keep its own background, no longer follows the baseline addon text.
     */
    isSettingFromBaseline(fieldName) {
        if (fieldName === ADDON && this.hasExplicitSettingOverride(ADDON)) return false;
        return this.inheritsSettingsFromBaseline && !this.isSettingOverridden(fieldName);
    }

    /** Writes a settings toggle, clearing the card's value when it matches the value inherited from the baselines. */
    handleSettingToggle = (event) => {
        const fieldName = event.target.dataset.field;
        if (this.inheritsSettingsFromBaseline && this.#isBaselineSettingValue(fieldName, event.target.value)) {
            this.fragmentStore.updateField(fieldName, ['']);
            return;
        }
        this.#handleFragmentUpdate(event);
    };

    get isAnySettingOverridden() {
        return MerchCardEditor.SETTINGS_FIELDS.some((fieldName) => this.isSettingOverridden(fieldName));
    }

    isAddonWebComponent(html) {
        return !!html?.startsWith(`<${ADDON_TAG} `);
    }

    getAddonElement(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return doc.querySelector(ADDON_TAG);
    }

    #handleAddonChange = (event) => {
        const newValue = event.detail?.value;
        const currentValue = this.getEffectiveFieldValue(ADDON, 0);
        const parentValue = this.#settingParentValue(ADDON);
        let value;
        if (this.isAddonWebComponent(currentValue)) {
            const addonEl = this.getAddonElement(currentValue);
            addonEl.textContent = newValue;
            value = addonEl.outerHTML;
        } else if (newValue === parentValue) {
            value = '';
        } else {
            value = newValue;
        }
        this.fragmentStore.updateField(ADDON, [value]);
    };

    resetAddonSettingToDefault() {
        let restored = false;
        if (this.effectiveIsVariation || this.#baselineSetsSetting(ADDON)) {
            const ownHtml = this.fragment?.getFieldValue(ADDON, 0);
            const ownBackground = parseAddonBackground(ownHtml).background;
            const parentBackground = parseAddonBackground(this.#settingParentValue(ADDON)).background;
            restored = this.fragmentStore.resetFieldToParent(ADDON);
            if (restored && ownHtml && ownBackground !== parentBackground) this.#setAddonBackground(ownBackground);
        } else {
            const addonFragment = this.fragment?.getFieldValue(ADDON, 0);
            if (this.isAddonWebComponent(addonFragment)) {
                const addonSettings = this.#settingParentValue(ADDON);
                const addonEl = this.getAddonElement(addonFragment);
                addonEl.textContent = addonSettings;
                restored = this.fragmentStore.updateField(ADDON, [addonEl.outerHTML]) !== false;
            } else {
                restored = this.fragmentStore.updateField(ADDON, ['']) !== false;
            }
        }
        return restored;
    }

    /**
     * For variations: resets the field to the parent's value (inherit).
     * For top-level fragments: clears the field so the global setting applies.
     */
    resetSettingToDefault(fieldName, silent = false) {
        let restored = false;
        if (fieldName === ADDON) {
            restored = this.resetAddonSettingToDefault();
        } else if (this.effectiveIsVariation) {
            restored = this.fragmentStore.resetFieldToParent(fieldName);
        } else {
            restored = this.fragmentStore.updateField(fieldName, ['']) !== false;
        }
        if (!silent && restored) {
            showToast(`Setting restored to ${this.inheritsSettingsFromBaseline ? 'baseline' : 'default'}`, 'positive');
        }
        return restored;
    }

    /** Value a setting the card does not set takes: from the baselines, else the variation parent or the global setting. */
    #settingParentValue(fieldName) {
        if (this.inheritsSettingsFromBaseline) return this.baselineSettingValue(fieldName);
        if (!this.effectiveIsVariation) return this.globalSettingsDefaults[fieldName];
        const values = this.inheritanceParent?.getFieldValues(fieldName);
        return hasContent(values) ? values[0] : (this.#baselineGlobalSettings[fieldName] ?? '');
    }

    get #quantityParentHtml() {
        return this.#settingParentValue(QUANTITY_MODEL) || '';
    }

    resetQuantitySettingToDefault(fieldName) {
        if (this.effectiveIsVariation) {
            this.resetQuantityComponentToParent(fieldName);
        } else {
            const parentHtml = this.#quantityParentHtml;
            const parentValues = parseQuantitySelectValue(parentHtml);
            const currentValues = parseQuantitySelectValue(this.quantityValue);
            const html = createQuantitySelectValue({
                title: this.#getQuantitySelectValue(fieldName, 'title', parentValues, currentValues),
                min: this.#getQuantitySelectValue(fieldName, 'min', parentValues, currentValues),
                step: this.#getQuantitySelectValue(fieldName, 'step', parentValues, currentValues),
                defaultValue: this.#getQuantitySelectValue(fieldName, 'defaultValue', parentValues, currentValues),
            });
            this.fragmentStore.updateField(QUANTITY_MODEL, [isSameQuantitySelectValue(parentHtml, html) ? '' : html]);
        }
    }

    isQuantitySelectVariationOverridden() {
        return !!this.fragment?.getFieldValue(QUANTITY_MODEL, 0);
    }

    /** Plain text of the value a setting goes back to (the quantity selector as On/Off, its fields by their own value). */
    #settingInheritedText(fieldName) {
        if (fieldName === QUANTITY_MODEL) return inheritedText(Boolean(this.#quantityParentHtml));
        if (QUANTITY_FIELDS.includes(fieldName))
            return inheritedText(parseQuantitySelectValue(this.#quantityParentHtml)[fieldName]);
        const parentValue = this.#settingParentValue(fieldName);
        if (fieldName !== ADDON) return inheritedText(parentValue);
        const addonText = this.#addonText(parentValue);
        return addonText?.trim() === ADDON_OFF ? 'Off' : inheritedText(addonText);
    }

    restoreSettingsToDefault(clickHandler, fieldName) {
        const status = { prefix: this.#inheritedPrefix, text: this.#settingInheritedText(fieldName) };
        return html`${resetButton({
            ...status,
            className: 'setting-override-indicator',
            onReset: () => clickHandler(fieldName),
        })}
        ${inheritedValueLine(status)}`;
    }

    renderQuantitySelectOverrideIndicator() {
        if (this.isQuantitySelectVariationOverridden()) {
            return this.restoreSettingsToDefault(this.resetSettingToDefault, QUANTITY_MODEL);
        }
        return nothing;
    }

    renderQuantitySelectSettingOverrideIndicator(field) {
        const effectiveSettings = parseQuantitySelectValue(this.getEffectiveSettingValue(QUANTITY_MODEL));

        if (this.effectiveIsVariation) {
            const parentHtml = this.#quantityParentHtml;
            const variationHtml = this.fragment?.getFieldValue(QUANTITY_MODEL, 0) || '';
            const parent = parseQuantitySelectValue(parentHtml);
            const variation = parseQuantitySelectValue(variationHtml);

            if (!variationHtml || parent[field] === variation[field]) {
                return nothing;
            }
        } else if (effectiveSettings[field] === parseQuantitySelectValue(this.#quantityParentHtml)[field]) {
            return nothing;
        }

        return this.restoreSettingsToDefault(this.resetQuantitySettingToDefault, field);
    }

    isAddonSettingVisuallyOverridden() {
        const addonFragment = this.fragment?.getFieldValue(ADDON, 0);
        if (!addonFragment) return false;

        if (this.isAddonWebComponent(addonFragment)) {
            const addonEl = this.getAddonElement(addonFragment);
            const addonParent = this.#addonText(this.#settingParentValue(ADDON));
            return addonEl.textContent !== addonParent;
        }

        return true;
    }

    renderSettingOverrideIndicator(fieldName) {
        const overridden =
            (fieldName !== ADDON || this.isAddonSettingVisuallyOverridden()) && this.isSettingOverridden(fieldName);
        if (overridden) return this.restoreSettingsToDefault(this.resetSettingToDefault, fieldName);
        return nothing;
    }

    resetAllSettings() {
        let restoredAny = false;
        for (const fieldName of MerchCardEditor.SETTINGS_FIELDS) {
            if (!this.isSettingOverridden(fieldName)) continue;
            restoredAny = this.resetSettingToDefault(fieldName, true) || restoredAny;
        }
        if (restoredAny) {
            showToast('Settings restored to defaults', 'positive');
        }
    }

    #handleRestoreAllSettingsClick = (event) => {
        event.preventDefault();
        this.resetAllSettings();
    };

    get settingsRestoreAllTemplate() {
        if (!this.isAnySettingOverridden) return nothing;
        return html`
            <sp-link href="#" class="restore-all-link" @click=${this.#handleRestoreAllSettingsClick}>Restore all</sp-link>
        `;
    }

    getFormWithInheritance() {
        const allFieldNames = new Set();
        for (const fragment of [this.fragment, this.localeDefaultFragment, this.baselinesController.parent]) {
            fragment?.fields.forEach((f) => allFieldNames.add(f.name));
        }

        const form = {};
        allFieldNames.forEach((fieldName) => {
            const effectiveValues = this.getEffectiveFieldValues(fieldName);
            form[fieldName] = {
                name: fieldName,
                values: effectiveValues,
            };
        });

        return form;
    }

    connectedCallback() {
        super.connectedCallback();
        this.registerCommerceProviders();
        document.addEventListener(EVENT_COMMERCE_READY, this.#handleCommerceReady);
        Events.fragmentSaved.subscribe(this.#handleFragmentSaved);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        document.removeEventListener(EVENT_COMMERCE_READY, this.#handleCommerceReady);
        Events.fragmentSaved.unsubscribe(this.#handleFragmentSaved);
        this.lastMnemonicState = null;
    }

    // A sidebar Save persists the open sections, so their pre-Edit snapshots are stale and Cancel must not restore them.
    #handleFragmentSaved = (id) => {
        if (id === this.fragmentStore?.get()?.id) this.sectionEdits = new Map();
    };

    #handleCommerceReady = (event) => {
        this.registerCommerceProviders(event.detail);
    };

    registerCommerceProviders(service = document.querySelector('mas-commerce-service')) {
        if (!service?.providers) return;
        if (!service.providers.has(groupedPreviewLocaleProvider)) {
            service.providers.price(groupedPreviewLocaleProvider);
            service.providers.checkout(groupedPreviewLocaleProvider);
        }
        if (!service.providers.has(editorPromoCodeProvider)) {
            service.providers.price(editorPromoCodeProvider);
        }
        if (!service.providers.has(checkoutOptionsProvider)) {
            service.providers.checkout(checkoutOptionsProvider);
        }
    }

    refreshRenderedPrices() {
        document.querySelector('mas-commerce-service')?.refreshOffers?.();
        this.querySelectorAll('rte-field').forEach((field) => {
            field.shadowRoot?.querySelectorAll(INLINE_PRICE_SELECTOR).forEach((price) => {
                price.requestUpdate(true);
            });
        });
    }

    #cachedGlobalDefaults = null;
    #cachedBaselineGlobalSettings = null;
    #addedSectionsFragmentId;
    #seenSections = new Set();
    #removedSectionSnapshots = new Map();
    #shownSectionKey = null;

    supported(id) {
        return isSectionSupported(getOptionalSection(id), this.currentVariantMapping, this.#templateSection?.fields);
    }

    #readSectionValue(name) {
        if (name === 'addonBackground') return this.#getAddonBackground(this.getEffectiveFieldValue(ADDON, 0));
        if (name === ADDON) {
            const addon = this.getEffectiveSettingValue(ADDON);
            return this.isAddonWebComponent(addon) ? this.getAddonElement(addon).textContent : addon;
        }
        if (name === QUANTITY_MODEL) return this.getEffectiveSettingValue(QUANTITY_MODEL);
        return this.getEffectiveFieldValue(name, 0);
    }

    hasContent(id) {
        return sectionHasContent(getOptionalSection(id), (name) => this.#readSectionValue(name));
    }

    /** A section that has shown content stays shown for the session, so clearing its fields does not drop the card. */
    shown(id) {
        const supported = this.supported(id);
        const hasContent = this.hasContent(id);
        if (supported && hasContent) this.#seenSections.add(id);
        return isSectionShown(supported, hasContent, this.addedSections.has(id) || this.#seenSections.has(id));
    }

    get shownSectionIds() {
        return OPTIONAL_SECTIONS.filter((section) => this.shown(section.id)).map((section) => section.id);
    }

    get hiddenSupportedSections() {
        return OPTIONAL_SECTIONS.filter(
            (section) => this.supported(section.id) && (!this.shown(section.id) || this.#isRestorableOverride(section)),
        );
    }

    /** A variation stays shown after removal because it inherits the parent's content, yet its own values can still be restored. */
    #isRestorableOverride(section) {
        return (
            this.effectiveIsVariation &&
            this.hasRestorableSection(section.id) &&
            !hasStoredValues(section, (name) => this.#ownSectionValues(name))
        );
    }

    addSection(id) {
        // Claim the current fragment so a pending willUpdate does not mistake it for a fragment switch and drop the addition.
        this.#addedSectionsFragmentId = this.fragmentStore?.get()?.id;
        this.addedSections = new Set(this.addedSections).add(id);
    }

    removeSection(id) {
        this.#seenSections.delete(id);
        const sections = new Set(this.addedSections);
        sections.delete(id);
        this.addedSections = sections;
    }

    #clearSectionField(name) {
        if (name === 'addonBackground') {
            if (!this.#readSectionValue(name)) return;
            if (this.effectiveIsVariation) this.resetSettingToDefault(ADDON, true);
            else this.#setAddonBackground(undefined);
            return;
        }
        if (name === ADDON) {
            if (this.effectiveIsVariation) this.resetSettingToDefault(name, true);
            else this.fragmentStore.updateField(ADDON, [ADDON_OFF]);
            return;
        }
        if (name === QUANTITY_MODEL) {
            if (this.effectiveIsVariation) this.resetSettingToDefault(name, true);
            else this.fragmentStore.updateField(QUANTITY_MODEL, [QUANTITY_EMPTY]);
            return;
        }
        if (this.effectiveIsVariation) this.fragmentStore.resetFieldToParent(name);
        else this.fragmentStore.updateField(name, []);
    }

    /** Own stored values, never the parent's, so a regional variation restores its own overrides. */
    #ownSectionValues(name) {
        if (name === 'addonBackground') return [parseAddonBackground(this.fragment.getFieldValue(ADDON, 0)).background];
        return [...(this.fragment.getField(name)?.values ?? [])];
    }

    #snapshotSection(id) {
        if (!this.hasContent(id)) return;
        const section = getOptionalSection(id);
        const snapshot = new Map(section.fields.map((name) => [name, this.#ownSectionValues(name)]));
        // A top-level card can show a section from global settings alone; restoring its empty own values brings them back.
        // On a variation any stored value is an override that Remove resets to the parent, even one that turns a setting off.
        if (this.effectiveIsVariation && !hasStoredValues(section, (name) => snapshot.get(name))) return;
        this.#removedSectionSnapshots.set(id, snapshot);
    }

    hasRestorableSection(id) {
        return this.#removedSectionSnapshots.has(id);
    }

    restoreSection(id) {
        const snapshot = this.#removedSectionSnapshots.get(id);
        for (const [name, values] of snapshot) {
            if (name !== 'addonBackground') this.fragmentStore.updateField(name, values);
        }
        const background = snapshot.get('addonBackground')?.[0];
        if (background) this.#setAddonBackground(background);
        this.addSection(id);
    }

    #handleRestoreSection(event, id) {
        event.preventDefault();
        event.stopPropagation();
        this.restoreSection(id);
    }

    #handleRemoveSection(id) {
        this.#snapshotSection(id);
        for (const name of getOptionalSection(id).fields) {
            this.#clearSectionField(name);
        }
        this.removeSection(id);
    }

    #handleAddSection(event, id) {
        this.addSection(id);
        if (id === WHAT_IS_INCLUDED) this.#openWhatsIncludedPopup([{ icon: '', alt: '', link: '' }], 0);
    }

    #sectionHeaderTemplate(id, extra = nothing) {
        const { title } = getOptionalSection(id);
        return html`
            <div class="section-header-row">
                <div class="section-title">${title}</div>
                <div class="section-header-actions">
                    ${this.#sectionResetAllTemplate(title)} ${extra} ${this.#sectionEditControlsTemplate(title)}
                    <sp-action-button quiet size="m" aria-label="Remove ${title}" @click=${() => this.#handleRemoveSection(id)}>
                        <sp-icon-delete slot="icon"></sp-icon-delete>
                    </sp-action-button>
                </div>
            </div>
            ${this.#sectionStatusTemplate(title)}
        `;
    }

    get addSectionTemplate() {
        const hidden = this.hiddenSupportedSections;
        return html`
            <overlay-trigger class="add-section-trigger" placement="bottom">
                <sp-action-button slot="trigger" class="add-section-button" ?disabled=${hidden.length === 0}>
                    <sp-icon-add slot="icon"></sp-icon-add>
                    Add section
                </sp-action-button>
                <sp-popover slot="click-content">
                    <div class="add-section-list">
                        ${OPTIONAL_SECTIONS.filter((section) => this.supported(section.id)).map((section) => {
                            const onCard = this.shown(section.id);
                            const restorable = hidden.includes(section) && this.hasRestorableSection(section.id);
                            return html`
                                <div class="add-section-row" data-section="${section.id}">
                                    <sp-checkbox
                                        value="${section.id}"
                                        .checked=${onCard}
                                        ?disabled=${onCard}
                                        @change=${(e) => this.#handleAddSection(e, section.id)}
                                        >${section.title}</sp-checkbox
                                    >
                                    ${restorable
                                        ? html`<sp-link
                                              href="#"
                                              class="restore-section-link"
                                              @click=${(e) => this.#handleRestoreSection(e, section.id)}
                                              >Restore content</sp-link
                                          >`
                                        : nothing}
                                </div>
                            `;
                        })}
                    </div>
                </sp-popover>
            </overlay-trigger>
        `;
    }

    get #titleParts() {
        const variant = this.getEffectiveFieldValue('variant');
        return {
            template: VARIANTS.find(({ value }) => value === variant)?.label ?? '',
            product: this.fragment.getCurrentTagTitle(MAS_PRODUCT_CODE_PREFIX),
            customerSegment: this.fragment.getCurrentTagTitle('mas:customer_segment/'),
            planType: this.fragment.getCurrentTagTitle('mas:plan_type/'),
            surface: Store.surface(),
            isHeadless: HEADLESS_STYLE_CTA_VARIANTS.includes(variant),
            blockPage: this.titleBlockPage,
        };
    }

    get #fragmentTitle() {
        return buildFragmentTitle({ ...this.#titleParts, org: this.titleOrg, state: this.titleState });
    }

    #setTitleParts(title) {
        const { org, state, blockPage } = parseFragmentTitle(title, this.#titleParts);
        this.titleOrg = org;
        this.titleState = state;
        this.titleBlockPage = blockPage;
    }

    willUpdate(changedProperties) {
        this.#cachedGlobalDefaults = null;
        this.#cachedBaselineGlobalSettings = null;
        const fragmentId = this.fragmentStore?.get()?.id;
        if (fragmentId !== this.#addedSectionsFragmentId) {
            this.#addedSectionsFragmentId = fragmentId;
            this.addedSections = new Set();
            this.sectionEdits = new Map();
            this.#seenSections = new Set();
            this.#removedSectionSnapshots = new Map();
        }
        if (this.fragmentStore?.get()) {
            this.#syncGroupedPreviewLocale();
        }
        if (changedProperties.has('fragmentStore') && this.fragmentStore) {
            this.fieldsReady = false;
            this.imageUrlInvalid = false;
            this.backgroundsUrlInvalid = { desktop: false, tablet: false, mobile: false };
            this.imageDimensionsInvalid = false;
            this.backgroundsDimensionsInvalid = { desktop: false, tablet: false, mobile: false };
            this.reactiveController.updateStores([this.fragmentStore, Store.settings.rows, Store.search]);
            this.#updateCurrentVariantMapping();
            this.#updateAvailableSizes();
            this.#updateAvailableColors();
            this.#updateBackgroundColors();
            this.#ensureSettingsLoaded();
            this.#setTitleParts(this.fragment.title ?? '');
            this.titleOrgTouched = false;
        }
        if (changedProperties.has('localeDefaultFragment')) {
            this.fieldsReady = false;
            this.#updateCurrentVariantMapping();
            this.#updateAvailableColors();
            this.#updateBackgroundColors();
        }
    }

    #ensureSettingsLoaded() {
        if (this.effectiveIsVariation && !this.currentVariantMapping?.quantitySelect) return;
        const surface = Store.surface();
        if (surface) {
            Store.settings.ensureSurfaceLoaded(surface);
        }
    }

    firstUpdated() {}

    get whatsIncludedElement() {
        return new DOMParser()
            .parseFromString(this.getEffectiveFieldValue(WHAT_IS_INCLUDED, 0) || '', 'text/html')
            .querySelector('merch-whats-included');
    }

    get whatsIncludedDividerFromMarkup() {
        return parseWhatsIncludedDivider(this.getEffectiveFieldValue(WHAT_IS_INCLUDED, 0)).divider;
    }

    /** Without `<merch-whats-included>` markup the card can't hold a divider color, so it can't override the parent's. */
    get #isWhatsIncludedDividerOverridden() {
        return (
            Boolean(this.whatsIncludedElement) &&
            this.getComponentState(WHAT_IS_INCLUDED, parseWhatsIncludedDivider, 'divider') === 'overridden'
        );
    }

    /** The divider color lives on the `<merch-whats-included>` markup, so it can't be set or restored without it.
     *  Unlike other components, an empty divider is the "Default" picker option, so it still counts as from baseline. */
    renderWhatsIncludedDividerStatusIndicator(field = nothing) {
        const overridden =
            Boolean(this.whatsIncludedElement) &&
            this.getComponentState(WHAT_IS_INCLUDED, parseWhatsIncludedDivider, 'divider') === 'overridden';
        return this.#fieldStatus(
            overridden,
            () => inheritedText(this.#parentWhatsIncludedDivider),
            () => this.#restoreWhatsIncludedDivider(),
            field,
        );
    }

    /** Like breakpoints: from baseline only while the card stores no copy of What's included, so baseline edits reach it. */
    #isWhatsIncludedFromBaseline(state) {
        return (
            state === 'inherited' &&
            this.getFieldState(WHAT_IS_INCLUDED) === 'inherited' &&
            this.isInheritedFromBaseline(WHAT_IS_INCLUDED)
        );
    }

    get #parentWhatsIncludedDivider() {
        return parseWhatsIncludedDivider(this.inheritanceParent?.getFieldValue(WHAT_IS_INCLUDED, 0)).divider;
    }

    #restoreWhatsIncludedDivider() {
        if (!this.#persistWhatsIncludedDividerColor(this.#parentWhatsIncludedDivider)) return;
        this.#showRestoredToast(WHAT_IS_INCLUDED);
    }

    /**
     * Persists divider token on `<merch-whats-included whats-included-divider-color>` inside the whatsIncluded field HTML.
     * Returns false when there is no markup to carry the attribute (e.g. whatsIncluded explicitly cleared).
     */
    #persistWhatsIncludedDividerColor(token) {
        const wi = this.whatsIncludedElement;
        if (!wi) return false;

        const trimmed = token == null ? '' : String(token).trim();
        if (!trimmed || trimmed.toLowerCase() === 'default') {
            wi.removeAttribute('whats-included-divider-color');
        } else {
            wi.setAttribute('whats-included-divider-color', trimmed);
        }

        this.fragmentStore.updateField(WHAT_IS_INCLUDED, [wi.outerHTML]);
        return true;
    }

    getWhatsIncludedProps(el, fallback = true, htmlAlt = false) {
        const descParent = el.querySelector('[slot="description"]');
        const desc = descParent?.querySelector(':scope > span') ?? descParent ?? undefined;
        const descHtml = desc?.innerHTML?.trim() ?? '';
        const altWrapped = descHtml ? `<p>${descHtml}</p>` : '';
        const textAlt = desc?.textContent?.trim() ?? '';

        const variantValue = this.getEffectiveFieldValue('variant');
        const isMiniChart = variantValue === VARIANT_NAMES.MINI_COMPARE_CHART;
        const altForVariant = htmlAlt || isMiniChart ? altWrapped : textAlt;

        const iconEl = el.querySelector('merch-icon');
        if (iconEl) {
            const icon = iconEl.getAttribute('src') || '';
            const linkEl = el.querySelector('[slot="icon"] a');
            const link = linkEl?.getAttribute('href') || '';
            return { icon, alt: altForVariant, link };
        }
        const spIcon = el.querySelector('.sp-icon');
        if (spIcon && fallback) {
            const icon = spIcon.tagName.toLowerCase();
            return { icon, alt: altForVariant, link: '' };
        }
        const linkEl = el.querySelector('[slot="icon"] a');
        const link = linkEl?.getAttribute('href') || '';
        return { icon: '', alt: altForVariant, link };
    }

    /**
     * pro authors its "What's included" as a list of titled sections
     * (`<div class="section"><h4>icon + title</h4><ul><li>row</li></ul></div>`),
     * not as `<merch-whats-included>`. Each editor "bullet" maps to one section:
     * the icon is the section icon, and the rich-text Description holds the bold
     * title (first paragraph) followed by one paragraph per bullet row. Gated to
     * this variant so every other card keeps the shared merch-whats-included path.
     */
    get #isProWhatsIncluded() {
        return whatsIncludedGroup(this.getEffectiveFieldValue('variant')) === 'pro';
    }

    /** Mini compare chart keeps its items in the card's content list (`values`), not in the bullets. */
    get #isMiniCompareChartWhatsIncluded() {
        return whatsIncludedGroup(this.getEffectiveFieldValue('variant')) === 'mcc';
    }

    #parseWhatsIncluded(html, { htmlAlt = false } = {}) {
        const format = whatsIncludedFormat(html);
        if (format === 'unrecognized') return { label: '', values: [], bullets: [] };
        if (
            format === 'sections' ||
            (format === 'empty' && whatsIncludedGroup(this.getEffectiveFieldValue('variant')) === 'pro')
        ) {
            return parseProWhatsIncluded(html || '');
        }
        const element = new DOMParser().parseFromString(html || '', 'text/html').querySelector('merch-whats-included');
        const label = element?.querySelector('[slot="heading"]')?.textContent || '';
        const values = [];
        element?.querySelectorAll('[slot="content"] merch-mnemonic-list').forEach((listEl) => {
            values.push(this.getWhatsIncludedProps(listEl, true, htmlAlt));
        });

        const bullets = [];
        element?.querySelectorAll('[slot="contentBullets"] merch-mnemonic-list').forEach((listEl) => {
            const props = this.getWhatsIncludedProps(listEl, false, htmlAlt);
            if (props.icon) {
                bullets.push(props);
            } else {
                const icon = listEl.querySelector('.sp-icon')?.tagName.toLowerCase() || '';
                const desc = listEl.querySelector('[slot="description"] > span');
                const text = listEl.querySelector('[slot="description"]')?.textContent || '';
                let alt;
                if (htmlAlt) {
                    alt = desc?.innerHTML ? `<p>${desc.innerHTML}</p>` : '';
                } else if (desc?.innerHTML == text) {
                    alt = text;
                } else {
                    alt = desc?.innerHTML ? `<p>${desc.innerHTML}</p>` : '';
                }
                bullets.push({ icon, alt, link: '' });
            }
        });

        return {
            label,
            values,
            bullets,
        };
    }

    get whatsIncluded() {
        return this.#parseWhatsIncluded(this.getEffectiveFieldValue(WHAT_IS_INCLUDED, 0));
    }

    get parentWhatsIncluded() {
        if (this.getFieldState(WHAT_IS_INCLUDED) === 'no-parent') return { label: '', values: [], bullets: [] };
        return this.#parseWhatsIncluded(this.inheritanceParent.getFieldValue(WHAT_IS_INCLUDED, 0));
    }

    /**
     * What's included with a `fieldState` on each bullet/application compared with the parent's items.
     * Items are marked even when the parent list is empty, so the multifield never falls back to the section state.
     */
    get whatsIncludedItems() {
        const own = this.whatsIncluded;
        if (this.getFieldState(WHAT_IS_INCLUDED) === 'no-parent') return own;
        const parent = this.parentWhatsIncluded;
        const inheritedState = this.isInheritedFromBaseline(WHAT_IS_INCLUDED) ? BASELINE_FIELD_STATE : 'inherited';
        const withStates = (items, parentItems) => {
            const { matches } = matchParentItems(items, parentItems);
            return items.map((item, index) =>
                matches[index] < 0
                    ? {
                          ...item,
                          fieldState: 'overridden',
                          inheritedText: parentItemText(items, parentItems, index),
                          inheritedPrefix: this.#inheritedPrefix,
                      }
                    : { ...item, fieldState: inheritedState },
            );
        };
        return {
            ...own,
            values: withStates(own.values, parent.values),
            bullets: withStates(own.bullets, parent.bullets),
        };
    }

    getWhatsIncludedLabelState() {
        if (this.getFieldState(WHAT_IS_INCLUDED) === 'no-parent') return 'no-parent';
        return this.whatsIncluded.label === this.parentWhatsIncluded.label ? 'inherited' : 'overridden';
    }

    /**
     * Mini compare chart doesn't show the label, so the section restore covers it there.
     * Pro stores the label only alongside its sections, so with every section removed the label can't be restored on its own.
     */
    get #isWhatsIncludedLabelRestorable() {
        if (this.getWhatsIncludedLabelState() !== 'overridden') return false;
        if (this.getEffectiveFieldValue('variant') === VARIANT_NAMES.MINI_COMPARE_CHART) return false;
        return !this.#isProWhatsIncluded || this.whatsIncluded.bullets.length > 0;
    }

    renderWhatsIncludedLabelStatusIndicator(field = nothing, readOnly = null) {
        if (readOnly) return readOnly;
        return this.#fieldStatus(
            this.#isWhatsIncludedLabelRestorable,
            () => inheritedText(this.parentWhatsIncluded.label),
            () => this.#restoreWhatsIncludedPart({ label: this.parentWhatsIncluded.label }),
            field,
        );
    }

    #toMnemonics(valuesOf) {
        const [alts, links, texts, placements] = MerchCardEditor.MNEMONIC_FIELDS.slice(1).map(valuesOf);
        return valuesOf('mnemonicIcon').map((icon, index) => ({
            icon,
            alt: alts[index] ?? '',
            link: links[index] ?? '',
            mnemonicText: texts[index] ?? '',
            mnemonicPlacement: placements[index] || 'top',
        }));
    }

    get parentMnemonics() {
        const parent = this.mnemonicsParent;
        return parent ? this.#toMnemonics((fieldName) => parent.getFieldValues(fieldName)) : [];
    }

    get mnemonics() {
        if (!this.fragment) return [];
        const mnemonics = this.#toMnemonics((fieldName) => this.getEffectiveFieldValues(fieldName));
        const parentMnemonics = this.parentMnemonics;
        if (!parentMnemonics.length && this.getMnemonicsFieldState() === 'no-parent') return mnemonics;
        const inheritedState = this.mnemonicsFromBaseline ? BASELINE_FIELD_STATE : 'inherited';
        const { matches } = matchParentItems(mnemonics, parentMnemonics);
        return mnemonics.map((mnemonic, index) => {
            if (!mnemonic.icon) return mnemonic;
            if (matches[index] >= 0) return { ...mnemonic, fieldState: inheritedState };
            return {
                ...mnemonic,
                fieldState: 'overridden',
                inheritedText: parentItemText(mnemonics, parentMnemonics, index),
                inheritedPrefix: this.#inheritedPrefix,
            };
        });
    }

    get fragment() {
        return this.fragmentStore.get();
    }

    get quantityValue() {
        return this.fragmentQuantityValue || this.quantitySelectorValues || '';
    }

    get fragmentQuantityValue() {
        const value = this.getEffectiveFieldValue(QUANTITY_MODEL, 0) || '';
        if (value === QUANTITY_EMPTY) return '';
        return value;
    }

    #handleStaged() {
        const tags = this.fragment.getField('tags')?.values || [];
        const newTags = [...tags];
        const index = newTags.indexOf(STAGED.TAG);
        if (index !== -1) {
            newTags.splice(index, 1);
        } else {
            newTags.push(STAGED.TAG);
        }
        this.fragmentStore.updateField('tags', newTags);
    }

    #quantitySelectSettingsDefaultsMarkup() {
        const raw = this.globalSettingsDefaults[QUANTITY_MODEL];
        return raw === '' || raw == null ? QUANTITY_EMPTY : raw;
    }

    #handleQuantityFieldChange = (event) => {
        const html = event.detail?.value ?? event.currentTarget?.value;
        if (typeof html !== 'string') return;
        const clears = this.inheritsSettingsFromBaseline && this.#isBaselineSettingValue(QUANTITY_MODEL, html);
        this.fragmentStore.updateField(QUANTITY_MODEL, [clears ? '' : html]);
        this.quantitySelectorValues = html;
    };

    async updated(changedProperties) {
        super.updated(changedProperties);
        if (changedProperties.has('previewLocaleOverride')) {
            this.refreshRenderedPrices();
            this.dispatchEvent(
                new CustomEvent('preview-locale-change', {
                    bubbles: true,
                    composed: true,
                    detail: { value: this.previewLocaleOverride },
                }),
            );
        }
        this.ensurePromoCompatVersion();
        // Sections mount after the first toggleFields pass, so their unsupported field groups need hiding again.
        const shownSectionKey = this.fragment ? this.shownSectionIds.join() : null;
        const shownSectionsChanged = shownSectionKey !== this.#shownSectionKey;
        this.#shownSectionKey = shownSectionKey;
        if (!this.fieldsReady && this.fragment) {
            await this.updateComplete;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            this.toggleFields();
        } else if (shownSectionsChanged && this.fragment) {
            this.toggleFields();
        }
    }

    ensurePromoCompatVersion() {
        if (!this.fragment) return;
        const rawPromo = this.getEffectiveFieldValue('promoCode', 0);
        const hasPromoCode = String(rawPromo ?? '').trim() !== '';
        if (!hasPromoCode) return;

        const rawCompat = this.getEffectiveFieldValue('compatVersion', 0);
        const parsedCompat = Number(rawCompat);
        const currentCompat = Number.isFinite(parsedCompat) ? parsedCompat : 0;
        if (currentCompat < COMPAT_VERSION) {
            this.fragmentStore.updateField('compatVersion', [String(COMPAT_VERSION)]);
        }
    }

    async toggleFields() {
        if (!this.fragment) {
            return;
        }

        // Variations can inherit `variant` from their parent fragment.
        // Use the effective value so template field visibility remains accurate.
        const variantValue = this.getEffectiveFieldValue('variant');
        if (!variantValue) {
            this.fieldsReady = true;
            return;
        }
        await customElements.whenDefined('merch-card');
        this.#updateCurrentVariantMapping();
        const variant = this.currentVariantMapping;
        if (!variant) {
            this.fieldsReady = true;
            return;
        }

        this.querySelectorAll('sp-field-group.toggle').forEach((field) => {
            field.style.display = 'none';
        });
        Object.entries(variant).forEach(([key, value]) => {
            if (Array.isArray(value) && value.length === 0) return;
            const field = this.querySelector(`sp-field-group.toggle#${key}`);
            if (field) field.style.display = 'block';
        });

        if (variant.prices) {
            this.querySelector('sp-field-group.toggle#cancellationPolicy').style.display = 'block';
        }
        if (variant.borderColor) {
            const borderField = this.querySelector('sp-field-group.toggle#border-color');
            if (borderField) borderField.style.display = 'block';
        }
        if (variant.whatsIncludedDividerColor) {
            const dividerField = this.querySelector('sp-field-group.toggle#whats-included-divider-color');
            if (dividerField) dividerField.style.display = 'block';
        }
        // addonStyle (pro only) is derived from the addon field's HTML, not a
        // mapping key of its own, so it's never whitelisted by the loop above.
        if (variant.addon) {
            const addonStyleField = this.querySelector('sp-field-group.toggle#addonStyle');
            if (addonStyleField) addonStyleField.style.display = 'block';
        }
        this.#displayBadgeIconField(this.badgeText);

        if (variant.disabledAttributes && Array.isArray(variant.disabledAttributes)) {
            variant.disabledAttributes.forEach((attributeId) => {
                const field = this.querySelector(`sp-field-group#${attributeId}`);
                if (field) field.style.display = 'none';
            });
        }

        this.toggleSectionHeadings();
        this.fieldsReady = true;
    }

    toggleSectionHeadings() {
        Object.entries(this.constructor.SECTION_FIELDS).forEach(([sectionTitle, fieldIds]) => {
            const hasVisibleFields = fieldIds.some((fieldId) => {
                const field = this.querySelector(`#${fieldId}`);
                return field && field.style.display !== 'none';
            });

            const sectionHeadings = Array.from(this.querySelectorAll('.section-title'));
            const heading = sectionHeadings.find((h) => h.textContent.trim() === sectionTitle);

            if (heading) {
                heading.style.display = hasVisibleFields ? 'block' : 'none';
            }
        });

        for (const container of this.querySelectorAll('.editor-section[data-section]')) {
            const fieldIds = this.constructor.SECTION_FIELDS[container.dataset.section];
            if (!fieldIds) continue;
            const hasVisibleFields = fieldIds.some((fieldId) => {
                const field = container.querySelector(`#${fieldId}`);
                return field && field.style.display !== 'none';
            });
            container.style.display = hasVisibleFields ? '' : 'none';
        }
    }

    renderSkeleton() {
        return html`
            <style>
                .editor-skeleton {
                    padding: 24px;
                    display: flex;
                    flex-direction: column;
                    gap: 20px;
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
                .skeleton-section-title {
                    height: 20px;
                    width: 120px;
                }
                .skeleton-field {
                    height: 40px;
                    width: 100%;
                }
                .skeleton-field-short {
                    height: 40px;
                    width: 60%;
                }
            </style>
            <div class="editor-skeleton">
                <div class="skeleton-element skeleton-section-title"></div>
                <div class="skeleton-element skeleton-field"></div>
                <div class="skeleton-element skeleton-field-short"></div>
                <div class="skeleton-element skeleton-section-title"></div>
                <div class="skeleton-element skeleton-field"></div>
                <div class="skeleton-element skeleton-field"></div>
                <div class="skeleton-element skeleton-section-title"></div>
                <div class="skeleton-element skeleton-field-short"></div>
            </div>
        `;
    }

    get #templateSection() {
        return this.constructor.TEMPLATE_SECTIONS[normalizeVariantName(this.getEffectiveFieldValue('variant'))];
    }

    #claimed(field) {
        return !!this.#templateSection?.fields.includes(field);
    }

    #templateSectionTemplate(form) {
        const section = this.#templateSection;
        if (!section) return nothing;
        const renderers = {
            title: () => this.#renderTitleField(form, section.title),
            description: () => this.#renderDescriptionField(form, section.title),
            shortDescription: () => this.#renderShortDescriptionField(form, section.title),
            callout: () => this.#renderCalloutField(form, section.title),
            ctas: () => this.#renderCtasField(form, section.title),
        };
        return html`
            <div class="editor-section" data-section=${section.title}>
                ${this.#sectionTitleTemplate(section.title)} ${section.fields.map((field) => renderers[field]())}
            </div>
        `;
    }

    #renderShortDescriptionField(form, title) {
        const isFaq = this.getEffectiveFieldValue('variant') === VARIANT_NAMES.FAQ;
        return html`
            <sp-field-group class="toggle" id="shortDescription">
                <sp-field-label for="shortDescription">
                    ${this.currentVariantMapping?.shortDescription?.editorLabel ?? 'Pricing subtext'}
                </sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'shortDescription',
                    html`<rte-field
                        id="shortDescription"
                        ?styling=${!isFaq}
                        link
                        upt-link
                        list
                        ?mnemonic=${!isFaq}
                        ?icon=${!isFaq}
                        .formatMarks=${isFaq ? FAQ_ANSWER_FORMAT_MARKS : undefined}
                        data-field="shortDescription"
                        data-field-state="${this.getFieldState('shortDescription')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.shortDescription?.values[0] || ''}
                        default-link-style="secondary-link"
                        @change="${this.#handleFragmentUpdate}"
                    ></rte-field>`,
                    this.#readOnlyField(title, 'shortDescription', htmlToText(form.shortDescription?.values[0])),
                )}
            </sp-field-group>
        `;
    }

    #renderDescriptionField(form, title) {
        const variantValue = this.getEffectiveFieldValue('variant');
        const isFaq = variantValue === VARIANT_NAMES.FAQ;
        return html`
            <sp-field-group class="toggle" id="description">
                <sp-field-label for="description">
                    ${this.currentVariantMapping?.description?.editorLabel ?? 'Product description'}
                </sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'description',
                    html`<rte-field
                        id="description"
                        ?styling=${!isFaq}
                        ?countdown=${supportsCountdown(normalizeVariantName(variantValue))}
                        link
                        upt-link
                        list
                        ?mnemonic=${!isFaq}
                        ?divider=${!isFaq}
                        .formatMarks=${isFaq ? FAQ_ANSWER_FORMAT_MARKS : undefined}
                        .marks=${VARIANT_RTE_MARKS[this.fragment.variant]?.description?.marks}
                        data-field="description"
                        data-field-state="${this.getFieldState('description')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.description.values[0] || ''}
                        default-link-style="secondary-link"
                        @change="${this.#handleFragmentUpdate}"
                    ></rte-field>`,
                    this.#readOnlyField(title, 'description', htmlToText(form.description.values[0])),
                )}
            </sp-field-group>
        `;
    }

    #renderCtasField(form, title) {
        const variantValue = this.getEffectiveFieldValue('variant');
        const isHeadlessCta = HEADLESS_STYLE_CTA_VARIANTS.includes(variantValue);
        return html`
            <sp-field-group class="toggle" id="ctas">
                <sp-field-label for="ctas"> ${this.currentVariantMapping?.ctas?.editorLabel ?? 'Primary CTA'} </sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'ctas',
                    html`<rte-field
                        id="ctas"
                        link
                        divider="${this.fragment.variant === 'product' ? '' : nothing}"
                        .formatMarks=${isHeadlessCta ? [] : undefined}
                        data-field="ctas"
                        data-field-state="${this.getFieldState('ctas')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.ctas.values[0] || ''}
                        ?is-variation=${this.effectiveIsVariation}
                        .parentCtas=${this.parentCtas}
                        ?is-headless-cta=${isHeadlessCta}
                        default-link-style="${isHeadlessCta ? 'secondary-link' : 'primary-outline'}"
                        @change="${this.#handleFragmentUpdate}"
                    ></rte-field>`,
                    this.#readOnlyField(title, 'ctas', htmlToText(form.ctas.values[0])),
                )}
                ${this.renderCtaKeyWarning()} ${this.renderCtaModificationWarning()}
            </sp-field-group>
        `;
    }

    #renderCalloutField(form, title) {
        const isFaq = this.getEffectiveFieldValue('variant') === VARIANT_NAMES.FAQ;
        return html`
            <sp-field-group class="toggle" id="callout">
                <sp-field-label for="callout">
                    ${this.currentVariantMapping?.callout?.editorLabel ?? 'Callout text'}
                </sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'callout',
                    html`<rte-field
                        id="callout"
                        link
                        ?icon=${!isFaq}
                        ?list=${isFaq}
                        ?upt-link=${isFaq}
                        .formatMarks=${isFaq ? FAQ_ANSWER_FORMAT_MARKS : undefined}
                        data-field="callout"
                        data-field-state="${this.getFieldState('callout')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.callout?.values[0] || ''}
                        default-link-style="secondary-link"
                        @change="${this.#handleFragmentUpdate}"
                        ?readonly=${this.disabled}
                    ></rte-field>`,
                    this.#readOnlyField(title, 'callout', htmlToText(form.callout?.values[0])),
                )}
            </sp-field-group>
        `;
    }

    #renderTitleField(form, title) {
        return html`
            <sp-field-group class="toggle" id="title">
                <sp-field-label for="card-title">
                    ${this.currentVariantMapping?.title?.editorLabel ?? 'Card title'}
                </sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'cardTitle',
                    html`<rte-field
                        id="card-title"
                        inline
                        link
                        mnemonic
                        data-field="cardTitle"
                        data-field-state="${this.getFieldState('cardTitle')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.cardTitle.values[0] || ''}
                        @change="${this.#handleFragmentUpdate}"
                    ></rte-field>`,
                    this.#readOnlyField(title, 'cardTitle', htmlToText(form.cardTitle.values[0])),
                )}
            </sp-field-group>
        `;
    }

    #renderPromoTextField(form, title) {
        return html`
            <sp-field-group class="toggle" id="promoText">
                <sp-field-label for="promo-text">Promo text</sp-field-label>
                ${this.renderFieldStatusIndicator(
                    'promoText',
                    html`<rte-field
                        id="promo-text"
                        link
                        upt-link
                        multiline
                        data-field="promoText"
                        data-field-state="${this.getFieldState('promoText')}"
                        .osi=${form.osi.values[0]}
                        .value=${form.promoText?.values[0] || ''}
                        default-link-style="secondary-link"
                        @change="${this.#handleFragmentUpdate}"
                    ></rte-field>`,
                    this.#readOnlyField(title, 'promoText', htmlToText(form.promoText?.values[0])),
                )}
            </sp-field-group>
        `;
    }

    render() {
        if (!this.fragment) return nothing;
        if (this.fragment.model.path !== CARD_MODEL_PATH) return nothing;

        const form = this.getFormWithInheritance();
        const backgroundsUrls = parseBackgroundsUrls(form.backgrounds?.values?.[0] ?? '');
        const variantValue = this.getEffectiveFieldValue('variant');
        const whatsIncludedItems = this.whatsIncludedItems;
        const skeletonDisplay = this.fieldsReady ? 'none' : 'block';
        const formDisplay = this.fieldsReady ? 'block' : 'none';
        return html`
            <style>
                /* Override styling using Spectrum's --mod-* tokens */
                sp-textfield[data-field-state='overridden'] {
                    --mod-textfield-border-color: #c0c9ff;
                    --mod-textfield-background-color: #f7f8ff;
                    --mod-textfield-border-width: 2px;
                    --mod-textfield-corner-radius: 8px;
                }

                sp-field-group sp-picker[data-field-state='overridden'] {
                    --mod-picker-border-color-default: #c0c9ff;
                    --mod-picker-background-color-default: #f7f8ff;
                }

                sp-switch[data-field-state='overridden'][checked] {
                    --mod-switch-background-color-selected-default: var(--spectrum-blue-500);
                    --mod-switch-handle-border-color-selected-default: var(--spectrum-blue-500);
                }

                .section-title-status {
                    display: flex;
                    justify-content: space-between;
                }

                #fragment-enable-baselines-group {
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                    margin-bottom: 24px;
                    padding: 8px 16px;
                    border: 2px solid var(--spectrum-gray-200);
                    border-radius: 12px;
                }

                #fragment-enable-baselines-group.inheriting {
                    background: var(--spectrum-purple-100);
                    border-color: var(--spectrum-purple-400);
                }

                .baselines-header {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px 16px;
                }

                #fragment-baseline-inherits .derived-from-content {
                    cursor: default;
                }

                .section-staged-status {
                    display: flex;
                    align-items: center;
                }

                .section-staged-status mas-fragment-status {
                    position: relative;
                    top: -1px;
                }

                merch-card-editor {
                    --mod-fieldlabel-font-size: 14px;
                    --mod-fieldlabel-line-height: 18px;
                    --mod-fieldlabel-min-height: 32px;
                    --mod-fieldlabel-padding-block: 7px;
                }

                .section-title {
                    font-size: 18px;
                    line-height: 22px;
                    font-weight: 700;
                    margin-bottom: 8px;
                    color: var(--spectrum-gray-800);
                }

                .editor-section sp-field-group {
                    margin: 12px 0;
                }

                .editor-section sp-field-group sp-field-group {
                    margin: 0;
                }

                .section-description {
                    font-size: 13px;
                    color: var(--spectrum-gray-700);
                    margin-bottom: 24px;
                    line-height: 1.5;
                }

                .two-column-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 12px 20px;
                    margin: 12px 0;
                }

                .two-column-grid > sp-field-group {
                    margin: 0;
                }

                #fragment-title-group {
                    grid-column: 1 / -1;
                }

                .fragment-title-fields {
                    width: 100%;
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 20px;
                }

                .uppercase {
                    text-transform: uppercase;
                }

                .title-preview {
                    padding: 8px 12px;
                    border: 1px solid var(--spectrum-gray-200);
                    border-radius: 4px;
                    background: var(--spectrum-gray-50, #f8f8f8);
                    color: var(--spectrum-gray-500);
                    overflow-wrap: anywhere;
                }

                .title-preview-org {
                    font-weight: 700;
                    color: var(--spectrum-gray-800);
                }

                .title-preview-rest {
                    font-weight: 400;
                    color: var(--spectrum-gray-500);
                }

                .tags-spacing {
                    margin: 0;
                }

                .full-width {
                    width: 100%;
                }

                sp-field-group sp-textfield {
                    width: 100%;
                }

                sp-field-group sp-picker {
                    width: 100%;
                    --mod-picker-background-color-default: var(--spectrum-white);
                    --mod-picker-border-color-default: var(--spectrum-gray-300);
                    --mod-picker-border-width: 2px;
                    --mod-picker-border-radius: 8px;
                }

                #tags {
                    position: relative;
                    z-index: 1;
                }

                #whatsIncluded mas-multifield {
                    margin: 8px 16px 8px 0;
                }

                /* The field group wraps its column, so children size to their content unless held to its width. */
                #whatsIncluded > #whats-included-divider-color,
                #whatsIncluded > .feature-rows {
                    width: 100%;
                    box-sizing: border-box;
                }

                #whatsIncluded .whats-included-unrecognized pre {
                    white-space: pre-wrap;
                    word-break: break-all;
                    color: var(--spectrum-gray-700);
                }

                #whatsIncluded .feature-rows {
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                    margin: 8px 16px 8px 0;
                }

                #whatsIncluded .feature-row.dragging {
                    opacity: 0.5;
                }

                #whatsIncluded .feature-row.dragover {
                    border: 1px dashed #007bff;
                }

                #whatsIncluded .feature-row-empty {
                    color: var(--spectrum-gray-700, #505050);
                }

                .editor-section[data-section='Badge and card decoration'] badge-section {
                    display: block;
                    margin-top: 30px;
                }

                .menu-item-container {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    overflow: hidden;
                    min-width: 0;
                    width: 100%;
                }

                .color-swatch {
                    width: 16px;
                    height: 16px;
                    border: 1px solid var(--spectrum-gray-300);
                    border-radius: 3px;
                    flex-shrink: 0;
                }

                .color-name-text {
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    min-width: 0;
                }
                .editor-skeleton-wrapper {
                    display: var(--skeleton-display, none);
                }
                .editor-form-container {
                    display: var(--form-display, block);
                }
                #badge mas-mnemonic-field {
                    margin-right: 16px;
                }

                .section-header-row {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                }

                .section-header-row .section-title {
                    margin-bottom: 0;
                }

                .section-header-actions {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }

                .section-badge {
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                    height: 24px;
                    padding: 0 4px;
                    margin-top: 6px;
                    border-radius: 8px;
                    font-size: 12px;
                    font-weight: 500;
                    line-height: 16px;
                    width: fit-content;
                }

                .section-badge--inherited {
                    background: var(--spectrum-transparent-black-100);
                    color: var(--spectrum-gray-600);
                }

                .section-badge--overridden {
                    background: var(--spectrum-indigo-200);
                    color: var(--spectrum-blue-900);
                }

                .section-badge sp-icon-link {
                    width: 16px;
                    height: 16px;
                }

                .section-header-row > .section-reset-all {
                    margin-left: auto;
                }

                .section-reset-all {
                    color: var(--spectrum-gray-800);
                }

                .section-header-actions sp-button,
                .section-title-actions sp-button {
                    flex-shrink: 0;
                }

                .section-title-actions {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    margin-left: auto;
                }

                .add-section-trigger {
                    display: block;
                    width: 100%;
                }

                .add-section-button {
                    width: 100%;
                }

                #meta-data-body {
                    margin-top: 8px;
                }

                #meta-data-body[hidden],
                #meta-data-body > [hidden] {
                    display: none !important;
                }

                .add-section-list {
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                    padding: 8px 12px;
                    min-width: 280px;
                }

                .add-section-row sp-checkbox {
                    flex: 1;
                }

                .add-section-row {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 16px;
                    width: 100%;
                }

                .restore-all-link,
                .restore-section-link {
                    --mod-link-text-color-primary-default: var(--spectrum-accent-content-color-default);
                    --mod-link-text-color-primary-hover: var(--spectrum-accent-content-color-hover);
                    --mod-link-text-color-primary-active: var(--spectrum-accent-content-color-down);
                    --mod-link-text-color-primary-focus: var(--spectrum-accent-content-color-key-focus);
                }

                .setting-override-indicator:hover {
                    color: var(--spectrum-blue-800);
                }

                .settings-toggle-field {
                    display: block;
                }

                .settings-toggle-field--addon {
                    --spectrum-fieldgroup-margin: 0;
                }

                .settings-toggle-field .field-row {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    gap: 8px;
                }

                .settings-toggle-field .field-row sp-switch,
                .settings-toggle-field .field-row .setting-override-indicator {
                    flex: none;
                }

                .settings-toggle-field .field-row .field-status-indicator {
                    flex: 0 0 100%;
                    margin-top: 0;
                }

                .settings-toggle-field[data-field-state='overridden'] sp-switch[checked] {
                    --mod-switch-background-color-selected-default: var(
                        --spectrum-accent-background-color-default,
                        var(--spectrum-blue-500)
                    );
                    --mod-switch-background-color-selected-hover: var(
                        --spectrum-accent-background-color-hover,
                        var(--spectrum-blue-600)
                    );
                    --mod-switch-handle-border-color-selected-default: var(
                        --spectrum-accent-background-color-default,
                        var(--spectrum-blue-500)
                    );
                    --mod-switch-handle-border-color-selected-hover: var(
                        --spectrum-accent-background-color-hover,
                        var(--spectrum-blue-600)
                    );
                }

                .settings-toggle-field--addon sp-combobox {
                    width: 100%;
                    margin-block-end: 16px;
                    --mod-combobox-border-width: 2px;
                    --mod-combobox-border-color-default: var(--spectrum-gray-300);
                }

                .settings-toggle-field--addon[data-field-state='overridden'] sp-combobox {
                    --mod-combobox-border-color-default: var(--spectrum-blue-400);
                    --mod-combobox-background-color-default: var(--spectrum-blue-100);
                }

                .fragment-validation-banner {
                    display: flex;
                    gap: 8px;
                    align-items: flex-start;
                    padding: 12px;
                    margin-block-end: 16px;
                    border-radius: 4px;
                    border: 1px solid var(--merch-color-error, #d73220);
                    background-color: var(--spectrum-red-100, #ffebe7);
                    color: var(--merch-color-error, #d73220);
                }

                .fragment-validation-banner-body {
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                }

                .fragment-validation-banner-title {
                    font-weight: 700;
                }

                .fragment-validation-banner-property {
                    font-family: var(--spectrum-code-font-family, monospace);
                    font-weight: 700;
                }

                .fragment-validation-banner-icon {
                    flex-shrink: 0;
                    color: var(--merch-color-error, #d73220);
                }

                #backgrounds sp-field-label:not(:first-of-type) {
                    margin-top: 16px;
                }

                .editor-section {
                    border: 1px solid var(--spectrum-gray-300, #dadada);
                    border-radius: 12px;
                    padding: 20px;
                    background: var(--spectrum-white, #ffffff);
                    box-shadow: none;
                    box-sizing: border-box;
                }

                .editor-section:not(:last-child) {
                    margin-bottom: 20px;
                }

                .editor-section.editor-section--meta {
                    background: var(--spectrum-gray-50, #f8f8f8);
                }

                ${fieldStatusStyles} ${imageRowStyles}
            </style>
            <div class="editor-skeleton-wrapper" style="--skeleton-display: ${skeletonDisplay}">${this.renderSkeleton()}</div>
            <div class="editor-form-container" style="--form-display: ${formDisplay}">
                ${this.baselineInheritsTemplate} ${this.renderValidationBanner()} ${this.baselinesTemplate}
                <div class="editor-section" data-section="Card framework">
                    <div class="section-title-status">
                        <div class="section-title">Card framework</div>
                        ${this.#sectionResetAllTemplate('Card framework')}
                        <div class="section-title-actions">
                            <div class="section-staged-status">
                                <sp-switch
                                    id="fragment-staged"
                                    ?checked="${this.fragment.isStaged}"
                                    @click="${this.#handleStaged}"
                                    >Staged</sp-switch
                                >
                                <mas-fragment-status quiet variant=${this.fragment.status?.toLowerCase()}></mas-fragment-status>
                            </div>
                            ${this.#sectionEditControlsTemplate('Card framework')}
                        </div>
                    </div>
                    ${this.#sectionStatusTemplate('Card framework')}
                    <div class="two-column-grid">
                        <sp-field-group id="variant">
                            <sp-field-label for="card-variant" required>Template</sp-field-label>
                            ${this.renderFieldStatusIndicator(
                                'variant',
                                html`<variant-picker
                                    id="card-variant"
                                    data-field="variant"
                                    data-field-state="${this.getFieldState('variant')}"
                                    .value="${form.variant.values[0]}"
                                    .surface="${Store.surface()}"
                                    @change="${this.#handleVariantChange}"
                                ></variant-picker>`,
                                this.#readOnlyField(
                                    'Card framework',
                                    'variant',
                                    VARIANTS.find(({ value }) => value === normalizeVariantName(form.variant.values[0]))
                                        ?.label ?? form.variant.values[0],
                                ),
                            )}
                        </sp-field-group>
                        <sp-field-group class="toggle" id="size">
                            <sp-field-label for="card-size">Card Size</sp-field-label>
                            ${this.renderFieldStatusIndicator(
                                'size',
                                html`<sp-picker
                                    id="card-size"
                                    data-field="size"
                                    data-field-state="${this.getFieldState('size')}"
                                    value="${form.size.values[0] || 'Default'}"
                                    data-default-value="Default"
                                    @change="${this.#handleFragmentUpdate}"
                                >
                                    ${(this.availableSizes || []).map(
                                        (size) => html`
                                            <sp-menu-item value="${size}">${this.#formatName(size)}</sp-menu-item>
                                        `,
                                    )}
                                </sp-picker>`,
                                this.#readOnlyField(
                                    'Card framework',
                                    'size',
                                    this.#formatName(form.size.values[0] || 'Default'),
                                ),
                            )}
                        </sp-field-group>
                        ${this.fragmentTitleTemplate}
                    </div>
                </div>
                <div class="editor-section editor-section--meta" data-section="Meta data">
                    <div class="section-header-row">
                        <div class="section-title">Meta data</div>
                        ${this.#sectionResetAllTemplate('Meta data')}
                        <sp-action-button
                            quiet
                            class="meta-data-toggle"
                            aria-label=${this.metaCollapsed ? 'Expand Meta data' : 'Collapse Meta data'}
                            aria-expanded=${this.metaCollapsed ? 'false' : 'true'}
                            aria-controls="meta-data-body"
                            @click=${() => (this.metaCollapsed = !this.metaCollapsed)}
                        >
                            ${this.metaCollapsed
                                ? html`<sp-icon-chevron-down slot="icon"></sp-icon-chevron-down>`
                                : html`<sp-icon-chevron-up slot="icon"></sp-icon-chevron-up>`}
                        </sp-action-button>
                    </div>
                    ${this.#sectionStatusTemplate('Meta data')}
                    <div id="meta-data-body" class="meta-data-body" ?hidden=${this.metaCollapsed}>
                        ${PLANS_TEMPLATES.has(variantValue)
                            ? html`<sp-field-group class="toggle" id="cardName" ?hidden=${this.metaCollapsed}>
                                  <sp-field-label for="card-name">Deep linking name</sp-field-label>
                                  ${this.renderFieldStatusIndicator(
                                      'cardName',
                                      html`<sp-textfield
                                          placeholder="Enter card name"
                                          id="card-name"
                                          data-field="cardName"
                                          data-field-state="${this.getFieldState('cardName')}"
                                          value="${form.cardName.values[0]}"
                                          @input="${this.#handleFragmentUpdate}"
                                      ></sp-textfield>`,
                                  )}
                              </sp-field-group>`
                            : nothing}
                        <sp-field-group id="tags" ?hidden=${this.metaCollapsed}>
                            <sp-field-label for="tags-field">Tags</sp-field-label>
                            ${this.renderTagsStatusIndicator(
                                html`<aem-tag-picker-field
                                    id="tags-field"
                                    label="Tags"
                                    namespace="/content/cq:tags/mas"
                                    multiple
                                    class="tags-spacing"
                                    data-field-state="${this.getTagsFieldState()}"
                                    value="${(this.fragment.newTags || this.fragment.tags.map((tag) => tag.id)).join(',')}"
                                    .parentTags="${this.effectiveIsVariation
                                        ? this.localeDefaultFragment?.tags.map((t) => t.id) || []
                                        : []}"
                                    @change=${this.#handeTagsChange}
                                ></aem-tag-picker-field>`,
                            )}
                        </sp-field-group>
                        ${this.groupedVariationTagsTemplate} ${this.promoVariationGeoTagsTemplate}
                    </div>
                </div>
                ${this.#templateSectionTemplate(form)}
                <div class="editor-section" data-section="Card header">
                    ${this.#sectionTitleTemplate('Card header')}
                    ${this.#claimed('title') ? nothing : this.#renderTitleField(form, 'Card header')}
                    <sp-field-group class="toggle" id="mnemonics">
                        ${!this.#isFieldReadOnly('Card header', 'mnemonicIcon')
                            ? html`<mas-multifield
                                  id="mnemonics"
                                  button-label="Add visual"
                                  quiet-image-add
                                  data-field-state="${this.getMnemonicsFieldState()}"
                                  .value="${this.mnemonics}"
                                  @change="${this.#updateMnemonics}"
                                  @input="${this.#updateMnemonics}"
                                  @restore-field="${this.#restoreMnemonic}"
                              >
                                  <template>
                                      <mas-mnemonic-field></mas-mnemonic-field>
                                  </template>
                              </mas-multifield>`
                            : html`<sp-field-label>Icon</sp-field-label>${this.#mnemonicsReadOnlyTemplate}`}
                    </sp-field-group>
                </div>
                <div class="editor-section" data-section="Price and Promo">
                    ${this.#sectionTitleTemplate('Price and Promo')}
                    <sp-field-group>
                        <sp-field-label for="osi">OSI</sp-field-label>
                        ${this.renderFieldStatusIndicator(
                            'osi',
                            html`<osi-field
                                id="osi"
                                data-field="osi"
                                data-field-state="${this.getFieldState('osi')}"
                                .value=${form.osi.values[0]}
                                ?readonly=${this.isOsiReadOnly}
                                @input="${this.#handleFragmentUpdate}"
                                @change="${this.#handleOsiChange}"
                            ></osi-field>`,
                        )}
                    </sp-field-group>
                    <sp-field-group class="toggle" id="prices">
                        <sp-field-label for="prices">Product price</sp-field-label>
                        ${this.renderFieldStatusIndicator(
                            'prices',
                            html`<rte-field
                                id="prices"
                                styling
                                link
                                mnemonic
                                multiline
                                data-field="prices"
                                data-field-state="${this.getFieldState('prices')}"
                                .osi=${form.osi.values[0]}
                                .value=${form.prices.values[0] || ''}
                                default-link-style="primary-outline"
                                @change="${this.#handleFragmentUpdate}"
                            ></rte-field>`,
                        )}
                    </sp-field-group>
                    <sp-field-group id="planType" class="toggle">
                        <mas-plan-type-field
                            class="settings-toggle-field"
                            id="plan-type-field"
                            label="Show plan type"
                            tooltip=${PLAN_TYPE_TOOLTIP}
                            data-field="showPlanType"
                            data-field-state="${this.isSettingOverridden('showPlanType') ? 'overridden' : 'default'}"
                            .indicatorTemplate=${this.renderSettingOverrideIndicator('showPlanType')}
                            value="${this.getEffectiveSettingValue('showPlanType')}"
                            @input="${this.handleSettingToggle}"
                        ></mas-plan-type-field>
                    </sp-field-group>
                    <sp-field-group id="cancellationPolicy" class="toggle">
                        <mas-plan-type-field
                            class="settings-toggle-field"
                            id="cancellation-policy-field"
                            label="Show cancellation policy"
                            data-field="showCancellationPolicy"
                            data-field-state="${this.isSettingOverridden('showCancellationPolicy') ? 'overridden' : 'default'}"
                            .indicatorTemplate=${this.renderSettingOverrideIndicator('showCancellationPolicy')}
                            value="${this.getEffectiveSettingValue('showCancellationPolicy')}"
                            @input="${this.handleSettingToggle}"
                        ></mas-plan-type-field>
                    </sp-field-group>
                    ${this.#claimed('shortDescription') ? nothing : this.#renderShortDescriptionField(form, 'Price and Promo')}
                    <sp-field-group id="promoCode">
                        <sp-field-label for="promo-code">Promo code</sp-field-label>
                        ${this.renderFieldStatusIndicator(
                            'promoCode',
                            html`<sp-textfield
                                placeholder="Enter promo code"
                                id="promo-code"
                                data-field="promoCode"
                                data-field-state="${this.getFieldState('promoCode')}"
                                value="${form.promoCode?.values[0]}"
                                @input="${this.#handleFragmentUpdate}"
                                ?disabled=${this.disabled}
                            ></sp-textfield>`,
                        )}
                    </sp-field-group>
                    ${this.#renderPromoTextField(form, 'Price and Promo')}
                    <sp-field-group id="perUnitLabel" class="toggle">
                        <sp-divider></sp-divider>
                        <sp-field-label for="per-unit-label">Per Unit Label</sp-field-label>
                        ${this.renderFieldStatusIndicator(
                            'perUnitLabel',
                            html`<sp-textfield
                                id="per-unit-label"
                                placeholder="Enter per unit label"
                                data-field="perUnitLabel"
                                data-field-state="${this.getFieldState('perUnitLabel')}"
                                class="full-width"
                                value="${this.#getPerUnitDisplayValue(form.perUnitLabel?.values[0])}"
                                @input="${this.#handlePerUnitLabelUpdate}"
                            ></sp-textfield>`,
                        )}
                    </sp-field-group>
                </div>
                <div class="editor-section" data-section="Product description">
                    ${this.#sectionTitleTemplate('Product description')}
                    ${this.#claimed('description') ? nothing : this.#renderDescriptionField(form, 'Product description')}
                    <sp-field-group class="toggle" id="subtitle">
                        <sp-field-label for="card-subtitle">Subtitle</sp-field-label>
                        ${this.renderFieldStatusIndicator(
                            'subtitle',
                            html`<sp-textfield
                                placeholder="Enter card subtitle"
                                id="card-subtitle"
                                data-field="subtitle"
                                data-field-state="${this.getFieldState('subtitle')}"
                                value="${form.subtitle.values[0]}"
                                @input="${this.#handleFragmentUpdate}"
                            ></sp-textfield>`,
                            this.#readOnlyField('Product description', 'subtitle', form.subtitle.values[0]),
                        )}
                    </sp-field-group>
                </div>
                <div class="editor-section" data-section="Call to action">
                    ${this.#sectionTitleTemplate('Call to action')}
                    ${this.#claimed('ctas') ? nothing : this.#renderCtasField(form, 'Call to action')}
                    <sp-field-group id="secureLabel" class="toggle">
                        ${!this.#isFieldReadOnly('Call to action', 'showSecureLabel')
                            ? html`<secure-text-field
                                  class="settings-toggle-field"
                                  id="secure-text-field"
                                  label="Secure transaction"
                                  data-field="showSecureLabel"
                                  data-field-state="${this.isSettingOverridden('showSecureLabel') ? 'overridden' : 'default'}"
                                  .indicatorTemplate=${this.renderSettingOverrideIndicator('showSecureLabel')}
                                  value="${this.getEffectiveSettingValue('showSecureLabel')}"
                                  @input="${this.handleSettingToggle}"
                              ></secure-text-field>`
                            : this.#readOnlySwitch(
                                  'Secure transaction',
                                  isToggleOn(this.getEffectiveSettingValue('showSecureLabel')),
                              )}
                    </sp-field-group>
                </div>
                <div class="editor-section" data-section="Visuals">
                    ${this.#sectionTitleTemplate('Visuals')}
                    ${this.currentVariantMapping?.backgrounds
                        ? html`
                              <sp-field-group class="toggle" id="backgrounds">
                                  <sp-field-label for="background-desktop">Background Desktop</sp-field-label>
                                  ${this.renderBackgroundStatusIndicator(
                                      'desktop',
                                      html`<sp-textfield
                                          placeholder="Enter an *.aem.page background desktop URL"
                                          id="background-desktop"
                                          data-field="backgrounds"
                                          data-field-state="${this.#getBackgroundBreakpointState('desktop')}"
                                          ?invalid="${this.backgroundsUrlInvalid.desktop ||
                                          this.backgroundsDimensionsInvalid.desktop}"
                                          value="${backgroundsUrls.desktop}"
                                          @change="${(e) => this.#handleBackgroundsPartUpdate('desktop', e)}"
                                      >
                                          ${this.backgroundsUrlInvalid.desktop
                                              ? html`<sp-help-text slot="negative-help-text"
                                                    >Enter a valid *.aem.page background desktop URL.</sp-help-text
                                                >`
                                              : this.backgroundsDimensionsInvalid.desktop
                                                ? html`<sp-help-text slot="negative-help-text"
                                                      >The background image dimensions could not be resolved.</sp-help-text
                                                  >`
                                                : nothing}
                                      </sp-textfield>`,
                                      this.#readOnly(
                                          'Visuals',
                                          !['overridden', 'no-parent'].includes(this.#getBackgroundBreakpointState('desktop')),
                                          backgroundsUrls.desktop,
                                      ),
                                  )}

                                  <sp-field-label for="background-tablet">Background Tablet</sp-field-label>
                                  ${this.renderBackgroundStatusIndicator(
                                      'tablet',
                                      html`<sp-textfield
                                          placeholder="Enter an *.aem.page background tablet URL"
                                          id="background-tablet"
                                          data-field="backgrounds"
                                          data-field-state="${this.#getBackgroundBreakpointState('tablet')}"
                                          ?invalid="${this.backgroundsUrlInvalid.tablet ||
                                          this.backgroundsDimensionsInvalid.tablet}"
                                          value="${backgroundsUrls.tablet}"
                                          @change="${(e) => this.#handleBackgroundsPartUpdate('tablet', e)}"
                                      >
                                          ${this.backgroundsUrlInvalid.tablet
                                              ? html`<sp-help-text slot="negative-help-text"
                                                    >Enter a valid *.aem.page background tablet URL.</sp-help-text
                                                >`
                                              : this.backgroundsDimensionsInvalid.tablet
                                                ? html`<sp-help-text slot="negative-help-text"
                                                      >The background image dimensions could not be resolved.</sp-help-text
                                                  >`
                                                : nothing}
                                      </sp-textfield>`,
                                      this.#readOnly(
                                          'Visuals',
                                          !['overridden', 'no-parent'].includes(this.#getBackgroundBreakpointState('tablet')),
                                          backgroundsUrls.tablet,
                                      ),
                                  )}

                                  <sp-field-label for="background-mobile">Background Mobile</sp-field-label>
                                  ${this.renderBackgroundStatusIndicator(
                                      'mobile',
                                      html`<sp-textfield
                                          placeholder="Enter an *.aem.page background mobile URL"
                                          id="background-mobile"
                                          data-field="backgrounds"
                                          data-field-state="${this.#getBackgroundBreakpointState('mobile')}"
                                          ?invalid="${this.backgroundsUrlInvalid.mobile ||
                                          this.backgroundsDimensionsInvalid.mobile}"
                                          value="${backgroundsUrls.mobile}"
                                          @change="${(e) => this.#handleBackgroundsPartUpdate('mobile', e)}"
                                      >
                                          ${this.backgroundsUrlInvalid.mobile
                                              ? html`<sp-help-text slot="negative-help-text"
                                                    >Enter a valid *.aem.page background mobile URL.</sp-help-text
                                                >`
                                              : this.backgroundsDimensionsInvalid.mobile
                                                ? html`<sp-help-text slot="negative-help-text"
                                                      >The background image dimensions could not be resolved.</sp-help-text
                                                  >`
                                                : nothing}
                                      </sp-textfield>`,
                                      this.#readOnly(
                                          'Visuals',
                                          !['overridden', 'no-parent'].includes(this.#getBackgroundBreakpointState('mobile')),
                                          backgroundsUrls.mobile,
                                      ),
                                  )}
                              </sp-field-group>
                          `
                        : nothing}
                    ${this.currentVariantMapping?.image
                        ? html`
                              <sp-field-group class="toggle" id="image">
                                  <sp-field-label for="image-url">Image</sp-field-label>
                                  ${this.renderFieldStatusIndicator(
                                      'image',
                                      html`<sp-textfield
                                          placeholder="Enter an *.aem.page image URL"
                                          id="image-url"
                                          data-field="image"
                                          data-field-state="${this.getFieldState('image')}"
                                          ?invalid="${this.imageUrlInvalid || this.imageDimensionsInvalid}"
                                          value="${extractImageUrl(form.image?.values?.[0] ?? '')}"
                                          @change="${this.#handleImageUpdate}"
                                      >
                                          ${this.imageUrlInvalid
                                              ? html`<sp-help-text slot="negative-help-text"
                                                    >Enter a valid *.aem.page image URL.</sp-help-text
                                                >`
                                              : this.imageDimensionsInvalid
                                                ? html`<sp-help-text slot="negative-help-text"
                                                      >The image dimensions could not be resolved.</sp-help-text
                                                  >`
                                                : nothing}
                                      </sp-textfield>`,
                                      this.#readOnlyField('Visuals', 'image', extractImageUrl(form.image?.values?.[0] ?? '')),
                                  )}
                              </sp-field-group>
                          `
                        : nothing}
                </div>
                <div class="editor-section" data-section="Footer rows">
                    <sp-field-group class="toggle" id="footerRows">
                        ${this.#sectionTitleTemplate('Footer rows')}
                        ${this.renderFieldStatusIndicator(
                            'footerRows',
                            html`<mas-multifield
                                button-label="Add application"
                                data-field-state="${this.getFieldState('footerRows')}"
                                .value="${this.footerRows}"
                                @change="${this.#updateFooterRows}"
                                @input="${this.#updateFooterRows}"
                            >
                                <template>
                                    <mas-included-field></mas-included-field>
                                </template>
                            </mas-multifield>`,
                            this.#isFieldReadOnly('Footer rows', 'footerRows')
                                ? this.#readOnlyList(this.footerRows.map(({ icon, alt }) => this.#readOnlyIconRow(icon, alt)))
                                : null,
                        )}
                    </sp-field-group>
                </div>
                <div class="editor-section" data-section="Custom fields">
                    ${this.#sectionTitleTemplate('Custom fields')}
                    <sp-field-group class="toggle" id="customFields">
                        ${this.renderFieldStatusIndicator(
                            'customFields',
                            html`<mas-multifield
                                button-label="Add field"
                                dispatch-on-add
                                data-field-state="${this.getFieldState('customFields')}"
                                .value="${this.customFieldValues}"
                                .osi="${this.getEffectiveFieldValue('osi', 0) || ''}"
                                .addAllowed="${!this.isPromoVariation && !this.isGroupedVariation}"
                                @change="${this.#updateCustomFields}"
                                @input="${this.#updateCustomFields}"
                            >
                                <template>
                                    <mas-rte-field-item></mas-rte-field-item>
                                </template>
                            </mas-multifield>`,
                            this.#isFieldReadOnly('Custom fields', 'customFields')
                                ? this.#readOnlyList(
                                      this.customFieldValues.map(
                                          ({ label, value }) =>
                                              html`<div class="section-readonly-value">
                                                  ${label ? `${label}: ` : ''}${htmlToText(value) || '-'}
                                              </div>`,
                                      ),
                                  )
                                : null,
                        )}
                    </sp-field-group>
                </div>
                ${this.shown('callout')
                    ? html`
                          <div class="editor-section" data-section="Callout text">
                              ${this.#sectionHeaderTemplate('callout')} ${this.#renderCalloutField(form, CALLOUT_SECTION)}
                          </div>
                      `
                    : nothing}
                ${this.shown('badge')
                    ? html`
                          <div class="editor-section" data-section="Badge and card decoration">
                              ${this.#sectionHeaderTemplate('badge')}
                              <sp-field-group class="toggle" id="backgroundImage">
                                  <sp-field-label for="background-image">Card image URL</sp-field-label>
                                  ${this.renderFieldStatusIndicator(
                                      'backgroundImage',
                                      html`<sp-textfield
                                          placeholder="Enter background image URL"
                                          id="background-image"
                                          data-field="backgroundImage"
                                          data-field-state="${this.getFieldState('backgroundImage')}"
                                          value="${form.backgroundImage.values[0]}"
                                          @input="${this.#handleFragmentUpdate}"
                                      ></sp-textfield>`,
                                      this.#readOnlyField(BADGE_SECTION, 'backgroundImage', form.backgroundImage.values[0]),
                                  )}
                              </sp-field-group>
                              <sp-field-group class="toggle" id="backgroundImageAltText">
                                  <sp-field-label for="background-image-alt-text">Card image alt text</sp-field-label>
                                  ${this.renderFieldStatusIndicator(
                                      'backgroundImageAltText',
                                      html`<sp-textfield
                                          placeholder="Enter background image Alt Text"
                                          id="background-image-alt-text"
                                          data-field="backgroundImageAltText"
                                          data-field-state="${this.getFieldState('backgroundImageAltText')}"
                                          value="${form.backgroundImageAltText.values[0]}"
                                          @input="${this.#handleFragmentUpdate}"
                                      ></sp-textfield>`,
                                      this.#readOnlyField(
                                          BADGE_SECTION,
                                          'backgroundImageAltText',
                                          form.backgroundImageAltText.values[0],
                                      ),
                                  )}
                              </sp-field-group>
                              <div class="two-column-grid">
                                  ${this.#backgroundColorSelection(
                                      this.availableBackgroundColors,
                                      form.backgroundColor?.values[0],
                                      'backgroundColor',
                                  )}
                                  ${this.#renderColorPicker(
                                      'border-color',
                                      'Card border color',
                                      this.availableBorderColors,
                                      form.borderColor?.values[0],
                                      'borderColor',
                                      undefined,
                                      this.#isBorderColorDisabledByTheme(form),
                                      BADGE_SECTION,
                                  )}
                              </div>
                              ${this.badgeSectionTemplate(form)}
                              ${variantValue === VARIANT_NAMES.PRO
                                  ? this.#renderAddonStylePicker()
                                  : this.#renderAddonBackgroundPicker(form)}
                          </div>
                      `
                    : nothing}
                ${this.shown('whatsIncluded')
                    ? html`
                          <div class="editor-section" data-section="What's included">
                              ${this.#sectionHeaderTemplate('whatsIncluded')}
                              <sp-field-group class="toggle" id="whatsIncluded">
                                  ${this.#whatsIncludedUnrecognized
                                      ? html`<div class="whats-included-unrecognized">
                                            <p>This What's included content can't be edited here. It is kept as is.</p>
                                            <pre>${this.getEffectiveFieldValue(WHAT_IS_INCLUDED, 0)}</pre>
                                        </div>`
                                      : html`${this.#isMiniCompareChartWhatsIncluded
                                            ? this.#whatsIncludedDividerTemplate
                                            : html`<sp-field-label for="whatsIncludedLabel">Section title</sp-field-label>
                                                  ${this.renderWhatsIncludedLabelStatusIndicator(
                                                      this.#renderWhatsIncludedLabel(),
                                                      this.#readOnly(
                                                          WHATS_INCLUDED_SECTION,
                                                          !['overridden', 'no-parent'].includes(
                                                              this.getWhatsIncludedLabelState(),
                                                          ),
                                                          htmlToText(this.whatsIncluded.label),
                                                      ),
                                                  )}`}
                                        ${this.#featureRowsTemplate}`}
                                  <mas-whats-included-modal
                                      .open=${this.whatsIncludedPopup.open}
                                      .tab=${this.whatsIncludedPopup.tab}
                                      .logo=${this.whatsIncludedPopup.logo}
                                      .logoIndex=${this.whatsIncludedPopup.logoIndex}
                                      .showLogoTab=${!this.#isProWhatsIncluded && !this.#isMiniCompareChartWhatsIncluded}
                                      .showSectionTitle=${!this.#isMiniCompareChartWhatsIncluded}
                                      .combinedIcons=${this.#isMiniCompareChartWhatsIncluded}
                                      .label=${this.whatsIncluded.label}
                                      .items=${this.whatsIncludedPopup.items}
                                      .focusIndex=${this.whatsIncludedPopup.focusIndex}
                                      .richLabel=${this.#whatsIncludedLabelIsRich}
                                      .variant=${this.getEffectiveFieldValue('variant')}
                                      @save=${this.#handleWhatsIncludedSave}
                                      @modal-close=${this.#closeWhatsIncludedPopup}
                                  ></mas-whats-included-modal>
                              </sp-field-group>
                              ${this.#isMiniCompareChartWhatsIncluded || this.#whatsIncludedUnrecognized
                                  ? nothing
                                  : html`<sp-field-group class="toggle" id="whatsIncludedIconPicker">
                                        ${this.#whatsIncludedDividerTemplate}
                                        ${this.#isFieldReadOnly(WHATS_INCLUDED_SECTION, WHAT_IS_INCLUDED)
                                            ? this.#readOnlyList(
                                                  whatsIncludedItems.values.map(({ icon = '', alt = '' }) =>
                                                      this.#readOnlyIconRow(icon, this.#logoRowName(icon), alt),
                                                  ),
                                              )
                                            : html`<mas-multifield
                                                  button-label="Add application"
                                                  data-field-state="${this.getFieldState('whatsIncluded')}"
                                                  .value="${whatsIncludedItems.values}"
                                                  @change="${(e) => this.#updateWhatsIncluded(e, false)}"
                                                  @input="${(e) => this.#updateWhatsIncluded(e, false)}"
                                                  @restore-field="${(e) => this.#restoreWhatsIncludedItem(e, 'values')}"
                                              >
                                                  <template>
                                                      <mas-icon-picker-field></mas-icon-picker-field>
                                                  </template>
                                              </mas-multifield>`}
                                    </sp-field-group>`}
                          </div>
                      `
                    : nothing}
                ${this.shown('quantityAddon')
                    ? html`
                          <div class="editor-section" data-section="Quantity selector/Addon">
                              ${this.#sectionHeaderTemplate('quantityAddon', this.settingsRestoreAllTemplate)}
                              <sp-field-group id="quantitySelect" class="toggle">
                                  ${this.#isFieldReadOnly(ADDON_SECTION, 'quantitySelect')
                                      ? this.#readOnlySwitch(
                                            'Show quantity selector',
                                            Boolean(this.getEffectiveSettingValue(QUANTITY_MODEL)),
                                        )
                                      : html`<quantity-select-settings-field
                                            class="settings-toggle-field"
                                            id="quantity-select-settings-field"
                                            label="Show quantity selector"
                                            data-field="quantitySelect"
                                            .splitTitle=${normalizeVariantName(this.fragment.variant) === VARIANT_NAMES.PRO}
                                            data-field-state="${this.isQuantitySelectVariationOverridden()
                                                ? 'overridden'
                                                : 'default'}"
                                            .indicatorTemplate=${this.effectiveIsVariation
                                                ? this.renderQuantitySelectOverrideIndicator()
                                                : this.renderSettingOverrideIndicator('quantitySelect')}
                                            .fieldIndicatorTemplate=${this.renderQuantitySelectSettingOverrideIndicator}
                                            value="${this.getEffectiveSettingValue(QUANTITY_MODEL)}"
                                            settingsDefaults="${this.#quantitySelectSettingsDefaultsMarkup()}"
                                            .handleQuantityFieldChange=${this.#handleQuantityFieldChange}
                                        ></quantity-select-settings-field>`}
                              </sp-field-group>
                              <sp-field-group class="toggle" id="addonConfirmation">
                                  <sp-field-label for="addon-confirmation">Addon confirmation</sp-field-label>
                                  ${this.renderFieldStatusIndicator(
                                      'addonConfirmation',
                                      html`<sp-textfield
                                          placeholder="Enter addon confirmation text"
                                          id="addon-confirmation"
                                          class="full-width"
                                          data-field="addonConfirmation"
                                          data-field-state="${this.getFieldState('addonConfirmation')}"
                                          value="${form.addonConfirmation?.values[0]}"
                                          @input="${this.#handleFragmentUpdate}"
                                          ?disabled=${this.disabled}
                                      ></sp-textfield>`,
                                      this.#readOnlyField(
                                          ADDON_SECTION,
                                          'addonConfirmation',
                                          form.addonConfirmation?.values[0],
                                      ),
                                  )}
                              </sp-field-group>
                              <sp-field-group id="addon" class="toggle">
                                  ${this.#isFieldReadOnly(ADDON_SECTION, ADDON)
                                      ? this.#readOnlySwitch(
                                            'Show Addon',
                                            ![undefined, '', ADDON_OFF].includes(
                                                this.#addonText(this.getEffectiveSettingValue(ADDON))?.trim(),
                                            ),
                                        )
                                      : html`<mas-addon-field
                                            class="settings-toggle-field settings-toggle-field--addon"
                                            id="addon-field"
                                            label="Show Addon"
                                            data-field="addon"
                                            data-field-state="${this.isAddonSettingVisuallyOverridden()
                                                ? 'overridden'
                                                : 'default'}"
                                            .indicatorTemplate=${this.renderSettingOverrideIndicator(ADDON)}
                                            .value="${this.getEffectiveSettingValue(ADDON)}"
                                            @input="${this.#handleAddonChange}"
                                        ></mas-addon-field>`}
                              </sp-field-group>
                          </div>
                      `
                    : nothing}
                ${this.addSectionTemplate}
            </div>
        `;
    }

    #handleVariantChange(e) {
        const previousVariant = this.getEffectiveFieldValue('variant');
        this.#handleFragmentUpdate(e);
        this.#applyVariantChange(previousVariant);
    }

    #applyVariantChange(previousVariant) {
        this.#updateCurrentVariantMapping();
        this.#carryWhatsIncludedToTemplate(previousVariant);
        this.#updateAvailableSizes();
        this.#updateAvailableColors();
        this.#updateBackgroundColors();
        this.toggleFields();
        this.#handleFragmentTitleUpdate();
    }

    #initialFieldValue(name) {
        return this.fragment.initialValue?.fields?.find((field) => field.name === name)?.values?.[0];
    }

    #carryWhatsIncludedToTemplate(previousVariant) {
        if (this.getFieldState(WHAT_IS_INCLUDED) === 'inherited') return;
        const original = this.#initialFieldValue(WHAT_IS_INCLUDED);
        const format = whatsIncludedFormat(original);
        if (format === 'empty' || format === 'unrecognized') return;
        const group = whatsIncludedGroup(this.getEffectiveFieldValue('variant'));
        if (group === whatsIncludedGroup(previousVariant)) return;
        const originalVariant = this.#initialFieldValue('variant') ?? this.inheritanceParent?.getFieldValue('variant');
        if (group === whatsIncludedGroup(originalVariant)) {
            this.fragmentStore.updateField(WHAT_IS_INCLUDED, [original]);
            return;
        }
        if (format === 'mnemonic' && group === 'list') {
            if (this.fragment.getFieldValue(WHAT_IS_INCLUDED, 0) !== original) {
                this.fragmentStore.updateField(WHAT_IS_INCLUDED, [original]);
            }
            return;
        }
        const parsed = this.#parseWhatsIncluded(original, { htmlAlt: true });
        const { model, dropped } = WHATS_INCLUDED_WRITERS[group](toRows(parsed, format), parsed.label);
        this.#saveWhatsIncluded(model);
        if (dropped.length) showToast(`What's included: removed ${dropped.join(', ')}`, 'info');
    }

    get #whatsIncludedUnrecognized() {
        return whatsIncludedFormat(this.getEffectiveFieldValue(WHAT_IS_INCLUDED, 0)) === 'unrecognized';
    }

    #handeTagsChange(e) {
        if (Store.showCloneDialog.get()) return;

        const value = e.target.getAttribute('value');
        const newTags = value ? value.split(',') : []; // do not overwrite the tags array
        this.fragmentStore.updateField('tags', newTags);
        this.#handleFragmentTitleUpdate();
    }

    #handleFragmentTitleUpdate() {
        if (!this.titleOrg.trim()) return;
        this.fragmentStore.updateFieldInternal('title', this.#fragmentTitle);
    }

    /** A variation's title starts as a copy of its parent's, so a different title means Org or State was changed. */
    get #parentTitle() {
        return this.effectiveIsVariation ? (this.localeDefaultFragment?.title ?? '') : '';
    }

    #resetTitleToParent() {
        this.fragmentStore.updateFieldInternal('title', this.#parentTitle);
        this.#setTitleParts(this.#parentTitle);
    }

    #handleTitlePartChange(field, e) {
        this[field] = e.target.value;
        this.#handleFragmentTitleUpdate();
    }

    // The host's text-transform does not reach the inner native input, so the value itself is uppercased.
    #handleOrgInput(e) {
        const input = e.target;
        const upper = input.value.toUpperCase();
        if (upper !== input.value) {
            const { selectionStart, selectionEnd } = input.focusElement;
            input.value = upper;
            input.focusElement.setSelectionRange(selectionStart, selectionEnd);
        }
        this.#handleTitlePartChange('titleOrg', e);
    }

    get fragmentTitleTemplate() {
        const orgInvalid = this.titleOrgTouched && !this.titleOrg.trim();
        const [orgPart, rest] = splitFragmentTitle(this.#fragmentTitle, this.titleOrg);
        const preview = html`<span class="title-preview-org">${orgPart}</span><span class="title-preview-rest">${rest}</span>`;
        const parentTitle = this.#parentTitle;
        const titleOverridden = Boolean(parentTitle) && (this.fragment.title ?? '') !== parentTitle;
        const parentParts = titleOverridden ? parseFragmentTitle(parentTitle, this.#titleParts) : null;
        const partState = (part, value) => (parentParts && value !== parentParts[part] ? 'overridden' : 'default');
        if (this.#isFieldReadOnly('Card framework', 'org') && this.#isFieldReadOnly('Card framework', 'state')) {
            return html`<sp-field-group id="fragment-title-group" vertical>
                <div class="section-readonly-subheading">Fragment title</div>
                <div class="two-column-grid">
                    <sp-field-group vertical>
                        <sp-field-label>Org</sp-field-label>
                        ${this.#readOnlyValue(this.titleOrg)}
                    </sp-field-group>
                    <sp-field-group vertical>
                        <sp-field-label>State</sp-field-label>
                        ${this.#readOnlyValue(this.titleState)}
                    </sp-field-group>
                </div>
            </sp-field-group>`;
        }
        return html`<sp-field-group id="fragment-title-group" vertical>
            <sp-field-label>Fragment title</sp-field-label>
            ${this.#fieldStatus(
                titleOverridden,
                () => inheritedText(parentTitle),
                () => this.#resetTitleToParent(),
                html`<div class="fragment-title-fields">
                    <sp-field-group vertical>
                        <sp-field-label for="fragment-org" required>Org</sp-field-label>
                        <sp-textfield
                            id="fragment-org"
                            data-field-state=${partState('org', this.titleOrg)}
                            class="uppercase"
                            placeholder="i.e. MERCH, OPT, EDU, HOMEPAGE"
                            value="${this.titleOrg}"
                            ?invalid=${orgInvalid}
                            @input=${this.#handleOrgInput}
                            @focusout=${() => (this.titleOrgTouched = true)}
                        ></sp-textfield>
                        ${orgInvalid ? html`<sp-help-text slot="negative-help-text">Enter an org</sp-help-text>` : nothing}
                    </sp-field-group>
                    <sp-field-group vertical>
                        <sp-field-label for="fragment-state">State (optional)</sp-field-label>
                        <sp-textfield
                            id="fragment-state"
                            data-field-state=${partState('state', this.titleState)}
                            placeholder="i.e. default, bf-26-variation"
                            value="${this.titleState}"
                            @input=${(e) => this.#handleTitlePartChange('titleState', e)}
                        ></sp-textfield>
                    </sp-field-group>
                </div>`,
            )}
            ${HEADLESS_STYLE_CTA_VARIANTS.includes(this.getEffectiveFieldValue('variant'))
                ? html`<sp-field-group vertical>
                      <sp-field-label for="fragment-block-page">Block/Page (optional)</sp-field-label>
                      <sp-textfield
                          id="fragment-block-page"
                          value="${this.titleBlockPage}"
                          @input=${(e) => this.#handleTitlePartChange('titleBlockPage', e)}
                      ></sp-textfield>
                  </sp-field-group>`
                : nothing}
            <sp-field-group vertical>
                <sp-field-label id="fragment-title-preview-label">Fragment title preview</sp-field-label>
                <div id="fragment-title-preview" class="title-preview" aria-labelledby="fragment-title-preview-label">
                    ${preview}
                </div>
            </sp-field-group>
        </sp-field-group>`;
    }

    #handleEnableBaselines() {
        const value = !this.fragment.getField('enableBaselines')?.values[0];
        this.fragmentStore.updateField('enableBaselines', [value]);
    }

    /** Whether the edited fragment is a baseline itself, which never inherits from baselines. */
    get isBaseline() {
        return Fragment.isBaselinePath(this.fragment.path);
    }

    /** Only locale default cards hold the baselines toggle: variations inherit the baselines of their locale default card. */
    get supportsBaselines() {
        return !this.isBaseline && !this.effectiveIsVariation;
    }

    get baselinesTemplate() {
        if (!this.supportsBaselines) return nothing;
        const enabled = this.getEffectiveFieldValue('enableBaselines') === true;
        const found = this.baselinesController.status === BASELINE_STATUS.FOUND;
        const inheriting = enabled && found;
        return html`<div id="fragment-enable-baselines-group" class=${inheriting ? 'inheriting' : nothing}>
            <div class="baselines-header" title=${inheriting ? nothing : this.baselinesController.message}>
                <sp-switch
                    id="fragment-enable-baselines"
                    ?checked=${enabled}
                    ?disabled=${!enabled && !found}
                    @click=${this.#handleEnableBaselines}
                    >Enable baseline</sp-switch
                >
            </div>
        </div>`;
    }

    get baselineInheritsTemplate() {
        const connected =
            this.supportsBaselines &&
            this.getEffectiveFieldValue('enableBaselines') === true &&
            this.baselinesController.status === BASELINE_STATUS.FOUND;
        if (!connected) return nothing;
        const { baseline, offerProductName, lookup } = this.baselinesController;
        return html`<div id="fragment-baseline-inherits" class="derived-from-container">
            <div class="derived-from-header">
                <div class="derived-from-label">
                    <sp-icon size="s">${boltIcon}</sp-icon>
                    <span>Connected to baseline</span>
                </div>
                ${baseline
                    ? html`<a class="derived-from-link" href=${buildEditorHref(baseline)} target="_blank" rel="noopener">
                          <span>View baseline</span>
                          <sp-icon-open-in size="s"></sp-icon-open-in>
                      </a>`
                    : nothing}
            </div>
            <div class="derived-from-content">
                ${lookup?.productArrangementCode} - ${baseline ? baseline.title : offerProductName}
            </div>
        </div>`;
    }

    #whatsIncludedRowIsEmpty(value) {
        const icon = String(value?.icon ?? '').trim();
        const link = String(value?.link ?? '').trim();
        if (icon || link) return false;

        let alt = value?.alt;
        if (alt == null || alt === '') return true;
        alt = String(alt).trim();
        if (!alt) return true;
        if (!alt.startsWith('<p>')) return false;

        const doc = new DOMParser().parseFromString(alt, 'text/html');
        const p = doc.querySelector('p');
        const t = p?.textContent.replace(/\u00a0/g, ' ').trim();
        if (t) return false;
        return !p?.querySelector('.icon-button');
    }

    createMnemonicList(value, isBullet) {
        let merchIcon;
        const list = document.createElement('merch-mnemonic-list');
        const iconSlot = document.createElement('div');
        iconSlot.setAttribute('slot', 'icon');
        if (value.icon?.startsWith('sp-icon-')) {
            const icon = document.createElement(value.icon);
            icon.setAttribute('class', 'sp-icon');
            iconSlot.append(icon);
        } else if (value.icon) {
            merchIcon = document.createElement('merch-icon');
            merchIcon.setAttribute('size', isBullet ? 'xs' : 's');
            merchIcon.setAttribute('src', value.icon);
            merchIcon.setAttribute('alt', value.alt || '');
            if (value.link) {
                const anchor = document.createElement('a');
                anchor.setAttribute('href', value.link);
                anchor.append(merchIcon);
                iconSlot.append(anchor);
            } else {
                iconSlot.append(merchIcon);
            }
        }
        const descriptionEl = document.createElement('p');
        descriptionEl.setAttribute('slot', 'description');
        const text = value.alt || '';
        const span = document.createElement('span');
        if (text.startsWith('<p>')) {
            const parser = new DOMParser();
            const doc = parser.parseFromString(text, 'text/html');
            span.innerHTML = doc.querySelector('p').innerHTML;
            if (merchIcon) merchIcon.setAttribute('alt', doc.querySelector('p').textContent || '');
        } else {
            span.textContent = text;
        }
        descriptionEl.append(span);
        list.append(iconSlot);
        list.append(descriptionEl);
        return list;
    }

    createIncludedElement(label, values, bullets, dividerAttr) {
        const valueItems = (values ?? []).filter((v) => !this.#whatsIncludedRowIsEmpty(v));
        const bulletItems = (bullets ?? []).filter((v) => !this.#whatsIncludedRowIsEmpty(v));
        if (!label && !valueItems.length && !bulletItems.length) return undefined;

        const element = document.createElement('merch-whats-included');
        const d = dividerAttr == null ? '' : String(dividerAttr).trim();
        if (d && d.toLowerCase() !== 'default') {
            element.setAttribute('whats-included-divider-color', d);
        }
        const heading = document.createElement('div');
        heading.setAttribute('slot', 'heading');
        heading.textContent = label || '';
        element.append(heading);
        const contentBullets = document.createElement('div');
        contentBullets.setAttribute('slot', 'contentBullets');
        element.append(contentBullets);
        if (bulletItems.length) element.setAttribute('has-bullets', 'true');
        bulletItems.forEach((value) => {
            contentBullets.append(this.createMnemonicList(value, true));
        });
        const content = document.createElement('div');
        content.setAttribute('slot', 'content');
        element.append(content);
        valueItems.forEach((value) => {
            content.append(this.createMnemonicList(value));
        });

        return element;
    }

    #featureRowName(icon) {
        if (icon.startsWith('sp-icon-')) return ICON_LIBRARY.find((entry) => entry.id === icon)?.name ?? icon;
        return icon.split(/[?#]/)[0].split('/').pop();
    }

    #featureRowDescription(alt) {
        if (!alt.startsWith('<p>')) return alt;
        return new DOMParser().parseFromString(alt, 'text/html').body.textContent;
    }

    #featureRowIcon(icon) {
        if (icon.startsWith('sp-icon-')) return renderSpIcon(icon, this.getEffectiveFieldValue('variant'));
        if (icon) return html`<img src="${icon}" alt="" />`;
        return html`<sp-icon-image></sp-icon-image>`;
    }

    #renderFeatureRow(bullet, index) {
        const icon = bullet.icon ?? '';
        const mcc = this.#isMiniCompareChartWhatsIncluded;
        const items = mcc ? this.whatsIncluded.values : this.whatsIncluded.bullets;
        const open = () => this.#openWhatsIncludedPopup(items, index);
        const handleKeydown = (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
        };
        const description = this.#featureRowDescription(bullet.alt ?? '').trim();
        const move = {
            index,
            last: items.length - 1,
            onMove: (to) => this.#moveWhatsIncludedFeature(index, to),
        };
        return html`
            <div
                class="image-row feature-row"
                role="button"
                tabindex="0"
                draggable="true"
                @click=${open}
                @keydown=${handleKeydown}
                @dragstart=${(event) => this.#handleFeatureDragStart(event, index)}
                @dragover=${(event) => this.#handleFeatureDragOver(event, index)}
                @dragleave=${(event) => event.currentTarget.classList.remove('dragover')}
                @drop=${(event) => this.#handleFeatureDrop(event, index)}
                @dragend=${(event) => this.#handleFeatureDragEnd(event)}
            >
                <div class="image-row-icon">${this.#featureRowIcon(icon)}</div>
                <div class="image-row-text">
                    <span class="image-row-name">${mcc ? this.#logoRowName(icon) : this.#featureRowName(icon)}</span>
                    ${description
                        ? html`<span class="image-row-description">${description}</span>`
                        : html`<span class="image-row-description feature-row-empty">No description</span>`}
                </div>
                ${mcc
                    ? this.#renderRowMenu(() => this.#deleteWhatsIncludedLogo(index), open, move)
                    : this.#renderRowMenu(() => this.#deleteWhatsIncludedFeature(index), undefined, move)}
            </div>
        `;
    }

    #logoRowName(icon) {
        const id = icon.match(/\/product-icons\/svg\/([^/]+)\.svg$/)?.[1];
        return ADOBE_PRODUCTS.find((product) => product.id === id)?.name ?? this.#featureRowName(icon);
    }

    #renderLogoRow(logo, index) {
        const icon = logo.icon ?? '';
        const open = () => this.#openWhatsIncludedLogo(logo, index);
        const handleKeydown = (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
        };
        return html`
            <div class="image-row logo-row" role="button" tabindex="0" @click=${open} @keydown=${handleKeydown}>
                <div class="image-row-icon">${this.#featureRowIcon(icon)}</div>
                <div class="image-row-text">
                    <span class="image-row-name">${this.#logoRowName(icon)}</span>
                    <span class="image-row-description">${this.#featureRowDescription(logo.alt ?? '')}</span>
                </div>
                ${this.#renderRowMenu(() => this.#deleteWhatsIncludedLogo(index))}
            </div>
        `;
    }

    #renderRowMenu(onDelete, onEdit, move) {
        const stop = (event) => event.stopPropagation();
        return html`
            <sp-action-menu
                class="action-menu"
                quiet
                size="s"
                placement="bottom-end"
                @click=${stop}
                @keydown=${stop}
                @change=${(event) => {
                    if (event.target.value === 'delete') onDelete();
                    if (event.target.value === 'edit') onEdit();
                    if (event.target.value === 'move-up') move.onMove(move.index - 1);
                    if (event.target.value === 'move-down') move.onMove(move.index + 1);
                }}
            >
                <sp-icon-more slot="icon"></sp-icon-more>
                <sp-menu>
                    ${onEdit
                        ? html`<sp-menu-item value="edit">
                              <sp-icon-edit slot="icon"></sp-icon-edit>
                              Edit
                          </sp-menu-item>`
                        : nothing}
                    ${move
                        ? html`<sp-menu-item value="move-up" ?disabled=${move.index === 0}>
                                  <sp-icon-chevron-up slot="icon"></sp-icon-chevron-up>Move up</sp-menu-item
                              >
                              <sp-menu-item value="move-down" ?disabled=${move.index === move.last}>
                                  <sp-icon-chevron-down slot="icon"></sp-icon-chevron-down>Move down</sp-menu-item
                              >`
                        : nothing}
                    <sp-menu-item value="delete">
                        <sp-icon-delete slot="icon"></sp-icon-delete>
                        Delete
                    </sp-menu-item>
                </sp-menu>
            </sp-action-menu>
        `;
    }

    get #whatsIncludedDividerTemplate() {
        if (!this.currentVariantMapping?.whatsIncludedDividerColor) return nothing;
        return this.#renderColorPicker(
            'whats-included-divider-color',
            'Divider color',
            this.availableWhatsIncludedDividerColors,
            this.whatsIncludedDividerFromMarkup,
            'whatsIncludedDividerColor',
            undefined,
            !this.whatsIncludedElement,
            WHATS_INCLUDED_SECTION,
        );
    }

    /** The item note sits below the row, not inside it, so its restore link doesn't open the popup. */
    #withItemStatus(row, listName, index, item) {
        return html`<div class="feature-row-item" @restore-field=${() => this.#restoreWhatsIncludedItemAt(listName, index)}>
            ${itemStatusIndicator(item?.fieldState, { prefix: item?.inheritedPrefix, text: item?.inheritedText, field: row })}
        </div>`;
    }

    get #featureRowsTemplate() {
        const { bullets, values } = this.whatsIncluded;
        const states = this.whatsIncludedItems;
        const mcc = this.#isMiniCompareChartWhatsIncluded;
        const items = mcc ? values : bullets;
        const listName = mcc ? 'values' : 'bullets';
        if (this.#isFieldReadOnly(WHATS_INCLUDED_SECTION, WHAT_IS_INCLUDED)) {
            const logos = this.#isProWhatsIncluded || mcc ? [] : values;
            return html`<div class="feature-rows">
                ${items.map(({ icon = '', alt = '' }) =>
                    this.#readOnlyIconRow(
                        icon,
                        mcc ? this.#logoRowName(icon) : this.#featureRowName(icon),
                        this.#featureRowDescription(alt).trim(),
                        'feature-row',
                    ),
                )}
                ${logos.map(({ icon = '', alt = '' }) =>
                    this.#readOnlyIconRow(icon, this.#logoRowName(icon), this.#featureRowDescription(alt), 'logo-row'),
                )}
            </div>`;
        }
        return html`
            <div class="feature-rows">
                ${items.map((item, index) =>
                    this.#withItemStatus(this.#renderFeatureRow(item, index), listName, index, states[listName][index]),
                )}
                ${this.#isProWhatsIncluded || mcc
                    ? nothing
                    : values.map((logo, index) =>
                          this.#withItemStatus(this.#renderLogoRow(logo, index), 'values', index, states.values[index]),
                      )}
            </div>
            <sp-action-button
                quiet
                class="add-feature"
                @click=${() => this.#openWhatsIncludedPopup([...items, { icon: '', alt: '', link: '' }], items.length)}
            >
                <sp-icon-add slot="icon"></sp-icon-add>
                Add feature
            </sp-action-button>
        `;
    }

    #openWhatsIncludedPopup(items, focusIndex) {
        this.whatsIncludedPopup = {
            open: true,
            items,
            focusIndex,
            tab: 'icon',
            logo: { icon: '', alt: '', link: '' },
            logoIndex: -1,
        };
    }

    #openWhatsIncludedLogo(logo, index) {
        this.whatsIncludedPopup = {
            open: true,
            items: this.whatsIncluded.bullets,
            focusIndex: 0,
            tab: 'logo',
            logo,
            logoIndex: index,
        };
    }

    #closeWhatsIncludedPopup = () => {
        this.whatsIncludedPopup = { ...this.whatsIncludedPopup, open: false };
    };

    #deleteWhatsIncludedLogo(index) {
        const value = this.whatsIncluded.values.filter((_, i) => i !== index);
        this.#updateWhatsIncluded({ target: { value } }, false);
    }

    #draggingIndex = -1;

    #moveWhatsIncludedFeature(from, to) {
        const mcc = this.#isMiniCompareChartWhatsIncluded;
        const value = [...(mcc ? this.whatsIncluded.values : this.whatsIncluded.bullets)];
        if (to < 0 || to >= value.length || from === to) return;
        const [item] = value.splice(from, 1);
        value.splice(to, 0, item);
        this.#updateWhatsIncluded({ target: { value } }, !mcc);
    }

    #handleFeatureDragStart(event, index) {
        this.#draggingIndex = index;
        event.dataTransfer.effectAllowed = 'move';
        event.currentTarget.classList.add('dragging');
    }

    #handleFeatureDragOver(event, index) {
        event.preventDefault();
        if (this.#draggingIndex !== index) event.currentTarget.classList.add('dragover');
    }

    #handleFeatureDrop(event, index) {
        event.preventDefault();
        event.currentTarget.classList.remove('dragover');
        if (this.#draggingIndex < 0) return;
        const from = this.#draggingIndex;
        this.#draggingIndex = -1;
        this.#moveWhatsIncludedFeature(from, index);
    }

    #handleFeatureDragEnd(event) {
        event.currentTarget.classList.remove('dragging');
        this.#draggingIndex = -1;
    }

    #deleteWhatsIncludedFeature(index) {
        const value = this.whatsIncluded.bullets.filter((_, i) => i !== index);
        this.#updateWhatsIncluded({ target: { value } }, true);
    }

    #handleWhatsIncludedSave = (event) => {
        if (this.#whatsIncludedUnrecognized) return;
        const { tab, label, items, index, logo } = event.detail;
        if (tab === 'logo') {
            const value = [...this.whatsIncluded.values];
            if (index === -1) value.push(logo);
            else value[index] = logo;
            this.#updateWhatsIncluded({ target: { value } }, false);
            return;
        }
        if (this.#isMiniCompareChartWhatsIncluded) {
            this.#updateWhatsIncluded({ target: { value: items } }, false);
            return;
        }
        this.#updateWhatsIncluded({ target: { value: items } }, true);
        this.#updateWhatsIncluded({ target: { value: label } });
    };

    /** edu shows the label as an OST-capable rich field; other sizes use a plain text input. */
    get #whatsIncludedLabelIsRich() {
        return this.#isProWhatsIncluded && this.getEffectiveFieldValue('size') === 'edu';
    }

    #renderWhatsIncludedLabel() {
        const state = this.getWhatsIncludedLabelState();
        if (this.#whatsIncludedLabelIsRich)
            return html`<rte-field
                id="whatsIncludedLabel"
                link
                inline
                data-field-state="${state}"
                .value="${this.whatsIncluded.label}"
                @change="${this.#updateWhatsIncluded}"
            ></rte-field>`;
        return html`<sp-textfield
            id="whatsIncludedLabel"
            placeholder="Enter the label text"
            data-field-state="${state}"
            value="${htmlToText(this.whatsIncluded.label)}"
            @input="${this.#updateWhatsIncluded}"
        ></sp-textfield>`;
    }

    #updateWhatsIncluded(event, isBullet) {
        if (this.#whatsIncludedUnrecognized) return;
        const fromMultifield = Array.isArray(event.target.value);
        // pro only uses the bullet multifield (sections) and the label textfield (toggle copy);
        // the "Add application" multifield has no pro equivalent, so ignore its events.
        if (this.#isProWhatsIncluded && fromMultifield && !isBullet) return;
        const { label, values, bullets } = this.whatsIncluded;
        if (!fromMultifield) {
            this.#saveWhatsIncluded({ label: event.target.value, values, bullets });
            return;
        }
        const items = event.target.value.map(({ icon, alt, link }) => ({ icon, alt, link }));
        this.#saveWhatsIncluded(isBullet ? { label, values, bullets: items } : { label, values: items, bullets });
    }

    #saveWhatsIncluded({ label, values, bullets }) {
        if (whatsIncludedGroup(this.getEffectiveFieldValue('variant')) === 'pro') {
            const isEdu = this.#whatsIncludedLabelIsRich;
            // Non-edu is plain text only: flatten any rich (edu) markup so a
            // size switch or a bullet edit can never escape a live OST label.
            const html = serializeProWhatsIncluded(bullets, isEdu ? label : htmlToText(label), isEdu);
            this.fragmentStore.updateField(WHAT_IS_INCLUDED, [html]);
            return;
        }
        const divider = this.whatsIncludedElement ? this.whatsIncludedDividerFromMarkup : this.#parentWhatsIncludedDivider;
        const element = this.createIncludedElement(label, values, bullets, divider);
        this.fragmentStore.updateField(WHAT_IS_INCLUDED, [element?.outerHTML || '']);
    }

    /** Restores part of What's included from the parent; once nothing differs any more the field inherits again. */
    async #restoreWhatsIncludedPart(changes, notify = true) {
        const { label, values, bullets } = { ...this.whatsIncluded, ...changes };
        const parent = this.parentWhatsIncluded;
        const matchesParent =
            deepEquals({ label, values, bullets }, { label: parent.label, values: parent.values, bullets: parent.bullets }) &&
            !this.#isWhatsIncludedDividerOverridden;
        if (matchesParent) {
            await this.resetFieldToParent(WHAT_IS_INCLUDED);
            return;
        }
        this.#saveWhatsIncluded({ label, values, bullets });
        if (notify) this.#showRestoredToast(WHAT_IS_INCLUDED);
    }

    #restoreWhatsIncludedItem(event, listName) {
        event.stopPropagation();
        const field = event
            .composedPath()
            .find((element) => ['mas-included-field', 'mas-icon-picker-field'].includes(element.localName));
        this.#restoreWhatsIncludedItemAt(listName, event.currentTarget.getFieldIndex(field));
    }

    #restoreWhatsIncludedItemAt(listName, index) {
        const { items, parentItem } = restoreParentItem(
            this.whatsIncluded[listName],
            this.parentWhatsIncluded[listName],
            index,
        );
        this.#restoreWhatsIncludedPart({ [listName]: items }, !!parentItem);
    }

    get customFieldValues() {
        const values = this.getEffectiveFieldValues('customFields') || [];
        const labels = this.getEffectiveFieldValues('customFieldLabels') || [];
        const count = Math.max(values.length, labels.length);
        const saved = this.#customFieldSavedFlags(values, labels);
        return Array.from({ length: count }, (_, i) => {
            const item = {};
            if (values[i]) item.value = values[i];
            if (labels[i]) item.label = labels[i];
            if (saved[i]) item.saved = true;
            return item;
        });
    }

    #customFieldSnapshot;
    #customFieldFlags;

    #customFieldSavedFlags(values, labels) {
        const remembered = this.#customFieldFlags;
        if (
            remembered?.initialValue === this.fragment.initialValue &&
            deepEquals(remembered.values, values) &&
            deepEquals(remembered.labels, labels)
        )
            return remembered.flags;
        const remaining = [...this.#savedCustomFieldRows];
        return [...Array(Math.max(values.length, labels.length)).keys()].map((i) => {
            const label = labels[i] || '';
            const index = remaining.findIndex((row) => (row.label ? row.label === label : !label && row.value === values[i]));
            if (index === -1) return false;
            remaining.splice(index, 1);
            return true;
        });
    }

    get #savedCustomFieldRows() {
        const { initialValue } = this.fragment;
        const parent = this.localeDefaultFragment;
        const cached = this.#customFieldSnapshot;
        if (cached?.initialValue === initialValue && cached.parent === parent) return cached.rows;
        const saved = new Fragment(initialValue);
        const read = (name) => saved.getEffectiveFieldValues(name, parent, this.effectiveIsVariation);
        const values = read('customFields');
        const labels = read('customFieldLabels');
        const rows = [...Array(Math.max(values.length, labels.length)).keys()]
            .filter((i) => labels[i] || values[i])
            .map((i) => ({ label: labels[i] || '', value: values[i] || '' }));
        this.#customFieldSnapshot = { initialValue, parent, rows };
        return rows;
    }

    get footerRows() {
        const html = this.getEffectiveFieldValue('footerRows', 0) || '';
        if (!html) return [];
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const rows = [];
        doc.querySelectorAll('.footer-row-cell').forEach((cell) => {
            rows.push({
                icon: cell.querySelector('.footer-row-icon img')?.getAttribute('src') || '',
                alt: cell.querySelector('.footer-row-cell-description p')?.textContent || '',
                link: '',
            });
        });
        return rows;
    }

    createFooterRowsElement(values) {
        if (!values?.length) return undefined;
        const ul = document.createElement('ul');
        values.forEach(({ icon, alt }) => {
            const li = document.createElement('li');
            li.className = 'footer-row-cell';
            const iconDiv = document.createElement('div');
            iconDiv.className = 'footer-row-icon';
            if (icon) {
                const img = document.createElement('img');
                img.setAttribute('src', icon);
                img.setAttribute('alt', alt || '');
                iconDiv.append(img);
            }
            const descDiv = document.createElement('div');
            descDiv.className = 'footer-row-cell-description';
            const p = document.createElement('p');
            p.textContent = alt || '';
            descDiv.append(p);
            li.append(iconDiv, descDiv);
            ul.append(li);
        });
        return ul;
    }

    #updateCustomFields = (event) => {
        const items = event?.target?.value;
        if (!Array.isArray(items)) return;
        const values = items.map((item) => item.value || '');
        const labels = items.map((item) => item.label || '');
        const nonEmpty = labels.filter(Boolean);
        if (nonEmpty.length !== new Set(nonEmpty).size) {
            showToast('Custom field labels must be unique', 'negative');
            return;
        }
        this.fragmentStore.updateField('customFields', values);
        this.fragmentStore.updateField('customFieldLabels', labels);
        this.#customFieldFlags = {
            initialValue: this.fragment.initialValue,
            values: this.getEffectiveFieldValues('customFields') || [],
            labels: this.getEffectiveFieldValues('customFieldLabels') || [],
            flags: items.map((item) => Boolean(item.saved)),
        };
    };

    #updateFooterRows(event) {
        const items = event?.target?.value;
        if (!Array.isArray(items)) return;
        const values = items.map(({ icon, alt, link }) => ({ icon, alt, link }));
        const element = this.createFooterRowsElement(values);
        this.fragmentStore.updateField('footerRows', [element?.outerHTML || '']);
    }

    #updateMnemonics(event) {
        this.#saveMnemonics(Array.isArray(event.target.value) ? event.target.value : []);
    }

    #restoreMnemonic(event) {
        event.stopPropagation();
        const field = event.composedPath().find((element) => element.localName === 'mas-mnemonic-field');
        const index = event.currentTarget.getFieldIndex(field);
        if (index < 0) return;
        const mnemonics = this.mnemonics.map(
            ({ fieldState, inheritedText: _text, inheritedPrefix: _prefix, ...mnemonic }) => mnemonic,
        );
        const { items, parentItem } = restoreParentItem(mnemonics, this.parentMnemonics, index);
        this.#saveMnemonics(items);
        if (parentItem) showToast(`Visual restored to ${this.mnemonicsFromBaseline ? 'baseline' : 'parent'} value`, 'positive');
    }

    #saveMnemonics(entries) {
        this.lastMnemonicState = {
            timestamp: Date.now(),
            mnemonicIcon: [...this.getEffectiveFieldValues('mnemonicIcon')],
            mnemonicAlt: [...this.getEffectiveFieldValues('mnemonicAlt')],
            mnemonicLink: [...this.getEffectiveFieldValues('mnemonicLink')],
            mnemonicTooltipText: [...this.getEffectiveFieldValues('mnemonicTooltipText')],
            mnemonicTooltipPlacement: [...this.getEffectiveFieldValues('mnemonicTooltipPlacement')],
        };

        const mnemonicIcon = [];
        const mnemonicAlt = [];
        const mnemonicLink = [];
        const mnemonicTooltipText = [];
        const mnemonicTooltipPlacement = [];
        const nonEmptyEntries = entries.filter(({ icon, alt, link, mnemonicText, mnemonicPlacement }) =>
            Boolean(icon || alt || link || mnemonicText || (mnemonicPlacement && mnemonicPlacement !== 'top')),
        );
        const hadOnlyBlankPlaceholderRows = entries.length > 0 && nonEmptyEntries.length === 0;

        nonEmptyEntries.forEach(({ icon, alt, link, mnemonicText, mnemonicPlacement }) => {
            mnemonicIcon.push(icon ?? '');
            mnemonicAlt.push(alt ?? '');
            mnemonicLink.push(link ?? '');
            mnemonicTooltipText.push(mnemonicText ?? '');
            mnemonicTooltipPlacement.push(mnemonicPlacement ?? 'top');
        });

        // With a parent (locale default fragment or baselines): use empty string sentinel [""] to explicitly clear
        // (vs [] which inherits), and auto-reset to inherited state when values match the parent
        const parent = this.mnemonicsParent;
        const isExplicitClear = mnemonicIcon.length === 0 && Boolean(parent);

        const values = {
            mnemonicIcon: isExplicitClear ? [''] : mnemonicIcon,
            mnemonicAlt: isExplicitClear ? [''] : mnemonicAlt,
            mnemonicLink: isExplicitClear ? [''] : mnemonicLink,
            mnemonicTooltipText: isExplicitClear ? [''] : mnemonicTooltipText,
            mnemonicTooltipPlacement: isExplicitClear ? [''] : mnemonicTooltipPlacement,
        };

        // For variations: check if ALL mnemonic values match parent before resetting
        if (parent) {
            if (hadOnlyBlankPlaceholderRows) {
                this.#resetMnemonicFields();
                return;
            }

            // Compare against effective parent values (what would be inherited)
            // For fields that don't exist on parent, treat default values as matching
            const allMatchParent = MerchCardEditor.MNEMONIC_FIELDS.every((fieldName) => {
                const newValues = values[fieldName] || [];
                const parentField = parent.getField(fieldName);
                const parentValues = parentField?.values || [];

                // If parent has the field, compare directly
                if (parentField && parentValues.length > 0) {
                    return newValues.length === parentValues.length && newValues.every((v, i) => v === parentValues[i]);
                }

                // If parent doesn't have the field, check if new values are default/empty
                // Default values: empty string for text fields, 'top' for placement
                const isDefaultValue = newValues.every((v) => v === '' || v === 'top');
                return isDefaultValue;
            });

            if (allMatchParent) {
                this.#resetMnemonicFields();
            } else {
                // At least one field differs from parent - update all fields
                this.fragmentStore.updateField('mnemonicIcon', values.mnemonicIcon);
                this.fragmentStore.updateField('mnemonicAlt', values.mnemonicAlt);
                this.fragmentStore.updateField('mnemonicLink', values.mnemonicLink);
                this.fragmentStore.updateField('mnemonicTooltipText', values.mnemonicTooltipText);
                this.fragmentStore.updateField('mnemonicTooltipPlacement', values.mnemonicTooltipPlacement);
            }
        } else {
            // Non-variation: update all fields normally
            this.fragmentStore.updateField('mnemonicIcon', values.mnemonicIcon);
            this.fragmentStore.updateField('mnemonicAlt', values.mnemonicAlt);
            this.fragmentStore.updateField('mnemonicLink', values.mnemonicLink);
            this.fragmentStore.updateField('mnemonicTooltipText', values.mnemonicTooltipText);
            this.fragmentStore.updateField('mnemonicTooltipPlacement', values.mnemonicTooltipPlacement);
        }

        // Only count non-empty mnemonics (those with an icon) for toast notifications
        const previousCount = this.lastMnemonicState.mnemonicIcon.filter((icon) => icon).length;
        const newCount = mnemonicIcon.filter((icon) => icon).length;
        const isAdd = newCount > previousCount;
        const isRemove = newCount < previousCount;

        if (isAdd || isRemove) {
            Events.toast.emit({
                variant: isAdd ? 'positive' : 'negative',
                content: isAdd ? 'Visual added' : 'Visual removed',
                action: {
                    label: 'UNDO',
                    handler: () => this.#undoMnemonicChange(),
                },
            });
        }
    }

    #undoMnemonicChange() {
        if (!this.lastMnemonicState) return;

        const fragment = this.fragmentStore.get();
        fragment.updateField('mnemonicIcon', this.lastMnemonicState.mnemonicIcon);
        fragment.updateField('mnemonicAlt', this.lastMnemonicState.mnemonicAlt);
        fragment.updateField('mnemonicLink', this.lastMnemonicState.mnemonicLink);
        fragment.updateField('mnemonicTooltipText', this.lastMnemonicState.mnemonicTooltipText);
        fragment.updateField('mnemonicTooltipPlacement', this.lastMnemonicState.mnemonicTooltipPlacement);
        this.fragmentStore.set(fragment);

        this.lastMnemonicState = null;

        this.requestUpdate();

        showToast('Visual change undone', 'info');
    }

    #formatName(name) {
        return name
            .split('-')
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    #updateCurrentVariantMapping() {
        if (!this.fragment) {
            this.currentVariantMapping = null;
            return;
        }
        const variant = this.getEffectiveFieldValue('variant');
        this.currentVariantMapping = getFragmentMapping(variant);
    }

    async #updateAvailableSizes() {
        if (!this.fragment) return;
        if (!this.currentVariantMapping) {
            this.availableSizes = ['Default'];
            return;
        }

        const variantSizes = this.currentVariantMapping?.size || [];
        if (Array.isArray(variantSizes) && variantSizes.length > 0) {
            this.availableSizes = ['Default', ...variantSizes];
        } else {
            this.availableSizes = ['Default'];
        }
    }

    async #updateAvailableColors() {
        if (!this.fragment) return;
        if (!this.currentVariantMapping) {
            this.availableColors = [];
            this.availableBorderColors = [];
            this.availableWhatsIncludedDividerColors = [];
            this.availableBadgeColors = [];
            return;
        }
        const variant = this.currentVariantMapping;
        this.availableColors = variant?.allowedColors || [];
        if (variant.borderColor || variant.badge?.tag) {
            const resolve = (curated) =>
                variant.showAllSpectrumColors && curated
                    ? [...curated, ...SPECTRUM_COLORS.filter((c) => !curated.includes(c))]
                    : curated || SPECTRUM_COLORS;
            this.availableBorderColors = resolve(variant.allowedBorderColors);
            this.availableBadgeColors = resolve(variant.allowedBadgeColors);
        } else {
            this.availableBorderColors = [];
            this.availableBadgeColors = [];
        }
        if (variant.whatsIncludedDividerColor) {
            const resolveDivider = (curated) =>
                variant.showAllSpectrumColors && curated
                    ? [...curated, ...SPECTRUM_COLORS.filter((c) => !curated.includes(c))]
                    : curated || SPECTRUM_COLORS;
            this.availableWhatsIncludedDividerColors = resolveDivider(variant.allowedWhatsIncludedDividerColors);
        } else {
            this.availableWhatsIncludedDividerColors = [];
        }
        this.#displayBadgeIconField(this.badgeText);
    }

    get supportsBadgeColors() {
        if (!this.fragment || !this.currentVariantMapping) {
            return false;
        }
        const variantMapping = this.currentVariantMapping;
        const supports = !!(variantMapping && variantMapping.badge && variantMapping.badge.tag);
        return supports;
    }

    #displayBadgeIconField(text) {
        const badgeIconField = this.querySelector('sp-field-group.toggle#badgeIcon');
        if (badgeIconField) {
            badgeIconField.style.display = text ? 'block' : 'none';
        }
    }

    get badgeText() {
        return this.getEffectiveFieldValue('badge', 0) || '';
    }

    get trialBadgeText() {
        return this.getEffectiveFieldValue('trialBadge', 0) || '';
    }

    /** State of one part (`component`) of an HTML field, compared with the same part of the parent's value.
     *  `fallbackHtml` stands in for an empty value on both sides (e.g. the global settings default). */
    getComponentState(fieldName, parser, component, fallbackHtml = '') {
        if (this.getFieldState(fieldName) === 'no-parent') return 'no-parent';
        const ownValue = parser(this.getEffectiveFieldValue(fieldName, 0) || fallbackHtml)[component];
        const parentHtml = this.inheritanceParent.getFieldValue(fieldName, 0);
        const parentValue = parser((isExplicitEmptySentinel(parentHtml) ? '' : parentHtml) || fallbackHtml)[component];
        return ownValue === parentValue ? 'inherited' : 'overridden';
    }

    isComponentFromBaseline(fieldName, parser, component) {
        return (
            this.getComponentState(fieldName, parser, component) === 'inherited' &&
            Boolean(parser(this.getEffectiveFieldValue(fieldName, 0) || '')[component]) &&
            this.isInheritedFromBaseline(fieldName)
        );
    }

    renderComponentStatusIndicator(fieldName, parser, component, restore, fallbackHtml = '', field = nothing) {
        const parentText = () => {
            const parentHtml = this.inheritanceParent.getFieldValue(fieldName, 0);
            return inheritedText(parser((isExplicitEmptySentinel(parentHtml) ? '' : parentHtml) || fallbackHtml)[component]);
        };
        const overridden = this.getComponentState(fieldName, parser, component, fallbackHtml) === 'overridden';
        return this.#fieldStatus(overridden, parentText, restore, field);
    }

    #showRestoredToast(fieldName) {
        showToast(`Field restored to ${this.isInheritedFromBaseline(fieldName) ? 'baseline' : 'parent'} value`, 'positive');
    }

    #getQuantitySelectValue(component, field, parentValues, currentValues) {
        return !component || component === field ? parentValues[field] : currentValues[field];
    }

    async resetQuantityComponentToParent(component) {
        const parentHtml = this.#quantityParentHtml;
        if (!component && !parentHtml) {
            this.fragmentStore.updateField(QUANTITY_MODEL, [parentHtml]);
            this.quantitySelectorValues = parentHtml;
            showToast('Field restored to parent value', 'positive');
            return;
        }
        const parentValues = parseQuantitySelectValue(parentHtml);
        const currentValues = parseQuantitySelectValue(this.quantityValue);
        const html = createQuantitySelectValue({
            title: this.#getQuantitySelectValue(component, 'title', parentValues, currentValues),
            min: this.#getQuantitySelectValue(component, 'min', parentValues, currentValues),
            step: this.#getQuantitySelectValue(component, 'step', parentValues, currentValues),
            defaultValue: this.#getQuantitySelectValue(component, 'defaultValue', parentValues, currentValues),
        });
        this.fragmentStore.updateField(QUANTITY_MODEL, [html]);
        this.quantitySelectorValues = html;
        this.#showRestoredToast(QUANTITY_MODEL);
    }

    getBadgeComponentState(fieldName, component) {
        return this.getComponentState(fieldName, parseBadgeHtml, component);
    }

    #getColorPickerFieldState(dataField) {
        if (dataField === 'whatsIncludedDividerColor') {
            if (!this.whatsIncludedElement) return 'default';
            return this.getComponentState(WHAT_IS_INCLUDED, parseWhatsIncludedDivider, 'divider');
        }
        return this.getFieldState(dataField);
    }

    getBadgeFromBaseline(fieldName) {
        return Object.fromEntries(
            ['text', 'icon', 'bgColor', 'borderColor'].map((component) => [
                component,
                this.isComponentFromBaseline(fieldName, parseBadgeHtml, component),
            ]),
        );
    }

    #badgeInheritedTexts(fieldName) {
        const parentHtml = this.inheritanceParent?.getFieldValue(fieldName, 0);
        const parsed = parseBadgeHtml(isExplicitEmptySentinel(parentHtml) ? '' : parentHtml);
        return Object.fromEntries(Object.entries(parsed).map(([component, value]) => [component, inheritedText(value)]));
    }

    async resetBadgeComponentToParent(fieldName, component) {
        const ownParsed = parseBadgeHtml(this.getEffectiveFieldValue(fieldName, 0) || '');
        if (!ownParsed.text) {
            await this.resetFieldToParent(fieldName);
            return;
        }
        const parentParsed = parseBadgeHtml(this.inheritanceParent?.getFieldValue(fieldName, 0) || '');
        const merged = { ...ownParsed, [component]: parentParsed[component] };
        const value = serializeBadgeHtml({
            ...merged,
            variant: this.supportsBadgeColors ? this.getEffectiveFieldValue('variant') : undefined,
        });
        this.fragmentStore.updateField(fieldName, [value]);
        this.#showRestoredToast(fieldName);
    }

    async #updateBackgroundColors() {
        if (!this.fragment) return;
        if (!this.currentVariantMapping) {
            this.availableBackgroundColors = { Default: undefined };
            return;
        }
        this.availableBackgroundColors = {
            Default: undefined,
            ...(this.currentVariantMapping.allowedColors ?? []),
        };
    }

    #removeGradientColors(colors) {
        return colors.filter((color) => !color.startsWith('gradient-'));
    }

    #badgeReadOnlyTemplate(field, label) {
        const { text, bgColor, borderColor } = parseBadgeHtml(this.getEffectiveFieldValue(field, 0) || '');
        const colorName = (color) => (color ? colorDisplayName(color) : 'Default');
        return html`<sp-field-group class="toggle" id=${field}>
            <sp-field-label>${label}</sp-field-label>
            ${this.#readOnlyValue(htmlToText(text))}
            ${this.supportsBadgeColors
                ? html`<div class="two-column-grid">
                      <sp-field-group>
                          <sp-field-label>${label} background color</sp-field-label>
                          ${this.#readOnlyValue(colorName(bgColor))}
                      </sp-field-group>
                      ${this.getEffectiveFieldValue('variant') === 'pro'
                          ? nothing
                          : html`<sp-field-group>
                                <sp-field-label>${label} border color</sp-field-label>
                                ${this.#readOnlyValue(colorName(borderColor))}
                            </sp-field-group>`}
                  </div>`
                : nothing}
        </sp-field-group>`;
    }

    badgeSectionTemplate(form) {
        if (!this.currentVariantMapping) return nothing;
        const variant = this.getEffectiveFieldValue('variant');
        const osi = form.osi?.values[0] ?? '';
        return html`
            ${this.currentVariantMapping.badge
                ? this.#isFieldReadOnly(BADGE_SECTION, 'badge')
                    ? this.#badgeReadOnlyTemplate('badge', 'Badge')
                    : html`<badge-section
                          field="badge"
                          ?show-icon=${!!this.currentVariantMapping.badgeIcon}
                          .value=${this.getEffectiveFieldValue('badge', 0) || ''}
                          .colors=${this.availableBadgeColors}
                          .borderColors=${this.#removeGradientColors(this.availableBadgeColors)}
                          .showColors=${this.supportsBadgeColors}
                          .variant=${variant}
                          .osi=${osi}
                          .inheritedPrefix=${this.#inheritedPrefix}
                          .inheritedTexts=${this.#badgeInheritedTexts('badge')}
                          .fieldStates=${{
                              text: this.getBadgeComponentState('badge', 'text'),
                              icon: this.getBadgeComponentState('badge', 'icon'),
                              bgColor: this.getBadgeComponentState('badge', 'bgColor'),
                              borderColor: this.getBadgeComponentState('badge', 'borderColor'),
                          }}
                          @change=${(e) => this.fragmentStore.updateField('badge', [e.detail.value])}
                          @restore=${(e) => this.resetBadgeComponentToParent(e.detail.field, e.detail.component)}
                      ></badge-section>`
                : nothing}
            ${this.currentVariantMapping.trialBadge
                ? this.#isFieldReadOnly(BADGE_SECTION, 'trialBadge')
                    ? this.#badgeReadOnlyTemplate('trialBadge', 'Trial badge')
                    : html`<badge-section
                          field="trialBadge"
                          .value=${this.getEffectiveFieldValue('trialBadge', 0) || ''}
                          .colors=${this.availableBadgeColors}
                          .borderColors=${this.availableBadgeColors}
                          .showColors=${this.supportsBadgeColors}
                          .variant=${variant}
                          .osi=${osi}
                          .inheritedPrefix=${this.#inheritedPrefix}
                          .inheritedTexts=${this.#badgeInheritedTexts('trialBadge')}
                          .fieldStates=${{
                              text: this.getBadgeComponentState('trialBadge', 'text'),
                              bgColor: this.getBadgeComponentState('trialBadge', 'bgColor'),
                              borderColor: this.getBadgeComponentState('trialBadge', 'borderColor'),
                          }}
                          @change=${(e) => this.fragmentStore.updateField('trialBadge', [e.detail.value])}
                          @restore=${(e) => this.resetBadgeComponentToParent(e.detail.field, e.detail.component)}
                      ></badge-section>`
                : nothing}
        `;
    }

    #handleFragmentUpdate(event) {
        if (this.updateFragment) {
            this.updateFragment(event);
        }
    }

    #handleOsiChange(event) {
        this.#handleFragmentUpdate(event);
        const promotionCode = event.detail?.promotionCode?.trim();
        if (!promotionCode) return;
        this.#handleFragmentUpdate({ target: { value: promotionCode, dataset: { field: 'promoCode' } } });
    }

    #getPerUnitDisplayValue(value) {
        if (!value) return '';
        const match = value.match(/LICENSE\s+\{(.+?)\}\s+other/);
        return match ? match[1].trim() : '';
    }

    #handlePerUnitLabelUpdate = (event) => {
        const userInput = event.target.value.trim();
        let transformedValue = '';

        if (userInput) {
            const cleanInput = userInput.trim();
            transformedValue = `{perUnit, select, LICENSE {${cleanInput}} other {}}`;
        }

        const syntheticEvent = {
            target: {
                ...event.target,
                value: transformedValue,
                dataset: {
                    field: 'perUnitLabel',
                },
            },
        };

        this.#handleFragmentUpdate(syntheticEvent);
    };

    #handleImageUpdate = async (event) => {
        const updateId = ++this.imageUpdateId;
        const url = event.target.value.trim();
        this.imageUrlInvalid = Boolean(url) && !isSupportedImageUrl(url);
        if (this.imageUrlInvalid) return;

        const storedMarkup = this.fragmentStore.get()?.getFieldValue?.('image') ?? '';
        const storedUrl = extractImageUrl(storedMarkup);
        let dimensions = url && url === storedUrl ? extractImageDimensions(storedMarkup) : undefined;
        if (url) {
            if (!dimensions) {
                try {
                    dimensions = await getImageDimensions(url);
                } catch {
                    this.imageDimensionsInvalid = true;
                }
            }
        }
        if (updateId !== this.imageUpdateId) return;
        if (url && !dimensions) return;
        this.imageDimensionsInvalid = false;

        const syntheticEvent = {
            target: {
                value: url ? buildPictureHtml(url, dimensions) : '',
                dataset: {
                    field: 'image',
                },
            },
        };

        this.#handleFragmentUpdate(syntheticEvent);
    };

    /** Reads the current backgrounds field value straight from the fragment (not the
     *  effective/inherited value), so a change to one breakpoint can be merged with
     *  the other two's own values without clobbering them. When the fragment has no
     *  own backgrounds field (fully inheriting), seeds from the parent's effective
     *  value instead of empty strings — otherwise editing one breakpoint would drop
     *  the other two inherited breakpoints. */
    get #ownBackgroundsHtml() {
        return this.fragment.getField('backgrounds')?.values?.[0];
    }

    get #parentBackgroundsHtml() {
        return this.inheritanceParent?.getFieldValue('backgrounds') ?? '';
    }

    #getOwnBackgroundsUrls() {
        return resolveOwnBackgroundsUrls(this.#ownBackgroundsHtml, this.#parentBackgroundsHtml);
    }

    #handleBackgroundsPartUpdate = async (key, event) => {
        const updateId = ++this.backgroundsUpdateId;
        const url = event.target.value.trim();
        const invalid = Boolean(url) && !isSupportedImageUrl(url);
        this.backgroundsUrlInvalid = { ...this.backgroundsUrlInvalid, [key]: invalid };
        if (invalid) return;

        const current = this.#getOwnBackgroundsUrls();
        current[key] = url;
        const dimensions = {};
        const dimensionsInvalid = {};
        const storedDimensions = {
            ...parseBackgroundsDimensions(this.#parentBackgroundsHtml),
            ...parseBackgroundsDimensions(this.#ownBackgroundsHtml),
        };
        await Promise.all(
            Object.entries(current).map(async ([breakpoint, value]) => {
                if (!value) return;
                const previousUrl = this.#getOwnBackgroundsUrls()[breakpoint];
                if (value === previousUrl && storedDimensions[breakpoint]) {
                    dimensions[breakpoint] = storedDimensions[breakpoint];
                    return;
                }
                try {
                    dimensions[breakpoint] = await getImageDimensions(value);
                } catch {
                    dimensionsInvalid[breakpoint] = true;
                }
            }),
        );
        if (updateId !== this.backgroundsUpdateId) return;
        this.backgroundsDimensionsInvalid = {
            ...this.backgroundsDimensionsInvalid,
            desktop: Boolean(dimensionsInvalid.desktop),
            tablet: Boolean(dimensionsInvalid.tablet),
            mobile: Boolean(dimensionsInvalid.mobile),
        };
        if (Object.keys(dimensionsInvalid).length) return;
        this.#commitBackgroundsHtml(buildBackgroundsHtml(current, dimensions));
    };

    #commitBackgroundsHtml(html) {
        const updated = this.fragmentStore.updateField('backgrounds', [html]);
        if (updated === false) {
            this.fragment.hasChanges = true;
            this.fragmentStore.notify();
        }
        this.requestUpdate();
    }

    /** Own value is `['']` (not absent) once all three breakpoints are cleared, and the
     *  platform resolves that back to the parent — so an empty own value must report
     *  'inherited', not get compared against the parent as if it were real content. */
    #getBackgroundBreakpointState(key) {
        if (this.getFieldState('backgrounds') === 'no-parent') return 'no-parent';
        return resolveBackgroundBreakpointState(key, this.#ownBackgroundsHtml, this.#parentBackgroundsHtml);
    }

    async #resetBackgroundBreakpointToParent(key) {
        const current = this.#getOwnBackgroundsUrls();
        const parentUrls = parseBackgroundsUrls(this.#parentBackgroundsHtml);
        const parentDimensions = parseBackgroundsDimensions(this.#parentBackgroundsHtml);
        const dimensions = { ...parentDimensions, ...parseBackgroundsDimensions(this.#ownBackgroundsHtml) };
        current[key] = parentUrls[key];
        dimensions[key] = parentDimensions[key];
        if (current[key] && !dimensions[key]) {
            try {
                dimensions[key] = await getImageDimensions(current[key]);
            } catch {
                this.backgroundsDimensionsInvalid = { ...this.backgroundsDimensionsInvalid, [key]: true };
                return;
            }
        }
        this.backgroundsDimensionsInvalid = { ...this.backgroundsDimensionsInvalid, [key]: false };
        this.#commitBackgroundsHtml(buildBackgroundsHtml(current, dimensions));
        this.#showRestoredToast('backgrounds');
    }

    renderBackgroundStatusIndicator(key, field = nothing, readOnly = null) {
        if (readOnly) return readOnly;
        return this.#fieldStatus(
            this.#getBackgroundBreakpointState(key) === 'overridden',
            () => inheritedText(parseBackgroundsUrls(this.#parentBackgroundsHtml)[key]),
            () => this.#resetBackgroundBreakpointToParent(key),
            field,
        );
    }

    static #ADDON_DEFAULT = 'transparent';
    static #ADDON_GRADIENT =
        'linear-gradient(211deg, rgb(245, 246, 253) 33.52%, rgb(248, 241, 248) 67.33%, rgb(249, 233, 237) 110.37%)';
    static #ADDON_GREY = '#dadada';

    #getAddonBackground(addonHtml) {
        return parseAddonBackground(addonHtml).background || undefined;
    }

    // Shared by every "which merch-addon[background] value is authored"
    // picker (Addon Background for most variants, Add-on style for pro):
    // rewrites the addon field's raw HTML with the new background attribute,
    // or drops it back to plain content when bgValue is falsy (Default).
    // Stores '' only when the result equals the value the card inherits, so
    // the card's own addon text is never swapped for its parent's.
    #setAddonBackground(bgValue) {
        const addonHtml = this.getEffectiveSettingValue(ADDON);
        const inheritedHtml = this.#settingParentValue(ADDON);
        const temp = document.createElement('div');
        temp.innerHTML = addonHtml;
        const first = temp.firstElementChild;
        const innerContent = first?.tagName?.toLowerCase() === ADDON_TAG ? first.innerHTML : addonHtml;
        const newAddonHtml = bgValue ? `<merch-addon background="${bgValue}">${innerContent}</merch-addon>` : innerContent;
        this.fragmentStore.updateField(ADDON, [newAddonHtml === inheritedHtml ? '' : newAddonHtml]);
    }

    #renderAddonBackgroundPicker(form) {
        const addonHtml = this.getEffectiveSettingValue(ADDON);
        const currentBg = this.#getAddonBackground(addonHtml);
        const defaultBg = MerchCardEditor.#ADDON_DEFAULT;
        const gradient = MerchCardEditor.#ADDON_GRADIENT;
        const grey = MerchCardEditor.#ADDON_GREY;
        const options = { Gradient: gradient, Grey: grey };
        if (this.effectiveIsVariation) options.Default = defaultBg;
        const selectedKey = Object.entries(options).find(([, v]) => v === currentBg)?.[0] ?? 'Default';

        const handleChange = (e) => this.#setAddonBackground(options[e.target.value]);

        return html`
            <sp-field-group class="toggle" id="addonBackground">
                <sp-field-label for="addonBackground">Addon Background</sp-field-label>
                ${this.renderAddonBgFieldStatusIndicator(
                    html`<sp-picker
                        id="addonBackground"
                        data-field-state="${this.isAddonBgOverridden() ? 'overridden' : 'default'}"
                        value="${selectedKey}"
                        @change="${handleChange}"
                    >
                        <sp-menu-item value="Default">
                            <div class="menu-item-container">
                                <div class="color-swatch" style="--swatch-bg: transparent"></div>
                                <span class="color-name-text">Default</span>
                            </div>
                        </sp-menu-item>
                        <sp-menu-item value="Gradient">
                            <div class="menu-item-container">
                                <div class="color-swatch" style="--swatch-bg: ${gradient}"></div>
                                <span class="color-name-text">Gradient</span>
                            </div>
                        </sp-menu-item>
                        <sp-menu-item value="Grey">
                            <div class="menu-item-container">
                                <div class="color-swatch" style="--swatch-bg: #dadada"></div>
                                <span class="color-name-text">Grey</span>
                            </div>
                        </sp-menu-item>
                    </sp-picker>`,
                    this.#readOnlyField(BADGE_SECTION, 'addonBackground', selectedKey),
                )}
            </sp-field-group>
        `;
    }

    // Pro-only add-on style (MWPW-208925): a simpler Default/Grey picker than
    // the generic Addon Background field above — pro's shadow-DOM frame and
    // checkbox only recognize the "grey" value, not Gradient — so pro renders
    // this instead of #renderAddonBackgroundPicker (see the render() call site).
    #renderAddonStylePicker() {
        const addonHtml = this.getEffectiveSettingValue(ADDON);
        const currentBg = this.#getAddonBackground(addonHtml);
        const selectedValue = ADDON_STYLE_BY_BACKGROUND[currentBg] ?? 'Default';

        const handleChange = (e) => this.#setAddonBackground(ADDON_BACKGROUND_BY_STYLE[e.target.value]);

        return html`
            <sp-field-group class="toggle" id="addonStyle">
                <sp-field-label for="addonStyle">Add-on style</sp-field-label>
                ${this.renderAddonBgFieldStatusIndicator(
                    html`<sp-picker
                        id="addonStyle"
                        data-field-state="${this.isAddonBgOverridden() ? 'overridden' : 'default'}"
                        value="${selectedValue}"
                        @change="${handleChange}"
                    >
                        <sp-menu-item value="Default">Default</sp-menu-item>
                        <sp-menu-item value="Grey">Grey</sp-menu-item>
                        <sp-menu-item value="Transparent">Transparent</sp-menu-item>
                    </sp-picker>`,
                    this.#readOnlyField(BADGE_SECTION, 'addonBackground', selectedValue),
                )}
            </sp-field-group>
        `;
    }

    // Border Color is disabled while the theme (backgroundColor) matches the
    // mapping's disableWhenBackgroundColor — pro disables it on Dark.
    #isBorderColorDisabledByTheme(form) {
        const disableWhen = this.currentVariantMapping?.borderColor?.disableWhenBackgroundColor;
        return !!disableWhen && form.backgroundColor?.values?.[0] === disableWhen;
    }

    #renderColorPicker(id, label, colors, selectedValue, dataField, onChange, disabled = false, section = null) {
        const isDividerField = dataField === 'whatsIncludedDividerColor';

        const showAllSpectrum = this.currentVariantMapping?.showAllSpectrumColors;

        let colorArray = Array.isArray(colors) ? colors : Object.keys(colors || {});

        let variantSpecialValues = {};
        if (this.fragment && this.currentVariantMapping) {
            const variant = this.currentVariantMapping;
            const colorConfig = isDividerField
                ? variant.whatsIncludedDividerColor
                : typeof variant[dataField] === 'object'
                  ? variant[dataField]
                  : variant.borderColor;
            variantSpecialValues = colorConfig?.specialValues || {};
            if (showAllSpectrum && Object.keys(variantSpecialValues).length > 0) {
                colorArray = [...colorArray, ...Object.keys(variantSpecialValues)];
            }
        }

        const isSpecialValue = (color) => Object.keys(variantSpecialValues).includes(color);

        let displaySelectedValue = selectedValue;
        if (selectedValue) {
            const specialValueKey = Object.entries(variantSpecialValues).find(([, val]) => val === selectedValue)?.[0];
            if (specialValueKey) {
                displaySelectedValue = specialValueKey;
            }
        }

        const hideTransparent = !isDividerField && this.currentVariantMapping?.borderColor?.hideTransparent;
        if (!selectedValue) {
            displaySelectedValue = 'Default';
        } else if (selectedValue === 'transparent') {
            // Legacy content can still hold transparent; show it as Default when
            // the option is hidden for this variant.
            displaySelectedValue = hideTransparent ? 'Default' : 'Transparent';
        }

        const options = [
            'Default',
            ...(hideTransparent ? [] : ['Transparent']),
            ...(!showAllSpectrum ? Object.keys(variantSpecialValues) : []),
            ...colorArray,
        ];

        const persist = (value) => {
            const fragment = this.fragmentStore.get();
            fragment.updateField(dataField, [value]);
            this.fragmentStore.set(fragment);
        };

        const handleChange = (e) => {
            const value = e.target.value;
            if (value === 'Default') {
                isDividerField ? this.#persistWhatsIncludedDividerColor('') : persist('Default');
            } else if (value === 'Transparent') {
                isDividerField ? this.#persistWhatsIncludedDividerColor('transparent') : persist('transparent');
            } else if (isSpecialValue(value)) {
                const actualValue = variantSpecialValues[value];
                isDividerField ? this.#persistWhatsIncludedDividerColor(actualValue) : persist(actualValue);
            } else if (isDividerField) {
                this.#persistWhatsIncludedDividerColor(value);
            } else if (onChange) {
                onChange(e);
            } else {
                this.#handleFragmentUpdate(e);
            }
        };

        return html`
            <sp-field-group class="${onChange ? '' : 'toggle'}" id="${id}">
                <sp-field-label for="${id}">${label}</sp-field-label>
                ${this.#colorPickerStatus(
                    isDividerField,
                    dataField,
                    this.#readOnly(
                        section,
                        !['overridden', 'no-parent'].includes(this.#getColorPickerFieldState(dataField)),
                        displaySelectedValue === 'Default' ||
                            displaySelectedValue === 'Transparent' ||
                            isSpecialValue(displaySelectedValue)
                            ? displaySelectedValue
                            : colorDisplayName(displaySelectedValue),
                    ),
                    html`<sp-picker
                        id="${id}"
                        data-field="${dataField}"
                        data-field-state="${this.#getColorPickerFieldState(dataField)}"
                        value="${displaySelectedValue || 'Default'}"
                        data-default-value="Default"
                        ?disabled=${disabled}
                        @change="${handleChange}"
                    >
                        ${options.map(
                            (color) => html`
                                <sp-menu-item value="${color}">
                                    ${color === 'Default'
                                        ? html`Default`
                                        : color === 'Transparent'
                                          ? html`${renderColorSwatch(TRANSPARENT_SWATCH_BACKGROUND)}Transparent`
                                          : html`
                                                ${renderColorSwatch(
                                                    isSpecialValue(color) ? variantSpecialValues[color] : `var(--${color})`,
                                                )}${colorDisplayName(
                                                    color,
                                                    isSpecialValue(color) ? this.#formatName : undefined,
                                                )}
                                            `}
                                </sp-menu-item>
                            `,
                        )}
                    </sp-picker>`,
                )}
                ${isDividerField && disabled
                    ? html`<sp-help-text>Add What's included content to set a divider color.</sp-help-text>`
                    : nothing}
            </sp-field-group>
        `;
    }

    #colorPickerStatus(isDividerField, dataField, readOnly, picker) {
        if (readOnly) return readOnly;
        return isDividerField
            ? this.renderWhatsIncludedDividerStatusIndicator(picker)
            : this.renderFieldStatusIndicator(dataField, picker);
    }

    #backgroundColorSelection(colors, selectedValue, dataField) {
        const colorConfig = this.currentVariantMapping?.backgroundColor;
        const specialValues = colorConfig?.specialValues;
        if (specialValues) {
            const selectedOption =
                Object.entries(specialValues).find(([, value]) => value === selectedValue)?.[0] ??
                (selectedValue || Object.keys(specialValues)[0]);
            const handleSpecialValueChange = (e) => {
                const fragment = this.fragmentStore.get();
                fragment.updateField(dataField, [specialValues[e.target.value]]);
                this.fragmentStore.set(fragment);
            };

            return html`
                <sp-field-group class="toggle" id="backgroundColor">
                    <sp-field-label for="backgroundColor">${colorConfig.editorLabel ?? 'Card background color'}</sp-field-label>
                    ${this.renderFieldStatusIndicator(
                        dataField,
                        html`<sp-picker
                            id="backgroundColor"
                            data-field="${dataField}"
                            data-field-state="${this.getFieldState(dataField)}"
                            value="${selectedOption}"
                            data-default-value="${Object.keys(specialValues)[0]}"
                            @change="${handleSpecialValueChange}"
                        >
                            ${Object.keys(specialValues).map(
                                (label) => html`<sp-menu-item value="${label}">${label}</sp-menu-item>`,
                            )}
                        </sp-picker>`,
                        this.#readOnlyField(BADGE_SECTION, dataField, selectedOption),
                    )}
                </sp-field-group>
            `;
        }

        const options = {
            Default: undefined,
            Transparent: 'transparent',
            ...colors,
        };

        const handleBackgroundChange = (e) => {
            const value = e.target.value;
            if (value === 'Default') {
                const fragment = this.fragmentStore.get();
                fragment.updateField(dataField, ['']);
                this.fragmentStore.set(fragment);
            } else if (value === 'Transparent') {
                const fragment = this.fragmentStore.get();
                fragment.updateField(dataField, ['transparent']);
                this.fragmentStore.set(fragment);
            } else {
                this.#handleFragmentUpdate(e);
            }
        };

        return html`
            <sp-field-group class="toggle" id="backgroundColor">
                <sp-field-label for="backgroundColor">Card background color</sp-field-label>
                ${this.renderFieldStatusIndicator(
                    dataField,
                    html`<sp-picker
                        id="backgroundColor"
                        data-field="${dataField}"
                        data-field-state="${this.getFieldState(dataField)}"
                        value="${selectedValue === 'transparent' ? 'Transparent' : selectedValue || 'Default'}"
                        data-default-value="${selectedValue === 'transparent' ? 'Transparent' : selectedValue || 'Default'}"
                        @change="${handleBackgroundChange}"
                    >
                        ${Object.entries(options)
                            .sort(([a], [b]) =>
                                a === 'Default'
                                    ? -1
                                    : b === 'Default'
                                      ? 1
                                      : a === 'Transparent'
                                        ? -1
                                        : b === 'Transparent'
                                          ? 1
                                          : 0,
                            )
                            .map(
                                ([colorName, colorValue]) => html`
                                    <sp-menu-item value="${colorName}">
                                        <div class="menu-item-container">
                                            ${colorName === 'Default'
                                                ? html`<span>Default</span>`
                                                : colorName === 'Transparent'
                                                  ? html`<span>Transparent</span>`
                                                  : html`
                                                        <div class="color-swatch" style="--swatch-bg: var(${colorValue})"></div>
                                                        <span class="color-name-text" title="${colorName}"> ${colorName} </span>
                                                    `}
                                        </div>
                                    </sp-menu-item>
                                `,
                            )}
                    </sp-picker>`,
                    this.#readOnlyField(
                        BADGE_SECTION,
                        dataField,
                        selectedValue === 'transparent' ? 'Transparent' : selectedValue || 'Default',
                    ),
                )}
            </sp-field-group>
        `;
    }
}

customElements.define('merch-card-editor', MerchCardEditor);
