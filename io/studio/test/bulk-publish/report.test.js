const { expect } = require('chai');
const sinon = require('sinon');
const { generateReport, REPORT_STATUS, MAX_REPORT_PATHS } = require('../../src/bulk-publish/report.js');

const PROJECT_PUBLISHED_AT = '2026-01-10T10:00:00.000Z';
const ROOT = '/content/dam/mas/acom/en_US';
const INDEX = `${ROOT}/dictionary/index`;

const projectFragment = (paths, extra = {}) => ({
    fragment: {
        fields: [
            { name: 'fragments', values: paths },
            { name: 'locales', values: [] },
            { name: 'publishedAt', values: [PROJECT_PUBLISHED_AT] },
            { name: 'lastResult', values: [JSON.stringify({ total: paths.length, published: paths.length })] },
        ],
        ...extra,
    },
});

const found = (path, status, extra = {}) => ({ state: 'ok', fragment: { id: `id-${path}`, path, status, ...extra } });

const run = (
    paths,
    { fragments = {}, entries = null, authorEntries = [], project = projectFragment(paths).fragment, overrides = {} } = {},
) => {
    const deps = {
        checkFragment: async (path) => fragments[path] || { state: 'not-found' },
        readPublishedIndexEntries: async () => entries,
        readLiveAuthorIndexEntries: async () => authorEntries,
        processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)),
        ...overrides,
    };
    return generateReport({ projectId: 'p1', project, odinEndpoint: 'https://odin', authToken: 'tok', deps });
};

