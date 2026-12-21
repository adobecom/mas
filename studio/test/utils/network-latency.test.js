import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import Events from '../../src/events.js';
import { ODIN_PREVIEW_ORIGIN } from '../../src/constants.js';
import {
    MAX_LOGS_PER_DOMAIN,
    REQUEST_TYPE,
    SLOW_REQUEST_THRESHOLD_MS,
    classifyRequest,
    createTrackedFetch,
    startNetworkLatencyMonitor,
} from '../../src/utils/network-latency.js';

const SLOW = SLOW_REQUEST_THRESHOLD_MS + 1;
const AEM_URL = 'https://author.example.com/adobe/sites/cf/fragments/abc';
const RUNTIME_URL = 'https://14257-masstudio.adobeioruntime.net/api/v1/web/MerchAtScaleStudio/listMembers';
const OPERATIONS_URL = 'https://io.example.com/api/v1/web/MerchAtScaleOperations';

function formData(entries) {
    const body = new FormData();
    Object.entries(entries).forEach(([key, value]) => body.append(key, value));
    return body;
}

function okResponse(headers = { 'X-Request-Id': 'req-1' }) {
    return new Response('{}', { status: 200, headers });
}

function setup({ fetch = async () => okResponse(), duration = SLOW, odinOrigins = ['https://author.example.com'] } = {}) {
    let clock = 0;
    const log = sinon.stub();
    const warn = sinon.stub();
    const now = () => {
        clock += duration;
        return clock;
    };
    return { log, warn, trackedFetch: createTrackedFetch({ fetch, log, warn, odinOrigins, now }) };
}

describe('classifyRequest', () => {
    const rows = [
        ['GET', AEM_URL, 'GET', undefined, REQUEST_TYPE.GET],
        ['HEAD', AEM_URL, 'HEAD', undefined, REQUEST_TYPE.GET],
        ['read-only referencedBy POST', `${AEM_URL}/referencedBy`, 'POST', undefined, REQUEST_TYPE.GET],
        ['read-only fragment usage POST', 'https://io.example.com/fragment-usage', 'POST', undefined, REQUEST_TYPE.GET],
        [
            'read-only modification check POST',
            'https://io.example.com/bulk-check-modifications',
            'POST',
            undefined,
            REQUEST_TYPE.GET,
        ],
        ['read-only product detail POST', 'https://io.example.com/get-product-detail', 'POST', undefined, REQUEST_TYPE.GET],
        ['get operation', `${OPERATIONS_URL}/get-card`, 'POST', undefined, REQUEST_TYPE.GET],
        ['search operation', `${OPERATIONS_URL}/search-cards`, 'POST', undefined, REQUEST_TYPE.GET],
        ['list operation', `${OPERATIONS_URL}/list-products`, 'POST', undefined, REQUEST_TYPE.GET],
        ['resolve operation', `${OPERATIONS_URL}/resolve-offer-selector`, 'POST', undefined, REQUEST_TYPE.GET],
        ['update operation', `${OPERATIONS_URL}/update-card`, 'POST', undefined, REQUEST_TYPE.SAVE],
        ['copy operation', `${OPERATIONS_URL}/copy-card`, 'POST', undefined, REQUEST_TYPE.SAVE],
        ['link operation', `${OPERATIONS_URL}/link-card-to-offer`, 'POST', undefined, REQUEST_TYPE.SAVE],
        ['create operation', `${OPERATIONS_URL}/create-release-cards`, 'POST', undefined, REQUEST_TYPE.SAVE],
        ['local get operation', 'http://localhost:3001/tools/get_card', 'POST', undefined, REQUEST_TYPE.GET],
        ['fragment save PUT', AEM_URL, 'PUT', undefined, REQUEST_TYPE.SAVE],
        ['generic POST', AEM_URL, 'POST', undefined, REQUEST_TYPE.SAVE],
        [
            'fragment publish',
            'https://author.example.com/adobe/sites/cf/fragments/publish',
            'POST',
            undefined,
            REQUEST_TYPE.PUBLISH,
        ],
        ['bulk publish', 'https://io.example.com/bulk-publish', 'POST', undefined, REQUEST_TYPE.PUBLISH],
        ['bulk revert', 'https://io.example.com/bulk-revert', 'POST', undefined, REQUEST_TYPE.PUBLISH],
        ['HTTP DELETE', AEM_URL, 'DELETE', undefined, REQUEST_TYPE.DELETE],
        ['delete form body', AEM_URL, 'POST', formData({ ':operation': 'delete' }), REQUEST_TYPE.DELETE],
        ['non-delete form body', AEM_URL, 'POST', formData({ cmd: 'copyPage' }), REQUEST_TYPE.SAVE],
        ['AI chat', 'https://io.example.com/ai-chat', 'POST', undefined, REQUEST_TYPE.CHAT],
    ];

    rows.forEach(([name, url, method, body, expected]) => {
        it(`classifies ${name} as ${expected}`, () => {
            expect(classifyRequest(url, method, body)).to.equal(expected);
        });
    });
});

