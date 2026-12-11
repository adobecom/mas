/*
 * <license header>
 */

/* This file exposes some common utilities for your actions */

/**
 *
 * Returns a log ready string of the action input parameters.
 * The `Authorization` header content will be replaced by '<hidden>'.
 *
 * @param {object} params action input parameters.
 *
 * @returns {string}
 *
 */
function stringParameters(params) {
    // hide authorization token without overriding params
    let headers = params.__ow_headers || {};
    if (headers.authorization) {
        headers = { ...headers, authorization: '<hidden>' };
    }
    return JSON.stringify({ ...params, __ow_headers: headers });
}

/**
 *
 * Returns the list of missing keys giving an object and its required keys.
 * A parameter is missing if its value is undefined or ''.
 * A value of 0 or null is not considered as missing.
 *
 * @param {object} obj object to check.
 * @param {array} required list of required keys.
 *        Each element can be multi level deep using a '.' separator e.g. 'myRequiredObj.myRequiredKey'
 *
 * @returns {array}
 * @private
 */
function getMissingKeys(obj, required) {
    return required.filter((r) => {
        const splits = r.split('.');
        const last = splits[splits.length - 1];
        const traverse = splits.slice(0, -1).reduce((tObj, split) => {
            tObj = tObj[split] || {};
            return tObj;
        }, obj);
        return traverse[last] === undefined || traverse[last] === ''; // missing default params are empty string
    });
}

/**
 *
 * Returns the list of missing keys giving an object and its required keys.
 * A parameter is missing if its value is undefined or ''.
 * A value of 0 or null is not considered as missing.
 *
 * @param {object} params action input parameters.
 * @param {array} requiredHeaders list of required input headers.
 * @param {array} requiredParams list of required input parameters.
 *        Each element can be multi level deep using a '.' separator e.g. 'myRequiredObj.myRequiredKey'.
 *
 * @returns {string} if the return value is not null, then it holds an error message describing the missing inputs.
 *
 */
function checkMissingRequestInputs(params, requiredParams = [], requiredHeaders = []) {
    let errorMessage = null;

    // input headers are always lowercase
    requiredHeaders = requiredHeaders.map((h) => h.toLowerCase());
    // check for missing headers
    const missingHeaders = getMissingKeys(params.__ow_headers || {}, requiredHeaders);
    if (missingHeaders.length > 0) {
        errorMessage = `missing header(s) '${missingHeaders}'`;
    }

    // check for missing parameters
    const missingParams = getMissingKeys(params, requiredParams);
    if (missingParams.length > 0) {
        if (errorMessage) {
            errorMessage += ' and ';
        } else {
            errorMessage = '';
        }
        errorMessage += `missing parameter(s) '${missingParams}'`;
    }

    return errorMessage;
}

/**
 *
 * Extracts the bearer token string from the Authorization header in the request parameters.
 *
 * @param {object} params action input parameters.
 *
 * @returns {string|undefined} the token string or undefined if not set in request headers.
 *
 */
function getBearerToken(params) {
    if (params.__ow_headers && params.__ow_headers.authorization && params.__ow_headers.authorization.startsWith('Bearer ')) {
        return params.__ow_headers.authorization.substring('Bearer '.length);
    }
    return undefined;
}
/**
 *
 * Returns an error response object and attempts to log.info the status code and error message
 *
 * @param {number} statusCode the error status code.
 *        e.g. 400
 * @param {string} message the error message.
 *        e.g. 'missing xyz parameter'
 * @param {*} [logger] an optional logger instance object with an `info` method
 *        e.g. `new require('@adobe/aio-sdk').Core.Logger('name')`
 *
 * @returns {object} the error object, ready to be returned from the action main's function.
 *
 */
function errorResponse(statusCode, message, logger) {
    if (logger && typeof logger.info === 'function') {
        logger.info(`${statusCode}: ${message}`);
    }
    return {
        error: {
            statusCode,
            body: {
                error: message,
            },
        },
    };
}

const { Ims } = require('@adobe/aio-lib-ims');
const { Core } = require('@adobe/aio-sdk');

const securityLogger = Core.Logger('security', { level: 'info' });

const ALLOWED_CLIENT_ID = 'mas-studio';

const MAS_AUTHOR_HOST = /^https:\/\/author-p22655-[a-z0-9]+\.adobeaemcloud\.com$/;
const AOS_URL_PREFIX = /^https:\/\/aos\.adobe\.io(\/|$|\?)/;

