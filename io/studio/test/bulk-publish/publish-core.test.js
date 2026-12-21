const { expect } = require('chai');
const sinon = require('sinon');
const sinonChai = require('sinon-chai');
const chai = require('chai');
const proxyquire = require('proxyquire');

chai.use(sinonChai);

const ODIN = 'https://author-p22655-test.adobeaemcloud.com';

describe('bulk-publish/publish-core.js — publishResolved', () => {
    let core;
    let publishChunkStub;
    const logger = { info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };

    beforeEach(() => {
        publishChunkStub = sinon.stub();
        core = proxyquire('../../src/bulk-publish/publish-core.js', {
            './publisher.js': { publishChunk: publishChunkStub },
        });
    });

    afterEach(() => sinon.restore());

    it('groups paths by locale, chunks, publishes, and returns flat details', async () => {
        publishChunkStub.callsFake(async ({ chunk }) => chunk.map((path) => ({ path, status: 'published' })));

        const resolved = ['/content/dam/mas/acom/en_US/a', '/content/dam/mas/acom/es_MX/a'];
        const details = await core.publishResolved(resolved, ODIN, 'token', logger);

        expect(details).to.have.length(2);
        expect(details.every((d) => d.status === 'published')).to.be.true;
        expect(publishChunkStub.callCount).to.equal(2);
    });

    it('directly replicates an explicitly selected dictionary index', async () => {
        const indexPath = '/content/dam/mas/acom/en_US/dictionary/index';
        publishChunkStub.resolves([{ path: indexPath, status: 'published' }]);

        const details = await core.publishResolved([indexPath], ODIN, 'token', logger);

        expect(publishChunkStub).to.have.been.calledOnce;
        expect(publishChunkStub.firstCall.args[0]).to.deep.include({
            chunk: [indexPath],
            replicate: true,
        });
        expect(details).to.deep.equal([{ path: indexPath, status: 'published' }]);
    });

    it('separates explicit indexes from workflow publishing without publishing them twice', async () => {
        publishChunkStub.callsFake(async ({ chunk }) => chunk.map((path) => ({ path, status: 'published' })));
        const indexPath = '/content/dam/mas/acom/en_US/dictionary/index';
        const fragmentPaths = [
            '/content/dam/mas/acom/en_US/dictionary/free',
            '/content/dam/mas/acom/en_US/index',
            '/content/dam/mas/acom/en_US/dictionary/index-copy',
        ];

        const details = await core.publishResolved([indexPath, ...fragmentPaths], ODIN, 'token', logger);
        const indexDetails = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(publishChunkStub).to.have.been.calledTwice;
        expect(publishChunkStub.firstCall.args[0]).to.include({ replicate: false });
        expect(publishChunkStub.firstCall.args[0].chunk).to.deep.equal(fragmentPaths);
        expect(publishChunkStub.secondCall.args[0]).to.include({ replicate: true });
        expect(publishChunkStub.secondCall.args[0].chunk).to.deep.equal([indexPath]);
        expect(details).to.deep.equal([...fragmentPaths, indexPath].map((path) => ({ path, status: 'published' })));
        expect(indexDetails).to.deep.equal([]);
    });
});