describe('bulk-publish/report.js', () => {
    it('does not report SUCCESS_TRIGGERED as published without a live check', async () => {
        const path = `${ROOT}/card-a`;
        const report = await run([path], { fragments: { [path]: found(path, 'DRAFT') } });
        expect(report.summary.reportedPublished).to.equal(1);
        expect(report.rows[0].status).to.equal(REPORT_STATUS.NOT_LIVE);
        expect(report.summary.live).to.equal(0);

        const errored = await run([path], { fragments: { [path]: { state: 'error', message: 'boom' } } });
        expect(errored.rows[0].status).to.equal(REPORT_STATUS.FAILED);
    });

    it('flags a dictionary index as failed when its published version or direct-hydrated view lacks the new placeholders', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: [`${ROOT}/dictionary/other`] });
        const index = report.rows.find((r) => r.path === INDEX);
        expect(index.status).to.equal(REPORT_STATUS.FAILED);
        expect(index.reason).to.equal('index-lacks-placeholders');

        const ok = await run([placeholder], { fragments, entries: [`id-${placeholder}`] });
        expect(ok.rows.find((r) => r.path === INDEX).status).to.equal(REPORT_STATUS.LIVE);
    });

    it('marks a live placeholder absent from the published index as not-in-published-index', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: [`${ROOT}/dictionary/other`] });
        const row = report.rows.find((r) => r.path === placeholder);
        expect(row.status).to.equal(REPORT_STATUS.FAILED);
        expect(row.reason).to.equal('not-in-published-index');
    });

    it('does not count a placeholder absent from the published index as live', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: [] });
        expect(report.summary.live).to.equal(0);
    });

    it('keeps a placeholder listed in the published index live', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: [`id-${placeholder}`] });
        expect(report.rows.find((r) => r.path === placeholder).status).to.equal(REPORT_STATUS.LIVE);
    });

    it('does not flag the index when the only missing placeholder has no AEM id', async () => {
        const placeholder = `${ROOT}/dictionary/gone`;
        const fragments = { [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: [] });
        expect(report.rows.find((r) => r.path === INDEX).status).to.equal(REPORT_STATUS.LIVE);
    });

    it('incident case: 114 items with 21 indexes not live reports 72 live and 42 failed (21 indexes + 21 placeholders), not 113/114 published', async () => {
        const fragments = {};
        const paths = [];
        for (let i = 0; i < 72; i++) {
            const path = `/content/dam/mas/acom/en_US/card-${i}`;
            paths.push(path);
            fragments[path] = found(path, 'PUBLISHED');
        }
        for (let i = 0; i < 21; i++) {
            const placeholder = `/content/dam/mas/acom/loc${i}/dictionary/key`;
            const index = `/content/dam/mas/acom/loc${i}/dictionary/index`;
            paths.push(placeholder, index);
            fragments[placeholder] = found(placeholder, 'PUBLISHED');
            fragments[index] = found(index, 'PUBLISHED');
        }
        const project = {
            fields: [
                { name: 'fragments', values: paths },
                { name: 'lastResult', values: [JSON.stringify({ total: 114, published: 113 })] },
            ],
        };
        const report = await run(paths, { fragments, entries: [], project });
        expect(report.summary).to.include({ total: 114, live: 72, failed: 42, reportedPublished: 113 });
        expect(report.summary.live).to.not.equal(report.summary.reportedPublished);
    });

    describe('explicitly selected dictionary index', () => {
        const indexOnly = { [INDEX]: found(INDEX, 'PUBLISHED') };

        it('fails when its published version lacks a live author entry', async () => {
            const report = await run([INDEX], { fragments: indexOnly, entries: [], authorEntries: ['id-new'] });
            expect(report.rows[0].status).to.equal(REPORT_STATUS.FAILED);
            expect(report.rows[0].reason).to.equal('index-lacks-placeholders');
        });

        it('stays live when its published version lists every live author entry', async () => {
            const report = await run([INDEX], { fragments: indexOnly, entries: ['id-new'], authorEntries: ['id-new'] });
            expect(report.rows[0].status).to.equal(REPORT_STATUS.LIVE);
        });

        it('fails when its author entries cannot be read', async () => {
            const report = await run([INDEX], { fragments: indexOnly, entries: [], authorEntries: null });
            expect(report.rows[0].status).to.equal(REPORT_STATUS.FAILED);
            expect(report.rows[0].reason).to.equal('author-index-unreadable');
        });

        it('does not read author entries for an index added only for a selected placeholder', async () => {
            const placeholder = `${ROOT}/dictionary/new-key`;
            const readLiveAuthorIndexEntries = sinon.stub().resolves([]);
            await run([placeholder], {
                fragments: { ...indexOnly, [placeholder]: found(placeholder, 'PUBLISHED') },
                entries: [`id-${placeholder}`],
                overrides: { readLiveAuthorIndexEntries },
            });
            expect(readLiveAuthorIndexEntries.called).to.equal(false);
        });
    });

    it('lists a placeholder whose placeholder index was never created', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const report = await run([placeholder], { fragments: { [placeholder]: found(placeholder, 'PUBLISHED') } });
        expect(report.missingIndexes).to.deep.equal([INDEX]);
        const row = report.rows.find((r) => r.path === placeholder);
        expect(row.status).to.equal(REPORT_STATUS.FAILED);
        expect(row.reason).to.equal('placeholder-index-missing');
    });

    it('compares modification date with publish date and project publish date and flags items modified after publishing', async () => {
        const a = `${ROOT}/card-a`;
        const b = `${ROOT}/card-b`;
        const c = `${ROOT}/card-c`;
        const at = (iso) => ({ at: iso });
        const fragments = {
            [a]: found(a, 'MODIFIED', { modified: at('2026-01-12'), published: at('2026-01-11') }),
            [b]: found(b, 'PUBLISHED', { modified: at('2026-01-05'), published: at('2026-01-11') }),
            [c]: found(c, 'MODIFIED', { modified: at('2026-01-12') }),
        };
        const report = await run([a, b, c], { fragments });
        const by = Object.fromEntries(report.rows.map((r) => [r.path, r]));
        expect(by[a].modifiedAfterPublish).to.equal(true);
        expect(by[b].modifiedAfterPublish).to.equal(false);
        expect(by[c].modifiedAfterPublish).to.equal(true);
        expect(by[c].projectPublishedAt).to.equal(PROJECT_PUBLISHED_AT);
    });

    it('flags an item modified after the project publish even when it was republished on its own later', async () => {
        const path = `${ROOT}/card-a`;
        const fragments = {
            [path]: found(path, 'PUBLISHED', { modified: { at: '2026-01-11' }, published: { at: '2026-01-12' } }),
        };
        const report = await run([path], { fragments });
        expect(report.rows[0].modifiedAfterPublish).to.equal(true);
    });

    describe('row labels', () => {
        const card = `${ROOT}/card`;
        const cardFragment = found(card, 'PUBLISHED', {
            title: 'Fragment title',
            model: { path: '/conf/mas/settings/dam/cfm/models/card', id: 'model-id' },
            tags: [{ id: 'mas:customer_segment/individual', title: 'Individual', path: '/content/cq:tags/x', extra: 'drop' }],
            fields: [
                { name: 'variant', type: 'text', values: ['catalog'] },
                { name: 'cardTitle', type: 'text', values: ['Photoshop'] },
                { name: 'description', type: 'long-text', values: ['<p>not needed</p>'] },
            ],
        });

        it('carries the fragment title on the row', async () => {
            const report = await run([card], { fragments: { [card]: cardFragment } });
            expect(report.rows[0].title).to.equal('Fragment title');
        });

        it('carries only the fields needed to build the author label', async () => {
            const report = await run([card], { fragments: { [card]: cardFragment } });
            expect(report.rows[0].labelSource).to.deep.equal({
                title: 'Fragment title',
                model: { path: '/conf/mas/settings/dam/cfm/models/card' },
                tags: [{ id: 'mas:customer_segment/individual', title: 'Individual' }],
                fields: [
                    { name: 'variant', values: ['catalog'] },
                    { name: 'cardTitle', values: ['Photoshop'] },
                ],
            });
        });

        it('leaves title and label source empty when the fragment was not found', async () => {
            const report = await run([card]);
            expect(report.rows[0].title).to.equal('');
            expect(report.rows[0].labelSource).to.equal(null);
        });
    });

    it('summary contains live, failed and not-live counts', async () => {
        const live = `${ROOT}/live`;
        const draft = `${ROOT}/draft`;
        const gone = `${ROOT}/gone`;
        const report = await run([live, draft, gone], {
            fragments: { [live]: found(live, 'PUBLISHED'), [draft]: found(draft, 'DRAFT') },
        });
        expect(report.summary).to.include({ total: 3, live: 1, notLive: 1, failed: 1 });
    });

    it('turns an errored or rate limited check into a failed row', async () => {
        const path = `${ROOT}/card`;
        const report = await run([path], { fragments: { [path]: { state: 'error', message: '429' } } });
        expect(report.rows[0].status).to.equal(REPORT_STATUS.FAILED);
        expect(report.errors).to.deep.equal([{ path, message: '429' }]);
    });

    it('reflects the current state on every run', async () => {
        const path = `${ROOT}/card`;
        const fragments = { [path]: found(path, 'PUBLISHED') };
        const first = await run([path], { fragments });
        fragments[path] = found(path, 'UNPUBLISHED');
        const second = await run([path], { fragments });
        expect(first.rows[0].status).to.equal(REPORT_STATUS.LIVE);
        expect(second.rows[0].status).to.equal(REPORT_STATUS.NOT_LIVE);
    });

    describe('published index reads', () => {
        const placeholder = `${ROOT}/dictionary/key`;
        const card = `${ROOT}/card`;
        const generate = () =>
            generateReport({
                projectId: 'p1',
                project: projectFragment([placeholder, card]).fragment,
                odinEndpoint: 'https://author-p22655-e59471.adobeaemcloud.com',
                authToken: 'test',
                deps: {
                    checkFragment: async (path) => found(path, 'PUBLISHED'),
                    processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)),
                },
            });

        afterEach(() => sinon.restore());

        it('checks published placeholder UUIDs on the target environment without requiring reference paths', async () => {
            const fetch = sinon.stub(global, 'fetch').resolves({
                ok: true,
                json: async () => ({ fields: { entries: [`id-${placeholder}`] } }),
            });
            const report = await generate();
            expect(fetch.firstCall.args[0]).to.equal(
                `https://publish-p22655-e59471.adobeaemcloud.com/adobe/contentFragments/id-${INDEX}?references=direct-hydrated`,
            );
            expect(report.rows.find((row) => row.path === INDEX).status).to.equal(REPORT_STATUS.LIVE);
        });

        it('fails only the index row when published JSON is malformed', async () => {
            sinon.stub(global, 'fetch').resolves({ ok: true, json: async () => JSON.parse('invalid') });
            const report = await generate();
            expect(report.rows.find((row) => row.path === INDEX).reason).to.equal('published-index-unreadable');
            expect(report.rows.find((row) => row.path === card).status).to.equal(REPORT_STATUS.LIVE);
        });

        it('reports the index as unreadable, not empty, when the response has no entries array', async () => {
            sinon.stub(global, 'fetch').resolves({ ok: true, json: async () => ({ fields: {} }) });
            const report = await generate();
            expect(report.rows.find((row) => row.path === INDEX).reason).to.equal('published-index-unreadable');
            expect(report.rows.find((row) => row.path === placeholder).status).to.equal(REPORT_STATUS.FAILED);
        });

        it('bounds each published index read with a 10s abort signal', async () => {
            const timeout = sinon.spy(AbortSignal, 'timeout');
            const fetch = sinon.stub(global, 'fetch').resolves({ ok: true, json: async () => ({ fields: { entries: [] } }) });
            await generate();
            expect(timeout.calledWith(10000)).to.equal(true);
            expect(fetch.firstCall.args[1].signal).to.equal(timeout.firstCall.returnValue);
        });

        it('fails only the index row when its published read is aborted', async () => {
            sinon.stub(global, 'fetch').rejects(new DOMException('timed out', 'TimeoutError'));
            const report = await generate();
            expect(report.rows.find((row) => row.path === INDEX).reason).to.equal('published-index-unreadable');
            expect(report.rows.find((row) => row.path === card).status).to.equal(REPORT_STATUS.LIVE);
        });
    });

    describe('author index reads', () => {
        const author = 'https://author-p22655-e59471.adobeaemcloud.com';
        const references = [
            { fieldName: 'parent', id: 'parent-id', status: 'MODIFIED' },
            { fieldName: 'entries', id: 'live-id', status: 'PUBLISHED' },
            { fieldName: 'entries', id: 'draft-id', status: 'DRAFT' },
        ];
        const generate = () =>
            generateReport({
                projectId: 'p1',
                project: projectFragment([INDEX]).fragment,
                odinEndpoint: author,
                authToken: 'test',
                deps: {
                    checkFragment: async (path) => found(path, 'PUBLISHED'),
                    readPublishedIndexEntries: async () => ['live-id'],
                    processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)),
                },
            });

        afterEach(() => sinon.restore());

        it('reads the author index references from the target author endpoint', async () => {
            const fetch = sinon.stub(global, 'fetch').resolves({ ok: true, status: 200, json: async () => ({ references }) });
            await generate();
            expect(fetch.firstCall.args[0]).to.equal(`${author}/adobe/sites/cf/fragments/id-${INDEX}?references=direct`);
            expect(fetch.firstCall.args[1].headers.Authorization).to.equal('Bearer test');
        });

        it('expects only the live entries of the author index in the published index', async () => {
            sinon.stub(global, 'fetch').resolves({ ok: true, status: 200, json: async () => ({ references }) });
            const report = await generate();
            expect(report.rows[0].status).to.equal(REPORT_STATUS.LIVE);
        });

        it('reports the author index as unreadable when the response has no references array', async () => {
            sinon.stub(global, 'fetch').resolves({ ok: true, status: 200, json: async () => ({}) });
            const report = await generate();
            expect(report.rows[0].reason).to.equal('author-index-unreadable');
        });
    });

    it('fails a placeholder whose index exists but is not live', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'DRAFT') };
        const report = await run([placeholder], { fragments });
        const row = report.rows.find((r) => r.path === placeholder);
        expect(row.status).to.equal(REPORT_STATUS.FAILED);
        expect(row.reason).to.equal('placeholder-index-not-live');
        expect(report.summary.live).to.equal(0);
    });

    it('fails a row whose AEM status is neither live nor not-live', async () => {
        const path = `${ROOT}/card-a`;
        const report = await run([path], { fragments: { [path]: found(path, 'ARCHIVED') } });
        expect(report.rows[0].status).to.equal(REPORT_STATUS.FAILED);
        expect(report.rows[0].reason).to.equal('unknown-status');
    });

    it('treats an unparseable lastResult as no reported counts', async () => {
        const path = `${ROOT}/card-a`;
        const project = projectFragment([path]).fragment;
        project.fields.find((field) => field.name === 'lastResult').values = ['{not json'];
        const report = await run([path], { fragments: { [path]: found(path, 'PUBLISHED') }, project });
        expect(report.summary.reportedPublished).to.equal(null);
        expect(report.summary.reportedTotal).to.equal(null);
    });

    describe('default AEM check', () => {
        afterEach(() => sinon.restore());

        it('reads each fragment from the target author endpoint when no check is injected', async () => {
            const path = `${ROOT}/card-a`;
            const fetch = sinon.stub(global, 'fetch').resolves({
                ok: true,
                status: 200,
                json: async () => ({ items: [{ id: 'id-a', path, status: 'PUBLISHED' }] }),
            });
            const report = await generateReport({
                projectId: 'p1',
                project: projectFragment([path]).fragment,
                odinEndpoint: 'https://author-p22655-e59471.adobeaemcloud.com',
                authToken: 'test',
                deps: { processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)) },
            });
            expect(fetch.firstCall.args[0]).to.include(
                'https://author-p22655-e59471.adobeaemcloud.com/adobe/sites/cf/fragments?path=',
            );
            expect(report.rows[0].status).to.equal(REPORT_STATUS.LIVE);
        });

        it('turns a non-404 AEM error into a check-failed row', async () => {
            const path = `${ROOT}/card-a`;
            sinon.stub(global, 'fetch').resolves({ ok: false, status: 503 });
            const report = await generateReport({
                projectId: 'p1',
                project: projectFragment([path]).fragment,
                odinEndpoint: 'https://author-p22655-e59471.adobeaemcloud.com',
                authToken: 'test',
                deps: { processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)) },
            });
            expect(report.rows[0].reason).to.equal('check-failed');
        });

        it('turns a 404 into a not-found row', async () => {
            const path = `${ROOT}/card-a`;
            sinon.stub(global, 'fetch').resolves({ ok: false, status: 404 });
            const report = await generateReport({
                projectId: 'p1',
                project: projectFragment([path]).fragment,
                odinEndpoint: 'https://author-p22655-e59471.adobeaemcloud.com',
                authToken: 'test',
                deps: { processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)) },
            });
            expect(report.rows[0].reason).to.equal('not-found');
        });
    });

    it('rejects a project larger than the report limit with a 413 before checking AEM', async () => {
        const paths = Array.from({ length: MAX_REPORT_PATHS + 1 }, (value, i) => `${ROOT}/card-${i}`);
        const check = sinon.stub();
        const error = await generateReport({
            projectId: 'p1',
            project: projectFragment(paths).fragment,
            odinEndpoint: 'https://odin',
            authToken: 'tok',
            deps: { checkFragment: check },
        }).catch((err) => err);
        expect(error.statusCode).to.equal(413);
        expect(error.message).to.include(String(MAX_REPORT_PATHS));
        expect(check.called).to.equal(false);
    });

    it('includes cards and variations published through the persisted snapshot paths', async () => {
        const card = `${ROOT}/card-a`;
        const cascaded = `${ROOT}/cascaded-card`;
        const project = projectFragment([card]).fragment;
        project.fields.push({
            name: 'snapshots',
            values: [JSON.stringify({ path: card }), JSON.stringify({ path: cascaded })],
        });
        const report = await run([card], {
            project,
            fragments: { [card]: found(card, 'PUBLISHED'), [cascaded]: found(cascaded, 'DRAFT') },
        });
        expect(report.rows.map((r) => r.path)).to.include(cascaded);
        expect(report.rows.find((r) => r.path === cascaded).status).to.equal(REPORT_STATUS.NOT_LIVE);
    });

    it('reports attempted paths even when their snapshot failed', async () => {
        const card = `${ROOT}/card-a`;
        const cascaded = `${ROOT}/cascaded-card`;
        const project = projectFragment([card]).fragment;
        project.fields.find((field) => field.name === 'lastResult').values = [
            JSON.stringify({ total: 2, published: 2, attemptedPaths: [card, cascaded] }),
        ];
        project.fields.push({ name: 'snapshots', values: [JSON.stringify({ path: card })] });
        const report = await run([card], {
            project,
            fragments: { [card]: found(card, 'PUBLISHED'), [cascaded]: found(cascaded, 'DRAFT') },
        });

        expect(report.rows.map((row) => row.path)).to.deep.equal([card, cascaded]);
        expect(report.rows[1].status).to.equal(REPORT_STATUS.NOT_LIVE);
    });

    it('ignores snapshot entries without a path', async () => {
        const card = `${ROOT}/card-a`;
        const project = projectFragment([card]).fragment;
        project.fields.push({ name: 'snapshots', values: [JSON.stringify({ publishComplete: false }), 'not-json'] });
        const report = await run([card], { project, fragments: { [card]: found(card, 'PUBLISHED') } });
        expect(report.rows).to.have.length(1);
    });

    it('does not count a placeholder as live when the published index cannot be read', async () => {
        const placeholder = `${ROOT}/dictionary/new-key`;
        const fragments = { [placeholder]: found(placeholder, 'PUBLISHED'), [INDEX]: found(INDEX, 'PUBLISHED') };
        const report = await run([placeholder], { fragments, entries: null });
        const row = report.rows.find((r) => r.path === placeholder);
        expect(row.status).to.equal(REPORT_STATUS.FAILED);
        expect(row.reason).to.equal('check-failed');
        expect(report.summary.live).to.equal(0);
    });

    it('turns a check that throws into a check-failed row without failing the report', async () => {
        const good = `${ROOT}/card-a`;
        const bad = `${ROOT}/card-b`;
        const report = await generateReport({
            projectId: 'p1',
            project: projectFragment([good, bad]).fragment,
            odinEndpoint: 'https://odin',
            authToken: 'tok',
            deps: {
                checkFragment: async (path) => {
                    if (path === bad) throw new Error('Unexpected token');
                    return found(path, 'PUBLISHED');
                },
                processBatchWithConcurrency: (items, size, processor) => Promise.all(items.map(processor)),
            },
        });
        expect(report.rows.find((r) => r.path === good).status).to.equal(REPORT_STATUS.LIVE);
        const row = report.rows.find((r) => r.path === bad);
        expect(row.status).to.equal(REPORT_STATUS.FAILED);
        expect(row.reason).to.equal('check-failed');
        expect(report.errors).to.deep.include({ path: bad, message: 'Unexpected token' });
    });

    describe('report deadline', () => {
        const DEADLINE_MS = 45000;
        let clock;
        beforeEach(() => {
            clock = sinon.useFakeTimers();
        });
        afterEach(() => clock.restore());

        const cards = (count) => Array.from({ length: count }, (value, i) => `${ROOT}/card-${String(i).padStart(2, '0')}`);
        const generateWith = (paths, deps) =>
            generateReport({
                projectId: 'p1',
                project: projectFragment(paths).fragment,
                odinEndpoint: 'https://odin',
                authToken: 'tok',
                deps,
            });
        const resolvesAfter = (ms) => (path) =>
            new Promise((resolve) => setTimeout(() => resolve(found(path, 'PUBLISHED')), ms));

        it('marks the paths still unchecked at the deadline as check-failed without calling AEM', async () => {
            const check = sinon.stub().callsFake(resolvesAfter(30000));
            const pending = generateWith(cards(15), { checkFragment: check });
            await clock.tickAsync(DEADLINE_MS);
            const report = await pending;
            expect(check.callCount).to.equal(10);
            expect(report.rows.slice(10).map((row) => row.reason)).to.deep.equal(Array(5).fill('check-failed'));
        });

        it('stops throttling batches once the deadline has passed', async () => {
            const now = sinon.stub().returns(DEADLINE_MS + 1);
            now.onFirstCall().returns(0);
            let settled = false;
            generateWith(cards(50), { checkFragment: sinon.stub(), now }).then(() => {
                settled = true;
            });
            await clock.tickAsync(0);
            expect(settled).to.equal(true);
        });

        it('uses only the remaining action budget for AEM checks', async () => {
            clock.tick(40000);
            const path = `${ROOT}/card`;
            let report;
            generateReport({
                projectId: 'p1',
                project: projectFragment([path]).fragment,
                odinEndpoint: 'https://odin',
                authToken: 'tok',
                deadline: 45000,
                deps: { checkFragment: resolvesAfter(65000) },
            }).then((result) => {
                report = result;
            });

            await clock.tickAsync(5000);

            expect(report?.errors).to.deep.equal([{ path, message: 'report deadline exceeded' }]);
        });

        it('limits a running AEM check to the time left before the deadline', async () => {
            const path = `${ROOT}/card`;
            const pending = generateWith([path], { checkFragment: resolvesAfter(65000) });
            await clock.tickAsync(DEADLINE_MS);
            const report = await pending;
            expect(report.errors).to.deep.equal([{ path, message: 'report deadline exceeded' }]);
        });

        it('limits a published index read to the time left before the deadline', async () => {
            const placeholder = `${ROOT}/dictionary/key`;
            const pending = generateWith([placeholder], {
                checkFragment: async (path) => found(path, 'PUBLISHED'),
                readPublishedIndexEntries: () => new Promise(() => {}),
            });
            await clock.tickAsync(DEADLINE_MS);
            const report = await pending;
            expect(report.rows.find((row) => row.path === INDEX).reason).to.equal('published-index-unreadable');
        });
    });
});
