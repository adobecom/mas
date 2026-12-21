const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');
const { resolveOdinEndpoint, rejectSuspiciousParams } = require('../../utils.js');

const TOKEN = 'xyz'.repeat(4);

describe('bulk-publish/report-action.js', function () {
    this.timeout(10000);
    let action, generateReportStub, readProjectStub, isAllowedStub, checkMissingStub, loggerStub;
    const projectWithStatus = (status) => ({ fragment: { fields: [{ name: 'status', values: [status] }] } });
    const load = () =>
        proxyquire('../../src/bulk-publish/report-action.js', {
            '@adobe/aio-sdk': { Core: { Logger: () => loggerStub } },
            './report.js': { generateReport: generateReportStub },
            './project.js': {
                PROJECT_STATUS: {
                    PUBLISHED: 'Published',
                    PARTIALLY_PUBLISHED: 'Partially published',
                    FAILED: 'Failed',
                },
                readProjectFragment: readProjectStub,
            },
            '../../utils.js': {
                errorResponse: (status, message) => ({ statusCode: status, body: { error: message } }),
                resolveOdinEndpoint,
                rejectSuspiciousParams,
                checkMissingRequestInputs: checkMissingStub,
                getBearerToken: () => TOKEN,
                isAllowed: isAllowedStub,
                parseOwBody: (p) => p,
            },
        });

    beforeEach(() => {
        loggerStub = { info: sinon.stub(), warn: sinon.stub(), error: sinon.stub(), debug: sinon.stub() };
        generateReportStub = sinon.stub().resolves({
            summary: { total: 1, live: 1, failed: 0, notLive: 0 },
            errors: [{ path: '/content/dam/mas/acom/en_US/a', message: 'boom' }],
            rows: [],
        });
        readProjectStub = sinon.stub().resolves(projectWithStatus('Published'));
        isAllowedStub = sinon.stub().resolves(true);
        checkMissingStub = sinon.stub().returns(null);
        action = load();
    });
    afterEach(() => sinon.restore());

    const PACKAGE_ENDPOINT = 'https://author-p22655-e59433.adobeaemcloud.com';
    const valid = { odinEndpoint: PACKAGE_ENDPOINT, Authorization: `Bearer ${TOKEN}`, projectId: 'p1' };

    it('returns 200 with the report for a Published project', async () => {
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(200);
        expect(res.body.summary.live).to.equal(1);
        expect(generateReportStub.firstCall.args[0]).to.include({ projectId: 'p1', odinEndpoint: PACKAGE_ENDPOINT });
    });

    it('checks the token with the shared IMS allowlist only', async () => {
        await action.main(valid);
        expect(isAllowedStub.firstCall.args).to.deep.equal([TOKEN]);
    });

    it('reads the project and the report from an allowlisted aemOdinEndpoint', async () => {
        const allowed = 'https://author-p22655-e59471.adobeaemcloud.com';
        await action.main({ ...valid, aemOdinEndpoint: allowed });
        expect(readProjectStub.firstCall.args[0]).to.equal(allowed);
        expect(generateReportStub.firstCall.args[0].odinEndpoint).to.equal(allowed);
    });

    [
        'https://evil.example',
        'https://author-p22655-e1.adobeaemcloud.com.evil.com',
        'http://author-p22655-e1.adobeaemcloud.com',
        'https://author-p22655-e1.adobeaemcloud.com/',
        'https://author-p22655-e1.adobeaemcloud.com/content',
        'https://author-p22655-e1.adobeaemcloud.com:8443',
        'https://author-p22655-e1.adobeaemcloud.com\n',
        'https://user@author-p22655-e1.adobeaemcloud.com',
        'https://author-p12345-e1.adobeaemcloud.com',
    ].forEach((aemOdinEndpoint) => {
        it(`returns 400 for ${JSON.stringify(aemOdinEndpoint)} without sending the token anywhere`, async () => {
            const res = await action.main({ ...valid, aemOdinEndpoint });
            expect(res.statusCode).to.equal(400);
            expect(readProjectStub.called).to.equal(false);
            expect(generateReportStub.called).to.equal(false);
        });
    });

    it('returns 400 when the package odinEndpoint is not a MAS author host', async () => {
        const res = await action.main({ ...valid, odinEndpoint: 'https://odin' });
        expect(res.statusCode).to.equal(400);
        expect(readProjectStub.called).to.equal(false);
    });

    it('returns 401 without reading the project when the request carries runtime overrides', async () => {
        const res = await action.main({ ...valid, __ow_api_host: 'https://evil.example' });
        expect(res.error.statusCode).to.equal(401);
        expect(readProjectStub.called).to.equal(false);
    });

    it('returns 400 when the endpoint is missing', async () => {
        const { odinEndpoint, ...withoutEndpoint } = valid;
        const res = await action.main(withoutEndpoint);
        expect(res.statusCode).to.equal(400);
        expect(generateReportStub.called).to.equal(false);
    });

    it('returns 400 when required inputs are missing', async () => {
        checkMissingStub.returns('missing projectId');
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(400);
        expect(generateReportStub.called).to.equal(false);
    });

    it('returns 401 when authorization fails', async () => {
        isAllowedStub.resolves(false);
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(401);
        expect(generateReportStub.called).to.equal(false);
    });

    ['Draft', 'Publishing'].forEach((status) => {
        it(`returns 409 for a ${status} project`, async () => {
            readProjectStub.resolves(projectWithStatus(status));
            const res = await action.main(valid);
            expect(res.statusCode).to.equal(409);
            expect(generateReportStub.called).to.equal(false);
        });
    });

    it('returns 500 when generateReport rejects', async () => {
        generateReportStub.rejects(new Error('odin unreachable'));
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(500);
        expect(res.body.error).to.equal('odin unreachable');
    });

    it('returns the status code carried by a generateReport error', async () => {
        generateReportStub.rejects(Object.assign(new Error('too large'), { statusCode: 413 }));
        const res = await action.main(valid);
        expect(res.statusCode).to.equal(413);
        expect(res.body.error).to.equal('too large');
    });

    describe('action deadline', () => {
        let clock;
        beforeEach(() => {
            clock = sinon.useFakeTimers();
        });
        afterEach(() => clock.restore());

        for (const step of ['authorization', 'project read']) {
            it(`returns before Runtime expiry when ${step} stalls`, async () => {
                const stalled = step === 'authorization' ? isAllowedStub : readProjectStub;
                stalled.returns(new Promise(() => {}));
                let response;
                action.main(valid).then((result) => {
                    response = result;
                });

                await clock.tickAsync(45000);

                expect(response?.statusCode).to.equal(504);
                expect(response.body.error).to.equal('report deadline exceeded');
                expect(generateReportStub.called).to.be.false;
            });
        }

        it('passes the action deadline to generation after slow prerequisite reads', async () => {
            isAllowedStub.callsFake(() => new Promise((resolve) => setTimeout(() => resolve(true), 20000)));
            readProjectStub.callsFake(
                () => new Promise((resolve) => setTimeout(() => resolve(projectWithStatus('Published')), 20000)),
            );
            const pending = action.main(valid);
            await clock.tickAsync(40000);
            await pending;

            expect(generateReportStub.firstCall.args[0].deadline).to.equal(45000);
        });
    });

    it('never exposes the token in the response or in logger calls', async () => {
        const res = await action.main(valid);
        const logged = ['info', 'warn', 'error', 'debug'].flatMap((level) => loggerStub[level].args.flat());
        expect(JSON.stringify(res.body)).to.not.include(TOKEN);
        expect(JSON.stringify(logged)).to.not.include(TOKEN);
    });
});
