import { expect } from 'chai';
import sinon from 'sinon';
import {
    ApiKeyNotOnboardedError,
    denyApiKey,
    getApiKeyDefaults,
    loadConfiguration,
    resetCache,
    validateApiKey,
    withoutConfiguration,
} from '../../src/fragment/utils/configuration.js';
import { MockState } from './mocks/MockState.js';

const HARDCODED_PROD_WCS = { wcsURL: 'https://www.adobe.com/web_commerce_artifact', env: 'prod' };

function makeContext(extra = {}) {
    return { state: new MockState(), debugLogs: true, ...extra };
}

describe('loadConfiguration', () => {
    beforeEach(() => resetCache());

    it('returns hardcoded prod wcs config when state has none', async () => {
        const merged = await loadConfiguration(makeContext(), 0);
        expect(merged.wcsConfiguration).to.deep.equal([HARDCODED_PROD_WCS]);
    });

    it('merges state configuration into context', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['my-test-key'], debugLogs: true }));
        const merged = await loadConfiguration(makeContext({ state }), 0);
        expect(merged.apiKeys).to.deep.equal(['my-test-key']);
        expect(merged.wcsConfiguration).to.deep.equal([HARDCODED_PROD_WCS]);
    });

    it('strips configuration members from request parameters', () => {
        const params = {
            id: 'some-id',
            apiKeys: ['evil-key'],
            apiKeySurfaces: { AdobeExpressWeb: 'acom' },
            apiKeyDefaults: { AdobeExpressWeb: { surface: 'acom' } },
            debugLogs: true,
            networkConfig: { mainTimeout: 1 },
            wcsConfiguration: [{ wcsURL: 'https://evil.example', env: 'prod' }],
        };
        expect(withoutConfiguration(params)).to.deep.equal({ id: 'some-id' });
    });

    it("keeps a trusted caller's configuration (Studio preview), state winning", async () => {
        const networkConfig = { mainTimeout: 20000 };
        const merged = await loadConfiguration(makeContext({ networkConfig }), 0);
        expect(merged).to.include({ networkConfig, debugLogs: true });
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ networkConfig: { mainTimeout: 5 } }));
        resetCache();
        const withState = await loadConfiguration(makeContext({ state, networkConfig }), 0);
        expect(withState.networkConfig).to.deep.equal({ mainTimeout: 5 });
    });

    it('lets state override hardcoded prod wcs row by env', async () => {
        const state = new MockState();
        const override = { wcsURL: 'https://stage.example/wca', env: 'prod' };
        await state.put('configuration', JSON.stringify({ wcsConfiguration: [override] }));
        const merged = await loadConfiguration(makeContext({ state }), 0);
        expect(merged.wcsConfiguration).to.deep.equal([override]);
    });

    it('appends non-prod envs alongside hardcoded prod', async () => {
        const state = new MockState();
        const stage = { wcsURL: 'https://stage.example/wca', env: 'stage' };
        await state.put('configuration', JSON.stringify({ wcsConfiguration: [stage] }));
        const merged = await loadConfiguration(makeContext({ state }), 0);
        expect(merged.wcsConfiguration).to.deep.equal([HARDCODED_PROD_WCS, stage]);
    });

    it('uses the in-memory cache on subsequent calls within TTL', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['cached-key'] }));
        const getSpy = sinon.spy(state, 'get');
        await loadConfiguration(makeContext({ state }), 0);
        await loadConfiguration(makeContext({ state }), 1000);
        const configCalls = getSpy.getCalls().filter((call) => call.args[0] === 'configuration');
        expect(configCalls).to.have.length(1);
    });

    it('refreshes from state once the cache TTL expires', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['v1'] }));
        await loadConfiguration(makeContext({ state }), 0);
        await state.put('configuration', JSON.stringify({ apiKeys: ['v2'] }));
        const merged = await loadConfiguration(makeContext({ state }), 5 * 60 * 1000 + 1);
        expect(merged.apiKeys).to.deep.equal(['v2']);
    });

    it('falls back to stale cache when refresh returns null', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['v1'] }));
        await loadConfiguration(makeContext({ state }), 0);
        await state.put('configuration', 'null');
        const merged = await loadConfiguration(makeContext({ state }), 5 * 60 * 1000 + 1);
        expect(merged.apiKeys).to.deep.equal(['v1']);
    });

    it('falls back to stale cache when refresh times out', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['v1'], networkConfig: { configTimeout: 5 } }));
        await loadConfiguration(makeContext({ state }), 0);
        const originalGet = state.get.bind(state);
        sinon.stub(state, 'get').callsFake(async (key) => {
            if (key === 'configuration') await new Promise((r) => setTimeout(r, 20));
            return originalGet(key);
        });
        const merged = await loadConfiguration(makeContext({ state }), 5 * 60 * 1000 + 1);
        expect(merged.apiKeys).to.deep.equal(['v1']);
    });

    it('propagates non-timeout errors from a refresh attempt', async () => {
        const state = new MockState();
        await state.put('configuration', JSON.stringify({ apiKeys: ['v1'] }));
        await loadConfiguration(makeContext({ state }), 0);
        sinon.stub(state, 'get').rejects(new Error('boom'));
        try {
            await loadConfiguration(makeContext({ state }), 5 * 60 * 1000 + 1);
            expect.fail('expected loadConfiguration to throw');
        } catch (error) {
            expect(error.message).to.equal('boom');
        }
    });
});

