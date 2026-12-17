import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffBase, plan } from './run-affected-tests.mjs';

const studioTests = {
    'studio/test/constants/icon-library.test.js': "import '../../src/constants/icon-library.js'",
    'studio/test/fields/icon-picker-field.test.js': "import '../../src/fields/icon-picker-field.js'",
    'studio/test/other.test.js': "import '../src/other.js'",
};
const argvs = (changed) => plan(changed, studioTests).map(({ argv }) => argv.join(' '));

test('nothing to test', () => assert.deepEqual(argvs(['README.md']), []));

test('non-studio workspace runs its own suite', () =>
    assert.deepEqual(argvs(['web-components/src/merch-badge.js', 'io/studio/x.js']), [
        'npm run test:ci -w web-components',
        'npm run test:ci -w io/studio',
    ]));

test('studio src runs the node tests and the tests that mention it', () =>
    assert.deepEqual(argvs(['studio/src/constants/icon-library.js']), [
        'npm run test:node -w studio',
        'npx wtr --config ./web-test-runner.config.mjs --files test/constants/icon-library.test.js',
    ]));

test('changed studio tests run alongside the ones mentioning changed src', () =>
    assert.deepEqual(argvs(['studio/src/fields/icon-picker-field.js', 'studio/test/other.test.js']), [
        'npm run test:node -w studio',
        'npx wtr --config ./web-test-runner.config.mjs --files test/fields/icon-picker-field.test.js test/other.test.js',
    ]));

test('the script of a studio test page runs that page, not the whole suite', () =>
    assert.deepEqual(argvs(['studio/test/placeholders/mas-placeholders.test.html.js']), [
        'npm run test:node -w studio',
        'npx wtr --config ./web-test-runner.config.mjs --files test/placeholders/mas-placeholders.test.html',
    ]));

test('studio src no test mentions runs only the node tests', () =>
    assert.deepEqual(argvs(['studio/src/unmentioned.js']), ['npm run test:node -w studio']));

test('studio libs run the whole studio suite', () =>
    assert.deepEqual(argvs(['studio/libs/swc.js']), [
        'npm run test:node -w studio',
        'npx wtr --config ./web-test-runner.config.mjs',
    ]));

test('whole studio suite runs from the studio directory', () =>
    assert.equal(plan(['studio/libs/swc.js'], studioTests)[1].cwd, 'studio'));

test('io/www installs its own deps and runs its suite', () =>
    assert.deepEqual(
        plan(['io/www/src/fragment/transformers/replace.js'], studioTests).map(({ argv, cwd }) => `${cwd}: ${argv.join(' ')}`),
        ['io/www: npm ci', 'io/www: npm run test:ci'],
    ));

test('diffs against main when it is there, else the parent commit Pinata adds', () => {
    const has = (refs) => (ref) => refs.includes(ref);
    assert.equal(diffBase(has(['origin/main', 'HEAD~1'])), 'origin/main');
    assert.equal(diffBase(has(['HEAD~1'])), 'HEAD~1');
    assert.equal(diffBase(has([])), 'HEAD');
});
