const { expect } = require('chai');
const {
    createManifest,
    recordApplyResult,
    markApplied,
    evaluateAvailability,
    restorableEntries,
    recordRestoreState,
    UNDO_RETENTION_DAYS_DEFAULT,
} = require('../../src/bulk-edit/undo-manifest.js');

const NOW = new Date('2026-01-01T00:00:00.000Z');

function build() {
    return createManifest({
        operationId: 'op-1',
        jobId: 'job1',
        findJobId: 'find1',
        selectedItems: [
            { id: 'a', path: '/p/a', etag: 'etag-a' },
            { id: 'b', path: '/p/b', etag: 'etag-b' },
        ],
        unselectedItems: [{ id: 'c', path: '/p/c', etag: 'etag-c' }],
        now: NOW,
    });
}

function applied(manifest) {
    recordApplyResult(manifest, {
        id: 'a',
        status: 'REPLACED',
        snapshotId: 'snap-a',
        originalRevision: 'etag-a',
        postApplyRevision: 'etag-a2',
    });
    return markApplied(manifest);
}

describe('bulk-edit/undo-manifest', () => {
    it('records selected and unselected fragments with the default retention', () => {
        const manifest = build();
        expect(manifest.status).to.equal('applying');
        expect(manifest.fragments.a.selected).to.equal(true);
        expect(manifest.fragments.c).to.deep.include({ selected: false, applyOutcome: 'not_selected' });
        const days = (Date.parse(manifest.expiresAt) - Date.parse(manifest.createdAt)) / 86400000;
        expect(days).to.equal(UNDO_RETENTION_DAYS_DEFAULT);
    });

    it('records the apply outcome, revisions and snapshot availability', () => {
        const manifest = build();
        applied(manifest);
        recordApplyResult(manifest, { id: 'b', status: 'FAILED', reason: 'snapshot_failed', originalRevision: 'etag-b' });
        expect(manifest.fragments.a).to.deep.include({
            applyOutcome: 'applied',
            snapshotId: 'snap-a',
            snapshotAvailable: true,
            originalRevision: 'etag-a',
            postApplyRevision: 'etag-a2',
        });
        expect(manifest.fragments.b).to.deep.include({
            applyOutcome: 'failed',
            reason: 'snapshot_failed',
            snapshotAvailable: false,
        });
    });

    it('reports availability reasons', () => {
        const manifest = build();
        expect(evaluateAvailability(manifest, NOW).reason).to.equal('still_applying');
        markApplied(manifest);
        expect(evaluateAvailability(manifest, NOW).reason).to.equal('no_snapshots');
        applied(manifest);
        expect(evaluateAvailability(manifest, NOW)).to.deep.equal({ available: true, reason: null });
        expect(evaluateAvailability(manifest, NOW, true).reason).to.equal('restore_in_progress');
        recordRestoreState(manifest, 'a', { status: 'restored', restoreId: 'r1' });
        expect(evaluateAvailability(manifest, NOW).reason).to.equal('already_restored');
        const later = new Date(Date.parse(manifest.expiresAt) + 1000);
        expect(evaluateAvailability(manifest, later).reason).to.equal('expired');
    });

    it('lists only applied, snapshotted, unrestored entries as restorable', () => {
        const manifest = applied(build());
        expect(restorableEntries(manifest).map((entry) => entry.id)).to.deep.equal(['a']);
        recordRestoreState(manifest, 'a', { status: 'conflict', restoreId: 'r1' });
        expect(restorableEntries(manifest)).to.have.length(1);
    });
});
