export const EMPTY_CELL = '—';

/**
 * Formats the `modified.at` timestamp as its UTC calendar date (YYYY-MM-DD).
 * @param {{ at?: string }} [modified] - AEM `modified` property.
 * @returns {string} The date, or EMPTY_CELL when missing or invalid.
 */
export function formatModifiedDate(modified) {
    if (!modified?.at) return EMPTY_CELL;
    const date = new Date(modified.at);
    return Number.isNaN(date.getTime()) ? EMPTY_CELL : date.toISOString().slice(0, 10);
}

/**
 * Returns the user ID that published an item.
 * @param {{ by?: string }} [published] - AEM `published` property.
 * @returns {string} The user ID, or EMPTY_CELL when never published.
 */
export function formatPublishedBy(published) {
    return published?.by ? String(published.by) : EMPTY_CELL;
}
