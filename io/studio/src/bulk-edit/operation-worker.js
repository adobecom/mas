const { Core } = require('@adobe/aio-sdk');
const { processBatchWithConcurrency, invokeAsyncAction, buildSiblingActionName } = require('../common.js');
const { planReplacement, normalizeEtag } = require('./replace.js');
const { aem, readTarget } = require('./fragment-client.js');
const { contentDigest, readSnapshot, capture, expectedContentDigest, restoreContent } = require('./operation-snapshots.js');
const {
    RETENTION_MS,
    CONCURRENCY,
    fail,
    targetName,
    readOperation,
    updateOperation,
    operationGate,
    setOperationGate,
    claimWorker,
    updateOwnedOperation,
} = require('./operation-store.js');
const { WORKER_ACTION, contextFor, authorizedOperation, runtimeParams } = require('./operations.js');

const logger = Core.Logger('bulk-edit-operation-worker', { level: 'info' });
const SOFT_BUDGET_MS = 25 * 60 * 1000;

async function updateTarget(context, operationId, workerId, fragmentId, changes) {
    return context.store.update(targetName(operationId, fragmentId), {}, (value) => {
        if (context.workerId !== workerId || Date.now() >= context.writeDeadline) fail(409, 'Worker lease has ended');
        Object.assign(value, changes);
        return true;
    });
}

async function processTarget(context, operation, workerId, target, planMutation) {
    const undo = operation.mode === 'undo';
    const stateField = undo ? 'restoreStatus' : 'applyStatus';
    if (undo ? target.applyStatus !== 'APPLIED' || target.restoreStatus === 'RESTORED' : target.applyStatus === 'APPLIED')
        return;
    if (!undo && target.applyStatus === 'SKIPPED') return;
    let writing = false;
    let accepted = false;
    let uncertainPrior = ['WRITING', 'UNKNOWN'].includes(target[stateField]);
    try {
        const current = await readTarget(context, target);
        let snapshot = await readSnapshot(context, operation, target);
        if (undo && !snapshot) fail(409, 'Original Undo snapshot is unavailable');
        const restoreEtag = uncertainPrior
            ? target.restoreEtag
            : operation.inspection?.targets.find(({ id }) => id === target.id)?.etag;
        const expectedEtag = undo ? restoreEtag : (snapshot?.originalEtag ?? target.etag);
        if (normalizeEtag(current.etag) !== normalizeEtag(expectedEtag)) {
            if (uncertainPrior) {
                await updateTarget(context, operation.id, workerId, target.id, {
                    [stateField]: 'UNKNOWN',
                    error: 'A prior write has an uncertain outcome. Inspect and explicitly reconcile it; it was not repeated.',
                });
                return;
            }
            await updateTarget(context, operation.id, workerId, target.id, {
                [stateField]: 'CONFLICT',
                error: 'Fragment revision changed; no write was issued',
            });
            return;
        }
        uncertainPrior = false;
        if (!undo) {
            snapshot ??= await capture(context, operation, target, current, planMutation(current.fragment, target));
            if (!snapshot) {
                await updateTarget(context, operation.id, workerId, target.id, { applyStatus: 'SKIPPED', reason: 'unchanged' });
                return;
            }
            if (normalizeEtag(snapshot.originalEtag) !== normalizeEtag(current.etag)) {
                fail(409, 'Original baseline belongs to a different revision; it was not overwritten');
            }
        }
        const expectedHash = expectedContentDigest(snapshot, undo);
        if (!undo && contentDigest(current.fragment) !== contentDigest(snapshot.before)) {
            fail(409, 'Fragment content no longer matches the original baseline');
        }
        const payload = undo ? restoreContent(snapshot, current.fragment) : snapshot.patches;
        await updateTarget(context, operation.id, workerId, target.id, {
            [stateField]: 'WRITING',
            snapshotAvailable: true,
            originalEtag: snapshot.originalEtag,
            ...(undo ? { restoreEtag } : {}),
            error: null,
        });
        writing = true;
        const response = await aem(context, target.id, {
            method: undo ? 'PUT' : 'PATCH',
            headers: {
                'Content-Type': undo ? 'application/json' : 'application/json-patch+json',
                'If-Match': current.etag,
            },
            body: JSON.stringify(payload),
        });
        accepted = true;
        let postEtag = response.headers.get('etag');
        if (!postEtag || undo) {
            const confirmed = await readTarget(context, target);
            if (contentDigest(confirmed.fragment) !== expectedHash) {
                fail(502, 'Write was accepted but its content could not be confirmed');
            }
            postEtag = confirmed.etag;
        }
        await updateTarget(context, operation.id, workerId, target.id, {
            [stateField]: undo ? 'RESTORED' : 'APPLIED',
            [undo ? 'postRestoreEtag' : 'postApplyEtag']: postEtag,
            [undo ? 'restoredBy' : 'appliedBy']: context.userId,
            error: null,
        });
    } catch (error) {
        const uncertain = uncertainPrior || accepted || (writing && (!error.statusCode || error.statusCode >= 500));
        const outcome = uncertain ? 'UNKNOWN' : [409, 412].includes(error.statusCode) ? 'CONFLICT' : 'FAILED';
        logger.error(
            JSON.stringify({
                event: 'operation-target-error',
                operationId: operation.id,
                fragmentId: target.id,
                outcome,
                error: error.message,
            }),
        );
        await updateTarget(context, operation.id, workerId, target.id, { [stateField]: outcome, error: error.message });
    }
}

