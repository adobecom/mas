import { ODIN_PREVIEW_ORIGIN } from '../constants.js';

const MISSING_STATUS = 'none';

function isSuccess(status) {
    return (status >= 200 && status < 300) || status === 304;
}

/**
 * Counts Odin preview requests and errors, excluding cache revalidations and optional-resource 404s.
 * Logs one summary per flush, only when at least one request failed.
 */
export function createOdinTelemetry({ log }) {
    const sessionId = crypto.randomUUID();
    const counts = new Map();
    let requests = 0;

    function countOf(status) {
        return counts.get(status) ?? 0;
    }

    function record(status) {
        counts.set(status, countOf(status) + 1);
    }

    function observe(entries) {
        for (const entry of entries) {
            if (!entry.name.startsWith(ODIN_PREVIEW_ORIGIN)) continue;
            requests += 1;
            if (!isSuccess(entry.responseStatus) && entry.responseStatus !== 404)
                record(entry.responseStatus ?? MISSING_STATUS);
        }
    }

    function flush() {
        if (counts.size === 0) {
            requests = 0;
            return;
        }
        const errors = [...counts.values()].reduce((sum, count) => sum + count, 0);
        const throttled = countOf(429);
        const unknown = countOf(0) + countOf(MISSING_STATUS);
        const statuses = [...counts.entries()].map(([status, count]) => `${status}:${count}`).join(',');
        log(
            `Odin preview requests¶session=${sessionId}¶requests=${requests}¶errors=${errors}¶429=${throttled}¶unknown=${unknown}¶statuses=${statuses}`,
            {
                severity: 'warning',
                sampleRate: 100,
                tags: 'studio,odin-preview',
            },
        );
        counts.clear();
        requests = 0;
    }

    return { observe, flush };
}

export function startOdinTelemetry() {
    if (typeof PerformanceObserver === 'undefined') return;
    const telemetry = createOdinTelemetry({ log: (message, options) => window.lana?.log(message, options) });
    new PerformanceObserver((list) => telemetry.observe(list.getEntries())).observe({ type: 'resource', buffered: true });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') telemetry.flush();
    });
    window.addEventListener('pagehide', telemetry.flush);
}
