import { expect } from 'chai';
import sinon from 'sinon';
import filesLib from '@adobe/aio-lib-files';
import { main } from '../src/fragment-cache-cleanup/index.js';
import { DAY, MINUTE } from '../src/fragment/utils/common.js';

describe('fragment cache cleanup', () => {
    let clock;
    let container;
    let files;
    let pages;

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: Date.UTC(2026, 11, 15), toFake: ['Date'] });
        sinon.stub(console, 'log');
        sinon.stub(console, 'error');
        pages = [];
        container = {
            listBlobsFlat: sinon.stub().returns({
                byPage: sinon.stub().callsFake(async function* () {
                    for (const page of pages) yield typeof page === 'function' ? page() : page;
                }),
            }),
            deleteBlob: sinon.stub().resolves(),
        };
        files = { _initWithNewCreds: sinon.stub().resolves(), containerClientPrivate: container };
    });

    afterEach(() => {
        clock.restore();
        sinon.restore();
    });

    const page = (...ages) => ({
        segment: {
            blobItems: ages.map((age, index) => ({
                name: `fragment-cache/res-${age}-${index}.json`,
                properties: { lastModified: new Date(Date.now() - age) },
            })),
        },
    });
    const deleted = () => container.deleteBlob.getCalls().map(({ args: [name] }) => name);

    it('deletes the files of every page not written for more than 3 days', async () => {
        pages = [page(3 * DAY + 1, 3 * DAY, DAY), page(10 * DAY, 4 * DAY)];
        const { statusCode, body } = await main({}, { files });
        expect(statusCode).to.equal(200);
        expect(files._initWithNewCreds.calledBefore(container.listBlobsFlat)).to.be.true;
        expect(container.listBlobsFlat.firstCall.args[0]).to.deep.equal({ prefix: 'fragment-cache/' });
        expect(container.listBlobsFlat.firstCall.returnValue.byPage.firstCall.args[0]).to.deep.equal({ maxPageSize: 1000 });
        expect(deleted()).to.have.members([
            `fragment-cache/res-${3 * DAY + 1}-0.json`,
            `fragment-cache/res-${10 * DAY}-0.json`,
            `fragment-cache/res-${4 * DAY}-1.json`,
        ]);
        expect(body).to.deep.equal({ pages: 2, listed: 5, expired: 3, deleted: 3, failed: 0, completed: true });
        expect(console.log.lastCall.args[0]).to.include('"deleted":3');
    });

    it('initialises its own Files client when none is given', async () => {
        sinon.stub(filesLib, 'init').resolves(files);
        pages = [page(4 * DAY)];
        expect((await main({})).body).to.include({ deleted: 1, completed: true });
    });

    it('only counts expired files in a dry run', async () => {
        pages = [page(4 * DAY, DAY)];
        const { body } = await main({ dryRun: true }, { files });
        expect(container.deleteBlob.called).to.be.false;
        expect(body).to.include({ listed: 2, expired: 1, deleted: 0, completed: true });
        expect(console.log.lastCall.args[0]).to.include('(dry run)');
    });

    it('logs failed deletions and carries on', async () => {
        pages = [page(4 * DAY, 5 * DAY, 6 * DAY)];
        container.deleteBlob.onFirstCall().rejects(new Error('503'));
        const { body } = await main({}, { files });
        expect(body).to.include({ expired: 3, deleted: 2, failed: 1, completed: true });
        expect(console.error.calledWithMatch(/failed to delete fragment-cache\/res-.*: 503/)).to.be.true;
    });

    it('stops after its time budget, leaving the next pages to the next run', async () => {
        pages = [page(4 * DAY), () => (clock.tick(8 * MINUTE + 1), page(4 * DAY)), page(4 * DAY)];
        const { body } = await main({}, { files });
        expect(body).to.deep.equal({ pages: 2, listed: 2, expired: 2, deleted: 2, failed: 0, completed: false });
    });

    it('reports a failed listing', async () => {
        pages = [
            page(4 * DAY),
            () => {
                throw new Error('403');
            },
        ];
        const { statusCode, body } = await main({}, { files });
        expect(statusCode).to.equal(500);
        expect(body).to.include({ pages: 1, deleted: 1, completed: false, error: '403' });
        expect(console.error.calledWithMatch(/fragment cache cleanup failed/)).to.be.true;
    });
});
