const crypto = require('crypto');
const { Core } = require('@adobe/aio-sdk');
const { errorResponse, getBearerToken, isAllowed, parseOwBody } = require('../../utils.js');
const { getFragmentWithEtag, invokeAsyncAction, buildSiblingActionName, processBatchWithConcurrency } = require('../common.js');
const { normalizeEtag } = require('./replace.js');
const { BULK_EDIT_USER_AGENT } = require('./search.js');
const { readUndoLease, acquireUndoLease, writeRestoreProgress, readRestoreProgress, JOB_CACHE_TTL } = require('./state.js');
const {
    buildRestoreId,
    parseRestoreId,
    buildUndoPaths,
    readJson,
    writeJson,
    deleteOperationFiles,
} = require('./undo-snapshot.js');
const { readManifest, evaluateAvailability, restorableEntries } = require('./undo-manifest.js');

const logger = Core.Logger('bulk-edit-undo', { level: 'info' });

const RESTORE_WORKER_ACTION = 'bulk-edit-restore-worker';
const DEFAULT_BATCH_SIZE = 10;
const UNAVAILABLE_MESSAGES = {
    no_snapshots: 'no snapshots were captured for this operation',
    expired: 'the undo retention period for this operation has passed',
    already_restored: 'every applied fragment of this operation was already restored',
    still_applying: 'the operation is still being applied',
    restore_in_progress: 'a restore is already running for this operation',
};

function conflictResponse(reason) {
    return {
        error: { statusCode: 409, body: { error: `undo unavailable: ${UNAVAILABLE_MESSAGES[reason] || reason}`, reason } },
    };
}

function countRestoreEntries(results) {
    const counts = { processed: results.length, restored: 0, conflicts: 0, failed: 0 };
    for (const result of results) {
        if (result.status === 'restored') counts.restored += 1;
        else if (result.status === 'conflict') counts.conflicts += 1;
        else if (result.status === 'failed') counts.failed += 1;
    }
    return counts;
}

async function loadManifest(operationId) {
    if (!operationId) return { response: errorResponse(400, "missing parameter(s) 'operationId'", logger) };
    const manifest = await readManifest(operationId);
    if (!manifest) return { response: errorResponse(404, `undo operation ${operationId} not found`, logger) };
    return { manifest };
}

async function handleAvailability(params) {
    const { manifest, response } = await loadManifest(params.operationId);
    if (response) return response;
    const activeRestore = !!(await readUndoLease(manifest.operationId));
    const availability = evaluateAvailability(manifest, new Date(), activeRestore);
    if (availability.reason === 'expired') await deleteOperationFiles(manifest.operationId);
    const entries = Object.values(manifest.fragments);
    return {
        statusCode: 200,
        body: {
            operationId: manifest.operationId,
            ...availability,
            expiresAt: manifest.expiresAt,
            counts: {
                fragments: entries.length,
                selected: entries.filter((entry) => entry.selected).length,
                applied: entries.filter((entry) => entry.applyOutcome === 'applied').length,
                snapshots: entries.filter((entry) => entry.snapshotAvailable).length,
                restorable: restorableEntries(manifest).length,
            },
        },
    };
}

async function handleConflicts(params) {
    const { manifest, response } = await loadManifest(params.operationId);
    if (response) return response;
    const batchSize = Number.parseInt(params.batchSize, 10) || DEFAULT_BATCH_SIZE;
    const rpsLimit = Number.parseInt(params.rpsLimit, 10) || null;
    const authToken = getBearerToken(params);
    const entries = restorableEntries(manifest);
    const conflicts = [];

    const inspect = async (entry) => {
        const { id, path, postApplyRevision } = entry;
        if (!postApplyRevision) {
            conflicts.push({ id, path, postApplyRevision: null, currentRevision: null, reason: 'revision_unknown' });
            return;
        }
        let currentRevision = null;
        try {
            const current = await getFragmentWithEtag(params.odinEndpoint, id, authToken, BULK_EDIT_USER_AGENT);
            currentRevision = current.etag;
        } catch (error) {
            logger.warn(
                JSON.stringify({ event: 'bulk-edit-undo-conflict-fetch-failed', fragmentId: id, error: error.message }),
            );
            conflicts.push({ id, path, postApplyRevision, currentRevision: null, reason: 'fetch_failed' });
            return;
        }
        if (normalizeEtag(currentRevision) !== normalizeEtag(postApplyRevision)) {
            conflicts.push({ id, path, postApplyRevision, currentRevision });
        }
    };
    await processBatchWithConcurrency(entries, batchSize, inspect, rpsLimit);

    return { statusCode: 200, body: { operationId: manifest.operationId, checked: entries.length, conflicts } };
}

