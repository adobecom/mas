import { CARD_MODEL_ID, fetch, markDegraded } from '../utils/common.js';
import { log, logDebug, logError } from '../utils/log.js';
import { MAS_ROOT, odinFolder, PATH_TOKENS } from '../utils/paths.js';
import { createSwrCache } from '../utils/swr-cache.js';
import { getDefaultLocaleCode, resolveCommerceCountries } from '../locales.js';
import { computeRegionLocale } from './defaultLanguage.js';
import { computeWcsCaches, createWcsContext, tokenKey, wcsCacheKey } from './wcs.js';
import { adaptReferencesTree, resolveActiveFragment, transformer as customizeTransformer } from './customize.js';
import { transformer as promotionsTransformer } from './promotions.js';
import { transformBody } from '../utils/odinSchemaTransform.js';
const TRANSFORMER_NAME = 'offer';
const FOLDER_PAGE_SIZE = 50;
const TRAVERSED_FIELDS = ['cards', 'collections'];
// every offer baseline of a locale (en_US fallback included), as served by the `offers` action behind the CDN. The bare
// `id` parameter is only there for www.adobe.com/mas/io to accept the request, to be removed with WPS-36294
const OFFERS_URL = 'https://www.adobe.com/mas/io/offers';
const OFFERS_API_KEY = 'wcms-commerce-ims-ro-user-milo';

// Fragment baselines folders (listed in bulk) and offer baselines of a locale are shared by every fragment & request on
// the same locale / template: single-flight + TTL, absence included, so each is requested once whatever the size of a
// collection.
const baselineCache = createSwrCache({ name: 'baselines', previewMemory: true });
const offersCache = createSwrCache({ name: 'offers', maxEntries: 50 });
// an AOS offer never changes its product arrangement & market segment, but an unknown one may be published any time
const AOS_NOT_FOUND_TTL = 60 * 1000;
const aosOffersCache = createSwrCache({
    name: 'aos-offers',
    ttl: 24 * 60 * 60 * 1000,
    maxEntries: 500,
    shouldCache: ({ status }) => status == 200 || { ttl: AOS_NOT_FOUND_TTL },
});

// AOS offer ids, e.g. `257E1D82082387D152029F93C1030624`, as opposed to offer selector ids (OSIs)
const OFFER_ID_REGEXP = /^[0-9A-F]{32}$/;
export const isOfferId = (offer) => OFFER_ID_REGEXP.test(offer ?? '');

export const clearBaselineCache = (preview = false) => {
    baselineCache.clear(preview);
    offersCache.clear();
    aosOffersCache.clear();
};

export const offersUrl = (locale) => `${OFFERS_URL}?api_key=${OFFERS_API_KEY}&locale=${locale}&id`;

const offerToken = ({ fields }, osi) => ({ osi, promotionCode: fields?.promoCode || undefined });

/**
 * Resolves the product arrangement code & market segment (lower cased, e.g. `com`, `edu`) of each distinct offer token
 * through one WCS batch. The returned
 * `wcsPrefetch` (`{ [env]: { [cacheKey]: resolvedOffers } }`) is reused by the `wcs` transformer, so the same artifact
 * is never requested twice. `context` must carry the request `wcsCountry` / `regionLocale` for cache keys to match.
 */
async function resolveProductArrangements(context, tokens, prefetched) {
    const wcsPrefetch = await computeWcsCaches(tokens, context, prefetched);
    const wcsContext = createWcsContext(context);
    const caches = Object.values(wcsPrefetch);
    const resolveOffer = (token) => {
        const key = wcsCacheKey(token, wcsContext);
        const offer = caches.map((cache) => cache[key]).find((offers) => offers?.length)?.[0];
        return {
            productArrangementCode: offer?.productArrangementCode,
            marketSegment: offer?.marketSegments?.[0]?.toLowerCase(),
        };
    };
    return { resolveOffer, wcsPrefetch };
}

/**
 * Product arrangement code & market segment of an AOS offer id, through an AOS offer lookup (api key only, sent as a
 * header so it stays out of logs & cache keys): `{ status: 200, … }`, `{ status: 404 }` for an unknown offer, or
 * `{ status: 503 }` when AOS is not configured or fails. Successful lookups are cached for a day, unknown offers briefly.
 */
