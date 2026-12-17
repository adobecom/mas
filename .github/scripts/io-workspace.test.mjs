import assert from 'node:assert/strict';
import test from 'node:test';

import {
    MARKER,
    cleanupIdle,
    commentBody,
    createPlan,
    deletePlan,
    deleteWorkspace,
    ensureWorkspace,
    idleReason,
    isChangeWorkspace,
    slug,
} from './io-workspace.mjs';

const BRANCH = 'MWPW-12345';
const deployed = (branch, id = 'ws') => ({ id, namespace: `ns-${id}`, info: { branch } });
const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-02-01T00:00:00Z');
const pr = (ref, daysIdle, number = 1) => ({
    number,
    head: { ref },
    updated_at: new Date(now - daysIdle * DAY).toISOString(),
});

// In-memory Console and runtime: `workspaces` maps project -> name -> { id, namespace, info }.
function fakeEffects(workspaces = { www: {}, studio: {} }) {
    const calls = [];
    let next = 0;
    return {
        calls,
        list: async (project) => Object.entries(workspaces[project]).map(([name, ws]) => ({ id: ws.id, name })),
        namespace: async (project, id) => Object.values(workspaces[project]).find((ws) => ws.id === id).namespace,
        info: async (project, namespace) =>
            Object.values(workspaces[project]).find((ws) => ws.namespace === namespace).info ?? null,
        create: async (project, name) => {
            calls.push(['create', project, name]);
            workspaces[project][name] = { id: `id${next++}` };
        },
        createNamespace: async (project, id) => {
            calls.push(['createNamespace', project, id]);
            Object.values(workspaces[project]).find((ws) => ws.id === id).namespace = `ns-${id}`;
        },
        remove: async (project, id) => calls.push(['remove', project, id]),
    };
}

test('slug lowercases, drops everything but letters and digits, and caps at 40', () => {
    assert.equal(slug('MWPW-12345'), 'mwpw12345');
    assert.equal(slug('mwpw-218561-1'), slug('mwpw-21856-11'));
    assert.equal(slug(`MWPW-1-${'x'.repeat(50)}`).length, 40);
});

test('only change workspace names pass the guard', () => {
    for (const name of ['mwpw12345', 'mwpw1', `mwpw1${'a'.repeat(35)}`]) assert.ok(isChangeWorkspace(name), name);
    for (const name of ['Production', 'Stage', 'QA', 'qa', 'axel', 'mwpw', 'mwpwx1', 'MWPW123', 'mwpw-123', '']) {
        assert.ok(!isChangeWorkspace(name), name);
    }
    assert.ok(!isChangeWorkspace(`mwpw1${'a'.repeat(36)}`), 'longer than 40');
});

test('create makes only the deployed project, reuses its own and refuses another branch', () => {
    assert.deepEqual(createPlan(BRANCH, { www: null, studio: null }, 'www'), { create: ['www'] });
    assert.deepEqual(createPlan(BRANCH, { www: deployed(BRANCH), studio: null }, 'studio'), { create: ['studio'] });
    assert.deepEqual(createPlan(BRANCH, { www: deployed(BRANCH), studio: null }, 'www'), { create: [] });
    const fresh = { id: 'ws', namespace: 'ns', info: null };
    // Deployed outside CI: the info action has no branch.
    assert.deepEqual(createPlan(BRANCH, { www: { ...fresh, info: { message: 'x' } }, studio: null }, 'www'), { create: [] });
    // The other project still counts for the owner check.
    assert.match(createPlan(BRANCH, { www: null, studio: deployed('MWPW-1234-5') }, 'www').refuse, /MWPW-1234-5/);
});

test('delete removes only what CI deployed from this branch', () => {
    const done = (branch) => branch === BRANCH && 'done';
    const state = {
        www: deployed(BRANCH),
        studio: { id: 'ws', namespace: null, info: null },
    };
    assert.deepEqual(deletePlan('mwpw12345', state, done), [
        { project: 'www', remove: 'done' },
        { project: 'studio', keep: 'owner unknown' },
    ]);
    // Deployed outside CI: info without a branch.
    const manual = { www: { id: 'ws', namespace: 'ns', info: { message: 'x' } }, studio: null };
    assert.deepEqual(deletePlan('mwpw12345', manual, done), [{ project: 'www', keep: 'owner unknown' }]);
    const other = { www: deployed('mwpw-1234-5'), studio: null };
    assert.deepEqual(deletePlan('mwpw12345', other, done), [{ project: 'www', keep: 'deployed from mwpw-1234-5' }]);
    // A branch that does not map to the name is never the owner, even if its change is done.
    const elsewhere = { www: deployed('MWPW-99'), studio: null };
    assert.deepEqual(
        deletePlan('mwpw12345', elsewhere, () => 'done'),
        [{ project: 'www', keep: 'deployed from MWPW-99' }],
    );
    assert.deepEqual(deletePlan('mwpw12345', { www: null, studio: null }, done), []);
});

