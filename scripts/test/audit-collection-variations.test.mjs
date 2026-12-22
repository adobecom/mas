import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    classifyVariationPath,
    countBySurface,
    findVariationReferences,
    getSurfaceFromPath,
    run,
    toCsv,
} from '../content/audit-collection-variations.mjs';
import { COLLECTION_MODEL_ID } from '../content/common.js';

const base = '/content/dam/mas/acom';
const sandbox = '/content/dam/mas/sandbox';

const collections = [
    { path: `${base}/en_US/collection`, fields: [{ name: 'cards', values: [`${base}/en_CA/card`] }] },
    { path: `${sandbox}/en_US/collection`, fields: [{ name: 'cards', values: [`${sandbox}/en_US/promotions/bf/card`] }] },
];

async function runWithStubbedFetch(t, surface, fragments = collections) {
    const filters = [];
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async (url) => {
        const { filter } = JSON.parse(new URL(url).searchParams.get('query'));
        filters.push(filter);
        const items = fragments.filter(({ path }) => path.startsWith(`${filter.path}/`));
        return new Response(JSON.stringify({ items }), { status: 200 });
    });
    const dir = mkdtempSync(join(tmpdir(), 'audit-collection-variations-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const out = join(dir, 'out.csv');
    const rows = await run({ baseUrl: 'https://author.test', headers: {}, surface, out });
    return { rows, filters, csv: readFileSync(out, 'utf8') };
}

test('classifyVariationPath matches the Studio rule for every kind', () => {
    assert.equal(classifyVariationPath(`${base}/en_US/ccsn/pzn/card-pzn-pl`), 'grouped');
    assert.equal(classifyVariationPath(`${base}/en_US/promotions/bf/card`), 'promo');
    assert.equal(classifyVariationPath(`${base}/en_CA/orphan-card`), 'locale');
    assert.equal(classifyVariationPath(`${base}/en_US/card`), null);
    assert.equal(classifyVariationPath(`${base}/fr_FR/card`), null);
});

test('classifyVariationPath classifies promo variations of grouped cards as promo', () => {
    assert.equal(classifyVariationPath(`${base}/en_US/promotions/bf/ccsn/pzn/card-pzn-pl`), 'promo');
});

test('findVariationReferences reports only variations in cards and collections', () => {
    const collection = {
        path: `${base}/en_US/collection`,
        fields: [
            { name: 'cards', values: [`${base}/en_US/card`, `${base}/en_CA/card`] },
            { name: 'collections', values: [`${base}/en_US/promotions/bf/category`] },
            { name: 'defaultchild', values: [`${base}/en_US/ccsn/pzn/card-pzn-pl`] },
        ],
    };
    assert.deepEqual(findVariationReferences(collection), [
        { collectionPath: collection.path, field: 'cards', variationPath: `${base}/en_CA/card`, kind: 'locale' },
        {
            collectionPath: collection.path,
            field: 'collections',
            variationPath: `${base}/en_US/promotions/bf/category`,
            kind: 'promo',
        },
    ]);
});

test('countBySurface groups counts by the collection surface and kind', () => {
    const rows = [
        { collectionPath: `${base}/en_US/a`, kind: 'locale' },
        { collectionPath: `${base}/en_US/b`, kind: 'locale' },
        { collectionPath: '/content/dam/mas/express/en_US/c', kind: 'grouped' },
    ];
    assert.deepEqual(countBySurface(rows), {
        acom: { grouped: 0, promo: 0, locale: 2 },
        express: { grouped: 1, promo: 0, locale: 0 },
    });
});

test('toCsv quotes every cell', () => {
    const csv = toCsv([{ collectionPath: 'a', field: 'cards', variationPath: 'b"c', kind: 'promo' }]);
    assert.equal(csv, 'collectionPath,field,variationPath,kind\n"a","cards","b""c","promo"');
});

test('run searches only collections under the root path', async (t) => {
    const { filters } = await runWithStubbedFetch(t);
    assert.deepEqual(filters, [{ modelIds: [COLLECTION_MODEL_ID], path: '/content/dam/mas' }]);
});

test('run skips sandbox collections when no surface is given', async (t) => {
    const { rows, csv } = await runWithStubbedFetch(t);
    assert.deepEqual(
        rows.map(({ collectionPath }) => collectionPath),
        [`${base}/en_US/collection`],
    );
    assert.equal(
        csv,
        `collectionPath,field,variationPath,kind\n"${base}/en_US/collection","cards","${base}/en_CA/card","locale"\n`,
    );
});

test('run audits sandbox collections when sandbox is the requested surface', async (t) => {
    const { rows, filters } = await runWithStubbedFetch(t, 'sandbox');
    assert.equal(filters[0].path, sandbox);
    assert.deepEqual(rows, [
        {
            collectionPath: `${sandbox}/en_US/collection`,
            field: 'cards',
            variationPath: `${sandbox}/en_US/promotions/bf/card`,
            kind: 'promo',
        },
    ]);
});

test('getSurfaceFromPath returns the surface of paths without a locale folder', () => {
    assert.equal(getSurfaceFromPath(`${sandbox}/my-collection`), 'sandbox');
});

test('run skips sandbox collections stored without a locale folder', async (t) => {
    const shallow = {
        path: `${sandbox}/my-collection`,
        fields: [{ name: 'cards', values: [`${sandbox}/en_US/promotions/bf/card`] }],
    };
    const { rows } = await runWithStubbedFetch(t, undefined, [...collections, shallow]);
    assert.deepEqual(
        rows.map(({ collectionPath }) => collectionPath),
        [`${base}/en_US/collection`],
    );
});
