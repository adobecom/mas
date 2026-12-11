const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');
const common = require('../../src/common.js');
const { planReplacement } = require('../../src/bulk-edit/replace.js');

const ENDPOINT = 'https://odin.example';
const PROJECT_ID = 'project-1';
const ROOT = '/content/dam/mas/sandbox/en_US/';
const logger = { info() {}, warn() {}, error() {} };
const sdk = { Core: { Logger: () => logger }, '@noCallThru': true };

function harness(count = 2, payloadBytes = 0) {
    const blobs = new Map();
    const revisions = new Map();
    const fragments = new Map();
    const calls = [];
    const controls = {};
    const invocations = [];
    let active = 0;
    let maxConcurrency = 0;
    let bytesWritten = 0;
    let blobRevision = 0;
    const clone = (value) => structuredClone(value);
    const response = (value, status = 200, etag) =>
        new Response(status === 204 ? null : JSON.stringify(value), { status, headers: etag ? { etag } : {} });
    fragments.set(PROJECT_ID, {
        id: PROJECT_ID,
        path: `${ROOT}projects/test`,
        model: { path: '/conf/mas/settings/dam/cfm/models/bulk-edit-project' },
        title: 'Project',
        fields: [],
    });
    revisions.set(PROJECT_ID, 1);
    const items = Array.from({ length: count }, (_, index) => {
        const id = `fragment-${index}`;
        fragments.set(id, {
            id,
            path: `${ROOT}${id}`,
            title: 'Original',
            description: 'Original description',
            tags: ['preserve-me'],
            fields: [
                { name: 'subtitle', values: ['School offer'], type: 'text', path: '/fields/0' },
                { name: 'detail', values: ['x'.repeat(payloadBytes)], type: 'text', path: '/fields/1' },
            ],
            modified: { at: new Date().toISOString(), by: 'author' },
        });
        if (payloadBytes) {
            const fragment = fragments.get(id);
            fragment.fields[1].values[0] = '';
            fragment.fields[1].values[0] = 'x'.repeat(payloadBytes - Buffer.byteLength(JSON.stringify(fragment)));
        }
        revisions.set(id, 1);
        return {
            id,
            path: `${ROOT}${id}`,
            locale: 'en_US',
            etag: '"r1"',
            rows: [{ fragment_id: id, field: 'subtitle', find: 'School offer', replace: 'Campus offer' }],
        };
    });

    sinon.replace(global, 'fetch', async (url, options = {}) => {
        const parsed = new URL(url);
        const method = options.method ?? 'GET';
        if (parsed.hostname === 'ims-na1.adobelogin.com') {
            if (parsed.pathname.endsWith('/profile/v1')) return response({ id: controls.userId ?? 'author-1' });
            return response(
                controls.noOrganization ? [] : [{ orgRef: { authSrc: 'AdobeOrg', ident: '3B962FB55F5F922E0A495C88' } }],
            );
        }
        if (parsed.hostname === 'storage.example') {
            const name = decodeURIComponent(parsed.pathname.slice(1));
            const stored = blobs.get(name);
            if (method === 'GET') {
                calls.push({ kind: 'blob-get', name });
                if (controls.hideSnapshots && name.includes('/snapshots/')) return response({}, 404);
                return stored ? response(JSON.parse(stored.body), 200, stored.etag) : response({}, 404);
            }
            if (method === 'DELETE') {
                calls.push({ kind: 'delete', name });
                blobs.delete(name);
                return response(null, 204);
            }
            if (method === 'PUT') {
                if (controls.failSnapshot && name.includes('/snapshots/')) return response({}, 503);
                if (options.headers['If-None-Match'] === '*' && stored) return response({}, 412);
                if (options.headers['If-Match'] && options.headers['If-Match'] !== stored?.etag) return response({}, 412);
                const etag = `"blob-${++blobRevision}"`;
                calls.push({ kind: 'blob-put', name });
                bytesWritten += Buffer.byteLength(options.body);
                blobs.set(name, { body: options.body, etag });
                return response({}, 201, etag);
            }
        }
        if (parsed.origin !== ENDPOINT) throw new Error(`Unexpected test URL: ${parsed.origin}`);
        const id = decodeURIComponent(parsed.pathname.split('/').pop());
        calls.push({
            kind: 'aem',
            id,
            method,
            at: Date.now(),
            token: options.headers.Authorization,
            etag: options.headers['If-Match'],
        });
        if (id !== PROJECT_ID) active++;
        maxConcurrency = Math.max(maxConcurrency, active);
        await new Promise(setImmediate);
        try {
            const rejected = await controls.beforeRequest?.({ id, method, options });
            if (rejected) return rejected;
            if (controls.deniedId === id) return response({}, 403);
            const fragment = fragments.get(id);
            if (!fragment) return response({}, 404);
            if (method === 'GET') {
                const body = clone(fragment);
                if (controls.noModified) delete body.modified;
                return response(body, 200, `"r${revisions.get(id)}"`);
            }
            if (controls.beforeWrite) await controls.beforeWrite({ id, method, fragments, revisions });
            if (options.headers['If-Match'] !== `"r${revisions.get(id)}"`) return response({}, 412);
            if (controls.failWriteId === id) return response({}, 403);
            const payload = JSON.parse(options.body);
            if (method === 'PATCH') {
                for (const patch of payload) {
                    if (patch.path.startsWith('/fields/')) {
                        const index = Number(patch.path.split('/')[2]);
                        fragment.fields[index].values = patch.value;
                    } else fragment[patch.path.slice(1)] = patch.value;
                }
            } else if (method === 'PUT') {
                fragment.title = payload.title;
                fragment.description = payload.description;
                fragment.fields = payload.fields;
            } else throw new Error(`Unexpected AEM method: ${method}`);
            revisions.set(id, revisions.get(id) + 1);
            fragment.modified = { at: new Date().toISOString(), by: 'author' };
            controls.afterWrite?.({ fragment, revisions, id });
            if (controls.denyReadAfterWrite) controls.deniedId = id;
            if (controls.loseWriteResponse) throw new Error('Connection closed after write');
            return response({}, 200, controls.omitWriteEtag ? undefined : `"r${revisions.get(id)}"`);
        } finally {
            if (id !== PROJECT_ID) active--;
        }
    });

    const privateJson = proxyquire('../../src/common/private-json.js', {
        '@adobe/aio-lib-files': {
            init: async () => ({
                generatePresignURL: async (name) => `https://storage.example/${name}?sig=private`,
            }),
            '@noCallThru': true,
        },
    });
    const storage = proxyquire('../../src/bulk-edit/operation-store.js', {
        '../common/private-json.js': privateJson,
    });
    const shared = {
        processBatchWithConcurrency: common.processBatchWithConcurrency,
        parseRetryAfter: common.parseRetryAfter,
        invokeAsyncAction: async (action, params) => {
            if (controls.dispatchError) throw controls.dispatchError;
            invocations.push({ action, params });
        },
        buildSiblingActionName: (params, name) => `pkg/${name}`,
        '@noCallThru': true,
    };
    const client = proxyquire('../../src/bulk-edit/fragment-client.js', {
        './operation-store.js': storage,
        '../common.js': shared,
        'node:timers/promises': { setTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
        '@adobe/aio-sdk': sdk,
    });
    const snapshots = proxyquire('../../src/bulk-edit/operation-snapshots.js', {
        './operation-store.js': storage,
    });
    const operations = proxyquire('../../src/bulk-edit/operations.js', {
        './operation-store.js': storage,
        './fragment-client.js': client,
        './operation-snapshots.js': snapshots,
        '../../utils.js': { isAllowed: async () => !controls.invalidToken, '@noCallThru': true },
        '../common.js': shared,
    });
    const worker = proxyquire('../../src/bulk-edit/operation-worker.js', {
        './operations.js': operations,
        './operation-store.js': storage,
        './fragment-client.js': client,
        './operation-snapshots.js': snapshots,
        '../common.js': shared,
        '@adobe/aio-sdk': sdk,
    });
    const api = proxyquire('../../src/bulk-edit/undo.js', {
        './operations.js': operations,
        '@adobe/aio-sdk': sdk,
    });
    const cleanupAction = proxyquire('../../src/bulk-edit/undo-cleanup.js', {
        './operation-store.js': storage,
        './operations.js': operations,
        '@adobe/aio-sdk': sdk,
    });
    const params = {
        odinEndpoint: ENDPOINT,
        allowedClientId: 'mas-studio',
        projectId: PROJECT_ID,
        requestId: 'request-1',
        findJobId: 'find-1',
    };
    const store = storage.operationStore(ENDPOINT);
    let operationId;
    async function apply() {
        const result = await operations.createApply(params, 'token-not-for-storage', items, false);
        operationId = result.body.operationId;
        return result;
    }
    async function run(mode = 'apply') {
        return worker.run({ ...params, operationId, authToken: controls.token ?? 'token-not-for-storage', mode });
    }
    async function context() {
        return operations.contextFor(params, 'token-not-for-storage');
    }
    async function read(options) {
        return storage.readOperation(store, operationId, options);
    }
    async function action(actionName, extras = {}) {
        return operations.execute(
            { ...params, operationId, action: actionName, ...extras },
            controls.token ?? 'token-not-for-storage',
        );
    }
    return {
        fragments,
        revisions,
        blobs,
        calls,
        controls,
        items,
        params,
        operations,
        worker,
        snapshots,
        api,
        cleanupAction,
        storage,
        store,
        invocations,
        apply,
        run,
        context,
        read,
        action,
        metrics: () => ({
            maxConcurrency,
            bytesWritten,
            storageBytes: [...blobs.values()].reduce((sum, item) => sum + Buffer.byteLength(item.body), 0),
        }),
    };
}

async function rejectsStatus(promise, statusCode) {
    try {
        await promise;
        expect.fail('Expected request to fail');
    } catch (error) {
        expect(error.statusCode, error.message).to.equal(statusCode);
    }
}

describe('bulk-edit durable snapshot Apply and Undo', function () {
    this.timeout(15000);
    afterEach(() => sinon.restore());

    it('captures before writing, restores versionless content, and never stores credentials or restores twice', async () => {
        const h = harness();
        const before = structuredClone(h.fragments.get('fragment-0'));
        const submitted = await h.apply();
        expect(submitted.statusCode).to.equal(202);
        expect(h.calls.some(({ kind, method }) => kind === 'aem' && method === 'PATCH')).to.equal(false);
        await h.run();
        const op = await h.read();
        expect(op.status).to.equal('APPLIED');
        expect(op.targets.every(({ snapshotAvailable }) => snapshotAvailable)).to.equal(true);
        expect(Date.parse(op.expiresAt) - Date.parse(op.applyFinishedAt)).to.equal(30 * 24 * 60 * 60 * 1000);
        const firstWrite = h.calls.findIndex(({ method }) => method === 'PATCH');
        const firstSnapshot = h.calls.findIndex(({ kind, name }) => kind === 'blob-put' && name.includes('/snapshots/'));
        expect(firstSnapshot).to.be.lessThan(firstWrite);
        const inspected = await h.action('inspect');
        await h.action('undo', { inspectionId: inspected.body.inspectionId });
        await h.run('undo');
        expect((await h.read()).status).to.equal('RESTORED');
        expect(h.operations.content(h.fragments.get('fragment-0'))).to.deep.equal(h.operations.content(before));
        expect(h.fragments.get('fragment-0').tags).to.deep.equal(['preserve-me']);
        const writes = h.calls.filter(({ method }) => method === 'PUT').length;
        await h.run('undo');
        expect(h.calls.filter(({ method }) => method === 'PUT')).to.have.length(writes);
        for (const blob of h.blobs.values()) {
            expect(blob.body).not.to.include('token-not-for-storage');
            expect(blob.body).not.to.include('sig=private');
        }
    });

    it('does not mutate when snapshot storage fails or the Apply revision is stale; leaves other targets recoverable', async () => {
        const h = harness();
        h.controls.failSnapshot = true;
        h.revisions.set('fragment-1', 2);
        await h.apply();
        await h.run();
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(0);
        const op = await h.read();
        expect(op.targets.map(({ applyStatus }) => applyStatus)).to.deep.equal(['FAILED', 'CONFLICT']);
        expect(op.targets.every(({ snapshotAvailable }) => !snapshotAvailable)).to.equal(true);
        h.controls.failSnapshot = false;
        h.revisions.set('fragment-1', 1);
        await h.action('resume');
        await h.run();
        expect((await h.read()).status).to.equal('APPLIED');
    });

    it('skips unchanged fragments and never restores outside confirmed modified scope', async () => {
        const h = harness(3);
        h.fragments.get('fragment-1').fields[0].values = ['Unchanged'];
        h.controls.failWriteId = 'fragment-2';
        await h.apply();
        await h.run();
        expect((await h.read()).targets.map(({ applyStatus }) => applyStatus)).to.deep.equal(['APPLIED', 'SKIPPED', 'FAILED']);
        const inspection = await h.action('inspect');
        expect(inspection.body.targets.map(({ id }) => id)).to.deep.equal(['fragment-0']);
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        await h.run('undo');
        expect(h.calls.filter(({ method }) => method === 'PUT').map(({ id }) => id)).to.deep.equal(['fragment-0']);
        expect((await h.read()).status).to.equal('RESTORED');
    });

    it('uses conditional writes for Apply and binds Undo acknowledgement to inspected revisions', async () => {
        const h = harness(1);
        await h.apply();
        h.controls.beforeWrite = ({ revisions }) => revisions.set('fragment-0', 2);
        await h.run();
        expect((await h.read()).targets[0].applyStatus).to.equal('CONFLICT');
        expect(h.fragments.get('fragment-0').fields[0].values).to.deep.equal(['School offer']);
        delete h.controls.beforeWrite;
        h.revisions.set('fragment-0', 1);
        await h.action('resume');
        await h.run();
        h.revisions.set('fragment-0', 3);
        h.fragments.get('fragment-0').title = 'Later edit';
        const inspection = await h.action('inspect');
        expect(inspection.body.targets[0].changed).to.equal(true);
        await rejectsStatus(h.action('undo', { inspectionId: inspection.body.inspectionId }), 409);
        await h.action('undo', { inspectionId: inspection.body.inspectionId, acknowledgeChanges: true });
        h.revisions.set('fragment-0', 4);
        await h.run('undo');
        expect((await h.read()).status).to.equal('UNDO_PARTIAL');
        expect(h.fragments.get('fragment-0').title).to.equal('Later edit');
        const retry = await h.action('inspect');
        await h.action('undo', { inspectionId: retry.body.inspectionId, acknowledgeChanges: true });
        await h.run('undo');
        expect((await h.read()).status).to.equal('RESTORED');
    });

    it('keeps lost write responses UNKNOWN until explicit revision-bound reconciliation', async () => {
        const h = harness(1);
        await h.apply();
        h.controls.loseWriteResponse = true;
        await h.run();
        const original = [...h.blobs.entries()].find(([name]) => name.includes('/snapshots/'))[1].body;
        expect((await h.read()).targets[0].applyStatus).to.equal('UNKNOWN');
        delete h.controls.loseWriteResponse;
        await h.action('resume');
        await h.run();
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(1);
        expect((await h.read()).targets[0].applyStatus).to.equal('UNKNOWN');
        await rejectsStatus(
            h.action('reconcile', { fragmentId: 'fragment-0', expectedEtag: '"r1"', acknowledgeResult: true }),
            409,
        );
        await h.action('reconcile', { fragmentId: 'fragment-0', expectedEtag: '"r2"', acknowledgeResult: true });
        await h.action('resume');
        await h.run();
        expect((await h.read()).status).to.equal('APPLIED');
        expect([...h.blobs.entries()].find(([name]) => name.includes('/snapshots/'))[1].body).to.equal(original);
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        h.controls.loseWriteResponse = true;
        await h.run('undo');
        expect((await h.read()).targets[0].restoreStatus).to.equal('UNKNOWN');
        delete h.controls.loseWriteResponse;
        await h.action('resume');
        await h.run('undo');
        expect(h.calls.filter(({ method }) => method === 'PUT')).to.have.length(1);
        await h.action('reconcile', { fragmentId: 'fragment-0', expectedEtag: '"r3"', acknowledgeResult: true });
        await h.action('resume');
        await h.run('undo');
        expect((await h.read()).status).to.equal('RESTORED');
    });

    it('makes duplicate submissions and worker invocations safe and preserves the first baseline', async () => {
        const h = harness(6);
        const [first, second] = await Promise.all([h.apply(), h.apply()]);
        expect(first.body.operationId).to.equal(second.body.operationId);
        await Promise.all([h.run(), h.run()]);
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(6);
        expect(h.metrics().maxConcurrency).to.be.at.most(5);
        h.items[0].rows[0].replace = 'Different';
        await rejectsStatus(h.apply(), 409);
    });

    it('recovers interruption after capture and before coordinator completion without replacing the original baseline', async () => {
        const h = harness(1);
        await h.apply();
        const context = await h.context();
        let operation = await h.read();
        const current = await h.operations.readTarget(context, h.items[0]);
        const snapshot = await h.snapshots.capture(
            context,
            operation,
            operation.targets[0],
            current,
            planReplacement(current.fragment, operation.targets[0]),
        );
        expect(snapshot.before.fields[0].values).to.deep.equal(['School offer']);
        await h.store.update(h.storage.targetName(operation.id, operation.targets[0].id), {}, (value) => {
            value.applyStatus = 'WRITING';
            return true;
        });
        await h.run();
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(1);
        operation = await h.read();
        await h.storage.setOperationGate(h.store, operation.id, 'APPLY');
        await h.run();
        expect((await h.storage.operationGate(h.store, operation.id)).phase).to.equal('READY');
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(1);
    });

    it('rejects new Undo after expiry and does not trust request-supplied runtime hosts', async () => {
        const h = harness(1);
        h.params.__ow_api_host = 'https://untrusted.example';
        h.params.__ow_action_name = '/untrusted/action';
        await h.apply();
        expect(h.invocations[0].action).to.equal('pkg/bulk-edit-operation-worker');
        await h.run();
        const operation = await h.read();
        await h.storage.updateOperation(h.store, operation.id, (value) => {
            value.expiresAt = '2000-01-01T00:00:00.000Z';
            return true;
        });
        expect((await h.action('status')).body.undoUnavailableReason).to.equal('expired');
        await rejectsStatus(h.action('inspect'), 410);
    });

    it('lets another authorized author restore using their own token and records both authors', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        h.controls.userId = 'other-author';
        h.controls.token = 'other-author-token';
        expect((await h.action('status')).body.createdBy).to.equal('author-1');
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        await h.run('undo');
        const status = (await h.action('status')).body;
        expect(status.status).to.equal('RESTORED');
        expect(status.undoRequestedBy).to.equal('other-author');
        expect(status.items[0]).to.include({ appliedBy: 'author-1', restoredBy: 'other-author' });
        expect(h.calls.find(({ method }) => method === 'PUT').token).to.equal('Bearer other-author-token');
        expect([...h.blobs.values()].some(({ body }) => body.includes('other-author-token'))).to.equal(false);
    });

    it('exposes unavailable metadata and enforces current organization, project and target access', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        h.controls.userId = 'other-author';
        h.controls.deniedId = PROJECT_ID;
        await rejectsStatus(h.action('status'), 403);
        await rejectsStatus(h.action('inspect'), 403);
        delete h.controls.deniedId;
        h.controls.noOrganization = true;
        await rejectsStatus(h.action('status'), 403);
        h.controls.noOrganization = false;
        h.controls.deniedId = 'fragment-0';
        await rejectsStatus(h.action('status'), 403);
        await rejectsStatus(h.action('inspect'), 403);
        delete h.controls.deniedId;
        h.controls.noModified = true;
        const missing = await h.action('inspect');
        expect(missing.body.targets[0].metadataUnavailable).to.equal(true);
        await rejectsStatus(h.action('undo', { inspectionId: missing.body.inspectionId }), 409);
        h.fragments.get('fragment-0').path = `${ROOT}moved`;
        const moved = await h.action('inspect');
        expect(moved.body.targets[0].unavailable).to.equal(true);
        h.fragments.delete('fragment-0');
        expect((await h.action('inspect')).body.targets[0].statusCode).to.equal(404);
    });

    it('retains snapshots for 30 days after Apply finishes without extending expiry on polling', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['Date'] });
        const day = 24 * 60 * 60 * 1000;
        const h = harness(1);
        await h.apply();
        clock.tick(2 * day);
        await h.run();
        const expiresAt = new Date(Date.now() + 30 * day).toISOString();
        expect((await h.read()).expiresAt).to.equal(expiresAt);
        clock.tick(29 * day);
        expect((await h.action('status')).body.undoAvailable).to.equal(true);
        expect((await h.read()).expiresAt).to.equal(expiresAt);
        await rejectsStatus(h.action('cleanup'), 409);
        clock.tick(day);
        expect((await h.action('status')).body.undoUnavailableReason).to.equal('expired');
        await rejectsStatus(h.action('inspect'), 410);
    });

    it('expires snapshots explicitly, blocks premature cleanup, and pins unfinished Undo snapshots', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        await rejectsStatus(h.action('cleanup'), 409);
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        const op = await h.read();
        await h.storage.updateOperation(h.store, op.id, (value) => {
            value.expiresAt = '2000-01-01T00:00:00.000Z';
            return true;
        });
        await rejectsStatus(h.action('cleanup'), 409);
        await h.run('undo');
        await h.action('cleanup');
        expect([...h.blobs.keys()].some((name) => name.includes('/snapshots/'))).to.equal(false);
        expect((await h.read()).status).to.equal('EXPIRED');
    });

    it('atomically excludes publication from Apply and Undo, and disables Undo before a publish request', async () => {
        const h = harness(1);
        await h.apply();
        await rejectsStatus(h.storage.beginPublication(ENDPOINT, [h.items[0].path]), 409);
        await h.run();
        await rejectsStatus(h.storage.beginPublication(ENDPOINT, ['/unrelated'], { includeReferences: true }), 409);
        const inspection = await h.action('inspect');
        const publication = await h.storage.beginPublication(ENDPOINT, [h.items[0].path]);
        await rejectsStatus(h.action('undo', { inspectionId: inspection.body.inspectionId }), 409);
        expect((await h.action('status')).body.undoUnavailableReason).to.equal('publication_started');
        await h.storage.endPublication(publication);
        await rejectsStatus(h.action('inspect'), 409);
    });

    it('blocks publication and preserves completed targets across a partial Undo retry', async () => {
        const h = harness(2);
        await h.apply();
        await h.run();
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        h.controls.failWriteId = 'fragment-1';
        await h.run('undo');
        expect((await h.read()).status).to.equal('UNDO_PARTIAL');
        await rejectsStatus(
            h.storage.beginPublication(
                ENDPOINT,
                h.items.map(({ path }) => path),
            ),
            409,
        );
        delete h.controls.failWriteId;
        const retry = await h.action('inspect');
        expect(retry.body.targets).to.have.length(1);
        await h.action('undo', { inspectionId: retry.body.inspectionId });
        await h.run('undo');
        expect(h.calls.filter(({ id, method }) => id === 'fragment-0' && method === 'PUT')).to.have.length(1);
        expect((await h.read()).status).to.equal('RESTORED');
    });
});

