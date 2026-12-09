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

    beforeEach(() => {
        originalFetch = global.fetch;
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
    });
});
