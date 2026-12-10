const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');
const { createSnapshot, revertSnapshot } = require('../../src/bulk-publish/snapshot.js');
const { publishChunk } = require('../../src/bulk-publish/publisher.js');
const { main: runWorker } = require('../../src/bulk-publish/bulk-publish-worker.js');

const ODIN = 'https://author-p22655-test.adobeaemcloud.com';
const ORG_ID = '3B962FB55F5F922E0A495C88';
const CCD_PATH = '/content/dam/mas/ccd/en_US/card';
const ACOM_PATH = '/content/dam/mas/acom/en_US/card';
const SCOPED_ACCESS = { allowed: true, surfaces: ['ccd', 'adobe-home'] };
const ACTIONS = [
    ['index.js', { projectId: 'project' }],
    ['snapshot-action.js', { projectId: 'project', paths: [CCD_PATH] }],
    ['save-snapshot-action.js', { projectId: 'project' }],
    ['reset-action.js', { projectId: 'project' }],
    ['revert-action.js', { entries: [JSON.stringify({ fragmentId: 'card', path: CCD_PATH, versionId: 'v1' })] }],
    ['check-modifications-action.js', { entries: [JSON.stringify({ fragmentId: 'card', path: CCD_PATH })] }],
];

describe('bulk-publish server-side authorization', function () {
    this.timeout(10000);
    let groups, orgId, fragments, fetchStub, dispatch, mutations, originalFetch;

    function loadAction(file, allowed = true) {
        return proxyquire(`../../src/bulk-publish/${file}`, {
            '../../utils.js': { isAllowed: async () => allowed },
            '../common.js': { invokeAsyncAction: dispatch },
            './snapshot.js': {
                createSnapshot: mutations,
                recordSnapshot: mutations,
                revertSnapshot: mutations,
                checkModifications: mutations,
            },
            './project.js': { updateProjectFragment: mutations },
        });
    }

    function request(params) {
        return { ...params, odinEndpoint: ODIN, __ow_headers: { authorization: 'Bearer caller-token' } };
    }

    beforeEach(() => {
        originalFetch = global.fetch;
        groups = ['GRP-ODIN-MAS-CCDAH-CURATORS'];
        orgId = ORG_ID;
        fragments = new Map([
            [
                'project',
                {
                    id: 'project',
                    path: '/content/dam/mas/projects/bulk-publish/project',
                    fields: [
                        { name: 'fragments', values: [CCD_PATH] },
                        { name: 'locales', values: [] },
                        { name: 'snapshots', values: [] },
                    ],
                },
            ],
            ['card', { id: 'card', path: CCD_PATH, fields: [] }],
            ['acom-card', { id: 'acom-card', path: ACOM_PATH, fields: [] }],
        ]);
        dispatch = sinon.stub().resolves({ activationId: 'activation' });
        mutations = sinon.stub().resolves({ entries: [], failures: [] });
        fetchStub = sinon.stub().callsFake(async (url, options = {}) => {
            if (url === 'https://ims-na1.adobelogin.com/ims/profile/v1') {
                return new Response(JSON.stringify({ email: 'curator@adobetest.com' }));
            }
            if (url === 'https://ims-na1.adobelogin.com/ims/organizations/v5') {
                return new Response(
                    JSON.stringify([
                        { orgRef: { ident: orgId, authSrc: 'AdobeOrg' }, groups: groups.map((groupName) => ({ groupName })) },
                    ]),
                );
            }
            const parsed = new URL(url);
            if (options.method === 'POST') {
                return new Response('{}', { headers: { Location: '/versions/v1' } });
            }
            if (parsed.searchParams.has('path')) {
                const path = parsed.searchParams.get('path');
                return new Response(
                    JSON.stringify({ items: [...fragments.values()].filter((fragment) => fragment.path === path) }),
                );
            }
            const fragment = fragments.get(parsed.pathname.split('/').at(-1));
            return new Response(JSON.stringify(fragment ?? {}), { status: fragment ? 200 : 404 });
        });
        global.fetch = fetchStub;
    });

    afterEach(() => {
        global.fetch = originalFetch;
        sinon.restore();
    });

    for (const [file, params] of ACTIONS) {
        it(`${file} denies a Studio-token holder without curator membership before any AEM operation`, async () => {
            groups = ['GRP-ODIN-MAS-ACOM-EDITORS'];
            const result = await loadAction(file).main(request(params));
            expect(result.error.statusCode).to.equal(403);
            expect(dispatch.called).to.equal(false);
            expect(mutations.called).to.equal(false);
            expect(fetchStub.getCalls().filter(({ args: [url] }) => url.startsWith(ODIN))).to.have.length(0);
        });
    }

    for (const group of ['GRP-ODIN-MAS-ADMINS', 'GRP-ODIN-MAS-ACOM-CURATORS']) {
        it(`allows ${group} to dispatch with the caller's token`, async () => {
            groups = [group];
            const result = await loadAction('index.js').main(request({ projectId: 'project' }));
            expect(result.statusCode).to.equal(202);
            expect(dispatch.firstCall.args[1].authToken).to.equal('caller-token');
            expect(fetchStub.firstCall.args[1].headers.Authorization).to.equal('Bearer caller-token');
        });
    }

    it('denies curator membership belonging to another organization', async () => {
        orgId = 'another-org';
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(403);
        expect(dispatch.called).to.equal(false);
    });

    it('does not accept client-supplied access capabilities', async () => {
        groups = [];
        const result = await loadAction('index.js').main(
            request({ projectId: 'project', access: { allowed: true }, surfaces: ['acom'] }),
        );
        expect(result.error.statusCode).to.equal(403);
        expect(dispatch.called).to.equal(false);
    });

    it('rejects an invalid Studio token before requesting membership', async () => {
        const result = await loadAction('index.js', false).main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(401);
        expect(fetchStub.called).to.equal(false);
    });

    it('fails closed when membership verification is unavailable', async () => {
        fetchStub.rejects(new Error('IMS unavailable'));
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(502);
        expect(dispatch.called).to.equal(false);
    });

    it('allows a scoped curator to dispatch targets in CCD and Adobe Home', async () => {
        fragments.get('project').fields[0].values.push('/content/dam/mas/adobe-home/en_US/card');
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.statusCode).to.equal(202);
        expect(dispatch.calledOnce).to.equal(true);
    });

    it('does not trust a surface parameter instead of the stored project targets', async () => {
        fragments.get('project').fields[0].values = [ACOM_PATH];
        const result = await loadAction('index.js').main(request({ projectId: 'project', surface: 'ccd' }));
        expect(result.error.statusCode).to.equal(403);
        expect(dispatch.called).to.equal(false);
    });

    it('rejects cross-surface references before dispatch even without includeCards', async () => {
        fragments.get('card').fields = [{ name: 'cards', type: 'content-fragment', values: [ACOM_PATH] }];
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(403);
        expect(dispatch.called).to.equal(false);
    });

    it('allows cyclic references within the approved surfaces without fetching them repeatedly', async () => {
        fragments.get('card').fields = [{ name: 'cards', type: 'content-fragment', values: [CCD_PATH] }];
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.statusCode).to.equal(202);
        expect(fetchStub.getCalls().filter(({ args: [url] }) => new URL(url).searchParams.has('path'))).to.have.length(1);
    });

    it('preserves global access for a user who also belongs to the scoped group', async () => {
        groups.push('GRP-ODIN-MAS-ADMINS');
        fragments.get('project').fields[0].values = [ACOM_PATH];
        const result = await loadAction('index.js').main(request({ projectId: 'project' }));
        expect(result.statusCode).to.equal(202);
    });

    it('checks saved snapshot fragment IDs rather than their claimed paths', async () => {
        fragments.get('project').fields[2].values = [
            JSON.stringify({ fragmentId: 'acom-card', path: CCD_PATH, versionId: 'v1' }),
        ];
        const result = await loadAction('reset-action.js').main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(403);
        expect(mutations.called).to.equal(false);
    });

    it('checks all cascaded snapshot targets before creating any versions', async () => {
        fragments.get('card').fields = [{ name: 'variations', values: [ACOM_PATH] }];
        let error;
        try {
            await createSnapshot({
                paths: [CCD_PATH],
                projectId: 'project',
                projectTitle: 'Project',
                odinEndpoint: ODIN,
                authToken: 'caller-token',
                access: SCOPED_ACCESS,
                includeVariations: true,
            });
        } catch (caught) {
            error = caught;
        }
        expect(error.statusCode).to.equal(403);
        expect(fetchStub.getCalls().some(({ args: [, options] }) => options.method === 'POST')).to.equal(false);
    });

    it('checks the authoritative fragment path before an explicit-entry revert', async () => {
        let error;
        try {
            await revertSnapshot({
                entries: [JSON.stringify({ fragmentId: 'acom-card', path: CCD_PATH, versionId: 'v1', wasPublished: true })],
                odinEndpoint: ODIN,
                authToken: 'caller-token',
                access: SCOPED_ACCESS,
            });
        } catch (caught) {
            error = caught;
        }
        expect(error.statusCode).to.equal(403);
        expect(fetchStub.getCalls().some(({ args: [, options] }) => options.method === 'POST')).to.equal(false);
    });

    it('allows a scoped curator to create a snapshot and restore an approved fragment using the caller token', async () => {
        const snapshot = await createSnapshot({
            paths: [CCD_PATH],
            projectId: 'project',
            projectTitle: 'Project',
            odinEndpoint: ODIN,
            authToken: 'caller-token',
            access: SCOPED_ACCESS,
        });
        expect(snapshot.entries).to.have.length(1);
        await revertSnapshot({
            entries: [JSON.stringify({ fragmentId: 'card', path: CCD_PATH, versionId: 'v1', wasPublished: true })],
            odinEndpoint: ODIN,
            authToken: 'caller-token',
            access: SCOPED_ACCESS,
        });
        const writes = fetchStub.getCalls().filter(({ args: [, options] }) => options.method === 'POST');
        expect(writes).to.have.length(2);
        for (const {
            args: [, options],
        } of writes) {
            expect(options.headers.Authorization).to.equal('Bearer caller-token');
        }
    });

    it('rechecks automatic workflow references before publishing', async () => {
        fragments.get('card').fields = [{ name: 'related', type: 'content-fragment', values: [ACOM_PATH] }];
        let error;
        try {
            await publishChunk({
                chunk: [CCD_PATH],
                odinEndpoint: ODIN,
                authToken: 'caller-token',
                access: SCOPED_ACCESS,
                logger: { info() {}, error() {} },
            });
        } catch (caught) {
            error = caught;
        }
        expect(error.statusCode).to.equal(403);
        expect(fetchStub.getCalls().some(({ args: [, options] }) => options.method === 'POST')).to.equal(false);
    });

    it('rechecks membership in the worker without writing recovery metadata on denial', async () => {
        groups = [];
        const result = await runWorker(
            { projectId: 'project', odinEndpoint: ODIN, authToken: 'caller-token', access: { allowed: true } },
            { runWorker: dispatch, updateProjectFragment: mutations },
        );
        expect(result.statusCode).to.equal(403);
        expect(dispatch.called).to.equal(false);
        expect(mutations.called).to.equal(false);
    });

    it('recovers Publishing when a localized expanded target fails a later scope check', async () => {
        const root = '/content/dam/mas/ccd/en_US/collection';
        const localizedChild = CCD_PATH.replace('en_US', 'fr_FR');
        fragments.get('project').fields[0].values = [root];
        fragments.get('project').fields[1].values = ['fr_FR'];
        fragments.set('root', {
            id: 'root',
            path: root,
            fields: [{ name: 'cards', type: 'content-fragment', values: [CCD_PATH] }],
        });
        fragments.set('root-fr', { id: 'root-fr', path: root.replace('en_US', 'fr_FR'), fields: [] });
        fragments.set('child-fr', {
            id: 'child-fr',
            path: localizedChild,
            fields: [{ name: 'related', type: 'content-fragment', values: [ACOM_PATH] }],
        });
        const entries = [root, CCD_PATH].map((path, index) =>
            JSON.stringify({ fragmentId: `fragment-${index}`, path, versionId: 'v1', wasPublished: true }),
        );
        const updateProject = sinon.stub().resolves();
        const publish = sinon.stub();
        const result = await runWorker(
            { projectId: 'project', odinEndpoint: ODIN, authToken: 'caller-token', includeCards: true },
            {
                requireBulkPublishAccess: async () => SCOPED_ACCESS,
                readProjectFragment: async () => ({ fragment: fragments.get('project') }),
                recordSnapshot: async () => ({ entries, failures: [] }),
                createSnapshot: async () => ({ entries, expandedPaths: [root, CCD_PATH], failures: [] }),
                updateProjectFragment: updateProject,
                publishResolved: publish,
            },
        );
        expect(result.statusCode).to.equal(403);
        expect(updateProject.firstCall.args[3].status).to.equal('Publishing');
        expect(updateProject.lastCall.args[3]).to.deep.equal({
            status: 'Failed',
            lastError: 'Bulk operation is outside the curator surfaces',
        });
        expect(publish.called).to.equal(false);
    });

    it('restores project status when a scope denial happens after revert starts', async () => {
        fragments.get('project').fields[2].values = [
            JSON.stringify({ fragmentId: 'card', path: CCD_PATH, versionId: 'v1', wasPublished: true }),
        ];
        mutations.callsFake(async () => {
            throw Object.assign(new Error('Bulk operation is outside the curator surfaces'), { statusCode: 403 });
        });
        const updates = sinon.stub().resolves();
        const revertAction = proxyquire('../../src/bulk-publish/revert-action.js', {
            '../../utils.js': { isAllowed: async () => true },
            './snapshot.js': { revertSnapshot: mutations },
            './project.js': { updateProjectFragment: updates },
        });
        const result = await revertAction.main(request({ projectId: 'project' }));
        expect(result.error.statusCode).to.equal(403);
        expect(updates.firstCall.args[3].status).to.equal('Reverting');
        expect(updates.lastCall.args[3].status).to.equal('Published');
        expect(updates.lastCall.args[3].lastError).to.include('outside the curator surfaces');
    });
});
