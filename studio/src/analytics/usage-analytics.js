import {
    BASELINE_NAME,
    BASELINES_FOLDER,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    DICTIONARY_ENTRY_MODEL_ID,
    EDITABLE_FRAGMENT_MODEL_IDS,
    PROMOTIONS_PATH_PREFIX,
    PZN_FOLDER,
    ROOT_PATH,
    SURFACES,
} from '../constants.js';
import { Fragment } from '../aem/fragment.js';
import { isPromoVariationPath } from '../promotions/promotion-model.js';
import { parsePromotionSurfacesFieldValues } from '../promotions/promotion-editor-utils.js';
import { processConcurrently } from '../common/utils/item-loading.js';
import { fetchUsageActivity } from './usage-events.js';

const SEARCH_PAGE_SIZE = 50;
const SEARCH_CONCURRENCY = 3;

export const OTHER_BUCKET = 'other';
export const NONE_BUCKET = 'none';

const EXTRA_BUCKET_LABELS = {
    [OTHER_BUCKET]: 'Other',
    [NONE_BUCKET]: 'No surface',
};

const SURFACE_NAMES = Object.values(SURFACES).map(({ name }) => name);
const SURFACE_LABELS = Object.fromEntries(Object.values(SURFACES).map(({ name, label }) => [name, label]));
const DEFAULT_FRAGMENT_EXCLUSIONS =
    `^(?:.*/(?:${PZN_FOLDER}|${BASELINES_FOLDER})/.*|` + `${ROOT_PATH}/[\\w-]+/[\\w-]+/${PROMOTIONS_PATH_PREFIX}.*)$`;
const FRAGMENT_COUNT_COLUMNS = [
    { key: 'cards', label: 'All cards', modelPath: CARD_MODEL_PATH },
    { key: 'collections', label: 'All collections', modelPath: COLLECTION_MODEL_PATH },
    { key: 'defaultCards', label: 'Default cards', modelPath: CARD_MODEL_PATH, excludePaths: DEFAULT_FRAGMENT_EXCLUSIONS },
    {
        key: 'defaultCollections',
        label: 'Default collections',
        modelPath: COLLECTION_MODEL_PATH,
        excludePaths: DEFAULT_FRAGMENT_EXCLUSIONS,
    },
    {
        key: 'placeholders',
        label: 'Placeholders',
        modelPath: atob(DICTIONARY_ENTRY_MODEL_ID),
        excludePaths: '^(?:(?!.*\\/dictionary\\/).*|.*/index)$',
    },
];

/**
 * @typedef {{ key: string, label: string, count: number|null }} MetricRow
 * @typedef {{ total: number|null, rows: MetricRow[] }} Metric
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
 * Turns a breakdown into rows and a total. An explicit total supports overlapping surface membership.
 * @param {Record<string, number>} breakdown
 * @param {number} [total] unique overall count when surface rows overlap
 * @returns {Metric}
 */