describe('validateApiKey', () => {
    it('rejects an absent api_key with 400', () => {
        expect(validateApiKey({})).to.deep.equal({ statusCode: 400, message: 'missing api_key' });
    });

    it('rejects an unknown api_key with 401', () => {
        expect(validateApiKey({ api_key: 'nope' })).to.deep.equal({
            statusCode: 401,
            message: 'unauthorized api_key',
        });
    });

    it('accepts a hardcoded literal', () => {
        expect(validateApiKey({ api_key: 'wcms-commerce-ims-ro-user-milo' })).to.deep.equal({ statusCode: 200 });
    });

    it('accepts a Milo key with an alphabetic suffix', () => {
        expect(validateApiKey({ api_key: 'wcms-commerce-ims-ro-user-milo-test' })).to.deep.equal({ statusCode: 200 });
    });

    for (const api_key of ['arbitrary-wcms-commerce-ims-ro-user-milo', 'arbitrary-wcms-commerce-ims-ro-user-milo-test']) {
        it(`rejects a prefixed Milo key: ${api_key}`, () => {
            expect(validateApiKey({ api_key })).to.deep.equal({ statusCode: 401, message: 'unauthorized api_key' });
        });
    }

    it('accepts a hardcoded regex pattern (CreativeCloud versions)', () => {
        expect(validateApiKey({ api_key: 'CreativeCloud_v42_99' })).to.deep.equal({ statusCode: 200 });
    });

    it('accepts a literal added from state', () => {
        expect(validateApiKey({ api_key: 'my-test-key', apiKeys: ['my-test-key'] })).to.deep.equal({ statusCode: 200 });
    });

    it('accepts a slash-wrapped regex added from state', () => {
        expect(validateApiKey({ api_key: 'my_v3', apiKeys: ['/^my_v\\d+$/'] })).to.deep.equal({ statusCode: 200 });
    });
});

