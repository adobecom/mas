/**
 * Finds old AEM DAM SVG urls, redirects them to cc-share and publishes
 *
 * Usage:
 *   export MAS_IMS_TOKEN=<token>
 *   export MAS_API_KEY=mas-studio
 *   node scripts/content/redirect-aem-dam-svg-urls.mjs \
 *       --author-host <aem-author-host> \
 *       --folder /content/dam/mas/sandbox/fr_FR \
 *       --dry-run
 *       --publish
 */

import { CARD_MODEL_ID, createHeaders, parseArgs } from './common.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function publishFragment(fragment) {
    const payload = {
        paths: [fragment.path],
        filterReferencesByStatus: [],
    };

    const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/publish`, {
        method: 'POST',
        headers: {
            ...headers,
            'If-Match': fragment.etag,
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        throw new Error(`Failed to publish fragment: ${response.status} ${response.statusText}`);
    }
    await wait(5000);
}

function findAllIndexes(a, b) {
    const indexes = [];

    if (a.length === 0) return indexes;

    let pos = b.indexOf(a);
    while (pos !== -1) {
        indexes.push(pos);
        pos = b.indexOf(a, pos + 1);
    }

    return indexes;
}

const { getFlag, hasFlag } = parseArgs(process.argv);

const authorHost = getFlag('--author-host');
const folder = getFlag('--folder');
const dryRun = hasFlag('--dry-run');
const publish = hasFlag('--publish');
const token = process.env.MAS_IMS_TOKEN;
const apiKey = process.env.MAS_API_KEY;

if (!authorHost || !folder || !token || !apiKey) {
    console.error(
        'Usage: MAS_IMS_TOKEN=<t> MAS_API_KEY=<k> node redirect-aem-dam-svg-urls.mjs --author-host <host> --folder <path> --dry-run --publish',
    );
    process.exit(1);
}

const modelIds = [CARD_MODEL_ID];
const baseUrl = `https://${authorHost}`;
const headers = createHeaders(token, apiKey);
const query = JSON.stringify({
    filter: {
        path: folder,
        modelIds,
        fullText: { text: 'adobe.com/content/dam/shared/images/product-icons/svg/', queryMode: 'EDGES' },
    },
    sort: [{ on: 'created', order: 'ASC' }],
});

console.log(`Folder:     ${folder}`);
console.log('');

let cursor = null;
let page = 0;
let total = 0;
const pageSizes = [];
const hits = [];

const allSvgs = [];
while (true) {
    const params = new URLSearchParams({ query });
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/search?${params}`, { headers });
    if (!response.ok) {
        console.error(`Page ${page + 1}: HTTP ${response.status} ${response.statusText}`);
        process.exit(1);
    }
    const data = await response.json();
    const items = data.items || [];
    page += 1;
    total += items.length;
    pageSizes.push(items.length);
    console.log(
        `Page ${String(page).padStart(3)}  items=${String(items.length).padStart(4)}  total=${String(total).padStart(5)}  nextCursor=${data.cursor ? 'yes' : 'no'}`,
    );

    items.forEach((p) => {
        const fieldsToUpdate = [];
        let toUpdate = false;
        p.fields.forEach((f) => {
            if (
                f.values.length &&
                (typeof f.values[0] === 'string' || f.values[0] instanceof String) &&
                f.values.join().includes('adobe.com/content/dam/shared/images/product-icons/svg/')
            ) {
                for (let i = 0; i < f.values.length; i++) {
                    let value = f.values[i];
                    findAllIndexes('adobe.com/content/dam/shared/images/product-icons/svg/', value).forEach((index) => {
                        const endIndex = value.length < index + 85 ? value.length : index + 85;
                        const svgUrl = value.substring(index, endIndex).split('.svg')[0] + '.svg';
                        allSvgs.push(svgUrl);
                    });
                    fieldsToUpdate.push(f.name);
                    toUpdate = true;
                    value = value.replaceAll(
                        'adobe.com/content/dam/shared/images/product-icons/svg/acrobat.svg',
                        'adobe.com/cc-shared/assets/img/product-icons/svg/acrobat-pro.svg',
                    );
                    f.values[i] = value.replaceAll(
                        'adobe.com/content/dam/shared/images/product-icons/svg/',
                        'adobe.com/cc-shared/assets/img/product-icons/svg/',
                    );
                }
            }
        });
        if (toUpdate) {
            hits.push({
                fields: fieldsToUpdate,
                item: p,
            });
        }
    });

    cursor = data.cursor ?? null;
    if (!cursor) break;
    if (page >= 250) {
        console.log('Stopped at 250 pages to avoid runaway.');
        break;
    }
}

console.log('Number of fragments to update : ', Object.entries(hits).length);
console.log('');

const unique = [...new Set(allSvgs)];
console.log('Icons used in fragments ', unique.length);
unique.forEach((svg) => {
    console.log(svg);
});

if (dryRun) {
    console.log('\n[dry-run] Not saving any changes');
} else {
    hits.forEach(async (fragment) => {
        console.log('SAVE ', fragment.item.id, ' updated fields ', fragment.fields);
        const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/${fragment.item.id}`, {
            method: 'PUT',
            headers: { ...headers, 'If-Match': fragment.item.etag },
            body: JSON.stringify({
                title: fragment.item.title,
                description: fragment.item.description,
                fields: fragment.item.fields,
            }),
        });
        if (response.ok && fragment.item.status === 'PUBLISHED' && publish) {
            console.log('PUBLISH ', fragment.item.id);
            await publishFragment(fragment.item);
        }
    });
}
