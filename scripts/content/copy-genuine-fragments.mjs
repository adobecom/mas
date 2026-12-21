/**
 * Finds all fragments matching the word "genuine" using AEM full-text search in
 * sandbox/en_US and copies them and their en_US variations to genuine/en_US.
 * Includes grouped and promotion variations, even when they do not match the word.
 * Matching collections include their sandbox/en_US cards and those cards' variations.
 * Preserves models, titles, descriptions, fields and tags; remaps copied references.
 * Non-en_US variation links are omitted. Sandbox is read-only, existing Genuine
 * fragments are never overwritten, and all new fragments remain unpublished drafts.
 *
 * Usage (Node >=22; token is supplied through the environment):
 *   IMS_TOKEN=<token> node scripts/content/copy-genuine-fragments.mjs \
 *       --author-host <author_hostname> --dry-run
 *
 * Omit --dry-run to create copies. An interrupted write may leave partial drafts;
 * each new fragment ID is logged as it is created.
 */

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ROOT_PATH, COLLECTION_MODEL_ID, createHeaders, listFolderFragments, parseArgs } from './common.js';

const SOURCE_ROOT = `${ROOT_PATH}/sandbox`;
const TARGET_ROOT = `${ROOT_PATH}/genuine`;
const inLocale = (path) => path.startsWith(`${SOURCE_ROOT}/en_US/`);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tagIds = (fragment) => (fragment.tags ?? []).map((tag) => tag.id ?? tag);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function copyFragments({ baseUrl, headers, ids, dryRun, placeholderKeys }) {
    const cf = `${baseUrl}/adobe/sites/cf/fragments`;
    const request = async (url, options = {}) => {
        const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
        if (!response.ok) {
            throw new Error(`${options.method ?? 'GET'} ${url}: HTTP ${response.status} ${await response.text()}`);
        }
        return response;
    };
    const getById = async (fragmentId) => {
        const response = await request(`${cf}/${encodeURIComponent(fragmentId)}`);
        return { ...(await response.json()), etag: response.headers.get('ETag') };
    };
    const getByPath = async (path) => {
        const response = await fetch(`${cf}?${new URLSearchParams({ path })}`, { headers });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status} ${await response.text()}`);
        return (await response.json()).items?.[0] ?? null;
    };
    const targetPath = (path) => {
        if (!path.startsWith(`${SOURCE_ROOT}/`)) throw new Error(`Not a sandbox fragment: ${path}`);
        return `${TARGET_ROOT}${path.slice(SOURCE_ROOT.length)}`;
    };

    const sources = new Map();
    const promoFolders = new Map();
    const visit = async (fragment) => {
        targetPath(fragment.path);
        if (!inLocale(fragment.path)) throw new Error(`Not an en_US fragment: ${fragment.path}`);
        if (sources.has(fragment.path)) return;
        sources.set(fragment.path, fragment);
        const paths = new Set(fragment.fields.find((field) => field.name === 'variations')?.values ?? []);
        for (const reference of fragment.references ?? []) {
            if (reference.path.startsWith(`${SOURCE_ROOT}/`) && reference.path.includes('/promotions/')) {
                paths.add(reference.path);
            }
        }
        // Promo variations may not be present in either variations or references.
        const fragmentPath = fragment.path.slice(`${SOURCE_ROOT}/en_US/`.length);
        if (!fragmentPath.startsWith('promotions/')) {
            const promoRoot = `${SOURCE_ROOT}/en_US/promotions`;
            if (!promoFolders.has(promoRoot)) {
                promoFolders.set(promoRoot, await listFolderFragments(baseUrl, headers, promoRoot));
            }
            const matcher = new RegExp(`^${escapeRegex(promoRoot)}/.+/${escapeRegex(fragmentPath)}(?:-\\d+)?$`);
            for (const promo of promoFolders.get(promoRoot)) {
                if (promo.model.id === fragment.model.id && matcher.test(promo.path)) paths.add(promo.path);
            }
        }
        for (const path of paths) {
            targetPath(path);
            if (!inLocale(path)) continue;
            if (sources.has(path)) continue;
            const variation = await getByPath(path);
            if (!variation) throw new Error(`Missing sandbox variation: ${path}`);
            await visit(await getById(variation.id));
        }
        if (fragment.model.id === COLLECTION_MODEL_ID) {
            for (const path of fragment.fields.find((field) => field.name === 'cards')?.values ?? []) {
                if (!inLocale(path) || sources.has(path)) continue;
                const card = await getByPath(path);
                if (!card) throw new Error(`Missing sandbox collection card: ${path}`);
                await visit(await getById(card.id));
            }
        }
    };
    for (const rootId of ids) {
        if ([...sources.values()].some((source) => source.id === rootId)) continue;
        await visit(await getById(rootId));
    }

    const keys = new Set();
    for (const source of sources.values()) {
        for (const field of source.fields) {
            for (const value of field.values) {
                for (const [, placeholder] of String(value).matchAll(/\{\{([^{}]+)\}\}/g)) {
                    const key = placeholder.trim();
                    if (!key || keys.has(key)) continue;
                    keys.add(key);
                    placeholderKeys.push(key);
                }
            }
        }
    }

    const plan = [...sources.values()].map((source) => ({
        sourceId: source.id,
        sourcePath: source.path,
        targetPath: targetPath(source.path),
    }));
    for (const entry of plan) {
        let existingEntry = await getByPath(entry.targetPath);
        if (existingEntry) {
            console.log('ERROR');
            console.log(existingEntry);
            while (existingEntry) {
                entry.targetPath += '1';
                existingEntry = await getByPath(entry.targetPath);
            }
        }
        console.log(`${entry.sourcePath} -> ${entry.targetPath}`);
    }
    if (dryRun) {
        console.log(`[dry-run] Would create ${plan.length} draft fragment(s). No changes saved.`);
        return plan;
    }

    const csrf = await (await request(`${baseUrl}/libs/granite/csrf/token.json`)).json();
    const writeHeaders = { 'CSRF-Token': csrf.token };
    const folders = new Set();
    const ensureFolder = async (path) => {
        if (folders.has(path)) return;
        const response = await fetch(`${baseUrl}${path}.json`, { headers });
        if (response.status === 404 && path !== TARGET_ROOT) {
            await ensureFolder(path.slice(0, path.lastIndexOf('/')));
            const body = new FormData();
            body.append('jcr:primaryType', 'sling:Folder');
            body.append('jcr:title', path.slice(path.lastIndexOf('/') + 1));
            const formHeaders = { ...headers, ...writeHeaders };
            delete formHeaders['Content-Type'];
            const created = await fetch(`${baseUrl}${path}`, {
                method: 'POST',
                headers: formHeaders,
                body,
            });
            if (!created.ok) throw new Error(`Cannot create Genuine folder ${path}: HTTP ${created.status}`);
        } else if (!response.ok) {
            throw new Error(`Cannot access Genuine folder ${path}: HTTP ${response.status}`);
        }
        folders.add(path);
    };

    // Create all nodes before linking them, allowing shared variations and cycles.
    const copies = new Map();
    for (const entry of plan) {
        const source = sources.get(entry.sourcePath);
        const parentPath = entry.targetPath.slice(0, entry.targetPath.lastIndexOf('/'));
        await ensureFolder(parentPath);
        const response = await request(cf, {
            method: 'POST',
            headers: writeHeaders,
            body: JSON.stringify({
                title: source.title,
                description: source.description,
                modelId: source.model.id,
                parentPath,
                name: entry.targetPath.slice(entry.targetPath.lastIndexOf('/') + 1),
                fields: [],
            }),
        });
        const copy = await response.json();
        console.log(`Created ${copy.id}: ${copy.path}`);
        assert.equal(copy.path, entry.targetPath);
        entry.targetId = copy.id;
        copies.set(source.path, copy);
    }
    const references = new Map();
    for (const source of sources.values()) {
        const copy = copies.get(source.path);
        references.set(source.path, copy.path);
        references.set(source.id, copy.id);
    }

    console.log('WAIT FOR 10 SECONDS');
    await wait(10000);

    for (const source of sources.values()) {
        console.log('SOURCE ...');
        const copy = await getById(copies.get(source.path).id);
        console.log('COPY', copy.id);
        const fields = source.fields.map((field) => ({
            ...field,
            values:
                field.type === 'content-fragment' ||
                field.type === 'content-reference' ||
                field.name === 'variations' ||
                field.name === 'originalId'
                    ? field.values
                          .filter((value) => field.name !== 'variations' || inLocale(value))
                          .map((value) => references.get(value) ?? value)
                    : field.values,
        }));
        console.log('PUT FIELDS');
        await request(`${cf}/${encodeURIComponent(copy.id)}`, {
            method: 'PUT',
            headers: { ...writeHeaders, 'If-Match': copy.etag },
            body: JSON.stringify({ title: source.title, description: source.description, fields }),
        });
        const tagsUrl = `${cf}/${encodeURIComponent(copy.id)}/tags`;
        console.log('GET TAGS', tagsUrl);
        const tagsx = tagIds(source);
        if (tagsx.length) {
            console.log('PUT NEW TAGS');
            const tagsResponse = await request(tagsUrl);
            await request(tagsUrl, {
                method: 'PUT',
                headers: { ...writeHeaders, 'If-Match': tagsResponse.headers.get('ETag') },
                body: JSON.stringify({ tags: tagsx }),
            });
        }
        console.log('WAIT FOR 5 SECONDS AND THEN VERIFY');
        await wait(5000);
        const saved = await getById(copy.id);
        assert.equal(saved.title, source.title);
        assert.equal(saved.description ?? '', source.description ?? '');
        assert.equal(saved.model.id, source.model.id);
        for (const field of fields) {
            assert.deepEqual(saved.fields.find((item) => item.name === field.name)?.values, field.values, field.name);
        }
        assert.deepEqual(tagIds(saved).sort(), tagIds(source).sort());
        console.log(`Verified ${saved.id}: ${saved.path}`);
    }
    console.log(`Copied ${plan.length} draft fragment(s); nothing published.`);
    return plan;
}

async function getIdsForModel(baseUrl, headers, modelId) {
    const query = JSON.stringify({
        filter: {
            path: `${ROOT_PATH}/sandbox/en_US`,
            fullText: { text: 'genuine', queryMode: 'EXACT_WORDS' },
            modelIds: [modelId],
        },
        sort: [{ on: 'created', order: 'ASC' }],
    });
    const ids = new Set();
    let cursor = null;
    do {
        const params = new URLSearchParams({ query });
        if (cursor) params.set('cursor', cursor);
        const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/search?${params}`, { headers });
        if (!response.ok) throw new Error(`Search failed: HTTP ${response.status} ${await response.text()}`);
        const data = await response.json();
        for (const fragment of data.items ?? []) ids.add(fragment.id);
        cursor = data.cursor ?? null;
    } while (cursor);

    return [...ids];
}