export async function resolveOfferId(context, offerId) {
    const { AOS_URL, AOS_API_KEY } = context;
    if (!AOS_URL || !AOS_API_KEY) return { status: 503, message: 'AOS is not configured to resolve offer ids' };
    const url = new URL(`${AOS_URL.replace(/\/offers$/, '')}/offers/${offerId}`);
    url.search = new URLSearchParams({ country: createWcsContext(context).country, landscape: 'PUBLISHED' });
    const load = async () => {
        const aosContext = { ...context, DEFAULT_HEADERS: { ...context.DEFAULT_HEADERS, 'x-api-key': AOS_API_KEY } };
        const response = await fetch(url.toString(), aosContext, 'aos-offer', { redirect: 'error' });
        if (response.status == 200 && Array.isArray(response.body)) {
            const [offer] = response.body;
            if (!offer) return { status: 404, message: `Offer '${offerId}' not found` };
            return {
                status: 200,
                productArrangementCode: offer.product_arrangement_code,
                marketSegment: offer.market_segments?.[0]?.toLowerCase(),
            };
        }
        if (response.status == 404) return { status: 404, message: `Offer '${offerId}' not found` };
        logError(`failed to resolve offer '${offerId}': ${response.status} ${response.message}`, context);
        return null;
    };
    const resolved = await aosOffersCache.get({ ...context, preview: false }, url.toString(), load);
    if (resolved) return resolved;
    // not cached without the baselines of the offer, so that it is rebuilt once AOS recovers
    markDegraded(context, `aos offer ${offerId}`);
    return { status: 503, message: `AOS failed to resolve offer '${offerId}'` };
}

/**
 * Every fragment of an Odin folder (recursively, paginated), fields only (a missing folder is empty), `null` on failure.
 */
async function listFolder(context, folder) {
    const items = [];
    let cursor;
    do {
        const url = odinFolder(folder, { preview: context.preview, limit: FOLDER_PAGE_SIZE, cursor });
        const response = await fetch(url, context, `baselines-${folder}`);
        if (response.status != 200) {
            logError(`failed to list baselines of ${folder}: ${response.status} ${response.message}`, context);
            return null;
        }
        // preview lists author-format items (fields as arrays), which the common fetch only converts for a single fragment
        const pageItems = response.body.items.map((item) => (Array.isArray(item.fields) ? transformBody(item) : item));
        items.push(...pageItems);
        cursor = response.body.cursor;
    } while (cursor);
    return items;
}

const FRAGMENT_BASELINE_PATH = /^(?<key>[\w-]+(?:\/[\w-]+)?)\/baseline$/;

/**
 * Fragment baselines of a template, keyed by `<pa>` or `<pa>/<segment>` (market segment override, e.g. `edu`):
 * `/content/dam/mas/<surface>/<locale>/baselines/<template>/<pa>[/<segment>]/baseline`, listed once (single-flight +
 * TTL), empty folders included; failures are retried next time.
 */
async function fetchFragmentBaselines(context, surface, locale, template) {
    const folder = `${MAS_ROOT}/${surface}/${locale}/baselines/${template}`;
    const entry = await baselineCache.get(context, folder, async () => {
        const items = await listFolder(context, folder);
        if (!items) return null;
        const keyed = items.map((item) => [item.path.slice(folder.length + 1).match(FRAGMENT_BASELINE_PATH)?.groups.key, item]);
        return { baselines: Object.fromEntries(keyed.filter(([key]) => key)) };
    });
    if (!entry) markDegraded(context, `fragment baselines ${template}`);
    return entry?.baselines ?? {};
}

/**
 * Fragment baseline of a product arrangement & its market segment override, if any.
 */
const selectFragmentBaselines = (baselines, { productArrangementCode, marketSegment }) => ({
    fragmentBaseline: baselines[productArrangementCode],
    fragmentSegmentBaseline: marketSegment ? baselines[`${productArrangementCode}/${marketSegment}`] : undefined,
});

/**
 * Card fields an offer baseline provides. Offer model fields are MCS's, not the card's: they are mapped explicitly, and
 * the others are dropped (e.g. MCS `description` is a product name and `shortDescription` a marketing blurb, while a
 * card's are its body copy and legal text). `icons` are MCS renditions, svg first: the card's icon is the first one,
 * with the product name as its alt text.
 */
const toCardFields = ({ name, icons }) => ({
    ...(name && { cardTitle: name }),
    ...(icons?.length && { mnemonicIcon: [icons[0]], ...(name && { mnemonicAlt: [name] }) }),
});

/**
 * `{ [pa]: offerBaseline }` of a locale, fetched once for all product arrangements (`{}` when the locale has none);
 * failures are not cached and retried next time.
 */
