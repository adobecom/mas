import {
    BULK_PUBLISH_PROJECT_MODEL_PATH,
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    DICTIONARY_MODEL_PATH,
    PROMOTION_MODEL_PATH,
    ROOT_PATH,
    SURFACES,
} from '../constants.js';

const SURFACE_NAMES = new Set(Object.values(SURFACES).map(({ name }) => name));
const MODEL_KINDS = {
    [CARD_MODEL_PATH]: 'card',
    [COLLECTION_MODEL_PATH]: 'collection',
    [DICTIONARY_MODEL_PATH]: 'placeholder',
    [BULK_PUBLISH_PROJECT_MODEL_PATH]: 'bulkPublish',
    [PROMOTION_MODEL_PATH]: 'promotion',
};

function connection() {
    const url = document.querySelector('meta[name="io-base-url"]')?.content;
    const author = document.querySelector('meta[name="aem-author-url"]')?.content;
    const environment = author?.match(/^https:\/\/author-p22655-(e59433|e59471|e155390)\.adobeaemcloud\.com$/)?.[1];
    const token = sessionStorage.getItem('masAccessToken') ?? window.adobeIMS?.getAccessToken()?.token;
    return { url, environment, token };
}

/**
 * Extracts anonymous content metadata, never titles, field contents, or user identity.
 * @param {object} fragment AEM fragment
 * @returns {object|null} event dimensions for supported Studio content
 */
export function usageDimensions(fragment) {
    const kind = MODEL_KINDS[fragment.model?.path];
    if (!kind || !fragment.id || !fragment.path?.startsWith(`${ROOT_PATH}/`)) return null;
    const surface = fragment.path.slice(ROOT_PATH.length + 1).split('/')[0];
    const targets =
        kind === 'promotion'
            ? (fragment.fields?.find(({ name }) => name === 'surfaces')?.values ?? [])
                  .flatMap((value) => value.split(/[,\n]/))
                  .map((value) => value.trim().toLowerCase())
                  .filter(Boolean)
            : [surface];
    return {
        fragmentId: fragment.id,
        kind,
        surfaces: [...new Set(targets.map((target) => (SURFACE_NAMES.has(target) ? target : 'other')))],
    };
}

/**
 * Records a browser-observed operation without delaying or failing the authoring workflow.
 * Network/auth/deployment failures are recoverable telemetry loss, not authoring failures.
 * @param {'view'|'edit'|'publish'} event operation
 * @param {object} fragment affected fragment
 * @returns {Promise<void>}
 */
export async function recordUsageEvent(event, fragment) {
    try {
        const { url, environment, token } = connection();
        if (!url || !environment || !token) return;
        const dimensions = usageDimensions(fragment);
        if (!dimensions) return;
        const response = await fetch(`${url}/studio-usage-events`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...dimensions, event, environment, id: crypto.randomUUID() }),
            keepalive: true,
        });
        if (!response.ok) console.warn('Studio activity could not be recorded.');
    } catch {
        console.warn('Studio activity could not be recorded.');
    }
}

/**
 * Loads shared activity for the current AEM environment, not this browser's session.
 * @param {{signal?: AbortSignal, days?: number, surface?: string}} options report selection
 * @returns {Promise<object>} aggregated recorded activity
 */
export async function fetchUsageActivity({ signal, days = 7, surface = 'all' } = {}) {
    const { url, environment, token } = connection();
    if (!url || !environment || !token) throw new Error('Activity reporting requires a configured I/O backend and sign-in.');
    const query = new URLSearchParams({ environment, days, surface });
    const response = await fetch(`${url}/studio-usage-events?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
    });
    if (!response.ok) {
        const messages = {
            401: 'Your activity reporting session has expired. Sign in again.',
            403: 'Activity reporting requires membership in a Studio access group.',
            404: 'Activity data is unavailable. The studio-usage-events I/O action must be deployed.',
            413: 'Too many events for this selection. Choose a shorter activity period or a single surface.',
        };
        throw new Error(messages[response.status] ?? 'Activity data is temporarily unavailable. Try again later.');
    }
    return response.json();
}