describe('WCS API key deny-list', () => {
    let clock;

    beforeEach(() => {
        resetCache();
        clock = sinon.useFakeTimers({ now: 1700000000000, toFake: ['Date'] });
    });

    afterEach(() => {
        sinon.restore();
        resetCache();
    });

    it('logs a denial once with the key masked in both the prefix and message', () => {
        const logger = sinon.stub(console, 'error');
        const context = { api_key: 'AdobeExpressWeb' };

        expect(denyApiKey(context)).to.be.instanceOf(ApiKeyNotOnboardedError);
        denyApiKey(context);

        expect(logger.calledOnce).to.be.true;
        expect(logger.firstCall.args[0]).to.include('[***]');
        expect(logger.firstCall.args[0]).to.include('api_key deny-listed on WCS for 60000ms');
        expect(logger.firstCall.args[0]).not.to.include(context.api_key);
    });

    it('does not extend the denial when concurrent requests fail with the same key', () => {
        const context = { api_key: 'AdobeExpressWeb' };
        denyApiKey(context);
        clock.tick(30000);
        denyApiKey(context);
        clock.tick(30000);

        expect(validateApiKey(context)).to.deep.equal({ statusCode: 200 });
    });

    it('allows expired keys while denying a newly rejected key', () => {
        const expired = { api_key: 'AdobeExpressWeb' };
        const rejected = { api_key: 'unified_checkout_client_v3' };
        denyApiKey(expired);
        clock.tick(60000);
        denyApiKey(rejected);

        expect(validateApiKey(expired)).to.deep.equal({ statusCode: 200 });
        expect(validateApiKey(rejected)).to.deep.equal({ statusCode: 403, message: 'api_key not onboarded on WCS' });
    });

    it('evicts the oldest denial when the deny-list reaches its size cap', () => {
        sinon.stub(console, 'error');
        for (let index = 0; index <= 1000; index++) {
            denyApiKey({ api_key: `CreativeCloud_v1_${index}` });
        }

        expect(validateApiKey({ api_key: 'CreativeCloud_v1_0' }).statusCode).to.equal(200);
        for (let index = 1; index <= 1000; index++) {
            expect(validateApiKey({ api_key: `CreativeCloud_v1_${index}` }).statusCode).to.equal(403);
        }
    });

    it('does not evict another denial when an already denied key fails at capacity', () => {
        sinon.stub(console, 'error');
        for (let index = 0; index < 1000; index++) {
            denyApiKey({ api_key: `CreativeCloud_v1_${index}` });
        }
        denyApiKey({ api_key: 'CreativeCloud_v1_999' });

        expect(validateApiKey({ api_key: 'CreativeCloud_v1_0' }).statusCode).to.equal(403);
    });

    for (const ttl of [2000, '2000', 0, '0', -1, '-1', 'invalid', NaN, Infinity, 'Infinity', null, undefined]) {
        it(`expires the denial for TTL ${String(ttl)} (${typeof ttl})`, () => {
            const context = { api_key: 'AdobeExpressWeb', networkConfig: { apiKeyDenyListTtl: ttl } };
            const expectedTtl = [2000, '2000'].includes(ttl) ? 2000 : [0, '0'].includes(ttl) ? 0 : 60000;
            denyApiKey(context);

            if (expectedTtl > 0) {
                clock.tick(expectedTtl - 1);
                expect(validateApiKey(context).statusCode).to.equal(403);
                clock.tick(1);
            }
            expect(validateApiKey(context).statusCode).to.equal(200);
        });
    }
});

describe('getApiKeyDefaults', () => {
    const apiKeySurfaces = { 'my-key': 'acom', AdobeExpressWeb: 'ccd' };

    it('maps hardcoded literal and regex api keys to their surface', () => {
        expect(getApiKeyDefaults({ api_key: 'AdobeExpressWeb' })).to.deep.equal({ surface: 'express' });
        expect(getApiKeyDefaults({ api_key: 'CreativeCloud_v6_4' })).to.deep.equal({ surface: 'ccd' });
    });

    it('returns no defaults for api keys without any', () => {
        expect(getApiKeyDefaults({ api_key: 'wcms-commerce-ims-ro-user-milo', apiKeySurfaces })).to.deep.equal({});
        expect(getApiKeyDefaults({ api_key: 'other' })).to.deep.equal({});
    });

    it('maps api keys to their legacy surface', () => {
        expect(getApiKeyDefaults({ api_key: 'my-key', apiKeySurfaces })).to.deep.equal({ surface: 'acom' });
    });

    it('lets the legacy surface override the hardcoded one', () => {
        expect(getApiKeyDefaults({ api_key: 'AdobeExpressWeb', apiKeySurfaces })).to.deep.equal({ surface: 'ccd' });
        expect(
            getApiKeyDefaults({ api_key: 'CreativeCloud_v6_4', apiKeySurfaces: { '/^CreativeCloud_v\\d+_\\d+$/': 'sandbox' } }),
        ).to.deep.equal({ surface: 'sandbox' });
    });

    it('merges apiKeyDefaults over the hardcoded and legacy surface ones', () => {
        const apiKeyDefaults = { '/^my-k.y$/': { type: 'text' }, AdobeExpressWeb: { surface: 'acom', type: 'json' } };
        expect(getApiKeyDefaults({ api_key: 'my-key', apiKeySurfaces, apiKeyDefaults })).to.deep.equal({
            surface: 'acom',
            type: 'text',
        });
        expect(getApiKeyDefaults({ api_key: 'AdobeExpressWeb', apiKeySurfaces, apiKeyDefaults })).to.deep.equal({
            surface: 'acom',
            type: 'json',
        });
    });
});
