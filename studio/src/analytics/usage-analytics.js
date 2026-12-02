import {
    BASELINE_NAME,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    DICTIONARY_ENTRY_MODEL_ID,
    EDITABLE_FRAGMENT_MODEL_IDS,
    ROOT_PATH,
    SURFACES,
} from '../constants.js';
import { Fragment } from '../aem/fragment.js';
import { isPromoVariationPath } from '../promotions/promotion-model.js';
import { parsePromotionSurfacesFieldValues } from '../promotions/promotion-editor-utils.js';
import { processConcurrently } from '../common/utils/item-loading.js';

const SEARCH_PAGE_SIZE = 50;
const SEARCH_CONCURRENCY = 3;

export const OTHER_BUCKET = 'other';
export const MULTIPLE_BUCKET = 'multiple';
export const NONE_BUCKET = 'none';

const EXTRA_BUCKET_LABELS = {
    [OTHER_BUCKET]: 'Other',
    [MULTIPLE_BUCKET]: 'Multiple surfaces',
    [NONE_BUCKET]: 'No surface',
};

const SURFACE_NAMES = Object.values(SURFACES).map(({ name }) => name);
const SURFACE_LABELS = Object.fromEntries(Object.values(SURFACES).map(({ name, label }) => [name, label]));

/**
 * @typedef {{ key: string, label: string, count: number }} MetricRow
 * @typedef {{ total: number, rows: MetricRow[] }} Metric
 */

/**
 * Surface a DAM path belongs to, taken from the first segment after the MAS root.
 * Unlike getSearchSurface it never falls back to sandbox, so unknown folders are not misattributed.
 * @param {string} [path]
 * @returns {string} a known surface name, or OTHER_BUCKET
 */
export function getPathSurface(path) {
    const prefix = `${ROOT_PATH}/`;
    if (!path?.startsWith(prefix)) return OTHER_BUCKET;
    const [segment] = path.slice(prefix.length).split('/');
    return SURFACE_NAMES.includes(segment) ? segment : OTHER_BUCKET;
}

/**
 * Zero-filled counters for every known surface plus the given extra buckets.
 * @param {string[]} [extraKeys]
 * @returns {Record<string, number>}
 */
export function createBreakdown(extraKeys = [OTHER_BUCKET]) {
    return Object.fromEntries([...SURFACE_NAMES, ...extraKeys].map((key) => [key, 0]));
}

/**
 * Turns a breakdown into rows and a total. Surface rows are always kept, extra rows only when non-zero,
 * so the rows always add up to the total.
 * @param {Record<string, number>} breakdown
 * @returns {Metric}
 */
export function toMetric(breakdown) {
    const rows = Object.entries(breakdown)
        .filter(([key, count]) => SURFACE_NAMES.includes(key) || count > 0)
        .map(([key, count]) => ({ key, label: SURFACE_LABELS[key] ?? EXTRA_BUCKET_LABELS[key] ?? key, count }));
    return { total: rows.reduce((sum, { count }) => sum + count, 0), rows };
}

function countByPathSurface(items) {
    const breakdown = createBreakdown();
    for (const item of items) breakdown[getPathSurface(item.path)] += 1;
    return toMetric(breakdown);
}

/**
 * Classifies a fragment found under a surface root. A promo copy of a grouped variation counts only as promo.
 * @param {{ path: string, model?: { path?: string } }} item
 * @returns {'promoVariation'|'groupedVariation'|'templateBaseline'|'card'|'collection'|null}
 */
export function classifySurfaceFragment(item) {
    const { path } = item;
    if (isPromoVariationPath(path)) return 'promoVariation';
    if (Fragment.isGroupedVariationPath(path)) return 'groupedVariation';
    if (Fragment.isBaselinePath(path)) return path.split('/').pop() === BASELINE_NAME ? 'templateBaseline' : null;
    if (item.model?.path === CARD_MODEL_PATH) return 'card';
    if (item.model?.path === COLLECTION_MODEL_PATH) return 'collection';
    return null;
}

/**
 * @param {Array<{ path: string, model?: { path?: string } }>} items fragments found under surface roots
 * @returns {{ cards: Metric, collections: Metric, groupedVariations: Metric, promoVariations: Metric, templateBaselines: Metric }}
 */
export function summarizeSurfaceFragments(items) {
    const breakdowns = {
        card: createBreakdown(),
        collection: createBreakdown(),
        groupedVariation: createBreakdown(),
        promoVariation: createBreakdown(),
        templateBaseline: createBreakdown(),
    };
    for (const item of items) {
        const kind = classifySurfaceFragment(item);
        if (kind) breakdowns[kind][getPathSurface(item.path)] += 1;
    }
    return {
        cards: toMetric(breakdowns.card),
        collections: toMetric(breakdowns.collection),
        groupedVariations: toMetric(breakdowns.groupedVariation),
        promoVariations: toMetric(breakdowns.promoVariation),
        templateBaselines: toMetric(breakdowns.templateBaseline),
    };
}