describe('createTrackedFetch', () => {
    it('does not report a request at the threshold', async () => {
        const { trackedFetch, log, warn } = setup({ duration: SLOW_REQUEST_THRESHOLD_MS });
        await trackedFetch(AEM_URL);
        expect(log.called || warn.called).to.be.false;
    });

    it('returns the original response', async () => {
        const response = okResponse();
        const { trackedFetch } = setup({ fetch: async () => response });
        expect(await trackedFetch(AEM_URL)).to.equal(response);
    });

    it('forwards the arguments to fetch', async () => {
        const fetch = sinon.stub().resolves(okResponse());
        const { trackedFetch } = setup({ fetch });
        const options = { method: 'PUT' };
        await trackedFetch(AEM_URL, options);
        expect(fetch.firstCall.args).to.deep.equal([AEM_URL, options]);
    });

    it('logs the facts of a slow response', async () => {
        const { trackedFetch, log } = setup();
        await trackedFetch(AEM_URL, { method: 'PUT' });
        expect(log.firstCall.args[0]).to.deep.equal({
            domain: 'author.example.com',
            durationMs: SLOW,
            requestType: REQUEST_TYPE.SAVE,
            method: 'PUT',
            status: 200,
            requestId: 'req-1',
            error: undefined,
        });
    });

    it('warns with the domain and request id', async () => {
        const { trackedFetch, warn } = setup();
        await trackedFetch(AEM_URL);
        expect(warn.firstCall.args[0]).to.equal(
            'author.example.com took longer than 5 seconds to respond - expect slowness. Request Id: req-1',
        );
    });

    it('warns only once while logging every slow request', async () => {
        const { trackedFetch, log, warn } = setup();
        await trackedFetch(AEM_URL);
        await trackedFetch(AEM_URL);
        expect([log.callCount, warn.callCount]).to.deep.equal([2, 1]);
    });

    it('stops logging a domain after the per-domain cap', async () => {
        const { trackedFetch, log } = setup();
        for (let i = 0; i <= MAX_LOGS_PER_DOMAIN; i++) await trackedFetch(AEM_URL);
        expect(log.callCount).to.equal(MAX_LOGS_PER_DOMAIN);
    });

    it('keeps logging other domains after one domain hits the cap', async () => {
        const { trackedFetch, log } = setup();
        for (let i = 0; i < MAX_LOGS_PER_DOMAIN; i++) await trackedFetch(AEM_URL);
        await trackedFetch(OPERATIONS_URL);
        expect(log.lastCall.args[0].domain).to.equal('io.example.com');
    });

    it('reports an unknown request id when the header is missing', async () => {
        const { trackedFetch, log } = setup({ fetch: async () => okResponse({}) });
        await trackedFetch(AEM_URL);
        expect(log.firstCall.args[0].requestId).to.equal('unknown');
    });

    it('rethrows the original error of a slow failure', async () => {
        const failure = new TypeError('Failed to fetch');
        const { trackedFetch } = setup({ fetch: async () => Promise.reject(failure) });
        const caught = await trackedFetch(AEM_URL).catch((err) => err);
        expect(caught).to.equal(failure);
    });

    it('logs the error name of a slow failure', async () => {
        const { trackedFetch, log } = setup({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
        await trackedFetch(AEM_URL).catch(() => {});
        expect(log.firstCall.args[0]).to.include({ error: 'TypeError', requestId: 'unknown' });
    });

    it('ignores an aborted request', async () => {
        const { trackedFetch, log, warn } = setup({
            fetch: async () => Promise.reject(new DOMException('Aborted', 'AbortError')),
        });
        await trackedFetch(AEM_URL).catch(() => {});
        expect(log.called || warn.called).to.be.false;
    });

    it('still warns on a slow request after an aborted one', async () => {
        const fetch = sinon.stub();
        fetch.onFirstCall().rejects(new DOMException('Aborted', 'AbortError'));
        fetch.onSecondCall().resolves(okResponse());
        const { trackedFetch, warn } = setup({ fetch });
        await trackedFetch(AEM_URL).catch(() => {});
        await trackedFetch(AEM_URL);
        expect(warn.calledOnce).to.be.true;
    });

    it('reports a request that timed out', async () => {
        const { trackedFetch, log } = setup({
            fetch: async () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
        });
        await trackedFetch(AEM_URL).catch(() => {});
        expect(log.firstCall.args[0].error).to.equal('TimeoutError');
    });

    it('logs a slow AI chat request without warning', async () => {
        const { trackedFetch, log, warn } = setup();
        await trackedFetch('https://io.example.com/ai-chat', { method: 'POST' });
        expect([log.callCount, warn.callCount]).to.deep.equal([1, 0]);
    });

    it('still warns on a slow request after a slow AI chat', async () => {
        const { trackedFetch, warn } = setup();
        await trackedFetch('https://io.example.com/ai-chat', { method: 'POST' });
        await trackedFetch(AEM_URL);
        expect(warn.calledOnce).to.be.true;
    });

    it('logs a slow Adobe I/O Runtime request without warning', async () => {
        const { trackedFetch, log, warn } = setup();
        await trackedFetch(RUNTIME_URL);
        expect([log.callCount, warn.callCount]).to.deep.equal([1, 0]);
    });

    it('does not use up the warning on a slow Runtime request', async () => {
        const { trackedFetch, warn } = setup();
        await trackedFetch(RUNTIME_URL);
        await trackedFetch(AEM_URL);
        expect(warn.calledOnce).to.be.true;
        expect(warn.firstCall.args[0]).to.include('author.example.com');
    });

    it('warns for a listed Odin preview origin', async () => {
        const { trackedFetch, warn } = setup({ odinOrigins: ['https://odinpreview.corp.adobe.com'] });
        await trackedFetch('https://odinpreview.corp.adobe.com/content/dam/mas/x.json');
        expect(warn.calledOnce).to.be.true;
    });

    it('logs but never warns without Odin origins', async () => {
        const { trackedFetch, log, warn } = setup({ odinOrigins: [] });
        await trackedFetch(AEM_URL);
        expect([log.callCount, warn.callCount]).to.deep.equal([1, 0]);
    });

    it('keeps logging Runtime requests after an Odin domain hits the cap', async () => {
        const { trackedFetch, log } = setup();
        for (let i = 0; i <= MAX_LOGS_PER_DOMAIN; i++) await trackedFetch(AEM_URL);
        await trackedFetch(RUNTIME_URL);
        expect(log.callCount).to.equal(MAX_LOGS_PER_DOMAIN + 1);
        expect(log.lastCall.args[0]).to.include({
            domain: '14257-masstudio.adobeioruntime.net',
            requestType: REQUEST_TYPE.GET,
        });
    });

    it('returns the response when reporting throws', async () => {
        const response = okResponse();
        const { trackedFetch, log } = setup({ fetch: async () => response });
        log.throws(new Error('log failed'));
        expect(await trackedFetch(AEM_URL)).to.equal(response);
    });

    it('rethrows the original error when reporting throws', async () => {
        const failure = new TypeError('Failed to fetch');
        const { trackedFetch, log } = setup({ fetch: async () => Promise.reject(failure) });
        log.throws(new Error('log failed'));
        const caught = await trackedFetch(AEM_URL).catch((err) => err);
        expect(caught).to.equal(failure);
    });

    it('reads the url and method from a Request', async () => {
        const { trackedFetch, log } = setup();
        await trackedFetch(new Request(AEM_URL, { method: 'PUT' }));
        expect(log.firstCall.args[0]).to.include({ domain: 'author.example.com', method: 'PUT' });
    });

    it('normalizes a lower-case method', async () => {
        const { trackedFetch, log } = setup();
        await trackedFetch(AEM_URL, { method: 'put' });
        expect(log.firstCall.args[0]).to.include({ method: 'PUT', requestType: REQUEST_TYPE.SAVE });
    });

    it('reads the domain from a URL object', async () => {
        const { trackedFetch, log } = setup();
        await trackedFetch(new URL(AEM_URL));
        expect(log.firstCall.args[0].domain).to.equal('author.example.com');
    });

    it('resolves a relative url against the page', async () => {
        const { trackedFetch, log } = setup();
        await trackedFetch('/studio.json');
        expect(log.firstCall.args[0].domain).to.equal(window.location.hostname);
    });
});

describe('startNetworkLatencyMonitor', () => {
    let originalFetch;

    beforeEach(() => {
        originalFetch = window.fetch;
    });

    afterEach(() => {
        window.fetch = originalFetch;
    });

    it('routes window.fetch through the original fetch', async () => {
        const response = okResponse();
        const stub = sinon.stub().resolves(response);
        window.fetch = stub;
        startNetworkLatencyMonitor();
        expect(await window.fetch(AEM_URL)).to.equal(response);
        expect(stub.calledOnce).to.be.true;
    });

    describe('with a slow request', () => {
        let emit;
        let meta;
        let lana;
        let originalLana;
        let nowStub;

        function startMonitor(authorUrl) {
            if (authorUrl !== undefined) {
                meta = document.createElement('meta');
                meta.name = 'aem-base-url';
                meta.content = authorUrl;
                document.head.append(meta);
            }
            window.fetch = sinon.stub().resolves(okResponse());
            startNetworkLatencyMonitor();
        }

        beforeEach(() => {
            emit = sinon.stub(Events.toast, 'emit');
            originalLana = window.lana;
            lana = { log: sinon.stub() };
            window.lana = lana;
            nowStub = sinon.stub(performance, 'now');
            nowStub.onFirstCall().returns(0);
            nowStub.returns(SLOW);
        });

        afterEach(() => {
            emit.restore();
            nowStub.restore();
            window.lana = originalLana;
            meta?.remove();
            meta = undefined;
        });

        it('warns for the aem-base-url host', async () => {
            startMonitor('https://author.example.com');
            await window.fetch(AEM_URL);
            expect(emit.calledOnce).to.be.true;
            expect(emit.firstCall.args[0]).to.include({ warning: true, long: true });
            expect(emit.firstCall.args[0].content).to.include('author.example.com took longer than 5 seconds');
        });

        it('warns for the Odin preview origin', async () => {
            startMonitor();
            await window.fetch(`${ODIN_PREVIEW_ORIGIN}/content/dam/mas/x.json`);
            expect(emit.calledOnce).to.be.true;
        });

        it('does not warn for an Adobe I/O Runtime request', async () => {
            startMonitor('https://author.example.com');
            await window.fetch(RUNTIME_URL);
            expect(emit.called).to.be.false;
        });

        it('preserves the warning for Odin when Runtime uses a different localhost port', async () => {
            let elapsed = 0;
            nowStub.callsFake(() => (elapsed += SLOW));
            startMonitor('http://localhost:8080');

            await window.fetch('http://localhost:3001/list-members');
            expect(emit.called).to.be.false;
            await window.fetch('http://localhost:8080/adobe/sites/cf/fragments');
            expect(emit.calledOnce).to.be.true;
            expect(lana.log.callCount).to.equal(2);
        });

        it('does not warn for the author host when the meta is empty', async () => {
            startMonitor('');
            await window.fetch(AEM_URL);
            expect(emit.called).to.be.false;
        });

        it('logs to LANA for merch-at-scale-studio at 100% sampling', async () => {
            startMonitor('https://author.example.com');
            await window.fetch(RUNTIME_URL);
            const [message, options] = lana.log.firstCall.args;
            expect(message).to.include('Slow Studio network request');
            expect(message).to.include('14257-masstudio.adobeioruntime.net');
            expect(options).to.deep.equal({
                clientId: 'merch-at-scale-studio',
                delimiter: '¶',
                sampleRate: 100,
                tags: 'studio',
            });
        });
    });
});
