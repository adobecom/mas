/**
 * Fragment usage read action (MWPW-185891).
 *
 * Serves the pre-aggregated pages written by rollup.js. This path never touches Grafana, so it is
 * fast, cannot leak the service token, and cannot be made expensive by opening many fragments.
 *
 * Returns the pages that requested the fragment and, for each, the countries they were served
 * from, so the caller can group them by region.
 *
 * `{ fragmentIds: [...] }` reads up to MAX_BATCH_FRAGMENT_IDS fragments in one call, for the delete
 * dialog, which needs a card and all its variations at once. Each id gets the same body the
 * single-id request returns, minus `available` and `fragmentId`. Ids whose items would take the
 * response past MAX_BATCH_RESPONSE_BYTES are listed in `truncated` instead.
 */

const { Core } = require('@adobe/aio-sdk');
const stateLib = require('@adobe/aio-lib-state');

const { getBearerToken, isAllowed, parseOwBody } = require('../../utils.js');
const { FRAGMENT_ID_PATTERN, prunePages, toEpochHour, topPages } = require('./pages');
const { readUsage } = require('./state');
const { exposeRequestId } = require('../response-headers.js');

/**
 * A busy fragment's usage serializes to about 48 KB (100 pages, each with a long URL, 12 countries
 * and region totals), so ten keep a full batch near 500 KB, safely under I/O Runtime's 1 MB web
 * action response limit. Studio's USAGE_BATCH_LIMIT matches it.
 */
const MAX_BATCH_FRAGMENT_IDS = 10;

/**
 * Page URLs are referers and have no length cap, so ten records can still pass 1 MB. Items that
 * would take a batch past this budget are left out and listed in `truncated` for the caller to
 * request one at a time.
 */
const MAX_BATCH_RESPONSE_BYTES = 800 * 1024;

/**
 * The usage a fragment's record holds.
 *
 * No record means the rollup has never seen a request for this fragment. That is a real answer --
 * no page requested it -- not an error, so the UI shows an empty list rather than "unavailable".
 *
 * The rollup only prunes fragments it rewrites, so a fragment that went quiet keeps its old hours
 * until the record expires. Pruning here keeps the list true to its 7-day label.
 * @param {object|null} record stored usage record
 * @param {number} [nowHour] epoch hour the 7-day window ends at
 * @returns {{ updatedAt: string|null, pages: Array }}
 */
function toUsage(record, nowHour = toEpochHour(Date.now())) {
    const pages = prunePages(record?.pages || {}, nowHour);
    return { updatedAt: record?.updatedAt || null, pages: topPages(pages) };
}

/**
 * Reads usage for every id, sharing one State client, and prunes every record against the hour the
 * request arrived so all items cover the same 7 days.
 * @param {Array<string>} fragmentIds distinct, validated ids
 * @returns {Promise<object>} id -> usage
 */
async function readUsages(fragmentIds) {
    const nowHour = toEpochHour(Date.now());
    const state = await stateLib.init();
    const records = await Promise.all(fragmentIds.map((fragmentId) => readUsage(fragmentId, state)));
    return Object.fromEntries(fragmentIds.map((fragmentId, index) => [fragmentId, toUsage(records[index], nowHour)]));
}

/**
 * Keeps the items that fit MAX_BATCH_RESPONSE_BYTES, in request order.
 * @param {object} usages id -> usage
 * @returns {{ items: object, truncated?: Array<string> }} `truncated` lists the ids left out, if any
 */
function fitBatch(usages) {
    const items = {};
    const truncated = [];
    let bytes = 0;
    for (const [fragmentId, usage] of Object.entries(usages)) {
        const size = Buffer.byteLength(JSON.stringify({ [fragmentId]: usage }));
        if (bytes + size > MAX_BATCH_RESPONSE_BYTES) {
            truncated.push(fragmentId);
            continue;
        }
        bytes += size;
        items[fragmentId] = usage;
    }
    return truncated.length ? { items, truncated } : { items };
}

function isValidBatch(fragmentIds) {
    return (
        Array.isArray(fragmentIds) &&
        fragmentIds.length > 0 &&
        fragmentIds.length <= MAX_BATCH_FRAGMENT_IDS &&
        fragmentIds.every((fragmentId) => typeof fragmentId === 'string' && FRAGMENT_ID_PATTERN.test(fragmentId))
    );
}

/**
 * @param {object} params action inputs
 * @returns {Promise<object>} usage for one fragment, or for each fragment of a batch
 */
async function main(params) {
    const logger = Core.Logger('fragment-usage', { level: params.LOG_LEVEL || 'info' });
    try {
        if (!(await isAllowed(getBearerToken(params)))) {
            return { statusCode: 401, body: 'Unauthorized: token is missing or invalid' };
        }

        // Fragment ids are UUIDs. Anything else is rejected rather than sanitised.
        const { fragmentId, fragmentIds } = parseOwBody(params);
        if (fragmentIds !== undefined) {
            if (!isValidBatch(fragmentIds)) {
                return {
                    statusCode: 400,
                    body: `fragmentIds must be 1 to ${MAX_BATCH_FRAGMENT_IDS} valid fragment ids`,
                };
            }
            return {
                statusCode: 200,
                body: { available: true, ...fitBatch(await readUsages([...new Set(fragmentIds)])) },
            };
        }
        if (!fragmentId || !FRAGMENT_ID_PATTERN.test(fragmentId)) {
            return { statusCode: 400, body: 'A valid fragmentId is required' };
        }

        return { statusCode: 200, body: { available: true, fragmentId, ...toUsage(await readUsage(fragmentId)) } };
    } catch (error) {
        logger.error('fragment usage read failed', error);
        return { statusCode: 500, body: 'ERROR in fragment usage' };
    }
}

exports.main = exposeRequestId(main);
exports.MAX_BATCH_FRAGMENT_IDS = MAX_BATCH_FRAGMENT_IDS;
