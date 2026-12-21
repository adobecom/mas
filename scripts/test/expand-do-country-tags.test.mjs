import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandTags, run } from '../content/expand-do-country-tags.mjs';
import { getDefaultLocales, getLocaleCode } from '../../io/www/src/fragment/locales.js';

const localeTag = 'mas:locale/es_DO';
const doTag = 'mas:pzn/country/DO';
const countryTags = ['BO', 'DO', 'SV', 'HN', 'NI', 'PA', 'PY', 'UY', 'VE'].map((country) => `mas:pzn/country/${country}`);
const options = { bucket: 'author-test', surface: 'acom', accessToken: 'token', apiKey: 'key' };
const folder = '/content/dam/mas/acom/en_US';
const variation = {
    id: 'variation-id',
    path: `${folder}/product/pzn/latam`,
    title: 'LATAM',
    description: 'Grouped variation',
    fields: [
        { name: 'pznTags', type: 'tag', multiple: true, values: [localeTag, 'mas:customer/new'] },
        { name: 'title', type: 'text', values: ['Keep this'] },
    ],
};

function mockApi(t, { fragment = variation, status = 200, etag = '"revision-1"', secondPage = false } = {}) {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        calls.push({ url, ...init });
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/search')) {
            const query = JSON.parse(parsed.searchParams.get('query'));
            if (query.filter.path !== folder) return Response.json({ items: [] });
            if (secondPage && !parsed.searchParams.has('cursor')) {
                return Response.json({ items: [], cursor: 'next-page' });
            }
            return Response.json({
                items: [
                    { id: 'parent', path: `${folder}/product` },
                    { id: 'regional', path: '/content/dam/mas/acom/es_DO/product/pzn/latam' },
                    variation,
                ],
            });
        }
        assert.equal(parsed.pathname, '/adobe/sites/cf/fragments/variation-id');
        if (init.method === 'PUT') return new Response('Write response', { status });
        return Response.json(fragment, { headers: etag ? { Etag: etag } : {} });
    });
    return calls;
}

test('replaces es_DO and adds the exact country group while preserving other tags', () => {
    const original = [localeTag, 'mas:customer/new', 'mas:locale/es_MX'];
    const change = expandTags(original);
    assert.deepEqual(change.tagsRemoved, [localeTag]);
    assert.deepEqual(change.tagsAdded, countryTags);
    assert.deepEqual(change.values, ['mas:customer/new', 'mas:locale/es_MX', ...countryTags]);
    assert.deepEqual(original, [localeTag, 'mas:customer/new', 'mas:locale/es_MX']);
});

test('DO alone qualifies; existing country tags are not added again', () => {
    const change = expandTags([doTag, 'mas:pzn/country/BO']);
    assert.deepEqual(change.tagsRemoved, []);
    assert.deepEqual(
        change.tagsAdded,
        countryTags.filter((tag) => ![doTag, 'mas:pzn/country/BO'].includes(tag)),
    );
    assert.deepEqual(new Set(change.values), new Set(countryTags));
    assert.equal(change.values.length, 9);
});

test('both trigger tags and duplicate DO tags produce only one DO; reruns make no changes', () => {
    const change = expandTags([localeTag, doTag, doTag, ...countryTags.filter((tag) => tag !== doTag)]);
    assert.deepEqual(change.tagsRemoved, [localeTag]);
    assert.deepEqual(change.tagsAdded, []);
    assert.equal(change.values.filter((tag) => tag === doTag).length, 1);
    const rerun = expandTags(change.values);
    assert.deepEqual(rerun.values, change.values);
    assert.deepEqual(rerun.tagsRemoved, []);
    assert.deepEqual(rerun.tagsAdded, []);
});

test('converts locale tags without DO and merges countries shared by multiple languages', () => {
    const change = expandTags(
        [
            'mas:locale/th_TH',
            'mas:locale/fil_PH',
            'mas:locale/en_PH',
            'mas:locale/th_TH',
            'mas:pzn/country/TH',
            'mas:pzn/country/TH',
            'mas:customer/new',
        ],
        true,
    );
    assert.deepEqual(change.tagsRemoved, ['mas:locale/th_TH', 'mas:locale/fil_PH', 'mas:locale/en_PH']);
    assert.deepEqual(change.tagsAdded, ['mas:pzn/country/PH']);
    assert.deepEqual(change.values, ['mas:pzn/country/TH', 'mas:customer/new', 'mas:pzn/country/PH']);
    assert.equal(expandTags(change.values), null);
});

test('adds a country tag when only a locale tag exists', () => {
    assert.equal(expandTags(['mas:locale/th_TH']), null);
    assert.deepEqual(expandTags(['mas:locale/th_TH'], true), {
        values: ['mas:pzn/country/TH'],
        tagsRemoved: ['mas:locale/th_TH'],
        tagsAdded: ['mas:pzn/country/TH'],
    });
});

test('ignores variations without a valid locale tag or exact DO country tag', () => {
    assert.equal(expandTags([]), null);
    assert.equal(
        expandTags(['mas:locale/th', 'mas:locale/th_TH/extra', 'mas:pzn/country/BO', 'mas:pzn/country/DO-extra']),
        null,
    );
});

