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
    return _deepMerge(true, ...objects);
}

/**
 * Merges a layer (variation, mask) over a fragment. An icon's alt text describes it: on a fragment with baselines, a layer
 * setting its own icons, cleared ones (['']) included, never keeps the fragment alt text, while a layer without icons
 * ([] or unset) inherits them along with their alt text, and can override the alt text alone. Fragments without baselines
 * keep a plain merge: their variations changing the icon only keep the fragment alt text.
 */
function mergeLayer(fragment, layer) {
    const icons = layer.fields?.mnemonicIcon;
    const usesBaselines =
        fragment.offerBaselineId ||
        fragment.fragmentBaselineId ||
        fragment.fragmentSegmentBaselineId ||
        fragment.fragmentPlanBaselineId;
    if (!usesBaselines || icons === undefined || (Array.isArray(icons) && !icons.length)) return deepMerge(fragment, layer);
    const { mnemonicAlt, ...fields } = fragment.fields;
    return deepMerge({ ...fragment, fields }, layer);
}

function _deepMerge(topLevel, ...objects) {
    const result = {};
    if (topLevel) {
        MERGE_CONFIG.DO_NOT_MERGE_KEYS.map((key) => {
            if (objects[0]?.[key] !== undefined) {
                result[key] = objects[0][key];
            }
        });
    }
    for (const obj of objects) {
        for (const key in obj) {
            if (topLevel && MERGE_CONFIG.DO_NOT_MERGE_KEYS.includes(key)) {
                continue;
            }
            if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
                result[key] = _deepMerge(false, result[key] || {}, obj[key]);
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
    // Every layer counts, in order (e.g. baselines then the fragment); a layer repeated to keep its id & path first only
    // counts at its last position.
    // effective variant: a partial layer (e.g. a segment baseline) inherits it from another one
    const arraysToMerge = MERGE_CONFIG[result.fields?.variant]?.arraysToMerge;
    const layers = objects.filter((obj, index) => objects.lastIndexOf(obj) === index);
    arraysToMerge?.forEach((field) => {
        const values = layers.flatMap((obj) => obj?.fields?.[field]?.value || []);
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
    const s = typeof pzn === 'string' ? pzn : String(pzn);
    return s
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
}

export function getValidatedPzn(context) {
    const { pzn } = context;
    if (
        pzn &&
        String(pzn)
            .split(',')
            .some((token) => !VALID_PARAMETER_VALUE_REGEX.test(token.trim()))
    ) {
        logError(`Invalid pzn value '${pzn}', ignoring...`, context);
        return undefined;
    }
    return pzn;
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
function personalizationMatchScore(pznTags, { regionLocale, country, pzn }) {
    if (!Array.isArray(pznTags) || pznTags.length === 0) {
        return 0;
    }
    const tags = pznTags.filter(Boolean);
    if (tags.length === 0) {
        return 0;
    }
    const tokens = parsePznTokens(pzn);
    const audienceTags = tags.filter((tag) => PZN_TAG_RE.test(tag) && !hasGeoTag([tag]));
    const matchedTokens = countMatchedPznTokens(audienceTags, tokens);
    const geo = matchesGeo(tags, { regionLocale, country });
    if ((audienceTags.length && matchedTokens === 0) || (hasGeoTag(tags) && !geo)) {
        return 0;
    }
    return matchedTokens * 100 + geoMatchScore(geo) * 10;
}

function findPersonalizationVariation(variations, customizeContext) {
    const { country, pzn, references, regionLocale, surface, defaultLocale } = customizeContext;
    const pattern = new RegExp(`/content/dam/mas/${surface}/${defaultLocale}/([^/]+)${PZN_FOLDER}.+`);
    const personalizationVariations = extractVariationBasedOnPath(variations, references, pattern);
    if (personalizationVariations.length === 0) {
        logDebug(() => `No personalization variation found for region locale ${regionLocale}`, customizeContext);
        return null;
    }
    logDebug(
        () =>
            `Found personalization variations ${personalizationVariations.map((v) => v.id).join(', ')} for region locale ${regionLocale}`,
        customizeContext,
    );
    let best = null;
    let bestScore = 0;
    for (const variation of personalizationVariations) {
        const score = personalizationMatchScore(variation.fields?.pznTags, { regionLocale, country, pzn });
        logDebug(() => `variation ${variation.id} scored ${score}`, customizeContext);
        if (score > bestScore) {
            bestScore = score;
            best = variation;
        }
    }
    if (bestScore > 0) {
        logDebug(() => `picking ${best.id} scored ${bestScore}`, customizeContext);
        return best;
    }
    return null;
}

function findPznVariationForPromotion(root, customizeContext) {
    const variations = root.fields?.variations;
    const tokens = parsePznTokens(customizeContext.pzn);
    if (
        !tokens.length ||
        !variations?.length ||
        (customizeContext.isRegionLocale && findRegionalVariation(variations, customizeContext))
    ) {
        return null;
    }
    const variation = findPersonalizationVariation(variations, customizeContext);
    return variation && countMatchedPznTokens(variation.fields.pznTags, tokens) ? variation : null;
}

// Upper bound for probing suffixed promo variation paths (`-2`, `-3`, ...) per fragment.
// Kept in sync by hand with the same constant + `-N` suffix convention in
// studio/src/promotions/promotion-variations.js (separate runtime, no shared import).
const MAX_PROMO_VARIATIONS_PER_FRAGMENT = 50;

// Collects same fragment geo promos to select the best match.
function collectPromoVariationCandidates(variationsByPath, fragmentPath) {
    const candidates = [];
    if (variationsByPath[fragmentPath]) candidates.push(variationsByPath[fragmentPath]);
    for (let index = 2; index <= MAX_PROMO_VARIATIONS_PER_FRAGMENT; index += 1) {
        const candidate = variationsByPath[`${fragmentPath}-${index}`];
        if (candidate) candidates.push(candidate);
    }
    return candidates;
}

/**
 * Picks the best geo match among audience-eligible candidates for a fragment.
 * Eligible candidates without a geo tag act as fallbacks.
 */
function selectBestPromoVariation(candidates, { regionLocale, country, pzn }) {
    const pznTokens = parsePznTokens(pzn);
    let fallback = null;
    let best = null;
    let bestScore = 0;
    for (const candidate of candidates) {
        const pznTags = candidate.fields?.pznTags;
        if (!Array.isArray(pznTags) || pznTags.length === 0) {
            fallback ??= candidate;
            continue;
        }
        const audienceTags = pznTags.filter((tag) => PZN_TAG_RE.test(tag) && !hasGeoTag([tag]));
        if (audienceTags.length && !countMatchedPznTokens(audienceTags, pznTokens)) continue;
        if (!hasGeoTag(pznTags)) {
            fallback ??= candidate;
            continue;
        }
        const geo = matchesGeo(pznTags, { regionLocale, country });
        if (!geo) continue;
        const score = geoMatchScore(geo);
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
function resolvePromoVariationForPath(project, fragmentPath, { regionLocale, country, pzn }) {
    const defaultVar = selectBestPromoVariation(collectPromoVariationCandidates(project.defaultVariations, fragmentPath), {
        regionLocale,
        country,
        pzn,
    });
    const regionVar = selectBestPromoVariation(collectPromoVariationCandidates(project.regionVariations, fragmentPath), {
        regionLocale,
        country,
        pzn,
    });
    return defaultVar && regionVar ? mergeLayer(defaultVar, regionVar) : defaultVar || regionVar;
}

// A matching audience PZN uses its own promo variation when available, otherwise it suppresses
// the default promo. Geo-only and regional precedence stay unchanged. Offers flagged to ignore
// promo variations retain regional or grouped content without merging promo content.
function findPromoVariation(root, customizeContext, selectedPromoProject) {
    if (!selectedPromoProject || isPromoVariationIgnored(root, selectedPromoProject)) {
        return {};
    }
    const { project, label } = selectedPromoProject;
    const { regionLocale, country, pzn } = customizeContext;
    const { fragmentPath } = PATH_TOKENS.exec(root.path).groups;
    // Paths of pzn variations added to this promo project (e.g. set(['PA-123/pzn/edu'])).
    const groupedVariationPaths = selectedPromoProject.groupedVariationPaths;
    // The added pzn variations' own fragments (path -> fragment), carrying their pznTags.
    const groupedVariationReferences = selectedPromoProject.groupedVariationReferences;
    // First find root's own pzn variation from root.fields.variations, then check if that same
    // path was also added to the promo project's grouped variations — don't scan the project's
    // grouped variations directly, or a different fragment's variation with the same tag could
    // be matched and merged onto this one instead.
    const rootVariations = root?.fields?.variations;
    const rawMatch = rootVariations?.length ? findPersonalizationVariation(rootVariations, customizeContext) : null;
    const rawMatchPath = rawMatch && PATH_TOKENS.exec(rawMatch.path).groups.fragmentPath;
    if (groupedVariationReferences?.size) {
        const personalizationVariation =
            groupedVariationReferences.get(fragmentPath) ??
            (rawMatchPath ? groupedVariationReferences.get(rawMatchPath) : null);
        if (personalizationVariation) {
            const { fragmentPath: groupedFragmentPath } = PATH_TOKENS.exec(personalizationVariation.path).groups;
            const promoPersonalizationVariation = resolvePromoVariationForPath(project, groupedFragmentPath, {
                regionLocale,
                country,
                pzn,
            });
            if (promoPersonalizationVariation) {
                logDebug(
                    () =>
                        `Merging promo variation ${promoPersonalizationVariation.id} for grouped variation ${personalizationVariation.id}`,
                    customizeContext,
                );
                return { variation: promoPersonalizationVariation, label };
            }
        }
    }
    if (findPznVariationForPromotion(root, customizeContext)) return {};
    const variation = resolvePromoVariationForPath(project, fragmentPath, { regionLocale, country, pzn });
    if (!variation) {
        if (rawMatchPath && groupedVariationPaths?.size && !groupedVariationPaths.has(rawMatchPath)) {
            return { variation: {}, label };
        }
        return {};
    }
    logDebug(() => `Merging promo variation ${variation.id} for fragment ${root.id}`, customizeContext);
    return { variation, label };
}

function findPromoMapsForFragment(root, customizeContext) {
    const promoProjects = customizeContext.promoProjects;
    if (!promoProjects?.length) return [];
    const match = PATH_TOKENS.exec(root.path);
    if (!match?.groups) return [];
    const pznVariation = findPznVariationForPromotion(root, customizeContext);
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
function selectPromoProjectForFragment(root, customizeContext) {
    const promoEntries = findPromoMapsForFragment(root, customizeContext);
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

function mergeVariations(root, customizeContext, selectedPromoProject) {
    const { variation, label } = findPromoVariation(root, customizeContext, selectedPromoProject);
    if (variation) {
        const merged = mergeLayer(root, variation);
        merged.variationId = variation.id;
        if (Object.keys(variation).length) {
            merged.promoVariationProject = label;
        }
        return merged;
    }
    const variations = root?.fields?.variations;
    if (!variations?.length) {
        logDebug(() => `No variations to merge for fragment ${root.id}`, customizeContext);
        return root;
    }
    logDebug(() => `found variations ${JSON.stringify(variations)} in ${root.id}`, customizeContext);
    const { isRegionLocale } = customizeContext;
    const regionalVariation = isRegionLocale ? findRegionalVariation(variations, customizeContext) : null;
    if (regionalVariation) {
        logDebug(() => `Merging regional variation ${regionalVariation.id} for fragment ${root.id}`, customizeContext);
        const merged = mergeLayer(root, regionalVariation);
        merged.variationId = regionalVariation.id;
        return merged;
    }
    const personalizationVariation = findPersonalizationVariation(variations, customizeContext);
    if (personalizationVariation) {
        logDebug(
            () => `Merging personalization variation ${personalizationVariation.id} for fragment ${root.id}`,
            customizeContext,
        );
        const merged = mergeLayer(root, personalizationVariation);
        merged.variationId = personalizationVariation.id;
        return merged;
    }
    return root;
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

const OSI_ATTRIBUTE_REGEXP = /data-wcs-osi="([^"]*)"/g;

/** `data-wcs-osi` attributes of a field value (string, `{ value }` or array of them) pointing to `from` point to `to` */
function retargetValue(value, from, to) {
    if (typeof value === 'string') {
        return value.replace(
            OSI_ATTRIBUTE_REGEXP,
            (_, osis) =>
                `data-wcs-osi="${osis
                    .split(',')
                    .map((osi) => (osi === from ? to : osi))
                    .join(',')}"`,
        );
    }
    if (Array.isArray(value)) return value.map((entry) => retargetValue(entry, from, to));
    if (value instanceof Object && 'value' in value) return { ...value, value: retargetValue(value.value, from, to) };
    return value;
}

/**
 * A baseline is authored with an example offer of its product arrangement (its `osi`): its M@S elements (prices, CTAs…)
 * pointing to it are retargeted to the offer of the fragment it applies to. Same when the `offer` parameter overrides the
 * requested fragment's own.
 */
export function retargetOsi(fields, osi) {
    const from = [fields.osi].flat()[0];
    if (!from || !osi || from === osi) return fields;
    return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, retargetValue(value, from, osi)]));
}

/**
 * Baseline fragments only provide defaults: their own variations are never resolved, their card-own fields are ignored
 * and their empty fields inherit from lower layers, like the card's. Their M@S elements follow the fragment's offer.
 */
function prepareBaseline(baseline, osi) {
    // explicit empty sentinels must survive layering to override lower layers, they are normalized once merged
    const fields = Object.fromEntries(
        Object.entries(retargetOsi(baseline.fields, osi)).filter(
            ([name, value]) => !NON_INHERITED_FIELDS.has(name) && !isEmptyFieldValue(value),
        ),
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

const OFFER_FIELDS = ['prices', 'ctas'];

/**
 * ADR CONT-0005: layers `offerBaseline` < `fragmentBaseline` < `fragmentSegmentBaseline` < `fragmentPlanBaseline` <
 * fragment, as resolved by the `offer` transformer for that fragment. Applied before variations, so they override
 * baselines too.
 */
function applyBaselines(fragment, { baselines, fieldSourcesById }) {
    const { offerBaseline, fragmentBaseline, fragmentSegmentBaseline, fragmentPlanBaseline } = baselines?.[fragment.id] ?? {};
    const layers = [
        ['product', offerBaseline],
        ['template', fragmentBaseline],
        ['segment', fragmentSegmentBaseline],
        ['plan', fragmentPlanBaseline],
    ].filter(([, baseline]) => baseline && baseline.id !== fragment.id);
    if (!layers.length) return fragment;
    const osi = [fragment.fields.osi].flat()[0];
    const preparedLayers = withoutLowerIcons(
        layers.map(([, layer]) => layer),
        fragment,
    ).map((layer) => prepareBaseline(layer, osi));
    const card = withoutInheritedEmptyFields(fragment, preparedLayers);
    const merged = deepMerge(card, ...preparedLayers, card);
    const sources = (fieldSourcesById[fragment.id] ??= {});
    preparedLayers.forEach(({ fields }, index) => {
        const [layer] = layers[index];
        // M@S elements (prices, CTAs…) authored on a baseline are priced with the fragment's offer;
        // fields made only of them belong to the fragment
        for (const [name, value] of Object.entries(fields)) {
            if (!osi || !JSON.stringify(value).includes(osi)) sources[name] = layer;
            else sources[name] = OFFER_FIELDS.includes(name) ? 'fragment' : [layer, 'fragment'];
        }
    });
    for (const [name, value] of Object.entries(card.fields)) {
        if (!isEmptyFieldValue(value)) sources[name] = 'fragment';
    }
    if (offerBaseline) merged.offerBaselineId = offerBaseline.id;
    if (fragmentBaseline) merged.fragmentBaselineId = fragmentBaseline.id;
    if (fragmentSegmentBaseline) merged.fragmentSegmentBaselineId = fragmentSegmentBaseline.id;
    if (fragmentPlanBaseline) merged.fragmentPlanBaselineId = fragmentPlanBaseline.id;
    return merged;
}

function applyMask(fragment, maskFragment) {
    const merged = { ...mergeLayer(fragment, maskFragment), maskId: maskFragment.id };
    const tags = [...new Set([...(maskFragment.fields?.tags ?? []), ...(fragment.fields?.tags ?? [])])];
    if (tags.length > 0) merged.fields.tags = tags;
    return merged;
}

export function resolveActiveFragment(
    root,
    customizeContext,
    selectedPromoProject = selectPromoProjectForFragment(root, customizeContext),
) {
    const { references, referencesTree, ...fragment } = mergeVariations(root, customizeContext, selectedPromoProject);
    if (references) {
        customizeContext.references = { ...references, ...customizeContext.references };
    }
    fragment.fields = normalizeExplicitEmptyInFields(fragment.fields);
    return { fragment, referencesTree };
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
    const selectedPromoProject = selectPromoProjectForFragment(root, customizeContext);
    const { fragment: mergedRoot, referencesTree: variationReferencesTree } = resolveActiveFragment(
        root,
        customizeContext,
        selectedPromoProject,
    );
    let customizedRoot = mergedRoot;
    const sources = customizeContext.fieldSourcesById[root.id];
    if (sources) {
        // variations (locale, promo…) belong to the fragment
        for (const [name, value] of Object.entries(mergedRoot.fields)) {
            if (!isEmptyFieldValue(value) && JSON.stringify(value) !== JSON.stringify(root.fields[name])) {
                sources[name] = 'fragment';
            }
        }
    }
    if (customizeContext.maskFragment && customizedRoot.model?.id === CARD_MODEL_ID) {
        customizedRoot = applyMask(customizedRoot, customizeContext.maskFragment);
        const maskSources = (customizeContext.fieldSourcesById[root.id] ??= {});
        for (const [name, value] of Object.entries(customizeContext.maskFragment.fields)) {
            if (name !== 'tags' && !isEmptyFieldValue(value)) maskSources[name] = 'mask';
        }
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
                const { references: customizedReferences, referencesTree: childAdaptedTree } = customizeTree(
                    child,
                    reference.referencesTree,
                    customizeContext,
                );
                //we collect update references and merge in current references
                customizeContext.references = { ...customizeContext.references, ...customizedReferences };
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
            customizeContext.references = {
                ...refs,
                [root.id]: {
                    ...existingRef,
                    type: 'content-fragment',
                    value: skimFragmentFromReferences(customizedRoot),
                },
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
    const promoProjects = context.promoProjects ?? [];

    if (status != 200) {
        return { ...context, status, message };
    }
    const skimmed = skimFragmentFromReferences(body);
    const baseFragment =
        context.offer && !context.offerId
            ? { ...skimmed, fields: { ...retargetOsi(skimmed.fields, context.offer), osi: context.offer } }
            : skimmed;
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
        pzn: getValidatedPzn(context),
        // Accumulates each in-scope fragment's promo scope by fragment id, consumed by the wcs transformer.
        promoScopeById: {},
        // layer providing each field (product, template, segment, plan, fragment, mask), by fragment id
        fieldSourcesById: {},
        // adapted references tree of each customized card / collection, by id
        customizedTrees: new Map(),
    };
    const customizedTree = customizeTree(baseFragment, referencesTree, customizeContext);
    const { fragment: customizedFragment } = customizedTree;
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
    customizedFragment.references = Object.fromEntries(
        Object.entries(customizedReferences ?? {}).filter(
            ([id, ref]) => ref.type !== 'content-fragment' || activeReferences.has(id),
        ),
    );
    customizedFragment.referencesTree = activeTree;
    return {
        ...context,
        status: 200,
        body: customizedFragment,
        defaultLocale,
        promoScopeById: customizeContext.promoScopeById,
        fieldSourcesById: customizeContext.fieldSourcesById,
    };
}

export const transformer = {
    name: 'customize',
    process: customize,
};
export { deepMerge, MERGE_CONFIG };
