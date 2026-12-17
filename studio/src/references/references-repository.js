import { buildCardsDeepLink, buildProjectDeepLink } from '../utils.js';
import {
    BULK_PUBLISH_PROJECT_MODEL_PATH,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    PAGE_NAMES,
    PATH_TOKENS,
    PROMOTION_MODEL_PATH,
    TRANSLATION_PROJECT_MODEL_PATH,
} from '../constants.js';
import { getDefaultLocaleCode } from '../locales.js';
import { findPromotionProjectIdByTag, getPromotionTagFromFragment } from '../promotions/promotion-model.js';
import { createReferenceCache } from './reference-cache.js';
import Events from '../events.js';
import Store from '../store.js';

export { REFERENCES_CACHE_TTL_MS } from './reference-cache.js';

/**
 * Verified cap for the GET-by-id `referencedBy` endpoint. `limit=99` is rejected with a 400;
 * 50 and below is accepted. The spec's "no maximum" claim is not to be trusted.
 */
export const REFERENCED_BY_PAGE_LIMIT = 50;

/**
 * Most pages followed for one fragment (1,000 references). Guards against a server that keeps
 * returning a cursor, which would otherwise loop forever.
 */
export const REFERENCED_BY_MAX_PAGES = 20;

const MAS_CONTENT_ROOT = '/content/dam/mas';

const referencingItemsCache = createReferenceCache();
let referencesCacheGeneration = 0;

/** Forgets every cached lookup; in-flight ones still settle for the callers already waiting. */
export function clearReferencesCache() {
    referencingItemsCache.clear();
    referencesCacheGeneration += 1;
}

Events.fragmentChanged.subscribe(clearReferencesCache);

/** Changes on every clear, so results memoized from an earlier generation can be recognised as stale. */
export function getReferencesCacheGeneration() {
    return referencesCacheGeneration;
}

/**
 * Parses a fragment path into its surface / locale / collection-relative segments in a single
 * `PATH_TOKENS` exec. The named groups give `surface` and `parsedLocale` directly, plus the greedy
 * `fragmentPath` capture that `extractSurfaceFromPath` / `extractLocaleFromPath` do not expose — so
 * this is one regex run rather than three for the same result.
 *
 * @param {string} path
 * @returns {{ surface: string, parsedLocale: string, fragmentPath: string }|null}
 */
export function parsePathTokens(path) {
    const match = PATH_TOKENS.exec(path);
    if (!match?.groups) return null;
    const { surface, parsedLocale, fragmentPath } = match.groups;
    return { surface, parsedLocale, fragmentPath };
}

/**
 * Excludes a reference that is simply a locale-variation of the fragment currently open — that
 * relationship is already expressed by the "Derived from" row, so it does not belong in this list.
 *
 * @param {string} refSurface
 * @param {string} refFragmentPath
 * @param {string} surface surface of the fragment currently open in the editor
 * @param {string} fragmentPath collection-relative segment of the fragment currently open
 * @returns {boolean}
 */
export function isSelfLocaleVariationReference(refSurface, refFragmentPath, surface, fragmentPath) {
    return Boolean(surface) && refSurface === surface && refFragmentPath === fragmentPath;
}

/**
 * Excludes cross-surface clones (e.g. a `sandbox` variation showing up as a parent of a `nala`
 * card). This is the real false-positive vector the endpoint has today.
 *
 * @param {string} path
 * @param {string} surface surface of the fragment currently open in the editor
 * @returns {boolean}
 */
export function isCrossSurfaceReference(path, surface) {
    if (!surface) return false;
    return !path.startsWith(`${MAS_CONTENT_ROOT}/${surface}/`);
}

