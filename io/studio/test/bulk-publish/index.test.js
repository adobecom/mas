const { expect } = require('chai');
const sinon = require('sinon');
const sinonChai = require('sinon-chai');
const chai = require('chai');
const proxyquire = require('proxyquire');
const { buildSiblingActionName } = require('../../src/common.js');

chai.use(sinonChai);

describe('bulk-publish/index.js — dispatcher', () => {
    let action, invokeAsyncActionStub, isAllowedStub, requireAccessStub;
    beforeEach(() => {
        invokeAsyncActionStub = sinon.stub().resolves({ activationId: 'act-1' });
        isAllowedStub = sinon.stub().resolves(true);
        requireAccessStub = sinon.stub().resolves({ allowed: true });
        action = proxyquire('../../src/bulk-publish/index.js', {
            './access.js': { requireBulkPublishAccess: requireAccessStub },
            '../common.js': {
                invokeAsyncAction: invokeAsyncActionStub,
                buildSiblingActionName,
            },
            '../../utils.js': {
                errorResponse: (status, message) => ({ statusCode: status, body: { error: message } }),
                checkMissingRequestInputs: () => null,
                getBearerToken: () => 'token',
                isAllowed: isAllowedStub,
                parseOwBody: (p) => p,
            },
        });
    });
    afterEach(() => sinon.restore());

    const valid = {
        odinEndpoint: 'https://author-p22655-test.adobeaemcloud.com',
        Authorization: 'Bearer token',
        projectId: 'proj-1',
        publishedBy: 'u@x.com',
    };

    it('returns 202 and invokes the worker with projectId, publishedBy, authToken', async () => {
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(202);
        const [name, params] = invokeAsyncActionStub.firstCall.args;
        expect(name).to.equal('MerchAtScaleStudio/bulk-publish-worker');
        expect(params.projectId).to.equal('proj-1');
        expect(params.publishedBy).to.equal('u@x.com');
        expect(params.authToken).to.equal('token');
        expect(params.aemOdinEndpoint).to.equal('https://author-p22655-test.adobeaemcloud.com');
    });

    it('returns 401 without invoking anything when the request names another action', async () => {
        const res = await action.main({ ...valid, bulkPublishWorkerActionName: 'MerchAtScaleStudio/zzprobe' });
        expect(res.error.statusCode).to.equal(401);
        expect(invokeAsyncActionStub).to.not.have.been.called;
    });

    it('returns 400 and does not invoke worker when projectId missing', async () => {
        action = proxyquire('../../src/bulk-publish/index.js', {
            './access.js': { requireBulkPublishAccess: requireAccessStub },
            '../common.js': {
                invokeAsyncAction: invokeAsyncActionStub,
                buildSiblingActionName,
            },
            '../../utils.js': {
                errorResponse: (status, message) => ({ statusCode: status, body: { error: message } }),
                checkMissingRequestInputs: (params, required) =>
                    required.includes('projectId') && !params.projectId ? 'missing projectId' : null,
                getBearerToken: () => 'token',
                isAllowed: isAllowedStub,
                parseOwBody: (p) => p,
            },
        });
        const res = await action.main({ ...valid, projectId: undefined });
        expect(res.statusCode).to.equal(400);
        expect(invokeAsyncActionStub).to.not.have.been.called;
    });

    it('returns 401 when auth fails', async () => {
        isAllowedStub.resolves(false);
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(401);
        expect(invokeAsyncActionStub).to.not.have.been.called;
    });

    it('does not dispatch when membership verification fails', async () => {
        requireAccessStub.rejects(Object.assign(new Error('Unable to verify IMS membership'), { statusCode: 502 }));

        const result = await action.main(valid);

        expect(result.statusCode).to.equal(502);
        expect(isAllowedStub).to.have.been.calledOnce;
        expect(invokeAsyncActionStub).not.to.have.been.called;
    });

    it('returns 500 when invoking the worker rejects', async () => {
        invokeAsyncActionStub.rejects(new Error('Request defines parameters that are not allowed'));
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(500);
        expect(res.body.error).to.equal('Internal server error');
    });

    it('forwards includeCards and includeVariations to the worker', async () => {
        const params = { ...valid, includeCards: true, includeVariations: false };
        await action.main(params);
        const [, workerParams] = invokeAsyncActionStub.firstCall.args;
        expect(workerParams.includeCards).to.equal(true);
        expect(workerParams.includeVariations).to.equal(false);
    });

    for (const publishReferences of [false, true, undefined]) {
        it(`forwards publishReferences=${publishReferences} with omitted values defaulting to true`, async () => {
            const params = publishReferences === undefined ? valid : { ...valid, publishReferences };

            const result = await action.main(params);

            expect(result.statusCode).to.equal(202);
            expect(invokeAsyncActionStub.firstCall.args[1].publishReferences).to.equal(publishReferences ?? true);
        });
    }
});
