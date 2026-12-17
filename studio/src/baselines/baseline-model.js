import {
    AEM_TAG_PATH_PRODUCT_CODE_ROOT,
    BASELINE_NAME,
    BASELINES_FOLDER,
    COMPAT_VERSION,
    MAS_PRODUCT_CODE_PREFIX,
    ROOT_PATH,
    TAG_MERCH_CARD,
    TAG_MODEL_ID_MAPPING,
} from '../constants.js';
import Store from '../store.js';
import { Fragment, ICON_FIELDS } from '../aem/fragment.js';
import { normalizeTagId } from '../aem/tag-id-utils.js';
import { getFragmentByPathOrNull } from '../common/utils/fragment-api.js';
import { loadOfferData } from '../common/utils/item-loading-browser.js';
import { loadProjectList, mergePendingProjects, trackPendingProject } from '../common/utils/project-list-utils.js';
import { FragmentStore } from '../reactivity/fragment-store.js';
import { DEFAULT_CONTEXT } from '../../libs/fragment-client.js';
import { getDefaultLocaleCode } from '../../../io/www/src/fragment/locales.js';
import { getOfferBaseline } from '../../../io/www/src/fragment/transformers/offer.js';
import { MERGE_CONFIG, NON_INHERITED_FIELDS } from '../../../io/www/src/fragment/transformers/customize.js';
import { normalizeExplicitEmptyInFields } from '../../../io/www/src/fragment/utils/explicit-empty.js';

export const DEFAULT_MARKET_SEGMENT = 'com';
const MARKET_SEGMENTS_TAG_ROOT = '/content/cq:tags/mas/market_segments';
const PRODUCT_ARRANGEMENT_CODE_TAG_ROOT = '/content/cq:tags/mas/product_arrangement_code';
const LOADED_PATH_META = 'loadedPath';

export const getBaselinesPath = ({ surface, locale }) => `${ROOT_PATH}/${surface}/${locale}/${BASELINES_FOLDER}`;

const BASELINE_LAYERS = [
    ['offerBaseline', 'offer'],
    ['fragmentBaseline', 'template'],
    ['fragmentSegmentBaseline', 'segment'],
];

export const CARD_OWN_FIELDS = new Set([...NON_INHERITED_FIELDS, 'variant']);

export const buildBaselineFolderPath = ({ surface, locale, template, productArrangementCode, marketSegment }) => {
    const folder = `${getBaselinesPath({ surface, locale })}/${template}/${productArrangementCode}`;
    const segment = marketSegment?.toLowerCase();
    return segment && segment !== DEFAULT_MARKET_SEGMENT ? `${folder}/${segment}` : folder;
};

const BASELINE_PATH = new RegExp(
    `/${BASELINES_FOLDER}/(?<template>[^/]+)/(?<productArrangementCode>[^/]+)(?:/(?<marketSegment>[^/]+))?/[^/]+$`,
);

/**
 * Template, PA code & market segment override (`undefined` for the default segment) of a baseline fragment path, the
 * inverse of `buildBaselineFolderPath`; `null` for any other path.
 */
export const parseBaselinePath = (path) => {
    const groups = path?.match(BASELINE_PATH)?.groups;
    return groups ? { ...groups } : null;
};

/**
 * Reads the list columns of a baseline from its folder path (<template>/<PA code>[/<segment>]) and tags.
 * @param {Fragment} fragment
 * @returns {{ productCode: string, productArrangementCode: string, marketSegment: string, template: string }}
 */
export function getBaselineInfo(fragment) {
    const [template, productArrangementCode, segment] = fragment.path.split(`/${BASELINES_FOLDER}/`)[1].split('/').slice(0, -1);
    const productCodeTag = (fragment.tags ?? []).map(normalizeTagId).find((tagId) => tagId.startsWith(MAS_PRODUCT_CODE_PREFIX));
    return {
        productCode: productCodeTag?.slice(MAS_PRODUCT_CODE_PREFIX.length).toUpperCase() ?? '',
        productArrangementCode,
        marketSegment: (segment ?? DEFAULT_MARKET_SEGMENT).toUpperCase(),
        template: fragment.variant || template,
    };
}

/**
 * Loads the baselines into the supplied list or `Store.baselines.list`, keeping created ones AEM has not indexed yet.
 * Rows of a previous surface or locale are cleared so the skeleton shows while the new folder loads.
 * @param {object} repository - mas-repository element
 * @param {{ surface: string, locale: string, list?: { data: object, loading: object } }} context
 * @param {AbortController} abortController
 * @returns {Promise<boolean>} true when the results were published
 */
