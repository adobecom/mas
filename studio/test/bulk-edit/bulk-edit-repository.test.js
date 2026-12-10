import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import Store from '../../src/store.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import { Fragment } from '../../src/aem/fragment.js';
import { BULK_PUBLISH_PROJECT_MODEL_ID } from '../../src/constants.js';
import { trackPendingProject } from '../../src/common/utils/project-list-utils.js';
import {
    buildBulkEditReplaceRequest,
    searchBulkEditFragmentPages,
    getBulkEditProjectsPath,
    isBulkEditProjectTitleTaken,
    isValidBulkEditProjectTitle,
    loadBulkEditProjects,
    prepareBulkEditReplacement,
    startBulkEditReplacement,
    readBulkEditOperation,
    pollBulkEditOperation,
    submitBulkEditOperationAction,
    publishBulkEditProject,
    createBulkEditPublishProject,
    buildBulkEditConfigurationFields,
} from '../../src/bulk-edit/bulk-edit-repository.js';

describe('Bulk Edit API requests', () => {
    let sandbox;
    let meta;
    let storedToken;
    let ims;
    let previousIms;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        meta = document.createElement('meta');
        meta.name = 'io-base-url';
        meta.content = 'https://14257-masstudio-stage.adobeioruntime.net/api/v1/web/MerchAtScaleStudio';
        document.head.append(meta);
        storedToken = sandbox.stub(sessionStorage, 'getItem').withArgs('masAccessToken').returns('stored-token');
        ims = sandbox.stub().returns({ token: 'ims-token' });
        previousIms = Object.getOwnPropertyDescriptor(window, 'adobeIMS');
        Object.defineProperty(window, 'adobeIMS', { configurable: true, value: { getAccessToken: ims } });
    });

    afterEach(() => {
        meta.remove();
        sandbox.restore();
        if (previousIms) Object.defineProperty(window, 'adobeIMS', previousIms);
        else delete window.adobeIMS;
    });

    it('prepares an authenticated dry-run request using the configured IO deployment without sending it', () => {
        const fetch = sandbox.stub(window, 'fetch');
        const request = buildBulkEditReplaceRequest('find-job-id');
        expect(request).to.deep.equal({
            url: `${meta.content}/bulk-edit-replace`,
            init: {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer stored-token',
                    'x-gw-ims-org-id': '3B962FB55F5F922E0A495C88',
                },
                body: JSON.stringify({ findJobId: 'find-job-id', dryRun: true }),
            },
        });
        expect(ims.called).to.be.false;
        expect(fetch.called).to.be.false;
    });

    it('falls back to the IMS token when there is no session token', () => {
        storedToken.returns(null);
        const { init } = buildBulkEditReplaceRequest('find-job-id');
        expect(init.headers.Authorization).to.equal('Bearer ims-token');
    });

    it('prepares live mode only when explicitly requested', () => {
        const { init } = buildBulkEditReplaceRequest('find-job-id', { dryRun: false });
        expect(JSON.parse(init.body)).to.deep.equal({ findJobId: 'find-job-id', dryRun: false });
    });

    it('reports a missing backend Find job ID', () => {
        expect(() => buildBulkEditReplaceRequest('')).to.throw('A completed backend Find job ID is required.');
    });

    it('reports missing IO configuration', () => {
        meta.remove();
        expect(() => buildBulkEditReplaceRequest('find-job-id')).to.throw('Studio IO base URL is not configured.');
    });

    it('reports missing credentials', () => {
        storedToken.returns(null);
        ims.returns(undefined);
        expect(() => buildBulkEditReplaceRequest('find-job-id')).to.throw('An IMS access token is required');
    });

    const ready = {
        jobId: 'find-job',
        status: 'DONE',
        done: true,
        exportReady: true,
        exports: { json: 'https://files.example.com/find.json' },
    };
    const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
    const operation = (overrides = {}) => ({
        operationId: 'operation-1',
        status: 'APPLIED',
        phase: 'READY',
        total: 1,
        applied: 1,
        restored: 0,
        skipped: 0,
        failed: 0,
        conflicts: 0,
        unknown: 0,
        restorationComplete: false,
        publicationBlocked: false,
        undoAvailable: true,
        expiresAt: '2099-12-01T10:00:00Z',
        workerLeaseUntil: null,
        items: [
            {
                id: 'chosen',
                path: '/content/dam/mas/acom/en_US/chosen',
                etag: '"applied"',
                applyStatus: 'APPLIED',
                restoreStatus: 'PENDING',
                eligible: true,
                changed: false,
                metadataUnavailable: false,
            },
        ],
        ...overrides,
    });
    const findOptions = {
        query: 'high school',
        replace: 'university',
        surface: 'acom',
        locale: 'en_US',
        tags: ['mas:market_segments/edu'],
        status: ['PUBLISHED', 'MODIFIED'],
    };

    const applyOptions = {
        findText: ' school ',
        replaceText: 'university',
        searchFields: ['productDescription', 'tags'],
        matchCase: true,
        selectedFragments: new Map([['chosen', { id: 'chosen', path: '/content/dam/mas/acom/en_US/chosen' }]]),
    };

    it('prepares exact Find intent, uploads only selected editable matches, then explicitly starts a live Replace', async () => {
        const signal = new AbortController().signal;
        const value = 'school, "offer"\n<p>school</p>';
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(
            response({
                items: [
                    {
                        ...applyOptions.selectedFragments.get('chosen'),
                        locale: 'en_US',
                        etag: '"e1"',
                        status: 'MODIFIED',
                        matches: [
                            { field: 'description', value },
                            { field: 'tags', value: 'school' },
                        ],
                    },
                    { id: 'not-selected', matches: [{ field: 'description', value: 'school' }] },
                ],
            }),
        );
        fetch.onCall(3).resolves(response({ total: 1 }));
        fetch.onCall(4).resolves(response({ operationId: 'operation-1', status: 'APPLY_QUEUED' }));
        const prepared = await prepareBulkEditReplacement(applyOptions, signal);
        expect(prepared).to.deep.equal({ findJobId: 'find-job', fragmentIds: ['chosen'] });
        expect(JSON.parse(fetch.firstCall.args[1].body)).to.deep.equal({
            surface: 'acom',
            locale: ['en_US'],
            find: 'school',
            replace: 'university',
            searchIn: ['productDescription'],
            matchCase: true,
            forceRefresh: true,
        });
        expect(fetch.getCall(2).args[1].headers).to.equal(undefined);
        const upload = fetch.getCall(3).args;
        expect(upload[0]).to.equal(`${meta.content}/bulk-edit-find?jobId=find-job`);
        expect(upload[1].headers['Content-Type']).to.equal('text/csv');
        expect(upload[1].body).to.equal(
            'fragment_id,path,locale,field,find,etag,status\n' +
                'chosen,/content/dam/mas/acom/en_US/chosen,en_US,description,"school, ""offer""\n<p>school</p>","""e1""",MODIFIED\n',
        );
        expect(fetch.calledWithMatch(sinon.match(/bulk-edit-replace/))).to.be.false;
        expect(
            await startBulkEditReplacement(prepared.findJobId, { projectId: 'project', requestId: 'request-1' }, signal),
        ).to.deep.equal({ operationId: 'operation-1', status: 'APPLY_QUEUED' });
        expect(JSON.parse(fetch.lastCall.args[1].body)).to.deep.equal({
            findJobId: 'find-job',
            dryRun: false,
            undoEnabled: true,
            projectId: 'project',
            requestId: 'request-1',
        });
    });

    it('persists configuration and compact execution intent, never browser content or operation reports', () => {
        const execution = {
            phase: 'applying',
            requestId: 'request-1',
            findJobId: 'find-job',
            fragmentIds: ['chosen'],
            operationId: 'operation-1',
            inspectionId: 'inspection-1',
            acknowledgeChanges: true,
            bulkPublishProjectId: 'publish-1',
            bulkPublishProjectPath: '/publish-1',
            error: null,
        };
        const fields = buildBulkEditConfigurationFields({
            ...applyOptions,
            fragmentVersions: new Map([['chosen', { snapshot: { fields: ['private baseline'] } }]]),
            execution: { ...execution, items: operation().items, snapshot: { title: 'Private baseline' }, outcomes: [] },
            operation: operation(),
        });
        const saved = JSON.parse(fields.find(({ name }) => name === 'items').values[0]);
        expect(saved.execution).to.deep.equal(execution);
        expect(saved.selection).to.deep.equal([...applyOptions.selectedFragments.values()]);
        expect(saved).not.to.have.property('fragmentVersions');
        expect(JSON.stringify(fields)).not.to.include('baseline');
        expect(saved).not.to.have.property('operation');
    });

    it('reads uncached authoritative status and refreshes credentials for each action', async () => {
        const fetch = sandbox.stub(window, 'fetch').callsFake(async (url, init) => {
            if (init.method === 'POST') return response({ accepted: true });
            expect(url).to.equal(`${meta.content}/bulk-edit-undo?operationId=operation-1`);
            expect(init.cache).to.equal('no-store');
            return response(operation());
        });
        const signal = new AbortController().signal;
        expect(await readBulkEditOperation('operation-1', signal)).to.deep.equal(operation());
        storedToken.returns('renewed-token');
        await submitBulkEditOperationAction(
            'operation-1',
            'undo',
            { inspectionId: 'inspection-1', acknowledgeChanges: true },
            signal,
        );
        expect(fetch.lastCall.args[0]).to.equal(`${meta.content}/bulk-edit-undo`);
        expect(fetch.lastCall.args[1].headers.Authorization).to.equal('Bearer renewed-token');
        expect(JSON.parse(fetch.lastCall.args[1].body)).to.deep.equal({
            operationId: 'operation-1',
            action: 'undo',
            inspectionId: 'inspection-1',
            acknowledgeChanges: true,
        });
    });

    it('rejects mismatched identities, missing items, and unknown status rather than trusting a report', async () => {
        const fetch = sandbox.stub(window, 'fetch');
        for (const invalid of [
            operation({ operationId: 'another-operation' }),
            operation({ items: undefined }),
            operation({ status: 'DONE' }),
        ]) {
            fetch.callsFake(async () => response(invalid));
            const error = await readBulkEditOperation('operation-1', new AbortController().signal).catch((failure) => failure);
            expect(error.message).to.include('invalid operation status');
        }
    });

    it('polls past accepted work and count completion until the backend reports a terminal state', async () => {
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const updates = [
            operation({ status: 'UNDO_QUEUED', phase: 'UNDO', restored: 1, publicationBlocked: true }),
            operation({ status: 'RESTORED', phase: 'RESTORED', restored: 1, restorationComplete: true, undoAvailable: false }),
        ];
        sandbox.stub(window, 'fetch').callsFake(async () => ({ ok: true, json: async () => updates.shift() }));
        const onProgress = sandbox.spy();
        const pending = pollBulkEditOperation('operation-1', new AbortController().signal, onProgress);
        await clock.tickAsync(0);
        expect(onProgress.calledOnce).to.be.true;
        await clock.tickAsync(1000);
        expect((await pending).restorationComplete).to.be.true;
        expect(onProgress.calledTwice).to.be.true;
        expect(clock.countTimers()).to.equal(0);
    });

    it('returns stalled lease and dispatch failures for explicit recovery without polling indefinitely', async () => {
        const fetch = sandbox.stub(window, 'fetch');
        for (const stalled of [
            operation({ status: 'APPLY_RUNNING', phase: 'APPLY', workerLeaseUntil: new Date(Date.now() - 1000).toISOString() }),
            operation({ status: 'APPLY_QUEUED', phase: 'APPLY', error: 'Worker dispatch failed' }),
        ]) {
            fetch.callsFake(async () => response(stalled));
            expect(await pollBulkEditOperation('operation-1', new AbortController().signal, () => {})).to.deep.equal(stalled);
        }
        expect(fetch.callCount).to.equal(2);
    });

    it('rejects empty or non-actionable selected results without uploading or replacing', async () => {
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(response({ items: [{ id: 'other', matches: [{ field: 'description', value: 'school' }] }] }));
        try {
            await prepareBulkEditReplacement(applyOptions, new AbortController().signal);
            expect.fail('Expected no-action selection rejection');
        } catch (error) {
            expect(error.message).to.include('No editable matches');
        }
        expect(fetch.callCount).to.equal(3);
    });

    it('reports a rejected selection upload before any live replacement can start', async () => {
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(
            response({
                items: [
                    {
                        ...applyOptions.selectedFragments.get('chosen'),
                        locale: 'en_US',
                        etag: 'e1',
                        matches: [{ field: 'description', value: 'school' }],
                    },
                ],
            }),
        );
        fetch.onCall(3).resolves(new Response('invalid subset', { status: 400 }));
        try {
            await prepareBulkEditReplacement(applyOptions, new AbortController().signal);
            expect.fail('Expected upload failure');
        } catch (error) {
            expect(error.message).to.include('selection upload request failed: 400');
        }
        expect(fetch.callCount).to.equal(4);
    });

    it('publishes the saved selected-path project with expansion off and verifies terminal status', async () => {
        const project = new FragmentStore(
            new Fragment({
                id: 'project',
                fields: [{ name: 'fragments', values: ['/selected'] }],
            }),
        );
        const refreshFragment = sandbox.stub().callsFake(async () =>
            project.refreshFrom({
                id: 'project',
                fields: [{ name: 'status', values: ['Published'] }],
            }),
        );
        const fetch = sandbox.stub(window, 'fetch');
        fetch
            .onFirstCall()
            .resolves(response({ entries: [JSON.stringify({ path: '/selected', versionId: 'v1', wasPublished: true })] }));
        fetch.onSecondCall().resolves(response({ accepted: true }));
        await publishBulkEditProject(project, { refreshFragment }, new AbortController().signal);
        expect(fetch.firstCall.args[0]).to.equal(`${meta.content}/bulk-save-snapshot`);
        expect(JSON.parse(fetch.firstCall.args[1].body)).to.deep.equal({ projectId: 'project' });
        expect(fetch.secondCall.args[0]).to.equal(`${meta.content}/bulk-publish`);
        expect(JSON.parse(fetch.secondCall.args[1].body)).to.deep.equal({
            projectId: 'project',
            publishedBy: '',
            includeVariations: false,
            includeCards: false,
            publishReferences: false,
        });
        expect(refreshFragment.calledOnceWithExactly(project, { skipPromoMerge: true, skipReferences: true })).to.be.true;
    });

    it('does not report accepted-but-partial publication as success', async () => {
        const project = new FragmentStore(
            new Fragment({
                id: 'project',
                fields: [{ name: 'fragments', values: ['/selected'] }],
            }),
        );
        const refreshFragment = sandbox.stub().callsFake(async () =>
            project.refreshFrom({
                id: 'project',
                fields: [{ name: 'status', values: ['Partially published'] }],
            }),
        );
        const fetch = sandbox.stub(window, 'fetch');
        fetch
            .onFirstCall()
            .resolves(response({ entries: [JSON.stringify({ path: '/selected', versionId: 'v1', wasPublished: true })] }));
        fetch.onSecondCall().resolves(response({ accepted: true }));
        try {
            await publishBulkEditProject(project, { refreshFragment }, new AbortController().signal);
            expect.fail('Expected partial publication failure');
        } catch (error) {
            expect(error.message).to.include('partially published');
        }
    });

    it('creates a standard Bulk Publish project with the current title and only the selected paths', async () => {
        const project = new FragmentStore(
            new Fragment({ id: 'find-project', fields: [{ name: 'title', values: ['School-MWPW-191345'] }] }),
        );
        const selected = new Map([
            ['chosen', { id: 'chosen', path: '/content/dam/mas/acom/en_US/chosen' }],
            ['hidden', { id: 'hidden', path: '/content/dam/mas/acom/fr_FR/hidden' }],
        ]);
        const createFragment = sandbox.stub();
        createFragment.callsFake(async (payload) => ({
            id: 'publish-project',
            path: `${payload.parentPath}/${payload.name}`,
            fields: payload.fields,
        }));
        const repository = {
            createFragment,
            getBulkPublishParentPath: sandbox.stub().returns('/content/dam/mas/acom/bulk-publish-projects'),
        };
        const linked = await createBulkEditPublishProject(project, selected, repository, new AbortController().signal);
        const payload = createFragment.firstCall.args[0];
        expect(payload.title).to.equal('School-MWPW-191345');
        expect(payload.name).to.equal('school-mwpw-191345');
        expect(payload.modelId).to.equal(BULK_PUBLISH_PROJECT_MODEL_ID);
        expect(repository.getBulkPublishParentPath.calledOnceWithExactly('acom')).to.be.true;
        expect(linked.id).to.equal('publish-project');
        expect(linked.get().getFieldValues('fragments')).to.deep.equal([...selected.values()].map(({ path }) => path));
        expect(linked.get().getFieldValues('locales')).to.deep.equal([]);
        expect(JSON.parse(linked.get().getFieldValue('items'))).to.deep.equal(
            [...selected.values()].map(({ path }) => ({ path, type: 'fragment', status: 'resolved' })),
        );
    });

    it('does not dispatch publication when the revert snapshot is incomplete or failed', async () => {
        const project = new FragmentStore(
            new Fragment({ id: 'project', fields: [{ name: 'fragments', values: ['/selected'] }] }),
        );
        const fetch = sandbox.stub(window, 'fetch');
        for (const snapshot of [
            { entries: [] },
            { entries: [JSON.stringify({ path: '/other', versionId: 'v1', wasPublished: true })] },
            { entries: [JSON.stringify({ path: '/selected', wasPublished: true })] },
            { entries: [], lastError: 'Snapshot service failed' },
        ]) {
            fetch.resolves(response(snapshot));
            try {
                await publishBulkEditProject(project, {}, new AbortController().signal);
                expect.fail('Expected incomplete snapshot failure');
            } catch (error) {
                expect(error.message).to.match(/snapshot|Snapshot/);
            }
        }
        expect(fetch.calledWithMatch(sinon.match(/bulk-publish$/))).to.be.false;
    });

    it('starts Find, polls with IMS credentials, and downloads complete fragments without leaking credentials', async () => {
        const controller = new AbortController();
        const items = [
            { id: 'parent', path: '/content/dam/mas/acom/en_US/parent', fields: [], matches: [{ field: 'title' }] },
            { id: 'child', path: '/content/dam/mas/acom/en_US/child', fields: [] },
            { id: 'last', path: '/content/dam/mas/acom/en_US/last', fields: [] },
        ];
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job', reused: true }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(response({ items }));
        const iterator = searchBulkEditFragmentPages(findOptions, 2, controller);
        expect((await iterator.next()).value).to.deep.equal(items.slice(0, 2));
        expect((await iterator.next()).value).to.deep.equal(items.slice(2));
        expect((await iterator.next()).done).to.be.true;
        expect(fetch.callCount).to.equal(3);
        expect(fetch.firstCall.args[0]).to.equal(`${meta.content}/bulk-edit-find`);
        expect(JSON.parse(fetch.firstCall.args[1].body)).to.deep.equal({
            surface: 'acom',
            find: 'high school',
            replace: 'university',
            searchIn: '*',
            matchCase: false,
            locale: ['en_US'],
            tags: findOptions.tags,
            status: findOptions.status,
        });
        expect(fetch.secondCall.args[0]).to.equal(`${meta.content}/bulk-edit-find?jobId=find-job`);
        expect(fetch.secondCall.args[1].headers.Authorization).to.equal('Bearer stored-token');
        expect(fetch.thirdCall.args).to.deep.equal([ready.exports.json, { signal: controller.signal }]);
        expect(fetch.getCalls().some(({ args: [url] }) => url.includes('bulk-edit-replace'))).to.be.false;
    });

    it('uses a no-op replacement for Find when Replace is blank and supports an empty result export', async () => {
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(response({ items: [] }));
        const iterator = searchBulkEditFragmentPages({ ...findOptions, replace: '' }, 50, new AbortController());
        expect((await iterator.next()).done).to.be.true;
        expect(JSON.parse(fetch.firstCall.args[1].body).replace).to.equal('high school');
    });

    it('adapts backend locale metadata into fragments that Studio can instantiate without mutating the export', async () => {
        const item = {
            id: 'parent',
            path: '/content/dam/mas/acom/en_US/parent',
            locale: 'en_US',
            title: 'School offer',
            fields: [{ name: 'callout', values: ['Back to school'] }],
            matches: [{ field: 'callout', value: 'Back to school' }],
        };
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready));
        fetch.onCall(2).resolves(response({ items: [item] }));
        const { value: page } = await searchBulkEditFragmentPages(findOptions, 50, new AbortController()).next();
        const fragment = new Fragment(page[0]);
        expect(fragment.locale).to.equal('en_US');
        expect(fragment.getFieldValue('callout')).to.equal('Back to school');
        expect(page[0]).not.to.have.property('locale');
        expect(page[0].matches).to.deep.equal(item.matches);
        expect(item.locale).to.equal('en_US');
    });

    it('waits between polls until both the job and its export are ready', async () => {
        const response = (body) => ({ ok: true, json: async () => body });
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response({ status: 'RUNNING', done: false, total: 5 }));
        fetch.onCall(2).resolves(response({ status: 'DONE', done: true, exportReady: false }));
        fetch.onCall(3).resolves(response(ready));
        fetch.onCall(4).resolves(response({ items: [] }));
        const pending = searchBulkEditFragmentPages(findOptions, 50, new AbortController()).next();
        await clock.tickAsync(0);
        expect(fetch.callCount).to.equal(2);
        await clock.tickAsync(999);
        expect(fetch.callCount).to.equal(2);
        await clock.tickAsync(1);
        expect(fetch.callCount).to.equal(3);
        await clock.tickAsync(1000);
        expect((await pending).done).to.be.true;
        expect(fetch.callCount).to.equal(5);
        expect(clock.countTimers()).to.equal(0);
    });

    it('stops polling immediately on cancellation and clears its timer', async () => {
        const response = (body) => ({ ok: true, json: async () => body });
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response({ status: 'RUNNING' }));
        const controller = new AbortController();
        const result = searchBulkEditFragmentPages(findOptions, 50, controller)
            .next()
            .catch((error) => error);
        await clock.tickAsync(0);
        controller.abort();
        expect((await result).name).to.equal('AbortError');
        await clock.tickAsync(2000);
        expect(fetch.callCount).to.equal(2);
        expect(clock.countTimers()).to.equal(0);
    });

    for (const [label, replies, message] of [
        ['start failure', [response({ error: 'Unauthorized' }, 401)], '401'],
        ['missing job ID', [response({})], 'job ID'],
        [
            'failed job',
            [response({ jobId: 'find-job' }), response({ status: 'FAILED', error: 'Odin unavailable' })],
            'Odin unavailable',
        ],
        ['cancelled job', [response({ jobId: 'find-job' }), response({ status: 'CANCELLED' })], 'cancelled'],
        ['missing export URL', [response({ jobId: 'find-job' }), response({ done: true, exportReady: true })], 'export URL'],
        ['export failure', [response({ jobId: 'find-job' }), response(ready), response({ error: 'Expired' }, 403)], '403'],
        [
            'invalid export',
            [response({ jobId: 'find-job' }), response(ready), response({ report: {} })],
            'invalid results export',
        ],
    ]) {
        it(`surfaces ${label} instead of returning empty success`, async () => {
            const fetch = sandbox.stub(window, 'fetch');
            for (const [index, reply] of replies.entries()) fetch.onCall(index).resolves(reply.clone());
            let error;
            try {
                await searchBulkEditFragmentPages(findOptions, 50, new AbortController()).next();
            } catch (failure) {
                error = failure;
            }
            expect(error).to.be.instanceOf(Error);
            expect(error.message).to.include(message);
        });
    }
});

