const { restoreVersionFields } = require('../common/fragment-version.cjs');
const { fail, digest, snapshotName } = require('./operation-store.js');

function content(fragment) {
    return {
        title: fragment.title ?? '',
        description: fragment.description ?? '',
        fields: fragment.fields.map(({ name, values }) => ({ name, values: structuredClone(values) })),
    };
}

function contentDigest(fragment) {
    const value = content(fragment);
    value.fields.sort((a, b) => a.name.localeCompare(b.name));
    return digest(value);
}

function snapshotDigest(snapshot) {
    if (snapshot.version === undefined) {
        return digest([snapshot.originalEtag, snapshot.before, snapshot.after, snapshot.patches]);
    }
    if (snapshot.version !== 2 || !/^[a-f0-9]{64}$/.test(snapshot.expectedAfterHash)) {
        fail(503, 'Original snapshot schema is unsupported or invalid');
    }
    return digest([snapshot.version, snapshot.originalEtag, snapshot.before, snapshot.expectedAfterHash, snapshot.patches]);
}

async function readSnapshot(context, operation, target) {
    const stored = await context.store.read(snapshotName(operation.id, target.id));
    if (!stored) return null;
    const snapshot = stored.value;
    if (
        snapshot.operationId !== operation.id ||
        snapshot.fragmentId !== target.id ||
        snapshot.path !== target.path ||
        snapshot.hash !== snapshotDigest(snapshot)
    ) {
        fail(503, 'Original snapshot integrity could not be verified');
    }
    return snapshot;
}

async function capture(context, operation, target, current, plan) {
    if (!plan.changed) return null;
    const snapshot = {
        version: 2,
        operationId: operation.id,
        fragmentId: target.id,
        path: target.path,
        originalEtag: current.etag,
        before: content(current.fragment),
        expectedAfterHash: contentDigest(plan.after),
        patches: plan.patches,
    };
    snapshot.hash = snapshotDigest(snapshot);
    await context.store.create(snapshotName(operation.id, target.id), snapshot);
    const confirmed = await readSnapshot(context, operation, target);
    if (!confirmed) fail(503, 'Snapshot storage was not confirmed; fragment was not modified');
    return confirmed;
}

function expectedContentDigest(snapshot, undo) {
    if (undo) return contentDigest(snapshot.before);
    return snapshot.version === 2 ? snapshot.expectedAfterHash : contentDigest(snapshot.after);
}

function restoreContent(snapshot, fragment) {
    if (
        digest(fragment.fields.map(({ name }) => name).sort()) !== digest(snapshot.before.fields.map(({ name }) => name).sort())
    ) {
        fail(409, 'Fragment field schema changed; restoration requires manual recovery');
    }
    return {
        ...snapshot.before,
        fields: restoreVersionFields(
            fragment.fields,
            snapshot.before.fields,
            snapshot.before.fields.map(({ name }) => name),
        ),
    };
}

module.exports = { content, contentDigest, readSnapshot, capture, expectedContentDigest, restoreContent };
