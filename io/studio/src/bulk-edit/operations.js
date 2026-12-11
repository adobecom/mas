const crypto = require('node:crypto');
const { isAllowed } = require('../../utils.js');
const { processBatchWithConcurrency, invokeAsyncAction, buildSiblingActionName } = require('../common.js');
const { identifier, validatePath, configuredEndpoint, createAemContext, aem, readTarget } = require('./fragment-client.js');
const { content, contentDigest, readSnapshot, expectedContentDigest } = require('./operation-snapshots.js');
const {
    CONCURRENCY,
    fail,
    digest,
    operationStore,
    operationName,
    snapshotName,
    targetName,
    readOperation,
    updateOperation,
    registerOperation,
    operationGate,
    setOperationGate,
    beginCleanup,
    finishCleanup,
} = require('./operation-store.js');

const WORKER_ACTION = 'bulk-edit-operation-worker';
const STUDIO_ORG_ID = '3B962FB55F5F922E0A495C88';

async function imsJson(token, suffix) {
    const response = await fetch(`https://ims-na1.adobelogin.com/ims/${suffix}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) fail([401, 403].includes(response.status) ? response.status : 502, 'IMS verification failed');
    return response.json();
}

async function contextFor(params, token) {
    if (!(await isAllowed(token, params.allowedClientId))) fail(401, 'Authorization failed');
    const endpoint = configuredEndpoint(params);
    const client = createAemContext(endpoint, token, params.rpsLimit);
    const [profile, organizations] = await Promise.all([imsJson(token, 'profile/v1'), imsJson(token, 'organizations/v5')]);
    const userId = profile.id ?? profile.userId;
    if (!userId) fail(401, 'Verified IMS identity required');
    if (
        !organizations.some(
            ({ orgRef }) =>
                orgRef?.authSrc === 'AdobeOrg' && [STUDIO_ORG_ID, `${STUDIO_ORG_ID}@AdobeOrg`].includes(orgRef.ident),
        )
    ) {
        fail(403, 'Studio organization membership required');
    }
    return {
        ...client,
        userId,
        store: operationStore(endpoint),
    };
}

async function authorizeProject(context, projectId) {
    const { fragment } = await readTarget(context, { id: identifier(projectId, 'projectId') });
    const model = fragment.model?.path ?? fragment.model?.id ?? fragment.modelId;
    const modelPath = model?.startsWith('/') ? model : Buffer.from(model ?? '', 'base64').toString();
    if (modelPath !== '/conf/mas/settings/dam/cfm/models/bulk-edit-project') fail(403, 'A Bulk Edit project is required');
}

async function authorizedOperation(context, id, options) {
    const operation = await readOperation(context.store, id, options);
    await authorizeProject(context, operation.projectId);
    return operation;
}

async function dispatch(context, operationId, params, mode) {
    const runtime = runtimeParams();
    const action = buildSiblingActionName(runtime, WORKER_ACTION);
    await invokeAsyncAction(action, { operationId, authToken: context.token, mode }, runtime);
}

function runtimeParams() {
    return {
        __ow_action_name: process.env.__OW_ACTION_NAME,
        __ow_api_host: process.env.__OW_API_HOST,
        __ow_api_key: process.env.__OW_API_KEY,
        __ow_namespace: process.env.__OW_NAMESPACE,
    };
}

async function createApply(params, token, items, matchCase) {
    if (params.dryRun) fail(400, 'undoEnabled is supported only for live Apply');
    identifier(params.projectId, 'projectId');
    identifier(params.requestId, 'requestId');
    for (const item of items) {
        identifier(item.id, 'fragment ID');
        validatePath(item.path);
    }
    const context = await contextFor(params, token);
    await authorizeProject(context, params.projectId);
    const id = `op-${digest([context.userId, params.projectId, params.requestId])}`;
    const fingerprint = digest([params.findJobId, items, matchCase]);
    let reused;
    const operation = await context.store.update(
        operationName(id),
        {
            id,
            owner: context.userId,
            projectId: params.projectId,
            fingerprint,
            createdAt: new Date().toISOString(),
            mode: 'apply',
            status: 'APPLY_QUEUED',
            matchCase,
            targets: items.map((item) => ({ ...item, applyStatus: 'PENDING', snapshotAvailable: false })),
        },
        (value, exists) => {
            reused = exists;
            if (value.fingerprint !== fingerprint) fail(409, 'requestId already belongs to a different Apply request');
            return !exists;
        },
    );
    if (operation.owner !== context.userId) fail(403, 'Operation owner mismatch');
    await registerOperation(context.store, operation);
    if (!reused || operation.status === 'APPLY_QUEUED') await dispatch(context, id, params, 'apply');
    return {
        statusCode: 202,
        body: { operationId: id, status: operation.status, reused },
    };
}

async function targetMetadata(context, target) {
    try {
        const { fragment, etag } = await readTarget(context, target);
        const modifiedAt = fragment.modified?.at;
        return {
            id: target.id,
            path: fragment.path,
            title: fragment.title,
            etag,
            modifiedAt: modifiedAt ?? null,
            modifiedBy: fragment.modified?.by ?? null,
            metadataUnavailable: !modifiedAt || !Number.isFinite(Date.parse(modifiedAt)),
            changed: etag !== target.postApplyEtag,
        };
    } catch (error) {
        if ([401, 403].includes(error.statusCode)) throw error;
        return {
            id: target.id,
            path: target.path,
            unavailable: true,
            error: error.message,
            statusCode: error.statusCode ?? 502,
        };
    }
}

function expired(operation) {
    return operation.expiresAt && Date.parse(operation.expiresAt) <= Date.now();
}

async function status(context, operation) {
    const gate = await operationGate(context.store, operation.id);
    const pinned = operation.mode === 'undo' && !['RESTORED', 'EXPIRED'].includes(operation.status);
    const snapshotsExpired = expired(operation) && !pinned;
    const metadata = await processBatchWithConcurrency(operation.targets, CONCURRENCY, (target) =>
        targetMetadata(context, target),
    );
    const canUndo =
        !snapshotsExpired &&
        !['APPLY', 'PUBLISHED', 'CLEANUP', 'EXPIRED'].includes(gate.phase) &&
        operation.status !== 'RESTORED' &&
        !operation.targets.some((target) => ['WRITING', 'UNKNOWN'].includes(target.applyStatus)) &&
        !(operation.worker && operation.worker.until > Date.now());
    const items = operation.targets.map((target, index) => ({
        ...metadata[index],
        applyStatus: target.applyStatus,
        restoreStatus: target.restoreStatus ?? null,
        snapshotAvailable: target.snapshotAvailable && operation.status !== 'EXPIRED' && !snapshotsExpired,
        eligible: target.applyStatus === 'APPLIED' && target.restoreStatus !== 'RESTORED',
        originalEtag: target.originalEtag ?? null,
        postApplyEtag: target.postApplyEtag ?? null,
        postRestoreEtag: target.postRestoreEtag ?? null,
        appliedBy: target.appliedBy ?? null,
        restoredBy: target.restoredBy ?? null,
        error: target.error ?? metadata[index].error ?? null,
    }));
    return {
        operationId: operation.id,
        createdBy: operation.owner,
        undoRequestedBy: operation.undoRequestedBy ?? null,
        status: operation.status,
        phase: gate.phase,
        total: items.length,
        applied: items.filter((item) => item.applyStatus === 'APPLIED').length,
        restored: items.filter((item) => item.restoreStatus === 'RESTORED').length,
        skipped: items.filter((item) => item.applyStatus === 'SKIPPED').length,
        failed: items.filter((item) => item.applyStatus === 'FAILED' || item.restoreStatus === 'FAILED').length,
        conflicts: items.filter((item) => item.applyStatus === 'CONFLICT' || item.restoreStatus === 'CONFLICT').length,
        unknown: items.filter(
            (item) => ['WRITING', 'UNKNOWN'].includes(item.applyStatus) || ['WRITING', 'UNKNOWN'].includes(item.restoreStatus),
        ).length,
        restorationComplete: operation.status === 'RESTORED' && gate.phase === 'RESTORED',
        publicationBlocked: !['READY', 'RESTORED', 'PUBLISHED', 'EXPIRED'].includes(gate.phase),
        undoAvailable: !!(canUndo && items.some((item) => item.eligible)),
        undoUnavailableReason: snapshotsExpired ? 'expired' : gate.phase === 'PUBLISHED' ? 'publication_started' : null,
        retentionPinned: pinned,
        expiresAt: operation.expiresAt ?? null,
        applyFinishedAt: operation.applyFinishedAt ?? null,
        workerLeaseUntil: operation.worker ? new Date(operation.worker.until).toISOString() : null,
        error: operation.error ?? null,
        items,
    };
}

async function inspect(context, operation) {
    if (expired(operation) && operation.mode !== 'undo') fail(410, 'Undo snapshots have expired');
    const gate = await operationGate(context.store, operation.id);
    if (gate.phase === 'PUBLISHED') fail(409, 'Publication has begun; Undo is unavailable');
    if (gate.phase === 'APPLY') fail(409, 'Apply must finish before Undo inspection');
    const eligible = operation.targets.filter(
        (target) => target.applyStatus === 'APPLIED' && target.restoreStatus !== 'RESTORED',
    );
    const targets = await processBatchWithConcurrency(eligible, CONCURRENCY, (target) => targetMetadata(context, target));
    const inspection = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        targets,
    };
    await updateOperation(context.store, operation.id, (value) => {
        if (value.worker && value.worker.until > Date.now()) fail(409, 'A worker is active');
        value.inspection = inspection;
        return true;
    });
    return { operationId: operation.id, inspectionId: inspection.id, targets };
}

async function submitUndo(context, operation, params) {
    if (expired(operation) && operation.mode !== 'undo') fail(410, 'Undo snapshots have expired');
    if (
        operation.undoInspectionId === params.inspectionId &&
        ['UNDO_QUEUED', 'UNDO_RUNNING', 'RESTORED'].includes(operation.status)
    ) {
        return { statusCode: 202, body: { operationId: operation.id, status: operation.status, reused: true } };
    }
    if (operation.worker && operation.worker.until > Date.now()) fail(409, 'A worker is active');
    if (operation.targets.some((target) => ['WRITING', 'UNKNOWN'].includes(target.applyStatus))) {
        fail(409, 'Reconcile uncertain Apply outcomes before submitting Undo');
    }
    const inspection = operation.inspection;
    if (!inspection || inspection.id !== params.inspectionId) fail(409, 'Inspect current revisions before submitting Undo');
    if (!inspection.targets.length) fail(409, 'No confirmed modifications remain eligible for Undo');
    if (inspection.targets.some((target) => target.unavailable || !target.etag)) fail(409, 'Some Undo targets are unavailable');
    if (
        inspection.targets.some((target) => target.changed || target.metadataUnavailable) &&
        params.acknowledgeChanges !== true
    ) {
        fail(409, 'Explicit acknowledgement of subsequent edits or missing metadata is required');
    }
    if (operation.targets.some((target) => ['WRITING', 'UNKNOWN'].includes(target.restoreStatus))) {
        fail(409, 'Reconcile uncertain restoration before retrying Undo');
    }
    // The coordinator is authoritative: a publication and an Undo cannot both cross this boundary.
    await setOperationGate(context.store, operation.id, 'UNDO');
    await updateOperation(context.store, operation.id, (value) => {
        if (value.worker && value.worker.until > Date.now()) fail(409, 'A worker is active');
        if (value.inspection?.id !== params.inspectionId) fail(409, 'Inspection has been superseded');
        value.mode = 'undo';
        value.status = 'UNDO_QUEUED';
        value.undoInspectionId = inspection.id;
        value.undoRequestedBy = context.userId;
        value.acknowledgedBy = context.userId;
        return true;
    });
    await dispatch(context, operation.id, params, 'undo');
    return { statusCode: 202, body: { operationId: operation.id, status: 'UNDO_QUEUED' } };
}

async function resume(context, operation, params) {
    if (expired(operation) && operation.mode !== 'undo') fail(410, 'Undo snapshots have expired');
    const gate = await operationGate(context.store, operation.id);
    if (gate.phase === 'PUBLISHED') fail(409, 'Publication has begun');
    if (operation.status === 'EXPIRED' || (operation.status === 'RESTORED' && gate.phase === 'RESTORED')) {
        fail(409, 'Operation is already terminal');
    }
    if (operation.status === 'APPLIED' && ['READY', 'RESTORED'].includes(gate.phase)) {
        return { statusCode: 200, body: { operationId: operation.id, status: operation.status } };
    }
    await setOperationGate(context.store, operation.id, operation.mode === 'undo' ? 'UNDO' : 'APPLY');
    await dispatch(context, operation.id, params, operation.mode);
    return { statusCode: 202, body: { operationId: operation.id, status: operation.status } };
}

async function reconcile(context, operation, params) {
    if (expired(operation) && operation.mode !== 'undo') fail(410, 'Undo snapshots have expired');
    if ((await operationGate(context.store, operation.id)).phase === 'PUBLISHED') fail(409, 'Publication has begun');
    const target = operation.targets.find(({ id }) => id === params.fragmentId);
    if (!target) fail(400, 'Fragment is outside this operation');
    const { fragment, etag } = await readTarget(context, target);
    if (etag !== params.expectedEtag) fail(409, 'Fragment changed after inspection');
    const undo = operation.mode === 'undo';
    const field = undo ? 'restoreStatus' : 'applyStatus';
    if (!['UNKNOWN', 'WRITING'].includes(target[field])) fail(409, 'Fragment does not need reconciliation');
    const snapshot = await readSnapshot(context, operation, target);
    if (!snapshot) fail(409, 'Original snapshot is unavailable');
    if (contentDigest(fragment) !== expectedContentDigest(snapshot, undo))
        fail(409, 'Current content does not match the recorded result');
    if (params.acknowledgeResult !== true) fail(409, 'Explicit acknowledgement of the observed result is required');
    if (operation.worker && operation.worker.until > Date.now()) fail(409, 'A worker is active');
    await context.store.update(targetName(operation.id, target.id), {}, (item) => {
        if (!['UNKNOWN', 'WRITING'].includes(item[field])) fail(409, 'Target has already been reconciled');
        item[field] = undo ? 'RESTORED' : 'APPLIED';
        item[undo ? 'postRestoreEtag' : 'postApplyEtag'] = etag;
        item.reconciledBy = context.userId;
        item.error = null;
        return true;
    });
    return { operationId: operation.id, fragmentId: target.id, status: undo ? 'RESTORED' : 'APPLIED' };
}

async function cleanup(context, operation) {
    if (!expired(operation)) fail(409, 'Snapshots have not expired');
    const gate = await operationGate(context.store, operation.id);
    if (['APPLY', 'UNDO'].includes(gate.phase) || (operation.worker && operation.worker.until > Date.now())) {
        fail(409, 'Active Apply or Undo snapshots cannot be deleted');
    }
    if (operation.mode === 'undo' && !['RESTORED', 'EXPIRED'].includes(operation.status)) {
        fail(409, 'An unfinished Undo still requires these snapshots');
    }
    await beginCleanup(context.store, operation.id);
    await updateOperation(context.store, operation.id, (value) => {
        if (value.mode === 'undo' && !['RESTORED', 'EXPIRED'].includes(value.status))
            fail(409, 'An unfinished Undo still requires these snapshots');
        value.status = 'EXPIRED';
        return true;
    });
    await processBatchWithConcurrency(operation.targets, CONCURRENCY, (target) =>
        context.store.remove(snapshotName(operation.id, target.id)),
    );
    await finishCleanup(context.store, operation.id);
    return { operationId: operation.id, status: 'EXPIRED' };
}

async function execute(params, token) {
    const context = await contextFor(params, token);
    const action = params.action ?? 'status';
    const operation = await authorizedOperation(context, params.operationId, {
        includeTargets: !['resume', 'cleanup'].includes(action),
    });
    if (action === 'status') return { statusCode: 200, body: await status(context, operation) };
    if (action === 'inspect') return { statusCode: 200, body: await inspect(context, operation) };
    if (action === 'undo') return submitUndo(context, operation, params);
    if (action === 'resume') return resume(context, operation, params);
    if (action === 'reconcile') return { statusCode: 200, body: await reconcile(context, operation, params) };
    if (action === 'cleanup') return { statusCode: 200, body: await cleanup(context, operation) };
    fail(400, 'Unknown Undo action');
}

module.exports = {
    WORKER_ACTION,
    contextFor,
    aem,
    readTarget,
    content,
    contentDigest,
    authorizedOperation,
    createApply,
    execute,
    status,
    inspect,
    submitUndo,
    resume,
    reconcile,
    cleanup,
    runtimeParams,
    configuredEndpoint,
};
