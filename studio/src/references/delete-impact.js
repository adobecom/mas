import {
    BULK_PUBLISH_PROJECT_MODEL_PATH,
    BULK_PUBLISH_PROJECTS_FOLDER,
    PROMOTION_MODEL_PATH,
    ROOT_PATH,
    TAG_PROMOTION_PREFIX,
    TRANSLATION_PROJECT_MODEL_PATH,
} from '../constants.js';
import { processConcurrently, VARIATIONS_CONCURRENCY_LIMIT } from '../common/utils/item-loading.js';
import { getDefaultLocaleCode } from '../locales.js';
import {
    getPromoNameFromPromoVariationPath,
    getPromotionTagFromFragment,
    isPromoVariationPath,
} from '../promotions/promotion-model.js';
import * as promotionsRepository from '../promotions/promotions-repository.js';
import {
    bucketReferences,
    chooseRepresentative,
    findPromotionProjectsByTags,
    getFragmentTokens,
    getReferencingItems,
    isExcludedReference,
    isSelfLocaleVariationPath,
} from './references-repository.js';
import {
    canFetchFragmentUsage,
    fetchFragmentsUsage,
    formatCountries,
    resolveRegion,
    USAGE_BATCH_LIMIT,
    usageFailureReason,
} from './usage-repository.js';

export const DELETE_IMPACT_TIMEOUT_MS = 10_000;
export const DELETE_IMPACT_TOTAL_TIMEOUT_MS = 15_000;
const DELETE_IMPACT_RESOLUTION_TIMEOUT_MS = 30_000;
const MAX_PARENT_RESOLUTION_ATTEMPTS = 2;
const ENRICHED_REFERRER_KEYS = ['title', 'model', 'fields'];

/**
 * Whether any part of a delete impact could not be checked, so the list may be incomplete.
 *
 * @param {Object|null} impact result of `loadDeleteImpact`, plus the editor's `parentLookupFailed`
 * @returns {boolean}
 */
export function hasDeleteImpactFailures(impact) {
    return Boolean(
        impact?.failedTargets?.length ||
            impact?.promotionLookupFailed ||
            impact?.parentLookupFailed ||
            impact?.usage?.available === false ||
            impact?.usage?.incomplete,
    );
}

const PROJECT_FOLDERS = [
    { pattern: new RegExp(`^${ROOT_PATH}/promotions/`), modelPath: PROMOTION_MODEL_PATH },
    { pattern: new RegExp(`^${ROOT_PATH}/[^/]+/translations/`), modelPath: TRANSLATION_PROJECT_MODEL_PATH },
    {
        pattern: new RegExp(`^${ROOT_PATH}/[^/]+/${BULK_PUBLISH_PROJECTS_FOLDER}/`),
        modelPath: BULK_PUBLISH_PROJECT_MODEL_PATH,
    },
];

/**
 * Model of a project, inferred from the folder it is stored in. The POST `referencedBy` endpoint
 * returns no model, so this classifies a parent whose fragment could not be resolved.
 *
 * @param {string} path
 * @returns {{ path: string }|undefined}
 */
function getProjectModelFromFolder(path) {
    const folder = PROJECT_FOLDERS.find(({ pattern }) => pattern.test(path));
    return folder ? { path: folder.modelPath } : undefined;
}

function getReferrerGroupKey(reference) {
    if (getProjectModelFromFolder(reference.path)) return reference.path;
    const { surface, fragmentPath } = getFragmentTokens(reference);
    return surface ? `${surface}/${fragmentPath}` : reference.path;
}

function createLimitedRequest(timeoutMs) {
    let active = 0;
    const queue = [];
    return async (signal, work) => {
        signal.throwIfAborted();
        await new Promise((resolve) => {
            if (active < VARIATIONS_CONCURRENCY_LIMIT) {
                active += 1;
                resolve();
            } else {
                queue.push(resolve);
            }
        });
        try {
            return await withDeadline({ signal }, timeoutMs, work);
        } finally {
            const next = queue.shift();
            if (next) next();
            else active -= 1;
        }
    };
}

