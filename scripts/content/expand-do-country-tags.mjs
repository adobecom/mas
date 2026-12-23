import { fileURLToPath } from 'node:url';
import { getDefaultLocales, getLocaleCode } from '../../io/www/src/fragment/locales.js';
import { ROOT_PATH, createHeaders, listFolderFragments, parseArgs, wait } from './common.js';

const LOCALE_TAG = 'mas:locale/es_DO';
const COUNTRY_TAG = 'mas:pzn/country/DO';
const COUNTRY_TAGS = ['BO', 'DO', 'SV', 'HN', 'NI', 'PA', 'PY', 'UY', 'VE'].map((country) => `mas:pzn/country/${country}`);
const LOCALE_TAG_PATTERN = /^mas:locale\/[a-z]{2,3}_([A-Z]{2})$/;

export function expandTags(tags, convertLocaleTags = false) {
    const localeTags = tags.filter((tag) => (convertLocaleTags ? LOCALE_TAG_PATTERN.test(tag) : tag === LOCALE_TAG));
    const expandDO = tags.includes(LOCALE_TAG) || tags.includes(COUNTRY_TAG);
    if (!localeTags.length && !expandDO) return null;

    const values = tags.filter((tag) => !localeTags.includes(tag));
    const tagsRemoved = [...new Set(localeTags)];
    const targetTags = new Set([
        ...(expandDO ? COUNTRY_TAGS : []),
        ...localeTags.map((tag) => `mas:pzn/country/${LOCALE_TAG_PATTERN.exec(tag)[1]}`),
    ]);
    const tagsAdded = [...targetTags].filter((tag) => !values.includes(tag));
    const seenCountries = new Set();
    const retained = values.filter((tag) => {
        if (!targetTags.has(tag)) return true;
        if (seenCountries.has(tag)) return false;
        seenCountries.add(tag);
        return true;
    });
    return { values: [...retained, ...tagsAdded], tagsRemoved, tagsAdded };
}

export async function run({ bucket, surface, localesArg, convertLocaleTags = false, dryRun = true, accessToken, apiKey }) {
    const defaultLocales = getDefaultLocales(surface).map(getLocaleCode);
    if (!defaultLocales.length) throw new Error(`No default locales found for surface '${surface}'`);
    let locales = defaultLocales;
    if (localesArg != null) {
        const requested = localesArg.split(',').map((locale) => locale.trim());
        const invalid = requested.filter((locale) => !defaultLocales.includes(locale));
        if (invalid.length) {
            throw new Error(`Invalid default locales for surface '${surface}': ${JSON.stringify(invalid)}`);
        }
        locales = defaultLocales.filter((locale) => requested.includes(locale));
    }

    const baseUrl = `https://${bucket}.adobeaemcloud.com`;
    const headers = createHeaders(accessToken, apiKey);
    const cfUrl = `${baseUrl}/adobe/sites/cf/fragments`;
    const counts = { matched: 0, changed: 0, unchanged: 0 };
    console.log(`${dryRun ? 'DRY-RUN (no writes)' : 'APPLY'}: ${surface}; default locales: ${locales.join(', ')}`);

    for (const locale of locales) {
        const folderPath = `${ROOT_PATH}/${surface}/${locale}`;
        console.log(`Scanning ${folderPath}`);
        const fragments = await listFolderFragments(baseUrl, headers, folderPath);
        for (const item of fragments) {
            if (!item.path.startsWith(`${folderPath}/`) || !item.path.slice(folderPath.length).includes('/pzn/')) continue;

            const url = `${cfUrl}/${item.id}`;
            const response = await fetch(url, { headers });
            if (!response.ok) {
                throw new Error(`GET ${item.id} (${item.path}) failed: ${response.status} ${response.statusText}`);
            }
            const fragment = await response.json();
            const tags = fragment.fields.find((field) => field.name === 'pznTags')?.values ?? [];
            const change = expandTags(tags, convertLocaleTags);
            if (!change) continue;

            counts.matched += 1;
            const changed = JSON.stringify(tags) !== JSON.stringify(change.values);
            const operation = {
                status: changed ? (dryRun ? 'dry-run' : 'planned') : 'unchanged',
                variationId: fragment.id,
                path: fragment.path,
                tagsRemoved: change.tagsRemoved,
                tagsAdded: change.tagsAdded,
            };
            console.log(JSON.stringify(operation));
            if (!changed) {
                counts.unchanged += 1;
                continue;
            }

            if (!dryRun) {
                const etag = response.headers.get('Etag') ?? fragment.etag;
                if (!etag) throw new Error(`Missing Etag for ${fragment.id} (${fragment.path}); refusing to write`);
                const fields = fragment.fields.map((field) =>
                    field.name === 'pznTags' ? { ...field, values: change.values } : field,
                );
                const updated = await fetch(url, {
                    method: 'PUT',
                    headers: { ...headers, 'If-Match': etag },
                    body: JSON.stringify({ title: fragment.title, description: fragment.description, fields }),
                });
                if (!updated.ok) {
                    throw new Error(`PUT ${fragment.id} (${fragment.path}) failed: ${updated.status} ${await updated.text()}`);
                }
                console.log(JSON.stringify({ ...operation, status: 'updated' }));
                await wait(1000);
            }
            counts.changed += 1;
        }
    }

    console.log(`${dryRun ? 'Dry-run' : 'Apply'} complete: ${JSON.stringify(counts)}. No fragments were published.`);
    return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { getFlag, hasFlag } = parseArgs(process.argv);
    const bucket = getFlag('--bucket');
    const surface = getFlag('--surface');
    const localesArg = getFlag('--locales');
    const accessToken = process.env.MAS_ACCESS_TOKEN;
    const apiKey = process.env.MAS_API_KEY;
    if (
        !bucket ||
        !surface ||
        !accessToken ||
        !apiKey ||
        (hasFlag('--locales') && !localesArg) ||
        (hasFlag('--apply') && hasFlag('--dry-run'))
    ) {
        console.error(
            'Usage: node expand-do-country-tags.mjs --bucket <author-bucket> --surface <surface> [--locales en_US,fr_FR] [--convert-locale-tags] [--dry-run | --apply]',
        );
        console.error('Set MAS_ACCESS_TOKEN and MAS_API_KEY. Dry-run is the default.');
        process.exitCode = 1;
    } else {
        run({
            bucket,
            surface,
            localesArg,
            convertLocaleTags: hasFlag('--convert-locale-tags'),
            dryRun: !hasFlag('--apply'),
            accessToken,
            apiKey,
        }).catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
    }
}