export function toMetric(breakdown, total) {
    const rows = Object.entries(breakdown)
        .filter(([key, count]) => SURFACE_NAMES.includes(key) || count > 0)
        .map(([key, count]) => ({ key, label: SURFACE_LABELS[key] ?? EXTRA_BUCKET_LABELS[key] ?? key, count }));
    return { total: total ?? rows.reduce((sum, { count }) => sum + count, 0), rows };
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
 * Card and collection totals include variations and baselines; the default counts exclude them.
 * @returns {Record<string, Metric>}
 */
export function summarizeSurfaceFragments(items) {
    const breakdowns = {
        card: createBreakdown(),
        collection: createBreakdown(),
        defaultCard: createBreakdown(),
        defaultCollection: createBreakdown(),
        groupedVariation: createBreakdown(),
        promoVariation: createBreakdown(),
        templateBaseline: createBreakdown(),
    };
    for (const item of items) {
        const surface = getPathSurface(item.path);
        if (item.model?.path === CARD_MODEL_PATH) breakdowns.card[surface] += 1;
        if (item.model?.path === COLLECTION_MODEL_PATH) breakdowns.collection[surface] += 1;
        const kind = classifySurfaceFragment(item);
        if (kind === 'card') breakdowns.defaultCard[surface] += 1;
        else if (kind === 'collection') breakdowns.defaultCollection[surface] += 1;
        else if (kind) breakdowns[kind][surface] += 1;
    }
    return {
        cards: toMetric(breakdowns.card),
        collections: toMetric(breakdowns.collection),
        defaultCards: toMetric(breakdowns.defaultCard),
        defaultCollections: toMetric(breakdowns.defaultCollection),
        groupedVariations: toMetric(breakdowns.groupedVariation),
        promoVariations: toMetric(breakdowns.promoVariation),
        templateBaselines: toMetric(breakdowns.templateBaseline),
    };
}

/**
 * Counts card template assignments, including variations and baselines, by surface.
 * Missing stored variants stay visible rather than being guessed from an inherited template.
 * @param {object[]} items fragments from the surface scan
 * @returns {Array<{ label: string, cards: Metric }>} templates ordered by adoption
 */
export function summarizeTemplates(items) {
    const templates = new Map();
    for (const item of items) {
        if (item.model?.path !== CARD_MODEL_PATH) continue;
        const variant = item.fields?.find(({ name }) => name === 'variant')?.values?.[0] || 'Unspecified / inherited';
        if (!templates.has(variant)) templates.set(variant, createBreakdown());
        templates.get(variant)[getPathSurface(item.path)] += 1;
    }
    return [...templates]
        .map(([label, breakdown]) => ({ label, cards: toMetric(breakdown) }))
        .sort((a, b) => b.cards.total - a.cards.total || a.label.localeCompare(b.label));
}

/**
 * @param {Array<{ path: string }>} items bulk publish project fragments
 * @returns {Metric}
 */
export function summarizeBulkPublishProjects(items) {
    return countByPathSurface(items);
}

/**
 * Counts a promotion in every targeted surface, but only once in the overall total.
 * Unknown targets remain visible in Other; projects without targets go in No surface.
 * @param {Array<{ fields?: Array<{ name: string, values?: unknown[] }> }>} items promotion fragments
 * @returns {Metric}
 */
export function summarizePromotions(items) {
    const breakdown = createBreakdown([OTHER_BUCKET, NONE_BUCKET]);
    for (const item of items) {
        const values = item.fields?.find((field) => field.name === 'surfaces')?.values;
        const surfaces = parsePromotionSurfacesFieldValues(values);
        const buckets = new Set(surfaces.map((surface) => (SURFACE_NAMES.includes(surface) ? surface : OTHER_BUCKET)));
        if (!buckets.size) buckets.add(NONE_BUCKET);
        for (const bucket of buckets) breakdown[bucket] += 1;
    }
    return toMetric(breakdown, items.length);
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

function searchSurfaces(aem, getOptions, signal, surface = 'all') {
    const surfaces = surface === 'all' ? SURFACE_NAMES : [surface];
    return processConcurrently(surfaces, (name) => countSearch(aem, getOptions(name), signal), SEARCH_CONCURRENCY);
}

function loadOnce(shared, key, load) {
    if (!shared.has(key)) shared.set(key, load());
    return shared.get(key);
}

async function loadSurfaceScan({ repository, signal, shared, surface }) {
    const pages = await loadOnce(shared, 'surface-scan', () =>
        searchSurfaces(
            repository.aem,
            (surface) => ({ path: `${ROOT_PATH}/${surface}`, modelIds: EDITABLE_FRAGMENT_MODEL_IDS }),
            signal,
            surface,
        ),
    );
    return loadOnce(shared, 'surface-summary', async () => {
        const items = pages.flat();
        return { ...summarizeSurfaceFragments(items), templates: summarizeTemplates(items) };
    });
}

/**
 * Fetches an exact, permission-scoped total without downloading fragment fields or paginating assets.
 * The single returned hit contains only its path; template and variation details still use the CF search API.
 * @param {object} aem repository AEM client
 * @param {{surface: string, modelPath: string, excludePaths?: string}} options count predicates
 * @param {AbortSignal} signal cancellation signal
 * @returns {Promise<number>} exact matching asset count
 */
export async function fetchFragmentCount(aem, { surface, modelPath, excludePaths }, signal) {
    const query = new URLSearchParams({
        path: `${ROOT_PATH}/${surface}`,
        type: 'dam:Asset',
        contentfragment: 'true',
        property: 'jcr:content/data/cq:model',
        'property.value': modelPath,
        'p.limit': '1',
        'p.guessTotal': 'false',
        'p.hits': 'selective',
        'p.properties': 'jcr:path',
    });
    if (excludePaths) query.set('excludepaths', excludePaths);
    const response = await fetch(`${aem.baseUrl}/bin/querybuilder.json?${query}`, { headers: aem.headers, signal });
    if (!response.ok) throw new Error(`Count query failed: ${response.status} ${response.statusText}`);
    const result = await response.json();
    if (!result.success) throw new Error('AEM could not calculate the fragment count.');
    return result.total;
}

async function loadFragmentCounts({
    repository,
    surface = 'all',
    signal = new AbortController().signal,
    shared = new Map(),
    onProgress = () => {},
}) {
    const surfaces = surface === 'all' ? SURFACE_NAMES : [surface];
    const breakdowns = new Map(
        FRAGMENT_COUNT_COLUMNS.map(({ key }) => [key, Object.fromEntries(surfaces.map((name) => [name, null]))]),
    );
    const data = { columnErrors: {} };
    for (const [key, breakdown] of breakdowns) data[key] = { ...toMetric(breakdown), total: null };
    onProgress({ ...data });
    const queries = surfaces.flatMap((name) => FRAGMENT_COUNT_COLUMNS.map((column) => ({ surface: name, column })));
    await processConcurrently(
        queries,
        async ({ surface: name, column }) => {
            if (signal.aborted) return;
            const { key } = column;
            const cacheKey = `fragment-count:${name}:${key}`;
            try {
                if (!shared.has(cacheKey)) {
                    shared.set(cacheKey, await fetchFragmentCount(repository.aem, { ...column, surface: name }, signal));
                }
                breakdowns.get(key)[name] = shared.get(cacheKey);
            } catch (error) {
                if (signal.aborted) return;
                data.columnErrors = {
                    ...data.columnErrors,
                    [key]: { ...data.columnErrors[key], [name]: error },
                };
            }
            if (signal.aborted) return;
            const breakdown = breakdowns.get(key);
            const metric = toMetric(breakdown);
            if (data.columnErrors[key] || Object.values(breakdown).includes(null)) metric.total = null;
            data[key] = metric;
            onProgress({ [key]: metric, columnErrors: data.columnErrors });
        },
        SEARCH_CONCURRENCY,
    );
    signal.throwIfAborted();
    return data;
}

/**
 * Each metric loads independently. `context` is `{ repository, signal, shared }`, where `shared` is a Map
 * that lets metrics reuse one surface scan per page load. Progressive loaders also emit partial metrics
 * through `context.onProgress`, with null counts for unfinished queries and per-surface errors.
 */
export const USAGE_METRICS = [
    {
        id: 'activity',
        title: 'Studio activity',
        description:
            'Recorded editor views, successful saves (including workflow saves), and accepted publish requests. ' +
            'Not unique users or confirmed live publications. Multi-surface projects count in each surface but once overall.',
        columns: [
            { key: 'views', label: 'Views' },
            { key: 'edits', label: 'Saves' },
            { key: 'publishes', label: 'Publish requests' },
        ],
        async load({ signal, days = 7, surface = 'all' }) {
            const activity = await fetchUsageActivity({ signal, days, surface });
            const data = { activity };
            for (const [key, event] of [
                ['views', 'view'],
                ['edits', 'edit'],
                ['publishes', 'publish'],
            ]) {
                const breakdown = createBreakdown();
                for (const [surface, counts] of Object.entries(activity.surfaces)) {
                    breakdown[surface] = counts[event];
                }
                data[key] = toMetric(breakdown, activity.totals[event]);
            }
            return data;
        },
    },
    {
        id: 'bulk-publish',
        title: 'Bulk publish projects',
        description: 'Existing projects, not the number of publish operations.',
        columns: [{ key: 'projects', label: 'Projects' }],
        async load({ repository, signal, surface }) {
            const pages = await searchSurfaces(
                repository.aem,
                (surface) => ({ path: repository.getBulkPublishParentPath(surface) }),
                signal,
                surface,
            );
            return { projects: summarizeBulkPublishProjects(pages.flat()) };
        },
    },
    {
        id: 'promotions',
        title: 'Promotion projects',
        description:
            'Existing projects. A project targeting several surfaces counts in each one, but only once overall; rows may exceed the total.',
        columns: [{ key: 'promotions', label: 'Promotions' }],
        async load({ repository, signal, surface = 'all' }) {
            const items = await countSearch(repository.aem, { path: repository.getPromotionsPath() }, signal);
            const matching =
                surface === 'all'
                    ? items
                    : items.filter((item) =>
                          parsePromotionSurfacesFieldValues(
                              item.fields?.find(({ name }) => name === 'surfaces')?.values,
                          ).includes(surface),
                      );
            const promotions = summarizePromotions(matching);
            if (surface !== 'all') promotions.rows = promotions.rows.filter(({ key }) => key === surface);
            return { promotions };
        },
    },
    {
        id: 'variations',
        title: 'Grouped vs promo variations',
        description: 'Existing variation fragments. Promo copies of grouped variations count as promo only.',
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
        title: 'Template adoption',
        description:
            'Cards by stored template (variant), including variations and baselines. Missing variants may inherit a template. ' +
            'Baseline definitions are counted separately and do not measure template adoption.',
        columns: [
            { key: 'cards', label: 'Cards' },
            { key: 'baselines', label: 'Baseline definitions' },
        ],
        async load(context) {
            const { cards, templateBaselines, templates } = await loadSurfaceScan(context);
            return { cards, baselines: templateBaselines, templates };
        },
    },
    {
        id: 'fragments',
        title: 'Fragments',
        progressive: true,
        description:
            'All cards and collections include variations and baselines. Default counts exclude both. ' +
            'Placeholders exclude dictionary indexes. Exact AEM counts load independently; unfinished counts are not shown as zero. ' +
            'Inventory reflects content accessible to your AEM account.',
        columns: FRAGMENT_COUNT_COLUMNS,
        load: loadFragmentCounts,
    },
];
