const { expect } = require('chai');
const chai = require('chai');
const proxyquire = require('proxyquire').noCallThru();
const sinon = require('sinon');
const sinonChai = require('sinon-chai');

chai.use(sinonChai);

const { toEpochHour, HOUR_MS, MAX_PAGES_RETURNED, PAGE_RETENTION_HOURS } = require('../../src/fragment-usage/pages');

const VALID_ID = '5c6e5bdb-161b-4d8d-a3c7-3ea3f843cfb4';
const OTHER_ID = '2be045ca-0449-4331-86a1-f1d547810a3c';
const AUTH = { authorization: 'Bearer valid-token' };

/** The package input every io/studio action receives: Studio's IMS client. */
const INPUTS = { allowedClientId: 'mas-studio' };

/**
 * Loads the action with IMS validation and State reads stubbed. The stubbed isAllowed keeps the
 * real contract: a missing token is never allowed.
 */
function loadAction({ valid = true, record = null, readError = null } = {}) {
    const readUsage = readError ? sinon.stub().rejects(readError) : sinon.stub().resolves(record);
    const isAllowed = sinon.stub().callsFake(async (token) => valid && Boolean(token));
    const state = {};
    const stateInit = sinon.stub().resolves(state);
    const action = proxyquire('../../src/fragment-usage/usage', {
        '@adobe/aio-sdk': { Core: { Logger: () => ({ info() {}, warn() {}, error() {} }) } },
        '@adobe/aio-lib-state': { init: stateInit },
        '../../utils.js': { ...require('../../utils.js'), isAllowed },
        './state': { readUsage },
    });
    return { action, readUsage, isAllowed, state, stateInit };
}

const { MAX_BATCH_FRAGMENT_IDS } = loadAction().action;

const uuid = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

