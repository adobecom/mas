/**
 * Fragment usage from Akamai request logs (MWPW-185891).
 *
 * Studio never talks to Grafana directly: the `glsa_` service token has to stay server side, and
 * Grafana would CORS-block a browser POST anyway. This calls the `fragment-usage` IO Runtime
 * action, which reads pre-aggregated pages that an hourly job writes -- so the call is a cheap
 * State lookup, not a log scan.
 *
 * Every failure degrades to `{ available: false, reason }` (see USAGE_FAILURES). The usage row then
 * renders "Usage data unavailable" and the rest of the editor is untouched.
 */

import { VARIATIONS_CONCURRENCY_LIMIT } from '../common/utils/item-loading.js';
import { REGION_GROUPS } from '../locales.js';
import { getReferencesCacheGeneration } from './references-repository.js';
import { createLimiter, createReferenceCache, rejectOnAbort } from './reference-cache.js';

const IMS_ORG_ID = '3B962FB55F5F922E0A495C88';

/** Label for a page that no single region accounts for. */
export const GLOBAL_REGION = 'Global';

/**
 * Share of a page's requests one region must hold before the page is filed under it.
 *
 * Almost no page is served from a single region -- measured over an hour of live traffic, only 18
 * of the 400 busiest pages were -- so filing by "spans more than one region" would label 95% of
 * them Global and leave the regional groups empty. Requiring a dominant share instead splits the
 * same pages usefully. Tunable: it is a presentation threshold, not a fact about the data.
 */
export const DOMINANT_REGION_SHARE = 0.8;

/** Country code -> region name, derived from the same grouping the locale picker uses. */
const COUNTRY_REGIONS = new Map(REGION_GROUPS.flatMap(({ name, countries }) => countries.map((country) => [country, name])));

/**
 * Country codes whose Adobe-facing name differs from their ISO code.
 *
 * Akamai reports ISO 3166 alpha-2, so the United Kingdom arrives as `GB`, but every Adobe surface
 * (locale picker, URL prefix, the design for this panel) calls it `uk`.
 */
const COUNTRY_DISPLAY_ALIASES = { GB: 'uk' };

/**
 * Requests per region, from the stored region totals when present, else from the countries.
 * `counted` also includes the countries outside REGION_GROUPS, which vote for no region.
 *
 * @param {Object} countries country code -> request count
 * @param {Object} [regions] region name -> request count
 * @returns {{ counted: number, byRegion: Map<string, number> }}
 */
function tallyRegions(countries, regions) {
    const storedRegions = regions && typeof regions === 'object' ? Object.entries(regions) : [];
    const entries = storedRegions.length
        ? storedRegions
        : Object.entries(countries ?? {}).map(([country, requests]) => [
              COUNTRY_REGIONS.get(String(country).toUpperCase()),
              requests,
          ]);
    let counted = 0;
    const byRegion = new Map();
    for (const [region, requests] of entries) {
        const count = Number(requests) || 0;
        if (count <= 0) continue;
        counted += count;
        if (region) byRegion.set(region, (byRegion.get(region) ?? 0) + count);
    }
    return { counted, byRegion };
}

/**
 * Region a page belongs to, or Global when no one region dominates its traffic.
 *
 * The action now sends per-region totals summed over every country a page was served from, so a
 * region reached through a long tail of small countries is measured whole rather than losing its
 * tail to the per-page country display cap. Those totals are used when present; a record stored
 * before they existed falls back to the busiest countries it does carry.
 *
 * Either way, countries outside REGION_GROUPS still count toward the total but vote for no region,
 * so traffic we cannot attribute pushes a page toward Global rather than toward a region it may not
 * belong to. The page total is passed too, so requests from unlisted countries count the same way.
 *
 * @param {Object} countries country code -> request count
 * @param {number} [pageTotal] the page's requests across every country
 * @param {Object} [regions] region name -> request count, summed before the country cap
 * @returns {string} region name, or GLOBAL_REGION
 */
export function resolveRegion(countries, pageTotal = 0, regions = null) {
    const { counted, byRegion } = tallyRegions(countries, regions);
    const total = Math.max(counted, Number(pageTotal) || 0);
    if (!total) return GLOBAL_REGION;

    let leader = null;
    let leaderCount = 0;
    for (const [region, count] of byRegion) {
        if (count > leaderCount) {
            leader = region;
            leaderCount = count;
        }
    }

    return leaderCount / total >= DOMINANT_REGION_SHARE ? leader : GLOBAL_REGION;
}

