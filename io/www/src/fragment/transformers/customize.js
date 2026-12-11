import { PATH_TOKENS } from '../utils/paths.js';
import {
    CARD_MODEL_ID,
    COLLECTION_MODEL_ID,
    geoMatchScore,
    getRequestInfos,
    hasGeoTag,
    matchesGeo,
    PZN_FOLDER,
    skimFragmentFromReferences,
    VALID_PARAMETER_VALUE_REGEX,
} from '../utils/common.js';
import { logDebug, logError } from '../utils/log.js';
import { normalizeExplicitEmptyInFields } from '../utils/explicit-empty.js';
import { preparePromoProjects } from './promotions.js';

// Per-variant fields whose array values must be concatenated (parent + child) rather than overwritten.
const MERGE_CONFIG = {
    DO_NOT_MERGE_KEYS: ['id', 'path'],
    'compare-chart-column': { arraysToMerge: ['features'] },
};

/**
 * Resolves the same fragment-init payload as the `defaultLanguage` transformer (`body`, `defaultLocale`, `regionLocale`, etc.)
 * by awaiting `context.promises.defaultLanguage`. Validates `surface` and `fragmentPath` from `requestInfos` first.
 *
 * @param {*} context - Request context; must include `promises.defaultLanguage` when run inside the fragment pipeline.
 * @param {{ surface?: string, fragmentPath?: string }} requestInfos - Parsed request/fragment location (same object returned by `getRequestInfos`).
 * @returns {Promise<{ status: number, body?: *, defaultLocale?: string, locale?: string, regionLocale?: string, message?: string, [key: string]: * }>}
 */
async function resolveFragmentInit(context, requestInfos) {
    const { surface, fragmentPath } = requestInfos;
    if (!surface || !fragmentPath) {
        return { status: 400, message: 'Missing surface or fragmentPath' };
    }
    return await context.promises.defaultLanguage;
}

function deepMerge(...objects) {
    return _deepMerge(true, objects);
}

/**
 * Merges a layer (variation, mask) over a fragment. An icon's alt text describes it: on a fragment with baselines, a layer
 * setting its own icons, cleared ones (['']) included, never keeps the fragment alt text, while a layer without icons
 * ([] or unset) inherits them along with their alt text, and can override the alt text alone. Fragments without baselines
 * keep a plain merge: their variations changing the icon only keep the fragment alt text.
 */
function mergeLayer(fragment, layer) {
    const icons = layer.fields?.mnemonicIcon;
    const usesBaselines = fragment.offerBaselineId || fragment.fragmentBaselineId || fragment.fragmentSegmentBaselineId;
    if (!usesBaselines || icons === undefined || (Array.isArray(icons) && !icons.length)) return deepMerge(fragment, layer);
    const { mnemonicAlt, ...fields } = fragment.fields;
    return deepMerge({ ...fragment, fields }, layer);
}

function _deepMerge(topLevel, objects, keyOrder) {
    const result = {};
    if (topLevel) {
        MERGE_CONFIG.DO_NOT_MERGE_KEYS.map((key) => {
            if (objects[0]?.[key] !== undefined) {
                result[key] = objects[0][key];
            }
        });
    }
    for (const [key, value] of Object.entries(keyOrder ?? {})) {
        if (!Object.hasOwn(result, key)) {
            result[key] =
                typeof value === 'object' && value !== null && !Array.isArray(value) ? _deepMerge(false, [], value) : undefined;
        }
    }
    for (const obj of objects) {
        for (const key in obj) {
            if (topLevel && MERGE_CONFIG.DO_NOT_MERGE_KEYS.includes(key)) {
                continue;
            }
            if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
                result[key] = _deepMerge(false, [result[key] || {}, obj[key]]);
            } else {
                if (!Array.isArray(obj[key]) || obj[key].length > 0) {
                    // Preserve left value when right is undefined; only overwrite for '' (explicit clear) or other defined values
                    if (obj[key] !== undefined || result[key] === undefined) {
                        result[key] = obj[key];
                    }
                }
            }
        }
    }
    // Some variants carry partial array fields across variations (e.g. compare-chart `features`);
    // concatenate parent + child into the freshly-built result instead of mutating `child`
    // (a shared reference reused by sibling merges).
    const arraysToMerge = MERGE_CONFIG[result.fields?.variant]?.arraysToMerge;
    arraysToMerge?.forEach((field) => {
        const values = objects.flatMap((obj) => obj?.fields?.[field]?.value || []);
        if (result.fields?.[field] && values.length) {
            result.fields[field].value = values;
        }
    });
    return result;
}