describe('fragment-usage usage action', () => {
    describe('authorization', () => {
        it('rejects a request with no authorization header', async () => {
            const { action } = loadAction();
            const response = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: {} });
            expect(response.statusCode).to.equal(401);
        });

        it('rejects a token IMS says is invalid', async () => {
            const { action } = loadAction({ valid: false });
            const response = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(response.statusCode).to.equal(401);
        });

        it('only accepts tokens issued to the Studio IMS client', async () => {
            const { action, isAllowed } = loadAction();
            await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(isAllowed).to.have.been.calledWith('valid-token');
        });

        it('checks authorization before it looks at the fragment id', async () => {
            const { action, readUsage } = loadAction({ valid: false });
            await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: {} });
            expect(readUsage).to.not.have.been.called;
        });
    });

    describe('fragmentId validation', () => {
        it('requires a fragmentId', async () => {
            const { action } = loadAction();
            const response = await action.main({ ...INPUTS, __ow_headers: AUTH });
            expect(response.statusCode).to.equal(400);
        });

        ["'; DROP TABLE logs --", 'a b', "id' OR '1'='1", '../etc/passwd', 'wrong-fragment-id'].forEach((value) => {
            it(`rejects ${JSON.stringify(value)} rather than sanitising it`, async () => {
                const { action, readUsage } = loadAction();
                const response = await action.main({ ...INPUTS, fragmentId: value, __ow_headers: AUTH });
                expect(response.statusCode).to.equal(400);
                expect(readUsage).to.not.have.been.called;
            });
        });

        it('reads the fragment id from a raw base64 JSON body', async () => {
            // The gateway usually merges a JSON body into params, but the other Studio actions also
            // accept it raw in __ow_body, so this one does too.
            const { action, readUsage } = loadAction();
            const rawBody = Buffer.from(JSON.stringify({ fragmentId: VALID_ID })).toString('base64');
            const response = await action.main({ ...INPUTS, __ow_body: rawBody, __ow_headers: AUTH });
            expect(response.statusCode).to.equal(200);
            expect(readUsage).to.have.been.calledWith(VALID_ID);
        });

        it('accepts a uuid', async () => {
            const { action } = loadAction();
            const response = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(response.statusCode).to.equal(200);
        });
    });

    describe('response', () => {
        it('reports no pages for a fragment the rollup has never seen', async () => {
            const { action } = loadAction({ record: null });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(body.available).to.equal(true);
            expect(body.pages).to.deep.equal([]);
        });

        it('returns the consuming pages ranked by request count, with their countries', async () => {
            const nowHour = toEpochHour(Date.now());
            const record = {
                updatedAt: 'now',
                pages: {
                    [nowHour - 1]: {
                        'https://www.adobe.com/a': { requests: 5, countries: { US: 5 } },
                        'https://www.adobe.com/b': { requests: 9, countries: { JP: 9 } },
                    },
                    [nowHour - 2]: {
                        'https://www.adobe.com/a': { requests: 7, countries: { US: 4, CA: 3 } },
                    },
                },
            };
            const { action } = loadAction({ record });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });

            expect(body.pages).to.deep.equal([
                {
                    url: 'https://www.adobe.com/a',
                    locale: '',
                    requests: 12,
                    countries: { US: 9, CA: 3 },
                    regions: { 'LATAM/Americas': 12 },
                },
                { url: 'https://www.adobe.com/b', locale: '', requests: 9, countries: { JP: 9 }, regions: { JAPAC: 9 } },
            ]);
        });

        it('reports one url served in several locales as separate rows', async () => {
            const nowHour = toEpochHour(Date.now());
            const record = {
                updatedAt: 'now',
                pages: {
                    [nowHour - 1]: {
                        'https://www.adobe.com/a#en_US': {
                            url: 'https://www.adobe.com/a',
                            locale: 'en_US',
                            requests: 5,
                            countries: { US: 5 },
                        },
                        'https://www.adobe.com/a#en_GB': {
                            url: 'https://www.adobe.com/a',
                            locale: 'en_GB',
                            requests: 9,
                            countries: { GB: 9 },
                        },
                    },
                },
            };
            const { action } = loadAction({ record });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });

            expect(body.pages).to.deep.equal([
                { url: 'https://www.adobe.com/a', locale: 'en_GB', requests: 9, countries: { GB: 9 }, regions: { EMEA: 9 } },
                {
                    url: 'https://www.adobe.com/a',
                    locale: 'en_US',
                    requests: 5,
                    countries: { US: 5 },
                    regions: { 'LATAM/Americas': 5 },
                },
            ]);
        });

        it('leaves out hours that aged past the retention window since the last rollup', async () => {
            // The rollup only rewrites fragments that still get traffic, so a quiet fragment keeps
            // its old hours in State until the record expires.
            const stale = toEpochHour(Date.now()) - PAGE_RETENTION_HOURS - 1;
            const record = { updatedAt: 'then', pages: { [stale]: { 'https://www.adobe.com/old': { requests: 5 } } } };
            const { action } = loadAction({ record });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(body.pages).to.deep.equal([]);
        });

        it('returns an empty page list for traffic that carried no referer', async () => {
            const { action } = loadAction({ record: { updatedAt: 'now', pages: {} } });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(body.pages).to.deep.equal([]);
        });

        it('surfaces the rollup timestamp so the UI can show how fresh the data is', async () => {
            const updatedAt = '2026-09-17T12:00:00.000Z';
            const { action } = loadAction({ record: { updatedAt, pages: {} } });
            const { body } = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(body.updatedAt).to.equal(updatedAt);
        });

        it('never echoes the Grafana service token', async () => {
            const { action } = loadAction({ record: { updatedAt: 'now', pages: {} } });
            const response = await action.main({
                ...INPUTS,
                fragmentId: VALID_ID,
                __ow_headers: AUTH,
                GRAFANA_SERVICE_TOKEN: 'glsa_secret',
            });
            expect(JSON.stringify(response)).to.not.contain('glsa_secret');
        });
    });

    describe('batch request', () => {
        it('returns the same usage per id as the single-id request', async () => {
            const nowHour = toEpochHour(Date.now());
            const record = {
                updatedAt: 'now',
                pages: { [nowHour - 1]: { 'https://www.adobe.com/a': { requests: 5, countries: { US: 5 } } } },
            };
            const { action } = loadAction({ record });
            const single = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            const batch = await action.main({ ...INPUTS, fragmentIds: [VALID_ID], __ow_headers: AUTH });

            expect(batch.statusCode).to.equal(200);
            expect(batch.body.available).to.equal(true);
            expect(batch.body.items[VALID_ID]).to.deep.equal({ updatedAt: single.body.updatedAt, pages: single.body.pages });
        });

        it('reads each distinct id once, sharing one State client', async () => {
            const { action, readUsage, state, stateInit } = loadAction();
            const { body } = await action.main({
                ...INPUTS,
                fragmentIds: [VALID_ID, OTHER_ID, VALID_ID],
                __ow_headers: AUTH,
            });

            expect(Object.keys(body.items)).to.deep.equal([VALID_ID, OTHER_ID]);
            expect(body.items[OTHER_ID]).to.deep.equal({ updatedAt: null, pages: [] });
            expect(stateInit).to.have.been.calledOnce;
            expect(readUsage).to.have.been.calledTwice;
            expect(readUsage).to.have.been.calledWith(VALID_ID, state);
            expect(readUsage).to.have.been.calledWith(OTHER_ID, state);
        });

        it(`accepts ${MAX_BATCH_FRAGMENT_IDS} ids`, async () => {
            const { action, readUsage } = loadAction();
            const fragmentIds = Array.from({ length: MAX_BATCH_FRAGMENT_IDS }, (_, index) => uuid(index));
            const response = await action.main({ ...INPUTS, fragmentIds, __ow_headers: AUTH });

            expect(response.statusCode).to.equal(200);
            expect(readUsage).to.have.callCount(MAX_BATCH_FRAGMENT_IDS);
        });

        it('keeps a full batch of the busiest fragments under the 1 MB web action response limit', async () => {
            const countries = Object.fromEntries(
                ['US', 'CA', 'MX', 'BR', 'JP', 'KR', 'AU', 'IN', 'GB', 'DE', 'FR', 'IT', 'ES', 'NL'].map((country) => [
                    country,
                    9_999_999,
                ]),
            );
            const regions = { 'LATAM/Americas': 99_999_999, JAPAC: 99_999_999, EMEA: 99_999_999 };
            const byPage = {};
            for (let index = 0; index < MAX_PAGES_RETURNED; index += 1) {
                const url = `https://www.adobe.com/${'x'.repeat(170)}/${index}`;
                byPage[`${url}#en_US`] = { url, locale: 'en_US', requests: 9_999_999, countries, regions };
            }
            const record = { updatedAt: new Date().toISOString(), pages: { [toEpochHour(Date.now())]: byPage } };
            const { action } = loadAction({ record });
            const fragmentIds = Array.from({ length: MAX_BATCH_FRAGMENT_IDS }, (_, index) => uuid(index));
            const response = await action.main({ ...INPUTS, fragmentIds, __ow_headers: AUTH });

            expect(response.body.items[uuid(0)].pages).to.have.length(MAX_PAGES_RETURNED);
            expect(Buffer.byteLength(JSON.stringify(response.body))).to.be.below(1024 * 1024);
        });

        it('lists the ids that would pass the response budget as truncated instead of returning them', async () => {
            const byPage = {};
            for (let index = 0; index < MAX_PAGES_RETURNED; index += 1) {
                const url = `https://www.adobe.com/${'x'.repeat(2000)}/${index}`;
                byPage[`${url}#en_US`] = { url, locale: 'en_US', requests: 1 };
            }
            const record = { updatedAt: new Date().toISOString(), pages: { [toEpochHour(Date.now())]: byPage } };
            const { action } = loadAction({ record });
            const fragmentIds = Array.from({ length: MAX_BATCH_FRAGMENT_IDS }, (_, index) => uuid(index));
            const { body } = await action.main({ ...INPUTS, fragmentIds, __ow_headers: AUTH });

            expect(Buffer.byteLength(JSON.stringify(body))).to.be.below(1024 * 1024);
            expect(body.truncated).to.have.length.above(0);
            expect([...Object.keys(body.items), ...body.truncated]).to.deep.equal(fragmentIds);
        });

        it('omits truncated when every item fits', async () => {
            const { action } = loadAction();
            const { body } = await action.main({ ...INPUTS, fragmentIds: [VALID_ID, OTHER_ID], __ow_headers: AUTH });

            expect(body).to.not.have.property('truncated');
        });

        it('prunes every item against the hour the request arrived', async () => {
            const clock = sinon.useFakeTimers({ now: (toEpochHour(Date.now()) + 1) * HOUR_MS - 1, toFake: ['Date'] });
            try {
                const oldestKept = toEpochHour(Date.now()) - PAGE_RETENTION_HOURS + 1;
                const record = { updatedAt: 'now', pages: { [oldestKept]: { 'https://www.adobe.com/a': { requests: 1 } } } };
                const { action, readUsage } = loadAction({ record });
                readUsage.callsFake(async () => {
                    clock.tick(HOUR_MS);
                    return record;
                });
                const { body } = await action.main({ ...INPUTS, fragmentIds: [VALID_ID, OTHER_ID], __ow_headers: AUTH });

                expect(body.items[VALID_ID].pages).to.have.length(1);
                expect(body.items[OTHER_ID].pages).to.have.length(1);
            } finally {
                clock.restore();
            }
        });

        for (const [label, fragmentIds] of [
            ['an empty list', []],
            [
                `${MAX_BATCH_FRAGMENT_IDS + 1} ids`,
                Array.from({ length: MAX_BATCH_FRAGMENT_IDS + 1 }, (_, index) => uuid(index)),
            ],
            ['a non-uuid', [VALID_ID, 'abc']],
            ['a nested list', [[VALID_ID]]],
            ['a string', VALID_ID],
        ]) {
            it(`rejects ${label}`, async () => {
                const { action, readUsage } = loadAction();
                const response = await action.main({ ...INPUTS, fragmentIds, __ow_headers: AUTH });
                expect(response.statusCode).to.equal(400);
                expect(readUsage).to.not.have.been.called;
            });
        }

        it('rejects a batch without a token', async () => {
            const { action, readUsage } = loadAction();
            const response = await action.main({ ...INPUTS, fragmentIds: [VALID_ID], __ow_headers: {} });
            expect(response.statusCode).to.equal(401);
            expect(readUsage).to.not.have.been.called;
        });

        it('returns 500 when a read fails', async () => {
            const { action } = loadAction({ readError: new Error('state down') });
            const response = await action.main({ ...INPUTS, fragmentIds: [VALID_ID], __ow_headers: AUTH });
            expect(response.statusCode).to.equal(500);
        });
    });

    describe('failure handling', () => {
        it('returns 500 rather than throwing when State is unreachable', async () => {
            const { action } = loadAction({ readError: new Error('state down') });
            const response = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(response.statusCode).to.equal(500);
        });

        it('keeps internal error details out of the response', async () => {
            const { action } = loadAction({ readError: new Error('ECONNREFUSED 10.0.0.12:443') });
            const response = await action.main({ ...INPUTS, fragmentId: VALID_ID, __ow_headers: AUTH });
            expect(JSON.stringify(response.body)).to.not.contain('10.0.0.12');
        });
    });
});