/**
 * Country codes for display, busiest first.
 * @param {Object} countries country code -> request count
 * @returns {Array<string>} lower-cased codes, e.g. ['us', 'uk']
 */
export function formatCountries(countries) {
    return Object.entries(countries ?? {})
        .filter(([, requests]) => (Number(requests) || 0) > 0)
        .sort(([countryA, a], [countryB, b]) => (Number(b) || 0) - (Number(a) || 0) || countryA.localeCompare(countryB))
        .map(([country]) => {
            const code = String(country).toUpperCase();
            return (COUNTRY_DISPLAY_ALIASES[code] ?? code).toLowerCase();
        });
}

/**
 * Groups pages into the regions the panel lists, keeping only regions that have pages.
 *
 * Global leads because it is the largest group in practice; the rest follow the locale picker's
 * order so the two read the same way.
 *
 * @param {Array<{ region: string }>} pages normalised pages
 * @returns {Array<{ region: string, pages: Array }>} ordered, non-empty groups
 */
export function groupPagesByRegion(pages) {
    const order = [GLOBAL_REGION, ...REGION_GROUPS.map(({ name }) => name)];
    return order
        .map((region) => ({ region, pages: (pages ?? []).filter((page) => page.region === region) }))
        .filter((group) => group.pages.length > 0);
}

/** adobe.com or any of its subdomains. */
const TRUSTED_HOST = /(^|\.)adobe\.com$/;

/**
 * Whether a value is an absolute http(s) URL on an adobe.com host, and so safe to render as an href.
 * @param {*} url candidate url
 * @returns {boolean} true when the value parses to an http or https URL on adobe.com
 */
function isTrustedUrl(url) {
    try {
        const { protocol, hostname } = new URL(String(url ?? ''));
        return (protocol === 'http:' || protocol === 'https:') && TRUSTED_HOST.test(hostname);
    } catch {
        return false;
    }
}

/**
 * Keeps only entries with a trusted URL, and files each under a region.
 *
 * Rows are page-and-locale, not page: the same URL serves several locales and those are separate
 * audiences, so two rows can share a url and differ only in locale.
 *
 * The list is rendered as clickable links, and the url is the request's referer, which any client
 * can set. So anything that is not an absolute http(s) URL on adobe.com is dropped: this is the
 * guard that keeps a hostile value (`javascript:`, `data:`, a phishing host) out of an href. The
 * rollup query applies the same host rule, so this only matters for pages stored before it did.
 *
 * @param {Array} raw pages from the action
 * The raw counts are kept as `requestsByCountry` and `requestsByRegion`, so pages requested through
 * several fragments can be merged before their countries and region are resolved again.
 *
 * @returns {Array<{ url: string, locale: string, requests: number, countries: Array<string>, region: string, requestsByCountry: Object, requestsByRegion: Object }>} rows
 */
function normalizePages(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter((page) => isTrustedUrl(page?.url))
        .map((page) => ({
            url: String(page.url),
            locale: String(page.locale ?? ''),
            requests: Number(page.requests) || 0,
            countries: formatCountries(page.countries),
            region: resolveRegion(page.countries, page.requests, page.regions),
            requestsByCountry: Object.fromEntries(
                Object.entries(page.countries ?? {})
                    .map(([country, requests]) => [country, Number(requests) || 0])
                    .filter(([, requests]) => requests > 0),
            ),
            requestsByRegion: Object.fromEntries(tallyRegions(page.countries, page.regions).byRegion),
        }));
}

/**
 * Normalises the action payload into the shape the UI renders.
 * @param {Object} payload body returned by the fragment-usage action
 * @returns {{ available: boolean, updatedAt?: string|null, pages?: Array }}
 */
export function parseUsageResponse(payload) {
    if (!payload || payload.available !== true) return { available: false };

    return {
        available: true,
        updatedAt: payload.updatedAt ?? null,
        pages: normalizePages(payload.pages),
    };
}

function resolveToken() {
    return sessionStorage.getItem('masAccessToken') ?? window.adobeIMS?.getAccessToken()?.token;
}

