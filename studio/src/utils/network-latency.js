import { HEADER_X_REQUEST_ID } from '../../../web-components/src/constants.js';
import Events from '../events.js';
import { ODIN_PREVIEW_ORIGIN } from '../constants.js';
import { logToLana } from './lana-logger.js';

export const SLOW_REQUEST_THRESHOLD_MS = 5000;
export const MAX_LOGS_PER_DOMAIN = 5;

export const REQUEST_TYPE = { GET: 'get', SAVE: 'save', PUBLISH: 'publish', DELETE: 'delete', CHAT: 'chat' };

const LANA_SAMPLE_RATE = 100;
const UNKNOWN_REQUEST_ID = 'unknown';
const READ_URL_PATTERNS = ['/referencedBy', '/fragment-usage', '/bulk-check-modifications'];
const READ_OPERATION_PATTERN = /\/(get|list|search|resolve)[-_]/;
const PUBLISH_URL_PATTERNS = ['/publish', '/bulk-publish', '/bulk-revert'];

function isDeleteForm(body) {
    return body instanceof FormData && body.get(':operation') === 'delete';
}

export function classifyRequest(url, method, body) {
    if (url.includes('/ai-chat')) return REQUEST_TYPE.CHAT;
    if (method === 'GET' || method === 'HEAD') return REQUEST_TYPE.GET;
    if (method === 'DELETE' || isDeleteForm(body)) return REQUEST_TYPE.DELETE;
    if (READ_OPERATION_PATTERN.test(url) || READ_URL_PATTERNS.some((pattern) => url.includes(pattern))) return REQUEST_TYPE.GET;
    if (PUBLISH_URL_PATTERNS.some((pattern) => url.includes(pattern))) return REQUEST_TYPE.PUBLISH;
    return REQUEST_TYPE.SAVE;
}

export function createTrackedFetch({ fetch, log, warn, odinOrigins = [], now = () => performance.now() }) {
    const odinOriginSet = new Set(odinOrigins);
    let hasWarned = false;
    const logCounts = new Map();

    function report(input, options, durationMs, response, error) {
        if (durationMs <= SLOW_REQUEST_THRESHOLD_MS || error?.name === 'AbortError') return;
        const url = input.url ?? String(input);
        const method = (options?.method ?? input.method ?? 'GET').toUpperCase();
        const { hostname: domain, origin } = new URL(url, window.location.href);
        const requestType = classifyRequest(url, method, options?.body);
        const requestId = response?.headers.get(HEADER_X_REQUEST_ID) ?? UNKNOWN_REQUEST_ID;
        const logCount = logCounts.get(domain) ?? 0;
        if (logCount < MAX_LOGS_PER_DOMAIN) {
            logCounts.set(domain, logCount + 1);
            log({
                domain,
                durationMs: Math.round(durationMs),
                requestType,
                method,
                requestId,
                status: response?.status,
                error: error?.name,
            });
        }
        if (hasWarned || requestType === REQUEST_TYPE.CHAT || !odinOriginSet.has(origin)) return;
        hasWarned = true;
        warn(
            `${domain} took longer than ${SLOW_REQUEST_THRESHOLD_MS / 1000} seconds to respond - expect slowness. Request Id: ${requestId}`,
        );
    }

    return async function trackedFetch(input, options) {
        const start = now();
        let response;
        let error;
        try {
            response = await fetch(input, options);
            return response;
        } catch (err) {
            error = err;
            throw err;
        } finally {
            try {
                report(input, options, now() - start, response, error);
            } catch {
                // Reporting must never change the outcome of the request.
            }
        }
    };
}

/** Origins of Odin: the AEM author from the aem-base-url meta (when set) and Odin preview. */
function getOdinOrigins() {
    const origins = [new URL(ODIN_PREVIEW_ORIGIN).origin];
    const authorUrl = document.querySelector('meta[name="aem-base-url"]')?.content;
    if (authorUrl) origins.push(new URL(authorUrl, window.location.href).origin);
    return origins;
}

/** Wraps window.fetch to log slow requests and warn once when Odin is slow. */
export function startNetworkLatencyMonitor() {
    window.fetch = createTrackedFetch({
        fetch: window.fetch.bind(window),
        odinOrigins: getOdinOrigins(),
        log: (facts) => logToLana('Slow Studio network request', facts, LANA_SAMPLE_RATE),
        warn: (message) => Events.toast.emit({ warning: true, content: message, long: true }),
    });
}
