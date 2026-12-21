import { odinUrl, odinReferences, REFERENCES } from '../utils/paths.js';
import {
    COLLECTION_MODEL_ID,
    fetch,
    geoMatchScore,
    getCountry,
    getFragmentId,
    getRegionalLocale,
    getRequestInfos,
    markDegraded,
    matchesGeo,
    MINUTE,
} from '../utils/common.js';
import { log, logDebug } from '../utils/log.js';
import { supportsCountdown } from '../utils/countdown.js';
import { getDictionary } from './replace.js';

const SETTINGS_ID_PATH = 'settings/index';
const CONFIG_CACHE_TTL = 5 * MINUTE;

/**
 * Available setting name definitions.
 */
export const PLACEHOLDER_REMAP_SETTING = 'placeholderRemap';

export const SETTING_NAME_DEFINITIONS = [
    { name: 'addon', valueType: 'optional-text', editor: 'addon' },
    { name: 'secureLabel', valueType: 'optional-text', editor: 'text', propertyName: 'showSecureLabel' },
    { name: 'displayAnnual', valueType: 'boolean' },
    { name: 'displayPlanType', valueType: 'boolean', propertyName: 'showPlanType' },
    { name: 'displayCancellationPolicy', valueType: 'boolean', propertyName: 'showCancellationPolicy' },
    { name: 'quantitySelect', valueType: 'optional-text', editor: 'quantity-select' },
    { name: 'hideTrialCTAs', valueType: 'boolean' },
    { name: 'hideEduDisclaimer', valueType: 'boolean' },
    { name: 'additionalModalTriggers', valueType: 'boolean' },
    { name: PLACEHOLDER_REMAP_SETTING, valueType: 'text' },
];

export const SETTING_NAME_BY_VALUE = new Map(SETTING_NAME_DEFINITIONS.map((definition) => [definition.name, definition]));

let settingsCache;

export function clearSettingsCache(preview = false) {
    if (preview) {
        console.log('Clearing settings preview cache');
        Object.keys(localStorage).forEach((key) => {
            if (key.startsWith('settings-')) {
                localStorage.removeItem(key);
            }
        });
    } else {
        settingsCache = undefined;
    }
}

async function cacheKey(context) {
    const { surface } = await getRequestInfos(context);
    return `settings-${surface}`;
}

async function getCachedSettings(context) {
    const key = await cacheKey(context);
    const cacheEntry = context.preview ? JSON.parse(localStorage.getItem(key)) : settingsCache?.[key];
    if (cacheEntry) {
        cacheEntry.isExpired = Date.now() - cacheEntry.timestamp > CONFIG_CACHE_TTL;
        return cacheEntry;
    }
    return null;
}

async function cache(context, settings) {
    const key = await cacheKey(context);
    const cacheEntry = {
        settings,
        timestamp: Date.now(),
    };
    if (context.preview) {
        localStorage.setItem(key, JSON.stringify(cacheEntry));
    } else {
        settingsCache = settingsCache || {};
        settingsCache[key] = cacheEntry;
    }
    return settings;
}

async function getSettingsId(context) {
    const { surface } = await getRequestInfos(context);
    if (!surface) return { status: 400, message: 'surface not available' };
    const { preview } = context;
    const settingsUrl = odinUrl(surface, { fragmentPath: SETTINGS_ID_PATH, preview });
    const { id, status, message } = await getFragmentId(context, settingsUrl, 'settings-id');
    if (status != 200) {
        return { status, message };
    }
    return { status: 200, id };
}

function normalizeBoolean(value) {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
}

export function extractValue(entry, fragment) {
    const definition = SETTING_NAME_BY_VALUE.get(entry.name);
    const propertyName = definition?.propertyName || entry.name;
    const localeValue = fragment.fields?.[propertyName];
    let booleanValue = normalizeBoolean(entry.booleanValue);
    let textValue = entry.textValue;
    if (typeof localeValue !== 'undefined') {
        if (['boolean', 'optional-text'].includes(entry.valuetype)) {
            booleanValue = normalizeBoolean(localeValue);
        }
        if (entry.valuetype === 'optional-text' && normalizeBoolean(localeValue) === false) {
            textValue = '';
        }
        if (entry.valuetype === 'text') {
            textValue = localeValue;
        }
    }
    switch (entry.valuetype) {
        case 'boolean':
            return booleanValue;
        case 'richText':
            return entry.richTextValue;
        case 'text':
            return textValue;
        case 'optional-text':
            return booleanValue ? textValue : '';
        default:
            return booleanValue;
    }
}

