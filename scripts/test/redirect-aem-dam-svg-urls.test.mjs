import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run } from '../content/redirect-aem-dam-svg-urls.mjs';

const oldPrefix = 'https://www.adobe.com/content/dam/shared/images/product-icons/svg/';
const newPrefix = 'https://www.adobe.com/cc-shared/assets/img/product-icons/svg/';
const card = (id = 'one', status = 'PUBLISHED') => ({
    id,
    path: `/content/dam/mas/sandbox/fr_FR/${id}`,
    title: id,
    description: 'description',
    etag: `"${id}-old"`,
    status,
    fields: [
        { name: 'icons', values: [`${oldPrefix}photoshop.svg`, `${oldPrefix}acrobat.svg`] },
        { name: 'body', values: [`<img src="${oldPrefix}firefly.svg"><img src="${oldPrefix}acrobat.svg">`] },
        { name: 'enabled', values: [true] },
        { name: 'empty', values: [] },
    ],
});

function setup(t, items = [card()], handle) {
    const reportRoot = mkdtempSync(join(tmpdir(), 'svg-redirect-test-'));
    const requests = [];
    const pauses = [];
    t.after(() => rmSync(reportRoot, { recursive: true }));
    t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
        const request = { url: String(url), ...init };
        requests.push(request);
        const custom = await handle?.(request, requests);
        if (custom) return custom;
        if (init.method === 'PUT') return new Response(null, { headers: { etag: '"saved"' } });
        if (init.method === 'POST') return new Response('{}');
        return Response.json({ items, cursor: null });
    });
    return {
        requests,
        pauses,
        opts: {
            authorHost: 'author.example.com',
            folder: '/content/dam/mas/sandbox/fr_FR',
            token: 'test-token',
            apiKey: 'mas-studio',
            reportRoot,
            pause: async (ms) => pauses.push(ms),
        },
    };
}

const readRecord = (dir, id = 'one') => JSON.parse(readFileSync(join(dir, 'backups', `${id}.json`), 'utf8'));

test('dry-run scans all pages without writing files or making mutations', async (t) => {
    let page = 0;
    const { opts, requests, pauses } = setup(t, [], ({ url }) => {
        page++;
        if (page === 1) return Response.json({ items: [card()], cursor: 'next' });
        assert.equal(new URL(url).searchParams.get('cursor'), 'next');
        return Response.json({ items: [card('two')], cursor: null });
    });
    const { records, reportDir } = await run({ ...opts, dryRun: true, publish: true });
    assert.equal(records.length, 2);
    assert.equal(reportDir, undefined);
    assert.deepEqual(readdirSync(opts.reportRoot), []);
    assert.ok(requests.every((request) => !request.method));
    assert.deepEqual(pauses, [1000]);
});

test('backs up originals before sequential saves and preserves unrelated fields', async (t) => {
    let active = false;
    const { opts, requests } = setup(t, [card(), card('two')], async ({ method }) => {
        if (method !== 'PUT') return;
        assert.equal(active, false);
        active = true;
        const [dir] = readdirSync(opts.reportRoot);
        const backups = readdirSync(join(opts.reportRoot, dir, 'backups'));
        const latest = JSON.parse(readFileSync(join(opts.reportRoot, dir, 'backups', backups.at(-1)), 'utf8'));
        assert.equal(latest.saved, false);
        assert.equal(latest.original.fields[0].values[0], `${oldPrefix}photoshop.svg`);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active = false;
    });
    const { records, reportDir, failed } = await run(opts);
    assert.equal(records.filter((record) => record.saved).length, 2);
    assert.deepEqual(failed, []);
    const puts = requests.filter((request) => request.method === 'PUT');
    assert.equal(puts.length, 2);
    assert.equal(puts[0].headers['If-Match'], '"one-old"');
    const body = JSON.parse(puts[0].body);
    assert.deepEqual(body.fields[0].values, [`${newPrefix}photoshop.svg`, `${newPrefix}acrobat-pro.svg`]);
    assert.equal(body.fields[1].values[0], `<img src="${newPrefix}firefly.svg"><img src="${newPrefix}acrobat-pro.svg">`);
    assert.deepEqual(body.fields.slice(2), card().fields.slice(2));
    assert.deepEqual(readRecord(reportDir).original, card());
    assert.equal(readRecord(reportDir).saved, true);
    assert.ok(!requests.some((request) => request.method === 'POST'));
});