function extractVariationBasedOnPath(variations, references, pattern) {
    return variations
        .filter((variationId) => pattern.test(references[variationId]?.value?.path))
        .map((variationId) => references[variationId].value);
}

function findRegionalVariation(variations, customizeContext) {
    const { surface, regionLocale, references } = customizeContext;
    const pattern = new RegExp(`/content/dam/mas/${surface}/${regionLocale}/.+`);
    const regionalVariations = extractVariationBasedOnPath(variations, references, pattern);
    return regionalVariations.length > 0 ? regionalVariations[0] : null;
}

function parsePznTokens(pzn) {
    if (pzn == null || pzn === '') {
        return [];
    }
    return String(pzn)
        .split(',')
        .map((token) => token.trim());
}

function init(context) {
    const { pzn } = context;
    const tokens = parsePznTokens(pzn);
    if (pzn && tokens.some((token) => !VALID_PARAMETER_VALUE_REGEX.test(token))) {
        logError(`Invalid pzn value '${pzn}', ignoring...`, context);
        return { pzn: undefined, pznTokens: [] };
    }
    return { pzn, pznTokens: tokens.filter(Boolean) };
}

const PZN_TAG_RE = /(?:^|[/:])pzn\/(.+)$/i;

function countMatchedPznTokens(tags, tokens) {
    let n = 0;
    for (const token of tokens) {
        if (
            tags.some((tag) => {
                const match = tag && PZN_TAG_RE.exec(tag);
                return match && match[1].toLowerCase() === token.toLowerCase();
            })
        ) {
            n += 1;
        }
    }
    return n;
}

/**
 * Both geo and audience must match when both are tagged. Among eligible variations, each
 * matched request pzn token dominates; region and country add smaller tie-break weight.
 * @param {string[]|undefined} pznTags
 * @param {{ regionLocale: string, country?: string, pzn?: string }} ctx
 */
function variationMatchScore(pznTags, { regionLocale, country, pznTokens }) {
    const tags = Array.isArray(pznTags) ? pznTags.filter(Boolean) : [];
    const audienceTags = tags.filter((tag) => PZN_TAG_RE.test(tag) && !hasGeoTag([tag]));
    const matchedTokens = countMatchedPznTokens(audienceTags, pznTokens);
    const geo = matchesGeo(tags, { regionLocale, country });
    const eligible = !(audienceTags.length && matchedTokens === 0) && !(hasGeoTag(tags) && !geo);
    const geoScore = geoMatchScore(geo);
    return {
        personalization: eligible ? matchedTokens * 100 + geoScore * 10 : 0,
        promotion: eligible ? geoScore : -1,
        matchedTokens,
    };
}

