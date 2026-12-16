const { setTimeout: delay } = require('node:timers/promises');
const { Core } = require('@adobe/aio-sdk');
const { parseRetryAfter } = require('../common.js');
const { fail } = require('./operation-store.js');

const logger = Core.Logger('bulk-edit-undo', { level: 'info' });
const AEM_TIMEOUT_MS = 15000;
const AEM_ATTEMPTS = 3;

function identifier(value, label) {
    if (!/^[\w.-]{1,200}$/.test(value ?? '') || value === '.' || value === '..') fail(400, `Invalid ${label}`);
    return value;
}

function validatePath(path) {
    if (
        !path?.startsWith('/content/dam/mas/') ||
        /[?#\\\0]/.test(path) ||
        path.split('/').some((part) => part === '.' || part === '..')
    ) {
        fail(400, 'Invalid selected fragment path');
    }
}

function configuredEndpoint(params) {
    const url = new URL(params.odinEndpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
        fail(500, 'Invalid configured AEM endpoint');
    }
    return url.origin;
}

function createAemContext(endpoint, token, rpsLimit = 0) {
    const rate = Number(rpsLimit);
    if (!Number.isFinite(rate) || rate < 0) fail(500, 'Invalid configured RPS_LIMIT');
    return {
        endpoint,
        token,
        cooldownUntil: 0,
        nextRequestAt: 0,
        requestIntervalMs: rate ? 1000 / rate : 0,
    };
}

async function waitForAem(context) {
    while (true) {
        const now = Date.now();
        const wait = Math.max(context.cooldownUntil, context.nextRequestAt) - now;
        if (context.writeDeadline && now + Math.max(0, wait) + AEM_TIMEOUT_MS >= context.writeDeadline) {
            fail(409, 'Worker write deadline has ended');
        }
        if (wait > 0) {
            await delay(wait);
            continue;
        }
        context.nextRequestAt = now + context.requestIntervalMs;
        return;
    }
}

async function aem(context, id, options = {}) {
    identifier(id, 'fragment ID');
    for (let attempt = 1; attempt <= AEM_ATTEMPTS; attempt++) {
        await waitForAem(context);
        const response = await fetch(`${context.endpoint}/adobe/sites/cf/fragments/${encodeURIComponent(id)}`, {
            ...options,
            headers: {
                Authorization: `Bearer ${context.token}`,
                Accept: 'application/json',
                'User-Agent': 'mas-bulk-edit-undo',
                ...options.headers,
            },
            redirect: 'error',
            signal: AbortSignal.timeout(AEM_TIMEOUT_MS),
        });
        if (response.status === 429) {
            const retryAfter = parseRetryAfter(response.headers.get('Retry-After'), 65);
            const cooldownMs = (retryAfter >= 0 ? retryAfter : 65) * 1000;
            context.cooldownUntil = Math.max(context.cooldownUntil, Date.now() + cooldownMs + Math.floor(Math.random() * 5000));
            logger.warn(
                JSON.stringify({ event: 'operation-aem-throttled', id, attempt, cooldownUntil: context.cooldownUntil }),
            );
            if (context.writeDeadline && attempt < AEM_ATTEMPTS) continue;
        }
        if (!response.ok) {
            logger.error(
                JSON.stringify({ event: 'operation-aem-error', id, method: options.method ?? 'GET', status: response.status }),
            );
            fail(response.status, `AEM ${options.method ?? 'GET'} failed (${response.status})`);
        }
        return response;
    }
}

async function readTarget(context, target) {
    const response = await aem(context, target.id);
    const fragment = await response.json();
    const etag = response.headers.get('etag');
    if (fragment.id !== target.id || (target.path && fragment.path !== target.path)) {
        fail(409, 'Fragment identity or path changed');
    }
    validatePath(fragment.path);
    if (!etag || etag === '*' || /[\r\n]/.test(etag) || !fragment.fields)
        fail(409, 'Fragment revision or content is unavailable');
    return { fragment, etag };
}

module.exports = { identifier, validatePath, configuredEndpoint, createAemContext, aem, readTarget };
