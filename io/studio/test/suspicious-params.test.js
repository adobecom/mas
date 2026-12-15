const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');

describe('utils.js suspicious request tripwire', () => {
    let securityError;
    let utils;
    const encode = (json) => Buffer.from(JSON.stringify(json)).toString('base64');
    const logged = () => JSON.parse(securityError.firstCall.args[0]);

    beforeEach(() => {
        securityError = sinon.spy();
        utils = proxyquire('../utils.js', {
            '@adobe/aio-sdk': { Core: { Logger: () => ({ error: securityError, info() {} }) } },
        });
    });

    ['__ow_api_host', '__ow_api_key', '__ow_namespace', 'bulkPublishWorkerActionName'].forEach((key) => {
        it(`returns 401 and logs when the query names ${key}`, () => {
            const response = utils.rejectSuspiciousParams({ projectId: 'p', [key]: 'https://evil.example' });
            expect(response.error.statusCode).to.equal(401);
            expect(logged()).to.include({ event: 'suspicious-request', reason: 'injected-params' });
            expect(logged().keys).to.deep.equal([key]);
        });
    });

    it('returns 401 and logs when the JSON body names a worker action', () => {
        const response = utils.rejectSuspiciousParams({
            __ow_body: encode({ translationProjectStartDispatcherActionName: 'other-ns/zzprobe' }),
        });
        expect(response.error.statusCode).to.equal(401);
        expect(logged().actionNames).to.deep.equal({ translationProjectStartDispatcherActionName: 'other-ns/zzprobe' });
    });

    it('returns 401 when the request names another client id', () => {
        expect(utils.rejectSuspiciousParams({ allowedClientId: 'other-client' }).error.statusCode).to.equal(401);
        expect(logged().allowedClientId).to.equal('other-client');
    });

    it('lets clean requests through without logging', () => {
        expect(
            utils.rejectSuspiciousParams({ projectId: 'p', allowedClientId: 'mas-studio', __ow_body: encode({ a: 1 }) }),
        ).to.equal(null);
        expect(securityError.called).to.equal(false);
    });

    it('never logs the injected api key', () => {
        utils.rejectSuspiciousParams({ __ow_api_key: 'stolen-secret', __ow_api_host: 'https://evil.example' });
        expect(securityError.firstCall.args[0]).to.not.include('stolen-secret');
        expect(logged().apiHost).to.equal('https://evil.example');
    });
});
