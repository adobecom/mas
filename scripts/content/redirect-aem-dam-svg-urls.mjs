/**
 * Redirects old product-icon SVG URLs in card fragments.
 *
 * Set MAS_IMS_TOKEN and MAS_API_KEY, then run:
 *   node scripts/content/redirect-aem-dam-svg-urls.mjs \
 *       --author-host <hostname-without-https> --folder /content/dam/mas/sandbox/fr_FR --dry-run
 *
 * Remove --dry-run to save, and add --publish to publish previously PUBLISHED cards.
 * Originals and progress are saved under scripts/content/fragments/svg-redirect-<run>/.
 * Retry publication without searching or saving again:
 *   node scripts/content/redirect-aem-dam-svg-urls.mjs \
 *       --author-host <hostname-without-https> --retry-publish <recovery-directory>
 * Exit codes: 0 success, 1 incomplete scan/bad usage, 2 save or publish failures.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARD_MODEL_ID, createHeaders, parseArgs, wait } from './common.js';

const OLD_PREFIX = 'adobe.com/content/dam/shared/images/product-icons/svg/';
const NEW_PREFIX = 'adobe.com/cc-shared/assets/img/product-icons/svg/';
const REPORT_ROOT = fileURLToPath(new URL('./fragments/', import.meta.url));

function redirectFragment(fragment, icons) {
    const changed = [];
    for (const field of fragment.fields) {
        let fieldChanged = false;
        field.values = field.values.map((value) => {
            const text = String(value);
            if (!text.includes(OLD_PREFIX)) return value;
            for (const [url] of text.matchAll(
                /adobe\.com\/content\/dam\/shared\/images\/product-icons\/svg\/[^"'<>\s?]+?\.svg/g,
            )) {
                icons.add(url);
            }
            fieldChanged = true;
            return text
                .replaceAll(`${OLD_PREFIX}acrobat.svg`, `${NEW_PREFIX}acrobat-pro.svg`)
                .replaceAll(OLD_PREFIX, NEW_PREFIX);
        });
        if (fieldChanged) changed.push(field.name);
    }
    return changed;
}

function updateBody(fragment) {
    const { title, description, fields } = fragment;
    return { title, description, fields };
}

function recordFile(reportDir, record) {
    return join(reportDir, 'backups', `${encodeURIComponent(record.original.id)}.json`);
}

function writeRecord(reportDir, record) {
    const file = recordFile(reportDir, record);
    writeFileSync(`${file}.tmp`, JSON.stringify(record, null, 2));
    renameSync(`${file}.tmp`, file);
}

async function findUpdatedEtag(baseUrl, headers, record, pause) {
    const expected = structuredClone(record.original);
    redirectFragment(expected, new Set());
    for (let attempt = 0; attempt < 5; attempt++) {
        const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/${expected.id}`, { headers });
        if (!response.ok) throw new Error(`Read after save failed: HTTP ${response.status} ${response.statusText}`);
        const actual = await response.json();
        const etag = response.headers.get('etag');
        const matches =
            actual.title === expected.title &&
            actual.description === expected.description &&
            actual.fields.length === expected.fields.length &&
            expected.fields.every((field) =>
                actual.fields.some(
                    (other) => other.name === field.name && JSON.stringify(other.values) === JSON.stringify(field.values),
                ),
            );
        if (etag && etag !== expected.etag && matches) return etag;
        if (attempt < 4) await pause(1000);
    }
    throw new Error('Cannot confirm saved revision; refusing to publish. Inspect the fragment before retrying.');
}

async function publishRecords(records, { baseUrl, headers, reportDir, pause }) {
    for (const record of records) {
        if (!record.saved || record.published || record.original.status !== 'PUBLISHED') continue;
        record.error = null;
        // Persist the confirmed revision before POST so retries never adopt a later author's edits.
        if (!record.etag) {
            try {
                record.etag = await findUpdatedEtag(baseUrl, headers, record, pause);
            } catch (error) {
                record.error = error.message;
            }
            writeRecord(reportDir, record);
        }
        if (record.error) continue;
        console.log(`PUBLISH ${record.original.id}`);
        try {
            const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/publish`, {
                method: 'POST',
                headers: { ...headers, 'If-Match': record.etag },
                body: JSON.stringify({ paths: [record.original.path], filterReferencesByStatus: [] }),
            });
            if (!response.ok) throw new Error(`Publish failed: HTTP ${response.status} ${response.statusText}`);
            record.published = true;
        } catch (error) {
            record.error = error.message;
        }
        writeRecord(reportDir, record);
        await pause(5000);
    }
}

/** Migrates cards or retries publication from durable backups without repeating successful saves. */
export async function run({
    authorHost,
    folder,
    token,
    apiKey,
    dryRun = false,
    publish = false,
    retryPublish,
    reportRoot = REPORT_ROOT,
    pause = wait,
    maxPages = 250,
}) {
    const baseUrl = `https://${authorHost}`;
    const headers = createHeaders(token, apiKey);
    let reportDir = retryPublish;
    const records = [];

    if (retryPublish) {
        const metadata = JSON.parse(readFileSync(join(reportDir, 'run.json'), 'utf8'));
        if (metadata.authorHost !== authorHost) throw new Error('Recovery directory belongs to a different author host.');
        for (const file of readdirSync(join(reportDir, 'backups')).filter((name) => name.endsWith('.json'))) {
            records.push(JSON.parse(readFileSync(join(reportDir, 'backups', file), 'utf8')));
        }
    } else {
        console.log(`Folder: ${folder}`);
        const query = JSON.stringify({
            filter: {
                path: folder,
                modelIds: [CARD_MODEL_ID],
                fullText: { text: OLD_PREFIX, queryMode: 'EDGES' },
            },
            sort: [{ on: 'created', order: 'ASC' }],
        });
        const icons = new Set();
        let cursor = null;
        let page = 0;
        let total = 0;
        do {
            const params = new URLSearchParams({ query });
            if (cursor) params.set('cursor', cursor);
            const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/search?${params}`, { headers });
            if (!response.ok) throw new Error(`Page ${page + 1}: HTTP ${response.status} ${response.statusText}`);
            const data = await response.json();
            page += 1;
            total += data.items.length;
            console.log(`Page ${page}: items=${data.items.length} total=${total}`);
            for (const fragment of data.items) {
                const original = structuredClone(fragment);
                const fields = redirectFragment(fragment, icons);
                if (fields.length) records.push({ original, fields, saved: false, published: false, etag: null, error: null });
            }
            cursor = data.cursor ?? null;
            if (cursor && page >= maxPages) throw new Error(`Incomplete scan after ${maxPages} pages; no changes saved.`);
            if (cursor) await pause(1000);
        } while (cursor);
        console.log(`Fragments to update: ${records.length}`);
        console.log(`Icons used in fragments: ${icons.size}`);
        for (const icon of icons) console.log(icon);

        if (!dryRun && records.length) {
            mkdirSync(reportRoot, { recursive: true });
            reportDir = mkdtempSync(join(reportRoot, 'svg-redirect-'));
            mkdirSync(join(reportDir, 'backups'));
            writeFileSync(join(reportDir, 'run.json'), JSON.stringify({ authorHost, folder }, null, 2));
            console.log(`Recovery directory: ${reportDir}`);
            for (const record of records) {
                writeRecord(reportDir, record);
                const fragment = structuredClone(record.original);
                redirectFragment(fragment, new Set());
                console.log(`SAVE ${fragment.id}: ${record.fields.join(', ')}`);
                try {
                    const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/${fragment.id}`, {
                        method: 'PUT',
                        headers: { ...headers, 'If-Match': fragment.etag },
                        body: JSON.stringify(updateBody(fragment)),
                    });
                    if (!response.ok) throw new Error(`Save failed: HTTP ${response.status} ${response.statusText}`);
                    record.saved = true;
                    record.etag = response.headers.get('etag');
                } catch (error) {
                    record.error = error.message;
                }
                writeRecord(reportDir, record);
            }
        }
    }

    if (dryRun) {
        console.log('[dry-run] Not saving or publishing any changes');
    } else if (publish || retryPublish) {
        await publishRecords(records, { baseUrl, headers, reportDir, pause });
    }
    const failed = records.filter((record) => record.error);
    for (const record of failed) console.error(`${record.original.id} ${record.original.path}: ${record.error}`);
    console.log(
        `Summary: matched=${records.length} saved=${records.filter((r) => r.saved).length} ` +
            `published=${records.filter((r) => r.published).length} failed=${failed.length}`,
    );
    return { records, failed, reportDir };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { getFlag, hasFlag } = parseArgs(process.argv);
    const authorHost = getFlag('--author-host');
    const folder = getFlag('--folder');
    const retryPublish = getFlag('--retry-publish');
    const token = process.env.MAS_IMS_TOKEN;
    const apiKey = process.env.MAS_API_KEY;
    if (!authorHost || !token || !apiKey || (!folder && !retryPublish) || (folder && retryPublish)) {
        console.error(
            'Usage: MAS_IMS_TOKEN=<t> MAS_API_KEY=<k> node redirect-aem-dam-svg-urls.mjs ' +
                '--author-host <hostname> (--folder <path> | --retry-publish <recovery-directory>) [--dry-run] [--publish]',
        );
        process.exitCode = 1;
    } else {
        const { failed } = await run({
            authorHost,
            folder,
            retryPublish,
            token,
            apiKey,
            dryRun: hasFlag('--dry-run'),
            publish: hasFlag('--publish'),
        });
        process.exitCode = failed.length ? 2 : 0;
    }
}
