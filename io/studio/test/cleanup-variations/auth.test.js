const chai = require('chai');
const sinon = require('sinon');
const sinonChai = require('sinon-chai');
const proxyquire = require('proxyquire');

chai.use(sinonChai);
const { expect } = chai;

describe('cleanup-variations — caller must hold a Studio token', function () {
    this.timeout(20000);
    afterEach(() => sinon.restore());

    function load(isAllowed) {
        const fetchOdin = sinon.stub().resolves({ ok: true, status: 200, json: async () => ({ items: [] }) });
        const action = proxyquire('../../src/cleanup-variations/index.js', {
            '../common': {
                fetchOdin,
                fetchFragmentByPath: sinon.stub().resolves({ fragment: null, status: 404 }),
                putToOdin: sinon.stub(),
                processBatchWithConcurrency: sinon.stub().resolves([]),
                localeFromPath: () => null,
                getValues: () => null,
            },
            '../../utils': { isAllowed },
        });
        return { action, fetchOdin };
    }

    const params = {
        __ow_headers: { authorization: 'Bearer tok' },
        odinEndpoint: 'https://author-p22655-test.adobeaemcloud.com',
        surface: 'sandbox',
    };

    it('returns 401 and calls Odin never when the token is not a Studio token', async () => {
        const { action, fetchOdin } = load(sinon.stub().resolves(false));
        const res = await action.main(params);
        expect(res.statusCode).to.equal(401);
        expect(fetchOdin).to.not.have.been.called;
    });

    it('reads fragments from the configured endpoint when the request names another', async () => {
        const { action, fetchOdin } = load(sinon.stub().resolves(true));
        await action.main({ ...params, locale: 'fr_FR', aemOdinEndpoint: 'https://author-p22655-other.adobeaemcloud.com' });
        expect(fetchOdin.firstCall.args[0]).to.equal(params.odinEndpoint);
    });
});