export async function loadBaselines(repository, { surface, locale, list = Store.baselines.list }, abortController) {
    const { data, loading } = list;
    if (!surface) {
        data.removeMeta(LOADED_PATH_META);
        data.set([]);
        loading.set(false);
        return false;
    }
    const path = getBaselinesPath({ surface, locale });
    if (data.getMeta(LOADED_PATH_META) !== path) {
        data.setMeta(LOADED_PATH_META, path);
        data.set([]);
    }
    return loadProjectList(repository, {
        path,
        list,
        abortController,
        errorMessage: 'Could not load baselines.',
        transform: (stores) =>
            mergePendingProjects(
                data,
                stores.filter((store) => store.get().fragmentName === BASELINE_NAME),
                path,
            ),
    });
}

export const buildBaselineTags = ({ productCode, marketSegment, productArrangementCode }) =>
    [
        [AEM_TAG_PATH_PRODUCT_CODE_ROOT, productCode],
        [MARKET_SEGMENTS_TAG_ROOT, marketSegment || DEFAULT_MARKET_SEGMENT],
        [PRODUCT_ARRANGEMENT_CODE_TAG_ROOT, productArrangementCode],
    ]
        .filter(([, value]) => value)
        .map(([root, value]) => `${root}/${value.toLowerCase()}`);

export async function filterExistingTags(tagsApi, tags) {
    const existing = await Promise.all(tags.map((tag) => tagsApi.exists(tag)));
    return tags.filter((tag, index) => existing[index]);
}

export async function prepareBaselineFolder(fragmentsApi, baseline) {
    const folder = buildBaselineFolderPath(baseline);
    await fragmentsApi.ensureFolderExists(folder);
    const existing = await getFragmentByPathOrNull(fragmentsApi, `${folder}/${BASELINE_NAME}`);
    return { folder, exists: Boolean(existing) };
}

/**
 * PA code, market segment & product code of an offer: read from an OST offer, else resolved from its selector.
 * @param {string} offerSelectorId
 * @param {object} offer - OST offer, `{}` when only the selector is known
 * @param {{ timeoutMs?: number, cache?: Map }} [options] - `cache` is shared with `loadOfferData` so each selector is
 * resolved once
 */
export async function resolveBaselineOffer(offerSelectorId, offer, { timeoutMs, cache } = {}) {
    if (offer.productArrangementCode) {
        return {
            productArrangementCode: offer.productArrangementCode,
            marketSegment: offer.market_segments?.[0],
            productCode: offer.product_code,
            commitment: offer.commitment,
            term: offer.term,
        };
    }
    const resolvedOffer = await loadOfferData({}, { fallbackWcsOsi: offerSelectorId, timeoutMs, cache });
    return {
        productArrangementCode: resolvedOffer?.productArrangementCode,
        marketSegment: resolvedOffer?.marketSegments?.[0],
        productCode: resolvedOffer?.productArrangement?.productCode,
        commitment: resolvedOffer?.commitment,
        term: resolvedOffer?.term,
    };
}

/**
 * Creates the baseline card of a template & PA code [& market segment] unless it exists.
 * @param {object} repository - mas-repository element
 * @param {{ title: string, osi: string, fields?: Array }} baseline - `fields` seed the baseline content (AEM field
 * format); a seeded `cardTitle` replaces the title
 * @param {{ withToast?: boolean }} [options]
 */
export async function createBaseline(repository, { title, osi, fields, ...baseline }, { withToast = true } = {}) {
    const { folder, exists } = await prepareBaselineFolder(repository.aem.sites.cf.fragments, baseline);
    if (exists) return { exists };
    const tags = await filterExistingTags(repository.aem.tags, buildBaselineTags(baseline));
    const data = { osi, cardTitle: title, variant: baseline.template, compatVersion: COMPAT_VERSION };
    for (const { name } of fields ?? []) delete data[name];
    const fragment = await repository.createFragment(
        {
            modelId: TAG_MODEL_ID_MAPPING[TAG_MERCH_CARD],
            title,
            name: BASELINE_NAME,
            parentPath: folder,
            tags,
            ...(fields && { fields }),
            data,
        },
        withToast,
    );
    if (fragment?.id) {
        const store = new FragmentStore(fragment);
        trackPendingProject(Store.baselines.list.data, store);
        Store.baselines.list.data.set((list) => [store, ...list]);
    }
    return { folder, fragment, tags };
}