/**
 * Runs the exclusion predicates against a single `referencedBy` item, relative to the fragment
 * currently open in the editor. Promotion projects skip them: they are stored globally under
 * `/content/dam/mas/promotions`, so every surface-based check would drop them. The self-locale
 * check only applies to cards and collections: a project's folder is not a locale, and a project
 * named like the open card is not one of its variations. A pzn or promo collection variation is
 * kept: a parent points at its variations, never the reverse, so one only shows up here when it
 * holds the open card itself.
 *
 * @param {Object} reference raw `referencedBy` item
 * @param {{ surface: string, parsedLocale: string|null, fragmentPath: string }} openFragmentTokens
 * @returns {boolean}
 */
export function isExcludedReference(reference, openFragmentTokens) {
    if (reference.model?.path === PROMOTION_MODEL_PATH) return false;
    if (isCrossSurfaceReference(reference.path, openFragmentTokens.surface)) return true;
    if (getReferenceType(reference).grouping !== 'locale') return false;
    return isSelfLocaleVariationPath(reference.path, openFragmentTokens);
}

/**
 * Tells whether a path is a locale variation of the fragment currently open, from the path alone.
 *
 * @param {string} path
 * @param {{ surface: string, fragmentPath: string }} openFragmentTokens
 * @returns {boolean}
 */
export function isSelfLocaleVariationPath(path, openFragmentTokens) {
    const tokens = parsePathTokens(path);
    if (!tokens) return false;
    return isSelfLocaleVariationReference(
        tokens.surface,
        tokens.fragmentPath,
        openFragmentTokens.surface,
        openFragmentTokens.fragmentPath,
    );
}

/**
 * Picks the representative row for a group of same-collection references across locales:
 * the fragment's own locale if present in the group, else the surface's default locale, else
 * whichever item happens to be first. Mirrors the tie-break `resolveHydratedParentFragment`
 * already uses.
 *
 * @param {Array<Object>} items decorated group items (each carrying a resolved `locale`)
 * @param {string} [openLocale] locale of the fragment currently open in the editor
 * @param {string} [defaultLocale] default locale of the group's surface
 * @returns {Object}
 */
export function chooseRepresentative(items, openLocale, defaultLocale) {
    const byLocale = (locale) => (locale ? items.find((item) => item.locale === locale) : undefined);
    return byLocale(openLocale) ?? byLocale(defaultLocale) ?? items[0];
}

/**
 * Unions the `via` variation paths of the items behind one row. An item reached directly carries none,
 * and makes the whole row direct.
 *
 * @param {Array<Object>} items
 * @returns {string[]}
 */
function collectVia(items) {
    if (items.some((item) => !item.via?.length)) return [];
    return [...new Set(items.flatMap((item) => item.via))];
}

/**
 * Groups filtered, non-project references by logical collection across locales, one row per
 * collection. Rows group on `surface + '/' + fragmentPath`, so locale copies collapse into one; a
 * path `PATH_TOKENS` cannot parse keeps its raw path as the key rather than being dropped.
 * Each row lists the locales of its copies and the variation paths (`via`) they were reached through.
 *
 * @param {Array<Object>} items filtered `referencedBy` items (projects already removed)
 * @param {{ surface: string, parsedLocale: string|null, fragmentPath: string }} openFragmentTokens
 * @param {string} [openLocale] locale of the fragment currently open in the editor
 * @returns {Array<{ title: string|null, path: string, link: string|null, locales: string[], via: string[] }>}
 */
export function groupReferencesByCollection(items, openFragmentTokens, openLocale) {
    const groups = new Map();
    for (const item of items) {
        const tokens = parsePathTokens(item.path);
        const groupKey = tokens ? `${tokens.surface}/${tokens.fragmentPath}` : item.path;
        const surface = tokens?.surface ?? openFragmentTokens.surface;
        const decorated = { ...item, locale: tokens?.parsedLocale ?? null, surface };
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push(decorated);
    }
    return Array.from(groups.values()).map((groupItems) => {
        const defaultLocale = getDefaultLocaleCode(groupItems[0].surface, openLocale);
        const representative = chooseRepresentative(groupItems, openLocale, defaultLocale);
        const linkTarget = representative.id ? representative : (groupItems.find((item) => item.id) ?? representative);
        return {
            title: representative.title ?? null,
            path: representative.path,
            link: buildCardsDeepLink(linkTarget, representative.surface),
            locales: [...new Set(groupItems.map((item) => item.locale).filter(Boolean))],
            via: collectVia(groupItems),
        };
    });
}

