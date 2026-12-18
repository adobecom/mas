/**
 * Promotions transformer — discovers and activates promotional campaigns.
 *
 * ## Overview
 *
 * Promotion projects are content fragments stored under `/content/dam/mas/promotions/`.
 * Each project declares which surfaces, geos, and date ranges it targets, plus two
 * mechanisms to apply promo codes to fragments:
 *
 * 1. **Fragment references** — the project's `offers` field references child fragments
 *    that each carry an `osi` / `promoCode` pair.
 * 2. **Offer override lines** — the project's `offers` text lines encode rules as
 *    `<osis>:<promoCode>:<countries>` (comma-separated lists; empty = wildcard).
 *    Overrides take priority over fragment-based codes for the same OSI.
 *
 * ## Lifecycle (init / process)
 *
 * **`init`** runs (mostly) in parallel with other transformer inits:
 *   - Fetches the `/content/dam/mas/promotions` folder listing (paginated) and keeps only the
 *     projects targeting the request's surface. Results are cached per surface, each entry with
 *     its own jittered TTL (~5 min) so surfaces expire independently — no synchronized refetch
 *     herd on Odin. Published (module) reads are stale-while-revalidate + single-flight: an
 *     expired entry is served stale while ONE coalesced refill runs in the background; a cold
 *     miss awaits that refill. The listing waits for the surface resolved by the first fragment
 *     fetch; `defaultLanguage` still resolves in parallel.
 *   - Filters projects by promotion tag, geo, and date window (surface already filtered at fetch).
 *   - Awaits `defaultLanguage` to resolve `defaultLocale` / `regionLocale`.
 *   - Hydrates ALL matched projects in parallel (for fragment OSI/promoCode data) and
 *     folder-searches their promo variations for `defaultLocale` and `regionLocale`.
 *     Hydrated projects are cached by id; variations by surface/project/locale.
 *     Published reads use SWR with single-flight refills.
 *     Project listings and hydration have independent jittered TTLs: a published edit can
 *     temporarily combine refreshed dates/tags with older promoCode/offers for up to two TTLs.
 *     Preview uses a ~1-minute in-memory TTL, cleared on promotion saves.
 *     Incomplete variation loads back off for 10 seconds, retaining existing published data.
 *     Failed listing or project hydration loads do not overwrite cached data.
 *   - Returns `{ activeProjects }` — array sorted most-recent-`startDate`-first, then stably
 *     re-sorted so seasonal (time-boxed, has an `endDate`) projects float above open-ended
 *     ones; that final order is the tie-break order. Each project carries its own
 *     `defaultVariations` / `regionVariations` maps (keyed by fragmentPath). Multiple projects
 *     can target the same fragment simultaneously; `customize` applies an explicit osi entry
 *     from whichever project has one (this order only breaking ties), so per-country projects
 *     coexist.
 *
 * **`process`** runs sequentially before `customize`:
 *   - For each active project, builds its own `promoMap` (OSI → promoCode) from its
 *     promoCode and offer overrides, resolved for the current country.
 *   - Wildcard overrides (empty osis) are stored under the `'*'` key.
 *   - Places `context.promoProjects` (array of `{ project, promoMap, fragmentPaths }`).
 *   - `customize` walks this array per fragment: an explicit osi entry from any targeting
 *     project wins (startDate/seasonal order breaks ties), else a project-level wildcard
 *     promoCode applies. Projects with disjoint per-country entries therefore coexist on the
 *     same fragment.
 *   - `corrector` surfaces `cdtStart` / `cdtEnd` (countdown timer dates) on the main payload:
 *     once the final payload is built (mask applied, placeholders expanded), the first fragment
 *     rendering a link whose text is `countdown-timer` is looked up (main body first, then
 *     references in document order), and the dates of its promo project, if any, are exposed.
 *     Both dates are required: a project defining only a start or only an end exposes nothing.
 */
