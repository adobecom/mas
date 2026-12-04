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
    readBulkEditReplacement,
    publishBulkEditProject,
    createBulkEditPublishProject,
    getBulkEditUndoTargets,
    getBulkEditModifiedFragments,
    saveBulkEditFragmentVersions,
    restoreBulkEditFragment,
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
    const findOptions = {
        query: 'high school',
        replace: 'university',
        surface: 'acom',
        locale: 'en_US',
        tags: ['mas:market_segments/edu'],
        status: ['PUBLISHED', 'MODIFIED'],
    };

    it('records existing versions on Save and resolves Undo from those IDs without consulting newer history', async () => {
        const selected = new Map([
            ['parent', { id: 'parent', path: '/parent' }],
            ['hidden-child', { id: 'hidden-child', path: '/child' }],
        ]);
        const createVersion = sandbox.stub();
        const getVersions = sandbox.stub().callsFake(async (id) => ({ items: [{ id: `${id}-v2` }] }));
        const repository = { aem: { sites: { cf: { fragments: { createVersion, getVersions } } } } };
        const versions = await saveBulkEditFragmentVersions(selected, repository, new AbortController().signal);
        getVersions.resolves({ items: [{ id: 'later-unrelated-version' }] });
        expect(getBulkEditUndoTargets(selected, versions)).to.deep.equal([
            { id: 'parent', path: '/parent', versionId: 'parent-v2', restored: false },
            { id: 'hidden-child', path: '/child', versionId: 'hidden-child-v2', restored: false },
        ]);
        expect(getVersions.callCount).to.equal(2);
        expect(getVersions.firstCall.args).to.deep.equal(['parent', { limit: 1, sort: 'created:desc' }]);
        expect(getVersions.secondCall.args).to.deep.equal(['hidden-child', { limit: 1, sort: 'created:desc' }]);
        expect(createVersion.called).to.be.false;
    });

    it('refuses Undo without a project-saved version instead of falling back to history', () => {
        expect(() => getBulkEditUndoTargets(new Map([['missing', { id: 'missing', path: '/missing' }]]), new Map())).to.throw(
            'missing has no version saved with this project',
        );
    });

    it('checks every selected fragment freshly and only lists timestamps after Apply completion', async () => {
        const selected = new Map(
            ['before', 'same', 'after'].map((id) => [id, { id, modified: { at: '2000-01-01T00:00:00Z' } }]),
        );
        const getById = sandbox.stub();
        getById.withArgs('before').resolves({ id: 'before', modified: { at: '2026-12-01T09:59:59Z' } });
        getById.withArgs('same').resolves({ id: 'same', modified: { at: '2026-12-01T02:00:00-08:00' } });
        const changed = { id: 'after', title: 'Changed', modified: { at: '2026-12-01T10:00:01Z', by: 'editor-id' } };
        getById.withArgs('after').resolves(changed);
        const controller = new AbortController();
        const repository = { aem: { sites: { cf: { fragments: { getById } } } } };
        expect(await getBulkEditModifiedFragments(selected, repository, '2026-12-01T10:00:00Z', controller)).to.deep.equal([
            changed,
        ]);
        expect(getById.callCount).to.equal(3);
        expect(getById.thirdCall.args).to.deep.equal(['after', controller, { references: null }]);
    });

    it('reports unavailable Apply or fragment dates rather than treating unchecked fragments as unchanged', async () => {
        const getById = sandbox.stub().resolves({ id: 'chosen', modified: {} });
        const repository = { aem: { sites: { cf: { fragments: { getById } } } } };
        const selected = new Map([['chosen', { id: 'chosen' }]]);
        for (const appliedAt of [undefined, '2026-12-01T10:00:00Z']) {
            try {
                await getBulkEditModifiedFragments(selected, repository, appliedAt, new AbortController());
                expect.fail('Expected unavailable date failure');
            } catch (error) {
                expect(error.message).to.include('Changes cannot be checked.');
            }
        }
        expect(getById.calledOnce).to.be.true;
    });

    it('rejects a version belonging to a different fragment path', () => {
        expect(() =>
            getBulkEditUndoTargets(
                new Map([['moved', { id: 'moved', path: '/new' }]]),
                new Map([['moved', { id: 'moved', path: '/old', versionId: 'old-version' }]]),
            ),
        ).to.throw('No fragments were restored');
    });

    it('persists fresh unversioned content through project serialization and restores it with a matching ETag', async () => {
        const selected = new Map([['unversioned', { id: 'unversioned', path: '/unversioned', title: 'Stale selection' }]]);
        const original = {
            id: 'unversioned',
            path: '/unversioned',
            title: 'Original',
            description: 'Metadata',
            fields: [{ name: 'description', type: 'text', values: ['School offer'] }],
        };
        const getById = sandbox.stub().resolves(original);
        const save = sandbox.stub().resolves();
        const createVersion = sandbox.stub();
        const fragments = { getVersions: sandbox.stub().resolves({ items: [] }), getById, save, createVersion };
        const repository = { aem: { sites: { cf: { fragments } } } };
        const signal = new AbortController().signal;
        const versions = await saveBulkEditFragmentVersions(selected, repository, signal);
        original.fields[0].values[0] = 'Later mutation';
        const fields = buildBulkEditConfigurationFields({
            findText: 'School',
            replaceText: 'Campus',
            searchFields: ['productDescription'],
            selectedFragments: selected,
            fragmentVersions: versions,
        });
        const persisted = JSON.parse(fields.find(({ name }) => name === 'items').values[0]);
        const reopened = new Map(persisted.fragmentVersions.map((baseline) => [baseline.id, baseline]));
        const [target] = getBulkEditUndoTargets(selected, reopened);
        expect(target.snapshot.title).to.equal('Original');
        expect(target.snapshot.fields[0].values).to.deep.equal(['School offer']);
        getById.resolves({ ...original, title: 'Changed', etag: '"fresh-etag"' });
        await restoreBulkEditFragment(target, repository, signal);
        expect(save.firstCall.args).to.deep.equal([
            { ...original, ...target.snapshot, etag: '"fresh-etag"' },
            { refetchEtag: false },
        ]);
        expect(createVersion.called).to.be.false;
    });

    it('blocks snapshot restoration if the fragment moved or its current revision is unavailable', async () => {
        const save = sandbox.stub();
        const getById = sandbox.stub();
        const repository = { aem: { sites: { cf: { fragments: { getById, save } } } } };
        const target = { id: 'fragment', path: '/original', snapshot: { fields: [] } };
        for (const current of [
            { id: 'fragment', path: '/moved', etag: '"etag"' },
            { id: 'fragment', path: '/original' },
        ]) {
            getById.resolves(current);
            try {
                await restoreBulkEditFragment(target, repository, new AbortController().signal);
                expect.fail('Expected unverified fragment failure');
            } catch (error) {
                expect(error.message).to.include('could not be verified for Undo');
            }
        }
        expect(save.called).to.be.false;
    });

    it('does not save a snapshot when reading the unversioned fragment fails', async () => {
        const repository = {
            aem: {
                sites: {
                    cf: {
                        fragments: {
                            getVersions: sandbox.stub().resolves({ items: [] }),
                            getById: sandbox.stub().rejects(new Error('Read failed')),
                        },
                    },
                },
            },
        };
        try {
            await saveBulkEditFragmentVersions(
                new Map([['missing', { id: 'missing', path: '/missing' }]]),
                repository,
                new AbortController().signal,
            );
            expect.fail('Expected snapshot read failure');
        } catch (error) {
            expect(error.message).to.equal('Read failed');
        }
    });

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
        fetch.onCall(4).resolves(response({ jobId: 'replace-job' }));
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
        expect(await startBulkEditReplacement(prepared.findJobId, signal)).to.equal('replace-job');
        expect(JSON.parse(fetch.lastCall.args[1].body)).to.deep.equal({ findJobId: 'find-job', dryRun: false });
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

    it('reads live replacement outcomes without authorizing the presigned export', async () => {
        const result = { dryRun: false, items: [{ id: 'chosen', status: 'REPLACED' }] };
        const fetch = sandbox.stub(window, 'fetch');
        fetch.onCall(0).resolves(response(ready));
        fetch.onCall(1).resolves(response(result));
        expect(await readBulkEditReplacement('replace-job', new AbortController().signal)).to.deep.equal(result);
        expect(fetch.firstCall.args[0]).to.equal(`${meta.content}/bulk-edit-replace?jobId=replace-job`);
        expect(fetch.firstCall.args[1].headers.Authorization).to.equal('Bearer stored-token');
        expect(fetch.lastCall.args[1].headers).to.equal(undefined);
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
            [...selected.values()].map(({ path }) => ({ path, type: 'fragment', status: 'valid' })),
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
