import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { AEM } from '../../src/aem/aem.js';
import { CARD_MODEL_PATH, PROMOTION_MODEL_PATH } from '../../src/constants.js';
import { fetchUsageActivity, recordUsageEvent, usageDimensions } from '../../src/analytics/usage-events.js';

const FRAGMENT = {
    id: '01234567-1234-1234-1234-012345678901',
    path: '/content/dam/mas/acom/en_US/card',
    model: { path: CARD_MODEL_PATH },
    fields: [],
    etag: 'etag',
};

describe('Studio activity instrumentation', () => {
    let metadata;
    let originalToken;
    let requests;

    beforeEach(() => {
        originalToken = sessionStorage.getItem('masAccessToken');
        sessionStorage.setItem('masAccessToken', 'test-token');
        metadata = [
            ['io-base-url', 'https://io.example.test/Studio'],
            ['aem-author-url', 'https://author-p22655-e59471.adobeaemcloud.com'],
        ].map(([name, content]) => {
            const meta = document.createElement('meta');
            meta.name = name;
            meta.content = content;
            document.head.append(meta);
            return meta;
        });
        requests = sinon.stub(window, 'fetch').resolves({ ok: true, json: async () => ({ accepted: true }) });
    });

    afterEach(() => {
        for (const meta of metadata) meta.remove();
        if (originalToken === null) sessionStorage.removeItem('masAccessToken');
        else sessionStorage.setItem('masAccessToken', originalToken);
        sinon.restore();
    });

    it('records anonymous metadata without content or user identity', async () => {
        await recordUsageEvent('view', { ...FRAGMENT, title: 'Private content', modified: { by: 'not-sent' } });
        expect(requests.callCount).to.equal(1);
        const [url, options] = requests.firstCall.args;
        expect(url).to.equal('https://io.example.test/Studio/studio-usage-events');
        expect(JSON.parse(options.body)).to.include({
            event: 'view',
            environment: 'e59471',
            fragmentId: FRAGMENT.id,
            kind: 'card',
        });
        expect(JSON.parse(options.body)).to.not.have.property('title');
        expect(JSON.parse(options.body)).to.not.have.property('modified');
        expect(options.keepalive).to.equal(true);
    });

    it('preserves all promotion surfaces and deduplicates targets', () => {
        const dimensions = usageDimensions({
            ...FRAGMENT,
            path: '/content/dam/mas/promotions/sale',
            model: { path: PROMOTION_MODEL_PATH },
            fields: [{ name: 'surfaces', values: ['ACOM, ccd', 'acom'] }],
        });
        expect(dimensions.surfaces).to.deep.equal(['acom', 'ccd']);
    });

    it('treats a failed telemetry send as recoverable rather than failing the operation', async () => {
        requests.rejects(new Error('offline'));
        const warning = sinon.stub(console, 'warn');
        await recordUsageEvent('edit', FRAGMENT);
        expect(warning.calledOnce).to.be.true;
    });

    it('does not send anonymous or unconfigured traffic', async () => {
        sessionStorage.removeItem('masAccessToken');
        await recordUsageEvent('view', FRAGMENT);
        expect(requests.called).to.be.false;
    });

    it('requests shared activity with the selected environment, period, surface, and signal', async () => {
        const signal = new AbortController().signal;
        await fetchUsageActivity({ days: 30, surface: 'ccd', signal });
        const [url, options] = requests.firstCall.args;
        const query = new URL(url).searchParams;
        expect(query.get('environment')).to.equal('e59471');
        expect(query.get('days')).to.equal('30');
        expect(query.get('surface')).to.equal('ccd');
        expect(options.signal).to.equal(signal);
    });

    it('reports unavailable activity instead of returning invented zero counts', async () => {
        requests.resolves({ ok: false, status: 404 });
        const error = await fetchUsageActivity().catch((error) => error);
        expect(error.message).to.include('must be deployed');
    });

    it('distinguishes missing access from a missing deployment', async () => {
        requests.resolves({ ok: false, status: 403 });
        const error = await fetchUsageActivity().catch((error) => error);
        expect(error.message).to.include('Studio access group');
    });

    it('records successful save and accepted publish requests, but not failed requests or unpublishes', async () => {
        const aem = new AEM('test');
        sinon.stub(aem, 'pollUpdatedFragment').resolves(FRAGMENT);
        requests.withArgs(aem.cfPublishUrl).resolves({
            ok: true,
            json: async () => ({ items: [{ path: FRAGMENT.path, status: 'SUCCESS_TRIGGERED' }] }),
        });
        await aem.saveFragment(FRAGMENT, { refetchEtag: false });
        await aem.publishFragment(FRAGMENT);
        await aem.unpublishFragment(FRAGMENT);
        requests.withArgs(aem.cfPublishUrl).resolves({ ok: false, status: 403, statusText: 'Forbidden' });
        await aem.publishFragment(FRAGMENT).catch(() => {});
        const recorded = requests
            .getCalls()
            .filter(({ args }) => args[0].endsWith('/studio-usage-events'))
            .map(({ args }) => JSON.parse(args[1].body).event);
        expect(recorded).to.deep.equal(['edit', 'publish']);
    });

    it('records only accepted fragments from a partially rejected batch', async () => {
        const aem = new AEM('test');
        const rejected = { ...FRAGMENT, id: '01234567-1234-1234-1234-012345678902', path: `${FRAGMENT.path}-rejected` };
        requests.withArgs(aem.cfPublishUrl).resolves({
            ok: true,
            json: async () => ({
                items: [
                    { path: FRAGMENT.path, status: 'SUCCESS_TRIGGERED' },
                    { path: rejected.path, status: 'ERROR_FORBIDDEN' },
                ],
            }),
        });
        await aem.publishFragments([FRAGMENT, rejected]);
        await aem.publishFragment(rejected);
        const recorded = requests
            .getCalls()
            .filter(({ args }) => args[0].endsWith('/studio-usage-events'))
            .map(({ args }) => JSON.parse(args[1].body).fragmentId);
        expect(recorded).to.deep.equal([FRAGMENT.id]);
    });
});