describe('loadBulkEditProjects', () => {
    let initialSearch;

    beforeEach(() => {
        initialSearch = Store.search.get();
        Store.search.set({ ...initialSearch, path: 'sandbox' });
    });

    afterEach(() => {
        Store.search.set(initialSearch);
        Store.bulkEditProjects.list.data.set([]);
        Store.bulkEditProjects.list.data.removeMeta('pendingProjects');
    });

    it('keeps a pending project of the active surface first until search returns it', async () => {
        const path = getBulkEditProjectsPath();
        const pending = new FragmentStore(new Fragment({ id: 'new', path: `${path}/new`, fields: [] }));
        trackPendingProject(Store.bulkEditProjects.list.data, pending);
        const repository = {
            searchFragmentList: sinon.stub().resolves([{ id: 'a', path: `${path}/a`, fields: [] }]),
            processError: sinon.stub(),
        };
        await loadBulkEditProjects(repository);
        expect(repository.searchFragmentList.firstCall.args[0].path).to.equal(path);
        expect(Store.bulkEditProjects.list.data.get().map((store) => store.id)).to.deep.equal(['new', 'a']);
        expect(Store.bulkEditProjects.list.data.get()[0]).to.equal(pending);
    });
});

describe('getBulkEditProjectsPath', () => {
    let initialSearch;

    beforeEach(() => {
        initialSearch = Store.search.get();
    });

    afterEach(() => {
        Store.search.set(initialSearch);
    });

    it('points to the surface folder under the root bulk-edit-projects folder', () => {
        Store.search.set({ ...initialSearch, path: 'acom-cc' });
        expect(getBulkEditProjectsPath()).to.equal('/content/dam/mas/bulk-edit-projects/acom-cc');
    });

    it('falls back to sandbox when no surface is selected', () => {
        Store.search.set({ ...initialSearch, path: undefined });
        expect(getBulkEditProjectsPath()).to.equal('/content/dam/mas/bulk-edit-projects/sandbox');
    });

    it('falls back to sandbox when the surface is unknown', () => {
        Store.search.set({ ...initialSearch, path: 'not-a-surface' });
        expect(getBulkEditProjectsPath()).to.equal('/content/dam/mas/bulk-edit-projects/sandbox');
    });
});