export const hasContent = (values = []) => values.some((value) => value !== '' && value !== null && value !== undefined);

const toAuthorFragment = ({ fields, ...offerBaseline }) => ({
    ...offerBaseline,
    fields: Object.entries(fields).map(([name, value]) => ({
        name,
        multiple: Array.isArray(value),
        values: Array.isArray(value) ? value : [value],
    })),
});

/**
 * Baselines a card would inherit from (ADR CONT-26005), looked up like the `offer` transformer does: in the default locale
 * of the card locale, for the PA code & market segment of its offer and its template. `null` without offer, template or
 * PA code; each missing baseline is `null`. Also returns the PA code & market segment they were looked up with.
 */
export async function findCardBaselines(fragmentsApi, { surface, locale, osi, template }) {
    const defaultLocale = getDefaultLocaleCode(surface, locale);
    if (!osi || !template || !defaultLocale) return null;
    const { productArrangementCode, marketSegment } = await resolveBaselineOffer(osi, {});
    if (!productArrangementCode) return null;
    const folder = { surface, locale: defaultLocale, template, productArrangementCode };
    const templatePath = `${buildBaselineFolderPath(folder)}/${BASELINE_NAME}`;
    const segmentPath = `${buildBaselineFolderPath({ ...folder, marketSegment })}/${BASELINE_NAME}`;
    const [offerBaseline, fragmentBaseline, fragmentSegmentBaseline] = await Promise.all([
        getOfferBaseline({ ...DEFAULT_CONTEXT, defaultLocale }, productArrangementCode),
        getFragmentByPathOrNull(fragmentsApi, templatePath),
        segmentPath === templatePath ? null : getFragmentByPathOrNull(fragmentsApi, segmentPath),
    ]);
    return {
        productArrangementCode,
        marketSegment,
        offerBaseline: offerBaseline ? toAuthorFragment(offerBaseline) : null,
        fragmentBaseline,
        fragmentSegmentBaseline,
    };
}

/**
 * Merges a card's baselines into one parent fragment, with the same layering as `applyBaselines` in the `customize`
 * transformer: offer < template < segment, field by field; empty values inherit, the explicit_empty sentinel clears; the
 * icon & its alt text only come from the highest layer setting an icon (or a higher one), so an icon never gets the alt
 * text of a lower layer. Card identity & system fields never come from a baseline. Arrays listed in the `MERGE_CONFIG`
 * of the effective variant (card, else highest
 * baseline) are concatenated across baselines, as `deepMerge` does; their source is the highest contributing baseline.
 * `variant` is that effective variant, for the card to merge its own arrays with. `null` when no baseline provides any
 * field.
 * @returns {{ fragment: Fragment, sources: Record<string, 'offer' | 'template' | 'segment'>, variant?: string } | null}
 */
export function buildBaselineParent(baselines, card) {
    const fieldValues = (layer, fieldName) => layer?.fields.find(({ name }) => name === fieldName)?.values;
    const layers = [...BASELINE_LAYERS.map(([key]) => baselines[key]), card];
    const iconLayer = layers.findLastIndex((layer) => hasContent(fieldValues(layer, 'mnemonicIcon')));
    const variant = [card, baselines.fragmentSegmentBaseline, baselines.fragmentBaseline, baselines.offerBaseline]
        .map((layer) => fieldValues(layer, 'variant')?.[0])
        .find(Boolean);
    const arraysToMerge = MERGE_CONFIG[variant]?.arraysToMerge ?? [];
    const fields = new Map();
    const sources = {};
    for (const [index, [key, source]] of BASELINE_LAYERS.entries()) {
        for (const field of baselines[key]?.fields ?? []) {
            if (CARD_OWN_FIELDS.has(field.name) || !hasContent(field.values)) continue;
            if (index < iconLayer && ICON_FIELDS.has(field.name)) continue;
            const lower = arraysToMerge.includes(field.name) && fields.get(field.name);
            fields.set(field.name, lower ? { ...field, values: [...lower.values, ...field.values] } : field);
            sources[field.name] = source;
        }
    }
    if (!fields.size) return null;
    return {
        fragment: new Fragment({ fields: normalizeExplicitEmptyInFields([...fields.values()]), tags: [] }),
        sources,
        variant,
    };
}