function findPersonalizationVariation(variations, customizeContext) {
    const { references, regionLocale, surface, defaultLocale } = customizeContext;
    const pattern = new RegExp(`/content/dam/mas/${surface}/${defaultLocale}/([^/]+)${PZN_FOLDER}.+`);
    const personalizationVariations = extractVariationBasedOnPath(variations, references, pattern);
    if (personalizationVariations.length === 0) {
        logDebug(() => `No personalization variation found for region locale ${regionLocale}`, customizeContext);
        return { variation: null, matchedTokens: 0 };
    }
    logDebug(
        () =>
            `Found personalization variations ${personalizationVariations.map((v) => v.id).join(', ')} for region locale ${regionLocale}`,
        customizeContext,
    );
    let best = null;
    let bestScore = 0;
    let matchedTokens = 0;
    for (const variation of personalizationVariations) {
        const match = variationMatchScore(variation.fields?.pznTags, customizeContext);
        const score = match.personalization;
        logDebug(() => `variation ${variation.id} scored ${score}`, customizeContext);
        if (score > bestScore) {
            bestScore = score;
            best = variation;
            matchedTokens = match.matchedTokens;
        }
    }
    if (bestScore > 0) {
        logDebug(() => `picking ${best.id} scored ${bestScore}`, customizeContext);
        return { variation: best, matchedTokens };
    }
    return { variation: null, matchedTokens: 0 };
}

function resolveVariationCandidates(root, customizeContext) {
    const variations = root.fields?.variations ?? [];
    const regional = customizeContext.isRegionLocale ? findRegionalVariation(variations, customizeContext) : null;
    const { variation: personalization, matchedTokens } = findPersonalizationVariation(variations, customizeContext);
    return { regional, personalization, promotionPzn: !regional && matchedTokens ? personalization : null };
}

/**
 * Picks the best geo match among audience-eligible candidates for a fragment.
 * Eligible candidates without a geo tag act as fallbacks.
 */
function selectBestPromoVariation(variations, paths = [], customizeContext) {
    let fallback = null;
    let best = null;
    let bestScore = 0;
    for (const path of paths) {
        const candidate = variations[path];
        const { promotion: score } = variationMatchScore(candidate.fields?.pznTags, customizeContext);
        if (score === 0) fallback ??= candidate;
        if (score > bestScore) {
            bestScore = score;
            best = candidate;
        }
    }
    return best || fallback;
}

function fragmentOsis(root) {
    const fragOsi = root.fields?.osi;
    if (!fragOsi) return [];
    return (Array.isArray(fragOsi) ? fragOsi : fragOsi.split(',')).map((osi) => osi.trim()).filter(Boolean);
}

/**
 * True when the fragment's offer (OSI) is flagged "ignore variations" for the current geo by
 * the selected promo project. Only promo-variation merging is suppressed; regional and
 * personalization variations still apply.
 */
function isPromoVariationIgnored(root, selectedPromoProject) {
    const ignored = selectedPromoProject?.ignoreVariationOsis;
    if (!ignored?.size) return false;
    return fragmentOsis(root).some((osi) => ignored.has(osi));
}

// Selects the best default+region promo variation for `fragmentPath`, merging both when both exist.
function resolvePromoVariationForPath(project, fragmentPath, customizeContext) {
    const defaultVar = selectBestPromoVariation(
        project.defaultVariations,
        project.defaultVariationCandidates[fragmentPath],
        customizeContext,
    );
    const regionVar = selectBestPromoVariation(
        project.regionVariations,
        project.regionVariationCandidates[fragmentPath],
        customizeContext,
    );
    return defaultVar && regionVar ? mergeLayer(defaultVar, regionVar) : defaultVar || regionVar;
}

