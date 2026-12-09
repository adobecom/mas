const { Core } = require('@adobe/aio-sdk');
const { errorResponse, getBearerToken, parseOwBody } = require('../../utils.js');
const { exposeRequestId } = require('../response-headers.js');
const { execute } = require('./operations.js');

const logger = Core.Logger('bulk-edit-undo-api', { level: 'info' });

async function main(params) {
    try {
        const method = (params.__ow_method ?? '').toLowerCase();
        if (!['get', 'post'].includes(method)) return errorResponse(405, 'GET or POST required', logger);
        const body = method === 'post' ? parseOwBody(params) : params;
        if (method === 'get' && body.action && body.action !== 'status') {
            return errorResponse(405, 'Use POST for Undo actions', logger);
        }
        const result = await execute(
            { ...body, odinEndpoint: params.odinEndpoint, allowedClientId: params.allowedClientId },
            getBearerToken(params),
        );
        return { ...result, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'undo-api-error', error: error.message }));
        return errorResponse(error.statusCode ?? 500, error.message, logger);
    }
}

exports.main = exposeRequestId(main);