describe('bulk-edit reusable mutation and snapshot storage', () => {
    afterEach(() => sinon.restore());

    it('captures a compact immutable snapshot within the storage request budget', async () => {
        const h = harness(1, 100000);
        await h.apply();
        await h.run();
        const [name, blob] = [...h.blobs.entries()].find(([key]) => key.includes('/snapshots/'));
        const original = blob.body;
        const snapshot = JSON.parse(original);
        expect(snapshot.version).to.equal(2);
        expect(snapshot).not.to.have.property('after');
        expect(snapshot.expectedAfterHash).to.equal(h.snapshots.contentDigest(h.fragments.get('fragment-0')));
        expect(Buffer.byteLength(original)).to.be.lessThan(110000);
        expect(h.calls.filter((call) => call.kind === 'blob-get' && call.name === name)).to.have.length(2);
        const operation = await h.read();
        const context = await h.context();
        const current = await h.operations.readTarget(context, h.items[0]);
        const competing = planReplacement(current.fragment, {
            rows: [{ field: 'subtitle', find: 'Campus offer', replace: 'Another offer' }],
        });
        const confirmed = await h.snapshots.capture(context, operation, operation.targets[0], current, competing);
        expect(confirmed.originalEtag).to.equal('"r1"');
        expect(h.blobs.get(name).body).to.equal(original);
    });

    it('does not hydrate target progress for manifest-only reads or worker preflight', async () => {
        const h = harness(2);
        await h.apply();
        await h.run();
        const start = h.calls.length;
        const manifest = await h.read({ includeTargets: false });
        expect(manifest.status).to.equal('APPLIED');
        expect(h.calls.slice(start).filter(({ name }) => name?.includes('/targets/'))).to.have.length(0);
        const status = (await h.action('status')).body;
        expect(status.items.every(({ applyStatus }) => applyStatus === 'APPLIED')).to.equal(true);
        const preflight = h.calls.length;
        await h.run();
        expect(h.calls.slice(preflight).filter(({ name }) => name?.includes('/targets/'))).to.have.length(0);
    });

    it('executes a non-CSV content planner through the same revision-safe executor and Undo', async () => {
        const h = harness(1);
        delete h.items[0].rows;
        await h.apply();
        const pending = await h.read();
        const { operation, workerId } = await h.storage.claimWorker(h.store, pending.id, 'apply');
        const context = await h.context();
        context.workerId = workerId;
        context.writeDeadline = operation.worker.until - 30000;
        const planner = (fragment) => ({
            changed: true,
            patches: [{ op: 'replace', path: '/title', value: 'Bulk title update' }],
            after: { ...fragment, title: 'Bulk title update' },
        });
        await h.worker.processTarget(context, operation, workerId, operation.targets[0], planner);
        await h.worker.finish(context, operation.id, workerId);
        expect((await h.read()).status).to.equal('APPLIED');
        expect(h.fragments.get('fragment-0').title).to.equal('Bulk title update');
        expect(h.fragments.get('fragment-0').fields[0].values).to.deep.equal(['School offer']);
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        await h.run('undo');
        expect((await h.read()).status).to.equal('RESTORED');
        expect(h.fragments.get('fragment-0').title).to.equal('Original');
    });

    it('resumes unversioned snapshots and reconciles Apply and Undo without rewriting the legacy baseline', async () => {
        const h = harness(1);
        await h.apply();
        const operation = await h.read();
        const target = operation.targets[0];
        const context = await h.context();
        const current = await h.operations.readTarget(context, target);
        const plan = planReplacement(current.fragment, target);
        await h.snapshots.capture(context, operation, target, current, plan);
        const blob = [...h.blobs.entries()].find(([name]) => name.includes('/snapshots/'))[1];
        const legacy = JSON.parse(blob.body);
        delete legacy.version;
        delete legacy.expectedAfterHash;
        legacy.after = h.snapshots.content(plan.after);
        legacy.hash = h.storage.digest([legacy.originalEtag, legacy.before, legacy.after, legacy.patches]);
        blob.body = JSON.stringify(legacy);
        const original = blob.body;
        h.controls.loseWriteResponse = true;
        await h.run();
        expect((await h.read()).targets[0].applyStatus).to.equal('UNKNOWN');
        delete h.controls.loseWriteResponse;
        await rejectsStatus(h.action('reconcile', { fragmentId: target.id, expectedEtag: '"r2"' }), 409);
        await h.action('reconcile', { fragmentId: target.id, expectedEtag: '"r2"', acknowledgeResult: true });
        await h.action('resume');
        await h.run();
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        h.controls.loseWriteResponse = true;
        await h.run('undo');
        expect((await h.read()).targets[0].restoreStatus).to.equal('UNKNOWN');
        delete h.controls.loseWriteResponse;
        await h.action('reconcile', { fragmentId: target.id, expectedEtag: '"r3"', acknowledgeResult: true });
        await h.action('resume');
        await h.run('undo');
        expect((await h.read()).status).to.equal('RESTORED');
        expect(blob.body).to.equal(original);
        expect(h.fragments.get(target.id).fields[0].values).to.deep.equal(['School offer']);
    });

    for (const corruption of ['baseline', 'digest', 'version', 'legacy']) {
        it(`rejects reconciliation with a corrupt or unsupported ${corruption} snapshot`, async () => {
            const h = harness(1);
            await h.apply();
            h.controls.loseWriteResponse = true;
            await h.run();
            delete h.controls.loseWriteResponse;
            const blob = [...h.blobs.entries()].find(([name]) => name.includes('/snapshots/'))[1];
            const snapshot = JSON.parse(blob.body);
            if (corruption === 'baseline') snapshot.before.title = 'Corrupt baseline';
            if (corruption === 'digest') snapshot.expectedAfterHash = '0'.repeat(64);
            if (corruption === 'version') snapshot.version = 3;
            if (corruption === 'legacy') {
                delete snapshot.version;
                snapshot.after = h.snapshots.content(h.fragments.get('fragment-0'));
                snapshot.hash = h.storage.digest([snapshot.originalEtag, snapshot.before, snapshot.after, snapshot.patches]);
                snapshot.before.title = 'Corrupt legacy baseline';
            }
            blob.body = JSON.stringify(snapshot);
            await rejectsStatus(
                h.action('reconcile', { fragmentId: 'fragment-0', expectedEtag: '"r2"', acknowledgeResult: true }),
                503,
            );
            expect((await h.read()).targets[0].applyStatus).to.equal('UNKNOWN');
            expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(1);
        });
    }

    for (const changedAfterWrite of [false, true]) {
        it(`confirms an Apply without a response ETag against its intended digest (later edit: ${changedAfterWrite})`, async () => {
            const h = harness(1);
            await h.apply();
            h.controls.omitWriteEtag = true;
            if (changedAfterWrite) {
                h.controls.afterWrite = ({ fragment, revisions, id }) => {
                    fragment.title = 'Another author edited after Apply';
                    revisions.set(id, revisions.get(id) + 1);
                };
            }
            await h.run();
            expect((await h.read()).targets[0].applyStatus).to.equal(changedAfterWrite ? 'UNKNOWN' : 'APPLIED');
            if (changedAfterWrite) {
                await rejectsStatus(
                    h.action('reconcile', { fragmentId: 'fragment-0', expectedEtag: '"r3"', acknowledgeResult: true }),
                    409,
                );
            }
            expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(1);
        });
    }

    it('does not write AEM content until conditional snapshot creation is confirmed by read-back', async () => {
        const h = harness(1);
        await h.apply();
        h.controls.hideSnapshots = true;
        await h.run();
        expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(0);
        expect((await h.read()).targets[0].applyStatus).to.equal('FAILED');
        h.controls.hideSnapshots = false;
        await h.action('resume');
        await h.run();
        expect((await h.read()).status).to.equal('APPLIED');
        expect(h.calls.filter(({ kind, name }) => kind === 'blob-put' && name.includes('/snapshots/'))).to.have.length(1);
    });
});