// A matching audience PZN uses its own promo variation when available, otherwise it suppresses
// the default promo. Geo-only and regional precedence stay unchanged. Offers flagged to ignore
// promo variations retain regional or pzn content without merging promo content.
function findPromoVariation(root, customizeContext, selectedPromoProject, candidates) {
    if (!selectedPromoProject || isPromoVariationIgnored(root, selectedPromoProject)) {
        return {};
    }
    const { project, label } = selectedPromoProject;
    const { fragmentPath } = PATH_TOKENS.exec(root.path).groups;
    // Paths of pzn variations added to this promo project (e.g. set(['PA-123/pzn/edu'])).
    const pznVariationPaths = selectedPromoProject.pznVariationPaths;
    // The added pzn variations' own fragments (path -> fragment), carrying their pznTags.
    const pznVariationReferences = selectedPromoProject.pznVariationReferences;
    // First find root's own pzn variation from root.fields.variations, then check if that same
    // path was also added to the promo project's pzn variations — don't scan the project's
    // pzn variations directly, or a different fragment's variation with the same tag could
    // be matched and merged onto this one instead.
    const rawMatch = candidates.personalization;
    const rawMatchPath = rawMatch && PATH_TOKENS.exec(rawMatch.path).groups.fragmentPath;
    if (pznVariationReferences?.size) {
        const personalizationVariation =
            pznVariationReferences.get(fragmentPath) ?? (rawMatchPath ? pznVariationReferences.get(rawMatchPath) : null);
        if (personalizationVariation) {
            const { fragmentPath: pznFragmentPath } = PATH_TOKENS.exec(personalizationVariation.path).groups;
            const promoPersonalizationVariation = resolvePromoVariationForPath(project, pznFragmentPath, customizeContext);
            if (promoPersonalizationVariation) {
                logDebug(
                    () =>
                        `Merging promo variation ${promoPersonalizationVariation.id} for pzn variation ${personalizationVariation.id}`,
                    customizeContext,
                );
                return { variation: promoPersonalizationVariation, label };
            }
        }
    }
    if (candidates.promotionPzn) return {};
    const variation = resolvePromoVariationForPath(project, fragmentPath, customizeContext);
    if (!variation) {
        if (rawMatchPath && pznVariationPaths?.size && !pznVariationPaths.has(rawMatchPath)) {
            return { suppress: true };
        }
        return {};
    }
    logDebug(() => `Merging promo variation ${variation.id} for fragment ${root.id}`, customizeContext);
    return { variation, label };
}

function findPromoMapsForFragment(root, customizeContext, candidates) {
    const promoProjects = customizeContext.promoProjects;
    if (!promoProjects?.length) return [];
    const match = PATH_TOKENS.exec(root.path);
    if (!match?.groups) return [];
    const pznVariation = candidates.promotionPzn;
    const { fragmentPath } = pznVariation ? PATH_TOKENS.exec(pznVariation.path).groups : match.groups;
    return promoProjects.filter(({ fragmentPaths }) => fragmentPaths.has(fragmentPath));
}

function hasExplicitMapping(osis, customizeContext, { project, label, promoMap, substituteMap }) {
    const value = osis.some((osi) => promoMap[osi] !== undefined || substituteMap?.[osi] !== undefined);
    logDebug(
        () => `Project ${label} (${project.id}), explicit mapping for osis ${JSON.stringify(osis)}: ${value}`,
        customizeContext,
    );
    return value;
}

/**
 * Selects a single promo project for a fragment. Seasonal (time-boxed, has an `endDate`)
 * promo projects always take priority over evergreen ones.
 *
 * Within whichever group (seasonal, else evergreen) is considered, priority order is:
 * promo project with an explicit mapping (osi replace or promo code) for a given geo & fragment.offer
 * promo project with a wildcard promo code
 * if no mapping - seasonal can still be taken as a fallback.
 * evergreen without a mapping doesn't apply.
 * there should be no fallback to mapping-less evergreen promo project
 *
 * Collections carry no offer, so mappings don't apply to them: any targeting project is taken,
 * seasonal first. Ties go to the first entry, i.e. the most recently started project, since the
 * promotions transformer sorts projects by startDate (newest first) before seasonal ones are floated up.
 *
 * @returns the selected `{ project, promoMap, substituteMap, fragmentPaths }` entry, or null
 *          when no promo project targets the fragment.
 */
