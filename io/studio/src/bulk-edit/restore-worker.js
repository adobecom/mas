const { Core } = require('@adobe/aio-sdk');
const { getFragmentWithEtag, invokeAsyncAction, buildSiblingActionName } = require('../common.js');
const { restoreVersionFields } = require('../common/fragment-version.cjs');
const { buildPatchBody, normalizeEtag } = require('./replace.js');
const { BULK_EDIT_USER_AGENT } = require('./search.js');
const { createRateLimitGate, patchOrThrow, runGated } = require('./replace-worker.js');
const { readUndoLease, acquireUndoLease, releaseUndoLease, writeRestoreProgress, JOB_CACHE_TTL } = require('./state.js');
const { buildUndoPaths, readSnapshot, writeJson, pickRestorableContent } = require('./undo-snapshot.js');
const { readManifest, writeManifest, restorableEntries, recordRestoreState } = require('./undo-manifest.js');
const { readRestoreRecord, countRestoreEntries, RESTORE_WORKER_ACTION } = require('./undo.js');

const logger = Core.Logger('bulk-edit-restore-worker', { level: 'info' });

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_SOFT_BUDGET_MS = 25 * 60 * 1000;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPreconditionFailed(error) {
    return /\b412\b/.test(error.message || '');
}

function sameValues(a, b) {
    return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

// True when the live fragment already holds the pre-Apply content, which makes a write unnecessary.
function matchesSnapshot(current, content) {
    const live = pickRestorableContent(current);
    if (live.title !== content.title || live.description !== content.description) return false;
    return content.fields.every((field) =>
        sameValues(live.fields.find((item) => item.name === field.name)?.values, field.values),
    );
}

function buildRestoreResult(entry, status, extras = {}) {
    return { id: entry.id, path: entry.path, status, written: false, ...extras };
}

async function restoreFragment(entry, { operationId, odinEndpoint, authToken, gate }) {
    let snapshot;
    try {
        snapshot = await readSnapshot(operationId, entry.id);
    } catch (error) {
        logger.error(
            JSON.stringify({ event: 'bulk-edit-restore-snapshot-unavailable', fragmentId: entry.id, error: error.message }),
        );
        return buildRestoreResult(entry, 'failed', { reason: 'snapshot_unavailable', error: error.message });
    }

    try {
        const { fragment: current, etag } = await runGated(gate, () =>
            getFragmentWithEtag(odinEndpoint, entry.id, authToken, BULK_EDIT_USER_AGENT),
        );
        if (matchesSnapshot(current, snapshot.content)) return buildRestoreResult(entry, 'restored');
        if (!entry.postApplyRevision) return buildRestoreResult(entry, 'conflict', { reason: 'revision_unknown' });
        if (normalizeEtag(etag) !== normalizeEtag(entry.postApplyRevision)) {
            return buildRestoreResult(entry, 'conflict', { reason: 'etag_changed', currentRevision: etag });
        }

        const { content } = snapshot;
        const restored = {
            ...current,
            title: content.title,
            description: content.description,
            fields: restoreVersionFields(
                current.fields || [],
                content.fields,
                content.fields.map((field) => field.name),
            ),
        };
        // If-Match on the post-Apply etag makes a repeated write impossible: the first write changes the etag.
        await patchOrThrow(odinEndpoint, entry.id, authToken, buildPatchBody(current, restored), entry.postApplyRevision, gate);
        return buildRestoreResult(entry, 'restored', { written: true });
    } catch (error) {
        if (isPreconditionFailed(error)) return buildRestoreResult(entry, 'conflict', { reason: 'etag_changed' });
        logger.error(JSON.stringify({ event: 'bulk-edit-restore-fragment-error', fragmentId: entry.id, error: error.message }));
        return buildRestoreResult(entry, 'failed', { reason: 'restore_failed', error: error.message });
    }
}

async function persistRestore(record, manifest) {
    record.updatedAt = new Date().toISOString();
    Object.assign(record, countRestoreEntries(record.results));
    await writeManifest(manifest);
    await writeJson(buildUndoPaths(record.operationId).restore(record.restoreId), record);
    await writeRestoreProgress(record.restoreId, { ...record, results: undefined }, JOB_CACHE_TTL);
}

async function runRestoreWorker(operationId, restoreId, { odinEndpoint, authToken, params = {} }) {
    if (!odinEndpoint) throw new Error('missing parameter(s) odinEndpoint');
    const manifest = await readManifest(operationId);
    if (!manifest) throw new Error(`undo operation ${operationId} not found`);
    const record = await readRestoreRecord(restoreId);
    if (!record) throw new Error(`restore ${restoreId} not found`);

    const batchSize = Number.parseInt(params.batchSize, 10) || DEFAULT_BATCH_SIZE;
    const parsedBudget = Number.parseInt(params.softBudgetMs, 10);
    const softBudgetMs = Number.isFinite(parsedBudget) ? parsedBudget : DEFAULT_SOFT_BUDGET_MS;
    const parsedRps = Number.parseInt(params.rpsLimit, 10);
    const minBatchMs = Number.isFinite(parsedRps) && parsedRps > 0 ? (batchSize / parsedRps) * 1000 : 0;
    const runStart = Date.now();
    const gate = createRateLimitGate();

    // Entries already handled by this restore are not retried here; a new restore re-evaluates them.
    const handled = new Set(record.results.map((result) => result.id));
    const todo = restorableEntries(manifest).filter((entry) => !handled.has(entry.id));
    logger.info(JSON.stringify({ event: 'bulk-edit-restore-worker-start', operationId, restoreId, todo: todo.length }));

    try {
        for (let i = 0; i < todo.length; i += batchSize) {
            const batchStart = Date.now();
            const lease = await readUndoLease(operationId);
            if (lease?.restoreId !== restoreId) return { status: 'SUPERSEDED' };
            await acquireUndoLease(operationId, restoreId);

            const batch = todo.slice(i, i + batchSize);
            // Persisted before any PATCH so an interrupted write is recognisable and reconciled on retry.
            batch.forEach((entry) => recordRestoreState(manifest, entry.id, { status: 'writing', restoreId }));
            await writeManifest(manifest);

            const batchResults = await Promise.all(
                batch.map((entry) => restoreFragment(entry, { operationId, odinEndpoint, authToken, gate })),
            );
            for (const result of batchResults) {
                recordRestoreState(manifest, result.id, { status: result.status, restoreId, reason: result.reason ?? null });
            }
            record.results.push(...batchResults);
            await persistRestore(record, manifest);

            const remaining = todo.length - (i + batch.length);
            if (remaining > 0 && Date.now() - runStart >= softBudgetMs) {
                const action = buildSiblingActionName(params, RESTORE_WORKER_ACTION);
                await invokeAsyncAction(action, { operationId, restoreId, authToken }, params);
                logger.info(JSON.stringify({ event: 'bulk-edit-restore-continued', operationId, restoreId }));
                return { status: 'RUNNING', continued: true, ...countRestoreEntries(record.results) };
            }

            if (minBatchMs > 0) {
                const wait = minBatchMs - (Date.now() - batchStart);
                if (wait > 0) await sleep(wait);
            }
        }

        const counts = countRestoreEntries(record.results);
        record.status = counts.conflicts || counts.failed ? 'PARTIAL' : 'DONE';
        await persistRestore(record, manifest);
        await releaseUndoLease(operationId, restoreId);
        logger.info(
            JSON.stringify({
                event: 'bulk-edit-restore-worker-done',
                operationId,
                restoreId,
                status: record.status,
                ...counts,
            }),
        );
        return { status: record.status, ...counts };
    } catch (error) {
        record.status = 'FAILED';
        record.error = error.message;
        await persistRestore(record, manifest);
        await releaseUndoLease(operationId, restoreId);
        throw error;
    }
}

async function main(params) {
    const { operationId, restoreId, odinEndpoint, authToken } = params;
    try {
        const result = await runRestoreWorker(operationId, restoreId, { odinEndpoint, authToken, params });
        return { statusCode: 200, body: { operationId, restoreId, ...result } };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'bulk-edit-restore-worker-error', operationId, restoreId, error: error.message }));
        return { statusCode: 500, body: { error: error.message } };
    }
}

module.exports = { main, runRestoreWorker, restoreFragment, matchesSnapshot };
