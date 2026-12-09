const { buildUndoPaths, readJson, writeJson } = require('./undo-snapshot.js');

const UNDO_RETENTION_DAYS_DEFAULT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const APPLY_OUTCOMES = { REPLACED: 'applied', SKIPPED: 'skipped', FAILED: 'failed' };

function resolveRetentionDays(value) {
    const days = Number.parseInt(value, 10);
    return Number.isFinite(days) && days > 0 ? days : UNDO_RETENTION_DAYS_DEFAULT;
}

function createManifest({
    operationId,
    jobId,
    findJobId,
    selectedItems,
    unselectedItems = [],
    retentionDays,
    now = new Date(),
}) {
    const fragments = {};
    for (const item of selectedItems) {
        fragments[item.id] = {
            id: item.id,
            path: item.path,
            selected: true,
            applyOutcome: null,
            originalRevision: item.etag ?? null,
            snapshotId: null,
            snapshotAvailable: false,
            postApplyRevision: null,
            restore: { status: 'pending' },
        };
    }
    for (const item of unselectedItems) {
        if (fragments[item.id]) continue;
        fragments[item.id] = {
            id: item.id,
            path: item.path,
            selected: false,
            applyOutcome: 'not_selected',
            originalRevision: item.etag ?? null,
            snapshotId: null,
            snapshotAvailable: false,
            postApplyRevision: null,
            restore: { status: 'pending' },
        };
    }
    return {
        operationId,
        jobId,
        findJobId,
        status: 'applying',
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + resolveRetentionDays(retentionDays) * DAY_MS).toISOString(),
        fragments,
    };
}

function recordApplyResult(manifest, result) {
    const entry = manifest.fragments[result.id];
    if (!entry) return manifest;
    entry.applyOutcome = APPLY_OUTCOMES[result.status] || entry.applyOutcome;
    entry.reason = result.reason ?? null;
    entry.originalRevision = result.originalRevision ?? result.serverEtag ?? entry.originalRevision;
    entry.snapshotId = result.snapshotId ?? null;
    entry.snapshotAvailable = !!result.snapshotId;
    entry.postApplyRevision = result.postApplyRevision ?? null;
    return manifest;
}

function markApplied(manifest) {
    manifest.status = 'applied';
    return manifest;
}

async function readManifest(operationId) {
    try {
        return await readJson(buildUndoPaths(operationId).manifest);
    } catch {
        return null;
    }
}

async function writeManifest(manifest) {
    await writeJson(buildUndoPaths(manifest.operationId).manifest, manifest);
}

function restorableEntries(manifest) {
    return Object.values(manifest.fragments).filter(
        (entry) => entry.applyOutcome === 'applied' && entry.snapshotAvailable && entry.restore?.status !== 'restored',
    );
}

function evaluateAvailability(manifest, now = new Date(), activeRestore = false) {
    if (now.getTime() > Date.parse(manifest.expiresAt)) return { available: false, reason: 'expired' };
    if (manifest.status !== 'applied') return { available: false, reason: 'still_applying' };
    if (activeRestore) return { available: false, reason: 'restore_in_progress' };
    const withSnapshots = Object.values(manifest.fragments).filter(
        (entry) => entry.applyOutcome === 'applied' && entry.snapshotAvailable,
    );
    if (!withSnapshots.length) return { available: false, reason: 'no_snapshots' };
    if (!restorableEntries(manifest).length) return { available: false, reason: 'already_restored' };
    return { available: true, reason: null };
}

function recordRestoreState(manifest, fragmentId, { status, restoreId, at = new Date().toISOString(), reason = null }) {
    const entry = manifest.fragments[fragmentId];
    if (entry) entry.restore = { status, restoreId, at, reason };
    return manifest;
}

module.exports = {
    UNDO_RETENTION_DAYS_DEFAULT,
    createManifest,
    recordApplyResult,
    markApplied,
    readManifest,
    writeManifest,
    restorableEntries,
    evaluateAvailability,
    recordRestoreState,
};