function selectPromoProjectForFragment(root, customizeContext, candidates) {
    const promoEntries = findPromoMapsForFragment(root, customizeContext, candidates);
    if (!promoEntries.length) return null;

    const seasonalEntries = [];
    const evergreenEntries = [];
    for (const entry of promoEntries) {
        (entry.project.seasonal ? seasonalEntries : evergreenEntries).push(entry);
    }

    if (root.model?.id === COLLECTION_MODEL_ID) {
        const selected = seasonalEntries[0] ?? evergreenEntries[0];
        logDebug(
            () => `Selected promo project ${selected.project.id} for collection ${root.id} out of ${promoEntries.length}`,
            customizeContext,
        );
        return selected;
    }

    const osis = fragmentOsis(root);
    logDebug(() => `selectPromoProjectForFragment osis: ${JSON.stringify(osis)}`, customizeContext);

    const selected =
        seasonalEntries.find((entry) => hasExplicitMapping(osis, customizeContext, entry)) ??
        seasonalEntries.find((entry) => entry.hasWildcard) ??
        seasonalEntries[0] ??
        evergreenEntries.find((entry) => hasExplicitMapping(osis, customizeContext, entry)) ??
        evergreenEntries.find((entry) => entry.hasWildcard) ??
        null;
    if (!selected) return null;
    logDebug(
        () =>
            `Selected promo project ${selected.project.id} for fragment ${root.id} out of ${promoEntries.length} targeting project(s)`,
        customizeContext,
    );
    return selected;
}

function mergeVariations(root, customizeContext, selectedPromoProject, candidates) {
    const promo = findPromoVariation(root, customizeContext, selectedPromoProject, candidates);
    const variation = promo.variation ?? (promo.suppress ? null : (candidates.regional ?? candidates.personalization));
    if (!variation) return root;
    const merged = mergeLayer(root, variation);
    merged.variationId = variation.id;
    if (promo.variation) merged.promoVariationProject = promo.label;
    return merged;
}

/**
 * Rebuilds the referencesTree to match the cards/collections order and membership
 * of the customized root fragment. Non-cards/collections entries (tags, variations)
 * are preserved. New IDs not present in the original tree take their entry from the promo
 * variation's hydrated tree (so their own subtree is customized too), or a stub entry otherwise.
 * @param {Array} referencesTree
 * @param {Object} customizedRoot
 * @param {Array} [variationReferencesTree] hydrated referencesTree of the merged promo variation
 * @returns {Array}
 */
export function adaptReferencesTree(referencesTree, customizedRoot, variationReferencesTree = []) {
    const customizedCards = customizedRoot.fields?.cards;
    const customizedCollections = customizedRoot.fields?.collections;
    if (!Array.isArray(customizedCards) && !Array.isArray(customizedCollections)) {
        return referencesTree;
    }
    const cardTreeMap = new Map();
    const collectionTreeMap = new Map();
    const otherEntries = [];
    for (const entry of variationReferencesTree) {
        if (entry.fieldName === 'cards') {
            cardTreeMap.set(entry.identifier, entry);
        } else if (entry.fieldName === 'collections') {
            collectionTreeMap.set(entry.identifier, entry);
        }
    }
    for (const entry of referencesTree) {
        if (entry.fieldName === 'cards') {
            cardTreeMap.set(entry.identifier, entry);
        } else if (entry.fieldName === 'collections') {
            collectionTreeMap.set(entry.identifier, entry);
        } else {
            otherEntries.push(entry);
        }
    }
    const newTree = [...otherEntries];
    if (Array.isArray(customizedCards)) {
        for (const id of customizedCards) {
            newTree.push(cardTreeMap.get(id) ?? { fieldName: 'cards', identifier: id, referencesTree: [] });
        }
    }
    if (Array.isArray(customizedCollections)) {
        for (const id of customizedCollections) {
            newTree.push(collectionTreeMap.get(id) ?? { fieldName: 'collections', identifier: id, referencesTree: [] });
        }
    }
    return newTree;
}