import { FRAGMENT_URL_PREFIX, MAS_ROOT, PATH_TOKENS, odinReferences, REFERENCES } from '../utils/paths.js';
import {
    COLLECTION_MODEL_ID,
    fetch,
    getRequestInfos,
    markDegraded,
    matchesGeo,
    isPznVariationFragmentPath,
} from '../utils/common.js';
import { createSwrCache, NOT_MODIFIED } from '../utils/swr-cache.js';
import { log, logDebug, logError } from '../utils/log.js';

const PROMOTIONS_PATH = `${MAS_ROOT}/promotions`;
const PREVIEW_CACHE_TTL = 60 * 1000;

const projectsCache = createSwrCache({ name: 'promotions', previewTtl: PREVIEW_CACHE_TTL, previewMemory: true });
const hydratedProjectsCache = createSwrCache({
    name: 'promotions-hydrated',
    previewTtl: PREVIEW_CACHE_TTL,
    previewMemory: true,
    conditional: true,
});
const promoVariationsCache = createSwrCache({
    name: 'promo-variations',
    previewTtl: PREVIEW_CACHE_TTL,
    previewMemory: true,
    // production has ~1,800 surface/promotion/locale keys, more than the default 1,000
    maxEntries: 3000,
    shouldCache: ({ complete }) => (complete ? true : { ttl: 10 * 1000 }),
});

export function clearPromoCache(preview = false) {
    projectsCache.clear(preview);
    hydratedProjectsCache.clear(preview);
    promoVariationsCache.clear(preview);
}

function groupPromoVariations(variations = {}) {
    const candidates = Object.create(null);
    for (const path of Object.keys(variations)) {
        (candidates[path] ??= []).push(path);
        const suffix = /^(.*)-([2-9]|[1-4]\d|50)$/.exec(path);
        if (suffix) (candidates[suffix[1]] ??= []).push(path);
    }
    for (const [path, paths] of Object.entries(candidates)) {
        paths.sort((left, right) => {
            const index = (value) => (value === path ? 1 : Number(value.slice(path.length + 1)));
            return index(left) - index(right);
        });
    }
    return candidates;
}

export function preparePromoProjects(promoProjects) {
    return promoProjects.map((entry) => ({
        ...entry,
        project: {
            ...entry.project,
            defaultVariationCandidates:
                entry.project.defaultVariationCandidates ?? groupPromoVariations(entry.project.defaultVariations),
            regionVariationCandidates:
                entry.project.regionVariationCandidates ?? groupPromoVariations(entry.project.regionVariations),
        },
    }));
}

/**
 * Fetches the `/content/dam/mas/promotions` folder listing (paginated) and keeps only the
 * projects whose `surfaces` include the requested surface. Offers/promoCode/fragments are
 * hydrated per project later by {@link hydrateProject}. Returns the filtered project list, or
 * `null` when the folder fetch fails.
 */
async function fetchFolderProjects(context, surface) {
    const baseUrl = context.preview?.url ?? FRAGMENT_URL_PREFIX;
    const allItems = [];
    let cursor;
    do {
        const url = `${baseUrl}/?path=${PROMOTIONS_PATH}&limit=50${cursor ? `&cursor=${cursor}` : ''}`;
        const response = await fetch(url, context, 'promotions-folder');
        if (response.status !== 200) {
            logDebug(() => `Failed to fetch promotions folder: ${response.message}`, context);
            return null;
        }
        allItems.push(...(response.body?.items ?? []));
        cursor = response.body?.cursor;
    } while (cursor);

    return allItems
        .map(({ id, path, name, fields }) => ({
            id,
            path,
            name,
            surfaces: fields?.surfaces ?? [],
            geos: fields?.geos ?? [],
            startDate: fields?.startDate ?? null,
            endDate: fields?.endDate ?? null,
            cdtStart: fields?.cdtStart ?? null,
            cdtEnd: fields?.cdtEnd ?? null,
            tags: fields?.tags ?? [],
        }))
        .filter((project) => project.surfaces.includes(surface));
}