function addReferrers(referrers, items, viaPath) {
    for (const item of items) {
        if (!referrers.has(item.path)) referrers.set(item.path, { item, direct: false, via: new Set() });
        const referrer = referrers.get(item.path);
        const known = referrer.item;
        if (!known.id && item.id) referrer.item = { ...known, ...item };
        for (const key of ENRICHED_REFERRER_KEYS) {
            const value = referrer.item[key] || known[key] || item[key];
            if (value) referrer.item = { ...referrer.item, [key]: value };
        }
        if (item.availability) referrer.item = { ...referrer.item, availability: item.availability };
        if (viaPath) referrer.via.add(viaPath);
        else referrer.direct = true;
    }
}

function normalizeReferrers(referrers, ignoredPaths, parentPath) {
    const kept = [...referrers.values()].filter(({ item }) => !ignoredPaths.has(item.path) && item.path !== parentPath);
    const models = new Map(kept.filter(({ item }) => item.model).map(({ item }) => [getReferrerGroupKey(item), item.model]));
    return kept.map(({ item, direct, via }) => ({
        ...item,
        model: item.model ?? models.get(getReferrerGroupKey(item)),
        via: direct ? [] : [...via],
    }));
}

/**
 * Resolves `id` and `model` for one locale group of parents, trying the representative and at most one
 * fallback sibling. Returns the last failure other than a not-found unless the group ends up with a model
 * and a linkable `id`, so a folder-inferred model does not hide a failed lookup.
 *
 * @returns {Promise<Error|undefined>}
 */
async function resolveReferrerGroup(aem, group, fragmentTokens, openLocale, deadline) {
    let model = group.find((reference) => reference.model)?.model;
    const decorated = group.map((reference) => ({ ...reference, locale: getFragmentTokens(reference).parsedLocale }));
    const representative = chooseRepresentative(
        decorated,
        openLocale,
        getDefaultLocaleCode(fragmentTokens.surface, openLocale),
    );
    const candidates = [
        group.find(({ path }) => path === representative.path),
        ...group.filter(({ path }) => path !== representative.path),
    ];
    let failure;
    for (const reference of candidates.slice(0, MAX_PARENT_RESOLUTION_ATTEMPTS)) {
        if (reference.id && model) break;
        try {
            const fragment = await deadline((controller) =>
                aem.sites.cf.fragments.getByPath(reference.path, { references: 'none', signal: controller.signal }),
            );
            Object.assign(reference, {
                id: fragment.id,
                title: fragment.title ?? reference.title,
                fields: fragment.fields ?? reference.fields,
                availability: 'available',
            });
            model = fragment.model ?? model;
        } catch (error) {
            reference.availability = error.status === 404 ? 'not-found' : 'unverified';
            if (error.status !== 404) failure = error;
            if (error.name === 'AbortError' || error.name === 'TimeoutError') break;
            console.error('Delete impact: parent resolution failed for', reference.path, error);
        }
        if (model) break;
    }
    for (const reference of group) reference.model ??= model;
    return model && group.some(({ id }) => id) ? undefined : failure;
}

/**
 * Runs `work` with an abort controller that fires on the caller's abort or after `timeoutMs`, and
 * settles as soon as it fires, even if `work` ignores the signal. `work` is not started once the
 * caller has aborted.
 *
 * @template T
 * @param {{ signal: AbortSignal }} abortController
 * @param {number} timeoutMs
 * @param {(controller: AbortController) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withDeadline(abortController, timeoutMs, work) {
    abortController.signal.throwIfAborted();
    const signal = AbortSignal.any([abortController.signal, AbortSignal.timeout(timeoutMs)]);
    const controller = new AbortController();
    let abort;
    const aborted = new Promise((resolve, reject) => {
        abort = () => {
            controller.abort(signal.reason);
            reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
    });
    try {
        return await Promise.race([work(controller), aborted]);
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

/**
 * Lists the parents the POST `referencedBy` endpoint knows about but the GET-by-id endpoint missed,
 * resolved once per locale group for `id` and `model`. Locale copies inherit a known sibling's
 * model; unresolved projects use their folder model. A locale variation of the fragment
 * is dropped by its path before resolving, since the POST gives it no model to exclude it by.
 * Parents in `settledReferences`, resolved by a previous attempt, are reused without resolving them again.
 *
 * @returns {Promise<{ items: Array<Object>, settledReferences: Map<string, Object>, error?: Error }>}
 */