/**
 * Card identity & system fields: a card never takes them from a baseline. `variant` is not one of them: a baseline layer
 * served as main body inherits it from a lower layer.
 */
export const NON_INHERITED_FIELDS = new Set([
    'osi',
    'tags',
    'pznTags',
    'variations',
    'enableBaselines',
    'locReady',
    'compatVersion',
    'originalId',
]);

const isEmptyEntry = (entry) => [undefined, null, ''].includes(entry);

/**
 * Same as `hasContent` in Studio's baseline model, which previews the layering: a field is empty when none of its entries
 * holds a value (`''`, `null`, `[]`, `['']`, `{ value: '' }`, `{ value: null }`, `{ value: [''] }`, `{}`).
 */
const isEmptyFieldValue = (value) =>
    [value]
        .flat()
        .flatMap((entry) => (entry instanceof Object ? entry.value : entry))
        .every(isEmptyEntry);

/**
 * Baseline fragments only provide defaults: their own variations are never resolved, their card-own fields are ignored
 * and their empty fields inherit from lower layers, like the card's.
 */
function prepareBaseline(baseline) {
    // explicit empty sentinels must survive layering to override lower layers, they are normalized once merged
    const fields = Object.fromEntries(
        Object.entries(baseline.fields).filter(([name, value]) => !NON_INHERITED_FIELDS.has(name) && !isEmptyFieldValue(value)),
    );
    return { ...skimFragmentFromReferences(baseline), fields };
}

/**
 * An icon's alt text describes it: the icons & alt text of the layers below the highest one setting icons are dropped, so an
 * icon never gets the alt text of a lower layer, while a higher layer can still override the alt text alone. Empty icons
 * (`[]`, `['']`) don't count.
 */
function withoutLowerIcons(layers, fragment) {
    const iconLayer = [...layers, fragment].findLastIndex(({ fields }) => !isEmptyFieldValue(fields.mnemonicIcon));
    return layers.map((layer, index) => {
        if (index >= iconLayer) return layer;
        const { mnemonicIcon, mnemonicAlt, ...fields } = layer.fields;
        return { ...layer, fields };
    });
}

/**
 * Odin leaves out empty text fields: such fields inherit from the baselines
 * providing them, only the explicit_empty sentinel clears a baseline value.
 */
function withoutInheritedEmptyFields(fragment, baselines) {
    const provided = new Set(baselines.flatMap(({ fields }) => Object.keys(fields)));
    const fields = Object.fromEntries(
        Object.entries(fragment.fields).filter(([name, value]) => !provided.has(name) || !isEmptyFieldValue(value)),
    );
    return { ...fragment, fields };
}

/**
 * ADR CONT-0005: layers `offerBaseline` < `fragmentBaseline` < `fragmentSegmentBaseline` < fragment, as resolved by the
 * `offer` transformer for that fragment. Applied before variations, so they override baselines too.
 */
function applyBaselines(fragment, { baselines }) {
    const { offerBaseline, fragmentBaseline, fragmentSegmentBaseline } = baselines?.[fragment.id] ?? {};
    const layers = [offerBaseline, fragmentBaseline, fragmentSegmentBaseline].filter(
        (baseline) => baseline && baseline.id !== fragment.id,
    );
    if (!layers.length) return fragment;
    const preparedLayers = withoutLowerIcons(layers, fragment).map(prepareBaseline);
    const card = withoutInheritedEmptyFields(fragment, preparedLayers);
    const merged = _deepMerge(true, [...preparedLayers, card], card);
    merged.id = card.id;
    merged.path = card.path;
    if (offerBaseline) merged.offerBaselineId = offerBaseline.id;
    if (fragmentBaseline) merged.fragmentBaselineId = fragmentBaseline.id;
    if (fragmentSegmentBaseline) merged.fragmentSegmentBaselineId = fragmentSegmentBaseline.id;
    return merged;
}

