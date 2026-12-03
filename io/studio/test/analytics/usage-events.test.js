const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire').noCallThru();

const FRAGMENT_ID = '01234567-1234-1234-1234-012345678901';
const EVENT_ID = '01234567-1234-1234-1234-012345678902';
const AUTH = { authorization: 'Bearer valid-token' };
const NOW = Date.parse('2026-12-02T12:00:00Z');
const DAY = 86400000;
const ORGANIZATIONS = [
    {
        orgRef: { authSrc: 'AdobeOrg', ident: '3B962FB55F5F922E0A495C88@AdobeOrg' },
        groups: [{ groupName: 'GRP-ODIN-MAS-ACOM-AUTHORS' }],
    },
];

describe('Studio usage events', () => {
    let state;
    let action;
    let allowed;
    let keys;
    let organizations;

    beforeEach(() => {
        sinon.stub(Date, 'now').returns(NOW);
        organizations = ORGANIZATIONS;
        sinon.stub(global, 'fetch').callsFake(async () => ({ ok: true, json: async () => organizations }));
        keys = [];
        state = {
            put: sinon.stub().resolves(),
            get: sinon.stub().resolves(null),
            async *list() {
                yield { keys };
            },
        };
        allowed = sinon.stub().callsFake(async (token, client) => token === 'valid-token' && client === 'mas-studio');
        action = proxyquire('../../src/analytics/usage-events.js', {
            '@adobe/aio-lib-state': { init: async () => state },
            '@adobe/aio-sdk': { Core: { Logger: () => ({ error() {} }) } },
            '../../utils.js': { ...require('../../utils.js'), isAllowed: allowed },
        });
    });

    afterEach(() => sinon.restore());

    const request = (input = {}) => ({ __ow_headers: AUTH, environment: 'e59433', ...input });
    const event = (overrides = {}) => ({
        id: EVENT_ID,
        fragmentId: FRAGMENT_ID,
        event: 'view',
        kind: 'card',
        surfaces: ['acom'],
        ...overrides,
    });

    it('requires a Studio-client token and verified MAS organization membership', async () => {
        expect((await action.main(request({ __ow_headers: {} }))).statusCode).to.equal(403);
        organizations = [{ ...ORGANIZATIONS[0], groups: [{ groupName: 'UNRELATED-GROUP' }] }];
        expect((await action.main(request())).statusCode).to.equal(403);
        expect(state.put.called).to.be.false;
        expect(state.get.called).to.be.false;
    });

    it('records only anonymous dimensions using a server timestamp and 30-day expiration', async () => {
        const result = await action.main(
            request({
                __ow_method: 'post',
                ...event({ surfaces: ['acom', 'acom', 'ccd'] }),
                at: 1,
                email: 'not-stored',
                title: 'not-stored',
            }),
        );
        expect(result.statusCode).to.equal(202);
        const [key, value, options] = state.put.firstCall.args;
        expect(key).to.equal(`studioUsage_e59433_2026-12-02_acom_ccd_${EVENT_ID}`);
        expect(JSON.parse(value)).to.deep.equal({
            fragmentId: FRAGMENT_ID,
            event: 'view',
            kind: 'card',
            surfaces: ['acom', 'ccd'],
            at: NOW,
        });
        expect(options.ttl).to.equal(30 * 86400);
        expect(result.headers['Cache-Control']).to.equal('no-store');
    });

    it('validates event and environment inputs before writing', async () => {
        for (const invalid of [
            { environment: 'other' },
            { fragmentId: '../private' },
            { id: 'invalid' },
            { event: 'delete' },
            { kind: 'unknown' },
            { surfaces: ['*'] },
            { surfaces: 'acom' },
        ]) {
            const result = await action.main(request({ __ow_method: 'post', ...event(), ...invalid }));
            expect(result.statusCode).to.equal(400);
        }
        expect(state.put.called).to.be.false;
    });

    it('authenticates original headers before parsing an untrusted raw body', async () => {
        const result = await action.main(
            request({
                __ow_headers: {},
                __ow_method: 'post',
                __ow_body: Buffer.from(JSON.stringify({ __ow_headers: AUTH, ...event() })).toString('base64'),
            }),
        );
        expect(result.statusCode).to.equal(403);
        expect(state.put.called).to.be.false;
    });

    it('reads all pages, scopes by environment, and excludes expired and out-of-window records', async () => {
        const freshKey = `studioUsage_e59433_2026-12-02_${EVENT_ID}`;
        const oldKey = `studioUsage_e59433_2026-11-01_${EVENT_ID}`;
        keys = [freshKey, oldKey];
        let selection;
        state.list = async function* (options) {
            selection = options.match;
            yield { keys: [oldKey] };
            yield { keys: [freshKey, freshKey, `${freshKey}-expired`] };
        };
        state.get.withArgs(freshKey).resolves({ value: JSON.stringify({ ...event(), at: NOW - 1000 }) });
        const result = await action.main(request({ days: 1 }));
        expect(selection).to.equal('studioUsage_e59433_*');
        expect(result.statusCode).to.equal(200);
        expect(result.body.totals).to.deep.equal({ view: 1, edit: 0, publish: 0 });
        expect(state.get.calledWith(oldKey)).to.be.false;
    });

    it('does not silently display partial counts for an oversized report', async () => {
        keys = Array.from({ length: 10001 }, (_, i) => `studioUsage_e59433_2026-12-02_${i}`);
        const result = await action.main(request());
        expect(result.statusCode).to.equal(413);
        expect(state.get.called).to.be.false;
    });

    it('restricts State lookups to the selected surface before reading event records', async () => {
        let selection;
        state.list = async function* (options) {
            selection = options.match;
            yield { keys: [] };
        };
        await action.main(request({ surface: 'ccd' }));
        expect(selection).to.equal('studioUsage_e59433_*_ccd_*');
        expect(state.get.called).to.be.false;
    });

    it('reports backend failures as unavailable, never as zero usage', async () => {
        state.list = async function* () {
            throw new Error('State unavailable');
        };
        const result = await action.main(request());
        expect(result.statusCode).to.equal(503);
        expect(result.body).to.not.have.property('totals');
    });

    it('counts shared-surface events once overall and in every targeted surface', () => {
        const events = [
            { ...event({ fragmentId: EVENT_ID, kind: 'promotion', surfaces: ['acom', 'ccd'] }), at: NOW - 1000 },
            { ...event({ event: 'edit' }), at: NOW - 2000 },
            { ...event({ event: 'publish' }), at: NOW - 3000 },
            { ...event(), at: NOW - 2 * DAY },
            { ...event(), at: NOW + 1000 },
        ];
        const report = action.summarizeEvents(events, NOW - DAY, NOW);
        expect(report.totals).to.deep.equal({ view: 1, edit: 1, publish: 1 });
        expect(report.surfaces.acom.view).to.equal(1);
        expect(report.surfaces.ccd.view).to.equal(1);
        expect(report.topViewed).to.deep.equal([]);
        expect(report.topEdited[0].fragmentId).to.equal(FRAGMENT_ID);
        expect(report.days.reduce((sum, day) => sum + day.edit, 0)).to.equal(1);
        expect(report.hours[11].edit).to.equal(1);
        const ccd = action.summarizeEvents(events, NOW - DAY, NOW, 'ccd');
        expect(ccd.totals).to.deep.equal({ view: 1, edit: 0, publish: 0 });
    });

    it('validates report periods and returns explicit empty report data', async () => {
        expect((await action.main(request({ days: 365 }))).statusCode).to.equal(400);
        const { body } = await action.main(request({ days: 7 }));
        expect(body.totals).to.deep.equal({ view: 0, edit: 0, publish: 0 });
        expect(body.firstEventAt).to.equal(null);
        expect(body.hours).to.have.length(24);
        expect(body.topViewed).to.deep.equal([]);
    });
});