/**
 * Per-surface cached read of the promotions folder listing with stale-while-revalidate +
 * single-flight herd protection (see createSwrCache). A folder-fetch failure resolves `null`, so
 * the loader caches nothing and any stale entry survives; callers coalesce that to an empty list.
 */
async function fetchProjects(context, surface) {
    const projects = await projectsCache.get(context, surface, () => fetchFolderProjects(context, surface));
    if (!projects) markDegraded(context, `promotions ${surface}`);
    return projects ?? [];
}

function toInstant(value) {
    if (!value) return Date.now();
    if (typeof value === 'number') return value;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : Date.now();
}

const isSeasonal = (project) => Boolean(project.endDate);

const PROMO_TAG_PREFIX = 'mas:promotion/';

/**
 * Parses offer substitution lines of the form "substitute:<baseOsi>:<substituteOsi>:<geo>[,<geo>...]".
 * Geos are comma-separated CQ tags (e.g. "mas:locale/en_AU,mas:country/au").
 * Lines without a geo are stored with geos=[] and skipped by buildSubstituteMap.
 * @param {string[]} lines
 * @returns {{ baseOsi: string, substituteOsi: string, geos: string[] }[]}
 */
function parseOfferSubstitutions(lines) {
    return lines
        .map((line) => {
            if (!line.startsWith('substitute|')) return null;
            const [, baseOsi, substituteOsi, geoStr = ''] = line.split('|');
            if (!baseOsi || !substituteOsi) return null;
            const geos = geoStr.split(',');
            return { baseOsi, substituteOsi, geos };
        })
        .filter(Boolean);
}

/**
 * Builds a flat baseOsi → substituteOsi lookup for the current geo.
 * @param {{ baseOsi: string, substituteOsi: string, geos: string[] }[]} substitutions
 * @param {{ regionLocale: string, country: string }} geoContext
 * @returns {Object}
 */
function buildSubstituteMap(substitutions, { regionLocale, country }) {
    const map = {};
    for (const sub of substitutions) {
        if (matchesGeo(sub.geos, { regionLocale, country })) {
            map[sub.baseOsi] = sub.substituteOsi;
        }
    }
    return map;
}

/**
 * Parses "ignore variations" lines of the form "ignore-variations|<osi>|<geo>[,<geo>...]".
 * A flagged osi opts out of promo-variation merging for the matching geo; regional and
 * personalization variations stay active. Lines without a geo are stored with geos=[] and
 * skipped by buildIgnoreVariationOsis.
 * @param {string[]} lines
 * @returns {{ osi: string, geos: string[] }[]}
 */
function parseIgnoreVariations(lines) {
    return lines
        .map((line) => {
            if (!line.startsWith('ignore-variations|')) return null;
            const [, osi, geoStr = ''] = line.split('|');
            if (!osi) return null;
            const geos = geoStr.split(',');
            return { osi, geos };
        })
        .filter(Boolean);
}

/**
 * Builds the set of OSIs whose promo variations are suppressed for the current geo.
 * @param {{ osi: string, geos: string[] }[]} ignoreVariations
 * @param {{ regionLocale: string, country: string }} geoContext
 * @returns {Set<string>}
 */
function buildIgnoreVariationOsis(ignoreVariations, { regionLocale, country }) {
    const set = new Set();
    for (const item of ignoreVariations) {
        if (matchesGeo(item.geos, { regionLocale, country })) set.add(item.osi);
    }
    return set;
}

/**
 * Parses project-level offer override lines of the form "<osis>:<promocode>:<geo1>,<geo2>,..."
 * where osis is a comma-separated list (may be empty), promoCode is required,
 * and geos is a comma-separated list of geo tags (may be empty = wildcard).
 * @param {string[]} lines
 * @returns {{ osis: string[], promoCode: string, geos: string[] }[]}
 */
function parseOfferOverrides(lines) {
    return lines
        .map((line) => {
            if (line.startsWith('substitute|')) return null;
            if (line.startsWith('ignore-variations|')) return null;
            const [osisPart, promoCode, geosPart = ''] = line.split('|');
            if (!promoCode) return null;
            return {
                osis: osisPart ? osisPart.split(',') : [],
                promoCode,
                geos: geosPart ? geosPart.split(',') : [],
            };
        })
        .filter(Boolean);
}

