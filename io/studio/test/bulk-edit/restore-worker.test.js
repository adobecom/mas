const fs = require('fs');
const path = require('path');
const { expect } = require('chai');
const proxyquire = require('proxyquire');
const realSnapshot = require('../../src/bulk-edit/undo-snapshot.js');
const realManifest = require('../../src/bulk-edit/undo-manifest.js');
const { createManifest, recordApplyResult, markApplied } = realManifest;

const SNAPSHOT_CONTENT = {
    title: 'T',
    description: 'D',
    fields: [{ name: 'subtitle', values: ['School offer'] }],
    tags: [],
};

function current(id, value = 'Campus offer') {
    return { id, title: 'T', description: 'D', fields: [{ name: 'subtitle', values: [value] }] };
}

function buildManifest() {
    const manifest = createManifest({
        operationId: 'op-1',
        jobId: 'job1',
        findJobId: 'find1',
        selectedItems: [
            { id: 'a', path: '/p/a', etag: 'etag-a' },
            { id: 'b', path: '/p/b', etag: 'etag-b' },
        ],
    });
    for (const id of ['a', 'b']) {
        recordApplyResult(manifest, {
            id,
            status: 'REPLACED',
            snapshotId: `snap-${id}`,
            originalRevision: `etag-${id}`,
            postApplyRevision: `post-${id}`,
        });
    }
    return markApplied(manifest);
}

function load({ manifest = buildManifest(), fragments, patchFails = {} } = {}) {
    const calls = { get: [], patch: [], invokes: [] };
    const record = { restoreId: 'restore-1', operationId: 'op-1', status: 'RUNNING', total: 2, results: [] };
    const stubs = {
        '../common.js': {
            getFragmentWithEtag: async (endpoint, id) => {
                calls.get.push(id);
                return fragments[id];
            },
            invokeAsyncAction: async (action, payload) => calls.invokes.push({ action, payload }),
            buildSiblingActionName: () => 'pkg/bulk-edit-restore-worker',
        },
        './replace-worker.js': {
            createRateLimitGate: () => ({ cooldownUntil: 0 }),
            runGated: async (gate, fn) => fn(),
            patchOrThrow: async (endpoint, id, token, body, etag) => {
                calls.patch.push({ id, body, etag });
                if (patchFails[id]) throw new Error(patchFails[id]);
            },
        },
        './state.js': {
            readUndoLease: async () => ({ restoreId: 'restore-1' }),
            acquireUndoLease: async () => true,
            releaseUndoLease: async () => {},
            writeRestoreProgress: async () => {},
            JOB_CACHE_TTL: 1,
        },
        './undo-snapshot.js': {
            ...realSnapshot,
            readSnapshot: async (op, id) => ({ content: SNAPSHOT_CONTENT, fragmentId: id }),
            writeJson: async () => {},
        },
        './undo-manifest.js': {
            ...realManifest,
            readManifest: async () => manifest,
            writeManifest: async () => {},
        },
        './undo.js': { readRestoreRecord: async () => record },
        '@adobe/aio-sdk': { Core: { Logger: () => ({ info() {}, error() {}, warn() {} }) }, '@noCallThru': true },
    };
    const mod = proxyquire('../../src/bulk-edit/restore-worker.js', stubs);
    return { mod, calls, manifest, record: () => record };
}

const run = (mod, params = {}) => mod.runRestoreWorker('op-1', 'restore-1', { odinEndpoint: 'https://odin', params });

describe('bulk-edit/restore-worker', () => {
    it('writes the stored snapshot values with If-Match on the post-Apply revision', async () => {
        const { mod, calls } = load({
            fragments: { a: { fragment: current('a'), etag: 'post-a' }, b: { fragment: current('b'), etag: 'post-b' } },
        });
        const result = await run(mod);
        expect(result.status).to.equal('DONE');
        expect(calls.patch.map((entry) => entry.etag)).to.deep.equal(['post-a', 'post-b']);
        expect(calls.patch[0].body).to.deep.equal([{ op: 'replace', path: '/fields/0/values', value: ['School offer'] }]);
    });

    it('never reads AEM versions', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../src/bulk-edit/restore-worker.js'), 'utf8');
        expect(source).to.not.include('/versions');
    });

    it('marks a fragment edited after Apply as conflict without patching it', async () => {
        const { mod, calls, manifest } = load({
            fragments: { a: { fragment: current('a'), etag: 'edited' }, b: { fragment: current('b'), etag: 'post-b' } },
        });
        const result = await run(mod);
        expect(result.status).to.equal('PARTIAL');
        expect(result.conflicts).to.equal(1);
        expect(calls.patch.map((entry) => entry.id)).to.deep.equal(['b']);
        expect(manifest.fragments.a.restore.status).to.equal('conflict');
    });

    it('does not rewrite a fragment that already matches the snapshot', async () => {
        const { mod, calls, record } = load({
            fragments: {
                a: { fragment: current('a', 'School offer'), etag: 'whatever' },
                b: { fragment: current('b'), etag: 'post-b' },
            },
        });
        await run(mod);
        expect(calls.patch.map((entry) => entry.id)).to.deep.equal(['b']);
        expect(record().results.find((item) => item.id === 'a')).to.deep.include({ status: 'restored', written: false });
    });

    it('reprocesses only unrestored fragments after a partial failure and never writes twice', async () => {
        const fragments = {
            a: { fragment: current('a'), etag: 'post-a' },
            b: { fragment: current('b'), etag: 'post-b' },
        };
        const { mod, calls, manifest } = load({ fragments, patchFails: { b: 'boom' } });
        const first = await run(mod);
        expect(first.status).to.equal('PARTIAL');
        expect(manifest.fragments.a.restore.status).to.equal('restored');
        expect(manifest.fragments.b.restore.status).to.equal('failed');

        const second = load({ manifest, fragments });
        const result = await run(second.mod);
        expect(result.status).to.equal('DONE');
        expect(second.calls.patch.map((entry) => entry.id)).to.deep.equal(['b']);
        expect(calls.patch.filter((entry) => entry.id === 'a')).to.have.length(1);
    });

    it('self-continues past the soft budget', async () => {
        const { mod, calls } = load({
            fragments: { a: { fragment: current('a'), etag: 'post-a' }, b: { fragment: current('b'), etag: 'post-b' } },
        });
        const result = await run(mod, { batchSize: '1', softBudgetMs: '0' });
        expect(result.continued).to.equal(true);
        expect(calls.invokes[0].payload).to.deep.include({ operationId: 'op-1', restoreId: 'restore-1' });
    });
});
