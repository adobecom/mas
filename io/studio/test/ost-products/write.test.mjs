import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createRequire } from 'module';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { expectedProducts } from './ost-products.expected.mjs';

const require = createRequire(import.meta.url);
const proxyquire = require('proxyquire');
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const aosResponse = JSON.parse(readFileSync(join(__dirname, '../mocks/aos-response.json'), 'utf8'));

describe('getProducts', () => {
    let writeModule;

    beforeEach(async () => {
        // (Re)create fetch stub so tests pass when run after common.test.js (which deletes global.fetch)
        global.fetch = sinon.stub();

        // Mock fetch to return aos-response.json only once, then empty array
        let firstCall = true;
        global.fetch.callsFake(() => {
            if (firstCall) {
                firstCall = false;
                return Promise.resolve({
                    json: () => Promise.resolve(aosResponse),
                });
            }
            return Promise.resolve({
                json: () => Promise.resolve([]),
            });
        });

        // Import the module
        writeModule = require('../../src/ost-products/write.js');
    });

    afterEach(() => {
        sinon.restore();
        delete global.fetch;
    });

    it('should fetch and combine products from different landscapes and locales', async () => {
        const params = {
            AOS_URL: 'https://mock-aos-url.com',
            AOS_API_KEY: 'mock-api-key',
        };

        const result = await writeModule.getProducts(params);

        // Verify fetch was called 5 times (2 landscapes * 3 locales + 1 for the empty array)
        expect(global.fetch.callCount).to.equal(7);

        // Compare result with expected output
        expect(result).to.deep.equal(expectedProducts);
    });

    it('should handle empty responses', async () => {
        // Mock fetch to return empty array
        global.fetch.resolves({
            json: () => Promise.resolve([]),
        });

        const params = {
            AOS_URL: 'https://mock-aos-url.com',
            AOS_API_KEY: 'mock-api-key',
        };

        const result = await writeModule.getProducts(params);
        expect(result).to.be.an('object');
        expect(Object.keys(result)).to.have.lengthOf(0);
    });
});