describe('isValidBulkEditProjectTitle', () => {
    for (const title of ['Spring sale-MWPW-123456', 'a-MWPW-1', 'Q3 promo - CC-MWPW-191299', 'Spring sale-DOTCOM-123456']) {
        it(`accepts "${title}"`, () => {
            expect(isValidBulkEditProjectTitle(title)).to.be.true;
        });
    }

    for (const title of [
        '',
        'Spring sale',
        'MWPW-123456',
        '-MWPW-1',
        'Spring sale-MWPW-',
        'Spring sale-mwpw-1',
        'Sale-MWPW-12a',
        'Spring sale-dotcom-1',
        'Spring sale-JIRA-1',
    ]) {
        it(`rejects "${title}"`, () => {
            expect(isValidBulkEditProjectTitle(title)).to.be.false;
        });
    }
});

describe('isBulkEditProjectTitleTaken', () => {
    const projectStore = (id, title) => ({ get: () => ({ id, getFieldValue: () => title }) });

    beforeEach(() => {
        Store.bulkEditProjects.list.data.set([projectStore('p1', 'Spring sale-MWPW-1')]);
    });

    afterEach(() => {
        Store.bulkEditProjects.list.data.set([]);
    });

    it('detects a title used by another project, ignoring case', () => {
        expect(isBulkEditProjectTitleTaken('spring SALE-MWPW-1')).to.be.true;
    });

    it('ignores the project being edited', () => {
        expect(isBulkEditProjectTitleTaken('Spring sale-MWPW-1', 'p1')).to.be.false;
    });

    it('accepts a title not used by any project', () => {
        expect(isBulkEditProjectTitleTaken('Summer sale-MWPW-1')).to.be.false;
    });
});