test('ensureWorkspace creates only the deployed project and its namespace', async () => {
    const effects = fakeEffects();
    const result = await ensureWorkspace(effects, BRANCH, 'www');
    assert.equal(result.name, 'mwpw12345');
    assert.ok(result.created);
    assert.deepEqual(effects.calls, [
        ['create', 'www', 'mwpw12345'],
        ['createNamespace', 'www', 'id0'],
    ]);
    assert.equal((await ensureWorkspace(effects, BRANCH, 'www')).created, false);
});

test('ensureWorkspace refuses a name outside the pattern and a workspace of another branch', async () => {
    await assert.rejects(ensureWorkspace(fakeEffects(), 'main', 'www'), /not a change workspace/);
    const effects = fakeEffects({ www: { mwpw12345: deployed('mwpw-1234-5') }, studio: {} });
    await assert.rejects(ensureWorkspace(effects, BRANCH, 'studio'), /deployed from branch mwpw-1234-5/);
    assert.deepEqual(effects.calls, []);
});

test('deleteWorkspace deletes its own, keeps unknown and other owners, ignores other branches', async () => {
    assert.deepEqual(await deleteWorkspace(null, 'main'), ['main: not a change branch, nothing to delete']);
    const effects = fakeEffects({
        www: { mwpw12345: deployed('mwpw-1234-5', 'w') },
        studio: { mwpw12345: { id: 's' } },
    });
    assert.deepEqual(await deleteWorkspace(effects, BRANCH), [
        'kept, deployed from mwpw-1234-5: mwpw12345 www',
        'kept, owner unknown: mwpw12345 studio',
    ]);
    assert.deepEqual(effects.calls, []);
    const own = fakeEffects({ www: { mwpw12345: deployed(BRANCH) }, studio: {} });
    assert.deepEqual(await deleteWorkspace(own, BRANCH), [`deleted, ${BRANCH} is done: mwpw12345 www`]);
    assert.deepEqual(own.calls, [['remove', 'www', 'ws']]);
    assert.deepEqual(await deleteWorkspace(fakeEffects(), BRANCH), ['no workspace: mwpw12345']);
});

test('idleReason keeps a branch with a recent open PR and ends one without or idle', () => {
    assert.equal(idleReason({ branch: BRANCH, prs: [pr(BRANCH, 3)], now }), null);
    assert.equal(idleReason({ branch: BRANCH, prs: [pr(BRANCH, 20), pr(BRANCH, 1, 2)], now }), null);
    assert.equal(idleReason({ branch: BRANCH, prs: [pr(BRANCH, 14)], now }), 'PR #1 idle for 14 days');
    assert.equal(idleReason({ branch: BRANCH, prs: [pr('mwpw-1234-5', 0)], now }), `no open PR for ${BRANCH}`);
});

test('cleanupIdle only deletes change workspaces CI deployed from an ended branch', async () => {
    const effects = fakeEffects({
        www: {
            Production: deployed('main', 'p'),
            mwpw1: deployed('MWPW-1', 'w1'),
            mwpw2: deployed('MWPW-2', 'w2'),
            mwpw3: { id: 'w3', namespace: 'ns-w3' },
        },
        studio: { Stage: deployed('main', 's'), mwpw1: deployed('MWPW-1', 's1'), mwpw4: { id: 's4' } },
    });
    const { lines, failed } = await cleanupIdle(effects, { prs: [pr('MWPW-2', 1)], now });
    assert.equal(failed, false);
    assert.deepEqual(lines, [
        'deleted, no open PR for MWPW-1: mwpw1 www',
        'deleted, no open PR for MWPW-1: mwpw1 studio',
        'kept, deployed from MWPW-2: mwpw2 www',
        'kept, owner unknown: mwpw3 www',
        'kept, owner unknown: mwpw4 studio',
    ]);
    assert.deepEqual(effects.calls, [
        ['remove', 'www', 'w1'],
        ['remove', 'studio', 's1'],
    ]);
});

test('cleanupIdle reports an info error and deletes nothing for that workspace', async () => {
    const effects = fakeEffects({ www: { mwpw1: deployed('MWPW-1', 'w1') }, studio: {} });
    effects.info = async () => {
        throw new Error('HTTP 502');
    };
    const { lines, failed } = await cleanupIdle(effects, { prs: [], now });
    assert.ok(failed);
    assert.deepEqual(lines, ['error: mwpw1: HTTP 502']);
    assert.deepEqual(effects.calls, []);
});

test('the comment carries the marker and both test parameters', () => {
    const body = commentBody('mwpw12345');
    assert.ok(body.startsWith(MARKER));
    assert.match(body, /\?mas-io-url=mwpw12345/);
    assert.match(body, /\?io\.studio\.env=mwpw12345/);
});