export function hasOverrideScope(entry = {}) {
    return ['templates', 'locales', 'geos', 'tags'].some((field) => entry[field]?.length > 0);
}

export function collectSettingEntries(settingFragment) {
    const entries = Object.values(settingFragment.references ?? {})
        .map(({ value }) => value.fields)
        .filter((fields) => fields?.name);
    const unscopedSettings = new Set(entries.filter((entry) => !hasOverrideScope(entry)).map((entry) => entry.name));
    const grouped = {};

    for (const fields of entries) {
        const { name } = fields;
        const locales = fields.locales ?? [];
        const geos = fields.geos ?? [];
        const normalizedFields = { ...fields, locales, geos };
        if (!grouped[name]) grouped[name] = { default: null, override: [] };
        if (
            locales.length > 0 ||
            geos.length > 0 ||
            fields.tags?.length > 0 ||
            (fields.templates?.length > 0 && unscopedSettings.has(name))
        ) {
            grouped[name].override.push(normalizedFields);
        } else {
            grouped[name].default = normalizedFields;
        }
    }

    return grouped;
}

export async function getSettings(context) {
    /* c8 ignore next 1 */
    if (context.hasExternalSettings) return context.settings;
    const cachedSettings = await getCachedSettings(context);
    if (cachedSettings && !cachedSettings.isExpired) return cachedSettings.settings;
    // a transient failure serves the expired settings when there are some, and otherwise degrades the response; a
    // 404 (no settings for the surface) is not a failure
    const failed = (status) => {
        if (status < 500 && status !== 429) return null;
        if (cachedSettings) return cachedSettings.settings;
        markDegraded(context, 'settings');
        return null;
    };
    const { id, status } = await getSettingsId(context);
    if (!id) return failed(status);
    const response = await fetch(odinReferences(id, context.preview, REFERENCES.ALL), context, 'settings');

    if (response.status !== 200) {
        logDebug(() => 'Failed to fetch settings fragment', context);
        return failed(response.status);
    }

    const settings = collectSettingEntries(response.body);
    return await cache(context, settings);
}

async function init(initContext) {
    return await getSettings(initContext);
}

export function resolveSettingEntry(fragment, locale, setting, country) {
    const defaultEntry = setting.default;
    if (!defaultEntry) return null;
    const template = fragment.fields?.variant;
    if (defaultEntry.templates?.length > 0 && !defaultEntry.templates.includes(template)) {
        const definition = SETTING_NAME_BY_VALUE.get(defaultEntry.name);
        const fragmentValue = fragment.fields[definition?.propertyName || definition?.name];
        if (typeof fragmentValue !== 'undefined') {
            const isBoolean = 'boolean' === typeof normalizeBoolean(fragmentValue);
            const entry = {
                ...defaultEntry,
                templates: [],
                [isBoolean ? 'booleanValue' : 'textValue']: fragmentValue,
            };
            if (!isBoolean) entry.booleanValue = true;
            return entry;
        }
        return null;
    }
    const fragmentTags = fragment.fields?.tags ?? [];
    const filtered = setting.override
        .map((overrideSetting) => ({
            overrideSetting,
            geo: overrideGeoMatch(overrideSetting, { locale, country }),
        }))
        .filter(({ overrideSetting, geo }) => {
            const tagsOk =
                !overrideSetting.tags ||
                overrideSetting.tags.length === 0 ||
                overrideSetting.tags.some((tag) => fragmentTags.includes(tag));
            const templateOk =
                !overrideSetting.templates ||
                overrideSetting.templates.length === 0 ||
                overrideSetting.templates.includes(template);
            return hasOverrideScope(overrideSetting) && geo !== null && tagsOk && templateOk;
        });
    if (filtered.length === 0) return defaultEntry;
    let bestMatch;
    if (filtered.length === 1) {
        bestMatch = filtered[0].overrideSetting;
    } else {
        let maxScore = -1;
        for (const { overrideSetting, geo } of filtered) {
            const tagMatches = overrideSetting.tags?.filter((tag) => fragmentTags.includes(tag)).length ?? 0;
            const score = geoMatchScore(geo) * 10 + tagMatches;
            if (score > maxScore) {
                maxScore = score;
                bestMatch = overrideSetting;
            }
        }
    }
    return { ...defaultEntry, ...bestMatch };
}

