const zlib = require('zlib');
const stateLib = require('@adobe/aio-lib-state');
const { init } = stateLib;

const JOB_RUNNING_TTL = 30 * 60;
const JOB_CACHE_TTL = 7 * 24 * 60 * 60;
const USER_CSV_TTL = JOB_CACHE_TTL;
const JOB_TTL = JOB_RUNNING_TTL;
const UNDO_LEASE_TTL = JOB_RUNNING_TTL;

function buildJobKey(jobId) {
    return `bulk-edit.${jobId}`;
}

function buildUserCsvKey(jobId) {
    return `bulk-edit.${jobId}.csv`;
}

function buildReportKey(jobId) {
    return `bulk-edit.${jobId}.report`;
}

function buildDryRunKey(jobId) {
    return `bulk-edit.${jobId}.dry-run`;
}

function buildResultsKey(jobId) {
    return `bulk-edit.${jobId}.results`;
}

function buildUndoLeaseKey(operationId) {
    return `bulk-edit.undo.${operationId}.lease`;
}

function buildRestoreProgressKey(restoreId) {
    return `bulk-edit.undo.${restoreId}.progress`;
}

function encodeStateValue(value) {
    return zlib.brotliCompressSync(JSON.stringify(value)).toString('base64');
}

function decodeStateValue(raw) {
    return JSON.parse(zlib.brotliDecompressSync(Buffer.from(raw, 'base64')).toString());
}

async function writeJob(jobId, value, ttl = JOB_RUNNING_TTL) {
    const state = await init();
    await state.put(buildJobKey(jobId), encodeStateValue(value), { ttl });
    return value;
}

async function readJob(jobId) {
    const state = await init();
    const result = await state.get(buildJobKey(jobId));
    if (!result?.value) return null;
    return decodeStateValue(result.value);
}

async function patchJob(jobId, patch, ttl = JOB_RUNNING_TTL) {
    const current = (await readJob(jobId)) || {};
    return writeJob(jobId, { ...current, ...patch }, ttl);
}

async function writeUserCsv(jobId, value, ttl = USER_CSV_TTL) {
    const state = await init();
    await state.put(buildUserCsvKey(jobId), JSON.stringify(value), { ttl });
    return value;
}

async function readUserCsv(jobId) {
    const state = await init();
    const result = await state.get(buildUserCsvKey(jobId));
    if (!result?.value) return null;
    return JSON.parse(result.value);
}

async function deleteUserCsv(jobId) {
    const state = await init();
    await state.delete(buildUserCsvKey(jobId));
}

async function writeReport(jobId, value, ttl = JOB_CACHE_TTL) {
    const state = await init();
    await state.put(buildReportKey(jobId), JSON.stringify(value), { ttl });
    return value;
}

async function readReport(jobId) {
    const state = await init();
    const result = await state.get(buildReportKey(jobId));
    if (!result?.value) return null;
    return JSON.parse(result.value);
}

async function writeDryRun(jobId, value, ttl = JOB_CACHE_TTL) {
    const state = await init();
    await state.put(buildDryRunKey(jobId), encodeStateValue(value), { ttl });
    return value;
}

async function readDryRun(jobId) {
    const state = await init();
    const result = await state.get(buildDryRunKey(jobId));
    if (!result?.value) return null;
    return decodeStateValue(result.value);
}

async function writeResults(jobId, items, ttl = JOB_CACHE_TTL) {
    const state = await init();
    await state.put(buildResultsKey(jobId), encodeStateValue(items || []), { ttl });
    return items;
}

async function readResults(jobId) {
    const state = await init();
    const result = await state.get(buildResultsKey(jobId));
    if (!result?.value) return null;
    return decodeStateValue(result.value);
}

async function touchJobCache(jobId, job) {
    const ttl = JOB_CACHE_TTL;
    await writeJob(jobId, job, ttl);
    const results = await readResults(jobId);
    if (results?.length) await writeResults(jobId, results, ttl);
    const report = await readReport(jobId);
    if (report) await writeReport(jobId, report, ttl);
    const dryRun = await readDryRun(jobId);
    if (dryRun?.length) await writeDryRun(jobId, dryRun, ttl);
    if (job.type !== 'replace') {
        const userCsv = await readUserCsv(jobId);
        if (userCsv) await writeUserCsv(jobId, userCsv, ttl);
    }
}

async function readUndoLease(operationId) {
    const state = await init();
    const result = await state.get(buildUndoLeaseKey(operationId));
    if (!result?.value) return null;
    return JSON.parse(result.value);
}

// aio-lib-state has no compare-and-set, so this is check-then-set; the PATCH If-Match guard in the
// restore worker is what ultimately prevents a double write.
async function acquireUndoLease(operationId, restoreId, ttl = UNDO_LEASE_TTL) {
    const current = await readUndoLease(operationId);
    if (current && current.restoreId !== restoreId) return false;
    const state = await init();
    await state.put(buildUndoLeaseKey(operationId), JSON.stringify({ restoreId }), { ttl });
    return true;
}

async function releaseUndoLease(operationId, restoreId) {
    const current = await readUndoLease(operationId);
    if (!current || current.restoreId !== restoreId) return;
    const state = await init();
    await state.delete(buildUndoLeaseKey(operationId));
}

async function writeRestoreProgress(restoreId, value, ttl = JOB_CACHE_TTL) {
    const state = await init();
    await state.put(buildRestoreProgressKey(restoreId), encodeStateValue(value), { ttl });
    return value;
}

async function readRestoreProgress(restoreId) {
    const state = await init();
    const result = await state.get(buildRestoreProgressKey(restoreId));
    if (!result?.value) return null;
    return decodeStateValue(result.value);
}

module.exports = {
    UNDO_LEASE_TTL,
    buildUndoLeaseKey,
    buildRestoreProgressKey,
    readUndoLease,
    acquireUndoLease,
    releaseUndoLease,
    writeRestoreProgress,
    readRestoreProgress,
    JOB_TTL,
    JOB_RUNNING_TTL,
    JOB_CACHE_TTL,
    USER_CSV_TTL,
    buildJobKey,
    buildUserCsvKey,
    buildReportKey,
    buildDryRunKey,
    buildResultsKey,
    encodeStateValue,
    decodeStateValue,
    writeJob,
    readJob,
    patchJob,
    writeUserCsv,
    readUserCsv,
    deleteUserCsv,
    writeReport,
    readReport,
    writeDryRun,
    readDryRun,
    writeResults,
    readResults,
    touchJobCache,
};
