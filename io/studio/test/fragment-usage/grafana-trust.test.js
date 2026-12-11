const { expect } = require('chai');
const sinon = require('sinon');
const { fetchHourlyPages } = require('../../src/fragment-usage/grafana.js');

describe('fragment-usage grafana — the service token only goes to the TrafficPeak host', () => {
    let fetchStub;
    let originalFetch;
    beforeEach(() => {
        originalFetch = global.fetch;
        fetchStub = sinon.stub().resolves({ ok: true, json: async () => ({ results: { A: { frames: [] } } }) });
        global.fetch = fetchStub;
    });
    afterEach(() => {
        global.fetch = originalFetch;
        sinon.restore();
    });

    const window = [Date.UTC(2026, 11, 9, 10, 0, 0), Date.UTC(2026, 11, 9, 11, 0, 0)];

    it('queries the TrafficPeak host when the caller passes another url', async () => {
        await fetchHourlyPages(window[0], window[1], { token: 't', url: 'https://other-host.example' });
        expect(fetchStub.firstCall.args[0]).to.match(/^https:\/\/adobe-grafana\.trafficpeak\.live\//);
    });
});
