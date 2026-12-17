const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire').noCallThru();
const { isTrustedOdinEndpoint } = require('../../utils.js');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { authorizeWrite } = require('../../src/history/components/promotion.js');

const PROJECT = '11111111-1111-4111-8111-111111111111';
const VARIATION = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const projectPath = '/content/dam/mas/promotions/test-project';
const variationPath = '/content/dam/mas/acom/en_US/promotions/verified-promotion/card';
const makeProject = () => ({
    id: PROJECT,
    path: projectPath,
    model: { path: '/conf/mas/settings/dam/cfm/models/promotion' },
    title: 'Project',
    description: '',
    tags: [{ id: 'mas:promotion/verified-promotion' }],
    fields: [{ name: 'fragments', type: 'content-fragment', multiple: true, values: [variationPath] }],
});
const makeVariation = () => ({
    id: VARIATION,
    path: variationPath,
    title: 'Card',
    description: '',
    tags: [],
    fields: [
        { name: 'headline', values: ['Old'] },
        { name: 'body', values: ['Unrelated'] },
    ],
});

describe('Promotion project versions', () => {
    let execute;
    let fetchStub;
    let state;
    let stored;
    let fragments;
    let versions;
    let roles;
    let cachedMembers;
    let profile;
    let allowed;
    let originalFetch;
    let numberingFiles;
    let files;
    let logger;
    const params = (extra = {}) => ({
        __ow_method: 'post',
        __ow_headers: { authorization: 'Bearer test-token' },
        odinEndpoint: 'https://author-p22655-test.adobeaemcloud.com',
        scopeType: 'promotion',
        rootId: PROJECT,
        targetId: PROJECT,
        requestId: 'request-one',
        ...extra,
    });
    const response = (body, status = 200, etag = '"one"', headers = {}) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name) => headers[name.toLowerCase()] ?? (name.toLowerCase() === 'etag' ? etag : null) },
        json: async () => structuredClone(body),
    });
    const call = (operation, extra = {}) => execute(operation, params(extra));
    const remember = (id = PROJECT) => {
        const versionId = `version-${versions.size + 1}`;
        versions.set(`${id}:${versionId}`, structuredClone(fragments.get(id)));
        return versionId;
    };
    const save = async (id = PROJECT, modify = (fragment) => (fragment.title = 'Saved'), extra = {}) => {
        await call('record', { phase: 'prepare', targetId: id, ...extra, completionEtag: undefined });
        modify(fragments.get(id));
        return call('record', { targetId: id, ...extra });
    };
    const undo = (event, fields = ['@title'], extra = {}) =>
        call('restore', {
            requestId: 'restore-one',
            eventId: event.id,
            selections: [{ fragmentId: event.targetId, fields }],
            expected: [{ fragmentId: event.targetId, etag: '"one"' }],
            ...extra,
        });
    const nativePosts = () =>
        fetchStub.getCalls().filter(({ args: [url, options] }) => url.endsWith('/versions') && options.method === 'POST');
    const eventPath = (id) => `/private/history/promotion/${PROJECT}/entry-${id}.json`;
    const storedEvents = () =>
        [...numberingFiles]
            .filter(([path]) => /\/entry-[^/]+\.json$/.test(path))
            .map(([path, { body }]) => [path, JSON.stringify(body)]);
    const eventReads = () =>
        fetchStub.getCalls().filter(({ args: [url, options] }) => /\/entry-[^/]+\.json$/.test(url) && options.method !== 'PUT');
    const eventWrites = () =>
        fetchStub.withArgs(
            sinon.match((url) => /\/entry-[^/]+\.json$/.test(url)),
            sinon.match.has('method', 'PUT'),
        );
    const failPostWriteCapture = () => {
        let captures = 0;
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                if (++captures === 2) return response({}, 503);
                const path = new URL(url).pathname;
                return response({}, 201, null, { location: `${path}/${remember(path.split('/').at(-2))}` });
            });
    };
    const writes = () =>
        fetchStub
            .getCalls()
            .filter(
                ({ args: [url, options] }) =>
                    url.includes('/adobe/sites/cf/fragments/') && ['PUT', 'DELETE'].includes(options.method),
            );

    beforeEach(() => {
        stored = new Map();
        fragments = new Map([
            [PROJECT, makeProject()],
            [VARIATION, makeVariation()],
        ]);
        versions = new Map();
        roles = ['GRP-ODIN-MAS-ADMINS'];
        cachedMembers = undefined;
        profile = { id: 'verified-user', email: 'verified@example.com', name: 'Verified User' };
        allowed = true;
        numberingFiles = new Map();
        files = {
            generatePresignURL: sinon.stub().callsFake(async (path) => `https://files.example.com/${path}`),
        };
        state = {
            get: sinon.spy(async (key) => {
                if (key === 'mas-users')
                    return cachedMembers === null
                        ? null
                        : {
                              value:
                                  cachedMembers ??
                                  JSON.stringify([{ userPrincipalName: 'VERIFIED@EXAMPLE.COM', groups: roles }]),
                          };
                return stored.has(key) ? { value: stored.get(key) } : null;
            }),
            put: sinon.spy(async (key, value) => stored.set(key, value)),
            list: sinon.spy(({ match }) =>
                (async function* () {
                    const pattern = new RegExp(`^${match.replaceAll('.', '\\.').replaceAll('*', '.*')}$`);
                    yield { keys: [...stored.keys()].filter((key) => pattern.test(key)) };
                })(),
            ),
        };
        fetchStub = sinon.stub().callsFake(async (url, options = {}) => {
            if (url.includes('/ims/profile/')) return response(profile);
            const parsed = new URL(url);
            if (parsed.hostname === 'files.example.com') {
                const current = numberingFiles.get(parsed.pathname);
                if (options.method !== 'PUT') return response(current?.body, current ? 200 : 404, current?.etag);
                if (
                    (options.headers['If-None-Match'] === '*' && current) ||
                    (options.headers['If-Match'] && options.headers['If-Match'] !== current?.etag)
                )
                    return response({}, 412);
                const next = {
                    etag: `"${Number(current?.etag.replaceAll('"', '') ?? 0) + 1}"`,
                    body: JSON.parse(options.body),
                };
                numberingFiles.set(parsed.pathname, next);
                return response({}, 201, next.etag);
            }
            const versionPath = /\/fragments\/([^/]+)\/versions(?:\/([^/]+))?$/.exec(parsed.pathname);
            if (versionPath) {
                const [, id, versionId] = versionPath;
                if (options.method === 'POST') {
                    if (!fragments.has(id)) return response({}, 404);
                    return response({}, 201, null, { location: `${parsed.pathname}/${remember(id)}` });
                }
                if (!versionId) return response({ items: [] });
                const historical = versions.get(`${id}:${decodeURIComponent(versionId)}`);
                return historical ? response(historical) : response({}, 404);
            }
            if (parsed.pathname.endsWith('/referencedBy')) return response({ items: [] });
            if (parsed.pathname.endsWith('/tags')) {
                const fragment = fragments.get(parsed.pathname.split('/').at(-2));
                if (options.method === 'PUT') fragment.tags = JSON.parse(options.body).tags.map((id) => ({ id }));
                if (options.method === 'DELETE') fragment.tags = [];
                return response({ tags: fragment.tags });
            }
            if (parsed.searchParams.has('path')) {
                return response({
                    items: [...fragments.values()].filter((fragment) => fragment.path === parsed.searchParams.get('path')),
                });
            }
            const id = parsed.pathname.split('/').at(-1);
            if (!fragments.has(id)) return response({}, 404);
            if (options.method === 'PUT') fragments.set(id, { ...fragments.get(id), ...JSON.parse(options.body) });
            return response(fragments.get(id));
        });
        originalFetch = global.fetch;
        global.fetch = fetchStub;
        logger = { error: sinon.spy() };
        ({ execute } = proxyquire('../../src/history/service.js', {
            'node:timers/promises': { setTimeout: sinon.stub().resolves() },
            '@adobe/aio-sdk': { Core: { Logger: () => logger } },
            '@adobe/aio-lib-state': { init: async () => state },
            '@adobe/aio-lib-files': { init: async () => files },
            '../../utils.js': {
                getBearerToken: (p) => p.__ow_headers?.authorization?.slice(7),
                isAllowed: async () => allowed,
                isTrustedOdinEndpoint,
                logSuspicious: () => {},
            },
        }));
    });

    afterEach(() => {
        global.fetch = originalFetch;
        sinon.restore();
    });

    it('logs the failing AEM URL and status without logging credentials or upstream response bodies', async () => {
        fetchStub
            .withArgs(`https://author-p22655-test.adobeaemcloud.com/adobe/sites/cf/fragments/${PROJECT}`)
            .resolves(response({ message: 'Private upstream response' }, 404));

        const error = await expectError(call('list'), 404);

        expect(error.message).to.equal('AEM request failed');
        expect(JSON.parse(logger.error.firstCall.args[0])).to.include({
            operation: 'list',
            scopeType: 'promotion',
            rootId: PROJECT,
            method: 'GET',
            status: 404,
            url: `https://author-p22655-test.adobeaemcloud.com/adobe/sites/cf/fragments/${PROJECT}`,
        });
        const logged = JSON.stringify(logger.error.args);
        for (const secret of ['test-token', profile.email, 'Private upstream response']) expect(logged).not.to.include(secret);
    });

    it('records a non-restorable save notice when its before snapshot could not be prepared', async () => {
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .resolves(response({}, 503));
        await expectError(call('record', { phase: 'prepare' }), 503);
        fragments.get(PROJECT).title = 'Saved';

        const { event } = await call('record', { metadataOnly: true, completionEtag: '"stale"' });

        expect(event).to.include({ action: 'save', targetId: PROJECT, snapshotUnavailable: true });
        expect(event.changes).to.deep.equal([]);
        expect(event.beforeSnapshot.fragments).to.deep.equal([]);
        expect(event.afterSnapshot.fragments).to.deep.equal([]);
        const error = await expectError(undo(event), 400);
        expect(error.message).to.include('Snapshot unavailable');
        expect(writes()).to.have.length(0);
    });

    it('keeps a metadata-only save notice idempotent after a completion conflict without capturing later edits', async () => {
        await call('record', { phase: 'prepare' });
        fragments.get(PROJECT).title = 'Someone else edited it';
        await expectError(call('record', { completionEtag: '"stale"' }), 409);
        const beforePosts = nativePosts().length;

        const { event } = await call('record', { metadataOnly: true, completionEtag: '"stale"' });
        fragments.get(PROJECT).title = 'Edited again';
        expect(await call('record', { metadataOnly: true, completionEtag: '"stale"' })).to.deep.equal({ event });

        expect(event.snapshotUnavailable).to.equal(true);
        expect(event.changes).to.deep.equal([]);
        expect(nativePosts()).to.have.length(beforePosts);
        expect(storedEvents()).to.have.length(1);
    });

    it('still authorizes metadata-only notices and rejects fallback on preparation or deletion', async () => {
        await expectError(call('record', { metadataOnly: true, phase: 'prepare' }), 400);
        await expectError(call('record', { metadataOnly: true, action: 'delete' }), 400);
        await expectError(call('record', { metadataOnly: 'true' }), 400);
        fragments.set(OTHER, { ...makeVariation(), id: OTHER, path: '/content/dam/mas/acom/en_US/outside' });
        await expectError(call('record', { metadataOnly: true, targetId: OTHER }), 403);
        roles = [];
        await expectError(call('record', { metadataOnly: true }), 403);
    });

    it('prepares an authoritative before snapshot once and rejects client-selected versions', async () => {
        const prepared = await call('record', { phase: 'prepare' });
        fragments.get(PROJECT).title = 'External edit';
        expect(await call('record', { phase: 'prepare' })).to.deep.equal(prepared);
        expect(nativePosts()).to.have.length(1);
        await expectError(call('record', { beforeVersionId: prepared.beforeVersionId }), 400);
        const { event } = await call('record');
        expect(event.changes[0]).to.include({ before: 'Project', after: 'External edit' });
    });

    it('persists preparation checkpoints with a seven-day TTL', async () => {
        await call('record', { phase: 'prepare' });

        sinon.assert.calledWith(
            state.put,
            sinon.match((key) => key.startsWith(`history.promotion.${PROJECT}.request.`)),
            sinon.match.string,
            { ttl: 7 * 86400 },
        );
    });

    it('reuses the previous change-set snapshot even after 95 days when it matches the current fragment', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const { event } = await save();
        clock.tick(96 * 86400000);
        const previous = event.afterSnapshot.fragments[0];
        fetchStub
            .withArgs(sinon.match((url) => url.includes(`/${PROJECT}/versions?`)))
            .resolves(
                response({ items: [{ id: previous.versionId, comment: `Change-set: ${event.id}`, created: event.createdAt }] }),
            );
        const captures = nativePosts().length;

        const prepared = await call('record', { phase: 'prepare', requestId: 'next-save' });

        expect(prepared.beforeVersionId).to.equal(previous.versionId);
        expect(nativePosts()).to.have.length(captures);
        fragments.get(PROJECT).title = 'Next saved title';

        const completed = await call('record', { requestId: 'next-save' });

        expect(completed.event.beforeSnapshot.fragments[0].versionId).to.equal(previous.versionId);
        expect(nativePosts()).to.have.length(captures + 1);
    });

    it('captures a fresh before snapshot when the previous change-set does not match the live fragment', async () => {
        const { event } = await save();
        const previous = event.afterSnapshot.fragments[0];
        fetchStub
            .withArgs(sinon.match((url) => url.includes(`/${PROJECT}/versions?`)))
            .resolves(
                response({ items: [{ id: previous.versionId, comment: `Change-set: ${event.id}`, created: event.createdAt }] }),
            );
        fragments.get(PROJECT).title = 'External edit';
        const captures = nativePosts().length;

        const prepared = await call('record', { phase: 'prepare', requestId: 'next-save' });

        expect(prepared.beforeVersionId).not.to.equal(previous.versionId);
        expect(versions.get(`${PROJECT}:${prepared.beforeVersionId}`).title).to.equal('External edit');
        expect(nativePosts()).to.have.length(captures + 1);
    });

    it('captures a fresh before snapshot when a previous native version is unavailable', async () => {
        fetchStub.withArgs(sinon.match((url) => url.includes(`/${PROJECT}/versions?`))).resolves(
            response({
                items: [{ id: 'missing-version', comment: 'Change-set: previous', created: new Date().toISOString() }],
            }),
        );

        const prepared = await call('record', { phase: 'prepare' });

        expect(prepared.beforeVersionId).not.to.equal('missing-version');
        expect(nativePosts()).to.have.length(1);
    });

    it('binds preparation to its user, action and target', async () => {
        await call('record', { phase: 'prepare' });
        await expectError(call('record', { phase: 'prepare', action: 'delete' }), 409);
        await expectError(call('record', { phase: 'prepare', targetId: VARIATION }), 409);
        profile = { ...profile, id: 'another-user' };
        await expectError(call('record'), 400);
    });

    it('isolates preparation and numbering when one request ID is used in different projects', async () => {
        fragments.set(OTHER, { ...makeProject(), id: OTHER, path: `${projectPath}-other` });
        await call('record', { phase: 'prepare' });
        await call('record', { phase: 'prepare', rootId: OTHER, targetId: OTHER });
        fragments.get(PROJECT).title = 'First project';
        fragments.get(OTHER).title = 'Second project';
        const first = (await call('record')).event;
        const second = (await call('record', { rootId: OTHER, targetId: OTHER })).event;
        expect([first.version, second.version]).to.deep.equal([1, 1]);
        expect(first.id).not.to.equal(second.id);
        expect(first.changes[0]).to.include({ before: 'Project', after: 'First project' });
        expect(second.changes[0]).to.include({ before: 'Project', after: 'Second project' });
    });

    it('rejects unknown phases and stale preparation ETags', async () => {
        await expectError(call('record', { phase: 'complete' }), 400);
        await expectError(call('record', { phase: 'prepare', expectedEtag: '"stale"' }), 409);
        expect(nativePosts()).to.have.length(0);
    });

    it('returns the ETag confirmed against the captured before snapshot, including version-induced ETag changes', async () => {
        fetchStub
            .withArgs(sinon.match((url) => url.endsWith(`/${PROJECT}`)))
            .callsFake(async () => response(fragments.get(PROJECT), 200, versions.size ? '"after-version"' : '"one"'));
        const prepared = await call('record', { phase: 'prepare', expectedEtag: '"one"' });
        expect(prepared.etag).to.equal('"after-version"');
        expect(await call('record', { phase: 'prepare' })).to.deep.equal(prepared);
    });

    it('rejects preparation when AEM cannot provide an ETag binding the before snapshot to the write', async () => {
        fetchStub
            .withArgs(sinon.match((url) => url.endsWith(`/${PROJECT}`)))
            .callsFake(async () => response(fragments.get(PROJECT), 200, null));
        await expectError(call('record', { phase: 'prepare' }), 409);
    });

    it('checkpoints immutable completion before indexing and retries without capturing later edits', async () => {
        await call('record', { phase: 'prepare' });
        fragments.get(PROJECT).title = 'Our saved title';
        const pageWrites = fetchStub.withArgs(
            sinon.match((url) => url.endsWith('/index-0.json')),
            sinon.match.has('method', 'PUT'),
        );
        pageWrites.resolves(response({}, 503));
        await expectError(call('record', { completionEtag: '"one"' }), 503);
        const captures = nativePosts().length;
        fragments.get(PROJECT).title = 'Someone else saved later';
        pageWrites.resetBehavior();
        const { event } = await call('record', { completionEtag: '"one"' });
        expect(event.changes[0].after).to.equal('Our saved title');
        expect(nativePosts()).to.have.length(captures);
        expect((await call('list')).events.map((item) => item.id)).to.deep.equal([event.id]);
        expect(numberingFiles.get(`/private/history/promotion/${PROJECT}/numbering.json`).body.entries).to.deep.equal({});
    });

    it('reuses checkpointed content and its reserved number after event storage fails', async () => {
        await call('record', { phase: 'prepare' });
        fragments.get(PROJECT).title = 'Our saved title';
        const failedWrites = eventWrites();
        failedWrites.resolves(response({}, 503));
        await expectError(call('record'), 503);
        const captures = nativePosts().length;
        fragments.get(PROJECT).title = 'Someone else saved later';
        failedWrites.resetBehavior();
        const { event } = await call('record');
        expect(event.version).to.equal(1);
        expect(event.changes[0].after).to.equal('Our saved title');
        expect(nativePosts()).to.have.length(captures);
        expect((await call('record', { action: 'create', requestId: 'next' })).event.version).to.equal(2);
    });

    it('claims preparation across concurrent requests before capturing its native version', async () => {
        const results = await Promise.allSettled([call('record', { phase: 'prepare' }), call('record', { phase: 'prepare' })]);
        expect(results.filter((result) => result.status === 'fulfilled')).to.have.length(1);
        expect(results.find((result) => result.status === 'rejected').reason.statusCode).to.equal(503);
        const prepared = results.find((result) => result.status === 'fulfilled').value;
        expect(await call('record', { phase: 'prepare' })).to.deep.equal(prepared);
        expect(nativePosts()).to.have.length(1);
    });

    it('rejects native before snapshots that captured a competing edit', async () => {
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                fragments.get(PROJECT).title = 'Competing edit';
                return response({}, 201, null, { location: `${new URL(url).pathname}/${remember()}` });
            });
        await expectError(call('record', { phase: 'prepare' }), 409);
        await expectError(call('record'), 409);
        expect(storedEvents()).to.have.length(0);
    });

    it('records a verified deletion without native versions and keeps it visible and non-restorable', async () => {
        await call('record', { phase: 'prepare', action: 'delete', targetId: VARIATION });
        fragments.delete(VARIATION);
        const { event } = await call('record', { action: 'delete', targetId: VARIATION });
        expect(event).to.include({ action: 'delete', targetId: VARIATION, targetPath: variationPath, targetTitle: 'Card' });
        expect(event.beforeSnapshot).to.deep.equal({ fragments: [] });
        expect(event.afterSnapshot).to.deep.equal({ fragments: [] });
        expect(event.changes).to.deep.equal([
            {
                fragmentId: VARIATION,
                path: variationPath,
                field: '@deleted',
                before: 'Card',
                after: null,
                category: 'fragments',
            },
        ]);
        versions.clear();
        expect((await call('list')).events.map((item) => item.id)).to.deep.equal([event.id]);
        expect(await call('record', { action: 'delete', targetId: VARIATION })).to.deep.equal({ event });
        await expectError(undo(event, ['@deleted']), 400);
        expect(nativePosts()).to.have.length(0);
        expect(writes()).to.have.length(0);
        fragments.get(PROJECT).tags = [{ id: 'mas:promotion/another-promotion' }];
        expect((await call('list')).events).to.deep.equal([]);
    });

    it('requires an existing authorized target to prepare deletion and a confirmed 404 to complete', async () => {
        await expectError(call('record', { action: 'delete', targetId: VARIATION }), 400);
        await expectError(call('record', { phase: 'prepare', action: 'delete', targetId: OTHER }), 404);
        await call('record', { phase: 'prepare', action: 'delete', targetId: VARIATION });
        await expectError(call('record', { action: 'delete', targetId: VARIATION }), 503);
        fetchStub.withArgs(sinon.match((url) => url.endsWith(`/${VARIATION}`))).resolves(response({}, 403));
        await expectError(call('record', { action: 'delete', targetId: VARIATION }), 403);
    });

    it('waits for asynchronous deletion to become a 404 and records it exactly once', async () => {
        await call('record', { phase: 'prepare', action: 'delete', targetId: VARIATION });
        let confirmations = 0;
        fetchStub.withArgs(sinon.match((url) => url.endsWith(`/${VARIATION}`))).callsFake(async () => {
            if (++confirmations === 1) return response(fragments.get(VARIATION));
            fragments.delete(VARIATION);
            return response({}, 404);
        });
        const result = await call('record', { action: 'delete', targetId: VARIATION });
        expect(result.event.action).to.equal('delete');
        expect(confirmations).to.equal(2);
        expect(await call('record', { action: 'delete', targetId: VARIATION })).to.deep.equal(result);
        expect(storedEvents()).to.have.length(1);
    });

    it('compacts a large completed ledger without dropping outstanding restore leases', async () => {
        const base = (await save()).event;
        const entries = {};
        for (let index = 1; index <= 6500; index++) {
            const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`;
            const event = { ...base, id, version: index };
            entries[id] = { version: index, createdAt: event.createdAt };
            numberingFiles.set(eventPath(id), { etag: '"1"', body: event });
            const path = `/private/history/promotion/${PROJECT}/index-${Math.floor((index - 1) / 100)}.json`;
            if (!numberingFiles.has(path)) numberingFiles.set(path, { etag: '"1"', body: { entries: {} } });
            numberingFiles.get(path).body.entries[id] = { id, version: index, createdAt: event.createdAt };
        }
        entries.pending = { version: 6501, createdAt: base.createdAt, lockedUntil: Date.now() + 70000 };
        numberingFiles.set(`/private/history/promotion/${PROJECT}/numbering.json`, {
            etag: '"1"',
            body: { lastVersion: 6501, entries },
        });
        const { event } = await call('record', { action: 'create', requestId: 'after-legacy' });
        const ledger = numberingFiles.get(`/private/history/promotion/${PROJECT}/numbering.json`).body;
        expect(event.version).to.equal(6502);
        expect(ledger.entries.pending).to.deep.equal(entries.pending);
        expect(Object.keys(ledger.entries).length).to.be.lessThan(6000);
        expect(Buffer.byteLength(JSON.stringify(ledger))).to.be.lessThan(750000);
    });

    it('reclaims version-less claims left by failed preparation after the request TTL', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        await expectError(call('record', { phase: 'prepare', expectedEtag: '"stale"' }), 409);
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        const [claimId] = Object.keys(numberingFiles.get(path).body.entries);
        expect(numberingFiles.get(path).body.entries[claimId]).not.to.have.property('version');
        clock.tick(8 * 86400000);

        await call('record', { action: 'create', requestId: 'after-abandoned-claim' });

        expect(numberingFiles.get(path).body.entries).to.deep.equal({});
    });

    it('reclaims abandoned restore leases once their request guard has expired without deleting history', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const { event } = await save();
        failPostWriteCapture();
        await expectError(undo(event), 503);
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        expect(Object.values(numberingFiles.get(path).body.entries)[0]).to.have.property('lockedUntil');
        clock.tick(8 * 86400000);
        stored.clear();

        const next = await call('record', { action: 'create', requestId: 'after-abandoned-restore' });

        expect(next.event.version).to.equal(3);
        expect(numberingFiles.get(path).body.entries).to.deep.equal({});
        expect((await call('list')).events.map((item) => item.id)).to.deep.equal([next.event.id, event.id]);
    });

    it('preserves recent claims, active leases and stale reservations with a live request guard', async () => {
        const now = Date.now();
        sinon.useFakeTimers({ now, toFake: ['Date'] });
        const cutoff = now - 7 * 86400000;
        const createdAt = new Date(cutoff - 86400000).toISOString();
        const entries = {
            recent: { createdAt: new Date(cutoff).toISOString() },
            active: { createdAt, version: 1, lockedUntil: now + 70000 },
            expiring: { createdAt, version: 2, lockedUntil: cutoff },
            recoverable: { createdAt, version: 3, lockedUntil: cutoff - 1 },
        };
        stored.set(`history.promotion.${PROJECT}.request.recoverable`, JSON.stringify({ versionPending: true }));
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        numberingFiles.set(path, { etag: '"1"', body: { lastVersion: 3, entries: structuredClone(entries) } });

        await call('record', { action: 'create', requestId: 'preserve-recoverable' });

        expect(numberingFiles.get(path).body.entries).to.deep.equal(entries);
    });

    it('caps and batches stale guard checks after filtering recent claims and preserves guarded reservations', async () => {
        const now = Date.now();
        const entries = {};
        for (let index = 0; index < 1001; index++) {
            entries[`recent-${index}`] = { createdAt: new Date(now).toISOString() };
        }
        for (let index = 0; index < 1001; index++) {
            entries[`stale-${index}`] = { createdAt: new Date(now - 96 * 86400000).toISOString() };
        }
        stored.set(`history.promotion.${PROJECT}.request.stale-0`, JSON.stringify({ versionPending: true }));
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        numberingFiles.set(path, { etag: '"1"', body: { lastVersion: 0, entries: structuredClone(entries) } });
        const get = state.get;
        let active = 0;
        let maximum = 0;
        state.get = sinon.spy(async (key) => {
            if (!key.startsWith(`history.promotion.${PROJECT}.request.stale-`)) return get(key);
            active += 1;
            maximum = Math.max(maximum, active);
            try {
                await Promise.resolve();
                return await get(key);
            } finally {
                active -= 1;
            }
        });

        await call('record', { phase: 'prepare' });

        const checks = state.get
            .getCalls()
            .filter(({ args: [key] }) => key.startsWith(`history.promotion.${PROJECT}.request.stale-`));
        expect(checks).to.have.length(100);
        expect(maximum).to.equal(4);
        const remaining = numberingFiles.get(path).body.entries;
        expect(remaining['stale-0']).to.deep.equal(entries['stale-0']);
        expect(remaining).not.to.have.property('stale-99');
        expect(remaining['stale-100']).to.deep.equal(entries['stale-100']);
        expect(remaining['recent-1000']).to.deep.equal(entries['recent-1000']);
    });

    it('reclaims stale claims incrementally before enforcing the numbering metadata size limit', async () => {
        const createdAt = new Date(Date.now() - 96 * 86400000).toISOString();
        const entries = {};
        for (let index = 0; index < 5700; index++) {
            const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`;
            entries[id] = { createdAt, claimToken: id };
        }
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        numberingFiles.set(path, { etag: '"1"', body: { lastVersion: 0, entries } });
        expect(Buffer.byteLength(JSON.stringify(entries))).to.be.greaterThan(750000);

        const { event } = await call('record', { action: 'create' });

        expect(event.version).to.equal(1);
        expect(Object.keys(numberingFiles.get(path).body.entries)).to.have.length(5500);
        expect(Buffer.byteLength(JSON.stringify(numberingFiles.get(path).body))).to.be.lessThan(750000);
    });

    it('records verified identity, ISO time, changed fields and authoritative native manifests', async () => {
        const { event } = await save(PROJECT, undefined, { user: { name: 'Impersonator' } });
        expect(event.user).to.deep.equal(profile);
        expect(new Date(event.createdAt).toISOString()).to.equal(event.createdAt);
        expect(event.action).to.equal('save');
        expect(event.version).to.equal(1);
        expect(event.changes).to.deep.equal([
            { fragmentId: PROJECT, path: projectPath, field: '@title', before: 'Project', after: 'Saved', category: 'general' },
        ]);
        expect(event.beforeSnapshot.fragments).to.deep.equal([{ id: PROJECT, path: projectPath, versionId: 'version-1' }]);
        expect(event.afterSnapshot.fragments).to.deep.equal([{ id: PROJECT, path: projectPath, versionId: 'version-2' }]);
        expect(nativePosts()).to.have.length(2);
        const [key, value] = storedEvents()[0];
        expect(key).to.equal(eventPath(event.id));
        expect(event).to.include({ scopeType: 'promotion', rootId: PROJECT });
        expect(event).not.to.have.property('projectId');
        expect(JSON.parse(value)).to.deep.equal(event);
        expect(value).not.to.include('"fields"');
        expect(state.put.getCalls().some(({ args: [key] }) => key.includes('.entry.'))).to.equal(false);
        expect(event).not.to.have.any.keys('fingerprint', 'intentId', 'environment', 'isAudit', 'restoreMode');
    });

    it('records creation without an undo snapshot', async () => {
        const { event } = await call('record', { action: 'create' });
        expect(event.beforeSnapshot).to.deep.equal({ fragments: [] });
        expect(event.afterSnapshot.fragments[0].id).to.equal(PROJECT);
        await expectError(undo(event), 400);
        expect(writes()).to.have.length(0);
    });

    it('does not create an after version or catalog event for a no-op save', async () => {
        expect(await save(PROJECT, () => {})).to.deep.equal({ unchanged: true });
        expect(nativePosts()).to.have.length(1);
        expect(storedEvents()).to.have.length(0);
        expect(await call('record')).to.deep.equal({ unchanged: true });
    });

    it('replays a request without another native version or catalog entry', async () => {
        const result = await save();
        expect(await call('record')).to.deep.equal(result);
        expect(nativePosts()).to.have.length(2);
        expect(storedEvents()).to.have.length(1);
        await expectError(call('record', { targetId: VARIATION }), 409);
    });

    it('scopes request idempotency to verified author', async () => {
        await save();
        profile = { ...profile, id: 'second-user' };
        const { event } = await save(PROJECT, (fragment) => (fragment.title = 'Second'));
        expect(event.user.id).to.equal('second-user');
        expect(storedEvents()).to.have.length(2);
    });

    it('accepts owned promo variations but rejects source cards and other promotions', async () => {
        await save(VARIATION);
        fragments.set(OTHER, { ...makeVariation(), id: OTHER, path: '/content/dam/mas/acom/en_US/card' });
        await expectError(save(OTHER, undefined, { requestId: 'source' }), 403);
        fragments.get(OTHER).path = '/content/dam/mas/acom/en_US/promotions/someone-else/card';
        await expectError(save(OTHER, undefined, { requestId: 'outside' }), 403);
    });

    it('rejects arbitrary before versions even when they exist for another fragment', async () => {
        const beforeVersionId = remember(VARIATION);
        fragments.get(PROJECT).title = 'Saved';
        await expectError(call('record', { beforeVersionId }), 400);
        expect(stored.size).to.equal(0);
    });

    it('requires preparation for saves and rejects create with a before version', async () => {
        await expectError(call('record'), 400);
        await expectError(call('record', { action: 'create', beforeVersionId: remember() }), 400);
    });

    it('checks optional completion ETags before creating a version', async () => {
        await expectError(save(PROJECT, undefined, { completionEtag: '"stale"' }), 409);
        expect(nativePosts()).to.have.length(1);
    });

    it('retains a verified immutable capture when live content changes after native version creation', async () => {
        await call('record', { phase: 'prepare' });
        fragments.get(PROJECT).title = 'Our save';
        let captured = false;
        fetchStub
            .withArgs(sinon.match((url) => url.endsWith(`/${PROJECT}`)))
            .callsFake(async () => response(fragments.get(PROJECT), 200, captured ? '"changed"' : '"one"'));
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                const versionId = remember();
                captured = true;
                fragments.get(PROJECT).title = 'Later save';
                return response({}, 201, null, { location: `${new URL(url).pathname}/${versionId}` });
            });
        const { event } = await call('record', { completionEtag: '"one"' });
        expect(event.changes[0]).to.include({ before: 'Project', after: 'Our save' });
        expect(versions.get(`${PROJECT}:${event.afterSnapshot.fragments[0].versionId}`).title).to.equal('Our save');
    });

    it('rejects native version locations outside the configured fragment endpoint', async () => {
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .resolves(response({}, 201, null, { location: 'https://attacker.example.com/versions/stolen' }));
        await expectError(save(), 502);
        expect(storedEvents()).to.have.length(0);
    });

    it('rejects content races during native capture', async () => {
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                const versionId = remember();
                fragments.get(PROJECT).title = 'Concurrent change';
                return response({}, 201, null, { location: `${new URL(url).pathname}/${versionId}` });
            });
        await expectError(save(), 409);
        expect(storedEvents()).to.have.length(0);
    });

    it('lists persisted numeric versions, search, cursor and current id before filtering', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const first = (await save()).event;
        clock.tick(1000);
        const second = (await save(PROJECT, (fragment) => (fragment.title = 'Second'), { requestId: 'second' })).event;
        const page = await call('list', { limit: 1 });
        expect(page.events.map((event) => [event.id, event.version])).to.deep.equal([[second.id, 2]]);
        expect(page.currentEventId).to.equal(second.id);
        const next = await call('list', { limit: 1, cursor: page.cursor });
        expect(next.events.map((event) => [event.id, event.version])).to.deep.equal([[first.id, 1]]);
        const filtered = await call('list', { query: String(first.version) });
        expect(filtered.events.map((event) => event.id)).to.deep.equal([first.id]);
        expect(filtered.currentEventId).to.equal(second.id);
        expect(await call('list', { query: 'No matching text' })).to.deep.equal({ events: [], currentEventId: second.id });
    });

    for (const scopeType of ['collection', '__proto__', undefined]) {
        it(`rejects unsupported scope ${scopeType} before reading any protected resource`, async () => {
            await expectError(call('list', { scopeType }), 400);
            expect(fetchStub.called).to.equal(false);
        });
    }

    it('does not match author names, dates, changed values or internal metadata', async () => {
        const { event } = await save(PROJECT, (fragment) => {
            fragment.title = 'Saved';
            fragment.description = '2026-10-09T19:57:00Z';
        });
        for (const query of [
            'verified user',
            '@title',
            'Project',
            'Saved',
            '10',
            '2026-10-09',
            profile.email,
            profile.id,
            PROJECT,
            projectPath,
            event.id,
            event.beforeSnapshot.fragments[0].versionId,
            'general',
            'before',
            'after',
            'email',
        ]) {
            expect((await call('list', { query })).events).to.deep.equal([]);
        }
    });

    for (const [query, expected] of [
        ['1', 1],
        ['10', 10],
        ['20', 20],
        ['Version 20', 20],
        ['version 20', 20],
        [' 10 ', 10],
    ]) {
        it(`matches only the exact version number using ${JSON.stringify(query)}`, async () => {
            await recordHistory(21);

            const page = await call('list', { query });

            expect(page.events.map((event) => event.version)).to.deep.equal([expected]);
            expect(page.currentEventId).not.to.equal(page.events[0]?.id);
        });
    }

    it('tags captured native versions with the deterministic change-set event ID', async () => {
        const { event } = await save();
        expect(JSON.parse(nativePosts()[0].args[1].body).comment).to.equal(`Change-set: ${event.id}`);
    });

    it('does not renumber readable versions when access to an older target is revoked', async () => {
        await save(VARIATION);
        const { event } = await save(PROJECT, undefined, { requestId: 'second' });
        numberingFiles.get(eventPath(event.id)).body.createdAt = new Date(Date.now() + 1000).toISOString();
        fetchStub.withArgs(sinon.match((url) => url.includes(`/fragments/${VARIATION}`))).resolves(response({}, 403));
        expect((await call('list')).events.map((item) => item.version)).to.deep.equal([event.version]);
    });

    async function recordHistory(count) {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const events = [];
        for (let index = 0; index < count; index += 1) {
            const { event } = await save(PROJECT, (fragment) => (fragment.title = `Saved ${index}`), {
                requestId: `save-${index}`,
            });
            events.unshift(event);
            clock.tick(1000);
        }
        clock.restore();
        fetchStub.resetHistory();
        return events;
    }

    it('paginates persistent history older than a year without gaps or duplicates', async () => {
        const events = await recordHistory(25);
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        clock.tick(400 * 86400000);
        stored.clear();

        const first = await call('list');
        const second = await call('list', { cursor: first.cursor });
        const third = await call('list', { cursor: second.cursor });

        expect(first.events.map((event) => event.id)).to.deep.equal(events.slice(0, 10).map((event) => event.id));
        expect(second.events.map((event) => event.id)).to.deep.equal(events.slice(10, 20).map((event) => event.id));
        expect(third.events.map((event) => event.id)).to.deep.equal(events.slice(20).map((event) => event.id));
        expect(third).not.to.have.property('cursor');
        expect(second.currentEventId).to.equal(first.currentEventId);
    });

    it('fills pages across denied versions and continues when access to the cursor version is revoked', async () => {
        await recordHistory(25);
        const events = storedEvents()
            .map(([, value]) => JSON.parse(value))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const deny = (event) =>
            fetchStub
                .withArgs(sinon.match((url) => url.endsWith(`/versions/${event.beforeSnapshot.fragments[0].versionId}`)))
                .resolves(response({}, 403));
        for (const event of events.slice(0, 6)) deny(event);

        const first = await call('list');
        deny(first.events.at(-1));
        const second = await call('list', { cursor: first.cursor });

        expect(first.events.map((event) => event.id)).to.deep.equal(events.slice(6, 16).map((event) => event.id));
        expect(first.currentEventId).to.equal(events[6].id);
        expect(second.events.map((event) => event.id)).to.deep.equal(events.slice(16).map((event) => event.id));
        expect(second.currentEventId).to.equal(first.currentEventId);
        expect(second).not.to.have.property('cursor');
    });

    it('authorizes only the requested page and its lookahead while reading each live fragment once', async () => {
        await recordHistory(25);

        await call('list', { limit: 1 });

        const reads = fetchStub.getCalls().filter(({ args: [url] }) => url.includes('/adobe/sites/cf/fragments/'));
        expect(reads.filter(({ args: [url] }) => url.endsWith(`/${PROJECT}`))).to.have.length(1);
        expect(reads.filter(({ args: [url] }) => url.includes('/versions/')).length).to.be.at.most(4);
    });

    it('reads only a page and lookahead from persistent storage rather than every stored event', async () => {
        await recordHistory(25);
        state.get.resetHistory();

        await call('list', { limit: 1 });

        expect(eventReads()).to.have.length(2);
        expect(state.get.getCalls().filter(({ args: [key] }) => key.includes('.entry.'))).to.have.length(0);
    });

    it('loads one bounded index page without enumerating State keys or reading the full numbering ledger', async () => {
        await recordHistory(125);
        state.get.resetHistory();
        state.list.resetHistory();

        const first = await call('list');

        expect(first.events).to.have.length(10);
        expect(state.list.callCount).to.equal(0);
        expect(eventReads()).to.have.length(11);
        const metadataReads = fetchStub
            .getCalls()
            .filter(({ args: [url, options] }) => /\/index(?:-\d+)?\.json$/.test(url) && options.method !== 'PUT');
        expect(metadataReads.map(({ args: [url] }) => new URL(url).pathname)).to.deep.equal([
            `/private/history/promotion/${PROJECT}/index.json`,
            `/private/history/promotion/${PROJECT}/index-1.json`,
        ]);
    });

    it('searches the matching index page without reading unrelated history archives or index pages', async () => {
        const events = await recordHistory(225);
        state.get.resetHistory();

        const page = await call('list', { query: 'version 1' });

        expect(page.events).to.deep.equal([events.at(-1)]);
        expect(page.currentEventId).to.equal(events[0].id);
        expect(eventReads()).to.have.length(2);
        const indexPages = fetchStub
            .getCalls()
            .filter(({ args: [url] }) => /\/index-\d+\.json$/.test(url))
            .map(({ args: [url] }) => new URL(url).pathname);
        expect(indexPages).to.have.members([
            `/private/history/promotion/${PROJECT}/index-2.json`,
            `/private/history/promotion/${PROJECT}/index-0.json`,
        ]);
        expect(state.get.getCalls().filter(({ args: [key] }) => key.includes('.entry.'))).to.have.length(0);
    });

    for (const query of ['not a version', '01', 'version 01', '1e0', '1.0', '9007199254740992', '9999']) {
        it(`reads only the current event for a non-matching version query ${JSON.stringify(query)}`, async () => {
            const events = await recordHistory(12);

            const page = await call('list', { query });

            expect(page).to.deep.equal({ events: [], currentEventId: events[0].id });
            expect(eventReads()).to.have.length(1);
        });
    }

    it('applies the cursor when searching an indexed version', async () => {
        const events = await recordHistory(12);
        const first = await call('list', { limit: 1 });
        fetchStub.resetHistory();

        const older = await call('list', { cursor: first.cursor, query: String(events.at(-1).version) });
        const newer = await call('list', { cursor: first.cursor, query: String(events[0].version) });

        expect(older.events).to.deep.equal([events.at(-1)]);
        expect(newer).to.deep.equal({ events: [], currentEventId: events[0].id });
        expect(eventReads()).to.have.length(3);
    });

    it('continues correctly across index-page boundaries without duplicate or missing events', async () => {
        const events = await recordHistory(125);
        state.list.resetHistory();

        const first = await call('list', { limit: 100 });
        const second = await call('list', { limit: 100, cursor: first.cursor });

        expect([...first.events, ...second.events].map((event) => event.id)).to.deep.equal(events.map((event) => event.id));
        expect(second.currentEventId).to.equal(first.currentEventId);
        expect(second).not.to.have.property('cursor');
        expect(state.list.callCount).to.equal(0);
    });

    it('preserves chronological ordering when version allocation order differs across index pages', async () => {
        const events = await recordHistory(105);
        const older = (await call('record', { action: 'create', requestId: 'late-recording' })).event;
        const expected = [...events, older].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

        const first = await call('list', { limit: 100 });
        const second = await call('list', { limit: 100, cursor: first.cursor });

        expect([...first.events, ...second.events].map((event) => event.id)).to.deep.equal(expected.map((event) => event.id));
    });

    it('keeps the existing ID tie-breaker when events have identical timestamps', async () => {
        sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const first = (await call('record', { action: 'create', requestId: 'same-time-one' })).event;
        const second = (await call('record', { action: 'create', requestId: 'same-time-two' })).event;
        const expected = [first, second].sort((a, b) => b.id.localeCompare(a.id));

        const listed = await call('list');

        expect(listed.events.map((event) => event.id)).to.deep.equal(expected.map((event) => event.id));
    });

    it('durably captures an unindexed event and completes its original numbering on retry', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        await save();
        clock.tick(1);
        await call('record', { phase: 'prepare', requestId: 'index-failure' });
        fragments.get(PROJECT).title = 'Second';
        const pageWrites = fetchStub.withArgs(
            sinon.match((url) => url.endsWith('/index-0.json')),
            sinon.match.has('method', 'PUT'),
        );
        pageWrites.resolves(response({}, 503));

        await expectError(call('record', { requestId: 'index-failure' }), 503);

        expect(storedEvents()).to.have.length(2);
        pageWrites.resetBehavior();
        const { event } = await call('record', { requestId: 'index-failure' });
        expect(event.version).to.equal(2);
        expect((await call('list')).events.map((item) => item.version)).to.deep.equal([2, 1]);
    });

    it('rejects cursors without a numeric version', async () => {
        const events = await recordHistory(25);

        await expectError(call('list', { cursor: `${events[9].createdAt}|${events[9].id}` }), 400);
    });

    it('lists available history older than 95 days', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const { event } = await save();
        clock.tick(96 * 86400000);

        expect(await call('list')).to.deep.equal({ events: [event], currentEventId: event.id });
    });

    it('restores an available version after more than a year without State event data', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const { event } = await save();
        clock.tick(400 * 86400000);
        stored.clear();

        const restored = await undo(event);

        expect(restored.restored).to.deep.equal([PROJECT]);
        expect(fragments.get(PROJECT).title).to.equal('Project');
    });

    it('reports a missing index page instead of silently omitting history or rescanning State', async () => {
        await recordHistory(125);
        numberingFiles.delete(`/private/history/promotion/${PROJECT}/index-1.json`);
        state.list.resetHistory();

        await expectError(call('list'), 503);

        expect(state.list.callCount).to.equal(0);
    });

    it('keeps older history when recording and indexing a new version after 95 days', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        await save();
        clock.tick(94 * 86400000);
        const second = (await save(PROJECT, (fragment) => (fragment.title = 'Second'), { requestId: 'second' })).event;
        const before = (await call('list')).events.find((event) => event.id === second.id).version;
        expect(before).to.equal(2);
        clock.tick(2 * 86400000);

        expect((await call('list')).events.find((event) => event.id === second.id).version).to.equal(before);
        await save(PROJECT, (fragment) => (fragment.title = 'Third'), { requestId: 'third' });
        expect((await call('list')).events.map((event) => event.version)).to.deep.equal([3, 2, 1]);
    });

    it('retains history and continues numbering after more than a year without saves', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        await save();
        clock.tick(400 * 86400000);
        stored.clear();

        const { event } = await save(PROJECT, (fragment) => (fragment.title = 'After expiry'), { requestId: 'after-expiry' });

        expect(event.version).to.equal(2);
        expect((await call('list')).events.map((item) => item.version)).to.deep.equal([2, 1]);
    });

    it('shares one numeric sequence across project saves, variations, creations and restores', async () => {
        const created = (await call('record', { action: 'create', requestId: 'create' })).event;
        const saved = (await save(VARIATION, undefined, { requestId: 'variation' })).event;
        const restored = await undo(saved);

        expect([created.version, saved.version, restored.event.version]).to.deep.equal([1, 2, 3]);
        expect((await undo(saved)).event.version).to.equal(3);
        const next = (await save(PROJECT, undefined, { requestId: 'next' })).event;
        expect(next.version).to.equal(4);
    });

    it('allocates distinct numbers for concurrent writers using conditional storage updates', async () => {
        await call('record', { action: 'create', requestId: 'initial' });
        const results = await Promise.all([
            call('record', { action: 'create', requestId: 'concurrent-project' }),
            call('record', { action: 'create', targetId: VARIATION, requestId: 'concurrent-variation' }),
        ]);

        expect(results.map(({ event }) => event.version).sort()).to.deep.equal([2, 3]);
        expect((await call('list')).events.map((event) => event.version).sort()).to.deep.equal([1, 2, 3]);
        expect(
            fetchStub.getCalls().some(({ args: [url, options] }) => {
                return url.includes('files.example.com') && options.headers?.['If-Match'];
            }),
        ).to.equal(true);
    });

    it('reuses one number and event key when identical requests arrive concurrently', async () => {
        const results = await Promise.allSettled([call('record', { action: 'create' }), call('record', { action: 'create' })]);

        expect(results.filter((result) => result.status === 'fulfilled')).to.have.length(1);
        expect(results.find((result) => result.status === 'rejected').reason.statusCode).to.equal(503);
        expect((await call('record', { action: 'create' })).event.version).to.equal(1);
        expect(storedEvents()).to.have.length(1);
        expect((await call('record', { action: 'create', requestId: 'next' })).event.version).to.equal(2);
    });

    it('reuses a reserved number when event persistence fails and the request is retried', async () => {
        eventWrites().onFirstCall().resolves(response({}, 503));

        await expectError(call('record', { action: 'create' }), 503);

        expect((await call('list')).events).to.deep.equal([]);
        expect((await call('record', { action: 'create' })).event.version).to.equal(1);
        expect((await call('record', { action: 'create', requestId: 'next' })).event.version).to.equal(2);
    });

    it('replays the original event when the same request ID is used after 95 days', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const original = await call('record', { action: 'create' });
        clock.tick(96 * 86400000);
        stored.clear();

        const { event } = await call('record', { action: 'create' });

        expect(event).to.deep.equal(original.event);
        expect((await call('list')).events.map((item) => item.version)).to.deep.equal([1]);
    });

    it('keeps numbering metadata private and free of authors, field values and AEM version IDs', async () => {
        await save();
        const { body } = numberingFiles.get(`/private/history/promotion/${PROJECT}/numbering.json`);
        expect(body).to.deep.equal({
            lastVersion: 1,
            entries: {},
        });
        const presign = files.generatePresignURL.getCalls().find(({ args: [path] }) => path.endsWith('/numbering.json'));
        expect(presign.args).to.deep.equal([
            `private/history/promotion/${PROJECT}/numbering.json`,
            { permissions: 'rw', expiryInSeconds: 300, urlType: 'internal' },
        ]);
        expect(
            fetchStub
                .getCalls()
                .filter(({ args: [url] }) => url.includes('files.example.com'))
                .every(({ args: [, options] }) => !options.headers?.Authorization && options.redirect === 'error'),
        ).to.equal(true);
    });

    it('fails explicitly rather than returning UUID labels when numbering storage is unavailable or contended', async () => {
        const numberedStorage = fetchStub.withArgs(sinon.match((url) => url.includes('files.example.com')));
        numberedStorage.resolves(response({}, 503));
        await expectError(call('record', { action: 'create' }), 503);
        expect(stored.size).to.equal(0);
        numberedStorage.callsFake(async (url, options = {}) =>
            options.method === 'PUT' ? response({}, 412) : response({}, 404),
        );
        await expectError(call('record', { action: 'create' }), 503);
        expect(stored.size).to.equal(0);
    });

    it('retries numbering creation after a concurrent blob creator returns 409', async () => {
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        let raced = false;
        global.fetch = async (url, options = {}) => {
            if (url.endsWith(path) && options.method === 'PUT' && !raced) {
                raced = true;
                expect(options.headers['If-None-Match']).to.equal('*');
                numberingFiles.set(path, { etag: '"1"', body: { lastVersion: 7, entries: {} } });
                return response({}, 409);
            }
            return fetchStub(url, options);
        };

        const { event } = await call('record', { action: 'create' });

        expect(event.version).to.equal(8);
    });

    it('does not retry 409 when updating an existing metadata revision', async () => {
        const path = `/private/history/promotion/${PROJECT}/numbering.json`;
        numberingFiles.set(path, { etag: '"1"', body: { lastVersion: 7, entries: {} } });
        const put = fetchStub.withArgs(`https://files.example.com${path}`, sinon.match.has('method', 'PUT'));
        put.resolves(response({}, 409));

        await expectError(call('record', { action: 'create' }), 503);

        expect(put.callCount).to.equal(1);
        expect(put.firstCall.args[1].headers['If-Match']).to.equal('"1"');
    });

    it('does not read previous page entries again when following a cursor', async () => {
        await recordHistory(25);
        const first = await call('list');
        fetchStub.resetHistory();

        const second = await call('list', { cursor: first.cursor });

        expect(second.events).to.have.length(10);
        expect(eventReads()).to.have.length(12);
    });

    it('performs independent AEM reads concurrently without exceeding four requests', async () => {
        await recordHistory(12);
        let active = 0;
        let maximum = 0;
        global.fetch = async (...args) => {
            if (!args[0].includes('/adobe/sites/cf/fragments/')) return fetchStub(...args);
            active += 1;
            maximum = Math.max(maximum, active);
            try {
                await Promise.resolve();
                return await fetchStub(...args);
            } finally {
                active -= 1;
            }
        };

        await call('list');

        expect(maximum).to.be.greaterThan(1);
        expect(maximum).to.be.at.most(4);
    });

    for (const operation of ['list', 'restore']) {
        it(`does not read or archive State-only history during ${operation}`, async () => {
            const { event } = await save();
            const legacyKey = `history.promotion.${PROJECT}.entry.${event.id}`;
            stored.set(legacyKey, JSON.stringify(event));
            numberingFiles.delete(eventPath(event.id));
            state.get.resetHistory();
            fetchStub.resetHistory();

            if (operation === 'list') expect((await call('list')).events).to.deep.equal([]);
            else await expectError(undo(event), 404);

            expect(state.get.calledWith(legacyKey)).to.equal(false);
            expect(eventWrites().callCount).to.equal(0);
            expect(writes()).to.have.length(0);
        });
    }

    it('releases a re-reserved number when an authoritative archive wins a concurrent record retry', async () => {
        const original = await call('record', { action: 'create' });
        stored.clear();
        numberingFiles.delete(eventPath(original.event.id));
        fetchStub.resetHistory();
        fetchStub
            .withArgs(`https://files.example.com${eventPath(original.event.id)}`, sinon.match.has('method', 'PUT'))
            .callsFake(async () => {
                numberingFiles.set(eventPath(original.event.id), { body: original.event, etag: '"2"' });
                return response({}, 412);
            });

        const replay = await call('record', { action: 'create' });

        expect(replay).to.deep.equal(original);
        const ledger = numberingFiles.get(`/private/history/promotion/${PROJECT}/numbering.json`).body;
        expect(ledger).to.deep.equal({ lastVersion: 2, entries: {} });
        expect((await call('list')).events).to.deep.equal([original.event]);
        expect((await call('record', { action: 'create', requestId: 'after-replay' })).event.version).to.equal(3);
    });

    for (const extra of [{ limit: 0 }, { limit: 101 }, { cursor: 'missing' }, { query: [] }]) {
        it(`rejects invalid version list input ${JSON.stringify(extra)}`, async () => {
            await expectError(call('list', extra), 400);
        });
    }

    it('does not disclose stored fields after current or native historical access is revoked', async () => {
        await save(VARIATION);
        const denied = fetchStub.withArgs(sinon.match((url) => url.includes(`/fragments/${VARIATION}`)));
        denied.resolves(response({}, 403));
        expect((await call('list')).events).to.deep.equal([]);
        denied.callsFake(async () => response(fragments.get(VARIATION)));
        fetchStub.withArgs(sinon.match((url) => url.includes('/versions/'))).resolves(response({}, 403));
        expect((await call('list')).events).to.deep.equal([]);
    });

    it('keeps safe history for deleted targets with unavailable markers, without recreating them', async () => {
        const { event } = await save(VARIATION);
        fragments.delete(VARIATION);
        const listed = (await call('list')).events;
        expect(listed).to.have.length(1);
        expect(listed[0].unavailableFragments).to.deep.equal([VARIATION]);
        await expectError(undo(event), 404);
        expect(writes()).to.have.length(0);
    });

    it('undoes previous values, preserves unrelated current fields and tags, and records a visible restore', async () => {
        const { event } = await save(VARIATION, (fragment) => (fragment.fields[0].values = ['New']));
        fragments.get(VARIATION).fields[1].values = ['Later body'];
        fragments.get(VARIATION).tags = [{ id: 'mas:later' }];
        const result = await undo(event, ['headline']);
        expect(result.restored).to.deep.equal([VARIATION]);
        expect(fragments.get(VARIATION).fields.map((field) => field.values)).to.deep.equal([['Old'], ['Later body']]);
        expect(fragments.get(VARIATION).tags).to.deep.equal([{ id: 'mas:later' }]);
        expect(result.event.action).to.equal('restore');
        expect(result.event.changes[0]).to.include({ field: 'headline' });
        expect(result.event.changes[0].before).to.deep.equal(['New']);
        expect(result.event.changes[0].after).to.deep.equal(['Old']);
        expect(result.event.beforeSnapshot.fragments).to.have.length(1);
        expect(result.event.afterSnapshot.fragments).to.have.length(1);
        expect((await call('list')).events.map((item) => item.action)).to.include('restore');
        expect(writes()[0].args[1].headers['If-Match']).to.equal('"one"');
    });

    it('allows undoing a restore using its before snapshot', async () => {
        const { event } = await save();
        const restored = await undo(event);
        await undo(restored.event, ['@title'], { requestId: 'undo-restore' });
        expect(fragments.get(PROJECT).title).to.equal('Saved');
    });

    it('rejects stale ETags and selected fields changed again since the source entry', async () => {
        const { event } = await save();
        await expectError(undo(event, ['@title'], { expected: [{ fragmentId: PROJECT, etag: '"stale"' }] }), 409);
        fragments.get(PROJECT).title = 'Someone else';
        await expectError(undo(event), 409);
        expect(writes()).to.have.length(0);
    });

    it('only allows fields actually changed by the source entry', async () => {
        const { event } = await save();
        await expectError(undo(event, ['@description']), 400);
        await expectError(undo(event, []), 400);
        await expectError(
            undo(event, ['@title'], {
                selections: [{ fragmentId: OTHER, fields: ['@title'] }],
                expected: [{ fragmentId: OTHER, etag: '"one"' }],
            }),
            403,
        );
        expect(writes()).to.have.length(0);
    });

    it('restores raw inheritance sentinels rather than inherited display content', async () => {
        fragments.get(VARIATION).fields[0].values = [];
        const { event } = await save(VARIATION, (fragment) => (fragment.fields[0].values = ['Override']));
        await undo(event, ['headline']);
        expect(fragments.get(VARIATION).fields[0].values).to.deep.equal([]);
    });

    it('undoes newly added fields absent from the before version using empty raw values and current schema', async () => {
        const { event } = await save(VARIATION, (fragment) =>
            fragment.fields.push({
                name: 'newField',
                type: 'text',
                multiple: false,
                values: ['Added'],
            }),
        );
        expect(event.changes[0]).to.include({ field: 'newField', before: null });
        const result = await undo(event, ['newField']);
        expect(fragments.get(VARIATION).fields.find((field) => field.name === 'newField')).to.deep.equal({
            name: 'newField',
            type: 'text',
            multiple: false,
            values: [],
        });
        expect(result.event.changes[0].after).to.deep.equal([]);
        expect(fragments.get(VARIATION).fields[1].values).to.deep.equal(['Unrelated']);
    });

    it('restores fields removed by the selected save from its native before version', async () => {
        const { event } = await save(VARIATION, (fragment) => {
            fragment.fields = fragment.fields.filter((field) => field.name !== 'headline');
        });
        await undo(event, ['headline']);
        expect(fragments.get(VARIATION).fields.find((field) => field.name === 'headline').values).to.deep.equal(['Old']);
    });

    it('never creates versions on default fragments outside the promotion project', async () => {
        const parentPath = '/content/dam/mas/acom/en_US/card';
        fragments.set(OTHER, { ...makeVariation(), id: OTHER, path: parentPath });
        fragments.get(PROJECT).fields[0].values = [parentPath];
        const { event } = await save(VARIATION);
        expect(nativePosts().map(({ args: [url] }) => url)).not.to.include(
            `https://author-p22655-test.adobeaemcloud.com/adobe/sites/cf/fragments/${OTHER}/versions`,
        );
        expect(event.afterSnapshot.inheritanceUnavailable).to.deep.equal([
            { fragmentId: VARIATION, reason: 'outside-project' },
        ]);
        expect([...stored.values()].join('')).not.to.include('"fields"');
        fetchStub.withArgs(sinon.match((url) => url.includes(`/fragments/${OTHER}`))).resolves(response({}, 403));
        expect((await call('list')).events).to.have.length(1);
    });

    it('validates proposed fragment references before restore writes', async () => {
        fragments.get(PROJECT).fields[0].values = ['/content/dam/mas/acom/en_US/missing'];
        const { event } = await save(PROJECT, (fragment) => (fragment.fields[0].values = []));
        await expectError(undo(event, ['fragments']), 404);
        expect(writes()).to.have.length(0);
    });

    it('restores selected tags without changing current content', async () => {
        fragments.get(VARIATION).tags = [{ id: 'mas:old' }];
        const { event } = await save(VARIATION, (fragment) => (fragment.tags = [{ id: 'mas:new' }]));
        fragments.get(VARIATION).title = 'Later title';
        const result = await undo(event, ['@tags']);
        expect(result.restored).to.deep.equal([VARIATION]);
        expect(fragments.get(VARIATION).tags).to.deep.equal([{ id: 'mas:old' }]);
        expect(fragments.get(VARIATION).title).to.equal('Later title');
        expect(writes()).to.have.length(1);
        expect(writes()[0].args[0]).to.match(/\/tags$/);
    });

    it('reports partial content/tag failures and versions only confirmed actual changes', async () => {
        fragments.get(VARIATION).tags = [{ id: 'mas:old' }];
        const { event } = await save(VARIATION, (fragment) => {
            fragment.title = 'New';
            fragment.tags = [{ id: 'mas:new' }];
        });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/tags')),
                sinon.match.has('method', 'PUT'),
            )
            .resolves(response({}, 412));
        const result = await undo(event, ['@title', '@tags']);
        expect(result.restored).to.deep.equal([]);
        expect(result.failures[0]).to.include({ fragmentId: VARIATION, statusCode: 412, partial: true });
        expect(result.event.changes.map((change) => change.field)).to.deep.equal(['@title']);
        expect(fragments.get(VARIATION).tags).to.deep.equal([{ id: 'mas:new' }]);
        expect((await undo(event, ['@title', '@tags'])).failures).to.deep.equal(result.failures);
        expect(writes()).to.have.length(2);
    });

    it('returns versionPending with actual outcomes if post-write native capture fails', async () => {
        const { event } = await save();
        failPostWriteCapture();
        const error = await expectError(undo(event), 503);
        expect(error.result).to.include({ versionPending: true });
        expect(error.result.restored).to.deep.equal([PROJECT]);
        expect(error.result.failures).to.deep.equal([]);
        expect(error.message).not.to.include('audit');
        await expectError(undo(event), 409);
        expect(writes()).to.have.length(1);
    });

    for (const { expectedEtag, message } of [
        { expectedEtag: '"one"', message: 'Fragment changed; reload before restoring' },
        {
            expectedEtag: '"after-restore"',
            message: 'Selected fields changed since this version; review newer changes before restoring',
        },
    ]) {
        it(`rejects a pending restore retry after guard expiry with expected ETag ${expectedEtag}`, async () => {
            const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
            const { event } = await save();
            failPostWriteCapture();
            await expectError(undo(event), 503);
            const path = `/private/history/promotion/${PROJECT}/numbering.json`;
            const [requestId] = Object.keys(numberingFiles.get(path).body.entries);
            const key = `history.promotion.${PROJECT}.request.${requestId}`;
            expect(JSON.parse(stored.get(key)).versionPending).to.equal(true);
            sinon.assert.calledWith(state.put, key, sinon.match.string, { ttl: 7 * 86400 });
            const captures = nativePosts().length;
            clock.tick(8 * 86400000);
            stored.delete(key);
            fetchStub
                .withArgs(`https://author-p22655-test.adobeaemcloud.com/adobe/sites/cf/fragments/${PROJECT}`)
                .resolves(response(fragments.get(PROJECT), 200, '"after-restore"'));

            const error = await expectError(
                undo(event, ['@title'], { expected: [{ fragmentId: PROJECT, etag: expectedEtag }] }),
                409,
            );

            expect(error.message).to.equal(message);
            expect(fragments.get(PROJECT).title).to.equal('Project');
            expect(writes()).to.have.length(1);
            expect(nativePosts()).to.have.length(captures);
        });
    }

    it('stops starting draft writes at the time budget and records completed restores', async () => {
        const first = (await save()).event;
        const second = (await save(VARIATION, undefined, { requestId: 'variation-save' })).event;
        const combined = {
            ...first,
            changes: [...first.changes, ...second.changes],
            beforeSnapshot: { fragments: [...first.beforeSnapshot.fragments, ...second.beforeSnapshot.fragments] },
            afterSnapshot: { fragments: [...first.afterSnapshot.fragments, ...second.afterSnapshot.fragments] },
        };
        numberingFiles.get(eventPath(first.id)).body = combined;
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                fragments.set(PROJECT, { ...fragments.get(PROJECT), ...JSON.parse(options.body) });
                clock.tick(25000);
                return response(fragments.get(PROJECT));
            });

        const result = await undo(combined, ['@title'], {
            selections: [PROJECT, VARIATION].map((fragmentId) => ({ fragmentId, fields: ['@title'] })),
            expected: [PROJECT, VARIATION].map((fragmentId) => ({ fragmentId, etag: '"one"' })),
        });

        expect(result.restored).to.deep.equal([PROJECT]);
        expect(result.failures).to.deep.equal([
            { fragmentId: VARIATION, statusCode: 424, error: 'Not attempted before restore time budget' },
        ]);
        expect(result.event.changes.map((change) => change.fragmentId)).to.deep.equal([PROJECT]);
        expect(fragments.get(VARIATION).title).to.equal('Saved');
        expect(writes()).to.have.length(1);
    });

    it('does not start draft writes when preparation exhausts the request time budget', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                const versionId = remember();
                clock.tick(50000);
                return response({}, 201, null, { location: `${new URL(url).pathname}/${versionId}` });
            });

        const failure = await expectError(undo(event), 503);

        expect(failure.message).to.include('time budget exhausted');
        expect(writes()).to.have.length(0);
    });

    it('reconciles an expired pending restore without repeating its draft writes', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        failPostWriteCapture();
        await expectError(undo(event), 503);
        await expectError(undo(event), 409);

        clock.tick(70000);
        const result = await undo(event);

        expect(result.restored).to.deep.equal([PROJECT]);
        expect(result.event.changes[0]).to.include({ field: '@title', before: 'Saved', after: 'Project' });
        expect(result.event).not.to.have.property('lockedUntil');
        expect(await undo(event)).to.deep.equal(result);
        expect(writes()).to.have.length(1);
    });

    it('reuses checkpointed native versions after interrupted catalog persistence', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const failedWrites = eventWrites();
        failedWrites.resolves(response({}, 503));
        await expectError(undo(event), 503);
        const captures = nativePosts().length;

        failedWrites.resetBehavior();
        clock.tick(70000);
        const result = await undo(event);

        expect(result.event.action).to.equal('restore');
        expect(nativePosts()).to.have.length(captures);
        expect(writes()).to.have.length(1);
    });

    it('reconciles an already recorded restore after its final guard update failed', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const put = state.put;
        let unavailable = true;
        state.put = async (key, value, options) => {
            if (unavailable && JSON.parse(value).versionPending === false) throw new Error('State unavailable');
            return put(key, value, options);
        };
        await expectError(undo(event), 503);
        const captures = nativePosts().length;

        unavailable = false;
        clock.tick(70000);
        const result = await undo(event);

        expect(result.restored).to.deep.equal([PROJECT]);
        expect(result.event.action).to.equal('restore');
        expect(nativePosts()).to.have.length(captures);
        expect(writes()).to.have.length(1);
    });

    it('repairs restore indexing after a durable event write without losing its leased number', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        const pageWrites = fetchStub.withArgs(
            sinon.match((url) => url.endsWith('/index-0.json')),
            sinon.match.has('method', 'PUT'),
        );
        pageWrites.resolves(response({}, 503));
        await expectError(undo(event), 503);
        expect((await call('list')).events.map((item) => item.action)).to.deep.equal(['save']);
        pageWrites.resetBehavior();
        clock.tick(70000);
        const result = await undo(event);
        expect(result.event.version).to.equal(2);
        expect((await call('list')).events.map((item) => item.action)).to.deep.equal(['restore', 'save']);
        expect(writes()).to.have.length(1);
        expect(numberingFiles.get(`/private/history/promotion/${PROJECT}/numbering.json`).body.entries).to.deep.equal({});
    });

    it('records only confirmed partial changes when reconciling an interrupted content and tag restore', async () => {
        fragments.get(VARIATION).tags = [{ id: 'mas:old' }];
        const { event } = await save(VARIATION, (fragment) => {
            fragment.title = 'New';
            fragment.tags = [{ id: 'mas:new' }];
        });
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/tags')),
                sinon.match.has('method', 'PUT'),
            )
            .resolves(response({}, 503));
        await expectError(undo(event, ['@title', '@tags']), 503);
        const draftWrites = writes().length;

        clock.tick(70000);
        const result = await undo(event, ['@title', '@tags']);

        expect(result.restored).to.deep.equal([]);
        expect(result.failures[0]).to.include({ fragmentId: VARIATION, partial: true });
        expect(result.event.changes.map((change) => change.field)).to.deep.equal(['@title']);
        expect(writes()).to.have.length(draftWrites);
    });

    it('rechecks historical access before reconciling an interrupted restore', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        eventWrites().resolves(response({}, 503));
        await expectError(undo(event), 503);
        fetchStub
            .withArgs(sinon.match((url) => url.includes('/versions/') && !url.endsWith('/versions')))
            .resolves(response({}, 403));

        clock.tick(70000);
        await expectError(undo(event), 403);

        expect(writes()).to.have.length(1);
    });

    it('does not finalize an expired pending restore while its accepted draft is still unconfirmed', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .rejects(new Error('Connection lost'));
        await expectError(undo(event), 503);

        clock.tick(70000);
        const failure = await expectError(undo(event), 503);

        expect(failure.result.versionPending).to.equal(true);
        expect(writes()).to.have.length(1);
        expect((await call('list')).events.map((entry) => entry.id)).to.deep.equal([event.id]);
    });

    it('does not reconcile unrelated changes into an expired pending restore', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        failPostWriteCapture();
        await expectError(undo(event), 503);
        fragments.get(PROJECT).description = 'Changed by another editor';

        clock.tick(70000);
        const failure = await expectError(undo(event), 503);

        expect(failure.result.versionPending).to.equal(true);
        expect(writes()).to.have.length(1);
        expect((await call('list')).events).to.have.length(1);
    });

    it('claims pending reconciliation exclusively across simultaneous retries', async () => {
        const { event } = await save();
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        failPostWriteCapture();
        await expectError(undo(event), 503);

        clock.tick(70000);
        const results = await Promise.allSettled([undo(event), undo(event)]);

        expect(results.filter((result) => result.status === 'fulfilled')).to.have.length(1);
        expect(results.find((result) => result.status === 'rejected').reason.statusCode).to.equal(409);
        expect(writes()).to.have.length(1);
        expect((await call('list')).events.filter((entry) => entry.action === 'restore')).to.have.length(1);
    });

    it('reports a tag-only write as partial if its result cannot be read back', async () => {
        const { event } = await save(VARIATION, (fragment) => (fragment.tags = [{ id: 'mas:new' }]));
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/tags')),
                sinon.match.has('method', 'DELETE'),
            )
            .callsFake(async () => {
                fragments.get(VARIATION).tags = [];
                fetchStub.withArgs(sinon.match((url) => url.endsWith(`/${VARIATION}`))).resolves(response({}, 403));
                return response({});
            });
        const error = await expectError(undo(event, ['@tags']), 503);
        expect(error.result.versionPending).to.equal(true);
        expect(error.result.failures[0]).to.include({ fragmentId: VARIATION, partial: true });
    });

    it('stops a multi-fragment restore after failure and reports confirmed and unattempted targets', async () => {
        const first = (await save(PROJECT)).event;
        const second = (await save(VARIATION, undefined, { requestId: 'variation-save' })).event;
        fragments.set(OTHER, { ...makeVariation(), id: OTHER, path: `${variationPath}-2` });
        const third = (await save(OTHER, undefined, { requestId: 'other-save' })).event;
        const combined = {
            ...first,
            changes: [...first.changes, ...second.changes, ...third.changes],
            beforeSnapshot: { fragments: [first, second, third].flatMap((event) => event.beforeSnapshot.fragments) },
            afterSnapshot: { fragments: [first, second, third].flatMap((event) => event.afterSnapshot.fragments) },
        };
        numberingFiles.get(eventPath(first.id)).body = combined;
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${VARIATION}`)),
                sinon.match.has('method', 'PUT'),
            )
            .resolves(response({}, 412));
        const result = await undo(combined, ['@title'], {
            selections: [PROJECT, VARIATION, OTHER].map((fragmentId) => ({ fragmentId, fields: ['@title'] })),
            expected: [PROJECT, VARIATION, OTHER].map((fragmentId) => ({ fragmentId, etag: '"one"' })),
        });
        expect(result.restored).to.deep.equal([PROJECT]);
        expect(result.failures.map(({ fragmentId, statusCode }) => [fragmentId, statusCode])).to.deep.equal([
            [VARIATION, 412],
            [OTHER, 424],
        ]);
        expect(result.event.changes.map((change) => change.fragmentId)).to.deep.equal([PROJECT]);
        expect(fragments.get(OTHER).title).to.equal('Saved');
        expect(writes()).to.have.length(2);
    });

    it('does not attribute unrelated concurrent changes after a restore write to that restore', async () => {
        const { event } = await save(VARIATION);
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${VARIATION}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                fragments.set(VARIATION, {
                    ...fragments.get(VARIATION),
                    ...JSON.parse(options.body),
                    description: 'Concurrent',
                });
                return response(fragments.get(VARIATION));
            });
        const error = await expectError(undo(event), 409);
        expect(error.message).to.equal('Unrelated content changed before version capture');
        expect(error.result.restored).to.deep.equal([VARIATION]);
        expect(error.result).not.to.have.property('versionPending');
        const replay = await expectError(undo(event), 409);
        expect(replay.message).to.equal(error.message);
        expect(replay.result).to.deep.equal(error.result);
        expect(writes()).to.have.length(1);
        expect((await call('list')).events).to.have.length(1);
    });

    it('reports pending outcomes if a post-write conflict cannot be persisted for safe replay', async () => {
        const { event } = await save(VARIATION);
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${VARIATION}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                fragments.set(VARIATION, {
                    ...fragments.get(VARIATION),
                    ...JSON.parse(options.body),
                    description: 'Concurrent',
                });
                return response(fragments.get(VARIATION));
            });
        const put = state.put;
        state.put = async (key, value, options) => {
            if (JSON.parse(value).conflict) throw new Error('State unavailable');
            return put(key, value, options);
        };

        const error = await expectError(undo(event), 503);

        expect(error.result).to.include({ versionPending: true });
        expect(error.result.restored).to.deep.equal([VARIATION]);
        expect(writes()).to.have.length(1);
    });

    it('keeps bounded polling for eventual consistency after successful restore writes', async () => {
        const { event } = await save();
        let visible = false;
        let pending;
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                pending = JSON.parse(options.body);
                return response({});
            });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match((options) => !options.method),
            )
            .callsFake(async () => {
                if (pending && visible) fragments.set(PROJECT, { ...fragments.get(PROJECT), ...pending });
                if (pending) visible = true;
                return response(fragments.get(PROJECT));
            });
        expect((await undo(event)).restored).to.deep.equal([PROJECT]);
    });

    it("does not record another editor's selected-field values after an unconfirmed restore", async () => {
        const { event } = await save();
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                fragments.set(PROJECT, { ...fragments.get(PROJECT), ...JSON.parse(options.body), title: 'Concurrent title' });
                return response({});
            });

        const error = await expectError(undo(event), 409);

        expect(error.message).to.equal('Selected fields changed during restore');
        expect((await call('list')).events.map((entry) => entry.id)).to.deep.equal([event.id]);
        expect((await expectError(undo(event), 409)).message).to.equal(error.message);
        expect(fragments.get(PROJECT).title).to.equal('Concurrent title');
    });

    it('reconciles an accepted restore whose response was lost before recording its outcome', async () => {
        const { event } = await save();
        let pending;
        let reads = 0;
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .callsFake(async (url, options) => {
                pending = JSON.parse(options.body);
                throw new Error('Connection lost after accepting the draft');
            });
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match((options) => !options.method),
            )
            .callsFake(async () => {
                if (pending && ++reads >= 3) fragments.set(PROJECT, { ...fragments.get(PROJECT), ...pending });
                return response(fragments.get(PROJECT));
            });

        const result = await undo(event);

        expect(result.event.changes[0]).to.include({ field: '@title', before: 'Saved', after: 'Project' });
        expect((await call('list')).events.map((entry) => entry.action)).to.deep.equal(['restore', 'save']);
        expect(writes()).to.have.length(1);
    });

    it('keeps an uncertain restore pending when the accepted draft is not yet visible', async () => {
        const { event } = await save();
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith(`/${PROJECT}`)),
                sinon.match.has('method', 'PUT'),
            )
            .rejects(new Error('Connection lost'));

        const error = await expectError(undo(event), 503);

        expect(error.result.versionPending).to.equal(true);
        expect((await expectError(undo(event), 409)).result.versionPending).to.equal(true);
        expect(writes()).to.have.length(1);
    });

    it('claims a restore across concurrent requests before either can write the draft', async () => {
        const { event } = await save();
        let release;
        const bothCaptured = new Promise((resolve) => (release = resolve));
        let captures = 0;
        fetchStub
            .withArgs(
                sinon.match((url) => url.endsWith('/versions')),
                sinon.match.has('method', 'POST'),
            )
            .callsFake(async (url) => {
                const versionId = remember();
                if (++captures <= 2) {
                    if (captures === 2) release();
                    await bothCaptured;
                }
                return response({}, 201, null, { location: `${new URL(url).pathname}/${versionId}` });
            });

        const results = await Promise.allSettled([undo(event), undo(event)]);

        expect(results.filter((result) => result.status === 'fulfilled')).to.have.length(1);
        const rejected = results.find((result) => result.status === 'rejected');
        expect(rejected.reason.statusCode).to.equal(409);
        expect(writes()).to.have.length(1);
        expect((await undo(event)).restored).to.deep.equal([PROJECT]);
    });

    it('blocks replay disclosure when historical access has been revoked', async () => {
        const { event } = await save(VARIATION);
        await undo(event);
        fetchStub.withArgs(sinon.match((url) => url.includes(`/fragments/${VARIATION}`))).resolves(response({}, 403));
        await expectError(undo(event), 403);
    });

    it('returns versionPending if catalog persistence fails after confirmed restore writes', async () => {
        const { event } = await save();
        eventWrites().resolves(response({}, 503));
        const error = await expectError(undo(event), 503);
        expect(error.result.versionPending).to.equal(true);
        expect(error.result.restored).to.deep.equal([PROJECT]);
    });

    it('requires verified IMS identity and trusted write group membership', async () => {
        allowed = false;
        await expectError(call('record', { action: 'create' }), 401);
        allowed = true;
        roles = [];
        await expectError(call('record', { action: 'create' }), 403);
        expect((await call('list')).events).to.deep.equal([]);
        cachedMembers = null;
        await expectError(call('record', { action: 'create' }), 503);
    });

    it('allows editors to record but restricts restore to power users or admins', async () => {
        roles = ['GRP-ODIN-MAS-PROMO-EDITORS'];
        const { event } = await save();
        await expectError(undo(event), 403);
        roles = ['GRP-ODIN-MAS-PROMO-POWERUSERS'];
        expect((await undo(event)).restored).to.deep.equal([PROJECT]);
    });

    it('keeps backend Restore permissions aligned with Studio group names', async () => {
        const source = readFileSync(resolve(__dirname, '../../../../studio/src/groups.js'), 'utf8');
        const studioGroups = Object.fromEntries(
            [...source.matchAll(/^const (MAS_ADMIN_GROUP|MAS_PROMO_(?:EDITORS|POWERUSERS)_GROUP) = '([^']+)';$/gm)].map(
                ([, name, value]) => [name, value],
            ),
        );
        expect(studioGroups).to.have.all.keys('MAS_ADMIN_GROUP', 'MAS_PROMO_EDITORS_GROUP', 'MAS_PROMO_POWERUSERS_GROUP');
        for (const [groups, permitted] of [
            [[studioGroups.MAS_ADMIN_GROUP], true],
            [[studioGroups.MAS_PROMO_POWERUSERS_GROUP], true],
            [[studioGroups.MAS_PROMO_POWERUSERS_GROUP.toLowerCase()], true],
            [[studioGroups.MAS_PROMO_EDITORS_GROUP], false],
            [['GRP-ODIN-MAS-ACOM-POWERUSERS'], false],
            [[], false],
        ]) {
            roles = groups;
            if (permitted) await authorizeWrite(state, profile.email, 'restore');
            else await expectError(authorizeWrite(state, profile.email, 'restore'), 403);
        }
    });

    for (const extra of [
        { rootId: '../root' },
        { targetId: 'not-an-id' },
        { requestId: '' },
        { action: 'publish' },
        { beforeVersionId: '../version' },
        { completionEtag: '*' },
        { __ow_method: 'get' },
    ]) {
        it(`rejects invalid external input ${JSON.stringify(extra)}`, async () => {
            await expectError(call('record', { action: 'create', ...extra }), extra.__ow_method ? 405 : 400);
            expect(writes()).to.have.length(0);
        });
    }

    it('rejects invalid configured AEM endpoints and does not send authorization to them', async () => {
        await expectError(call('list', { odinEndpoint: 'http://attacker.example.com/path' }), 500);
        await expectError(call('list', { odinEndpoint: 'https://attacker.example.com' }), 500);
        expect(fetchStub.getCalls().some(({ args: [url] }) => url.includes('attacker'))).to.equal(false);
    });
});

async function expectError(promise, statusCode) {
    try {
        await promise;
        expect.fail('Expected rejection');
    } catch (error) {
        expect(error.statusCode, error.message).to.equal(statusCode);
        return error;
    }
}