/**
 * Checks whether a promotion project applies to the current request
 * by verifying promotion tag, date window, and geo targeting.
 * Surface is already filtered at fetch time (see {@link fetchFolderProjects}).
 */
function matchesProject(project, { country, regionLocale, instant }, context) {
    if (!project.tags.some((tag) => tag.startsWith(PROMO_TAG_PREFIX))) {
        logDebug(() => `Project "${project.name}" skipped: no promo tag (expected prefix: ${PROMO_TAG_PREFIX})`, context);
        return false;
    }
    const { geos } = project;
    if (geos.length > 0 && !matchesGeo(geos, { regionLocale, country })) {
        logDebug(
            () =>
                `Project "${project.name}" skipped: none of regionLocale="${regionLocale}", country="${country}" found in geos [${geos}]`,
            context,
        );
        return false;
    }
    if (project.startDate && instant < new Date(project.startDate).getTime()) {
        logDebug(
            () =>
                `Project "${project.name}" skipped: instant ${new Date(instant).toISOString()} is before startDate ${project.startDate}`,
            context,
        );
        return false;
    }
    if (project.endDate && instant > new Date(project.endDate).getTime()) {
        logDebug(
            () =>
                `Project "${project.name}" skipped: instant ${new Date(instant).toISOString()} is after endDate ${project.endDate}`,
            context,
        );
        return false;
    }
    return true;
}

/**
 * Extracts fragment paths from the hydrated project's fragment references.
 * These paths gate which fragments receive promo treatment in customizeTree.
 * Matching is by fragmentPath (locale-independent) so translated fragments are handled correctly.
 */
function parseFragmentPaths(hydratedProject) {
    const { references } = hydratedProject;
    const fragmentRefs = hydratedProject.fields?.fragments ?? [];
    return fragmentRefs
        .map((refId) => {
            const ref = references?.[refId]?.value;
            if (!ref) return null;
            const match = PATH_TOKENS.exec(ref.path ?? '');
            return match?.groups.fragmentPath ?? null;
        })
        .filter(Boolean);
}

function parsePznVariationReferences(hydratedProject) {
    const { references } = hydratedProject;
    const fragmentRefs = hydratedProject.fields?.fragments ?? [];
    const map = new Map();
    for (const refId of fragmentRefs) {
        const ref = references?.[refId]?.value;
        const fragmentPath = ref && PATH_TOKENS.exec(ref.path ?? '')?.groups?.fragmentPath;
        if (fragmentPath && isPznVariationFragmentPath(fragmentPath)) {
            map.set(fragmentPath, ref);
        }
    }
    return map;
}

/**
 * The folder listing only returns the variation's fields (references are plain ids). A collection
 * variation may add cards/collections the default collection does not reference, so its
 * `references`/`referencesTree` must be hydrated for customize to resolve and render them.
 * On hydration failure the unhydrated item is kept: items shared with the default still render.
 */
async function hydrateCollectionVariations(variations, context) {
    const collectionPaths = Object.keys(variations).filter((path) => variations[path].model?.id === COLLECTION_MODEL_ID);
    const results = await Promise.all(
        collectionPaths.map(async (path) => {
            const item = variations[path];
            const response = await fetch(
                odinReferences(item.id, context.preview, REFERENCES.ALL),
                context,
                `promo-variation-hydrate-${item.id}`,
            );
            if (response.status !== 200) {
                logError(`Failed to hydrate collection promo variation ${item.id}: ${response.message}`, context);
                return false;
            }
            const { references, referencesTree } = response.body;
            variations[path] = { ...item, references, referencesTree };
            return true;
        }),
    );
    return results.every(Boolean);
}

/**
 * Fetches all promo variation fragments from a locale-specific promotions folder.
 * Published reads use SWR by surface/projectName/locale; preview awaits a refill after ~10 seconds.
 * Partial results are shared by cold reads for 10 seconds before retrying; existing published
 * data survives incomplete refills with the same backoff.
 * Returns a map of fragmentPath → fragment item.
 */
