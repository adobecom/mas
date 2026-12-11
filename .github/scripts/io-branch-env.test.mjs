import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

import { branchConfig, branchPackagePattern, isStale, slugify } from './io-branch-env.mjs';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = Date.parse('2026-10-20T00:00:00Z');

test('slugify keeps branches apart and makes valid package suffixes', () => {
    assert.equal(slugify('MWPW-218561'), 'mwpw-218561');
    assert.equal(slugify('MWPW-218561-1'), 'mwpw-218561-1');
    assert.equal(slugify('ambujsingh/ECOMM-071025'), 'ambujsingh-ecomm-071025');
    assert.equal(slugify('claude/git-pull-behavior-a1ecd5'), 'claude-git-pull-behavior-a1ecd5');
    assert.equal(slugify('a$(touch x)`b`'), 'a-touch-x-b');
    assert.equal(slugify('--x__y--'), 'x-y');
    assert.equal(slugify('___'), '');
    assert.equal(slugify(`x-${'a'.repeat(58)}-tail`).length, 60);
    assert.doesNotMatch(slugify(`${'a'.repeat(59)}-b`), /-$/);
});

for (const app of ['io/www', 'io/studio']) {
    test(`branchConfig renames the ${app} package, annotates its actions and drops its triggers and rules`, () => {
        const config = yaml.load(readFileSync(new URL(`../../${app}/app.config.yaml`, import.meta.url), 'utf8'));
        const [name] = Object.keys(config.application.runtimeManifest.packages);
        const original = structuredClone(config);
        const { packages } = branchConfig(config, 'MWPW-1').application.runtimeManifest;
        assert.deepEqual(Object.keys(packages), [`${name}-mwpw-1`]);
        const pkg = packages[`${name}-mwpw-1`];
        assert.equal(pkg.triggers, undefined);
        assert.equal(pkg.rules, undefined);
        const actions = original.application.runtimeManifest.packages[name].actions;
        assert.deepEqual(Object.keys(pkg.actions), Object.keys(actions));
        for (const [action, def] of Object.entries(pkg.actions)) {
            assert.equal(def.annotations.branch, 'MWPW-1');
            assert.deepEqual(
                { ...def, annotations: { ...def.annotations, branch: undefined } },
                {
                    ...actions[action],
                    annotations: { ...actions[action].annotations, branch: undefined },
                },
            );
        }
        assert.deepEqual(config, original, 'input is not mutated');
    });
}

test('branchPackagePattern matches branch packages only', () => {
    const www = branchPackagePattern('MerchAtScale');
    assert.match('MerchAtScale-mwpw-1', www);
    for (const name of [
        'MerchAtScale',
        'MerchAtScale-',
        'MerchAtScaleStudio-mwpw-1',
        'MerchAtScaleOperations',
        'spectrum-init',
        'MerchAtScale-A',
    ])
        assert.doesNotMatch(name, www);
    assert.match('MerchAtScaleStudio-mwpw-1', branchPackagePattern('MerchAtScaleStudio'));
});

test('isStale', () => {
    const old = now - 40 * DAY;
    const gone = { exists: false };
    const idle = { exists: true, openPr: false };
    assert.equal(isStale({ updated: now - 10 * 60 * 1000, branch: 'b', github: gone }, now), false, 'just deployed');
    assert.equal(isStale({ updated: old, branch: 'b', github: gone }, now), true, 'branch deleted');
    assert.equal(isStale({ updated: old, branch: 'b', github: idle }, now), true, 'idle branch without PR');
    assert.equal(isStale({ updated: old, branch: 'b', github: { ...idle, openPr: true } }, now), false, 'open PR');
    assert.equal(isStale({ updated: now - DAY, branch: 'b', github: idle }, now), false, 'recent deploy');
    assert.equal(isStale({ updated: old, branch: undefined, github: null }, now), true, 'unknown branch, old');
    assert.equal(isStale({ updated: now - 2 * DAY, branch: undefined, github: null }, now), false, 'unknown branch, recent');
});