async function resolveMissingReferrers(
    aem,
    parentReferences,
    knownPaths,
    fragmentTokens,
    openLocale,
    found,
    deadline,
    settledReferences,
) {
    const missing = parentReferences
        .filter(({ path }) => {
            if (knownPaths.has(path)) return false;
            knownPaths.add(path);
            return true;
        })
        .map(({ path, title }) => settledReferences.get(path) ?? { path, title, model: getProjectModelFromFolder(path) })
        .filter(
            (reference) =>
                !isExcludedReference(reference, fragmentTokens) &&
                (reference.model || !isSelfLocaleVariationPath(reference.path, fragmentTokens)),
        );
    const groups = new Map();
    for (const reference of missing) {
        if (settledReferences.has(reference.path)) continue;
        const key = getReferrerGroupKey(reference);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(reference);
    }
    for (const reference of found) groups.get(getReferrerGroupKey(reference))?.push(reference);
    const settledKeys = new Set();
    let error;
    await processConcurrently(
        [...groups],
        async ([key, group]) => {
            const failure = await resolveReferrerGroup(aem, group, fragmentTokens, openLocale, deadline);
            if (failure) error = failure;
            else settledKeys.add(key);
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    const settled = missing.filter(
        (reference) => settledReferences.has(reference.path) || settledKeys.has(getReferrerGroupKey(reference)),
    );
    return {
        items: missing.filter((reference) => !isExcludedReference(reference, fragmentTokens)),
        settledReferences: new Map(settled.map((reference) => [reference.path, reference])),
        error,
    };
}

/**
 * Looks up the fragment being deleted with both `referencedBy` endpoints, adding the parents only
 * the POST finds. Either endpoint failing is reported as `error`, keeping what the other found.
 * A retry reuses the `parentReferences` and `settledReferences` of the previous attempt, so it neither
 * repeats a POST that answered nor resolves the parents that attempt already resolved. The parents are
 * resolved with `resolutionDeadline`, which has its own overall timeout instead of the load's.
 *
 * @returns {Promise<{ items: Array<Object>, parentReferences?: Array<Object>, settledReferences?: Map<string, Object>, error?: Error }>}
 */
async function lookUpFragment(aem, fragment, ignoredPaths, parentPath, deadline, resolutionDeadline, previous) {
    const [byId, byPath] = await Promise.allSettled([
        deadline((controller) => getReferencingItems(aem, fragment, { signal: controller.signal })),
        previous?.parentReferences
            ? { parentReferences: previous.parentReferences }
            : deadline((controller) => aem.sites.cf.fragments.getReferencedBy(fragment.path, controller)),
    ]);
    const found = byId.status === 'fulfilled' ? byId.value : [];
    const error = byId.reason ?? byPath.reason;
    if (byPath.status === 'rejected') return { items: found, error };
    // An already-settled parentPath queues its microtask before undefined and wins the race.
    // Otherwise undefined wins without waiting; normalizeReferrers filters the parent once it resolves.
    const settledParentPath = await Promise.race([parentPath, undefined]);
    const knownPaths = new Set([...ignoredPaths, settledParentPath, ...found.map(({ path }) => path)]);
    const fragmentTokens = getFragmentTokens(fragment);
    const parentReferences = byPath.value?.parentReferences ?? [];
    const resolved = await resolveMissingReferrers(
        aem,
        parentReferences,
        knownPaths,
        fragmentTokens,
        fragment.locale ?? fragmentTokens.parsedLocale,
        found,
        resolutionDeadline,
        previous?.settledReferences ?? new Map(),
    );
    return {
        items: [...found, ...resolved.items],
        parentReferences,
        settledReferences: resolved.settledReferences,
        error: error ?? resolved.error,
    };
}

/**
 * Resolves a variation deleted with the fragment, by path when the fragment's references do not carry
 * its id. Keeps the known display data even if resolving fails.
 *
 * @returns {Promise<{ variation?: Object, error?: Error }>}
 */
async function resolveVariation(aem, path, knownReference, deadline) {
    if (knownReference?.id) return { variation: knownReference };
    try {
        const { id, title, fields } = await deadline((controller) =>
            aem.sites.cf.fragments.getByPath(path, { references: 'none', signal: controller.signal }),
        );
        return { variation: { ...knownReference, id, title, fields } };
    } catch (error) {
        return { variation: knownReference, error };
    }
}

/**
 * Looks up a variation deleted with the fragment by its resolved id.
 *
 * @returns {Promise<{ items: Array<Object>, variation?: Object, error?: Error }>}
 */
async function lookUpVariation(aem, path, { variation, error }, deadline) {
    if (error) return { items: [], variation, error };
    try {
        const items = await deadline((controller) =>
            getReferencingItems(aem, { id: variation.id, path }, { signal: controller.signal }),
        );
        return { items, variation };
    } catch (lookupError) {
        return { items: [], variation, error: lookupError };
    }
}

/**
 * Merges the pages that requested any of the targets into one list, busiest first. A page requested
 * through several targets is listed once with its requests summed, and `via` names the variations it
 * requested (none when it requested the fragment itself), in path order. Its countries and region are
 * resolved again from the raw per-country and per-region requests summed across targets, so it falls
 * back to Global when no region dominates the merged traffic.
 *
 * @param {Array<{ path: string|null, usage: { updatedAt: string|null, pages: Array<Object> } }>} targets
 * @returns {{ updatedAt: string|null, pages: Array<Object> }}
 */
export function mergeUsagePages(targets) {
    const pages = new Map();
    let updatedAt = null;
    const orderedTargets = [...targets].sort((a, b) => (a.path ?? '').localeCompare(b.path ?? ''));
    for (const { path, usage } of orderedTargets) {
        if (usage.updatedAt && (!updatedAt || usage.updatedAt > updatedAt)) updatedAt = usage.updatedAt;
        for (const { requestsByCountry = {}, requestsByRegion = {}, ...page } of usage.pages) {
            const key = `${page.url}#${page.locale}`;
            const merged = pages.get(key);
            if (!merged) {
                pages.set(key, {
                    ...page,
                    direct: !path,
                    via: new Set(path ? [path] : []),
                    requestsByCountry: { ...requestsByCountry },
                    requestsByRegion: { ...requestsByRegion },
                });
                continue;
            }
            merged.requests += page.requests;
            for (const [country, requests] of Object.entries(requestsByCountry)) {
                merged.requestsByCountry[country] = (merged.requestsByCountry[country] ?? 0) + requests;
            }
            for (const [region, requests] of Object.entries(requestsByRegion)) {
                merged.requestsByRegion[region] = (merged.requestsByRegion[region] ?? 0) + requests;
            }
            merged.countries = formatCountries(merged.requestsByCountry);
            merged.region = resolveRegion(null, merged.requests, merged.requestsByRegion);
            if (path) merged.via.add(path);
            else merged.direct = true;
        }
    }
    return {
        updatedAt,
        pages: Array.from(pages.values(), ({ direct, via, requestsByCountry, requestsByRegion, ...page }) => ({
            ...page,
            via: direct ? [] : [...via],
        })).sort((a, b) => b.requests - a.requests || a.url.localeCompare(b.url) || a.locale.localeCompare(b.locale)),
    };
}

async function requestLivePages(fetchUsage, idsByTarget, deadline) {
    const ids = await idsByTarget;
    const response = await deadline((controller) => fetchUsage([...ids.keys()], { signal: controller.signal }));
    if (!response.available) {
        throw Object.assign(new Error('Live page data unavailable'), { reason: response.reason });
    }
    return Array.from(ids, ([id, path]) => ({ path, usage: response.items[id] }));
}

/**
 * Lists the live pages that requested the fragment or a variation deleted with it. Each entry of
 * `usageTargets` maps ids to target paths and is requested as soon as it settles, so the known ids
 * do not wait for the variations resolved by path. `deadline` limits and bounds them separately from
 * the AEM request limiter, so they never queue behind `referencedBy` lookups. A variation that could not be resolved
 * (rejected entry), whose request failed or whose usage came back unavailable makes the result `incomplete`; it is
 * unavailable when no target's usage was read, with the `reason` (see USAGE_FAILURES) of the first failure.
 *
 * @param {Array<Promise<Map<string, string|null>>|Map<string, string|null>>} usageTargets
 * @returns {Promise<{ available: boolean, reason?: string, incomplete?: boolean, updatedAt?: string|null, pages?: Array<Object> }>}
 */
async function findLivePages(fetchUsage, usageTargets, deadline, signal) {
    const results = await Promise.allSettled(
        usageTargets.map((idsByTarget) => requestLivePages(fetchUsage, idsByTarget, deadline)),
    );
    if (signal.aborted) return null;
    const failures = results.filter(({ status }) => status === 'rejected');
    for (const { reason } of failures) console.error('Delete impact: live page lookup failed:', reason);
    const targets = results.flatMap(({ value }) => value ?? []);
    const read = targets.filter(({ usage }) => usage.available);
    if (!read.length) {
        const reason = failures.length ? usageFailureReason(failures[0].reason) : targets[0].usage.reason;
        return reason ? { available: false, reason } : { available: false };
    }
    return { available: true, incomplete: read.length < targets.length || failures.length > 0, ...mergeUsagePages(read) };
}

/**
 * Lists the promotion projects the fragment and the promo variations deleted with it belong to.
 * `referencedBy` never returns them: a project's `fragments` field holds the default card, so the
 * fragment's `mas:promotion/` tag, or the promotions folder of a deleted promo variation, is the only
 * link. Stale promotion lists are revalidated before use. A failed lookup is reported rather than
 * thrown, so it does not discard the references found.
 *
 * @returns {Promise<{ referrers: Array<{ item: Object, via?: string }>, failed: boolean }>}
 */
async function findPromotionProjects(repository, fragment, variationsToDelete, deadline, signal) {
    const promotionTags = [
        { tagId: getPromotionTagFromFragment(fragment) },
        ...variationsToDelete
            .filter(isPromoVariationPath)
            .map((path) => ({ tagId: `${TAG_PROMOTION_PREFIX}${getPromoNameFromPromoVariationPath(path)}`, via: path })),
    ].filter(({ tagId }) => tagId);
    const { matches, failed } = await findPromotionProjectsByTags(
        promotionTags,
        () =>
            deadline(() =>
                promotionsRepository.getPromotionProjectsForProbe(() => repository.loadPromotions({ rethrow: true }), {
                    fresh: true,
                }),
            ),
        { signal },
    );
    const referrers = matches.map(({ project, via }) => ({ item: { ...project, model: { path: PROMOTION_MODEL_PATH } }, via }));
    return { referrers, failed };
}

/**
 * Lists what deleting a fragment takes with it: the collections, cards and projects that reference the
 * fragment or any of the variations deleted with it, bucketed for display.
 *
 * Every target (the fragment and each variation) is looked up with the GET-by-id `referencedBy`
 * endpoint, a few at a time. The GET under-reports heavily referenced fragments, so the fragment
 * itself is also looked up with the POST endpoint, and the parents only the POST finds are added.
 * Referrers that are deleted too (or the parent of a deleted variation) are dropped; one referenced
 * by several targets is listed once, with `via` naming the variations it was reached through (none
 * when it references the fragment itself). Promotion projects, which `referencedBy` never returns,
 * are matched by the fragment's promotion tag and by the folder of each promo variation deleted with it.
 *
 * Each variation missing from the fragment's references is resolved by path before its own lookup,
 * without holding up the fragment's or any other target's. The live pages that requested the fragment
 * or a variation (`usage`, see `mergeUsagePages`) are fetched from `fragment-usage` right away for the
 * fragment and the variations with a known id, in batches of USAGE_BATCH_LIMIT ids that settle independently,
 * and for each variation resolved by path
 * as soon as it resolves. `usage` is `incomplete` when a variation could not be resolved or its request
 * failed. It is skipped, leaving `usage` null, when Studio has no IO backend.
 *
 * The AEM lookups share a five-wide request limiter; the live page requests, sent to IO rather than AEM,
 * use their own five-wide limiter. Every request is aborted after `timeoutMs` from dispatch, and the whole load after
 * `totalTimeoutMs`: the lookups still pending or not yet started then fail like a timed-out request. Resolving the
 * parents only the POST finds is bounded by the longer `resolutionTimeoutMs` instead, since a heavily referenced
 * fragment has too many to resolve within `totalTimeoutMs`; the parents still unresolved then are kept as unverified
 * and the fragment is reported as unchecked. Each of those requests is still bounded by `timeoutMs`. Resolved variation display data is keyed by path in
 * `variationsByPath`. A target whose lookup fails is listed in
 * `failedTargets` instead of failing the whole load, so the result is always usable. Once
 * `abortController` aborts, the remaining targets are skipped and none is reported as failed.
 *
 * @param {import('../mas-repository.js').MasRepository} repository
 * @param {Object} fragment the fragment being deleted
 * @param {string[]} variationsToDelete paths of the variations deleted with it
 * @param {Object} options
 * @param {AbortController} options.abortController
 * @param {string|Promise<string|undefined>} [options.parentPath] parent of a variation being deleted; its link is
 *   removed, not the parent. A pending lookup lets the reference lookups start without it; it must always settle.
 * @param {(progress: { checked: number, total: number }) => void} [options.onProgress]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.totalTimeoutMs]
 * @param {number} [options.resolutionTimeoutMs]
 * @param {typeof fetchFragmentsUsage|null} [options.fetchUsage] live page lookup; null skips it
 * @param {Object} [options.previousImpact] retry failed reference targets and a failed promotion lookup only, reusing
 *   all other results; live pages are reused only when complete, otherwise requested again for every target
 * @returns {Promise<{ buckets: Array<Object>, usage: Object|null, variationsByPath: Map<string, Object>, checked: number, total: number, failedTargets: string[], promotionLookupFailed: boolean }>}
 */
export async function loadDeleteImpact(repository, fragment, variationsToDelete, options) {
    const {
        abortController,
        parentPath,
        onProgress,
        previousImpact,
        timeoutMs = DELETE_IMPACT_TIMEOUT_MS,
        totalTimeoutMs = DELETE_IMPACT_TOTAL_TIMEOUT_MS,
        resolutionTimeoutMs = DELETE_IMPACT_RESOLUTION_TIMEOUT_MS,
        fetchUsage = canFetchFragmentUsage() ? fetchFragmentsUsage : null,
    } = options;
    const { aem } = repository;
    const { signal } = abortController;
    const loadSignal = AbortSignal.any([signal, AbortSignal.timeout(totalTimeoutMs)]);
    const aemRequest = createLimitedRequest(timeoutMs);
    const deadline = (work) => aemRequest(loadSignal, work);
    const resolutionSignal = AbortSignal.any([signal, AbortSignal.timeout(resolutionTimeoutMs)]);
    const resolutionDeadline = (work) => aemRequest(resolutionSignal, work);
    const usageRequest = createLimitedRequest(timeoutMs);
    const fragmentTokens = getFragmentTokens(fragment);
    const ignoredPaths = new Set([fragment.path, ...variationsToDelete]);
    const referencesByPath = new Map((fragment.references ?? []).map((reference) => [reference.path, reference]));
    const variationsByPath = new Map();
    const referrers = new Map();
    const failedTargets = new Set();
    const referenceResults = new Map(previousImpact?.referenceResults);
    const total = variationsToDelete.length + 1;
    let checked = 0;

    const promotionLookup =
        previousImpact && !previousImpact.promotionResult.failed
            ? previousImpact.promotionResult
            : findPromotionProjects(repository, fragment, variationsToDelete, deadline, signal);
    const needsLookup = (path) => !referenceResults.has(path) || previousImpact.failedTargets.includes(path);

    onProgress?.({ checked, total });
    const checkTarget = async (path, lookup) => {
        const { items, error, ...retryState } = await lookup;
        if (signal.aborted) return;
        const target = path ?? fragment.path;
        const result = {
            ...retryState,
            items: error ? [...(referenceResults.get(target)?.items ?? []), ...items] : items,
        };
        const { variation } = result;
        referenceResults.set(target, result);
        addReferrers(referrers, result.items, path);
        if (variation) variationsByPath.set(path, variation);
        if (error) {
            failedTargets.add(target);
            console.error('Delete impact: reference lookup failed for', target, error);
        }
        checked += 1;
        onProgress?.({ checked, total });
    };
    const fragmentCheck = checkTarget(
        null,
        needsLookup(fragment.path)
            ? lookUpFragment(
                  aem,
                  fragment,
                  ignoredPaths,
                  parentPath,
                  deadline,
                  resolutionDeadline,
                  referenceResults.get(fragment.path),
              )
            : referenceResults.get(fragment.path),
    );
    const resolvedVariations = variationsToDelete.map((path) =>
        needsLookup(path)
            ? resolveVariation(aem, path, previousImpact?.variationsByPath.get(path) ?? referencesByPath.get(path), deadline)
            : Promise.resolve(referenceResults.get(path)),
    );
    const variationChecks = variationsToDelete.map((path, index) =>
        checkTarget(
            path,
            needsLookup(path)
                ? resolvedVariations[index].then((resolved) => lookUpVariation(aem, path, resolved, deadline))
                : referenceResults.get(path),
        ),
    );
    const reuseUsage = previousImpact?.usage?.available && !previousImpact.usage.incomplete;
    const usageTargets = () => {
        const knownUsageTargets = [[fragment.id, null]];
        const resolvingUsageTargets = [];
        for (const [index, path] of variationsToDelete.entries()) {
            const id = referencesByPath.get(path)?.id ?? previousImpact?.variationsByPath.get(path)?.id;
            if (id) {
                knownUsageTargets.push([id, path]);
                continue;
            }
            resolvingUsageTargets.push(
                resolvedVariations[index].then(({ variation, error }) => {
                    if (!variation?.id) throw error ?? new Error(`No id for ${path}`);
                    return new Map([[variation.id, path]]);
                }),
            );
        }
        const knownUsageBatches = [];
        for (let index = 0; index < knownUsageTargets.length; index += USAGE_BATCH_LIMIT) {
            knownUsageBatches.push(new Map(knownUsageTargets.slice(index, index + USAGE_BATCH_LIMIT)));
        }
        return [...knownUsageBatches, ...resolvingUsageTargets];
    };
    let liveLookup = null;
    if (reuseUsage) liveLookup = previousImpact.usage;
    else if (fetchUsage) {
        liveLookup = findLivePages(fetchUsage, usageTargets(), (work) => usageRequest(loadSignal, work), signal);
    }
    await Promise.all([fragmentCheck, ...variationChecks]);
    const [promotion, usage] = await Promise.all([promotionLookup, liveLookup]);
    for (const { item, via } of promotion.referrers) addReferrers(referrers, [item], via);
    const items = normalizeReferrers(referrers, ignoredPaths, await parentPath);
    const itemsByPath = new Map(items.map((item) => [item.path, item]));
    const buckets = bucketReferences(items, fragmentTokens, fragment.locale ?? fragmentTokens.parsedLocale);
    const other = buckets.find(({ key }) => key === 'other');
    if (other) {
        other.rows = other.rows.map((row) => {
            const reference = itemsByPath.get(row.path);
            return {
                ...row,
                modelPath: reference.model?.path,
                availability: reference.id ? 'available' : (reference.availability ?? 'unverified'),
                link: reference.id
                    ? `${aem.baseUrl}/assetdetails.html${row.path.split('/').map(encodeURIComponent).join('/')}`
                    : null,
            };
        });
    }
    return {
        buckets,
        usage,
        variationsByPath,
        checked,
        total,
        failedTargets: [...failedTargets],
        promotionLookupFailed: promotion.failed,
        referenceResults,
        promotionResult: promotion,
    };
}
