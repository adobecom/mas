import filesLib from '@adobe/aio-lib-files';
import { DAY, MINUTE } from '../fragment/utils/common.js';
import { log, logError } from '../fragment/utils/log.js';

/**
 * ADR DLV-0001: deletes the stored fragment responses (`fragment-cache/res-<request key>.json`) not written for MAX_AGE,
 * as Files has no TTL. A response in use is rewritten at least daily by its background refresh (see `storedAt` in
 * `fragment/utils/cache.js`), and its `req-` metadata expires from State after a day without a write: an older file
 * belongs to a key nobody requested for at least two days. Runs hourly (alarm rule `fragmentCacheCleanup`), each run
 * within TIME_BUDGET, the next one carrying on. `dryRun` only counts what would be deleted.
 */

const PREFIX = 'fragment-cache/';
const MAX_AGE = 3 * DAY;
const PAGE_SIZE = 1000;
const DELETE_CONCURRENCY = 10;
// below the action timeout (10 minutes, see app.config.yaml)
const TIME_BUDGET = 8 * MINUTE;

async function deleteFiles(context, container, names, stats) {
    const queue = [...names];
    const deleteNext = async () => {
        for (let name = queue.shift(); name; name = queue.shift()) {
            try {
                await container.deleteBlob(name);
                stats.deleted++;
            } catch (error) {
                stats.failed++;
                logError(`failed to delete ${name}: ${error.message}`, context);
            }
        }
    };
    await Promise.all(Array.from({ length: DELETE_CONCURRENCY }, deleteNext));
}

/**
 * `files.list()` reads a single page of 1,000 entries, and only of a folder: pages through the Azure container behind
 * the Files client instead (continuation tokens are name markers, unaffected by the deletions).
 */
async function cleanup(context, files, stats, start) {
    // refreshes the SAS URL of the private container client
    await files._initWithNewCreds();
    const container = files.containerClientPrivate;
    const pages = container.listBlobsFlat({ prefix: PREFIX }).byPage({ maxPageSize: PAGE_SIZE });
    for await (const { segment } of pages) {
        stats.pages++;
        stats.listed += segment.blobItems.length;
        const expired = segment.blobItems
            .filter(({ properties }) => start - properties.lastModified.getTime() > MAX_AGE)
            .map(({ name }) => name);
        stats.expired += expired.length;
        if (!context.dryRun) await deleteFiles(context, container, expired, stats);
        if (Date.now() - start > TIME_BUDGET) return;
    }
    stats.completed = true;
}

export async function main(params, { files } = {}) {
    const context = {
        ...params,
        requestId: `fragment-cache-cleanup-${Date.now()}`,
        loggedTransformer: 'fragment-cache-cleanup',
    };
    const start = Date.now();
    const stats = { pages: 0, listed: 0, expired: 0, deleted: 0, failed: 0, completed: false };
    try {
        files ??= await filesLib.init();
        await cleanup(context, files, stats, start);
    } catch (error) {
        logError(
            `fragment cache cleanup failed after ${Date.now() - start}ms: ${error.message} ${JSON.stringify(stats)}`,
            context,
        );
        return { statusCode: 500, body: { ...stats, error: error.message } };
    }
    log(
        `fragment cache cleanup${context.dryRun ? ' (dry run)' : ''} in ${Date.now() - start}ms: ${JSON.stringify(stats)}`,
        context,
    );
    return { statusCode: 200, body: stats };
}