test('default dry-run paginates all default folders, excludes other paths, and logs changes without writing', async (t) => {
    const logs = [];
    t.mock.method(console, 'log', (line) => logs.push(line));
    const calls = mockApi(t, { secondPage: true });
    const counts = await run(options);
    assert.deepEqual(counts, { matched: 1, changed: 1, unchanged: 0 });
    assert.ok(calls.every((call) => !call.method));
    const searches = calls.filter((call) => new URL(call.url).pathname.endsWith('/search'));
    const folders = searches.map((call) => JSON.parse(new URL(call.url).searchParams.get('query')).filter.path);
    assert.deepEqual(
        [...new Set(folders)],
        getDefaultLocales('acom').map((locale) => `/content/dam/mas/acom/${getLocaleCode(locale)}`),
    );
    assert.ok(searches.some((call) => new URL(call.url).searchParams.get('cursor') === 'next-page'));
    const operation = JSON.parse(logs.find((line) => line.startsWith('{')));
    assert.deepEqual(operation, {
        status: 'dry-run',
        variationId: variation.id,
        path: variation.path,
        tagsRemoved: [localeTag],
        tagsAdded: countryTags,
    });
});

test('run only converts other locale tags when explicitly enabled', async (t) => {
    const logs = [];
    t.mock.method(console, 'log', (line) => logs.push(line));
    const fragment = { ...variation, fields: [{ ...variation.fields[0], values: ['mas:locale/th_TH'] }] };
    const calls = mockApi(t, { fragment });
    const opts = { ...options, localesArg: 'en_US' };
    assert.deepEqual(await run(opts), { matched: 0, changed: 0, unchanged: 0 });
    assert.deepEqual(await run({ ...opts, convertLocaleTags: true }), { matched: 1, changed: 1, unchanged: 0 });
    assert.ok(calls.every((call) => !call.method));
    const operation = JSON.parse(logs.find((line) => line.startsWith('{')));
    assert.deepEqual(operation.tagsRemoved, ['mas:locale/th_TH']);
    assert.deepEqual(operation.tagsAdded, ['mas:pzn/country/TH']);
    const combined = expandTags([localeTag, 'mas:locale/th_TH'], true);
    assert.deepEqual(combined.tagsRemoved, [localeTag, 'mas:locale/th_TH']);
    assert.deepEqual(combined.tagsAdded, [...countryTags, 'mas:pzn/country/TH']);
});

test('locale filter restricts searches to the requested default folders', async (t) => {
    const calls = mockApi(t);
    for (const localesArg of ['en_US', ' en_US, fr_FR, en_US ']) {
        calls.length = 0;
        await run({ ...options, localesArg });
        const folders = calls
            .filter((call) => new URL(call.url).pathname.endsWith('/search'))
            .map((call) => JSON.parse(new URL(call.url).searchParams.get('query')).filter.path);
        assert.deepEqual(folders, localesArg === 'en_US' ? [folder] : [folder, '/content/dam/mas/acom/fr_FR']);
    }
});

test('invalid, regional, and empty locale filters fail before making any requests', async (t) => {
    const calls = mockApi(t);
    for (const localesArg of ['unknown', 'es_DO', '', 'en_US,', 'en_US,unknown']) {
        await assert.rejects(run({ ...options, localesArg }), /Invalid default locales/);
    }
    assert.equal(calls.length, 0);
});

test('apply uses fresh tags and Etag while preserving all unrelated fields', async (t) => {
    const fragment = {
        ...variation,
        fields: [{ ...variation.fields[0], values: [localeTag, doTag, 'mas:pzn/country/BO'] }, variation.fields[1]],
    };
    const calls = mockApi(t, { fragment });
    await run({ ...options, dryRun: false });
    const writes = calls.filter((call) => call.method === 'PUT');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].headers['If-Match'], '"revision-1"');
    const body = JSON.parse(writes[0].body);
    assert.equal(body.title, variation.title);
    assert.equal(body.description, variation.description);
    assert.deepEqual(body.fields[1], variation.fields[1]);
    assert.deepEqual(new Set(body.fields[0].values), new Set(countryTags));
    assert.equal(body.fields[0].values.length, 9);
    assert.equal(body.fields[0].type, 'tag');
    assert.equal(body.fields[0].multiple, true);
});

test('apply skips fully migrated variations', async (t) => {
    const fragment = { ...variation, fields: [{ ...variation.fields[0], values: countryTags }] };
    const calls = mockApi(t, { fragment });
    assert.deepEqual(await run({ ...options, dryRun: false }), { matched: 1, changed: 0, unchanged: 1 });
    assert.ok(calls.every((call) => !call.method));
});

test('missing Etag prevents writes and failed writes reject with variation context', async (t) => {
    const calls = mockApi(t, { etag: null });
    await assert.rejects(run({ ...options, dryRun: false }), /Missing Etag for variation-id/);
    assert.ok(calls.every((call) => !call.method));
    t.mock.restoreAll();
    mockApi(t, { status: 412 });
    await assert.rejects(run({ ...options, dryRun: false }), /PUT variation-id .* failed: 412/);
});

test('unknown surfaces and search/read errors reject explicitly', async (t) => {
    await assert.rejects(run({ ...options, surface: 'unknown' }), /No default locales/);
    t.mock.method(globalThis, 'fetch', async () => new Response('Unavailable', { status: 503 }));
    await assert.rejects(run(options), /Failed to list fragments/);
    t.mock.restoreAll();
    mockApi(t);
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (url, init) =>
        url.endsWith('/variation-id') ? new Response('Forbidden', { status: 403 }) : fetch(url, init),
    );
    await assert.rejects(run(options), /GET variation-id .* failed: 403/);
});
