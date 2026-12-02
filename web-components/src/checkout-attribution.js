// AUP SDK checkout attribution for A/B/C cohort analysis (MWPW-216610):
// AUP launches send `params.via = <pageId>|<bucket>`; the platform turns it into
// `scid=<cli>|<via>` for Unified Checkout. Control (non-AUP) checkout is untouched.

export const PAGE_ID_MAX_LENGTH = 12;
export const PAGE_ID_META = 'mas-page-id';
export const HOME_PAGE_ID = 'home';
// `aup-select=on` keeps the 3-in-1 modal in the AUP iframe (Challenger-1),
// any other enabling value opens Select (Challenger-2).
export const AUP_SELECT_3IN1 = 'on';
export const CHALLENGER_1_BUCKET = 'ch1';
export const CHALLENGER_2_BUCKET = 'ch2';

// Milo locale prefixes: `fr`, `ca_fr`, `mena_en`, `africa`, `langstore/...`.
const LOCALE_SEGMENT = /^([a-z]{2}|africa|mena|cis|langstore)(_[a-z]{2,4})?$/;

const sanitize = (value) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '');

// Splits the character budget fairly: short segments keep their full length,
// the rest is shared among longer ones, earlier segments get the remainder.
function allocate(lengths, budget) {
    const shares = new Array(lengths.length).fill(0);
    const pending = lengths
        .map((length, index) => ({ length, index }))
        .sort((a, b) => a.length - b.length || a.index - b.index);
    let remaining = budget;
    while (pending.length) {
        const fair = Math.floor(remaining / pending.length);
        const [shortest] = pending;
        if (shortest.length <= fair) {
            shares[shortest.index] = shortest.length;
            remaining -= shortest.length;
            pending.shift();
            continue;
        }
        const extra = remaining - fair * pending.length;
        pending
            .sort((a, b) => a.index - b.index)
            .forEach(({ index }, position) => {
                shares[index] = fair + (position < extra ? 1 : 0);
            });
        break;
    }
    return shares;
}

/**
 * Derives a locale-independent page id (max 12 chars, [a-z0-9-]) from a pathname.
 * Each path segment gets a share of the budget, separated by hyphens, e.g.
 * `/acrobat/free-trial-download.html` -> `acroba-free`,
 * `/creativecloud/business/teams.html` -> `crea-bus-tea`.
 * @param {string} pathname
 * @returns {string}
 */
export function toPageId(pathname = '') {
    let segments = pathname
        .toLowerCase()
        .split('/')
        .map((segment) => segment.replace(/\.[a-z0-9]+$/, ''))
        .filter(Boolean);
    while (segments.length > 1 && LOCALE_SEGMENT.test(segments[0])) {
        segments.shift();
    }
    if (segments.length === 1 && LOCALE_SEGMENT.test(segments[0])) {
        segments = [];
    }
    if (segments.at(-1) === 'index') segments.pop();
    segments = segments.map(sanitize).filter(Boolean);
    if (!segments.length) return HOME_PAGE_ID;
    const maxSegments = Math.ceil(PAGE_ID_MAX_LENGTH / 2);
    segments = segments.slice(0, maxSegments);
    const shares = allocate(
        segments.map(({ length }) => length),
        PAGE_ID_MAX_LENGTH - (segments.length - 1),
    );
    return segments
        .map((segment, index) =>
            segment.slice(0, shares[index]).replace(/-+$/, ''),
        )
        .filter(Boolean)
        .join('-');
}

/**
 * Page id from `<meta name="mas-page-id">` when set, otherwise derived from the path.
 * @returns {string}
 */
export function getPageId() {
    const meta = sanitize(
        document.querySelector(`meta[name="${PAGE_ID_META}"]`)?.content ?? '',
    )
        .slice(0, PAGE_ID_MAX_LENGTH)
        .replace(/-+$/, '');
    return meta || toPageId(window.location.pathname);
}

/**
 * @param {string} aupSelect raw `aup-select` value of an AUP-enabled page
 * @returns {string} `ch1` for `on`, otherwise `ch2`
 */
export const getAupBucket = (aupSelect) =>
    aupSelect === AUP_SELECT_3IN1 ? CHALLENGER_1_BUCKET : CHALLENGER_2_BUCKET;

/**
 * @param {string} aupSelect raw `aup-select` value of an AUP-enabled page
 * @returns {string} `<pageId>|<bucket>`, at most 16 characters
 */
export const getCheckoutVia = (aupSelect) =>
    `${getPageId()}|${getAupBucket(aupSelect)}`;
