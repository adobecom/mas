import { Fragment } from '../aem/fragment.js';
import { getDefaultLocaleCode } from '../../../io/www/src/fragment/locales.js';
import {
    getPromoNameFromPromoVariationPath,
    isPromoVariationPath,
    resolveDefaultPathFromPromoVariation,
} from '../promotions/promotion-model.js';
import { extractLocaleFromPath, extractSurfaceFromPath } from '../utils.js';

/** Tab keys for variation search UI. */
export const VARIATION_SEARCH_TABS = {
    LOCALE: 'locale',
    PROMOTION: 'promotion',
    GROUPED: 'grouped',
};

/**
 * Default locale of the regional locale folder in a fragment path (e.g. `en_CA` → `en_US`), or null
 * when the path sits in a default locale folder. A regional path is a locale variation even without a parent.
 * @param {string} [path]
 * @param {string} [surface] - defaults to the surface in the path
 * @returns {string|null}
 */
export function getRegionalDefaultLocale(path, surface = extractSurfaceFromPath(path)) {
    const localeCode = extractLocaleFromPath(path);
    const defaultLocale = getDefaultLocaleCode(surface, localeCode);
    return defaultLocale && defaultLocale !== localeCode ? defaultLocale : null;
}

/**
 * Classifies a DAM path as a variation and returns the matching search tab.
 * Precedence: promotion, then grouped, then regional locale.
 * @param {string} path
 * @returns {{ isVariation: boolean, tab: string|null }}
 */
export function classifyVariationByPath(path) {
    if (!path) return { isVariation: false, tab: null };
    if (isPromoVariationPath(path)) {
        return { isVariation: true, tab: VARIATION_SEARCH_TABS.PROMOTION };
    }
    if (Fragment.isGroupedVariationPath(path)) {
        return { isVariation: true, tab: VARIATION_SEARCH_TABS.GROUPED };
    }
    if (getRegionalDefaultLocale(path)) {
        return { isVariation: true, tab: VARIATION_SEARCH_TABS.LOCALE };
    }
    return { isVariation: false, tab: null };
}

/**
 * Resolves the default-locale parent path for a regional locale variation.
 * @param {string} path
 * @returns {string|null}
 */
export function resolveLocaleVariationParentPath(path) {
    if (!path) return null;
    const defaultLocale = getRegionalDefaultLocale(path);
    if (!defaultLocale) return null;
    return path.replace(`/${extractLocaleFromPath(path)}/`, `/${defaultLocale}/`);
}

/**
 * Returns all candidate parent paths for a promo variation, ordered most-likely-first.
 * The caller should try each in turn and fall back to the next on a missing fragment.
 * @param {string} path
 * @returns {string[]}
 */
export function resolvePromoVariationParentPath(path) {
    if (!path) return [];
    const promoName = getPromoNameFromPromoVariationPath(path);
    if (!promoName) return [];
    return resolveDefaultPathFromPromoVariation(path, promoName);
}