function applyMask(fragment, maskFragment) {
    const merged = { ...mergeLayer(fragment, maskFragment), maskId: maskFragment.id };
    const tags = [...new Set([...(maskFragment.fields?.tags ?? []), ...(fragment.fields?.tags ?? [])])];
    if (tags.length > 0) merged.fields.tags = tags;
    return merged;
}

export function resolveActiveFragment(root, customizeContext, selectedPromoProject) {
    if (!customizeContext.referenceLayers) {
        const references = customizeContext.references ?? {};
        customizeContext.references = { ...references };
        customizeContext.referenceLayers = [references];
    }
    const selectionContext = {
        ...customizeContext,
        pznTokens: customizeContext.pznTokens ?? parsePznTokens(customizeContext.pzn).filter(Boolean),
    };
    const candidates = resolveVariationCandidates(root, selectionContext);
    if (selectedPromoProject === undefined) {
        selectedPromoProject = selectPromoProjectForFragment(root, selectionContext, candidates);
    }
    if (selectedPromoProject && !selectedPromoProject.project.defaultVariationCandidates) {
        [selectedPromoProject] = preparePromoProjects([selectedPromoProject]);
    }
    const { references, referencesTree, ...fragment } = mergeVariations(
        root,
        selectionContext,
        selectedPromoProject,
        candidates,
    );
    if (references) {
        customizeContext.referenceLayers.push(references);
        for (const [id, reference] of Object.entries(references)) {
            if (!Object.hasOwn(customizeContext.references, id)) customizeContext.references[id] = reference;
        }
    }
    fragment.fields = normalizeExplicitEmptyInFields(fragment.fields);
    return { fragment, referencesTree, selectedPromoProject };
}

/**
 * will return customized fragment, and sub fragments (recursive)
 * @param {*} root
 * @param {*} referencesTree
 * @param {*} customizeContext
 * @returns
 */
function customizeTree(fragment, referencesTree = [], customizeContext) {
    const root = applyBaselines(fragment, customizeContext);
    const {
        fragment: mergedRoot,
        referencesTree: variationReferencesTree,
        selectedPromoProject,
    } = resolveActiveFragment(root, customizeContext);
    let customizedRoot = mergedRoot;
    if (customizeContext.maskFragment && customizedRoot.model?.id === CARD_MODEL_ID) {
        customizedRoot = applyMask(customizedRoot, customizeContext.maskFragment);
    }
    if (selectedPromoProject) {
        // set data-promotion-project attribute, even when the project
        // only substitutes the OSI (no promo code and no variation).
        customizedRoot.promoProject = selectedPromoProject.label;
        // Record this fragment's promo scope by id. Promo code application and OSI substitution
        // happen later, in the wcs transformer (after `replace`), so OSIs injected via placeholder
        // values are covered too. Recorded on context (not on the fragment) so nothing leaks into
        // the response via skimFragmentFromReferences.
        if (customizedRoot.id != null) {
            const { promoMap, substituteMap } = selectedPromoProject;
            customizeContext.promoScopeById[customizedRoot.id] = { promoMap, substituteMap };
        }
    }

    //adapt referencesTree to match the customized root's cards/collections
    const adaptedTree = adaptReferencesTree(referencesTree, customizedRoot, variationReferencesTree);

    //now we look into referenced fragments to customize them as well
    for (let i = 0; i < adaptedTree.length; i++) {
        const reference = adaptedTree[i];
        //customize each card/collection
        if (reference.fieldName === 'cards' || reference.fieldName === 'collections') {
            // a fragment referenced several times (e.g. by 2 nested collections) is customized once: customizing its
            // customized value again would layer baselines & variations twice
            const customizedTree = customizeContext.customizedTrees.get(reference.identifier);
            if (customizedTree) {
                if (customizedTree !== reference.referencesTree) {
                    adaptedTree[i] = { ...reference, referencesTree: customizedTree };
                }
                continue;
            }
            const child = customizeContext.references[reference.identifier]?.value;
            if (child) {
                //start customization of the child fragment
                const { referencesTree: childAdaptedTree } = customizeTree(child, reference.referencesTree, customizeContext);
                customizeContext.customizedTrees.set(reference.identifier, childAdaptedTree);
                //propagate adapted child tree up so the parent's tree stays in sync with the customized child fields
                if (childAdaptedTree !== reference.referencesTree) {
                    adaptedTree[i] = { ...reference, referencesTree: childAdaptedTree };
                }
            }
        }
    }
    if (customizedRoot.fields) {
        const { variations, ...fields } = customizedRoot.fields;
        customizedRoot.fields = fields;
    }
    //finally we return updated root and references (stable id: default fragment key in references map)
    const refs = customizeContext.references;
    if (refs && root.id != null) {
        const existingRef = refs[root.id];
        if (existingRef) {
            refs[root.id] = {
                ...existingRef,
                type: 'content-fragment',
                value: skimFragmentFromReferences(customizedRoot),
            };
        }
    }
    return { fragment: customizedRoot, references: customizeContext.references, referencesTree: adaptedTree };
}

