const chai = require('chai');
const sinon = require('sinon');
const sinonChai = require('sinon-chai');
const proxyquire = require('proxyquire');

chai.use(sinonChai);

const { expect } = chai;

describe('Translation runtime actions', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('should build the action name inside the Studio package', () => {
        const runtimeActions = require('../../src/common.js');

        const name = runtimeActions.buildSiblingActionName('translation-project-start-worker');

        expect(name).to.equal('MerchAtScaleStudio/translation-project-start-worker');
    });

    it('should require a target action name', () => {
        const runtimeActions = require('../../src/common.js');

        expect(() => runtimeActions.buildSiblingActionName()).to.throw('Target action name is required');
    });

    it('should invoke an action asynchronously with environment runtime credentials', async () => {
        const invoke = sinon.stub().resolves({ activationId: 'activation-1' });
        const openwhiskFactory = sinon.stub().returns({
            actions: {
                invoke,
            },
        });

        const runtimeActions = proxyquire('../../src/common.js', {
            openwhisk: openwhiskFactory,
        });

        const result = await runtimeActions.invokeAsyncAction('/ns/MerchAtScaleStudio/translation-project-start-worker', {
            jobId: 'job-1',
        });

        expect(openwhiskFactory).to.have.been.calledWith({
            api_key: undefined,
            apihost: undefined,
            namespace: undefined,
        });
        expect(invoke).to.have.been.calledWith({
            name: '/ns/MerchAtScaleStudio/translation-project-start-worker',
            params: { jobId: 'job-1' },
            blocking: false,
        });
        expect(result).to.deep.equal({ activationId: 'activation-1' });
    });
});