describe('bulk-edit Undo request throttling and continuation', () => {
    afterEach(() => sinon.restore());

    it('paces concurrent AEM reads and writes by request rather than fragment', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'] });
        const h = harness(3);
        h.params.rpsLimit = '2';
        const context = await h.context();
        const started = Date.now();
        const requests = Promise.all([
            h.operations.readTarget(context, h.items[0]),
            h.operations.aem(context, 'fragment-1', {
                method: 'PATCH',
                headers: { 'If-Match': '"r1"' },
                body: JSON.stringify([{ op: 'replace', path: '/title', value: 'Updated' }]),
            }),
            h.operations.readTarget(context, h.items[2]),
        ]);
        await clock.runAllAsync();
        await requests;
        expect(h.calls.filter(({ kind }) => kind === 'aem').map(({ at }) => at - started)).to.deep.equal([0, 500, 1000]);
        expect(h.fragments.get('fragment-1').title).to.equal('Updated');
    });

    it('retries a rejected Apply write after Retry-After with the same revision and snapshot', async () => {
        const h = harness(1);
        await h.apply();
        const clock = sinon.useFakeTimers({
            now: Date.now(),
            toFake: ['Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'],
        });
        sinon.stub(Math, 'random').returns(0);
        h.params.rpsLimit = '2';
        let attempts = 0;
        h.controls.beforeRequest = ({ method }) => {
            if (method === 'PATCH' && attempts++ === 0) {
                return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
            }
        };
        const pending = h.run();
        await clock.runAllAsync();
        await pending;
        const writes = h.calls.filter(({ method }) => method === 'PATCH');
        expect(writes).to.have.length(2);
        expect(writes[1].at - writes[0].at).to.be.at.least(2000);
        expect(writes.map(({ etag }) => etag)).to.deep.equal(['"r1"', '"r1"']);
        expect(h.revisions.get('fragment-0')).to.equal(2);
        expect((await h.read()).status).to.equal('APPLIED');
        expect(h.calls.filter(({ kind, name }) => kind === 'blob-put' && name.includes('/snapshots/'))).to.have.length(1);
    });

    for (const retryAfter of [null, '-1']) {
        it(`shares the fallback cooldown without a burst when Retry-After is ${retryAfter ?? 'missing'}`, async () => {
            const clock = sinon.useFakeTimers({
                toFake: ['Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'],
            });
            sinon.stub(Math, 'random').returns(0);
            const h = harness(2);
            h.params.rpsLimit = '2';
            const context = await h.context();
            context.writeDeadline = Date.now() + h.storage.WORKER_LEASE_MS;
            let attempts = 0;
            h.controls.beforeRequest = () => {
                if (attempts++ === 0) {
                    return new Response(null, { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} });
                }
            };
            const started = Date.now();
            const pending = Promise.all(h.items.map((item) => h.operations.readTarget(context, item)));
            await clock.runAllAsync();
            await pending;
            const starts = h.calls.filter(({ kind }) => kind === 'aem').map(({ at }) => at - started);
            expect(starts).to.deep.equal([0, 65000, 65500]);
        });
    }

    it('bounds 429 retries and stops before a cooldown would outlive the worker lease', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'] });
        sinon.stub(Math, 'random').returns(0);
        const h = harness(1);
        const context = await h.context();
        context.writeDeadline = Date.now() + h.storage.WORKER_LEASE_MS;
        h.controls.beforeRequest = () => new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
        const exhausted = rejectsStatus(h.operations.readTarget(context, h.items[0]), 429);
        await clock.runAllAsync();
        await exhausted;
        expect(h.calls.filter(({ kind }) => kind === 'aem')).to.have.length(3);
        context.writeDeadline = Date.now() + 20000;
        h.controls.beforeRequest = () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
        const fenced = rejectsStatus(h.operations.readTarget(context, h.items[0]), 409);
        await clock.runAllAsync();
        await fenced;
        expect(h.calls.filter(({ kind }) => kind === 'aem')).to.have.length(4);
    });

    for (const mode of ['apply', 'undo']) {
        it(`preserves the dispatch error and lets another author resume a queued ${mode} continuation`, async () => {
            const clock = sinon.useFakeTimers({ toFake: ['Date'] });
            const h = harness(6);
            await h.apply();
            if (mode === 'undo') {
                await h.run();
                const inspection = await h.action('inspect');
                await h.action('undo', { inspectionId: inspection.body.inspectionId });
            }
            h.controls.beforeWrite = ({ id }) => {
                if (id === 'fragment-0') clock.tick(26 * 60 * 1000);
            };
            h.controls.dispatchError = new Error('Continuation dispatcher unavailable');
            try {
                await h.run(mode);
                expect.fail('Expected continuation dispatch to fail');
            } catch (error) {
                expect(error.message).to.equal('Continuation dispatcher unavailable');
            }
            const operation = await h.read();
            expect(operation.worker).to.equal(null);
            expect(operation.status).to.equal(mode === 'undo' ? 'UNDO_QUEUED' : 'APPLY_QUEUED');
            expect(operation.error).to.equal('Continuation dispatcher unavailable');
            delete h.controls.dispatchError;
            delete h.controls.beforeWrite;
            h.controls.userId = 'other-author';
            await h.action('resume');
            await h.run(mode);
            expect((await h.read()).status).to.equal(mode === 'undo' ? 'RESTORED' : 'APPLIED');
            const method = mode === 'undo' ? 'PUT' : 'PATCH';
            expect(h.calls.filter((call) => call.method === method)).to.have.length(6);
        });
    }
});