async function handleSubmit(params, authToken) {
    const body = parseOwBody(params);
    const { manifest, response } = await loadManifest(body.operationId);
    if (response) return response;
    const { operationId } = manifest;

    const lease = await readUndoLease(operationId);
    if (lease) return { statusCode: 202, body: { operationId, restoreId: lease.restoreId, reused: true } };

    const availability = evaluateAvailability(manifest, new Date(), false);
    if (!availability.available) {
        if (availability.reason === 'expired') await deleteOperationFiles(operationId);
        return conflictResponse(availability.reason);
    }

    const restoreId = buildRestoreId(operationId);
    if (!(await acquireUndoLease(operationId, restoreId))) {
        const current = await readUndoLease(operationId);
        return { statusCode: 202, body: { operationId, restoreId: current?.restoreId, reused: true } };
    }

    const now = new Date().toISOString();
    const record = {
        restoreId,
        operationId,
        status: 'RUNNING',
        createdAt: now,
        updatedAt: now,
        total: restorableEntries(manifest).length,
        processed: 0,
        restored: 0,
        conflicts: 0,
        failed: 0,
        results: [],
    };
    await writeJson(buildUndoPaths(operationId).restore(restoreId), record);
    await writeRestoreProgress(restoreId, { ...record, results: undefined }, JOB_CACHE_TTL);

    const workerAction = buildSiblingActionName(params, RESTORE_WORKER_ACTION);
    await invokeAsyncAction(workerAction, { operationId, restoreId, authToken, runId: crypto.randomUUID() }, params);
    logger.info(JSON.stringify({ event: 'bulk-edit-undo-submitted', operationId, restoreId, total: record.total }));

    return { statusCode: 202, body: { operationId, restoreId, reused: false } };
}

async function readRestoreRecord(restoreId) {
    const parsed = parseRestoreId(restoreId);
    if (!parsed) return null;
    try {
        return await readJson(buildUndoPaths(parsed.operationId).restore(restoreId));
    } catch {
        return null;
    }
}

function isRestoreDone(status) {
    return status === 'DONE' || status === 'PARTIAL';
}

async function handleRestoreGet(params) {
    const { restoreId } = params;
    if (!parseRestoreId(restoreId)) return errorResponse(400, `invalid restoreId '${restoreId}'`, logger);

    if (params.view === 'results') {
        const record = await readRestoreRecord(restoreId);
        if (!record) return errorResponse(404, `restore ${restoreId} not found`, logger);
        return {
            statusCode: 200,
            body: { restoreId, operationId: record.operationId, status: record.status, results: record.results },
        };
    }

    const progress = (await readRestoreProgress(restoreId)) || (await readRestoreRecord(restoreId));
    if (!progress) return errorResponse(404, `restore ${restoreId} not found`, logger);
    const { results, ...summary } = progress;
    return { statusCode: 200, body: { ...summary, done: isRestoreDone(summary.status) } };
}

async function handleUndoRequest(params) {
    const authToken = getBearerToken(params);
    if (!(await isAllowed(authToken, params.allowedClientId))) {
        return errorResponse(401, 'Authorization failed', logger);
    }

    const method = (params.__ow_method || '').toLowerCase();
    if (method === 'post') return handleSubmit(params, authToken);
    if (method !== 'get') return errorResponse(405, `method '${method}' not allowed`, logger);

    if (params.restoreId) return handleRestoreGet(params);
    const view = params.view || 'availability';
    if (view === 'availability') return handleAvailability(params);
    if (view === 'conflicts') return handleConflicts(params);
    return errorResponse(400, `unsupported view '${view}'`, logger);
}

module.exports = {
    handleUndoRequest,
    handleAvailability,
    handleConflicts,
    handleSubmit,
    handleRestoreGet,
    readRestoreRecord,
    countRestoreEntries,
    RESTORE_WORKER_ACTION,
};