describe('ost-products-write', () => {
    const params = {
        key: 'test-key',
        OST_WRITE_API_KEY: 'test-key',
        AOS_URL: 'https://mock-aos-url.com',
        AOS_API_KEY: 'mock-api-key',
    };
    let writeModule;
    let state;
    let storedValue;
    let originalFetch;
    let errorLog;
    let requestLog;

    beforeEach(() => {
        originalFetch = global.fetch;
        errorLog = sinon.stub(console, 'error');
        requestLog = sinon.stub(console, 'log');
        global.fetch = sinon.stub().resolves({
            json: async () => [],
        });
        storedValue = brotliCompressSync(
            JSON.stringify({
                combinedProducts: { existing: { name: 'Existing product' } },
                dateTime: 'previous refresh',
            }),
        ).toString('base64');
        state = {
            put: sinon.stub().callsFake(async (key, value) => {
                storedValue = value;
            }),
        };
        writeModule = proxyquire('../../src/ost-products/write.js', {
            '@adobe/aio-lib-state': {
                init: async () => state,
                MAX_TTL: 31536000,
                '@noCallThru': true,
            },
        });
    });

    afterEach(() => {
        sinon.restore();
        global.fetch = originalFetch;
    });

    it('logs bounded caller metadata before authorization without logging credentials or request URLs', async () => {
        const result = await writeModule.main({
            ...params,
            key: 'secret-invalid-key',
            OST_WRITE_API_KEY: 'secret-configured-write-key',
            AOS_API_KEY: 'secret-aos-key',
            __ow_method: 'get',
            __ow_query: 'key=secret-query-key',
            __ow_headers: {
                authorization: 'Bearer secret-token',
                cookie: 'secret-cookie',
                referer: 'https://example.com/?key=secret-referer-key',
                'x-request-id': 'request-123',
                'x-forwarded-for': '192.0.2.1, 192.0.2.2',
                'user-agent': 'a'.repeat(600),
                origin: 'https://example.com',
                'x-ost-caller': 'github-actions',
                'x-github-run-id': '12345',
                'x-github-run-attempt': '2',
                'x-github-event-name': 'workflow_dispatch',
            },
        });

        expect(result.statusCode).to.equal(500);
        expect(requestLog.calledOnce).to.be.true;
        const metadata = JSON.parse(requestLog.firstCall.args[0]);
        expect(metadata).to.include({
            event: 'ost-products-write-request',
            method: 'get',
            requestId: 'request-123',
            forwardedFor: '192.0.2.1, 192.0.2.2',
            userAgent: 'a'.repeat(512),
            origin: 'https://example.com',
            caller: 'github-actions',
            githubRunId: '12345',
            githubRunAttempt: '2',
            githubEvent: 'workflow_dispatch',
        });
        expect(JSON.stringify([...requestLog.args, ...errorLog.args])).not.to.include('secret-');
        expect(global.fetch.called).to.be.false;
    });

    for (const { name, key, configuredKey } of [
        { name: 'both keys are undefined', key: undefined, configuredKey: undefined },
        { name: 'both keys are empty', key: '', configuredKey: '' },
        { name: 'both keys are null', key: null, configuredKey: null },
        { name: 'the configured key is missing', key: 'test-key', configuredKey: undefined },
        { name: 'the supplied key is missing', key: undefined, configuredKey: 'test-key' },
        { name: 'the supplied key is incorrect', key: 'wrong-key', configuredKey: 'test-key' },
    ]) {
        it(`rejects the request without fetching or writing when ${name}`, async () => {
            const previousValue = storedValue;

            const result = await writeModule.main({ ...params, key, OST_WRITE_API_KEY: configuredKey });

            expect(result.statusCode).to.equal(500);
            expect(result.body).to.include('Invalid or missing action api key');
            expect(global.fetch.called).to.be.false;
            expect(state.put.called).to.be.false;
            expect(storedValue).to.equal(previousValue);
        });
    }

    for (const aosKey of [undefined, null, '']) {
        it(`rejects a missing AOS API key (${JSON.stringify(aosKey)}) without fetching or writing`, async () => {
            const previousValue = storedValue;

            const result = await writeModule.main({ ...params, AOS_API_KEY: aosKey });

            expect(result.statusCode).to.equal(500);
            expect(result.body).to.include('Missing AOS API key');
            expect(errorLog.calledOnceWithExactly('Missing AOS API key')).to.be.true;
            expect(global.fetch.called).to.be.false;
            expect(state.put.called).to.be.false;
            expect(storedValue).to.equal(previousValue);
        });
    }

    for (const { name, body } of [
        { name: 'empty AOS arrays', body: [] },
        { name: 'AOS error objects', body: { error: 'Forbidden' } },
    ]) {
        it(`returns an error and preserves the existing cache for ${name}`, async () => {
            const previousValue = storedValue;
            global.fetch.resolves({ json: async () => body });

            const result = await writeModule.main(params);

            expect(result.statusCode).to.equal(500);
            expect(result.body).to.include('empty');
            expect(state.put.called).to.be.false;
            expect(storedValue).to.equal(previousValue);
        });
    }

    it('replaces the cache with a non-empty catalog and retains the maximum TTL', async () => {
        global.fetch.onFirstCall().resolves({ json: async () => aosResponse });

        const result = await writeModule.main(params);

        expect(result.statusCode).to.equal(200);
        expect(state.put.calledOnce).to.be.true;
        expect(state.put.firstCall.args).to.deep.equal(['ostResult', storedValue, { ttl: 31536000 }]);
        const saved = JSON.parse(brotliDecompressSync(Buffer.from(storedValue, 'base64')).toString());
        expect(saved.combinedProducts).to.deep.equal(expectedProducts);
        expect(new Date(saved.dateTime).toString()).not.to.equal('Invalid Date');
        expect(JSON.parse(requestLog.lastCall.args[0])).to.include({
            event: 'ost-products-write-saved',
            productCount: Object.keys(expectedProducts).length,
            dateTime: saved.dateTime,
        });
        expect(requestLog.lastCall.calledAfter(state.put.firstCall)).to.be.true;
    });

    it('does not log a successful save when the State write fails', async () => {
        global.fetch.onFirstCall().resolves({ json: async () => aosResponse });
        state.put.rejects(new Error('State unavailable'));

        const result = await writeModule.main(params);

        expect(result.statusCode).to.equal(500);
        expect(requestLog.args.flat().join('\n')).not.to.include('ost-products-write-saved');
    });
});