function resolveIoBaseUrl() {
    return document.querySelector('meta[name="io-base-url"]')?.content;
}

/**
 * Whether an external-usage lookup can succeed at all in this environment.
 *
 * Checked before the editor starts a load so that a Studio build with no IO backend wired up (unit
 * tests, a local page without the io-base-url meta) skips the request entirely. Starting it anyway
 * costs two full editor re-renders -- one to show the spinner, one to clear it -- for a call that
 * was always going to return { available: false }.
 * @returns {boolean} true when both the IO base URL and an IMS token are resolvable
 */
export function canFetchFragmentUsage() {
    return Boolean(resolveIoBaseUrl() && resolveToken());
}

/** Why a usage lookup failed, carried as `reason` on an unavailable result. */
export const USAGE_FAILURES = {
    NOT_CONFIGURED: 'notConfigured',
    NETWORK: 'network',
    TIMEOUT: 'timeout',
    AUTH: 'auth',
    NOT_FOUND: 'notFound',
    SERVER: 'server',
};

const usageFailure = (reason) => Object.assign(new Error(`Fragment usage lookup failed: ${reason}`), { reason });

/**
 * Failure reason of a usage lookup error: its own `reason`, else a timeout, else unknown.
 * @param {Error} error
 * @returns {string|undefined} one of USAGE_FAILURES
 */
export function usageFailureReason(error) {
    if (error?.reason) return error.reason;
    if (error?.name === 'TimeoutError') return USAGE_FAILURES.TIMEOUT;
    return undefined;
}

function statusFailure(status) {
    if (status === 401 || status === 403) return USAGE_FAILURES.AUTH;
    if (status === 404) return USAGE_FAILURES.NOT_FOUND;
    return USAGE_FAILURES.SERVER;
}

const limitUsageRequest = createLimiter(VARIATIONS_CONCURRENCY_LIMIT);

/**
 * POSTs to the fragment-usage action, at most VARIATIONS_CONCURRENCY_LIMIT at once across batches and
 * their single-id fallbacks. A slot is freed once the request settles or `signal` aborts, so a hung
 * request does not hold it. Every failure rejects with a `reason` from USAGE_FAILURES; an abort
 * rejects with the signal's reason.
 * @param {Object} body request body
 * @param {{ signal: AbortSignal, fetchImpl?: typeof fetch, ioBaseUrl?: string, token?: string }} options
 * @returns {Promise<Object>} the response payload
 */
const postUsageRequest = (body, options) =>
    limitUsageRequest(async () => {
        const aborted = rejectOnAbort(options.signal, () => {});
        try {
            return await Promise.race([sendUsageRequest(body, options), aborted.promise]);
        } finally {
            aborted.dispose();
        }
    });

async function sendUsageRequest(body, { signal, fetchImpl = fetch, ioBaseUrl = resolveIoBaseUrl(), token = resolveToken() }) {
    if (!ioBaseUrl || !token) throw usageFailure(USAGE_FAILURES.NOT_CONFIGURED);
    let response;
    try {
        response = await fetchImpl(`${ioBaseUrl}/fragment-usage`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                'x-gw-ims-org-id': IMS_ORG_ID,
            },
            body: JSON.stringify(body),
            signal,
        });
    } catch {
        if (signal?.aborted) throw signal.reason;
        throw usageFailure(USAGE_FAILURES.NETWORK);
    }
    if (!response.ok) throw usageFailure(statusFailure(response.status));
    try {
        return await response.json();
    } catch {
        throw usageFailure(USAGE_FAILURES.SERVER);
    }
}

/** Most ids the fragment-usage action accepts in one `fragmentIds` request (`MAX_BATCH_FRAGMENT_IDS`). */
export const USAGE_BATCH_LIMIT = 10;

const unavailable = (reason) => (reason ? { available: false, reason } : { available: false });

const usageCache = createReferenceCache({
    concurrency: VARIATIONS_CONCURRENCY_LIMIT,
    keep: (usageById, fragmentId) => usageById[fragmentId].available,
});

/**
 * Usage for each id, normalised. Ids a batch answer lists as `truncated` (over the action's response
 * size budget) are requested one at a time. An id the answer leaves out or returns malformed, or
 * whose single request fails, is unavailable, keeping the others. Rejects with a `reason` when the
 * batch request failed.
 * @param {Array<string>} fragmentIds distinct ids, at most USAGE_BATCH_LIMIT
 * @param {Object} options postUsageRequest options
 * @returns {Promise<Object<string, Object>>}
 */
