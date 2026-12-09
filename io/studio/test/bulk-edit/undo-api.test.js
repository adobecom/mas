const { expect } = require('chai');
const proxyquire = require('proxyquire');
const sinon = require('sinon');
const realSnapshot = require('../../src/bulk-edit/undo-snapshot.js');
const realManifest = require('../../src/bulk-edit/undo-manifest.js');

const OPERATION_ID = 'op-123e4567-e89b-12d3-a456-426614174000';

function buildManifest({ applied = true, withSnapshots = true } = {}) {
    const manifest = realManifest.createManifest({
        operationId: OPERATION_ID,
        jobId: 'job1',
        findJobId: 'find1',
        selectedItems: [
            { id: 'a', path: '/p/a', etag: 'etag-a' },
            { id: 'b', path: '/p/b', etag: 'etag-b' },
        ],
    });
    for (const id of ['a', 'b']) {
        realManifest.recordApplyResult(manifest, {
            id,
            status: 'REPLACED',
            snapshotId: withSnapshots ? `snap-${id}` : undefined,
            postApplyRevision: `post-${id}`,
        });
    }
    return applied ? realManifest.markApplied(manifest) : manifest;
}

function load({ manifest = buildManifest(), allowed = true, etags = { a: 'post-a', b: 'post-b' }, lease = null } = {}) {
    const files = new Map();
    const progress = new Map();
    const invokeAsyncAction = sinon.stub().resolves();
    const deleteOperationFiles = sinon.stub().resolves();
    const mod = proxyquire('../../src/bulk-edit/undo.js', {
        '../../utils.js': {
            errorResponse: (statusCode, message) => ({ error: { statusCode, body: { error: message } } }),
            getBearerToken: () => 'token',
            isAllowed: async () => allowed,
            parseOwBody: (params) => params,
            '@noCallThru': true,
        },
        '../common.js': {
            getFragmentWithEtag: async (endpoint, id) => ({ fragment: {}, etag: etags[id] }),
            invokeAsyncAction,
            buildSiblingActionName: (params, name) => `MerchAtScaleStudio/${name}`,
            processBatchWithConcurrency: async (items, batchSize, processor) => {
                for (const item of items) await processor(item);
            },
            '@noCallThru': true,
        },
        './state.js': {
            readUndoLease: async () => lease,
            acquireUndoLease: async () => true,
            writeRestoreProgress: async (restoreId, value) => progress.set(restoreId, value),
            readRestoreProgress: async (restoreId) => progress.get(restoreId) || null,
            JOB_CACHE_TTL: 1,
            '@noCallThru': true,
        },
        './undo-snapshot.js': {
            ...realSnapshot,
            readJson: async (path) => {
                if (!files.has(path)) throw new Error('not found');
                return files.get(path);
            },
            writeJson: async (path, value) => files.set(path, JSON.parse(JSON.stringify(value))),
            deleteOperationFiles,
        },
        './undo-manifest.js': { ...realManifest, readManifest: async () => manifest },
        '@adobe/aio-sdk': { Core: { Logger: () => ({ info() {}, error() {}, warn() {} }) }, '@noCallThru': true },
    });
    return { mod, files, progress, invokeAsyncAction, deleteOperationFiles, manifest };
}

const get = (query) => ({ __ow_method: 'get', ...query });

