const crypto = require('node:crypto');
const { createPrivateJsonStore } = require('../common/private-json.js');
const { processBatchWithConcurrency } = require('../common.js');

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const WORKER_LEASE_MS = 65 * 60 * 1000;
const CONCURRENCY = 5;

function fail(statusCode, message) {
    throw Object.assign(new Error(message), { statusCode });
}

function digest(value) {
    return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function operationStore(endpoint) {
    return createPrivateJsonStore(`bulk-edit-undo/${digest(endpoint)}`);
}

function operationName(id) {
    if (!/^op-[a-f0-9]{64}$/.test(id ?? '')) fail(400, 'Invalid operationId');
    return `${id}/manifest.json`;
}

function snapshotName(id, fragmentId) {
    operationName(id);
    return `${id}/snapshots/${digest(fragmentId)}.json`;
}

function targetName(id, fragmentId) {
    operationName(id);
    return `${id}/targets/${digest(fragmentId)}.json`;
}

async function readOperation(store, id, { includeTargets = true } = {}) {
    const stored = await store.read(operationName(id));
    if (!stored) fail(404, 'Operation not found');
    const operation = stored.value;
    if (!includeTargets) return operation;
    operation.targets = await processBatchWithConcurrency(operation.targets, CONCURRENCY, async (target) => {
        const state = await store.read(targetName(id, target.id));
        return { ...target, ...state?.value };
    });
    return operation;
}

async function updateOperation(store, id, change) {
    return store.update(operationName(id), null, (operation, exists) => {
        if (!exists) fail(404, 'Operation not found');
        return change(operation);
    });
}

async function coordinate(store, change) {
    return store.update('coordination.json', { operations: {}, publications: {} }, change);
}

async function registerOperation(store, operation) {
    return coordinate(store, (ledger) => {
        if (ledger.operations[operation.id]) return false;
        for (const [id, entry] of Object.entries(ledger.publications)) {
            if (Date.parse(entry.startedAt) + WORKER_LEASE_MS <= Date.now()) delete ledger.publications[id];
        }
        const paths = operation.targets.map(({ path }) => path);
        if (
            Object.values(ledger.publications).some(
                (entry) => entry.includeReferences || entry.paths.some((path) => paths.includes(path)),
            )
        ) {
            fail(409, 'Publication is in progress for selected content');
        }
        if (
            Object.values(ledger.operations).some(
                (entry) =>
                    ['APPLY', 'UNDO', 'BLOCKED'].includes(entry.phase) && entry.paths.some((path) => paths.includes(path)),
            )
        ) {
            fail(409, 'Selected content belongs to an unresolved Apply or Undo operation');
        }
        ledger.operations[operation.id] = { phase: 'APPLY', paths };
        return true;
    });
}

async function operationGate(store, id) {
    const stored = await store.read('coordination.json');
    const gate = stored?.value.operations[id];
    if (!gate) fail(409, 'Operation is not registered; retry its submission');
    return gate;
}

async function setOperationGate(store, id, phase) {
    return coordinate(store, (ledger) => {
        const entry = ledger.operations[id];
        if (!entry) fail(409, 'Operation is not registered');
        if (['PUBLISHED', 'CLEANUP', 'EXPIRED'].includes(entry.phase)) {
            fail(409, 'Publication or snapshot expiry has made this operation unavailable');
        }
        entry.phase = phase;
        return true;
    });
}

async function beginPublication(endpoint, paths, { includeReferences = false } = {}) {
    const store = operationStore(endpoint);
    const id = crypto.randomUUID();
    await coordinate(store, (ledger) => {
        if (
            includeReferences &&
            Object.values(ledger.operations).some((entry) => ['APPLY', 'READY', 'BLOCKED', 'UNDO'].includes(entry.phase))
        ) {
            fail(409, 'Automatic reference publication is blocked while Undo operations exist; publish explicit paths instead');
        }
        const affected = Object.values(ledger.operations).filter((entry) => entry.paths.some((path) => paths.includes(path)));
        if (affected.some((entry) => ['APPLY', 'UNDO', 'BLOCKED'].includes(entry.phase))) {
            fail(409, 'Publication is blocked by an unfinished Apply or Undo operation');
        }
        for (const entry of affected) {
            if (!['CLEANUP', 'EXPIRED'].includes(entry.phase)) entry.phase = 'PUBLISHED';
        }
        ledger.publications[id] = { paths, includeReferences, startedAt: new Date().toISOString() };
        return true;
    });
    return { store, id };
}

async function endPublication({ store, id }) {
    await coordinate(store, (ledger) => {
        delete ledger.publications[id];
        return true;
    });
}

async function claimWorker(store, id, mode) {
    const workerId = crypto.randomUUID();
    let claimed;
    await updateOperation(store, id, (value) => {
        claimed = false;
        if (value.mode !== mode || value.status === 'EXPIRED') return false;
        if (value.worker && value.worker.until > Date.now()) return false;
        value.worker = { id: workerId, until: Date.now() + WORKER_LEASE_MS };
        value.status = mode === 'apply' ? 'APPLY_RUNNING' : 'UNDO_RUNNING';
        claimed = true;
        return true;
    });
    return claimed ? { operation: await readOperation(store, id), workerId } : null;
}

async function beginCleanup(store, id) {
    return coordinate(store, (ledger) => {
        const entry = ledger.operations[id];
        if (!entry || ['APPLY', 'UNDO'].includes(entry.phase)) fail(409, 'Active snapshots cannot be deleted');
        entry.phase = 'CLEANUP';
        return true;
    });
}

async function finishCleanup(store, id) {
    return coordinate(store, (ledger) => {
        ledger.operations[id] = { phase: 'EXPIRED', paths: [] };
        return true;
    });
}

async function updateOwnedOperation(store, id, workerId, change) {
    return updateOperation(store, id, (operation) => {
        if (operation.worker?.id !== workerId || operation.worker.until - 30000 <= Date.now()) {
            fail(409, 'Worker lease has ended; stop and resume the operation');
        }
        return change(operation);
    });
}

module.exports = {
    RETENTION_MS,
    WORKER_LEASE_MS,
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
    beginPublication,
    endPublication,
    beginCleanup,
    finishCleanup,
    claimWorker,
    updateOwnedOperation,
};
