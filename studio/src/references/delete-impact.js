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

export const DELETE_IMPACT_TIMEOUT_MS = 10_000;
export const DELETE_IMPACT_TOTAL_TIMEOUT_MS = 15_000;
const MAX_PARENT_RESOLUTION_ATTEMPTS = 2;
const ENRICHED_REFERRER_KEYS = ['title', 'model', 'fields'];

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

function createLimitedRequest(signal, timeoutMs) {
    let active = 0;
    const queue = [];
    return async (work) => {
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
            });
            model = fragment.model ?? model;
        } catch (error) {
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
 *
 * @returns {Promise<{ items: Array<Object>, error?: Error }>}
 */
async function resolveMissingReferrers(aem, parentReferences, knownPaths, fragmentTokens, openLocale, found, deadline) {
    const missing = parentReferences
        .filter(({ path }) => {
            if (knownPaths.has(path)) return false;
            knownPaths.add(path);
            return true;
        })
        .map(({ path, title }) => ({ path, title, model: getProjectModelFromFolder(path) }))
        .filter(
            (reference) =>
                !isExcludedReference(reference, fragmentTokens) &&
                (reference.model || !isSelfLocaleVariationPath(reference.path, fragmentTokens)),
        );
    const groups = new Map();
    for (const reference of missing) {
        const key = getReferrerGroupKey(reference);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(reference);
    }
    for (const reference of found) groups.get(getReferrerGroupKey(reference))?.push(reference);
    let error;
    await processConcurrently(
        [...groups.values()],
        async (group) => {
            error = (await resolveReferrerGroup(aem, group, fragmentTokens, openLocale, deadline)) ?? error;
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    return { items: missing.filter((reference) => !isExcludedReference(reference, fragmentTokens)), error };
}

/**
 * Looks up the fragment being deleted with both `referencedBy` endpoints, adding the parents only
 * the POST finds. Either endpoint failing is reported as `error`, keeping what the other found.
 *
 * @returns {Promise<{ items: Array<Object>, error?: Error }>}
 */
async function lookUpFragment(aem, fragment, ignoredPaths, parentPath, deadline) {
    const [byId, byPath] = await Promise.allSettled([
        getReferencingItems(aem, fragment, { request: deadline }),
        deadline((controller) => aem.sites.cf.fragments.getReferencedBy(fragment.path, controller)),
    ]);
    const found = byId.status === 'fulfilled' ? byId.value : [];
    const error = byId.reason ?? byPath.reason;
    if (byPath.status === 'rejected') return { items: found, error };
    // An already-settled parentPath queues its microtask before undefined and wins the race.
    // Otherwise undefined wins without waiting; normalizeReferrers filters the parent once it resolves.
    const settledParentPath = await Promise.race([parentPath, undefined]);
    const knownPaths = new Set([...ignoredPaths, settledParentPath, ...found.map(({ path }) => path)]);
    const fragmentTokens = getFragmentTokens(fragment);
    const resolved = await resolveMissingReferrers(
        aem,
        byPath.value?.parentReferences ?? [],
        knownPaths,
        fragmentTokens,
        fragment.locale ?? fragmentTokens.parsedLocale,
        found,
        deadline,
    );
    return { items: [...found, ...resolved.items], error: error ?? resolved.error };
}

/**
 * Looks up a variation deleted with the fragment, resolving its id by path when the fragment's
 * references do not carry it. Keeps resolved display data even if the reference lookup fails.
 *
 * @returns {Promise<{ items: Array<Object>, variation?: Object, error?: Error }>}
 */
async function lookUpVariation(aem, path, knownReference, deadline) {
    let variation = knownReference;
    try {
        if (!variation?.id) {
            const { id, title, fields } = await deadline((controller) =>
                aem.sites.cf.fragments.getByPath(path, { references: 'none', signal: controller.signal }),
            );
            variation = { ...knownReference, id, title, fields };
        }
        return { items: await getReferencingItems(aem, { id: variation.id, path }, { request: deadline }), variation };
    } catch (error) {
        return { items: [], variation, error };
    }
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
 * All lookups share a five-wide request limiter. Every request, and every page of a paginated one,
 * is aborted after `timeoutMs` from dispatch, and the whole load after `totalTimeoutMs`: the lookups
 * still pending or not yet started then fail like a timed-out request. Resolved variation display data is keyed by path in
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
 * @returns {Promise<{ buckets: Array<Object>, variationsByPath: Map<string, Object>, checked: number, total: number, failedTargets: string[], promotionLookupFailed: boolean }>}
 */
export async function loadDeleteImpact(repository, fragment, variationsToDelete, options) {
    const {
        abortController,
        parentPath,
        onProgress,
        timeoutMs = DELETE_IMPACT_TIMEOUT_MS,
        totalTimeoutMs = DELETE_IMPACT_TOTAL_TIMEOUT_MS,
    } = options;
    const { aem } = repository;
    const { signal } = abortController;
    const deadline = createLimitedRequest(AbortSignal.any([signal, AbortSignal.timeout(totalTimeoutMs)]), timeoutMs);
    const fragmentTokens = getFragmentTokens(fragment);
    const ignoredPaths = new Set([fragment.path, ...variationsToDelete]);
    const referencesByPath = new Map((fragment.references ?? []).map((reference) => [reference.path, reference]));
    const variationsByPath = new Map();
    const referrers = new Map();
    const failedTargets = new Set();
    const total = variationsToDelete.length + 1;
    let checked = 0;

    const promotionLookup = findPromotionProjects(repository, fragment, variationsToDelete, deadline, signal);

    onProgress?.({ checked, total });
    await processConcurrently(
        [null, ...variationsToDelete],
        async (path) => {
            if (signal.aborted) return;
            const { items, variation, error } = path
                ? await lookUpVariation(aem, path, referencesByPath.get(path), deadline)
                : await lookUpFragment(aem, fragment, ignoredPaths, parentPath, deadline);
            if (signal.aborted) return;
            addReferrers(referrers, items, path);
            if (variation) variationsByPath.set(path, variation);
            if (error) {
                const target = path ?? fragment.path;
                failedTargets.add(target);
                console.error('Delete impact: reference lookup failed for', target, error);
            }
            checked += 1;
            onProgress?.({ checked, total });
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    const promotion = await promotionLookup;
    for (const { item, via } of promotion.referrers) addReferrers(referrers, [item], via);
    const items = normalizeReferrers(referrers, ignoredPaths, await parentPath);
    return {
        buckets: bucketReferences(items, fragmentTokens, fragment.locale ?? fragmentTokens.parsedLocale),
        variationsByPath,
        checked,
        total,
        failedTargets: [...failedTargets],
        promotionLookupFailed: promotion.failed,
    };
}