/**
 * Lists one row per project reference, deduplicated by path. Projects are never grouped across
 * locales.
 *
 * @param {Array<Object>} items filtered `referencedBy` items of a single flat reference type
 * @param {(item: Object) => string|null} [buildLink] deep link for a row
 * @returns {Array<{ title: string|null, path: string, link: string|null, via: string[] }>}
 */
export function groupFlatReferences(items, buildLink) {
    const byPath = new Map();
    for (const item of items) {
        if (!byPath.has(item.path)) byPath.set(item.path, []);
        byPath.get(item.path).push(item);
    }
    return Array.from(byPath.values()).map((pathItems) => {
        const item = pathItems.find(({ id }) => id) ?? pathItems[0];
        return {
            title: pathItems.find(({ title }) => title)?.title ?? null,
            path: item.path,
            link: buildLink ? buildLink(item) : null,
            via: collectVia(pathItems),
        };
    });
}

/**
 * Reference type buckets, in display order. `match` is evaluated top-to-bottom against a raw
 * `referencedBy` item; the last entry (`other`) is the catch-all. `grouping: 'locale'` collapses
 * locale copies into one row (collections/cards); `'flat'` lists one row per fragment (projects).
 * `editor` is the Studio page and hash param a project row deep-links to.
 */
export const REFERENCE_TYPES = [
    { key: 'collections', label: 'Collections', grouping: 'locale', matches: (r) => r.model?.path === COLLECTION_MODEL_PATH },
    { key: 'cards', label: 'Cards', grouping: 'locale', matches: (r) => r.model?.path === CARD_MODEL_PATH },
    {
        key: 'promoProjects',
        label: 'Promo Project',
        grouping: 'flat',
        matches: (r) => r.model?.path === PROMOTION_MODEL_PATH,
        editor: { page: PAGE_NAMES.PROMOTIONS_EDITOR, param: 'promotionId' },
    },
    {
        key: 'bulkPublishProjects',
        label: 'Bulk Publish Project',
        grouping: 'flat',
        matches: (r) => r.model?.path === BULK_PUBLISH_PROJECT_MODEL_PATH,
        editor: { page: PAGE_NAMES.BULK_PUBLISH_EDITOR, param: 'bulkPublishProjectId' },
    },
    {
        key: 'localizationProjects',
        label: 'Translation Project',
        grouping: 'flat',
        matches: (r) => r.model?.path === TRANSLATION_PROJECT_MODEL_PATH,
        editor: { page: PAGE_NAMES.TRANSLATION_EDITOR, param: 'translationProjectId' },
    },
    { key: 'other', label: 'Other', grouping: 'flat', matches: () => true },
];

// The artifact types shown in the "Related studio artifacts" box + modal, in display order. Cards
// and the "other" catch-all are classified for correctness but not surfaced in this UI (per Figma).
export const ARTIFACT_TYPE_KEYS = ['collections', 'bulkPublishProjects', 'promoProjects', 'localizationProjects'];

const buildProjectLink = (editor, surface) => (item) => buildProjectDeepLink(editor.page, editor.param, item.id, surface);

function getReferenceType(reference) {
    return REFERENCE_TYPES.find((type) => type.matches(reference));
}

/**
 * Classifies a raw `referencedBy` item into one of REFERENCE_TYPES by its model, returning the
 * first matching type key (the `other` catch-all always matches).
 * @param {Object} reference
 * @returns {string}
 */
export function classifyReference(reference) {
    return getReferenceType(reference).key;
}

