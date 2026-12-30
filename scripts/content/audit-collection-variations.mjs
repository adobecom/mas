/**
 * Read-only audit of collections that reference variations. Collections may only reference
 * default fragments in their `cards` and `collections` fields (MWPW-218579); this lists every
 * grouped (pzn), promo and locale (regional folder) variation they still reference.
 *
 * Auth: author API needs an access token + api key, from the env or a .env file:
 *   MAS_ACCESS_TOKEN=<token>   # copy(adobeid.authorize()) from MAS Studio devtools
 *   MAS_API_KEY=mas-studio
 *
 * Usage:
 *   node audit-collection-variations.mjs [--surface acom] [--bucket author-p22655-e59433] [--out collection-variations.csv]
 *
 * Without --surface every surface except sandbox is audited; pass --surface sandbox to audit it. Prints per-surface
 * counts by kind and writes a CSV of collectionPath, field, variationPath, kind.
 */

import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { getDefaultLocaleCode } from '../../io/www/src/fragment/locales.js';
import { COLLECTION_MODEL_ID, ROOT_PATH, createHeaders, listFolderFragments, parseArgs } from './common.js';

const AUDITED_FIELDS = ['cards', 'collections'];
const KINDS = ['grouped', 'promo', 'locale'];
const EXCLUDED_SURFACES = ['sandbox'];
const PATH_PATTERN = new RegExp(`^${ROOT_PATH}/([^/]+)/([^/]+)/(.+)$`);
const SURFACE_PATTERN = new RegExp(`^${ROOT_PATH}/([^/]+)/`);

/** Same precedence as Studio's classifyVariationByPath (studio/src/utils/variation-search.js), by path only. */
export function classifyVariationPath(path) {
    const match = PATH_PATTERN.exec(path ?? '');
    if (!match) return null;
    const [, surface, locale, fragmentPath] = match;
    if (fragmentPath.startsWith('promotions/')) return 'promo';
    if (path.includes('/pzn/')) return 'grouped';
    const defaultLocale = getDefaultLocaleCode(surface, locale);
    return defaultLocale && defaultLocale !== locale ? 'locale' : null;
}

export function getSurfaceFromPath(path) {
    return SURFACE_PATTERN.exec(path ?? '')?.[1] ?? null;
}

export function findVariationReferences(collection) {
    return (collection.fields ?? [])
        .filter((field) => AUDITED_FIELDS.includes(field.name))
        .flatMap((field) =>
            (field.values ?? []).map((variationPath) => ({
                collectionPath: collection.path,
                field: field.name,
                variationPath,
                kind: classifyVariationPath(variationPath),
            })),
        )
        .filter(({ kind }) => kind);
}

export function countBySurface(rows) {
    const counts = {};
    for (const { collectionPath, kind } of rows) {
        const surface = getSurfaceFromPath(collectionPath);
        counts[surface] ??= Object.fromEntries(KINDS.map((k) => [k, 0]));
        counts[surface][kind] += 1;
    }
    return counts;
}

const csvCell = (value) => `"${String(value).replaceAll('"', '""')}"`;

export function toCsv(rows) {
    const header = 'collectionPath,field,variationPath,kind';
    const lines = rows.map((row) => [row.collectionPath, row.field, row.variationPath, row.kind].map(csvCell).join(','));
    return [header, ...lines].join('\n');
}

export async function run({ baseUrl, headers, surface, out }) {
    const collections = await listFolderFragments(baseUrl, headers, surface ? `${ROOT_PATH}/${surface}` : ROOT_PATH, {
        modelIds: [COLLECTION_MODEL_ID],
    });
    const audited = surface
        ? collections
        : collections.filter((collection) => !EXCLUDED_SURFACES.includes(getSurfaceFromPath(collection.path)));
    const rows = audited.flatMap(findVariationReferences);
    console.log(`Audited ${audited.length} collection(s), found ${rows.length} variation reference(s).\n`);
    for (const [name, counts] of Object.entries(countBySurface(rows))) {
        console.log(`${name}: ${KINDS.map((kind) => `${kind}=${counts[kind]}`).join('  ')}`);
    }
    writeFileSync(out, `${toCsv(rows)}\n`);
    console.log(`\nCSV written to ${out}`);
    return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    if (typeof process.loadEnvFile === 'function') {
        const here = dirname(fileURLToPath(import.meta.url));
        for (const envPath of [resolve(process.cwd(), '.env'), resolve(here, '../../.env')]) {
            if (existsSync(envPath)) {
                process.loadEnvFile(envPath);
                break;
            }
        }
    }

    const { getFlag } = parseArgs(process.argv);
    const bucket = getFlag('--bucket') || 'author-p22655-e59433';
    const accessToken = process.env.MAS_ACCESS_TOKEN;
    const apiKey = process.env.MAS_API_KEY;

    if (!accessToken || !apiKey) {
        console.error(
            'Usage: node audit-collection-variations.mjs [--surface <surface>] [--bucket author-p22655-e59433] [--out <file.csv>]',
        );
        console.error('Set MAS_ACCESS_TOKEN and MAS_API_KEY (e.g. in .env).');
        process.exit(1);
    }

    run({
        baseUrl: `https://${bucket}.adobeaemcloud.com`,
        headers: createHeaders(accessToken, apiKey),
        surface: getFlag('--surface'),
        out: getFlag('--out') || 'collection-variations.csv',
    }).catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
}