/**
 * Searches every result page before copying the combined, deduplicated graph.
 */
export async function run({ baseUrl, headers, dryRun = false }) {
    const cardIds = await getIdsForModel(baseUrl, headers, 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NhcmQ');
    const collIds = await getIdsForModel(baseUrl, headers, 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24');
    const ids = [...cardIds, ...collIds];

    console.log(`Matched ${ids.length} sandbox/en_US fragment(s) containing "genuine".`);
    const placeholderKeys = [];
    const plan = ids.length
        ? await copyFragments({
              baseUrl,
              headers,
              ids,
              dryRun,
              placeholderKeys,
          })
        : [];
    if (dryRun) console.log('[dry-run] No changes saved. Omit --dry-run to create these copies.');
    console.log('PLACEHOLDERS USED IN MIGRATED FRAGMENTS :');
    console.log(placeholderKeys.join(', '));
    return plan;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { getFlag, hasFlag } = parseArgs(process.argv);
    const authorHost = getFlag('--author-host');
    const token = process.env.IMS_TOKEN ?? process.env.MAS_IMS_TOKEN ?? process.env.MAS_ACCESS_TOKEN;
    if (!authorHost || authorHost.startsWith('--') || !token) {
        console.error(
            'Usage: IMS_TOKEN=<token> node scripts/content/copy-genuine-fragments.mjs --author-host <host> [--dry-run]',
        );
        process.exit(1);
    }
    try {
        console.log(hasFlag('--dry-run') ? 'DRY-RUN (no writes)' : 'Creating unpublished drafts in Genuine');
        await run({
            baseUrl: `https://${authorHost}`,
            headers: createHeaders(token, process.env.MAS_API_KEY ?? 'mas-studio'),
            dryRun: hasFlag('--dry-run'),
        });
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