function fetchOfferBaselines(context, locale) {
    // offers have no preview: `preview` would move offersCache to localStorage
    return offersCache.get({ ...context, preview: false }, locale, async () => {
        const response = await fetch(offersUrl(locale), context, `offers-${locale}`);
        if (response.status == 200) return response.body;
        if (response.status == 404) return {};
        logError(`failed to fetch offer baselines of ${locale}: ${response.status} ${response.message}`, context);
        return null;
    });
}

/**
 * Offer baseline (offer model, MCS copy & assets) of a product arrangement, from
 * `/content/dam/mas/offers/<locale>/baselines/<pa>/baseline`, falling back to en_US, with its fields mapped to card
 * fields.
 */
export async function getOfferBaseline(context, productArrangementCode) {
    const offerBaselines = await fetchOfferBaselines(context, context.defaultLocale);
    if (!offerBaselines) markDegraded(context, `offer baselines ${context.defaultLocale}`);
    const offerBaseline = offerBaselines?.[productArrangementCode];
    return offerBaseline && { ...offerBaseline, fields: toCardFields(offerBaseline.fields) };
}

/**
 * Request infos when no fragment `id` is requested (ADR CONT-0005): `offer`, `template` & `surface` select the main body,
 * the most specific baseline: the fragment baseline for that template & the offer market segment, the fragment baseline
 * for that template, or the offer baseline. An AOS offer id (`offerId`) is resolved through AOS: the main body's own osi
 * then drives prices.
 * Same shape as fetchFragment's request infos, plus the `wcsPrefetch` used to resolve the offer.
 */
export async function resolveOfferInfos(initContext) {
    const { offer, offerId, template, surface, locale, country } = initContext;
    const defaultLocale = getDefaultLocaleCode(surface, locale);
    if (!defaultLocale) {
        return { status: 400, message: `Default locale not found for requested locale '${locale}' on surface '${surface}'` };
    }
    const countries = resolveCommerceCountries(surface, locale, country);
    const regionLocale = computeRegionLocale({ ...initContext, defaultLocale });
    const context = { ...initContext, ...countries, regionLocale, defaultLocale };
    // fragment baselines are listed while the offer is resolved
    const fragmentBaselines = fetchFragmentBaselines(context, surface, defaultLocale, template);
    let resolved;
    let wcsPrefetch;
    if (offerId) {
        resolved = await resolveOfferId(context, offerId);
        if (resolved.status != 200) return resolved;
    } else {
        const productArrangements = await resolveProductArrangements(context, [{ osi: offer }]);
        wcsPrefetch = productArrangements.wcsPrefetch;
        resolved = productArrangements.resolveOffer({ osi: offer });
    }
    const { productArrangementCode } = resolved;
    if (!productArrangementCode) {
        return { status: 404, message: `No product arrangement found for offer '${offer}'` };
    }
    const [offerBaseline, { fragmentBaseline, fragmentSegmentBaseline }] = await Promise.all([
        getOfferBaseline(context, productArrangementCode),
        fragmentBaselines.then((baselines) => selectFragmentBaselines(baselines, resolved)),
    ]);
    const baseline = fragmentSegmentBaseline ?? fragmentBaseline ?? offerBaseline;
    if (!baseline) {
        return {
            status: 404,
            message: `No baseline found for offer '${offer}' (${productArrangementCode}) and template '${template}'`,
        };
    }
    // listed baselines are fields only, their variations (references) can not be hydrated
    const body = { ...baseline, references: {}, referencesTree: [] };
    log(`using ${body.path} as main body for offer '${offer}' and template '${template}'`, initContext);
    return {
        status: 200,
        body,
        surface,
        parsedLocale: defaultLocale,
        fragmentPath: body.path.match(PATH_TOKENS).groups.fragmentPath,
        ...countries,
        wcsPrefetch,
    };
}

/**
 * Root fragment (whose osi & template can be overridden by the `offer` & `template` parameters, an offer id only selecting
 * its baselines) and every card / collection of its active references tree, with the offer token & template their
 * baselines are looked up with.
 * Each fragment is collected once.
 */
