const { Core } = require('@adobe/aio-sdk');
const {
    resolveOdinEndpoint,
    errorResponse,
    checkMissingRequestInputs,
    getBearerToken,
    isAllowed,
    parseOwBody,
    rejectSuspiciousParams,
} = require('../../utils.js');
const { invokeAsyncAction, buildSiblingActionName } = require('../common.js');
const { exposeRequestId } = require('../response-headers.js');
const { requireBulkPublishAccess, assertBulkPublishProject } = require('./access.js');

const logger = Core.Logger('bulk-publish', { level: 'info' });
const WORKER_ACTION_NAME = 'bulk-publish-worker';

async function main(params) {
    const rejected = rejectSuspiciousParams(params);
    if (rejected) return rejected;
    if (!params.projectId) params = parseOwBody(params);
    try {
        const odinEndpoint = resolveOdinEndpoint(params);
        if (!odinEndpoint) return errorResponse(400, 'missing parameter(s) [aemOdinEndpoint|odinEndpoint]', logger);

        const missing = checkMissingRequestInputs(params, ['projectId'], ['Authorization']);
        if (missing) return errorResponse(400, missing, logger);

        const authToken = getBearerToken(params);
        const allowed = await isAllowed(authToken);
        if (!allowed) return errorResponse(401, 'Authorization failed', logger);
        const access = await requireBulkPublishAccess(authToken);
        await assertBulkPublishProject({
            projectId: params.projectId,
            odinEndpoint,
            authToken,
            access,
            includeReferences: params.publishReferences !== false,
            includeCards: params.includeCards || false,
            includeVariations: params.includeVariations || false,
        });

        const workerResult = await invokeAsyncAction(buildSiblingActionName(WORKER_ACTION_NAME), {
            projectId: params.projectId,
            publishedBy: params.publishedBy || '',
            authToken,
            aemOdinEndpoint: odinEndpoint,
            includeCards: params.includeCards || false,
            includeVariations: params.includeVariations || false,
            publishReferences: params.publishReferences ?? true,
        });

        logger.info(
            JSON.stringify({ event: 'dispatched', projectId: params.projectId, activationId: workerResult?.activationId }),
        );
        return { statusCode: 202, body: { accepted: true, activationId: workerResult?.activationId || null } };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'dispatch-error', error: error.message || String(error) }));
        return errorResponse(error.statusCode || 500, error.statusCode ? error.message : 'Internal server error', logger);
    }
}

exports.main = exposeRequestId(main);