async function fetchPromoVariations(baseUrl, surface, locale, projectName, context) {
    const cacheKey = `${surface}/${projectName}/${locale}`;
    const result = await promoVariationsCache.get(context, cacheKey, async () => {
        const variations = {};
        const path = `${MAS_ROOT}/${surface}/${locale}/promotions/${projectName}`;
        const prefix = `promotions/${projectName}/`;
        let cursor;
        let fetchedAnyPage = false;
        let complete = true;
        do {
            const url = `${baseUrl}/?path=${path}&limit=50${cursor ? `&cursor=${cursor}` : ''}`;
            const response = await fetch(url, context, `promo-variations-${projectName}-${locale}`);
            if (response.status !== 200) {
                if (!fetchedAnyPage && response.status === 404) break;
                logError(
                    `Promo variations for ${cacheKey}: page fetch failed (status ${response.status}); retrying after 10 seconds`,
                    context,
                );
                complete = false;
                break;
            }
            fetchedAnyPage = true;
            const items = response.body?.items ?? [];
            for (const item of items) {
                const match = PATH_TOKENS.exec(item.path);
                if (match) {
                    const fullFragPath = match.groups.fragmentPath;
                    if (fullFragPath.startsWith(prefix)) {
                        variations[fullFragPath.slice(prefix.length)] = item;
                    }
                }
            }
            cursor = response.body?.cursor;
        } while (cursor);
        const hydrated = await hydrateCollectionVariations(variations, context);
        return { variations, candidates: groupPromoVariations(variations), complete: complete && hydrated };
    });
    if (!result.complete) markDegraded(context, `promotion variations ${cacheKey}`);
    return result;
}

/**
 * Loader of `hydratedProjectsCache`: the `all-hydrated` project, revalidated with the ETag of the cached one.
 */
async function fetchHydratedProject(projectId, context, etagFor) {
    const url = odinReferences(projectId, context.preview, REFERENCES.ALL);
    const response = await fetch(url, context, `promotions-hydrate-${projectId}`, { etag: etagFor(url) });
    if (response.status === 304) return NOT_MODIFIED;
    if (response.status !== 200) {
        logError(`Failed to hydrate promotion project ${projectId}: ${response.message}`, context);
        return null;
    }
    const hydratedProject = response.body;
    const fragmentPaths = parseFragmentPaths(hydratedProject);
    const offerLines = hydratedProject.fields?.offers ?? [];
    const value = {
        fragmentPaths,
        pznVariationPaths: fragmentPaths.filter(isPznVariationFragmentPath),
        pznVariationReferences: parsePznVariationReferences(hydratedProject),
        offerOverrides: parseOfferOverrides(offerLines),
        offerSubstitutions: parseOfferSubstitutions(offerLines),
        ignoreVariations: parseIgnoreVariations(offerLines),
        promoCode: hydratedProject.fields?.promoCode ?? null,
        title: hydratedProject.fields?.title ?? null,
    };
    return { value, etag: response.etag, url };
}

/**
 * Hydrates a single matched project and fetches its variation folders.
 * Returns the per-project activeProject shape, or `null` if hydration failed
 * or the project has no fragments and no offer overrides (nothing to apply).
 */