function overrideGeoMatch(overrideSetting, { locale, country }) {
    if (overrideSetting.geos?.length > 0) {
        return matchesGeo(overrideSetting.geos, { regionLocale: locale, country });
    }
    if (overrideSetting.locales?.length > 0) {
        return overrideSetting.locales.includes(locale) ? { region: true, country: false } : null;
    }
    return undefined;
}

export function parsePlaceholderRemap(textValue) {
    const remaps = {};
    if (!textValue) return remaps;
    for (const line of textValue.split('\n')) {
        const [from, to] = line.split(':').map((part) => part.trim());
        if (from && to) remaps[from] = to;
    }
    return remaps;
}

export function applyPlaceholderRemaps(fragment, remaps, context) {
    const entries = Object.entries(remaps);
    if (!fragment?.fields || entries.length === 0) return;
    const escaped = entries.map(([from]) => from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(`{{\\s*(${escaped.join('|')})\\s*}}`, 'g');
    const fieldsString = JSON.stringify(fragment.fields).replace(pattern, (match, key) => `{{${remaps[key]}}}`);
    try {
        fragment.fields = JSON.parse(fieldsString);
    } catch {
        log(`placeholderRemap produced invalid JSON for fragment ${fragment.id}; leaving fields unchanged`, context);
    }
}

function applySettings(context, fragment, locale, settings, country) {
    const remaps = {};
    for (const key of Object.keys(settings)) {
        const entry = resolveSettingEntry(fragment, locale, settings[key], country);
        if (!entry) continue;
        if (entry.name === PLACEHOLDER_REMAP_SETTING) {
            // remap is a field-rewrite directive, not a card setting: collect it and skip the settings write
            Object.assign(remaps, parsePlaceholderRemap(extractValue(entry, fragment)));
            continue;
        }
        fragment.settings = {
            ...fragment.settings,
            [entry.name]: extractValue(entry, fragment),
        };
    }
    applyPlaceholderRemaps(fragment, remaps, context);
    //temporary fix waiting for MWPW-189860 to be implemented
    if (fragment?.fields?.perUnitLabel) {
        fragment.priceLiterals ??= {};
        fragment.priceLiterals.perUnitLabel = fragment.fields.perUnitLabel;
    }
    logDebug(() => `Applying settings for fragment ${fragment.id}: ${JSON.stringify(fragment.settings)}`, context);
}

function applyCollectionSettings(context, locale, settings, country) {
    if (context.body?.references) {
        Object.entries(context.body.references).forEach(([key, ref]) => {
            if (ref && ref.type === 'content-fragment') {
                applySettings(context, ref.value, locale, settings, country);
            }
        });
    }

    context.body.placeholders = {
        searchText: '{{coll-search-text}}',
        filtersText: '{{coll-filters-text}}',
        sortText: '{{coll-sort-text}}',
        popularityText: '{{coll-popularity-text}}',
        alphabeticallyText: '{{coll-alphabetically-text}}',
        noResultsText: '{{coll-no-results-text}}',
        plansSidenavTitle: '{{coll-plans-sidenav-title}}',
        catalogSidenavTitle: '{{coll-catalog-sidenav-title}}',
        catalogSidenavClose: '{{coll-catalog-sidenav-close}}',
        catalogSpecialOffersAlt: '{{catalog-special-offers-alt}}',
        sidenavFilterCategories: '{{sidenav-filter-categories}}',
        sidenavResources: '{{sidenav-resources}}',
        resultText: '{{coll-result-text}}',
        resultsText: '{{coll-results-text}}',
        resultMobileText: '{{coll-result-mobile-text}}',
        resultsMobileText: '{{coll-results-mobile-text}}',
        searchResultText: '{{coll-search-result-text}}',
        searchResultsText: '{{coll-search-results-text}}',
        searchResultMobileText: '{{coll-search-result-mobile-text}}',
        searchResultsMobileText: '{{coll-search-results-mobile-text}}',
        noSearchResultsText: '{{coll-no-search-results-text}}',
        noSearchResultsMobileText: '{{coll-no-search-results-mobile-text}}',
        showMoreText: '{{coll-show-more-text}}',
        allFilters: '{{coll-all-filters-text}}',
        filtersCategory: '{{coll-filters-category-text}}',
        filtersApplied: '{{coll-filters-applied-text}}',
        filtersResults: '{{coll-filters-results-text}}',
        filtersReset: '{{coll-filters-reset-text}}',
    };

    context.dictionary = {
        ...context?.dictionary,
        'coll-filter': '<span data-placeholder=\\"filter\\"></span>',
        'coll-result-count': '<span data-placeholder=\\"resultCount\\"></span>',
        'coll-search-term': '<span data-placeholder=\\"searchTerm\\"></span>',
    };

    context.body.settings = context.body.settings || {};
    // A `{{coll-tag-filter-<key>}}` placeholder per tag namespace and leaf, so
    // authors label groups and checkboxes from the dictionary. The key mirrors
    // Studio's normalizeKey so `market_segments` -> `coll-tag-filter-marketsegments`.
    const placeholderKey = (key) =>
        key
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-]/g, '');
    const tagKeys = new Set();
    for (const tag of context.body.fields?.tagFilters ?? []) {
        const parts = tag.replace(/^mas:/, '').split('/');
        if (parts.length < 2) continue;
        tagKeys.add(parts[0]);
        tagKeys.add(parts[parts.length - 1]);
    }
    context.body.settings.tagLabels =
        Object.fromEntries([...tagKeys].map((key) => [key, `{{coll-tag-filter-${placeholderKey(key)}}}`])) || {};
}

