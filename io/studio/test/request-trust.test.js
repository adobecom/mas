const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');
const { resolveOdinEndpoint, parseOwBody, isTrustedAosUrl } = require('../utils.js');

describe('utils.js request trust helpers', () => {
    describe('resolveOdinEndpoint', () => {
        it('accepts an MAS author host from aemOdinEndpoint', () => {
            const url = 'https://author-p22655-example.adobeaemcloud.com';
            expect(resolveOdinEndpoint({ aemOdinEndpoint: url })).to.equal(url);
        });

        it('accepts an MAS author host from odinEndpoint', () => {
            const url = 'https://author-p22655-example.adobeaemcloud.com';
            expect(resolveOdinEndpoint({ odinEndpoint: url })).to.equal(url);
        });

        it('rejects a host outside the MAS author hosts', () => {
            expect(resolveOdinEndpoint({ aemOdinEndpoint: 'https://other-host.example' })).to.equal(null);
        });

        it('rejects a host that only resembles an author host', () => {
            expect(resolveOdinEndpoint({ odinEndpoint: 'https://author-p22655-e1.adobeaemcloud.com.example.org' })).to.equal(
                null,
            );
        });

        it('rejects a host with credentials or a path', () => {
            expect(resolveOdinEndpoint({ odinEndpoint: 'https://author-p22655-e1.adobeaemcloud.com@example.org' })).to.equal(
                null,
            );
            expect(resolveOdinEndpoint({ odinEndpoint: 'https://author-p22655-e1.adobeaemcloud.com/x' })).to.equal(null);
        });

        it('rejects plain http to a real host', () => {
            expect(resolveOdinEndpoint({ odinEndpoint: 'http://author-p22655-e1.adobeaemcloud.com' })).to.equal(null);
        });

        it('returns null when nothing is given', () => {
            expect(resolveOdinEndpoint({})).to.equal(null);
        });
    });

    describe('isTrustedAosUrl', () => {
        it('accepts the AOS host', () => {
            expect(isTrustedAosUrl('https://aos.adobe.io/offers')).to.equal(true);
        });

        it('rejects any other host', () => {
            expect(isTrustedAosUrl('https://other-host.example/offers')).to.equal(false);
            expect(isTrustedAosUrl('https://aos.adobe.io.example.org/offers')).to.equal(false);
        });

        it('rejects non-https and empty values', () => {
            expect(isTrustedAosUrl('http://aos.adobe.io/offers')).to.equal(false);
            expect(isTrustedAosUrl(undefined)).to.equal(false);
        });
    });

    describe('parseOwBody', () => {
        it('does not let the body override a parameter that is already set', () => {
            const body = Buffer.from(JSON.stringify({ projectId: 'from-body', allowedClientId: 'other-client' })).toString(
                'base64',
            );
            const parsed = parseOwBody({ __ow_body: body, projectId: 'from-params', allowedClientId: 'mas-studio' });
            expect(parsed.projectId).to.equal('from-params');
            expect(parsed.allowedClientId).to.equal('mas-studio');
        });

        it('fills parameters that are missing from the body', () => {
            const body = Buffer.from(JSON.stringify({ projectId: 'from-body' })).toString('base64');
            expect(parseOwBody({ __ow_body: body }).projectId).to.equal('from-body');
        });

        it('never takes runtime or client fields from the body', () => {
            const body = Buffer.from(
                JSON.stringify({
                    allowedClientId: 'x',
                    __ow_api_host: 'https://other-host.example',
                    __ow_api_key: 'k',
                    bulkPublishWorkerActionName: 'a',
                }),
            ).toString('base64');
            const parsed = parseOwBody({ __ow_body: body });
            expect(parsed.allowedClientId).to.equal(undefined);
            expect(parsed.__ow_api_host).to.equal(undefined);
            expect(parsed.__ow_api_key).to.equal(undefined);
            expect(parsed.bulkPublishWorkerActionName).to.equal(undefined);
        });
    });

    describe('isAllowed', () => {
        it('validates the token against mas-studio', async () => {
            const utils = proxyquire('../utils.js', {});
            const ims = { validateTokenAllowList: sinon.stub().resolves({ valid: true }) };
            expect(await utils.isAllowed('token', ims)).to.equal(true);
            expect(ims.validateTokenAllowList.firstCall.args[1]).to.deep.equal(['mas-studio']);
        });
    });
});