async function customize(context) {
    const requestInfos = await getRequestInfos(context);
    const { surface } = requestInfos;
    const fragmentInit = await resolveFragmentInit(context, requestInfos);
    const { body, defaultLocale, status, message, regionLocale: regionLocaleFromInit } = fragmentInit;
    const promoProjects = preparePromoProjects(context.promoProjects ?? []);

    if (status != 200) {
        return { ...context, status, message };
    }
    const baseFragment = skimFragmentFromReferences(body);
    const { references, referencesTree } = body;
    const regionLocale = context.regionLocale ?? regionLocaleFromInit;
    const isRegionLocale = regionLocale !== defaultLocale;
    const customizeContext = {
        ...context,
        defaultLocale,
        isRegionLocale,
        promoProjects,
        regionLocale,
        references,
        surface,
        ...((await context.promises.customize) ?? init(context)),
        // Accumulates each in-scope fragment's promo scope by fragment id, consumed by the wcs transformer.
        promoScopeById: {},
        // adapted references tree of each customized card / collection, by id
        customizedTrees: new Map(),
    };
    const customizedTree = customizeTree(baseFragment, referencesTree, customizeContext);
    const { fragment: customizedFragment } = customizedTree;
    // an AOS offer id selects baselines only, it never overrides the osi
    if (context.offer && !context.offerId) customizedFragment.fields = { ...customizedFragment.fields, osi: context.offer };
    const { references: customizedReferences, referencesTree: customizedReferenceTree } = customizedTree;

    const activeReferences = new Set([customizedFragment.id]);
    const collectReferences = (tree) =>
        tree
            .filter(({ fieldName }) => fieldName !== 'variations')
            .map((entry) => {
                activeReferences.add(entry.identifier);
                return entry.referencesTree ? { ...entry, referencesTree: collectReferences(entry.referencesTree) } : entry;
            });
    const activeTree = collectReferences(customizedReferenceTree);
    const orderedReferences = {};
    for (const layer of customizeContext.referenceLayers.toReversed()) {
        for (const id of Object.keys(layer)) {
            const reference = customizedReferences[id];
            if (!Object.hasOwn(orderedReferences, id) && (reference.type !== 'content-fragment' || activeReferences.has(id))) {
                orderedReferences[id] = reference;
            }
        }
    }
    customizedFragment.references = orderedReferences;
    customizedFragment.referencesTree = activeTree;
    return {
        ...context,
        status: 200,
        body: customizedFragment,
        defaultLocale,
        promoScopeById: customizeContext.promoScopeById,
    };
}

export const transformer = {
    name: 'customize',
    init,
    process: customize,
};
export { deepMerge, MERGE_CONFIG };
