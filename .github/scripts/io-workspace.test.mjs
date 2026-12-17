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

test('create makes the missing workspaces, reuses its own and refuses another branch', () => {
    assert.deepEqual(createPlan(BRANCH, { www: null, studio: null }), { create: ['www', 'studio'] });
    assert.deepEqual(createPlan(BRANCH, { www: deployed(BRANCH), studio: null }), { create: ['studio'] });
    const fresh = { id: 'ws', namespace: 'ns', info: null };
    assert.deepEqual(createPlan(BRANCH, { www: fresh, studio: deployed(BRANCH) }), { create: [] });
    // Deployed outside CI: the info action has no branch.
    assert.deepEqual(createPlan(BRANCH, { www: { ...fresh, info: { message: 'x' } }, studio: fresh }), { create: [] });
    assert.match(createPlan(BRANCH, { www: null, studio: deployed('MWPW-1234-5') }).refuse, /MWPW-1234-5/);
});

test('delete removes its own and undeployed workspaces and refuses another branch', () => {
    const fresh = { id: 'ws', namespace: null, info: null };
    assert.deepEqual(deletePlan(BRANCH, { www: deployed(BRANCH), studio: fresh }), { remove: ['www', 'studio'] });
    assert.deepEqual(deletePlan(BRANCH, { www: null, studio: null }), { remove: [] });
    assert.match(deletePlan(BRANCH, { www: deployed(BRANCH), studio: deployed('other') }).refuse, /other/);
});

test('ensureWorkspace creates both workspaces and their namespaces', async () => {
    const effects = fakeEffects();
    const result = await ensureWorkspace(effects, BRANCH);
    assert.equal(result.name, 'mwpw12345');
    assert.ok(result.created);
    assert.deepEqual(effects.calls, [
        ['create', 'www', 'mwpw12345'],
        ['create', 'studio', 'mwpw12345'],
        ['createNamespace', 'www', 'id0'],
        ['createNamespace', 'studio', 'id1'],
    ]);
    assert.equal((await ensureWorkspace(effects, BRANCH)).created, false);
});

test('ensureWorkspace refuses a name outside the pattern and a workspace of another branch', async () => {
    await assert.rejects(ensureWorkspace(fakeEffects(), 'main'), /not a change workspace/);
    const effects = fakeEffects({ www: { mwpw12345: deployed('mwpw-1234-5') }, studio: {} });
    await assert.rejects(ensureWorkspace(effects, BRANCH), /deployed from branch mwpw-1234-5/);
    assert.deepEqual(effects.calls, []);
});

test('deleteWorkspace keeps another branch and ignores branches outside the pattern', async () => {
    assert.match(await deleteWorkspace(null, 'main'), /nothing to delete/);
    const effects = fakeEffects({ www: { mwpw12345: deployed('mwpw-1234-5') }, studio: { mwpw12345: deployed(BRANCH) } });
    assert.match(await deleteWorkspace(effects, BRANCH), /kept/);
    assert.deepEqual(effects.calls, []);
    const own = fakeEffects({ www: { mwpw12345: deployed(BRANCH) }, studio: {} });
    assert.match(await deleteWorkspace(own, BRANCH), /deleted from www/);
    assert.deepEqual(own.calls, [['remove', 'www', 'ws']]);
});

test('idleReason keeps a workspace with a recent open PR and deletes one without or idle', () => {
    const state = { www: deployed(BRANCH), studio: null };
    const name = 'mwpw12345';
    assert.equal(idleReason({ name, state, prs: [pr(BRANCH, 3)], now }), null);
    assert.equal(idleReason({ name, state, prs: [pr(BRANCH, 20), pr(BRANCH, 1, 2)], now }), null);
    assert.equal(idleReason({ name, state, prs: [pr(BRANCH, 14)], now }), 'PR #1 idle for 14 days');
    // Same name, other branch: the deployed branch decides.
    assert.equal(idleReason({ name, state, prs: [pr('mwpw-1234-5', 0)], now }), `no open PR for ${BRANCH}`);
    // Nothing deployed: the PR branch's name decides.
    const undeployed = { www: { id: 'ws', namespace: null, info: null }, studio: null };
    assert.equal(idleReason({ name, state: undeployed, prs: [pr('mwpw-1234-5', 0)], now }), null);
    assert.equal(idleReason({ name, state: undeployed, prs: [], now }), 'no open PR');
    // Two branches reported: ambiguous, kept.
    assert.equal(idleReason({ name, state: { www: deployed('a'), studio: deployed('b') }, prs: [], now }), null);
});

test('cleanupIdle only looks at change workspaces', async () => {
    const effects = fakeEffects({
        www: { Production: deployed('main', 'p'), mwpw1: deployed('MWPW-1', 'w1'), mwpw2: deployed('MWPW-2', 'w2') },
        studio: { Stage: deployed('main', 's'), mwpw1: deployed('MWPW-1', 's1') },
    });
    const rows = await cleanupIdle(effects, { prs: [pr('MWPW-2', 1)], now });
    assert.deepEqual(rows, [
        { name: 'mwpw1', outcome: 'deleted, no open PR for MWPW-1' },
        { name: 'mwpw2', outcome: 'kept' },
    ]);
    assert.deepEqual(effects.calls, [
        ['remove', 'www', 'w1'],
        ['remove', 'studio', 's1'],
    ]);
});

test('the comment carries the marker and both test parameters', () => {
    const body = commentBody('mwpw12345');
    assert.ok(body.startsWith(MARKER));
    assert.match(body, /\?mas-io-url=mwpw12345/);
    assert.match(body, /\?io\.studio\.env=mwpw12345/);
});