describe('bulk-edit/undo: API', () => {
    it('rejects a caller that is not allowed', async () => {
        const { mod } = load({ allowed: false });
        const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID }));
        expect(response.error.statusCode).to.equal(401);
    });

    it('reports availability', async () => {
        const { mod } = load();
        const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID, view: 'availability' }));
        expect(response.statusCode).to.equal(200);
        expect(response.body).to.deep.include({ operationId: OPERATION_ID, available: true, reason: null });
        expect(response.body.counts).to.deep.include({ applied: 2, snapshots: 2, restorable: 2 });
    });

    it('reports each unavailable reason', async () => {
        const cases = [
            ['no_snapshots', { manifest: buildManifest({ withSnapshots: false }) }],
            ['still_applying', { manifest: buildManifest({ applied: false }) }],
            ['restore_in_progress', { lease: { restoreId: 'restore-x' } }],
        ];
        for (const [reason, options] of cases) {
            const { mod } = load(options);
            const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID }));
            expect(response.body.reason, reason).to.equal(reason);
        }
    });

    it('reports an expired operation and deletes its files', async () => {
        const manifest = buildManifest();
        manifest.expiresAt = '2000-01-01T00:00:00.000Z';
        const { mod, deleteOperationFiles } = load({ manifest });
        const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID }));
        expect(response.body.reason).to.equal('expired');
        expect(deleteOperationFiles.calledWith(OPERATION_ID)).to.equal(true);
    });

    it('reports already_restored once every fragment is restored', async () => {
        const manifest = buildManifest();
        for (const id of ['a', 'b']) realManifest.recordRestoreState(manifest, id, { status: 'restored', restoreId: 'r1' });
        const { mod } = load({ manifest });
        const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID }));
        expect(response.body.reason).to.equal('already_restored');
    });

    it('lists exactly the fragments edited since Apply as conflicts', async () => {
        const { mod } = load({ etags: { a: 'edited', b: '"post-b"' } });
        const response = await mod.handleUndoRequest(get({ operationId: OPERATION_ID, view: 'conflicts' }));
        expect(response.body.checked).to.equal(2);
        expect(response.body.conflicts).to.deep.equal([
            { id: 'a', path: '/p/a', postApplyRevision: 'post-a', currentRevision: 'edited' },
        ]);
    });

    it('submits a restore, returns 202 with a restoreId and invokes the worker', async () => {
        const { mod, invokeAsyncAction, files, progress } = load();
        const response = await mod.handleUndoRequest({ __ow_method: 'post', operationId: OPERATION_ID });
        expect(response.statusCode).to.equal(202);
        expect(response.body.reused).to.equal(false);
        const { restoreId } = response.body;
        expect(await mod.readRestoreRecord(restoreId)).to.not.equal(null);
        expect(progress.has(restoreId)).to.equal(true);
        expect(files.size).to.equal(1);
        expect(invokeAsyncAction.firstCall.args[0]).to.equal('MerchAtScaleStudio/bulk-edit-restore-worker');
        expect(invokeAsyncAction.firstCall.args[1]).to.deep.include({ operationId: OPERATION_ID, restoreId });
    });

    it('returns the running restore instead of starting another', async () => {
        const { mod, invokeAsyncAction } = load({ lease: { restoreId: 'restore-running' } });
        const response = await mod.handleUndoRequest({ __ow_method: 'post', operationId: OPERATION_ID });
        expect(response.body).to.deep.equal({ operationId: OPERATION_ID, restoreId: 'restore-running', reused: true });
        expect(invokeAsyncAction.called).to.equal(false);
    });

    it('answers 409 with the reason when undo is unavailable', async () => {
        const { mod, invokeAsyncAction } = load({ manifest: buildManifest({ withSnapshots: false }) });
        const response = await mod.handleUndoRequest({ __ow_method: 'post', operationId: OPERATION_ID });
        expect(response.error.statusCode).to.equal(409);
        expect(response.error.body.reason).to.equal('no_snapshots');
        expect(invokeAsyncAction.called).to.equal(false);
    });

    it('serves progress from state and per-fragment results from Files', async () => {
        const { mod } = load();
        const submit = await mod.handleUndoRequest({ __ow_method: 'post', operationId: OPERATION_ID });
        const { restoreId } = submit.body;

        const progress = await mod.handleUndoRequest(get({ restoreId }));
        expect(progress.body).to.deep.include({ restoreId, status: 'RUNNING', total: 2, done: false });

        const results = await mod.handleUndoRequest(get({ restoreId, view: 'results' }));
        expect(results.body).to.deep.include({ restoreId, operationId: OPERATION_ID, results: [] });
    });

    it('rejects a malformed restoreId', async () => {
        const { mod } = load();
        const response = await mod.handleUndoRequest(get({ restoreId: 'nope' }));
        expect(response.error.statusCode).to.equal(400);
    });
});
