const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');

const ODIN = 'https://author-p22655-test.adobeaemcloud.com';
const CARD_PATH = '/content/dam/mas/sandbox/en_US/card';

const ENTRY_POINTS = [
    { action: 'bulk-publish/index.js', params: { projectId: 'proj-1' } },
    {
        action: 'bulk-edit/bulk-edit.js',
        params: { __ow_method: 'post', bulkEditMode: 'find', find: 'school', surface: 'sandbox' },
    },
    { action: 'translation/project-start.js', params: { projectId: 'proj-1', surface: 'sandbox' } },
];

const BULK_PUBLISH_ACTIONS = [
    { action: 'bulk-publish/snapshot-action.js', params: { projectId: 'proj-1', paths: [CARD_PATH] } },
    { action: 'bulk-publish/save-snapshot-action.js', params: { projectId: 'proj-1' } },
    { action: 'bulk-publish/revert-action.js', params: { projectId: 'proj-1' } },
    { action: 'bulk-publish/reset-action.js', params: { projectId: 'proj-1' } },
    {
        action: 'bulk-publish/check-modifications-action.js',
        params: { entries: [JSON.stringify({ createdAt: '2026-01-01T00:00:00Z', fragmentId: 'f1', path: CARD_PATH })] },
    },
];

function load(action, isAllowed) {
    return proxyquire(`../src/${action}`, {
        '../../utils.js': { isAllowed },
        '../../utils': { isAllowed },
    });
}

function request(params) {
    return { ...params, __ow_headers: { authorization: 'Bearer token' }, odinEndpoint: ODIN };
}

describe('io/studio web actions — the request chooses neither the client nor the Odin host', function () {
    this.timeout(20000);
    const originalFetch = global.fetch;
    afterEach(() => {
        global.fetch = originalFetch;
        sinon.restore();
    });

    ENTRY_POINTS.forEach(({ action, params }) => {
        it(`${action} returns 401 before checking the token when the request names another client`, async () => {
            const isAllowed = sinon.stub().resolves(true);
            const response = await load(action, isAllowed).main({ ...request(params), allowedClientId: 'other-client' });
            expect(response.error.statusCode).to.equal(401);
            expect(isAllowed.called).to.equal(false);
        });

        it(`${action} returns 401 when the request names the runtime host`, async () => {
            const isAllowed = sinon.stub().resolves(true);
            const response = await load(action, isAllowed).main({
                ...request(params),
                __ow_api_host: 'https://other-host.example',
            });
            expect(response.error.statusCode).to.equal(401);
            expect(isAllowed.called).to.equal(false);
        });
    });

    BULK_PUBLISH_ACTIONS.forEach(({ action, params }) => {
        it(`${action} does not call out when the request names a host outside the MAS author hosts`, async () => {
            global.fetch = sinon.stub().rejects(new Error('no network in tests'));
            const isAllowed = sinon.stub().resolves(true);
            await load(action, isAllowed).main({ ...request(params), aemOdinEndpoint: 'https://other-host.example' });
            expect(global.fetch.called).to.equal(false);
        });
    });
});
