const chai = require('chai');
const sinon = require('sinon');
const sinonChai = require('sinon-chai');

chai.use(sinonChai);
const { expect } = chai;
const write = require('../../src/ost-products/write.js');

describe('ost-products-write — authentication and outbound host', function () {
    this.timeout(20000);
    let fetchStub;

    beforeEach(() => {
        fetchStub = sinon.stub().resolves({ json: async () => [] });
        global.fetch = fetchStub;
    });
    afterEach(() => {
        sinon.restore();
        delete global.fetch;
    });

    it('rejects a request when neither the key nor the configured key is set', async () => {
        const res = await write.main({ AOS_URL: 'https://aos.adobe.io/offers', AOS_API_KEY: 'k' });
        expect(res.statusCode).to.equal(500);
        expect(res.body).to.match(/Invalid or missing action api key/);
        expect(fetchStub).to.not.have.been.called;
    });

    it('rejects a request with the wrong key', async () => {
        const res = await write.main({ key: 'wrong', OST_WRITE_API_KEY: 'right', AOS_URL: 'https://aos.adobe.io/offers' });
        expect(res.statusCode).to.equal(500);
        expect(res.body).to.match(/Invalid or missing action api key/);
        expect(fetchStub).to.not.have.been.called;
    });

    it('does not send the AOS key to a host other than the AOS host', async () => {
        let error;
        try {
            await write.getProducts({ AOS_URL: 'https://other-host.example/offers', AOS_API_KEY: 'test-aos-key' });
        } catch (e) {
            error = e;
        }
        expect(error).to.be.instanceOf(Error);
        expect(fetchStub).to.not.have.been.called;
    });

    it('does not follow redirects away from the AOS host', async () => {
        await write.getProducts({ AOS_URL: 'https://aos.adobe.io/offers', AOS_API_KEY: 'test-aos-key' });
        expect(fetchStub).to.have.been.called;
        for (const [, options] of fetchStub.args) {
            expect(options).to.deep.equal({ redirect: 'error' });
        }
    });
});