function collectTargets(context) {
    const { body, offer, offerId, template } = context;
    const variationContext = {
        ...context,
        isRegionLocale: context.regionLocale !== context.defaultLocale,
        references: body.references,
    };
    const resolve = ({ id, path, model, fields }, tree = []) => {
        const { fragment, referencesTree } = resolveActiveFragment({ id, path, model, fields }, variationContext);
        return { fragment, referencesTree: adaptReferencesTree(tree, fragment, referencesTree) };
    };
    const { fragment: root, referencesTree: rootTree } = resolve(body, body.referencesTree);
    // an offer id selects the root baselines, without overriding its osi
    const rootOsi = offerId ? root.fields?.osi : (offer ?? root.fields?.osi);
    const targets = [{ fragment: root, osi: rootOsi, offerId, template: template ?? root.fields?.variant }];
    const visited = new Set([body.id]);
    const visit = (entries) => {
        for (const { fieldName, identifier, referencesTree } of entries) {
            if (!TRAVERSED_FIELDS.includes(fieldName) || visited.has(identifier)) continue;
            visited.add(identifier);
            const reference = variationContext.references?.[identifier]?.value;
            if (!reference) continue;
            const { fragment, referencesTree: childTree } = resolve(reference, referencesTree);
            if (fragment.model?.id === CARD_MODEL_ID) {
                targets.push({ fragment, osi: fragment.fields?.osi, template: fragment.fields?.variant });
            }
            visit(childTree);
        }
    };
    visit(rootTree);
    return targets
        .filter(({ osi, offerId, template }) => (osi || offerId) && template)
        .map((target) => ({ ...target, token: target.osi && offerToken(target.fragment, target.osi) }));
}

/**
 * Looks up offer & fragment baselines of the requested fragment and of each card it references (ADR CONT-0005), so a
 * single baseline can hold the content common to all fragments of a product arrangement & template.
 * Each distinct offer, offer baseline & fragment baseline is requested once. Failures are not fatal.
 * Opt-in with a fragment `id`: only when the requested (card or collection) fragment has `enableBaselines` on, which
 * then applies to every card it references. Without `id`, the main body is a baseline, always layered.
 * @returns {{ status: 200, baselines: { [fragmentId]: { offerBaseline, fragmentBaseline, fragmentSegmentBaseline } }, wcsPrefetch }}
 */
async function init(initContext) {
    const { promises } = initContext;
    const fragmentInfos = await promises.defaultLanguage;
    if (fragmentInfos?.status != 200) return null;
    const { body, defaultLocale, surface } = fragmentInfos;
    if (initContext.id && body.fields?.enableBaselines !== true) {
        logDebug(() => 'baselines are not enabled on the requested fragment', initContext);
        return null;
    }
    const { country, wcsCountry, wcsPrefetch: prefetched } = await promises.requestInfos;
    const context = { ...initContext, ...fragmentInfos, country, wcsCountry };
    const { promoProjects } = await promotionsTransformer.process(context);
    const personalization = (await promises.customize) ?? customizeTransformer.init(context);
    const targets = collectTargets({ ...context, promoProjects, ...personalization });
    if (!targets.length) {
        logDebug(() => 'no offer & template to look baselines up with', initContext);
        return null;
    }
    const tokens = [...new Map(targets.filter(({ token }) => token).map(({ token }) => [tokenKey(token), token])).values()];
    // one listing per template, while offers are resolved
    const fragmentBaselines = Object.fromEntries(
        [...new Set(targets.map(({ template }) => template))].map((template) => [
            template,
            fetchFragmentBaselines(context, surface, defaultLocale, template),
        ]),
    );
    // AOS offer ids are looked up in parallel with WCS
    const aosOffers = Object.fromEntries(
        targets.filter(({ offerId }) => offerId).map(({ offerId }) => [offerId, resolveOfferId(context, offerId)]),
    );
    const { resolveOffer, wcsPrefetch } = await resolveProductArrangements(context, tokens, prefetched);
    const entries = targets.map(async ({ fragment, token, offerId, template }) => {
        const resolved = offerId ? await aosOffers[offerId] : resolveOffer(token);
        // not cached without the baselines of an offer id not published yet, so that it is rebuilt once it is
        if (resolved.status == 404) markDegraded(context, `aos offer ${offerId}`);
        const { productArrangementCode } = resolved;
        if (!productArrangementCode) {
            logError(`No product arrangement found for offer '${offerId ?? token.osi}' of ${fragment.id}`, initContext);
            return [fragment.id, {}];
        }
        const [offerBaseline, fragmentBaselinesOfOffer] = await Promise.all([
            getOfferBaseline(context, productArrangementCode),
            fragmentBaselines[template].then((baselines) => selectFragmentBaselines(baselines, resolved)),
        ]);
        return [fragment.id, { offerBaseline, ...fragmentBaselinesOfOffer }];
    });
    return { status: 200, baselines: Object.fromEntries(await Promise.all(entries)), wcsPrefetch };
}

async function process(context) {
    const result = await context.promises?.[TRANSFORMER_NAME];
    if (result?.status != 200) return context;
    const { baselines, wcsPrefetch } = result;
    return { ...context, baselines, wcsPrefetch };
}

export const transformer = {
    name: TRANSFORMER_NAME,
    process,
    init,
};
