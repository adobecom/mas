import { createTimeoutPromise, getJsonFromState, MINUTE } from './common.js';
import { logDebug, logError } from './log.js';

// ADR DLV-0002: accepted api keys with their request parameter defaults, in the state `apiKeyDefaults` form (merged over these)
const API_KEY_DEFAULTS = {
    '/^wcms\\-commerce\\-ims\\-ro\\-user\\-milo(-[a-z]+)?$/': {},
    '/^CreativeCloud_v\\d+_\\d+$/': { surface: 'ccd' },
    AdobeExpressWeb: { surface: 'express' },
    unified_checkout_client_v3: {},
    'concierge-conversation-service': {},
    'acom-bc-service': {},
};

// state `configuration` members, never read from request parameters (trusted callers, e.g. Studio, may pass them)
const CONFIGURATION_KEYS = ['wcsConfiguration', 'apiKeys', 'apiKeyDefaults', 'apiKeySurfaces', 'debugLogs', 'networkConfig'];

const HARDCODED_WCS_CONFIGURATION = [{ wcsURL: 'https://www.adobe.com/web_commerce_artifact', env: 'prod' }];

const REGEX_FORM = /^\/(.+)\/$/;
const CONFIG_CACHE_TTL = 5 * MINUTE;

let cachedConfiguration = null;
let configurationTimestamp = null;
const deniedApiKeys = new Map();
const API_KEY_DENY_LIST_TTL = 60 * 1000;
const API_KEY_DENY_LIST_MAX_SIZE = 1000;
const API_KEY_NOT_ONBOARDED = 'api_key not onboarded on WCS';

export class ApiKeyNotOnboardedError extends Error {
    constructor() {
        super(API_KEY_NOT_ONBOARDED);
    }
}

export function denyApiKey(context) {
    const now = Date.now();
    for (const [key, expiresAt] of deniedApiKeys) {
        if (expiresAt <= now) deniedApiKeys.delete(key);
    }
    if (!deniedApiKeys.has(context.api_key)) {
        const configuredTtl = Number(context.networkConfig?.apiKeyDenyListTtl ?? API_KEY_DENY_LIST_TTL);
        const ttl = Number.isFinite(configuredTtl) && configuredTtl >= 0 ? configuredTtl : API_KEY_DENY_LIST_TTL;
        if (deniedApiKeys.size >= API_KEY_DENY_LIST_MAX_SIZE) {
            deniedApiKeys.delete(deniedApiKeys.keys().next().value);
        }
        deniedApiKeys.set(context.api_key, now + ttl);
        logError(`api_key deny-listed on WCS for ${ttl}ms`, { ...context, api_key: '***' });
    }
    return new ApiKeyNotOnboardedError();
}

function parseStateApiKeys(values) {
    return values.map((value) => {
        const match = REGEX_FORM.exec(value);
        return match ? new RegExp(match[1]) : value;
    });
}

function isApiKeyAccepted(apiKey, list) {
    return list.some((entry) => (entry instanceof RegExp ? entry.test(apiKey) : entry === apiKey));
}

function mergeWcsConfiguration(stateConfig) {
    const stateEnvs = new Set((stateConfig || []).map((c) => c.env));
    return [...HARDCODED_WCS_CONFIGURATION.filter((c) => !stateEnvs.has(c.env)), ...(stateConfig || [])];
}

async function refreshFromState(context, now) {
    const configTimeout = cachedConfiguration.networkConfig?.configTimeout || 200;
    try {
        const result = await Promise.race([
            getJsonFromState('configuration', context),
            createTimeoutPromise(configTimeout, () => {}),
        ]);
        if (result.json) {
            cachedConfiguration = result.json;
            configurationTimestamp = now;
            logDebug(() => 'Configuration cache expired, refreshed from state', context);
            return result.json;
        }
        logDebug(() => 'Configuration refresh returned null, using stale cache', context);
    } catch (error) {
        if (!error.isTimeout) throw error;
        logDebug(() => 'Configuration refresh timed out, using stale cache', context);
    }
    return cachedConfiguration;
}

async function readConfiguration(context, now) {
    if (!cachedConfiguration) {
        const result = await getJsonFromState('configuration', context);
        if (result.json) {
            cachedConfiguration = result.json;
            configurationTimestamp = now;
        }
        logDebug(() => 'Configuration cache empty, fetched from state', context);
        return result.json;
    }
    if (now - configurationTimestamp <= CONFIG_CACHE_TTL) {
        logDebug(() => 'Using cached configuration', context);
        return cachedConfiguration;
    }
    return refreshFromState(context, now);
}

/** Request parameters without the `configuration` members: to be applied at the HTTP entry points. */
export const withoutConfiguration = (params) =>
    Object.fromEntries(Object.entries(params).filter(([name]) => !CONFIGURATION_KEYS.includes(name)));

export async function loadConfiguration(context, now) {
    const configuration = await readConfiguration(context, now);
    const merged = configuration ? { ...context, ...configuration } : { ...context };
    merged.wcsConfiguration = mergeWcsConfiguration(merged.wcsConfiguration);
    return merged;
}

export function validateApiKey(context) {
    if (!context.api_key) return { statusCode: 400, message: 'missing api_key' };
    const accepted = parseStateApiKeys([...Object.keys(API_KEY_DEFAULTS), ...(context.apiKeys ?? [])]);
    if (!isApiKeyAccepted(context.api_key, accepted)) {
        return { statusCode: 401, message: 'unauthorized api_key' };
    }
    if (deniedApiKeys.has(context.api_key)) {
        if (Date.now() < deniedApiKeys.get(context.api_key)) {
            return { statusCode: 403, message: API_KEY_NOT_ONBOARDED };
        }
        deniedApiKeys.delete(context.api_key);
    }
    return { statusCode: 200 };
}

const findApiKeyEntry = (api_key, config) =>
    Object.entries(config ?? {}).find(([key]) => isApiKeyAccepted(api_key, parseStateApiKeys([key])))?.[1];

/**
 * Request parameter defaults bound to the request api key by the `apiKeyDefaults` configuration
 * (`{ [apiKey or /regex/]: { surface, type } }`), see ADR DLV-0002.
 * The legacy `apiKeySurfaces` configuration (`{ [apiKey or /regex/]: surface }`) is still honoured during the rollout:
 * hardcoded defaults, then legacy surfaces, then `apiKeyDefaults`, each overriding the previous ones.
 * @returns {{ surface?: string, type?: string }}
 */
export function getApiKeyDefaults({ api_key, apiKeyDefaults, apiKeySurfaces }) {
    const surface = findApiKeyEntry(api_key, apiKeySurfaces);
    return {
        ...findApiKeyEntry(api_key, API_KEY_DEFAULTS),
        ...(surface && { surface }),
        ...findApiKeyEntry(api_key, apiKeyDefaults),
    };
}

export function resetCache() {
    cachedConfiguration = null;
    configurationTimestamp = null;
    deniedApiKeys.clear();
}
