import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import {
    createReferenceCache,
    REFERENCE_REQUEST_TIMEOUT_MS,
    REFERENCES_CACHE_TTL_MS,
} from '../../src/references/reference-cache.js';

const SCOPE = ['env', 'user'];

describe('createReferenceCache', () => {
    let cache;
    let pending;
    let load;

    const valueOf = (ids) => Object.fromEntries(ids.map((id) => [id, `value-${id}`]));
    const get = (ids, options = {}) => cache.get(ids, { scope: SCOPE, load, ...options });

    beforeEach(() => {
        cache = createReferenceCache();
        pending = [];
        load = sinon.stub().callsFake((ids, controller) => {
            const request = Promise.withResolvers();
            controller.signal.addEventListener('abort', () => request.reject(controller.signal.reason));
            pending.push({ ids, controller, resolve: () => request.resolve(valueOf(ids)) });
            return request.promise;
        });
    });

    afterEach(() => {
        sinon.restore();
    });

    it('shares one request between concurrent and later callers', async () => {
        const first = get(['a']);
        const second = get(['a']);
        pending[0].resolve();
        await Promise.all([first, second]);
        const later = await get(['a']);

        expect(load.callCount).to.equal(1);
        expect(later.get('a')).to.deep.equal({ a: 'value-a' });
    });

    it('requests only missing ids, in batches of batchSize', async () => {
        const cached = get(['a']);
        pending[0].resolve();
        await cached;

        const batch = get(['a', 'b', 'c', 'd'], { batchSize: 2 });
        for (const request of pending.slice(1)) request.resolve();
        const result = await batch;

        expect(load.getCalls().map((call) => call.args[0])).to.deep.equal([['a'], ['b', 'c'], ['d']]);
        expect([...result.keys()]).to.deep.equal(['a', 'b', 'c', 'd']);
    });

    it('runs at most `concurrency` requests at once, starting the next as one settles', async () => {
        cache = createReferenceCache({ concurrency: 2 });
        const batch = get(['a', 'b', 'c', 'd', 'e'], { batchSize: 1 });
        await Promise.resolve();
        expect(pending.map(({ ids }) => ids)).to.deep.equal([['a'], ['b']]);

        pending[0].resolve();
        await new Promise((resolve) => setTimeout(resolve));
        expect(pending.map(({ ids }) => ids)).to.deep.equal([['a'], ['b'], ['c']]);

        for (let index = 1; index < 5; index += 1) {
            pending[index].resolve();
            await new Promise((resolve) => setTimeout(resolve));
        }
        expect([...(await batch).keys()]).to.deep.equal(['a', 'b', 'c', 'd', 'e']);
    });

    it('never loads a queued request once every caller stops waiting', async () => {
        cache = createReferenceCache({ concurrency: 1 });
        const controller = new AbortController();
        const running = get(['a']);
        const queued = get(['b'], { signal: controller.signal }).catch((error) => error);

        controller.abort(new Error('closed'));
        expect((await queued).message).to.equal('closed');
        pending[0].resolve();
        await running;
        await new Promise((resolve) => setTimeout(resolve));

        expect(load.getCalls().map((call) => call.args[0])).to.deep.equal([['a']]);
    });

    it('rejects at once for an already aborted signal, without a request', async () => {
        const error = await get(['a'], { signal: AbortSignal.abort(new Error('closed')) }).catch((e) => e);

        expect(error.message).to.equal('closed');
        expect(load.called).to.be.false;
    });

    it('keeps a request going while another caller still waits on it', async () => {
        const controller = new AbortController();
        const abandoned = get(['a'], { signal: controller.signal }).catch((error) => error);
        const waiting = get(['a']);

        controller.abort(new Error('closed'));
        pending[0].resolve();

        expect((await abandoned).message).to.equal('closed');
        expect((await waiting).get('a')).to.deep.equal({ a: 'value-a' });
        expect(pending[0].controller.signal.aborted).to.be.false;
    });

    it('aborts a request once every caller stops waiting, and requests again on the next call', async () => {
        const controller = new AbortController();
        const abandoned = get(['a'], { signal: controller.signal }).catch((error) => error);

        controller.abort(new Error('closed'));
        await abandoned;
        const retry = get(['a']);
        pending[1].resolve();
        await retry;

        expect(pending[0].controller.signal.aborted).to.be.true;
        expect(load.callCount).to.equal(2);
    });

    it(`times out a request that ignores abort after ${REFERENCE_REQUEST_TIMEOUT_MS} ms, and forgets it`, async () => {
        const clock = sinon.useFakeTimers();
        load.onFirstCall().returns(new Promise(() => {}));
        let settled = false;
        const hung = get(['a']).catch((error) => {
            settled = true;
            return error;
        });

        await clock.tickAsync(REFERENCE_REQUEST_TIMEOUT_MS - 1);
        expect(settled).to.be.false;
        await clock.tickAsync(1);

        expect((await hung).name).to.equal('TimeoutError');
        const retry = get(['a']);
        pending[0].resolve();
        await retry;
        expect(load.callCount).to.equal(2);
        expect(clock.countTimers()).to.equal(0);
    });

    it('does not keep a failed or null result', async () => {
        load.onFirstCall().rejects(new Error('503'));
        load.onSecondCall().resolves(null);
        load.onThirdCall().resolves(valueOf(['a']));

        expect((await get(['a']).catch((error) => error)).message).to.equal('503');
        expect((await get(['a'])).get('a')).to.equal(null);
        expect((await get(['a'])).get('a')).to.deep.equal({ a: 'value-a' });
        expect(load.callCount).to.equal(3);
    });

    it('does not keep the ids `keep` rejects, keeping the rest of the batch', async () => {
        cache = createReferenceCache({ keep: (value, id) => id !== 'b' });
        load = sinon.stub().callsFake(async (ids) => valueOf(ids));

        await get(['a', 'b'], { batchSize: 2 });
        await get(['a', 'b'], { batchSize: 2 });

        expect(load.args.map(([ids]) => ids)).to.deep.equal([['a', 'b'], ['b']]);
    });

    it('does not let a request from before a clear evict its replacement', async () => {
        const controller = new AbortController();
        const old = get(['a'], { signal: controller.signal }).catch((error) => error);
        cache.clear();
        const replacement = get(['a']);
        pending[1].resolve();
        await replacement;

        controller.abort(new Error('closed'));
        await old;
        await get(['a']);

        expect(load.callCount).to.equal(2);
    });

    it('forgets every result when the scope changes', async () => {
        load.callsFake(async (ids) => valueOf(ids));
        await get(['a']);

        await get(['a'], { scope: ['env', 'other-user'] });

        expect(load.callCount).to.equal(2);
    });

    it('requests again once the TTL has passed', async () => {
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        load.callsFake(async (ids) => valueOf(ids));
        await get(['a']);
        clock.tick(REFERENCES_CACHE_TTL_MS - 1);
        await get(['a']);
        clock.tick(1);
        await get(['a']);

        expect(load.callCount).to.equal(2);
    });
});