describe('bulk-edit Undo confirmation failures', () => {
    afterEach(() => sinon.restore());

    it('does not classify a successful restore as a safe failure when its confirmation read loses access', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        const inspection = await h.action('inspect');
        await h.action('undo', { inspectionId: inspection.body.inspectionId });
        h.controls.denyReadAfterWrite = true;
        await h.run('undo');
        expect((await h.read()).targets[0].restoreStatus).to.equal('UNKNOWN');
        expect((await h.read()).status).to.equal('UNDO_PARTIAL');
    });
});

describe('bulk-edit Undo API and retention action', () => {
    afterEach(() => sinon.restore());

    it('serves private status, rejects GET mutations, and ignores body-supplied backend configuration', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        const operation = await h.read();
        const params = {
            ...h.params,
            operationId: operation.id,
            __ow_method: 'get',
            __ow_headers: { authorization: 'Bearer token-not-for-storage' },
        };
        const result = await h.api.main(params);
        expect(result.statusCode).to.equal(200);
        expect(result.headers['Cache-Control']).to.equal('no-store');
        expect(result.body.applied).to.equal(1);
        expect(JSON.stringify(result.body)).not.to.include('School offer');
        const rejected = await h.api.main({ ...params, action: 'cleanup' });
        expect(rejected.error.statusCode).to.equal(405);
        const inspection = await h.api.main({
            ...params,
            __ow_method: 'post',
            __ow_body: { action: 'inspect', odinEndpoint: 'https://untrusted.example', allowedClientId: 'untrusted' },
        });
        expect(inspection.statusCode).to.equal(200);
        expect(inspection.body.inspectionId).to.be.a('string');
    });

    it('runs expired snapshot cleanup privately and retains status summaries', async () => {
        const h = harness(1);
        await h.apply();
        await h.run();
        const operation = await h.read();
        await h.storage.updateOperation(h.store, operation.id, (value) => {
            value.expiresAt = '2000-01-01T00:00:00.000Z';
            return true;
        });
        const result = await h.cleanupAction.main(h.params);
        expect(result).to.deep.equal({ statusCode: 200, body: { deleted: 1, failures: [] } });
        expect((await h.read()).status).to.equal('EXPIRED');
        expect([...h.blobs.keys()].some((name) => name.includes('/snapshots/'))).to.equal(false);
    });
});

