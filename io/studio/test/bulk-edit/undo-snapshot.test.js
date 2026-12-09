const { expect } = require('chai');
const proxyquire = require('proxyquire');

function createFakeFiles(overrides = {}) {
    const store = new Map();
    return {
        store,
        write: async (path, body) => {
            if (overrides.writeThrows) throw new Error(overrides.writeThrows);
            store.set(path, overrides.corruptOnWrite ? body.replace('Campus', 'Tampered') : body);
        },
        read: async (path) => {
            if (!store.has(path)) throw new Error('not found');
            return Buffer.from(store.get(path));
        },
        delete: async (path) => {
            for (const key of [...store.keys()]) if (key.startsWith(path)) store.delete(key);
        },
    };
}

function load(files) {
    return proxyquire('../../src/bulk-edit/undo-snapshot.js', { '@adobe/aio-lib-files': { init: async () => files } });
}

const fragment = {
    title: 'T',
    description: 'D',
    fields: [{ name: 'subtitle', values: ['Campus offer'], path: '/fields/0' }],
    tags: [{ id: 'mas:a' }],
};

describe('bulk-edit/undo-snapshot', () => {
    it('builds deterministic snapshot ids', () => {
        const mod = load(createFakeFiles());
        expect(mod.buildSnapshotId('op-1', 'a', 'e1')).to.equal(mod.buildSnapshotId('op-1', 'a', 'e1'));
        expect(mod.buildSnapshotId('op-1', 'a', 'e1')).to.not.equal(mod.buildSnapshotId('op-1', 'a', 'e2'));
        expect(mod.buildSnapshotId('op-1', 'a', 'e1')).to.match(/^snap-[0-9a-f]{16}$/);
    });

    it('round-trips a restore id to its operation id', () => {
        const mod = load(createFakeFiles());
        const operationId = 'op-123e4567-e89b-12d3-a456-426614174000';
        expect(mod.parseRestoreId(mod.buildRestoreId(operationId))).to.deep.equal({ operationId });
        expect(mod.parseRestoreId('nope')).to.equal(null);
    });

    it('writes a snapshot and confirms it by read-back', async () => {
        const files = createFakeFiles();
        const mod = load(files);
        const { snapshotId } = await mod.writeSnapshot('op-1', { id: 'a', path: '/p/a' }, fragment, 'etag-a');
        const stored = await mod.readSnapshot('op-1', 'a');
        expect(stored.snapshotId).to.equal(snapshotId);
        expect(stored.originalRevision).to.equal('etag-a');
        expect(stored.content).to.deep.equal({
            title: 'T',
            description: 'D',
            fields: [{ name: 'subtitle', values: ['Campus offer'] }],
            tags: ['mas:a'],
        });
    });

    it('throws SnapshotWriteError when the read-back does not match', async () => {
        const mod = load(createFakeFiles({ corruptOnWrite: true }));
        try {
            await mod.writeSnapshot('op-1', { id: 'a', path: '/p/a' }, fragment, 'etag-a');
            expect.fail('expected throw');
        } catch (error) {
            expect(error.name).to.equal('SnapshotWriteError');
        }
    });

    it('throws SnapshotWriteError when the write is rejected', async () => {
        const mod = load(createFakeFiles({ writeThrows: 'disk full' }));
        try {
            await mod.writeSnapshot('op-1', { id: 'a', path: '/p/a' }, fragment, 'etag-a');
            expect.fail('expected throw');
        } catch (error) {
            expect(error.name).to.equal('SnapshotWriteError');
            expect(error.message).to.include('disk full');
        }
    });

    it('deletes every file of an operation', async () => {
        const files = createFakeFiles();
        const mod = load(files);
        await mod.writeSnapshot('op-1', { id: 'a', path: '/p/a' }, fragment, 'etag-a');
        await mod.deleteOperationFiles('op-1');
        expect(files.store.size).to.equal(0);
    });
});
