const crypto = require('crypto');
const { init: filesInit } = require('@adobe/aio-lib-files');

const UNDO_ROOT = 'private/bulk-edit/undo';
const RESTORE_ID_PATTERN = /^restore-(op-[0-9a-f-]{36})-[0-9a-f-]{36}$/;

class SnapshotWriteError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SnapshotWriteError';
    }
}

function sha256(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

function buildSnapshotId(operationId, fragmentId, originalEtag) {
    return `snap-${sha256(`${operationId}|${fragmentId}|${originalEtag}`).slice(0, 16)}`;
}

function buildRestoreId(operationId) {
    return `restore-${operationId}-${crypto.randomUUID()}`;
}

// The restoreId embeds its operationId so restore records resolve from Files without the job cache.
function parseRestoreId(restoreId) {
    const match = RESTORE_ID_PATTERN.exec(restoreId || '');
    return match ? { operationId: match[1] } : null;
}

function buildUndoPaths(operationId) {
    const root = `${UNDO_ROOT}/${operationId}`;
    return {
        root,
        manifest: `${root}/manifest.json`,
        snapshot: (fragmentId) => `${root}/snapshots/${fragmentId}.json`,
        restore: (restoreId) => `${root}/restores/${restoreId}.json`,
    };
}

// Only what Bulk Replace can change. Tags are kept for reference but never restored.
function pickRestorableContent(fragment) {
    return {
        title: fragment.title ?? '',
        description: fragment.description ?? '',
        fields: (fragment.fields || []).map((field) => ({ name: field.name, values: field.values ?? [] })),
        tags: (fragment.tags || []).map((tag) => (typeof tag === 'string' ? tag : tag.id)),
    };
}

function contentChecksum(content) {
    return sha256(JSON.stringify(content));
}

async function writeJson(path, value) {
    const files = await filesInit();
    await files.write(path, JSON.stringify(value), { contentType: 'application/json' });
}

async function readJson(path) {
    const files = await filesInit();
    const buffer = await files.read(path);
    return JSON.parse(Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer));
}

async function writeSnapshot(operationId, item, fragment, originalEtag) {
    const content = pickRestorableContent(fragment);
    const snapshotId = buildSnapshotId(operationId, item.id, originalEtag);
    const checksum = contentChecksum(content);
    const document = {
        snapshotId,
        operationId,
        fragmentId: item.id,
        path: item.path,
        originalRevision: originalEtag,
        capturedAt: new Date().toISOString(),
        content,
        checksum,
    };
    const path = buildUndoPaths(operationId).snapshot(item.id);
    try {
        await writeJson(path, document);
        const stored = await readJson(path);
        if (stored.checksum !== checksum || contentChecksum(stored.content) !== checksum) {
            throw new SnapshotWriteError(`snapshot read-back mismatch for ${item.id}`);
        }
    } catch (error) {
        if (error instanceof SnapshotWriteError) throw error;
        throw new SnapshotWriteError(`snapshot write failed for ${item.id}: ${error.message}`);
    }
    return { snapshotId };
}

async function readSnapshot(operationId, fragmentId) {
    const document = await readJson(buildUndoPaths(operationId).snapshot(fragmentId));
    if (contentChecksum(document.content) !== document.checksum) {
        throw new SnapshotWriteError(`snapshot checksum mismatch for ${fragmentId}`);
    }
    return document;
}

async function deleteOperationFiles(operationId) {
    const files = await filesInit();
    await files.delete(`${buildUndoPaths(operationId).root}/`);
}

module.exports = {
    UNDO_ROOT,
    SnapshotWriteError,
    buildSnapshotId,
    buildRestoreId,
    parseRestoreId,
    buildUndoPaths,
    pickRestorableContent,
    contentChecksum,
    writeJson,
    readJson,
    writeSnapshot,
    readSnapshot,
    deleteOperationFiles,
};