async function finish(context, operationId, workerId) {
    let gate;
    const current = await readOperation(context.store, operationId);
    await updateOwnedOperation(context.store, operationId, workerId, (value) => {
        const unknownApply = current.targets.some((target) => ['UNKNOWN', 'WRITING'].includes(target.applyStatus));
        if (value.mode === 'apply') {
            const failed = current.targets.some((target) => !['APPLIED', 'SKIPPED'].includes(target.applyStatus));
            value.status = failed ? 'APPLY_PARTIAL' : 'APPLIED';
            value.applyFinishedAt ??= new Date().toISOString();
            value.expiresAt ??= new Date(Date.parse(value.applyFinishedAt) + RETENTION_MS).toISOString();
            gate = failed ? 'BLOCKED' : 'READY';
            if (!unknownApply && !current.targets.some((target) => target.applyStatus === 'APPLIED')) gate = 'RESTORED';
        } else {
            const outstanding = current.targets.some(
                (target) => target.applyStatus === 'APPLIED' && target.restoreStatus !== 'RESTORED',
            );
            value.status = outstanding || unknownApply ? 'UNDO_PARTIAL' : 'RESTORED';
            gate = value.status === 'RESTORED' ? 'RESTORED' : 'UNDO';
            if (value.status === 'RESTORED') value.undoFinishedAt = new Date().toISOString();
        }
        value.error = null;
        return true;
    });
    await setOperationGate(context.store, operationId, gate);
    return updateOwnedOperation(context.store, operationId, workerId, (value) => {
        value.worker = null;
        return true;
    });
}

async function run(params) {
    const context = await contextFor(params, params.authToken);
    const existing = await authorizedOperation(context, params.operationId, { includeTargets: false });
    const gate = await operationGate(context.store, existing.id);
    if (gate.phase === 'PUBLISHED') fail(409, 'Publication has begun; this operation cannot write');
    if (existing.expiresAt && Date.parse(existing.expiresAt) <= Date.now() && existing.mode !== 'undo') {
        fail(410, 'Undo snapshots have expired');
    }
    if (
        (existing.status === 'APPLIED' && ['READY', 'RESTORED'].includes(gate.phase)) ||
        (existing.status === 'RESTORED' && gate.phase === 'RESTORED')
    ) {
        return { operationId: existing.id, status: existing.status, reused: true };
    }
    const claim = await claimWorker(context.store, existing.id, params.mode);
    if (!claim) return { operationId: existing.id, status: existing.status, reused: true };
    const { operation, workerId } = claim;
    const planMutation = (fragment, target) => planReplacement(fragment, target, { matchCase: operation.matchCase });
    context.writeDeadline = operation.worker.until - 30000;
    context.workerId = workerId;
    const started = Date.now();
    const queuedStatus = operation.mode === 'undo' ? 'UNDO_QUEUED' : 'APPLY_QUEUED';
    let continuing = false;
    try {
        for (let offset = 0; offset < operation.targets.length; offset += CONCURRENCY) {
            const outcomes = await processBatchWithConcurrency(
                operation.targets.slice(offset, offset + CONCURRENCY),
                CONCURRENCY,
                async (target) => {
                    try {
                        await processTarget(context, operation, workerId, target, planMutation);
                        return null;
                    } catch (error) {
                        return error;
                    }
                },
            );
            const failure = outcomes.find(Boolean);
            if (failure) throw failure;
            if (Date.now() - started >= SOFT_BUDGET_MS && offset + CONCURRENCY < operation.targets.length) {
                await updateOwnedOperation(context.store, operation.id, workerId, (value) => {
                    value.status = queuedStatus;
                    value.worker = null;
                    return true;
                });
                continuing = true;
                const runtime = runtimeParams();
                await invokeAsyncAction(
                    buildSiblingActionName(runtime, WORKER_ACTION),
                    { operationId: operation.id, authToken: context.token, mode: operation.mode },
                    runtime,
                );
                return { operationId: operation.id, status: queuedStatus, continued: true };
            }
        }
        const completed = await finish(context, operation.id, workerId);
        return { operationId: completed.id, status: completed.status };
    } catch (error) {
        if (continuing) {
            await updateOperation(context.store, operation.id, (value) => {
                if (value.worker || value.status !== queuedStatus || value.mode !== operation.mode) return false;
                value.error = error.message;
                return true;
            });
            throw error;
        }
        await updateOwnedOperation(context.store, operation.id, workerId, (value) => {
            value.status = operation.mode === 'undo' ? 'UNDO_PARTIAL' : 'APPLY_PARTIAL';
            value.error = error.message;
            value.worker = null;
            return true;
        });
        await setOperationGate(context.store, operation.id, operation.mode === 'undo' ? 'UNDO' : 'BLOCKED');
        throw error;
    }
}

async function main(params) {
    try {
        return { statusCode: 200, body: await run(params) };
    } catch (error) {
        logger.error(
            JSON.stringify({ event: 'operation-worker-error', operationId: params.operationId, error: error.message }),
        );
        return { statusCode: error.statusCode ?? 500, body: { error: error.message } };
    }
}

module.exports = { main, run, processTarget, finish };