describe('bulk-publish/publish-core.js — publishDictionaryIndexes', () => {
    let core;
    let publishChunkStub;
    let fetchFragmentByPathStub;
    const logger = { info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };

    beforeEach(() => {
        publishChunkStub = sinon.stub();
        publishChunkStub.callsFake(async ({ chunk }) => chunk.map((path) => ({ path, status: 'published' })));
        fetchFragmentByPathStub = sinon.stub().resolves({ fragment: null, status: 404 });
        core = proxyquire('../../src/bulk-publish/publish-core.js', {
            './publisher.js': { publishChunk: publishChunkStub },
            '../common.js': {
                fetchFragmentByPath: fetchFragmentByPathStub,
                processBatchWithConcurrency: (items, batchSize, processor) => Promise.all(items.map(processor)),
            },
        });
    });

    afterEach(() => sinon.restore());

    it('publishes one index per dictionary locale with no reference publishing', async () => {
        const details = [
            { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' },
            { path: '/content/dam/mas/acom/en_US/dictionary/buy-now', status: 'published' },
            { path: '/content/dam/mas/acom/fr_FR/dictionary/free', status: 'published' },
        ];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        const publishedPaths = results.map((r) => r.path).sort();
        expect(publishedPaths).to.deep.equal([
            '/content/dam/mas/acom/en_US/dictionary/index',
            '/content/dam/mas/acom/fr_FR/dictionary/index',
        ]);
        for (const call of publishChunkStub.getCalls()) {
            expect(call.args[0].filterReferencesByStatus).to.deep.equal([]);
            expect(call.args[0].replicate).to.be.true;
        }
    });

    it('derives no index from failed or non-dictionary details', async () => {
        const details = [
            { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'failed', reason: 'not-found' },
            { path: '/content/dam/mas/acom/en_US/some-card', status: 'published' },
        ];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(results).to.deep.equal([]);
        expect(publishChunkStub).to.not.have.been.called;
    });

    it('does not republish an index already published in the same run', async () => {
        const details = [
            { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' },
            { path: '/content/dam/mas/acom/en_US/dictionary/index', status: 'published' },
        ];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(results).to.deep.equal([]);
        expect(publishChunkStub).to.not.have.been.called;
    });

    for (const status of ['failed', 'skipped']) {
        it(`does not derive an explicitly selected ${status} index again after publishing a sibling entry`, async () => {
            const indexPath = '/content/dam/mas/acom/en_US/dictionary/index';
            const details = [
                { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' },
                { path: indexPath, status },
            ];

            const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

            expect([...details, ...results].filter(({ path }) => path === indexPath)).to.deep.equal([
                { path: indexPath, status },
            ]);
            expect(fetchFragmentByPathStub).to.not.have.been.called;
            expect(publishChunkStub).to.not.have.been.called;
        });
    }

    it('skips an index that is already published with no pending changes', async () => {
        fetchFragmentByPathStub.resolves({ fragment: { status: 'PUBLISHED' }, status: 200 });
        const details = [{ path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' }];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(results).to.deep.equal([
            { path: '/content/dam/mas/acom/en_US/dictionary/index', status: 'skipped', reason: 'already-published' },
        ]);
        expect(publishChunkStub).to.not.have.been.called;
    });

    it('publishes an index whose status is MODIFIED', async () => {
        fetchFragmentByPathStub.resolves({ fragment: { status: 'MODIFIED' }, status: 200 });
        const details = [{ path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' }];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(results).to.deep.equal([{ path: '/content/dam/mas/acom/en_US/dictionary/index', status: 'published' }]);
    });

    it('publishes when the index status cannot be determined', async () => {
        fetchFragmentByPathStub.resolves({ fragment: null, status: 404 });
        const details = [{ path: '/content/dam/mas/acom/fr_FR/dictionary/free', status: 'published' }];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        expect(results).to.deep.equal([{ path: '/content/dam/mas/acom/fr_FR/dictionary/index', status: 'published' }]);
    });

    it('logs per-locale chunk events when publishing indexes', async () => {
        const localLogger = { info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
        const details = [{ path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' }];

        await core.publishDictionaryIndexes(details, ODIN, 'token', localLogger);

        const events = localLogger.info.getCalls().map((call) => JSON.parse(call.args[0]));
        expect(events.some((e) => e.event === 'chunk-start' && e.locale === 'en_US')).to.be.true;
        expect(events.some((e) => e.event === 'chunk-result' && e.locale === 'en_US')).to.be.true;
    });

    it('skips published indexes while publishing the rest', async () => {
        fetchFragmentByPathStub.callsFake(async (endpoint, path) => {
            if (path.includes('/en_US/')) return { fragment: { status: 'PUBLISHED' }, status: 200 };
            return { fragment: { status: 'MODIFIED' }, status: 200 };
        });
        const details = [
            { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' },
            { path: '/content/dam/mas/acom/fr_FR/dictionary/free', status: 'published' },
        ];

        const results = await core.publishDictionaryIndexes(details, ODIN, 'token', logger);

        const byStatus = Object.fromEntries(results.map((r) => [r.path, r.status]));
        expect(byStatus).to.deep.equal({
            '/content/dam/mas/acom/en_US/dictionary/index': 'skipped',
            '/content/dam/mas/acom/fr_FR/dictionary/index': 'published',
        });
        expect(publishChunkStub.getCalls().flatMap((c) => c.args[0].chunk)).to.deep.equal([
            '/content/dam/mas/acom/fr_FR/dictionary/index',
        ]);
    });
});

describe('bulk-publish/publish-core.js — clearStagedTagsAfterPublish', () => {
    const STAGED = 'mas:studio/internal/staged';
    const CARD = '/content/dam/mas/acom/en_US/card';
    const FR_CARD = '/content/dam/mas/acom/fr_FR/card';
    const logger = { info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
    let core;
    let stubs;
    let publishChunkStub;
    let liveTags;

    beforeEach(() => {
        liveTags = null;
        stubs = {
            fetchFragmentByPath: sinon.stub(),
            patchToOdin: sinon.stub().resolves({ success: true }),
            fetchOdin: sinon.stub().callsFake(async () => ({
                headers: { get: () => 'tag-etag' },
                json: async () => ({ items: liveTags }),
            })),
        };
        publishChunkStub = sinon.stub().callsFake(async ({ chunk }) => chunk.map((path) => ({ path, status: 'published' })));
        core = proxyquire('../../src/bulk-publish/publish-core.js', {
            './publisher.js': { publishChunk: publishChunkStub },
            '../common.js': {
                ...stubs,
                getValues: (fragment, name) => {
                    const index = fragment.fields.findIndex((f) => f.name === name);
                    return index === -1 ? null : { values: fragment.fields[index].values, path: `/fields/${index}` };
                },
            },
        });
    });

    afterEach(() => sinon.restore());

    const card = (tags) => ({
        id: 'id-1',
        etag: 'e1',
        status: 'PUBLISHED',
        modified: { at: '2026-06-03T00:00:00.000Z' },
        fields: [
            { name: 'x', values: [] },
            { name: 'tags', values: tags },
        ],
    });
    const collection = (tags) => ({
        id: 'col-1',
        model: { path: '/conf/mas/settings/dam/cfm/models/collection' },
        status: 'PUBLISHED',
        modified: { at: '2026-06-03T00:00:00.000Z' },
        tags,
        fields: [],
    });

    it('clears the staged tag from a published card and keeps the other tags in order', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: card(['mas:a', STAGED, 'mas:b']), status: 200 });

        const failures = await core.clearStagedTagsAfterPublish(
            [{ path: CARD, status: 'published' }],
            'https://odin',
            't',
            logger,
            STARTED_AT,
        );

        expect(failures).to.deep.equal([]);
        expect(stubs.patchToOdin).to.have.been.calledOnceWith(
            'https://odin',
            'id-1',
            't',
            [{ op: 'replace', path: '/fields/1/values', value: ['mas:a', 'mas:b'] }],
            'e1',
        );
    });

    it('clears the staged tag from a published collection', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: collection([{ id: STAGED }, { id: 'mas:a' }]), status: 200 });
        liveTags = [{ id: STAGED }, { id: 'mas:a' }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        const put = stubs.fetchOdin.getCalls().find((c) => c.args[3]?.method === 'PUT');
        expect(put.args[1]).to.equal('/adobe/sites/cf/fragments/col-1/tags');
        expect(JSON.parse(put.args[3].body)).to.deep.equal({ tags: ['mas:a'] });
        expect(put.args[3].etag).to.equal('tag-etag');
    });

    it('clears the staged tag from a card that keeps it only in its fragment tags', async () => {
        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card(['mas:a']), tags: [{ id: 'mas:a' }, { id: STAGED }] },
            status: 200,
        });
        liveTags = [{ id: 'mas:a' }, { id: STAGED }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        const put = stubs.fetchOdin.getCalls().find((c) => c.args[3]?.method === 'PUT');
        expect(put.args[1]).to.equal('/adobe/sites/cf/fragments/id-1/tags');
        expect(JSON.parse(put.args[3].body)).to.deep.equal({ tags: ['mas:a'] });
        expect(stubs.patchToOdin).to.not.have.been.called;
    });

    it('clears the staged tag from both the tags field and the fragment tags of a card', async () => {
        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card(['mas:a', STAGED]), tags: [{ id: 'mas:a' }, { id: STAGED }] },
            status: 200,
        });
        liveTags = [{ id: 'mas:a' }, { id: STAGED }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        expect(stubs.patchToOdin).to.have.been.calledOnce;
        expect(stubs.fetchOdin.getCalls().some((c) => c.args[3]?.method === 'PUT')).to.be.true;
    });

    it('deletes the collection tags when the staged tag was the only one', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: collection([{ id: STAGED }]), status: 200 });
        liveTags = [{ id: STAGED }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        expect(stubs.fetchOdin.getCalls().some((c) => c.args[3]?.method === 'DELETE')).to.be.true;
    });

    it('does not save fragments without the staged tag', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: card(['mas:a']), status: 200 });

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        expect(stubs.patchToOdin).to.not.have.been.called;
        expect(stubs.fetchOdin).to.not.have.been.called;
    });

    it('clears locale copies and variations, but skips failed details and dictionary paths', async () => {
        stubs.fetchFragmentByPath.callsFake(async () => ({ fragment: card([STAGED]), status: 200 }));
        const variation = '/content/dam/mas/acom/en_US/pzn/card-pzn';
        const details = [
            { path: CARD, status: 'published' },
            { path: FR_CARD, status: 'published' },
            { path: variation, status: 'published' },
            { path: '/content/dam/mas/acom/en_US/failed', status: 'failed' },
            { path: '/content/dam/mas/acom/en_US/dictionary/free', status: 'published' },
        ];

        await core.clearStagedTagsAfterPublish(details, 'https://odin', 't', logger, STARTED_AT);

        expect(stubs.fetchFragmentByPath.getCalls().map((c) => c.args[1])).to.deep.equal([CARD, FR_CARD, variation]);
        expect(stubs.patchToOdin).to.have.been.calledThrice;
    });

    it('reports failures without throwing', async () => {
        stubs.fetchFragmentByPath.onFirstCall().resolves({ fragment: null, status: 404 });
        stubs.fetchFragmentByPath.onSecondCall().resolves({ fragment: card([STAGED]), status: 200 });
        stubs.patchToOdin.resolves({ success: false, error: 'boom' });
        const details = [
            { path: CARD, status: 'published' },
            { path: FR_CARD, status: 'published' },
        ];

        const failures = await core.clearStagedTagsAfterPublish(details, 'https://odin', 't', logger, STARTED_AT);

        expect(failures).to.deep.equal([
            { path: CARD, reason: 'staged-clear-failed', error: 'fetch 404' },
            { path: FR_CARD, reason: 'staged-clear-failed', error: 'tags field: boom' },
        ]);
    });

    it('names the fragment tags step when it fails after the tags field was cleared', async () => {
        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card(['mas:a', STAGED]), tags: [{ id: 'mas:a' }, { id: STAGED }] },
            status: 200,
        });
        liveTags = [{ id: 'mas:a' }, { id: STAGED }];
        stubs.fetchOdin
            .withArgs(sinon.match.any, sinon.match.any, sinon.match.any, sinon.match({ method: 'PUT' }))
            .rejects(new Error('412 Precondition Failed'));

        const failures = await core.clearStagedTagsAfterPublish(
            [{ path: CARD, status: 'published' }],
            'https://odin',
            't',
            logger,
            STARTED_AT,
        );

        expect(failures).to.deep.equal([
            { path: CARD, reason: 'staged-clear-failed', error: 'fragment tags: 412 Precondition Failed' },
        ]);
    });

    it('publishes the cleared fragments again without their references', async () => {
        stubs.fetchFragmentByPath.withArgs('https://odin', CARD).resolves({ fragment: card([STAGED]), status: 200 });
        stubs.fetchFragmentByPath.withArgs('https://odin', FR_CARD).resolves({ fragment: card(['mas:a']), status: 200 });
        const details = [
            { path: CARD, status: 'published' },
            { path: FR_CARD, status: 'published' },
        ];

        await core.clearStagedTagsAfterPublish(details, 'https://odin', 't', logger, STARTED_AT);

        expect(publishChunkStub).to.have.been.calledOnce;
        expect(publishChunkStub.firstCall.args[0]).to.include({ odinEndpoint: 'https://odin', authToken: 't' });
        expect(publishChunkStub.firstCall.args[0].chunk).to.deep.equal([CARD]);
        expect(publishChunkStub.firstCall.args[0].filterReferencesByStatus).to.deep.equal([]);
    });

    it('does not publish again a fragment whose clearing failed', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: card([STAGED]), status: 200 });
        stubs.patchToOdin.resolves({ success: false, error: 'boom' });

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        expect(publishChunkStub).to.not.have.been.called;
    });

    it('reports a cleared fragment that fails to publish again', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: card([STAGED]), status: 200 });
        publishChunkStub.resolves([{ path: CARD, status: 'failed', reason: 'error-referenced' }]);

        const failures = await core.clearStagedTagsAfterPublish(
            [{ path: CARD, status: 'published' }],
            'https://odin',
            't',
            logger,
            STARTED_AT,
        );

        expect(failures).to.deep.equal([{ path: CARD, reason: 'staged-republish-failed', error: 'error-referenced' }]);
    });

    it('keeps tags added after the fragment was read, using the live tags and their etag', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: collection([{ id: STAGED }]), status: 200 });
        liveTags = [{ id: STAGED }, { id: 'mas:new' }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        const put = stubs.fetchOdin.getCalls().find((c) => c.args[3]?.method === 'PUT');
        expect(JSON.parse(put.args[3].body)).to.deep.equal({ tags: ['mas:new'] });
        expect(put.args[3].etag).to.equal('tag-etag');
        expect(stubs.fetchOdin.getCalls().some((c) => c.args[3]?.method === 'DELETE')).to.be.false;
    });

    it('does not save the fragment tags when the live tags no longer have the staged tag', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: collection([{ id: STAGED }]), status: 200 });
        liveTags = [{ id: 'mas:a' }];

        await core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

        expect(stubs.fetchOdin.getCalls().some((c) => ['PUT', 'DELETE'].includes(c.args[3]?.method))).to.be.false;
        expect(publishChunkStub).to.not.have.been.called;
    });

    const STARTED_AT = '2026-06-04T00:00:00.000Z';
    const run = () =>
        core.clearStagedTagsAfterPublish([{ path: CARD, status: 'published' }], 'https://odin', 't', logger, STARTED_AT);

    ['MODIFIED', 'DRAFT'].forEach((status) => {
        it(`clears and republishes a published fragment still ${status} that was not edited after startedAt`, async () => {
            stubs.fetchFragmentByPath.resolves({
                fragment: { ...card([STAGED]), status, modified: { at: '2026-06-03T23:59:00.000Z' } },
                status: 200,
            });

            const failures = await run();

            expect(failures).to.deep.equal([]);
            expect(stubs.patchToOdin).to.have.been.calledOnce;
            expect(publishChunkStub).to.have.been.calledOnce;
            expect(publishChunkStub.firstCall.args[0].chunk).to.deep.equal([CARD]);
            expect(publishChunkStub.firstCall.args[0].filterReferencesByStatus).to.deep.equal([]);
        });
    });

    it('reports staged-clear-conflict, leaves tags untouched and does not republish a fragment modified after startedAt', async () => {
        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card([STAGED]), tags: [{ id: STAGED }], modified: { at: '2026-06-04T00:01:00.000Z' } },
            status: 200,
        });

        const failures = await run();

        expect(failures).to.deep.equal([
            {
                path: CARD,
                reason: 'staged-clear-conflict',
                error: 'edited after publishing started (modified 2026-06-04T00:01:00.000Z)',
            },
        ]);
        expect(stubs.patchToOdin).to.not.have.been.called;
        expect(stubs.fetchOdin).to.not.have.been.called;
        expect(publishChunkStub).to.not.have.been.called;
    });

    it('does not use status === PUBLISHED to decide conflicts', async () => {
        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card([STAGED]), status: 'PUBLISHED', modified: { at: '2026-06-04T00:01:00.000Z' } },
            status: 200,
        });
        expect(await run()).to.have.lengthOf(1);

        stubs.fetchFragmentByPath.resolves({
            fragment: { ...card([STAGED]), status: 'MODIFIED', modified: { at: '2026-06-03T00:00:00.000Z' } },
            status: 200,
        });
        expect(await run()).to.deep.equal([]);
    });

    it('does not report a conflict when the modified timestamp equals startedAt', async () => {
        stubs.fetchFragmentByPath.resolves({ fragment: { ...card([STAGED]), modified: { at: STARTED_AT } }, status: 200 });

        expect(await run()).to.deep.equal([]);
    });

    for (const startedAt of [undefined, 'not-a-date']) {
        it(`leaves staged fragments untouched when startedAt is ${startedAt}`, async () => {
            stubs.fetchFragmentByPath.resolves({ fragment: card([STAGED]), status: 200 });

            const failures = await core.clearStagedTagsAfterPublish(
                [{ path: CARD, status: 'published' }],
                'https://odin',
                't',
                logger,
                startedAt,
            );

            expect(failures).to.deep.equal([
                { path: CARD, reason: 'staged-clear-conflict', error: 'no publish start timestamp' },
            ]);
            expect(stubs.patchToOdin).to.not.have.been.called;
            expect(stubs.fetchOdin).to.not.have.been.called;
            expect(publishChunkStub).to.not.have.been.called;
        });
    }

    [
        ['missing', undefined],
        ['unparseable', { at: 'not-a-date' }],
    ].forEach(([label, modified]) => {
        it(`reports staged-clear-conflict without clearing or republishing when the modified timestamp is ${label}`, async () => {
            stubs.fetchFragmentByPath.resolves({ fragment: { ...card([STAGED]), modified }, status: 200 });

            const failures = await run();

            expect(failures).to.deep.equal([{ path: CARD, reason: 'staged-clear-conflict', error: 'no modified timestamp' }]);
            expect(stubs.patchToOdin).to.not.have.been.called;
            expect(stubs.fetchOdin).to.not.have.been.called;
            expect(publishChunkStub).to.not.have.been.called;
        });
    });

    [
        ['edited after startedAt', { at: '2026-06-04T00:01:00.000Z' }],
        ['without a modified timestamp', undefined],
    ].forEach(([label, modified]) => {
        it(`does not report a fragment without the staged tag ${label}`, async () => {
            stubs.fetchFragmentByPath.resolves({ fragment: { ...card(['mas:a']), modified }, status: 200 });

            expect(await run()).to.deep.equal([]);
        });
    });

    describe('republishing in groups of 50', () => {
        const cardPaths = (count) => Array.from({ length: count }, (v, i) => `/content/dam/mas/acom/en_US/card-${i}`);
        const clearAll = (paths) =>
            core.clearStagedTagsAfterPublish(
                paths.map((path) => ({ path, status: 'published' })),
                'https://odin',
                't',
                logger,
                STARTED_AT,
            );
        const republishedChunks = () => publishChunkStub.getCalls().map((c) => c.args[0].chunk);

        beforeEach(() => {
            stubs.fetchFragmentByPath.callsFake(async () => ({ fragment: card([STAGED]), status: 200 }));
        });

        it('republishes 120 cleared fragments as 50, 50, then the remaining 20', async () => {
            const paths = cardPaths(120);

            await clearAll(paths);

            expect(republishedChunks()).to.deep.equal([paths.slice(0, 50), paths.slice(50, 100), paths.slice(100)]);
        });

        it('republishes the first 50 cleared fragments before clearing the rest', async () => {
            await clearAll(cardPaths(55));

            expect(publishChunkStub.firstCall.calledBefore(stubs.fetchFragmentByPath.getCall(50))).to.be.true;
        });

        it('republishes fewer than 50 cleared fragments in one final call', async () => {
            const paths = cardPaths(12);

            await clearAll(paths);

            expect(republishedChunks()).to.deep.equal([paths]);
        });

        it('does not republish when no fragment was cleared', async () => {
            stubs.fetchFragmentByPath.callsFake(async () => ({ fragment: card(['mas:a']), status: 200 }));

            await clearAll(cardPaths(12));

            expect(publishChunkStub).to.not.have.been.called;
        });

        it('never republishes a fragment reported as a conflict', async () => {
            const paths = cardPaths(60);
            const edited = paths[7];
            stubs.fetchFragmentByPath.callsFake(async (endpoint, path) => ({
                fragment:
                    path === edited ? { ...card([STAGED]), modified: { at: '2026-06-04T00:01:00.000Z' } } : card([STAGED]),
                status: 200,
            }));

            await clearAll(paths);

            expect(republishedChunks().flat()).to.deep.equal(paths.filter((path) => path !== edited));
        });
    });
});