/**
 * @param {Array<{ path: string }>} items bulk publish project fragments
 * @returns {Metric}
 */
export function summarizeBulkPublishProjects(items) {
    return countByPathSurface(items);
}

/**
 * Each promotion is counted once: a single known surface goes to that surface, several to 'multiple',
 * none (or only unknown ones) to 'none'.
 * @param {Array<{ fields?: Array<{ name: string, values?: unknown[] }> }>} items promotion fragments
 * @returns {Metric}
 */
export function summarizePromotions(items) {
    const breakdown = createBreakdown([MULTIPLE_BUCKET, NONE_BUCKET]);
    for (const item of items) {
        const values = item.fields?.find((field) => field.name === 'surfaces')?.values;
        const surfaces = parsePromotionSurfacesFieldValues(values).filter((surface) => SURFACE_NAMES.includes(surface));
        if (surfaces.length === 1) breakdown[surfaces[0]] += 1;
        else breakdown[surfaces.length > 1 ? MULTIPLE_BUCKET : NONE_BUCKET] += 1;
    }
    return toMetric(breakdown);
}

/**
 * @param {Array<{ path: string }>} items dictionary entry fragments
 * @returns {Metric}
 */
export function summarizePlaceholders(items) {
    return countByPathSurface(items.filter(({ path }) => path.includes('/dictionary/') && !path.endsWith('/index')));
}

/**
 * Collects every page of a search without touching the Store lists, the fragment cache or the toasts.
 * @param {object} aem
 * @param {object} options search options
 * @param {AbortSignal} signal
 * @returns {Promise<object[]>}
 */
export async function countSearch(aem, options, signal) {
    const items = [];
    for await (const page of aem.sites.cf.fragments.search(options, SEARCH_PAGE_SIZE, { signal })) {
        items.push(...page);
    }
    return items;
}

function searchSurfaces(aem, getOptions, signal) {
    return processConcurrently(SURFACE_NAMES, (surface) => countSearch(aem, getOptions(surface), signal), SEARCH_CONCURRENCY);
}

function loadOnce(shared, key, load) {
    if (!shared.has(key)) shared.set(key, load());
    return shared.get(key);
}

async function loadSurfaceScan({ repository, signal, shared }) {
    const pages = await loadOnce(shared, 'surface-scan', () =>
        searchSurfaces(
            repository.aem,
            (surface) => ({ path: `${ROOT_PATH}/${surface}`, modelIds: EDITABLE_FRAGMENT_MODEL_IDS }),
            signal,
        ),
    );
    return summarizeSurfaceFragments(pages.flat());
}

/**
 * Each metric loads independently. `context` is `{ repository, signal, shared }`, where `shared` is a Map
 * that lets metrics reuse one surface scan per page load. A loader resolves to `{ [columnKey]: Metric }`.
 */
export const USAGE_METRICS = [
    {
        id: 'bulk-publish',
        title: 'Bulk publish projects',
        columns: [{ key: 'projects', label: 'Projects' }],
        async load({ repository, signal }) {
            const pages = await searchSurfaces(
                repository.aem,
                (surface) => ({ path: repository.getBulkPublishParentPath(surface) }),
                signal,
            );
            return { projects: summarizeBulkPublishProjects(pages.flat()) };
        },
    },
    {
        id: 'promotions',
        title: 'Promotion projects',
        columns: [{ key: 'promotions', label: 'Promotions' }],
        async load({ repository, signal }) {
            const items = await countSearch(repository.aem, { path: repository.getPromotionsPath() }, signal);
            return { promotions: summarizePromotions(items) };
        },
    },
    {
        id: 'variations',
        title: 'Grouped vs promo variations',
        columns: [
            { key: 'grouped', label: 'Grouped' },
            { key: 'promo', label: 'Promo' },
        ],
        async load(context) {
            const { groupedVariations, promoVariations } = await loadSurfaceScan(context);
            return { grouped: groupedVariations, promo: promoVariations };
        },
    },
    {
        id: 'templates',
        title: 'Template baselines',
        columns: [{ key: 'baselines', label: 'Baselines' }],
        async load(context) {
            const { templateBaselines } = await loadSurfaceScan(context);
            return { baselines: templateBaselines };
        },
    },
    {
        id: 'fragments',
        title: 'Fragments',
        columns: [
            { key: 'cards', label: 'Cards' },
            { key: 'collections', label: 'Collections' },
            { key: 'placeholders', label: 'Placeholders' },
        ],
        async load(context) {
            const { repository, signal } = context;
            const [{ cards, collections }, placeholderPages] = await Promise.all([
                loadSurfaceScan(context),
                searchSurfaces(
                    repository.aem,
                    (surface) => ({ path: `${ROOT_PATH}/${surface}`, modelIds: [DICTIONARY_ENTRY_MODEL_ID] }),
                    signal,
                ),
            ]);
            return { cards, collections, placeholders: summarizePlaceholders(placeholderPages.flat()) };
        },
    },
];