test('reports HTTP and network save failures, continues, and never publishes failed saves', async (t) => {
    const { opts, requests } = setup(t, [card('http'), card('network'), card('ok')], ({ url, method }) => {
        if (method !== 'PUT') return;
        if (url.endsWith('/http')) return new Response(null, { status: 412 });
        if (url.endsWith('/network')) throw new TypeError('fetch failed');
    });
    const { failed, reportDir } = await run({ ...opts, publish: true });
    assert.equal(failed.length, 2);
    assert.match(readRecord(reportDir, 'http').error, /412/);
    assert.match(readRecord(reportDir, 'network').error, /fetch failed/);
    assert.equal(readRecord(reportDir, 'ok').published, true);
    assert.deepEqual(
        requests.filter((request) => request.method === 'POST').map((request) => JSON.parse(request.body).paths[0]),
        [card('ok').path],
    );
});

test('publishes only originally PUBLISHED fragments with saved ETags and an awaited delay', async (t) => {
    const { opts, requests, pauses } = setup(t, [
        card(),
        card('draft', 'DRAFT'),
        card('modified', 'MODIFIED'),
        card('unpublished', 'UNPUBLISHED'),
        card('two'),
    ]);
    const { records } = await run({ ...opts, publish: true });
    const posts = requests.filter((request) => request.method === 'POST');
    assert.equal(posts.length, 2);
    assert.ok(posts.every((request) => request.headers['If-Match'] === '"saved"'));
    assert.deepEqual(JSON.parse(posts[0].body).filterReferencesByStatus, []);
    assert.equal(records.filter((record) => record.published).length, 2);
    assert.deepEqual(pauses, [5000, 5000]);
});

test('retries failed publications from disk without searching, saving, or republishing successful entries', async (t) => {
    let failing = true;
    const { opts, requests } = setup(t, [card(), card('two'), card('draft', 'DRAFT')], ({ method, body }) => {
        if (method === 'POST' && failing && JSON.parse(body).paths[0] === card().path) {
            return new Response(null, { status: 503 });
        }
    });
    const first = await run({ ...opts, publish: true });
    assert.equal(first.failed.length, 1);
    assert.equal(readRecord(first.reportDir).saved, true);
    assert.equal(readRecord(first.reportDir).published, false);
    assert.match(readRecord(first.reportDir).error, /503/);
    failing = false;
    requests.length = 0;
    const retry = await run({ ...opts, retryPublish: first.reportDir });
    assert.deepEqual(retry.failed, []);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'POST');
    assert.equal(readRecord(first.reportDir).published, true);
});

test('does not refresh the saved ETag when an intervening edit causes a publish conflict', async (t) => {
    const { opts, requests } = setup(t, [card()]);
    const { reportDir } = await run(opts);
    requests.length = 0;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ url, ...init });
        return new Response(null, { status: 412 });
    });
    const { failed } = await run({ ...opts, retryPublish: reportDir });
    assert.equal(failed.length, 1);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].headers['If-Match'], '"saved"');
    assert.equal(readRecord(reportDir).published, false);
});

test('polls the saved content when PUT omits ETag, and journals the new revision before publishing', async (t) => {
    let reads = 0;
    const { opts, pauses } = setup(t, [card()], ({ url, method }) => {
        if (method === 'PUT') return new Response(null);
        if (!method && !url.includes('/search?')) {
            reads++;
            if (reads === 1) return Response.json(card(), { headers: { etag: '"one-old"' } });
            const updated = card();
            updated.fields[0].values = [`${newPrefix}photoshop.svg`, `${newPrefix}acrobat-pro.svg`];
            updated.fields[1].values = [`<img src="${newPrefix}firefly.svg"><img src="${newPrefix}acrobat-pro.svg">`];
            return Response.json(updated, { headers: { etag: '"confirmed"' } });
        }
        if (method === 'POST') {
            const [dir] = readdirSync(opts.reportRoot);
            assert.equal(readRecord(join(opts.reportRoot, dir)).etag, '"confirmed"');
        }
    });
    const { failed } = await run({ ...opts, publish: true });
    assert.deepEqual(failed, []);
    assert.equal(reads, 2);
    assert.deepEqual(pauses, [1000, 5000]);
});

