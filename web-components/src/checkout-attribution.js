// AUP SDK checkout attribution for A/B/C cohort analysis (MWPW-216610):
// launches send `params.via = <pageId>|<bucket>`, which the platform turns into `scid`.

const MAX_LENGTH = 12;
// Milo locale prefixes: `fr`, `ca_fr`, `mena_en`, `africa`, `langstore/...`.
const LOCALE = /^([a-z]{2}|africa|mena|cis|langstore)(_[a-z]{2,4})?$/;

const sanitize = (value) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-|-$/g, '');

/**
 * Locale-independent page id (max 12 chars, [a-z0-9-]) from a pathname: up to 6
 * segments share the budget as evenly as possible, earlier ones get the remainder,
 * e.g. `/acrobat/free-trial-download.html` -> `acroba-free`.
 */
export function toPageId(pathname = '') {
    const segments = pathname
        .toLowerCase()
        .split('/')
        .map((segment) => segment.replace(/\.[a-z0-9]+$/, ''))
        .filter(Boolean);
    while (LOCALE.test(segments[0])) segments.shift();
    if (segments.at(-1) === 'index') segments.pop();
    const parts = segments
        .map(sanitize)
        .filter(Boolean)
        .slice(0, MAX_LENGTH / 2);
    if (!parts.length) return 'home';
    const budget = MAX_LENGTH - parts.length + 1;
    const used = (cap) =>
        parts.reduce((sum, { length }) => sum + Math.min(length, cap), 0);
    let cap = 0;
    while (used(cap + 1) <= budget && cap < budget) cap += 1;
    let spare = budget - used(cap);
    return parts
        .map((part) =>
            part
                .slice(0, part.length > cap && spare-- > 0 ? cap + 1 : cap)
                .replace(/-+$/, ''),
        )
        .filter(Boolean)
        .join('-');
}

/** `<meta name="mas-page-id">` when set, otherwise derived from the path. */
export const getPageId = () =>
    sanitize(document.querySelector('meta[name="mas-page-id"]')?.content ?? '')
        .slice(0, MAX_LENGTH)
        .replace(/-+$/, '') || toPageId(window.location.pathname);

// `aup-select=on` keeps 3-in-1 in the AUP iframe (Challenger-1), other values open Select (Challenger-2).
export const getAupBucket = (aupSelect) => (aupSelect === 'on' ? 'ch1' : 'ch2');

export const getCheckoutVia = (aupSelect) =>
    `${getPageId()}|${getAupBucket(aupSelect)}`;
