const { Core } = require('@adobe/aio-sdk');
const {
    errorResponse,
    resolveOdinEndpoint,
    checkMissingRequestInputs,
    getBearerToken,
    isAllowed,
    parseOwBody,
} = require('../../utils.js');
const { checkModifications } = require('./snapshot.js');
const { exposeRequestId } = require('../response-headers.js');
const { requireBulkPublishAccess } = require('./access.js');

const logger = Core.Logger('bulk-check-modifications', { level: 'info' });

async function main(params) {
    if (!params.entries) params = parseOwBody(params);
    try {
        const odinEndpoint = resolveOdinEndpoint(params);
        if (!odinEndpoint) {
            return errorResponse(400, 'missing parameter(s) [aemOdinEndpoint|odinEndpoint]', logger);
        }

        const missing = checkMissingRequestInputs(params, ['entries'], ['Authorization']);
        if (missing) return errorResponse(400, missing, logger);

        const authToken = getBearerToken(params);
        if (!(await isAllowed(authToken))) {
            return errorResponse(401, 'Authorization failed', logger);
        }
        const access = await requireBulkPublishAccess(authToken);

        const { entries } = params;
        if (!Array.isArray(entries) || entries.length === 0) {
            return errorResponse(400, 'entries must be a non-empty array', logger);
        }

        const results = await checkModifications({ entries, odinEndpoint, authToken, access });
        return { statusCode: 200, body: results };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'check-modifications-error', error: error.message }));
        return errorResponse(error.statusCode || 500, error.message || 'Internal server error', logger);
    }
}

exports.main = exposeRequestId(main);