describe('bulk-edit Undo synthetic scale validation', function () {
    this.timeout(180000);
    afterEach(() => sinon.restore());
    for (const count of [100, 1000]) {
        for (const bytes of [10000, 100000]) {
            (process.env.MAS_UNDO_BENCHMARK === '1' ? it : it.skip)(`${count} fragments at ${bytes} bytes`, async () => {
                const h = harness(count, bytes);
                for (const { id } of h.items) expect(Buffer.byteLength(JSON.stringify(h.fragments.get(id)))).to.equal(bytes);
                const started = performance.now();
                await h.apply();
                await h.run();
                const appliedMs = performance.now() - started;
                await h.run();
                expect(h.calls.filter(({ method }) => method === 'PATCH')).to.have.length(count);
                const inspected = await h.action('inspect');
                await h.action('undo', { inspectionId: inspected.body.inspectionId });
                h.controls.failWriteId = 'fragment-0';
                await h.run('undo');
                expect((await h.read()).status).to.equal('UNDO_PARTIAL');
                delete h.controls.failWriteId;
                const retry = await h.action('inspect');
                expect(retry.body.targets).to.have.length(1);
                await h.action('undo', { inspectionId: retry.body.inspectionId });
                await h.run('undo');
                expect((await h.read()).status).to.equal('RESTORED');
                expect(h.metrics().maxConcurrency).to.be.at.most(5);
                console.log(
                    JSON.stringify({
                        count,
                        payloadBytes: bytes,
                        appliedMs,
                        totalMs: performance.now() - started,
                        ...h.metrics(),
                    }),
                );
            });
        }
    }
});