// Dictionary tokens published per feature into body.placeholders. `replace` resolves them.
const PLACEHOLDER_TEMPLATES = {
    edu: {
        whatsIncludedLabel: '{{whats-included}}',
        eduDisclaimer: '{{edu-disclaimer}}',
    },
    // Authored as "Ends in {{countdown-day}}, {{countdown-hour}}, {{countdown-minute}}!", units come from replace.js.
    countdown: { countdownTimerText: '{{countdown-timer-text}}' },
    whatsIncludedToggle: { whatsIncludedToggleLabel: '{{see-whats-included}}' },
    license: { licenseLabel: '{{license-label}}|{{licenses-label}}' },
};

const supportsWhatsIncludedToggle = (variant) => variant === 'pro';

const supportsLicenseLabel = (variant) => ['pro', 'bizpro'].includes(variant);

const addPlaceholders = (target, templates) => {
    target.placeholders = { ...target.placeholders, ...templates };
};

const supportsEdu = (variant, fields) => variant === 'pro' && fields?.size === 'edu';

// Edu "whats-included" chrome tokens (sub-label + disclaimer); pro.js places the resolved strings client-side.
// The card's own hideEduDisclaimer wins, falling back to the collection's.
const eduTemplatesFor = (body) => (target) => {
    if (!(target.settings?.hideEduDisclaimer ?? body.settings?.hideEduDisclaimer)) return PLACEHOLDER_TEMPLATES.edu;
    const { eduDisclaimer, ...withoutDisclaimer } = PLACEHOLDER_TEMPLATES.edu;
    return withoutDisclaimer;
};

