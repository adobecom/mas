export const REFERENCES_CACHE_TTL_MS = 60_000;

export const REFERENCE_REQUEST_TIMEOUT_MS = 30_000;

/**
 * A promise that rejects with the signal's reason once it aborts, after calling `onAbort`.
 * `dispose` stops listening.
 */
export function rejectOnAbort(signal, onAbort) {
    let listener;
    const promise = new Promise((resolve, reject) => {
        listener = () => {
            reject(signal.reason);
            onAbort();
        };
        signal.addEventListener('abort', listener, { once: true });
    });
    if (signal.aborted) listener();
    return { promise, dispose: () => signal.removeEventListener('abort', listener) };
}

function forget(entries, request, ids = request.ids) {
    for (const id of ids) {
        if (entries.get(id) === request) entries.delete(id);
    }
}

/** Runs at most `limit` works at once, in call order. */
export function createLimiter(limit) {
    let active = 0;
    const queue = [];
    return async (work) => {
        if (active < limit) active += 1;
        else await new Promise((resolve) => queue.push(resolve));
        try {
            return await work();
        } finally {
            const next = queue.shift();
            if (next) next();
            else active -= 1;
        }
    };
}

/**
 * Queues one shared request for `ids`, aborted REFERENCE_REQUEST_TIMEOUT_MS after it starts. A request
 * aborted while queued never calls `load`. Failures and nulls are not kept, nor the ids `keep` rejects.
 */
function startRequest(entries, ids, load, limit, now, keep) {
    const controller = new AbortController();
    const request = { ids, controller, waiting: 0, settled: false, expiresAt: now + REFERENCES_CACHE_TTL_MS };
    const aborted = rejectOnAbort(controller.signal, () => forget(entries, request));
    let timer;
    for (const id of ids) entries.set(id, request);
    const run = () => {
        controller.signal.throwIfAborted();
        timer = setTimeout(
            () => controller.abort(new DOMException('Reference lookup timed out', 'TimeoutError')),
            REFERENCE_REQUEST_TIMEOUT_MS,
        );
        return Promise.race([load(ids, controller), aborted.promise]);
    };
    request.promise = Promise.race([limit(run), aborted.promise])
        .then(
            (value) => {
                if (value === null) forget(entries, request);
                else
                    forget(
                        entries,
                        request,
                        ids.filter((id) => !keep(value, id)),
                    );
                return value;
            },
            (error) => {
                forget(entries, request);
                throw error;
            },
        )
        .finally(() => {
            request.settled = true;
            clearTimeout(timer);
            aborted.dispose();
        });
    return request;
}

/** Aborts each request no caller is waiting for any more. */
function release(requests, reason) {
    for (const request of requests) {
        request.waiting -= 1;
        if (!request.waiting && !request.settled) request.controller.abort(reason);
    }
}

/** Waits for every request; `signal` only stops this caller waiting. */
async function waitForRequests(requestsById, signal) {
    const requests = new Set(requestsById.values());
    for (const request of requests) request.waiting += 1;
    let waiting = true;
    const stopWaiting = () => {
        if (!waiting) return;
        waiting = false;
        release(requests, signal?.reason);
    };
    const stopped = signal ? rejectOnAbort(signal, stopWaiting) : null;
    const values = Promise.all(Array.from(requestsById, async ([id, request]) => [id, await request.promise])).then(
        (items) => new Map(items),
    );
    try {
        return await (stopped ? Promise.race([values, stopped.promise]) : values);
    } finally {
        stopped?.dispose();
        stopWaiting();
    }
}

const isSameScope = (scope, other) => scope.length === other.length && scope.every((value, index) => value === other[index]);

/**
 * Shares bounded requests across callers and batch ids. Scope changes and clears forget cached
 * results without interrupting existing callers. Credentials are compared, never used as cache keys.
 * At most `concurrency` requests run at once across all callers; the rest wait their turn.
 * `keep(value, id)` decides whether a loaded value is kept for `id`.
 */
export function createReferenceCache({ concurrency = Infinity, keep = () => true } = {}) {
    const entries = new Map();
    const limit = createLimiter(concurrency);
    let currentScope = [];
    const clear = () => entries.clear();
    const get = async (ids, { scope, signal, batchSize = 1, load }) => {
        signal?.throwIfAborted();
        if (!isSameScope(scope, currentScope)) {
            clear();
            currentScope = scope;
        }
        const now = Date.now();
        for (const [id, request] of entries) {
            if (request.settled && request.expiresAt <= now) entries.delete(id);
        }
        const missing = [...new Set(ids)].filter((id) => !entries.has(id));
        for (let index = 0; index < missing.length; index += batchSize) {
            startRequest(entries, missing.slice(index, index + batchSize), load, limit, now, keep);
        }
        return waitForRequests(new Map(ids.map((id) => [id, entries.get(id)])), signal);
    };
    return { get, clear };
}