async function hydrateProject(project, { baseUrl, surface, defaultLocale, resolvedRegionLocale }, context) {
    const promoTag = project.tags.find((tag) => tag.startsWith(PROMO_TAG_PREFIX));
    const promoName = promoTag.slice(PROMO_TAG_PREFIX.length);

    const [hydratedProject, defaultResult, regionResult] = await Promise.all([
        hydratedProjectsCache.get(context, project.id, ({ etagFor }) => fetchHydratedProject(project.id, context, etagFor)),
        fetchPromoVariations(baseUrl, surface, defaultLocale, promoName, context),
        resolvedRegionLocale && resolvedRegionLocale !== defaultLocale
            ? fetchPromoVariations(baseUrl, surface, resolvedRegionLocale, promoName, context)
            : { variations: {}, candidates: {} },
    ]);

    const defaultVariations = defaultResult.variations;
    const regionVariations = regionResult.variations;
    if (!hydratedProject) {
        markDegraded(context, `promotion project ${project.id}`);
        return null;
    }
    const { fragmentPaths, offerOverrides, offerSubstitutions, promoCode } = hydratedProject;
    const seasonal = isSeasonal(project);
    if (!fragmentPaths.length && !offerOverrides.length && !offerSubstitutions.length) {
        logDebug(() => `Promotion project ${project.id} has no fragments or offer overrides, skipping`, context);
        return null;
    }
    logDebug(
        () =>
            `Active promotion project ${project.id} (seasonal=${seasonal}) with ${fragmentPaths.length} fragments, ${offerOverrides.length} offer overrides, promoCode="${promoCode}", ${Object.keys(defaultVariations).length} default variations, ${Object.keys(regionVariations).length} region variations`,
        context,
    );

    return {
        id: project.id,
        path: project.path,
        ...hydratedProject,
        startDate: project.startDate,
        endDate: project.endDate,
        cdtStart: project.cdtStart,
        cdtEnd: project.cdtEnd,
        seasonal,
        defaultVariations,
        regionVariations,
        defaultVariationCandidates: defaultResult.candidates,
        regionVariationCandidates: regionResult.candidates,
    };
}

/**
 * Fetches the surface's promotion projects, collects ALL projects matching the request's
 * surface/locale/time, hydrates each in parallel, and fetches their promo
 * variation folders. Returns `{ activeProjects }` (array sorted most-recent-startDate-first,
 * then stably re-sorted so seasonal projects float to the top) consumed by `customize`.
 * Per-fragment "first applicable project" resolution happens downstream in the customize
 * transformer.
 */
async function init(context) {
    // The listing is surface-scoped now, so the projects fetch gates on the surface resolved by the
    // first fragment fetch. defaultLanguage (which carries regionLocale) still resolves in parallel.
    // regionLocale is NOT available on the init-phase context — it is computed by defaultLanguage.init
    // and only placed on context during the process phase. We must read it from the promise.
    const surfacePromise = getRequestInfos(context).then((infos) => infos.surface);
    const projectsPromise = surfacePromise.then((surface) => (surface ? fetchProjects(context, surface) : null));
    const [surface, projects, defaultLangResult] = await Promise.all([
        surfacePromise,
        projectsPromise,
        context.promises?.defaultLanguage,
    ]);

    if (!surface) return { status: 200, activeProjects: [] };
    if (!projects?.length) return { status: 200, activeProjects: [] };

    const defaultLocale = defaultLangResult?.defaultLocale;
    if (!defaultLocale) return { status: 200, activeProjects: [] };
    const resolvedRegionLocale = defaultLangResult.regionLocale;

    const instant = toInstant(context.instant);
    const { locale, country } = context;
    const effectiveRegionLocale = resolvedRegionLocale ?? locale;

    const matched = projects
        .filter((project) => matchesProject(project, { country, regionLocale: effectiveRegionLocale, instant }, context))
        // Base order: most-recently-started project first (replaces Odin folder order as the tie-break).
        .sort((a, b) => toInstant(b.startDate) - toInstant(a.startDate))
        // Stable secondary sort: seasonal (time-boxed) projects float to the top, preserving
        // the startDate order established above within each bucket.
        .sort((a, b) => (isSeasonal(a) ? 0 : 1) - (isSeasonal(b) ? 0 : 1));
    if (!matched.length) return { status: 200, activeProjects: [] };

    log(
        `Found ${matched.length} active promotion project(s) for surface "${surface}", regionLocale "${effectiveRegionLocale}", country "${country}": ${matched.map((p) => `"${p.name}" (${p.id})`).join(', ')}`,
        context,
    );

    const baseUrl = context.preview?.url ?? FRAGMENT_URL_PREFIX;

    // Hydrate all matched projects concurrently. allSettled (not all) isolates per-project
    // failures: if one project's hydration rejects, the others are still served.
    const settled = await Promise.allSettled(
        matched.map((project) => hydrateProject(project, { baseUrl, surface, defaultLocale, resolvedRegionLocale }, context)),
    );
    const activeProjects = [];
    settled.forEach((result, i) => {
        if (result.status === 'rejected') {
            logError(`Failed to hydrate promotion project ${matched[i].id}: ${result.reason}`, context);
            markDegraded(context, `promotion project ${matched[i].id}`);
        } else if (result.value) {
            activeProjects.push(result.value);
        }
    });

    return { status: 200, activeProjects };
}