// Request params that legitimate callers never send: runtime client settings and former worker overrides.
const SUSPICIOUS_PARAMS = [
    '__ow_api_host',
    '__ow_api_key',
    '__ow_namespace',
    'bulkPublishWorkerActionName',
    'translationProjectStartWorkerActionName',
    'translationProjectStartDispatcherActionName',
];

/**
 * Logs a likely attack attempt as one `suspicious-request` error line, so it can be found and alerted on.
 * Never pass secret values in details.
 * @param {string} reason short reason code
 * @param {object} details extra context
 */
function logSuspicious(reason, details = {}) {
    const { __OW_ACTION_NAME: action, __OW_ACTIVATION_ID: activationId } = process.env;
    securityLogger.error(JSON.stringify({ event: 'suspicious-request', reason, action, activationId, ...details }));
}

/**
 * Rejects requests carrying runtime or worker override params.
 * @param {object} params action params
 * @returns {object|null} a 401 error response, or null when the request is clean
 */
function rejectSuspiciousParams(params = {}) {
    const input = { ...decodeOwBody(params), ...params };
    const keys = SUSPICIOUS_PARAMS.filter((key) => input[key] !== undefined);
    if (input.allowedClientId !== undefined && input.allowedClientId !== ALLOWED_CLIENT_ID) keys.push('allowedClientId');
    if (!keys.length) return null;
    logSuspicious('injected-params', {
        keys,
        apiHost: input.__ow_api_host,
        namespace: input.__ow_namespace,
        allowedClientId: input.allowedClientId,
        actionNames: Object.fromEntries(keys.filter((key) => key.endsWith('ActionName')).map((key) => [key, input[key]])),
        forwardedFor: params.__ow_headers?.['x-forwarded-for'],
    });
    return errorResponse(401, 'Authorization failed');
}

/**
 * Checks the caller holds a valid IMS token issued to M@S Studio.
 * @param {string} token bearer token
 * @param {Ims} ims IMS client
 * @returns {Promise<boolean>} whether the token is valid and issued to mas-studio
 */
async function isAllowed(token, ims = new Ims('prod')) {
    if (!token) return false;
    const imsValidation = await ims.validateTokenAllowList(token, [ALLOWED_CLIENT_ID]);
    return !!(imsValidation && imsValidation.valid);
}

/**
 * The Odin (AEM author) endpoint a request may use. The caller's token is sent to this
 * host, so only the MAS author hosts are accepted; anything else returns null.
 * @param {object} params action params
 * @returns {string|null} the endpoint, or null when missing or not a MAS author host
 */
function resolveOdinEndpoint(params = {}) {
    const candidate = params.aemOdinEndpoint || params.odinEndpoint;
    return isTrustedOdinEndpoint(candidate) ? candidate : null;
}

function isTrustedOdinEndpoint(endpoint) {
    return typeof endpoint === 'string' && MAS_AUTHOR_HOST.test(endpoint);
}

function isTrustedAosUrl(url) {
    return typeof url === 'string' && AOS_URL_PREFIX.test(url);
}

const BODY_FORBIDDEN_KEYS = new Set([
    'allowedClientId',
    'bulkPublishWorkerActionName',
    'translationProjectStartWorkerActionName',
    'translationProjectStartDispatcherActionName',
]);

function dropForbiddenBodyKeys(body) {
    const entries = Object.entries(body ?? {});
    const dropped = entries.map(([key]) => key).filter((key) => BODY_FORBIDDEN_KEYS.has(key) || key.startsWith('__ow_'));
    if (dropped.length) logSuspicious('forbidden-body-keys', { keys: dropped, apiHost: body.__ow_api_host });
    return Object.fromEntries(entries.filter(([key]) => !dropped.includes(key)));
}

function decodeOwBody(params) {
    if (!params.__ow_body) return null;
    try {
        let bodyStr = params.__ow_body;
        if (typeof bodyStr === 'string') {
            try {
                bodyStr = Buffer.from(bodyStr, 'base64').toString();
            } catch {}
        }
        return typeof bodyStr === 'object' ? bodyStr : JSON.parse(bodyStr);
    } catch {
        return null;
    }
}

function parseOwBody(params) {
    const body = decodeOwBody(params);
    return body ? { ...dropForbiddenBodyKeys(body), ...params } : params;
}

module.exports = {
    resolveOdinEndpoint,
    isTrustedOdinEndpoint,
    isTrustedAosUrl,
    errorResponse,
    getBearerToken,
    isAllowed,
    logSuspicious,
    parseOwBody,
    rejectSuspiciousParams,
    stringParameters,
    checkMissingRequestInputs,
};