/**
 * Buckets filtered references by type, in display order, skipping empty types. The promotion
 * project a promo variation belongs to is resolved separately and joins the promo bucket.
 *
 * @param {Array<Object>} items filtered `referencedBy` items
 * @param {{ surface: string, parsedLocale: string|null, fragmentPath: string }} openFragmentTokens
 * @param {string} [openLocale] locale of the fragment currently open in the editor
 * @param {Object|null} [promotionProject]
 * @returns {Array<{ key: string, label: string, rows: Array<Object> }>}
 */
export function bucketReferences(items, openFragmentTokens, openLocale, promotionProject = null) {
    const itemsByType = new Map(REFERENCE_TYPES.map((type) => [type.key, []]));
    for (const item of items) {
        itemsByType.get(classifyReference(item)).push(item);
    }
    if (promotionProject) itemsByType.get('promoProjects').push(promotionProject);
    return REFERENCE_TYPES.filter((type) => itemsByType.get(type.key).length).map((type) => {
        const typeItems = itemsByType.get(type.key);
        const rows =
            type.grouping === 'locale'
                ? groupReferencesByCollection(typeItems, openFragmentTokens, openLocale)
                : groupFlatReferences(typeItems, type.editor && buildProjectLink(type.editor, openFragmentTokens.surface));
        return { key: type.key, label: type.label, rows };
    });
}

/**
 * Fetches every page of `GET .../{id}/referencedBy`, following `cursor` until it is absent
 * (there is no empty-string sentinel). Requests are capped at `REFERENCED_BY_PAGE_LIMIT` — the
 * endpoint's `limit` parameter is undocumented but verified to reject values above 50.
 *
 * `aem.sites.cf.fragments.getReferencedByFragmentId` is expected to resolve a single page as
 * `{ items, cursor }`; this function owns the pagination loop so the aem layer stays a thin,
 * single-request client. Incomplete traversal throws so callers cannot display partial counts
 * as authoritative when the page bound is reached or the server repeats a cursor.
 *
 * @param {import('../aem/aem.js').AEM} aem
 * @param {string} fragmentId
 * @param {{ abortController?: AbortController }} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function fetchAllReferencingItems(aem, fragmentId, { abortController } = {}) {
    const items = [];
    let cursor;
    for (let pageIndex = 0; pageIndex < REFERENCED_BY_MAX_PAGES; pageIndex += 1) {
        const page = await aem.sites.cf.fragments.getReferencedByFragmentId(fragmentId, {
            cursor,
            limit: REFERENCED_BY_PAGE_LIMIT,
            abortController,
        });
        items.push(...page.items);
        if (!page.cursor) return items;
        if (page.cursor === cursor) throw new Error('Reference lookup incomplete: repeated cursor');
        cursor = page.cursor;
    }
    throw new Error('Reference lookup incomplete: page limit reached');
}

/**
 * Finds the promotion project a promo variation belongs to. `referencedBy` never returns it: the
 * project's `fragments` field holds the default card, not the variation, so the variation's
 * `mas:promotion/` tag is the only link. A failed lookup is reported rather than thrown, so it
 * does not discard the references already fetched.
 *
 * @param {Object} fragment the fragment currently open in the editor
 * @param {() => Promise<Array<Object>>} [loadPromotionProjects]
 * @returns {Promise<{ project: Object|null, failed: boolean }>}
 */
export async function findPromotionProjectForVariation(fragment, loadPromotionProjects) {
    const promotionTagId = getPromotionTagFromFragment(fragment);
    const { matches, failed } = await findPromotionProjectsByTags(
        promotionTagId ? [{ tagId: promotionTagId }] : [],
        loadPromotionProjects,
    );
    return { project: matches[0]?.project ?? null, failed };
}

/**
 * Matches each `mas:promotion/` tag to its promotion project, loading the projects once. A failed
 * lookup is reported rather than thrown; once `signal` has aborted it is neither logged nor reported.
 *
 * @template {{ tagId: string }} T
 * @param {T[]} promotionTags
 * @param {() => Promise<Array<Object>>} [loadPromotionProjects]
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ matches: Array<T & { project: Object }>, failed: boolean }>}
 */