/**
 * Builds a flat OSI → promoCode lookup map from project-level promoCode and offer overrides.
 * Project-level promoCode is the default wildcard ('*').
 * Overrides can target specific OSIs or act as wildcards (empty osis list).
 * Specific OSI overrides take priority over the wildcard.
 */
function buildPromoMap(offerOverrides, { regionLocale, country }, projectPromoCode, context) {
    const map = {};
    if (projectPromoCode) {
        map['*'] = projectPromoCode;
    }
    for (const override of offerOverrides) {
        if (override.geos?.length && !matchesGeo(override.geos, { regionLocale, country })) continue;
        if (override.osis.length === 0) {
            if (map['*'] && map['*'] !== override.promoCode) {
                log(`Project promoCode "${map['*']}" overridden by wildcard offer override "${override.promoCode}"`, context);
            }
            map['*'] = override.promoCode;
        } else {
            for (const osi of override.osis) {
                map[osi] = override.promoCode;
            }
        }
    }
    return map;
}

/**
 * For each active project, builds its own promoMap and fragmentPaths Set and
 * places the per-project array on context for the customize transformer to
 * walk per-fragment during tree traversal. Order is preserved (most-recent-startDate-first,
 * then seasonal-projects-on-top) as a tie-break; customize applies an explicit osi entry
 * from any targeting project, so projects with disjoint per-country entries coexist.
 * Matching is done by fragmentPath (locale-independent) so translated fragments are handled correctly.
 */
async function promotions(context) {
    const { activeProjects = [] } = (await context.promises?.promotions) ?? {};
    const { regionLocale, country } = context;
    const promoProjects = preparePromoProjects(
        activeProjects.map((project) => {
            const promoMap = buildPromoMap(project.offerOverrides, { regionLocale, country }, project.promoCode, context);
            return {
                project,
                // Human-readable provenance for a project that touched a fragment: campaign title when
                // available, otherwise the project id. Variation-merge and promoCode-application
                // provenance are tracked separately (a fragment may be touched by two different
                // projects), and exposed downstream as data-promotion-variation-project and
                // data-promotion-project respectively.
                label: project.title ?? project.id,
                promoMap,
                substituteMap: buildSubstituteMap(project.offerSubstitutions ?? [], { regionLocale, country }),
                ignoreVariationOsis: buildIgnoreVariationOsis(project.ignoreVariations ?? [], { regionLocale, country }),
                fragmentPaths: new Set(project.fragmentPaths),
                pznVariationPaths: new Set(project.pznVariationPaths),
                pznVariationReferences: project.pznVariationReferences,
                hasWildcard: Boolean(promoMap['*']),
            };
        }),
    );
    promoProjects.forEach(({ project, promoMap, substituteMap: sm, hasWildcard }) => {
        logDebug(
            () =>
                `Project "${project.id}" promoMap: ${JSON.stringify(promoMap)}, substituteMap: ${JSON.stringify(sm)}, wildcard: ${hasWildcard}`,
            context,
        );
    });
    // Per-project substituteMap stays on each promoProjects entry; customize scopes it per fragment
    // (via promoScopeById) and the wcs transformer applies it.
    return { ...context, status: 200, promoProjects };
}

export const transformer = {
    name: 'promotions',
    process: promotions,
    init,
};