async function requestUsage(fragmentIds, options) {
    if (fragmentIds.length === 1) {
        const [fragmentId] = fragmentIds;
        const payload = await postUsageRequest({ fragmentId }, options);
        if (payload?.available !== true) throw usageFailure(USAGE_FAILURES.SERVER);
        return { [fragmentId]: parseUsageResponse(payload) };
    }
    const payload = await postUsageRequest({ fragmentIds }, options);
    if (payload?.available !== true || !payload.items) throw usageFailure(USAGE_FAILURES.SERVER);
    const truncated = Array.isArray(payload.truncated) ? fragmentIds.filter((id) => payload.truncated.includes(id)) : [];
    const singles = Object.assign(
        {},
        ...(await Promise.all(
            truncated.map((fragmentId) =>
                requestUsage([fragmentId], options).catch((error) => {
                    if (options.signal?.aborted) throw error;
                    return { [fragmentId]: unavailable(usageFailureReason(error)) };
                }),
            ),
        )),
    );
    return Object.fromEntries(
        fragmentIds.map((fragmentId) => [
            fragmentId,
            singles[fragmentId] ??
                (Array.isArray(payload.items[fragmentId]?.pages)
                    ? parseUsageResponse({ available: true, ...payload.items[fragmentId] })
                    : unavailable(USAGE_FAILURES.SERVER)),
        ]),
    );
}

/**
 * Waits for the shared requests covering `fragmentIds`. `signal` only stops this caller waiting; a
 * request is aborted once every caller waiting on it has stopped, or after 30 seconds.
 * @returns {Promise<{ requestsById?: Map<string, Object>, reason?: string }>} fragment id -> batch
 *   items, or the failure reason (none once the caller aborted)
 */
async function waitForUsage(fragmentIds, { signal, ioBaseUrl = resolveIoBaseUrl(), token = resolveToken(), ...options }) {
    if (signal?.aborted) return {};
    try {
        const requestsById = await usageCache.get(fragmentIds, {
            scope: [ioBaseUrl, token, getReferencesCacheGeneration()],
            signal,
            batchSize: USAGE_BATCH_LIMIT,
            load: (ids, controller) => requestUsage(ids, { ...options, ioBaseUrl, token, signal: controller.signal }),
        });
        return { requestsById };
    } catch (error) {
        if (signal?.aborted && signal.reason?.name !== 'TimeoutError') return {};
        return { reason: usageFailureReason(error) };
    }
}

/**
 * Fetches usage for one fragment. The lookup is shared by environment, credentials and fragment id for `REFERENCES_CACHE_TTL_MS`
 * with `fetchFragmentsUsage`, so the related pages box and the delete dialog request it once.
 * @param {string} fragmentId fragment id
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch, ioBaseUrl?: string, token?: string }} [options]
 * @returns {Promise<{ available: boolean, reason?: string, updatedAt?: string|null, pages?: Array }>}
 */
export async function fetchFragmentUsage(fragmentId, options = {}) {
    if (!fragmentId) return unavailable();
    const { requestsById, reason } = await waitForUsage([fragmentId], options);
    return requestsById?.get(fragmentId)[fragmentId] ?? unavailable(reason);
}

/**
 * Fetches usage for several fragments, reusing cached lookups and requesting the rest in batches of
 * at most USAGE_BATCH_LIMIT ids.
 * @param {Array<string>} fragmentIds fragment ids
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch, ioBaseUrl?: string, token?: string }} [options]
 * @returns {Promise<{ available: boolean, reason?: string, items?: Object<string, { updatedAt: string|null, pages: Array }> }>}
 */
export async function fetchFragmentsUsage(fragmentIds, options = {}) {
    if (!fragmentIds.length) return unavailable();
    const { requestsById, reason } = await waitForUsage(fragmentIds, options);
    if (!requestsById) return unavailable(reason);
    const items = Object.fromEntries(
        Array.from(requestsById, ([fragmentId, batchItems]) => [fragmentId, batchItems[fragmentId]]),
    );
    return { available: true, items };
}