export async function findPromotionProjectsByTags(promotionTags, loadPromotionProjects, { signal } = {}) {
    if (!promotionTags.length || !loadPromotionProjects) return { matches: [], failed: false };
    try {
        const projects = await loadPromotionProjects();
        const matches = promotionTags.flatMap((tag) => {
            const projectId = findPromotionProjectIdByTag(tag.tagId, projects);
            const project = projects.find(({ id }) => id === projectId);
            return project ? [{ ...tag, project }] : [];
        });
        return { matches, failed: false };
    } catch (error) {
        if (signal?.aborted) return { matches: [], failed: false };
        console.error('Failed to resolve the promotion project:', error);
        return { matches: [], failed: true };
    }
}

/**
 * Path tokens of a fragment, the reference point of the exclusion predicates. A path PATH_TOKENS
 * cannot parse has no surface, so the surface-based exclusions are skipped.
 *
 * @param {{ path: string }} fragment
 * @returns {{ surface: string|null, parsedLocale: string|null, fragmentPath: string }}
 */
export function getFragmentTokens(fragment) {
    return parsePathTokens(fragment.path) ?? { surface: null, parsedLocale: null, fragmentPath: fragment.path };
}

/**
 * Fetches every page of the GET-by-id `referencedBy` endpoint for one fragment and drops the false
 * positives (self-locale variations, cross-surface clones).
 *
 * The lookup is scoped to the AEM client, host, bucket, IMS user and credentials for
 * `REFERENCES_CACHE_TTL_MS`, so the details panel, delete dialog and prefetch request it once.
 * Fragment writes and session/environment changes invalidate it sooner. `signal` only stops this caller waiting; the
 * request itself is aborted once every caller waiting on it has stopped. A failed lookup is not
 * kept, so the next caller retries. Requests time out after 30 seconds, even if a caller still waits.
 * Each caller gets its own copies of the cached items, so enriching them leaves the cache untouched.
 *
 * @param {import('../aem/aem.js').AEM} aem
 * @param {{ id: string, path: string }} fragment
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function getReferencingItems(aem, fragment, { signal } = {}) {
    const itemsById = await referencingItemsCache.get([fragment.id], {
        scope: [
            aem,
            aem.baseUrl,
            aem.bucket,
            Store.profile.value?.userId,
            aem.headers?.Authorization,
            sessionStorage.getItem('masAccessToken'),
        ],
        signal,
        load: ([id], abortController) => fetchAllReferencingItems(aem, id, { abortController }),
    });
    const fragmentTokens = getFragmentTokens(fragment);
    return itemsById
        .get(fragment.id)
        .filter((item) => !isExcludedReference(item, fragmentTokens))
        .map((item) => ({ ...item }));
}

/**
 * Resolves the "referenced by" list for the details panel: fetches every page of the GET-by-id
 * `referencedBy` endpoint, drops false positives (self-locale variations, cross-surface clones),
 * then buckets what remains by reference type (collections, cards, promo/bulk-publish/localization
 * projects, other) in display order.
 * A promo variation also lists its own promotion project, resolved from its tag.
 *
 * @param {import('../aem/aem.js').AEM} aem
 * @param {Object} fragment the fragment currently open in the editor
 * @param {{ abortController?: AbortController, loadPromotionProjects?: () => Promise<Array<Object>> }} [options]
 * @returns {Promise<{ buckets: Array<{ key: string, label: string, rows: Array<Object> }>, promotionLookupFailed: boolean }>}
 */
export async function getReferencingFragments(aem, fragment, { abortController, loadPromotionProjects } = {}) {
    const openFragmentTokens = getFragmentTokens(fragment);
    const kept = await getReferencingItems(aem, fragment, { signal: abortController?.signal });
    const promotion = await findPromotionProjectForVariation(fragment, loadPromotionProjects);
    return {
        buckets: bucketReferences(
            kept,
            openFragmentTokens,
            fragment.locale ?? openFragmentTokens.parsedLocale,
            promotion.project,
        ),
        promotionLookupFailed: promotion.failed,
    };
}