test('refuses to publish unconfirmed content but retains the successful save for recovery', async (t) => {
    const changed = { ...card(), title: 'another author changed this' };
    const { opts, requests } = setup(t, [card()], ({ url, method }) => {
        if (method === 'PUT') return new Response(null);
        if (!method && !url.includes('/search?')) return Response.json(changed, { headers: { etag: '"another-edit"' } });
    });
    const { failed, reportDir } = await run({ ...opts, publish: true });
    assert.equal(failed.length, 1);
    assert.equal(readRecord(reportDir).saved, true);
    assert.match(readRecord(reportDir).error, /Cannot confirm saved revision/);
    assert.ok(!requests.some((request) => request.method === 'POST'));
});

test('rejects a recovery directory from another host before making any requests', async (t) => {
    const { opts, requests } = setup(t);
    const { reportDir } = await run(opts);
    requests.length = 0;
    await assert.rejects(run({ ...opts, authorHost: 'other.example.com', retryPublish: reportDir }), /different author host/);
    assert.deepEqual(requests, []);
});

test('retry dry-run makes no requests or progress changes', async (t) => {
    const { opts, requests } = setup(t);
    const { reportDir } = await run(opts);
    const before = readRecord(reportDir);
    requests.length = 0;
    await run({ ...opts, retryPublish: reportDir, dryRun: true });
    assert.deepEqual(readRecord(reportDir), before);
    assert.deepEqual(requests, []);
});

test('page cap aborts before any backups, PUTs, or POSTs', async (t) => {
    const { opts, requests } = setup(t, [], () => Response.json({ items: [card()], cursor: 'more' }));
    await assert.rejects(run({ ...opts, maxPages: 2, publish: true }), /Incomplete scan after 2 pages; no changes saved/);
    assert.equal(requests.length, 2);
    assert.deepEqual(readdirSync(opts.reportRoot), []);
});

test('a later search error aborts the entire migration before writes', async (t) => {
    let page = 0;
    const { opts, requests } = setup(t, [], () => {
        page++;
        return page === 1 ? Response.json({ items: [card()], cursor: 'more' }) : new Response(null, { status: 403 });
    });
    await assert.rejects(run(opts), /Page 2: HTTP 403/);
    assert.equal(requests.length, 2);
    assert.deepEqual(readdirSync(opts.reportRoot), []);
});

test('CLI reports bad usage, publication failures, and dry-run success with distinct exit codes', async (t) => {
    const { opts } = setup(t);
    const { reportDir } = await run(opts);
    const script = fileURLToPath(new URL('../content/redirect-aem-dam-svg-urls.mjs', import.meta.url));
    const env = { ...process.env, MAS_IMS_TOKEN: 'test-token', MAS_API_KEY: 'mas-studio' };
    const badUsage = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
    assert.equal(badUsage.status, 1, badUsage.stderr);
    assert.match(badUsage.stderr, /Usage:/);
    const stub = `globalThis.fetch = async () => new Response(null, { status: 503 });`;
    const args = [
        '--import',
        `data:text/javascript,${encodeURIComponent(stub)}`,
        script,
        '--author-host',
        opts.authorHost,
        '--retry-publish',
        reportDir,
    ];
    const dryRun = spawnSync(process.execPath, [...args, '--dry-run'], { env, encoding: 'utf8' });
    assert.match(dryRun.stdout, /\[dry-run\]/);
    assert.equal(dryRun.status, 0, dryRun.stderr);
    const failed = spawnSync(process.execPath, args, { env, encoding: 'utf8' });
    assert.equal(failed.status, 2, failed.stderr);
    assert.match(failed.stderr, /Publish failed: HTTP 503/);
});