// A collection card is hydrated from its own reference, so it carries the templates too.
// `templates` is an object, or a function returning the templates for a given target.
// With bodyRequiresSupportedCard, a collection without any supported card gets nothing.
function addPlaceholdersToCards(body, supports, templates, { bodyRequiresSupportedCard = false } = {}) {
    const templatesFor = (target) => (typeof templates === 'function' ? templates(target) : templates);
    if (body?.model?.id !== COLLECTION_MODEL_ID) {
        if (supports(body?.fields?.variant, body?.fields)) addPlaceholders(body, templatesFor(body));
        return;
    }
    const cards = Object.values(body.references ?? {})
        .map((ref) => ref?.value)
        .filter((card) => supports(card?.fields?.variant, card?.fields));
    if (bodyRequiresSupportedCard && cards.length === 0) return;
    for (const target of [body, ...cards]) addPlaceholders(target, templatesFor(target));
}

function applyPriceLiterals(fragment) {
    if (fragment) {
        fragment.priceLiterals = {
            recurrenceLabel: '{{price-literal-recurrence-label}}',
            recurrenceAriaLabel: '{{price-literal-recurrence-aria-label}}',
            perUnitLabel: '{{price-literal-per-unit-label}}',
            perUnitAriaLabel: '{{price-literal-per-unit-aria-label}}',
            freeLabel: '{{price-literal-free-label}}',
            freeAriaLabel: '{{price-literal-free-aria-label}}',
            taxExclusiveLabel: '{{price-literal-tax-exclusive-label}}',
            taxInclusiveLabel: '{{price-literal-tax-inclusive-label}}',
            alternativePriceAriaLabel: '{{price-literal-alternative-price-aria-label}}',
            strikethroughAriaLabel: '{{price-literal-strikethrough-aria-label}}',
            planTypeLabel: '{{price-literal-plan-type-label}}',
            priceUnavailableLabel: '{{price-literal-price-unavailable-label}}',
            buyNow: '{{buy-now}}',
        };
    }
}

async function applyCancellationPolicy(fragment, context) {
    const enabled = normalizeBoolean(fragment?.fields?.showCancellationPolicy ?? fragment?.settings?.displayCancellationPolicy);
    if (enabled === undefined) return;
    fragment.settings = { ...fragment.settings, displayCancellationPolicy: enabled };
    if (enabled !== true) return;
    fragment.priceLiterals ??= {};
    const dictionary = { ...((await context.promises?.replace) ?? (await getDictionary(context))), ...context.dictionary };
    for (const placeholder of Object.keys(dictionary)) {
        if (!placeholder.startsWith('price-literal-cancellation-policy-')) continue;
        const key = placeholder.replace('price-literal-cancellation-policy-', 'cancellationPolicy-');
        fragment.priceLiterals[key] = `{{${placeholder}}}`;
    }
}

async function settings(context) {
    applyPriceLiterals(context.body);

    const settings = await context.promises?.settings;

    logDebug(() => `Settings transformer: fetched settings ${JSON.stringify(settings)}`, context);

    const { body } = context;
    const locale = getRegionalLocale(context);
    const country = getCountry(context);

    if (settings) {
        if (body?.model?.id === COLLECTION_MODEL_ID) {
            applyCollectionSettings(context, locale, settings, country);
        } else {
            applySettings(context, body, locale, settings, country);
        }
    }

    await applyCancellationPolicy(body, context);
    if (body?.model?.id === COLLECTION_MODEL_ID) {
        for (const ref of Object.values(body.references ?? {})) {
            if (ref?.type === 'content-fragment') await applyCancellationPolicy(ref.value, context);
        }
    }

    addPlaceholdersToCards(body, supportsEdu, eduTemplatesFor(body), { bodyRequiresSupportedCard: true });
    addPlaceholdersToCards(body, supportsCountdown, PLACEHOLDER_TEMPLATES.countdown);
    addPlaceholdersToCards(body, supportsWhatsIncludedToggle, PLACEHOLDER_TEMPLATES.whatsIncludedToggle);
    addPlaceholdersToCards(body, supportsLicenseLabel, PLACEHOLDER_TEMPLATES.license);

    return context;
}

export const transformer = {
    name: 'settings',
    init,
    process: settings,
};
export { applyCollectionSettings };
